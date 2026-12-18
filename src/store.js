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

  // Candidate walk: base, then timestamped, then -2, -3, ... Never overwrite.
  let candidate = base;
  let suffix = 0;
  for (;;) {
    const pin = path.join(dir, `${candidate}.${ext}`);
    const sidecar = path.join(dir, `${candidate}.pin.json`);
    if (await exists(pin) || await exists(sidecar)) {
      // Dedupe check against an existing parseable sidecar at this candidate.
      let existing = null;
      try { existing = JSON.parse(await readFile(sidecar, 'utf8')); } catch { /* malformed -> collision */ }
      if (existing && existing.sha256 === sha256) {
        let sameUrl = false;
        try { sameUrl = canonicalUrl(existing.url) === canon; } catch { /* ignore */ }
        if (sameUrl) return { pin, sidecar, sha256, deduped: true };
      }
      if (suffix === 0) { candidate = `${base}-${timestampStamp(now)}`; suffix = 1; }
      else { suffix += 1; candidate = `${base}-${timestampStamp(now)}-${suffix}`; }
      continue;
    }
    const meta = buildSidecar({ url: canon, title: title ?? null, capturedAt, sha256, claimNote: claimNote ?? null, source, format });
    await writeFile(pin, content);
    await writeFile(sidecar, JSON.stringify(meta, null, 2) + '\n');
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
