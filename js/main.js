import { ctx, unlock, loadBuffer, loadUiSamples, ui, Track, playSample } from './audio.js';
import { settings, onSettingChange, keyLabel, MANIA_DEFAULT_KEYS, resetSettings } from './settings.js';
import * as skin from './skin.js';
import * as lib from './library.js';
import * as db from './storage.js';
import { parse, MODE, MODE_NAMES, makeTimingLookup } from './beatmap.js';
import { OsuPlayer } from './play-osu.js';
import { ManiaPlayer } from './play-mania.js';

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const RULESETS = [
  { id: MODE.OSU, name: 'osu!', icon: 'assets/skin/mode-osu-small@2x.png' },
  { id: MODE.MANIA, name: 'osu!mania', icon: 'assets/skin/mode-mania-small@2x.png' },
];
const MODS = [
  { k: 'EZ', name: 'Easy', desc: 'Larger circles, more forgiving', cls: 'green', x: ['HR'] },
  { k: 'NF', name: 'No Fail', desc: 'You can\'t fail', cls: 'green' },
  { k: 'HT', name: 'Half Time', desc: '0.75× speed', cls: 'green', x: ['DT'] },
  { k: 'HR', name: 'Hard Rock', desc: 'Everything just got harder', cls: 'red', x: ['EZ'] },
  { k: 'DT', name: 'Double Time', desc: '1.5× speed (pitch rises)', cls: 'red', x: ['HT'] },
  { k: 'HD', name: 'Hidden', desc: 'Play with no approach circles', cls: 'red', osuOnly: true },
  { k: 'AT', name: 'Autoplay', desc: 'Watch a perfect-ish play', cls: '' },
];

const state = {
  screen: 'splash', sets: [], ruleset: settings.ruleset || 0, sel: null, diff: null,
  mods: {}, filter: '', player: null, menuTrack: null, preview: null, previewToken: 0, lastResult: null,
};

// ------------------------------------------------------------------ screens
function show(name) {
  $$('.screen').forEach(s => s.classList.toggle('active', s.id === name));
  state.screen = name;
  $('#game').classList.toggle('hidden', name !== 'game');
}

function setBg(url) {
  const bg = $('#bg');
  bg.style.backgroundImage = url ? `url("${url}")` : '';
}
const MENU_BGS = [1, 2, 3, 4].map(i => `assets/textures/bg${i}.jpg`);

function toast(msg, kind = '') {
  const el = document.createElement('div');
  el.className = `toast ${kind}`; el.textContent = msg;
  $('#toasts').appendChild(el);
  setTimeout(() => { el.style.transition = 'opacity .4s'; el.style.opacity = '0'; setTimeout(() => el.remove(), 450); }, 3800);
}

// ------------------------------------------------------------------ boot
async function boot() {
  const hint = $('#splash-hint');
  try {
    await skin.init();
    await waitFor(() => window.JSZip, 5000);
  } catch (e) { console.error(e); }
  hint.textContent = 'click anywhere to begin';
  const go = async () => {
    $('#splash').removeEventListener('pointerdown', go);
    window.removeEventListener('keydown', go);
    await unlock();
    hint.textContent = '';
    loadUiSamples(['button-hover', 'button-play-select', 'button-default-select', 'osu-logo-select', 'osu-logo-heartbeat', 'osu-logo-downbeat',
      'back-to-logo', 'osu-logo-swoosh', 'default-hover', 'default-select', 'screen-back', 'check-on', 'check-off', 'dialog-pop-in',
      'settings-pop-in', 'overlay-pop-out', 'notification-done', 'notification-error', 'ruleset-select-osu', 'ruleset-select-mania',
      'notch-tick', 'select-difficulty', 'select-expand', 'select-group', 'confirm-selection', 'select-random',
      'applause-s', 'applause-a', 'applause-b', 'applause-c', 'applause-d', 'rank-impact-pass', 'rank-impact-pass-ss', 'rank-impact-fail',
      'rank-impact-fail-d', 'swoosh-up', 'score-tick', 'restart']);
    const libReady = loadLibrary();
    if (!settings.skipIntro) {
      try { playSample(await loadBuffer('assets/ui/welcome.mp3'), 1); } catch { /* */ }
      $('.welcome-text').classList.add('go');
      await sleep(2000);
    }
    await libReady;
    enterMenu(true);
  };
  $('#splash').addEventListener('pointerdown', go);
  window.addEventListener('keydown', go);
  setupGlobal();
  db.persistent();
}

const sleep = ms => new Promise(r => setTimeout(r, ms));
async function waitFor(f, ms) { const t0 = Date.now(); while (!f() && Date.now() - t0 < ms) await sleep(50); }

async function loadLibrary() {
  try {
    await lib.ensureBuiltins(f => toast(`Adding built-in map: ${f.replace(/\.osz$/, '')}`));
    state.sets = await lib.listSets();
  } catch (e) { console.error(e); toast('Could not open the beatmap library: ' + e.message, 'err'); }
}

// ------------------------------------------------------------------ menu
let menuMusicBuffer = null;
async function startMenuMusic() {
  if (state.menuTrack && state.menuTrack.playing) return;
  try {
    menuMusicBuffer = menuMusicBuffer || await loadBuffer('assets/music/circles.mp3');
    stopPreview();
    state.menuTrack = new Track(menuMusicBuffer, { loop: true });
    state.menuTrack.play(0);
    state.beat = { offset: 2558.82, length: 326.087 };
    $('#now-playing').textContent = '♪ nekodex — circles!';
  } catch (e) { console.warn(e); }
}
function stopMenuMusic() { if (state.menuTrack) { state.menuTrack.fadeOut(300); state.menuTrack = null; } }

