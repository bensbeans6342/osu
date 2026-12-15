// Argon (osu!lazer default skin) drawing for osu! gameplay. Sizes from osu.Game.Rulesets.Osu/Skinning/Argon.
// Units: "u" is one osu!px of the 128-diameter object at scale 1 (OBJECT_RADIUS = 64).
const BORDER = 128 * (2 / 58), GRADIENT = BORDER * 2.5;
const OUTER = 128 - BORDER * 4, INNER = OUTER - GRADIENT * 2, FILL = INNER - GRADIENT * 2;
export const ARGON = { BORDER, GRADIENT, OUTER, INNER, FILL };

const darken = (c, a) => c.map(v => Math.round(v / (1 + a)));
const lighten = (c, a) => c.map(v => Math.min(255, Math.round(v * (1 + a))));
const rgb = (c, a = 1) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;

const cache = new Map();
function disc(g, cx, cy, d, fill) { g.beginPath(); g.arc(cx, cy, d / 2, 0, Math.PI * 2); g.fillStyle = fill; g.fill(); }
function vgrad(g, cy, d, a, b) { const gr = g.createLinearGradient(0, cy - d / 2, 0, cy + d / 2); gr.addColorStop(0, a); gr.addColorStop(1, b); return gr; }

/** Static Argon hit circle body (no number), rendered at `px` device pixels per unit. */
function circleBody(colour, px) {
  const key = `c|${colour}|${px.toFixed(3)}`;
  let c = cache.get(key);
  if (c) return c;
  const size = Math.ceil(130 * px);
  c = document.createElement('canvas'); c.width = c.height = size;
  const g = c.getContext('2d'), m = size / 2;
  disc(g, m, m, 127 * px, rgb(darken(colour, 4)));
  disc(g, m, m, OUTER * px, vgrad(g, m, OUTER * px, rgb(colour), rgb(darken(colour, 0.1))));
  disc(g, m, m, INNER * px, vgrad(g, m, INNER * px, rgb(darken(colour, 0.5)), rgb(darken(colour, 0.6))));
  disc(g, m, m, FILL * px, rgb(darken(colour, 4)));
  g.beginPath(); g.arc(m, m, (128 - BORDER) / 2 * px, 0, Math.PI * 2); g.lineWidth = BORDER * px; g.strokeStyle = '#fff'; g.stroke();
  cache.set(key, c);
  if (cache.size > 200) cache.delete(cache.keys().next().value);
  return c;
}

/** Draw a hit circle. k = object scale (radius/64) * playfield scale (device px per unit). hit: 0..1 progress of hit animation or -1. */
export function drawCircle(g, x, y, k, colour, number, alpha, hit = -1) {
  if (alpha <= 0) return;
  if (hit < 0) {
    const body = circleBody(colour, k);
    g.globalAlpha = alpha;
    g.drawImage(body, x - body.width / 2, y - body.height / 2);
    if (number != null) {
      g.fillStyle = '#fff';
      g.font = `700 ${52 * k}px Torus`;
      g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText(String(number), x, y - 2 * k + 4 * k);
      g.textAlign = 'left'; g.textBaseline = 'alphabetic';
    }
    g.globalAlpha = 1;
    return;
  }
  // ArmedState.Hit: fills fade (150ms), outer gradient flashes white and shrinks, border shrinks to 0.8 and fades (800ms)
  const t = hit * 800;
  const elastic = p => p >= 1 ? 1 : 1 + Math.pow(2, -10 * p) * Math.sin((0.5 * p - 0.075) * 2 * Math.PI / 0.3);
  const shrink = 1 - 0.2 * elastic(Math.min(1, t / 400));
  const fillA = Math.max(0, 1 - t / 150);
  if (fillA > 0) {
    g.globalAlpha = fillA * alpha;
    const body = circleBody(colour, k);
    g.drawImage(body, x - body.width / 2, y - body.height / 2);
  }
  const gradA = t < 12 ? 1 : Math.max(0, 1 - (t - 92) / 150);
  if (gradA > 0) {
    g.globalAlpha = gradA * alpha;
    disc(g, x, y, OUTER * k * shrink, t > 12 ? '#fff' : rgb(colour));
  }
  const bA = Math.max(0, 1 - t / 800);
  g.globalAlpha = bA * alpha * 0.5;
  g.beginPath(); g.arc(x, y, (128 * shrink - BORDER) / 2 * k + BORDER * k / 2, 0, Math.PI * 2);
  g.lineWidth = BORDER * k; g.strokeStyle = rgb(colour); g.stroke();
  g.globalAlpha = 1;
}

