import { writePin, listPins, findPins, resolveOutDir } from '../src/store.js';
import { sha256Hex } from '../src/core.js';
import assert from 'node:assert/strict';
import { test, beforeEach } from 'node:test';
import { mkdtemp, readFile, writeFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

let dir;
const T1 = new Date('2026-12-18T13:05:09Z');
const T2 = new Date('2026-12-18T14:00:00Z');

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'evidence pin ')); // space on purpose
});

const base = (over = {}) => ({
  dir, format: 'html', url: 'https://Example.com/a/', title: 'T', claimNote: 'c', source: 'cli', now: T1, ...over,
});

test('writePin writes content+sidecar with canonical url and spec fields', async () => {
  const content = Buffer.from('<title>T</title>x');
  const r = await writePin(base({ content }));
  assert.equal(r.deduped, false);
  assert.equal(path.basename(r.pin), '_pin_t.html');
  assert.equal(path.basename(r.sidecar), '_pin_t.pin.json');
  assert.equal(r.sha256, sha256Hex(content));
  const side = JSON.parse(await readFile(r.sidecar, 'utf8'));
  assert.equal(side.url, 'https://example.com/a');
  assert.equal(side.captured_at, '2026-12-18T13:05:09.000Z');
  assert.equal(side.claim_note, 'c');
  assert.equal(side.source, 'cli');
  assert.equal(side.format, 'html');
  assert.deepEqual(await readFile(r.pin), content);
});

test('dedupe: same canonical url + same sha returns existing, no rewrite', async () => {
  const content = Buffer.from('same');
  const a = await writePin(base({ content }));
  const b = await writePin(base({ content, url: 'https://example.com/a', now: T2 }));
  assert.equal(b.deduped, true);
  assert.equal(b.pin, a.pin);
  const files = await readdir(dir);
  assert.equal(files.filter((f) => f.endsWith('.html')).length, 1);
});

test('different content, same slug, same second -> timestamped sibling, then -2', async () => {
  await writePin(base({ content: Buffer.from('one') }));
  const b = await writePin(base({ content: Buffer.from('two') }));
  assert.match(path.basename(b.pin), /^_pin_t-20261218-130509\.html$/);
  const c = await writePin(base({ content: Buffer.from('three') }));
  assert.match(path.basename(c.pin), /^_pin_t-20261218-130509-2\.html$/);
  // every earlier pin still intact
  const listed = (await listPins(dir)).pins;
  assert.equal(listed.length, 3);
});

test('binary content hashes and round-trips byte-exact', async () => {
  const bytes = Buffer.from([0x00, 0xff, 0xfe, 0x41]);
  const r = await writePin(base({ content: bytes, url: 'https://example.com/bin' }));
  assert.equal(r.sha256, sha256Hex(bytes));
  assert.deepEqual(await readFile(r.pin), bytes);
});

test('empty content throws EMPTY_CONTENT and writes nothing', async () => {
  await assert.rejects(writePin(base({ content: Buffer.alloc(0) })), (e) => e.code === 'EMPTY_CONTENT');
  assert.deepEqual(await readdir(dir), []);
});

test('listPins warns and skips malformed and orphan sidecars', async () => {
  await writePin(base({ content: Buffer.from('ok') }));
  await writeFile(path.join(dir, '_pin_bad.pin.json'), '{not json');
  await writeFile(path.join(dir, '_pin_orphan.pin.json'), JSON.stringify({
    url: 'https://example.com/o', title: 'O', captured_at: '2026-12-18T00:00:00.000Z',
    sha256: 'x', claim_note: null, source: 'cli', format: 'html',
  }));
  const { pins, warnings } = await listPins(dir);
  assert.equal(pins.length, 1);
  assert.equal(warnings.length, 2);
});

test('findPins returns all matches newest first under canonical match', async () => {
  await writePin(base({ content: Buffer.from('v1'), url: 'https://example.com/a' }));
  await writePin(base({ content: Buffer.from('v2'), url: 'https://example.com/a/', now: T2 }));
  const { pins } = await findPins(dir, 'HTTPS://Example.com/a#frag');
  assert.equal(pins.length, 2);
  assert.equal(pins[0].captured_at, '2026-12-18T14:00:00.000Z');
  const miss = await findPins(dir, 'https://example.com/nope');
  assert.equal(miss.pins.length, 0);
});

