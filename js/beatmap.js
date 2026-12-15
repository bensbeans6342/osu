// .osu parsing and osu!-standard / mania beatmap processing.
// Formulas follow osu!lazer (osu.Game.Rulesets.Osu / Mania) where practical.

export const MODE = { OSU: 0, TAIKO: 1, CATCH: 2, MANIA: 3 };
export const MODE_NAMES = ['osu!', 'osu!taiko', 'osu!catch', 'osu!mania'];

const DEFAULT_COMBO_COLOURS = [[255, 192, 0], [0, 202, 0], [18, 124, 255], [242, 24, 57]];

function kv(line) {
  const i = line.indexOf(':');
  if (i < 0) return null;
  return [line.slice(0, i).trim(), line.slice(i + 1).trim()];
}

/** Parse only what the song list needs (fast). */
export function parseHeader(text) {
  const bm = parse(text, { headerOnly: true });
  return bm;
}

export function parse(text, opts = {}) {
  const bm = {
    general: { AudioFilename: '', AudioLeadIn: 0, PreviewTime: -1, Mode: 0, StackLeniency: 0.7, SampleSet: 'Normal' },
    metadata: { Title: '', Artist: '', Creator: '', Version: '', Source: '', Tags: '', TitleUnicode: '', ArtistUnicode: '' },
    difficulty: { HPDrainRate: 5, CircleSize: 5, OverallDifficulty: 5, ApproachRate: -1, SliderMultiplier: 1.4, SliderTickRate: 1 },
    background: null,
    breaks: [],
    timing: [],
    colours: [],
    objects: [],
    formatVersion: 14,
  };
  const lines = text.replace(/^﻿/, '').split(/\r?\n/);
  let section = '';
  const m = /osu file format v(\d+)/.exec(lines[0] || '');
  if (m) bm.formatVersion = +m[1];
  for (let raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith('//')) continue;
    if (line[0] === '[' && line.endsWith(']')) { section = line.slice(1, -1); continue; }
    switch (section) {
      case 'General': {
        const p = kv(line); if (!p) break;
        bm.general[p[0]] = isNaN(+p[1]) || p[1] === '' ? p[1] : +p[1];
        if (p[0] === 'AudioFilename') bm.general.AudioFilename = p[1];
        break;
      }
      case 'Metadata': { const p = kv(line); if (p) bm.metadata[p[0]] = p[1]; break; }
      case 'Difficulty': { const p = kv(line); if (p) bm.difficulty[p[0]] = parseFloat(p[1]); break; }
      case 'Events': {
        const parts = line.split(',');
        const t = parts[0].trim();
        if ((t === '0' || t === 'Background') && parts[2] && !bm.background) bm.background = parts[2].replace(/"/g, '').trim();
        else if (t === '2' || t === 'Break') bm.breaks.push({ start: +parts[1], end: +parts[2] });
        break;
      }
      case 'TimingPoints': {
        if (opts.headerOnly && bm.timing.length > 200) break;
        const p = line.split(',');
        const beatLength = +p[1];
        const uninherited = p.length < 7 ? true : p[6].trim() === '1';
        bm.timing.push({
          time: +p[0], beatLength, meter: +(p[2] || 4), sampleSet: +(p[3] || 0), sampleIndex: +(p[4] || 0),
          volume: p[5] !== undefined ? +p[5] : 100, uninherited: uninherited && beatLength > 0, kiai: ((+(p[7] || 0)) & 1) === 1,
        });
        break;
      }
      case 'Colours': {
        const p = kv(line); if (!p) break;
        if (/^Combo\d+$/.test(p[0])) {
          const c = p[1].split(',').map(Number);
          bm.colours.push([c[0], c[1], c[2]]);
        }
        break;
      }
      case 'HitObjects': {
        if (opts.headerOnly) { bm.objects.push(line); break; }
        const o = parseObject(line, bm);
        if (o) bm.objects.push(o);
        break;
      }
    }
  }
  if (bm.difficulty.ApproachRate < 0) bm.difficulty.ApproachRate = bm.difficulty.OverallDifficulty;
  bm.hasColours = bm.colours.length > 0;
  if (!bm.colours.length) bm.colours = DEFAULT_COMBO_COLOURS.map(c => c.slice());
  bm.timing.sort((a, b) => a.time - b.time);
  if (opts.headerOnly) {
    const objs = bm.objects;
    bm.objectCount = objs.length;
    bm.counts = { circles: 0, sliders: 0, spinners: 0, holds: 0 };
    for (const l of objs) { const t = +l.split(',')[3]; if (t & 1) bm.counts.circles++; else if (t & 2) bm.counts.sliders++; else if (t & 8) bm.counts.spinners++; else if (t & 128) bm.counts.holds++; }
    const first = objs.length ? +objs[0].split(',')[2] : 0;
    const lastParts = objs.length ? objs[objs.length - 1].split(',') : null;
    let last = lastParts ? +lastParts[2] : 0;
    if (lastParts && (+lastParts[3] & 8)) last = +lastParts[5];
    if (lastParts && (+lastParts[3] & 128)) last = +lastParts[5].split(':')[0];
    bm.firstTime = first; bm.lastTime = last;
    bm.objects = [];
    bm.bpm = mainBpm(bm, last);
  }
  return bm;
}

