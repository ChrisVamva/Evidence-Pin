# Evidence Pin

Pin web pages as evidence: the exact content you captured, plus a sidecar recording
where it came from, when, and what it claims to support. Two surface, one contract:

- **CLI for agents** (and humans) — pin, find, and list captures from the terminal.
- **Chrome extension** — one-click pin of the current page, with a claim note.

Zero dependencies. Node ≥ 18 built-ins only; the extension is vanilla MV3, no build step.

## Pin format

Every pin is two files in the pins directory:

| File | Contents |
|---|---|
| `_pin_<slug>.html` / `.md` | Exact captured bytes, never modified |
| `_pin_<slug>.pin.json` | `{url, title, captured_at, sha256, claim_note, source, format}` |

Rules: never overwrite a pin. Same canonical URL + same content hash → dedupe
(reports the existing pin). Different content → timestamped sibling
(`_pin_<slug>-20261218-130509.html`, then `-2`, `-3`, …). Canonical URL = lowercase
scheme/host, no trailing slash/fragment, query kept, `http` ≠ `https`.

Legacy `_pin_*` dumps without sidecars are ignored by `find`/`list` (v1).

## CLI usage

```bash
# install (pick one)
git clone https://github.com/ChrisVamva/Evidence-Pin.git
cd Evidence-Pin && npm link        # puts `evidence-pin` on PATH
# …or just run: node src/cli.js …

# pin a snapshot your browser tool already captured (primary agent route)
evidence-pin pin --url https://example.com/report --claim "supports claim C4" \
  --file snapshot.html --out "C:/path/to/pins"

# pin from stdin
curl -s https://example.com/page | evidence-pin pin --url https://example.com/page

# pin by fetching the URL (simple pages only — no JS rendering)
evidence-pin pin --url https://example.com/simple

# find / list
evidence-pin find --url https://example.com/report
evidence-pin list --json
```

- `pin` prints one JSON object to stdout: `{pin, sidecar, sha256, deduped}`
  (absolute paths) — agents parse this. Human messages go to stderr.
- Exit codes: `0` ok · `1` usage / not found · `2` IO or fetch failure (empty
  content writes nothing).
- Output directory, in order: `--out` → `$EVIDENCE_PIN_OUT` → `evidence-pin.json`
  (`{"out": "…"}`) found by walking up from the current directory → cwd.
  To pin into a vault root from any subfolder, put that file at the vault root:

  ```json
  { "out": "." }
  ```

## Chrome extension

1. `chrome://extensions` → enable **Developer mode** → **Load unpacked** →
   select the `extension/` folder in this repo.
2. Open a page → click the Evidence Pin icon → optional claim note → **Pin this page**.
3. Two files download to Chrome's downloads folder with canonical pin names:
   `_pin_<slug>.html` and `_pin_<slug>.pin.json`.

Known v1 limits (accepted in the design, see `docs/superpowers/specs/`):

- The extension downloads; it cannot write directly into a vault path. Move the
  pair into your pins directory (or pin via CLI for direct writes).
- The extension does not dedupe: pinning the same page twice can split the
  content/sidecar pair in Downloads (Chrome uniquifies one filename). The CLI
  path carries the never-overwrite/dedupe guarantee.
- Restricted pages (`chrome://`, the Web Store) cannot be captured; the popup
  shows an error instead.

**Manual QA status:** completed 2026-12-18 in a real Chrome profile — normal-page
pin (pair downloads, sidecar verifies), restricted `chrome://version` page (clean
error, no crash), and repeat pin of the same page (Chrome uniquified both files
with a `(1)` suffix so the pair stayed matched this time; counter alignment is
browser behaviour, not a guarantee — hence the v1 warning above). First real
captures: Mistral 5 launch page and OpenRouter 2026 universe page, copied into
the vault and read back via `evidence-pin find`.

## Development

```bash
npm test   # node --test: core helpers, store, CLI (spawned-process tests)
```

Design: [`docs/superpowers/specs/2026-12-18-evidence-pin-design.md`](docs/superpowers/specs/2026-12-18-evidence-pin-design.md) ·
Plan: [`docs/superpowers/plans/2026-12-18-evidence-pin.md`](docs/superpowers/plans/2026-12-18-evidence-pin.md)

## License

MIT — see `LICENSE`.
