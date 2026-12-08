{
const KEY = 'cardwallet.cards.v1';
const COLOURS = ['#1f5f4a', '#0b6e99', '#3d3a9e', '#8a2a5c', '#c0392b', '#d35400', '#b8860b', '#2d2d2d', '#5b6b3a', '#7a4b2a'];
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let cards = load();
let draft = null;          // card being added or edited
let current = null;        // card shown full screen
let scanner = null;
let lastDeleted = null;

function load() {
  try { const v = JSON.parse(localStorage.getItem(KEY) || '[]'); return Array.isArray(v) ? v : []; } catch (e) { return []; }
}
function save() {
  try { localStorage.setItem(KEY, JSON.stringify(cards)); } catch (e) { toast('Could not save on this device'); }
}
try { navigator.storage && navigator.storage.persist && navigator.storage.persist(); } catch (e) {}

function colourFor(name) {
  let h = 0; for (const c of name || 'x') h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return COLOURS[h % COLOURS.length];
}

/* ---------- drawing a code ---------- */
function drawCode(box, card, big) {
  box.innerHTML = '';
  const info = Detect.FORMATS[card.format] || Detect.FORMATS.QR_CODE;
  box.classList.toggle('twoD', !!info.twoD);
  const cv = document.createElement('canvas');
  try {
    const opts = { bcid: info.bcid, text: card.text, scale: big ? 4 : 3, backgroundcolor: 'FFFFFF', paddingwidth: 4, paddingheight: 4 };
    if (!info.twoD) { opts.height = big ? 26 : 18; opts.includetext = false; }
    if (card.format === 'PDF_417') opts.columns = 4;
    bwipjs.toCanvas(cv, opts);
    box.appendChild(cv);
  } catch (e) {
    const p = document.createElement('p'); p.className = 'err';
    p.textContent = 'This code cannot be drawn as ' + info.label + '. Try another barcode type.';
    box.appendChild(p);
  }
  const t = document.createElement('div'); t.className = 'txt';
  t.textContent = card.text.length > 90 ? card.text.slice(0, 90) + '…' : card.text;
  box.appendChild(t);
}

/* ---------- list ---------- */
function render() {
  const q = $('search').value.trim().toLowerCase();
  const list = cards
    .filter((c) => !q || (c.name + ' ' + c.text + ' ' + (c.note || '')).toLowerCase().includes(q))
    .sort((a, b) => (b.used || b.created) - (a.used || a.created));
  $('empty').classList.toggle('hidden', cards.length > 0);
  $('search').classList.toggle('hidden', cards.length < 4);
  $('stack').innerHTML = list.map((c) => `
    <button class="card" data-id="${esc(c.id)}" style="background:${esc(c.color)}">
      <div class="top"><div class="logo">${esc((c.name || '?').trim().charAt(0).toUpperCase())}</div>
      <div class="nm">${esc(c.name)}</div><div class="cat">${esc(Detect.CATEGORIES[c.category] || 'Code')}</div></div>
      <div class="num">${esc(c.category === 'wifi' ? 'Wi-Fi network' : c.text)}</div>
    </button>`).join('') || (cards.length ? '<p class="note">No cards match.</p>' : '');
}
$('stack').addEventListener('click', (e) => { const b = e.target.closest('.card'); if (b) show(b.dataset.id); });
$('search').addEventListener('input', render);

/* ---------- sheets ---------- */
function open(id) { $(id).classList.add('open'); document.body.style.overflow = 'hidden'; }
function close(id) {
  $(id).classList.remove('open'); document.body.style.overflow = '';
  if (id === 'addSheet') stopCam();
}
document.querySelectorAll('.sheet').forEach((s) => {
  s.addEventListener('click', (e) => { if (e.target === s || e.target.closest('[data-close]')) close(s.id); });
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') document.querySelectorAll('.sheet.open').forEach((s) => close(s.id));
});

/* ---------- add flow ---------- */
function startAdd() {
  draft = null;
  $('pick').classList.remove('hidden'); $('review').classList.add('hidden');
  $('addTitle').textContent = 'Add a code';
  $('photoErr').textContent = ''; $('typeIn').value = '';
  open('addSheet');
  setTab('cam');
}
$('addBtn').addEventListener('click', startAdd);

function setTab(t) {
  document.querySelectorAll('[data-tab]').forEach((b) => b.setAttribute('aria-selected', b.dataset.tab === t));
  document.querySelectorAll('[data-pane]').forEach((p) => p.classList.toggle('hidden', p.dataset.pane !== t));
  if (t === 'cam') startCam(); else stopCam();
  if (t === 'type') setTimeout(() => $('typeIn').focus(), 50);
}
document.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => setTab(b.dataset.tab)));

