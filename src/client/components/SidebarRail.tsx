import {
  ArrowUpRight,
  Bot,
  ChevronLeft,
  ChevronRight,
  FileText,
  Film,
  Image as ImageIcon,
  Loader2,
  Music,
  Paperclip,
  Plug,
  Plus,
  Radio,
  Search,
  Send,
  ShieldAlert,
  Upload,
  X,
  Zap,
} from 'lucide-react';
import { ChangeEvent, useMemo, useRef, useState } from 'react';
import { FlowAsset, LibraryItem } from '../../shared/types';
import { AppPage } from './AppHeader';
import { NodeGlyph } from './NodeGlyphs';

type MicroTab = 'mcp' | 'agents' | 'skills' | 'rules' | 'prompts' | 'attachments' | 'triggers';

interface SidebarRailProps {
  items: LibraryItem[];
  assets: FlowAsset[];
  drawerOpen: boolean;
  canEdit: boolean;
  onSelectOpenDrawer: (open: boolean) => void;
  onAddBlockToCanvas: (item: LibraryItem) => void;
  onAddAttachmentToCanvas: (attachedFiles?: FlowAsset[]) => void;
  onUploadAssets: (files: File[], addBlockToCanvas?: boolean) => Promise<void>;
  onAddOutputToCanvas: () => void;
  onOpenManagePage: (page: Extract<AppPage, 'library' | 'connections'>) => void;
}

const TAB_META: Array<{ id: MicroTab; label: string; title: string; icon: React.ReactNode }> = [
  { id: 'mcp', label: 'MCP', title: 'MCP Servers', icon: <Plug size={16} strokeWidth={1.75} /> },
  { id: 'agents', label: 'Agents', title: 'Agents', icon: <Bot size={16} strokeWidth={1.75} /> },
  { id: 'skills', label: 'Skills', title: 'Skills', icon: <Zap size={16} strokeWidth={1.75} /> },
  { id: 'rules', label: 'Rules', title: 'Saved Rules', icon: <ShieldAlert size={16} strokeWidth={1.75} /> },
  { id: 'prompts', label: 'Prompts', title: 'Saved Prompts', icon: <FileText size={16} strokeWidth={1.75} /> },
  { id: 'attachments', label: 'Attach', title: 'Attachments', icon: <Paperclip size={16} strokeWidth={1.75} /> },
  { id: 'triggers', label: 'Triggers', title: 'Triggers', icon: <Radio size={16} strokeWidth={1.75} /> },
];

const EMPTY_PROMPT_TEMPLATE: LibraryItem = {
  id: 'quick_empty_prompt',
  category: 'prompts',
  source: 'custom',
  kind: 'prompt',
  shape: 'card',
  label: 'Prompt',
  subtitle: 'Blank card — type right on canvas',
  shortCode: 'TXT',
  glyph: 'prompt',
  fullText: '',
  createdAt: '',
};

const EMPTY_ATTACHMENT_TEMPLATE: LibraryItem = {
  id: 'quick_empty_attachment',
  category: 'prompts',
  source: 'custom',
  kind: 'attachment',
  shape: 'card',
  label: 'Attachment',
  subtitle: 'Drop images, audio, video, or files onto canvas',
  shortCode: 'FILE',
  glyph: 'attachment',
  fullText: '',
  createdAt: '',
};

/**
 * Listing-only Studio block rail and expandable drawer.
 * Creation and editing of Agents, Skills, Rules, Prompts, and MCP servers
 * live in dedicated full-page views (Library & Connections) to keep Studio focused on flow composition.
 */
