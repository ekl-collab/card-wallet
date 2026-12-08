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
let needRender = false;
// Logo size on cards made from a photo: 'small' (top-left corner) or 'big' (fills more of the card)
const LOOKKEY = 'cardwallet.logosize';
let look = 'small';
try { look = localStorage.getItem(LOOKKEY) === 'big' ? 'big' : 'small'; } catch (e) {}

/* ---------- password vault: AES-GCM, key from the passcode (PBKDF2) ---------- */
const VKEY = 'cardwallet.vault.v1';
const enc = new TextEncoder(), dec = new TextDecoder();
const b64 = (u) => btoa(String.fromCharCode(...new Uint8Array(u)));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
let vaultKey = null;
function vaultMeta() { try { return JSON.parse(localStorage.getItem(VKEY) || 'null'); } catch (e) { return null; } }
async function deriveKey(pass, salt) {
  const base = await crypto.subtle.importKey('raw', enc.encode(pass), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 310000, hash: 'SHA-256' }, base,
    { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
async function seal(key, text) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(text));
  return { iv: b64(iv), ct: b64(ct) };
}
async function unseal(key, box) {
  return dec.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(box.iv) }, key, unb64(box.ct)));
}
// Resolves with the key, asking for (or creating) the passcode if needed; null if cancelled
function getKey() {
  if (vaultKey) return Promise.resolve(vaultKey);
  if (!window.crypto || !crypto.subtle) { toast('Passwords need the app opened over https'); return Promise.resolve(null); }
  const meta = vaultMeta(), creating = !meta;
  $('passTitle').textContent = creating ? 'Choose a passcode' : 'Enter passcode';
  $('passMsg').textContent = creating
    ? 'This passcode locks your saved passwords. Use at least 6 characters. If you forget it, the saved passwords cannot be recovered.'
    : 'Enter your passcode to see or save passwords.';
  $('pass2Wrap').classList.toggle('hidden', !creating);
  $('passGo').textContent = creating ? 'Set passcode' : 'Unlock';
  $('pass1').value = ''; $('pass2').value = ''; $('passErr').textContent = '';
  open('passSheet'); setTimeout(() => $('pass1').focus(), 60);
  return new Promise((resolve) => { passResolve = resolve; passCreating = creating; });
}
let passResolve = null, passCreating = false;
$('passForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const p1 = $('pass1').value;
  try {
    if (passCreating) {
      if (p1.length < 6) { $('passErr').textContent = 'Use at least 6 characters.'; return; }
      if (p1 !== $('pass2').value) { $('passErr').textContent = 'The two passcodes do not match.'; return; }
      const salt = crypto.getRandomValues(new Uint8Array(16));
      const key = await deriveKey(p1, salt);
      localStorage.setItem(VKEY, JSON.stringify({ salt: b64(salt), check: await seal(key, 'cardwallet') }));
      vaultKey = key;
    } else {
      $('passErr').textContent = 'Checking…';
      const meta = vaultMeta();
      const key = await deriveKey(p1, unb64(meta.salt));
      try { if (await unseal(key, meta.check) !== 'cardwallet') throw 0; } catch (x) { $('passErr').textContent = 'Wrong passcode.'; return; }
      vaultKey = key;
    }
  } catch (err) { $('passErr').textContent = 'Could not set up the passcode on this device.'; return; }
  const r = passResolve; passResolve = null; closeSheet('passSheet'); r && r(vaultKey);
});
// Lock again whenever the app goes to the background
document.addEventListener('visibilitychange', () => { if (document.hidden) { vaultKey = null; hidePw(); } });
function hidePw() { const v = document.querySelector('#showKv [data-pwval]'); if (v) v.textContent = '••••••••'; }
function normSite(u) {
  u = (u || '').trim(); if (!u) return '';
  if (!/^[a-z]+:/i.test(u)) u = 'https://' + u;
  try { const x = new URL(u); return /^https?:$/.test(x.protocol) ? x.href : ''; } catch (e) { return ''; }
}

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

