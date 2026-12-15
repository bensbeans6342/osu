// osu! (standard) gameplay: circles, sliders, spinners, classic scoring, autoplay.
import { processOsu, pathAt, rateOf, applyMods, diffRange } from './beatmap.js';
import { settings } from './settings.js';
import * as skin from './skin.js';
import * as A from './argon.js';
import { drawHudCommon } from './play-common.js';
import { ui } from './audio.js';
import {
  fitCanvas, tinted, drawTex, drawDigits, HUD_TEXTURES, songTime, HitSounds, loadMusic, loadBackground, drawBackground,
  computeDrainRate, pauseMenu, modMultiplier, rankFor, clearTintCache,
} from './play-common.js';

const OSU_TEX = [
  'hitcircle', 'hitcircleoverlay', 'approachcircle', 'sliderfollowcircle', 'sliderscorepoint', 'reversearrow', 'followpoint',
  'hit0', 'hit50', 'hit100', 'hit300', 'lighting', 'cursor', 'cursormiddle', 'cursortrail',
  'spinner-glow', 'spinner-bottom', 'spinner-top', 'spinner-middle', 'spinner-middle2', 'spinner-clear', 'spinner-spin',
  'spinner-approachcircle', 'sliderendcircle', 'sliderendcircleoverlay',
  ...'0123456789'.split('').map(n => `default-${n}`),
];

const GAIN = { 300: 0.05, 100: 0.02, 50: 0.004, tick: 0.02, spin: 0.01 };
const HIT_FADE = 240;

export class OsuPlayer {
  constructor({ canvas, bm, files, mods, onFinish, onQuit, onRetry }) {
    Object.assign(this, { canvas, bm, files, mods, onFinish, onQuit, onRetry });
    this.g = canvas.getContext('2d');
    this.rate = rateOf(mods);
    this.alive = true;
    this.cursor = { x: 256, y: 192 };
    this.trail = [];
    this.held = 0; this.autoHeld = false;
    this.popups = []; this.lights = [];
    this.combo = 0; this.maxCombo = 0; this.score = 0;
    this.counts = { 300: 0, 100: 0, 50: 0, 0: 0 };
    this.health = 1;
    this.comboPop = 0;
    this.paused = false; this.failed = false; this.finished = false;
    this.bodyCache = new Map();
    this.frames = 0; this.fpsT = performance.now(); this.fps = 0;
  }

  async load(progress = () => {}) {
    if (!this.bm.hasColours && skin.skinInfo.comboColours) this.bm.colours = skin.skinInfo.comboColours.map(c => c.slice());
    const P = processOsu(this.bm, this.mods);
    Object.assign(this, P);
    if (!this.objects.length) throw new Error('This difficulty has no hit objects.');
    progress('Loading skin…');
    await skin.preload([...OSU_TEX, ...HUD_TEXTURES]);
    await skin.preloadAnim('sliderb', 30);
    progress('Loading sounds…');
    this.sounds = new HitSounds(this.files);
    await this.sounds.load();
    progress('Loading music…');
    this.track = await loadMusic(this.files, this.bm.general.AudioFilename, this.rate);
    this.bg = await loadBackground(this.files, this.bm.background);
    this.setupScoring();
    this.firstTime = this.objects[0].time;
    this.lastTime = Math.max(...this.objects.map(o => o.endTime));
    this.hidden = !!this.mods.HD;
  }

  setupScoring() {
    const d = this.diff;
    const objs = this.objects;
    const first = objs[0].time, last = Math.max(...objs.map(o => o.endTime));
    const breakTime = this.bm.breaks.reduce((s, b) => s + (b.end - b.start), 0);
    const drainTime = Math.max(1, (last - first - breakTime) / 1000);
    this.diffMult = Math.round((d.HPDrainRate + d.CircleSize + d.OverallDifficulty + Math.max(0, Math.min(16, objs.length / drainTime * 8))) / 38 * 5);
    this.modMult = modMultiplier(this.mods);
    this.missPenalty = diffRange(d.HPDrainRate, 0.03, 0.125, 0.2);
    const ev = [];
    for (const o of objs) {
      if (o.kind === 'circle') ev.push({ time: o.time, gain: GAIN[300] });
      else if (o.kind === 'slider') {
        ev.push({ time: o.time, gain: GAIN.tick });
        for (const n of o.nested) ev.push({ time: n.time, gain: GAIN.tick });
        ev.push({ time: o.tailTime, gain: GAIN.tick });
        ev.push({ time: o.endTime, gain: GAIN[300] });
      } else ev.push({ time: o.endTime, gain: GAIN[300] });
    }
    ev.sort((a, b) => a.time - b.time);
    this.drainRate = computeDrainRate(ev, this.bm.breaks, d.HPDrainRate, first, last);
    for (const o of objs) {
      o.headDone = false; o.result = null; o.hitTime = 0;
      if (o.kind === 'slider') { o.nIdx = 0; o.hits = 0; o.parts = o.nested.length + 2; o.tracking = false; o.trackSince = 0; o.tailDone = false; }
      if (o.kind === 'spinner') { o.rotation = 0; o.lastAngle = null; o.spins = 0; o.bonus = 0; o.headDone = true; o.rpm = 0; }
    }
    this.headIdx = 0; this.drawStart = 0; this.judgeIdx = 0;
  }

  // ---------- lifecycle ----------
  start() {
    const leadIn = Math.max(this.bm.general.AudioLeadIn || 0, 0);
    let startAt = Math.min(-leadIn, this.firstTime - this.preempt - 1500);
    startAt = Math.min(startAt, 0);
    this.track.play(startAt);
    this.lastFrame = performance.now();
    this.bind();
    this.raf = requestAnimationFrame(this.loop);
  }

  destroy() {
    this.alive = false;
    cancelAnimationFrame(this.raf);
    this.unbind();
    this.track && this.track.dispose();
    this.bodyCache.clear();
    clearTintCache();
    document.querySelectorAll('.play-overlay').forEach(e => e.remove());
  }

  time() { return this.paused ? this.pauseTime : songTime(this.track); }