function mainBpm(bm, lastTime) {
  const red = bm.timing.filter(t => t.uninherited);
  if (!red.length) return 0;
  const durations = new Map();
  for (let i = 0; i < red.length; i++) {
    const end = i + 1 < red.length ? red[i + 1].time : Math.max(lastTime, red[i].time);
    const d = end - (i === 0 ? Math.min(0, red[i].time) : red[i].time);
    const bpm = Math.round(60000 / red[i].beatLength);
    durations.set(bpm, (durations.get(bpm) || 0) + d);
  }
  let best = 0, bestD = -1;
  for (const [b, d] of durations) if (d > bestD) { best = b; bestD = d; }
  return best;
}

function parseObject(line, bm) {
  const p = line.split(',');
  if (p.length < 5) return null;
  const type = +p[3];
  const o = {
    x: +p[0], y: +p[1], time: +p[2], type, hitsound: +p[4] || 0,
    newCombo: (type & 4) !== 0, comboSkip: (type >> 4) & 7,
  };
  let extrasIdx = 5;
  if (type & 1) o.kind = 'circle';
  else if (type & 2) {
    o.kind = 'slider';
    o.curve = parseCurve(o.x, o.y, p[5]);
    o.slides = Math.max(1, +p[6] || 1);
    o.pixelLength = +p[7] || 0;
    o.edgeSounds = p[8] ? p[8].split('|').map(Number) : [];
    o.edgeSets = p[9] ? p[9].split('|').map(s => s.split(':').map(Number)) : [];
    extrasIdx = 10;
  } else if (type & 8) {
    o.kind = 'spinner'; o.endTime = +p[5]; extrasIdx = 6;
  } else if (type & 128) {
    o.kind = 'hold';
    const ex = (p[5] || '').split(':');
    o.endTime = +ex[0];
    o.sample = ex.slice(1).map(Number);
    return o;
  } else return null;
  const ex = (p[extrasIdx] || '').split(':');
  o.sample = [+ex[0] || 0, +ex[1] || 0, +ex[2] || 0, +ex[3] || 0, ex[4] || ''];
  return o;
}

function parseCurve(x, y, s) {
  const tokens = (s || '').split('|');
  const segments = [];
  let cur = { type: tokens[0] || 'B', points: [[x, y]] };
  for (let i = 1; i < tokens.length; i++) {
    const t = tokens[i];
    if (/^[A-Za-z]$/.test(t)) {
      const last = cur.points[cur.points.length - 1];
      if (cur.points.length > 1) segments.push(cur);
      cur = { type: t, points: [last.slice()] };
      continue;
    }
    const [a, b] = t.split(':').map(Number);
    if (isNaN(a) || isNaN(b)) continue;
    cur.points.push([a, b]);
  }
  segments.push(cur);
  return segments;
}

// ---------- slider path ----------

