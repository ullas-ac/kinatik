import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { buildKinatikServer } from '../src/server/app.js';
import { parseGitHubMarkdownUrl, parseMarkdownSkill, saveAssetFromBase64 } from '../src/server/assets.js';
import { KinatikStore, validateFlowGraph } from '../src/server/db.js';
import {
  createPkcePair,
  EmailOAuthManager,
  extractEmailFromIdToken,
  formatFriendlyEmailAuthError,
  resolveEmailHostsForOAuth,
  resolveImapAuthConfig,
  resolveSmtpAuthConfig,
} from '../src/server/emailOAuth.js';
import { computeExecutionOrder } from '../src/server/executor.js';
import { createLocalToolbox, createWhatsAppConnectorToolbox, renderWhatsAppTemplate } from '../src/server/localTools.js';
import { compactJsonSchema, compactToolDescription } from '../src/server/mcpClient.js';
import {
  buildTeamsWebhookPayload,
  matchesChatTrigger,
  matchesEmailRules,
  normalizeSlackInboundText,
  parseSimpleRawEmail,
} from '../src/server/messaging.js';
import {
  generateImageWithProvider,
  ImageGenerationUnsupportedError,
  sanitizeSchemaForGemini,
} from '../src/server/providers.js';
import { buildMcpConfigFromMarketplace, CONNECTOR_MARKETPLACE } from '../src/shared/connectorsCatalog.js';
import { estimateModelCostUsd } from '../src/shared/pricing.js';
import {
  evaluateEmailRules,
  FlowAnalytics,
  FlowEdge,
  FlowNode,
  isValidEdgePair,
  MAX_NODE_PORTS,
  normalizeFlowEdges,
  normalizeHandleConnection,
  validateFeedbackConnection,
  validateTriggerRules,
} from '../src/shared/types.js';

function makeAgent(id: string, label = id, x = 100): FlowNode {
  return { id, kind: 'agent', shape: 'circle', label, glyph: 'agent', x, y: 100 };
}

test('validateFlowGraph enforces 8-port cap, attachment pairing, and allows Agent feedback cycles only', () => {
  const hub = makeAgent('hub', 'Hub', 200);
  const peers = Array.from({ length: 9 }, (_, i) => makeAgent(`p${i}`, `Peer ${i}`, 400 + i * 20));
  const nodes = [hub, ...peers];

  const eightEdges: FlowEdge[] = peers.slice(0, MAX_NODE_PORTS).map((p, i) => ({
    id: `e${i}`,
    from: 'hub',
    to: p.id,
  }));
  assert.doesNotThrow(() => validateFlowGraph(nodes, eightEdges));

  const nineEdges: FlowEdge[] = peers.map((p, i) => ({ id: `e${i}`, from: 'hub', to: p.id }));
  assert.throws(() => validateFlowGraph(nodes, nineEdges), /exceeding the 8-port limit/);

  assert.equal(isValidEdgePair('prompt', 'skill').valid, false);
  assert.equal(isValidEdgePair('output', 'agent').valid, false);
  assert.equal(isValidEdgePair('attachment', 'agent').valid, true);
  assert.equal(isValidEdgePair('agent', 'agent', 'feedback').valid, true);
  assert.equal(isValidEdgePair('trigger', 'agent', 'feedback').valid, false);

  // Accidental forward cycle is rejected, while explicit Agent -> Agent feedback edge is allowed.
  const a1 = makeAgent('a1', 'Code Agent', 100);
  const a2 = makeAgent('a2', 'Tester Agent', 300);
  assert.throws(
    () =>
      computeExecutionOrder(
        [a1, a2],
        [
          { id: 'f1', from: 'a1', to: 'a2' },
          { id: 'bad_back', from: 'a2', to: 'a1' },
        ]
      ),
    /Cycle detected/
  );
  const orderWithFeedback = computeExecutionOrder(
    [a1, a2],
    [
      { id: 'f1', from: 'a1', to: 'a2' },
      { id: 'fb1', from: 'a2', to: 'a1', edgeKind: 'feedback', maxFeedbackLoops: 3 },
    ]
  );
  assert.deepEqual(orderWithFeedback, ['a1', 'a2']);
});

test('Agent feedback loop reworks on [FEEDBACK_NEEDED] and advances once approved', async () => {
  let codeRound = 0;
  let testerRound = 0;
  let sawFeedbackPromptInCode = false;

  const mockLlm = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
        messages?: Array<{ role?: string; content?: string }>;
      };
      const sys = body.messages?.find((m) => m.role === 'system')?.content ?? '';
      const usr = body.messages?.find((m) => m.role === 'user')?.content ?? '';

      let replyText = '';
      if (sys.includes('FEEDBACK LOOP DECISION')) {
        testerRound += 1;
        // Round 1 rejects with [FEEDBACK_NEEDED]; Round 2 sees updated code and passes cleanly.
        replyText =
          testerRound === 1
            ? '[FEEDBACK_NEEDED] Add null input guard before parsing.'
            : 'All checks pass cleanly after null guard fix.';
      } else {
        codeRound += 1;
        if (usr.includes("FEEDBACK FROM 'Tester Agent'") && usr.includes('null input guard')) {
          sawFeedbackPromptInCode = true;
        }
        replyText = codeRound === 1 ? 'function parse(x) { return x.trim(); }' : 'function parse(x) { return x ? x.trim() : ""; }';
      }

      res.setHeader('Content-Type', 'application/json');
      res.end(
        JSON.stringify({
          model: 'mock-feedback-model',
          choices: [{ message: { content: replyText } }],
          usage: { prompt_tokens: 30, completion_tokens: 15, total_tokens: 45 },
        })
      );
    });
  });

  let port = 0;
  await new Promise<void>((resolve) => {
    mockLlm.listen(0, '127.0.0.1', () => {
      port = (mockLlm.address() as { port: number }).port;
      resolve();
    });
  });

  const ctx = await buildKinatikServer({ dbPath: ':memory:' });
  try {
    const provRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/providers',
      payload: {
        name: 'Feedback Mock',
        kind: 'custom',
        baseUrl: `http://127.0.0.1:${port}/v1`,
        model: 'mock-feedback-model',
        apiKey: 'sk-mock',
        isDefault: true,
      },
    });
    assert.equal(provRes.statusCode, 200);
    const prov = (provRes.json() as { provider: { id: string } }).provider;

    const flow = ctx.store.saveFlow({
      id: 'flow_fb_test',
      name: 'Dev + QA Feedback Pipeline',
      description: 'Tests conditional loop back',
      category: 'Engineering',
      status: 'published',
      nodes: [
        { id: 'trig', kind: 'trigger', label: 'Input Trigger', glyph: 'api', x: 100, y: 120, triggerConfig: { type: 'api', hookSlug: 'fb-hook' } },
        { id: 'code', kind: 'agent', label: 'Code Agent', glyph: 'coder', x: 300, y: 120, providerId: prov.id },
        { id: 'test', kind: 'agent', label: 'Tester Agent', glyph: 'tester', x: 500, y: 120, providerId: prov.id },
        { id: 'out', kind: 'output', label: 'Output Trigger', glyph: 'output', x: 700, y: 120, outputTarget: 'log' },
      ],
      edges: [
        { id: 'e1', from: 'trig', to: 'code' },
        { id: 'e2', from: 'code', to: 'test' },
        { id: 'e_fb', from: 'test', to: 'code', edgeKind: 'feedback', maxFeedbackLoops: 3, dashed: true, label: 'FEEDBACK' },
        { id: 'e3', from: 'test', to: 'out' },
      ],
    });

    const run = ctx.executor.startRun({ flow, mode: 'one_shot', inputPayload: 'Build parse()', dryRun: false });
    const done = await ctx.executor.waitForCompletion(run.id);

    assert.equal(done.status, 'completed');
    assert.equal(codeRound, 2);
    assert.equal(testerRound, 2);
    assert.equal(sawFeedbackPromptInCode, true);
    assert.equal(done.finalOutput, 'All checks pass cleanly after null guard fix.');
    // Output should execute once after Tester passes on Round 2 (initial 4 steps + 2 rework traces = 6).
    assert.equal(done.steps.length, 6);
    assert.equal(done.totalTokens, 180);
  } finally {
    await new Promise<void>((resolve) => mockLlm.close(() => resolve()));
    await ctx.app.close();
  }
});