const SCAN_FORMATS = () => {
  const F = window.Html5QrcodeSupportedFormats || {};
  return ['QR_CODE', 'AZTEC', 'DATA_MATRIX', 'PDF_417', 'EAN_13', 'EAN_8', 'UPC_A', 'UPC_E', 'CODE_128', 'CODE_39', 'CODE_93', 'CODABAR', 'ITF']
    .map((k) => F[k]).filter((v) => v !== undefined);
};
function formatName(res) {
  const n = res && res.result && res.result.format && res.result.format.formatName;
  return n ? String(n).toUpperCase().replace(/[- ]/g, '_') : '';
}

async function startCam() {
  if (scanner || !window.Html5Qrcode) return;
  $('camNote').textContent = 'Starting the camera…';
  try {
    scanner = new Html5Qrcode('reader', { formatsToSupport: SCAN_FORMATS(), verbose: false, experimentalFeatures: { useBarCodeDetectorIfSupported: true } });
    await scanner.start({ facingMode: 'environment' },
      { fps: 12, qrbox: (w, h) => ({ width: Math.floor(w * 0.85), height: Math.floor(Math.min(h, w) * 0.6) }) },
      (text, res) => { stopCam(); review(Detect.analyse(text, formatName(res))); },
      () => {});
    $('camNote').textContent = 'Point the camera at a QR code or barcode. Hold a barcode flat and fill the box.';
  } catch (e) {
    scanner = null;
    $('camNote').textContent = 'The camera is not available here. Use Photo to snap the code instead, or allow camera access in Settings, Safari, Camera.';
  }
}
async function stopCam() {
  const s = scanner; scanner = null;
  if (s) { try { await s.stop(); s.clear(); } catch (e) {} }
}

$('photoIn').addEventListener('change', async (e) => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  $('photoErr').textContent = 'Reading the photo…';
  let tmp;
  try {
    tmp = new Html5Qrcode('reader', { formatsToSupport: SCAN_FORMATS(), verbose: false });
    const res = tmp.scanFileV2 ? await tmp.scanFileV2(f, false) : { decodedText: await tmp.scanFile(f, false) };
    $('photoErr').textContent = '';
    review(Detect.analyse(res.decodedText, formatName(res)));
  } catch (err) {
    $('photoErr').textContent = 'No code found in that photo. Try again closer up, with the code flat and in focus, or use Type it.';
  } finally { try { tmp && tmp.clear(); } catch (e) {} }
});

$('typeGo').addEventListener('click', () => {
  const v = $('typeIn').value.trim();
  if (v) review(Detect.analyse(v)); else $('typeIn').focus();
});
$('typeIn').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); $('typeGo').click(); } });

/* ---------- review / edit ---------- */
$('fCat').innerHTML = Object.entries(Detect.CATEGORIES).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('');
$('fFmt').innerHTML = Object.entries(Detect.FORMATS).map(([k, v]) => `<option value="${k}">${esc(v.label)}</option>`).join('');

