import {
  ArrowRight,
  Bot,
  Download,
  ExternalLink,
  FileCode2,
  FileText,
  GitBranch,
  Loader2,
  Plug,
  Plus,
  ShieldAlert,
  Trash2,
  Upload,
  Zap,
} from 'lucide-react';
import { ChangeEvent, useMemo, useRef, useState } from 'react';
import { LibraryItem, WorkspaceUser } from '../../shared/types';
import { api } from '../api';
import { AppHeader, AppPage } from './AppHeader';
import { NodeGlyph } from './NodeGlyphs';

type LibraryTab = 'agents' | 'skills' | 'rules' | 'prompts';

interface LibraryPageProps {
  items: LibraryItem[];
  activeUser: WorkspaceUser | null;
  theme: 'dark' | 'light';
  hasCurrentFlow: boolean;
  onNavigate: (page: AppPage) => void;
  onToggleTheme: () => void;
  onSignOut?: () => void;
  onCreateLibraryItem: (item: Omit<LibraryItem, 'id' | 'createdAt'>) => Promise<void>;
  onDeleteLibraryItem: (id: string) => Promise<void>;
}

const TABS: Array<{ id: LibraryTab; label: string; icon: React.ReactNode }> = [
  { id: 'agents', label: 'Agents', icon: <Bot size={14} /> },
  { id: 'skills', label: 'Skills', icon: <Zap size={14} /> },
  { id: 'rules', label: 'Rules', icon: <ShieldAlert size={14} /> },
  { id: 'prompts', label: 'Saved Prompts', icon: <FileText size={14} /> },
];

/**
 * Dedicated full-page workspace for creating and managing Agents, Skills, Rules, and Saved Prompts.
 */
