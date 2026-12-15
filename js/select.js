// Song select (lazer's redesigned SongSelect): title wedge, details/leaderboard wedge, filter control,
// beatmap carousel (set + difficulty panels) and the screen footer.
import { $, $$, esc, sleep, fa, osuIcon, anim, applyScheme, SCHEME, starColour, starTextColour, fmtTime, view } from './core.js';
import { ui } from './audio.js';
import { music } from './music.js';
import { settings } from './settings.js';
import * as lib from './library.js';
import * as db from './storage.js';
import { MODE } from './beatmap.js';
import { openMods, modIcon, modColour, MOD_MULT, dialog, notify } from './overlays.js';
import { RULESETS } from './menu.js';
import { computeStars } from './difficulty.js';

let app;
const S = { sets: [], sel: null, diff: null, filter: '', mods: {}, tab: 'ranking', expanded: true, bgUrl: null, history: [] };
export const state = S;

export function init(a) {
  app = a;
  const el = $('#select');
  applyScheme(el, SCHEME.Blue);
  el.innerHTML = `
    <div class="ss-shade"></div>
    <div class="ss-left">
      <div class="ss-wedge title-wedge" id="ss-title"></div>
      <div class="ss-wedge details-wedge"><div class="ss-tabs"><button data-tab="details">Details</button><button data-tab="ranking">Local Ranking</button></div><div class="ss-details" id="ss-details"></div></div>
    </div>
    <div class="ss-right">
      <div class="ss-filter"><div class="ss-filter-in">
        <div class="ss-search">${fa('search', 16)}<input id="ss-q" placeholder="type in to search" spellcheck="false" autocomplete="off"><span class="ss-count" id="ss-count"></span></div>
        <div class="ss-filter-row"><span class="ss-dd"><small>Sort</small>Title</span><span class="ss-dd"><small>Group</small>No Grouping</span><span class="ss-toggle" id="ss-conv">show converts</span></div>
      </div></div>
      <div class="ss-carousel" id="ss-car"></div>
    </div>
    <div class="footer">
      <button class="ft-back" data-ft="back">${fa('chevronLeft', 17)}<span>back</span></button>
      <div class="ft-buttons">
        <button class="ft-btn" data-ft="mods" style="--acc:#b2ff66"><span class="ft-in"><span class="ft-text" id="ft-mods">mods</span>${fa('exchangeAlt', 16)}</span><i class="ft-bar"></i></button>
        <button class="ft-btn" data-ft="random" style="--acc:#66ccff"><span class="ft-in"><span class="ft-text">random</span>${fa('random', 16)}</span><i class="ft-bar"></i></button>
        <button class="ft-btn" data-ft="options" style="--acc:#8c66ff"><span class="ft-in"><span class="ft-text">options</span>${fa('cog', 16)}</span><i class="ft-bar"></i></button>
      </div>
      <div class="ft-modsmult" id="ft-mult"></div>
    </div>`;
  el.addEventListener('click', onClick);
  el.addEventListener('contextmenu', e => { const p = e.target.closest('.pnl-set,.pnl-diff'); if (p) { e.preventDefault(); onClick(e, true); options(); } });
  el.addEventListener('pointerover', e => { const b = e.target.closest('.pnl, .ft-btn, .ft-back, .ss-tabs button'); if (b && !b.contains(e.relatedTarget)) ui('UI/default-hover', 0.25); });
  $('#ss-q').addEventListener('input', e => { S.filter = e.target.value; refilter(); });
  $('#ss-car').addEventListener('wheel', () => { $('#ss-car').dataset.user = '1'; }, { passive: true });
}

export function resize() { if (app && app.screen() === 'select') scrollToSel(false); }

// ---------------------------------------------------------------- data
async function loadSets() {
  S.sets = await lib.listSets();
  for (const s of S.sets) for (const d of s.diffs) if (d.stars === undefined) d.stars = null;
}

