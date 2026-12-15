// Things shared by the osu! and osu!mania players.
import { ctx, loadBuffer, playSample, Track, ui } from './audio.js';
import { settings } from './settings.js';
import * as skin from './skin.js';
import { findFile } from './library.js';
import * as A from './argon.js';
import { sampleSetName } from './beatmap.js';

export const MOD_MULT = { NF: 0.5, EZ: 0.5, HT: 0.3, HR: 1.06, DT: 1.12, HD: 1.06, AT: 1 };

export function modMultiplier(mods) {
  let m = 1;
  for (const k of Object.keys(mods)) if (mods[k] && MOD_MULT[k]) m *= MOD_MULT[k];
  return m;
}

export function rankFor(acc, misses, mods, ruleset = 0) {
  let r;
  if (acc >= 1) r = 'X';
  else if (acc >= 0.95) r = 'S';
  else if (acc >= 0.9) r = 'A';
  else if (acc >= 0.8) r = 'B';
  else if (acc >= 0.7) r = 'C';
  else r = 'D';
  if (ruleset === 0 && misses > 0 && (r === 'X' || r === 'S')) r = 'A';
  if (mods.HD && (r === 'X' || r === 'S')) r += 'H';
  return r;
}

// ---------------- canvas ----------------
export function fitCanvas(canvas) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = Math.round(canvas.clientWidth * dpr), h = Math.round(canvas.clientHeight * dpr);
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  return { w, h, dpr };
}

// tinted texture cache (combo colours)
const tintCache = new Map();
export function tinted(t, rgb) {
  if (!t) return null;
  const key = `${t.img.src}|${rgb.join(',')}`;
  let c = tintCache.get(key);
  if (c) return c;
  c = document.createElement('canvas');
  c.width = t.img.naturalWidth; c.height = t.img.naturalHeight;
  const g = c.getContext('2d');
  g.drawImage(t.img, 0, 0);
  g.globalCompositeOperation = 'multiply';
  g.fillStyle = `rgb(${rgb[0]},${rgb[1]},${rgb[2]})`;
  g.fillRect(0, 0, c.width, c.height);
  g.globalCompositeOperation = 'destination-in';
  g.drawImage(t.img, 0, 0);
  const out = { img: c, d: t.d };
  tintCache.set(key, out);
  return out;
}
export function clearTintCache() { tintCache.clear(); }

/** Draw a texture centered at (x,y) with its natural size × scale. */
export function drawTex(g, t, x, y, scale = 1, { rot = 0, alpha = 1, ox = 0.5, oy = 0.5 } = {}) {
  if (!t || alpha <= 0) return;
  const w = (t.img.naturalWidth || t.img.width) / t.d * scale;
  const h = (t.img.naturalHeight || t.img.height) / t.d * scale;
  g.globalAlpha = Math.min(1, alpha);
  if (rot) {
    g.save(); g.translate(x, y); g.rotate(rot); g.drawImage(t.img, -w * ox, -h * oy, w, h); g.restore();
  } else g.drawImage(t.img, x - w * ox, y - h * oy, w, h);
  g.globalAlpha = 1;
}

/** Draw a string with the skin's digit font (prefix "score" or "default"). Returns width. */
export function drawDigits(g, prefix, text, x, y, height, { align = 'left', alpha = 1, overlap = 0 } = {}) {
  const map = { ',': 'comma', '.': 'dot', '%': 'percent', x: 'x' };
  const chars = [...String(text)].map(c => skin.tex(`${prefix}-${map[c] || c}`)).filter(Boolean);
  if (!chars.length) return 0;
  const ref = skin.tex(`${prefix}-0`) || chars[0];
  const s = height / (ref.img.naturalHeight / ref.d);
  let total = 0;
  for (const t of chars) total += t.img.naturalWidth / t.d * s - overlap * s;
  total += overlap * s;
  let cx = align === 'right' ? x - total : align === 'center' ? x - total / 2 : x;
  g.globalAlpha = alpha;
  for (const t of chars) {
    const w = t.img.naturalWidth / t.d * s, h = t.img.naturalHeight / t.d * s;
    g.drawImage(t.img, cx, y, w, h);
    cx += w - overlap * s;
  }
  g.globalAlpha = 1;
  return total;
}