function review(r, existing) {
  stopCam();
  const dup = !existing && cards.find((c) => c.text === r.text && c.format === r.format);
  draft = existing ? { ...existing } : {
    id: 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    name: r.name, text: r.text, format: r.format, category: r.category,
    color: colourFor(r.name || r.text), note: '', created: Date.now(), used: 0, uses: 0
  };
  $('addTitle').textContent = existing ? 'Edit card' : (dup ? 'Already saved as ' + dup.name : 'Check the details');
  $('fName').value = draft.name; $('fCat').value = draft.category; $('fFmt').value = draft.format;
  $('fText').value = draft.text; $('fNote').value = draft.note || '';
  $('revHint').textContent = r.hint || (r.url ? 'This code opens a web page. The card will show the QR code and a button to open the link.' : '');
  swatches();
  $('pick').classList.add('hidden'); $('review').classList.remove('hidden');
  updatePreview();
  if (!draft.name) setTimeout(() => $('fName').focus(), 80);
}
function swatches() {
  $('swatches').innerHTML = COLOURS.map((c) => `<button type="button" aria-label="Colour ${c}" aria-pressed="${c === draft.color}" data-c="${c}" style="background:${c}"></button>`).join('');
}
$('swatches').addEventListener('click', (e) => { const b = e.target.closest('[data-c]'); if (b) { draft.color = b.dataset.c; swatches(); } });

function updatePreview() {
  draft.text = $('fText').value.trim(); draft.format = $('fFmt').value;
  const problem = Detect.validate(draft.text, draft.format);
  $('revErr').textContent = problem || '';
  drawCode($('preview'), draft, false);
}
['fText', 'fFmt'].forEach((id) => $(id).addEventListener('input', updatePreview));
$('revBack').addEventListener('click', () => {
  if (cards.some((c) => c.id === draft.id)) { close('addSheet'); show(draft.id); return; }
  $('review').classList.add('hidden'); $('pick').classList.remove('hidden'); $('addTitle').textContent = 'Add a code'; setTab('cam');
});

$('review').addEventListener('submit', (e) => {
  e.preventDefault();
  updatePreview();
  const name = $('fName').value.trim();
  if (!name) { $('revErr').textContent = 'Give the card a name so you can find it.'; $('fName').focus(); return; }
  if (Detect.validate(draft.text, draft.format)) { $('fText').focus(); return; }
  Object.assign(draft, { name, category: $('fCat').value, note: $('fNote').value.trim() });
  const i = cards.findIndex((c) => c.id === draft.id);
  if (i >= 0) cards[i] = draft; else cards.push(draft);
  save(); render(); close('addSheet');
  toast(i >= 0 ? 'Card updated' : name + ' saved');
});

