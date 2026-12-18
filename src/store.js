import { mkdir, readFile, readdir, writeFile, access } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { buildSidecar, canonicalUrl, sha256Hex, slugify, timestampStamp } from './core.js';

const EXT = { html: 'html', md: 'md' };

async function exists(p) {
  try { await access(p); return true; } catch { return false; }
}

function slugFor({ slug, title, url }) {
  if (slug) return slugify(slug);
  if (title && String(title).trim()) return slugify(title);
  let seg = '';
  try { seg = new URL(url).pathname.split('/').filter(Boolean).pop() ?? ''; } catch { /* ignore */ }
  return slugify(seg);
}

function isValidMeta(m) {
  return !!m && typeof m === 'object' && !Array.isArray(m)
    && typeof m.url === 'string' && typeof m.sha256 === 'string'
    && (m.format === 'html' || m.format === 'md');
}

export async function writePin({ dir, content, format, url, title, claimNote, source, now = new Date(), slug }) {
  if (!Buffer.isBuffer(content)) content = Buffer.from(content);
  if (content.length === 0) {
    const e = new Error('empty content: refusing to write an empty pin');
    e.code = 'EMPTY_CONTENT';
    throw e;
  }
  const ext = EXT[format] ?? 'html';
  const canon = canonicalUrl(url);
  const sha256 = sha256Hex(content);
  const capturedAt = now.toISOString();
  const base = `_pin_${slugFor({ slug, title, url })}`;

  await mkdir(dir, { recursive: true });

  // Global dedupe: any existing pin (any stem/format) with same canonical url +
  // sha256 AND its content file present wins. Orphan sidecars never dedupe.
  const { pins: existingPins } = await listPins(dir);
  for (const p of existingPins) {
    if (p.sha256 === sha256) {
      let same = false;
      try { same = canonicalUrl(p.url) === canon; } catch { /* ignore */ }
      if (same) return { pin: p.pin, sidecar: p.sidecar, sha256, deduped: true };
    }
  }

  const meta = buildSidecar({ url: canon, title: title ?? null, capturedAt, sha256, claimNote: claimNote ?? null, source, format });
  const metaJson = JSON.stringify(meta, null, 2) + '\n';

  // Candidate walk with exclusive create ('wx'): base, timestamped, -2, -3, ...
  // Never overwrite — under concurrency the loser advances to the next candidate.
  let candidate = base;
  let suffix = 0;
  const advance = () => {
    if (suffix === 0) { candidate = `${base}-${timestampStamp(now)}`; suffix = 1; }
    else { suffix += 1; candidate = `${base}-${timestampStamp(now)}-${suffix}`; }
  };
  for (;;) {
    const pin = path.join(dir, `${candidate}.${ext}`);
    const sidecar = path.join(dir, `${candidate}.pin.json`);
    try { await writeFile(pin, content, { flag: 'wx' }); }
    catch (e) { if (e.code === 'EEXIST') { advance(); continue; } throw e; }
    try { await writeFile(sidecar, metaJson, { flag: 'wx' }); }
    catch (e) { if (e.code === 'EEXIST') { advance(); continue; } throw e; }
    return { pin, sidecar, sha256, deduped: false };
  }
}

export async function listPins(dir) {
  const pins = [];
  const warnings = [];
  let names;
  try { names = await readdir(dir); } catch (e) {
    if (e.code === 'ENOENT') return { pins, warnings };
    throw e;
  }
  for (const name of names.filter((n) => n.endsWith('.pin.json')).sort()) {
    const sidecarPath = path.join(dir, name);
    let meta;
    try { meta = JSON.parse(await readFile(sidecarPath, 'utf8')); }
    catch { warnings.push(`skipping malformed sidecar: ${name}`); continue; }
    if (!isValidMeta(meta)) { warnings.push(`skipping malformed sidecar (bad shape): ${name}`); continue; }
    const stem = name.slice(0, -'.pin.json'.length);
    const pinPath = path.join(dir, `${stem}.${EXT[meta.format] ?? 'html'}`);
    if (!(await exists(pinPath))) { warnings.push(`skipping orphan sidecar (no content): ${name}`); continue; }
    pins.push({ pin: pinPath, sidecar: sidecarPath, slug: stem.replace(/^_pin_/, ''), ...meta });
  }
  pins.sort((a, b) => String(a.captured_at).localeCompare(String(b.captured_at)) || a.slug.localeCompare(b.slug));
  return { pins, warnings };
}

export function resolveOutDir({ explicit, env, cwd = process.cwd() } = {}) {
  if (explicit) return path.resolve(cwd, explicit);
  if (env) return path.resolve(cwd, env);
  let cur = path.resolve(cwd);
  for (;;) {
    const cfgPath = path.join(cur, 'evidence-pin.json');
    if (existsSync(cfgPath)) {
      try {
        const cfg = JSON.parse(readFileSync(cfgPath, 'utf8'));
        if (typeof cfg?.out === 'string' && cfg.out) return path.resolve(cur, cfg.out);
      } catch { /* malformed config: treat as absent, keep walking */ }
    }
    const parent = path.dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  return path.resolve(cwd);
}

export async function findPins(dir, url) {
  const { pins, warnings } = await listPins(dir);
  const target = canonicalUrl(url);
  const matches = pins.filter((p) => {
    try { return canonicalUrl(p.url) === target; } catch { return false; }
  });
  matches.sort((a, b) => String(b.captured_at).localeCompare(String(a.captured_at)));
  return { pins: matches, warnings };
}
