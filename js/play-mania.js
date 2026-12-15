// osu!mania gameplay (1–10 keys), notes and hold notes.
import { processMania, rateOf } from './beatmap.js';
import { settings, MANIA_DEFAULT_KEYS } from './settings.js';
import * as skin from './skin.js';
import * as A from './argon.js';
import { ui } from './audio.js';
import {
  fitCanvas, drawTex, drawDigits, HUD_TEXTURES, songTime, HitSounds, loadMusic, loadBackground, drawBackground,
  pauseMenu, modMultiplier, rankFor,
} from './play-common.js';

const VALUES = { 320: 320, 300: 300, 200: 200, 100: 100, 50: 50, 0: 0 };
const JUDGE_TEX = { 320: 'mania-hit300g-0', 300: 'mania-hit300', 200: 'mania-hit200', 100: 'mania-hit100', 50: 'mania-hit50', 0: 'mania-hit0' };

function columnTypes(keys) {
  const out = [];
  const half = Math.floor(keys / 2);
  for (let i = 0; i < half; i++) out.push(i % 2 === 0 ? '1' : '2');
  const left = out.slice();
  if (keys % 2 === 1) out.push('S');
  out.push(...left.reverse());
  return out;
}

export class ManiaPlayer {
  constructor({ canvas, bm, files, mods, onFinish, onQuit, onRetry }) {
    Object.assign(this, { canvas, bm, files, mods, onFinish, onQuit, onRetry });
    this.g = canvas.getContext('2d');
    this.rate = rateOf(mods);
    this.alive = true;
    this.combo = 0; this.maxCombo = 0; this.health = 1;
    this.counts = { 320: 0, 300: 0, 200: 0, 100: 0, 50: 0, 0: 0 };
    this.valueSum = 0; this.judged = 0;
    this.paused = false; this.failed = false; this.finished = false;
    this.lastJudge = null; this.comboPop = 0;
  }

  async load(progress = () => {}) {
    const P = processMania(this.bm, this.mods);
    Object.assign(this, P);
    if (!this.notes.length) throw new Error('This difficulty has no notes.');
    this.types = columnTypes(this.keys);
    this.cols = Array.from({ length: this.keys }, () => []);
    for (const n of this.notes) { n.state = 0; n.head = null; this.cols[n.col].push(n); } // state 0 pending, 1 holding, 2 done
    this.colIdx = new Array(this.keys).fill(0);
    this.pressed = new Array(this.keys).fill(false);
    this.lightT = new Array(this.keys).fill(-1e9);
    this.keyMap = (settings.maniaKeys && settings.maniaKeys[this.keys]) || MANIA_DEFAULT_KEYS[this.keys];
    progress('Loading skin…');
    const tex = new Set(['mania-stage-hint', 'mania-stage-light', 'mania-stage-left', 'mania-stage-right', ...Object.values(JUDGE_TEX), ...HUD_TEXTURES]);
    for (const t of new Set(this.types)) for (const s of ['', 'H', 'L-0']) tex.add(`mania-note${t}${s}`);
    for (const t of new Set(this.types)) { tex.add(`mania-key${t}`); tex.add(`mania-key${t}D`); }
    await skin.preload([...tex]);
    progress('Loading sounds…');
    this.sounds = new HitSounds(this.files);
    await this.sounds.load();
    progress('Loading music…');
    this.track = await loadMusic(this.files, this.bm.general.AudioFilename, this.rate);
    this.bg = await loadBackground(this.files, this.bm.background);
    this.firstTime = this.notes[0].time;
    this.lastTime = Math.max(...this.notes.map(n => n.endTime));
    this.modMult = modMultiplier(this.mods);
    this.missPenalty = 0.04 + 0.01 * this.diff.HPDrainRate;
  }

  start() {
    const startAt = Math.min(0, -(this.bm.general.AudioLeadIn || 0), this.firstTime - 2000);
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
    document.querySelectorAll('.play-overlay').forEach(e => e.remove());
  }

  time() { return this.paused ? this.pauseTime : songTime(this.track); }