/* ---------- show full screen ---------- */
function show(id) {
  current = cards.find((c) => c.id === id);
  if (!current) return;
  current.used = Date.now(); current.uses = (current.uses || 0) + 1; save();
  $('showTop').style.background = current.color;
  $('showName').textContent = current.name;
  $('showCat').textContent = Detect.CATEGORIES[current.category] || 'Code';
  drawCode($('showCode'), current, true);
  const r = Detect.analyse(current.text, current.format);
  const acts = [];
  if (r.url) acts.push(`<a class="btn pri" style="display:grid;place-items:center;text-decoration:none" href="${esc(r.url)}" target="_blank" rel="noopener">Open link</a>`);
  if (r.category === 'wifi' && r.details.password) acts.push('<button class="btn pri" data-copy="pw">Copy Wi-Fi password</button>');
  acts.push('<button class="btn" data-copy="text">Copy number</button>');
  $('showActs').innerHTML = acts.join('');
  const kv = [['Barcode type', (Detect.FORMATS[current.format] || {}).label], ['Times used', current.uses],
    ['Added', new Date(current.created).toLocaleDateString()]];
  if (r.category === 'wifi') kv.unshift(['Network', r.details.ssid], ['Password', r.details.password || 'None']);
  if (current.note) kv.unshift(['Note', current.note]);
  $('showKv').innerHTML = kv.map(([k, v]) => `<div><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join('');
  render();
  open('showSheet');
}
$('showActs').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-copy]'); if (!b || !current) return;
  const r = Detect.analyse(current.text, current.format);
  const v = b.dataset.copy === 'pw' ? r.details.password : current.text;
  try { await navigator.clipboard.writeText(v); toast('Copied'); } catch (err) { toast('Copy is not allowed here'); }
});
$('editBtn').addEventListener('click', () => {
  const c = current; close('showSheet'); open('addSheet'); review(Detect.analyse(c.text, c.format), c);
});
$('delBtn').addEventListener('click', () => {
  const i = cards.findIndex((c) => c.id === current.id);
  if (i < 0) return;
  lastDeleted = { card: cards[i], i };
  cards.splice(i, 1); save(); render(); close('showSheet');
  toast(lastDeleted.card.name + ' deleted', true);
});

/* ---------- toast ---------- */
let tt;
function toast(msg, undo) {
  $('toastTxt').textContent = msg; $('toastUndo').classList.toggle('hidden', !undo);
  $('toast').classList.add('on'); clearTimeout(tt); tt = setTimeout(() => $('toast').classList.remove('on'), undo ? 6000 : 2200);
}
$('toastUndo').addEventListener('click', () => {
  if (!lastDeleted) return;
  cards.splice(lastDeleted.i, 0, lastDeleted.card); lastDeleted = null; save(); render(); $('toast').classList.remove('on');
});

/* ---------- backup ---------- */
$('menuBtn').addEventListener('click', () => { $('bkMsg').textContent = cards.length + ' cards on this phone.'; open('menuSheet'); });
const backupText = () => JSON.stringify({ app: 'cardwallet', version: 1, saved: new Date().toISOString(), cards });
$('copyBk').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText(backupText()); $('bkMsg').textContent = 'Backup copied. Paste it into Notes or an email to yourself.'; }
  catch (e) { $('bkIn').value = backupText(); $('bkMsg').textContent = 'Copy is blocked here, so the backup is in the box above. Select it and copy it.'; }
});
$('dlBk').addEventListener('click', () => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([backupText()], { type: 'application/json' }));
  a.download = 'cards-backup-' + new Date().toLocaleDateString('en-CA') + '.json';
  document.body.appendChild(a); a.click(); a.remove();
});
$('restoreBtn').addEventListener('click', () => {
  try {
    const data = JSON.parse($('bkIn').value);
    const list = Array.isArray(data) ? data : data.cards;
    let added = 0;
    for (const c of list || []) {
      if (!c || typeof c.text !== 'string' || !Detect.FORMATS[c.format]) continue;
      if (cards.some((x) => x.id === c.id || (x.text === c.text && x.format === c.format))) continue;
      cards.push({ id: String(c.id || 'c' + Date.now() + added), name: String(c.name || 'Card'), text: c.text, format: c.format,
        category: Detect.CATEGORIES[c.category] ? c.category : 'other', color: COLOURS.includes(c.color) ? c.color : colourFor(c.name),
        note: String(c.note || ''), created: +c.created || Date.now(), used: +c.used || 0, uses: +c.uses || 0 });
      added++;
    }
    save(); render(); $('bkIn').value = '';
    $('bkMsg').textContent = added + ' cards restored.';
  } catch (e) { $('bkMsg').textContent = 'That does not look like a backup from this app.'; }
});

/* ---------- samples, install, offline ---------- */
$('sampleBtn').addEventListener('click', () => {
  const now = Date.now();
  cards.push(
    { id: 's1', name: 'Corner Bakery', text: '4006381333931', format: 'EAN_13', category: 'loyalty', color: '#7a4b2a', note: 'Sample card, safe to delete', created: now, used: 0, uses: 0 },
    { id: 's2', name: 'Luna Pizza menu', text: 'https://example.com/menu', format: 'QR_CODE', category: 'menu', color: '#c0392b', note: 'Sample card, safe to delete', created: now - 1, used: 0, uses: 0 });
  save(); render();
});
if (navigator.standalone || matchMedia('(display-mode: standalone)').matches) $('installNote').classList.add('hidden');
if ('serviceWorker' in navigator && location.protocol === 'https:') {
  try { navigator.serviceWorker.register('sw.js').catch(() => {}); } catch (e) {}
}
render();
}