test('resolveOutDir precedence: explicit > env > walked-up config > cwd', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'evidence pin cfg '));
  const a = path.join(root, 'a'); const b = path.join(a, 'b'); const c = path.join(b, 'c');
  const { mkdir, writeFile: wf } = await import('node:fs/promises');
  await mkdir(c, { recursive: true });
  await wf(path.join(a, 'evidence-pin.json'), JSON.stringify({ out: 'pins' }));
  assert.equal(resolveOutDir({ explicit: path.join(root, 'explicit'), env: path.join(root, 'env'), cwd: c }), path.join(root, 'explicit'));
  assert.equal(resolveOutDir({ env: path.join(root, 'env'), cwd: c }), path.join(root, 'env'));
  // walk-up: relative out resolves against the CONFIG's directory (a), not cwd (c)
  assert.equal(resolveOutDir({ cwd: c }), path.join(a, 'pins'));
});

test('resolveOutDir: malformed config skipped; no config -> cwd', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'evidence pin badcfg '));
  const { writeFile: wf } = await import('node:fs/promises');
  await wf(path.join(root, 'evidence-pin.json'), '{broken');
  assert.equal(resolveOutDir({ cwd: root }), root);
});

test('concurrent writePins never overwrite: 8 parallel same-slug captures all survive', async () => {
  const results = await Promise.all(
    Array.from({ length: 8 }, (_, i) => writePin(base({ content: Buffer.from(`content-${i}`) }))),
  );
  const pinPaths = new Set(results.map((r) => r.pin));
  assert.equal(pinPaths.size, 8);
  for (let i = 0; i < 8; i++) {
    const content = await readFile(results[i].pin, 'utf8');
    assert.equal(content, `content-${i}`);
  }
});

test('listPins warns+skips valid-JSON wrong-shape sidecars (null, 42)', async () => {
  await writePin(base({ content: Buffer.from('ok') }));
  const { writeFile: wf } = await import('node:fs/promises');
  await wf(path.join(dir, '_pin_null.pin.json'), 'null');
  await writeFile(path.join(dir, '_pin_num.pin.json'), '42');
  const { pins, warnings } = await listPins(dir);
  assert.equal(pins.length, 1);
  assert.equal(warnings.length, 2);
});

test('dedupe requires the content file: orphan sidecar alone does not dedupe', async () => {
  const { unlink } = await import('node:fs/promises');
  const a = await writePin(base({ content: Buffer.from('here') }));
  await unlink(a.pin);
  const b = await writePin(base({ content: Buffer.from('here'), now: T2 }));
  assert.equal(b.deduped, false);
  assert.notEqual(b.pin, a.pin);
  assert.equal(await readFile(b.pin, 'utf8'), 'here');
});

test('dedupe across formats returns the existing pin path; no duplicate after collision', async () => {
  const md = await writePin(base({ content: Buffer.from('body'), format: 'md', url: 'https://example.com/x' }));
  const htmlAgain = await writePin(base({ content: Buffer.from('body'), format: 'html', url: 'https://example.com/x', now: T2 }));
  assert.equal(htmlAgain.deduped, true);
  assert.equal(htmlAgain.pin, md.pin);
  // collision then re-pin of the collided content dedupes onto the sibling
  await writePin(base({ content: Buffer.from('other'), url: 'https://example.com/y' }));
  const y1 = await writePin(base({ content: Buffer.from('why'), url: 'https://example.com/y' }));
  const y2 = await writePin(base({ content: Buffer.from('why'), url: 'https://example.com/y', now: T2 }));
  assert.equal(y2.deduped, true);
  assert.equal(y2.pin, y1.pin);
});

test('listPins on missing dir returns empty, no throw', async () => {
  const { pins, warnings } = await listPins(path.join(dir, 'does-not-exist'));
  assert.deepEqual(pins, []);
  assert.deepEqual(warnings, []);
});