/* ---------- logos and card faces ---------- */
function hostOf(u) { try { return new URL(u).hostname.replace(/^www\./, ''); } catch (e) { return ''; } }
// Which website to take the logo from: the card's website, a web link in the code, or a guess from the name
function logoDomains(c) {
  if (c.logoOff) return [];
  const fromUrl = hostOf(c.site) || (/^https?:/i.test(c.text) ? hostOf(c.text) : '');
  if (fromUrl) return [fromUrl];
  const slug = (c.name || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]/g, '');
  if (slug.length < 3) return [];
  // Guess: the shop's .com site, then the local country's site (e.g. .lv on a Latvian phone)
  return [slug + '.' + localTld(), slug + '.com'].filter((d, i, a) => a.indexOf(d) === i && !/\.$/.test(d));
}
// Country web ending for this phone, from its time zone (more reliable than language), e.g. Riga -> lv
function localTld() {
  let tz = ''; try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) {}
  const z = { Riga: 'lv', Tallinn: 'ee', Vilnius: 'lt', Helsinki: 'fi', Stockholm: 'se', Oslo: 'no', Copenhagen: 'dk', Berlin: 'de', Warsaw: 'pl',
    London: 'co.uk', Dublin: 'ie', Paris: 'fr', Madrid: 'es', Rome: 'it', Amsterdam: 'nl', Brussels: 'be', Vienna: 'at', Prague: 'cz', Zurich: 'ch', Lisbon: 'pt' }[tz.split('/')[1]];
  if (z) return z;
  const cc = ((navigator.language || '').split('-')[1] || '').toLowerCase();
  return /^[a-z]{2}$/.test(cc) && cc !== 'us' ? (cc === 'gb' ? 'co.uk' : cc) : 'com';
}
function logoSrcs(ds) {
  return ds.map((d) => 'https://www.google.com/s2/favicons?domain=' + encodeURIComponent(d) + '&sz=256')
    .concat(ds.length ? ['https://icons.duckduckgo.com/ip3/' + encodeURIComponent(ds[0]) + '.ico'] : []);
}
// Try each logo source in turn; tiny or missing images fall back to the shop's first letter
function wireLogos(root) {
  root.querySelectorAll('img[data-srcs]').forEach((img) => {
    const srcs = JSON.parse(img.dataset.srcs); let i = 0;
    const next = () => { if (i < srcs.length) img.src = srcs[i++]; else img.replaceWith(document.createTextNode(img.alt)); };
    img.onerror = next;
    img.onload = () => { if (img.naturalWidth && img.naturalWidth < 32) next(); };
    img.removeAttribute('data-srcs'); next();
  });
}
function lastDigits(c) {
  if (c.category === 'wifi') return 'Wi-Fi';
  if (/^https?:/i.test(c.text)) return hostOf(c.text);
  const t = c.text.replace(/\s/g, '');
  return t.length > 8 ? '•••• ' + t.slice(-4) : t;
}
const okColour = (c) => /^#[0-9a-f]{6}$/i.test(c || '');
// Touch up photos added before the automatic touch-up existed, once
const enhBusy = new Set();
function queueEnhance(c) {
  if (!window.CardPhoto || !CardPhoto.enhancePhoto || enhBusy.has(c.photo)) return;
  const src = c.photo; enhBusy.add(src);
  CardPhoto.enhancePhoto(src).then((out) => {
    for (const x of [...cards, draft].filter(Boolean)) if (x.photo === src) { x.photo = out.photo; x.photoBg = out.bg; x.photoEnh = 1; }
    save(); render(); if (draft && draft.photo === out.photo) updateFace();
  }).catch(() => {}).finally(() => enhBusy.delete(src));
}
// Photos saved earlier: cut the card out of the table or bedsheet again with the newer edge finder,
// then draw the chosen look (flat by default). Runs once per card.
const refBusy = new Set();
const lookFor = (c) => c.photoLook || (c.touchUp === false ? 'original' : 'flat');
function queueRefine(c) {
  if (!window.CardPhoto || !CardPhoto.refine || refBusy.has(c.photo)) return;
  const key = c.photo, src = c.photoRaw || c.photo, which = lookFor(c); refBusy.add(key);
  CardPhoto.refine(src, which).then((out) => {
    for (const x of [...cards, draft].filter(Boolean)) if (x.photo === key) {
      Object.assign(x, { refined: 2, photoRaw: out.raw, photo: out.photo, photoLook: which, photoBg: x.photoBg || out.bg });
      delete x.touchUp;
    }
    save(); render(); if (draft && draft.refined === 2) { showCropper(); updateFace(); }
  }).catch(() => { for (const x of [...cards, draft].filter(Boolean)) if (x.photo === key) x.refined = 2; save(); }).finally(() => refBusy.delete(key));
}
// Make the vertical and horizontal versions of a photo logo once, then redraw
const orientBusy = new Set();
function queueOrient(c) {
  if (!window.CardPhoto || orientBusy.has(c.logoImg)) return;
  const src = c.logoImg; orientBusy.add(src);
  CardPhoto.orientations(src).then((o) => {
    for (const x of [...cards, draft].filter(Boolean)) if (x.logoImg === src) { x.logoV = o.v; x.logoH = o.h; }
    save(); render(); if (draft && draft.logoImg === src) updateFace();
  }).catch(() => {}).finally(() => orientBusy.delete(src));
}
function faceHTML(c, tag) {
  const letter = esc((c.name || '?').trim().charAt(0).toUpperCase());
  const okImg = (u, t) => typeof u === 'string' && new RegExp('^data:image/(' + t + ');base64,').test(u);
  const photo = okImg(c.photo, 'jpeg|png|webp') && c.photoFace !== false;
  const cut = okImg(c.logoImg, 'png') && !photo;
  let top;
  if (photo) {
    // The photo already shows the real logo: no square, no name on top
    top = '';
    if ((c.refined || 0) < 2) queueRefine(c);
  } else if (cut) {
    // Logo cut from the photo of the real card, sitting straight on the card colour like the original
    const src = look === 'small' ? (okImg(c.logoV, 'png') ? c.logoV : c.logoImg) : (okImg(c.logoH, 'png') ? c.logoH : c.logoImg);
    if (!c.logoV || !c.logoH) queueOrient(c);
    top = `<div class="top logo-${look}"><img class="cutlogo" src="${src}" alt="${esc(c.name)}"></div>`;
  } else {
    const srcs = logoSrcs(logoDomains(c));
    const logo = srcs.length ? `<img alt="${letter}" data-srcs='${esc(JSON.stringify(srcs))}' referrerpolicy="no-referrer" decoding="async">` : letter;
    top = `<div class="top"><div class="lg">${logo}</div><div class="nm">${esc(c.name || 'New card')}</div></div>`;
  }
  const style = `--c:${okColour(c.color) ? c.color : '#2d2d2d'}` + (okColour(c.ink) ? `;--ink:${c.ink}` : '') + (photo ? `;--img:url('${c.photo}')` : '');
  return `<${tag || 'div'} class="face${photo ? ' photo' : ''}${cut ? ' cut' : ''}" style="${style}"${tag === 'button' ? ` data-id="${esc(c.id)}" aria-label="${esc(c.name)}"` : ''}>
    ${c.fav ? '<span class="fav">Opens first</span>' : ''}
    ${top}
    <div class="bot${photo ? ' pill' : ''}"><div><div class="cat">${cut || photo ? esc(c.name) : esc(Detect.CATEGORIES[c.category] || 'Code')}</div></div>
    <div class="num">${esc(lastDigits(c))}</div></div></${tag || 'div'}>`;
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
  $('stack').innerHTML = list.length
    ? `<div class="stage">${list.map((c, i) => `<div class="slot" style="z-index:${i + 1}">${faceHTML(c, 'button')}<span class="shade"></span></div>`).join('')}</div><div class="runway"></div>`
    : (cards.length ? '<p class="note">No cards match.</p>' : '');
  wireLogos($('stack'));
  layoutWave();
}
$('stack').addEventListener('click', (e) => {
  if (!$('stack').classList.contains('grid')) return;          // the wave handles its own taps
  const b = e.target.closest('.face'); if (b) show(b.dataset.id);
});
$('search').addEventListener('input', render);

