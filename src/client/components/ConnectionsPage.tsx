import {
  AlertCircle,
  BookOpen,
  Brain,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Container,
  Database,
  ExternalLink,
  Eye,
  EyeOff,
  FolderOpen,
  Globe,
  HardDrive,
  Hash,
  KeyRound,
  Layers,
  Loader2,
  Mail,
  MapPin,
  MessageSquare,
  Plug,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Store,
  Ticket,
  Trash2,
  Users,
  Video,
  Webhook,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  buildMcpConfigFromMarketplace,
  CONNECTOR_MARKETPLACE,
  MarketplaceCategory,
  MarketplaceConnectorSpec,
} from '../../shared/connectorsCatalog';
import {
  AppIntegrationKind,
  AppIntegrationRecord,
  McpConnectionRecord,
  WorkspaceUser,
} from '../../shared/types';
import { api } from '../api';
import { AppHeader, AppPage } from './AppHeader';

interface ConnectionsPageProps {
  activeUser: WorkspaceUser | null;
  theme: 'dark' | 'light';
  hasCurrentFlow: boolean;
  onToggleTheme: () => void;
  onSignOut?: () => void;
  onNavigate: (page: AppPage) => void;
  onLibraryChanged: () => Promise<void>;
}

type EmailPresetId = 'gmail' | 'outlook' | 'icloud' | 'yahoo' | 'custom';

const EMAIL_PRESETS: Record<
  Exclude<EmailPresetId, 'custom'>,
  {
    label: string;
    domains: string[];
    host: string;
    port: string;
    secure: string;
    imapHost: string;
    imapPort: string;
    imapSecure: string;
    hint: string;
  }
> = {
  gmail: {
    label: 'Gmail',
    domains: ['gmail.com', 'googlemail.com'],
    host: 'smtp.gmail.com',
    port: '587',
    secure: 'false',
    imapHost: 'imap.gmail.com',
    imapPort: '993',
    imapSecure: 'true',
    hint: 'Use a 16-character Google App Password (SMTP & IMAP auto-configured).',
  },
  outlook: {
    label: 'Outlook',
    domains: ['outlook.com', 'hotmail.com', 'live.com', 'msn.com', 'office365.com'],
    host: 'smtp-mail.outlook.com',
    port: '587',
    secure: 'false',
    imapHost: 'outlook.office365.com',
    imapPort: '993',
    imapSecure: 'true',
    hint: 'Microsoft blocks passwords & App Passwords on Outlook/Hotmail. Sign in with Microsoft OAuth 2.0.',
  },
  icloud: {
    label: 'iCloud',
    domains: ['icloud.com', 'me.com', 'mac.com'],
    host: 'smtp.mail.me.com',
    port: '587',
    secure: 'false',
    imapHost: 'imap.mail.me.com',
    imapPort: '993',
    imapSecure: 'true',
    hint: 'Use your Apple ID email + an Apple app-specific password (appleid.apple.com).',
  },
  yahoo: {
    label: 'Yahoo',
    domains: ['yahoo.com', 'ymail.com'],
    host: 'smtp.mail.yahoo.com',
    port: '465',
    secure: 'true',
    imapHost: 'imap.mail.yahoo.com',
    imapPort: '993',
    imapSecure: 'true',
    hint: 'Use a Yahoo Mail app password (SSL 465 / IMAP 993 auto-configured).',
  },
};

function detectEmailPreset(host?: string, emailAddr?: string): EmailPresetId {
  const normalizedHost = (host || '').trim().toLowerCase();
  for (const [id, spec] of Object.entries(EMAIL_PRESETS) as Array<[Exclude<EmailPresetId, 'custom'>, (typeof EMAIL_PRESETS)['gmail']]>) {
    if (normalizedHost === spec.host) return id;
  }
  const domain = (emailAddr || '').split('@')[1]?.trim().toLowerCase() ?? '';
  if (domain) {
    for (const [id, spec] of Object.entries(EMAIL_PRESETS) as Array<[Exclude<EmailPresetId, 'custom'>, (typeof EMAIL_PRESETS)['gmail']]>) {
      if (spec.domains.includes(domain)) return id;
    }
  }
  return normalizedHost ? 'custom' : 'gmail';
}

/**
 * Dedicated full-page Connector Marketplace, unified Added Connectors directory,
 * IDE-style custom MCP configuration, and Messaging/Mail channel setup.
 */