function visible() {
  const q = S.filter.trim().toLowerCase();
  const rs = app.ruleset();
  return S.sets.filter(s => s.diffs.some(d => d.mode === rs)).filter(s => {
    if (!q) return true;
    const hay = `${s.title} ${s.titleUnicode} ${s.artist} ${s.artistUnicode} ${s.creator} ${s.source} ${s.tags} ${s.diffs.map(d => d.version).join(' ')}`.toLowerCase();
    return q.split(/\s+/).every(w => hay.includes(w));
  });
}
const diffsFor = set => set.diffs.filter(d => d.mode === app.ruleset()).sort((a, b) => (a.stars ?? a.density) - (b.stars ?? b.density));

const thumbs = new Map();
function thumb(set) { if (!set.thumb) return ''; if (!thumbs.has(set.id)) thumbs.set(set.id, URL.createObjectURL(set.thumb)); return thumbs.get(set.id); }

// ---------------------------------------------------------------- enter / leave
export async function enter() {
  app.show('select');
  const el = $('#select');
  el.classList.remove('entered'); void el.offsetWidth; el.classList.add('entered');
  await lib.upgradeSets();
  await loadSets();
  computeAllStars();
  pick();
  renderCarousel();
  renderModsButton();
  if (S.sel) await select(S.sel, S.diff, { sound: false, force: true });
  else { renderTitle(); renderDetails(); app.setBackground(`res/Textures/Menu/menu-background-1.jpg`, 0.25); }
  setTimeout(() => $('#ss-q').focus({ preventScroll: true }), 50);
}
export function leave() { $('#ss-q').blur(); }
export function onRulesetChanged() { if (app.screen() === 'select') { pick(true); renderCarousel(); if (S.sel) select(S.sel, null, { sound: false, force: true }); else { renderTitle(); renderDetails(); } } }

export async function libraryChanged(last) {
  await loadSets();
  computeAllStars();
  if (last) {
    const set = S.sets.find(s => s.id === last.id);
    if (set && !set.diffs.some(d => d.mode === app.ruleset())) { const m = set.diffs[0].mode; app.setRuleset(m); }
    S.sel = set || S.sel; S.diff = null;
  }
  if (app.screen() === 'select') { pick(); renderCarousel(); if (S.sel) select(S.sel, null, { sound: false, force: true }); }
  else if (app.screen() === 'menu') app.enterSelect();
}

function pick(resetDiff = false) {
  const v = visible();
  if (!v.length) { S.sel = null; S.diff = null; return; }
  if (!S.sel || !v.includes(S.sel)) S.sel = v[0];
  if (resetDiff || !S.diff || S.diff.mode !== app.ruleset() || !S.sel.diffs.includes(S.diff)) S.diff = diffsFor(S.sel)[0];
}

async function computeAllStars() {
  let changed = false;
  for (const set of S.sets) {
    if (set.diffs.every(d => d.stars !== null && d.stars !== undefined && d.starsV === 2)) continue;
    const files = await lib.loadFiles(set.id);
    for (const d of set.diffs) {
      if (d.starsV === 2) continue;
      try { d.stars = await computeStars(await files[d.file].text(), d.mode); d.starsV = 2; } catch { d.stars = 0; }
    }
    await lib.saveSetMeta(set);
    changed = true;
    await sleep(0);
  }
  if (changed && app.screen() === 'select') { renderCarousel(); renderTitle(); }
}

// ---------------------------------------------------------------- carousel
function starPill(sr, small = false) {
  const s = sr ?? 0;
  return `<span class="star-pill ${small ? 'sm' : ''}" style="--bg:${starColour(s)};--fg:${starTextColour(s)}">${fa('star', small ? 9 : 11)}<b>${sr === null ? '-' : s.toFixed(2)}</b></span>`;
}

