// Shared look-and-feel helpers ported from osu!lazer: colours, overlay colour schemes,
// star-rating colours, easings, icons and the 1024x768 draw-size-preserving UI scale.
import { faChar } from './fonts.js';

export const $ = (s, el = document) => el.querySelector(s);
export const $$ = (s, el = document) => [...el.querySelectorAll(s)];
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const sleep = ms => new Promise(r => setTimeout(r, ms));
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// ---------- colours (osu.Game/Graphics/OsuColour.cs) ----------
export const C = {
  Pink: '#ff66aa', PinkLight: '#ff99cc', PinkDark: '#cc5288', PinkDarker: '#bb1177', Pink1: '#ff66ab',
  Purple: '#8866ee', PurpleLight: '#aa88ff', PurpleDark: '#6644cc', Purple1: '#8c66ff',
  Blue: '#66ccff', BlueLight: '#99eeff', BlueDark: '#44aadd', Blue1: '#66ccff',
  Yellow: '#ffcc22', YellowLight: '#ffdd55', Green: '#88b300', GreenLight: '#b3d944', Lime1: '#b2ff66', Lime: '#82ff05',
  Orange1: '#ffd966', DarkOrange1: '#ff9966', Red: '#ed1121', RedLight: '#ed7787',
};
export function gray(v) { const n = Math.round(v <= 1 && !Number.isInteger(v) ? v * 255 : v); return `rgb(${n},${n},${n})`; }

function hsl2rgb(h, s, l) {
  const a = s * Math.min(l, 1 - l);
  const f = n => { const k = (n + h * 12) % 12; return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)); };
  return [f(0), f(8), f(4)].map(v => Math.round(v * 255));
}
/** OverlayColourProvider(hue): returns an object of CSS colour strings. */
export function overlayColours(hue) {
  const c = (s, l) => `rgb(${hsl2rgb(hue / 360, s, l).join(',')})`;
  return {
    Colour0: c(1, .8), Colour1: c(1, .7), Colour2: c(.8, .6), Colour3: c(.6, .5), Colour4: c(.4, .3),
    Highlight1: c(1, .7), Highlight2: c(.5, .45), Content1: c(.4, 1), Content2: c(.4, .9),
    Light1: c(.4, .8), Light2: c(.4, .75), Light3: c(.4, .7), Light4: c(.4, .5),
    Dark1: c(.2, .35), Dark2: c(.2, .3), Dark3: c(.2, .25), Dark4: c(.2, .2), Dark5: c(.2, .15), Dark6: c(.2, .1),
    Foreground1: c(.1, .6), Background1: c(.1, .4), Background2: c(.1, .3), Background3: c(.1, .25), Background4: c(.1, .2), Background5: c(.1, .15), Background6: c(.1, .1),
  };
}
export const SCHEME = { Red: 0, Orange: 45, Lime: 90, Green: 125, Aquamarine: 160, Blue: 200, Purple: 255, Plum: 320, Pink: 333 };
/** Apply a colour scheme as CSS variables (--c-Background5 etc.) on an element. */
export function applyScheme(el, hue) {
  const o = overlayColours(hue);
  for (const [k, v] of Object.entries(o)) el.style.setProperty(`--c-${k}`, v);
}

const hex = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
const STAR = [[0.1, '#aaaaaa'], [0.1, '#4290fb'], [1.25, '#4fc0ff'], [2.0, '#4fffd5'], [2.5, '#7cff4f'], [3.3, '#f6f05c'], [4.2, '#ff8068'],
  [4.9, '#ff4e6f'], [5.8, '#c645b8'], [6.7, '#6563de'], [7.7, '#18158e'], [9.0, '#000000']];
const STAR_TEXT = [[9.0, '#f6f05c'], [9.9, '#ff8068'], [10.6, '#ff4e6f'], [11.5, '#c645b8'], [12.4, '#6563de']];
function sampleGradient(stops, v) {
  if (v <= stops[0][0]) return hex(stops[0][1]);
  for (let i = 0; i < stops.length - 1; i++) {
    const [a, ca] = stops[i], [b, cb] = stops[i + 1];
    if (v >= a && v <= b) {
      const t = b === a ? 1 : (v - a) / (b - a);
      const x = hex(ca), y = hex(cb);
      return x.map((n, k) => Math.round(n + (y[k] - n) * t));
    }
  }
  return hex(stops[stops.length - 1][1]);
}
export function starColour(sr) { return `rgb(${sampleGradient(STAR, Math.round(sr * 100) / 100).join(',')})`; }
export function starTextColour(sr) {
  if (sr < 6.5) return 'rgba(0,0,0,0.75)';
  return `rgb(${sampleGradient(STAR_TEXT, Math.round(sr * 100) / 100).join(',')})`;
}

