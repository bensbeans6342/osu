// Star ratings from osu!'s strain-based difficulty model (aim + speed for osu!, column strains for mania).
// This is the compact classic formulation, so values are close to — not identical with — current lazer.
import { parse, processOsu, processMania, MODE, pathAt } from './beatmap.js';

const SECTION = 400;
const decay = (base, ms) => Math.pow(base, ms / 1000);

function difficultyValue(peaks) {
  const sorted = peaks.filter(p => p > 0).sort((a, b) => b - a);
  let w = 1, total = 0;
  for (const p of sorted) { total += p * w; w *= 0.9; }
  return total;
}

class StrainSkill {
  constructor(mult, decayBase) { this.mult = mult; this.decayBase = decayBase; this.strain = 1; this.peaks = []; this.peak = 0; this.sectionEnd = null; this.prevTime = 0; }
  process(time, value, dt) {
    if (this.sectionEnd === null) this.sectionEnd = Math.ceil(time / SECTION) * SECTION;
    while (time > this.sectionEnd) {
      this.peaks.push(this.peak);
      this.peak = this.strain * decay(this.decayBase, this.sectionEnd - this.prevTime);
      this.sectionEnd += SECTION;
    }
    this.strain = this.strain * decay(this.decayBase, dt) + value * this.mult;
    this.peak = Math.max(this.peak, this.strain);
    this.prevTime = time;
  }
  value() { return difficultyValue([...this.peaks, this.peak]); }
}

function osuStars(bm, mods) {
  const P = processOsu(bm, mods);
  const objs = P.objects.filter(o => o.kind !== 'spinner');
  if (objs.length < 2) return 0;
  const rate = mods.DT ? 1.5 : mods.HT ? 0.75 : 1;
  let scale = 52 / P.radius;
  if (P.radius < 30) scale *= 1 + Math.min(30 - P.radius, 5) / 50;
  const followR = 52 * 3; // approximate follow circle radius in normalised space
  // lazy slider travel (cursor only moves when the ball leaves the follow area)
  for (const o of objs) {
    o._lazyEnd = [o.x * scale, o.y * scale]; o._travel = 0;
    if (o.kind !== 'slider') continue;
    let cx = o.x * scale, cy = o.y * scale, travel = 0;
    const steps = Math.max(2, Math.ceil(o.duration / 10));
    for (let i = 1; i <= steps; i++) {
      const p = ballAt(o, o.time + o.duration * i / steps);
      const dx = p[0] * scale - cx, dy = p[1] * scale - cy, d = Math.hypot(dx, dy);
      if (d > followR) { const m = (d - followR) / d; cx += dx * m; cy += dy * m; travel += d - followR; }
    }
    o._lazyEnd = [cx, cy]; o._travel = travel;
  }
  const aim = new StrainSkill(26.25, 0.15), speed = new StrainSkill(1400, 0.3);
  const dexp = x => Math.pow(Math.max(0, x), 0.99);
  let prevJump = 0, prevStrainTime = 50;
  for (let i = 1; i < objs.length; i++) {
    const o = objs[i], prev = objs[i - 1], pp = objs[i - 2];
    if (o.time - prev.time < 25) continue; // (near-)simultaneous objects are a single gameplay event (lazer MIN_DELTA_TIME)
    const t = o.time / rate, dt = Math.max(1, t - prev.time / rate);
    const strainTime = Math.max(50, dt);
    const jump = Math.hypot(o.x * scale - prev._lazyEnd[0], o.y * scale - prev._lazyEnd[1]);
    const travel = prev._travel;
    let angle = null;
    if (pp) {
      const a = pp._lazyEnd, b = prev._lazyEnd, c = [o.x * scale, o.y * scale];
      const v1 = [a[0] - b[0], a[1] - b[1]], v2 = [c[0] - b[0], c[1] - b[1]];
      angle = Math.abs(Math.atan2(v1[0] * v2[1] - v1[1] * v2[0], v1[0] * v2[0] + v1[1] * v2[1]));
    }
    // aim (2019 classic)
    let bonus = 0;
    if (angle !== null && angle > Math.PI / 3) {
      const ab = Math.sqrt(Math.max(prevJump - 90, 0) * Math.pow(Math.sin(angle - Math.PI / 3), 2) * Math.max(jump - 90, 0));
      bonus = 1.5 * dexp(ab) / Math.max(107, prevStrainTime);
    }
    const je = dexp(jump), te = dexp(travel);
    const aimVal = Math.max(bonus + (je + te + Math.sqrt(te * je)) / Math.max(strainTime, 107), (Math.sqrt(te * je) + je + te) / strainTime);
    aim.process(t, aimVal, dt);
    // speed (2019 classic)
    const dist = Math.min(125, travel + jump);
    const sdt = Math.max(45, dt);
    let speedBonus = 1; if (sdt < 75) speedBonus = 1 + Math.pow((75 - sdt) / 40, 2);
    let angleBonus = 1;
    if (angle !== null && angle < 5 * Math.PI / 6) {
      angleBonus = 1 + Math.pow(Math.sin(1.5 * (5 * Math.PI / 6 - angle)), 2) / 3.57;
      if (angle < Math.PI / 2) {
        angleBonus = 1.28;
        if (dist < 90 && angle < Math.PI / 4) angleBonus += (1 - angleBonus) * Math.min((90 - dist) / 10, 1);
        else if (dist < 90) angleBonus += (1 - angleBonus) * Math.min((90 - dist) / 10, 1) * Math.sin((Math.PI / 2 - angle) / (Math.PI / 4));
      }
    }
    speed.process(t, (1 + (speedBonus - 1) * 0.75) * angleBonus * (0.95 + speedBonus * Math.pow(dist / 125, 3.5)) / strainTime, dt);
    prevJump = jump; prevStrainTime = strainTime;
  }
  const aimR = Math.sqrt(aim.value()) * 0.0675, speedR = Math.sqrt(speed.value()) * 0.0675;
  return aimR + speedR + Math.abs(aimR - speedR) / 2;
}

