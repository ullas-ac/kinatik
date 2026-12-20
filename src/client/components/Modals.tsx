import { AlertTriangle, Check, Copy, Download, FileUp, Loader2, Play, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import { FlowNode } from '../../shared/types';

/**
 * Shared spring-animated modal overlay shell.
 */
export function ModalShell({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-md flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-xl rounded-2xl panel-surface p-6 flex flex-col gap-4 max-h-[88vh] overflow-y-auto animate-modal"
      >
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-[16px] font-semibold tracking-tight text-[var(--kn-text)]">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="w-8 h-8 rounded-lg bg-[var(--kn-surface-container)] text-[var(--kn-text-muted)] hover:text-[var(--kn-text)] flex items-center justify-center transition-colors"
          >
            <X size={16} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function ExportModal({
  flowName,
  exportJson,
  onClose,
}: {
  flowName: string;
  exportJson: string;
  onClose: () => void;
}) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    await navigator.clipboard.writeText(exportJson);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const handleDownload = () => {
    const blob = new Blob([exportJson], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${flowName.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'kinatik-flow'}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <ModalShell title="Export Flow" onClose={onClose}>
      <p className="text-[12px] text-[var(--kn-text-muted)]">
        Portable workflow JSON (per-node API key overrides are stripped for security).
      </p>
      <pre className="p-3 rounded-xl bg-[var(--kn-surface-lowest)] border border-[var(--kn-outline-variant)] font-mono text-[11px] text-[var(--kn-text)] max-h-72 overflow-auto">
        {exportJson}
      </pre>
      <div className="flex justify-end gap-2">
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--kn-surface-container)] border border-[var(--kn-outline-variant)] text-[12px] font-medium text-[var(--kn-text)]"
        >
          {copied ? <Check size={13} className="text-emerald-400" /> : <Copy size={13} />}
          <span>{copied ? 'Copied' : 'Copy JSON'}</span>
        </button>
        <button
          type="button"
          onClick={handleDownload}
          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg gloss-cta text-[12px] font-medium"
        >
          <Download size={13} />
          <span>Download .json</span>
        </button>
      </div>
    </ModalShell>
  );
}

export function ImportModal({
  onImport,
  onClose,
}: {
  onImport: (jsonText: string) => Promise<void>;
  onClose: () => void;
}) {
  const [text, setText] = useState('');
  const [fileName, setFileName] = useState('');
  const [err, setErr] = useState('');
  const [importing, setImporting] = useState(false);

  const handleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFileName(file.name);
    setText(await file.text());
  };

  const submit = async () => {
    if (!text.trim() || importing) return;
    setErr('');
    setImporting(true);
    try {
      await onImport(text);
      onClose();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setImporting(false);
    }
  };

  return (
    <ModalShell title="Import Flow" onClose={importing ? () => {} : onClose}>
      <label className="p-4 rounded-xl border border-dashed border-[var(--kn-outline-strong)] bg-[var(--kn-surface-lowest)] flex items-center justify-center gap-2 cursor-pointer hover:border-[var(--kn-accent-soft)] transition-colors">
        <FileUp size={16} className="text-[var(--kn-accent-soft)]" />
        <span className="text-[12px] text-[var(--kn-text)]">
          {fileName || 'Choose exported .json file or paste below'}
        </span>
        <input type="file" accept=".json,application/json" disabled={importing} onChange={handleFile} className="hidden" />
      </label>
      <textarea
        rows={8}
        disabled={importing}
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder='{ "format": "kinatik/v1", "flow": { ... } }'
        className="kn-input p-3 font-mono text-[11px]"
      />
      {err && <p className="text-[12px] text-[var(--kn-error)]">{err}</p>}
      <div className="flex justify-end gap-2">
        <button
          type="button"
          disabled={importing}
          onClick={onClose}
          className="px-3 py-1.5 text-[12px] text-[var(--kn-text-muted)] disabled:opacity-40"
        >
          Cancel
        </button>
        <button
          type="button"
          disabled={importing || !text.trim()}
          onClick={submit}
          className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg gloss-cta text-[12px] font-medium disabled:opacity-50"
        >
          {importing && <Loader2 size={13} className="animate-spin" />}
          <span>{importing ? 'Importing...' : 'Load Flow'}</span>
        </button>
      </div>
    </ModalShell>
  );
}

export function NewFlowModal({
  onCreate,
  onClose,
}: {
  onCreate: (input: { name: string; category: string; description: string }) => Promise<void>;
  onClose: () => void;
}) {
  const [name, setName] = useState('');
  const [category, setCategory] = useState('Automation');
  const [description, setDescription] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [err, setErr] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || submitting) return;
    setErr('');
    setSubmitting(true);
    try {
      await onCreate({ name: name.trim(), category: category.trim() || 'General', description: description.trim() });
      onClose();
    } catch (error) {
      setErr(error instanceof Error ? error.message : String(error));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <ModalShell title="New Workflow" onClose={submitting ? () => {} : onClose}>
      <form onSubmit={handleSubmit} className="flex flex-col gap-3">
        <label className="flex flex-col gap-1">
          <span className="text-[12px] text-[var(--kn-text-muted)]">Flow Name</span>
          <input
            type="text"
            required
            autoFocus
            disabled={submitting}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Support Triage Router"
            className="kn-input px-3 py-2 text-[13px]"
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-[12px] text-[var(--kn-text-muted)]">Category</span>
          <input
            type="text"
            disabled={submitting}
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            className="kn-input px-3 py-2 text-[13px]"
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-[12px] text-[var(--kn-text-muted)]">Description</span>
          <textarea
            rows={2}
            disabled={submitting}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="What does this workflow automate?"
            className="kn-input px-3 py-2 text-[13px]"
          />
        </label>
        {err && <p className="text-[12px] text-[var(--kn-error)]">{err}</p>}
        <div className="flex justify-end gap-2 mt-1">
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            className="px-3 py-1.5 text-[12px] text-[var(--kn-text-muted)] disabled:opacity-40"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting || !name.trim()}
            className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg gloss-cta text-[12px] font-medium disabled:opacity-50"
          >
            {submitting && <Loader2 size={13} className="animate-spin" />}
            <span>{submitting ? 'Creating...' : 'Create Flow'}</span>
          </button>
        </div>
      </form>
    </ModalShell>
  );
}