  // ---------- input ----------
  bind() {
    this.onKeyDown = e => {
      if (e.code === 'Escape') { e.preventDefault(); if (!this.failed && !this.finished) this.togglePause(); return; }
      if (e.code === 'Backquote') { e.preventDefault(); this.retry(); return; }
      if (this.paused || this.failed) return;
      if (e.code === 'Space' && this.canSkip()) { e.preventDefault(); this.skip(); return; }
      if (settings.osuKeys.includes(e.code)) { e.preventDefault(); if (!e.repeat) this.press(); }
    };
    this.onKeyUp = e => { if (settings.osuKeys.includes(e.code)) this.release(); };
    this.onPointerMove = e => this.moveTo(e);
    this.onPointerDown = e => {
      if (this.paused || this.failed) return;
      this.moveTo(e);
      if (e.pointerType === 'mouse' && settings.disableMouseButtons) return;
      if (this.skipRect && this.inSkip(e)) { this.skip(); return; }
      if (e.button === 0 || e.button === 2 || e.pointerType !== 'mouse') { this.press(); this.canvas.setPointerCapture?.(e.pointerId); }
    };
    this.onPointerUp = e => {
      if (e.pointerType === 'mouse' && settings.disableMouseButtons) return;
      this.release();
    };
    this.onCtx = e => e.preventDefault();
    this.onBlur = () => { if (!this.paused && !this.failed && !this.finished && !this.mods.AT) this.togglePause(); };
    this.onResize = () => { this.bodyCache.clear(); };
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    this.canvas.addEventListener('pointermove', this.onPointerMove);
    this.canvas.addEventListener('pointerdown', this.onPointerDown);
    this.canvas.addEventListener('pointerup', this.onPointerUp);
    this.canvas.addEventListener('pointercancel', this.onPointerUp);
    this.canvas.addEventListener('contextmenu', this.onCtx);
    window.addEventListener('blur', this.onBlur);
    window.addEventListener('resize', this.onResize);
  }
  unbind() {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    this.canvas.removeEventListener('pointermove', this.onPointerMove);
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    this.canvas.removeEventListener('pointerup', this.onPointerUp);
    this.canvas.removeEventListener('pointercancel', this.onPointerUp);
    this.canvas.removeEventListener('contextmenu', this.onCtx);
    window.removeEventListener('blur', this.onBlur);
    window.removeEventListener('resize', this.onResize);
  }

  moveTo(e) {
    if (this.mods.AT) return;
    const r = this.canvas.getBoundingClientRect();
    const dpr = this.canvas.width / r.width;
    this.cursor.x = ((e.clientX - r.left) * dpr - this.ox) / this.S;
    this.cursor.y = ((e.clientY - r.top) * dpr - this.oy) / this.S;
  }

  press(at = null) {
    if (this.mods.AT && at === null) return;
    if (at === null) this.held++;
    const t = at ?? this.time();
    // object-ordered hit policy (notelock)
    const objs = this.objects;
    while (this.headIdx < objs.length && objs[this.headIdx].headDone) this.headIdx++;
    let first = true;
    for (let i = this.headIdx; i < objs.length; i++) {
      const o = objs[i];
      if (o.time - this.windows.miss > t) break;
      if (o.headDone || o.kind === 'spinner') continue;
      const d = Math.hypot(this.cursor.x - o.x, this.cursor.y - o.y);
      if (d <= this.radius) {
        if (!first) { o.shake = t; return; }
        this.judgeHead(o, t);
        return;
      }
      first = false;
    }
  }
  release() { this.held = Math.max(0, this.held - 1); }
  isHeld() { return this.held > 0 || this.autoHeld; }

  // ---------- judgement ----------
  judgeHead(o, t) {
    const dt = Math.abs(t - o.time);
    const w = this.windows;
    o.headDone = true; o.hitTime = t;
    if (o.kind === 'circle') {
      const r = dt <= w[300] ? 300 : dt <= w[100] ? 100 : dt <= w[50] ? 50 : 0;
      o.result = r;
      if (r) this.sounds.play(o.hitsound, o.sample, o.timing, this.pan(o.x));
      this.applyResult(r, o.x, o.y, true, o.colour);
    } else if (o.kind === 'slider') {
      const ok = dt <= w[50];
      o.headHit = ok;
      if (ok) {
        o.hits++;
        this.sounds.play(o.edgeSounds[0] ?? o.hitsound, edgeSample(o, 0), o.timing, this.pan(o.x));
        this.part(30, true, o.x, o.y, o.colour);
      } else this.partMiss(o.x, o.y, true);
    }
  }

  pan(x) { return (x - 256) / 512 * 0.8; }

  addScore(value) {
    this.score += value + Math.floor(value * Math.max(0, this.combo - 1) * this.diffMult * this.modMult / 25);
  }

  /** Main judgement (circle, slider end result, spinner). */
  applyResult(r, x, y, affectsCombo, colour) {
    this.counts[r]++;
    if (r === 0) {
      if (affectsCombo) this.breakCombo();
      this.health -= this.missPenalty;
      this.popups.push({ name: 'hit0', x, y, t: this.time() });
      return;
    }
    if (affectsCombo) this.incCombo();
    this.addScore(r);
    this.health = Math.min(1, this.health + GAIN[r]);
    if (r !== 300) this.popups.push({ name: `hit${r}`, x, y, t: this.time() });
    if (settings.hitLighting && x !== undefined) this.lights.push({ x, y, t: this.time(), colour });
  }
  part(value, combo, x, y) {
    if (combo) this.incCombo();
    this.score += value;
    this.health = Math.min(1, this.health + GAIN.tick);
  }
  partMiss(x, y, breaks = true) {
    if (breaks) this.breakCombo();
    this.health -= this.missPenalty * 0.25;
  }
  incCombo() { this.combo++; this.comboPop = performance.now(); if (this.combo > this.maxCombo) this.maxCombo = this.combo; }
  breakCombo() {
    if (this.combo >= 20) this.sounds.fx('combobreak', 0.7);
    this.combo = 0;
  }

  // ---------- update ----------
  update(t, dt) {
    if (this.mods.AT) this.autoplay(t);
    const objs = this.objects, w = this.windows;
    for (let i = this.judgeIdx; i < objs.length; i++) {
      const o = objs[i];
      if (o.time - this.preempt > t) break;
      // missed heads
      if (!o.headDone && t > o.time + w[50]) {
        o.headDone = true; o.hitTime = t;
        if (o.kind === 'circle') { o.result = 0; this.applyResult(0, o.x, o.y, true); }
        else { o.headHit = false; this.partMiss(o.x, o.y, true); }
      }
      if (o.kind === 'slider' && o.result === null && t >= o.time) this.updateSlider(o, t);
      if (o.kind === 'spinner' && o.result === null && t >= o.time) this.updateSpinner(o, t, dt);
    }
    while (this.judgeIdx < objs.length && objs[this.judgeIdx].result !== null && objs[this.judgeIdx].headDone) this.judgeIdx++;

    // health drain (not during breaks / before first object)
    if (t > this.firstTime && t < this.lastTime && !this.bm.breaks.some(b => t >= b.start && t <= b.end))
      this.health -= this.drainRate * dt * this.rate;
    if (this.health <= 0 && !this.mods.NF && !this.mods.AT && !this.failed) this.fail();
    this.health = Math.max(0, this.health);

    if (!this.finished && this.judgeIdx >= objs.length && t > this.lastTime + 400) this.finish();
  }