export const HUD_TEXTURES = [
  ...'0123456789'.split('').map(n => `score-${n}`), 'score-comma', 'score-dot', 'score-percent', 'score-x',
  'scorebar-bg', 'scorebar-colour', 'scorebar-marker', 'ranking-XH-small', 'ranking-X-small', 'ranking-SH-small', 'ranking-S-small',
  'ranking-A-small', 'ranking-B-small', 'ranking-C-small', 'ranking-D-small',
];

// ---------------- clock ----------------
/** Song clock that compensates for the browser's output latency. */
export function songTime(track) {
  const lat = Math.min(0.25, (ctx.outputLatency || 0) + (ctx.baseLatency || 0));
  return track.time() - lat * 1000 * track.rate - settings.offset;
}

// ---------------- hit sounds ----------------
const SAMPLE_BASE = () => skin.mode() === 'argon' ? 'res/Samples/Gameplay/Argon/' : 'res/Samples/Gameplay/';
export class HitSounds {
  constructor(files) { this.files = files; this.buffers = new Map(); }
  async load() {
    const names = [];
    for (const set of ['normal', 'soft', 'drum'])
      for (const s of ['hitnormal', 'hitclap', 'hitwhistle', 'hitfinish', 'slidertick']) names.push(`${set}-${s}`);
    await Promise.all(names.map(async n => {
      try {
        const ub = skin.userSample(n);
        this.buffers.set(n, ub ? await loadBuffer(ub) : await loadBuffer(`${SAMPLE_BASE()}${n}.wav`));
      } catch { /* missing */ }
    }));
    const extra = skin.mode() === 'argon'
      ? { spinnerspin: 'Argon/spinnerspin.wav', spinnerbonus: 'Argon/spinnerbonus.wav', failsound: 'Argon/failsound.wav', combobreak: 'Argon/combobreak.wav', restart: 'restart.wav' }
      : { spinnerspin: 'spinnerspin.wav', spinnerbonus: 'spinnerbonus.wav', failsound: 'failsound.wav', combobreak: 'combobreak.mp3', restart: 'restart.wav' };
    for (const [n, f] of Object.entries(extra)) {
      try { const ub = skin.userSample(n); this.buffers.set(n, ub ? await loadBuffer(ub) : await loadBuffer(`res/Samples/Gameplay/${f}`)); } catch { /* */ }
    }
    // beatmap-provided custom samples
    const re = /^(?:.*\/)?((normal|soft|drum)-(hit\w+|slider\w+?)(\d*))\.(wav|ogg|mp3)$/;
    await Promise.all(Object.keys(this.files).map(async k => {
      const m = re.exec(k);
      if (!m) return;
      try {
        const blob = this.files[k];
        if (blob.size < 100) { this.buffers.set(`map:${m[1]}`, null); return; }
        this.buffers.set(`map:${m[1]}`, await loadBuffer(blob));
      } catch { /* undecodable */ }
    }));
  }
  get(name, index) {
    if (index >= 1) {
      const key = `map:${name}${index > 1 ? index : ''}`;
      if (this.buffers.has(key)) return this.buffers.get(key);
    }
    return this.buffers.get(name);
  }
  /** Play an osu! hitsound bitmask. sample = [normalSet, additionSet, index, volume] */
  play(hitsound, sample, timing, pan = 0) {
    const normalSet = (sample && sample[0]) || timing.sampleSet;
    const addSet = (sample && sample[1]) || normalSet;
    const index = (sample && sample[2]) || timing.sampleIndex;
    const vol = ((sample && sample[3]) || timing.volume) / 100;
    const n = sampleSetName(normalSet), a = sampleSetName(addSet);
    playSample(this.get(`${n}-hitnormal`, index), vol, { pan });
    if (hitsound & 2) playSample(this.get(`${a}-hitwhistle`, index), vol * 0.85, { pan });
    if (hitsound & 4) playSample(this.get(`${a}-hitfinish`, index), vol, { pan });
    if (hitsound & 8) playSample(this.get(`${a}-hitclap`, index), vol * 0.85, { pan });
  }
  tick(timing, pan = 0) {
    const n = sampleSetName(timing.sampleSet);
    playSample(this.get(`${n}-slidertick`, timing.sampleIndex), timing.volume / 100 * 0.8, { pan });
  }
  fx(name, vol = 1) { return playSample(this.buffers.get(name), vol); }
}

