/* Card photo analysis: from a photo of a real card, works out its main colour,
   a second colour, a readable text colour, and where its logo is, then cuts the
   logo out with the card colour made transparent. Everything runs on the phone. */
(function (root) {
  const RATIO = 1.586; // bank card shape
  const W = 720, H = Math.round(W / RATIO);

  function loadImage(src) {
    return new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src; });
  }
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  const lum = (c) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
  const contrast = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const hex = (c) => '#' + c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');

  // Crop the photo to card shape (centre, cover) at a fixed size
  function toCardCanvas(img, detect) {
    const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    const g = cv.getContext('2d', { willReadFrequently: true });
    let iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
    // Best case: find the card's four corners, cut away the table and straighten it
    if (detect !== false) {
      const q = findQuad(img, iw, ih);
      if (q) { warp(img, iw, ih, q, cv); return trim(cv, 0.12); }
    }
    // Portrait photo of a landscape card: rotate so the card is landscape
    if (ih > iw * 1.15) {
      const t = document.createElement('canvas'); t.width = ih; t.height = iw;
      const tg = t.getContext('2d'); tg.translate(ih, 0); tg.rotate(Math.PI / 2); tg.drawImage(img, 0, 0);
      img = t; [iw, ih] = [ih, iw];
    }
    // Find the card in the photo (it differs from the table or background around it) and crop to it
    const box = detect === false ? { x: 0, y: 0, w: iw, h: ih } : findCard(img, iw, ih);
    const r = Math.max(W / box.w, H / box.h);
    g.drawImage(img, box.x + (box.w - W / r) / 2, box.y + (box.h - H / r) / 2, W / r, H / r, 0, 0, W, H);
    return detect === false ? cv : trim(cv, 0.3);
  }

  /* Find the card's four corners. The background is learned from the photo's outer border
     (several colours, so striped cloth or wood grain counts as background too); the biggest
     connected non-background shape is the card, and its extreme points are its corners. */
  function findQuad(img, iw, ih) {
    const S = 240, sw = S, sh = Math.max(24, Math.round(S * ih / iw));
    const t = document.createElement('canvas'); t.width = sw; t.height = sh;
    const tg = t.getContext('2d', { willReadFrequently: true }); tg.drawImage(img, 0, 0, sw, sh);
    const d = tg.getImageData(0, 0, sw, sh).data;
    const ring = Math.max(2, Math.round(Math.min(sw, sh) * 0.04)), buckets = new Map();
    let nb = 0;
    for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) {
      if (x >= ring && y >= ring && x < sw - ring && y < sh - ring) continue;
      const i = (y * sw + x) * 4, k = (d[i] >> 4) << 8 | (d[i + 1] >> 4) << 4 | (d[i + 2] >> 4);
      const e = buckets.get(k) || [0, 0, 0, 0]; e[0]++; e[1] += d[i]; e[2] += d[i + 1]; e[3] += d[i + 2]; buckets.set(k, e); nb++;
    }
    const bgs = []; let cov = 0;
    for (const e of [...buckets.values()].sort((a, b) => b[0] - a[0])) {
      if (cov > nb * 0.9 || bgs.length > 24) break;
      bgs.push([e[1] / e[0], e[2] / e[0], e[3] / e[0]]); cov += e[0];
    }
    // card mask, then a 3x3 majority filter to drop noise
    const m0 = new Uint8Array(sw * sh);
    for (let p = 0; p < sw * sh; p++) {
      const i = p * 4, c = [d[i], d[i + 1], d[i + 2]];
      let near = Infinity; for (const b of bgs) { const v = dist(c, b); if (v < near) near = v; }
      m0[p] = near > 34 ? 1 : 0;
    }
    const m = new Uint8Array(sw * sh);
    for (let y = 1; y < sh - 1; y++) for (let x = 1; x < sw - 1; x++) {
      let n = 0; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) n += m0[(y + dy) * sw + x + dx];
      m[y * sw + x] = n >= 5 ? 1 : 0;
    }
    // fill holes inside the card: anything not reachable from the border without crossing the card
    const outside = new Uint8Array(sw * sh), q = [];
    for (let x = 0; x < sw; x++) { q.push(x, (sh - 1) * sw + x); }
    for (let y = 0; y < sh; y++) { q.push(y * sw, y * sw + sw - 1); }
    for (const p of q) outside[p] = m[p] ? 0 : 1;
    let qi = 0; const queue = q.filter((p) => outside[p]);
    while (qi < queue.length) {
      const p = queue[qi++], x = p % sw, y = (p / sw) | 0;
      for (const [nx, ny] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]) {
        if (nx < 0 || ny < 0 || nx >= sw || ny >= sh) continue;
        const np = ny * sw + nx; if (outside[np] || m[np]) continue; outside[np] = 1; queue.push(np);
      }
    }
    // biggest connected solid shape
    const lab = new Int32Array(sw * sh).fill(-1); let best = null;
    for (let s0 = 0; s0 < sw * sh; s0++) {
      if (outside[s0] || lab[s0] >= 0) continue;
      const st = [s0]; lab[s0] = s0; const pts = [];
      while (st.length) {
        const p = st.pop(), x = p % sw, y = (p / sw) | 0; pts.push(p);
        for (const [nx, ny] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]) {
          if (nx < 0 || ny < 0 || nx >= sw || ny >= sh) continue;
          const np = ny * sw + nx; if (outside[np] || lab[np] >= 0) continue; lab[np] = s0; st.push(np);
        }
      }
      if (!best || pts.length > best.length) best = pts;
    }
    if (!best) return null;
    const area = best.length / (sw * sh);
    if (area < 0.18 || area > 0.985) return null;
    let tl, tr, br, bl, a = Infinity, b2 = -Infinity, c2 = -Infinity, d2 = Infinity;
    for (const p of best) {
      const x = p % sw, y = (p / sw) | 0;
      if (x + y < a) { a = x + y; tl = [x, y]; }
      if (x + y > b2) { b2 = x + y; br = [x, y]; }
      if (x - y > c2) { c2 = x - y; tr = [x, y]; }
      if (x - y < d2) { d2 = x - y; bl = [x, y]; }
    }
    const k = iw / sw;
    let quad = [tl, tr, br, bl].map(([x, y]) => [(x + 0.5) * k, (y + 0.5) * k]);
    // the shape must look like a card: four distinct corners and roughly a card's proportions
    const len = (u, v) => Math.hypot(u[0] - v[0], u[1] - v[1]);
    const wTop = len(quad[0], quad[1]), wBot = len(quad[3], quad[2]), hL = len(quad[0], quad[3]), hR = len(quad[1], quad[2]);
    const ratio = (wTop + wBot) / (hL + hR);
    if (Math.min(wTop, wBot, hL, hR) < iw * 0.15) return null;
    if (ratio < 1 / 2.2 || ratio > 2.2) return null;
    // card held upright: turn it so the result is landscape (the first corner becomes top-left)
    if (ratio < 0.85) quad = [quad[3], quad[0], quad[1], quad[2]];
    // pull the corners in a touch so no table shows at the rounded edges
    const cx = quad.reduce((s, p) => s + p[0], 0) / 4, cy = quad.reduce((s, p) => s + p[1], 0) / 4;
    return quad.map(([x, y]) => [x + (cx - x) * 0.02, y + (cy - y) * 0.02]);
  }

  // Straighten: map the four corners onto the card rectangle (perspective / homography)
  function warp(img, iw, ih, quad, out) {
    const sc = Math.min(1, 1600 / Math.max(iw, ih));
    const s = document.createElement('canvas'); s.width = Math.round(iw * sc); s.height = Math.round(ih * sc);
    const sg = s.getContext('2d', { willReadFrequently: true }); sg.drawImage(img, 0, 0, s.width, s.height);
    const sd = sg.getImageData(0, 0, s.width, s.height).data, SW = s.width, SH = s.height;
    const [p0, p1, p2, p3] = quad.map(([x, y]) => [x * sc, y * sc]);
    // solve for H mapping (u,v) in the unit square to the quad
    const dx1 = p1[0] - p2[0], dx2 = p3[0] - p2[0], dx3 = p0[0] - p1[0] + p2[0] - p3[0];
    const dy1 = p1[1] - p2[1], dy2 = p3[1] - p2[1], dy3 = p0[1] - p1[1] + p2[1] - p3[1];
    const den = dx1 * dy2 - dx2 * dy1;
    const g = (dx3 * dy2 - dx2 * dy3) / den, h = (dx1 * dy3 - dx3 * dy1) / den;
    const a = p1[0] - p0[0] + g * p1[0], b = p3[0] - p0[0] + h * p3[0], c = p0[0];
    const d = p1[1] - p0[1] + g * p1[1], e = p3[1] - p0[1] + h * p3[1], f = p0[1];
    const og = out.getContext('2d', { willReadFrequently: true }), oi = og.createImageData(W, H), od = oi.data;
    for (let y = 0; y < H; y++) {
      const v = (y + 0.5) / H;
      for (let x = 0; x < W; x++) {
        const u = (x + 0.5) / W, z = g * u + h * v + 1;
        const sx = (a * u + b * v + c) / z - 0.5, sy = (d * u + e * v + f) / z - 0.5;
        const x0 = Math.max(0, Math.min(SW - 2, Math.floor(sx))), y0 = Math.max(0, Math.min(SH - 2, Math.floor(sy)));
        const fx = Math.min(1, Math.max(0, sx - x0)), fy = Math.min(1, Math.max(0, sy - y0));
        const i00 = (y0 * SW + x0) * 4, i10 = i00 + 4, i01 = i00 + SW * 4, i11 = i01 + 4, o = (y * W + x) * 4;
        for (let ch = 0; ch < 3; ch++) {
          const top = sd[i00 + ch] + (sd[i10 + ch] - sd[i00 + ch]) * fx, bot = sd[i01 + ch] + (sd[i11 + ch] - sd[i01 + ch]) * fx;
          od[o + ch] = top + (bot - top) * fy;
        }
        od[o + 3] = 255;
      }
    }
    og.putImageData(oi, 0, 0);
  }

  function findCard(img, iw, ih) {
    const S = 200, sw = S, sh = Math.max(20, Math.round(S * ih / iw));
    const t = document.createElement('canvas'); t.width = sw; t.height = sh;
    const tg = t.getContext('2d', { willReadFrequently: true }); tg.drawImage(img, 0, 0, sw, sh);
    const d = tg.getImageData(0, 0, sw, sh).data, px = (x, y) => { const i = (y * sw + x) * 4; return [d[i], d[i + 1], d[i + 2]]; };
    // Background = average of the outer edge
    const edge = [0, 0, 0]; let n = 0;
    for (let x = 0; x < sw; x++) for (const y of [0, 1, sh - 2, sh - 1]) { const c = px(x, y); edge[0] += c[0]; edge[1] += c[1]; edge[2] += c[2]; n++; }
    for (let y = 0; y < sh; y++) for (const x of [0, 1, sw - 2, sw - 1]) { const c = px(x, y); edge[0] += c[0]; edge[1] += c[1]; edge[2] += c[2]; n++; }
    edge.forEach((v, i) => { edge[i] = v / n; });
    const rows = new Array(sh).fill(0), cols = new Array(sw).fill(0);
    for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) if (dist(px(x, y), edge) > 45) { rows[y]++; cols[x]++; }
    const span = (arr, len, need) => { let a = 0, b = arr.length - 1; while (a < b && arr[a] < need) a++; while (b > a && arr[b] < need) b--; return [a, b]; };
    const [y0, y1] = span(rows, sw, sw * 0.3), [x0, x1] = span(cols, sh, sh * 0.3);
    const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
    // Only trust it if it found a card-sized block that isn't the whole photo
    if (bw * bh < sw * sh * 0.2 || (bw > sw * 0.97 && bh > sh * 0.97)) return { x: 0, y: 0, w: iw, h: ih };
    const k = iw / sw, inset = 2;
    return { x: (x0 + inset) * k, y: (y0 + inset) * k, w: (bw - 2 * inset) * k, h: (bh - 2 * inset) * k };
  }

  /* Touch-up so every card photo looks clean and similar:
     1. removes specks, dust and small scratches (pixels far from their neighbours' median)
     2. evens out exposure (stretches the darkest and brightest 0.5% to full range)
     3. corrects colour casts from room light (partial grey-world white balance)
     4. softens glare, adds gentle contrast and a little colour
     5. sharpens slightly */
  function enhance(cv) {
    const w = cv.width, h = cv.height, g = cv.getContext('2d', { willReadFrequently: true });
    const im = g.getImageData(0, 0, w, h), d = im.data, src = new Uint8ClampedArray(d);
    const L = new Float32Array(w * h);
    for (let i = 0, p = 0; p < w * h; p++, i += 4) L[p] = 0.299 * src[i] + 0.587 * src[i + 1] + 0.114 * src[i + 2];
    // 1. despeckle
    const nb = new Array(9);
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const p = y * w + x; let k = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) nb[k++] = L[p + dy * w + dx];
      const med = nb.slice().sort((a, b) => a - b)[4];
      if (Math.abs(L[p] - med) > 34) {
        let r = 0, gg = 0, b = 0, n = 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const q = p + dy * w + dx; if (q === p || Math.abs(L[q] - med) > 20) continue;
          r += src[q * 4]; gg += src[q * 4 + 1]; b += src[q * 4 + 2]; n++;
        }
        if (n) { d[p * 4] = r / n; d[p * 4 + 1] = gg / n; d[p * 4 + 2] = b / n; }
      }
    }
    // 2 + 3. levels and white balance
    // white balance only from near-white, near-grey pixels (a single-colour card must keep its colour)
    const hist = new Uint32Array(256); let sr = 0, sg = 0, sb = 0, nw = 0;
    for (let i = 0; i < d.length; i += 4) {
      const r = d[i], gg = d[i + 1], b = d[i + 2], l = 0.299 * r + 0.587 * gg + 0.114 * b;
      hist[Math.round(l)]++;
      if (l > 150 && Math.max(r, gg, b) - Math.min(r, gg, b) < 40) { sr += r; sg += gg; sb += b; nw++; }
    }
    const total = w * h; let acc = 0, lo = 0, hi = 255;
    for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc > total * 0.005) { lo = v; break; } }
    acc = 0; for (let v = 255; v >= 0; v--) { acc += hist[v]; if (acc > total * 0.005) { hi = v; break; } }
    lo = Math.min(lo, 16); hi = Math.max(hi, 215);
    const avg = (sr + sg + sb) / 3;
    const wb = nw > total * 0.004 ? [sr, sg, sb].map((c) => Math.min(1.15, Math.max(0.87, Math.pow(avg / Math.max(1, c), 0.6)))) : [1, 1, 1];
    const sat = 1.04;
    for (let i = 0; i < d.length; i += 4) {
      let r = d[i] * wb[0], gg = d[i + 1] * wb[1], b = d[i + 2] * wb[2];
      // levels, applied gently so dark cards keep their colour
      const lv = (v) => 0.6 * (v / 255) + 0.4 * ((v - lo) / (hi - lo));
      r = lv(r); gg = lv(gg); b = lv(b);
      // 4. gentle S-curve, glare roll-off, saturation
      const tone = (v) => { v = Math.min(1.2, Math.max(0, v)); if (v > 0.88) v = 0.88 + (v - 0.88) * 0.45; return v + 0.035 * Math.sin(2 * Math.PI * v) * (v < 1 ? 1 : 0); };
      r = tone(r); gg = tone(gg); b = tone(b);
      const l = 0.299 * r + 0.587 * gg + 0.114 * b;
      d[i] = 255 * (l + (r - l) * sat); d[i + 1] = 255 * (l + (gg - l) * sat); d[i + 2] = 255 * (l + (b - l) * sat);
    }
    g.putImageData(im, 0, 0);
    // 5. sharpen: unsharp mask with a small blur
    const blur = document.createElement('canvas'); blur.width = w; blur.height = h;
    const bg = blur.getContext('2d', { willReadFrequently: true }); bg.filter = 'blur(1.2px)'; bg.drawImage(cv, 0, 0);
    const bd = bg.getImageData(0, 0, w, h).data, im2 = g.getImageData(0, 0, w, h), d2 = im2.data;
    if (bd[0] !== undefined) for (let i = 0; i < d2.length; i += 4) for (let c = 0; c < 3; c++) d2[i + c] = d2[i + c] + 0.25 * (d2[i + c] - bd[i + c]);
    g.putImageData(im2, 0, 0);
    return cv;
  }
  async function enhancePhoto(src) {
    const cv = enhance(toCardCanvas(await loadImage(src), false));
    const bg = palette(cv.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, W, H).data)[0].slice(0, 3);
    return { photo: cv.toDataURL('image/jpeg', 0.8), bg: hex(bg) };
  }

  // Most common colours (coarse buckets), ignoring a thin border
  function palette(data) {
    const counts = new Map(), m = 0.05;
    for (let y = Math.floor(H * m); y < H * (1 - m); y += 3) {
      for (let x = Math.floor(W * m); x < W * (1 - m); x += 3) {
        const i = (y * W + x) * 4, k = (data[i] >> 4) << 8 | (data[i + 1] >> 4) << 4 | (data[i + 2] >> 4);
        const e = counts.get(k) || [0, 0, 0, 0]; e[0]++; e[1] += data[i]; e[2] += data[i + 1]; e[3] += data[i + 2]; counts.set(k, e);
      }
    }
    return [...counts.values()].sort((a, b) => b[0] - a[0]).map((e) => [e[1] / e[0], e[2] / e[0], e[3] / e[0], e[0]]);
  }

  // Find the logo: the biggest block of "not background" in the card, preferring the top part
  function groupsOf(data, bg) {
    const GX = 48, GY = Math.round(48 / RATIO), cw = W / GX, ch = H / GY, ink = [];
    for (let gy = 0; gy < GY; gy++) {
      for (let gx = 0; gx < GX; gx++) {
        let n = 0, hit = 0;
        for (let y = Math.floor(gy * ch); y < (gy + 1) * ch; y += 2) for (let x = Math.floor(gx * cw); x < (gx + 1) * cw; x += 2) {
          const i = (y * W + x) * 4; n++; if (dist([data[i], data[i + 1], data[i + 2]], bg) > 70) hit++;
        }
        const edge = gx < 2 || gy < 2 || gx >= GX - 2 || gy >= GY - 2;
        ink.push(!edge && hit / n > 0.1);
      }
    }
    // Join nearby ink cells (gap of up to 2 cells) into groups
    const seen = new Uint8Array(GX * GY), groups = [];
    for (let s = 0; s < GX * GY; s++) {
      if (!ink[s] || seen[s]) continue;
      const q = [s]; seen[s] = 1; const g = { n: 0, x0: GX, y0: GY, x1: 0, y1: 0 };
      while (q.length) {
        const c = q.pop(), cx = c % GX, cy = (c / GX) | 0;
        g.n++; g.x0 = Math.min(g.x0, cx); g.y0 = Math.min(g.y0, cy); g.x1 = Math.max(g.x1, cx); g.y1 = Math.max(g.y1, cy);
        for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
          const nx = cx + dx, ny = cy + dy, ni = ny * GX + nx;
          if (nx >= 0 && ny >= 0 && nx < GX && ny < GY && ink[ni] && !seen[ni]) { seen[ni] = 1; q.push(ni); }
        }
      }
      groups.push(g);
    }
    return { groups, GX, GY };
  }
  const toRect = (g, GX, GY) => {
    const pad = 0.6, x = Math.max(0, (g.x0 - pad) / GX), y = Math.max(0, (g.y0 - pad) / GY);
    return { x, y, w: Math.min(1 - x, (g.x1 - g.x0 + 1 + 2 * pad) / GX), h: Math.min(1 - y, (g.y1 - g.y0 + 1 + 2 * pad) / GY) };
  };
  function findLogo(data, bg) {
    const { groups, GX, GY } = groupsOf(data, bg);
    let best = null, bestScore = 0;
    for (const g of groups) {
      const w = g.x1 - g.x0 + 1, h = g.y1 - g.y0 + 1, cy = (g.y0 + g.y1) / 2 / GY;
      if (g.n < 4 || w > GX * 0.8 || h > GY * 0.7) continue;   // specks, or card edges / background, not a logo
      let score = g.n * (cy < 0.55 ? 1.6 : 1);                 // logos usually sit high
      if (g.y1 / GY > 0.72 && w / h > 3) score *= 0.3;          // a barcode strip at the bottom
      if (score > bestScore) { bestScore = score; best = g; }
    }
    return best ? toRect(best, GX, GY) : { x: 0.06, y: 0.08, w: 0.45, h: 0.3 };
  }

  // Cut the logo out of the card photo, making the card colour see-through
  function cutLogo(cv, bg, rect) {
    const sx = Math.round(rect.x * W), sy = Math.round(rect.y * H);
    const sw = Math.max(8, Math.round(rect.w * W)), sh = Math.max(8, Math.round(rect.h * H));
    const scale = Math.min(1, 360 / Math.max(sw, sh));
    const out = document.createElement('canvas'); out.width = Math.round(sw * scale); out.height = Math.round(sh * scale);
    const g = out.getContext('2d', { willReadFrequently: true });
    g.drawImage(cv, sx, sy, sw, sh, 0, 0, out.width, out.height);
    const img = g.getImageData(0, 0, out.width, out.height), d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      const e = dist([d[i], d[i + 1], d[i + 2]], bg);
      d[i + 3] = e < 45 ? 0 : e < 90 ? Math.round(255 * (e - 45) / 45) : 255;
    }
    g.putImageData(img, 0, 0);
    return out.toDataURL('image/png');
  }

  async function analyse(src, framed) {
    const img = await loadImage(src);
    const base = toCardCanvas(img);
    const raw = base.toDataURL('image/jpeg', 0.8);
    const cv = enhance(copyCanvas(base));
    const data = cv.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, W, H).data;
    const pal = palette(data);
    const bg = pal[0].slice(0, 3);
    const accent = (pal.find((c) => dist(c, bg) > 90) || [255, 255, 255]).slice(0, 3);
    const ink = contrast(accent, bg) >= 3 ? accent : (lum(bg) > 0.45 ? [24, 22, 20] : [255, 255, 255]);
    const rect = findLogo(data, bg);
    return {
      photo: flatten(cv).toDataURL('image/jpeg', 0.85), raw, color: hex(bg), ink: hex(ink), rect,
      logo: cutLogo(cv, bg, rect)
    };
  }
  const rgb = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
  // Re-cut the logo after the person moves the box (the saved photo is already card-shaped)
  async function recut(photo, colour, rect) {
    const cv = toCardCanvas(await loadImage(photo), false);
    return cutLogo(cv, rgb(colour), rect);
  }
  // The person tapped at (nx, ny): pick the shape there, or the nearest one
  async function logoAt(photo, colour, nx, ny) {
    const cv = toCardCanvas(await loadImage(photo), false);
    const data = cv.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, W, H).data;
    const { groups, GX, GY } = groupsOf(data, rgb(colour));
    const tx = nx * GX, ty = ny * GY;
    let best = null, bestD = Infinity;
    for (const g of groups) {
      if (g.n < 2) continue;
      const dx = Math.max(g.x0 - tx, 0, tx - g.x1 - 1), dy = Math.max(g.y0 - ty, 0, ty - g.y1 - 1), d = Math.hypot(dx, dy);
      if (d < bestD) { bestD = d; best = g; }
    }
    if (!best || bestD > 6) {
      const w = 0.36, h = 0.26;
      return { x: Math.min(1 - w, Math.max(0, nx - w / 2)), y: Math.min(1 - h, Math.max(0, ny - h / 2)), w, h };
    }
    return toRect(best, GX, GY);
  }
  async function autoLogo(photo, colour) {
    const cv = toCardCanvas(await loadImage(photo), false);
    return findLogo(cv.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, W, H).data, rgb(colour));
  }

  // Both orientations of a logo from one photo: vertical (reads top to bottom, like the first
  // version of the app made from upright photos) and horizontal
  async function orientations(logo) {
    const img = await loadImage(logo), w = img.naturalWidth, h = img.naturalHeight;
    const turn = (cw) => {
      const c = document.createElement('canvas'); c.width = h; c.height = w;
      const g = c.getContext('2d');
      if (cw) { g.translate(h, 0); g.rotate(Math.PI / 2); } else { g.translate(0, w); g.rotate(-Math.PI / 2); }
      g.drawImage(img, 0, 0); return c.toDataURL('image/png');
    };
    return h > w * 1.15 ? { v: logo, h: turn(false) } : { v: turn(true), h: logo };
  }

  // For photos saved earlier: cut the card out again (table, cloth, bedsheet) and draw the chosen look
  async function refine(src, which) {
    const img = await loadImage(src), iw = img.naturalWidth, ih = img.naturalHeight;
    const q = findQuad(img, iw, ih);
    let cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    if (q) { warp(img, iw, ih, q, cv); cv = trim(cv, 0.12); } else cv = trim(toCardCanvas(img, false), 0.3);
    const raw = cv.toDataURL('image/jpeg', 0.8);
    const bg = palette(cv.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, W, H).data)[0].slice(0, 3);
    return { raw, photo: await lookOf(raw, which || 'flat'), bg: hex(bg) };
  }

  /* Trim: in a card-shaped image, find any strip of table, cloth or bedsheet still showing along
     each side and cut it away. Cloth and wood are busy (lots of fine texture) while a card's edge
     area is smooth, so along each side the app looks for where the busy part ends, in short
     sections, and fits a straight (possibly tilted) line through those points. */
  function trim(cv, band) {
    const w = 360, h = Math.round(360 * cv.height / cv.width);
    const t = document.createElement('canvas'); t.width = w; t.height = h;
    const tg = t.getContext('2d', { willReadFrequently: true }); tg.drawImage(cv, 0, 0, w, h);
    const d = tg.getImageData(0, 0, w, h).data, tex = new Float32Array(w * h);
    for (let y = 0; y < h - 1; y++) for (let x = 0; x < w - 1; x++) {
      const i = (y * w + x) * 4, r = i + 4, b = i + w * 4;
      tex[y * w + x] = Math.abs(d[i] - d[r]) + Math.abs(d[i + 1] - d[r + 1]) + Math.abs(d[i + 2] - d[r + 2])
        + Math.abs(d[i] - d[b]) + Math.abs(d[i + 1] - d[b + 1]) + Math.abs(d[i + 2] - d[b + 2]);
    }
    function side(horiz, flip) {
      const L = horiz ? w : h, D = horiz ? h : w, B = Math.round(D * band), S = 12, pts = [];
      const at = (along, off) => { const o = flip ? D - 2 - off : off; return horiz ? tex[o * w + along] : tex[along * w + o]; };
      for (let s2 = 0; s2 < S; s2++) {
        const a0 = Math.round(L * (0.1 + 0.8 * s2 / S)), a1 = Math.round(L * (0.1 + 0.8 * (s2 + 1) / S));
        const T = new Float32Array(B + 6);
        for (let o = 0; o < B + 6; o++) { let sum = 0; for (let a = a0; a < a1; a++) sum += at(a, o); T[o] = sum / (a1 - a0); }
        // where does the busy outer part end and the smooth card begin?
        let cut = 0;
        const outer = (T[0] + T[1] + T[2]) / 3;
        if (outer > 22) {
          for (let o = 2; o <= B; o++) {
            let busy = 0; for (let k = 0; k < o; k++) busy += T[k]; busy /= o;
            let calm = true; for (let k = o; k < o + 5; k++) if (T[k] > Math.max(9, busy * 0.33)) { calm = false; break; }
            if (calm && busy > 20) { cut = o; break; }
          }
          if (!cut) continue; // busy all the way in: artwork, not cloth; no opinion here
        }
        pts.push([(a0 + a1) / 2, cut]);
      }
      if (pts.length < 5) return null;
      // straight line through the most points (tolerating a few that disagree)
      let best = null;
      for (let i = 0; i < pts.length; i++) for (let j = i; j < pts.length; j++) {
        const [x1, y1] = pts[i], [x2, y2] = pts[j], m = i === j ? 0 : (y2 - y1) / (x2 - x1), c = y1 - m * x1;
        if (Math.abs(m) > 0.12) continue;
        const inl = pts.filter(([x, y]) => Math.abs(y - (m * x + c)) <= 2.5);
        if (!best || inl.length > best.length) best = inl;
      }
      if (best.length < pts.length * 0.6) return null;
      const n = best.length, mx = best.reduce((u, p) => u + p[0], 0) / n, my = best.reduce((u, p) => u + p[1], 0) / n;
      const sxx = best.reduce((u, p) => u + (p[0] - mx) ** 2, 0), m = sxx ? best.reduce((u, p) => u + (p[0] - mx) * (p[1] - my), 0) / sxx : 0;
      const a = my + m * (L * 0.12 - mx), b = my + m * (L * 0.88 - mx);
      if (Math.max(a, b) < 1.5) return null;
      return { a: Math.max(0, a) + 0.5, b: Math.max(0, b) + 0.5 };
    }
    const top = side(true, false), bot = side(true, true), lef = side(false, false), rig = side(false, true);
    if (!top && !bot && !lef && !rig) return cv;
    // lines as point + direction in small-image coordinates
    const x12 = w * 0.12, x88 = w * 0.88, y12 = h * 0.12, y88 = h * 0.88;
    const lines = [
      top ? [[x12, top.a], [x88, top.b]] : [[0, 0], [w, 0]],
      rig ? [[w - 1 - rig.a, y12], [w - 1 - rig.b, y88]] : [[w, 0], [w, h]],
      bot ? [[x12, h - 1 - bot.a], [x88, h - 1 - bot.b]] : [[0, h], [w, h]],
      lef ? [[lef.a, y12], [lef.b, y88]] : [[0, 0], [0, h]]
    ];
    const meet = (l1, l2) => {
      const [[x1, y1], [x2, y2]] = l1, [[x3, y3], [x4, y4]] = l2;
      const den = (x1 - x2) * (y3 - y4) - (y1 - y2) * (x3 - x4);
      const u = ((x1 - x3) * (y3 - y4) - (y1 - y3) * (x3 - x4)) / den;
      return [x1 + u * (x2 - x1), y1 + u * (y2 - y1)];
    };
    let q = [meet(lines[3], lines[0]), meet(lines[0], lines[1]), meet(lines[1], lines[2]), meet(lines[2], lines[3])];
    const k = cv.width / w;
    q = q.map(([x, y]) => [x * k, y * k]);
    const area = Math.abs(q.reduce((s, p, i) => { const n = q[(i + 1) % 4]; return s + p[0] * n[1] - n[0] * p[1]; }, 0)) / 2;
    if (!(area > cv.width * cv.height * 0.45)) return cv;
    // a hair inside the edge so no thin line of cloth is left
    const cx = q.reduce((s, p) => s + p[0], 0) / 4, cy = q.reduce((s, p) => s + p[1], 0) / 4;
    q = q.map(([x, y]) => [x + (cx - x) * 0.012, y + (cy - y) * 0.012]);
    const out = document.createElement('canvas'); out.width = W; out.height = H;
    warp(cv, cv.width, cv.height, q, out);
    return out;
  }

  /* Flat look: redraws the card in a few clean flat colours, like a printed or vector version.
     Smooths away grain, dust, scratches and glare but keeps edges, then picks the card's main
     colours and paints every area in its colour with soft edges. */
  function flatten(src) {
    const w = W, h = H, g0 = src.getContext('2d', { willReadFrequently: true });
    let a = g0.getImageData(0, 0, w, h).data, b = new Uint8ClampedArray(a.length);
    // 1. edge-preserving smoothing (bilateral filter, two passes)
    const R = 2, sc = 2 * 22 * 22;
    for (let pass = 0; pass < 2; pass++) {
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4; let sr = 0, sg = 0, sb = 0, sw = 0;
        for (let dy = -R; dy <= R; dy++) {
          const yy = y + dy; if (yy < 0 || yy >= h) continue;
          for (let dx = -R; dx <= R; dx++) {
            const xx = x + dx; if (xx < 0 || xx >= w) continue;
            const j = (yy * w + xx) * 4, dr = a[j] - a[i], dg = a[j + 1] - a[i + 1], db = a[j + 2] - a[i + 2];
            const wt = Math.exp(-(dr * dr + dg * dg + db * db) / sc);
            sr += a[j] * wt; sg += a[j + 1] * wt; sb += a[j + 2] * wt; sw += wt;
          }
        }
        b[i] = sr / sw; b[i + 1] = sg / sw; b[i + 2] = sb / sw; b[i + 3] = 255;
      }
      [a, b] = [b, a];
    }
    // 2. main colours (k-means on a sample)
    const samp = [];
    for (let y = 1; y < h; y += 3) for (let x = 1; x < w; x += 3) { const i = (y * w + x) * 4; samp.push([a[i], a[i + 1], a[i + 2]]); }
    const K = 12, cent = [samp[Math.floor(samp.length / 2)].slice()];
    const near = (c, cs) => { let bi = 0, bd = Infinity; for (let k = 0; k < cs.length; k++) { const e = cs[k], dd = (c[0] - e[0]) ** 2 + (c[1] - e[1]) ** 2 + (c[2] - e[2]) ** 2; if (dd < bd) { bd = dd; bi = k; } } return [bi, bd]; };
    while (cent.length < K) { // farthest-point start, so small but distinct colours (text, logo) get their own
      let far = null, fd = -1; for (let s = 0; s < samp.length; s += 7) { const dd = near(samp[s], cent)[1]; if (dd > fd) { fd = dd; far = samp[s]; } }
      if (fd < 18 * 18) break; cent.push(far.slice());
    }
    for (let it = 0; it < 10; it++) {
      const acc = cent.map(() => [0, 0, 0, 0]);
      for (const s of samp) { const k = near(s, cent)[0]; acc[k][0] += s[0]; acc[k][1] += s[1]; acc[k][2] += s[2]; acc[k][3]++; }
      acc.forEach((e, k) => { if (e[3]) cent[k] = [e[0] / e[3], e[1] / e[3], e[2] / e[3]]; });
    }
    // merge colours that are nearly the same, so one area is one colour (no blotches)
    for (let i = 0; i < cent.length; i++) for (let j = cent.length - 1; j > i; j--) {
      const e = cent[i], f = cent[j];
      if (Math.hypot(e[0] - f[0], e[1] - f[1], e[2] - f[2]) < 38) { cent[i] = e.map((v, c) => (v + f[c]) / 2); cent.splice(j, 1); }
    }
    // 3. label every pixel, then tidy: majority filter and absorb specks
    let lab = new Uint8Array(w * h);
    for (let p = 0; p < w * h; p++) lab[p] = near([a[p * 4], a[p * 4 + 1], a[p * 4 + 2]], cent)[0];
    const cnt = new Uint16Array(K);
    for (let pass = 0; pass < 1; pass++) {
      const nl = new Uint8Array(lab);
      for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
        cnt.fill(0); for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) cnt[lab[(y + dy) * w + x + dx]]++;
        const own = lab[y * w + x]; if (cnt[own] > 2) continue; // only lone stray pixels, so thin text survives
        let bk = own, bn = 0; for (let k = 0; k < K; k++) if (cnt[k] > bn) { bn = cnt[k]; bk = k; }
        nl[y * w + x] = bk;
      }
      lab = nl;
    }
    const seen = new Int32Array(w * h).fill(-1);
    for (let s0 = 0; s0 < w * h; s0++) {
      if (seen[s0] >= 0) continue;
      const st = [s0], pts = [], L = lab[s0]; seen[s0] = s0; cnt.fill(0);
      while (st.length) {
        const p = st.pop(), x = p % w, y = (p / w) | 0; pts.push(p);
        for (const np of [x + 1 < w ? p + 1 : -1, x > 0 ? p - 1 : -1, y + 1 < h ? p + w : -1, y > 0 ? p - w : -1]) {
          if (np < 0) continue;
          if (lab[np] !== L) { cnt[lab[np]]++; continue; }
          if (seen[np] < 0) { seen[np] = s0; st.push(np); }
        }
      }
      if (pts.length < 9) {
        let bk = L, bn = 0; for (let k = 0; k < K; k++) if (k !== L && cnt[k] > bn) { bn = cnt[k]; bk = k; }
        const e = cent[L], f = cent[bk], close = Math.hypot(e[0] - f[0], e[1] - f[1], e[2] - f[2]) < 70;
        if (close || pts.length < 4) for (const p of pts) lab[p] = bk;
      }
    }
    // 4. clean colours: near-white becomes clean white, everything a touch richer
    const isWhite = cent.map((c) => 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2] > 175 && Math.max(...c) - Math.min(...c) < 45);
    const pal = cent.map((c) => {
      const l = 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2], ch = Math.max(...c) - Math.min(...c);
      if (l > 175 && ch < 45) { const s = 247 / Math.max(...c); return c.map((v) => Math.min(250, v * s * 0.5 + 247 * 0.5)); }
      return c.map((v) => Math.max(0, Math.min(255, l + (v - l) * 1.12)));
    });
    // 5. paint, softening only the borders between colours
    const out = document.createElement('canvas'); out.width = w; out.height = h;
    const og = out.getContext('2d', { willReadFrequently: true }), oi = og.createImageData(w, h), od = oi.data;
    // flat where the card is flat; smooth gradients and photos stay smooth (no hard colour bands)
    const keep = new Float32Array(w * h);
    for (let p = 0; p < w * h; p++) {
      const c = pal[lab[p]], e = cent[lab[p]], i = p * 4;
      const dd = Math.hypot(a[i] - e[0], a[i + 1] - e[1], a[i + 2] - e[2]);
      // white card areas with a shadow or glare on them become clean white
      const pl = 0.299 * a[i] + 0.587 * a[i + 1] + 0.114 * a[i + 2], pch = Math.max(a[i], a[i + 1], a[i + 2]) - Math.min(a[i], a[i + 1], a[i + 2]);
      const whiteArea = isWhite[lab[p]] && pl > 140 && pch < 40;
      const k = whiteArea ? 0 : Math.min(1, Math.max(0, (dd - 7) / 16));
      keep[p] = k;
      for (let ch = 0; ch < 3; ch++) od[i + ch] = c[ch] + k * (a[i + ch] - c[ch]);
      od[i + 3] = 255;
    }
    // a photo-like card (sky, people, cityscape) would look posterised: keep it smooth and clean instead
    let photoish = 0; for (let p = 0; p < w * h; p += 7) if (keep[p] > 0.5) photoish++;
    if (photoish / (w * h / 7) > 0.5) {
      const sc2 = document.createElement('canvas'); sc2.width = w; sc2.height = h;
      const sg2 = sc2.getContext('2d'), si = sg2.createImageData(w, h); si.data.set(a); sg2.putImageData(si, 0, 0);
      return sc2;
    }
    const fin = new Uint8ClampedArray(od);
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const p = y * w + x, L = lab[p];
      if (keep[p] > 0.5 || (lab[p - 1] === L && lab[p + 1] === L && lab[p - w] === L && lab[p + w] === L)) continue;
      for (let c = 0; c < 3; c++) {
        let s = 0; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) s += od[((y + dy) * w + x + dx) * 4 + c] * (dx || dy ? 1 : 4);
        fin[p * 4 + c] = s / 12;
      }
    }
    od.set(fin); og.putImageData(oi, 0, 0);
    return out;
  }
  const copyCanvas = (cv) => { const c = document.createElement('canvas'); c.width = cv.width; c.height = cv.height; c.getContext('2d').drawImage(cv, 0, 0); return c; };
  // Draw one of the looks from the cut-out, straightened photo: flat, clean (touch-up) or original
  async function lookOf(raw, which) {
    if (which === 'original') return raw;
    const cv = toCardCanvas(await loadImage(raw), false);
    const clean = enhance(cv);
    return (which === 'clean' ? clean : flatten(clean)).toDataURL('image/jpeg', 0.85);
  }

  root.CardPhoto = { analyse, recut, logoAt, autoLogo, orientations, enhancePhoto, refine, lookOf, RATIO };
})(this);
