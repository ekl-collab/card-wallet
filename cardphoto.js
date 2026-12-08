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
    return cv;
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
      if (Math.abs(L[p] - med) > 22) {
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
    const sat = 1.08;
    for (let i = 0; i < d.length; i += 4) {
      let r = d[i] * wb[0], gg = d[i + 1] * wb[1], b = d[i + 2] * wb[2];
      // levels, applied gently so dark cards keep their colour
      const lv = (v) => 0.4 * (v / 255) + 0.6 * ((v - lo) / (hi - lo));
      r = lv(r); gg = lv(gg); b = lv(b);
      // 4. gentle S-curve, glare roll-off, saturation
      const tone = (v) => { v = Math.min(1.2, Math.max(0, v)); if (v > 0.88) v = 0.88 + (v - 0.88) * 0.45; return v + 0.06 * Math.sin(2 * Math.PI * v) * (v < 1 ? 1 : 0); };
      r = tone(r); gg = tone(gg); b = tone(b);
      const l = 0.299 * r + 0.587 * gg + 0.114 * b;
      d[i] = 255 * (l + (r - l) * sat); d[i + 1] = 255 * (l + (gg - l) * sat); d[i + 2] = 255 * (l + (b - l) * sat);
    }
    g.putImageData(im, 0, 0);
    // 5. sharpen: unsharp mask with a small blur
    const blur = document.createElement('canvas'); blur.width = w; blur.height = h;
    const bg = blur.getContext('2d', { willReadFrequently: true }); bg.filter = 'blur(1.2px)'; bg.drawImage(cv, 0, 0);
    const bd = bg.getImageData(0, 0, w, h).data, im2 = g.getImageData(0, 0, w, h), d2 = im2.data;
    if (bd[0] !== undefined) for (let i = 0; i < d2.length; i += 4) for (let c = 0; c < 3; c++) d2[i + c] = d2[i + c] + 0.55 * (d2[i + c] - bd[i + c]);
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
    const cv = enhance(toCardCanvas(img));
    const data = cv.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, W, H).data;
    const pal = palette(data);
    const bg = pal[0].slice(0, 3);
    const accent = (pal.find((c) => dist(c, bg) > 90) || [255, 255, 255]).slice(0, 3);
    const ink = contrast(accent, bg) >= 3 ? accent : (lum(bg) > 0.45 ? [24, 22, 20] : [255, 255, 255]);
    const rect = findLogo(data, bg);
    return {
      photo: cv.toDataURL('image/jpeg', 0.8), color: hex(bg), ink: hex(ink), rect,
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

  root.CardPhoto = { analyse, recut, logoAt, autoLogo, orientations, enhancePhoto, RATIO };
})(this);