test('Messaging trigger rules and Teams Adaptive Card formatting work cleanly', () => {
  assert.equal(matchesChatTrigger({ type: 'whatsapp', messageMatchMode: 'contains', messagePattern: 'its time' }, '123', "It's time"), true);
  assert.equal(matchesChatTrigger({ type: 'slack', messageMatchMode: 'starts_with', messagePattern: '!deploy' }, 'U1', '!deploy prod'), true);
  assert.equal(matchesChatTrigger({ type: 'slack', messageMatchMode: 'exact', messagePattern: '!deploy' }, 'U1', '!deploy prod'), false);

  assert.equal(
    matchesEmailRules(
      {
        type: 'email',
        emailRuleMatch: 'all',
        emailRules: [
          { id: 'r1', field: 'from', operator: 'ends_with', value: '@acme.com' },
          { id: 'r2', field: 'subject', operator: 'contains', value: 'invoice' },
        ],
      },
      { from: 'billing@acme.com', to: 'ops@acme.com', subject: 'Monthly Invoice Ready', body: 'Attached.' }
    ),
    true
  );

  const workflowPayload = buildTeamsWebhookPayload(
    'https://default.environment.api.powerplatform.com:443/powerautomate/automations/direct/workflows/1/invoke',
    'Done'
  ) as { type?: string };
  assert.equal(workflowPayload.type, 'message');
  assert.deepEqual(buildTeamsWebhookPayload('https://outlook.office.com/webhook/x', 'Done'), { text: 'Done' });
});

test('generate_image uses connected AI providers and rejects unsupported ones without Python', async () => {
  const pngB64 =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

  let port = 0;
  const mockApi = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      if (req.url && !req.url.includes('/unsupported/') && req.url.includes('/images/generations')) {
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ data: [{ b64_json: pngB64 }] }));
        return;
      }
      if (req.url?.includes(':generateContent')) {
        res.setHeader('Content-Type', 'application/json');
        res.end(
          JSON.stringify({
            candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data: pngB64 } }] } }],
          })
        );
        return;
      }
      res.statusCode = 404;
      res.end('Not supported');
    });
  });
  await new Promise<void>((resolve) => {
    mockApi.listen(0, '127.0.0.1', () => {
      port = (mockApi.address() as { port: number }).port;
      resolve();
    });
  });

  const tmpAssets = await fs.mkdtemp(path.join(os.tmpdir(), 'kinatik-img-'));
  try {
    const oai = await generateImageWithProvider({
      provider: { id: 'p1', name: 'OpenAI', kind: 'openai', baseUrl: `http://127.0.0.1:${port}/v1`, model: 'gpt-4o', apiKey: 'sk-1', isDefault: true, createdAt: '' },
      prompt: 'Songbird',
    });
    assert.equal(oai.mimeType, 'image/png');

    let saved = '';
    const gemBox = createLocalToolbox({
      imageContext: {
        provider: { id: 'p2', name: 'Gemini', kind: 'gemini', baseUrl: `http://127.0.0.1:${port}/v1beta`, model: 'gemini-2.5-flash', apiKey: 'AIza', isDefault: false, createdAt: '' },
        assetsDir: tmpAssets,
        onAssetSaved: (a) => {
          saved = a.name;
        },
      },
    });
    const gemOut = await gemBox.callTool('generate_image', { prompt: 'Songbird', filename: 'bird.png' });
    assert.equal(saved, 'bird.png');
    assert.ok(gemOut.includes('[OUTPUT_FILE:'));

    await assert.rejects(
      () =>
        generateImageWithProvider({
          provider: { id: 'p3', name: 'Claude', kind: 'anthropic', baseUrl: 'https://api.anthropic.com/v1', model: 'claude-3-7-sonnet', apiKey: 'sk-ant', isDefault: false, createdAt: '' },
          prompt: 'Songbird',
        }),
      ImageGenerationUnsupportedError
    );

    const unsupportedBox = createLocalToolbox({
      imageContext: {
        provider: { id: 'p4', name: 'Custom Text', kind: 'custom', baseUrl: `http://127.0.0.1:${port}/unsupported/v1`, model: 'text-only', apiKey: 'k', isDefault: false, createdAt: '' },
        assetsDir: tmpAssets,
      },
    });
    const unsupportedMsg = await unsupportedBox.callTool('generate_image', { prompt: 'bird' });
    assert.ok(unsupportedMsg.startsWith('IMAGE_GENERATION_NOT_SUPPORTED:'));
  } finally {
    await fs.rm(tmpAssets, { recursive: true, force: true }).catch(() => {});
    await new Promise<void>((resolve) => mockApi.close(() => resolve()));
  }
});