function ballAt(o, t) {
  const el = Math.max(0, Math.min(o.duration, t - o.time));
  let span = Math.min(o.slides - 1, Math.floor(el / o.spanDuration));
  let local = (el - span * o.spanDuration) / o.spanDuration;
  if (span % 2 === 1) local = 1 - local;
  return pathAt(o.path, local * o.path.length);
}

function maniaStars(bm, mods) {
  const P = processMania(bm, mods);
  const notes = P.notes;
  if (notes.length < 2) return 0;
  const rate = mods.DT ? 1.5 : mods.HT ? 0.75 : 1;
  const cols = P.keys;
  const individual = new Array(cols).fill(0), holdEnds = new Array(cols).fill(0);
  let overall = 1, prevTime = notes[0].time / rate, peak = 0, sectionEnd = Math.ceil(prevTime / SECTION) * SECTION;
  const peaks = [];
  for (const n of notes) {
    const t = n.time / rate, end = n.endTime / rate, dt = t - prevTime;
    while (t > sectionEnd) { peaks.push(peak); peak = (individual[n.col] + overall) * decay(0.3, sectionEnd - prevTime); sectionEnd += SECTION; }
    let holdFactor = 1, holdAddition = 0;
    for (let c = 0; c < cols; c++) {
      if (t < holdEnds[c] && end > holdEnds[c]) holdAddition = 1;
      if (end === holdEnds[c]) holdAddition = 0;
      if (holdEnds[c] > end) holdFactor = 1.25;
    }
    holdEnds[n.col] = end;
    for (let c = 0; c < cols; c++) individual[c] *= decay(0.125, dt);
    individual[n.col] += 2 * holdFactor;
    overall = overall * decay(0.3, dt) + (1 + holdAddition) * holdFactor;
    peak = Math.max(peak, individual[n.col] + overall);
    prevTime = t;
  }
  peaks.push(peak);
  return difficultyValue(peaks) * 0.018;
}

export async function computeStars(text, mode, mods = {}) {
  const bm = parse(text);
  if (mode === MODE.MANIA) return maniaStars(bm, mods);
  if (mode === MODE.OSU) return osuStars(bm, mods);
  return 0;
}