// ---------------- music / background ----------------
export async function loadMusic(files, audioName, rate) {
  const blob = findFile(files, audioName);
  if (!blob) throw new Error(`Audio file "${audioName}" is missing from this beatmap.`);
  const buf = await loadBuffer(blob);
  return new Track(buf, { rate });
}

export async function loadBackground(files, name) {
  const blob = findFile(files, name);
  if (!blob) return null;
  try { return await createImageBitmap(blob); } catch { return null; }
}

export function drawBackground(g, bg, w, h, dim) {
  g.fillStyle = '#000'; g.fillRect(0, 0, w, h);
  if (!bg) return;
  const s = Math.max(w / bg.width, h / bg.height);
  const bw = bg.width * s, bh = bg.height * s;
  g.globalAlpha = 1 - dim;
  g.drawImage(bg, (w - bw) / 2, (h - bh) / 2, bw, bh);
  g.globalAlpha = 1;
}

// ---------------- health ----------------
/**
 * Find a drain rate (per ms) so that a perfect play never dips below a target that
 * depends on HP (like lazer's DrainingHealthProcessor).
 */
export function computeDrainRate(events, breaks, hp, start, end) {
  const target = hp > 5 ? 0.7 + (0.3 - 0.7) * (hp - 5) / 5 : 0.95 - (0.95 - 0.7) * hp / 5;
  const inBreak = (a, b) => breaks.reduce((s, br) => s + Math.max(0, Math.min(b, br.end) - Math.max(a, br.start)), 0);
  let lo = 0, hi = 0.002;
  for (let it = 0; it < 30; it++) {
    const rate = (lo + hi) / 2;
    let health = 1, last = start, min = 1;
    for (const e of events) {
      const dt = (e.time - last) - inBreak(last, e.time);
      health -= Math.max(0, dt) * rate;
      min = Math.min(min, health);
      health = Math.min(1, health + e.gain);
      last = e.time;
    }
    if (min < target) hi = rate; else lo = rate;
  }
  return lo;
}

// ---------------- overlays ----------------
export function overlay(html, cls = '') {
  const el = document.createElement('div');
  el.className = `play-overlay ${cls}`;
  el.innerHTML = html;
  document.getElementById('ui').appendChild(el);
  el.querySelectorAll('button').forEach(b => {
    b.addEventListener('pointerenter', () => ui('UI/default-hover', 0.4));
  });
  return el;
}

export function pauseMenu({ title = 'paused', subtitle = 'you\'re not going anywhere', onContinue, onRetry, onQuit, failed = false }) {
  const btn = (a, label, col) => `<button class="gm-btn" data-a="${a}" style="--col:${col}"><span class="gm-glow"></span><span class="gm-in"><span>${label}</span></span></button>`;
  const el = overlay(`<div class="gm-box">
      <h2>${title}</h2><p>${subtitle}</p>
      ${failed ? '' : btn('continue', 'Continue', '#88b300')}
      ${btn('retry', 'Retry', '#ffcc22')}
      ${btn('quit', 'Quit', '#ed1121')}
      <div class="gm-retries">${failed ? '' : 'you\'ve retried 0 times'}</div>
    </div>`, failed ? 'gm failed' : 'gm');
  ui(failed ? 'UI/overlay-big-pop-in' : 'UI/overlay-pop-in', 0.5);
  el.querySelectorAll('.gm-btn').forEach((b, i) => { b.style.animationDelay = `${i * 50}ms`; });
  el.addEventListener('click', e => {
    const a = e.target.closest('button')?.dataset.a;
    if (!a) return;
    ui('UI/default-select', 0.5);
    el.remove();
    if (a === 'continue') onContinue();
    if (a === 'retry') onRetry();
    if (a === 'quit') onQuit();
  });
  const onKey = ev => {
    if (!el.isConnected) { window.removeEventListener('keydown', onKey, true); return; }
    if (ev.code === 'Escape' && !failed) { ev.stopPropagation(); ev.preventDefault(); el.querySelector('[data-a="continue"]').click(); }
    if (ev.code === 'Backquote') { ev.stopPropagation(); ev.preventDefault(); el.querySelector('[data-a="retry"]').click(); }
  };
  window.addEventListener('keydown', onKey, true);
  return el;
}