  ballPos(o, t) {
    const el = Math.max(0, Math.min(o.duration, t - o.time));
    let span = Math.floor(el / o.spanDuration);
    if (span >= o.slides) span = o.slides - 1;
    let local = (el - span * o.spanDuration) / o.spanDuration;
    if (span % 2 === 1) local = 1 - local;
    return pathAt(o.path, local * o.path.length);
  }

  updateSlider(o, t) {
    const pos = this.ballPos(o, Math.min(t, o.endTime));
    const d = Math.hypot(this.cursor.x - pos[0], this.cursor.y - pos[1]);
    const held = this.isHeld();
    const wasTracking = o.tracking;
    o.tracking = held && d <= (o.tracking ? this.radius * 2.4 : this.radius);
    if (o.tracking && !wasTracking) o.trackSince = t;
    while (o.nIdx < o.nested.length && o.nested[o.nIdx].time <= t) {
      const n = o.nested[o.nIdx++];
      const p = this.ballPos(o, n.time);
      if (o.tracking) {
        o.hits++;
        if (n.kind === 'tick') { this.part(10, true, p[0], p[1]); this.sounds.tick(this.at(n.time), this.pan(p[0])); }
        else { this.part(30, true, p[0], p[1]); this.sounds.play(o.edgeSounds[n.edge] ?? o.hitsound, edgeSample(o, n.edge), this.at(n.time), this.pan(p[0])); }
      } else {
        this.partMiss(p[0], p[1], true);
        if (n.kind === 'tick') this.popups.push({ name: 'slidertickmiss', x: p[0], y: p[1], t, small: true });
      }
    }
    if (!o.tailDone && t >= o.tailTime) {
      o.tailDone = true;
      o.tailHit = o.tracking;
      if (o.tracking) { o.hits++; this.part(30, true); }
      else this.partMiss(o.endPos[0], o.endPos[1], false);
    }
    if (t >= o.endTime && o.tailDone) {
      if (o.tailHit) this.sounds.play(o.edgeSounds[o.slides] ?? o.hitsound, edgeSample(o, o.slides), this.at(o.endTime), this.pan(o.endPos[0]));
      const ratio = o.hits / o.parts;
      const r = ratio >= 1 ? 300 : ratio >= 0.5 ? 100 : ratio > 0 ? 50 : 0;
      o.result = r; o.endJudgeTime = t;
      this.applyResult(r, o.endPos[0], o.endPos[1], false, o.colour);
      if (r === 0) this.breakCombo();
    }
  }

  updateSpinner(o, t, dt) {
    const ang = Math.atan2(this.cursor.y - 192, this.cursor.x - 256);
    if (t <= o.endTime && this.isHeld()) {
      if (o.lastAngle !== null) {
        let d = ang - o.lastAngle;
        while (d > Math.PI) d -= 2 * Math.PI;
        while (d < -Math.PI) d += 2 * Math.PI;
        const maxD = 477 / 60 * 2 * Math.PI * (dt * this.rate) / 1000;
        d = Math.max(-maxD, Math.min(maxD, d));
        o.rotation += Math.abs(d);
        o.visualRot = (o.visualRot || 0) + d;
        o.rpm = o.rpm * 0.9 + (Math.abs(d) / (2 * Math.PI)) / Math.max(1, dt) * 60000 * 0.1;
      }
      o.lastAngle = ang;
      const spins = Math.floor(o.rotation / (2 * Math.PI));
      while (o.spins < spins) {
        o.spins++;
        if (o.spins <= o.spinsRequired) { this.score += 100; this.health = Math.min(1, this.health + GAIN.spin); }
        else { o.bonus += 1000; this.score += 1000; this.sounds.fx('spinnerbonus', 0.6); o.bonusT = t; }
      }
    } else o.lastAngle = this.isHeld() ? ang : null;
    if (t >= o.endTime) {
      const p = o.spins / o.spinsRequired;
      const r = p >= 1 ? 300 : p > 0.9 ? 100 : p > 0.75 ? 50 : 0;
      o.result = r; o.endJudgeTime = t;
      if (r) this.sounds.play(o.hitsound, o.sample, o.timing);
      this.applyResult(r, 256, 192, true);
    }
  }

  // ---------- autoplay ----------
  autoplay(t) {
    const objs = this.objects;
    let idx = this.autoIdx || 0;
    while (idx < objs.length && objs[idx].endTime < t - 20) idx++;
    this.autoIdx = idx;
    // hit everything that is due
    for (let i = this.headIdx; i < objs.length && objs[i].time <= t; i++) {
      const o = objs[i];
      if (!o.headDone && o.kind !== 'spinner') { this.cursor.x = o.x; this.cursor.y = o.y; this.judgeHead(o, o.time); }
    }
    const o = objs[idx];
    if (!o) { this.autoHeld = false; return; }
    if (t >= o.time) {
      this.autoHeld = true;
      if (o.kind === 'slider') { const p = this.ballPos(o, t); this.cursor.x = p[0]; this.cursor.y = p[1]; }
      else if (o.kind === 'spinner') {
        const a = (t - o.time) * 0.06;
        const rad = 60 * Math.min(1, (t - o.time) / 150);
        this.cursor.x = 256 + Math.cos(a) * rad; this.cursor.y = 192 + Math.sin(a) * rad;
      } else { this.cursor.x = o.x; this.cursor.y = o.y; }
    } else {
      this.autoHeld = false;
      const prev = objs[idx - 1];
      const from = prev ? prev.endPos : [256, 192];
      const fromT = prev ? prev.endTime : Math.min(t, o.time - 1000);
      let k = (t - fromT) / Math.max(1, o.time - fromT);
      k = Math.max(0, Math.min(1, k));
      k = k * k * (3 - 2 * k);
      this.cursor.x = from[0] + (o.x - from[0]) * k;
      this.cursor.y = from[1] + (o.y - from[1]) * k;
    }
  }

  // ---------- flow ----------
  canSkip() { return !this.paused && this.time() < this.firstTime - this.preempt - 2500; }
  skip() {
    if (!this.canSkip()) return;
    ui('UI/default-select', 0.4);
    this.track.play(this.firstTime - this.preempt - 1200);
  }
  inSkip(e) {
    const r = this.canvas.getBoundingClientRect(), dpr = this.canvas.width / r.width;
    const x = (e.clientX - r.left) * dpr, y = (e.clientY - r.top) * dpr, s = this.skipRect;
    return x >= s[0] && y >= s[1] && x <= s[0] + s[2] && y <= s[1] + s[3];
  }

  togglePause() {
    if (this.paused) return;
    this.pauseTime = songTime(this.track);
    this.track.stop();
    this.paused = true; this.held = 0;
    pauseMenu({
      onContinue: () => {
        this.resumeAt = performance.now() + 600;
        this.resumeCountdown = true;
      },
      onRetry: () => this.retry(),
      onQuit: () => this.quit(),
    });
  }
  doResume() {
    this.resumeCountdown = false;
    const lat = this.track.time() - songTime(this.track);
    this.track.play(this.pauseTime + lat);
    this.paused = false;
  }