test('API lifecycle: assets, Markdown skills, prebuilt agents, marketplace, analytics, RBAC, and flow saves preserve active runs', async () => {
  const ctx = await buildKinatikServer({ dbPath: ':memory:' });
  const tempPaths: string[] = [];
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'kinatik-api-'));

  try {
    // 1. Prebuilt agents exist & Markdown skill parsing works
    const agentsRes = await ctx.app.inject({ method: 'GET', url: '/api/library?category=agents' });
    assert.equal(agentsRes.statusCode, 200);
    const agentLabels = new Set((agentsRes.json() as { items: Array<{ label: string }> }).items.map((i) => i.label));
    for (const expected of ['Code Agent', 'Tester Agent', 'Designer Agent', 'Architect Agent']) {
      assert.ok(agentLabels.has(expected), `Missing prebuilt agent: ${expected}`);
    }

    const gh = parseGitHubMarkdownUrl('https://github.com/octocat/repo/blob/main/SKILL.md');
    assert.equal(gh.rawUrl, 'https://raw.githubusercontent.com/octocat/repo/main/SKILL.md');
    const mdSkill = parseMarkdownSkill('---\nname: Clean Coder\ndescription: DRY + SOLID\n---\nKeep functions small.');
    assert.equal(mdSkill.label, 'Clean Coder');

    // 2. Arbitrary asset upload & download (image, docx, 0-byte txt)
    const docxUpload = await ctx.app.inject({
      method: 'POST',
      url: '/api/assets',
      payload: { name: 'report.docx', dataBase64: Buffer.from('DOCX').toString('base64') },
    });
    assert.equal(docxUpload.statusCode, 201);
    const { asset: docx } = docxUpload.json() as { asset: { id: string; kind: string; localPath: string } };
    tempPaths.push(docx.localPath);
    assert.equal(docx.kind, 'file');

    const emptyTxt = await ctx.app.inject({
      method: 'POST',
      url: '/api/assets',
      payload: { name: 'empty.txt', dataBase64: '' },
    });
    assert.equal(emptyTxt.statusCode, 201);
    tempPaths.push((emptyTxt.json() as { asset: { localPath: string } }).asset.localPath);

    const directAsset = saveAssetFromBase64({ name: 'voice.mp3', dataBase64: 'AAA', assetsDir: tmpDir });
    assert.equal(directAsset.kind, 'audio');

    const dl = await ctx.app.inject({ method: 'GET', url: `/api/assets/${docx.id}/download` });
    assert.equal(dl.statusCode, 200);
    assert.equal(dl.payload, 'DOCX');

    // 3. Marketplace connectors & Gemini schema sanitization & compaction helpers
    const yt = CONNECTOR_MARKETPLACE.find((c) => c.id === 'mkt_youtube');
    const sb = CONNECTOR_MARKETPLACE.find((c) => c.id === 'mkt_supabase');
    assert.ok(yt && sb);
    assert.deepEqual(buildMcpConfigFromMarketplace(sb!, { SUPABASE_ACCESS_TOKEN: 'sbp_1' }).args, [
      '-y',
      '@supabase/mcp-server-supabase@latest',
      '--access-token',
      'sbp_1',
    ]);
    assert.equal(compactToolDescription('a'.repeat(200), 'fallback', 50).length, 50);
    const cleanedSchema = sanitizeSchemaForGemini({
      type: 'object',
      properties: { n: { type: 'integer', exclusiveMinimum: 0, $schema: 'http://json-schema.org/draft-07/schema#' } },
    });
    assert.equal((cleanedSchema.properties as Record<string, { minimum?: number }>).n.minimum, 0);
    assert.equal(compactJsonSchema({ type: 'object', additionalProperties: false, properties: {} }).additionalProperties, undefined);
    assert.equal(estimateModelCostUsd({ provider: 'openai', model: 'gpt-4o-mini', baseUrl: '', inputTokens: 1000, outputTokens: 1000 }).pricingStatus, 'metered');

    // 4. Saving a flow (PUT /api/flows/:id) MUST NOT abort/stop an active running run
    const createdFlow = await ctx.app.inject({
      method: 'POST',
      url: '/api/flows',
      payload: {
        name: 'Save Safety Flow',
        nodes: [
          { id: 't1', kind: 'trigger', label: 'API', glyph: 'api', x: 100, y: 100, triggerConfig: { type: 'api', hookSlug: 'save-safe' } },
          { id: 'a1', kind: 'agent', label: 'Agent 1', glyph: 'agent', x: 300, y: 100 },
        ],
        edges: [{ id: 'e1', from: 't1', to: 'a1' }],
      },
    });
    const flow = (createdFlow.json() as { flow: { id: string; name: string; nodes: FlowNode[]; edges: FlowEdge[] } }).flow;

    ctx.store.saveExecutionRun({
      id: 'run_live_guard',
      flowId: flow.id,
      flowName: flow.name,
      mode: 'one_shot',
      triggerSource: 'Studio',
      status: 'running',
      startedAt: new Date().toISOString(),
      finishedAt: null,
      totalLatencyMs: 0,
      currentStepIndex: 1,
      order: ['t1', 'a1'],
      steps: [],
      finalOutput: '',
    });

    const saveRes = await ctx.app.inject({
      method: 'PUT',
      url: `/api/flows/${flow.id}`,
      payload: { name: flow.name, nodes: flow.nodes, edges: flow.edges },
    });
    assert.equal(saveRes.statusCode, 200);
    const persistedRun = ctx.store.listExecutionRuns(flow.id, 5).find((r) => r.id === 'run_live_guard');
    assert.equal(persistedRun?.status, 'running');

    // Analytics & Readonly RBAC check
    const analyticsRes = await ctx.app.inject({ method: 'GET', url: `/api/flows/${flow.id}/analytics` });
    assert.equal(analyticsRes.statusCode, 200);
    assert.ok((analyticsRes.json() as { analytics: FlowAnalytics }).analytics);

    const roRes = await ctx.app.inject({ method: 'POST', url: '/api/users', payload: { name: 'Viewer', email: 'v@local', role: 'readonly' } });
    const roId = (roRes.json() as { user: { id: string } }).user.id;
    const forbidden = await ctx.app.inject({
      method: 'POST',
      url: '/api/flows',
      headers: { 'x-kinatik-user-id': roId },
      payload: { name: 'Blocked', nodes: [], edges: [] },
    });
    assert.equal(forbidden.statusCode, 403);
  } finally {
    await Promise.all(tempPaths.map((p) => fs.rm(p, { force: true }).catch(() => {})));
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    await ctx.app.close();
  }
});

