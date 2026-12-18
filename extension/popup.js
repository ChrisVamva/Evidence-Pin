// Keep slugify in sync with src/core.js (identical function; extension cannot import Node code).
function slugify(input) {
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

const titleEl = document.getElementById('title');
const urlEl = document.getElementById('url');
const claimEl = document.getElementById('claim');
const pinBtn = document.getElementById('pin');
const statusEl = document.getElementById('status');
let tab = null;

function setStatus(msg, isError = false) {
  statusEl.textContent = msg;
  statusEl.className = isError ? 'error' : '';
}

async function sha256Hex(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function download(filename, content, type) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  return chrome.downloads.download({ url, filename, saveAs: false });
}

async function init() {
  const [t] = await chrome.tabs.query({ active: true, currentWindow: true });
  tab = t ?? null;
  if (!tab) { setStatus('No active tab found.', true); return; }
  titleEl.textContent = tab.title || '(untitled)';
  urlEl.textContent = tab.url || '';
  pinBtn.disabled = false;
}

pinBtn.addEventListener('click', async () => {
  if (!tab) return;
  pinBtn.disabled = true;
  setStatus('Pinning…');
  try {
    const [res] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => document.documentElement.outerHTML,
    });
    const html = res?.result;
    if (typeof html !== 'string' || !html) throw new Error('Could not capture page HTML (restricted page?).');
    const slug = slugify(tab.title || tab.url);
    const sidecar = {
      url: tab.url || '',
      title: tab.title || null,
      captured_at: new Date().toISOString(),
      sha256: await sha256Hex(html),
      claim_note: claimEl.value.trim() || null,
      source: 'extension',
      format: 'html',
    };
    await download(`_pin_${slug}.html`, html, 'text/html');
    await download(`_pin_${slug}.pin.json`, JSON.stringify(sidecar, null, 2) + '\n', 'application/json');
    setStatus(`Pinned as _pin_${slug}.html (+ sidecar) to your downloads folder.`);
  } catch (e) {
    setStatus(`Pin failed: ${e.message}`, true);
  } finally {
    pinBtn.disabled = false;
  }
});

init().catch((e) => setStatus(`Init failed: ${e.message}`, true));