/**
 * Explicit destructive-action confirmation modal with real async deletion spinner.
 */
export function ConfirmDeleteFlowModal({
  flowName,
  onConfirm,
  onClose,
}: {
  flowName: string;
  onConfirm: () => Promise<void>;
  onClose: () => void;
}) {
  const [deleting, setDeleting] = useState(false);
  const [err, setErr] = useState('');

  const handleConfirm = async () => {
    if (deleting) return;
    setErr('');
    setDeleting(true);
    try {
      await onConfirm();
      onClose();
    } catch (error) {
      setErr(error instanceof Error ? error.message : String(error));
    } finally {
      setDeleting(false);
    }
  };

  return (
    <ModalShell title="Delete Workflow?" onClose={deleting ? () => {} : onClose}>
      <div className="p-3.5 rounded-xl bg-[var(--kn-error-container)] border border-rose-500/30 flex items-start gap-3">
        <AlertTriangle size={18} className="text-[var(--kn-error)] shrink-0 mt-0.5" />
        <div className="flex flex-col gap-1">
          <p className="text-[13px] font-medium text-[var(--kn-text)]">
            Permanently delete <span className="font-semibold">&ldquo;{flowName}&rdquo;</span>?
          </p>
          <p className="text-[12px] text-[var(--kn-text-muted)]">
            This removes all blocks, edges, execution run logs, and analytics for this workflow. This cannot be undone.
          </p>
        </div>
      </div>
      {err && <p className="text-[12px] text-[var(--kn-error)]">{err}</p>}
      <div className="flex justify-end gap-2 mt-1">
        <button
          type="button"
          disabled={deleting}
          onClick={onClose}
          className="px-3.5 py-1.5 rounded-lg bg-[var(--kn-surface-container)] border border-[var(--kn-outline-variant)] text-[12px] font-medium text-[var(--kn-text)] disabled:opacity-40"
        >
          Cancel
        </button>
        <button
          type="button"
          disabled={deleting}
          onClick={() => void handleConfirm()}
          className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-[12px] font-medium disabled:opacity-50"
        >
          {deleting ? <Loader2 size={13} className="animate-spin" /> : <Trash2 size={13} />}
          <span>{deleting ? 'Deleting...' : 'Delete Flow'}</span>
        </button>
      </div>
    </ModalShell>
  );
}

export function ApiWebhookModal({
  node,
  dryRun,
  onRunApi,
  onClose,
}: {
  node: FlowNode;
  dryRun: boolean;
  onRunApi: (slug: string, payloadJson: string, apiKey?: string) => Promise<string>;
  onClose: () => void;
}) {
  const slug = node.triggerConfig?.hookSlug || node.id;
  const [payloadJson, setPayloadJson] = useState('{\n  "input": "hello"\n}');
  const [apiKey, setApiKey] = useState('');
  const [result, setResult] = useState('');
  const [busy, setBusy] = useState(false);

  const handleFire = async () => {
    setBusy(true);
    try {
      setResult(await onRunApi(slug, payloadJson, apiKey || undefined));
    } catch (e) {
      setResult(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <ModalShell title="Local API Endpoint Request" onClose={onClose}>
      <p className="font-mono text-[11px] text-[var(--kn-text-muted)]">
        POST /api/hooks/{slug} · {dryRun ? 'Dry-Run' : 'Live Execution'}
      </p>

      <div className="flex flex-col gap-2.5">
        <textarea
          rows={4}
          value={payloadJson}
          onChange={(e) => setPayloadJson(e.target.value)}
          className="kn-input p-3 font-mono text-[11px]"
        />
        {node.triggerConfig?.requireApiKey && (
          <input
            type="password"
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
            placeholder="Workspace API Key (kf_live_...)"
            className="kn-input px-3 py-2 font-mono text-[11px]"
          />
        )}
      </div>

      <div className="flex justify-end">
        <button
          type="button"
          disabled={busy}
          onClick={handleFire}
          className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg gloss-cta text-[12px] font-medium disabled:opacity-50"
        >
          <Play size={13} fill="currentColor" />
          <span>{busy ? 'Calling...' : 'Send Request'}</span>
        </button>
      </div>

      {result && (
        <pre className="p-3 rounded-xl bg-[var(--kn-surface-lowest)] border border-[var(--kn-outline-variant)] font-mono text-[11px] text-[var(--kn-text)] max-h-48 overflow-auto whitespace-pre-wrap">
          {result}
        </pre>
      )}
    </ModalShell>
  );
}