/* ---------- wave browsing with its own touch physics ----------
   The cards live on a fixed stage. Your finger moves a "focus" through the list: the card at the
   focus opens fully, its neighbours half open, the rest rest in a pile above and a looser pile below.
   Letting go keeps the momentum, then springs onto the nearest card. Pulling past either end is
   elastic: at the top it fans every card out so you can see them all, then springs back.
   Tap a card to bring it forward; tap the front card to open it. Only transforms move, so it stays smooth. */
const STEP = 110;                        // finger travel (px) per card
const W8 = { k: 210, c: 27 };           // spring stiffness and damping
let wave = null, raf = 0;
function layoutWave() {
  const st = $('stack'), stage = st.querySelector('.stage');
  const grid = st.classList.contains('grid');
  if (!stage || grid) {
    wave = null; cancelAnimationFrame(raf);
    if (stage) { stage.style.height = ''; stage.querySelectorAll('.slot').forEach((sl) => { sl.style.transform = ''; sl.style.visibility = ''; sl.style.setProperty('--sh', 0); }); }
    return;
  }
  const slots = [...stage.children], n = slots.length;
  const top = stage.getBoundingClientRect().top + scrollY;
  stage.style.height = Math.max(320, innerHeight - top - 120) + 'px';
  const keep = wave && wave.n === n ? wave.p : 0;
  wave = { slots, n, p: Math.min(keep, n - 1), v: 0, target: null, cardH: slots[0].offsetHeight, stageH: stage.offsetHeight };
  draw();
}
function draw() {
  if (!wave) return;
  const { slots, n, p, cardH, stageH } = wave;
  const OPEN = cardH + 14, TOP = 10, W = 0.5;
  const over = p < 0 ? -p : 0;                                  // pulled past the top: fan out
  const BELOW = Math.round(cardH * 0.3 * (1 + over * 1.6));
  const f = Math.min(n - 1, Math.max(0, p));
  const gap = (d) => { const base = d < 0 ? (d > -6 ? TOP : 0) : BELOW; return base + (OPEN - base) * Math.exp(-(d * d) / W); };
  const raw = [0];
  for (let j = 0; j < n - 1; j++) raw.push(raw[j] + gap(j - f));
  const k = Math.floor(f), t = f - k, yF = raw[k] + t * ((raw[k + 1] ?? raw[k]) - raw[k]);
  // past the ends the whole stack follows the finger elastically
  const elastic = p < 0 ? -p * STEP * 0.9 : p > n - 1 ? -(p - (n - 1)) * STEP * 0.9 : 0;
  const shift = Math.min(f, 5) * TOP - yF + elastic;
  for (let i = 0; i < n; i++) {
    const depth = Math.max(0, Math.min(5, f - i));
    const pileY = Math.max(0, Math.min(f, 5) - (f - i)) * TOP;
    const y = Math.max(pileY + Math.min(0, elastic), raw[i] + shift);
    const sl = slots[i];
    sl.style.transform = `translate3d(0,${y.toFixed(1)}px,0) scale(${(1 - depth * 0.025).toFixed(4)})`;
    sl.style.setProperty('--sh', (depth * 0.07).toFixed(3));
    sl.style.visibility = y > stageH + 140 ? 'hidden' : '';
  }
}
function settleTo(idx, v0) {
  if (!wave) return;
  wave.target = Math.max(0, Math.min(wave.n - 1, idx)); wave.v = v0 || 0;
  // Coming back from past an end, or flung into one: a softer, slower spring with a gentle settle
  const atEnd = wave.target === 0 || wave.target === wave.n - 1;
  const soft = wave.p < 0 || wave.p > wave.n - 1 || (atEnd && Math.abs(wave.v) > 3);
  const K = soft ? 75 : W8.k, C = soft ? 15 : W8.c;
  let last = performance.now();
  cancelAnimationFrame(raf);
  const step = (now) => {
    if (!wave) return;
    const dt = Math.min(0.032, Math.max(0.001, (now - last) / 1000)); last = now;
    const a = K * (wave.target - wave.p) - C * wave.v;
    wave.v += a * dt; wave.p += wave.v * dt;
    draw();
    if (Math.abs(wave.target - wave.p) < 0.001 && Math.abs(wave.v) < 0.01) { wave.p = wave.target; wave.v = 0; draw(); return; }
    raf = requestAnimationFrame(step);
  };
  raf = requestAnimationFrame(step);
}
{
  let drag = null;
  const stageEl = () => $('stack').querySelector('.stage');
  $('stack').addEventListener('pointerdown', (e) => {
    if (!wave || !e.target.closest('.stage')) return;
    cancelAnimationFrame(raf);
    drag = { y0: e.clientY, p0: wave.p, hist: [[performance.now(), wave.p]], id: e.pointerId, moved: false, target: e.target };
  });
  addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id || !wave) return;
    const dy = e.clientY - drag.y0;
    if (!drag.moved && Math.abs(dy) > 6) { drag.moved = true; try { stageEl().setPointerCapture(e.pointerId); } catch (x) {} }
    if (!drag.moved) return;
    let p = drag.p0 - dy / STEP;
    // resistance past the ends
    if (p < 0) p = -(1 - 1 / (1 - p * 0.6)) * 2.2;
    else if (p > wave.n - 1) { const o = p - (wave.n - 1); p = wave.n - 1 + (1 - 1 / (1 + o * 0.6)) * 2.2; }
    wave.p = p; draw();
    drag.hist.push([performance.now(), p]); if (drag.hist.length > 6) drag.hist.shift();
  });
  const up = (e) => {
    if (!drag || e.pointerId !== drag.id || !wave) return;
    const g = drag; drag = null;
    if (!g.moved) {
      // a tap: bring that card forward, or open it if it is already in front
      const face = g.target.closest && g.target.closest('.face');
      if (!face) return settleTo(Math.round(wave.p));
      const i = wave.slots.indexOf(face.parentElement);
      if (i === Math.round(Math.max(0, Math.min(wave.n - 1, wave.p)))) show(face.dataset.id); else settleTo(i);
      return;
    }
    const [t0, p0] = g.hist[0], [t1, p1] = g.hist[g.hist.length - 1];
    const v = t1 > t0 ? (p1 - p0) / ((t1 - t0) / 1000) : 0;     // cards per second
    const vv = Math.max(-14, Math.min(14, v));
    settleTo(Math.round(wave.p + vv * 0.16), vv);
  };
  addEventListener('pointerup', up);
  addEventListener('pointercancel', (e) => { if (drag && e.pointerId === drag.id) { drag = null; if (wave) settleTo(Math.round(wave.p)); } });
  // mouse wheel / trackpad
  let wheelT;
  $('stack').addEventListener('wheel', (e) => {
    if (!wave) return; e.preventDefault(); cancelAnimationFrame(raf);
    wave.p = Math.max(-0.6, Math.min(wave.n - 0.4, wave.p + e.deltaY / STEP)); draw();
    clearTimeout(wheelT); wheelT = setTimeout(() => settleTo(Math.round(wave.p)), 140);
  }, { passive: false });
  $('stack').addEventListener('keydown', (e) => {
    if (!wave) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); settleTo(Math.round(wave.p) + 1); }
    if (e.key === 'ArrowUp') { e.preventDefault(); settleTo(Math.round(wave.p) - 1); }
  });
}
addEventListener('resize', () => requestAnimationFrame(layoutWave));
const VIEWKEY = 'cardwallet.view';
function setView(grid) {
  $('stack').classList.toggle('grid', grid);
  $('viewBtn').setAttribute('aria-label', grid ? 'Show cards as a stack' : 'Show cards as a grid');
  $('viewBtn').innerHTML = grid
    ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="4" y="4" width="16" height="6" rx="1.5"/><rect x="4" y="9" width="16" height="6" rx="1.5"/><rect x="4" y="14" width="16" height="6" rx="1.5"/></svg>'
    : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><rect x="13" y="13" width="7" height="7" rx="1.5"/></svg>';
  try { localStorage.setItem(VIEWKEY, grid ? 'grid' : 'stack'); } catch (e) {}
  requestAnimationFrame(layoutWave);
}
$('viewBtn').addEventListener('click', () => setView(!$('stack').classList.contains('grid')));
try { if (localStorage.getItem(VIEWKEY) === 'grid') setView(true); } catch (e) {}