test('Feedback rules enforce forward-path prerequisite, Agent-only endpoints, multi-agent connections, and loop limits', () => {
  const a1 = makeAgent('a1', 'Developer', 100);
  const a2 = makeAgent('a2', 'Reviewer', 300);
  const a3 = makeAgent('a3', 'Auditor', 500);
  const skill: FlowNode = { id: 'sk1', kind: 'skill', shape: 'square', label: 'Lint Skill', glyph: 'skill', x: 300, y: 240 };

  // No forward connection a1 -> a2 yet => feedback a2 -> a1 MUST fail.
  assert.equal(validateFeedbackConnection([a1, a2], [], 'a2', 'a1').valid, false);
  assert.throws(
    () =>
      validateFlowGraph(
        [a1, a2],
        [{ id: 'fb_orphan', from: 'a2', to: 'a1', edgeKind: 'feedback' }]
      ),
    /forward flow/i
  );

  // Skill/tool endpoints cannot connect feedback loops.
  assert.equal(
    validateFeedbackConnection([a1, skill], [{ id: 'f_sk', from: 'skill', to: 'a1' }], 'a1', 'sk1').valid,
    false
  );

  // Multi-agent Feedback: a2 can send feedback to a1, AND a3 can connect feedback to both a2 and a1.
  const fwdEdges: FlowEdge[] = [
    { id: 'f1', from: 'a1', to: 'a2' },
    { id: 'f2', from: 'a2', to: 'a3' },
  ];
  assert.equal(validateFeedbackConnection([a1, a2, a3], fwdEdges, 'a2', 'a1').valid, true);

  const multiFeedback: FlowEdge[] = [
    ...fwdEdges,
    { id: 'fb1', from: 'a2', to: 'a1', edgeKind: 'feedback', maxFeedbackLoops: 2 },
    { id: 'fb2', from: 'a3', to: 'a2', edgeKind: 'feedback', maxFeedbackLoops: 2 },
    { id: 'fb3', from: 'a3', to: 'a1', edgeKind: 'feedback', maxFeedbackLoops: 2 },
  ];
  assert.doesNotThrow(() => validateFlowGraph([a1, a2, a3], multiFeedback));

  // Duplicate identical feedback edge (a2 -> a1 twice) still fails cleanly.
  assert.equal(validateFeedbackConnection([a1, a2, a3], multiFeedback, 'a2', 'a1').valid, false);
});

test('WhatsApp default number matching and multi-recipient AI template connector work cleanly', async () => {
  // WhatsApp triggers ignore stale phone filters and always listen on the paired default number.
  assert.equal(
    matchesChatTrigger(
      { type: 'whatsapp', messageMatchMode: 'contains', messagePattern: 'deploy', whatsappPhone: '+911111111111' },
      '919999999999',
      'please deploy now'
    ),
    true
  );

  assert.equal(
    renderWhatsAppTemplate('Hi {{name}}, your order {{code}} is ready.', { name: 'Asha', code: '#42' }),
    'Hi Asha, your order #42 is ready.'
  );

  const sent: Array<{ to: string; text: string }> = [];
  const waBox = createWhatsAppConnectorToolbox({
    recipients: [
      { name: 'Priya', phone: '+919800000001' },
      { name: 'Rahul', phone: '+919800000002' },
    ],
    templateHint: 'Warm release announcement',
    sendMessage: async (to, text) => {
      sent.push({ to, text });
    },
  });

  const bulkOut = JSON.parse(
    await waBox.callTool('whatsapp_send_template_bulk', {
      template: 'Hello {{name}}, build {{ver}} is live!',
      default_variables: { ver: 'v2.4' },
    })
  ) as { sentCount: number; failedCount: number };

  assert.equal(bulkOut.sentCount, 2);
  assert.equal(bulkOut.failedCount, 0);
  assert.deepEqual(sent, [
    { to: '+919800000001', text: 'Hello Priya, build v2.4 is live!' },
    { to: '+919800000002', text: 'Hello Rahul, build v2.4 is live!' },
  ]);

  // Respect per-node tool allowlist cleanly.
  const restrictedBox = createWhatsAppConnectorToolbox({
    recipients: [],
    enabledTools: ['whatsapp_list_recipients'],
    sendMessage: async () => {},
  });
  assert.equal(restrictedBox.hasTool('whatsapp_send_template_bulk'), false);
  assert.equal(restrictedBox.hasTool('whatsapp_list_recipients'), true);
});

