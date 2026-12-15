// Turns osu!lazer's bitmap font atlases (BMFont .bin/.fnt + .png, untouched) into real
// TrueType fonts at load time, so every piece of HTML text renders in Torus / Venera / FontAwesome.
// Glyph outlines are traced from the 100px atlases with marching squares.

const CACHE_VERSION = 'fonts-v3';

function parseBMF(buf) {
  const dv = new DataView(buf);
  const u8 = new Uint8Array(buf);
  if (u8[0] !== 66 || u8[1] !== 77 || u8[2] !== 70) throw new Error('not a BMFont binary');
  let i = 4;
  const f = { chars: new Map(), kern: [], pages: [] };
  while (i < buf.byteLength) {
    const type = u8[i], len = dv.getUint32(i + 1, true), s = i + 5;
    if (type === 1) f.size = dv.getInt16(s, true);
    else if (type === 2) { f.lineHeight = dv.getUint16(s, true); f.base = dv.getUint16(s + 2, true); }
    else if (type === 3) {
      let cur = '';
      for (let k = s; k < s + len; k++) { if (u8[k] === 0) { if (cur) f.pages.push(cur); cur = ''; } else cur += String.fromCharCode(u8[k]); }
    } else if (type === 4) {
      for (let k = s; k < s + len; k += 20) {
        f.chars.set(dv.getUint32(k, true), {
          x: dv.getUint16(k + 4, true), y: dv.getUint16(k + 6, true), w: dv.getUint16(k + 8, true), h: dv.getUint16(k + 10, true),
          xo: dv.getInt16(k + 12, true), yo: dv.getInt16(k + 14, true), xa: dv.getInt16(k + 16, true), page: u8[k + 18],
        });
      }
    } else if (type === 5) {
      for (let k = s; k < s + len; k += 10) f.kern.push([dv.getUint32(k, true), dv.getUint32(k + 4, true), dv.getInt16(k + 8, true)]);
    }
    i = s + len;
  }
  return f;
}

async function pageAlpha(url) {
  const blob = await (await fetch(url)).blob();
  const bmp = await createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(bmp, 0, 0);
  const d = g.getImageData(0, 0, c.width, c.height).data;
  const a = new Uint8Array(c.width * c.height);
  for (let p = 0, q = 3; p < a.length; p++, q += 4) a[p] = d[q];
  return { a, w: c.width, h: c.height };
}

// ---------- tracing ----------
function traceGlyph(page, ch) {
  const W = ch.w + 2, H = ch.h + 2; // 1px empty border
  const v = new Float32Array(W * H);
  for (let y = 0; y < ch.h; y++)
    for (let x = 0; x < ch.w; x++) {
      const px = ch.x + x, py = ch.y + y;
      if (px < page.w && py < page.h) v[(y + 1) * W + x + 1] = page.a[py * page.w + px] / 255;
    }
  const T = 0.5;
  const segs = []; // pairs of edge keys
  const pts = new Map();
  const ekey = (x, y, dir) => ((y * W + x) << 1) | dir; // dir 0 = horizontal edge (x,y)-(x+1,y), 1 = vertical (x,y)-(x,y+1)
  const pt = (key) => {
    if (pts.has(key)) return key;
    const dir = key & 1, idx = key >> 1, x = idx % W, y = (idx - x) / W;
    const a = v[y * W + x], b = dir ? v[(y + 1) * W + x] : v[y * W + x + 1];
    const t = Math.abs(b - a) < 1e-6 ? 0.5 : (T - a) / (b - a);
    pts.set(key, dir ? [x, y + t] : [x + t, y]);
    return key;
  };
  for (let y = 0; y < H - 1; y++)
    for (let x = 0; x < W - 1; x++) {
      const tl = v[y * W + x] >= T, tr = v[y * W + x + 1] >= T, br = v[(y + 1) * W + x + 1] >= T, bl = v[(y + 1) * W + x] >= T;
      const c = (tl << 3) | (tr << 2) | (br << 1) | bl;
      if (c === 0 || c === 15) continue;
      const top = ekey(x, y, 0), bottom = ekey(x, y + 1, 0), left = ekey(x, y, 1), right = ekey(x + 1, y, 1);
      const add = (p, q) => segs.push([pt(p), pt(q)]);
      switch (c) {
        case 1: case 14: add(left, bottom); break;
        case 2: case 13: add(bottom, right); break;
        case 3: case 12: add(left, right); break;
        case 4: case 11: add(top, right); break;
        case 6: case 9: add(top, bottom); break;
        case 7: case 8: add(left, top); break;
        case 5: case 10: {
          const centre = (v[y * W + x] + v[y * W + x + 1] + v[(y + 1) * W + x + 1] + v[(y + 1) * W + x]) / 4 >= T;
          if ((c === 5) === centre) { add(left, top); add(bottom, right); }
          else { add(left, bottom); add(top, right); }
          break;
        }
      }
    }
  // link segments into loops
  const adj = new Map();
  const link = (a, b) => { let l = adj.get(a); if (!l) adj.set(a, l = []); l.push(b); };
  for (const [a, b] of segs) { link(a, b); link(b, a); }
  const used = new Set();
  const loops = [];
  for (const [start] of adj) {
    if (used.has(start)) continue;
    const loop = [];
    let prev = -1, cur = start;
    while (cur !== undefined && !used.has(cur)) {
      used.add(cur); loop.push(pts.get(cur));
      const nb = adj.get(cur);
      const next = nb.find(n => n !== prev && !used.has(n));
      prev = cur; cur = next;
    }
    if (loop.length >= 3) loops.push(loop);
  }
  return loops.map(l => simplify(l, 0.22)).filter(l => l.length >= 3);
}