  fail() {
    this.failed = true;
    this.sounds.fx('failsound', 0.9);
    const src = this.track.src;
    if (src) {
      const now = this.track.gain.context.currentTime;
      src.playbackRate.setValueAtTime(src.playbackRate.value, now);
      src.playbackRate.linearRampToValueAtTime(0.01, now + 2);
      this.track.gain.gain.setValueAtTime(this.track.gain.gain.value, now);
      this.track.gain.gain.linearRampToValueAtTime(0, now + 2);
    }
    this.failAt = performance.now();
    setTimeout(() => {
      if (!this.alive) return;
      this.track.stop();
      pauseMenu({ title: 'failed', subtitle: 'you can do better than that', failed: true, onRetry: () => this.retry(), onQuit: () => this.quit() });
    }, 1600);
  }

  finish() {
    this.finished = true;
    setTimeout(() => {
      if (!this.alive) return;
      const res = this.result();
      this.track.fadeOut(600);
      this.onFinish(res);
    }, 900);
  }

  result() {
    const c = this.counts;
    const total = c[300] + c[100] + c[50] + c[0];
    const acc = total ? (300 * c[300] + 100 * c[100] + 50 * c[50]) / (300 * total) : 1;
    return {
      ruleset: 0, score: Math.round(this.score), accuracy: acc, maxCombo: this.maxCombo,
      counts: { ...c }, rank: rankFor(acc, c[0], this.mods, 0), mods: { ...this.mods },
    };
  }

  retry() { this.destroy(); this.onRetry(); }
  quit() { this.destroy(); this.onQuit(); }

  // ---------- render ----------
  loop = (now) => {
    if (!this.alive) return;
    const dt = Math.min(100, now - this.lastFrame);
    this.lastFrame = now;
    if (this.resumeCountdown && now >= this.resumeAt) this.doResume();
    const t = this.time();
    if (!this.paused && !this.failed) this.update(t, dt);
    this.render(t, now);
    this.frames++;
    if (now - this.fpsT > 500) { this.fps = Math.round(this.frames * 1000 / (now - this.fpsT)); this.frames = 0; this.fpsT = now; }
    this.raf = requestAnimationFrame(this.loop);
  };

  layout() {
    const { w, h } = fitCanvas(this.canvas);
    const S = Math.min(h * 0.8 / 384, w * 0.8 / 512);
    if (S !== this.S) this.bodyCache.clear();
    this.W = w; this.H = h; this.S = S;
    this.ox = (w - 512 * S) / 2;
    this.oy = (h - 384 * S) / 2 + 8 * S;
    this.hs = h / 768;
  }

  X(x) { return this.ox + x * this.S; }
  Y(y) { return this.oy + y * this.S; }

  render(t, now) {
    this.layout();
    const g = this.g, S = this.S;
    const inBreak = this.bm.breaks.some(b => t >= b.start && t <= b.end);
    drawBackground(g, this.bg, this.W, this.H, inBreak ? Math.max(0, settings.bgDim - 0.3) : settings.bgDim);

    const objs = this.objects;
    while (this.drawStart < objs.length && objs[this.drawStart].endTime + 1200 < t) this.drawStart++;
    let end = this.drawStart;
    while (end < objs.length && objs[end].time - this.preempt <= t) end++;

    this.drawFollowPoints(t, end);
    for (let i = end - 1; i >= this.drawStart; i--) {
      const o = objs[i];
      if (o.kind === 'circle') this.drawCircleObj(o, t);
      else if (o.kind === 'slider') this.drawSlider(o, t);
      else this.drawSpinner(o, t);
    }
    // drop slider caches we no longer need
    if (this.bodyCache.size > 40) for (const k of this.bodyCache.keys()) if (k.endTime + 1500 < t) this.bodyCache.delete(k);

    this.drawLights(t);
    this.drawPopups(t);
    this.drawHud(t, now);
    this.drawCursor(now);
    if (this.resumeCountdown) {
      g.fillStyle = 'rgba(0,0,0,0.35)'; g.fillRect(0, 0, this.W, this.H);
      g.fillStyle = '#fff'; g.font = `600 ${Math.round(40 * this.hs)}px Torus, system-ui, sans-serif`; g.textAlign = 'center';
      g.fillText('get ready…', this.W / 2, this.H / 2); g.textAlign = 'left';
    }
    if (this.failed) {
      const k = Math.min(1, (now - this.failAt) / 1600);
      g.fillStyle = `rgba(80,0,0,${k * 0.5})`; g.fillRect(0, 0, this.W, this.H);
    }
  }

  objAlpha(o, t) {
    let a = Math.max(0, Math.min(1, (t - (o.time - this.preempt)) / this.fadeIn));
    if (this.hidden) {
      const fadeInEnd = o.time - this.preempt + this.preempt * 0.4;
      const fadeOut = Math.max(0, Math.min(1, (t - fadeInEnd) / (this.preempt * 0.3)));
      a = Math.min(Math.max(0, Math.min(1, (t - (o.time - this.preempt)) / (this.preempt * 0.4))), 1 - fadeOut);
    }
    return a;
  }

  get cs() { return this.radius / 64 * this.S; }

  drawCircleAt(x, y, colour, number, alpha, scale = 1, withOverlay = true) {
    const g = this.g, cs = this.cs * scale;
    drawTex(g, tinted(skin.tex('hitcircle'), colour), x, y, cs, { alpha });
    if (withOverlay) drawTex(g, skin.tex('hitcircleoverlay'), x, y, cs, { alpha });
    if (number) {
      const z = skin.tex('default-0');
      if (z) drawDigits(g, 'default', number, x, y - z.img.naturalHeight / z.d * cs * 0.8 / 2, z.img.naturalHeight / z.d * cs * 0.8, { align: 'center', alpha, overlap: 0 });
    }
  }

  legacy_drawApproach(o, t, x, y) {
    if (this.hidden && o.index > 0) return;
    if (t > o.time) return;
    const k = Math.max(0, (o.time - t) / this.preempt);
    const a = Math.min(0.9, Math.max(0, (t - (o.time - this.preempt)) / Math.min(this.preempt, this.fadeIn * 2)) * 0.9);
    drawTex(this.g, tinted(skin.tex('approachcircle'), o.colour), x, y, this.cs * (1 + 3 * k), { alpha: a });
  }