/* ---------- sheets ---------- */
function open(id) { $(id).classList.add('open'); document.body.style.overflow = 'hidden'; }
function closeSheet(id) {
  $(id).classList.remove('open');
  if (!document.querySelector('.sheet.open')) document.body.style.overflow = '';
  if (id === 'addSheet') stopCam();
  if (id === 'camSheet') stopCardCam();
  if (id === 'showSheet' && location.hash) history.replaceState(null, '', location.pathname + location.search);
  if (id === 'showSheet' && needRender) { needRender = false; render(); }
}
function close(id) {
  closeSheet(id);
  if (id === 'passSheet' && passResolve) { const r = passResolve; passResolve = null; r(null); }
}
document.querySelectorAll('.sheet').forEach((s) => {
  s.addEventListener('click', (e) => { if (e.target === s || e.target.closest('[data-close]')) close(s.id); });
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') document.querySelectorAll('.sheet.open').forEach((s) => close(s.id));
});

/* ---------- add flow ---------- */
function startAdd() {
  draft = null; pendingPhoto = null;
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
    applyCardPhoto(f);
  } catch (err) {
    pendingPhoto = f;
    $('photoErr').innerHTML = 'No code found in that photo. If it is the front of your card, you can still use it for the look: <button type="button" class="btn" id="usePhotoType" style="margin-top:8px;width:100%">Use this photo and type the number</button>';
  } finally { try { tmp && tmp.clear(); } catch (e) {} }
});
let pendingPhoto = null;
$('photoErr').addEventListener('click', (e) => { if (e.target.id === 'usePhotoType') { $('photoErr').textContent = ''; setTab('type'); } });