function simplify(loop, eps) {
  // Ramer-Douglas-Peucker on a closed loop (split at the two farthest points)
  if (loop.length < 8) return loop;
  let far = 0, fd = -1;
  for (let i = 1; i < loop.length; i++) { const d = (loop[i][0] - loop[0][0]) ** 2 + (loop[i][1] - loop[0][1]) ** 2; if (d > fd) { fd = d; far = i; } }
  const a = rdp(loop.slice(0, far + 1), eps), b = rdp(loop.slice(far).concat([loop[0]]), eps);
  return a.slice(0, -1).concat(b.slice(0, -1));
}
function rdp(p, eps) {
  if (p.length < 3) return p;
  const [ax, ay] = p[0], [bx, by] = p[p.length - 1];
  const dx = bx - ax, dy = by - ay, L = Math.hypot(dx, dy) || 1;
  let idx = 0, md = 0;
  for (let i = 1; i < p.length - 1; i++) {
    const d = Math.abs((p[i][0] - ax) * dy - (p[i][1] - ay) * dx) / L;
    if (d > md) { md = d; idx = i; }
  }
  if (md <= eps) return [p[0], p[p.length - 1]];
  const l = rdp(p.slice(0, idx + 1), eps), r = rdp(p.slice(idx), eps);
  return l.slice(0, -1).concat(r);
}

function area(c) { let s = 0; for (let i = 0; i < c.length; i++) { const p = c[i], q = c[(i + 1) % c.length]; s += p[0] * q[1] - q[0] * p[1]; } return s / 2; }
function inside(pt, c) {
  let r = false;
  for (let i = 0, j = c.length - 1; i < c.length; j = i++) {
    const [xi, yi] = c[i], [xj, yj] = c[j];
    if ((yi > pt[1]) !== (yj > pt[1]) && pt[0] < (xj - xi) * (pt[1] - yi) / (yj - yi) + xi) r = !r;
  }
  return r;
}

// ---------- TrueType writer ----------
class W {
  constructor() { this.b = []; }
  u8(v) { this.b.push(v & 255); } u16(v) { this.b.push((v >> 8) & 255, v & 255); } i16(v) { this.u16(v < 0 ? v + 65536 : v); }
  u32(v) { this.u16((v >>> 16) & 65535); this.u16(v & 65535); } tag(s) { for (const c of s) this.u8(c.charCodeAt(0)); }
  bytes(a) { for (const x of a) this.b.push(x); } pad() { while (this.b.length % 4) this.b.push(0); }
  get length() { return this.b.length; }
}