export function SidebarRail({
  items,
  assets,
  drawerOpen,
  canEdit,
  onSelectOpenDrawer,
  onAddBlockToCanvas,
  onAddAttachmentToCanvas,
  onUploadAssets,
  onAddOutputToCanvas,
  onOpenManagePage,
}: SidebarRailProps) {
  const [activeTab, setActiveTab] = useState<MicroTab>('mcp');
  const [search, setSearch] = useState('');
  const [sourceFilter, setSourceFilter] = useState<'all' | 'prebuilt' | 'custom'>('all');
  const [uploadingFiles, setUploadingFiles] = useState(false);
  const [dropActive, setDropActive] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const activeMeta = TAB_META.find((t) => t.id === activeTab)!;

  const filteredAssets = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return assets;
    return assets.filter((a) => `${a.name} ${a.kind} ${a.mimeType}`.toLowerCase().includes(q));
  }, [assets, search]);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((item) => {
      if (item.category !== activeTab) return false;
      if ((activeTab === 'agents' || activeTab === 'skills') && sourceFilter !== 'all') {
        if (item.source !== sourceFilter) return false;
      }
      if (!q) return true;
      return `${item.label} ${item.subtitle} ${item.shortCode ?? ''}`.toLowerCase().includes(q);
    });
  }, [items, activeTab, sourceFilter, search]);

  const handleSelectTab = (tab: MicroTab) => {
    // Clicking the already-open tab minimizes the drawer for quick canvas focus.
    if (drawerOpen && activeTab === tab) {
      onSelectOpenDrawer(false);
      return;
    }
    setActiveTab(tab);
    setSourceFilter('all');
    onSelectOpenDrawer(true);
  };

  const manageTarget: Extract<AppPage, 'library' | 'connections'> =
    activeTab === 'mcp' ? 'connections' : 'library';

  return (
    <>
      <aside
        aria-label="Building block categories"
        className="fixed top-[100px] left-4 z-20 w-[56px] py-2 px-1 rounded-2xl panel-surface flex flex-col items-center gap-1"
      >
        {TAB_META.map((tab) => {
          const selected = activeTab === tab.id && drawerOpen;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={selected}
              title={tab.title}
              onClick={() => handleSelectTab(tab.id)}
              className={`w-11 h-11 rounded-xl flex flex-col items-center justify-center gap-1 transition-all duration-200 active:scale-95 ${
                selected
                  ? 'bg-white/[0.11] text-[var(--kn-text)] border border-[var(--kn-outline-strong)]'
                  : 'text-[var(--kn-text-muted)] hover:bg-white/[0.06] hover:text-[var(--kn-text)]'
              }`}
            >
              {tab.icon}
              <span className="text-[9.5px] font-medium leading-none">{tab.label}</span>
            </button>
          );
        })}

        <div className="w-7 h-px bg-[var(--kn-outline-variant)] my-0.5" />

        <button
          type="button"
          onClick={onAddOutputToCanvas}
          disabled={!canEdit}
          title="Add Output Trigger"
          className="w-11 h-10 rounded-xl flex flex-col items-center justify-center gap-1 text-[var(--kn-text-muted)] hover:bg-white/[0.06] hover:text-[var(--kn-text)] disabled:opacity-40 transition-all duration-200 active:scale-95"
        >
          <Send size={15} strokeWidth={1.75} />
          <span className="text-[9.5px] font-medium leading-none">Output</span>
        </button>

        <button
          type="button"
          onClick={() => onSelectOpenDrawer(!drawerOpen)}
          title={drawerOpen ? 'Minimise panel' : 'Open panel'}
          className="w-8 h-8 rounded-lg text-[var(--kn-text-muted)] hover:bg-white/[0.06] hover:text-[var(--kn-text)] flex items-center justify-center transition-colors"
        >
          {drawerOpen ? <ChevronLeft size={15} /> : <ChevronRight size={15} />}
        </button>
      </aside>

      {drawerOpen && (
        <aside className="fixed top-[100px] left-[80px] z-20 w-64 max-h-[calc(100vh-124px)] rounded-2xl panel-surface p-3.5 flex flex-col gap-2.5 overflow-hidden animate-drawer-left">
          <div className="flex items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2">
              <h2 className="text-[14px] font-semibold text-[var(--kn-text)]">{activeMeta.title}</h2>
              <span className="font-mono text-[11px] text-[var(--kn-text-muted)] tabular-nums">
                {activeTab === 'attachments' ? filteredAssets.length : filteredItems.length}
              </span>
            </div>
            <button
              type="button"
              onClick={() => onSelectOpenDrawer(false)}
              title="Minimise side panel"
              className="w-6 h-6 rounded-md text-[var(--kn-text-muted)] hover:text-[var(--kn-text)] hover:bg-white/[0.06] flex items-center justify-center transition-colors"
            >
              <X size={14} />
            </button>
          </div>

          <label className="relative flex items-center shrink-0">
            <Search size={13} className="text-[var(--kn-text-muted)] absolute left-2.5 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={`Filter ${activeTab}...`}
              className="kn-input pl-8 pr-2.5 py-1.5 text-[12px] placeholder-[var(--kn-text-muted)]"
            />
          </label>

          {(activeTab === 'agents' || activeTab === 'skills') && (
            <div className="grid grid-cols-3 p-0.5 rounded-lg bg-[var(--kn-surface-lowest)] border border-[var(--kn-outline-variant)] gap-0.5 shrink-0">
              {(['all', 'prebuilt', 'custom'] as const).map((src) => (
                <button
                  key={src}
                  type="button"
                  onClick={() => setSourceFilter(src)}
                  className={`py-1 rounded-md text-[11px] font-medium capitalize transition-colors ${
                    sourceFilter === src
                      ? 'bg-[var(--kn-surface-container)] text-[var(--kn-text)]'
                      : 'text-[var(--kn-text-muted)] hover:text-[var(--kn-text)]'
                  }`}
                >
                  {src}
                </button>
              ))}
            </div>
          )}

          {/* Cross-fade list contents when switching micro-tabs for sleek spatial continuity. */}
          <div key={activeTab} className="flex-1 overflow-y-auto flex flex-col gap-1 pr-0.5 animate-page">
            {activeTab === 'attachments' ? (
              <>
                <div
                  draggable={canEdit}
                  onDragStart={(e) => {
                    e.dataTransfer.setData('application/kinatik-item', JSON.stringify(EMPTY_ATTACHMENT_TEMPLATE));
                  }}
                  onClick={() => canEdit && onAddAttachmentToCanvas()}
                  title="Drag onto canvas or click to add an empty Attachment card"
                  className="p-2 mb-1 rounded-xl border border-dashed border-[var(--kn-accent-soft)]/50 bg-[var(--kn-accent)]/5 flex items-center gap-2.5 cursor-grab hover:bg-[var(--kn-accent)]/10 active:scale-[0.98] transition-all duration-150"
                >
                  <div className="w-8 h-8 rounded-xl bg-[var(--kn-surface-container)] border border-[var(--kn-outline-variant)] flex items-center justify-center shrink-0 text-[var(--kn-accent-soft)]">
                    <Plus size={15} strokeWidth={2.2} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-[12px] font-semibold text-[var(--kn-text)]">Empty Attachment</p>
                    <p className="text-[10.5px] text-[var(--kn-text-muted)] truncate">
                      Drag onto canvas · attach any file to Agent
                    </p>
                  </div>
                </div>

                {/* Browser File Drag & Drop Zone (all file types accepted, filenames only) */}
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  className="hidden"
                  onChange={async (e: ChangeEvent<HTMLInputElement>) => {
                    const files = Array.from(e.target.files ?? []);
                    e.target.value = '';
                    if (files.length === 0 || !canEdit) return;
                    setUploadingFiles(true);
                    try {
                      await onUploadAssets(files, true);
                    } finally {
                      setUploadingFiles(false);
                    }
                  }}
                />
                <div
                  onDragOver={(e) => {
                    if (!canEdit || !e.dataTransfer.types.includes('Files')) return;
                    e.preventDefault();
                    e.stopPropagation();
                    setDropActive(true);
                  }}
                  onDragLeave={() => setDropActive(false)}
                  onDrop={async (e) => {
                    if (!canEdit) return;
                    const files = Array.from(e.dataTransfer.files ?? []);
                    if (files.length === 0) return;
                    e.preventDefault();
                    e.stopPropagation();
                    setDropActive(false);
                    setUploadingFiles(true);
                    try {
                      await onUploadAssets(files, true);
                    } finally {
                      setUploadingFiles(false);
                    }
                  }}
                  onClick={() => canEdit && !uploadingFiles && fileInputRef.current?.click()}
                  className={`p-3 mb-1.5 rounded-xl border border-dashed text-center flex flex-col items-center gap-1.5 cursor-pointer transition-colors ${
                    dropActive
                      ? 'border-[var(--kn-accent-soft)] bg-[var(--kn-accent)]/15'
                      : 'border-[var(--kn-outline-strong)] bg-[var(--kn-surface-lowest)] hover:border-[var(--kn-accent-soft)]'
                  }`}
                >
                  {uploadingFiles ? (
                    <Loader2 size={15} className="animate-spin text-[var(--kn-accent-soft)]" />
                  ) : (
                    <Upload size={15} className="text-[var(--kn-accent-soft)]" />
                  )}
                  <p className="text-[11px] font-medium text-[var(--kn-text)]">
                    {uploadingFiles ? 'Uploading...' : 'Drop any file here or click to upload'}
                  </p>
                  <p className="text-[10px] text-[var(--kn-text-muted)]">
                    PDFs, docs, code, CSV, ZIP, audio, video, images
                  </p>
                </div>

                {filteredAssets.length === 0 ? (
                  <p className="py-4 px-2 text-center text-[11px] text-[var(--kn-text-muted)]">
                    No uploaded attachments yet. Drop files here or straight onto the canvas.
                  </p>
                ) : (
                  filteredAssets.map((asset) => (
                    <div
                      key={asset.id}
                      draggable={canEdit}
                      onDragStart={(e) => {
                        e.dataTransfer.setData('application/kinatik-asset', JSON.stringify(asset));
                      }}
                      onClick={() => canEdit && onAddAttachmentToCanvas([asset])}
                      title={`Drag onto canvas or click to add ${asset.name}`}
                      className="p-2 rounded-xl flex items-center gap-2.5 cursor-grab bg-[var(--kn-surface-lowest)]/60 border border-[var(--kn-outline-variant)] hover:border-[var(--kn-accent-soft)] active:scale-[0.98] transition-all duration-150"
                    >
                      <div className="w-7 h-7 rounded-lg bg-[var(--kn-surface-container)] flex items-center justify-center shrink-0">
                        {asset.kind === 'image' ? (
                          <ImageIcon size={13} className="text-sky-400" />
                        ) : asset.kind === 'video' ? (
                          <Film size={13} className="text-violet-400" />
                        ) : asset.kind === 'audio' ? (
                          <Music size={13} className="text-amber-400" />
                        ) : (
                          <FileText size={13} className="text-emerald-400" />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-[11.5px] font-medium text-[var(--kn-text)] truncate">{asset.name}</p>
                        <p className="font-mono text-[9.5px] uppercase text-[var(--kn-text-muted)]">
                          {asset.kind} · {Math.max(1, Math.round(asset.sizeBytes / 1024))} KB
                        </p>
                      </div>
                    </div>
                  ))
                )}
              </>
            ) : (
              <>
            {activeTab === 'prompts' && (
              <div
                draggable={canEdit}
                onDragStart={(e) => {
                  e.dataTransfer.setData('application/kinatik-item', JSON.stringify(EMPTY_PROMPT_TEMPLATE));
                }}
                onClick={() => canEdit && onAddBlockToCanvas(EMPTY_PROMPT_TEMPLATE)}
                title="Drag onto worksheet or click to drop an empty prompt near your Agent"
                className="p-2 mb-1 rounded-xl border border-dashed border-[var(--kn-accent-soft)]/50 bg-[var(--kn-accent)]/5 flex items-center gap-2.5 cursor-grab hover:bg-[var(--kn-accent)]/10 active:scale-[0.98] transition-all duration-150"
              >
                <div className="w-8 h-8 rounded-xl bg-[var(--kn-surface-container)] border border-[var(--kn-outline-variant)] flex items-center justify-center shrink-0 text-[var(--kn-accent-soft)]">
                  <Plus size={15} strokeWidth={2.2} />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-[12px] font-semibold text-[var(--kn-text)]">Empty Prompt</p>
                  <p className="text-[10.5px] text-[var(--kn-text-muted)] truncate">
                    Drag or click · type on canvas
                  </p>
                </div>
              </div>
            )}

            {filteredItems.length === 0 ? (
              <div className="py-6 px-2 text-center flex flex-col items-center gap-2">
                <p className="text-[11px] text-[var(--kn-text-muted)]">
                  No saved {activeTab} available yet.
                </p>
                {activeTab !== 'triggers' && (
                  <button
                    type="button"
                    onClick={() => onOpenManagePage(manageTarget)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[var(--kn-surface-lowest)] border border-[var(--kn-outline-variant)] text-[11px] font-medium text-[var(--kn-text)] hover:border-[var(--kn-outline-strong)] transition-colors"
                  >
                    <span>{activeTab === 'mcp' ? 'Open Connections' : 'Open Library'}</span>
                    <ArrowUpRight size={12} />
                  </button>
                )}
              </div>
            ) : (
              filteredItems.map((item) => (
                <div
                  key={item.id}
                  draggable={canEdit}
                  onDragStart={(e) => {
                    e.dataTransfer.setData('application/kinatik-item', JSON.stringify(item));
                  }}
                  onClick={() => canEdit && onAddBlockToCanvas(item)}
                  title="Drag onto canvas or click to add"
                  className="p-2 rounded-xl flex items-center gap-2.5 cursor-grab hover:bg-white/[0.06] active:scale-[0.98] transition-all duration-150"
                >
                  <div className="w-8 h-8 rounded-xl bg-[var(--kn-surface-container)] border border-[var(--kn-outline-variant)] flex items-center justify-center shrink-0">
                    <NodeGlyph glyph={item.glyph} size={16} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-1">
                      <p className="text-[12px] font-medium text-[var(--kn-text)] truncate">{item.label}</p>
                      {item.shortCode && (
                        <span className="font-mono text-[10px] text-[var(--kn-text-muted)]">
                          {item.shortCode}
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-[var(--kn-text-muted)] truncate">{item.subtitle}</p>
                  </div>
                </div>
              ))
            )}
              </>
            )}
          </div>

          {activeTab !== 'triggers' && activeTab !== 'attachments' && (
            <button
              type="button"
              onClick={() => onOpenManagePage(manageTarget)}
              className="shrink-0 w-full py-1.5 px-2.5 rounded-xl bg-[var(--kn-surface-lowest)] border border-[var(--kn-outline-variant)] text-[var(--kn-text-muted)] text-[11px] font-medium flex items-center justify-center gap-1.5 hover:border-[var(--kn-outline-strong)] hover:text-[var(--kn-text)] transition-colors"
            >
              <span>{activeTab === 'mcp' ? 'Manage MCP Connectors' : 'Manage in Library'}</span>
              <ArrowUpRight size={12} />
            </button>
          )}
        </aside>
      )}
    </>
  );
}
