import { settings, onSettingChange } from './settings.js';

const Ctx = window.AudioContext || window.webkitAudioContext;
export const ctx = new Ctx({ latencyHint: 'interactive' });

const master = ctx.createGain();
export const analyser = ctx.createAnalyser();
analyser.fftSize = 1024; analyser.smoothingTimeConstant = 0;
const musicGain = ctx.createGain();
const fxGain = ctx.createGain();
musicGain.connect(master); fxGain.connect(master); master.connect(ctx.destination);
musicGain.connect(analyser);

function applyVolumes() {
  master.gain.value = settings.masterVolume;
  musicGain.gain.value = settings.musicVolume;
  fxGain.gain.value = settings.effectVolume;
}
applyVolumes();
onSettingChange(applyVolumes);

export async function unlock() {
  if (ctx.state !== 'running') { try { await ctx.resume(); } catch { /* ignore */ } }
}

const cache = new Map();
export async function loadBuffer(src) {
  if (typeof src === 'string' && cache.has(src)) return cache.get(src);
  const p = (async () => {
    const data = typeof src === 'string' ? await (await fetch(src)).arrayBuffer() : await src.arrayBuffer();
    return await new Promise((res, rej) => ctx.decodeAudioData(data, res, rej));
  })();
  if (typeof src === 'string') cache.set(src, p);
  try { return await p; } catch (e) { if (typeof src === 'string') cache.delete(src); throw e; }
}

/** Fire-and-forget effect. */
export function playSample(buffer, volume = 1, { pan = 0, rate = 1 } = {}) {
  if (!buffer) return null;
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  src.playbackRate.value = rate;
  const g = ctx.createGain();
  g.gain.value = volume;
  let node = g;
  if (pan && ctx.createStereoPanner) {
    const p = ctx.createStereoPanner(); p.pan.value = Math.max(-1, Math.min(1, pan)); g.connect(p); node = p;
  }
  src.connect(g); node.connect(fxGain);
  src.start();
  return src;
}

const uiBuffers = {};
let sampleIndex = null;
/** Resolve a lazer sample name like "Menu/button-hover" to a file under res/Samples (wav/mp3/ogg). */
export function samplePath(name) {
  if (!sampleIndex) return `res/Samples/${name}.wav`;
  for (const ext of ['wav', 'mp3', 'ogg']) if (sampleIndex.has(`Samples/${name}.${ext}`)) return `res/Samples/${name}.${ext}`;
  return null;
}
export function setResourceIndex(list) { sampleIndex = new Set(list); }
export async function loadUiSamples(names) {
  await Promise.all(names.map(async n => { const p = samplePath(n); if (!p) return; try { uiBuffers[n] = await loadBuffer(p); } catch { /* optional */ } }));
}
export function uiBuffer(name) { return uiBuffers[name]; }
/** Play a UI sample by lazer name, e.g. ui('Menu/button-hover'). Loads on first use. */
export function ui(name, vol = 0.6, rate = 1) {
  const b = uiBuffers[name];
  if (b) return playSample(b, vol, { rate });
  loadUiSamples([name]).then(() => uiBuffers[name] && playSample(uiBuffers[name], vol, { rate }));
  return null;
}

/**
 * Music track with an accurate clock. time() returns song position in ms.
 */
export class Track {
  constructor(buffer, { rate = 1, loop = false } = {}) {
    this.buffer = buffer; this.rate = rate; this.loop = loop;
    this.src = null; this.startCtx = 0; this.startPos = 0; this.playing = false;
    this.gain = ctx.createGain(); this.gain.connect(musicGain);
    this.pausedAt = 0;
  }
  get duration() { return this.buffer ? this.buffer.duration * 1000 : 0; }
  /** Start playing so that song time `pos` (ms, may be negative) is now + delay. */
  play(pos = 0) {
    this.stopSource();
    const src = ctx.createBufferSource();
    src.buffer = this.buffer; src.playbackRate.value = this.rate; src.loop = this.loop;
    src.connect(this.gain);
    const now = ctx.currentTime + 0.03;
    if (pos < 0) src.start(now + (-pos / 1000) / this.rate, 0);
    else src.start(now, Math.min(pos / 1000, this.buffer.duration));
    this.src = src; this.startCtx = now; this.startPos = pos; this.playing = true;
    src.onended = () => { if (this.src === src && !this.loop) this.playing = false; };
  }
  time() {
    if (!this.playing && !this.src) return this.pausedAt;
    const t = this.startPos + (ctx.currentTime - this.startCtx) * 1000 * this.rate;
    if (this.loop && this.buffer) return ((t % this.duration) + this.duration) % this.duration;
    return t;
  }
  stopSource() {
    if (this.src) { try { this.src.onended = null; this.src.stop(); } catch { /* already stopped */ } this.src.disconnect(); this.src = null; }
  }
  stop() { this.pausedAt = this.time(); this.stopSource(); this.playing = false; }
  fadeOut(ms = 400) {
    const g = this.gain.gain; g.cancelScheduledValues(ctx.currentTime);
    g.setValueAtTime(g.value, ctx.currentTime); g.linearRampToValueAtTime(0, ctx.currentTime + ms / 1000);
    setTimeout(() => this.stop(), ms + 20);
  }
  setVolume(v) { this.gain.gain.value = v; }
  dispose() { this.stopSource(); this.gain.disconnect(); }
}
