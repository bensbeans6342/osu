// MusicController equivalent: owns the current menu/preview track and exposes beat timing + amplitudes.
import { ctx, analyser, loadBuffer, Track } from './audio.js';
import { parse } from './beatmap.js';
import * as lib from './library.js';

const listeners = new Set();
const freq = new Uint8Array(analyser.frequencyBinCount);

export const music = {
  track: null, meta: null, timing: [], beatmapKey: null, token: 0,

  onChange(f) { listeners.add(f); return () => listeners.delete(f); },

  /** Play audio from beatmap files at a position (ms). meta: {title, artist, titleUnicode, artistUnicode} */
  async playFromFiles(files, osuFile, { key = null, from = null, loop = true, fadeIn = 0 } = {}) {
    if (key && key === this.beatmapKey && this.track && this.track.playing) return;
    const token = ++this.token;
    const text = await files[osuFile].text();
    const bm = parse(text, { headerOnly: true });
    const blob = lib.findFile(files, bm.general.AudioFilename);
    if (!blob) return;
    const buf = await loadBuffer(blob);
    if (token !== this.token) return;
    this.stop(300);
    const t = new Track(buf, { loop });
    const start = from ?? (bm.general.PreviewTime > 0 ? bm.general.PreviewTime : buf.duration * 400);
    t.play(start);
    if (fadeIn) { t.setVolume(0); t.gain.gain.linearRampToValueAtTime(1, ctx.currentTime + fadeIn / 1000); }
    this.track = t; this.beatmapKey = key;
    this.timing = bm.timing;
    this.meta = { title: bm.metadata.Title, artist: bm.metadata.Artist, titleUnicode: bm.metadata.TitleUnicode, artistUnicode: bm.metadata.ArtistUnicode };
    listeners.forEach(f => f(this.meta));
  },

  stop(fade = 300) {
    if (this.track) { const t = this.track; this.track = null; if (fade) t.fadeOut(fade); else t.dispose(); }
    this.beatmapKey = null;
  },

  time() { return this.track ? this.track.time() : 0; },
  playing() { return !!(this.track && this.track.playing); },

  /** Current timing state: { beatLength, beatIndex, phase, kiai, meter } */
  beat() {
    const t = this.time();
    const tps = this.timing;
    let red = null, eff = null;
    for (const tp of tps) { if (tp.time > t) break; if (tp.uninherited) red = tp; eff = tp; }
    if (!red) red = tps.find(x => x.uninherited) || { time: 0, beatLength: 1000, meter: 4 };
    const bl = red.beatLength > 0 ? red.beatLength : 1000;
    const rel = t - red.time;
    const beatIndex = Math.floor(rel / bl);
    return { beatLength: bl, beatIndex, phase: (rel - beatIndex * bl) / bl, kiai: !!(eff && eff.kiai), meter: red.meter || 4, time: t };
  },

  /** 0..1 amplitude of the current output (ChannelAmplitudes.Maximum-ish). */
  amplitude() {
    if (!this.playing()) return 0;
    analyser.getByteFrequencyData(freq);
    let m = 0; for (let i = 0; i < 64; i++) m = Math.max(m, freq[i]);
    return m / 255;
  },
  /** 256 frequency amplitudes 0..1 (like FrequencyAmplitudes). */
  spectrum(out) {
    analyser.getByteFrequencyData(freq);
    for (let i = 0; i < 256; i++) out[i] = this.playing() ? freq[i] / 255 : 0;
    return out;
  },
};

/** Load a beatmap archive that ships with the game (untouched .osz from the resources). */
const oszCache = new Map();
export async function loadBundledOsz(name) {
  if (oszCache.has(name)) return oszCache.get(name);
  const p = (async () => {
    const zip = await window.JSZip.loadAsync(await (await fetch(`res/Tracks/${name}`)).blob());
    const files = {};
    await Promise.all(Object.values(zip.files).filter(f => !f.dir).map(async f => { files[lib.norm(f.name)] = await f.async('blob'); }));
    return files;
  })();
  oszCache.set(name, p);
  return p;
}