/** Approach circle uses the default lazer texture (res/Textures/Gameplay/osu/approachcircle.png). */
const approachTex = new Image(); approachTex.src = 'res/Textures/Gameplay/osu/approachcircle.png';
const tintCache = new Map();
function tintedApproach(colour) {
  const key = colour.join(',');
  let c = tintCache.get(key);
  if (c || !approachTex.naturalWidth) return c;
  c = document.createElement('canvas'); c.width = approachTex.naturalWidth; c.height = approachTex.naturalHeight;
  const g = c.getContext('2d'); g.drawImage(approachTex, 0, 0);
  g.globalCompositeOperation = 'multiply'; g.fillStyle = rgb(colour); g.fillRect(0, 0, c.width, c.height);
  g.globalCompositeOperation = 'destination-in'; g.drawImage(approachTex, 0, 0);
  tintCache.set(key, c);
  return c;
}
export function drawApproach(g, x, y, k, colour, scale, alpha) {
  const t = tintedApproach(colour);
  if (!t) return;
  const d = 128 * k * scale;
  g.globalAlpha = alpha; g.drawImage(t, x - d / 2, y - d / 2, d, d); g.globalAlpha = 1;
}

/** Slider body: dark fill (Darken 4) with a combo-coloured border; path radius = OUTER/2. */
export function sliderBody(g, trace, k, colour) {
  const r = OUTER / 2 * k;
  g.lineCap = 'round'; g.lineJoin = 'round';
  trace(); g.strokeStyle = rgb(colour); g.lineWidth = r * 2; g.stroke();
  trace(); g.strokeStyle = rgb(darken(colour, 4)); g.lineWidth = (r - GRADIENT * k) * 2; g.stroke();
}

export function drawBall(g, x, y, k, colour, rot) {
  const d = OUTER * k;
  g.save(); g.translate(x, y);
  disc(g, 0, 0, d, vgrad(g, 0, d, rgb(colour), rgb(darken(colour, 0.5))));
  g.beginPath(); g.arc(0, 0, (d - GRADIENT * k) / 2, 0, Math.PI * 2); g.lineWidth = GRADIENT * k; g.strokeStyle = '#fff'; g.stroke();
  g.rotate(rot);
  g.fillStyle = '#fff'; g.font = `900 ${48 * k * 0.8}px FontAwesome`; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.scale(0.75, 1); g.fillText('', 0, 2 * k);
  g.restore(); g.textAlign = 'left'; g.textBaseline = 'alphabetic';
}
export function drawFollow(g, x, y, k, colour, scale, alpha) {
  const d = OUTER * k * scale;
  g.globalAlpha = alpha * 0.3;
  disc(g, x, y, d, vgrad(g, y, d, rgb(colour), rgb(darken(colour, 0.5))));
  g.globalAlpha = alpha;
  g.beginPath(); g.arc(x, y, d / 2 - 2 * k, 0, Math.PI * 2); g.lineWidth = 4 * k; g.strokeStyle = vgrad(g, y, d, rgb(colour), rgb(darken(colour, 0.5))); g.stroke();
  g.globalAlpha = 1;
}
export function drawReverse(g, x, y, k, colour, rot, pulse, alpha) {
  g.save(); g.translate(x, y); g.globalAlpha = alpha;
  const d = OUTER * k;
  disc(g, 0, 0, d, '#fff');
  g.rotate(rot); g.scale(pulse, pulse);
  g.fillStyle = rgb(darken(colour, 4)); g.font = `900 ${26 * k}px FontAwesome`; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText('', 0, 1 * k);
  g.restore(); g.globalAlpha = 1; g.textAlign = 'left'; g.textBaseline = 'alphabetic';
}
export function drawTick(g, x, y, k, colour, alpha) {
  g.globalAlpha = alpha;
  g.beginPath(); g.arc(x, y, 8 * k, 0, Math.PI * 2); g.lineWidth = 3 * k; g.strokeStyle = '#fff'; g.stroke();
  g.globalAlpha = 1;
}