// ---------- easings (osu.Framework Easing) as CSS linear() curves ----------
const EASE = {
  Out: t => t * (2 - t), In: t => t * t, InOutSine: t => .5 - .5 * Math.cos(Math.PI * t), OutSine: t => Math.sin(t * Math.PI / 2), InSine: t => 1 - Math.cos(t * Math.PI / 2),
  OutQuint: t => 1 - (1 - t) ** 5, OutQuart: t => 1 - (1 - t) ** 4, OutCubic: t => 1 - (1 - t) ** 3, InQuint: t => t ** 5, InCubic: t => t ** 3, InOutQuint: t => t < .5 ? 16 * t ** 5 : 1 - (-2 * t + 2) ** 5 / 2,
  OutExpo: t => t === 1 ? 1 : 1 - 2 ** (-10 * t), InExpo: t => t === 0 ? 0 : 2 ** (10 * t - 10), InOutCubic: t => t < .5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2,
  OutElastic: t => t === 0 ? 0 : t === 1 ? 1 : 2 ** (-10 * t) * Math.sin((t - 0.075) * (2 * Math.PI) / 0.3) + 1,
  OutElasticHalf: t => t === 0 ? 0 : t === 1 ? 1 : 2 ** (-10 * t) * Math.sin((.5 * t - 0.075) * (2 * Math.PI) / 0.3) + 1,
  OutBack: t => 1 + 2.70158 * (t - 1) ** 3 + 1.70158 * (t - 1) ** 2,
};
export const ease = EASE;
export function installEasings() {
  let css = ':root{';
  for (const [k, f] of Object.entries(EASE)) {
    const n = /Elastic|Back/.test(k) ? 60 : 24;
    css += `--e-${k}:linear(${Array.from({ length: n + 1 }, (_, i) => +f(i / n).toFixed(4)).join(',')});`;
  }
  const st = document.createElement('style'); st.textContent = css + '}'; document.head.appendChild(st);
}

// ---------- icons ----------
// OsuIcon textures live in res/Textures/Icons; FontAwesome glyphs come from the traced font.
export function osuIcon(name, size = 20, extra = '') {
  const u = `url('res/Textures/Icons/${name}.png')`;
  return `<i class="oi ${extra}" style="--s:${size}px;-webkit-mask-image:${u};mask-image:${u}"></i>`;
}
export function fa(name, size = 16, extra = '') { return `<i class="fa ${extra}" style="font-size:${size}px">${faChar(name)}</i>`; }

// ---------- UI scaling (DrawSizePreservingFillContainer, target 1024x768, strategy Minimum) ----------
export const view = { s: 1, w: 1024, h: 768 };
export function layoutUI() {
  const W = window.innerWidth, H = window.innerHeight;
  const s = Math.min(W / 1024, H / 768);
  view.s = s; view.w = W / s; view.h = H / s;
  const ui = document.getElementById('ui');
  ui.style.width = `${view.w}px`; ui.style.height = `${view.h}px`; ui.style.transform = `scale(${s})`;
  document.documentElement.style.setProperty('--vw', `${view.w}px`);
  document.documentElement.style.setProperty('--vh', `${view.h}px`);
}

/** Convert a page pointer position to UI units. */
export function toUI(x, y) { return [x / view.s, y / view.s]; }

/** Element.animate helper with lazer easing names. Returns the Animation. */
export function anim(el, keyframes, duration, easing = 'Out', opts = {}) {
  if (!el) return null;
  const e = EASE[easing] ? `var(--e-${easing})` : easing;
  const a = el.animate(keyframes, { duration, easing: 'linear', fill: 'forwards', ...opts });
  // CSS custom properties are not allowed for WAAPI easing, so resolve the linear() string
  const curve = getComputedStyle(document.documentElement).getPropertyValue(`--e-${easing}`).trim();
  if (curve) a.effect.updateTiming({ easing: curve });
  return a;
}

export function fmtTime(ms) { ms = Math.max(0, ms); const s = Math.floor(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; }