$('typeGo').addEventListener('click', () => {
  const v = $('typeIn').value.trim();
  if (!v) { $('typeIn').focus(); return; }
  review(Detect.analyse(v));
  if (pendingPhoto) { applyCardPhoto(pendingPhoto); pendingPhoto = null; }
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
  $('fSite').value = draft.site || (r.url && r.category !== 'menu' ? r.url : '');
  $('fLogin').value = draft.login || ''; $('fPw').value = '';
  $('fPw').placeholder = draft.pw ? 'Saved. Type a new one to change it' : 'Locked with your passcode';
  $('fFav').checked = !!draft.fav;
  $('revHint').textContent = r.hint || (r.url ? 'This code opens a web page. The card will show the QR code and a button to open the link.' : '');
  swatches(); $('photoState').textContent = '';
  $('pick').classList.add('hidden'); $('review').classList.remove('hidden');
  updatePreview(); showCropper();
  if (!draft.name) setTimeout(() => $('fName').focus(), 80);
}
function swatches() {
  const list = COLOURS.includes(draft.color) || !okColour(draft.color) ? COLOURS : [draft.color, ...COLOURS];
  $('swatches').innerHTML = list.map((c) => `<button type="button" aria-label="Colour ${c}" aria-pressed="${c === draft.color}" data-c="${c}" style="background:${c}"></button>`).join('');
}
$('swatches').addEventListener('click', (e) => { const b = e.target.closest('[data-c]'); if (b) { draft.color = b.dataset.c; if (draft.color !== draft.photoBg) delete draft.ink; swatches(); updateFace(); } });

function updatePreview() {
  draft.text = $('fText').value.trim(); draft.format = $('fFmt').value;
  const problem = Detect.validate(draft.text, draft.format);
  $('revErr').textContent = problem || '';
  drawCode($('preview'), draft, false);
  updateFace();
}
function updateFace() {
  if (!draft) return;
  const tmp = { ...draft, name: $('fName').value.trim() || draft.name, category: $('fCat').value, site: normSite($('fSite').value) || draft.site, fav: $('fFav').checked };
  $('prevFace').innerHTML = faceHTML(tmp); wireLogos($('prevFace'));
  $('facePhotoDel').classList.toggle('hidden', !draft.photo);
  $('facePhotoLbl').firstChild.textContent = draft.photo ? 'Retake photo' : 'Photograph your card';
}
let faceT;
['fName', 'fSite', 'fCat', 'fFav'].forEach((id) => $(id).addEventListener('input', () => { clearTimeout(faceT); faceT = setTimeout(updateFace, 350); }));
$('fFav').addEventListener('change', updateFace);
// Photo of the real card: take its colours, cut out its logo, keep a small copy on the phone
async function applyCardPhoto(file, framed) {
  if (!draft || !window.CardPhoto) return;
  const d = draft, url = typeof file === 'string' ? file : URL.createObjectURL(file);
  $('photoState').textContent = 'Reading your card…';
  try {
    const a = await CardPhoto.analyse(url, framed);
    if (draft !== d) return;
    if (!d.photo) d.colorBefore = d.color;
    Object.assign(d, { photo: a.photo, photoBg: a.color, color: a.color, ink: a.ink, logoRect: a.rect, logoImg: a.logo, logoV: '', logoH: '', photoFace: false, photoEnh: 1, photoRaw: a.raw, photoLook: 'flat', refined: 2 });
    $('photoState').textContent = 'Done. Check the logo below.';
  } catch (e) { $('photoState').textContent = 'Could not read that photo.'; }
  finally { if (url.startsWith('blob:')) URL.revokeObjectURL(url); }
  swatches(); updateFace(); showCropper();
}
$('facePhoto').addEventListener('change', (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) { close('camSheet'); applyCardPhoto(f); } });