function renderCarousel() {
  const host = $('#ss-car');
  const v = visible();
  $('#ss-count').textContent = `${v.length} matches`;
  if (!v.length) {
    host.innerHTML = `<div class="ss-empty"><div class="ic">${osuIcon('search', 48)}</div><h3>No matching beatmaps</h3>
      <p>${S.sets.length ? `No ${RULESETS[app.ruleset()].name} beatmaps match. Try a different ruleset, or clear your search.` : 'You don\'t have any beatmaps yet.'}</p>
      <p>Drag .osz files onto this window, or <a data-ft="import">import beatmaps</a>.</p></div>`;
    return;
  }
  host.innerHTML = '<div class="car-pad top"></div>' + v.map(s => {
    const ds = diffsFor(s);
    const sel = s === S.sel;
    return `<div class="pnl pnl-set ${sel ? 'sel' : ''}" data-set="${s.id}">
        <div class="pnl-bg" style="--img:url('${thumb(s)}')"></div>
        <div class="pnl-in">
          <div class="pnl-title">${esc(s.titleUnicode || s.title)}</div>
          <div class="pnl-artist">${esc(s.artistUnicode || s.artist)}</div>
          <div class="pnl-spread"><span class="status">LOCAL</span>${ds.map(d => `<i style="background:${starColour(d.stars ?? 0)}"></i>`).join('')}</div>
        </div>
      </div>
      ${sel ? ds.map(d => `<div class="pnl pnl-diff ${d === S.diff ? 'sel' : ''}" data-set="${s.id}" data-file="${esc(d.file)}" style="--sc:${starColour(d.stars ?? 0)}">
        <div class="pnl-tint"></div>
        <div class="pnl-in">${osuIcon(RULESETS[d.mode]?.icon || 'RulesetOsu', 18)}
          <div class="pd-main"><div class="pd-top">${starPill(d.stars, true)}<span class="pd-ver">${esc(d.version)}</span></div>
          <div class="pd-by">mapped by <b>${esc(s.creator)}</b></div></div>
          <div class="pd-stars">${'★'.repeat(Math.min(10, Math.max(1, Math.round(d.stars ?? 1))))}</div></div>
      </div>`).join('') : ''}`;
  }).join('') + '<div class="car-pad bottom"></div>';
  scrollToSel(false);
}

function scrollToSel(smooth = true) {
  const host = $('#ss-car');
  const el = $('.pnl-diff.sel', host) || $('.pnl-set.sel', host);
  if (!el) return;
  const target = el.offsetTop - host.clientHeight / 2 + el.offsetHeight / 2;
  host.scrollTo({ top: target, behavior: smooth ? 'smooth' : 'auto' });
}

export async function select(set, diff, { sound = true, force = false } = {}) {
  if (!set) return;
  const setChanged = set !== S.sel || force;
  if (S.sel && S.sel !== set) S.history.push(S.sel);
  S.sel = set;
  S.diff = diff && diff.mode === app.ruleset() ? diff : diffsFor(set)[0];
  if (sound) ui(setChanged ? 'SongSelect/select-expand' : 'SongSelect/select-difficulty', 0.5);
  if (setChanged || !$('.pnl-diff', $('#ss-car'))) renderCarousel();
  else {
    $$('#ss-car .pnl-diff').forEach(p => p.classList.toggle('sel', p.dataset.file === S.diff.file));
  }
  scrollToSel(true);
  renderTitle(); renderDetails();
  updateBackground();
  if (setChanged) {
    const files = await lib.loadFiles(set.id);
    if (S.sel === set) music.playFromFiles(files, S.diff.file, { key: `set:${set.id}`, fadeIn: 600 });
  }
}

let bgToken = 0;
async function updateBackground() {
  const token = ++bgToken;
  const set = S.sel, d = S.diff;
  if (!set || !d) return;
  const files = await lib.loadFiles(set.id);
  if (token !== bgToken) return;
  const blob = lib.findFile(files, d.bg);
  if (S.bgUrl) URL.revokeObjectURL(S.bgUrl);
  S.bgUrl = blob ? URL.createObjectURL(blob) : null;
  app.setBackground(S.bgUrl || 'res/Textures/Menu/menu-background-1.jpg', 0.25, 0);
  $('#ss-title').style.setProperty('--bg', S.bgUrl ? `url("${S.bgUrl}")` : 'none');
}