  bind() {
    this.onKeyDown = e => {
      if (e.code === 'Escape') { e.preventDefault(); if (!this.failed && !this.finished) this.togglePause(); return; }
      if (e.code === 'Backquote') { e.preventDefault(); this.retry(); return; }
      if (this.paused || this.failed) return;
      const col = this.keyMap.indexOf(e.code);
      if (col >= 0) { e.preventDefault(); if (!e.repeat) this.down(col); return; }
      if (e.code === 'Space' && this.canSkip()) { e.preventDefault(); this.skip(); }
    };
    this.onKeyUp = e => { const col = this.keyMap.indexOf(e.code); if (col >= 0) this.up(col); };
    this.onPointerDown = e => {
      if (this.paused || this.failed) return;
      const col = this.colAt(e);
      if (col >= 0) { this.pointerCols.set(e.pointerId, col); this.down(col); }
      else if (this.canSkip()) this.skip();
    };
    this.onPointerUp = e => { const c = this.pointerCols.get(e.pointerId); if (c !== undefined) { this.pointerCols.delete(e.pointerId); this.up(c); } };
    this.pointerCols = new Map();
    this.onBlur = () => { if (!this.paused && !this.failed && !this.finished && !this.mods.AT) this.togglePause(); };
    this.onCtx = e => e.preventDefault();
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    this.canvas.addEventListener('pointerdown', this.onPointerDown);
    this.canvas.addEventListener('pointerup', this.onPointerUp);
    this.canvas.addEventListener('pointercancel', this.onPointerUp);
    this.canvas.addEventListener('contextmenu', this.onCtx);
    window.addEventListener('blur', this.onBlur);
  }
  unbind() {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    this.canvas.removeEventListener('pointerup', this.onPointerUp);
    this.canvas.removeEventListener('pointercancel', this.onPointerUp);
    this.canvas.removeEventListener('contextmenu', this.onCtx);
    window.removeEventListener('blur', this.onBlur);
  }

  colAt(e) {
    const r = this.canvas.getBoundingClientRect(), dpr = this.canvas.width / r.width;
    const x = (e.clientX - r.left) * dpr;
    const c = Math.floor((x - this.stageX) / this.colW);
    return c >= 0 && c < this.keys ? c : -1;
  }

  down(col, at = null) {
    if (this.mods.AT && at === null) return;
    this.pressed[col] = true;
    this.lightT[col] = performance.now();
    const t = at ?? this.time();
    const list = this.cols[col];
    let i = this.colIdx[col];
    while (i < list.length && list[i].state === 2) i++;
    this.colIdx[col] = i;
    const n = list[i];
    if (!n || n.state !== 0) return;
    const dt = t - n.time;
    if (Math.abs(dt) > this.windows.miss) return;
    const r = this.resultFor(Math.abs(dt));
    this.sounds.play(n.hitsound, n.sample, n.timing, (col / Math.max(1, this.keys - 1) - 0.5) * 0.6);
    if (!n.hold) {
      n.state = 2; this.judge(r);
    } else {
      n.head = r;
      if (r === 0) { n.state = 2; this.judge(0); }
      else { n.state = 1; this.incCombo(); }
    }
  }

  up(col, at = null) {
    if (this.mods.AT && at === null) return;
    this.pressed[col] = false;
    const t = at ?? this.time();
    const n = this.cols[col].find(x => x.state === 1);
    if (!n) return;
    const dt = Math.abs(t - n.endTime);
    let tail;
    if (t < n.endTime - this.windows.miss * 1.5) tail = 0;
    else tail = this.resultFor(dt / 1.5);
    n.state = 2;
    this.judge(tail === 0 ? 0 : Math.min(n.head, tail));
  }

  resultFor(dt) {
    const w = this.windows;
    return dt <= w[320] ? 320 : dt <= w[300] ? 300 : dt <= w[200] ? 200 : dt <= w[100] ? 100 : dt <= w[50] ? 50 : 0;
  }