/* ---------- card camera with a card-shaped frame ---------- */
let camStream = null;
$('facePhotoLbl').addEventListener('click', async () => {
  open('camSheet');
  $('camMsg').textContent = 'Lay the card flat in good light and avoid glare.';
  $('shutter').disabled = true;
  try {
    camStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1440 } }, audio: false });
    $('camVideo').srcObject = camStream; await $('camVideo').play();
    $('shutter').disabled = false;
  } catch (e) {
    $('camMsg').textContent = 'The camera is not available here. Use Choose a photo instead, or allow camera access in Settings, Safari, Camera.';
  }
});
function stopCardCam() { if (camStream) { camStream.getTracks().forEach((t) => t.stop()); camStream = null; } $('camVideo').srcObject = null; }
$('shutter').addEventListener('click', () => {
  const v = $('camVideo'), view = $('camView').getBoundingClientRect(), fr = document.querySelector('.camframe').getBoundingClientRect();
  if (!v.videoWidth) return;
  // Map the on-screen frame back to video pixels (the video fills its box, cropped)
  const sc = Math.max(view.width / v.videoWidth, view.height / v.videoHeight);
  const ox = (view.width - v.videoWidth * sc) / 2, oy = (view.height - v.videoHeight * sc) / 2;
  const sx = (fr.left - view.left - ox) / sc, sy = (fr.top - view.top - oy) / sc, sw = fr.width / sc, sh = fr.height / sc;
  const cv = document.createElement('canvas'); cv.width = 1100; cv.height = Math.round(1100 / 1.586);
  cv.getContext('2d').drawImage(v, sx, sy, sw, sh, 0, 0, cv.width, cv.height);
  close('camSheet');
  applyCardPhoto(cv.toDataURL('image/jpeg', 0.9), true);
});
$('facePhotoDel').addEventListener('click', () => {
  ['photo', 'photoBg', 'ink', 'logoRect', 'logoImg', 'logoV', 'logoH', 'photoFace', 'photoEnh', 'photoRaw', 'touchUp', 'refined', 'photoLook'].forEach((k) => delete draft[k]);
  if (draft.colorBefore) draft.color = draft.colorBefore; delete draft.colorBefore;
  $('photoState').textContent = ''; swatches(); updateFace(); showCropper();
});
$('fPhotoFace').addEventListener('change', () => { draft.photoFace = $('fPhotoFace').checked; showCropper(); updateFace(); });
document.querySelectorAll('[data-plook]').forEach((b) => b.addEventListener('click', async () => {
  if (!draft || !draft.photoRaw || !window.CardPhoto) return;
  const d = draft, v = b.dataset.plook;
  d.photoLook = v; markLook();
  $('plookNote').textContent = 'Drawing…';
  try { const ph = await CardPhoto.lookOf(d.photoRaw, v); if (draft === d && d.photoLook === v) { d.photo = ph; delete d.touchUp; } } catch (e) {}
  $('plookNote').textContent = 'Flat redraws the card in clean, even colours, like a printed version. Clean is your photo tidied up. All are cut out of the background and straightened.';
  if (draft === d) { updateFace(); showCropper(); }
}));
function markLook() { const v = draft ? lookFor(draft) : 'flat'; document.querySelectorAll('[data-plook]').forEach((x) => x.setAttribute('aria-selected', String(x.dataset.plook === v))); }

