# Evidence Pin Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship Evidence Pin v1 — a zero-dependency Node CLI plus Chrome MV3 popup that write `_pin_<slug>` content files with JSON sidecars, usable headlessly by agents and in one click by a human.

**Architecture:** Pure helpers (`src/core.js`: slugify, URL canonicalization, hashing, sidecar shape) under a small filesystem layer (`src/store.js`: output-dir resolution incl. ancestor walk-up, dedupe/collision-safe writes, sidecar reads). The CLI (`src/cli.js`) is a thin adapter over the store; the extension re-implements only slugify+hash over the captured string and downloads the same canonical filenames.

**Tech Stack:** Node ≥ 18 built-ins only (`node:crypto`, `node:fs`, `node:util.parseArgs`, global `fetch`, `node:test`); vanilla MV3 extension; no dependencies, no build step.

**Spec:** `docs/superpowers/specs/2026-12-18-evidence-pin-design.md` (approved by Chris 2026-12-18; executors read both)

## Global Constraints

- Zero dependencies. Node ≥ 18 built-ins only. No bundler, no build step.
- Pin = `_pin_<slug>.html|.md` content (exact bytes, untouched) + `_pin_<slug>.pin.json` sidecar `{url, title, captured_at, sha256, claim_note, source, format}` — all fields always present, absent title/claim → `null`.
- Never overwrite a pin. Same canonical URL + same sha256 → dedupe (report existing, exit 0, no rewrite). Otherwise timestamped sibling `_pin_<slug>-<YYYYMMDD-HHmmss>.<ext>`; same-second collisions suffix `-2`, `-3`, …
- Canonical URL: lowercase scheme/host, strip trailing slash and fragment, keep query, no `http`→`https`/`www` merge. Stored URL = final-after-redirects on fetch, requested `--url` when a snapshot is supplied.
- All timestamps UTC. `captured_at` is ISO-Z; the sibling stamp derives from the same instant.
- Exit codes: `0` ok, `1` not-found/usage, `2` IO/fetch failure. `pin` stdout = one JSON object `{pin, sidecar, sha256, deduped}` with absolute paths; human logs to stderr.
- Output dir precedence: `--out` → `$EVIDENCE_PIN_OUT` → `evidence-pin.json` found by walking up from cwd (relative `out` resolves against the config's directory) → cwd.
- Input precedence: `--file` → piped stdin → fetch `--url`. Zero-byte content is an error (exit 2, nothing written), except piped-but-empty stdin which falls through to fetch.
- Legacy `_pin_*` files without sidecars are out of scope: untouched, invisible to `find`/`list`.
- Extension is canonical-name-only in v1 (no dedupe/collision parity); pair-split risk documented in README.

## Review Focus

Most likely to bite a real user, most likely first. Each line is pinned by a test in the owning task.

1. **Binary/UTF-8 content through stdin or `--file`** — a snapshot with non-ASCII bytes must hash and round-trip byte-exact; a string-mode read silently corrupts it. → Task 2 test (binary fixture), Task 4 test (stdin Buffer).
2. **Same-second re-pins** — two different captures in the same second must not overwrite each other or crash on the timestamp name. → Task 2 test (`-2` suffix loop).
3. **Orphan/malformed sidecars in the pins dir** — a stray `_pin_x.pin.json` or truncated JSON must warn on stderr and be skipped by `find`/`list`, never abort the command. → Task 2 test.
4. **Canonical-URL edges** — uppercase host, default ports (`:443`, `:80`), fragment-only differences, query preserved; `http` vs `https` stay distinct. → Task 1 tests.
5. **Paths with spaces** (this repo lives under `Evidence Pin`) — CLI and tests must pass a pins dir containing spaces without quoting bugs. → Task 3/4 tests use a spaced tmp subdir.

---

## File Structure

| File | Responsibility |
|---|---|
| `package.json` | ESM package, `evidence-pin` bin, `npm test` → `node --test` |
| `src/core.js` | Pure helpers only: `slugify`, `canonicalUrl`, `sha256Hex`, `extractTitle`, `timestampStamp`, `buildSidecar`, `formatFromFileName`. No `fs`. |
| `src/store.js` | All filesystem: `resolveOutDir`, `writePin` (dedupe/collision), `listPins`, `findPins`. |
| `src/cli.js` | Argument parsing, input acquisition (file/stdin/fetch), JSON stdout, exit codes. Thin adapter; no pin logic of its own. |
| `extension/manifest.json` | MV3 manifest: `activeTab`, `scripting`, `downloads` permissions. |
| `extension/popup.html` / `popup.js` | Title/URL display, claim-note input, Pin button; capture via `executeScript`, hash via `crypto.subtle`, download content+sidecar. |
| `test/core.test.js`, `test/store.test.js`, `test/cli.test.js` | `node:test` suites per spec's Tests section. |
| `LICENSE` | MIT (my call — see plan handoff; object before execution if unwanted). |
| `README.md` | Install, agent usage, extension load-unpacked steps, pair-split risk, manual QA record. |

Repos layout refines the spec's two-file sketch by splitting `store.js` from `core.js`; no interface in the spec changes.

---

### Task 1: Package scaffold + pure core helpers

**Files:**
- Create: `package.json`, `src/core.js`
- Test: `test/core.test.js`

**Interfaces:**
- Consumes: nothing.
- Produces:
  - `slugify(input: string|null|undefined): string` — NFKD-normalise, strip diacritics and non-`[a-z0-9-]`, collapse dashes, trim, truncate 60 then trim trailing dash; empty → `'pin'`.
  - `canonicalUrl(raw: string): string` — per Global Constraints; throws `TypeError` on unparseable URL.
  - `sha256Hex(data: Buffer|string): string`
  - `extractTitle(content: string, format: 'html'|'md'): string|null` — `<title>` for html, first `# ` heading for md.
  - `timestampStamp(date: Date): string` — `YYYYMMDD-HHmmss` in UTC.
  - `buildSidecar({url, title, capturedAt, sha256, claimNote, source, format}): object` — keys in spec order `{url, title, captured_at, sha256, claim_note, source, format}`; `url` stored canonicalized by caller (store), nulls preserved.
  - `formatFromFileName(name: string): 'html'|'md'|null`

- [ ] **Step 1: Write the failing test**

```js
import { slugify, canonicalUrl, sha256Hex, extractTitle, timestampStamp } from '../src/core.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';

test('slugify: case, punctuation, unicode, empty, truncation', () => {
  assert.equal(slugify('Héllo, World!  Again'), 'hello-world-again');
  assert.equal(slugify(''), 'pin');
  assert.equal(slugify(null), 'pin');
  assert.equal(slugify('x'.repeat(80)).length, 60);
});
test('canonicalUrl: host case, default port, fragment, query kept, scheme distinct', () => {
  assert.equal(canonicalUrl('HTTPS://Example.COM:443/Docs/#sec'), 'https://example.com/Docs');
  assert.equal(canonicalUrl('https://example.com/a?b=1#x'), 'https://example.com/a?b=1');
  assert.notEqual(canonicalUrl('http://example.com/a'), canonicalUrl('https://example.com/a'));
});
test('sha256Hex known vector', () => {
  assert.equal(sha256Hex('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
});
test('extractTitle html/md/missing', () => {
  assert.equal(extractTitle('<title> Hi </title>', 'html'), 'Hi');
  assert.equal(extractTitle('# Title\nbody', 'md'), 'Title');
  assert.equal(extractTitle('<p>none</p>', 'html'), null);
});
test('timestampStamp UTC', () => {
  assert.equal(timestampStamp(new Date('2026-12-18T13:05:09Z')), '20261218-130509');
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test` (after creating package.json with `"scripts": {"test": "node --test"}` and `"type": "module"` in this task, before the test step)
Expected: FAIL — `src/core.js` not found / exports undefined.

- [ ] **Step 3: Implement `src/core.js`**

Exports exactly as Interfaces above. `canonicalUrl` via `new URL()`; delete default ports (`url.port` when `''` after URL parsing for `:443` on https / `:80` on http — note URL strips already); strip hash; strip trailing `/` unless path is `/` alone. `slugify` via `normalize('NFKD')` + diacritic strip (`/\p{M}/gu`) then `[^a-z0-9-]+` → `-`.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test test/core.test.js`
Expected: PASS (5 tests).

- [ ] **Step 5: Commit**

```bash
git add package.json src/core.js test/core.test.js
git commit -m "feat(core): slugify, canonical URL, sha256, title extraction, sidecar builder"
```

### Task 2: Store — dedupe/collision-safe writes, sidecar reads

**Files:**
- Create: `src/store.js`
- Test: `test/store.test.js`

**Interfaces:**
- Consumes: all of Task 1.
- Produces:
  - `writePin({dir, content, format, url, title, claimNote, source, now}): {pin, sidecar, sha256, deduped}` — `content: Buffer`, `url` canonicalized inside, `now: Date` default `new Date()`; absolute paths returned. Zero-byte `content` → throws `Error` with `code: 'EMPTY_CONTENT'`.
  - `listPins(dir): {pins, warnings}` — each pin `{pin, sidecar, slug, ...sidecarFields}` sorted by `captured_at` then slug; sidecars read from `*.pin.json`; malformed/orphan (sidecar without content file) → warning string, skipped.
  - `findPins(dir, url): {pins, warnings}` — as `listPins` filtered by `canonicalUrl(sidecar.url) === canonicalUrl(url)`, newest first.

- [ ] **Step 1: Write the failing test**

```js
import { writePin, listPins, findPins } from '../src/store.js';
// tmp dir per test via fs.mkdtemp(path.join(os.tmpdir(), 'evidence pin '))  // space on purpose (Review Focus 5)
test('writePin writes content+sidecar, dedupes same url+sha', async () => {
  const a = await writePin({dir, content: Buffer.from('<title>T</title>x'), format:'html', url:'https://Example.com/a/', title:'T', claimNote:'c', source:'cli', now: fixed});
  const b = await writePin({dir, content: Buffer.from('<title>T</title>x'), format:'html', url:'https://example.com/a', title:'T', claimNote:'c', source:'cli', now: later});
  assert.equal(b.deduped, true); assert.equal(b.pin, a.pin);
});
test('different content same slug same second -> timestamped sibling, then -2', ...); // Review Focus 2
test('binary content hashes byte-exact', async () => { // Review Focus 1
  const bytes = Buffer.from([0x00, 0xff, 0xfe, 0x41]);
  const r = await writePin({...content: bytes...});
  assert.deepEqual(await readFile(r.pin), bytes);
  assert.equal(r.sha256, sha256Hex(bytes));
});
test('empty content throws EMPTY_CONTENT, writes nothing', ...);
test('listPins warns+skips malformed and orphan sidecars', ...); // Review Focus 3
test('findPins returns all matches newest first, canonical match', ...);
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/store.test.js`
Expected: FAIL — `src/store.js` not found.

- [ ] **Step 3: Implement `src/store.js`**

`writePin`: compute sha; base name `_pin_${slug}` (slug from title ?? url segment — caller passes resolved `title`; store derives slug via `slugify(title) || slugify(last path segment)`); if sidecar exists for base name: parse it (malformed → treat as collision, never overwrite); same canonical url + same sha → return existing `{deduped:true}`; else candidate = base, then `_pin_${slug}-${timestampStamp(now)}`, then append `-2`, `-3`… while target exists. Write content then sidecar (pretty JSON, 2-space, trailing newline). `listPins`: readdir `*.pin.json`, parse each, check the matching content file exists (strip `.pin.json`, candidate extensions from sidecar `format`), collect warnings as strings.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test test/store.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/store.js test/store.test.js
git commit -m "feat(store): collision-safe pin writes, dedupe, sidecar reads"
```

### Task 3: Output-dir resolution (walk-up config)

**Files:**
- Modify: `src/store.js`
- Test: `test/store.test.js` (append)

**Interfaces:**
- Consumes: Task 2 file.
- Produces: `resolveOutDir({explicit, env, cwd}): string` — absolute path. Precedence: `explicit` → `env` (`$EVIDENCE_PIN_OUT` value passed in) → `evidence-pin.json` found walking up from `cwd` to filesystem root (relative `out` resolved against the config's directory) → `cwd`.

- [ ] **Step 1: Write the failing tests**

```js
test('resolveOutDir precedence: explicit > env > walked-up config > cwd', ...);
test('walk-up: config in parent dir, relative out resolves against config dir', ...); // nested tmp a/b/c, config at a
test('paths with spaces survive resolution', ...); // Review Focus 5
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/store.test.js`
Expected: FAIL — `resolveOutDir` not exported.

- [ ] **Step 3: Implement `resolveOutDir` in `src/store.js`**

Loop `path.dirname` upward from `cwd`; first `evidence-pin.json` that parses and has string `out` wins; malformed config is skipped (treated as absent), not an error.

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test`
Expected: PASS (all suites so far).

- [ ] **Step 5: Commit**

```bash
git add src/store.js test/store.test.js
git commit -m "feat(store): output-dir resolution with ancestor config walk-up"
```

### Task 4: CLI — pin / find / list

**Files:**
- Create: `src/cli.js`
- Test: `test/cli.test.js`

**Interfaces:**
- Consumes: `resolveOutDir`, `writePin`, `listPins`, `findPins` (Tasks 2–3); core helpers (Task 1).
- Produces: executable CLI. `pin` flags: `--url` (required unless `--file`/stdin with `--url` still required for identity — url is mandatory for `pin`), `--title`, `--claim`, `--slug`, `--file`, `--format`, `--out`. `find --url [--out]`. `list [--out] [--json]`. Also `package.json` `"bin": {"evidence-pin": "src/cli.js"}` with shebang `#!/usr/bin/env node`.

- [ ] **Step 1: Write the failing test**

Tests spawn `node src/cli.js` via `child_process.execFile` with a tmp pins dir:
```js
test('pin --file writes pin; stdout JSON parses with expected keys', ...);
test('pin from stdin Buffer is byte-exact', ...); // Review Focus 1: spawn.stdin.write(binary)
test('pin --url fetch fallback against local http server; stored url = final after redirect', ...); // node:http server on ephemeral port, /old -> 302 /new
test('pin with empty --file exits 2 and writes nothing', ...);
test('find hit returns JSON array newest-first; miss exits 1', ...);
test('list default lines and --json array shape', ...);
test('missing --url exits 1 with usage on stderr', ...);
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/cli.test.js`
Expected: FAIL — `src/cli.js` not found.

- [ ] **Step 3: Implement `src/cli.js`**

`parseArgs` with subcommand as first positional. Title resolution: `--title` → `extractTitle` → `null`. Format: `--format` → file extension → fetch `Content-Type` → `'html'`. Fetch: global `fetch`, `redirect: 'follow'`, 30 s `AbortSignal.timeout`, non-2xx → exit 2; stored url from `response.url`. Warnings from store → stderr. `find` miss → exit 1, stdout `[]`? No: stdout empty, message to stderr (spec: exit 1 not-found). Keep `list --json` shape from Task 2 resolutions.

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test`
Expected: PASS (all suites).

- [ ] **Step 5: Commit**

```bash
git add src/cli.js package.json test/cli.test.js
git commit -m "feat(cli): pin/find/list commands with file, stdin and fetch input"
```

### Task 5: Chrome MV3 extension popup

**Files:**
- Create: `extension/manifest.json`, `extension/popup.html`, `extension/popup.js`
- Test: none automated (spec: manual QA below); `node --check extension/popup.js` must pass.

**Interfaces:**
- Consumes: the pin contract only (filenames, sidecar fields) — no imports from `src/` (extension cannot use Node code).
- Produces: popup that displays active-tab title+URL, claim-note input, Pin button; on click captures `document.documentElement.outerHTML` via `chrome.scripting.executeScript`, slugifies (identical function body to `core.slugify`, copied verbatim), hashes via `crypto.subtle.digest('SHA-256', …)` over UTF-8, downloads `_pin_<slug>.html` and `_pin_<slug>.pin.json` via `chrome.downloads.download`. Errors (restricted pages) shown as popup text, button re-enabled.

- [ ] **Step 1: Write the placeholder/manual-QA checklist into `extension/README` steps here**

Record in the commit/PR description the spec's manual QA (below) as the acceptance test; there is no failing automated test for MV3 popup code in this stack — do not invent a jsdom harness (YAGNI, zero-dep).

- [ ] **Step 2: Implement manifest + popup**

Manifest V3, permissions `activeTab`, `scripting`, `downloads`, `action.default_popup: popup.html`. Single `slugify` function copied character-for-character from `src/core.js` (comment: keep in sync with core).

- [ ] **Step 3: Verify**

Run: `node --check extension/popup.js && node -e "JSON.parse(require('fs').readFileSync('extension/manifest.json','utf8'))"`
Expected: exit 0.
Manual QA (record outcome in README Task 6): load unpacked in Chrome → pin a normal page (both files download, sidecar correct) → pin `chrome://` page (error text, no crash) → pin same page twice (document pair-split behaviour).

- [ ] **Step 4: Commit**

```bash
git add extension/
git commit -m "feat(extension): MV3 popup one-click pin with claim note"
```

### Task 6: README, LICENSE, final verification, push

**Files:**
- Create: `README.md`, `LICENSE` (MIT, © ChrisVamva)
- Modify: none expected.

**Interfaces:**
- Consumes: Tasks 1–5 deliverables + Task 5 manual-QA outcome.
- Produces: documented, licensed, pushed v1.

- [ ] **Step 1: Write README**

Sections: what it is; install (`git clone`, `npm link` optional, or `node src/cli.js`); agent usage (`pin --file` from a browser snapshot, stdin piping, JSON stdout contract, exit codes, config walk-up example with vault-root `evidence-pin.json`); Chrome load-unpacked steps; extension limitations (Downloads folder, canonical-name-only, pair-split risk); manual QA record from Task 5; legacy `_pin_*` note.

- [ ] **Step 2: Final verification**

Run: `npm test && node --check src/cli.js && node --check src/core.js && node --check src/store.js`
Expected: all PASS, syntax OK.
Dogfood smoke: pin one real page into a scratch dir via `--file`, run `find`, confirm sidecar fields.

- [ ] **Step 3: Commit and push**

```bash
git add README.md LICENSE
git commit -m "docs: README with agent usage + extension QA record, MIT license"
git push origin main
git ls-remote origin   # HEAD must equal local HEAD
```

---

## Self-review (run by plan author, 2026-12-18)

1. **Spec coverage:** pin format → Tasks 1–2; CLI commands + precedence + JSON stdout + exit codes → Task 4; output-dir walk-up → Task 3; extension (canonical-only, manual QA, restricted-page error) → Task 5; tests section items → Tasks 1–4 tests + Task 5 manual QA; README duties → Task 6. Legacy exclusion → Global Constraints + no task touches legacy files. Publication note → out of build scope, not planned.
2. **Step scan:** every step names one action + checkable result; no TBDs. Bodies are withheld where signature+tests determine the code (skill rule).
3. **Type consistency:** `writePin`/`listPins`/`findPins`/`resolveOutDir` signatures identical across Tasks 2–4; sidecar field names match spec exactly (`captured_at`, `claim_note` snake_case on disk, camelCase in JS args — deliberate, stated in Task 1/2 interfaces).
4. **Review Focus → owning tests:** binary/stdin (T2, T4), same-second collisions (T2), orphan sidecars (T2), canonical-URL edges (T1), spaced paths (T2 helper, T3). All five pinned.
5. **Proportion:** plan ≈ 1.6× spec length, code blocks are tests/signatures only — acceptable for a 3-task-interface chain. No gaps found after fix-inline pass; spec layout refined (`store.js` split) noted in File Structure.
