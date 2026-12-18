import { slugify, canonicalUrl, sha256Hex, extractTitle, timestampStamp, buildSidecar, formatFromFileName } from '../src/core.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';

test('slugify: case, punctuation, unicode, empty, truncation', () => {
  assert.equal(slugify('Héllo, World!  Again'), 'hello-world-again');
  assert.equal(slugify(''), 'pin');
  assert.equal(slugify(null), 'pin');
  assert.equal(slugify(undefined), 'pin');
  assert.equal(slugify('x'.repeat(80)).length, 60);
  assert.ok(!slugify('x'.repeat(80)).endsWith('-'));
});

test('canonicalUrl: host case, default port, fragment, query kept, scheme distinct', () => {
  assert.equal(canonicalUrl('HTTPS://Example.COM:443/Docs/#sec'), 'https://example.com/Docs');
  assert.equal(canonicalUrl('https://example.com/a?b=1#x'), 'https://example.com/a?b=1');
  assert.notEqual(canonicalUrl('http://example.com/a'), canonicalUrl('https://example.com/a'));
  assert.equal(canonicalUrl('http://example.com:80/a/'), 'http://example.com/a');
  assert.equal(canonicalUrl('https://example.com'), 'https://example.com/');
});

test('sha256Hex known vector', () => {
  assert.equal(sha256Hex('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.equal(sha256Hex(Buffer.from('abc')), sha256Hex('abc'));
});

test('extractTitle html/md/missing', () => {
  assert.equal(extractTitle('<title> Hi </title>', 'html'), 'Hi');
  assert.equal(extractTitle('# Title\nbody', 'md'), 'Title');
  assert.equal(extractTitle('<p>none</p>', 'html'), null);
  assert.equal(extractTitle('no heading', 'md'), null);
});

test('timestampStamp UTC', () => {
  assert.equal(timestampStamp(new Date('2026-12-18T13:05:09Z')), '20261218-130509');
});

test('buildSidecar key order and null preservation', () => {
  const s = buildSidecar({
    url: 'https://example.com/a', title: null, capturedAt: '2026-12-18T13:05:09.000Z',
    sha256: 'beef', claimNote: null, source: 'cli', format: 'html',
  });
  assert.deepEqual(Object.keys(s), ['url', 'title', 'captured_at', 'sha256', 'claim_note', 'source', 'format']);
  assert.equal(s.title, null);
  assert.equal(s.claim_note, null);
});

test('formatFromFileName', () => {
  assert.equal(formatFromFileName('a/b/snap.HTML'), 'html');
  assert.equal(formatFromFileName('notes.md'), 'md');
  assert.equal(formatFromFileName('x.txt'), null);
});
