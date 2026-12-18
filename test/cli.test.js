import assert from 'node:assert/strict';
import { test, beforeEach, afterEach } from 'node:test';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtemp, readFile, writeFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'cli.js');
let dir;

function run(args, { input, env } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [CLI, ...args], { env: { ...process.env, ...env } });
    let stdout = '', stderr = '';
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, stdout, stderr }));
    if (input !== undefined) child.stdin.end(input);
    else child.stdin.end();
  });
}

beforeEach(async () => { dir = await mkdtemp(path.join(tmpdir(), 'evidence pin cli ')); });

test('pin --file writes pin; stdout JSON has contract keys', async () => {
  const snap = path.join(dir, 'snap.html');
  await writeFile(snap, '<title>Hello</title><p>body</p>');
  const out = path.join(dir, 'pins');
  const r = await run(['pin', '--url', 'https://Example.com/hello/', '--claim', 'a claim', '--file', snap, '--out', out]);
  assert.equal(r.code, 0, r.stderr);
  const j = JSON.parse(r.stdout);
  assert.deepEqual(Object.keys(j).sort(), ['deduped', 'pin', 'sha256', 'sidecar']);
  assert.equal(j.deduped, false);
  assert.ok(path.isAbsolute(j.pin) && path.isAbsolute(j.sidecar));
  const side = JSON.parse(await readFile(j.sidecar, 'utf8'));
  assert.equal(side.url, 'https://example.com/hello');
  assert.equal(side.title, 'Hello');
  assert.equal(side.claim_note, 'a claim');
  assert.equal(side.source, 'cli');
});

test('pin from stdin is byte-exact (binary safe)', async () => {
  const bytes = Buffer.from([0x00, 0xff, 0xfe, 0x41, 0x0a]);
  const out = path.join(dir, 'pins');
  const r = await run(['pin', '--url', 'https://example.com/bin', '--out', out], { input: bytes });
  assert.equal(r.code, 0, r.stderr);
  const j = JSON.parse(r.stdout);
  assert.deepEqual(await readFile(j.pin), bytes);
});

test('pin --url fetch fallback follows redirect and stores final url', async () => {
  const server = createServer((req, res) => {
    if (req.url === '/old') { res.writeHead(302, { location: '/new' }); res.end(); }
    else { res.writeHead(200, { 'content-type': 'text/html' }); res.end('<title>New</title>landed'); }
  });
  await new Promise((res) => server.listen(0, '127.0.0.1', res));
  try {
    const port = server.address().port;
    const out = path.join(dir, 'pins');
    const r = await run(['pin', '--url', `http://127.0.0.1:${port}/old`, '--out', out]);
    assert.equal(r.code, 0, r.stderr);
    const j = JSON.parse(r.stdout);
    const side = JSON.parse(await readFile(j.sidecar, 'utf8'));
    assert.equal(side.url, `http://127.0.0.1:${port}/new`);
    assert.equal(side.title, 'New');
  } finally { server.close(); }
});

test('pin with empty --file exits 2 and writes nothing', async () => {
  const snap = path.join(dir, 'empty.html');
  await writeFile(snap, '');
  const out = path.join(dir, 'pins');
  const r = await run(['pin', '--url', 'https://example.com/e', '--file', snap, '--out', out]);
  assert.equal(r.code, 2);
  const names = await readdir(out).catch(() => []);
  assert.deepEqual(names.filter((n) => n.startsWith('_pin_')), []);
});

test('find hit returns JSON array newest-first; miss exits 1 with empty stdout', async () => {
  const snap = path.join(dir, 's.html');
  await writeFile(snap, '<title>F</title>v1');
  const out = path.join(dir, 'pins');
  await run(['pin', '--url', 'https://example.com/f', '--file', snap, '--out', out]);
  await writeFile(snap, '<title>F</title>v2');
  await run(['pin', '--url', 'https://example.com/f', '--file', snap, '--out', out]);
  const hit = await run(['find', '--url', 'https://example.com/f', '--out', out]);
  assert.equal(hit.code, 0, hit.stderr);
  const arr = JSON.parse(hit.stdout);
  assert.equal(arr.length, 2);
  assert.ok(arr[0].captured_at >= arr[1].captured_at);
  const miss = await run(['find', '--url', 'https://example.com/nope', '--out', out]);
  assert.equal(miss.code, 1);
  assert.equal(miss.stdout.trim(), '');
});

test('list default lines and --json shape', async () => {
  const snap = path.join(dir, 's.md');
  await writeFile(snap, '# Listed\nbody');
  const out = path.join(dir, 'pins');
  await run(['pin', '--url', 'https://example.com/l', '--file', snap, '--claim', 'note', '--out', out]);
  const plain = await run(['list', '--out', out]);
  assert.equal(plain.code, 0, plain.stderr);
  assert.match(plain.stdout, /listed/);
  assert.match(plain.stdout, /https:\/\/example\.com\/l/);
  const js = await run(['list', '--out', out, '--json']);
  const arr = JSON.parse(js.stdout);
  assert.equal(arr.length, 1);
  assert.equal(arr[0].slug, 'listed');
  assert.equal(arr[0].claim_note, 'note');
});

test('pin without --url exits 1 with usage on stderr', async () => {
  const r = await run(['pin', '--out', dir]);
  assert.equal(r.code, 1);
  assert.match(r.stderr, /--url/);
});