/** Argon HUD shared by the osu! player: health top-left, score/accuracy top-right, combo bottom-left, song progress bottom. */
export function drawHudCommon(p, t, now) {
  const g = p.g, W = p.W, H = p.H, hs = p.hs;
  A.drawHealth(g, 20 * hs, 20 * hs, Math.min(W * 0.32, 520 * hs), 10 * hs, p.health, 0);
  const r = p.result();
  const right = W - 20 * hs;
  A.drawCounter(g, String(r.score).padStart(7, '0'), right, 14 * hs, 40 * hs, { align: 'right', wire: 7 });
  A.drawCounter(g, (r.accuracy * 100).toFixed(2) + '%', right, 62 * hs, 20 * hs, { align: 'right' });
  const pop = Math.max(0, 1 - (now - p.comboPop) / 150);
  if (p.combo > 0) A.drawCounter(g, `${p.combo}x`, 20 * hs, H - 90 * hs - 6 * pop * hs, 46 * hs * (1 + 0.1 * pop), { wire: 0 });
  // ArgonSongProgress: thin line with elapsed portion
  const prog = Math.max(0, Math.min(1, (t - p.firstTime) / Math.max(1, p.lastTime - p.firstTime)));
  g.fillStyle = 'rgba(255,255,255,0.2)'; g.fillRect(20 * hs, H - 26 * hs, W - 40 * hs, 3 * hs);
  g.fillStyle = '#fff'; g.fillRect(20 * hs, H - 26 * hs, (W - 40 * hs) * prog, 3 * hs);
  g.font = `600 ${12 * hs}px Torus`; g.fillStyle = 'rgba(255,255,255,0.8)';
  const el = Math.max(0, t - p.firstTime), rem = Math.max(0, p.lastTime - t);
  const f = ms => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`;
  g.fillText(f(el), 20 * hs, H - 34 * hs); g.textAlign = 'right'; g.fillText(`-${f(rem)}`, W - 20 * hs, H - 34 * hs); g.textAlign = 'left';
  if (p.canSkip && p.canSkip()) {
    const sw = 210 * hs, sh = 60 * hs, sx = W - sw - 20 * hs, sy = H - sh - 60 * hs;
    p.skipRect = [sx, sy, sw, sh];
    g.save(); g.translate(sx + sw / 2, sy + sh / 2); g.transform(1, 0, -0.2, 1, 0, 0);
    g.fillStyle = 'rgba(102,68,204,0.9)'; g.beginPath(); g.roundRect(-sw / 2, -sh / 2, sw, sh, 10 * hs); g.fill(); g.restore();
    g.fillStyle = '#fff'; g.font = `600 ${22 * hs}px Torus`; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText('Skip', sx + sw / 2 - 12 * hs, sy + sh / 2); g.font = `900 ${18 * hs}px FontAwesome`; g.fillText('\uf050', sx + sw / 2 + 36 * hs, sy + sh / 2);
    g.textAlign = 'left'; g.textBaseline = 'alphabetic';
  } else p.skipRect = null;
  if (p.mods.AT) { g.fillStyle = 'rgba(255,255,255,0.7)'; g.font = `600 ${16 * hs}px Torus`; g.textAlign = 'center'; g.fillText('Watching autoplay', W / 2, 26 * hs); g.textAlign = 'left'; }
  if (settings.showFps) { g.fillStyle = '#9f9'; g.font = `${Math.round(14 * hs)}px Torus`; g.textAlign = 'right'; g.fillText(`${p.fps} fps`, W - 8 * hs, H - 44 * hs); g.textAlign = 'left'; }
}

export function formatScore(n) { return String(Math.round(n)).padStart(8, '0'); }