  judge(r) {
    this.counts[r]++; this.judged++;
    this.valueSum += VALUES[r];
    this.lastJudge = { r, t: performance.now() };
    if (r === 0) {
      if (this.combo >= 20) this.sounds.fx('combobreak', 0.6);
      this.combo = 0; this.health -= this.missPenalty;
    } else {
      this.incCombo();
      this.health = Math.min(1, this.health + (r >= 300 ? 0.02 : r === 200 ? 0.01 : r === 50 ? -0.005 : 0));
    }
  }
  incCombo() { this.combo++; this.comboPop = performance.now(); this.maxCombo = Math.max(this.maxCombo, this.combo); }

  update(t) {
    if (this.mods.AT) this.autoplay(t);
    const w = this.windows;
    for (let c = 0; c < this.keys; c++) {
      const list = this.cols[c];
      for (let i = this.colIdx[c]; i < list.length; i++) {
        const n = list[i];
        if (n.time - w.miss > t) break;
        if (n.state === 0 && t > n.time + w[50]) { n.state = 2; this.judge(0); }
        else if (n.state === 1 && t >= n.endTime) {
          // still holding at the end: perfect release
          n.state = 2;
          this.judge(n.head === 320 ? 320 : n.head);
        }
      }
      while (this.colIdx[c] < list.length && list[this.colIdx[c]].state === 2) this.colIdx[c]++;
    }
    if (this.health <= 0 && !this.mods.NF && !this.mods.AT && !this.failed) this.fail();
    this.health = Math.max(0, this.health);
    if (!this.finished && this.judged >= this.notes.length && t > this.lastTime + 300) this.finish();
  }

  autoplay(t) {
    if (!this.autoQ) { this.autoQ = this.notes.map(n => n); this.autoI = 0; this.autoRelease = []; }
    while (this.autoI < this.autoQ.length && this.autoQ[this.autoI].time <= t) {
      const n = this.autoQ[this.autoI++];
      this.down(n.col, n.time);
      this.autoRelease.push({ col: n.col, t: n.hold ? n.endTime : n.time + 50, hold: n.hold });
    }
    this.autoRelease = this.autoRelease.filter(r => {
      if (r.t <= t) {
        if (r.hold) { this.pressed[r.col] = true; return false; } // held through the end, update() completes it
        this.pressed[r.col] = false; return false;
      }
      return true;
    });
    // visual release of hold keys after they finish
    for (let c = 0; c < this.keys; c++) if (this.pressed[c] && !this.cols[c].some(n => n.state === 1) && !this.autoRelease.some(r => r.col === c)) this.pressed[c] = false;
  }

  canSkip() { return !this.paused && this.time() < this.firstTime - 3000; }
  skip() { if (this.canSkip()) { ui('UI/default-select', 0.4); this.track.play(this.firstTime - 1500); } }