export function ConnectionsPage({
  activeUser,
  theme,
  hasCurrentFlow,
  onToggleTheme,
  onSignOut,
  onNavigate,
  onLibraryChanged,
}: ConnectionsPageProps) {
  const [tab, setTab] = useState<'marketplace' | 'added' | 'mcp' | 'apps'>('marketplace');
  const [mktCategory, setMktCategory] = useState<'all' | MarketplaceCategory>('all');
  const [mktSearch, setMktSearch] = useState('');
  const [setupSpecId, setSetupSpecId] = useState<string | null>(null);
  const [mktFields, setMktFields] = useState<Record<string, Record<string, string>>>({});
  const [mktBusyId, setMktBusyId] = useState<string | null>(null);
  const [mktFeedback, setMktFeedback] = useState<{ text: string; isError: boolean } | null>(null);

  const [mcpList, setMcpList] = useState<McpConnectionRecord[]>([]);
  const [configJson, setConfigJson] = useState('{\n  "mcpServers": {}\n}');
  const [mcpBusy, setMcpBusy] = useState(false);
  const [mcpStatus, setMcpStatus] = useState<string | null>(null);
  const [mcpError, setMcpError] = useState<string | null>(null);
  const [newMcpName, setNewMcpName] = useState('');
  const [newMcpTransport, setNewMcpTransport] = useState<'stdio' | 'http'>('stdio');
  const [newMcpCommand, setNewMcpCommand] = useState('');
  const [newMcpUrl, setNewMcpUrl] = useState('');

  const [integrations, setIntegrations] = useState<AppIntegrationRecord[]>([]);
  const [listeners, setListeners] = useState<{
    slackSocket: string;
    slackError: string | null;
    slackLastEventAt?: string | null;
    slackLastEventPreview?: string | null;
    emailImapActive: boolean;
    emailConnectedMailbox?: string | null;
    emailLastPollAt?: string | null;
    emailLastPollError?: string | null;
    emailLastEventPreview?: string | null;
  }>({
    slackSocket: 'disconnected',
    slackError: null,
    slackLastEventAt: null,
    slackLastEventPreview: null,
    emailImapActive: false,
    emailConnectedMailbox: null,
    emailLastPollAt: null,
    emailLastPollError: null,
    emailLastEventPreview: null,
  });
  const [appForms, setAppForms] = useState<
    Record<string, { enabled: boolean; config: Record<string, string>; secrets: Record<string, string> }>
  >({});
  const [appMsg, setAppMsg] = useState<Record<string, string>>({});
  const [appBusy, setAppBusy] = useState<Record<string, boolean>>({});

  const [waSession, setWaSession] = useState<{
    status: string;
    phoneNumber: string | null;
    qrDataUrl: string | null;
    lastError: string | null;
  }>({ status: 'disconnected', phoneNumber: null, qrDataUrl: null, lastError: null });
  const [waTestMsg, setWaTestMsg] = useState('');
  const [emailPreset, setEmailPreset] = useState<EmailPresetId>('gmail');
  const [gmailAuthMode, setGmailAuthMode] = useState<'oauth2' | 'app_password'>('app_password');
  const [emailOAuthEnv, setEmailOAuthEnv] = useState<{ googleConfigured: boolean; microsoftConfigured: boolean }>({
    googleConfigured: false,
    microsoftConfigured: false,
  });
  const [oauthSetupOpen, setOauthSetupOpen] = useState(false);
  const [oauthBusy, setOauthBusy] = useState(false);
  const [msDeviceFlow, setMsDeviceFlow] = useState<{
    deviceCode: string;
    userCode: string;
    verificationUri: string;
    message: string;
  } | null>(null);
  const [emailAdvancedOpen, setEmailAdvancedOpen] = useState(false);
  const [expandedMcpToolsId, setExpandedMcpToolsId] = useState<string | null>(null);
  const [savingToolsId, setSavingToolsId] = useState<string | null>(null);
  const [revealedSecrets, setRevealedSecrets] = useState<Record<string, boolean>>({});

  const canEdit = !activeUser || activeUser.role === 'admin' || activeUser.role === 'editor';

  const loadData = useCallback(async () => {
    const [mcpRes, appsRes, waRes, oauthRes] = await Promise.all([
      api.getMcpConnections(),
      api.getAppIntegrations(),
      api.getWhatsAppStatus(),
      api.getEmailOAuthStatus().catch(() => ({ googleConfigured: false, microsoftConfigured: false })),
    ]);
    setMcpList(mcpRes.connections);
    setConfigJson(mcpRes.configJson);
    setIntegrations(appsRes.integrations);
    if (appsRes.listeners) setListeners(appsRes.listeners);
    setWaSession(waRes);
    setEmailOAuthEnv(oauthRes);
    const nextForms: Record<
      string,
      { enabled: boolean; config: Record<string, string>; secrets: Record<string, string> }
    > = {};
    for (const item of appsRes.integrations) {
      nextForms[item.kind] = {
        enabled: item.enabled,
        config: { ...item.config },
        secrets: { ...(item.secrets ?? {}) },
      };
    }
    setAppForms(nextForms);
    const savedEmail = nextForms.email?.config;
    const detected = detectEmailPreset(savedEmail?.host, savedEmail?.user);
    setEmailPreset(detected);
    if (savedEmail?.authType === 'oauth2' && savedEmail?.oauthProvider === 'google') {
      setGmailAuthMode('oauth2');
    } else if (oauthRes.googleConfigured && savedEmail?.authType !== 'password') {
      setGmailAuthMode('oauth2');
    }
    if (detected === 'custom') setEmailAdvancedOpen(true);
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  // Listen for OAuth popup completion callback from /api/oauth/email/:provider/callback.
  useEffect(() => {
    const onMsg = (evt: MessageEvent) => {
      if (evt.origin !== window.location.origin) return;
      const payload = evt.data as { type?: string; ok?: boolean; email?: string; error?: string } | null;
      if (!payload || payload.type !== 'kinatik_email_oauth') return;
      setOauthBusy(false);
      if (payload.ok) {
        setAppMsg((m) => ({
          ...m,
          email: `Connected ${payload.email || 'mailbox'} via OAuth 2.0.`,
        }));
        void loadData();
      } else if (payload.error) {
        setAppMsg((m) => ({ ...m, email: payload.error! }));
      }
    };
    window.addEventListener('message', onMsg);
    return () => window.removeEventListener('message', onMsg);
  }, [loadData]);

  // Auto-poll Microsoft Device Code login while user completes browser confirmation.
  useEffect(() => {
    if (!msDeviceFlow) return;
    const timer = window.setInterval(async () => {
      try {
        const res = await api.pollMicrosoftDeviceOAuth(msDeviceFlow.deviceCode);
        if (res.status === 'connected') {
          setMsDeviceFlow(null);
          setOauthBusy(false);
          setAppMsg((m) => ({ ...m, email: `Connected ${res.email || 'Outlook'} via Microsoft OAuth 2.0.` }));
          await loadData();
        }
      } catch (err) {
        setMsDeviceFlow(null);
        setOauthBusy(false);
        setAppMsg((m) => ({ ...m, email: err instanceof Error ? err.message : String(err) }));
      }
    }, 3000);
    return () => window.clearInterval(timer);
  }, [msDeviceFlow, loadData]);

  // Auto-refresh listener state briefly while Slack Socket Mode finishes its WebSocket handshake.
  useEffect(() => {
    if (listeners.slackSocket !== 'connecting') return;
    const id = window.setInterval(async () => {
      try {
        const res = await api.getAppIntegrations();
        setIntegrations(res.integrations);
        if (res.listeners) setListeners(res.listeners);
      } catch {
        // Ignore transient poll errors.
      }
    }, 1200);
    return () => window.clearInterval(id);
  }, [listeners.slackSocket]);

  // Poll WhatsApp status while pairing / QR is pending so QR appears & flips to Connected live.
  useEffect(() => {
    if (waSession.status !== 'connecting' && waSession.status !== 'qr_ready') return;
    const id = window.setInterval(async () => {
      try {
        const snap = await api.getWhatsAppStatus();
        setWaSession(snap);
        if (snap.status === 'connected') {
          await loadData();
        }
      } catch {
        // Ignore transient poll errors.
      }
    }, 1500);
    return () => window.clearInterval(id);
  }, [waSession.status, loadData]);

  const handleSyncMcp = async (jsonText: string = configJson) => {
    setMcpBusy(true);
    setMcpError(null);
    setMcpStatus(null);
    try {
      const res = await api.syncMcpJson(jsonText, true);
      setMcpList(res.connections);
      await onLibraryChanged();
      const connectedCount = res.synced.filter((s) => s.status === 'connected').length;
      setMcpStatus(`Synced ${res.synced.length} server(s) (${connectedCount} connected).`);
    } catch (err) {
      setMcpError(err instanceof Error ? err.message : String(err));
    } finally {
      setMcpBusy(false);
    }
  };

  /**
   * Appends a single MCP server entry into mcp_config.json and immediately syncs & tests it
   * so users can either configure via structured fields or paste raw JSON.
   */
  const handleAddMcpServer = async (e: React.FormEvent) => {
    e.preventDefault();
    const key = newMcpName.trim();
    if (!key) return;
    setMcpError(null);
    try {
      const parsed = (configJson.trim() ? JSON.parse(configJson) : {}) as {
        mcpServers?: Record<string, unknown>;
      };
      const servers = parsed.mcpServers && typeof parsed.mcpServers === 'object' ? { ...parsed.mcpServers } : {};
      if (newMcpTransport === 'http') {
        if (!newMcpUrl.trim()) {
          setMcpError('Enter a valid Streamable HTTP URL.');
          return;
        }
        servers[key] = { url: newMcpUrl.trim(), headers: {} };
      } else {
        const parts = newMcpCommand.trim().split(/\s+/).filter(Boolean);
        if (parts.length === 0) {
          setMcpError('Enter a startup command (e.g. npx -y ...).');
          return;
        }
        servers[key] = { command: parts[0], args: parts.slice(1), env: {} };
      }
      const nextJson = JSON.stringify({ ...parsed, mcpServers: servers }, null, 2);
      setConfigJson(nextJson);
      setNewMcpName('');
      setNewMcpCommand('');
      setNewMcpUrl('');
      await handleSyncMcp(nextJson);
    } catch {
      setMcpError('Existing mcp_config.json has invalid JSON syntax. Fix or format it first.');
    }
  };

  const handleFormatJson = () => {
    try {
      setMcpError(null);
      setConfigJson(JSON.stringify(JSON.parse(configJson), null, 2));
    } catch {
      setMcpError('Invalid JSON syntax.');
    }
  };

  const startBrowserOAuth = async (provider: 'google' | 'microsoft') => {
    const form = appForms.email;
    const clientId =
      provider === 'google'
        ? form?.config.googleClientId?.trim() || undefined
        : form?.config.microsoftClientId?.trim() || undefined;
    const clientSecret =
      provider === 'google' ? form?.secrets.googleClientSecret?.trim() || undefined : undefined;

    setOauthBusy(true);
    setAppMsg((m) => ({ ...m, email: '' }));
    try {
      const res = await api.startEmailOAuth(provider, {
        clientId,
        clientSecret,
        emailHint: form?.config.user,
      });
      const popup = window.open(res.authUrl, 'kinatik_email_oauth', 'width=520,height=680');
      if (!popup) {
        window.location.href = res.authUrl;
      }
    } catch (err) {
      setOauthBusy(false);
      setOauthSetupOpen(true);
      setAppMsg((m) => ({ ...m, email: err instanceof Error ? err.message : String(err) }));
    }
  };

  const startMsDeviceLogin = async () => {
    const clientId = appForms.email?.config.microsoftClientId?.trim() || undefined;
    setOauthBusy(true);
    setAppMsg((m) => ({ ...m, email: '' }));
    try {
      const res = await api.startMicrosoftDeviceOAuth(clientId);
      setMsDeviceFlow({
        deviceCode: res.deviceCode,
        userCode: res.userCode,
        verificationUri: res.verificationUri,
        message: res.message,
      });
    } catch (err) {
      setOauthBusy(false);
      setOauthSetupOpen(true);
      setAppMsg((m) => ({ ...m, email: err instanceof Error ? err.message : String(err) }));
    }
  };

  const updateAppField = (kind: AppIntegrationKind, field: string, value: string, isSecret = false) => {
    setAppForms((prev) => {
      const cur = prev[kind] ?? { enabled: true, config: {}, secrets: {} };
      const extraConfig: Record<string, string> =
        kind === 'email' && isSecret && (field === 'password' || field === 'imapPassword')
          ? { authType: 'password' }
          : {};
      return {
        ...prev,
        [kind]: isSecret
          ? { ...cur, config: { ...cur.config, ...extraConfig }, secrets: { ...cur.secrets, [field]: value } }
          : { ...cur, config: { ...cur.config, [field]: value } },
      };
    });
  };

  const renderSecretInput = (
    kind: AppIntegrationKind,
    field: string,
    placeholder: string,
    value: string
  ) => {
    const key = `${kind}:${field}`;
    const shown = Boolean(revealedSecrets[key]);
    return (
      <div className="relative">
        <input
          type={shown ? 'text' : 'password'}
          placeholder={placeholder}
          value={value}
          onChange={(e) => updateAppField(kind, field, e.target.value, true)}
          className="kn-input w-full px-2.5 py-1.5 pr-8 font-mono text-[11px]"
        />
        <button
          type="button"
          onClick={() => setRevealedSecrets((prev) => ({ ...prev, [key]: !prev[key] }))}
          title={shown ? 'Hide token' : 'Show token'}
          className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--kn-text-muted)] hover:text-[var(--kn-text)] transition-colors"
        >
          {shown ? <EyeOff size={13} /> : <Eye size={13} />}
        </button>
      </div>
    );
  };

  const applyEmailPreset = (preset: EmailPresetId) => {
    setEmailPreset(preset);
    if (preset === 'custom') {
      setEmailAdvancedOpen(true);
      return;
    }
    const spec = EMAIL_PRESETS[preset];
    setAppForms((prev) => {
      const curr = prev.email ?? { enabled: true, config: {}, secrets: {} };
      return {
        ...prev,
        email: {
          ...curr,
          config: {
            ...curr.config,
            host: spec.host,
            port: spec.port,
            secure: spec.secure,
            imapHost: spec.imapHost,
            imapPort: spec.imapPort,
            imapSecure: spec.imapSecure,
          },
        },
      };
    });
  };

  const handleSimpleEmailChange = (value: string) => {
    const domain = value.split('@')[1]?.trim().toLowerCase() ?? '';
    const matchedPreset = (Object.entries(EMAIL_PRESETS) as Array<[Exclude<EmailPresetId, 'custom'>, (typeof EMAIL_PRESETS)['gmail']]>).find(
      ([, spec]) => spec.domains.includes(domain)
    );
    setAppForms((prev) => {
      const curr = prev.email ?? { enabled: true, config: {}, secrets: {} };
      const spec = matchedPreset?.[1] ?? (emailPreset !== 'custom' ? EMAIL_PRESETS[emailPreset] : undefined);
      return {
        ...prev,
        email: {
          ...curr,
          config: {
            ...curr.config,
            user: value,
            ...(spec
              ? {
                  host: spec.host,
                  port: spec.port,
                  secure: spec.secure,
                  imapHost: spec.imapHost,
                  imapPort: spec.imapPort,
                  imapSecure: spec.imapSecure,
                }
              : {}),
          },
        },
      };
    });
    if (matchedPreset) setEmailPreset(matchedPreset[0]);
  };

  const saveApp = async (item: AppIntegrationRecord) => {
    const form = appForms[item.kind];
    if (!form) return;
    setAppBusy((b) => ({ ...b, [item.kind]: true }));
    setAppMsg((m) => ({ ...m, [item.kind]: '' }));
    try {
      const res = await api.saveAppIntegration(item.kind, {
        name: item.name,
        enabled: form.enabled,
        config: form.config,
        secrets: form.secrets,
      });
      setIntegrations((list) => list.map((x) => (x.kind === item.kind ? res.integration : x)));
      if (res.listeners) setListeners(res.listeners);
      setAppMsg((m) => ({ ...m, [item.kind]: 'Saved.' }));
    } catch (err) {
      setAppMsg((m) => ({ ...m, [item.kind]: err instanceof Error ? err.message : String(err) }));
    } finally {
      setAppBusy((b) => ({ ...b, [item.kind]: false }));
    }
  };

  const testApp = async (item: AppIntegrationRecord) => {
    const form = appForms[item.kind];
    setAppBusy((b) => ({ ...b, [item.kind]: true }));
    setAppMsg((m) => ({ ...m, [item.kind]: '' }));
    try {
      if (form) {
        await api.saveAppIntegration(item.kind, {
          name: item.name,
          enabled: true,
          config: form.config,
          secrets: form.secrets,
        });
      }
      const res = await api.testAppIntegration(item.kind);
      setIntegrations((list) => list.map((x) => (x.kind === item.kind ? res.integration : x)));
      if (res.listeners) setListeners(res.listeners);
      setAppMsg((m) => ({ ...m, [item.kind]: 'Connection verified.' }));
    } catch (err) {
      setAppMsg((m) => ({ ...m, [item.kind]: err instanceof Error ? err.message : String(err) }));
      await loadData();
    } finally {
      setAppBusy((b) => ({ ...b, [item.kind]: false }));
    }
  };

  const appIcon = (kind: AppIntegrationKind) => {
    switch (kind) {
      case 'email':
        return <Mail size={16} className="text-sky-400" />;
      case 'whatsapp':
        return <MessageSquare size={16} className="text-emerald-400" />;
      case 'teams':
        return <Users size={16} className="text-indigo-400" />;
      case 'slack':
      default:
        return <Webhook size={16} className="text-amber-400" />;
    }
  };

  const marketplaceIcon = (spec: MarketplaceConnectorSpec) => {
    switch (spec.serverName) {
      case 'memory':
      case 'sequential-thinking':
        return <Brain size={16} className="text-indigo-400" />;
      case 'fetch':
      case 'playwright':
      case 'brave-search':
        return <Globe size={16} className="text-sky-400" />;
      case 'filesystem':
        return <FolderOpen size={16} className="text-amber-400" />;
      case 'postgres':
      case 'supabase':
        return <Database size={16} className="text-emerald-400" />;
      case 'google-maps':
        return <MapPin size={16} className="text-rose-400" />;
      case 'youtube-transcript':
        return <Video size={16} className="text-red-500" />;
      case 'google-drive':
        return <HardDrive size={16} className="text-amber-400" />;
      case 'docker':
        return <Container size={16} className="text-sky-400" />;
      case 'context7':
        return <BookOpen size={16} className="text-emerald-400" />;
      case 'jira':
        return <Ticket size={16} className="text-blue-400" />;
      case 'discord':
        return <MessageSquare size={16} className="text-indigo-400" />;
      case 'slack-mcp':
        return <Hash size={16} className="text-amber-400" />;
      case 'whatsapp-native':
        return <MessageSquare size={16} className="text-emerald-400" />;
      case 'email-native':
        return <Mail size={16} className="text-sky-400" />;
      case 'teams-native':
        return <Users size={16} className="text-indigo-400" />;
      default:
        return <Plug size={16} className="text-[var(--kn-accent-soft)]" />;
    }
  };

  const mcpByName = useMemo(() => new Map(mcpList.map((m) => [m.name, m])), [mcpList]);
  const appByKind = useMemo(() => new Map(integrations.map((a) => [a.kind, a])), [integrations]);

  const setMcpAllowedTools = async (connId: string, enabledTools: string[] | null) => {
    if (!canEdit) return;
    setSavingToolsId(connId);
    try {
      const res = await api.updateMcpEnabledTools(connId, enabledTools);
      setMcpList(res.connections);
      await onLibraryChanged();
    } finally {
      setSavingToolsId(null);
    }
  };

  const toggleSingleMcpTool = async (conn: McpConnectionRecord, toolName: string) => {
    const activeList = conn.config.enabledTools ?? conn.tools;
    const exists = activeList.includes(toolName);
    const next = exists ? activeList.filter((t) => t !== toolName) : [...activeList, toolName];
    const normalized = conn.tools.filter((t) => next.includes(t));
    await setMcpAllowedTools(conn.id, normalized.length === conn.tools.length ? null : normalized);
  };

  const activeNativeApps = useMemo(
    () => integrations.filter((i) => i.enabled || i.status === 'connected'),
    [integrations]
  );
  const totalAddedCount = mcpList.length + activeNativeApps.length;

  const filteredMarketplace = useMemo(() => {
    const searchQuery = mktSearch.trim().toLowerCase();
    return CONNECTOR_MARKETPLACE.filter((spec) => {
      if (mktCategory !== 'all' && spec.category !== mktCategory) return false;
      if (!searchQuery) return true;
      return `${spec.name} ${spec.description} ${spec.serverName} ${spec.badgeText}`.toLowerCase().includes(searchQuery);
    });
  }, [mktCategory, mktSearch]);

  /**
   * One-click install & live tool discovery for any Marketplace MCP connector.
   * Preserves existing MCP connections by calling the single-connector install route.
   */
  const installMarketplaceConnector = async (spec: MarketplaceConnectorSpec) => {
    if (spec.transport === 'native') {
      setTab('apps');
      return;
    }

    const values = mktFields[spec.id] ?? {};
    for (const f of spec.fields) {
      const val = (values[f.key] ?? f.defaultValue ?? '').trim();
      if (!val) {
        setSetupSpecId(spec.id);
        setMktFeedback({ text: `${f.label} is required to connect ${spec.name}.`, isError: true });
        return;
      }
    }

    setMktBusyId(spec.id);
    setMktFeedback(null);
    try {
      const config = buildMcpConfigFromMarketplace(spec, values);
      const res = await api.installMcpConnector({
        name: spec.serverName,
        config,
        testOnSave: true,
      });
      setMcpList(res.connections);
      setConfigJson(res.configJson);
      setSetupSpecId(null);
      await onLibraryChanged();

      if (res.connection.status === 'connected') {
        setMktFeedback({
          text: `${spec.name} connected (${res.connection.tools.length} tools ready in Studio).`,
          isError: false,
        });
      } else {
        setMktFeedback({
          text: res.connection.lastError || `${spec.name} added, but live probe failed.`,
          isError: true,
        });
      }
    } catch (err) {
      setMktFeedback({
        text: err instanceof Error ? err.message : String(err),
        isError: true,
      });
    } finally {
      setMktBusyId(null);
    }
  };

  return (
    <div className="min-h-screen flex flex-col overview-bg">
      <AppHeader
        activePage="connections"
        hasCurrentFlow={hasCurrentFlow}
        activeUser={activeUser}
        theme={theme}
        onNavigate={onNavigate}
        onToggleTheme={onToggleTheme}
        onSignOut={onSignOut}
      />

      <main className="flex-1 max-w-5xl w-full mx-auto px-6 py-9 flex flex-col gap-7 animate-page">
        <section className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
          <div>
            <div className="flex items-center gap-2.5">
              <h1 className="text-[28px] leading-[34px] tracking-[-0.03em] font-semibold text-[var(--kn-text)]">
                Connections
              </h1>
              <button
                type="button"
                onClick={() => setTab('added')}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[var(--kn-surface-lowest)] border border-[var(--kn-outline-variant)] font-mono text-[11px] text-[var(--kn-text)] hover:border-[var(--kn-accent-soft)] transition-colors"
                title="View all added connectors in one place"
              >
                <Layers size={12} className="text-[var(--kn-success)]" />
                <span>{totalAddedCount} Added</span>
              </button>
            </div>
            <p className="text-[13px] text-[var(--kn-text-muted)] mt-1">
              One-click Marketplace connectors, custom IDE MCP servers, and Messaging &amp; Mail channels in one place.
            </p>
          </div>

          <div className="inline-flex flex-wrap p-1 rounded-xl bg-[var(--kn-surface-lowest)] border border-[var(--kn-outline-variant)] gap-1 self-start">
            <button
              type="button"
              onClick={() => setTab('marketplace')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-medium transition-colors ${
                tab === 'marketplace'
                  ? 'bg-[var(--kn-surface-container)] text-[var(--kn-text)]'
                  : 'text-[var(--kn-text-muted)] hover:text-[var(--kn-text)]'
              }`}
            >
              <Store size={13} />
              <span>Marketplace ({CONNECTOR_MARKETPLACE.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setTab('added')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-medium transition-colors ${
                tab === 'added'
                  ? 'bg-[var(--kn-surface-container)] text-[var(--kn-text)]'
                  : 'text-[var(--kn-text-muted)] hover:text-[var(--kn-text)]'
              }`}
            >
              <Layers size={13} />
              <span>Added ({totalAddedCount})</span>
            </button>
            <button
              type="button"
              onClick={() => setTab('mcp')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-medium transition-colors ${
                tab === 'mcp'
                  ? 'bg-[var(--kn-surface-container)] text-[var(--kn-text)]'
                  : 'text-[var(--kn-text-muted)] hover:text-[var(--kn-text)]'
              }`}
            >
              <Plug size={13} />
              <span>Custom MCP ({mcpList.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setTab('apps')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-medium transition-colors ${
                tab === 'apps'
                  ? 'bg-[var(--kn-surface-container)] text-[var(--kn-text)]'
                  : 'text-[var(--kn-text-muted)] hover:text-[var(--kn-text)]'
              }`}
            >
              <Mail size={13} />
              <span>Messaging &amp; Mail ({integrations.length})</span>
            </button>
          </div>
        </section>

        {tab === 'marketplace' && (
          <div className="flex flex-col gap-5 animate-page">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex flex-wrap gap-1.5">
                {(
                  [
                    { id: 'all', label: 'All' },
                    { id: 'instant', label: '1-Click Instant' },
                    { id: 'developer', label: 'Developer & Data' },
                    { id: 'productivity', label: 'Productivity' },
                    { id: 'messaging', label: 'Messaging & Mail' },
                  ] as const
                ).map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => setMktCategory(cat.id)}
                    className={`px-3 py-1.5 rounded-xl border text-[12px] font-medium transition-colors ${
                      mktCategory === cat.id
                        ? 'bg-white/[0.1] border-[var(--kn-accent-soft)] text-[var(--kn-text)]'
                        : 'bg-[var(--kn-surface-lowest)] border-[var(--kn-outline-variant)] text-[var(--kn-text-muted)] hover:text-[var(--kn-text)]'
                    }`}
                  >
                    {cat.label}
                  </button>
                ))}
              </div>

              <label className="relative flex items-center w-full sm:w-64">
                <Search size={14} className="text-[var(--kn-text-muted)] absolute left-3 pointer-events-none" />
                <input
                  type="search"
                  value={mktSearch}
                  onChange={(e) => setMktSearch(e.target.value)}
                  placeholder="Search connectors..."
                  className="kn-input pl-9 pr-3 py-1.5 text-[12px] placeholder-[var(--kn-text-muted)]"
                />
              </label>
            </div>

            {mktFeedback && (
              <div
                className={`p-3 rounded-xl border font-mono text-[11px] flex items-center justify-between gap-3 ${
                  mktFeedback.isError
                    ? 'bg-[var(--kn-error-container)] border-[var(--kn-error)]/40 text-[var(--kn-on-error-container)]'
                    : 'bg-emerald-500/10 border-emerald-500/30 text-[var(--kn-success)]'
                }`}
              >
                <span>{mktFeedback.text}</span>
                <button
                  type="button"
                  onClick={() => setTab('added')}
                  className="underline font-sans text-[11px] shrink-0"
                >
                  View Added ({totalAddedCount})
                </button>
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {filteredMarketplace.map((spec) => {
                const existingMcp = spec.transport !== 'native' ? mcpByName.get(spec.serverName) : undefined;
                const existingNative = spec.nativeAppKind ? appByKind.get(spec.nativeAppKind) : undefined;
                const isConnected =
                  existingMcp?.status === 'connected' ||
                  existingNative?.status === 'connected' ||
                  existingNative?.enabled === true;
                const isInstalled = Boolean(existingMcp) || isConnected;
                const isBusy = mktBusyId === spec.id;
                const isSetupOpen = setupSpecId === spec.id;
                const needsInputFirst = spec.fields.some((f) => !f.defaultValue);

                return (
                  <article
                    key={spec.id}
                    className="p-4 rounded-2xl gloss-card kn-interactive-card flex flex-col justify-between gap-3"
                  >
                    <div className="flex flex-col gap-2.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div className="w-9 h-9 rounded-xl bg-[var(--kn-surface-container)] border border-[var(--kn-outline-variant)] flex items-center justify-center shrink-0">
                            {marketplaceIcon(spec)}
                          </div>
                          <div className="min-w-0">
                            <h2 className="text-[13.5px] font-semibold text-[var(--kn-text)] truncate">{spec.name}</h2>
                            <span className="font-mono text-[10px] text-[var(--kn-text-muted)]">
                              {spec.badgeText}
                            </span>
                          </div>
                        </div>

                        {isConnected ? (
                          <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 text-[var(--kn-success)] font-mono text-[10px] shrink-0">
                            Connected
                          </span>
                        ) : existingMcp ? (
                          <span className="px-2 py-0.5 rounded-full bg-amber-500/15 text-[var(--kn-warning)] font-mono text-[10px] shrink-0">
                            Added
                          </span>
                        ) : null}
                      </div>

                      <p className="text-[12px] leading-[17px] text-[var(--kn-text-muted)]">{spec.description}</p>
                    </div>

                    {isSetupOpen && spec.fields.length > 0 && (
                      <div className="p-2.5 rounded-xl bg-[var(--kn-surface-lowest)] border border-[var(--kn-outline-variant)] flex flex-col gap-2 animate-page">
                        {spec.fields.map((f) => (
                          <label key={f.key} className="flex flex-col gap-1">
                            <span className="text-[10px] text-[var(--kn-text-muted)]">{f.label}</span>
                            <input
                              type={f.secret ? 'password' : 'text'}
                              value={mktFields[spec.id]?.[f.key] ?? f.defaultValue ?? ''}
                              onChange={(e) =>
                                setMktFields((prev) => ({
                                  ...prev,
                                  [spec.id]: { ...(prev[spec.id] ?? {}), [f.key]: e.target.value },
                                }))
                              }
                              placeholder={f.placeholder}
                              className="kn-input px-2.5 py-1.5 font-mono text-[11px]"
                            />
                          </label>
                        ))}
                      </div>
                    )}

                    <div className="flex items-center justify-between gap-2 pt-1 border-t border-[var(--kn-outline-variant)]">
                      <span className="font-mono text-[10px] text-[var(--kn-text-muted)] truncate">
                        {existingMcp?.status === 'connected'
                          ? `${existingMcp.tools.length} tools`
                          : spec.transport === 'native'
                            ? 'Built-in channel'
                            : spec.serverName}
                      </span>

                      <div className="flex items-center gap-1.5">
                        {spec.transport === 'native' ? (
                          <button
                            type="button"
                            onClick={() => setTab('apps')}
                            className="px-3 py-1.5 rounded-lg bg-[var(--kn-surface-container)] border border-[var(--kn-outline-variant)] text-[11px] font-medium text-[var(--kn-text)] hover:border-[var(--kn-accent-soft)]"
                          >
                            {isConnected ? 'Manage' : 'Configure'}
                          </button>
                        ) : isInstalled ? (
                          <button
                            type="button"
                            disabled={!canEdit || isBusy}
                            onClick={() => void installMarketplaceConnector(spec)}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[var(--kn-surface-container)] border border-[var(--kn-outline-variant)] text-[11px] font-medium text-[var(--kn-text)] hover:border-[var(--kn-accent-soft)] disabled:opacity-50"
                          >
                            {isBusy ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={11} />}
                            <span>{isBusy ? 'Connecting...' : 'Reconnect'}</span>
                          </button>
                        ) : needsInputFirst && !isSetupOpen ? (
                          <button
                            type="button"
                            disabled={!canEdit}
                            onClick={() => setSetupSpecId(spec.id)}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg gloss-cta text-[11px] font-medium disabled:opacity-40"
                          >
                            <Sparkles size={11} />
                            <span>Add &amp; Setup</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={!canEdit || isBusy}
                            onClick={() => void installMarketplaceConnector(spec)}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg gloss-cta text-[11px] font-medium disabled:opacity-50"
                          >
                            {isBusy ? <Loader2 size={12} className="animate-spin" /> : <Plus size={12} />}
                            <span>{isBusy ? 'Connecting...' : 'Connect'}</span>
                          </button>
                        )}
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          </div>
        )}

        {tab === 'added' && (
          <div className="flex flex-col gap-5 animate-page">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="p-4 rounded-2xl gloss-card flex items-center justify-between">
                <span className="text-[12px] text-[var(--kn-text-muted)]">Total Added Connectors</span>
                <span className="text-[22px] font-semibold text-[var(--kn-text)] tabular-nums">{totalAddedCount}</span>
              </div>
              <div className="p-4 rounded-2xl gloss-card flex items-center justify-between">
                <span className="text-[12px] text-[var(--kn-text-muted)]">MCP Tool Servers</span>
                <span className="text-[22px] font-semibold text-[var(--kn-text)] tabular-nums">{mcpList.length}</span>
              </div>
              <div className="p-4 rounded-2xl gloss-card flex items-center justify-between">
                <span className="text-[12px] text-[var(--kn-text-muted)]">Messaging &amp; Mail Apps</span>
                <span className="text-[22px] font-semibold text-[var(--kn-text)] tabular-nums">
                  {activeNativeApps.length}
                </span>
              </div>
            </div>

            {totalAddedCount === 0 ? (
              <div className="p-10 rounded-2xl gloss-card text-center flex flex-col items-center gap-3">
                <p className="text-[14px] font-medium text-[var(--kn-text)]">No connectors added yet</p>
                <p className="text-[12px] text-[var(--kn-text-muted)] max-w-md">
                  Browse the Marketplace for 1-click connectors or paste custom MCP configs.
                </p>
                <button
                  type="button"
                  onClick={() => setTab('marketplace')}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl gloss-cta text-[12px] font-medium"
                >
                  <Store size={14} />
                  <span>Browse Marketplace</span>
                </button>
              </div>
            ) : (
              <div className="flex flex-col gap-4">
                {mcpList.length > 0 && (
                  <section className="flex flex-col gap-2.5">
                    <h2 className="text-[13px] font-semibold text-[var(--kn-text)]">
                      Added MCP Servers ({mcpList.length})
                    </h2>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      {mcpList.map((conn) => {
                        const allowedSet =
                          conn.config.enabledTools !== undefined
                            ? new Set(conn.config.enabledTools)
                            : new Set(conn.tools);
                        const enabledCount = conn.tools.filter((t) => allowedSet.has(t)).length;
                        const toolsOpen = expandedMcpToolsId === conn.id;
                        const isFiltered = conn.config.enabledTools !== undefined;
                        return (
                        <article key={conn.id} className="p-4 rounded-2xl gloss-card flex flex-col gap-2.5">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <span
                                  className={`w-2 h-2 rounded-full ${
                                    conn.status === 'connected'
                                      ? 'bg-[var(--kn-success)]'
                                      : conn.status === 'error'
                                        ? 'bg-[var(--kn-error)]'
                                        : 'bg-[var(--kn-text-muted)]'
                                  }`}
                                />
                                <h3 className="text-[13px] font-semibold text-[var(--kn-text)] truncate">
                                  {conn.name}
                                </h3>
                                <span
                                  className={`font-mono text-[10px] ${
                                    isFiltered ? 'text-[var(--kn-accent-soft)]' : 'text-[var(--kn-text-muted)]'
                                  }`}
                                >
                                  {isFiltered ? `${enabledCount}/${conn.tools.length} active` : `${conn.tools.length} tools`}
                                </span>
                              </div>
                              <p className="font-mono text-[11px] text-[var(--kn-text-muted)] truncate mt-0.5">
                                {conn.config.transport === 'http'
                                  ? conn.config.url
                                  : `${conn.config.command} ${(conn.config.args ?? []).join(' ')}`}
                              </p>
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                title="Reconnect & refresh tools"
                                onClick={async () => {
                                  await api.testMcpConnection(conn.id).catch(() => {});
                                  await loadData();
                                  await onLibraryChanged();
                                }}
                                className="w-7 h-7 rounded-lg bg-[var(--kn-surface-lowest)] border border-[var(--kn-outline-variant)] text-[var(--kn-text-muted)] hover:text-[var(--kn-text)] flex items-center justify-center"
                              >
                                <RefreshCw size={12} />
                              </button>
                              {canEdit && (
                                <button
                                  type="button"
                                  title="Remove connector"
                                  onClick={async () => {
                                    await api.deleteMcpConnection(conn.id);
                                    await loadData();
                                    await onLibraryChanged();
                                  }}
                                  className="w-7 h-7 rounded-lg text-[var(--kn-text-muted)] hover:text-[var(--kn-error)] hover:bg-[var(--kn-error-container)] flex items-center justify-center"
                                >
                                  <Trash2 size={13} />
                                </button>
                              )}
                            </div>
                          </div>
                          {conn.lastError && (
                            <p className="font-mono text-[10px] text-[var(--kn-error)] break-words">{conn.lastError}</p>
                          )}
                          {conn.tools.length > 0 && (
                            <div className="flex flex-col gap-2 pt-1 border-t border-[var(--kn-outline-variant)]">
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-[11px] text-[var(--kn-text-muted)]">
                                  Allowed tools sent to Agents ({enabledCount}/{conn.tools.length})
                                </span>
                                <div className="flex items-center gap-2 font-mono text-[10px]">
                                  {canEdit && toolsOpen && (
                                    <>
                                      <button
                                        type="button"
                                        disabled={savingToolsId === conn.id}
                                        onClick={() => void setMcpAllowedTools(conn.id, null)}
                                        className="text-[var(--kn-accent-soft)] hover:underline"
                                      >
                                        All
                                      </button>
                                      <button
                                        type="button"
                                        disabled={savingToolsId === conn.id}
                                        onClick={() => void setMcpAllowedTools(conn.id, [])}
                                        className="text-[var(--kn-text-muted)] hover:text-[var(--kn-text)] hover:underline"
                                      >
                                        None
                                      </button>
                                    </>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => setExpandedMcpToolsId(toolsOpen ? null : conn.id)}
                                    className="px-2 py-0.5 rounded bg-[var(--kn-surface-lowest)] border border-[var(--kn-outline-variant)] text-[var(--kn-text)] hover:border-[var(--kn-accent-soft)]"
                                  >
                                    {toolsOpen ? 'Done' : 'Configure Tools'}
                                  </button>
                                </div>
                              </div>
                              <div className="flex flex-wrap gap-1.5">
                                {(toolsOpen ? conn.tools : conn.tools.filter((t) => allowedSet.has(t)).slice(0, 8)).map(
                                  (t) => {
                                    const active = allowedSet.has(t);
                                    return toolsOpen ? (
                                      <button
                                        key={t}
                                        type="button"
                                        disabled={!canEdit || savingToolsId === conn.id}
                                        onClick={() => void toggleSingleMcpTool(conn, t)}
                                        className={`px-2 py-0.5 rounded-md border font-mono text-[10px] transition-colors ${
                                          active
                                            ? 'bg-emerald-500/15 border-emerald-500/35 text-[var(--kn-success)]'
                                            : 'bg-[var(--kn-surface-lowest)] border-[var(--kn-outline-variant)] text-[var(--kn-text-muted)] opacity-55 hover:opacity-90'
                                        }`}
                                      >
                                        {active ? '✓ ' : ''}
                                        {t}
                                      </button>
                                    ) : (
                                      <span
                                        key={t}
                                        className="px-1.5 py-0.5 rounded-md bg-[var(--kn-surface-lowest)] border border-[var(--kn-outline-variant)] font-mono text-[10px] text-[var(--kn-text-muted)]"
                                      >
                                        {t}
                                      </span>
                                    );
                                  }
                                )}
                                {!toolsOpen && enabledCount > 8 && (
                                  <span className="font-mono text-[10px] text-[var(--kn-text-muted)]">
                                    +{enabledCount - 8} more
                                  </span>
                                )}
                              </div>
                            </div>
                          )}
                        </article>
                        );
                      })}
                    </div>
                  </section>
                )}

                {activeNativeApps.length > 0 && (
                  <section className="flex flex-col gap-2.5">
                    <h2 className="text-[13px] font-semibold text-[var(--kn-text)]">
                      Active Messaging &amp; Mail Channels ({activeNativeApps.length})
                    </h2>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      {activeNativeApps.map((appItem) => (
                        <article
                          key={appItem.kind}
                          className="p-4 rounded-2xl gloss-card flex items-center justify-between gap-3"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <div className="w-9 h-9 rounded-xl bg-[var(--kn-surface-container)] border border-[var(--kn-outline-variant)] flex items-center justify-center shrink-0">
                              {appIcon(appItem.kind)}
                            </div>
                            <div className="min-w-0">
                              <p className="text-[13px] font-semibold text-[var(--kn-text)] truncate">{appItem.name}</p>
                              <p className="font-mono text-[10px] uppercase text-[var(--kn-success)]">
                                {appItem.status}
                              </p>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => setTab('apps')}
                            className="px-3 py-1.5 rounded-lg bg-[var(--kn-surface-container)] border border-[var(--kn-outline-variant)] text-[11px] font-medium text-[var(--kn-text)] hover:border-[var(--kn-accent-soft)]"
                          >
                            Manage
                          </button>
                        </article>
                      ))}
                    </div>
                  </section>
                )}
              </div>
            )}
          </div>
        )}

        {tab === 'mcp' && (
          <div className="flex flex-col gap-5">
            {canEdit && (
              <form
                onSubmit={handleAddMcpServer}
                className="p-4 rounded-2xl gloss-card grid grid-cols-1 md:grid-cols-12 gap-2.5 items-center"
              >
                <div className="md:col-span-3">
                  <input
                    type="text"
                    required
                    value={newMcpName}
                    onChange={(e) => setNewMcpName(e.target.value)}
                    placeholder="Server name (e.g. filesystem)"
                    className="kn-input px-3 py-2 text-[12px]"
                  />
                </div>
                <div className="md:col-span-2">
                  <select
                    value={newMcpTransport}
                    onChange={(e) => setNewMcpTransport(e.target.value as 'stdio' | 'http')}
                    className="kn-input px-2.5 py-2 text-[12px]"
                  >
                    <option value="stdio">stdio command</option>
                    <option value="http">Streamable HTTP</option>
                  </select>
                </div>
                <div className="md:col-span-5">
                  {newMcpTransport === 'http' ? (
                    <input
                      type="url"
                      required
                      value={newMcpUrl}
                      onChange={(e) => setNewMcpUrl(e.target.value)}
                      placeholder="https://example.com/mcp"
                      className="kn-input px-3 py-2 font-mono text-[12px]"
                    />
                  ) : (
                    <input
                      type="text"
                      required
                      value={newMcpCommand}
                      onChange={(e) => setNewMcpCommand(e.target.value)}
                      placeholder="npx -y @modelcontextprotocol/server-filesystem ."
                      className="kn-input px-3 py-2 font-mono text-[12px]"
                    />
                  )}
                </div>
                <div className="md:col-span-2 flex justify-end">
                  <button
                    type="submit"
                    disabled={mcpBusy}
                    className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl gloss-cta text-[12px] font-medium disabled:opacity-50"
                  >
                    <Plus size={14} />
                    <span>Add &amp; Connect</span>
                  </button>
                </div>
              </form>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              {/* IDE-style mcp_config.json Editor */}
              <section className="lg:col-span-7 p-5 rounded-2xl gloss-card flex flex-col gap-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h2 className="text-[14px] font-semibold text-[var(--kn-text)]">mcp_config.json</h2>
                    <p className="text-[11px] text-[var(--kn-text-muted)]">
                      Paste your IDE <code className="font-mono">mcpServers</code> JSON (stdio or Streamable HTTP) and connect.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleFormatJson}
                    className="px-2.5 py-1 rounded-lg bg-[var(--kn-surface-lowest)] border border-[var(--kn-outline-variant)] text-[11px] text-[var(--kn-text-muted)] hover:text-[var(--kn-text)]"
                  >
                    Format
                  </button>
                </div>

                <textarea
                  rows={15}
                  spellCheck={false}
                  disabled={!canEdit}
                  value={configJson}
                  onChange={(e) => setConfigJson(e.target.value)}
                  className="kn-input p-3.5 font-mono text-[12px] leading-relaxed"
                />

                <div className="p-2.5 rounded-xl bg-[var(--kn-surface-lowest)] border border-[var(--kn-outline-variant)] font-mono text-[10px] text-[var(--kn-text-muted)]">
                  Format: {`{ "mcpServers": { "my-mcp": { "command": "npx", "args": ["-y", "..."], "env": {} } } }`} or{' '}
                  {`{ "url": "https://.../mcp", "headers": {} }`}
                </div>

                {mcpError && (
                  <p className="text-[12px] text-[var(--kn-error)] flex items-center gap-1.5">
                    <AlertCircle size={14} />
                    <span>{mcpError}</span>
                  </p>
                )}
                {mcpStatus && (
                  <p className="text-[12px] text-[var(--kn-success)] flex items-center gap-1.5">
                    <CheckCircle2 size={14} />
                    <span>{mcpStatus}</span>
                  </p>
                )}

                <div className="flex justify-end">
                  <button
                    type="button"
                    disabled={!canEdit || mcpBusy}
                    onClick={() => void handleSyncMcp()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl gloss-cta text-[12px] font-medium disabled:opacity-50"
                  >
                    {mcpBusy ? <Loader2 size={14} className="animate-spin" /> : <Plug size={14} />}
                    <span>{mcpBusy ? 'Connecting...' : 'Save & Connect'}</span>
                  </button>
                </div>
              </section>

              {/* Connected MCP Servers & Discovered Tools */}
              <section className="lg:col-span-5 flex flex-col gap-3">
              <div className="flex items-center justify-between">
                <h2 className="text-[14px] font-semibold text-[var(--kn-text)]">Connected Servers</h2>
                <span className="text-[11px] text-[var(--kn-text-muted)]">Synced to Studio MCP panel</span>
              </div>

              {mcpList.length === 0 ? (
                <div className="p-8 rounded-2xl gloss-card text-center text-[12px] text-[var(--kn-text-muted)]">
                  No MCP servers configured yet. Add one in the JSON editor on the left and click Save &amp; Connect.
                </div>
              ) : (
                mcpList.map((conn) => (
                  <article key={conn.id} className="p-4 rounded-2xl gloss-card flex flex-col gap-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span
                            className={`w-2 h-2 rounded-full ${
                              conn.status === 'connected'
                                ? 'bg-[var(--kn-success)]'
                                : conn.status === 'error'
                                  ? 'bg-[var(--kn-error)]'
                                  : 'bg-[var(--kn-text-muted)]'
                            }`}
                          />
                          <h3 className="text-[13px] font-semibold text-[var(--kn-text)] truncate">{conn.name}</h3>
                        </div>
                        <p className="font-mono text-[11px] text-[var(--kn-text-muted)] truncate mt-0.5">
                          {conn.config.transport === 'http'
                            ? conn.config.url
                            : `${conn.config.command} ${(conn.config.args ?? []).join(' ')}`}
                        </p>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          title="Reconnect & discover tools"
                          onClick={async () => {
                            try {
                              await api.testMcpConnection(conn.id);
                              await loadData();
                              await onLibraryChanged();
                            } catch {
                              await loadData();
                            }
                          }}
                          className="w-7 h-7 rounded-lg bg-[var(--kn-surface-lowest)] border border-[var(--kn-outline-variant)] text-[var(--kn-text-muted)] hover:text-[var(--kn-text)] flex items-center justify-center"
                        >
                          <RefreshCw size={12} />
                        </button>
                        {canEdit && (
                          <button
                            type="button"
                            title="Remove server"
                            onClick={async () => {
                              await api.deleteMcpConnection(conn.id);
                              await loadData();
                              await onLibraryChanged();
                            }}
                            className="w-7 h-7 rounded-lg text-[var(--kn-text-muted)] hover:text-[var(--kn-error)] hover:bg-[var(--kn-error-container)] flex items-center justify-center"
                          >
                            <Trash2 size={13} />
                          </button>
                        )}
                      </div>
                    </div>

                    {conn.lastError && (
                      <p className="font-mono text-[10px] text-[var(--kn-error)] break-words">{conn.lastError}</p>
                    )}

                    {conn.tools.length > 0 && (
                      <div className="flex flex-wrap gap-1">
                        {conn.tools.slice(0, 12).map((t) => (
                          <span
                            key={t}
                            className="px-1.5 py-0.5 rounded-md bg-[var(--kn-surface-lowest)] border border-[var(--kn-outline-variant)] font-mono text-[10px] text-[var(--kn-text-muted)]"
                          >
                            {t}
                          </span>
                        ))}
                        {conn.tools.length > 12 && (
                          <span className="font-mono text-[10px] text-[var(--kn-text-muted)]">
                            +{conn.tools.length - 12} more
                          </span>
                        )}
                      </div>
                    )}
                  </article>
                ))
              )}
            </section>
            </div>
          </div>
        )}

        {tab === 'apps' && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {integrations.map((item) => {
              const form = appForms[item.kind] ?? { enabled: item.enabled, config: item.config, secrets: {} };
              const busy = Boolean(appBusy[item.kind]);
              const msg = appMsg[item.kind];

              return (
                <article key={item.kind} className="p-5 rounded-2xl gloss-card flex flex-col gap-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <div className="w-9 h-9 rounded-xl bg-[var(--kn-surface-container)] border border-[var(--kn-outline-variant)] flex items-center justify-center">
                        {appIcon(item.kind)}
                      </div>
                      <div>
                        <h2 className="text-[14px] font-semibold text-[var(--kn-text)]">{item.name}</h2>
                        <p className="font-mono text-[10px] uppercase text-[var(--kn-text-muted)]">
                          {item.status}
                        </p>
                      </div>
                    </div>

                    <button
                      type="button"
                      role="switch"
                      aria-checked={form.enabled}
                      disabled={!canEdit}
                      onClick={() =>
                        setAppForms((prev) => ({
                          ...prev,
                          [item.kind]: { ...form, enabled: !form.enabled },
                        }))
                      }
                      className={`w-9 h-5 rounded-full p-0.5 transition-colors flex items-center ${
                        form.enabled ? 'bg-[var(--kn-accent)] justify-end' : 'bg-[var(--kn-surface-container)] justify-start'
                      }`}
                    >
                      <span className="w-4 h-4 rounded-full bg-white shadow" />
                    </button>
                  </div>

                  {item.kind === 'email' && (
                    <div className="flex flex-col gap-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-[10px] uppercase tracking-wider text-[var(--kn-text-muted)]">
                          Email Provider
                        </span>
                        {listeners.emailImapActive && (
                          <span className="font-mono text-[10px] text-[var(--kn-success)]">Inbox Polling Active</span>
                        )}
                      </div>

                      <div className="flex flex-wrap gap-1">
                        {(['gmail', 'outlook', 'icloud', 'yahoo', 'custom'] as const).map((pid) => (
                          <button
                            key={pid}
                            type="button"
                            onClick={() => applyEmailPreset(pid)}
                            className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border transition-colors ${
                              emailPreset === pid
                                ? 'bg-[var(--kn-surface-container)] border-[var(--kn-accent-soft)] text-[var(--kn-text)]'
                                : 'bg-[var(--kn-surface-lowest)] border-[var(--kn-outline-variant)] text-[var(--kn-text-muted)] hover:text-[var(--kn-text)]'
                            }`}
                          >
                            {pid === 'custom' ? 'Custom' : EMAIL_PRESETS[pid].label}
                          </button>
                        ))}
                      </div>

                      {form.config.authType === 'oauth2' && form.config.user && (
                        <div className="p-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <p className="text-[11.5px] font-medium text-[var(--kn-text)] truncate">
                              {form.config.user}
                            </p>
                            <p className="font-mono text-[10px] text-emerald-400">
                              Connected via {form.config.oauthProvider === 'google' ? 'Google' : 'Microsoft'} OAuth 2.0
                            </p>
                          </div>
                          <CheckCircle2 size={15} className="text-emerald-400 shrink-0" />
                        </div>
                      )}

                      {emailPreset === 'outlook' && (
                        <div className="p-3 rounded-xl bg-[var(--kn-surface-lowest)] border border-[var(--kn-outline-variant)] flex flex-col gap-2.5">
                          <p className="text-[11px] text-[var(--kn-text-muted)] leading-[1.45]">
                            Microsoft disabled passwords and App Passwords for <strong className="text-[var(--kn-text)]">@outlook.com / @hotmail.com / Microsoft 365</strong>. Connect securely with OAuth 2.0:
                          </p>
                          <div className="flex flex-wrap gap-2">
                            <button
                              type="button"
                              disabled={!canEdit || oauthBusy}
                              onClick={() => void startBrowserOAuth('microsoft')}
                              className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl gloss-cta text-[11.5px] font-medium disabled:opacity-40"
                            >
                              {oauthBusy ? <Loader2 size={13} className="animate-spin" /> : <KeyRound size={13} />}
                              <span>Sign in with Microsoft</span>
                            </button>
                            <button
                              type="button"
                              disabled={!canEdit || oauthBusy}
                              onClick={() => void startMsDeviceLogin()}
                              className="px-3 py-2 rounded-xl bg-[var(--kn-surface-container)] border border-[var(--kn-outline-variant)] text-[11px] font-medium text-[var(--kn-text)] hover:border-[var(--kn-accent-soft)] disabled:opacity-40"
                            >
                              Device Code
                            </button>
                          </div>

                          {msDeviceFlow && (
                            <div className="p-2.5 rounded-lg bg-[var(--kn-surface-container)] border border-[var(--kn-accent-soft)]/50 flex flex-col gap-1.5">
                              <p className="text-[11px] text-[var(--kn-text)]">
                                Open{' '}
                                <a
                                  href={msDeviceFlow.verificationUri}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="text-[var(--kn-accent-soft)] underline inline-flex items-center gap-1"
                                >
                                  {msDeviceFlow.verificationUri}
                                  <ExternalLink size={11} />
                                </a>{' '}
                                and enter code:
                              </p>
                              <p className="font-mono text-[15px] font-semibold tracking-wider text-[var(--kn-success)]">
                                {msDeviceFlow.userCode}
                              </p>
                              <p className="text-[10px] text-[var(--kn-text-muted)]">Waiting for sign-in confirmation...</p>
                            </div>
                          )}

                          <button
                            type="button"
                            onClick={() => setOauthSetupOpen((v) => !v)}
                            className="inline-flex items-center gap-1 text-[10.5px] text-[var(--kn-text-muted)] hover:text-[var(--kn-text)] self-start"
                          >
                            {oauthSetupOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                            <span>
                              {emailOAuthEnv.microsoftConfigured || form.config.microsoftClientId
                                ? 'Microsoft OAuth App Client ID (Configured)'
                                : 'Microsoft OAuth App Client ID (Required once)'}
                            </span>
                          </button>

                          {oauthSetupOpen && (
                            <div className="flex flex-col gap-1.5 pt-1 border-t border-[var(--kn-outline-variant)]">
                              <p className="text-[10px] text-[var(--kn-text-muted)] leading-[1.4]">
                                In Azure Portal → App Registrations → Public Client (personal + org accounts), add Redirect URI:{' '}
                                <code className="font-mono text-[var(--kn-text)]">
                                  {window.location.origin}/api/oauth/email/microsoft/callback
                                </code>
                              </p>
                              <input
                                type="text"
                                placeholder="Microsoft Azure Application (client) ID"
                                value={form.config.microsoftClientId ?? ''}
                                onChange={(e) => updateAppField('email', 'microsoftClientId', e.target.value)}
                                className="kn-input px-2.5 py-1.5 font-mono text-[11px]"
                              />
                            </div>
                          )}
                        </div>
                      )}

                      {emailPreset === 'gmail' && (
                        <>
                          <div className="grid grid-cols-2 p-0.5 rounded-xl bg-[var(--kn-surface-lowest)] border border-[var(--kn-outline-variant)] gap-0.5">
                            <button
                              type="button"
                              onClick={() => setGmailAuthMode('oauth2')}
                              className={`py-1 rounded-lg text-[11px] font-medium transition-colors ${
                                gmailAuthMode === 'oauth2'
                                  ? 'bg-[var(--kn-surface-container)] text-[var(--kn-text)]'
                                  : 'text-[var(--kn-text-muted)]'
                              }`}
                            >
                              Sign in with Google
                            </button>
                            <button
                              type="button"
                              onClick={() => setGmailAuthMode('app_password')}
                              className={`py-1 rounded-lg text-[11px] font-medium transition-colors ${
                                gmailAuthMode === 'app_password'
                                  ? 'bg-[var(--kn-surface-container)] text-[var(--kn-text)]'
                                  : 'text-[var(--kn-text-muted)]'
                              }`}
                            >
                              16-char App Password
                            </button>
                          </div>

                          {gmailAuthMode === 'oauth2' ? (
                            <div className="p-3 rounded-xl bg-[var(--kn-surface-lowest)] border border-[var(--kn-outline-variant)] flex flex-col gap-2">
                              <p className="text-[11px] text-[var(--kn-text-muted)]">
                                Authenticate with your regular Google login via OAuth 2.0 (no manual 16-char App Password needed).
                              </p>
                              <button
                                type="button"
                                disabled={!canEdit || oauthBusy}
                                onClick={() => void startBrowserOAuth('google')}
                                className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl gloss-cta text-[11.5px] font-medium disabled:opacity-40"
                              >
                                {oauthBusy ? <Loader2 size={13} className="animate-spin" /> : <KeyRound size={13} />}
                                <span>Sign in with Google (OAuth 2.0)</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => setOauthSetupOpen((v) => !v)}
                                className="inline-flex items-center gap-1 text-[10.5px] text-[var(--kn-text-muted)] hover:text-[var(--kn-text)] self-start"
                              >
                                {oauthSetupOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                                <span>
                                  {emailOAuthEnv.googleConfigured || form.config.googleClientId
                                    ? 'Google OAuth Client ID (Configured)'
                                    : 'Google OAuth Client ID (Optional setup)'}
                                </span>
                              </button>
                              {oauthSetupOpen && (
                                <div className="flex flex-col gap-1.5 pt-1 border-t border-[var(--kn-outline-variant)]">
                                  <p className="text-[10px] text-[var(--kn-text-muted)] leading-[1.4]">
                                    Google Cloud Console → Credentials → OAuth Client ID (Web/Desktop), Authorized redirect URI:{' '}
                                    <code className="font-mono text-[var(--kn-text)]">
                                      {window.location.origin}/api/oauth/email/google/callback
                                    </code>
                                  </p>
                                  <input
                                    type="text"
                                    placeholder="Google OAuth Client ID (...apps.googleusercontent.com)"
                                    value={form.config.googleClientId ?? ''}
                                    onChange={(e) => updateAppField('email', 'googleClientId', e.target.value)}
                                    className="kn-input px-2.5 py-1.5 font-mono text-[11px]"
                                  />
                                  {renderSecretInput(
                                    'email',
                                    'googleClientSecret',
                                    'Google Client Secret (only if Web App client)',
                                    form.secrets.googleClientSecret ?? ''
                                  )}
                                </div>
                              )}
                            </div>
                          ) : (
                            <>
                              <input
                                type="email"
                                placeholder="Gmail Address (e.g. you@gmail.com)"
                                value={form.config.user ?? ''}
                                onChange={(e) => handleSimpleEmailChange(e.target.value)}
                                className="kn-input px-2.5 py-1.5 text-[12px]"
                              />
                              {renderSecretInput(
                                'email',
                                'password',
                                item.hasSecret ? '•••••••• (saved)' : '16-char Google App Password (NOT regular password)',
                                form.secrets.password ?? ''
                              )}
                              <p className="text-[10.5px] text-[var(--kn-text-muted)] leading-[1.45]">
                                Google blocks regular Gmail passwords (<code className="font-mono">535 5.7.8</code>). Create a 16-char App Password at{' '}
                                <a
                                  href="https://myaccount.google.com/apppasswords"
                                  target="_blank"
                                  rel="noreferrer"
                                  className="text-[var(--kn-accent-soft)] underline inline-flex items-center gap-0.5"
                                >
                                  myaccount.google.com/apppasswords
                                  <ExternalLink size={10} />
                                </a>{' '}
                                (requires 2-Step Verification) or switch to Sign in with Google.
                              </p>
                            </>
                          )}
                        </>
                      )}

                      {emailPreset !== 'outlook' && emailPreset !== 'gmail' && (
                        <>
                          <input
                            type="email"
                            placeholder="Email Address"
                            value={form.config.user ?? ''}
                            onChange={(e) => handleSimpleEmailChange(e.target.value)}
                            className="kn-input px-2.5 py-1.5 text-[12px]"
                          />
                          {renderSecretInput(
                            'email',
                            'password',
                            item.hasSecret ? '•••••••• (saved)' : 'App-Specific Password / SMTP Password',
                            form.secrets.password ?? ''
                          )}
                          {emailPreset !== 'custom' && (
                            <p className="text-[10.5px] text-[var(--kn-text-muted)]">
                              {EMAIL_PRESETS[emailPreset].hint}
                            </p>
                          )}
                        </>
                      )}

                      <button
                        type="button"
                        onClick={() => setEmailAdvancedOpen((v) => !v)}
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--kn-text-muted)] hover:text-[var(--kn-text)] self-start pt-0.5"
                      >
                        {emailAdvancedOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                        <span>Advanced SMTP &amp; IMAP Settings</span>
                      </button>

                      {emailAdvancedOpen && (
                        <div className="p-2.5 rounded-xl bg-[var(--kn-surface-lowest)] border border-[var(--kn-outline-variant)] flex flex-col gap-2">
                          <p className="font-mono text-[10px] uppercase tracking-wider text-[var(--kn-text-muted)]">
                            Outbound SMTP
                          </p>
                          <div className="grid grid-cols-2 gap-2">
                            <input
                              type="text"
                              placeholder="SMTP Host (smtp.gmail.com)"
                              value={form.config.host ?? ''}
                              onChange={(e) => {
                                setEmailPreset('custom');
                                updateAppField('email', 'host', e.target.value);
                              }}
                              className="kn-input px-2.5 py-1.5 text-[12px] col-span-2"
                            />
                            <input
                              type="text"
                              placeholder="Port (587)"
                              value={form.config.port ?? '587'}
                              onChange={(e) => updateAppField('email', 'port', e.target.value)}
                              className="kn-input px-2.5 py-1.5 font-mono text-[11px]"
                            />
                            <select
                              value={form.config.secure ?? 'false'}
                              onChange={(e) => updateAppField('email', 'secure', e.target.value)}
                              className="kn-input px-2.5 py-1.5 text-[12px]"
                            >
                              <option value="false">STARTTLS (587)</option>
                              <option value="true">SSL/TLS (465)</option>
                            </select>
                            <input
                              type="email"
                              placeholder="Default Recipient (defaults to your email)"
                              value={form.config.to ?? ''}
                              onChange={(e) => updateAppField('email', 'to', e.target.value)}
                              className="kn-input px-2.5 py-1.5 text-[12px] col-span-2"
                            />
                          </div>

                          <p className="font-mono text-[10px] uppercase tracking-wider text-[var(--kn-text-muted)] pt-1 border-t border-[var(--kn-outline-variant)]">
                            Inbound IMAP Polling (Optional)
                          </p>
                          <div className="grid grid-cols-2 gap-2">
                            <input
                              type="text"
                              placeholder="IMAP Host (imap.gmail.com)"
                              value={form.config.imapHost ?? ''}
                              onChange={(e) => updateAppField('email', 'imapHost', e.target.value)}
                              className="kn-input px-2.5 py-1.5 text-[12px] col-span-2"
                            />
                            <input
                              type="text"
                              placeholder="IMAP Port (993)"
                              value={form.config.imapPort ?? '993'}
                              onChange={(e) => updateAppField('email', 'imapPort', e.target.value)}
                              className="kn-input px-2.5 py-1.5 font-mono text-[11px]"
                            />
                            <input
                              type="text"
                              placeholder="Poll interval sec (30)"
                              value={form.config.pollIntervalSec ?? '30'}
                              onChange={(e) => updateAppField('email', 'pollIntervalSec', e.target.value)}
                              className="kn-input px-2.5 py-1.5 font-mono text-[11px]"
                            />
                            <input
                              type="text"
                              placeholder="IMAP User (optional)"
                              value={form.config.imapUser ?? ''}
                              onChange={(e) => updateAppField('email', 'imapUser', e.target.value)}
                              className="kn-input px-2.5 py-1.5 text-[12px]"
                            />
                            {renderSecretInput(
                              'email',
                              'imapPassword',
                              'IMAP Password (optional)',
                              form.secrets.imapPassword ?? ''
                            )}
                          </div>
                        </div>
                      )}

                      {listeners.emailImapActive && (
                        <p className="font-mono text-[10px] text-[var(--kn-text-muted)]">
                          Polling INBOX of {listeners.emailConnectedMailbox || form.config.imapUser || form.config.user} every{' '}
                          {Math.max(10, Number(form.config.pollIntervalSec || 30) || 30)}s (incoming mail only)
                          {listeners.emailLastEventPreview ? ` · Last inbound: ${listeners.emailLastEventPreview}` : ''}
                        </p>
                      )}
                      {listeners.emailLastPollError && (
                        <p className="font-mono text-[10px] text-[var(--kn-error)]">
                          IMAP poll error: {listeners.emailLastPollError}
                        </p>
                      )}
                    </div>
                  )}

                  {item.kind === 'whatsapp' && (
                    <div className="flex flex-col gap-2.5">
                      <select
                        value={form.config.mode ?? 'linked_device'}
                        onChange={(e) => updateAppField('whatsapp', 'mode', e.target.value)}
                        className="kn-input px-2.5 py-1.5 text-[12px]"
                      >
                        <option value="linked_device">WhatsApp Web Linked Device (QR · Free)</option>
                        <option value="cloud_api">Meta WhatsApp Cloud API</option>
                      </select>

                      {(form.config.mode ?? 'linked_device') === 'linked_device' ? (
                        <div className="p-3 rounded-xl bg-[var(--kn-surface-lowest)] border border-[var(--kn-outline-variant)] flex flex-col gap-2.5">
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <span
                                className={`w-2 h-2 rounded-full ${
                                  waSession.status === 'connected'
                                    ? 'bg-[var(--kn-success)]'
                                    : waSession.status === 'qr_ready' || waSession.status === 'connecting'
                                      ? 'bg-[var(--kn-warning)] animate-pulse'
                                      : 'bg-[var(--kn-text-muted)]'
                                }`}
                              />
                              <span className="font-mono text-[11px] text-[var(--kn-text)]">
                                {waSession.status === 'connected'
                                  ? `Connected (${waSession.phoneNumber ? `+${waSession.phoneNumber}` : 'Active'})`
                                  : waSession.status === 'qr_ready'
                                    ? 'Scan QR in WhatsApp -> Linked Devices'
                                    : waSession.status === 'connecting'
                                      ? 'Connecting to WhatsApp...'
                                      : 'Not paired'}
                              </span>
                            </div>

                            {waSession.status === 'connected' ? (
                              <button
                                type="button"
                                onClick={async () => {
                                  setWaSession(await api.disconnectWhatsApp(true));
                                  await loadData();
                                }}
                                className="px-2.5 py-1 rounded-lg border border-[var(--kn-outline-variant)] text-[11px] text-[var(--kn-error)] hover:bg-[var(--kn-error-container)]"
                              >
                                Unlink Device
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={async () => {
                                  const snap = await api.connectWhatsApp();
                                  setWaSession(snap);
                                }}
                                className="px-2.5 py-1 rounded-lg gloss-cta text-[11px] font-medium"
                              >
                                {waSession.status === 'qr_ready' ? 'Waiting for Scan' : 'Pair WhatsApp (QR)'}
                              </button>
                            )}
                          </div>

                          {waSession.qrDataUrl && (
                            <div className="flex flex-col items-center gap-1.5 py-2">
                              <img
                                src={waSession.qrDataUrl}
                                alt="WhatsApp QR Code"
                                className="w-44 h-44 rounded-xl bg-white p-2"
                              />
                              <span className="text-[11px] text-[var(--kn-text-muted)]">
                                Open WhatsApp on your phone → Settings → Linked Devices → Link a Device
                              </span>
                            </div>
                          )}

                          {waSession.lastError && (
                            <p className="font-mono text-[10px] text-[var(--kn-error)]">{waSession.lastError}</p>
                          )}

                          <p className="text-[10.5px] text-[var(--kn-text-muted)]">
                            Your connected default WhatsApp number acts for both receiving instructions and sending replies. To generate templates and send to multiple contacts, use the <strong className="text-[var(--kn-text)]">WhatsApp Connector</strong> block in Studio.
                          </p>

                          {waSession.status === 'connected' && (
                            <div className="flex gap-1.5 pt-1">
                              <input
                                type="text"
                                placeholder="Send test message to my number..."
                                value={waTestMsg}
                                onChange={(e) => setWaTestMsg(e.target.value)}
                                className="kn-input flex-1 px-2.5 py-1 text-[11px]"
                              />
                              <button
                                type="button"
                                onClick={async () => {
                                  try {
                                    await api.sendWhatsAppMessage(waTestMsg || 'Kinatik test');
                                    setAppMsg((m) => ({
                                      ...m,
                                      whatsapp: `Test message sent to +${waSession.phoneNumber ?? 'default'}.`,
                                    }));
                                  } catch (err) {
                                    setAppMsg((m) => ({
                                      ...m,
                                      whatsapp: err instanceof Error ? err.message : String(err),
                                    }));
                                  }
                                }}
                                className="px-2.5 py-1 rounded-lg bg-[var(--kn-surface-container)] border border-[var(--kn-outline-variant)] text-[11px] text-[var(--kn-text)] shrink-0"
                              >
                                Send Test
                              </button>
                            </div>
                          )}
                        </div>
                      ) : (
                        <>
                          <input
                            type="text"
                            placeholder="Phone Number ID"
                            value={form.config.phoneNumberId ?? ''}
                            onChange={(e) => updateAppField('whatsapp', 'phoneNumberId', e.target.value)}
                            className="kn-input px-2.5 py-1.5 font-mono text-[11px]"
                          />
                          {renderSecretInput(
                            'whatsapp',
                            'accessToken',
                            item.hasSecret ? '•••••••• (saved)' : 'Permanent Access Token',
                            form.secrets.accessToken ?? ''
                          )}
                          <input
                            type="text"
                            placeholder="Default Recipient (+1555...)"
                            value={form.config.defaultTo ?? ''}
                            onChange={(e) => updateAppField('whatsapp', 'defaultTo', e.target.value)}
                            className="kn-input px-2.5 py-1.5 font-mono text-[11px]"
                          />
                        </>
                      )}
                    </div>
                  )}

                  {item.kind === 'teams' && (
                    <div className="flex flex-col gap-2">
                      <input
                        type="url"
                        placeholder="Teams Incoming / Reply Webhook URL (https://...)"
                        value={form.config.webhookUrl ?? ''}
                        onChange={(e) => updateAppField('teams', 'webhookUrl', e.target.value)}
                        className="kn-input px-2.5 py-1.5 font-mono text-[11px]"
                      />
                      <p className="text-[10px] text-[var(--kn-text-muted)]">
                        Inbound Teams Outgoing Webhooks POST to <code className="font-mono">/api/hooks/teams/&lt;slug&gt;</code> and require a YES confirmation reply.
                      </p>
                    </div>
                  )}

                  {item.kind === 'slack' && (
                    <div className="flex flex-col gap-2">
                      <div className="flex items-center justify-between text-[10px] font-mono text-[var(--kn-text-muted)]">
                        <span>Socket Mode (Local WebSocket + YES Confirmation)</span>
                        <span
                          className={
                            listeners.slackSocket === 'connected'
                              ? 'text-[var(--kn-success)]'
                              : listeners.slackSocket === 'error'
                                ? 'text-[var(--kn-error)]'
                                : ''
                          }
                        >
                          {listeners.slackSocket}
                        </span>
                      </div>
                      <label className="flex flex-col gap-1">
                        <span className="text-[10px] text-[var(--kn-text-muted)]">
                          App-Level Token (<span className="font-mono">xapp-...</span>, not App ID)
                        </span>
                        {renderSecretInput(
                          'slack',
                          'appToken',
                          item.hasSecret ? 'Saved xapp-... token (or paste new)' : 'xapp-1-...',
                          form.secrets.appToken ?? ''
                        )}
                      </label>
                      <label className="flex flex-col gap-1">
                        <span className="text-[10px] text-[var(--kn-text-muted)]">
                          Bot User OAuth Token (<span className="font-mono">xoxb-...</span>, not Bot ID)
                        </span>
                        {renderSecretInput(
                          'slack',
                          'botToken',
                          item.hasSecret ? 'Saved xoxb-... token (or paste new)' : 'xoxb-...',
                          form.secrets.botToken ?? ''
                        )}
                      </label>
                      <label className="flex flex-col gap-1">
                        <span className="text-[10px] text-[var(--kn-text-muted)]">
                          Channel ID (bot must be invited via <span className="font-mono">/invite @Bot</span>)
                        </span>
                        <input
                          type="text"
                          placeholder="Default Channel ID (e.g. C01234567)"
                          value={form.config.defaultChannel ?? ''}
                          onChange={(e) => updateAppField('slack', 'defaultChannel', e.target.value)}
                          className="kn-input px-2.5 py-1.5 font-mono text-[11px]"
                        />
                      </label>
                      <input
                        type="url"
                        placeholder="Incoming Webhook URL (optional fallback)"
                        value={form.config.webhookUrl ?? ''}
                        onChange={(e) => updateAppField('slack', 'webhookUrl', e.target.value)}
                        className="kn-input px-2.5 py-1.5 font-mono text-[11px]"
                      />
                      {listeners.slackSocket === 'connected' && (
                        <p className="font-mono text-[10px] text-[var(--kn-text-muted)]">
                          {listeners.slackLastEventPreview
                            ? `Last event: ${listeners.slackLastEventPreview}`
                            : 'Waiting for Slack events — ensure Event Subscriptions (message.channels, app_mention) & /invite @Bot are configured.'}
                        </p>
                      )}
                      {listeners.slackError && (
                        <p className="font-mono text-[10px] text-[var(--kn-error)]">{listeners.slackError}</p>
                      )}
                      <details className="rounded-xl border border-[var(--kn-outline-variant)] bg-[var(--kn-surface-lowest)] px-2.5 py-2 text-[10.5px] text-[var(--kn-text-muted)]">
                        <summary className="cursor-pointer font-medium text-[var(--kn-text)]">
                          Required Slack App checklist (4 steps)
                        </summary>
                        <ol className="mt-1.5 list-decimal pl-4 space-y-1">
                          <li>
                            <strong>Socket Mode</strong>: Enable Socket Mode and generate an{' '}
                            <code className="font-mono">xapp-</code> App-Level Token with{' '}
                            <code className="font-mono">connections:write</code>.
                          </li>
                          <li>
                            <strong>Event Subscriptions</strong>: Enable Events and add Bot Events{' '}
                            <code className="font-mono">message.channels</code> and{' '}
                            <code className="font-mono">app_mention</code> (plus{' '}
                            <code className="font-mono">message.groups</code> /{' '}
                            <code className="font-mono">message.im</code> for private channels/DMs), then Save &amp;
                            Reinstall App.
                          </li>
                          <li>
                            <strong>Bot Scopes</strong>: Include{' '}
                            <code className="font-mono">channels:history</code>,{' '}
                            <code className="font-mono">chat:write</code>, and{' '}
                            <code className="font-mono">app_mentions:read</code>.
                          </li>
                          <li>
                            <strong>Invite Bot</strong>: Open your Slack channel and run{' '}
                            <code className="font-mono">/invite @YourBotName</code>, then send your trigger phrase and
                            reply <code className="font-mono">YES</code>.
                          </li>
                        </ol>
                      </details>
                    </div>
                  )}

                  {(msg || item.lastError) && (
                    <p
                      className={`font-mono text-[11px] break-words ${
                        item.status === 'error' ? 'text-[var(--kn-error)]' : 'text-[var(--kn-accent-soft)]'
                      }`}
                    >
                      {msg || item.lastError}
                    </p>
                  )}

                  <div className="flex justify-end gap-2 mt-auto pt-1">
                    <button
                      type="button"
                      disabled={!canEdit || busy}
                      onClick={() => void saveApp(item)}
                      className="px-3 py-1.5 rounded-lg bg-[var(--kn-surface-container)] border border-[var(--kn-outline-variant)] text-[12px] font-medium text-[var(--kn-text)] disabled:opacity-40"
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      disabled={!canEdit || busy}
                      onClick={() => void testApp(item)}
                      className="px-3.5 py-1.5 rounded-lg gloss-cta text-[12px] font-medium disabled:opacity-40"
                    >
                      {busy ? 'Testing...' : 'Test & Connect'}
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </main>
    </div>
  );
}
