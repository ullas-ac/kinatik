import {
  Check,
  CheckCircle2,
  Copy,
  Cpu,
  Eye,
  EyeOff,
  KeyRound,
  Layers,
  Loader2,
  LogOut,
  Moon,
  Plus,
  Sparkles,
  Sun,
  Trash2,
  User,
  Users,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  ProviderConfig,
  ProviderKind,
  WorkspaceApiKey,
  WorkspaceRole,
  WorkspaceUser,
} from '../../shared/types';
import { AppHeader, AppPage } from './AppHeader';

interface AccountPageProps {
  providers: ProviderConfig[];
  apiKeys: WorkspaceApiKey[];
  users: WorkspaceUser[];
  activeUser: WorkspaceUser | null;
  sessionUser: WorkspaceUser | null;
  theme: 'dark' | 'light';
  hasCurrentFlow: boolean;
  onNavigate: (page: AppPage) => void;
  onToggleTheme: () => void;
  onSignOut: () => void;
  onSetTheme: (theme: 'dark' | 'light') => Promise<void>;
  onSaveProvider: (p: {
    id?: string;
    name: string;
    kind: ProviderKind;
    baseUrl: string;
    model: string;
    apiKey?: string;
    isDefault?: boolean;
  }) => Promise<void>;
  onGetProviderDetail: (id: string) => Promise<ProviderConfig>;
  onTestProvider: (id: string) => Promise<string>;
  onTestDraftProvider: (p: {
    providerId?: string;
    name?: string;
    kind: ProviderKind;
    baseUrl: string;
    model: string;
    apiKey?: string;
  }) => Promise<string>;
  onFetchProviderModels: (p: {
    providerId?: string;
    kind: ProviderKind;
    baseUrl: string;
    apiKey?: string;
  }) => Promise<string[]>;
  onDeleteProvider: (id: string) => Promise<void>;
  onCreateApiKey: (name: string) => Promise<string>;
  onDeleteApiKey: (id: string) => Promise<void>;
  onCreateUser: (u: { name: string; email: string; role: WorkspaceRole; password?: string }) => Promise<void>;
  onChangeUserRole: (id: string, role: WorkspaceRole) => Promise<void>;
  onUpdateUserPassword: (id: string, password: string) => Promise<void>;
  onChangeOwnPassword: (currentPassword: string, newPassword: string) => Promise<void>;
  onDeleteUser: (id: string) => Promise<void>;
  onSwitchActiveUser: (id: string) => Promise<void>;
}

/**
 * Dedicated full-page Account, AI Providers, API Keys, and Workspace Roles management view.
 */