  togglePause() {
    if (this.paused) return;
    this.pauseTime = songTime(this.track);
    this.track.stop(); this.paused = true;
    for (let c = 0; c < this.keys; c++) this.pressed[c] = false;
    pauseMenu({
      onContinue: () => { this.resumeAt = performance.now() + 600; this.resumeCountdown = true; },
      onRetry: () => this.retry(), onQuit: () => this.quit(),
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
    this.track.fadeOut(1500);
    this.failAt = performance.now();
    setTimeout(() => {
      if (!this.alive) return;
      pauseMenu({ title: 'failed', subtitle: 'you can do better than that', failed: true, onRetry: () => this.retry(), onQuit: () => this.quit() });
    }, 1600);
  }
  finish() {
    this.finished = true;
    setTimeout(() => { if (!this.alive) return; const r = this.result(); this.track.fadeOut(600); this.onFinish(r); }, 900);
  }
  result() {
    const c = this.counts;
    const total = this.judged;
    const acc = total ? (300 * (c[320] + c[300]) + 200 * c[200] + 100 * c[100] + 50 * c[50]) / (300 * total) : 1;
    const score = this.notes.length ? 1e6 * this.valueSum / (320 * this.notes.length) * this.modMult : 0;
    return { ruleset: 3, score: Math.round(score), accuracy: acc, maxCombo: this.maxCombo, counts: { ...c }, rank: rankFor(acc, c[0], this.mods, 3), mods: { ...this.mods } };
  }
  retry() { this.destroy(); this.onRetry(); }
  quit() { this.destroy(); this.onQuit(); }

  loop = (now) => {
    if (!this.alive) return;
    if (this.resumeCountdown && now >= this.resumeAt) this.doResume();
    const t = this.time();
    if (!this.paused && !this.failed) this.update(t);
    this.render(t, now);
    this.raf = requestAnimationFrame(this.loop);
  };

  renderArgon(t, now) {
    const { w: W, h: H } = fitCanvas(this.canvas);
    const g = this.g, hs = H / 768;
    drawBackground(g, this.bg, W, H, Math.max(settings.bgDim, 0.5));
    const cols = argonColours(this.keys);
    const colW = Math.min(W * 0.9 / this.keys, 60 * hs * (this.keys <= 4 ? 1.3 : this.keys <= 7 ? 1.05 : 0.9));
    const stageW = colW * this.keys, stageX = (W - stageW) / 2;
    this.colW = colW; this.stageX = stageX;
    const hitY = H - 110 * hs;
    const scrollTime = 11485 / settings.maniaScrollSpeed * this.rate;
    g.fillStyle = 'rgba(0,0,0,0.85)'; g.fillRect(stageX, 0, stageW, H);
    for (let c = 0; c < this.keys; c++) {
      const x = stageX + c * colW, col = cols[c];
      const lit = this.pressed[c] ? 1 : Math.max(0, 1 - (now - this.lightT[c]) / 250);
      if (lit > 0) { const gr = g.createLinearGradient(0, hitY - 300 * hs, 0, hitY); gr.addColorStop(0, 'rgba(0,0,0,0)'); gr.addColorStop(1, `rgba(${col},${0.35 * lit})`); g.fillStyle = gr; g.fillRect(x, hitY - 300 * hs, colW, 300 * hs); }
      if (c > 0) { g.fillStyle = 'rgba(255,255,255,0.06)'; g.fillRect(x - 0.5, 0, 1, hitY); }
    }
    const yOf = time => hitY - (time - t) / scrollTime * hitY;
    const nh = 16 * hs, pad = 2 * hs, rad = 6 * hs;
    const note = (x, y, col, a = 1) => {
      g.globalAlpha = a;
      const gr = g.createLinearGradient(0, y - nh / 2, 0, y + nh / 2); gr.addColorStop(0, `rgb(${col})`); gr.addColorStop(1, `rgb(${col.split(',').map(v => Math.round(v * 0.6)).join(',')})`);
      g.fillStyle = gr; g.beginPath(); g.roundRect(x + pad, y - nh / 2, colW - pad * 2, nh, rad); g.fill();
      g.fillStyle = 'rgba(255,255,255,0.9)'; g.beginPath(); g.roundRect(x + colW * 0.3, y - 1.5 * hs, colW * 0.4, 3 * hs, 2 * hs); g.fill();
      g.globalAlpha = 1;
    };
    for (let c = 0; c < this.keys; c++) {
      const x = stageX + c * colW, col = cols[c], list = this.cols[c];
      for (let i = Math.max(0, this.colIdx[c] - 4); i < list.length; i++) {
        const n = list[i];
        if (yOf(n.time) < -nh * 2) break;
        if (n.state === 2) continue;
        if (n.hold) {
          let yHead = yOf(n.time); if (n.state === 1) yHead = Math.min(yHead, hitY);
          const yTail = yOf(n.endTime);
          if (yTail > H) continue;
          g.fillStyle = `rgba(${col},${n.state === 1 ? 0.55 : 0.35})`; g.beginPath(); g.roundRect(x + colW * 0.12, yTail, colW * 0.76, Math.max(0, yHead - yTail), rad); g.fill();
          note(x, yTail, col, 0.8); note(x, yHead, col);
        } else { const y = yOf(n.time); if (y < H + nh) note(x, y, col); }
      }
    }
    // hit target + key area
    g.fillStyle = 'rgba(255,255,255,0.9)'; g.shadowColor = 'rgba(255,255,255,0.6)'; g.shadowBlur = 8 * hs;
    g.fillRect(stageX, hitY - 1.5 * hs, stageW, 3 * hs); g.shadowBlur = 0;
    for (let c = 0; c < this.keys; c++) {
      const x = stageX + c * colW, col = cols[c], on = this.pressed[c];
      g.fillStyle = on ? `rgba(${col},0.9)` : 'rgba(255,255,255,0.08)';
      g.beginPath(); g.roundRect(x + 4 * hs, hitY + 10 * hs, colW - 8 * hs, 56 * hs, 8 * hs); g.fill();
      g.strokeStyle = `rgba(${col},0.9)`; g.lineWidth = 2 * hs; g.stroke();
      g.fillStyle = on ? '#000' : 'rgba(255,255,255,0.6)'; g.font = `700 ${14 * hs}px Torus`; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText(keyText(this.keyMap[c]), x + colW / 2, hitY + 38 * hs);
    }
    g.textAlign = 'left'; g.textBaseline = 'alphabetic';
    if (this.lastJudge && now - this.lastJudge.t < 800) A.drawJudgement(g, W / 2, H * 0.45, hs * 1.4, this.lastJudge.r, now - this.lastJudge.t);
    if (this.combo > 1) { const pop = Math.max(0, 1 - (now - this.comboPop) / 120); A.drawCounter(g, this.combo, W / 2, H * 0.28, 34 * hs * (1 + 0.1 * pop), { align: 'center' }); }
    const r = this.result();
    A.drawHealth(g, 20 * hs, 20 * hs, Math.min(W * 0.32, 520 * hs), 10 * hs, this.health, 0);
    A.drawCounter(g, String(r.score).padStart(7, '0'), W - 20 * hs, 14 * hs, 40 * hs, { align: 'right', wire: 7 });
    A.drawCounter(g, (r.accuracy * 100).toFixed(2) + '%', W - 20 * hs, 62 * hs, 20 * hs, { align: 'right' });
    const prog = Math.max(0, Math.min(1, (t - this.firstTime) / Math.max(1, this.lastTime - this.firstTime)));
    g.fillStyle = 'rgba(255,255,255,0.2)'; g.fillRect(20 * hs, H - 14 * hs, W - 40 * hs, 3 * hs);
    g.fillStyle = '#fff'; g.fillRect(20 * hs, H - 14 * hs, (W - 40 * hs) * prog, 3 * hs);
    if (this.canSkip()) { g.fillStyle = 'rgba(255,255,255,0.85)'; g.font = `600 ${20 * hs}px Torus`; g.textAlign = 'center'; g.fillText('press Space to skip', W / 2, H * 0.55); g.textAlign = 'left'; }
    if (this.mods.AT) { g.fillStyle = 'rgba(255,255,255,0.7)'; g.font = `600 ${16 * hs}px Torus`; g.textAlign = 'center'; g.fillText('Watching autoplay', W / 2, 26 * hs); g.textAlign = 'left'; }
    if (this.resumeCountdown) { g.fillStyle = 'rgba(0,0,0,0.35)'; g.fillRect(0, 0, W, H); }
    if (this.failed) { const k = Math.min(1, (now - this.failAt) / 1600); g.fillStyle = `rgba(80,0,0,${k * 0.5})`; g.fillRect(0, 0, W, H); }
  }

  render(t, now) {
    if (skin.mode() === 'argon') return this.renderArgon(t, now);
    const { w: W, h: H } = fitCanvas(this.canvas);
    const g = this.g, hs = H / 768;
    drawBackground(g, this.bg, W, H, Math.max(settings.bgDim, 0.6));
    const colW = Math.min(W * 0.9 / this.keys, 64 * hs * (this.keys <= 4 ? 1.25 : this.keys <= 7 ? 1 : 0.85));
    const stageW = colW * this.keys, stageX = (W - stageW) / 2;
    this.colW = colW; this.stageX = stageX;
    const hitY = H * 0.86;
    const scrollTime = 11485 / settings.maniaScrollSpeed * this.rate;
    g.fillStyle = 'rgba(0,0,0,0.82)'; g.fillRect(stageX, 0, stageW, H);
    g.strokeStyle = 'rgba(255,255,255,0.08)'; g.lineWidth = 1;
    for (let c = 1; c < this.keys; c++) { g.beginPath(); g.moveTo(stageX + c * colW, 0); g.lineTo(stageX + c * colW, hitY); g.stroke(); }
    g.fillStyle = 'rgba(255,255,255,0.5)'; g.fillRect(stageX - 2 * hs, 0, 2 * hs, H); g.fillRect(stageX + stageW, 0, 2 * hs, H);
    // column lights
    const light = skin.tex('mania-stage-light');
    for (let c = 0; c < this.keys; c++) {
      const k = this.pressed[c] ? 1 : Math.max(0, 1 - (now - this.lightT[c]) / 200);
      if (k > 0 && light) {
        const lh = light.img.naturalHeight / light.d * hs * 0.9;
        g.globalAlpha = k * 0.85;
        g.drawImage(light.img, stageX + c * colW, hitY - lh, colW, lh);
        g.globalAlpha = 1;
      }
    }
    // notes
    const yOf = time => hitY - (time - t) / scrollTime * hitY;
    for (let c = 0; c < this.keys; c++) {
      const type = this.types[c];
      const note = skin.tex(`mania-note${type}`), head = skin.tex(`mania-note${type}H`) || note, body = skin.tex(`mania-note${type}L-0`);
      const x = stageX + c * colW;
      const nh = note ? note.img.naturalHeight / note.img.naturalWidth * colW : colW * 0.3;
      const list = this.cols[c];
      for (let i = this.colIdx[c] - 1 < 0 ? 0 : Math.max(0, this.colIdx[c] - 4); i < list.length; i++) {
        const n = list[i];
        if (yOf(n.time) < -nh * 2) break;
        if (n.state === 2) continue;
        if (n.hold) {
          let yHead = yOf(n.time);
          if (n.state === 1) yHead = Math.min(yHead, hitY);
          const yTail = yOf(n.endTime);
          if (yTail > H) continue;
          if (body) {
            g.globalAlpha = n.state === 1 ? 1 : 0.9;
            g.drawImage(body.img, x, yTail, colW, Math.max(0, yHead - yTail));
            g.globalAlpha = 1;
          }
          if (head) g.drawImage(head.img, x, yTail - nh / 2, colW, nh);
          if (head) g.drawImage(head.img, x, yHead - nh / 2, colW, nh);
        } else {
          const y = yOf(n.time);
          if (y > H + nh) continue;
          if (note) g.drawImage(note.img, x, y - nh / 2, colW, nh);
        }
      }
    }
    // hit line & keys
    const hint = skin.tex('mania-stage-hint');
    if (hint) g.drawImage(hint.img, stageX, hitY - hint.img.naturalHeight / hint.d * hs * 0.5, stageW, hint.img.naturalHeight / hint.d * hs);
    else { g.fillStyle = 'rgba(255,255,255,0.6)'; g.fillRect(stageX, hitY - 2, stageW, 4); }
    for (let c = 0; c < this.keys; c++) {
      const k = skin.tex(`mania-key${this.types[c]}${this.pressed[c] ? 'D' : ''}`);
      if (k) g.drawImage(k.img, stageX + c * colW, hitY, colW, H - hitY);
      g.fillStyle = 'rgba(255,255,255,0.35)'; g.font = `600 ${Math.round(14 * hs)}px Torus, system-ui, sans-serif`; g.textAlign = 'center';
      g.fillText(keyText(this.keyMap[c]), stageX + (c + 0.5) * colW, H - 12 * hs);
    }
    g.textAlign = 'left';
    // judgement + combo
    if (this.lastJudge && now - this.lastJudge.t < 500) {
      const k = (now - this.lastJudge.t) / 500;
      const tex = skin.tex(JUDGE_TEX[this.lastJudge.r]) || skin.tex('mania-hit300');
      if (tex) drawTex(g, tex, W / 2, H * 0.42, hs * 0.6 * (1.1 - 0.1 * Math.min(1, k * 4)), { alpha: k < 0.7 ? 1 : (1 - k) / 0.3 });
    }
    if (this.combo > 1) {
      const pop = Math.max(0, 1 - (now - this.comboPop) / 120);
      drawDigits(g, 'score', this.combo, W / 2, H * 0.28, 40 * hs * (1 + 0.1 * pop), { align: 'center' });
    }
    // HUD
    const r = this.result();
    drawDigits(g, 'score', String(r.score).padStart(7, '0'), W - 10 * hs, 6 * hs, 46 * hs * 0.75, { align: 'right' });
    drawDigits(g, 'score', (r.accuracy * 100).toFixed(2) + '%', W - 10 * hs, 46 * hs, 46 * hs * 0.45, { align: 'right' });
    // health bar along the stage
    g.fillStyle = 'rgba(255,255,255,0.15)'; g.fillRect(stageX + stageW + 8 * hs, H * 0.2, 6 * hs, H * 0.6);
    g.fillStyle = this.health > 0.3 ? '#8f6' : '#f64'; g.fillRect(stageX + stageW + 8 * hs, H * 0.2 + H * 0.6 * (1 - this.health), 6 * hs, H * 0.6 * this.health);
    const prog = Math.max(0, Math.min(1, (t - this.firstTime) / Math.max(1, this.lastTime - this.firstTime)));
    g.fillStyle = 'rgba(255,102,170,0.8)'; g.fillRect(0, H - 4 * hs, W * prog, 4 * hs);
    if (this.canSkip()) {
      g.fillStyle = 'rgba(255,255,255,0.85)'; g.font = `600 ${Math.round(22 * hs)}px Torus, system-ui, sans-serif`; g.textAlign = 'center';
      g.fillText('press Space to skip', W / 2, H * 0.55); g.textAlign = 'left';
    }
    if (this.mods.AT) {
      g.fillStyle = 'rgba(255,255,255,0.7)'; g.font = `600 ${Math.round(18 * hs)}px Torus, system-ui, sans-serif`; g.textAlign = 'center';
      g.fillText('AUTOPLAY', W / 2, 40 * hs); g.textAlign = 'left';
    }
    if (this.resumeCountdown) {
      g.fillStyle = 'rgba(0,0,0,0.35)'; g.fillRect(0, 0, W, H);
      g.fillStyle = '#fff'; g.font = `600 ${Math.round(40 * hs)}px Torus, system-ui, sans-serif`; g.textAlign = 'center';
      g.fillText('get ready…', W / 2, H / 2); g.textAlign = 'left';
    }
    if (this.failed) {
      const k = Math.min(1, (now - this.failAt) / 1600);
      g.fillStyle = `rgba(80,0,0,${k * 0.5})`; g.fillRect(0, 0, W, H);
    }
  }
}

function keyText(code) {
  if (!code) return '';
  if (code.startsWith('Key')) return code.slice(3);
  if (code === 'Space') return '␣';
  if (code === 'Semicolon') return ';';
  return code.replace('Digit', '');
}

const AC = { yellow: '255,197,40', orange: '252,109,1', pink: '213,35,90', purple: '203,60,236', cyan: '72,198,255', green: '100,192,92', special: '169,106,255' };
function argonColours(keys) {
  const L = { 1: ['yellow'], 2: ['green', 'cyan'], 3: ['green', 'special', 'cyan'], 4: ['yellow', 'orange', 'pink', 'purple'], 5: ['pink', 'orange', 'yellow', 'green', 'cyan'] }[keys];
  if (L) return L.map(n => AC[n]);
  const cyc = ['yellow', 'orange', 'pink', 'purple', 'cyan', 'green'];
  const half = Math.floor(keys / 2), out = [];
  for (let i = 0; i < half; i++) out.push(AC[cyc[i % 6]]);
  const right = out.slice().reverse();
  if (keys % 2) out.push(AC.special);
  return out.concat(right);
}
