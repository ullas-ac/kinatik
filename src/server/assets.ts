import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AssetMediaKind, FlowAsset } from '../shared/types.js';
import { getKinatikHome } from './db.js';

export const MAX_UPLOAD_ASSET_BYTES = 25 * 1024 * 1024;

/**
 * Resolve local directory storing uploaded input attachments and generated output assets.
 */
export function getAssetsDir(): string {
  return process.env.KINATIK_ASSETS_DIR || process.env.KUROFLOW_ASSETS_DIR || path.join(getKinatikHome(), 'assets');
}

/**
 * Classify an attachment into image, video, audio, or generic file based on MIME or extension.
 */
export function classifyAssetKind(mimeType: string, fileName: string): AssetMediaKind {
  const mime = (mimeType || '').toLowerCase();
  const ext = path.extname(fileName || '').toLowerCase();
  if (mime.startsWith('image/') || ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.bmp', '.heic'].includes(ext)) {
    return 'image';
  }
  if (mime.startsWith('video/') || ['.mp4', '.mov', '.webm', '.mkv', '.avi', '.m4v'].includes(ext)) {
    return 'video';
  }
  if (mime.startsWith('audio/') || ['.mp3', '.wav', '.ogg', '.m4a', '.aac', '.flac', '.opus'].includes(ext)) {
    return 'audio';
  }
  return 'file';
}

/**
 * Infer a reasonable MIME type from file extension when callers omit explicit Content-Type.
 */
export function inferMimeType(fileName: string, providedMime?: string): string {
  if (providedMime && providedMime.trim() && providedMime !== 'application/octet-stream') {
    return providedMime.trim();
  }
  const ext = path.extname(fileName || '').toLowerCase();
  const map: Record<string, string> = {
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.gif': 'image/gif',
    '.webp': 'image/webp',
    '.svg': 'image/svg+xml',
    '.mp4': 'video/mp4',
    '.mov': 'video/quicktime',
    '.webm': 'video/webm',
    '.avi': 'video/x-msvideo',
    '.mkv': 'video/x-matroska',
    '.mp3': 'audio/mpeg',
    '.wav': 'audio/wav',
    '.ogg': 'audio/ogg',
    '.m4a': 'audio/mp4',
    '.flac': 'audio/flac',
    '.aac': 'audio/aac',
    '.opus': 'audio/opus',
    '.pdf': 'application/pdf',
    '.doc': 'application/msword',
    '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    '.xls': 'application/vnd.ms-excel',
    '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    '.ppt': 'application/vnd.ms-powerpoint',
    '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    '.md': 'text/markdown',
    '.markdown': 'text/markdown',
    '.txt': 'text/plain',
    '.log': 'text/plain',
    '.rtf': 'application/rtf',
    '.json': 'application/json',
    '.csv': 'text/csv',
    '.xml': 'application/xml',
    '.yaml': 'application/yaml',
    '.yml': 'application/yaml',
    '.html': 'text/html',
    '.css': 'text/css',
    '.js': 'text/javascript',
    '.ts': 'text/typescript',
    '.py': 'text/x-python',
    '.sql': 'application/sql',
    '.zip': 'application/zip',
    '.tar': 'application/x-tar',
    '.gz': 'application/gzip',
    '.7z': 'application/x-7z-compressed',
  };
  return map[ext] || 'application/octet-stream';
}

function sanitizeFileName(raw: string): string {
  const base = path.basename(raw || 'attachment.bin').replace(/[\r\n\0/\\]+/g, '_');
  const trimmed = base.trim().slice(0, 140);
  return trimmed || 'attachment.bin';
}

/**
 * Decode a base64-encoded binary payload (user upload or AI-generated asset) and persist it
 * under Kinatik's local assets directory.
 *
 * @throws Error if decoded payload exceeds `MAX_UPLOAD_ASSET_BYTES`.
 */
export function saveAssetFromBase64(params: {
  name: string;
  mimeType?: string;
  dataBase64: string;
  assetsDir?: string;
}): FlowAsset {
  const dir = params.assetsDir || getAssetsDir();
  fs.mkdirSync(dir, { recursive: true });

  const cleanBase64 = params.dataBase64.includes(',')
    ? params.dataBase64.slice(params.dataBase64.indexOf(',') + 1)
    : params.dataBase64;
  const buf = Buffer.from(cleanBase64, 'base64');
  if (buf.length > MAX_UPLOAD_ASSET_BYTES) {
    throw new Error(`Attachment exceeds maximum allowed size of ${MAX_UPLOAD_ASSET_BYTES / (1024 * 1024)} MB.`);
  }

  const safeName = sanitizeFileName(params.name);
  const mimeType = inferMimeType(safeName, params.mimeType);
  const id = `asset_${crypto.randomUUID().slice(0, 10)}`;
  const localPath = path.join(dir, `${id}_${safeName}`);
  fs.writeFileSync(localPath, buf);

  return {
    id,
    name: safeName,
    mimeType,
    sizeBytes: buf.length,
    kind: classifyAssetKind(mimeType, safeName),
    localPath,
    createdAt: new Date().toISOString(),
  };
}