export function AccountPage({
  providers,
  apiKeys,
  users,
  activeUser,
  sessionUser,
  theme,
  hasCurrentFlow,
  onNavigate,
  onToggleTheme,
  onSignOut,
  onSetTheme,
  onSaveProvider,
  onGetProviderDetail,
  onTestProvider,
  onTestDraftProvider,
  onFetchProviderModels,
  onDeleteProvider,
  onCreateApiKey,
  onDeleteApiKey,
  onCreateUser,
  onChangeUserRole,
  onUpdateUserPassword,
  onChangeOwnPassword,
  onDeleteUser,
  onSwitchActiveUser,
}: AccountPageProps) {
  const [section, setSection] = useState<'profile' | 'providers' | 'keys' | 'users'>('providers');

  // Dedicated Add New Model form state (strictly for adding new models).
  const [provName, setProvName] = useState('');
  const [provKind, setProvKind] = useState<ProviderKind>('custom');
  const [provUrl, setProvUrl] = useState('');
  const [provModel, setProvModel] = useState('');
  const [provKey, setProvKey] = useState('');
  const [showAddKey, setShowAddKey] = useState(false);
  const [provDefault, setProvDefault] = useState(false);
  const [formMsg, setFormMsg] = useState('');
  const [formIsError, setFormIsError] = useState(false);
  const [testingDraft, setTestingDraft] = useState(false);
  const [fetchedModels, setFetchedModels] = useState<string[]>([]);
  const [fetchingModels, setFetchingModels] = useState(false);

  // Inline card edit state inside Saved Models (expands the clicked card itself).
  const [inlineEditId, setInlineEditId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<{
    name: string;
    kind: ProviderKind;
    baseUrl: string;
    model: string;
    apiKey: string;
    isDefault: boolean;
  } | null>(null);
  const [showEditKey, setShowEditKey] = useState(false);
  const [editModels, setEditModels] = useState<string[]>([]);
  const [editFetching, setEditFetching] = useState(false);
  const [editTesting, setEditTesting] = useState(false);
  const [editMsg, setEditMsg] = useState('');
  const [editIsError, setEditIsError] = useState(false);

  const [listMsg, setListMsg] = useState('');
  const [listIsError, setListIsError] = useState(false);

  const [newKeyName, setNewKeyName] = useState('');
  const [revealedKey, setRevealedKey] = useState('');
  const [copiedKey, setCopiedKey] = useState(false);

  const [userName, setUserName] = useState('');
  const [userEmail, setUserEmail] = useState('');
  const [userPassword, setUserPassword] = useState('');
  const [showInvitePassword, setShowInvitePassword] = useState(false);
  const [userRole, setUserRole] = useState<WorkspaceRole>('editor');
  const [usersMsg, setUsersMsg] = useState('');
  const [usersIsError, setUsersIsError] = useState(false);
  const [resettingUserId, setResettingUserId] = useState<string | null>(null);
  const [resetPasswordDraft, setResetPasswordDraft] = useState('');
  const [showResetPassword, setShowResetPassword] = useState(false);
  const [savingResetPassword, setSavingResetPassword] = useState(false);

  const [ownCurrentPw, setOwnCurrentPw] = useState('');
  const [ownNewPw, setOwnNewPw] = useState('');
  const [ownConfirmPw, setOwnConfirmPw] = useState('');
  const [ownPwBusy, setOwnPwBusy] = useState(false);
  const [ownPwMsg, setOwnPwMsg] = useState('');
  const [ownPwError, setOwnPwError] = useState(false);

  const [deletingProviderId, setDeletingProviderId] = useState<string | null>(null);
  const [creatingKey, setCreatingKey] = useState(false);
  const [deletingKeyId, setDeletingKeyId] = useState<string | null>(null);
  const [creatingUser, setCreatingUser] = useState(false);
  const [deletingUserId, setDeletingUserId] = useState<string | null>(null);

  const isAdmin = !activeUser || activeUser.role === 'admin';
  const isRealAdminPreviewingOtherRole = Boolean(
    sessionUser?.role === 'admin' && activeUser && activeUser.id !== sessionUser.id
  );

  const MODEL_PRESETS: Array<{
    id: string;
    label: string;
    kind: ProviderKind;
    baseUrl: string;
    sampleModel: string;
  }> = [
    { id: 'custom', label: 'Custom Model', kind: 'custom', baseUrl: '', sampleModel: '' },
    {
      id: 'nvidia',
      label: 'NVIDIA NIM',
      kind: 'custom',
      baseUrl: 'https://integrate.api.nvidia.com/v1',
      sampleModel: 'nvidia/nemotron-3-ultra-550b-a55b',
    },
    {
      id: 'openai',
      label: 'OpenAI',
      kind: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      sampleModel: 'gpt-4o-mini',
    },
    {
      id: 'anthropic',
      label: 'Anthropic',
      kind: 'anthropic',
      baseUrl: 'https://api.anthropic.com/v1',
      sampleModel: 'claude-3-7-sonnet-latest',
    },
    {
      id: 'gemini',
      label: 'Google Gemini',
      kind: 'gemini',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      sampleModel: 'gemini-2.5-flash',
    },
    {
      id: 'openrouter',
      label: 'OpenRouter',
      kind: 'openrouter',
      baseUrl: 'https://openrouter.ai/api/v1',
      sampleModel: 'anthropic/claude-3.7-sonnet',
    },
    {
      id: 'ollama',
      label: 'Ollama Local',
      kind: 'ollama',
      baseUrl: 'http://127.0.0.1:11434/v1',
      sampleModel: 'llama3.2',
    },
  ];

  // Group saved model entities into dedicated provider blocks (e.g. NVIDIA, Gemini, OpenAI)
  // so multiple models under the same endpoint appear together while remaining independent entities.
  const providerGroups = useMemo(() => {
    const groups = new Map<
      string,
      { key: string; hostLabel: string; kind: ProviderKind; baseUrl: string; models: ProviderConfig[] }
    >();
    for (const p of providers) {
      const normalizedUrl = p.baseUrl.trim().replace(/\/+$/, '').replace(/\/chat\/completions$/i, '');
      const key = `${p.kind}::${normalizedUrl}`;
      let hostLabel = normalizedUrl;
      try {
        hostLabel = new URL(normalizedUrl).hostname;
      } catch {
        // Keep raw URL when non-standard local path is entered.
      }
      const existing = groups.get(key);
      if (existing) {
        existing.models.push(p);
      } else {
        groups.set(key, { key, hostLabel, kind: p.kind, baseUrl: p.baseUrl, models: [p] });
      }
    }
    return Array.from(groups.values());
  }, [providers]);

  const resetAddForm = () => {
    setProvName('');
    setProvKind('custom');
    setProvUrl('');
    setProvModel('');
    setProvKey('');
    setShowAddKey(false);
    setProvDefault(false);
    setFetchedModels([]);
    setFormMsg('');
    setFormIsError(false);
  };

  const applyPreset = (preset: (typeof MODEL_PRESETS)[number]) => {
    setProvKind(preset.kind);
    setProvUrl(preset.baseUrl);
    setProvModel(preset.sampleModel);
    setProvName(preset.id === 'custom' ? '' : preset.label);
    setFetchedModels([]);
    setFormMsg('');
    setFormIsError(false);
  };

  const handleLoadModels = async () => {
    if (!provUrl.trim()) {
      setFormIsError(true);
      setFormMsg('Enter a Base URL first before fetching models.');
      return;
    }
    setFetchingModels(true);
    setFormMsg('');
    setFormIsError(false);
    try {
      const models = await onFetchProviderModels({
        kind: provKind,
        baseUrl: provUrl.trim(),
        apiKey: provKey.trim() || undefined,
      });
      setFetchedModels(models);
      if (models.length > 0 && !models.includes(provModel.trim())) {
        setProvModel(models[0]);
      }
      setFormMsg(`Fetched ${models.length} models. Select one below to configure.`);
    } catch (err) {
      setFormIsError(true);
      setFormMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setFetchingModels(false);
    }
  };

  const handleTestDraft = async () => {
    if (!provUrl.trim() || !provModel.trim()) {
      setFormIsError(true);
      setFormMsg('Base URL and Model ID are required before testing.');
      return;
    }
    setTestingDraft(true);
    setFormIsError(false);
    setFormMsg('Testing connection with endpoint...');
    try {
      const reply = await onTestDraftProvider({
        name: provName.trim() || provModel.trim(),
        kind: provKind,
        baseUrl: provUrl.trim(),
        model: provModel.trim(),
        apiKey: provKey.trim() || undefined,
      });
      setFormIsError(false);
      setFormMsg(reply);
    } catch (err) {
      setFormIsError(true);
      setFormMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setTestingDraft(false);
    }
  };

  const handleSaveProvider = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!provUrl.trim() || !provModel.trim()) return;
    setFormMsg('');
    setFormIsError(false);
    const derivedName = provName.trim() || provModel.trim().split('/').pop() || provModel.trim();
    try {
      await onSaveProvider({
        name: derivedName,
        kind: provKind,
        baseUrl: provUrl.trim(),
        model: provModel.trim(),
        apiKey: provKey.trim() || undefined,
        isDefault: provDefault,
      });
      resetAddForm();
      setListIsError(false);
      setListMsg(`Added "${derivedName}" to Saved Models.`);
    } catch (err) {
      setFormIsError(true);
      setFormMsg(err instanceof Error ? err.message : String(err));
    }
  };

  /**
   * Expand a saved model card inline for editing and load its actual stored API key
   * so the password field displays it (revealable via the eye toggle) rather than wiping it blank.
   */
  const openInlineEdit = async (p: ProviderConfig) => {
    if (inlineEditId === p.id) {
      setInlineEditId(null);
      setEditDraft(null);
      return;
    }
    setInlineEditId(p.id);
    setShowEditKey(false);
    setEditModels([]);
    setEditMsg('');
    setEditIsError(false);
    setEditDraft({
      name: p.name,
      kind: p.kind,
      baseUrl: p.baseUrl,
      model: p.model,
      apiKey: '',
      isDefault: p.isDefault,
    });
    try {
      const full = await onGetProviderDetail(p.id);
      setEditDraft({
        name: full.name,
        kind: full.kind,
        baseUrl: full.baseUrl,
        model: full.model,
        apiKey: full.apiKey || '',
        isDefault: full.isDefault,
      });
    } catch (err) {
      setEditIsError(true);
      setEditMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const handleInlineFetchModels = async (id: string) => {
    if (!editDraft || !editDraft.baseUrl.trim()) return;
    setEditFetching(true);
    setEditMsg('');
    setEditIsError(false);
    try {
      const models = await onFetchProviderModels({
        providerId: id,
        kind: editDraft.kind,
        baseUrl: editDraft.baseUrl.trim(),
        apiKey: editDraft.apiKey.trim() || undefined,
      });
      setEditModels(models);
      setEditMsg(`Fetched ${models.length} models.`);
    } catch (err) {
      setEditIsError(true);
      setEditMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setEditFetching(false);
    }
  };

  const handleInlineTest = async (id: string) => {
    if (!editDraft || !editDraft.baseUrl.trim() || !editDraft.model.trim()) return;
    setEditTesting(true);
    setEditIsError(false);
    setEditMsg('Testing connection...');
    try {
      const reply = await onTestDraftProvider({
        providerId: id,
        name: editDraft.name.trim() || editDraft.model.trim(),
        kind: editDraft.kind,
        baseUrl: editDraft.baseUrl.trim(),
        model: editDraft.model.trim(),
        apiKey: editDraft.apiKey.trim() || undefined,
      });
      setEditIsError(false);
      setEditMsg(reply);
    } catch (err) {
      setEditIsError(true);
      setEditMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setEditTesting(false);
    }
  };

  const handleInlineSave = async (e: React.FormEvent, id: string) => {
    e.preventDefault();
    if (!editDraft || !editDraft.baseUrl.trim() || !editDraft.model.trim()) return;
    const derivedName = editDraft.name.trim() || editDraft.model.trim().split('/').pop() || editDraft.model.trim();
    try {
      await onSaveProvider({
        id,
        name: derivedName,
        kind: editDraft.kind,
        baseUrl: editDraft.baseUrl.trim(),
        model: editDraft.model.trim(),
        apiKey: editDraft.apiKey,
        isDefault: editDraft.isDefault,
      });
      setInlineEditId(null);
      setEditDraft(null);
      setListIsError(false);
      setListMsg(`Updated "${derivedName}".`);
    } catch (err) {
      setEditIsError(true);
      setEditMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const sections = [
    { id: 'profile' as const, label: 'Profile & Appearance', icon: <User size={15} /> },
    { id: 'providers' as const, label: `AI Models (${providers.length})`, icon: <Cpu size={15} /> },
    { id: 'keys' as const, label: 'Workspace API Keys', icon: <KeyRound size={15} /> },
    { id: 'users' as const, label: 'Users & Access Roles', icon: <Users size={15} /> },
  ];

  return (
    <div className="min-h-screen flex flex-col overview-bg">
      <AppHeader
        activePage="account"
        hasCurrentFlow={hasCurrentFlow}
        activeUser={activeUser}
        theme={theme}
        onNavigate={onNavigate}
        onToggleTheme={onToggleTheme}
        onSignOut={onSignOut}
      />

      <main className="flex-1 max-w-5xl w-full mx-auto px-6 py-9 flex flex-col gap-7 animate-page">
        <div>
          <h1 className="text-[28px] leading-[34px] tracking-[-0.03em] font-semibold text-[var(--kn-text)]">
            Account &amp; Workspace
          </h1>
          <p className="text-[13px] text-[var(--kn-text-muted)] mt-1">
            Configure AI model providers, local API keys, team permissions, and interface appearance.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-6 items-start">
          {/* System Settings Left Nav */}
          <aside className="md:col-span-4 lg:col-span-3 p-2 rounded-2xl gloss-card flex flex-col gap-1">
            {sections.map((s) => {
              const active = section === s.id;
              return (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => {
                    setSection(s.id);
                    setFormMsg('');
                    setListMsg('');
                  }}
                  className={`w-full px-3 py-2.5 rounded-xl flex items-center gap-2.5 text-[12px] font-medium text-left ${
                    active
                      ? 'bg-white/[0.1] text-[var(--kn-text)] border border-[var(--kn-outline-variant)]'
                      : 'text-[var(--kn-text-muted)] hover:text-[var(--kn-text)] hover:bg-white/[0.04]'
                  }`}
                >
                  {s.icon}
                  <span>{s.label}</span>
                </button>
              );
            })}
          </aside>

          {/* Right Content Panel */}
          <section className="md:col-span-8 lg:col-span-9 p-6 rounded-2xl gloss-card flex flex-col gap-5 animate-page" key={section}>
            {section === 'profile' && (
              <>
                <div>
                  <h2 className="text-[16px] font-semibold text-[var(--kn-text)]">Profile &amp; Appearance</h2>
                  <p className="text-[12px] text-[var(--kn-text-muted)] mt-0.5">
                    Local-first workspace stored in <code className="font-mono">~/.kinatik/kinatik.db</code>.
                  </p>
                </div>

                <div className="p-4 rounded-xl bg-[var(--kn-surface-lowest)] border border-[var(--kn-outline-variant)] flex items-center justify-between gap-3 flex-wrap">
                  <div>
                    <p className="text-[13px] font-medium text-[var(--kn-text)]">
                      {sessionUser?.name ?? activeUser?.name ?? 'Workspace User'}
                    </p>
                    <p className="font-mono text-[11px] text-[var(--kn-text-muted)]">
                      {sessionUser?.email ?? activeUser?.email ?? 'Authenticated session'} · Role:{' '}
                      {sessionUser?.role ?? activeUser?.role ?? 'admin'}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="px-2.5 py-1 rounded-full bg-emerald-500/15 text-[var(--kn-success)] font-mono text-[11px] uppercase">
                      Signed In
                    </span>
                    <button
                      type="button"
                      onClick={onSignOut}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[var(--kn-outline-variant)] text-[11.5px] font-medium text-[var(--kn-text)] hover:border-[var(--kn-error)] hover:text-[var(--kn-error)]"
                    >
                      <LogOut size={12} />
                      <span>Sign Out</span>
                    </button>
                  </div>
                </div>

                {sessionUser && (
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      if (ownPwBusy) return;
                      setOwnPwMsg('');
                      setOwnPwError(false);
                      if (ownNewPw.length < 6) {
                        setOwnPwError(true);
                        setOwnPwMsg('New password must be at least 6 characters.');
                        return;
                      }
                      if (ownNewPw !== ownConfirmPw) {
                        setOwnPwError(true);
                        setOwnPwMsg('New passwords do not match.');
                        return;
                      }
                      setOwnPwBusy(true);
                      try {
                        await onChangeOwnPassword(ownCurrentPw, ownNewPw);
                        setOwnCurrentPw('');
                        setOwnNewPw('');
                        setOwnConfirmPw('');
                        setOwnPwMsg('Your password has been updated.');
                      } catch (err) {
                        setOwnPwError(true);
                        setOwnPwMsg(err instanceof Error ? err.message : String(err));
                      } finally {
                        setOwnPwBusy(false);
                      }
                    }}
                    className="p-4 rounded-xl bg-[var(--kn-surface-lowest)] border border-[var(--kn-outline-variant)] flex flex-col gap-3"
                  >
                    <span className="text-[12px] font-medium text-[var(--kn-text)]">Change My Password</span>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <input
                        type="password"
                        required
                        disabled={ownPwBusy}
                        value={ownCurrentPw}
                        onChange={(e) => setOwnCurrentPw(e.target.value)}
                        placeholder="Current password"
                        className="kn-input px-3 py-2 text-[12px]"
                      />
                      <input
                        type="password"
                        required
                        minLength={6}
                        disabled={ownPwBusy}
                        value={ownNewPw}
                        onChange={(e) => setOwnNewPw(e.target.value)}
                        placeholder="New password (min 6)"
                        className="kn-input px-3 py-2 text-[12px]"
                      />
                      <input
                        type="password"
                        required
                        minLength={6}
                        disabled={ownPwBusy}
                        value={ownConfirmPw}
                        onChange={(e) => setOwnConfirmPw(e.target.value)}
                        placeholder="Confirm new password"
                        className="kn-input px-3 py-2 text-[12px]"
                      />
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`text-[11px] ${
                          ownPwError ? 'text-[var(--kn-error)]' : 'text-[var(--kn-success)]'
                        }`}
                      >
                        {ownPwMsg}
                      </span>
                      <button
                        type="submit"
                        disabled={ownPwBusy}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[var(--kn-outline-variant)] text-[11.5px] font-medium text-[var(--kn-text)] hover:border-[var(--kn-accent-soft)] disabled:opacity-40"
                      >
                        {ownPwBusy && <Loader2 size={12} className="animate-spin" />}
                        <span>{ownPwBusy ? 'Updating...' : 'Update Password'}</span>
                      </button>
                    </div>
                  </form>
                )}

                <div className="flex flex-col gap-2">
                  <span className="text-[12px] font-medium text-[var(--kn-text)]">Interface Theme</span>
                  <div className="grid grid-cols-2 gap-3">
                    <button
                      type="button"
                      onClick={() => void onSetTheme('dark')}
                      className={`p-4 rounded-xl border text-left flex items-center gap-3 ${
                        theme === 'dark'
                          ? 'border-[var(--kn-accent-soft)] bg-white/[0.06]'
                          : 'border-[var(--kn-outline-variant)] bg-[var(--kn-surface-lowest)]'
                      }`}
                    >
                      <Moon size={18} className="text-indigo-400" />
                      <div>
                        <p className="text-[13px] font-medium text-[var(--kn-text)]">Obsidian Dark</p>
                        <p className="text-[11px] text-[var(--kn-text-muted)]">Low-glare studio canvas</p>
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => void onSetTheme('light')}
                      className={`p-4 rounded-xl border text-left flex items-center gap-3 ${
                        theme === 'light'
                          ? 'border-[var(--kn-accent-soft)] bg-white/[0.06]'
                          : 'border-[var(--kn-outline-variant)] bg-[var(--kn-surface-lowest)]'
                      }`}
                    >
                      <Sun size={18} className="text-amber-400" />
                      <div>
                        <p className="text-[13px] font-medium text-[var(--kn-text)]">Alabaster Light</p>
                        <p className="text-[11px] text-[var(--kn-text-muted)]">Daylight architectural glass</p>
                      </div>
                    </button>
                  </div>
                </div>
              </>
            )}

            {section === 'providers' && (
              <div className="flex flex-col gap-6">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h2 className="text-[16px] font-semibold text-[var(--kn-text)]">AI Models &amp; Providers</h2>
                    <p className="text-[12px] text-[var(--kn-text-muted)] mt-0.5">
                      Add and test models below. Existing saved models expand in-place when edited.
                    </p>
                  </div>
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[var(--kn-surface-lowest)] border border-[var(--kn-outline-variant)] font-mono text-[11px] text-[var(--kn-text)] shrink-0 tabular-nums">
                    <Layers size={12} className="text-[var(--kn-accent-soft)]" />
                    <span>{providers.length} Saved</span>
                  </span>
                </div>

                {/* Section 1: Add New Model Form (strictly for adding new models only) */}
                {isAdmin && (
                  <form
                    onSubmit={handleSaveProvider}
                    className="p-4 rounded-2xl bg-[var(--kn-surface-lowest)] border border-[var(--kn-outline-strong)] flex flex-col gap-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Sparkles size={14} className="text-[var(--kn-accent-soft)]" />
                        <p className="text-[13px] font-semibold text-[var(--kn-text)]">Add New Model</p>
                      </div>
                      {(provName || provModel || provUrl || provKey) && (
                        <button
                          type="button"
                          onClick={resetAddForm}
                          className="text-[11px] text-[var(--kn-text-muted)] hover:text-[var(--kn-text)]"
                        >
                          Clear Form
                        </button>
                      )}
                    </div>

                    {/* Non-persisted quick-fill templates */}
                    <div className="flex flex-wrap gap-1.5">
                      {MODEL_PRESETS.map((preset) => (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() => applyPreset(preset)}
                          className={`px-2.5 py-1 rounded-lg border text-[11px] font-medium transition-colors ${
                            provUrl === preset.baseUrl && provKind === preset.kind
                              ? 'bg-white/[0.1] border-[var(--kn-accent-soft)] text-[var(--kn-text)]'
                              : 'bg-[var(--kn-surface-container)] border-[var(--kn-outline-variant)] text-[var(--kn-text-muted)] hover:text-[var(--kn-text)]'
                          }`}
                        >
                          {preset.label}
                        </button>
                      ))}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <input
                        type="text"
                        value={provName}
                        onChange={(e) => setProvName(e.target.value)}
                        placeholder="Display Name (e.g. NVIDIA Nemotron 3 Ultra)"
                        className="kn-input px-3 py-2 text-[12px]"
                      />
                      <select
                        value={provKind}
                        onChange={(e) => setProvKind(e.target.value as ProviderKind)}
                        className="kn-input px-3 py-2 text-[12px]"
                      >
                        <option value="custom">Custom OpenAI-Compatible</option>
                        <option value="openai">OpenAI</option>
                        <option value="anthropic">Anthropic</option>
                        <option value="gemini">Google Gemini</option>
                        <option value="ollama">Local Ollama</option>
                        <option value="openrouter">OpenRouter</option>
                      </select>
                    </div>

                    <input
                      type="url"
                      required
                      value={provUrl}
                      onChange={(e) => setProvUrl(e.target.value)}
                      placeholder="Base URL (e.g. https://integrate.api.nvidia.com/v1)"
                      className="kn-input px-3 py-2 font-mono text-[11px]"
                    />

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div className="flex gap-1.5">
                        <input
                          type="text"
                          required
                          value={provModel}
                          onChange={(e) => setProvModel(e.target.value)}
                          placeholder="Model ID (e.g. nvidia/nemotron-3-ultra-550b-a55b)"
                          className="kn-input flex-1 px-3 py-2 font-mono text-[11px]"
                        />
                        <button
                          type="button"
                          disabled={fetchingModels}
                          onClick={() => void handleLoadModels()}
                          title="Fetch available models from endpoint"
                          className="px-2.5 py-2 rounded-lg bg-[var(--kn-surface-container)] border border-[var(--kn-outline-variant)] text-[11px] font-medium text-[var(--kn-text)] hover:border-[var(--kn-accent-soft)] whitespace-nowrap disabled:opacity-50"
                        >
                          {fetchingModels ? 'Fetching...' : 'Fetch Models'}
                        </button>
                      </div>
                      <div className="relative flex items-center">
                        <input
                          type={showAddKey ? 'text' : 'password'}
                          value={provKey}
                          onChange={(e) => setProvKey(e.target.value)}
                          placeholder="API Key"
                          className="kn-input pr-9 pl-3 py-2 font-mono text-[11px]"
                        />
                        <button
                          type="button"
                          onClick={() => setShowAddKey((s) => !s)}
                          aria-label={showAddKey ? 'Hide API key' : 'Show API key'}
                          className="absolute right-2.5 text-[var(--kn-text-muted)] hover:text-[var(--kn-text)]"
                        >
                          {showAddKey ? <EyeOff size={14} /> : <Eye size={14} />}
                        </button>
                      </div>
                    </div>

                    {fetchedModels.length > 0 && (
                      <select
                        value={fetchedModels.includes(provModel) ? provModel : ''}
                        onChange={(e) => {
                          const selectedModel = e.target.value;
                          if (!selectedModel) return;
                          setProvModel(selectedModel);
                          if (!provName.trim()) {
                            setProvName(selectedModel.split('/').pop() || selectedModel);
                          }
                        }}
                        className="kn-input px-3 py-2 font-mono text-[11px]"
                      >
                        <option value="">Select from {fetchedModels.length} fetched models...</option>
                        {fetchedModels.map((m) => (
                          <option key={m} value={m}>
                            {m}
                          </option>
                        ))}
                      </select>
                    )}

                    {formMsg && (
                      <div
                        className={`p-2.5 rounded-xl border font-mono text-[11px] break-words ${
                          formIsError
                            ? 'bg-[var(--kn-error-container)] border-[var(--kn-error)]/40 text-[var(--kn-on-error-container)]'
                            : 'bg-emerald-500/10 border-emerald-500/30 text-[var(--kn-success)]'
                        }`}
                      >
                        {formMsg}
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <button
                        type="button"
                        role="switch"
                        aria-checked={provDefault}
                        onClick={() => setProvDefault((d) => !d)}
                        className="inline-flex items-center gap-2 text-[12px] text-[var(--kn-text)]"
                      >
                        <span
                          className={`w-8 h-4.5 rounded-full p-0.5 flex items-center transition-colors ${
                            provDefault ? 'bg-[var(--kn-accent)] justify-end' : 'bg-[var(--kn-surface-container)] justify-start'
                          }`}
                        >
                          <span className="w-3.5 h-3.5 rounded-full bg-white" />
                        </span>
                        <span>Set as default model</span>
                      </button>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={testingDraft}
                          onClick={() => void handleTestDraft()}
                          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-[var(--kn-surface-container)] border border-[var(--kn-outline-strong)] text-[12px] font-medium text-[var(--kn-text)] hover:border-[var(--kn-accent-soft)] disabled:opacity-50"
                        >
                          <CheckCircle2 size={13} className="text-[var(--kn-success)]" />
                          <span>{testingDraft ? 'Testing...' : 'Test Connection'}</span>
                        </button>
                        <button type="submit" className="px-4 py-1.5 rounded-xl gloss-cta text-[12px] font-medium">
                          Save Model
                        </button>
                      </div>
                    </div>
                  </form>
                )}

                {/* Section 2: Separated Saved Models List (Grouped by Vendor / Endpoint, Inline Edit Only) */}
                <div className="pt-4 border-t border-[var(--kn-outline-variant)] flex flex-col gap-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <h3 className="text-[14px] font-semibold text-[var(--kn-text)]">Saved Models</h3>
                      <span className="px-2 py-0.5 rounded-full bg-[var(--kn-surface-container)] border border-[var(--kn-outline-variant)] font-mono text-[11px] text-[var(--kn-text)] tabular-nums">
                        {providers.length}
                      </span>
                    </div>
                    <span className="font-mono text-[11px] text-[var(--kn-text-muted)]">
                      {providerGroups.length} {providerGroups.length === 1 ? 'provider' : 'providers'}
                    </span>
                  </div>

                  {listMsg && (
                    <div
                      className={`p-2.5 rounded-xl border font-mono text-[11px] break-words ${
                        listIsError
                          ? 'bg-[var(--kn-error-container)] border-[var(--kn-error)]/40 text-[var(--kn-on-error-container)]'
                          : 'bg-[var(--kn-surface-lowest)] border-[var(--kn-outline-variant)] text-[var(--kn-accent-soft)]'
                      }`}
                    >
                      {listMsg}
                    </div>
                  )}

                  {providers.length === 0 ? (
                    <div className="p-8 rounded-2xl border border-dashed border-[var(--kn-outline-variant)] text-center flex flex-col items-center gap-1.5">
                      <p className="text-[13px] font-medium text-[var(--kn-text)]">0 saved models</p>
                      <p className="text-[12px] text-[var(--kn-text-muted)]">
                        Choose a template or enter a custom model above, click Test Connection, then Save Model.
                      </p>
                    </div>
                  ) : (
                    <div className="flex flex-col gap-3">
                      {providerGroups.map((group) => (
                        <div
                          key={group.key}
                          className="p-3.5 rounded-2xl bg-[var(--kn-surface-lowest)] border border-[var(--kn-outline-variant)] flex flex-col gap-2.5"
                        >
                          <div className="flex items-center justify-between gap-2 pb-2 border-b border-[var(--kn-outline-variant)]">
                            <div className="min-w-0 flex items-center gap-2">
                              <span className="text-[12px] font-semibold text-[var(--kn-text)] truncate">
                                {group.hostLabel}
                              </span>
                              <span className="px-1.5 py-0.5 rounded bg-[var(--kn-surface-container)] font-mono text-[10px] uppercase text-[var(--kn-text-muted)]">
                                {group.kind}
                              </span>
                              <span className="font-mono text-[10px] text-[var(--kn-text-muted)]">
                                · {group.models.length} {group.models.length === 1 ? 'model' : 'models'}
                              </span>
                            </div>
                          </div>

                          <div className="flex flex-col gap-2">
                            {group.models.map((p) => {
                              const isExpanded = inlineEditId === p.id && editDraft !== null;
                              return (
                                <div
                                  key={p.id}
                                  className="p-3 rounded-xl bg-[var(--kn-surface-low)] border border-[var(--kn-outline-variant)] flex flex-col gap-3 transition-all"
                                >
                                  <div className="flex items-center justify-between gap-3">
                                    <div className="min-w-0">
                                      <p className="text-[13px] font-medium text-[var(--kn-text)] truncate">
                                        {p.name}{' '}
                                        {p.isDefault && (
                                          <span className="ml-1.5 px-1.5 py-0.5 rounded bg-emerald-500/15 font-mono text-[10px] text-[var(--kn-success)]">
                                            Default
                                          </span>
                                        )}
                                      </p>
                                      <p className="font-mono text-[11px] text-[var(--kn-text-muted)] truncate mt-0.5">
                                        {p.model} · {p.hasKey ? p.apiKey : 'No key set'}
                                      </p>
                                    </div>
                                    <div className="flex items-center gap-1.5 shrink-0">
                                      <button
                                        type="button"
                                        onClick={async () => {
                                          setListIsError(false);
                                          setListMsg(`Testing ${p.name}...`);
                                          try {
                                            setListMsg(await onTestProvider(p.id));
                                          } catch (err) {
                                            setListIsError(true);
                                            setListMsg(err instanceof Error ? err.message : String(err));
                                          }
                                        }}
                                        className="px-2.5 py-1 rounded-lg text-[11px] border border-[var(--kn-outline-variant)] text-[var(--kn-text)] hover:border-[var(--kn-accent-soft)]"
                                      >
                                        Test
                                      </button>
                                      {isAdmin && (
                                        <>
                                          <button
                                            type="button"
                                            onClick={() => void openInlineEdit(p)}
                                            className={`px-2.5 py-1 rounded-lg text-[11px] border transition-colors ${
                                              isExpanded
                                                ? 'border-[var(--kn-accent-soft)] bg-white/[0.08] text-[var(--kn-text)]'
                                                : 'border-[var(--kn-outline-variant)] text-[var(--kn-text-muted)] hover:text-[var(--kn-text)]'
                                            }`}
                                          >
                                            {isExpanded ? 'Close' : 'Edit'}
                                          </button>
                                          <button
                                            type="button"
                                            disabled={deletingProviderId === p.id}
                                            onClick={async () => {
                                              if (inlineEditId === p.id) {
                                                setInlineEditId(null);
                                                setEditDraft(null);
                                              }
                                              setDeletingProviderId(p.id);
                                              try {
                                                await onDeleteProvider(p.id);
                                              } finally {
                                                setDeletingProviderId(null);
                                              }
                                            }}
                                            title="Delete saved model"
                                            className="p-1.5 rounded-lg text-[var(--kn-text-muted)] hover:text-[var(--kn-error)] disabled:opacity-40"
                                          >
                                            {deletingProviderId === p.id ? (
                                              <Loader2 size={14} className="animate-spin" />
                                            ) : (
                                              <Trash2 size={14} />
                                            )}
                                          </button>
                                        </>
                                      )}
                                    </div>
                                  </div>

                                  {isExpanded && editDraft && (
                                    <form
                                      onSubmit={(e) => void handleInlineSave(e, p.id)}
                                      className="pt-3 border-t border-[var(--kn-outline-variant)] flex flex-col gap-2.5 animate-page"
                                    >
                                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                        <input
                                          type="text"
                                          required
                                          value={editDraft.name}
                                          onChange={(e) => setEditDraft({ ...editDraft, name: e.target.value })}
                                          placeholder="Display Name"
                                          className="kn-input px-3 py-1.5 text-[12px]"
                                        />
                                        <select
                                          value={editDraft.kind}
                                          onChange={(e) =>
                                            setEditDraft({ ...editDraft, kind: e.target.value as ProviderKind })
                                          }
                                          className="kn-input px-3 py-1.5 text-[12px]"
                                        >
                                          <option value="custom">Custom OpenAI-Compatible</option>
                                          <option value="openai">OpenAI</option>
                                          <option value="anthropic">Anthropic</option>
                                          <option value="gemini">Google Gemini</option>
                                          <option value="ollama">Local Ollama</option>
                                          <option value="openrouter">OpenRouter</option>
                                        </select>
                                      </div>

                                      <input
                                        type="url"
                                        required
                                        value={editDraft.baseUrl}
                                        onChange={(e) => setEditDraft({ ...editDraft, baseUrl: e.target.value })}
                                        placeholder="Base URL"
                                        className="kn-input px-3 py-1.5 font-mono text-[11px]"
                                      />

                                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                        <div className="flex gap-1.5">
                                          <input
                                            type="text"
                                            required
                                            value={editDraft.model}
                                            onChange={(e) => setEditDraft({ ...editDraft, model: e.target.value })}
                                            placeholder="Model ID"
                                            className="kn-input flex-1 px-3 py-1.5 font-mono text-[11px]"
                                          />
                                          <button
                                            type="button"
                                            disabled={editFetching}
                                            onClick={() => void handleInlineFetchModels(p.id)}
                                            className="px-2.5 py-1.5 rounded-lg bg-[var(--kn-surface-container)] border border-[var(--kn-outline-variant)] text-[11px] font-medium text-[var(--kn-text)] hover:border-[var(--kn-accent-soft)] whitespace-nowrap disabled:opacity-50"
                                          >
                                            {editFetching ? '...' : 'Fetch'}
                                          </button>
                                        </div>

                                        <div className="relative flex items-center">
                                          <input
                                            type={showEditKey ? 'text' : 'password'}
                                            value={editDraft.apiKey}
                                            onChange={(e) => setEditDraft({ ...editDraft, apiKey: e.target.value })}
                                            placeholder="API Key"
                                            className="kn-input pr-9 pl-3 py-1.5 font-mono text-[11px]"
                                          />
                                          <button
                                            type="button"
                                            onClick={() => setShowEditKey((s) => !s)}
                                            aria-label={showEditKey ? 'Hide API key' : 'Show API key'}
                                            className="absolute right-2.5 text-[var(--kn-text-muted)] hover:text-[var(--kn-text)]"
                                          >
                                            {showEditKey ? <EyeOff size={14} /> : <Eye size={14} />}
                                          </button>
                                        </div>
                                      </div>

                                      {editModels.length > 0 && (
                                        <select
                                          value={editModels.includes(editDraft.model) ? editDraft.model : ''}
                                          onChange={(e) =>
                                            e.target.value && setEditDraft({ ...editDraft, model: e.target.value })
                                          }
                                          className="kn-input px-3 py-1.5 font-mono text-[11px]"
                                        >
                                          <option value="">Select from {editModels.length} fetched models...</option>
                                          {editModels.map((m) => (
                                            <option key={m} value={m}>
                                              {m}
                                            </option>
                                          ))}
                                        </select>
                                      )}

                                      {editMsg && (
                                        <div
                                          className={`p-2 rounded-xl border font-mono text-[11px] break-words ${
                                            editIsError
                                              ? 'bg-[var(--kn-error-container)] border-[var(--kn-error)]/40 text-[var(--kn-on-error-container)]'
                                              : 'bg-emerald-500/10 border-emerald-500/30 text-[var(--kn-success)]'
                                          }`}
                                        >
                                          {editMsg}
                                        </div>
                                      )}

                                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                                        <button
                                          type="button"
                                          role="switch"
                                          aria-checked={editDraft.isDefault}
                                          onClick={() =>
                                            setEditDraft({ ...editDraft, isDefault: !editDraft.isDefault })
                                          }
                                          className="inline-flex items-center gap-2 text-[12px] text-[var(--kn-text)]"
                                        >
                                          <span
                                            className={`w-8 h-4.5 rounded-full p-0.5 flex items-center transition-colors ${
                                              editDraft.isDefault
                                                ? 'bg-[var(--kn-accent)] justify-end'
                                                : 'bg-[var(--kn-surface-container)] justify-start'
                                            }`}
                                          >
                                            <span className="w-3.5 h-3.5 rounded-full bg-white" />
                                          </span>
                                          <span>Default model</span>
                                        </button>

                                        <div className="flex items-center gap-2">
                                          <button
                                            type="button"
                                            onClick={() => {
                                              setInlineEditId(null);
                                              setEditDraft(null);
                                            }}
                                            className="px-3 py-1.5 text-[11px] text-[var(--kn-text-muted)] hover:text-[var(--kn-text)]"
                                          >
                                            Cancel
                                          </button>
                                          <button
                                            type="button"
                                            disabled={editTesting}
                                            onClick={() => void handleInlineTest(p.id)}
                                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[var(--kn-surface-container)] border border-[var(--kn-outline-strong)] text-[11px] font-medium text-[var(--kn-text)] hover:border-[var(--kn-accent-soft)] disabled:opacity-50"
                                          >
                                            <CheckCircle2 size={12} className="text-[var(--kn-success)]" />
                                            <span>{editTesting ? 'Testing...' : 'Test'}</span>
                                          </button>
                                          <button
                                            type="submit"
                                            className="px-3.5 py-1.5 rounded-lg gloss-cta text-[11px] font-medium"
                                          >
                                            Save Changes
                                          </button>
                                        </div>
                                      </div>
                                    </form>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {section === 'keys' && (
              <>
                <div>
                  <h2 className="text-[16px] font-semibold text-[var(--kn-text)]">Workspace API Keys</h2>
                  <p className="text-[12px] text-[var(--kn-text-muted)] mt-0.5">
                    Create bearer keys for protected Local API trigger endpoints (<code className="font-mono">/api/hooks/:slug</code>).
                  </p>
                </div>

                {isAdmin && (
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      if (creatingKey) return;
                      setCreatingKey(true);
                      try {
                        const created = await onCreateApiKey(newKeyName.trim() || 'Local Key');
                        setRevealedKey(created);
                        setNewKeyName('');
                      } finally {
                        setCreatingKey(false);
                      }
                    }}
                    className="flex gap-2"
                  >
                    <input
                      type="text"
                      disabled={creatingKey}
                      value={newKeyName}
                      onChange={(e) => setNewKeyName(e.target.value)}
                      placeholder="Key label (e.g. Production Webhook)"
                      className="kn-input flex-1 px-3 py-2 text-[12px]"
                    />
                    <button
                      type="submit"
                      disabled={creatingKey}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl gloss-cta text-[12px] font-medium whitespace-nowrap disabled:opacity-50"
                    >
                      {creatingKey ? <Loader2 size={14} className="animate-spin" /> : <Plus size={14} />}
                      <span>{creatingKey ? 'Creating...' : 'Create API Key'}</span>
                    </button>
                  </form>
                )}

                {revealedKey && (
                  <div className="p-3.5 rounded-xl bg-[var(--kn-surface-lowest)] border border-emerald-400/50 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-[11px] text-[var(--kn-success)] mb-1">Copy now — shown once:</p>
                      <p className="font-mono text-[11px] text-[var(--kn-text)] break-all">{revealedKey}</p>
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        await navigator.clipboard.writeText(revealedKey);
                        setCopiedKey(true);
                        setTimeout(() => setCopiedKey(false), 1500);
                      }}
                      className="px-2.5 py-1.5 rounded-lg bg-[var(--kn-surface-container)] border border-[var(--kn-outline-variant)] text-[11px] text-[var(--kn-text)] inline-flex items-center gap-1 shrink-0"
                    >
                      {copiedKey ? <Check size={12} className="text-emerald-400" /> : <Copy size={12} />}
                      <span>{copiedKey ? 'Copied' : 'Copy'}</span>
                    </button>
                  </div>
                )}

                <div className="flex flex-col gap-2">
                  {apiKeys.length === 0 ? (
                    <p className="text-[12px] text-[var(--kn-text-muted)]">No workspace API keys created yet.</p>
                  ) : (
                    apiKeys.map((k) => (
                      <div
                        key={k.id}
                        className="p-3 rounded-xl bg-[var(--kn-surface-lowest)] border border-[var(--kn-outline-variant)] flex items-center justify-between"
                      >
                        <div>
                          <p className="text-[13px] font-medium text-[var(--kn-text)]">{k.name}</p>
                          <p className="font-mono text-[11px] text-[var(--kn-text-muted)]">
                            {k.prefix} · Created {new Date(k.createdAt).toLocaleDateString()}
                          </p>
                        </div>
                        {isAdmin && (
                          <button
                            type="button"
                            disabled={deletingKeyId === k.id}
                            onClick={async () => {
                              setDeletingKeyId(k.id);
                              try {
                                await onDeleteApiKey(k.id);
                              } finally {
                                setDeletingKeyId(null);
                              }
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] text-[var(--kn-error)] hover:bg-[var(--kn-error-container)] disabled:opacity-40"
                          >
                            {deletingKeyId === k.id && <Loader2 size={11} className="animate-spin" />}
                            <span>{deletingKeyId === k.id ? 'Revoking...' : 'Revoke'}</span>
                          </button>
                        )}
                      </div>
                    ))
                  )}
                </div>
              </>
            )}

            {section === 'users' && (
              <>
                <div>
                  <h2 className="text-[16px] font-semibold text-[var(--kn-text)]">Users &amp; Access Roles</h2>
                  <p className="text-[12px] text-[var(--kn-text-muted)] mt-0.5">
                    Invite accounts with email &amp; password, reset passwords, promote users to Admin, or preview roles.
                  </p>
                </div>

                {isRealAdminPreviewingOtherRole && sessionUser && (
                  <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-400/35 flex items-center justify-between gap-2">
                    <span className="text-[12px] text-[var(--kn-warning)]">
                      Previewing workspace as <strong>{activeUser?.name}</strong> ({activeUser?.role}).
                    </span>
                    <button
                      type="button"
                      onClick={() => void onSwitchActiveUser(sessionUser.id)}
                      className="px-2.5 py-1 rounded-lg bg-[var(--kn-surface-lowest)] border border-[var(--kn-outline-variant)] text-[11px] font-medium text-[var(--kn-text)] hover:border-[var(--kn-accent-soft)]"
                    >
                      Return to Admin
                    </button>
                  </div>
                )}

                {usersMsg && (
                  <div
                    className={`px-3 py-2 rounded-xl border text-[12px] ${
                      usersIsError
                        ? 'bg-[var(--kn-error-container)] border-[var(--kn-error)]/30 text-[var(--kn-on-error-container)]'
                        : 'bg-emerald-500/10 border-emerald-500/30 text-[var(--kn-success)]'
                    }`}
                  >
                    {usersMsg}
                  </div>
                )}

                <div className="flex flex-col gap-2">
                  {users.map((u) => {
                    const isActive = activeUser?.id === u.id;
                    const isResetting = resettingUserId === u.id;
                    return (
                      <div
                        key={u.id}
                        className="p-3 rounded-xl bg-[var(--kn-surface-lowest)] border border-[var(--kn-outline-variant)] flex flex-col gap-2.5"
                      >
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <div className="min-w-0">
                            <p className="text-[13px] font-medium text-[var(--kn-text)] truncate">
                              {u.name}{' '}
                              {isActive && (
                                <span className="ml-1.5 text-[10px] font-mono text-[var(--kn-success)]">· Active</span>
                              )}
                              {!u.hasPassword && (
                                <span className="ml-1.5 text-[10px] font-mono text-[var(--kn-text-muted)]">
                                  · No password
                                </span>
                              )}
                            </p>
                            <p className="font-mono text-[11px] text-[var(--kn-text-muted)] truncate">{u.email}</p>
                          </div>
                          <div className="flex items-center gap-2 shrink-0 flex-wrap">
                            <select
                              disabled={!isAdmin}
                              value={u.role}
                              onChange={async (e) => {
                                setUsersMsg('');
                                setUsersIsError(false);
                                try {
                                  await onChangeUserRole(u.id, e.target.value as WorkspaceRole);
                                  setUsersMsg(`Updated ${u.name}'s role to ${e.target.value}.`);
                                } catch (err) {
                                  setUsersIsError(true);
                                  setUsersMsg(err instanceof Error ? err.message : String(err));
                                }
                              }}
                              className="kn-input !w-auto px-2.5 py-1 text-[11px]"
                            >
                              <option value="admin">Admin</option>
                              <option value="editor">Editor</option>
                              <option value="readonly">Readonly</option>
                            </select>
                            {(isAdmin || sessionUser?.role === 'admin') && (
                              <button
                                type="button"
                                onClick={() => void onSwitchActiveUser(u.id)}
                                className="px-2.5 py-1 rounded-lg border border-[var(--kn-outline-variant)] text-[11px] text-[var(--kn-text)] hover:border-[var(--kn-accent-soft)]"
                              >
                                Use Role
                              </button>
                            )}
                            {isAdmin && (
                              <button
                                type="button"
                                title="Set or change account password"
                                onClick={() => {
                                  if (isResetting) {
                                    setResettingUserId(null);
                                    setResetPasswordDraft('');
                                  } else {
                                    setResettingUserId(u.id);
                                    setResetPasswordDraft('');
                                    setShowResetPassword(false);
                                  }
                                }}
                                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] ${
                                  isResetting
                                    ? 'border-[var(--kn-accent-soft)] text-[var(--kn-accent-soft)] bg-white/[0.05]'
                                    : 'border-[var(--kn-outline-variant)] text-[var(--kn-text-muted)] hover:text-[var(--kn-text)]'
                                }`}
                              >
                                <KeyRound size={11} />
                                <span>Password</span>
                              </button>
                            )}
                            {isAdmin && users.length > 1 && (
                              <button
                                type="button"
                                disabled={deletingUserId === u.id}
                                onClick={async () => {
                                  setUsersMsg('');
                                  setUsersIsError(false);
                                  setDeletingUserId(u.id);
                                  try {
                                    await onDeleteUser(u.id);
                                  } catch (err) {
                                    setUsersIsError(true);
                                    setUsersMsg(err instanceof Error ? err.message : String(err));
                                  } finally {
                                    setDeletingUserId(null);
                                  }
                                }}
                                className="p-1 text-[var(--kn-text-muted)] hover:text-[var(--kn-error)] disabled:opacity-40"
                              >
                                {deletingUserId === u.id ? <Loader2 size={13} className="animate-spin" /> : <Trash2 size={13} />}
                              </button>
                            )}
                          </div>
                        </div>

                        {isResetting && isAdmin && (
                          <form
                            onSubmit={async (e) => {
                              e.preventDefault();
                              if (savingResetPassword) return;
                              setUsersMsg('');
                              setUsersIsError(false);
                              if (resetPasswordDraft.length < 6) {
                                setUsersIsError(true);
                                setUsersMsg('Password must be at least 6 characters.');
                                return;
                              }
                              setSavingResetPassword(true);
                              try {
                                await onUpdateUserPassword(u.id, resetPasswordDraft);
                                setResettingUserId(null);
                                setResetPasswordDraft('');
                                setUsersMsg(`Password updated for ${u.email}.`);
                              } catch (err) {
                                setUsersIsError(true);
                                setUsersMsg(err instanceof Error ? err.message : String(err));
                              } finally {
                                setSavingResetPassword(false);
                              }
                            }}
                            className="flex items-center gap-2 pt-2 border-t border-[var(--kn-outline-variant)]"
                          >
                            <div className="relative flex-1">
                              <input
                                type={showResetPassword ? 'text' : 'password'}
                                required
                                minLength={6}
                                disabled={savingResetPassword}
                                value={resetPasswordDraft}
                                onChange={(e) => setResetPasswordDraft(e.target.value)}
                                placeholder={`New password for ${u.email} (min 6 chars)`}
                                className="kn-input px-3 py-1.5 pr-8 text-[12px]"
                              />
                              <button
                                type="button"
                                onClick={() => setShowResetPassword((prev) => !prev)}
                                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--kn-text-muted)] hover:text-[var(--kn-text)]"
                              >
                                {showResetPassword ? <EyeOff size={13} /> : <Eye size={13} />}
                              </button>
                            </div>
                            <button
                              type="submit"
                              disabled={savingResetPassword}
                              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg gloss-cta text-[11.5px] font-medium disabled:opacity-50"
                            >
                              {savingResetPassword && <Loader2 size={11} className="animate-spin" />}
                              <span>{savingResetPassword ? 'Saving...' : 'Save Password'}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setResettingUserId(null);
                                setResetPasswordDraft('');
                              }}
                              className="px-2.5 py-1.5 rounded-lg text-[11.5px] text-[var(--kn-text-muted)] hover:text-[var(--kn-text)]"
                            >
                              Cancel
                            </button>
                          </form>
                        )}
                      </div>
                    );
                  })}
                </div>

                {isAdmin && (
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      if (!userName.trim() || !userEmail.trim() || userPassword.length < 6 || creatingUser) return;
                      setUsersMsg('');
                      setUsersIsError(false);
                      setCreatingUser(true);
                      try {
                        await onCreateUser({
                          name: userName.trim(),
                          email: userEmail.trim(),
                          role: userRole,
                          password: userPassword,
                        });
                        setUsersMsg(`Invited ${userEmail.trim().toLowerCase()} — they can now sign in with that email & password.`);
                        setUserName('');
                        setUserEmail('');
                        setUserPassword('');
                      } catch (err) {
                        setUsersIsError(true);
                        setUsersMsg(err instanceof Error ? err.message : String(err));
                      } finally {
                        setCreatingUser(false);
                      }
                    }}
                    className="flex flex-col gap-2 pt-3 border-t border-[var(--kn-outline-variant)]"
                  >
                    <span className="text-[12px] font-medium text-[var(--kn-text)]">
                      Invite / Create Account (with Login Password)
                    </span>
                    <div className="flex flex-col gap-2">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <input
                          type="text"
                          required
                          disabled={creatingUser}
                          value={userName}
                          onChange={(e) => setUserName(e.target.value)}
                          placeholder="Full Name"
                          className="kn-input px-3 py-2 text-[12px]"
                        />
                        <input
                          type="email"
                          required
                          disabled={creatingUser}
                          value={userEmail}
                          onChange={(e) => setUserEmail(e.target.value)}
                          placeholder="teammate@company.com"
                          className="kn-input px-3 py-2 text-[12px]"
                        />
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
                        <div className="relative sm:col-span-6">
                          <input
                            type={showInvitePassword ? 'text' : 'password'}
                            required
                            minLength={6}
                            disabled={creatingUser}
                            value={userPassword}
                            onChange={(e) => setUserPassword(e.target.value)}
                            placeholder="Login Password (min 6 chars)"
                            className="kn-input px-3 py-2 pr-8 text-[12px]"
                          />
                          <button
                            type="button"
                            onClick={() => setShowInvitePassword((prev) => !prev)}
                            aria-label={showInvitePassword ? 'Hide password' : 'Show password'}
                            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--kn-text-muted)] hover:text-[var(--kn-text)]"
                          >
                            {showInvitePassword ? <EyeOff size={13} /> : <Eye size={13} />}
                          </button>
                        </div>
                        <select
                          disabled={creatingUser}
                          value={userRole}
                          onChange={(e) => setUserRole(e.target.value as WorkspaceRole)}
                          className="kn-input sm:col-span-3 px-2.5 py-2 text-[12px]"
                        >
                          <option value="admin">Admin</option>
                          <option value="editor">Editor</option>
                          <option value="readonly">Readonly</option>
                        </select>
                        <button
                          type="submit"
                          disabled={creatingUser}
                          className="sm:col-span-3 w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl gloss-cta text-[12px] font-medium disabled:opacity-50 whitespace-nowrap"
                        >
                          {creatingUser && <Loader2 size={13} className="animate-spin" />}
                          <span>{creatingUser ? 'Inviting...' : 'Invite User'}</span>
                        </button>
                      </div>
                    </div>
                  </form>
                )}
              </>
            )}
          </section>
        </div>
      </main>
    </div>
  );
}