// Logo box: drag to move, drag the corner to resize, then the logo is cut again
function showCropper() {
  const has = !!(draft && draft.photo && draft.photoBg);
  $('cropArea').classList.toggle('hidden', !has);
  $('fPhotoFaceRow').classList.toggle('hidden', !(draft && draft.photo));
  $('fPhotoFace').checked = !!(draft && draft.photo && draft.photoFace !== false);
  const canTouch = !!(draft && draft.photoRaw);
  $('fTouchRow').classList.toggle('hidden', !(draft && draft.photo && draft.photoFace !== false && canTouch));
  markLook();
  if (!has) return;
  $('cropImg').src = draft.photo;
  placeBox();
}
function placeBox() {
  const r = draft.logoRect || { x: 0.06, y: 0.08, w: 0.45, h: 0.3 }, b = $('cropBox');
  b.style.left = r.x * 100 + '%'; b.style.top = r.y * 100 + '%'; b.style.width = r.w * 100 + '%'; b.style.height = r.h * 100 + '%';
}
{
  let drag = null;
  const DEF = { x: 0.06, y: 0.08, w: 0.45, h: 0.3 }, MIN = 0.06;
  const recutNow = async () => {
    const d = draft;
    try { d.logoImg = await CardPhoto.recut(d.photo, d.photoBg, d.logoRect); d.logoV = d.logoH = ''; } catch (e) {}
    if (draft === d) updateFace();
  };
  $('cropWrap').addEventListener('pointerdown', (e) => {
    if (!draft || !draft.photo) return;
    e.preventDefault();
    const h = e.target.closest('.hd'), inBox = e.target.closest('#cropBox');
    $('cropWrap').setPointerCapture(e.pointerId);
    drag = { mode: h ? h.dataset.h : inBox ? 'move' : 'tap', x: e.clientX, y: e.clientY, moved: false, r: { ...(draft.logoRect || DEF) } };
  });
  $('cropWrap').addEventListener('pointermove', (e) => {
    if (!drag) return;
    const box = $('cropWrap').getBoundingClientRect(), dx = (e.clientX - drag.x) / box.width, dy = (e.clientY - drag.y) / box.height;
    if (Math.abs(dx) + Math.abs(dy) > 0.01) drag.moved = true;
    if (drag.mode === 'tap') return;
    const o = drag.r; let x0 = o.x, y0 = o.y, x1 = o.x + o.w, y1 = o.y + o.h;
    if (drag.mode === 'move') { const w = o.w, h = o.h; x0 = Math.min(1 - w, Math.max(0, o.x + dx)); y0 = Math.min(1 - h, Math.max(0, o.y + dy)); x1 = x0 + w; y1 = y0 + h; }
    else {
      if (drag.mode.includes('w')) x0 = Math.min(x1 - MIN, Math.max(0, o.x + dx));
      if (drag.mode.includes('e')) x1 = Math.max(x0 + MIN, Math.min(1, o.x + o.w + dx));
      if (drag.mode.includes('n')) y0 = Math.min(y1 - MIN, Math.max(0, o.y + dy));
      if (drag.mode.includes('s')) y1 = Math.max(y0 + MIN, Math.min(1, o.y + o.h + dy));
    }
    draft.logoRect = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }; placeBox();
  });
  const end = async (e) => {
    if (!drag) return; const g = drag; drag = null;
    if (g.mode === 'tap' || (g.mode === 'move' && !g.moved)) {
      // A tap picks the logo shape under the finger
      const box = $('cropWrap').getBoundingClientRect(), d = draft;
      try { d.logoRect = await CardPhoto.logoAt(d.photo, d.photoBg, (e.clientX - box.left) / box.width, (e.clientY - box.top) / box.height); } catch (x) { return; }
      if (draft !== d) return; placeBox();
    }
    recutNow();
  };
  $('cropWrap').addEventListener('pointerup', end);
  $('cropWrap').addEventListener('pointercancel', () => { drag = null; });
  $('autoLogo').addEventListener('click', async () => {
    const d = draft; try { d.logoRect = await CardPhoto.autoLogo(d.photo, d.photoBg); } catch (e) { return; }
    if (draft === d) { placeBox(); recutNow(); }
  });
  $('noLogo').addEventListener('click', () => { delete draft.logoImg; delete draft.logoV; delete draft.logoH; updateFace(); toast('The card will show its name and the website logo'); });
}
['fText', 'fFmt'].forEach((id) => $(id).addEventListener('input', updatePreview));
$('revBack').addEventListener('click', () => {
  if (cards.some((c) => c.id === draft.id)) { close('addSheet'); show(draft.id); return; }
  $('review').classList.add('hidden'); $('pick').classList.remove('hidden'); $('addTitle').textContent = 'Add a code'; setTab('cam');
});