test('Email OAuth 2.0 PKCE, host resolution, friendly 535 diagnostics, and silent token refresh work cleanly', async () => {
  // 1. PKCE pair & id_token claim extraction
  const pkce = createPkcePair();
  assert.ok(pkce.codeVerifier.length >= 43);
  assert.ok(pkce.codeChallenge.length >= 43);
  assert.notEqual(pkce.codeVerifier, pkce.codeChallenge);

  const fakeIdPayload = Buffer.from(JSON.stringify({ email: 'ullas@outlook.com' }), 'utf8').toString('base64url');
  assert.equal(extractEmailFromIdToken(`hdr.${fakeIdPayload}.sig`), 'ullas@outlook.com');

  // 2. Host resolution: Outlook Personal -> smtp-mail.outlook.com, Work M365 -> smtp.office365.com, Gmail -> smtp.gmail.com
  const personalMs = resolveEmailHostsForOAuth('microsoft', 'ullas@outlook.com');
  assert.equal(personalMs.host, 'smtp-mail.outlook.com');
  assert.equal(personalMs.imapHost, 'outlook.office365.com');
  const workMs = resolveEmailHostsForOAuth('microsoft', 'ullas@contoso.com');
  assert.equal(workMs.host, 'smtp.office365.com');
  const gmailHosts = resolveEmailHostsForOAuth('google', 'ullas@gmail.com');
  assert.equal(gmailHosts.host, 'smtp.gmail.com');
  assert.equal(gmailHosts.imapHost, 'imap.gmail.com');

  // 3. Actionable 535 error translation
  assert.match(
    formatFriendlyEmailAuthError(
      new Error('Invalid login: 535 5.7.139 Authentication unsuccessful, basic authentication is disabled.'),
      'smtp-mail.outlook.com'
    ),
    /Sign in with Microsoft \(OAuth 2\.0\)/
  );
  assert.match(
    formatFriendlyEmailAuthError(
      new Error('Invalid login: 535-5.7.8 Username and Password not accepted ... BadCredentials'),
      'smtp.gmail.com'
    ),
    /16-character Google App Password/
  );

  // 4. Local mock OAuth2 token server + Fastify PKCE start -> callback + silent refresh
  let tokenCallCount = 0;
  let lastGrantType = '';
  const mockServer = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      tokenCallCount += 1;
      const body = new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
      lastGrantType = body.get('grant_type') || '';
      const header = Buffer.from(JSON.stringify({ alg: 'none' }), 'utf8').toString('base64url');
      const payload = Buffer.from(JSON.stringify({ preferred_username: 'personal@outlook.com' }), 'utf8').toString(
        'base64url'
      );
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          access_token: lastGrantType === 'refresh_token' ? 'ms_access_refreshed_2' : 'ms_access_initial_1',
          refresh_token: 'ms_refresh_persistent',
          expires_in: lastGrantType === 'refresh_token' ? 3600 : 1, // expire immediately for refresh test
          id_token: `${header}.${payload}.sig`,
        })
      );
    });
  });

  await new Promise<void>((resolve) => mockServer.listen(0, '127.0.0.1', resolve));
  const addr = mockServer.address();
  const mockPort = typeof addr === 'object' && addr ? addr.port : 0;
  const mockTokenUrl = `http://127.0.0.1:${mockPort}/token`;

  const oauthMgr = new EmailOAuthManager(mockTokenUrl, mockTokenUrl, mockTokenUrl);
  const ctx = await buildKinatikServer({ dbPath: ':memory:', emailOAuth: oauthMgr });

  try {
    const startRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/oauth/email/microsoft/start',
      payload: { clientId: 'test-ms-client-id-123' },
    });
    assert.equal(startRes.statusCode, 200);
    const startJson = startRes.json() as { ok: boolean; authUrl: string; redirectUri: string };
    assert.ok(startJson.authUrl.includes('login.microsoftonline.com'));
    assert.ok(startJson.authUrl.includes('code_challenge_method=S256'));
    const parsedState = new URL(startJson.authUrl).searchParams.get('state') ?? '';
    assert.ok(parsedState.length > 0);

    const cbRes = await ctx.app.inject({
      method: 'GET',
      url: `/api/oauth/email/microsoft/callback?code=demo_code_1&state=${encodeURIComponent(parsedState)}`,
    });
    assert.equal(cbRes.statusCode, 200);
    assert.match(cbRes.body, /personal@outlook\.com/);
    assert.equal(lastGrantType, 'authorization_code');

    const appsRes = await ctx.app.inject({ method: 'GET', url: '/api/connections/apps' });
    const appsPayload = appsRes.json() as {
      integrations: Array<{
        kind: string;
        status: string;
        config: Record<string, string>;
      }>;
    };
    const emailRow = appsPayload.integrations.find((a) => a.kind === 'email');
    assert.ok(emailRow);
    assert.equal(emailRow.status, 'connected');
    assert.equal(emailRow.config.authType, 'oauth2');
    assert.equal(emailRow.config.host, 'smtp-mail.outlook.com');
    assert.equal(emailRow.config.user, 'personal@outlook.com');

    // 5. Verify silent token refresh with expired accessToken directly through resolveSmtpAuthConfig / resolveImapAuthConfig
    const directStore = new KinatikStore(':memory:');
    directStore.upsertAppIntegration({
      kind: 'email',
      name: 'Email (SMTP / IMAP)',
      enabled: true,
      config: {
        authType: 'oauth2',
        oauthProvider: 'microsoft',
        microsoftClientId: 'test-ms-client-id-123',
        user: 'personal@outlook.com',
        imapUser: 'personal@outlook.com',
        tokenExpiresAt: String(Date.now() - 10_000),
      },
      secrets: {
        accessToken: 'stale_token',
        refreshToken: 'ms_refresh_persistent',
      },
      status: 'connected',
    });

    const smtpAuth = await resolveSmtpAuthConfig(directStore, directStore.getRawAppIntegration('email')!, oauthMgr);
    assert.deepEqual(smtpAuth, {
      type: 'OAuth2',
      user: 'personal@outlook.com',
      accessToken: 'ms_access_refreshed_2',
    });
    assert.equal(lastGrantType, 'refresh_token');

    // Subsequent IMAP call reuses the freshly persisted token without extra HTTP calls
    const countBeforeImap = tokenCallCount;
    const imapAuth = await resolveImapAuthConfig(directStore, directStore.getRawAppIntegration('email')!, oauthMgr);
    assert.deepEqual(imapAuth, {
      user: 'personal@outlook.com',
      accessToken: 'ms_access_refreshed_2',
    });
    assert.equal(tokenCallCount, countBeforeImap);
  } finally {
    await ctx.app.close();
    mockServer.closeAllConnections?.();
    await new Promise<void>((resolve) => mockServer.close(() => resolve()));
  }
});