/** Argon cursor: pink gradient ring with a darker inner fill and a white centre dot. */
export function drawCursor(g, x, y, s, pressed) {
  const R = 30 * s * (pressed ? 1.2 : 1);
  g.save(); g.translate(x, y);
  g.beginPath(); g.arc(0, 0, R, 0, Math.PI * 2); g.fillStyle = 'rgba(100,39,57,0.6)'; g.fill();
  const gr = g.createLinearGradient(0, -R, 0, R); gr.addColorStop(0, '#FC618F'); gr.addColorStop(1, '#BB1A41');
  g.beginPath(); g.arc(0, 0, R - 3 * s, 0, Math.PI * 2); g.lineWidth = 6 * s; g.strokeStyle = gr; g.stroke();
  g.beginPath(); g.arc(0, 0, R - 7 * s, 0, Math.PI * 2); g.lineWidth = 2 * s; g.strokeStyle = 'rgba(255,255,255,0.8)'; g.stroke();
  g.shadowColor = 'rgba(171,255,255,0.4)'; g.shadowBlur = 20 * s;
  g.beginPath(); g.arc(0, 0, 6 * s, 0, Math.PI * 2); g.fillStyle = '#fff'; g.fill();
  g.restore();
}

export const RESULT_COLOUR = { 300: '#66ccff', 100: '#88b300', 50: '#ffcc22', 0: '#ed1121', 320: '#99eeff', 200: '#b3d944' };
export const RESULT_NAME = { 300: 'GREAT', 100: 'OK', 50: 'MEH', 0: 'MISS', 320: 'PERFECT', 200: 'GOOD' };
/** Judgement text (ArgonJudgementPiece: bold 20, scale 1.6→1.2 then fade). */
export function drawJudgement(g, x, y, k, r, t) {
  if (t > 800) return;
  const miss = r === 0;
  const scale = miss ? 1.6 - 0.4 * Math.min(1, t / 100) + 0.2 * Math.min(1, t / 1800) : 1.6 - 0.6 * Math.min(1, t / 100);
  const a = 1 - t / 800;
  g.globalAlpha = Math.max(0, a);
  g.fillStyle = RESULT_COLOUR[r]; g.font = `700 ${20 * k * scale}px Torus`; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.shadowColor = 'rgba(0,0,0,0.4)'; g.shadowBlur = 6;
  g.fillText(RESULT_NAME[r], x, y + (miss ? t / 800 * 20 * k : 0));
  g.shadowBlur = 0; g.globalAlpha = 1; g.textAlign = 'left'; g.textBaseline = 'alphabetic';
}