function checksum(bytes) {
  let s = 0;
  for (let i = 0; i < bytes.length; i += 4) s = (s + ((bytes[i] << 24) | ((bytes[i + 1] || 0) << 16) | ((bytes[i + 2] || 0) << 8) | (bytes[i + 3] || 0))) >>> 0;
  return s;
}

function buildTTF({ family, style, weight, glyphs, kern, ascent, descent }) {
  // glyphs: [{code, adv, contours:[[[x,y]...]...]}] (font units, y up). glyph 0 = .notdef
  const all = [{ code: -1, adv: 500, contours: [] }, ...glyphs.sort((a, b) => a.code - b.code)];
  const gIndex = new Map(all.map((g, i) => [g.code, i]));
  // glyf + loca
  const glyf = new W(); const loca = [];
  let maxPts = 0, maxC = 0, xMinAll = 0, yMinAll = 0, xMaxAll = 0, yMaxAll = 0;
  const bboxes = [];
  for (const g of all) {
    loca.push(glyf.length);
    if (!g.contours.length) { bboxes.push([0, 0, 0, 0]); continue; }
    let xMin = 1e9, yMin = 1e9, xMax = -1e9, yMax = -1e9, n = 0;
    for (const c of g.contours) for (const [x, y] of c) { xMin = Math.min(xMin, x); yMin = Math.min(yMin, y); xMax = Math.max(xMax, x); yMax = Math.max(yMax, y); n++; }
    bboxes.push([xMin, yMin, xMax, yMax]);
    maxPts = Math.max(maxPts, n); maxC = Math.max(maxC, g.contours.length);
    xMinAll = Math.min(xMinAll, xMin); yMinAll = Math.min(yMinAll, yMin); xMaxAll = Math.max(xMaxAll, xMax); yMaxAll = Math.max(yMaxAll, yMax);
    glyf.i16(g.contours.length); glyf.i16(xMin); glyf.i16(yMin); glyf.i16(xMax); glyf.i16(yMax);
    let end = -1;
    for (const c of g.contours) { end += c.length; glyf.u16(end); }
    glyf.u16(0); // instructions
    const flat = g.contours.flat();
    for (let k = 0; k < flat.length; k++) glyf.u8(1);
    let px = 0; for (const [x] of flat) { glyf.i16(x - px); px = x; }
    let py = 0; for (const [, y] of flat) { glyf.i16(y - py); py = y; }
    glyf.pad();
  }
  loca.push(glyf.length);
  const numGlyphs = all.length;
  const tables = {};
  // head
  { const t = new W(); t.u32(0x00010000); t.u32(0x00010000); t.u32(0); t.u32(0x5F0F3CF5); t.u16(0x000B); t.u16(1000);
    t.u32(0); t.u32(0); t.u32(0); t.u32(0); t.i16(xMinAll); t.i16(yMinAll); t.i16(xMaxAll); t.i16(yMaxAll);
    t.u16(weight >= 700 ? 1 : 0); t.u16(8); t.i16(2); t.i16(1); t.i16(0); tables.head = t; }
  // hhea
  let advMax = 0; for (const g of all) advMax = Math.max(advMax, g.adv);
  { const t = new W(); t.u32(0x00010000); t.i16(ascent); t.i16(-descent); t.i16(0); t.u16(advMax); t.i16(xMinAll); t.i16(0); t.i16(xMaxAll);
    t.i16(1); t.i16(0); t.i16(0); for (let k = 0; k < 4; k++) t.i16(0); t.i16(0); t.u16(numGlyphs); tables.hhea = t; }
  // maxp
  { const t = new W(); t.u32(0x00010000); t.u16(numGlyphs); t.u16(maxPts); t.u16(maxC); t.u16(0); t.u16(0); t.u16(2);
    for (let k = 0; k < 7; k++) t.u16(0); t.u16(0); tables.maxp = t; }
  // hmtx
  { const t = new W(); all.forEach((g, i) => { t.u16(Math.max(0, g.adv)); t.i16(bboxes[i][0]); }); tables.hmtx = t; }
  // loca (long)
  { const t = new W(); for (const o of loca) t.u32(o); tables.loca = t; }
  tables.glyf = glyf;
  // cmap format 4
  { const codes = all.slice(1).filter(g => g.code >= 0 && g.code <= 0xFFFF).map(g => g.code);
    const segs = [];
    for (const c of codes) { const last = segs[segs.length - 1]; if (last && c === last.end + 1 && gIndex.get(c) === gIndex.get(last.end) + 1) last.end = c; else segs.push({ start: c, end: c }); }
    segs.push({ start: 0xFFFF, end: 0xFFFF, last: true });
    const n = segs.length; const sub = new W();
    const entry = Math.floor(Math.log2(n)), sr = 2 * 2 ** entry;
    sub.u16(4); sub.u16(16 + n * 8); sub.u16(0); sub.u16(n * 2); sub.u16(sr); sub.u16(entry); sub.u16(n * 2 - sr);
    for (const s of segs) sub.u16(s.end); sub.u16(0);
    for (const s of segs) sub.u16(s.start);
    for (const s of segs) sub.u16(s.last ? 1 : ((gIndex.get(s.start) - s.start) + 65536) % 65536);
    for (const s of segs) sub.u16(0);
    const t = new W(); t.u16(0); t.u16(1); t.u16(3); t.u16(1); t.u32(12); t.bytes(sub.b); tables.cmap = t; }
  // name
  { const full = `${family} ${style}`, ps = `${family}-${style}`.replace(/[^A-Za-z0-9-]/g, '');
    const recs = [[1, family], [2, style], [3, `cooker:${ps}`], [4, full], [6, ps]];
    const t = new W(); t.u16(0); t.u16(recs.length); t.u16(6 + recs.length * 12);
    const strs = []; let off = 0;
    for (const [id, s] of recs) { const bytes = []; for (const ch of s) { const c = ch.charCodeAt(0); bytes.push(c >> 8, c & 255); } t.u16(3); t.u16(1); t.u16(0x409); t.u16(id); t.u16(bytes.length); t.u16(off); off += bytes.length; strs.push(bytes); }
    for (const s of strs) t.bytes(s); tables.name = t; }
  // OS/2 v4
  { const t = new W(); const codes = all.slice(1).map(g => g.code).filter(c => c >= 0);
    t.u16(4); t.i16(Math.round(all.reduce((s, g) => s + g.adv, 0) / numGlyphs)); t.u16(weight); t.u16(5); t.u16(0);
    t.i16(650); t.i16(600); t.i16(0); t.i16(75); t.i16(650); t.i16(600); t.i16(0); t.i16(350); t.i16(50); t.i16(300); t.i16(0);
    for (let k = 0; k < 10; k++) t.u8(0);
    t.u32(1); t.u32(0); t.u32(0); t.u32(0); t.tag('NONE');
    t.u16((weight >= 700 ? 0x20 : 0x40) | 0x80); t.u16(Math.min(0xFFFF, Math.min(...codes))); t.u16(Math.min(0xFFFF, Math.max(...codes)));
    t.i16(ascent); t.i16(-descent); t.i16(0); t.u16(Math.max(ascent, yMaxAll)); t.u16(Math.max(descent, -yMinAll));
    t.u32(1); t.u32(0); t.i16(500); t.i16(700); t.u16(0); t.u16(32); t.u16(2); tables['OS/2'] = t; }
  // post v3
  { const t = new W(); t.u32(0x00030000); t.u32(0); t.i16(-100); t.i16(50); t.u32(0); t.u32(0); t.u32(0); t.u32(0); t.u32(0); tables.post = t; }
  // kern
  const pairs = kern.map(([l, r, v]) => [gIndex.get(l), gIndex.get(r), v]).filter(p => p[0] !== undefined && p[1] !== undefined && p[2]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (pairs.length && pairs.length < 10000) {
    const t = new W(); t.u16(0); t.u16(1); t.u16(0); t.u16(14 + pairs.length * 6); t.u16(1);
    const n = pairs.length, e = Math.floor(Math.log2(n)), sr = 6 * 2 ** e;
    t.u16(n); t.u16(sr); t.u16(e); t.u16(n * 6 - sr);
    for (const [l, r, v] of pairs) { t.u16(l); t.u16(r); t.i16(v); }
    tables.kern = t;
  }
  // assemble
  const tags = Object.keys(tables).sort();
  const out = new W();
  const n = tags.length, e = Math.floor(Math.log2(n)), sr = 16 * 2 ** e;
  out.u32(0x00010000); out.u16(n); out.u16(sr); out.u16(e); out.u16(n * 16 - sr);
  let offset = 12 + 16 * n;
  const bodies = [];
  for (const tag of tags) {
    const body = tables[tag].b.slice(); const len = body.length;
    while (body.length % 4) body.push(0);
    out.tag(tag.padEnd(4, ' ')); out.u32(checksum(body)); out.u32(offset); out.u32(len);
    offset += body.length; bodies.push(body);
  }
  for (const b of bodies) out.bytes(b);
  const bytes = new Uint8Array(out.b);
  // head.checkSumAdjustment
  const headOff = 12 + 16 * tags.indexOf('head');
  const ho = (bytes[headOff + 8] << 24 | bytes[headOff + 9] << 16 | bytes[headOff + 10] << 8 | bytes[headOff + 11]) >>> 0;
  const adj = (0xB1B0AFBA - checksum(bytes)) >>> 0;
  bytes[ho + 8] = adj >>> 24; bytes[ho + 9] = (adj >> 16) & 255; bytes[ho + 10] = (adj >> 8) & 255; bytes[ho + 11] = adj & 255;
  return bytes.buffer;
}

async function buildFamily({ family, style, weight, bin, dir, only }) {
  const f = parseBMF(await (await fetch(bin)).arrayBuffer());
  // like osu!framework's GlyphStore: pages are always <asset>_<index>.png, whatever the file says
  const base = bin.replace(/\.(bin|fnt)$/, '');
  const pages = await Promise.all(f.pages.map((_, i) => pageAlpha(`${base}_${i}.png`)));
  const k = 1000 / f.size;
  const glyphs = [];
  for (const [code, ch] of f.chars) {
    if (only && !only.has(code)) continue;
    if (code > 0xFFFF) continue;
    const g = { code, adv: Math.round(ch.xa * k), contours: [] };
    if (ch.w > 0 && ch.h > 0 && pages[ch.page]) {
      let loops = traceGlyph(pages[ch.page], ch);
      // to font units (y up), offset by the 1px border
      loops = loops.map(l => l.map(([x, y]) => [Math.round((x - 1 + ch.xo) * k), Math.round((f.base - (y - 1 + ch.yo)) * k)]))
        .map(l => l.filter((p, i) => { const q = l[(i + 1) % l.length]; return p[0] !== q[0] || p[1] !== q[1]; }))
        .filter(l => l.length >= 3 && Math.abs(area(l)) > 4);
      // orientation: even nesting depth = outer = clockwise (negative area, y up)
      g.contours = loops.map((l, i) => {
        const depth = loops.reduce((d, o, j) => d + (j !== i && inside(l[0], o) ? 1 : 0), 0);
        const cw = area(l) < 0;
        return (depth % 2 === 0) === cw ? l : l.slice().reverse();
      });
    }
    glyphs.push(g);
  }
  const kern = f.kern.map(([a, b, v]) => [a, b, Math.round(v * k)]);
  return buildTTF({ family, style, weight, glyphs, kern, ascent: Math.round(f.base * k), descent: Math.round((f.lineHeight - f.base) * k) });
}

// FontAwesome glyphs the UI uses (code points from FontAwesome 5 Free)
export const FA = {
  check: 0xf00c, times: 0xf00d, search: 0xf002, cog: 0xf013, home: 0xf015, play: 0xf04b, pause: 0xf04c, redo: 0xf01e, undo: 0xf0e2,
  chevronLeft: 0xf053, chevronRight: 0xf054, chevronUp: 0xf077, chevronDown: 0xf078, angleLeft: 0xf104, angleRight: 0xf105, angleDown: 0xf107, angleUp: 0xf106,
  star: 0xf005, trash: 0xf1f8, eraser: 0xf12d, random: 0xf074, sync: 0xf021, stepForward: 0xf051, stepBackward: 0xf048, fastForward: 0xf050,
  heart: 0xf004, music: 0xf001, bell: 0xf0f3, user: 0xf007, users: 0xf0c0, couch: 0xf4b8, crown: 0xf521, folderOpen: 0xf07c, fileImport: 0xf56f,
  download: 0xf019, upload: 0xf093, clock: 0xf017, infoCircle: 0xf05a, exclamationTriangle: 0xf071, exclamation: 0xf12a, circle: 0xf111, dotCircle: 0xf192,
  plus: 0xf067, minus: 0xf068, bars: 0xf0c9, list: 0xf03a, thList: 0xf00b, signOutAlt: 0xf2f5, keyboard: 0xf11c, mouse: 0xf8cc, volumeUp: 0xf028,
  volumeMute: 0xf6a9, desktop: 0xf108, paintBrush: 0xf1fc, wrench: 0xf0ad, gamepad: 0xf11b, globe: 0xf0ac, tags: 0xf02c, filter: 0xf0b0, sortAmountDown: 0xf160,
  arrowLeft: 0xf060, arrowRight: 0xf061, arrowDown: 0xf063, arrowUp: 0xf062, link: 0xf0c1, ellipsisH: 0xf141, ellipsisV: 0xf142, eye: 0xf06e, eyeSlash: 0xf070,
  lightbulb: 0xf0eb, fileExport: 0xf56e, exchangeAlt: 0xf362, stopwatch: 0xf2f2, bolt: 0xf0e7, image: 0xf03e, video: 0xf03d, magic: 0xf0d0, flag: 0xf024, hashtag: 0xf292, smile: 0xf118, history: 0xf1da,
};

const DEFS = [
  ...[['Light', 300], ['Regular', 400], ['SemiBold', 600], ['Bold', 700]].flatMap(([s, w]) => [
    { family: 'Torus', style: s, weight: w, bin: `res/Fonts/Torus/Torus-${s}.bin`, dir: 'res/Fonts/Torus' },
    { family: 'Torus-Alternate', style: s, weight: w, bin: `res/Fonts/Torus_Alternate/Torus-Alternate-${s}.fnt`, dir: 'res/Fonts/Torus_Alternate' },
  ]),
  ...[['Light', 300], ['Bold', 700], ['Black', 900]].map(([s, w]) => ({ family: 'Venera', style: s, weight: w, bin: `res/Fonts/Venera/Venera-${s}.bin`, dir: 'res/Fonts/Venera' })),
  { family: 'FontAwesome', style: 'Solid', weight: 900, bin: 'res/Framework/Fonts/FontAwesome5/FontAwesome-Solid.fnt', dir: 'res/Framework/Fonts/FontAwesome5', only: new Set(Object.values(FA)) },
];

function idb() {
  return new Promise(res => {
    try {
      const r = indexedDB.open('cooker-fonts', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('f');
      r.onsuccess = () => res(r.result); r.onerror = () => res(null);
    } catch { res(null); }
  });
}
const idbGet = (db, k) => new Promise(r => { if (!db) return r(null); const q = db.transaction('f').objectStore('f').get(k); q.onsuccess = () => r(q.result || null); q.onerror = () => r(null); });
const idbPut = (db, k, v) => new Promise(r => { if (!db) return r(); const t = db.transaction('f', 'readwrite'); t.objectStore('f').put(v, k); t.oncomplete = r; t.onerror = r; });

/** Build (or load cached) fonts and register them with the document. */
export async function loadFonts(onProgress = () => {}) {
  const db = await idb();
  let done = 0;
  await Promise.all(DEFS.map(async def => {
    const key = `${CACHE_VERSION}:${def.family}:${def.style}`;
    let buf = await idbGet(db, key);
    if (!buf) {
      try { buf = await buildFamily(def); await idbPut(db, key, buf); }
      catch (e) { console.warn('font build failed', def.family, def.style, e); onProgress(++done / DEFS.length); return; }
    }
    try {
      const face = new FontFace(def.family, buf, { weight: String(def.weight), style: 'normal' });
      await face.load();
      document.fonts.add(face);
    } catch (e) { console.warn('font load failed', def.family, def.style, e); }
    onProgress(++done / DEFS.length);
  }));
}

export function faChar(name) { return String.fromCodePoint(FA[name] || FA.circle); }