/**
 * Copy an existing file created on local disk during a workflow run into managed Kinatik assets
 * so it can be delivered to channels or downloaded safely via API.
 */
export function copyDiskFileAsAsset(filePath: string, assetsDir?: string): FlowAsset | null {
  try {
    const resolved = filePath.startsWith('~/')
      ? path.join(os.homedir(), filePath.slice(2))
      : path.resolve(filePath);
    const stat = fs.statSync(resolved);
    if (!stat.isFile() || stat.size > MAX_UPLOAD_ASSET_BYTES) return null;

    const dir = assetsDir || getAssetsDir();
    fs.mkdirSync(dir, { recursive: true });

    const safeName = sanitizeFileName(path.basename(resolved));
    const mimeType = inferMimeType(safeName);
    const id = `asset_${crypto.randomUUID().slice(0, 10)}`;
    const dest = path.join(dir, `${id}_${safeName}`);
    fs.copyFileSync(resolved, dest);

    return {
      id,
      name: safeName,
      mimeType,
      sizeBytes: stat.size,
      kind: classifyAssetKind(mimeType, safeName),
      localPath: dest,
      createdAt: new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

export interface ParsedGitHubMdUrl {
  owner: string;
  repo: string;
  ref: string;
  filePath: string;
  rawUrl: string;
}

/**
 * Parse a GitHub `github.com/.../blob/.../*.md` or `raw.githubusercontent.com/...` URL.
 */
export function parseGitHubMarkdownUrl(inputUrl: string): ParsedGitHubMdUrl {
  let url: URL;
  try {
    url = new URL(inputUrl.trim());
  } catch {
    throw new Error('Invalid GitHub URL.');
  }

  const host = url.hostname.toLowerCase();
  const segments = url.pathname.split('/').filter(Boolean);

  if (host === 'github.com') {
    // Expected: /:owner/:repo/blob/:ref/:path...
    if (segments.length < 5 || (segments[2] !== 'blob' && segments[2] !== 'raw')) {
      throw new Error('Expected a GitHub file URL like https://github.com/owner/repo/blob/main/SKILL.md');
    }
    const [owner, repo, , ref, ...rest] = segments;
    const filePath = rest.join('/');
    return {
      owner,
      repo,
      ref,
      filePath,
      rawUrl: `https://raw.githubusercontent.com/${owner}/${repo}/${ref}/${filePath}`,
    };
  }

  if (host === 'raw.githubusercontent.com') {
    if (segments.length < 4) {
      throw new Error('Invalid raw.githubusercontent.com URL.');
    }
    const [owner, repo, ref, ...rest] = segments;
    const filePath = rest.join('/');
    return {
      owner,
      repo,
      ref,
      filePath,
      rawUrl: url.toString(),
    };
  }

  throw new Error('URL must point to github.com or raw.githubusercontent.com.');
}

/**
 * Extract optional YAML frontmatter (`name`, `description`) or top `# Heading` from a Markdown skill file.
 */
export function parseMarkdownSkill(
  rawText: string,
  fallbackFileName?: string
): { label: string; subtitle: string; fullText: string } {
  const normalized = rawText.replace(/\r\n/g, '\n').trim();
  let label = '';
  let subtitle = '';

  const fmMatch = normalized.match(/^---\n([\s\S]*?)\n---\n?/);
  if (fmMatch) {
    const fm = fmMatch[1];
    const nameMatch = fm.match(/^name:\s*["']?(.+?)["']?\s*$/im);
    const descMatch = fm.match(/^description:\s*["']?(.+?)["']?\s*$/im);
    if (nameMatch?.[1]) label = nameMatch[1].trim();
    if (descMatch?.[1]) subtitle = descMatch[1].trim();
  }

  if (!label) {
    const heading = normalized.match(/^#\s+(.+)$/m);
    if (heading?.[1]) label = heading[1].trim();
  }

  if (!label && fallbackFileName) {
    label = path.basename(fallbackFileName, path.extname(fallbackFileName)).replace(/[-_]+/g, ' ').trim();
  }

  if (!subtitle) {
    const bodyLines = normalized
      .replace(/^---\n[\s\S]*?\n---\n?/, '')
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('#') && !l.startsWith('```'));
    subtitle = bodyLines[0]?.slice(0, 120) || 'Markdown skill';
  }

  return {
    label: label || 'Markdown Skill',
    subtitle: subtitle.slice(0, 160),
    fullText: normalized,
  };
}
