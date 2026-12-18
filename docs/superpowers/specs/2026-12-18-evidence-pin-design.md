# Evidence Pin — design

Date: 2026-12-18 · Repo: `C:\Users\user\Evidence Pin` (separate repo, outside the vault)
Status: awaiting Chris approval · Origin: `Command Center/Ideas/Stuff Making` (first project)

## Intent and why

Evidence captures in this workflow are ad hoc: raw page dumps named `_pin_<slug>.html`
in the vault root (9 files, 85 KB–1.18 MB at commissioning) with **no canonical URL,
title, capture time, or content hash inside the capture set**. A reader (or an agent,
weeks later) cannot tell what a pin is evidence *of* without reopening and guessing.

Evidence Pin makes every capture self-describing and puts the same writer in the two
places captures happen: the browser (Chris, one click) and the terminal (agents,
headlessly). It is the first "Stuff Making" product: small, dogfooded daily, and its
making-of is publishable with receipts (costs, failures, session logs).

## Goals

1. One pin = content file + sidecar metadata, written identically by CLI and extension.
2. Agents can pin, find, and list captures from the terminal with no UI and no daemon.
3. Human one-click pinning from Chrome with a claim note.
4. Append-only history: a pin is never silently overwritten.
5. Zero dependencies, no build step (Node ≥ 18 built-ins only; vanilla MV3 extension).

## Non-goals

- No localhost bridge daemon or native-messaging host in v1 (deferred; see Approaches).
- No HTML→Markdown conversion, screenshots, or PDF capture.
- No JS-rendered-page fetching in the CLI (see Constraints).
- No sync, cloud, accounts, search UI, or index database. `list`/`find` read the pins dir.

## Anti-goals (what failure looks like)

- A re-pin overwrites an earlier capture → evidence history falsified. Never.
- The agent path needs a browser popup or a running server → agents can't use it. Never.
- The tool needs `npm install` of packages or a bundler to run → friction kills dogfooding.

## Constraints

- Existing convention to stay compatible with: `_pin_<slug>` prefix, `.html`/`.md`
  content, pins live in a directory the workflow already treats as evidence territory.
- Agents capture pages with their own browser/fetch tools, which render JS; a plain
  Node `fetch` does not. Therefore the CLI's primary input is a snapshot the caller
  already has (`--file` or stdin); URL fetch is a fallback for simple pages only.
- Chrome MV3 extensions cannot write to an arbitrary vault path. The extension writes
  via the downloads API with the canonical pin filename; the CLI is the direct vault
  writer. Closing this gap (File System Access picker or native messaging) is a v2
  decision, not v1 scope.

## Approaches considered

| Approach | Verdict |
|---|---|
| A. Extension-only (popup → download) | Rejected: human-only; agents — the primary daily users — cannot drive it |
| **B. Shared core + CLI + extension** | **Chosen (Chris, 2026-12-18):** agent-usable day 1, no daemon, extension reuses the core contract |
| C. Extension + localhost bridge daemon | Deferred to v2: cleanest vault writes, but daemon lifecycle/auth/port surface before usage exists to justify it |

## The build (decided)

### Repo layout

```
Evidence Pin/
  package.json          ESM, bin: evidence-pin, scripts.test = node --test
  src/core.js           slugify, pin filename, sha256, sidecar build, collision naming
  src/cli.js            pin / find / list commands (node:util parseArgs, no deps)
  extension/
    manifest.json       MV3
    popup.html          title + URL display, claim-note input, Pin button
    popup.js            capture outerHTML + metadata, download with canonical name
  test/core.test.js
  test/cli.test.js      tmp-dir fixtures
  README.md
```

### Pin format (the contract both surfaces obey)

For each capture, in the pins directory:

- `_pin_<slug>.html` or `_pin_<slug>.md` — exact content bytes, untouched.
- `_pin_<slug>.pin.json` — sidecar:
  `{url, title, captured_at (ISO), sha256 (of content bytes), claim_note, source: "cli"|"extension", format}`

Rules:

- `slug`: from `--slug`, else title, else last URL path segment; lowercase
  `[a-z0-9-]`, collapsed dashes, max 60 chars; empty → `pin`.
- Collision (filename exists): if existing sidecar has the same `url` **and** same
  `sha256`, report the existing pin (dedupe, exit 0, no rewrite). Otherwise write a
  timestamped sibling `_pin_<slug>-<YYYYMMDD-HHmmss>.<ext>` (+ matching sidecar).
  Never overwrite.
- The claim note lives only in the sidecar — content bytes are never modified.

### CLI

```
evidence-pin pin --url <url> [--title <t>] [--claim <note>] [--slug <s>]
                 [--file <snapshot.html|md>] [--format html|md] [--out <dir>]
evidence-pin find --url <url> [--out <dir>]     # exit 0 + pin path if found, 1 if not
evidence-pin list [--out <dir>] [--json]         # slug, url, captured_at, claim per pin
```

- Input precedence: `--file` → stdin (when piped) → fetch `--url`.
- Stdout: one JSON object for `pin`
  `{pin, sidecar, sha256, deduped}` — agents parse it; human logs go to stderr.
- Output dir precedence: `--out` → `$EVIDENCE_PIN_OUT` → `./evidence-pin.json`
  `{"out": …}` in cwd → current directory. *(My call: cwd default, since agents run
  inside the vault; the vault-root convention is one config line, not a hardcoded path.)*
- `find` matches on sidecar `url` (exact, then trailing-slash-normalized).

### Extension (MV3, vanilla)

Popup shows page title + URL, a claim-note field, and a Pin button. On click it takes
`document.documentElement.outerHTML`, computes slug/sha256 with the same rules as the
core (small duplicated helper — the extension cannot import Node code; parity is
covered by keeping the function trivial and identical), and downloads
`_pin_<slug>.html` via `chrome.downloads`. The sidecar is downloaded alongside as
`_pin_<slug>.pin.json`. *(My call: downloads-API save; friction vs. the vault path is
accepted in v1 and measured before any bridge work.)*

### Tests (must pass before "done")

- `slugify`: case, punctuation, unicode, empty, >60 chars.
- Sidecar shape + sha256 against a known vector.
- Collision naming: same URL+sha → deduped, no rewrite; different sha → timestamped sibling.
- CLI `pin --file <fixture>` in a tmp dir writes content+sidecar with expected JSON stdout.
- CLI `find` hit/miss; `list` reads sidecars back.

## What's left to the builder

- Exact arg-parsing details and error messages (keep exit codes: 0 ok, 1 not-found/usage, 2 IO/fetch failure).
- Extension ↔ core slugify duplication mechanics (single tiny function, copied verbatim).
- README: install (clone + `npm link` or `node src/cli.js`), Chrome "load unpacked"
  steps, agent usage examples (`--file` from a browser-tool snapshot, JSON stdout contract).

## Publication note (out of scope for this build)

The making-of story follows the Stuff Making rules: self-promotion disclosure block,
mandatory cost transparency (compute/time/money per model used), failure publishable.
Repo history (commits, test runs, session costs) is the evidence layer.