/** ArgonSpinner (simplified): disc with tick marks, progress arc and spin counter. */
export function drawSpinner(g, cx, cy, S, progress, rot, alpha, spins, bonus) {
  const R = 192 * 0.9 * S * 0.5;
  g.save(); g.translate(cx, cy); g.globalAlpha = alpha;
  g.beginPath(); g.arc(0, 0, R, 0, Math.PI * 2); g.fillStyle = 'rgba(0,0,0,0.5)'; g.fill();
  g.lineWidth = 6 * S; g.strokeStyle = 'rgba(255,255,255,0.25)'; g.stroke();
  g.beginPath(); g.arc(0, 0, R, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * progress); g.strokeStyle = progress >= 1 ? '#66ccff' : '#fff'; g.lineWidth = 6 * S; g.stroke();
  g.rotate(rot);
  for (let i = 0; i < 12; i++) {
    g.rotate(Math.PI / 6);
    g.fillStyle = progress >= 1 ? 'rgba(102,204,255,0.9)' : 'rgba(255,255,255,0.6)';
    g.fillRect(-2 * S, -R + 14 * S, 4 * S, 14 * S);
  }
  g.restore();
  g.globalAlpha = alpha; g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.font = `300 ${36 * S}px Torus`; g.fillText(String(spins), cx, cy - 4 * S);
  g.font = `600 ${12 * S}px Torus`; g.fillStyle = 'rgba(255,255,255,0.7)'; g.fillText('SPINS', cx, cy + 22 * S);
  if (bonus) { g.font = `700 ${28 * S}px Torus`; g.fillStyle = '#fff'; g.fillText(`+${bonus}`, cx, cy + R * 0.55); }
  g.globalAlpha = 1; g.textAlign = 'left'; g.textBaseline = 'alphabetic';
}

// ---------------- Argon HUD (counter digits are textures in res/Textures/Gameplay/Fonts) ----------------
const counter = {};
for (const n of ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', 'dot', 'percentage', 'x', 'wireframes']) {
  const i = new Image(); i.src = `res/Textures/Gameplay/Fonts/argon-counter-${n}.png`; counter[n] = i;
}
const map = { '.': 'dot', '%': 'percentage', x: 'x' };
/** Draw argon counter text. Returns width. ghost: number of leading wireframe digits. */
export function drawCounter(g, text, x, y, h, { align = 'left', alpha = 1, wire = 0 } = {}) {
  const chars = [...String(text)].map(c => counter[map[c] || c]).filter(i => i && i.naturalWidth);
  const ref = counter['0'];
  if (!ref.naturalWidth) return 0;
  const s = h / ref.naturalHeight;
  const spacing = -2 * s;
  const digitW = ref.naturalWidth * s + spacing;
  const totalReal = chars.reduce((w, i) => w + i.naturalWidth * s + spacing, 0);
  const total = Math.max(totalReal, wire * digitW);
  let cx = align === 'right' ? x - total : align === 'center' ? x - total / 2 : x;
  if (wire && counter.wireframes.naturalWidth) {
    g.globalAlpha = alpha * 0.15;
    for (let i = 0; i < wire; i++) g.drawImage(counter.wireframes, cx + i * digitW, y, ref.naturalWidth * s, h);
  }
  g.globalAlpha = alpha;
  let px = cx + total - totalReal;
  for (const i of chars) { const w = i.naturalWidth * s; g.drawImage(i, px, y + (h - i.naturalHeight * s), w, i.naturalHeight * s); px += w + spacing; }
  g.globalAlpha = 1;
  return total;
}

/** ArgonHealthDisplay: long skewed bar top-left with a glow. */
export function drawHealth(g, x, y, w, h, health, hurt) {
  const skew = h * 0.5;
  const path = (len) => { g.beginPath(); g.moveTo(x + skew, y); g.lineTo(x + skew + len, y); g.lineTo(x + len, y + h); g.lineTo(x, y + h); g.closePath(); };
  path(w); g.fillStyle = 'rgba(0,0,0,0.35)'; g.fill();
  const len = Math.max(0, Math.min(1, health)) * w;
  if (len > 0) {
    const gr = g.createLinearGradient(x, 0, x + w, 0); gr.addColorStop(0, '#ffffff'); gr.addColorStop(1, '#d6efff');
    g.shadowColor = hurt > 0 ? `rgba(255,80,100,${hurt})` : 'rgba(170,230,255,0.9)'; g.shadowBlur = h * 2;
    path(len); g.fillStyle = gr; g.fill(); g.shadowBlur = 0;
  }
}