function bezierPoints(pts) {
  // control-polygon-length based sampling
  let len = 0;
  for (let i = 1; i < pts.length; i++) len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  const steps = Math.max(2, Math.min(600, Math.ceil(len / 2.5)));
  const out = [];
  const tmp = pts.map(p => p.slice());
  for (let s = 0; s <= steps; s++) {
    const t = s / steps;
    for (let i = 0; i < pts.length; i++) { tmp[i][0] = pts[i][0]; tmp[i][1] = pts[i][1]; }
    for (let k = pts.length - 1; k > 0; k--)
      for (let i = 0; i < k; i++) {
        tmp[i][0] += (tmp[i + 1][0] - tmp[i][0]) * t;
        tmp[i][1] += (tmp[i + 1][1] - tmp[i][1]) * t;
      }
    out.push([tmp[0][0], tmp[0][1]]);
  }
  return out;
}

function perfectPoints(pts) {
  const [a, b, c] = pts;
  const d = 2 * (a[0] * (b[1] - c[1]) + b[0] * (c[1] - a[1]) + c[0] * (a[1] - b[1]));
  if (Math.abs(d) < 1e-3) return null;
  const aSq = a[0] * a[0] + a[1] * a[1], bSq = b[0] * b[0] + b[1] * b[1], cSq = c[0] * c[0] + c[1] * c[1];
  const cx = (aSq * (b[1] - c[1]) + bSq * (c[1] - a[1]) + cSq * (a[1] - b[1])) / d;
  const cy = (aSq * (c[0] - b[0]) + bSq * (a[0] - c[0]) + cSq * (b[0] - a[0])) / d;
  const r = Math.hypot(a[0] - cx, a[1] - cy);
  const t0 = Math.atan2(a[1] - cy, a[0] - cx);
  let t2 = Math.atan2(c[1] - cy, c[0] - cx);
  // direction: is b on the left of a->c?
  const ccw = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) < 0;
  if (ccw) { while (t2 < t0) t2 += 2 * Math.PI; }
  else { while (t2 > t0) t2 -= 2 * Math.PI; }
  const range = t2 - t0;
  const steps = Math.max(2, Math.min(800, Math.ceil(Math.abs(range) * r / 2)));
  const out = [];
  for (let i = 0; i <= steps; i++) {
    const t = t0 + range * i / steps;
    out.push([cx + r * Math.cos(t), cy + r * Math.sin(t)]);
  }
  return out;
}

function catmullPoints(pts) {
  const out = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const v1 = i > 0 ? pts[i - 1] : pts[i];
    const v2 = pts[i];
    const v3 = pts[i + 1];
    const v4 = i < pts.length - 2 ? pts[i + 2] : [2 * v3[0] - v2[0], 2 * v3[1] - v2[1]];
    for (let c = 0; c < 50; c++) {
      const t = c / 50, t2 = t * t, t3 = t2 * t;
      const f = (a, b, cc, dd) => 0.5 * (2 * b + (-a + cc) * t + (2 * a - 5 * b + 4 * cc - dd) * t2 + (-a + 3 * b - 3 * cc + dd) * t3);
      out.push([f(v1[0], v2[0], v3[0], v4[0]), f(v1[1], v2[1], v3[1], v4[1])]);
    }
  }
  out.push(pts[pts.length - 1].slice());
  return out;
}

function segmentPoints(type, pts) {
  if (pts.length < 2) return pts.slice();
  if (type === 'L') return pts.slice();
  if (type === 'P' && pts.length === 3) {
    const r = perfectPoints(pts);
    if (r) return r;
    return bezierPoints(pts);
  }
  if (type === 'C') return catmullPoints(pts);
  // bezier: split at repeated points (red anchors)
  const out = [];
  let start = 0;
  for (let i = 1; i < pts.length; i++) {
    const last = i === pts.length - 1;
    const dup = !last && pts[i][0] === pts[i + 1][0] && pts[i][1] === pts[i + 1][1];
    if (dup || last) {
      const sub = pts.slice(start, i + 1);
      const s = sub.length > 1 ? bezierPoints(sub) : sub;
      if (out.length) s.shift();
      out.push(...s);
      start = i + 1;
      if (dup) i++;
    }
  }
  return out;
}