function enterMenu(first = false) {
  show('menu');
  $('#menu').classList.remove('open');
  setBg(MENU_BGS[Math.floor(Math.random() * MENU_BGS.length)]);
  if (!state.preview) startMenuMusic();
  else $('#now-playing').textContent = `♪ ${state.sel?.artist} — ${state.sel?.title}`;
  renderRulesets();
  if (first) ui('osu-logo-swoosh', 0.5);
}

function renderRulesets() {
  for (const host of [$('#menu-rulesets'), $('#select-rulesets')]) {
    host.innerHTML = RULESETS.map(r => {
      const n = state.sets.reduce((s, set) => s + set.diffs.filter(d => d.mode === r.id).length, 0);
      return `<button class="rs ${r.id === state.ruleset ? 'on' : ''}" data-rs="${r.id}" title="${r.name}"><img src="${r.icon}" alt=""><span>${r.name}</span><span class="cnt">${n}</span></button>`;
    }).join('');
  }
}

function setRuleset(id) {
  if (id === state.ruleset) return;
  state.ruleset = id; settings.ruleset = id;
  ui(id === MODE.MANIA ? 'ruleset-select-mania' : 'ruleset-select-osu', 0.5);
  renderRulesets();
  if (state.screen === 'select') { pickDefaultSelection(); renderCarousel(); selectDiff(state.sel, state.diff, false); }
}

// logo triangles + beat
const tri = { list: [], canvas: null };
function logoLoop() {
  const c = $('#logo-tri');
  if (c && state.screen === 'menu') {
    const r = c.getBoundingClientRect();
    const w = Math.round(r.width * devicePixelRatio), h = Math.round(r.height * devicePixelRatio);
    if (w && (c.width !== w || c.height !== h)) { c.width = w; c.height = h; }
    const g = c.getContext('2d');
    g.clearRect(0, 0, w, h);
    while (tri.list.length < 40) tri.list.push({ x: Math.random(), y: 1 + Math.random() * (tri.list.length ? 0.2 : 1.2), s: 0.04 + Math.random() * 0.12, v: 0.0004 + Math.random() * 0.0008, a: 0.05 + Math.random() * 0.18 });
    if (tri.list.length && tri.list[0].y > 1 && !tri.init) { tri.list.forEach(t => t.y = Math.random() * 1.2); tri.init = true; }
    const track = state.preview?.track || state.menuTrack;
    let beatK = 0;
    if (track && track.playing) {
      const b = state.preview?.beat || state.beat;
      if (b && b.length > 0) {
        const t = track.time() - b.offset;
        const phase = ((t % b.length) + b.length) % b.length / b.length;
        beatK = Math.max(0, 1 - phase * 4);
        const beatIdx = Math.floor(t / b.length);
        if (beatIdx !== state.lastBeat && $('#menu').classList.contains('open') === false && t > 0) {
          state.lastBeat = beatIdx;
        }
      }
    }
    for (const t of tri.list) {
      t.y -= t.v * (1 + beatK * 3);
      if (t.y < -t.s) { t.y = 1 + t.s; t.x = Math.random(); }
      const s = t.s * w;
      g.fillStyle = `rgba(255,255,255,${t.a})`;
      g.beginPath(); g.moveTo(t.x * w, t.y * h - s * 0.58); g.lineTo(t.x * w - s / 2, t.y * h + s * 0.29); g.lineTo(t.x * w + s / 2, t.y * h + s * 0.29); g.closePath(); g.fill();
    }
    $('#logo').style.setProperty('--beat', (1 + beatK * 0.025).toFixed(4));
  }
  requestAnimationFrame(logoLoop);
}

// ------------------------------------------------------------------ song select
function visibleSets() {
  const q = state.filter.trim().toLowerCase();
  return state.sets.filter(s => s.diffs.some(d => d.mode === state.ruleset)).filter(s => {
    if (!q) return true;
    const hay = `${s.title} ${s.titleUnicode} ${s.artist} ${s.artistUnicode} ${s.creator} ${s.source} ${s.tags} ${s.diffs.map(d => d.version).join(' ')}`.toLowerCase();
    return q.split(/\s+/).every(w => hay.includes(w));
  });
}

function pickDefaultSelection() {
  const sets = visibleSets();
  if (!sets.length) { state.sel = null; state.diff = null; return; }
  if (!state.sel || !sets.includes(state.sel)) state.sel = sets[0];
  if (!state.diff || !state.sel.diffs.includes(state.diff) || state.diff.mode !== state.ruleset) state.diff = state.sel.diffs.find(d => d.mode === state.ruleset);
}

const thumbUrls = new Map();
function thumbUrl(set) {
  if (!set.thumb) return '';
  if (!thumbUrls.has(set.id)) thumbUrls.set(set.id, URL.createObjectURL(set.thumb));
  return thumbUrls.get(set.id);
}

function enterSelect() {
  stopMenuMusic();
  show('select');
  state.sets.sort((a, b) => (a.artist + a.title).localeCompare(b.artist + b.title));
  renderRulesets();
  pickDefaultSelection();
  renderCarousel();
  renderModList();
  if (state.sel) selectDiff(state.sel, state.diff, false, true);
  else { renderWedge(); renderLeaderboard(); }
}