  legacy_drawCircleObj(o, t) {
    let x = this.X(o.x), y = this.Y(o.y);
    if (o.shake && t - o.shake < 200) x += Math.sin((t - o.shake) / 12) * 6 * this.hs;
    if (!o.headDone) {
      const a = this.objAlpha(o, t);
      this.drawCircleAt(x, y, o.colour, o.comboNumber, a);
      this.drawApproach(o, t, x, y);
    } else if (o.result > 0) {
      const k = (t - o.hitTime) / HIT_FADE;
      if (k < 1 && !this.hidden) this.drawCircleAt(x, y, o.colour, null, 1 - k, 1 + 0.4 * k);
    } else {
      const k = (t - o.hitTime) / 120;
      if (k < 1) this.drawCircleAt(x, y, o.colour, o.comboNumber, (1 - k) * this.objAlpha(o, t));
    }
  }

  legacy_sliderBody(o) {
    let c = this.bodyCache.get(o);
    if (c) return c;
    const S = this.S, r = this.radius * S;
    const pts = o.path.pts;
    let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity;
    for (const p of pts) { minx = Math.min(minx, p[0]); miny = Math.min(miny, p[1]); maxx = Math.max(maxx, p[0]); maxy = Math.max(maxy, p[1]); }
    const pad = r + 4;
    const x0 = Math.floor(this.X(minx) - pad), y0 = Math.floor(this.Y(miny) - pad);
    const cw = Math.ceil((maxx - minx) * S + pad * 2) + 2, ch = Math.ceil((maxy - miny) * S + pad * 2) + 2;
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.min(4096, cw)); canvas.height = Math.max(1, Math.min(4096, ch));
    const g = canvas.getContext('2d');
    const trace = (gg) => {
      gg.beginPath();
      gg.moveTo(this.X(pts[0][0]) - x0, this.Y(pts[0][1]) - y0);
      for (let i = 1; i < pts.length; i++) gg.lineTo(this.X(pts[i][0]) - x0, this.Y(pts[i][1]) - y0);
    };
    g.lineCap = 'round'; g.lineJoin = 'round';
    const outer = r * 2 * 0.92, inner = outer * 0.84;
    const border = skin.skinInfo.sliderBorder || [255, 255, 255];
    trace(g); g.strokeStyle = `rgb(${border})`; g.lineWidth = outer; g.stroke();
    g.globalCompositeOperation = 'destination-out'; g.lineWidth = inner; g.stroke();
    g.globalCompositeOperation = 'source-over';
    // inner gradient body on a second canvas, composited translucent
    const b = document.createElement('canvas'); b.width = canvas.width; b.height = canvas.height;
    const bg = b.getContext('2d'); bg.lineCap = 'round'; bg.lineJoin = 'round';
    const base = skin.skinInfo.sliderTrack || o.colour;
    const steps = 10;
    for (let i = 0; i < steps; i++) {
      const k = i / (steps - 1);
      const mix = 0.55 + 0.6 * k; // darker edge → lighter centre
      const col = base.map(v => Math.round(Math.min(255, v * mix + (k > 0.7 ? (k - 0.7) * 120 : 0))));
      trace(bg); bg.strokeStyle = `rgb(${col})`; bg.lineWidth = inner * (1 - k * 0.75); bg.stroke();
    }
    g.globalAlpha = 0.78; g.drawImage(b, 0, 0); g.globalAlpha = 1;
    c = { canvas, x0, y0 };
    this.bodyCache.set(o, c);
    return c;
  }

  legacy_drawSlider(o, t) {
    const g = this.g;
    let alpha = this.objAlpha(o, t);
    if (this.hidden && t > o.time - this.preempt * 0.6) {
      alpha = Math.max(0, 1 - (t - (o.time - this.preempt * 0.6)) / (this.preempt * 0.6 + o.duration));
    }
    if (t > o.endTime) alpha *= Math.max(0, 1 - (t - o.endTime) / HIT_FADE);
    if (alpha <= 0 && t > o.time) return;
    const body = this.sliderBody(o);
    g.globalAlpha = alpha; g.drawImage(body.canvas, body.x0, body.y0); g.globalAlpha = 1;

    // current span
    const el = Math.max(0, t - o.time);
    const span = Math.min(o.slides - 1, Math.floor(el / o.spanDuration));
    // ticks
    const tickTex = skin.tex('sliderscorepoint');
    for (let i = o.nIdx; i < o.nested.length; i++) {
      const n = o.nested[i];
      if (n.kind !== 'tick' || n.span !== span) continue;
      const p = pathAt(o.path, n.dist);
      drawTex(g, tickTex, this.X(p[0]), this.Y(p[1]), this.cs, { alpha });
    }
    // reverse arrows
    const arrow = skin.tex('reversearrow');
    const beat = this.at(t).beatLength || 500;
    const pulse = 1 + 0.15 * (1 - ((t % beat) / beat));
    for (let e = span + 1; e <= Math.min(o.slides - 1, span + 2); e++) {
      const atEnd = e % 2 === 1;
      const L = o.path.length;
      const p = pathAt(o.path, atEnd ? L : 0), q = pathAt(o.path, atEnd ? Math.max(0, L - 6) : Math.min(L, 6));
      const rot = Math.atan2(q[1] - p[1], q[0] - p[0]);
      drawTex(g, arrow, this.X(p[0]), this.Y(p[1]), this.cs * pulse, { rot, alpha });
    }
    // head
    const hx = this.X(o.x), hy = this.Y(o.y);
    if (!o.headDone) {
      this.drawCircleAt(hx, hy, o.colour, o.comboNumber, alpha);
      this.drawApproach(o, t, hx, hy);
    } else if (o.headHit) {
      const k = (t - o.hitTime) / HIT_FADE;
      if (k < 1 && !this.hidden) this.drawCircleAt(hx, hy, o.colour, null, 1 - k, 1 + 0.4 * k);
    }
    // ball + follow circle
    if (t >= o.time && t <= o.endTime) {
      const p = this.ballPos(o, t), q = this.ballPos(o, t + 8);
      const x = this.X(p[0]), y = this.Y(p[1]);
      if (o.tracking) {
        const k = Math.min(1, (t - o.trackSince) / 180);
        drawTex(g, skin.tex('sliderfollowcircle'), x, y, this.cs * (0.5 + 0.5 * k), { alpha: k });
      }
      const frames = skin.anim('sliderb');
      if (frames.length) {
        const dist = (t - o.time) / o.spanDuration * o.path.length;
        const f = frames[Math.floor(dist / 6) % frames.length];
        const rot = Math.atan2(q[1] - p[1], q[0] - p[0]);
        drawTex(g, f, x, y, this.cs, { rot });
      }
    }
  }

  legacy_drawSpinner(o, t) {
    const g = this.g;
    if (t < o.time - this.preempt) return;
    let a = Math.min(1, (t - (o.time - this.preempt)) / 300);
    if (t > o.endTime) a *= Math.max(0, 1 - (t - o.endTime) / 300);
    if (a <= 0) return;
    const cx = this.X(256), cy = this.Y(192);
    const bottom = skin.tex('spinner-bottom');
    const base = bottom ? bottom.img.naturalWidth / bottom.d : 667;
    const sc = this.S * 0.625 * 417 / base;   // ~417 osu!px diameter like stable
    const rot = o.visualRot || 0;
    const progress = Math.min(1, o.spins / o.spinsRequired || 0);
    drawTex(g, skin.tex('spinner-glow'), cx, cy, sc, { alpha: a * progress * 0.8 });
    drawTex(g, bottom, cx, cy, sc, { rot: rot * 0.2, alpha: a });
    drawTex(g, skin.tex('spinner-top'), cx, cy, sc, { rot: rot * 0.5, alpha: a });
    drawTex(g, skin.tex('spinner-middle2'), cx, cy, sc, { alpha: a });
    drawTex(g, skin.tex('spinner-middle'), cx, cy, sc * (0.9 + 0.1 * progress), { alpha: a * (0.4 + 0.6 * progress) });
    if (t >= o.time && t <= o.endTime) {
      const k = 1 - (t - o.time) / o.duration;
      drawTex(g, skin.tex('spinner-approachcircle'), cx, cy, sc * 1.85 * k, { alpha: a });
    }
    if (t < o.time + 600) drawTex(g, skin.tex('spinner-spin'), cx, cy + 120 * this.S, this.hs * 0.8, { alpha: a });
    if (o.spins >= o.spinsRequired && t <= o.endTime) drawTex(g, skin.tex('spinner-clear'), cx, cy - 100 * this.S, this.hs * 0.8, { alpha: a });
    if (o.bonus && o.bonusT && t - o.bonusT < 800) {
      const k = (t - o.bonusT) / 800;
      drawDigits(g, 'score', o.bonus, cx, cy + 50 * this.S, 40 * this.hs * (1 + k * 0.3), { align: 'center', alpha: 1 - k });
    }
  }

  legacy_drawFollowPoints(t, end) {
    const tex = skin.tex('followpoint');
    if (!tex) return;
    const objs = this.objects, g = this.g;
    for (let i = Math.max(1, this.drawStart); i < Math.min(objs.length, end + 1); i++) {
      const a = objs[i - 1], b = objs[i];
      if (a.comboIndex !== b.comboIndex || a.kind === 'spinner' || b.kind === 'spinner') continue;
      const p0 = a.endPos, p1 = [b.x, b.y];
      const dist = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
      if (dist < 80) continue;
      const rot = Math.atan2(p1[1] - p0[1], p1[0] - p0[0]);
      const t0 = a.endTime, t1 = b.time;
      for (let d = 48; d < dist - 40; d += 32) {
        const f = d / dist;
        const pt = t0 + (t1 - t0) * f;
        const fadeInStart = pt - this.preempt, fadeOutStart = pt;
        let al;
        if (t < fadeInStart) continue;
        else if (t < fadeInStart + 400) al = (t - fadeInStart) / 400;
        else if (t < fadeOutStart) al = 1;
        else al = 1 - (t - fadeOutStart) / 400;
        if (al <= 0) continue;
        const x = p0[0] + (p1[0] - p0[0]) * f, y = p0[1] + (p1[1] - p0[1]) * f;
        drawTex(g, tex, this.X(x), this.Y(y), this.cs * 1.2, { rot, alpha: al * 0.8 });
      }
    }
  }

  legacy_drawLights(t) {
    const tex = skin.tex('lighting');
    const g = this.g;
    this.lights = this.lights.filter(l => t - l.t < 600 && t >= l.t - 50);
    if (!tex) return;
    g.globalCompositeOperation = 'lighter';
    for (const l of this.lights) {
      const k = (t - l.t) / 600;
      drawTex(g, l.colour ? tinted(tex, l.colour) : tex, this.X(l.x), this.Y(l.y), this.cs * (1 + 0.3 * k), { alpha: (1 - k) * 0.6 });
    }
    g.globalCompositeOperation = 'source-over';
  }

  legacy_drawPopups(t) {
    const g = this.g;
    this.popups = this.popups.filter(p => t - p.t < 800 && t >= p.t - 50);
    for (const p of this.popups) {
      const k = (t - p.t) / 800;
      const tex = skin.tex(p.name);
      if (!tex) continue;
      let scale = this.cs * (p.small ? 0.8 : 1), rot = 0, y = this.Y(p.y);
      if (p.name === 'hit0') { y += k * 40 * this.S; rot = 0.25 * k; scale *= 1.2 - 0.2 * Math.min(1, k * 5); }
      else scale *= 0.7 + 0.3 * Math.min(1, k * 8);
      const alpha = k < 0.7 ? 1 : 1 - (k - 0.7) / 0.3;
      drawTex(g, tex, this.X(p.x), y, scale, { rot, alpha });
    }
  }

  legacy_drawHud(t, now) {
    const g = this.g, hs = this.hs, W = this.W, H = this.H;
    // HP bar
    const bg = skin.tex('scorebar-bg'), col = skin.tex('scorebar-colour');
    if (bg) drawTex(g, bg, 0, 0, hs, { ox: 0, oy: 0 });
    if (col) {
      const cw = col.img.naturalWidth, chh = col.img.naturalHeight;
      const vis = Math.max(0, Math.min(1, this.health));
      const x = 5 * hs, y = 16 * hs;
      g.drawImage(col.img, 0, 0, cw * vis, chh, x, y, cw / col.d * hs * vis, chh / col.d * hs);
    }
    // score / accuracy
    const r = this.result();
    drawDigits(g, 'score', String(r.score).padStart(8, '0'), W - 10 * hs, 6 * hs, 46 * hs * 0.75, { align: 'right' });
    const accTxt = (r.accuracy * 100).toFixed(2) + '%';
    drawDigits(g, 'score', accTxt, W - 10 * hs, 46 * hs, 46 * hs * 0.45, { align: 'right' });
    // progress pie
    const pieX = W - 10 * hs - 46 * hs * 0.45 * 5.2 - 18 * hs, pieY = 46 * hs + 10 * hs, pr = 9 * hs;
    const prog = Math.max(0, Math.min(1, (t - this.firstTime) / Math.max(1, this.lastTime - this.firstTime)));
    g.beginPath(); g.arc(pieX, pieY, pr, 0, Math.PI * 2); g.fillStyle = 'rgba(0,0,0,0.4)'; g.fill();
    if (t < this.firstTime) {
      const pre = 1 - Math.max(0, Math.min(1, (this.firstTime - t) / Math.max(1, this.firstTime)));
      g.beginPath(); g.moveTo(pieX, pieY); g.arc(pieX, pieY, pr, -Math.PI / 2, -Math.PI / 2 + pre * Math.PI * 2); g.fillStyle = 'rgba(160,220,80,0.8)'; g.fill();
    } else {
      g.beginPath(); g.moveTo(pieX, pieY); g.arc(pieX, pieY, pr, -Math.PI / 2, -Math.PI / 2 + prog * Math.PI * 2); g.fillStyle = 'rgba(255,255,255,0.75)'; g.fill();
    }
    g.beginPath(); g.arc(pieX, pieY, pr, 0, Math.PI * 2); g.strokeStyle = '#fff'; g.lineWidth = 1.5 * hs; g.stroke();
    // combo
    const pop = Math.max(0, 1 - (now - this.comboPop) / 150);
    if (this.combo > 0) drawDigits(g, 'score', `${this.combo}x`, 10 * hs, H - 10 * hs - 46 * hs * 0.9 * (1 + 0.15 * pop), 46 * hs * 0.9 * (1 + 0.15 * pop), {});
    // skip
    this.skipRect = null;
    if (this.canSkip()) {
      const sw = 180 * hs, sh = 60 * hs, sx = W - sw - 20 * hs, sy = H - sh - 20 * hs;
      this.skipRect = [sx, sy, sw, sh];
      g.fillStyle = 'rgba(255,102,170,0.85)'; roundRect(g, sx, sy, sw, sh, 10 * hs); g.fill();
      g.fillStyle = '#fff'; g.font = `600 ${Math.round(26 * hs)}px Torus, system-ui, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText('Skip ▸▸', sx + sw / 2, sy + sh / 2); g.textAlign = 'left'; g.textBaseline = 'alphabetic';
    }
    const inBreak = this.bm.breaks.find(b => t >= b.start && t <= b.end);
    if (inBreak && inBreak.end - t > 1000) {
      g.fillStyle = 'rgba(255,255,255,0.85)'; g.font = `500 ${Math.round(22 * hs)}px Torus, system-ui, sans-serif`; g.textAlign = 'center';
      g.fillText(`break · ${Math.ceil((inBreak.end - t) / 1000)}`, W / 2, H * 0.5);
      g.textAlign = 'left';
    }
    if (this.mods.AT) {
      g.fillStyle = 'rgba(255,255,255,0.7)'; g.font = `600 ${Math.round(18 * hs)}px Torus, system-ui, sans-serif`; g.textAlign = 'center';
      g.fillText('AUTOPLAY', W / 2, 40 * hs); g.textAlign = 'left';
    }
    if (settings.showFps) {
      g.fillStyle = '#9f9'; g.font = `${Math.round(14 * hs)}px monospace`; g.textAlign = 'right';
      g.fillText(`${this.fps} fps`, W - 8 * hs, H - 8 * hs); g.textAlign = 'left';
    }
  }

  legacy_drawCursor(now) {
    const g = this.g, hs = this.hs * settings.cursorSize;
    const x = this.X(this.cursor.x), y = this.Y(this.cursor.y);
    if (settings.showCursorTrail) {
      this.trail.push({ x, y, t: now });
      this.trail = this.trail.filter(p => now - p.t < 120);
      const tt = skin.tex('cursortrail');
      if (tt) for (const p of this.trail) drawTex(g, tt, p.x, p.y, hs, { alpha: 1 - (now - p.t) / 120 });
    }
    const pressed = this.isHeld() ? 1.15 : 1;
    drawTex(g, skin.tex('cursor'), x, y, hs * pressed);
    drawTex(g, skin.tex('cursormiddle'), x, y, hs);
  }
  // ---------------- skin dispatch (argon = lazer default, legacy = classic/.osk) ----------------
  get argon() { return skin.mode() === 'argon'; }
  get k() { return this.radius / 64 * this.S; }
  drawCircleObj(o, t) {
    if (!this.argon) return this.legacy_drawCircleObj(o, t);
    const g = this.g;
    let x = this.X(o.x), y = this.Y(o.y);
    if (o.shake && t - o.shake < 200) x += Math.sin((t - o.shake) / 12) * 6 * this.hs;
    if (!o.headDone) { A.drawCircle(g, x, y, this.k, o.colour, o.comboNumber, this.objAlpha(o, t)); this.drawApproach(o, t, x, y); }
    else if (o.result > 0) { const p = (t - o.hitTime) / 800; if (p < 1) A.drawCircle(g, x, y, this.k, o.colour, null, 1, p); }
    else { const p = (t - o.hitTime) / 120; if (p < 1) A.drawCircle(g, x, y, this.k, o.colour, o.comboNumber, (1 - p) * this.objAlpha(o, t)); }
  }
  drawApproach(o, t, x, y) {
    if (!this.argon) return this.legacy_drawApproach(o, t, x, y);
    if ((this.hidden && o.index > 0) || t > o.time) return;
    const k = Math.max(0, (o.time - t) / this.preempt);
    const a = Math.min(0.9, Math.max(0, (t - (o.time - this.preempt)) / Math.min(this.preempt, this.fadeIn * 2)) * 0.9);
    A.drawApproach(this.g, x, y, this.k, o.colour, 1 + 3 * k, a);
  }
  sliderBody(o) {
    if (!this.argon) return this.legacy_sliderBody(o);
    let c = this.bodyCache.get(o);
    if (c) return c;
    const S = this.S, r = this.radius * S, pts = o.path.pts;
    let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity;
    for (const p of pts) { minx = Math.min(minx, p[0]); miny = Math.min(miny, p[1]); maxx = Math.max(maxx, p[0]); maxy = Math.max(maxy, p[1]); }
    const pad = r + 4;
    const x0 = Math.floor(this.X(minx) - pad), y0 = Math.floor(this.Y(miny) - pad);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.min(4096, Math.ceil((maxx - minx) * S + pad * 2) + 2)); canvas.height = Math.max(1, Math.min(4096, Math.ceil((maxy - miny) * S + pad * 2) + 2));
    const g = canvas.getContext('2d');
    const trace = () => { g.beginPath(); g.moveTo(this.X(pts[0][0]) - x0, this.Y(pts[0][1]) - y0); for (let i = 1; i < pts.length; i++) g.lineTo(this.X(pts[i][0]) - x0, this.Y(pts[i][1]) - y0); };
    A.sliderBody(g, trace, this.k, o.colour);
    c = { canvas, x0, y0 };
    this.bodyCache.set(o, c);
    return c;
  }
  drawSlider(o, t) {
    if (!this.argon) return this.legacy_drawSlider(o, t);
    const g = this.g;
    let alpha = this.objAlpha(o, t);
    if (this.hidden && t > o.time - this.preempt * 0.6) alpha = Math.max(0, 1 - (t - (o.time - this.preempt * 0.6)) / (this.preempt * 0.6 + o.duration));
    if (t > o.endTime) alpha *= Math.max(0, 1 - (t - o.endTime) / 240);
    if (alpha <= 0 && t > o.time) return;
    const body = this.sliderBody(o);
    g.globalAlpha = alpha; g.drawImage(body.canvas, body.x0, body.y0); g.globalAlpha = 1;
    const el = Math.max(0, t - o.time);
    const span = Math.min(o.slides - 1, Math.floor(el / o.spanDuration));
    for (let i = o.nIdx; i < o.nested.length; i++) {
      const n = o.nested[i];
      if (n.kind !== 'tick' || n.span !== span) continue;
      const p = pathAt(o.path, n.dist);
      A.drawTick(g, this.X(p[0]), this.Y(p[1]), this.k, o.colour, alpha);
    }
    const beat = this.at(t).beatLength || 500;
    const ph = (t % 300) / 300;
    const pulse = ph < 35 / 300 ? 1 + 0.3 * (ph * 300 / 35) : 1.3 - 0.3 * Math.min(1, (ph * 300 - 35) / 250);
    for (let e = span + 1; e <= Math.min(o.slides - 1, span + 2); e++) {
      const atEnd = e % 2 === 1, L = o.path.length;
      const p = pathAt(o.path, atEnd ? L : 0), q = pathAt(o.path, atEnd ? Math.max(0, L - 6) : Math.min(L, 6));
      A.drawReverse(g, this.X(p[0]), this.Y(p[1]), this.k, o.colour, Math.atan2(q[1] - p[1], q[0] - p[0]), pulse, alpha);
    }
    const hx = this.X(o.x), hy = this.Y(o.y);
    if (!o.headDone) { A.drawCircle(g, hx, hy, this.k, o.colour, o.comboNumber, alpha); this.drawApproach(o, t, hx, hy); }
    else if (o.headHit) { const p = (t - o.hitTime) / 800; if (p < 1) A.drawCircle(g, hx, hy, this.k, o.colour, null, 1, p); }
    if (t >= o.time && t <= o.endTime + 150) {
      const tt = Math.min(t, o.endTime);
      const p = this.ballPos(o, tt), q = this.ballPos(o, tt + 8);
      const x = this.X(p[0]), y = this.Y(p[1]);
      if (o.tracking || t > o.endTime) {
        const kk = Math.min(1, (t - o.trackSince) / 300);
        const sc = t > o.endTime ? 2.4 - 1.4 * Math.min(1, (t - o.endTime) / 150) : 1 + 1.4 * (1 - Math.pow(1 - kk, 5));
        A.drawFollow(g, x, y, this.k, o.colour, sc, t > o.endTime ? 1 - (t - o.endTime) / 150 : 1);
      }
      if (t <= o.endTime) A.drawBall(g, x, y, this.k, o.colour, Math.atan2(q[1] - p[1], q[0] - p[0]));
    }
  }
  drawSpinner(o, t) {
    if (!this.argon) return this.legacy_drawSpinner(o, t);
    if (t < o.time - this.preempt) return;
    let a = Math.min(1, (t - (o.time - this.preempt)) / 300);
    if (t > o.endTime) a *= Math.max(0, 1 - (t - o.endTime) / 300);
    if (a <= 0) return;
    const progress = Math.min(1, o.spins / o.spinsRequired || 0);
    A.drawSpinner(this.g, this.X(256), this.Y(192), this.S, progress, o.visualRot || 0, a, o.spins, o.bonus);
  }
  drawFollowPoints(t, end) {
    if (!this.argon) return this.legacy_drawFollowPoints(t, end);
    const objs = this.objects, g = this.g;
    g.fillStyle = '#fff'; g.font = `900 ${18 * this.k}px FontAwesome`; g.textAlign = 'center'; g.textBaseline = 'middle';
    for (let i = Math.max(1, this.drawStart); i < Math.min(objs.length, end + 1); i++) {
      const a = objs[i - 1], b = objs[i];
      if (a.comboIndex !== b.comboIndex || a.kind === 'spinner' || b.kind === 'spinner') continue;
      const p0 = a.endPos, p1 = [b.x, b.y];
      const dist = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
      if (dist < 80) continue;
      const rot = Math.atan2(p1[1] - p0[1], p1[0] - p0[0]);
      for (let d = 48; d < dist - 40; d += 32) {
        const f = d / dist, pt = a.endTime + (b.time - a.endTime) * f;
        let al;
        if (t < pt - this.preempt) continue;
        else if (t < pt - this.preempt + 400) al = (t - (pt - this.preempt)) / 400;
        else if (t < pt) al = 1;
        else al = 1 - (t - pt) / 400;
        if (al <= 0) continue;
        g.save(); g.translate(this.X(p0[0] + (p1[0] - p0[0]) * f), this.Y(p0[1] + (p1[1] - p0[1]) * f)); g.rotate(rot);
        g.globalAlpha = al * 0.8; g.fillText('', 0, 0); g.restore();
      }
    }
    g.globalAlpha = 1; g.textAlign = 'left'; g.textBaseline = 'alphabetic';
  }
  drawLights(t) { if (!this.argon) return this.legacy_drawLights(t); this.lights = []; }
  drawPopups(t) {
    if (!this.argon) return this.legacy_drawPopups(t);
    this.popups = this.popups.filter(p => t - p.t < 1000 && t >= p.t - 50);
    for (const p of this.popups) {
      if (p.name === 'slidertickmiss') { this.g.globalAlpha = Math.max(0, 1 - (t - p.t) / 1000); this.g.beginPath(); this.g.arc(this.X(p.x), this.Y(p.y), 6 * this.k, 0, Math.PI * 2); this.g.lineWidth = 3 * this.k; this.g.strokeStyle = '#ed1121'; this.g.stroke(); this.g.globalAlpha = 1; continue; }
      const r = { hit0: 0, hit50: 50, hit100: 100, hit300: 300 }[p.name];
      if (r === undefined) continue;
      A.drawJudgement(this.g, this.X(p.x), this.Y(p.y), this.S, r, t - p.t);
    }
  }
  drawHud(t, now) {
    if (!settings.showHud) return;
    if (!this.argon) return this.legacy_drawHud(t, now);
    drawHudCommon(this, t, now);
  }
  drawCursor(now) {
    if (!this.argon) return this.legacy_drawCursor(now);
    A.drawCursor(this.g, this.X(this.cursor.x), this.Y(this.cursor.y), this.hs * settings.cursorSize, this.isHeld());
  }

}

function edgeSample(o, i) {
  const s = o.edgeSets[i];
  if (!s) return o.sample;
  return [s[0] || o.sample?.[0] || 0, s[1] || o.sample?.[1] || 0, o.sample?.[2] || 0, o.sample?.[3] || 0];
}

function roundRect(g, x, y, w, h, r) {
  g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
}

export { applyMods };