/** Build path with cumulative lengths, clipped/extended to pixelLength. */
export function buildPath(segments, pixelLength) {
  let pts = [];
  for (const seg of segments) {
    const s = segmentPoints(seg.type.toUpperCase(), seg.points);
    if (pts.length) s.shift();
    pts.push(...s);
  }
  // remove zero-length steps
  const clean = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const l = clean[clean.length - 1];
    if (Math.abs(pts[i][0] - l[0]) > 1e-6 || Math.abs(pts[i][1] - l[1]) > 1e-6) clean.push(pts[i]);
  }
  pts = clean;
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  let total = cum[cum.length - 1];
  const target = pixelLength > 0 ? pixelLength : total;
  if (pts.length === 1) { pts.push(pts[0].slice()); cum.push(0); }
  if (target < total) {
    // truncate
    let i = cum.findIndex(c => c >= target);
    const a = pts[i - 1], b = pts[i];
    const segLen = cum[i] - cum[i - 1] || 1;
    const t = (target - cum[i - 1]) / segLen;
    pts = pts.slice(0, i);
    pts.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    cum.length = i; cum.push(target);
  } else if (target > total && pts.length >= 2) {
    // extend linearly along the last direction
    const a = pts[pts.length - 2], b = pts[pts.length - 1];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const extra = target - total;
    pts.push([b[0] + (b[0] - a[0]) / l * extra, b[1] + (b[1] - a[1]) / l * extra]);
    cum.push(target);
  }
  total = target;
  return { pts, cum, length: total };
}

export function pathAt(path, dist) {
  const { pts, cum } = path;
  if (dist <= 0) return pts[0];
  if (dist >= path.length) return pts[pts.length - 1];
  let lo = 0, hi = cum.length - 1;
  while (lo < hi - 1) { const mid = (lo + hi) >> 1; if (cum[mid] < dist) lo = mid; else hi = mid; }
  const seg = cum[hi] - cum[lo] || 1;
  const t = (dist - cum[lo]) / seg;
  return [pts[lo][0] + (pts[hi][0] - pts[lo][0]) * t, pts[lo][1] + (pts[hi][1] - pts[lo][1]) * t];
}

// ---------- difficulty helpers ----------

export function diffRange(d, min, mid, max) {
  if (d > 5) return mid + (max - mid) * (d - 5) / 5;
  if (d < 5) return mid - (mid - min) * (5 - d) / 5;
  return mid;
}

export function applyMods(diff, mods) {
  const d = { ...diff };
  if (mods.EZ) { d.CircleSize *= 0.5; d.ApproachRate *= 0.5; d.OverallDifficulty *= 0.5; d.HPDrainRate *= 0.5; }
  if (mods.HR) {
    d.CircleSize = Math.min(10, d.CircleSize * 1.3); d.ApproachRate = Math.min(10, d.ApproachRate * 1.4);
    d.OverallDifficulty = Math.min(10, d.OverallDifficulty * 1.4); d.HPDrainRate = Math.min(10, d.HPDrainRate * 1.4);
  }
  return d;
}

export function rateOf(mods) { return mods.DT ? 1.5 : mods.HT ? 0.75 : 1; }

/** Timing state at a time: { beatLength, sv, sampleSet, sampleIndex, volume, kiai } */
export function makeTimingLookup(bm) {
  const tps = bm.timing;
  const defaultSet = { normal: 1, soft: 2, drum: 3 }[String(bm.general.SampleSet).toLowerCase()] || 1;
  return function at(time) {
    let red = null, last = null;
    for (const tp of tps) {
      if (tp.time > time + 1) break; // tiny lenience like stable
      if (tp.uninherited) red = tp;
      last = tp;
    }
    if (!red) red = tps.find(t => t.uninherited) || { beatLength: 500, time: 0 };
    if (!last) last = tps[0] || red;
    let sv = 1;
    if (last && !last.uninherited && last.time >= red.time) sv = Math.min(10, Math.max(0.1, -100 / last.beatLength));
    if (!isFinite(sv)) sv = 1;
    return {
      beatLength: red.beatLength, redTime: red.time, meter: red.meter || 4, sv,
      sampleSet: last.sampleSet || defaultSet, sampleIndex: last.sampleIndex || 0,
      volume: last.volume ?? 100, kiai: !!last.kiai,
    };
  };
}

const SET_NAMES = ['', 'normal', 'soft', 'drum'];
export function sampleSetName(i) { return SET_NAMES[i] || 'normal'; }