export function LibraryPage({
  items,
  activeUser,
  theme,
  hasCurrentFlow,
  onNavigate,
  onToggleTheme,
  onSignOut,
  onCreateLibraryItem,
  onDeleteLibraryItem,
}: LibraryPageProps) {
  const [tab, setTab] = useState<LibraryTab>('agents');
  const [label, setLabel] = useState('');
  const [subtitle, setSubtitle] = useState('');
  const [glyph, setGlyph] = useState('agent');
  const [content, setContent] = useState('');
  const [skillFormat, setSkillFormat] = useState<'text' | 'markdown'>('markdown');
  const [sourceUrl, setSourceUrl] = useState('');
  const [githubUrl, setGithubUrl] = useState('');
  const [pullingGithub, setPullingGithub] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const mdFileInputRef = useRef<HTMLInputElement | null>(null);

  const canEdit = !activeUser || activeUser.role === 'admin' || activeUser.role === 'editor';

  const tabItems = useMemo(() => items.filter((i) => i.category === tab), [items, tab]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!label.trim()) return;
    setBusy(true);
    try {
      if (tab === 'agents') {
        await onCreateLibraryItem({
          category: 'agents',
          source: 'custom',
          kind: 'agent',
          shape: 'circle',
          label: label.trim(),
          subtitle: subtitle.trim() || 'Custom agent',
          glyph,
          systemPrompt: content.trim() || `You are ${label.trim()}.`,
        });
      } else if (tab === 'skills') {
        await onCreateLibraryItem({
          category: 'skills',
          source: 'custom',
          kind: 'skill',
          shape: 'square',
          label: label.trim(),
          subtitle: subtitle.trim() || (skillFormat === 'markdown' ? 'Markdown (.md) skill' : 'Custom skill'),
          glyph: 'skill',
          format: skillFormat,
          sourceUrl: sourceUrl.trim() || undefined,
          fullText: content.trim() || label.trim(),
        });
      } else if (tab === 'rules') {
        await onCreateLibraryItem({
          category: 'rules',
          source: 'custom',
          kind: 'rule',
          shape: 'card',
          label: label.trim(),
          subtitle: subtitle.trim() || 'User rule',
          glyph: 'rule',
          fullText: content.trim() || label.trim(),
        });
      } else {
        await onCreateLibraryItem({
          category: 'prompts',
          source: 'custom',
          kind: 'prompt',
          shape: 'card',
          label: label.trim(),
          subtitle: subtitle.trim() || 'Saved prompt',
          glyph: 'prompt',
          fullText: content.trim() || label.trim(),
        });
      }
      setLabel('');
      setSubtitle('');
      setContent('');
      setSourceUrl('');
      setGithubUrl('');
      setImportError(null);
    } finally {
      setBusy(false);
    }
  };

  /**
   * Parse an uploaded local .md file into Skill form fields (extracting YAML frontmatter name/description or # Heading).
   */
  const handleUploadMarkdownSkill = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setImportError(null);
    const raw = await file.text();
    const baseName = file.name.replace(/\.(md|markdown|txt)$/i, '').replace(/[-_]+/g, ' ').trim();
    let parsedName = '';
    let parsedDesc = '';
    const fm = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
    if (fm) {
      for (const line of fm[1].split(/\r?\n/)) {
        const nameMatch = line.match(/^name:\s*(.+)$/i);
        if (nameMatch) parsedName = nameMatch[1].trim().replace(/^["']|["']$/g, '');
        const descMatch = line.match(/^description:\s*(.+)$/i);
        if (descMatch) parsedDesc = descMatch[1].trim().replace(/^["']|["']$/g, '');
      }
    }
    if (!parsedName) {
      const h1 = raw.match(/^#\s+(.+)$/m);
      if (h1) parsedName = h1[1].trim();
    }
    setSkillFormat('markdown');
    setLabel(parsedName || baseName || 'Markdown Skill');
    setSubtitle(parsedDesc || `Imported from ${file.name}`);
    setContent(raw);
    setSourceUrl('');
  };

  /**
   * Pull a remote .md skill file directly from a GitHub URL via the backend (supports private repos via GitHub PAT / gh).
   */
  const handlePullGithubSkill = async () => {
    if (!githubUrl.trim()) return;
    setImportError(null);
    setPullingGithub(true);
    try {
      const { parsed } = await api.importGithubSkill(githubUrl.trim());
      setSkillFormat('markdown');
      setLabel(parsed.label);
      setSubtitle(parsed.subtitle);
      setContent(parsed.fullText);
      setSourceUrl(parsed.sourceUrl);
    } catch (err) {
      setImportError(err instanceof Error ? err.message : String(err));
    } finally {
      setPullingGithub(false);
    }
  };

  const handleDownloadSkillMarkdown = (item: LibraryItem) => {
    const body = item.fullText || `# ${item.label}\n\n${item.subtitle}`;
    const blob = new Blob([body], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const slug = item.label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'skill';
    a.href = url;
    a.download = `${slug}.md`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="min-h-screen flex flex-col overview-bg">
      <AppHeader
        activePage="library"
        hasCurrentFlow={hasCurrentFlow}
        activeUser={activeUser}
        theme={theme}
        onNavigate={onNavigate}
        onToggleTheme={onToggleTheme}
        onSignOut={onSignOut}
      />

      <main className="flex-1 max-w-5xl w-full mx-auto px-6 py-9 flex flex-col gap-7 animate-page">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <h1 className="text-[28px] leading-[34px] tracking-[-0.03em] font-semibold text-[var(--kn-text)]">
              Studio Library
            </h1>
            <p className="text-[13px] text-[var(--kn-text-muted)] mt-1">
              Create reusable Agents, Skills, Rules, and Prompts here — then drag them onto any workflow canvas.
            </p>
          </div>

          <button
            type="button"
            onClick={() => onNavigate('connections')}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl gloss-card kn-interactive-card text-[12px] font-medium text-[var(--kn-text)] self-start sm:self-auto"
          >
            <Plug size={14} className="text-orange-400" />
            <span>Manage MCP Connectors</span>
            <ArrowRight size={13} className="text-[var(--kn-text-muted)]" />
          </button>
        </div>

        {/* Sub-tabs */}
        <div className="inline-flex p-1 rounded-xl bg-[var(--kn-surface-lowest)] border border-[var(--kn-outline-variant)] gap-1 self-start">
          {TABS.map((t) => {
            const active = tab === t.id;
            const count = items.filter((i) => i.category === t.id).length;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  setTab(t.id);
                  setLabel('');
                  setSubtitle('');
                  setContent('');
                  setSourceUrl('');
                  setImportError(null);
                }}
                className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-[12px] font-medium ${
                  active
                    ? 'bg-[var(--kn-surface-container)] text-[var(--kn-text)] shadow-sm'
                    : 'text-[var(--kn-text-muted)] hover:text-[var(--kn-text)]'
                }`}
              >
                {t.icon}
                <span>
                  {t.label} ({count})
                </span>
              </button>
            );
          })}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Creation Form */}
          <section className="lg:col-span-5 p-5 rounded-2xl gloss-card flex flex-col gap-3.5">
            <div>
              <h2 className="text-[15px] font-semibold text-[var(--kn-text)]">
                {tab === 'agents'
                  ? 'Create Custom Agent'
                  : tab === 'skills'
                    ? 'Add Custom Skill'
                    : tab === 'rules'
                      ? 'Save New Rule'
                      : 'Save Prompt Template'}
              </h2>
              <p className="text-[12px] text-[var(--kn-text-muted)] mt-0.5">
                {tab === 'agents'
                  ? 'Define an autonomous agent persona with a dedicated system prompt.'
                  : tab === 'skills'
                    ? 'Skills attach into one or more agents as modular capabilities.'
                    : tab === 'rules'
                      ? 'Rules enforce strict policies or guardrails on connected agents.'
                      : 'Reusable prompt templates you can attach to any agent.'}
              </p>
            </div>

            <form onSubmit={handleSubmit} className="flex flex-col gap-3">
              {tab === 'skills' && (
                <div className="p-3 rounded-xl bg-[var(--kn-surface-lowest)] border border-[var(--kn-outline-variant)] flex flex-col gap-2.5">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span className="text-[11px] font-medium text-[var(--kn-text)]">Markdown (.md) Import</span>
                    <div className="inline-flex rounded-lg border border-[var(--kn-outline-variant)] overflow-hidden text-[10px]">
                      <button
                        type="button"
                        onClick={() => setSkillFormat('markdown')}
                        className={`px-2 py-1 font-mono ${
                          skillFormat === 'markdown'
                            ? 'bg-[var(--kn-accent)]/20 text-[var(--kn-accent-soft)] font-semibold'
                            : 'text-[var(--kn-text-muted)]'
                        }`}
                      >
                        .MD
                      </button>
                      <button
                        type="button"
                        onClick={() => setSkillFormat('text')}
                        className={`px-2 py-1 font-mono ${
                          skillFormat === 'text'
                            ? 'bg-[var(--kn-accent)]/20 text-[var(--kn-accent-soft)] font-semibold'
                            : 'text-[var(--kn-text-muted)]'
                        }`}
                      >
                        TEXT
                      </button>
                    </div>
                  </div>

                  <input
                    ref={mdFileInputRef}
                    type="file"
                    accept=".md,.markdown,text/markdown,text/plain"
                    className="hidden"
                    onChange={(e) => void handleUploadMarkdownSkill(e)}
                  />
                  <button
                    type="button"
                    disabled={!canEdit}
                    onClick={() => mdFileInputRef.current?.click()}
                    className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--kn-surface-container)] border border-[var(--kn-outline-variant)] text-[11px] font-medium text-[var(--kn-text)] hover:border-[var(--kn-accent-soft)] disabled:opacity-40"
                  >
                    <Upload size={12} />
                    <span>Upload Local .md File</span>
                  </button>

                  <div className="flex items-center gap-1.5">
                    <input
                      type="url"
                      disabled={!canEdit || pullingGithub}
                      value={githubUrl}
                      onChange={(e) => setGithubUrl(e.target.value)}
                      placeholder="https://github.com/org/repo/blob/main/SKILL.md"
                      className="kn-input flex-1 px-2.5 py-1.5 font-mono text-[11px]"
                    />
                    <button
                      type="button"
                      disabled={!canEdit || pullingGithub || !githubUrl.trim()}
                      onClick={() => void handlePullGithubSkill()}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[var(--kn-surface-container)] border border-[var(--kn-outline-variant)] text-[11px] font-medium text-[var(--kn-text)] hover:border-[var(--kn-accent-soft)] disabled:opacity-40 shrink-0"
                    >
                      {pullingGithub ? <Loader2 size={12} className="animate-spin" /> : <GitBranch size={12} />}
                      <span>{pullingGithub ? 'Pulling...' : 'Pull .md'}</span>
                    </button>
                  </div>
                  {importError && <p className="text-[11px] text-rose-400">{importError}</p>}
                </div>
              )}

              <label className="flex flex-col gap-1">
                <span className="text-[11px] font-medium text-[var(--kn-text-muted)]">Name</span>
                <input
                  type="text"
                  required
                  disabled={!canEdit}
                  value={label}
                  onChange={(e) => setLabel(e.target.value)}
                  placeholder={
                    tab === 'agents'
                      ? 'e.g. Incident Responder'
                      : tab === 'skills'
                        ? 'e.g. SQL Query Optimizer'
                        : tab === 'rules'
                          ? 'e.g. Never Expose PII'
                          : 'e.g. Weekly Digest Prompt'
                  }
                  className="kn-input px-3 py-2 text-[12px]"
                />
              </label>

              <label className="flex flex-col gap-1">
                <span className="text-[11px] font-medium text-[var(--kn-text-muted)]">Short Summary</span>
                <input
                  type="text"
                  disabled={!canEdit}
                  value={subtitle}
                  onChange={(e) => setSubtitle(e.target.value)}
                  placeholder="Concise description shown in the Studio sidebar"
                  className="kn-input px-3 py-2 text-[12px]"
                />
              </label>

              {tab === 'agents' && (
                <div className="flex flex-col gap-1">
                  <span className="text-[11px] font-medium text-[var(--kn-text-muted)]">Icon Style</span>
                  <div className="grid grid-cols-3 gap-2">
                    {[
                      { id: 'agent', name: 'Orchestrator' },
                      { id: 'coder', name: 'Code' },
                      { id: 'tester', name: 'Tester' },
                      { id: 'designer', name: 'Designer' },
                      { id: 'draft', name: 'Composer' },
                      { id: 'qa', name: 'Verifier' },
                    ].map((g) => (
                      <button
                        key={g.id}
                        type="button"
                        onClick={() => setGlyph(g.id)}
                        className={`p-2 rounded-xl border flex items-center justify-center gap-1.5 text-[11px] ${
                          glyph === g.id
                            ? 'border-[var(--kn-accent-soft)] bg-white/[0.07] text-[var(--kn-text)]'
                            : 'border-[var(--kn-outline-variant)] bg-[var(--kn-surface-lowest)] text-[var(--kn-text-muted)]'
                        }`}
                      >
                        <NodeGlyph glyph={g.id} size={14} />
                        <span>{g.name}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <label className="flex flex-col gap-1">
                <span className="text-[11px] font-medium text-[var(--kn-text-muted)]">
                  {tab === 'agents'
                    ? 'System Prompt'
                    : tab === 'skills'
                      ? 'Skill Instructions / Schema'
                      : tab === 'rules'
                        ? 'Rule Policy'
                        : 'Prompt Content'}
                </span>
                <textarea
                  rows={5}
                  required
                  disabled={!canEdit}
                  value={content}
                  onChange={(e) => setContent(e.target.value)}
                  placeholder="Enter exact instructions..."
                  className="kn-input px-3 py-2 text-[12px]"
                />
              </label>

              <button
                type="submit"
                disabled={!canEdit || busy}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl gloss-cta text-[12px] font-medium disabled:opacity-40"
              >
                {busy ? <Loader2 size={14} className="animate-spin" /> : <Plus size={14} />}
                <span>{busy ? 'Saving...' : `Save ${tab.slice(0, -1)}`}</span>
              </button>
            </form>
          </section>

          {/* Existing Items Grid */}
          <section className="lg:col-span-7 flex flex-col gap-3">
            {tabItems.length === 0 ? (
              <div className="p-10 rounded-2xl gloss-card text-center text-[13px] text-[var(--kn-text-muted)]">
                No saved {tab} yet. Use the form on the left to create one.
              </div>
            ) : (
              tabItems.map((item) => (
                <article
                  key={item.id}
                  className="p-4 rounded-2xl gloss-card kn-interactive-card flex items-start justify-between gap-3"
                >
                  <div className="flex items-start gap-3 min-w-0">
                    <div className="w-10 h-10 rounded-xl bg-[var(--kn-surface-container)] border border-[var(--kn-outline-variant)] flex items-center justify-center shrink-0">
                      <NodeGlyph glyph={item.glyph} size={18} />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h3 className="text-[14px] font-semibold text-[var(--kn-text)] truncate">{item.label}</h3>
                        <span className="px-1.5 py-0.5 rounded bg-[var(--kn-surface-lowest)] border border-[var(--kn-outline-variant)] font-mono text-[10px] uppercase text-[var(--kn-text-muted)]">
                          {item.source}
                        </span>
                        {item.format === 'markdown' && (
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-500/10 border border-emerald-400/30 font-mono text-[10px] uppercase text-emerald-400">
                            <FileCode2 size={10} />
                            <span>.MD</span>
                          </span>
                        )}
                        {item.sourceUrl && (
                          <a
                            href={item.sourceUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 text-[10px] text-sky-400 hover:underline"
                          >
                            <ExternalLink size={10} />
                            <span>GitHub</span>
                          </a>
                        )}
                      </div>
                      <p className="text-[12px] text-[var(--kn-text-muted)] mt-0.5">{item.subtitle}</p>
                      {(item.systemPrompt || item.fullText) && (
                        <p className="mt-2 p-2.5 rounded-xl bg-[var(--kn-surface-lowest)] border border-[var(--kn-outline-variant)] font-mono text-[11px] text-[var(--kn-text)]/90 whitespace-pre-wrap break-words max-h-48 overflow-y-auto">
                          {item.systemPrompt || item.fullText}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    {item.kind === 'skill' && (
                      <button
                        type="button"
                        onClick={() => handleDownloadSkillMarkdown(item)}
                        title="Download as .md file"
                        className="p-1.5 rounded-lg text-[var(--kn-text-muted)] hover:text-[var(--kn-text)] hover:bg-[var(--kn-surface-container)]"
                      >
                        <Download size={14} />
                      </button>
                    )}
                    {canEdit && item.source === 'custom' && (
                      <button
                        type="button"
                        disabled={deletingId === item.id}
                        onClick={async () => {
                          setDeletingId(item.id);
                          try {
                            await onDeleteLibraryItem(item.id);
                          } finally {
                            setDeletingId(null);
                          }
                        }}
                        title="Delete item"
                        className="p-1.5 rounded-lg text-[var(--kn-text-muted)] hover:text-[var(--kn-error)] hover:bg-[var(--kn-error-container)] disabled:opacity-40"
                      >
                        {deletingId === item.id ? <Loader2 size={14} className="animate-spin" /> : <Trash2 size={14} />}
                      </button>
                    )}
                  </div>
                </article>
              ))
            )}
          </section>
        </div>
      </main>
    </div>
  );
}