// ---------------------------------------------------------------- wedges
function stat(icon, label, value) {
  return `<div class="tw-stat" title="${label}">${osuIcon(`../Icons/BeatmapDetails/${icon}`, 16)}<span>${value}</span></div>`;
}
function bar(label, base, adj) {
  const cls = adj > base + 1e-6 ? 'up' : adj < base - 1e-6 ? 'down' : '';
  return `<div class="dsd"><span class="k">${label}</span><div class="dsd-bar ${cls}"><i style="width:${Math.min(100, adj * 10)}%"></i></div><span class="v ${cls}">${(+adj.toFixed(1))}</span></div>`;
}
function renderTitle() {
  const w = $('#ss-title');
  const s = S.sel, d = S.diff;
  if (!s || !d) { w.innerHTML = '<div class="tw-in"><div class="tw-title">no beatmaps available!</div><div class="tw-artist">please load a beatmap!</div></div>'; return; }
  const rate = S.mods.DT ? 1.5 : S.mods.HT ? 0.75 : 1;
  const adj = v => S.mods.HR ? Math.min(10, v * 1.4) : S.mods.EZ ? v * 0.5 : v;
  const cs = S.mods.HR ? Math.min(10, d.cs * 1.3) : S.mods.EZ ? d.cs * 0.5 : d.cs;
  const c = d.counts || {};
  const stats = d.mode === MODE.MANIA
    ? [stat('length', 'Length', fmtTime(d.length / rate)), stat('bpm', 'BPM', Math.round(d.bpm * rate)), stat('circles', 'Notes', c.circles ?? d.objectCount), stat('sliders', 'Hold notes', c.holds ?? 0)]
    : [stat('length', 'Length', fmtTime(d.length / rate)), stat('bpm', 'BPM', Math.round(d.bpm * rate)), stat('circles', 'Circles', c.circles ?? '-'), stat('sliders', 'Sliders', c.sliders ?? '-'), stat('spinners', 'Spinners', c.spinners ?? '-')];
  const bars = d.mode === MODE.MANIA
    ? [bar('Key Count', d.cs, d.cs), bar('HP Drain', d.hp, adj(d.hp)), bar('Accuracy', d.od, adj(d.od))]
    : [bar('Circle Size', d.cs, cs), bar('HP Drain', d.hp, adj(d.hp)), bar('Accuracy', d.od, adj(d.od)), bar('Approach Rate', d.ar, adj(d.ar))];
  w.innerHTML = `<div class="tw-bgimg"></div><div class="tw-in">
    <span class="status-pill">LOCAL</span>
    <div class="tw-title">${esc(s.titleUnicode || s.title)}</div>
    <div class="tw-artist">${esc(s.artistUnicode || s.artist)}</div>
    <div class="tw-stats">${stats.join('')}</div>
    <div class="tw-diff">
      <div class="tw-diff-top">${starPill(d.stars)}<span class="tw-ver">${esc(d.version)}</span><span class="tw-by">mapped by <b>${esc(s.creator)}</b></span></div>
      <div class="tw-bars">${bars.join('')}</div>
    </div></div>`;
  if (S.bgUrl) w.style.setProperty('--bg', `url("${S.bgUrl}")`);
}