test('Slack inbound normalization, token prefix checks, and YES confirmation trigger flow cleanly', async () => {
  // 1. Mention stripping & rich_text block extraction for exact/starts_with trigger matching
  assert.equal(normalizeSlackInboundText('<@U0CUDV6PEBW> run'), 'run');
  assert.equal(
    normalizeSlackInboundText('', [{ type: 'rich_text', elements: [{ elements: [{ text: '<@U123> deploy now' }] }] }]),
    'deploy now'
  );
  assert.equal(
    matchesChatTrigger(
      { type: 'slack', messageMatchMode: 'exact', messagePattern: 'run' },
      'C0123:U1',
      normalizeSlackInboundText('<@U0CUDV6PEBW> run')
    ),
    true
  );

  // 2. Test endpoint catches App ID / Bot ID pasted instead of xapp- / xoxb- tokens
  const ctx = await buildKinatikServer({ dbPath: ':memory:' });
  try {
    await ctx.app.inject({
      method: 'PUT',
      url: '/api/connections/apps/slack',
      payload: {
        name: 'Slack',
        enabled: true,
        config: { mode: 'socket_mode', defaultChannel: 'C0CUDUUJFU4' },
        secrets: { appToken: 'A0123456789', botToken: 'xoxb-fake' },
      },
    });
    const badPrefixRes = await ctx.app.inject({ method: 'POST', url: '/api/connections/apps/slack/test' });
    assert.equal(badPrefixRes.statusCode, 400);
    assert.match((badPrefixRes.json() as { error: string }).error, /xapp-/);

    // 2b. Admin requests receive saved app secrets so UI password inputs remain populated & revealable; non-admins do not
    const readonlyUser = ctx.store.createUser({ name: 'Viewer', email: 'viewer@localhost', role: 'readonly' });
    const adminAppsRes = await ctx.app.inject({ method: 'GET', url: '/api/connections/apps' });
    const adminSlack = (
      adminAppsRes.json() as { integrations: Array<{ kind: string; secrets?: Record<string, string> }> }
    ).integrations.find((x) => x.kind === 'slack');
    assert.equal(adminSlack?.secrets?.appToken, 'A0123456789');
    assert.equal(adminSlack?.secrets?.botToken, 'xoxb-fake');

    const viewerAppsRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/connections/apps',
      headers: { 'x-kinatik-user-id': readonlyUser.id },
    });
    const viewerSlack = (
      viewerAppsRes.json() as { integrations: Array<{ kind: string; secrets?: Record<string, string> }> }
    ).integrations.find((x) => x.kind === 'slack');
    assert.equal(viewerSlack?.secrets, undefined);

    // 3. Flow with Slack trigger waits for YES confirmation and launches run cleanly
    ctx.store.saveFlow({
      id: 'flow_slack_test',
      name: 'Slack Test Flow',
      description: '',
      category: 'Automation',
      status: 'draft',
      nodes: [
        {
          id: 't1',
          kind: 'trigger',
          label: 'Input Trigger',
          glyph: 'slack',
          x: 100,
          y: 100,
          triggerConfig: { type: 'slack', hookSlug: 'slack-run', messageMatchMode: 'contains', messagePattern: 'run' },
        },
        { id: 'o1', kind: 'output', label: 'Output Trigger', glyph: 'output', x: 300, y: 100, outputTarget: 'log' },
      ],
      edges: [{ id: 'e1', from: 't1', to: 'o1' }],
    });

    const firstMsg = await ctx.app.inject({
      method: 'POST',
      url: '/api/hooks/slack/slack-run',
      payload: { event: { channel: 'C0CUDUUJFU4', user: 'UUSER1', text: 'run' } },
    });
    assert.equal(firstMsg.statusCode, 200);
    assert.equal((firstMsg.json() as { action: string }).action, 'awaiting_confirmation');

    const confirmMsg = await ctx.app.inject({
      method: 'POST',
      url: '/api/hooks/slack/slack-run',
      payload: { event: { channel: 'C0CUDUUJFU4', user: 'UUSER1', text: 'YES' } },
    });
    assert.equal(confirmMsg.statusCode, 200);
    const confirmJson = confirmMsg.json() as { action: string; run: { id: string; status: string } | null };
    assert.equal(confirmJson.action, 'started');
    assert.ok(confirmJson.run);
    assert.equal(confirmJson.run.status, 'completed');
  } finally {
    await ctx.app.close();
  }
});

test('parseSimpleRawEmail decodes MIME base64 and quoted-printable text parts cleanly', () => {
  const b64Body = Buffer.from('Please run deployment now', 'utf8').toString('base64');
  const mimeBase64 = [
    'MIME-Version: 1.0',
    'Content-Type: multipart/alternative; boundary="bnd1"',
    '',
    '--bnd1',
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    b64Body,
    '--bnd1--',
  ].join('\r\n');

  const parsedB64 = parseSimpleRawEmail(Buffer.from(mimeBase64, 'utf8'), {
    from: [{ address: 'svenshine339@gmail.com' }],
    to: [{ address: 'ullasrrce@gmail.com' }],
    subject: 'test',
  });
  assert.equal(parsedB64.from, 'svenshine339@gmail.com');
  assert.equal(parsedB64.to, 'ullasrrce@gmail.com');
  assert.equal(parsedB64.body, 'Please run deployment now');

  const mimeQp = [
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: quoted-printable',
    '',
    'run=20the=20flow=0D=0Anow',
  ].join('\r\n');
  const parsedQp = parseSimpleRawEmail(Buffer.from(mimeQp, 'utf8'), { subject: 'qp' });
  assert.match(parsedQp.body, /run the flow\s+now/);
});

test('validateTriggerRules validates Email/Chat rules, catches bad regex & empty values, and flags legacy To rules', () => {
  // Blank optional primary From/Subject fields stay valid, while empty explicit additional Body filters fail
  const primaryBlankOk = validateTriggerRules({
    type: 'email',
    emailRules: [
      { id: 'er_primary_from', field: 'from', operator: 'equals', value: '' },
      { id: 'er_primary_subject', field: 'subject', operator: 'contains', value: 'deploy' },
    ],
  });
  assert.equal(primaryBlankOk.valid, true);

  const emptyEmailCheck = validateTriggerRules({
    type: 'email',
    emailRules: [{ id: 'r1', field: 'body', operator: 'contains', value: '   ' }],
  });
  assert.equal(emptyEmailCheck.valid, false);
  assert.match(emptyEmailCheck.errors[0] || '', /empty value/i);

  // Invalid regex is rejected cleanly
  const badRegexCheck = validateTriggerRules({
    type: 'email',
    emailRules: [{ id: 'r2', field: 'from', operator: 'regex', value: '[unclosed' }],
  });
  assert.equal(badRegexCheck.valid, false);
  assert.match(badRegexCheck.errors[0] || '', /invalid regex/i);

  // Legacy "to" field emits an actionable inbound-only warning while keeping validity
  const legacyToCheck = validateTriggerRules({
    type: 'email',
    emailRules: [{ id: 'r3', field: 'to', operator: 'contains', value: 'alias@company.com' }],
  });
  assert.equal(legacyToCheck.valid, true);
  assert.match(legacyToCheck.warnings[0] || '', /incoming "To" header/i);

  // Dry-run email matcher works identically to server matchesEmailRules
  assert.equal(
    evaluateEmailRules(
      {
        type: 'email',
        emailRuleMatch: 'all',
        emailRules: [
          { id: 'r4', field: 'from', operator: 'contains', value: 'svenshine339@gmail.com' },
          { id: 'r5', field: 'subject', operator: 'contains', value: 'test' },
        ],
      },
      { from: 'svenshine339@gmail.com', to: 'ullasrrce@gmail.com', subject: 'Test deploy', body: 'run' }
    ),
    true
  );

  // Chat pattern validation blocks empty pattern in 'contains' mode
  const badSlackCheck = validateTriggerRules({ type: 'slack', messageMatchMode: 'contains', messagePattern: '' });
  assert.equal(badSlackCheck.valid, false);
});