function renderCarousel() {
  const host = $('#carousel');
  const sets = visibleSets();
  if (!sets.length) {
    const other = state.sets.length;
    host.innerHTML = `<div class="empty-lib">${other ? `No ${MODE_NAMES[state.ruleset]} beatmaps${state.filter ? ' match your search' : ''}.<br>Try the other ruleset tab, or import some maps.` : 'Your library is empty.'}<br>
      Drag .osz files anywhere on this page, or<br><button class="btn pink" data-act="import">import beatmaps</button></div>`;
    return;
  }
  host.innerHTML = sets.map(s => `
    <div class="set ${s === state.sel ? 'sel' : ''}" data-set="${s.id}">
      <div class="set-head" style="--thumb:url('${thumbUrl(s)}')">
        <div class="set-title">${esc(s.title)}</div>
        <div class="set-artist">${esc(s.artist)} · ${esc(s.creator)}</div>
        <div class="set-mini">${s.diffs.map(d => `<span class="m${d.mode} ${d.mode !== state.ruleset ? 'dis' : ''}"></span>`).join('')}</div>
      </div>
      <div class="diffs">${s.diffs.map((d, i) => {
        const supported = d.mode === MODE.OSU || d.mode === MODE.MANIA;
        const icon = d.mode === MODE.MANIA ? 'mode-mania-small' : d.mode === MODE.OSU ? 'mode-osu-small' : d.mode === 1 ? 'mode-osu-small' : 'mode-osu-small';
        return `<div class="diff ${d === state.diff ? 'sel' : ''} ${d.mode !== state.ruleset || !supported ? 'dis' : ''}" data-diff="${i}">
          <img src="assets/skin/${icon}@2x.png" alt="">
          <div><div class="dv">${esc(d.version)}</div><div class="dsub">${d.mode === MODE.MANIA ? `${Math.round(d.cs)}K · ` : ''}${MODE_NAMES[d.mode]}${supported ? '' : ' (not supported)'}</div></div>
          <div class="dright">${d.objectCount} objects · ${d.density.toFixed(1)}/s</div>
        </div>`;
      }).join('')}</div>
    </div>`).join('');
  scrollToSel();
}

function scrollToSel(smooth = true) {
  const el = $('#carousel .set.sel');
  if (!el) return;
  const host = $('#carousel');
  const target = el.offsetTop - host.clientHeight / 2 + 60;
  host.scrollTo({ top: target, behavior: smooth ? 'smooth' : 'auto' });
}

async function selectDiff(set, diff, sound = true, initial = false) {
  if (!set) return;
  const setChanged = set !== state.sel || initial;
  state.sel = set;
  state.diff = diff && diff.mode === state.ruleset ? diff : set.diffs.find(d => d.mode === state.ruleset) || diff;
  $$('#carousel .set').forEach(e => e.classList.toggle('sel', e.dataset.set === set.id));
  const setEl = $(`#carousel .set[data-set="${set.id}"]`);
  if (setEl) $$('.diff', setEl).forEach(e => e.classList.toggle('sel', set.diffs[+e.dataset.diff] === state.diff));
  if (sound) ui(setChanged ? 'select-expand' : 'select-difficulty', 0.5);
  if (setChanged) scrollToSel();
  renderWedge();
  renderLeaderboard();
  if (setChanged) await playPreview(set, state.diff);
  else updateBgForDiff();
}

let bgUrl = null;
async function updateBgForDiff() {
  const set = state.sel, d = state.diff;
  if (!set || !d) return;
  const files = await getFiles(set);
  const blob = lib.findFile(files, d.bg);
  if (bgUrl) URL.revokeObjectURL(bgUrl);
  bgUrl = blob ? URL.createObjectURL(blob) : null;
  setBg(bgUrl || MENU_BGS[0]);
  $('#wedge').style.setProperty('--wbg', bgUrl ? `url("${bgUrl}")` : 'none');
}

const fileCache = { id: null, files: null };
async function getFiles(set) {
  if (fileCache.id === set.id) return fileCache.files;
  const files = await lib.loadFiles(set.id);
  fileCache.id = set.id; fileCache.files = files;
  return files;
}

function stopPreview() { if (state.preview) { state.preview.track.fadeOut(250); state.preview = null; } }

async function playPreview(set, d) {
  const token = ++state.previewToken;
  updateBgForDiff();
  stopMenuMusic();
  if (state.preview && state.preview.setId === set.id) return;
  stopPreview();
  try {
    const files = await getFiles(set);
    const blob = lib.findFile(files, d.audio);
    if (!blob || token !== state.previewToken) return;
    const buf = await loadBuffer(blob);
    if (token !== state.previewToken) return;
    const tr = new Track(buf, { loop: true });
    const start = d.preview > 0 ? d.preview : buf.duration * 1000 * 0.4;
    tr.play(start);
    tr.setVolume(0); tr.gain.gain.linearRampToValueAtTime(1, ctx.currentTime + 0.6);
    // beat info for the logo pulse
    let beat = null;
    try {
      const text = await files[d.file].text();
      const bm = parse(text, { headerOnly: true });
      const red = bm.timing.find(t => t.uninherited);
      if (red) beat = { offset: red.time, length: red.beatLength };
    } catch { /* */ }
    state.preview = { setId: set.id, track: tr, beat };
    $('#now-playing').textContent = `♪ ${set.artist} — ${set.title}`;
  } catch (e) { console.warn('preview failed', e); }
}

