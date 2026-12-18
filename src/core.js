import { createHash } from 'node:crypto';

export function slugify(input) {
  if (input == null) return 'pin';
  const s = String(input)
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  const trimmed = s.slice(0, 60).replace(/-+$/g, '');
  return trimmed || 'pin';
}

export function canonicalUrl(raw) {
  const u = new URL(raw);
  u.hash = '';
  // URL already drops default ports for special schemes; be explicit anyway.
  if ((u.protocol === 'https:' && u.port === '443') || (u.protocol === 'http:' && u.port === '80')) u.port = '';
  if (u.pathname.length > 1 && u.pathname.endsWith('/')) u.pathname = u.pathname.replace(/\/+$/g, '');
  return u.toString();
}

export function sha256Hex(data) {
  return createHash('sha256').update(data).digest('hex');
}

export function extractTitle(content, format) {
  if (typeof content !== 'string') content = String(content);
  if (format === 'md') {
    const m = content.match(/^#\s+(.+?)\s*$/m);
    return m ? m[1].trim() : null;
  }
  const m = content.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (!m) return null;
  const t = m[1].replace(/\s+/g, ' ').trim();
  return t || null;
}

export function timestampStamp(date) {
  const p = (n) => String(n).padStart(2, '0');
  return `${date.getUTCFullYear()}${p(date.getUTCMonth() + 1)}${p(date.getUTCDate())}-${p(date.getUTCHours())}${p(date.getUTCMinutes())}${p(date.getUTCSeconds())}`;
}

export function buildSidecar({ url, title, capturedAt, sha256, claimNote, source, format }) {
  return {
    url,
    title: title ?? null,
    captured_at: capturedAt,
    sha256,
    claim_note: claimNote ?? null,
    source,
    format,
  };
}

export function formatFromFileName(name) {
  const m = String(name).match(/\.([a-z0-9]+)$/i);
  if (!m) return null;
  const ext = m[1].toLowerCase();
  if (ext === 'html' || ext === 'htm') return 'html';
  if (ext === 'md' || ext === 'markdown') return 'md';
  return null;
}