test('normalizeHandleConnection and normalizeFlowEdges flip reversed handle drags so forward & back-flow wiring work cleanly', () => {
  // Dragging from Agent 2 'in' dot to Agent 1 'out' dot flips to Agent 1 (out) -> Agent 2 (in)
  assert.deepEqual(
    normalizeHandleConnection({ source: 'ag_2', target: 'ag_1', sourceHandle: 'in', targetHandle: 'out' }),
    { source: 'ag_1', target: 'ag_2', sourceHandle: 'out', targetHandle: 'in' }
  );

  // Dragging from Agent attachment dot to Skill att_out flips cleanly
  assert.deepEqual(
    normalizeHandleConnection({ source: 'ag_1', target: 'sk_1', sourceHandle: 'att_5', targetHandle: 'att_out' }),
    { source: 'sk_1', target: 'ag_1', sourceHandle: 'att_out', targetHandle: 'att_5' }
  );

  // Stored reversed edge heals on normalizeFlowEdges(), enabling downstream Agent 2 -> Agent 1 back-flow
  const healed = normalizeFlowEdges([
    { id: 'e_rev', from: 'ag_2', to: 'ag_1', fromHandle: 'in', toHandle: 'out', edgeKind: 'forward' },
  ]);
  assert.equal(healed[0]!.from, 'ag_1');
  assert.equal(healed[0]!.to, 'ag_2');
  assert.equal(healed[0]!.fromHandle, 'out');
  assert.equal(healed[0]!.toHandle, 'in');

  const a1 = makeAgent('ag_1', 'Primary Agent');
  const a2 = makeAgent('ag_2', 'Code Agent');
  assert.equal(validateFeedbackConnection([a1, a2], healed, 'ag_2', 'ag_1').valid, true);
});

test('multi-agent fan-in executes all upstream branches before merge Agent and passes labeled inputs', async () => {
  let mergePrompt = '';
  const mockLlm = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
        messages: Array<{ role: string; content: string }>;
      };
      const userMsg = body.messages.find((m) => m.role === 'user')?.content || '';
      let reply = 'Default output';
      if (userMsg.includes('[FROM') && userMsg.includes('ANALYST AGENT') && userMsg.includes('CODER AGENT')) {
        mergePrompt = userMsg;
        reply = 'Merged synthesis output';
      } else if (!userMsg.includes('[FROM')) {
        // Distinguish first vs second branch cleanly by checking previous count or marker
        reply = userMsg.includes('BRANCH_A') ? 'Analyst branch result' : 'Coder branch result';
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          model: 'mock-fanin-model',
          choices: [{ message: { content: reply } }],
          usage: { prompt_tokens: 20, completion_tokens: 10, total_tokens: 30 },
        })
      );
    });
  });

  await new Promise<void>((resolve) => mockLlm.listen(0, '127.0.0.1', resolve));
  const port = (mockLlm.address() as { port: number }).port;
  const ctx = await buildKinatikServer({ dbPath: ':memory:' });
  try {
    const provRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/providers',
      payload: {
        name: 'FanIn Mock',
        kind: 'custom',
        baseUrl: `http://127.0.0.1:${port}/v1`,
        model: 'mock-fanin-model',
        apiKey: 'sk-mock',
        isDefault: true,
      },
    });
    const provId = (provRes.json() as { provider: { id: string } }).provider.id;

    const flow = ctx.store.saveFlow({
      id: 'flow_fanin_test',
      name: 'Multi-Agent Fan-In',
      description: '',
      category: 'Engineering',
      status: 'published',
      nodes: [
        { id: 'trig', kind: 'trigger', label: 'Input Trigger', glyph: 'api', x: 100, y: 200, triggerConfig: { type: 'api', hookSlug: 'fanin' } },
        { id: 'a1', kind: 'agent', label: 'Analyst Agent', glyph: 'agent', x: 300, y: 120, providerId: provId, userPrompt: 'BRANCH_A' },
        { id: 'a2', kind: 'agent', label: 'Coder Agent', glyph: 'coder', x: 300, y: 300, providerId: provId, userPrompt: 'BRANCH_B' },
        { id: 'a3', kind: 'agent', label: 'Merge Agent', glyph: 'agent', x: 520, y: 200, providerId: provId },
        { id: 'out', kind: 'output', label: 'Output Trigger', glyph: 'output', x: 740, y: 200, outputTarget: 'log' },
      ],
      edges: [
        { id: 'e1', from: 'trig', to: 'a1', fromHandle: 'out', toHandle: 'in' },
        { id: 'e2', from: 'trig', to: 'a2', fromHandle: 'out', toHandle: 'in' },
        { id: 'e3', from: 'a1', to: 'a3', fromHandle: 'out', toHandle: 'in' },
        { id: 'e4', from: 'a2', to: 'a3', fromHandle: 'out', toHandle: 'in' },
        { id: 'e5', from: 'a3', to: 'out', fromHandle: 'out', toHandle: 'in' },
      ],
    });

    const run = ctx.executor.startRun({ flow, mode: 'one_shot', inputPayload: 'Start task', dryRun: false });
    const done = await ctx.executor.waitForCompletion(run.id);

    assert.equal(done.status, 'completed');
    assert.ok(done.order.indexOf('a1') < done.order.indexOf('a3'));
    assert.ok(done.order.indexOf('a2') < done.order.indexOf('a3'));
    assert.match(mergePrompt, /\[FROM ANALYST AGENT\]:\s*Analyst branch result/);
    assert.match(mergePrompt, /\[FROM CODER AGENT\]:\s*Coder branch result/);
    assert.equal(done.finalOutput, 'Merged synthesis output');
  } finally {
    mockLlm.closeAllConnections?.();
    await new Promise<void>((resolve) => mockLlm.close(() => resolve()));
    await ctx.app.close();
  }
});

