#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { readFile } from 'node:fs/promises';
import { resolveOutDir, writePin, listPins, findPins } from './store.js';
import { canonicalUrl, extractTitle, formatFromFileName } from './core.js';

const USAGE = `Usage:
  evidence-pin pin --url <url> [--title <t>] [--claim <note>] [--slug <s>]
                   [--file <snapshot.html|md>] [--format html|md] [--out <dir>]
  evidence-pin find --url <url> [--out <dir>]
  evidence-pin list [--out <dir>] [--json]
Input for pin: --file, else piped stdin, else fetch --url.`;

function fail(code, msg) {
  console.error(msg);
  process.exit(code);
}

async function readStdin() {
  if (process.stdin.isTTY) return null;
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  const buf = Buffer.concat(chunks);
  return buf.length ? buf : null;
}

async function main() {
  const command = process.argv[2];
  if (!['pin', 'find', 'list'].includes(command)) fail(1, USAGE);

  let values;
  try {
    ({ values } = parseArgs({
      args: process.argv.slice(3),
      allowPositionals: false,
      options: {
        url: { type: 'string' }, title: { type: 'string' }, claim: { type: 'string' },
        slug: { type: 'string' }, file: { type: 'string' }, format: { type: 'string' },
        out: { type: 'string' }, json: { type: 'boolean', default: false },
      },
    }));
  } catch (e) {
    fail(1, `${e.message}\n${USAGE}`);
  }

  const out = resolveOutDir({ explicit: values.out, env: process.env.EVIDENCE_PIN_OUT, cwd: process.cwd() });

  if (command === 'list') {
    const { pins, warnings } = await listPins(out);
    for (const w of warnings) console.error(w);
    if (values.json) console.log(JSON.stringify(pins));
    else for (const p of pins) console.log(`${p.slug} ${p.url} ${p.captured_at} ${p.claim_note ?? ''}`.trimEnd());
    return;
  }

  if (!values.url) fail(1, `evidence-pin ${command} requires --url\n${USAGE}`);
  try { canonicalUrl(values.url); } catch { fail(1, `invalid --url: ${values.url}`); }

  if (command === 'find') {
    const { pins, warnings } = await findPins(out, values.url);
    for (const w of warnings) console.error(w);
    if (!pins.length) fail(1, `no pin found for ${values.url}`);
    console.log(JSON.stringify(pins));
    return;
  }

  // pin
  let content = null;
  let format = values.format ?? null;
  let storedUrl = values.url;
  try {
    if (values.file) {
      content = await readFile(values.file);
      format ??= formatFromFileName(values.file) ?? 'html';
    } else {
      content = await readStdin();
      if (content) format ??= 'html';
    }
    if (!content) {
      let res;
      try {
        res = await fetch(values.url, {
          redirect: 'follow',
          signal: AbortSignal.timeout(30000),
          headers: { 'user-agent': 'evidence-pin/1.0' },
        });
      } catch (e) { fail(2, `fetch failed: ${e.message}`); }
      if (!res.ok) fail(2, `fetch failed: HTTP ${res.status} for ${values.url}`);
      content = Buffer.from(await res.arrayBuffer());
      storedUrl = res.url || values.url;
      format ??= /markdown/i.test(res.headers.get('content-type') ?? '') ? 'md' : 'html';
    }
    if (format !== 'html' && format !== 'md') fail(1, `--format must be html or md\n${USAGE}`);
    const title = values.title ?? extractTitle(content.toString('utf8'), format);
    const result = await writePin({
      dir: out, content, format, url: storedUrl, title,
      claimNote: values.claim ?? null, source: 'cli', slug: values.slug,
    });
    console.log(JSON.stringify(result));
  } catch (e) {
    if (e.code === 'EMPTY_CONTENT') fail(2, e.message);
    if (e.code === 'ENOENT') fail(2, `cannot read --file: ${values.file}`);
    throw e;
  }
}

main().catch((e) => { console.error(e.message ?? String(e)); process.exit(2); });