function fmtTime(ms) { const s = Math.round(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; }

function renderWedge() {
  const s = state.sel, d = state.diff;
  const w = $('#wedge');
  if (!s || !d) { w.innerHTML = '<h1>no beatmap selected</h1><h2>import a beatmap to get started</h2>'; return; }
  const rate = state.mods.DT ? 1.5 : state.mods.HT ? 0.75 : 1;
  const adj = v => state.mods.HR ? Math.min(10, v * 1.4) : state.mods.EZ ? v * 0.5 : v;
  const csAdj = state.mods.HR ? Math.min(10, d.cs * 1.3) : state.mods.EZ ? d.cs * 0.5 : d.cs;
  const rows = d.mode === MODE.MANIA
    ? [['Key count', d.cs, d.cs, false], ['HP drain', d.hp, adj(d.hp)], ['Accuracy', d.od, adj(d.od)]]
    : [['Circle size', d.cs, csAdj], ['HP drain', d.hp, adj(d.hp)], ['Accuracy', d.od, adj(d.od)], ['Approach rate', d.ar, adj(d.ar)]];
  w.innerHTML = `
    <h1>${esc(s.titleUnicode || s.title)}</h1>
    <h2>${esc(s.artistUnicode || s.artist)}</h2>
    <span class="ver">${esc(d.version)}</span>
    <div class="by">mapped by <b>${esc(s.creator)}</b>${s.source ? ` · ${esc(s.source)}` : ''}</div>
    <div class="stats"><span>length <b>${fmtTime(d.length / rate)}</b></span><span>bpm <b>${Math.round(d.bpm * rate)}</b></span><span>objects <b>${d.objectCount}</b></span><span>${MODE_NAMES[d.mode]}</span></div>
    <div class="bars">${rows.map(([k, v, a]) => `<span>${k}</span><div class="bar ${a !== v ? 'mod' : ''}"><i style="width:${Math.min(100, a * 10)}%"></i></div><span>${(+a.toFixed(1))}</span>`).join('')}</div>`;
  const ok = d.mode === state.ruleset && (d.mode === MODE.OSU || d.mode === MODE.MANIA);
  $('.ft-play').disabled = !ok;
  if (bgUrl) w.style.setProperty('--wbg', `url("${bgUrl}")`);
}

const scoreKey = () => state.sel && state.diff ? `${state.sel.id}|${state.diff.file}` : null;
async function renderLeaderboard() {
  const host = $('#leaderboard');
  const key = scoreKey();
  if (!key) { host.innerHTML = ''; return; }
  const scores = (await db.get('scores', key)) || [];
  if (key !== scoreKey()) return;
  if (!scores.length) { host.innerHTML = '<div class="lb-title">local scores</div><div class="lb-empty">No scores yet. Be the first!</div>'; return; }
  host.innerHTML = '<div class="lb-title">local scores</div>' + scores.slice(0, 20).map((s, i) => `
    <div class="lb-row"><span class="pos">${i + 1}</span><img src="assets/skin/ranking-${s.rank}-small@2x.png" alt="${s.rank}">
      <div><div class="sc">${s.score.toLocaleString()}</div><div class="sub">${(s.accuracy * 100).toFixed(2)}% · ${s.maxCombo}x ${modString(s.mods)}</div></div>
      <div class="right">${new Date(s.date).toLocaleDateString()}</div></div>`).join('');
}

function modString(mods) { return Object.keys(mods || {}).filter(k => mods[k]).join(''); }
function renderModList() { $('#modlist').textContent = modString(state.mods) ? `+${Object.keys(state.mods).filter(k => state.mods[k]).join(' +')}` : ''; }

function moveSel(dSet, dDiff) {
  const sets = visibleSets();
  if (!sets.length) return;
  if (dSet) {
    let i = sets.indexOf(state.sel) + dSet;
    i = (i + sets.length) % sets.length;
    selectDiff(sets[i], null);
  } else if (dDiff) {
    const ds = state.sel.diffs.filter(d => d.mode === state.ruleset);
    let i = ds.indexOf(state.diff) + dDiff;
    if (i < 0 || i >= ds.length) { moveSel(dDiff, 0); return; }
    selectDiff(state.sel, ds[i]);
  }
}

function randomSel() {
  const sets = visibleSets();
  if (!sets.length) return;
  ui('select-random', 0.5);
  const s = sets[Math.floor(Math.random() * sets.length)];
  selectDiff(s, null, false);
}

// ------------------------------------------------------------------ mods
function openMods() {
  const m = $('#modsel');
  const render = () => {
    m.innerHTML = `<div class="modal-box"><h2>mods</h2><p>Mods change the way the game works. Some affect score, some are just for fun.</p>
      <div class="mod-grid">${MODS.filter(x => !(x.osuOnly && state.ruleset === MODE.MANIA)).map(x =>
        `<button class="mod ${x.cls} ${state.mods[x.k] ? 'on' : ''}" data-mod="${x.k}"><b>${x.name} <small>${x.k}</small></b><span>${x.desc}</span></button>`).join('')}</div>
      <div class="modal-actions"><button class="btn" data-act="clearmods">deselect all</button><button class="btn pink" data-act="closemods">done</button></div></div>`;
  };
  render();
  m.classList.remove('hidden');
  ui('dialog-pop-in', 0.5);
  m.onclick = e => {
    const b = e.target.closest('[data-mod]');
    if (b) {
      const k = b.dataset.mod, def = MODS.find(x => x.k === k);
      state.mods[k] = !state.mods[k];
      if (state.mods[k]) (def.x || []).forEach(x => delete state.mods[x]);
      ui(state.mods[k] ? 'check-on' : 'check-off', 0.5);
      render(); renderModList(); renderWedge();
      return;
    }
    const a = e.target.closest('[data-act]')?.dataset.act;
    if (a === 'clearmods') { state.mods = {}; render(); renderModList(); renderWedge(); }
    if (a === 'closemods' || e.target === m) { m.classList.add('hidden'); ui('overlay-pop-out', 0.4); }
  };
}

// ------------------------------------------------------------------ dialogs
function dialog(title, body, buttons) {
  return new Promise(res => {
    const d = $('#dialog');
    d.innerHTML = `<div class="modal-box center"><h2>${title}</h2><p>${body}</p><div class="modal-actions">${buttons.map((b, i) => `<button class="btn ${b.cls || ''}" data-i="${i}">${b.label}</button>`).join('')}</div></div>`;
    d.classList.remove('hidden');
    ui('dialog-pop-in', 0.5);
    d.onclick = e => {
      const i = e.target.closest('[data-i]')?.dataset.i;
      if (i === undefined && e.target !== d) return;
      d.classList.add('hidden');
      res(i === undefined ? null : buttons[+i].value);
    };
  });
}

async function openOptions() {
  if (!state.sel) return;
  const a = await dialog('beatmap options', esc(`${state.sel.artist} - ${state.sel.title}`), [
    { label: 'delete this beatmap set', cls: 'danger', value: 'delete' },
    { label: 'clear local scores', value: 'scores' },
    { label: 'cancel', value: null },
  ]);
  if (a === 'delete') {
    const ok = await dialog('are you sure?', 'This removes the beatmap set from this browser.', [{ label: 'delete', cls: 'danger', value: true }, { label: 'cancel', value: false }]);
    if (!ok) return;
    stopPreview();
    if (state.sel.builtin) lib.forgetBuiltin(state.sel.builtin);
    await lib.deleteSet(state.sel.id);
    fileCache.id = null;
    state.sets = await lib.listSets();
    state.sel = null; state.diff = null;
    toast('Beatmap deleted.');
    enterSelect();
  } else if (a === 'scores') {
    await db.del('scores', scoreKey());
    renderLeaderboard();
  }
}

// ------------------------------------------------------------------ import
async function importFiles(fileList) {
  const files = [...fileList];
  if (!files.length) return;
  let imported = 0, last = null;
  for (const f of files) {
    const name = f.name.toLowerCase();
    try {
      if (name.endsWith('.osk')) {
        const { name: sn, files: sf } = await lib.readOsk(f, f.name.replace(/\.osk$/i, ''));
        await skin.installSkin(sn, sf);
        toast(`Skin "${sn}" installed and selected.`, 'ok');
        ui('notification-done', 0.5);
        renderSettings();
        continue;
      }
      if (name.endsWith('.osz') || name.endsWith('.zip')) {
        toast(`Importing ${f.name}…`);
        last = await lib.importOsz(f, { fileName: f.name });
        imported++;
        continue;
      }
      toast(`${f.name}: only .osz beatmaps and .osk skins can be imported.`, 'err');
    } catch (e) {
      console.error(e);
      toast(`${f.name}: ${e.message || 'import failed'}`, 'err');
      ui('notification-error', 0.5);
    }
  }
  if (imported) {
    state.sets = await lib.listSets();
    toast(`Imported ${imported} beatmap set${imported > 1 ? 's' : ''}.`, 'ok');
    ui('notification-done', 0.5);
    renderRulesets();
    if (last) {
      const set = state.sets.find(s => s.id === last.id);
      if (set) {
        const modes = set.diffs.map(d => d.mode);
        if (!modes.includes(state.ruleset)) { const m = modes.find(x => x === MODE.OSU || x === MODE.MANIA); if (m !== undefined) { state.ruleset = m; settings.ruleset = m; } }
        state.sel = set; state.diff = null;
      }
      if (state.screen === 'select' || state.screen === 'menu') { enterSelect(); }
    }
  }
}

// ------------------------------------------------------------------ gameplay
async function startPlay() {
  const set = state.sel, d = state.diff;
  if (!set || !d || d.mode !== state.ruleset) return;
  if (d.mode !== MODE.OSU && d.mode !== MODE.MANIA) { toast(`${MODE_NAMES[d.mode]} isn't supported yet.`, 'err'); return; }
  ui('confirm-selection', 0.6);
  stopPreview(); stopMenuMusic();
  show('loader');
  $('#loader-thumb').style.backgroundImage = `url("${thumbUrl(set)}")`;
  $('#loader-title').textContent = set.title;
  $('#loader-artist').textContent = set.artist;
  $('#loader-diff').textContent = `${d.version} · mapped by ${set.creator}${modString(state.mods) ? ' · +' + modString(state.mods) : ''}`;
  const status = $('#loader-status');
  status.textContent = 'reading beatmap…';
  try {
    const files = await getFiles(set);
    const text = await files[d.file].text();
    const bm = parse(text);
    const Player = d.mode === MODE.MANIA ? ManiaPlayer : OsuPlayer;
    const mods = { ...state.mods };
    if (d.mode === MODE.MANIA) delete mods.HD;
    const p = new Player({
      canvas: $('#game'), bm, files, mods,
      onFinish: res => showResults(res, set, d),
      onQuit: () => { state.player = null; ui('screen-back', 0.5); enterSelect(); },
      onRetry: () => { state.player = null; ui('restart', 0.5); startPlay(); },
    });
    await p.load(msg => { status.textContent = msg; });
    await sleep(350);
    if (state.screen !== 'loader') { p.destroy(); return; }
    state.player = p;
    show('game');
    $('#game').focus?.();
    p.start();
  } catch (e) {
    console.error(e);
    toast(`Couldn't start: ${e.message}`, 'err');
    ui('notification-error', 0.5);
    enterSelect();
  }
}

async function showResults(res, set, d) {
  state.player && state.player.destroy();
  state.player = null;
  show('results');
  state.lastResult = res;
  const key = `${set.id}|${d.file}`;
  if (!res.mods.AT) {
    const list = (await db.get('scores', key)) || [];
    list.push({ ...res, date: Date.now() });
    list.sort((a, b) => b.score - a.score);
    await db.put('scores', key, list.slice(0, 50));
  }
  const c = res.counts;
  const judges = res.ruleset === MODE.MANIA
    ? [['mania-hit300g-0', c[320]], ['mania-hit300', c[300]], ['mania-hit200', c[200]], ['mania-hit100', c[100]], ['mania-hit50', c[50]], ['mania-hit0', c[0]]]
    : [['hit300', c[300]], ['hit100', c[100]], ['hit50', c[50]], ['hit0', c[0]]];
  $('#results-inner').innerHTML = `
    <div class="res-head"><h1>${esc(set.artist)} - ${esc(set.title)}</h1><p>${esc(d.version)} · mapped by ${esc(set.creator)}</p></div>
    <div class="res-main">
      <div class="res-rank"><img src="assets/skin/ranking-${res.rank}@2x.png" alt="${res.rank}"></div>
      <div>
        <div class="res-score" id="res-score">0</div>
        <div class="res-grid">
          <div class="res-stat"><div class="k">accuracy</div><div class="v">${(res.accuracy * 100).toFixed(2)}%</div></div>
          <div class="res-stat"><div class="k">max combo</div><div class="v">${res.maxCombo}x</div></div>
          <div class="res-stat"><div class="k">misses</div><div class="v">${c[0]}</div></div>
        </div>
        <div class="res-judges">${judges.map(([t, n]) => `<div class="res-j"><img src="assets/skin/${t}@2x.png" alt="">${n}</div>`).join('')}</div>
        ${modString(res.mods) ? `<div class="res-mods">mods: +${Object.keys(res.mods).filter(k => res.mods[k]).join(' +')}${res.mods.AT ? ' (autoplay scores are not saved)' : ''}</div>` : ''}
      </div>
    </div>
    <div class="res-actions"><button class="btn" data-act="res-back">‹ back to song select</button><button class="btn pink" data-act="res-retry">retry</button></div>`;
  ui('swoosh-up', 0.5);
  // count-up
  const target = res.score, t0 = performance.now(), el = $('#res-score');
  let lastTick = 0;
  const step = now => {
    const k = Math.min(1, (now - t0) / 1200);
    el.textContent = Math.round(target * (1 - Math.pow(1 - k, 3))).toLocaleString();
    if (now - lastTick > 70 && k < 1) { ui('score-tick', 0.15); lastTick = now; }
    if (k < 1 && state.screen === 'results') requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
  setTimeout(() => {
    if (state.screen !== 'results') return;
    const r = res.rank[0];
    ui(r === 'X' ? 'rank-impact-pass-ss' : r === 'D' ? 'rank-impact-fail-d' : 'rank-impact-pass', 0.6);
    const app = { X: 's', S: 's', A: 'a', B: 'b', C: 'c', D: 'd' }[r];
    setTimeout(() => state.screen === 'results' && ui(`applause-${app}`, 0.5), 300);
  }, 600);
}

// ------------------------------------------------------------------ settings panel
let bindingWait = null;
function renderSettings() {
  const p = $('#settings');
  const keyCount = +(p.dataset.mk || 4);
  const mk = settings.maniaKeys[keyCount] || MANIA_DEFAULT_KEYS[keyCount];
  const range = (k, label, min, max, step, fmt = v => v) => `<div class="st-row"><label>${label}</label><input type="range" data-set="${k}" min="${min}" max="${max}" step="${step}" value="${settings[k]}"><span class="val" data-val="${k}">${fmt(settings[k])}</span></div>`;
  const check = (k, label) => `<div class="st-row"><label for="st-${k}">${label}</label><input type="checkbox" id="st-${k}" data-set="${k}" ${settings[k] ? 'checked' : ''}></div>`;
  p.innerHTML = `
    <div class="st-head"><div><h2>settings</h2><p>change the way cooker behaves</p></div><button class="tb-btn" data-act="closesettings">✕</button></div>
    <div class="st-sec"><h3>audio</h3>
      ${range('masterVolume', 'Master volume', 0, 1, 0.01, v => Math.round(v * 100) + '%')}
      ${range('musicVolume', 'Music volume', 0, 1, 0.01, v => Math.round(v * 100) + '%')}
      ${range('effectVolume', 'Effect volume', 0, 1, 0.01, v => Math.round(v * 100) + '%')}
      ${range('offset', 'Audio offset', -200, 200, 1, v => `${v} ms`)}
      <p class="st-note">If hit circles feel late, lower the offset; if they feel early, raise it.</p>
    </div>
    <div class="st-sec"><h3>gameplay</h3>
      ${range('bgDim', 'Background dim', 0, 1, 0.01, v => Math.round(v * 100) + '%')}
      ${range('cursorSize', 'Cursor size', 0.5, 2, 0.05, v => (+v).toFixed(2) + '×')}
      ${check('showCursorTrail', 'Cursor trail')}
      ${check('hitLighting', 'Hit lighting')}
      ${check('showFps', 'Show FPS')}
      ${check('skipIntro', 'Skip the "welcome" intro')}
    </div>
    <div class="st-sec"><h3>input</h3>
      <div class="st-row"><label>osu! keys</label><div class="keys">${settings.osuKeys.map((k, i) => `<button class="keybtn" data-bind="osu:${i}">${keyLabel(k)}</button>`).join('')}</div></div>
      ${check('disableMouseButtons', 'Disable mouse buttons in osu!')}
      <div class="st-row"><label>osu!mania keys</label><select data-mk>${[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(n => `<option value="${n}" ${n === keyCount ? 'selected' : ''}>${n}K</option>`).join('')}</select></div>
      <div class="st-row"><div class="keys">${mk.map((k, i) => `<button class="keybtn" data-bind="mania:${keyCount}:${i}">${keyLabel(k)}</button>`).join('')}</div></div>
      ${range('maniaScrollSpeed', 'Mania scroll speed', 1, 40, 1, v => `${v} (${Math.round(11485 / v)}ms)`)}
      <p class="st-note">Esc pauses, \` (backtick) quick-retries, Space skips intros. Touch screens work too.</p>
    </div>
    <div class="st-sec"><h3>skin</h3>
      <div class="skin-list" id="skin-list"></div>
      <button class="btn small" data-act="import">import .osk skin</button>
    </div>
    <div class="st-sec"><h3>maintenance</h3>
      <div class="st-row"><button class="btn small" data-act="import">import beatmaps</button><button class="btn small" data-act="resetsettings">reset settings</button></div>
      <p class="st-note" id="storage-note"></p>
    </div>
    <div class="st-sec"><h3>about</h3>
      <p class="st-note">cooker is a from-scratch web rebuild of <b>osu!lazer</b> 2026.804.2 so it can run on GitHub Pages. It uses the game's own skin, sounds and menu art pulled from the original app. osu! is © ppy Pty Ltd; game resources are licensed CC-BY-NC 4.0; music by nekodex. Not affiliated with ppy.</p>
    </div>`;
  skin.listUserSkins().then(names => {
    const cur = skin.skinInfo.name;
    $('#skin-list').innerHTML = [`<div class="skin-item ${!skin.hasUserSkin() ? 'on' : ''}"><span>osu! (classic)</span>${skin.hasUserSkin() ? '<button class="btn small" data-skin="">use</button>' : '<span class="st-note">active</span>'}</div>`,
      ...names.map(n => `<div class="skin-item ${skin.hasUserSkin() && n === cur ? 'on' : ''}"><span>${esc(n)}</span><span>${skin.hasUserSkin() && n === cur ? '<span class="st-note">active</span>' : `<button class="btn small" data-skin="${esc(n)}">use</button>`} <button class="btn small danger" data-delskin="${esc(n)}">✕</button></span></div>`)].join('');
  });
  if (navigator.storage?.estimate) navigator.storage.estimate().then(e => { const n = $('#storage-note'); if (n) n.textContent = `Using ${(e.usage / 1048576).toFixed(0)} MB of browser storage for ${state.sets.length} beatmap set(s).`; });
}

function openSettings() {
  renderSettings();
  $('#settings').classList.add('open');
  ui('settings-pop-in', 0.5);
}
function closeSettings() { if ($('#settings').classList.contains('open')) { $('#settings').classList.remove('open'); ui('overlay-pop-out', 0.4); } }

// ------------------------------------------------------------------ global events
function setupGlobal() {
  document.addEventListener('click', async e => {
    const rs = e.target.closest('[data-rs]');
    if (rs) { setRuleset(+rs.dataset.rs); return; }
    const a = e.target.closest('[data-act]')?.dataset.act;
    if (!a) return;
    switch (a) {
      case 'settings': openSettings(); break;
      case 'closesettings': closeSettings(); break;
      case 'home': ui('back-to-logo', 0.5); closeSettings(); enterMenu(); break;
      case 'play': ui('button-play-select', 0.6); enterSelect(); break;
      case 'import': $('#file-input').click(); break;
      case 'about':
        ui('button-default-select', 0.5);
        dialog('about cooker', 'A browser rebuild of osu!lazer that runs from any static host. Play osu! and osu!mania maps, import your own .osz beatmaps and .osk skins by dragging them onto the page. Everything is stored in this browser only.<br><br>osu! © ppy Pty Ltd · resources CC-BY-NC 4.0 · music by nekodex.', [{ label: 'nice', cls: 'pink', value: 1 }]);
        break;
      case 'back': ui('screen-back', 0.5); stopPreview(); enterMenu(); break;
      case 'mods': openMods(); break;
      case 'random': randomSel(); break;
      case 'options': openOptions(); break;
      case 'start': startPlay(); break;
      case 'res-back': ui('screen-back', 0.5); enterSelect(); break;
      case 'res-retry': startPlay(); break;
      case 'resetsettings': resetSettings(); renderSettings(); toast('Settings reset.'); break;
    }
  });
  document.addEventListener('pointerover', e => {
    const b = e.target.closest('button, .set-head, .diff');
    if (!b || b.contains(e.relatedTarget)) return;
    ui(b.classList.contains('mb') ? 'button-hover' : 'default-hover', 0.25);
  });

  $('#logo').addEventListener('click', () => {
    const m = $('#menu');
    if (m.classList.contains('open')) { ui('button-play-select', 0.6); enterSelect(); }
    else { m.classList.add('open'); ui('osu-logo-select', 0.6); }
  });

  $('#carousel').addEventListener('click', e => {
    const setEl = e.target.closest('.set');
    if (!setEl) return;
    const set = state.sets.find(s => s.id === setEl.dataset.set);
    const dEl = e.target.closest('.diff');
    if (dEl) {
      const d = set.diffs[+dEl.dataset.diff];
      if (d.mode !== state.ruleset) {
        if (d.mode === MODE.OSU || d.mode === MODE.MANIA) toast(`Switch to the ${MODE_NAMES[d.mode]} tab to play this difficulty.`);
        else toast(`${MODE_NAMES[d.mode]} isn't supported in this build.`);
        return;
      }
      if (d === state.diff) { startPlay(); return; }
      selectDiff(set, d);
    } else if (set !== state.sel) selectDiff(set, null);
  });

  $('#search').addEventListener('input', e => {
    state.filter = e.target.value;
    pickDefaultSelection(); renderCarousel();
    if (state.sel) selectDiff(state.sel, state.diff, false);
    else { renderWedge(); renderLeaderboard(); }
  });

  $('#file-input').addEventListener('change', e => { importFiles(e.target.files); e.target.value = ''; });

  // settings inputs
  $('#settings').addEventListener('input', e => {
    const k = e.target.dataset.set;
    if (!k) return;
    const v = e.target.type === 'checkbox' ? e.target.checked : +e.target.value;
    settings[k] = v;
    const out = $(`[data-val="${k}"]`);
    if (out) { const row = e.target.closest('.st-row'); renderSettingValue(out, k, v, row); }
    if (e.target.type === 'range') ui('notch-tick', 0.2);
  });
  $('#settings').addEventListener('change', e => {
    if (e.target.matches('[data-mk]')) { $('#settings').dataset.mk = e.target.value; renderSettings(); }
  });
  $('#settings').addEventListener('click', async e => {
    const b = e.target.closest('[data-bind]');
    if (b) {
      $$('.keybtn.wait').forEach(x => { x.classList.remove('wait'); });
      b.classList.add('wait'); b.textContent = 'press…';
      bindingWait = b.dataset.bind;
      return;
    }
    const s = e.target.closest('[data-skin]');
    if (s) { if (s.dataset.skin) await skin.selectSkin(s.dataset.skin); else await skin.useDefault(); toast(`Skin: ${skin.skinInfo.name}`); renderSettings(); return; }
    const ds = e.target.closest('[data-delskin]');
    if (ds) { await skin.deleteSkin(ds.dataset.delskin); renderSettings(); }
  });

  window.addEventListener('keydown', e => {
    if (bindingWait) {
      e.preventDefault();
      const parts = bindingWait.split(':');
      if (e.code !== 'Escape') {
        if (parts[0] === 'osu') { const k = settings.osuKeys.slice(); k[+parts[1]] = e.code; settings.osuKeys = k; }
        else { const all = { ...settings.maniaKeys }; const arr = (all[parts[1]] || MANIA_DEFAULT_KEYS[parts[1]]).slice(); arr[+parts[2]] = e.code; all[parts[1]] = arr; settings.maniaKeys = all; }
      }
      bindingWait = null; renderSettings();
      return;
    }
    if (state.screen === 'game' || state.screen === 'splash') return;
    if ((e.ctrlKey || e.metaKey) && e.code === 'KeyO') { e.preventDefault(); $('#settings').classList.contains('open') ? closeSettings() : openSettings(); return; }
    if (e.code === 'Escape') {
      if (!$('#dialog').classList.contains('hidden')) { $('#dialog').click(); return; }
      if (!$('#modsel').classList.contains('hidden')) { $('#modsel').classList.add('hidden'); return; }
      if ($('#settings').classList.contains('open')) { closeSettings(); return; }
      if (state.screen === 'select') { ui('screen-back', 0.5); stopPreview(); enterMenu(); }
      else if (state.screen === 'results') { ui('screen-back', 0.5); enterSelect(); }
      else if (state.screen === 'menu') { $('#menu').classList.remove('open'); }
      return;
    }
    if (document.activeElement && document.activeElement.tagName === 'INPUT' && document.activeElement.type !== 'search') return;
    if (state.screen === 'menu') {
      if (e.code === 'Enter' || e.code === 'KeyP' || e.code === 'Space') { e.preventDefault(); $('#logo').click(); }
      return;
    }
    if (state.screen === 'select') {
      if (!$('#modsel').classList.contains('hidden') || !$('#dialog').classList.contains('hidden')) return;
      if (e.code === 'Enter') { e.preventDefault(); startPlay(); }
      else if (e.code === 'ArrowDown') { e.preventDefault(); moveSel(0, 1); }
      else if (e.code === 'ArrowUp') { e.preventDefault(); moveSel(0, -1); }
      else if (e.code === 'ArrowRight') { e.preventDefault(); moveSel(1, 0); }
      else if (e.code === 'ArrowLeft') { e.preventDefault(); moveSel(-1, 0); }
      else if (e.code === 'F1') { e.preventDefault(); openMods(); }
      else if (e.code === 'F2') { e.preventDefault(); randomSel(); }
      else if (e.code === 'F3') { e.preventDefault(); openOptions(); }
      else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && document.activeElement !== $('#search')) $('#search').focus();
    }
    if (state.screen === 'results') {
      if (e.code === 'Enter') { ui('screen-back', 0.5); enterSelect(); }
      if (e.code === 'Backquote') startPlay();
    }
  });

  // drag & drop
  let dragDepth = 0;
  window.addEventListener('dragenter', e => { if (e.dataTransfer?.types?.includes('Files')) { e.preventDefault(); dragDepth++; $('#dropzone').classList.remove('hidden'); } });
  window.addEventListener('dragleave', () => { dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) $('#dropzone').classList.add('hidden'); });
  window.addEventListener('dragover', e => e.preventDefault());
  window.addEventListener('drop', e => {
    e.preventDefault(); dragDepth = 0; $('#dropzone').classList.add('hidden');
    if (state.screen === 'game' || state.screen === 'splash') return;
    if (e.dataTransfer?.files?.length) importFiles(e.dataTransfer.files);
  });

  // parallax background
  window.addEventListener('pointermove', e => {
    if (state.screen === 'game') return;
    const x = (e.clientX / innerWidth - 0.5) * -16, y = (e.clientY / innerHeight - 0.5) * -16;
    $('#bg').style.setProperty('--px', `${x}px`); $('#bg').style.setProperty('--py', `${y}px`);
  });

  const app = $('#app');
  app.addEventListener('scroll', () => { if (app.scrollLeft || app.scrollTop) { app.scrollLeft = 0; app.scrollTop = 0; } });
  requestAnimationFrame(logoLoop);
}

function renderSettingValue(out, k, v) {
  const fmt = {
    masterVolume: x => Math.round(x * 100) + '%', musicVolume: x => Math.round(x * 100) + '%', effectVolume: x => Math.round(x * 100) + '%',
    offset: x => `${x} ms`, bgDim: x => Math.round(x * 100) + '%', cursorSize: x => (+x).toFixed(2) + '×',
    maniaScrollSpeed: x => `${x} (${Math.round(11485 / x)}ms)`,
  }[k];
  if (fmt) out.textContent = fmt(v);
}

// expose for debugging / automated tests
window.cooker = { state, lib, startPlay, selectDiff, enterSelect, setRuleset, importFiles };

boot();