/** Full osu!standard processing: combos, colours, slider timing/ticks, stacking. */
export function processOsu(bm, mods = {}) {
  const diff = applyMods(bm.difficulty, mods);
  const at = makeTimingLookup(bm);
  const radius = 54.4 - 4.48 * diff.CircleSize; // osu!px
  const preempt = diffRange(diff.ApproachRate, 1800, 1200, 450);
  const fadeIn = 400 * Math.min(1, preempt / 450);
  const od = diff.OverallDifficulty;
  const windows = { 300: diffRange(od, 80, 50, 20), 100: diffRange(od, 140, 100, 60), 50: diffRange(od, 200, 150, 100), miss: 400 };
  let comboIndex = -1, comboNumber = 0, colourIdx = 0;
  const colours = bm.colours;
  const objs = [];
  for (let i = 0; i < bm.objects.length; i++) {
    const src = bm.objects[i];
    if (src.kind === 'hold') continue;
    const o = { ...src, index: objs.length, stack: 0 };
    if (i === 0 || src.newCombo || src.kind === 'spinner' || (objs.length && objs[objs.length - 1].kind === 'spinner')) {
      if (i !== 0) colourIdx = (colourIdx + 1 + (src.newCombo ? src.comboSkip : 0)) % colours.length;
      comboIndex++; comboNumber = 0;
    }
    comboNumber++;
    o.comboNumber = comboNumber; o.comboIndex = comboIndex; o.colour = colours[colourIdx % colours.length];
    const tp = at(o.time);
    o.timing = tp;
    if (o.kind === 'slider') {
      o.path = buildPath(o.curve, o.pixelLength);
      const velocity = (100 * bm.difficulty.SliderMultiplier * tp.sv) / tp.beatLength; // px per ms
      o.spanDuration = o.path.length / velocity;
      o.endTime = o.time + o.spanDuration * o.slides;
      o.duration = o.endTime - o.time;
      // ticks (along a single span, in distance)
      const tickDist = (100 * bm.difficulty.SliderMultiplier * tp.sv) / bm.difficulty.SliderTickRate * (bm.formatVersion < 8 ? 1 / tp.sv : 1);
      const minFromEnd = velocity * 10;
      const ticks = [];
      if (tickDist > 0 && isFinite(tickDist)) {
        for (let d = tickDist; d < o.path.length - minFromEnd; d += tickDist) {
          if (ticks.length > 200) break;
          ticks.push(d);
        }
      }
      o.nested = [];
      for (let span = 0; span < o.slides; span++) {
        const spanStart = o.time + span * o.spanDuration;
        const reversed = span % 2 === 1;
        const list = reversed ? ticks.slice().reverse() : ticks;
        for (const d of list) {
          const prog = reversed ? (o.path.length - d) / o.path.length : d / o.path.length;
          o.nested.push({ kind: 'tick', time: spanStart + prog * o.spanDuration, dist: d, span });
        }
        if (span < o.slides - 1) o.nested.push({ kind: 'repeat', time: spanStart + o.spanDuration, span, edge: span + 1 });
      }
      o.nested.sort((a, b) => a.time - b.time);
      // legacy tail is judged slightly before the actual end
      o.tailTime = Math.max(o.time + o.duration / 2, o.endTime - 36);
      o.endPos = pathAt(o.path, (o.slides % 2 === 1) ? o.path.length : 0);
    } else if (o.kind === 'spinner') {
      o.duration = o.endTime - o.time;
      o.x = 256; o.y = 192;
      const minRps = diffRange(od, 1.5, 2.5, 3.75);
      o.spinsRequired = Math.max(1, Math.floor(o.duration / 1000 * minRps * 0.6));
      o.maxSpins = Math.floor(o.duration / 1000 * 477 / 60);
      o.endPos = [256, 192];
    } else {
      o.endTime = o.time; o.endPos = [o.x, o.y];
    }
    if (mods.HR) {
      o.y = 384 - o.y;
      if (o.path) { o.path.pts = o.path.pts.map(p => [p[0], 384 - p[1]]); o.endPos = [o.endPos[0], 384 - o.endPos[1]]; }
    }
    objs.push(o);
  }
  applyStacking(objs, bm.general.StackLeniency ?? 0.7, preempt, radius, bm.formatVersion);
  const stackUnit = radius * 0.1;
  for (const o of objs) {
    if (!o.stack) continue;
    const off = -o.stack * stackUnit;
    o.x += off; o.y += off;
    if (o.path) o.path.pts = o.path.pts.map(p => [p[0] + off, p[1] + off]);
    o.endPos = [o.endPos[0] + off, o.endPos[1] + off];
  }
  return { objects: objs, radius, preempt, fadeIn, windows, diff, at };
}