test('per-Agent AI parameters (temperature, topP, maxOutputTokens) propagate cleanly to LLM calls', async () => {
  let capturedBody: { temperature?: number; top_p?: number; max_tokens?: number } | null = null;
  const mockLlm = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      capturedBody = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
        temperature?: number;
        top_p?: number;
        max_tokens?: number;
      };
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          model: 'mock-tuned',
          choices: [{ message: { content: 'Tuned output' } }],
          usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
        })
      );
    });
  });

  await new Promise<void>((resolve) => mockLlm.listen(0, '127.0.0.1', resolve));
  const port = (mockLlm.address() as { port: number }).port;
  const ctx = await buildKinatikServer({ dbPath: ':memory:' });
  try {
    const provRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/providers',
      payload: {
        name: 'Tuned Mock',
        kind: 'custom',
        baseUrl: `http://127.0.0.1:${port}/v1`,
        model: 'mock-tuned',
        apiKey: 'sk-mock',
        isDefault: true,
      },
    });
    const provId = (provRes.json() as { provider: { id: string } }).provider.id;
    const flow = ctx.store.saveFlow({
      id: 'flow_params_test',
      name: 'Params Test',
      description: '',
      category: 'Automation',
      status: 'published',
      nodes: [
        { id: 't1', kind: 'trigger', label: 'Input Trigger', glyph: 'api', x: 100, y: 100, triggerConfig: { type: 'api', hookSlug: 'p' } },
        {
          id: 'a1',
          kind: 'agent',
          label: 'Creative Agent',
          glyph: 'agent',
          x: 300,
          y: 100,
          providerId: provId,
          temperature: 0.85,
          topP: 0.9,
          maxOutputTokens: 4096,
        },
        { id: 'o1', kind: 'output', label: 'Output Trigger', glyph: 'output', x: 500, y: 100, outputTarget: 'log' },
      ],
      edges: [
        { id: 'e1', from: 't1', to: 'a1' },
        { id: 'e2', from: 'a1', to: 'o1' },
      ],
    });

    const run = ctx.executor.startRun({ flow, mode: 'one_shot', inputPayload: 'Hi', dryRun: false });
    const done = await ctx.executor.waitForCompletion(run.id);
    assert.equal(done.status, 'completed');
    assert.ok(capturedBody);
    assert.equal((capturedBody as { temperature?: number }).temperature, 0.85);
    assert.equal((capturedBody as { top_p?: number }).top_p, 0.9);
    assert.equal((capturedBody as { max_tokens?: number }).max_tokens, 4096);
  } finally {
    mockLlm.closeAllConnections?.();
    await new Promise<void>((resolve) => mockLlm.close(() => resolve()));
    await ctx.app.close();
  }
});

test('Signup defaults creator to Admin, supports Admin invites with email/password, password reset, role promotion, and session security', async () => {
  const ctx = await buildKinatikServer({ dbPath: ':memory:' });

  try {
    // 1. Pre-existing flow remains accessible once a user signs up
    const preFlowRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/flows',
      payload: { name: 'Existing Workspace Flow', nodes: [], edges: [] },
    });
    assert.equal(preFlowRes.statusCode, 201);

    // 2. Public signup defaults creator account role to admin and issues session token
    const signupRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/signup',
      payload: { name: 'Ullas Creator', email: 'Ullas@Example.com', password: 'creator-password-1' },
    });
    assert.equal(signupRes.statusCode, 201);
    const { user: creator, sessionToken: creatorToken } = signupRes.json() as {
      user: { id: string; email: string; role: string; hasPassword?: boolean };
      sessionToken: string;
    };
    assert.equal(creator.role, 'admin');
    assert.equal(creator.email, 'ullas@example.com');
    assert.equal(creator.hasPassword, true);
    assert.ok(creatorToken.startsWith('kns_'));

    // Duplicate email signup is rejected with 409
    const dupRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/signup',
      payload: { name: 'Dup', email: 'ullas@example.com', password: 'other-password' },
    });
    assert.equal(dupRes.statusCode, 409);

    // Authenticated Admin still sees previously saved workspace flows
    const meRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { 'x-kinatik-session': creatorToken },
    });
    assert.equal(meRes.statusCode, 200);
    assert.equal((meRes.json() as { user: { id: string } }).user.id, creator.id);

    const flowsRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/flows',
      headers: { 'x-kinatik-session': creatorToken },
    });
    assert.ok((flowsRes.json() as { flows: Array<{ name: string }> }).flows.some((f) => f.name === 'Existing Workspace Flow'));

    // 3. Admin invites teammate with email, password, and editor role
    const inviteRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/users',
      headers: { 'x-kinatik-session': creatorToken },
      payload: { name: 'Teammate', email: 'invitee@example.com', role: 'editor', password: 'initial-invite-pw' },
    });
    assert.equal(inviteRes.statusCode, 201);
    const invitee = (inviteRes.json() as { user: { id: string; role: string; email: string } }).user;
    assert.equal(invitee.role, 'editor');

    // Invited user logs in with the admin-created email & password
    const loginRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'invitee@example.com', password: 'initial-invite-pw' },
    });
    assert.equal(loginRes.statusCode, 200);
    const { sessionToken: inviteeToken } = loginRes.json() as { sessionToken: string };

    // Non-admin invited user cannot spoof x-kinatik-user-id to perform Admin actions
    const spoofAdminRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/users',
      headers: { 'x-kinatik-session': inviteeToken, 'x-kinatik-user-id': creator.id },
      payload: { name: 'Rogue', email: 'rogue@example.com', role: 'admin', password: 'password123' },
    });
    assert.equal(spoofAdminRes.statusCode, 403);

    // 4. Admin changes invited user's password; old password fails and new password logs in cleanly
    const resetRes = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/users/${invitee.id}/password`,
      headers: { 'x-kinatik-session': creatorToken },
      payload: { password: 'updated-admin-pw' },
    });
    assert.equal(resetRes.statusCode, 200);

    const oldPwFail = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'invitee@example.com', password: 'initial-invite-pw' },
    });
    assert.equal(oldPwFail.statusCode, 401);

    const newPwOk = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'invitee@example.com', password: 'updated-admin-pw' },
    });
    assert.equal(newPwOk.statusCode, 200);
    const { sessionToken: updatedInviteeToken } = newPwOk.json() as { sessionToken: string };

    // 5. Admin promotes invited user to Admin too; promoted user can now create accounts
    const promoteRes = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/users/${invitee.id}`,
      headers: { 'x-kinatik-session': creatorToken },
      payload: { role: 'admin' },
    });
    assert.equal(promoteRes.statusCode, 200);
    assert.equal((promoteRes.json() as { user: { role: string } }).user.role, 'admin');

    const secondInvite = await ctx.app.inject({
      method: 'POST',
      url: '/api/users',
      headers: { 'x-kinatik-session': updatedInviteeToken },
      payload: { name: 'Viewer', email: 'viewer2@example.com', role: 'readonly', password: 'viewer-pw-1' },
    });
    assert.equal(secondInvite.statusCode, 201);

    // 6. Logout revokes session token
    await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/logout',
      headers: { 'x-kinatik-session': updatedInviteeToken },
    });
    const afterLogoutMe = await ctx.app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { 'x-kinatik-session': updatedInviteeToken },
    });
    assert.equal((afterLogoutMe.json() as { user: unknown }).user, null);
  } finally {
    await ctx.app.close();
  }
});