$('review').addEventListener('submit', async (e) => {
  e.preventDefault();
  updatePreview();
  const name = $('fName').value.trim();
  if (!name) { $('revErr').textContent = 'Give the card a name so you can find it.'; $('fName').focus(); return; }
  if (Detect.validate(draft.text, draft.format)) { $('fText').focus(); return; }
  const siteIn = $('fSite').value.trim(), site = normSite(siteIn);
  if (siteIn && !site) { $('revErr').textContent = 'The website address does not look right.'; $('fSite').focus(); return; }
  const pw = $('fPw').value;
  if (pw) {
    const key = await getKey();
    if (!key) { $('revErr').textContent = 'The password was not saved. Set or enter your passcode to save it.'; return; }
    draft.pw = await seal(key, pw); $('fPw').value = '';
  }
  delete draft.colorBefore;
  Object.assign(draft, { name, category: $('fCat').value, note: $('fNote').value.trim(), site, login: $('fLogin').value.trim(), fav: $('fFav').checked });
  if (draft.fav) cards.forEach((c) => { if (c.id !== draft.id) c.fav = false; });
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
  $('showName').textContent = current.name;
  $('showFace').innerHTML = faceHTML(current); wireLogos($('showFace'));
  drawCode($('showCode'), current, true);
  const r = Detect.analyse(current.text, current.format);
  const acts = [];
  if (current.site && current.site !== r.url) acts.push(`<a class="btn pri" style="display:grid;place-items:center;text-decoration:none" href="${esc(current.site)}" target="_blank" rel="noopener">Open website</a>`);
  if (r.url) acts.push(`<a class="btn pri" style="display:grid;place-items:center;text-decoration:none" href="${esc(r.url)}" target="_blank" rel="noopener">Open link</a>`);
  if (r.category === 'wifi' && r.details.password) acts.push('<button class="btn pri" data-copy="pw">Copy Wi-Fi password</button>');
  acts.push('<button class="btn" data-copy="text">Copy number</button>');
  $('showActs').innerHTML = acts.join('');
  const more = [['Barcode type', (Detect.FORMATS[current.format] || {}).label], ['Times used', current.uses],
    ['Added', new Date(current.created).toLocaleDateString()]];
  const kv = [];
  if (r.category === 'wifi') kv.unshift(['Network', r.details.ssid], ['Password', r.details.password || 'None']);
  if (current.note) kv.unshift(['Note', current.note]);
  const acct = [];
  if (current.login) acct.push(`<div><span>Login</span><span class="val">${esc(current.login)}<button data-copy="login">Copy</button></span></div>`);
  if (current.pw) acct.push(`<div><span>Password</span><span class="val"><span data-pwval>••••••••</span><button data-pw="show">Show</button><button data-pw="copy">Copy</button></span></div>`);
  const row = ([k, v]) => `<div><span>${esc(k)}</span><b>${esc(v)}</b></div>`;
  const top = acct.join('') + kv.map(row).join('');
  $('showKv').innerHTML = top;
  $('showKv').classList.toggle('hidden', !top);
  $('showMore').innerHTML = `<summary>More details</summary><div class="kv">${more.map(row).join('')}</div>`;
  $('showMore').open = false;
  history.replaceState(null, '', '#' + current.id);
  needRender = true;
  open('showSheet');
}
$('showActs').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-copy]'); if (!b || !current) return;
  const r = Detect.analyse(current.text, current.format);
  const v = b.dataset.copy === 'pw' ? r.details.password : b.dataset.copy === 'login' ? current.login : current.text;
  try { await navigator.clipboard.writeText(v); toast('Copied'); } catch (err) { toast('Copy is not allowed here'); }
});
$('showKv').addEventListener('click', async (e) => {
  const b = e.target.closest('button'); if (!b || !current) return;
  if (b.dataset.copy === 'login') { try { await navigator.clipboard.writeText(current.login); toast('Login copied'); } catch (x) { toast('Copy is not allowed here'); } return; }
  if (!b.dataset.pw || !current.pw) return;
  const card = current;
  const key = await getKey(); if (!key || current !== card) return;
  let pw;
  try { pw = await unseal(key, card.pw); } catch (x) { toast('This password was saved with a different passcode'); return; }
  if (b.dataset.pw === 'show') { const v = document.querySelector('#showKv [data-pwval]'); if (v) v.textContent = pw; }
  else { try { await navigator.clipboard.writeText(pw); toast('Password copied'); } catch (x) { const v = document.querySelector('#showKv [data-pwval]'); if (v) v.textContent = pw; toast('Copy is blocked here, so the password is shown'); } }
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
function setLook(v) {
  look = v; try { localStorage.setItem(LOOKKEY, v); } catch (e) {}
  document.querySelectorAll('[data-look]').forEach((b) => b.setAttribute('aria-selected', b.dataset.look === v));
  render(); if (draft) updateFace();
}
document.querySelectorAll('[data-look]').forEach((b) => b.addEventListener('click', () => setLook(b.dataset.look)));
document.querySelectorAll('[data-look]').forEach((b) => b.setAttribute('aria-selected', b.dataset.look === look));
$('menuBtn').addEventListener('click', () => { $('bkMsg').textContent = cards.length + ' cards on this phone.'; open('menuSheet'); });
const backupText = () => JSON.stringify({ app: 'cardwallet', version: 2, saved: new Date().toISOString(), vault: vaultMeta(), cards });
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
    let added = 0, droppedPw = 0;
    const mine = vaultMeta(), theirs = data && data.vault;
    if (!mine && theirs && theirs.salt && theirs.check) localStorage.setItem(VKEY, JSON.stringify(theirs));
    const pwOk = !theirs || !mine || mine.salt === theirs.salt;
    for (const c of list || []) {
      if (!c || typeof c.text !== 'string' || !Detect.FORMATS[c.format]) continue;
      if (cards.some((x) => x.id === c.id || (x.text === c.text && x.format === c.format))) continue;
      cards.push({ id: String(c.id || 'c' + Date.now() + added), name: String(c.name || 'Card'), text: c.text, format: c.format,
        category: Detect.CATEGORIES[c.category] ? c.category : 'other', color: okColour(c.color) ? c.color : colourFor(c.name),
        ink: okColour(c.ink) ? c.ink : undefined, photoBg: okColour(c.photoBg) ? c.photoBg : undefined,
        photoFace: c.photoFace === false ? false : undefined,
        logoRect: c.logoRect && ['x', 'y', 'w', 'h'].every((k) => typeof c.logoRect[k] === 'number') ? c.logoRect : undefined,
        logoImg: typeof c.logoImg === 'string' && /^data:image\/png;base64,[A-Za-z0-9+\/=]+$/.test(c.logoImg) ? c.logoImg : undefined,
        photoRaw: typeof c.photoRaw === 'string' && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+\/=]+$/.test(c.photoRaw) ? c.photoRaw : undefined,
        touchUp: c.touchUp === false ? false : undefined,
        photoLook: ['flat', 'clean', 'original'].includes(c.photoLook) ? c.photoLook : undefined, refined: c.refined === 2 ? 2 : undefined,
        photo: typeof c.photo === 'string' && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+\/=]+$/.test(c.photo) ? c.photo : undefined,
        note: String(c.note || ''), created: +c.created || Date.now(), used: +c.used || 0, uses: +c.uses || 0,
        site: normSite(c.site), login: String(c.login || ''), fav: false,
        pw: pwOk && c.pw && typeof c.pw.iv === 'string' && typeof c.pw.ct === 'string' ? { iv: c.pw.iv, ct: c.pw.ct } : undefined });
      if (c.pw && !pwOk) droppedPw++;
      added++;
    }
    save(); render(); $('bkIn').value = '';
    $('bkMsg').textContent = added + ' cards restored.' + (droppedPw ? ' ' + droppedPw + ' passwords were skipped because this phone already has a different passcode.' : '');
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
// Open straight to a card: a home screen shortcut (#id) wins, then the favourite card
{
  const want = location.hash.slice(1), fav = cards.find((c) => c.fav);
  if (want && cards.some((c) => c.id === want)) show(want); else if (fav) show(fav.id);
}
}