function applyStacking(objs, leniency, preempt, radius, version) {
  const threshold = preempt * leniency;
  const STACK_DISTANCE = 3;
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const pos = o => [o.x, o.y];
  if (version < 6) {
    // old (pre-v6) algorithm
    for (let i = 0; i < objs.length; i++) {
      const cur = objs[i];
      if (cur.stack !== 0 && cur.kind !== 'slider') continue;
      let startTime = cur.endTime;
      let sliderStack = 0;
      for (let j = i + 1; j < objs.length; j++) {
        if (objs[j].time - threshold > startTime) break;
        if (dist(pos(objs[j]), pos(cur)) < STACK_DISTANCE) {
          cur.stack++; startTime = objs[j].endTime;
        } else if (dist(pos(objs[j]), cur.endPos) < STACK_DISTANCE) {
          sliderStack++; objs[j].stack -= sliderStack; startTime = objs[j].endTime;
        }
      }
    }
    return;
  }
  // lazer / stable v6+ algorithm
  for (let i = objs.length - 1; i > 0; i--) {
    let n = i;
    let objI = objs[i];
    if (objI.stack !== 0 || objI.kind === 'spinner') continue;
    if (objI.kind === 'circle') {
      while (--n >= 0) {
        const objN = objs[n];
        if (objN.kind === 'spinner') continue;
        if (objI.time - threshold > objN.endTime) break;
        if (objN.kind === 'slider' && dist(objN.endPos, pos(objI)) < STACK_DISTANCE) {
          const offset = objI.stack - objN.stack + 1;
          for (let j = n + 1; j <= i; j++) {
            if (dist(objN.endPos, pos(objs[j])) < STACK_DISTANCE) objs[j].stack -= offset;
          }
          break;
        }
        if (dist(pos(objN), pos(objI)) < STACK_DISTANCE) {
          objN.stack = objI.stack + 1;
          objI = objN;
        }
      }
    } else if (objI.kind === 'slider') {
      while (--n >= 0) {
        const objN = objs[n];
        if (objN.kind === 'spinner') continue;
        if (objI.time - threshold > objN.time) break;
        if (dist(objN.endPos, pos(objI)) < STACK_DISTANCE) {
          objN.stack = objI.stack + 1;
          objI = objN;
        }
      }
    }
  }
}

/** Mania processing. */
export function processMania(bm, mods = {}) {
  const diff = applyMods(bm.difficulty, mods);
  const keys = Math.max(1, Math.min(10, Math.round(bm.difficulty.CircleSize)));
  const od = diff.OverallDifficulty;
  const hr = mods.HR ? 1 / 1.4 : mods.EZ ? 1.4 : 1;
  const windows = {
    320: 16 * hr, 300: (64 - 3 * od) * hr, 200: (97 - 3 * od) * hr, 100: (127 - 3 * od) * hr, 50: (151 - 3 * od) * hr, miss: (188 - 3 * od) * hr,
  };
  const at = makeTimingLookup(bm);
  const notes = [];
  for (const src of bm.objects) {
    const col = Math.max(0, Math.min(keys - 1, Math.floor(src.x * keys / 512)));
    const n = { col, time: src.time, endTime: src.kind === 'hold' ? src.endTime : src.time, hold: src.kind === 'hold', hitsound: src.hitsound, sample: src.sample, timing: at(src.time) };
    if (src.kind === 'hold' || src.kind === 'circle' || src.kind === 'slider' || src.kind === 'spinner') notes.push(n);
  }
  notes.sort((a, b) => a.time - b.time || a.col - b.col);
  return { notes, keys, windows, diff, at };
}

/** Very rough difficulty number for sorting / display (not lazer star rating). */
export function roughDensity(bm) {
  const len = Math.max(1, (bm.lastTime - bm.firstTime) / 1000);
  return bm.objectCount / len;
}
