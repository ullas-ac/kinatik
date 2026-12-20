import {
  AppIntegrationKind,
  AppIntegrationRecord,
  ExecutionMode,
  ExecutionRun,
  FlowAnalytics,
  FlowAsset,
  FlowListItem,
  FlowRecord,
  LibraryItem,
  McpConnectionRecord,
  ProviderConfig,
  ProviderKind,
  WorkspaceApiKey,
  WorkspaceRole,
  WorkspaceUser,
} from '../shared/types';

const SESSION_STORAGE_KEY = 'kinatik_session_token';

let activeUserIdHeader = '';
let sessionTokenHeader =
  typeof window !== 'undefined' ? window.localStorage.getItem(SESSION_STORAGE_KEY) || '' : '';

export function setActiveUserHeader(userId: string): void {
  activeUserIdHeader = userId;
}

export function setSessionTokenHeader(token: string): void {
  sessionTokenHeader = token;
  if (typeof window !== 'undefined') {
    if (token) {
      window.localStorage.setItem(SESSION_STORAGE_KEY, token);
    } else {
      window.localStorage.removeItem(SESSION_STORAGE_KEY);
    }
  }
}

async function apiFetch<T>(url: string, init: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = {
    ...(init.body ? { 'Content-Type': 'application/json' } : {}),
    ...(sessionTokenHeader ? { 'x-kinatik-session': sessionTokenHeader } : {}),
    ...(activeUserIdHeader ? { 'x-kinatik-user-id': activeUserIdHeader } : {}),
    ...(init.headers as Record<string, string> | undefined),
  };
  const res = await fetch(url, { ...init, headers });
  const data = (await res.json().catch(() => ({}))) as { error?: string } & T;
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

export interface SettingsResponse {
  providers: ProviderConfig[];
  apiKeys: WorkspaceApiKey[];
  users: WorkspaceUser[];
  activeUserId: string | null;
  theme: 'dark' | 'light';
}

export const api = {
  getOverview: () => apiFetch<{ flows: FlowListItem[] }>('/api/overview'),
  getFlow: (id: string) => apiFetch<{ flow: FlowRecord }>(`/api/flows/${encodeURIComponent(id)}`),
  createFlow: (flow: Partial<FlowRecord> & { name: string }) =>
    apiFetch<{ flow: FlowRecord }>('/api/flows', { method: 'POST', body: JSON.stringify(flow) }),
  saveFlow: (flow: FlowRecord) =>
    apiFetch<{ flow: FlowRecord }>(`/api/flows/${encodeURIComponent(flow.id)}`, {
      method: 'PUT',
      body: JSON.stringify(flow),
    }),
  deleteFlow: (id: string) =>
    apiFetch<{ deleted: boolean }>(`/api/flows/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  exportFlow: (id: string) =>
    apiFetch<{ format: string; flow: FlowRecord }>(`/api/flows/${encodeURIComponent(id)}/export`),
  importFlow: (payload: unknown) =>
    apiFetch<{ flow: FlowRecord }>('/api/flows/import', { method: 'POST', body: JSON.stringify(payload) }),

  runFlow: (
    id: string,
    opts: { mode: ExecutionMode; startNodeId?: string; inputPayload?: unknown; dryRun?: boolean }
  ) =>
    apiFetch<{ run: ExecutionRun }>(`/api/flows/${encodeURIComponent(id)}/run`, {
      method: 'POST',
      body: JSON.stringify(opts),
    }),
  listRuns: (flowId: string) =>
    apiFetch<{ runs: ExecutionRun[] }>(`/api/flows/${encodeURIComponent(flowId)}/runs`),
  getFlowAnalytics: (flowId: string) =>
    apiFetch<{ analytics: FlowAnalytics }>(`/api/flows/${encodeURIComponent(flowId)}/analytics`),
  stepRun: (runId: string) =>
    apiFetch<{ run: ExecutionRun }>(`/api/runs/${encodeURIComponent(runId)}/step`, { method: 'POST' }),
  stopRun: (runId: string) =>
    apiFetch<{ run: ExecutionRun }>(`/api/runs/${encodeURIComponent(runId)}/stop`, { method: 'POST' }),
  stopFlowRuns: (flowId: string) =>
    apiFetch<{ stoppedCount: number; run: ExecutionRun | null }>(
      `/api/flows/${encodeURIComponent(flowId)}/stop`,
      { method: 'POST' }
    ),

  listLibrary: () => apiFetch<{ items: LibraryItem[] }>('/api/library'),
  createLibraryItem: (item: Omit<LibraryItem, 'id' | 'createdAt'>) =>
    apiFetch<{ item: LibraryItem }>('/api/library', { method: 'POST', body: JSON.stringify(item) }),
  deleteLibraryItem: (id: string) =>
    apiFetch<{ deleted: boolean }>(`/api/library/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  testMcp: (mcpConfig: unknown) =>
    apiFetch<{ ok: boolean; output: string; toolsDiscovered: string[] }>('/api/mcp/test', {
      method: 'POST',
      body: JSON.stringify(mcpConfig),
    }),
  uploadAsset: (payload: { name: string; mimeType?: string; dataBase64: string }) =>
    apiFetch<{ asset: FlowAsset }>('/api/assets', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  listAssets: () => apiFetch<{ assets: FlowAsset[] }>('/api/assets'),
  getAssetDownloadUrl: (assetId: string) => `/api/assets/${encodeURIComponent(assetId)}/download`,
  importGithubSkill: (url: string) =>
    apiFetch<{ parsed: { label: string; subtitle: string; fullText: string; format: 'markdown'; sourceUrl: string } }>(
      '/api/skills/import-github',
      {
        method: 'POST',
        body: JSON.stringify({ url }),
      }
    ),

  getSettings: () => apiFetch<SettingsResponse>('/api/settings'),
  savePreferences: (prefs: { activeUserId?: string; theme?: 'dark' | 'light' }) =>
    apiFetch<{ activeUserId: string | null; theme: 'dark' | 'light' }>('/api/settings/preferences', {
      method: 'PUT',
      body: JSON.stringify(prefs),
    }),
  upsertProvider: (provider: {
    id?: string;
    name: string;
    kind: ProviderKind;
    baseUrl: string;
    model: string;
    apiKey?: string;
    cloneKeyFromProviderId?: string;
    isDefault?: boolean;
  }) => apiFetch<{ provider: ProviderConfig }>('/api/providers', { method: 'POST', body: JSON.stringify(provider) }),
  getProviderDetail: (id: string) =>
    apiFetch<{ provider: ProviderConfig }>(`/api/providers/${encodeURIComponent(id)}`),
  testProvider: (id: string) =>
    apiFetch<{ ok: boolean; reply: string; model: string }>(`/api/providers/${encodeURIComponent(id)}/test`, {
      method: 'POST',
    }),
  testDraftProvider: (payload: {
    providerId?: string;
    cloneKeyFromProviderId?: string;
    name?: string;
    kind: ProviderKind;
    baseUrl: string;
    model: string;
    apiKey?: string;
  }) =>
    apiFetch<{ ok: boolean; reply: string; model: string }>('/api/providers/test', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  listProviderModels: (payload: {
    providerId?: string;
    cloneKeyFromProviderId?: string;
    kind: ProviderKind;
    baseUrl: string;
    apiKey?: string;
  }) =>
    apiFetch<{ models: string[] }>('/api/providers/models', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  deleteProvider: (id: string) =>
    apiFetch<{ deleted: boolean }>(`/api/providers/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  createApiKey: (name: string) =>
    apiFetch<{ key: WorkspaceApiKey; plaintextKey: string }>('/api/api-keys', {
      method: 'POST',
      body: JSON.stringify({ name }),
    }),
  deleteApiKey: (id: string) =>
    apiFetch<{ deleted: boolean }>(`/api/api-keys/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  getAuthMe: () =>
    apiFetch<{ user: WorkspaceUser | null; hasPasswordAccounts: boolean }>('/api/auth/me'),
  signup: (payload: { name: string; email: string; password: string }) =>
    apiFetch<{ user: WorkspaceUser; sessionToken: string }>('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  login: (payload: { email: string; password: string }) =>
    apiFetch<{ user: WorkspaceUser; sessionToken: string }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  logout: () => apiFetch<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),
  changeOwnPassword: (payload: { currentPassword: string; newPassword: string }) =>
    apiFetch<{ ok: boolean; user: WorkspaceUser | null }>('/api/auth/change-password', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  createUser: (user: { name: string; email: string; role: WorkspaceRole; password?: string }) =>
    apiFetch<{ user: WorkspaceUser }>('/api/users', { method: 'POST', body: JSON.stringify(user) }),
  updateUserRole: (id: string, role: WorkspaceRole) =>
    apiFetch<{ user: WorkspaceUser }>(`/api/users/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ role }),
    }),
  updateUserPassword: (id: string, password: string) =>
    apiFetch<{ ok: boolean; user: WorkspaceUser }>(`/api/users/${encodeURIComponent(id)}/password`, {
      method: 'PATCH',
      body: JSON.stringify({ password }),
    }),
  deleteUser: (id: string) =>
    apiFetch<{ deleted: boolean }>(`/api/users/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  triggerLocalHook: (slug: string, payload: unknown, dryRun: boolean, apiKey?: string) =>
    apiFetch<{ run: ExecutionRun }>(`/api/hooks/${encodeURIComponent(slug)}`, {
      method: 'POST',
      headers: {
        'x-kinatik-dry-run': dryRun ? 'true' : 'false',
        ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
      },
      body: JSON.stringify(payload),
    }),

  getMcpConnections: () =>
    apiFetch<{ connections: McpConnectionRecord[]; configJson: string }>('/api/connections/mcp'),
  installMcpConnector: (payload: { name: string; config: unknown; testOnSave?: boolean }) =>
    apiFetch<{ connection: McpConnectionRecord; connections: McpConnectionRecord[]; configJson: string }>(
      '/api/connections/mcp/install',
      { method: 'POST', body: JSON.stringify(payload) }
    ),
  syncMcpJson: (configJson: string, testOnSave = true) =>
    apiFetch<{ connections: McpConnectionRecord[]; synced: McpConnectionRecord[]; configJson?: string }>(
      '/api/connections/mcp/sync',
      { method: 'POST', body: JSON.stringify({ configJson, testOnSave }) }
    ),
  testMcpConnection: (id: string) =>
    apiFetch<{ ok: boolean; connection: McpConnectionRecord }>(
      `/api/connections/mcp/${encodeURIComponent(id)}/test`,
      { method: 'POST' }
    ),
  updateMcpEnabledTools: (id: string, enabledTools: string[] | null) =>
    apiFetch<{ connection: McpConnectionRecord; connections: McpConnectionRecord[] }>(
      `/api/connections/mcp/${encodeURIComponent(id)}/tools`,
      { method: 'PATCH', body: JSON.stringify({ enabledTools }) }
    ),
  deleteMcpConnection: (id: string) =>
    apiFetch<{ deleted: boolean }>(`/api/connections/mcp/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  getAppIntegrations: () =>
    apiFetch<{
      integrations: AppIntegrationRecord[];
      listeners?: {
        slackSocket: string;
        slackError: string | null;
        slackLastEventAt?: string | null;
        slackLastEventPreview?: string | null;
        emailImapActive: boolean;
        emailConnectedMailbox?: string | null;
        emailLastPollAt?: string | null;
        emailLastPollError?: string | null;
        emailLastEventPreview?: string | null;
      };
    }>('/api/connections/apps'),
  saveAppIntegration: (
    kind: AppIntegrationKind,
    payload: { name: string; enabled: boolean; config: Record<string, string>; secrets?: Record<string, string> }
  ) =>
    apiFetch<{
      integration: AppIntegrationRecord;
      listeners?: {
        slackSocket: string;
        slackError: string | null;
        slackLastEventAt?: string | null;
        slackLastEventPreview?: string | null;
        emailImapActive: boolean;
        emailConnectedMailbox?: string | null;
        emailLastPollAt?: string | null;
        emailLastPollError?: string | null;
        emailLastEventPreview?: string | null;
      };
    }>(`/api/connections/apps/${encodeURIComponent(kind)}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  testAppIntegration: (kind: AppIntegrationKind) =>
    apiFetch<{
      ok: boolean;
      integration: AppIntegrationRecord;
      listeners?: {
        slackSocket: string;
        slackError: string | null;
        slackLastEventAt?: string | null;
        slackLastEventPreview?: string | null;
        emailImapActive: boolean;
        emailConnectedMailbox?: string | null;
        emailLastPollAt?: string | null;
        emailLastPollError?: string | null;
        emailLastEventPreview?: string | null;
      };
    }>(
      `/api/connections/apps/${encodeURIComponent(kind)}/test`,
      { method: 'POST' }
    ),

  getEmailOAuthStatus: () =>
    apiFetch<{ googleConfigured: boolean; microsoftConfigured: boolean }>('/api/oauth/email/status'),
  startEmailOAuth: (
    provider: 'google' | 'microsoft',
    payload: { clientId?: string; clientSecret?: string; emailHint?: string }
  ) =>
    apiFetch<{ ok: boolean; authUrl: string; redirectUri: string }>(
      `/api/oauth/email/${encodeURIComponent(provider)}/start`,
      { method: 'POST', body: JSON.stringify(payload) }
    ),
  startMicrosoftDeviceOAuth: (clientId?: string) =>
    apiFetch<{
      ok: boolean;
      deviceCode: string;
      userCode: string;
      verificationUri: string;
      message: string;
      intervalSec: number;
    }>('/api/oauth/email/microsoft/device-start', {
      method: 'POST',
      body: JSON.stringify({ clientId }),
    }),
  pollMicrosoftDeviceOAuth: (deviceCode: string) =>
    apiFetch<{ status: 'pending' | 'connected' | 'error'; email?: string; error?: string }>(
      '/api/oauth/email/microsoft/device-poll',
      { method: 'POST', body: JSON.stringify({ deviceCode }) }
    ),

  getWhatsAppStatus: () =>
    apiFetch<{ status: string; phoneNumber: string | null; qrDataUrl: string | null; lastError: string | null }>(
      '/api/connections/whatsapp/status'
    ),
  connectWhatsApp: () =>
    apiFetch<{ status: string; phoneNumber: string | null; qrDataUrl: string | null; lastError: string | null }>(
      '/api/connections/whatsapp/connect',
      { method: 'POST' }
    ),
  disconnectWhatsApp: (logout = false) =>
    apiFetch<{ status: string; phoneNumber: string | null; qrDataUrl: string | null; lastError: string | null }>(
      '/api/connections/whatsapp/disconnect',
      { method: 'POST', body: JSON.stringify({ logout }) }
    ),
  sendWhatsAppMessage: (message: string, to?: string) =>
    apiFetch<{ ok: boolean }>('/api/connections/whatsapp/send', {
      method: 'POST',
      body: JSON.stringify({ ...(to ? { to } : {}), message }),
    }),
};

export function subscribeRunStream(runId: string, onUpdate: (run: ExecutionRun) => void): () => void {
  const runEventSource = new EventSource(`/api/runs/${encodeURIComponent(runId)}/stream`);
  runEventSource.onmessage = (evt) => {
    try {
      const run = JSON.parse(evt.data) as ExecutionRun;
      onUpdate(run);
      if (run.status === 'completed' || run.status === 'error' || run.status === 'stopped') {
        runEventSource.close();
      }
    } catch {
      // Ignore malformed heartbeat chunks.
    }
  };
  runEventSource.onerror = () => {
    runEventSource.close();
  };
  return () => runEventSource.close();
}

/**
 * Subscribe to real-time execution updates for a flow across all trigger sources
 * (WhatsApp, Teams, Slack, Email, Schedules, and Local API hooks).
 */
export function subscribeFlowStream(flowId: string, onUpdate: (run: ExecutionRun) => void): () => void {
  const flowEventSource = new EventSource(`/api/flows/${encodeURIComponent(flowId)}/stream`);
  flowEventSource.onmessage = (evt) => {
    try {
      const run = JSON.parse(evt.data) as ExecutionRun;
      onUpdate(run);
    } catch {
      // Ignore malformed heartbeat chunks.
    }
  };
  return () => flowEventSource.close();
}

/**
 * Encode one or more browser File objects as base64 and upload them via `POST /api/assets`.
 */
export async function uploadBrowserFiles(files: File[]): Promise<FlowAsset[]> {
  const uploaded: FlowAsset[] = [];
  for (const file of files) {
    const dataBase64 = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const raw = typeof reader.result === 'string' ? reader.result : '';
        const idx = raw.indexOf(',');
        resolve(idx >= 0 ? raw.slice(idx + 1) : raw);
      };
      reader.onerror = () => reject(new Error(`Failed to read ${file.name}`));
      reader.readAsDataURL(file);
    });
    const res = await api.uploadAsset({
      name: file.name,
      mimeType: file.type || undefined,
      dataBase64,
    });
    uploaded.push(res.asset);
  }
  return uploaded;
}