const scoreKey = () => S.sel && S.diff ? `${S.sel.id}|${S.diff.file}` : null;
async function renderDetails() {
  $$('.ss-tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === S.tab));
  const host = $('#ss-details');
  const s = S.sel, d = S.diff;
  if (!s || !d) { host.innerHTML = ''; return; }
  if (S.tab === 'details') {
    const row = (k, v) => v ? `<div class="md-row"><div class="k">${k}</div><div class="v">${esc(v)}</div></div>` : '';
    host.innerHTML = `<div class="md">${row('Creator', s.creator)}${row('Source', s.source)}${row('Genre', 'Unspecified')}${row('Language', 'Unspecified')}
      ${s.tags ? `<div class="md-row"><div class="k">Tags</div><div class="v tags">${s.tags.split(/\s+/).slice(0, 30).map(t => `<span>${esc(t)}</span>`).join('')}</div></div>` : ''}
      <div class="md-row"><div class="k">Objects</div><div class="v">${d.objectCount}</div></div></div>`;
    return;
  }
  const key = scoreKey();
  const scores = (await db.get('scores', key)) || [];
  if (key !== scoreKey() || S.tab !== 'ranking') return;
  if (!scores.length) { host.innerHTML = `<div class="lb-empty">${fa('exclamationTriangle', 20)}<span>No records yet!</span></div>`; return; }
  host.innerHTML = scores.slice(0, 50).map((sc, i) => `<div class="lb-score" style="--d:${i * 30}ms">
      <div class="lb-rank">${i + 1}</div>
      <div class="lb-main"><div class="lb-ava"></div><div><div class="lb-name">Guest</div><div class="lb-date">${new Date(sc.date).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}</div></div></div>
      <div class="lb-stats"><div><small>Accuracy</small><b>${(sc.accuracy * 100).toFixed(2)}%</b></div><div><small>Combo</small><b>${sc.maxCombo}x</b></div></div>
      <div class="lb-right"><div class="lb-score-n">${sc.score.toLocaleString()}</div><div class="lb-mods">${Object.keys(sc.mods || {}).filter(k => sc.mods[k]).map(k => modIcon(k, modColour(k), .4)).join('')}</div></div>
      <img class="lb-grade" src="res/Skins/Legacy/ranking-${sc.rank}-small@2x.png" alt="${sc.rank}"></div>`).join('');
}

// ---------------------------------------------------------------- footer / actions
function renderModsButton() {
  const on = Object.keys(S.mods).filter(k => S.mods[k]);
  $('#ft-mods').textContent = on.length ? `${on.length} mod${on.length > 1 ? 's' : ''}`.toUpperCase() : 'mods';
  const mult = on.reduce((m, k) => m * (MOD_MULT[k] || 1), 1);
  $('#ft-mult').innerHTML = on.length ? `${on.map(k => modIcon(k, modColour(k), .55)).join('')}<span class="mult">${mult.toFixed(2)}x</span>` : '';
}

function onClick(e, rightClick = false) {
  const tab = e.target.closest('[data-tab]');
  if (tab) { S.tab = tab.dataset.tab; ui('UI/tabselect-select', 0.5); renderDetails(); return; }
  const ft = e.target.closest('[data-ft]')?.dataset.ft;
  if (ft) {
    if (ft === 'back') { ui('UI/screen-back', 0.5); app.goHome(); }
    if (ft === 'mods') openMods({ mods: S.mods, ruleset: app.ruleset() }, () => { renderModsButton(); renderTitle(); });
    if (ft === 'random') random();
    if (ft === 'options') options();
    if (ft === 'import') app.importDialog();
    return;
  }
  const dEl = e.target.closest('.pnl-diff');
  if (dEl) {
    const set = S.sets.find(s => s.id === dEl.dataset.set), d = set.diffs.find(x => x.file === dEl.dataset.file);
    if (d === S.diff && !rightClick) start();
    else select(set, d);
    return;
  }
  const sEl = e.target.closest('.pnl-set');
  if (sEl) {
    const set = S.sets.find(s => s.id === sEl.dataset.set);
    if (set !== S.sel) select(set, null);
  }
}

function random() {
  const v = visible();
  if (!v.length) return;
  ui('SongSelect/select-random', 0.6);
  let s = v[Math.floor(Math.random() * v.length)];
  if (v.length > 1) while (s === S.sel) s = v[Math.floor(Math.random() * v.length)];
  select(s, null, { sound: false });
}
function rewind() { const s = S.history.pop(); if (s && S.sets.includes(s)) select(s, null, { sound: false }); }

async function options() {
  if (!S.sel) return;
  ui('UI/menu-open', 0.5);
  const a = await dialog({ icon: 'cog', title: `${S.sel.artist} - ${S.sel.title}`, body: 'What would you like to do with this beatmap?', buttons: [
    { label: 'Delete beatmap', kind: 'danger', value: 'delete' }, { label: 'Clear all local scores', value: 'scores' }, { label: 'Cancel', cancel: true, value: null }] });
  if (a === 'delete') {
    const ok = await dialog({ icon: 'trash', title: 'Confirm deletion of', body: esc(`${S.sel.artist} - ${S.sel.title}`), buttons: [{ label: 'Yes. Totally. Delete it.', kind: 'danger', value: true }, { label: 'Firetruck, I didn\'t mean to!', cancel: true, value: false }] });
    if (!ok) return;
    if (S.sel.builtin) lib.forgetBuiltin(S.sel.builtin);
    await lib.deleteSet(S.sel.id);
    music.stop();
    S.sel = null; S.diff = null;
    await loadSets(); pick(); renderCarousel();
    if (S.sel) select(S.sel, null, { sound: false, force: true }); else { renderTitle(); renderDetails(); }
    notify('Deleted beatmap!', 'done');
  } else if (a === 'scores') { await db.del('scores', scoreKey()); renderDetails(); }
}

function refilter() {
  pick();
  renderCarousel();
  if (S.sel) select(S.sel, S.diff, { sound: false }); else { renderTitle(); renderDetails(); }
}

export function start(auto = false) {
  const s = S.sel, d = S.diff;
  if (!s || !d) return;
  if (d.mode !== MODE.OSU && d.mode !== MODE.MANIA) { notify(`${RULESETS[d.mode].name} isn't playable in the web version yet.`, 'error'); return; }
  const mods = { ...S.mods };
  if (auto) mods.AT = true;
  ui('SongSelect/confirm-selection', 0.7);
  app.startPlay({ set: s, diff: d, mods });
}

export function key(e) {
  const q = $('#ss-q');
  if (e.code === 'Escape') { if (S.filter) { q.value = ''; S.filter = ''; refilter(); } else { ui('UI/screen-back', 0.5); app.goHome(); } return true; }
  if (e.code === 'Enter') { start(e.ctrlKey || e.metaKey); return true; }
  if (e.code === 'F1') { $('[data-ft="mods"]').click(); return true; }
  if (e.code === 'F2') { if (e.shiftKey) rewind(); else random(); return true; }
  if (e.code === 'F3') { options(); return true; }
  const v = visible();
  if (!v.length) return false;
  if (e.code === 'ArrowDown' || e.code === 'ArrowUp') {
    const ds = diffsFor(S.sel); const i = ds.indexOf(S.diff) + (e.code === 'ArrowDown' ? 1 : -1);
    if (i >= 0 && i < ds.length) select(S.sel, ds[i]);
    else { const si = (v.indexOf(S.sel) + (e.code === 'ArrowDown' ? 1 : -1) + v.length) % v.length; const ns = v[si]; select(ns, e.code === 'ArrowDown' ? diffsFor(ns)[0] : diffsFor(ns).slice(-1)[0]); }
    return true;
  }
  if (e.code === 'ArrowRight' || e.code === 'ArrowLeft') { const si = (v.indexOf(S.sel) + (e.code === 'ArrowRight' ? 1 : -1) + v.length) % v.length; select(v[si], null); return true; }
  if (document.activeElement !== q && e.key.length === 1 && !e.ctrlKey && !e.metaKey) q.focus();
  return false;
}
export function currentMods() { return S.mods; }
