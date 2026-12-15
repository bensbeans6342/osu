// Notification toasts/overlay, settings overlay, dialogs and mod select, in lazer's style.
import { $, $$, esc, sleep, osuIcon, fa, anim, applyScheme, SCHEME, overlayColours, C } from './core.js';
import { ui } from './audio.js';
import { settings, keyLabel, MANIA_DEFAULT_KEYS, resetSettings } from './settings.js';
import * as skin from './skin.js';
import * as db from './storage.js';

let app;
const notes = [];
export function init(a) {
  app = a;
  const o = $('#overlays');
  o.innerHTML = `<div id="settings-ov" class="ov-settings"><div class="st-sidebar"></div><div class="st-panel"></div></div>
    <div id="notif-ov" class="ov-notif"><div class="nt-head"><h2>notifications</h2><p>waiting for 'ping'</p></div><div class="nt-list"></div></div>
    <div id="dialog-ov" class="ov-dialog"></div>
    <div id="mods-ov" class="ov-mods"></div>
    <div id="ov-dim" class="ov-dim"></div>`;
  applyScheme($('#settings-ov'), SCHEME.Purple);
  applyScheme($('#notif-ov'), SCHEME.Purple);
  applyScheme($('#toasts'), SCHEME.Purple);
  applyScheme($('#dialog-ov'), SCHEME.Purple);
  applyScheme($('#mods-ov'), SCHEME.Green);
  $('#ov-dim').addEventListener('click', () => closeAll());
  setupSettingsEvents();
}

export function closeAll() {
  toggleSettings(false); toggleNotifications(false); closeMods();
}
function dim(on) { $('#ov-dim').classList.toggle('on', on); }

export function handleKey(e) {
  if (bindWait) return true;
  if (e.code === 'Escape') {
    if ($('#dialog-ov').classList.contains('on')) { $('#dialog-ov').querySelector('[data-cancel]')?.click(); return true; }
    if ($('#mods-ov').classList.contains('on')) { closeMods(); return true; }
    if ($('#settings-ov').classList.contains('on')) { toggleSettings(false); return true; }
    if ($('#notif-ov').classList.contains('on')) { toggleNotifications(false); return true; }
  }
  if ($('#mods-ov').classList.contains('on')) return modsKey(e);
  return $('#dialog-ov').classList.contains('on');
}

// ===================================================================== notifications
const ICONS = { info: ['infoCircle', '#66ccff'], done: ['check', '#88b300'], error: ['exclamationTriangle', '#ed1121'], progress: ['download', '#66ccff'] };
export function notify(msg, kind = 'info') {
  const [icon, col] = ICONS[kind] || ICONS.info;
  const mk = () => {
    const el = document.createElement('div');
    el.className = `nt ${kind}`;
    el.innerHTML = `<div class="nt-icon" style="--col:${col}">${fa(icon, 20)}</div><div class="nt-text">${esc(msg)}</div><div class="nt-close">${fa('check', 12)}</div>${kind === 'progress' ? '<div class="nt-bar"><i></i></div>' : ''}`;
    return el;
  };
  const toast = mk();
  $('#toasts').prepend(toast);
  anim(toast, [{ transform: 'translateX(110%)' }, { transform: 'none' }], 500, 'OutQuint');
  const listEl = mk();
  $('#notif-ov .nt-list').prepend(listEl);
  notes.push(listEl);
  ui(kind === 'error' ? 'UI/notification-error' : kind === 'done' ? 'UI/notification-done' : 'UI/notification-default', 0.5);
  let hideT;
  const hide = (delay) => { clearTimeout(hideT); hideT = setTimeout(() => {
    anim(toast, [{ transform: 'none', opacity: 1 }, { transform: 'translateX(110%)', opacity: 0 }], 400, 'OutQuint').onfinish = () => toast.remove();
  }, delay); };
  if (kind !== 'progress') hide(5000);
  toast.addEventListener('click', () => hide(0));
  return {
    done(text) {
      for (const el of [toast, listEl]) {
        el.className = 'nt done';
        $('.nt-icon', el).style.setProperty('--col', ICONS.done[1]); $('.nt-icon', el).innerHTML = fa('check', 20);
        $('.nt-text', el).textContent = text; $('.nt-bar', el)?.remove();
      }
      ui('UI/notification-done', 0.5); hide(4000);
    },
  };
}
export function toggleNotifications(force) {
  const o = $('#notif-ov');
  const on = force ?? !o.classList.contains('on');
  if (on === o.classList.contains('on')) return;
  if (on) toggleSettings(false);
  o.classList.toggle('on', on); dim(on);
  ui(on ? 'UI/overlay-pop-in' : 'UI/overlay-pop-out', 0.5);
}

// ===================================================================== dialog (PopupDialog)
export function dialog({ icon = 'exclamationTriangle', title, body = '', buttons }) {
  return new Promise(res => {
    const d = $('#dialog-ov');
    d.innerHTML = `<div class="dlg"><div class="dlg-icon">${fa(icon, 40)}</div><h2>${title}</h2><p>${body}</p>
      <div class="dlg-btns">${buttons.map((b, i) => `<button class="dlg-btn ${b.kind || ''}" data-i="${i}" ${b.cancel ? 'data-cancel' : ''}><span>${esc(b.label)}</span></button>`).join('')}</div></div>`;
    d.classList.add('on'); dim(true);
    ui('UI/dialog-pop-in', 0.5);
    anim($('.dlg', d), [{ transform: 'scale(.7)', opacity: 0 }, { transform: 'scale(1)', opacity: 1 }], 600, 'OutElasticHalf');
    d.onclick = e => {
      const b = e.target.closest('[data-i]');
      if (!b) return;
      const def = buttons[+b.dataset.i];
      ui(def.kind === 'danger' ? 'UI/dialog-dangerous-select' : def.cancel ? 'UI/dialog-cancel-select' : 'UI/dialog-ok-select', 0.6);
      d.classList.remove('on'); dim(false);
      ui('UI/dialog-pop-out', 0.4);
      res(def.value);
    };
  });
}

// ===================================================================== settings
const SECTIONS = [
  ['general', 'settings', 'general'], ['skin', 'skin-b', 'skin'], ['input', 'input', 'input'], ['ui', 'user-interface', 'user interface'],
  ['gameplay', 'gameplay-c', 'gameplay'], ['audio', 'audio', 'audio'], ['graphics', 'graphics', 'graphics'], ['maintenance', 'maintenance', 'maintenance'],
];
let bindWait = null;
export function toggleSettings(force) {
  const o = $('#settings-ov');
  const on = force ?? !o.classList.contains('on');
  if (on === o.classList.contains('on')) return;
  if (on) { renderSettings(); toggleNotifications(false); }
  o.classList.toggle('on', on); dim(on);
  ui(on ? 'UI/settings-pop-in' : 'UI/overlay-pop-out', 0.5);
}

function slider(key, label, min, max, step, fmt) {
  const v = settings[key], pct = (v - min) / (max - min) * 100;
  return `<div class="st-item"><div class="st-label">${label}</div><div class="st-slider" data-key="${key}" data-min="${min}" data-max="${max}" data-step="${step}" style="--p:${pct}%" title="${fmt(v)}">
    <div class="track"><i class="l"></i><i class="r"></i></div><div class="nub"></div><span class="val">${fmt(v)}</span></div></div>`;
}
function check(key, label) {
  return `<div class="st-item st-check ${settings[key] ? 'on' : ''}" data-check="${key}"><div class="st-label">${label}</div><div class="nub"><i></i></div></div>`;
}
function dropdown(id, label, options, value) {
  return `<div class="st-item"><div class="st-label">${label}</div><div class="st-dd"><select data-dd="${id}">${options.map(([v, l]) => `<option value="${esc(v)}" ${String(v) === String(value) ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>${fa('chevronDown', 12)}</div></div>`;
}
function button(act, label, kind = '') { return `<button class="st-button ${kind}" data-act="${act}">${label}</button>`; }

async function renderSettings() {
  const o = $('#settings-ov');
  const mk = +(o.dataset.mk || 4);
  const keys = settings.maniaKeys[mk] || MANIA_DEFAULT_KEYS[mk];
  const userSkins = await skin.listUserSkins();
  const pct = v => `${Math.round(v * 100)}%`;
  $('.st-sidebar', o).innerHTML = SECTIONS.map(([id, icon, name]) => `<button class="st-side" data-goto="${id}" title="${name}">${osuIcon(icon, 20)}</button>`).join('');
  $('.st-panel', o).innerHTML = `
    <div class="st-header"><h2>settings</h2><p>change the way osu! behaves</p><div class="st-search">${fa('search', 14)}<input placeholder="type to search" spellcheck="false"></div></div>
    <div class="st-scroll">
    <section id="st-general"><h3>${osuIcon('settings', 20)} general</h3>
      <h4>language</h4>${dropdown('lang', 'Language', [['en', 'English']], 'en')}
      <h4>updates</h4><p class="st-note">You are running osu!lazer 2026.804.2, rebuilt for the web. It updates whenever this site is updated.</p></section>
    <section id="st-skin"><h3>${osuIcon('skin-b', 20)} skin</h3>
      <h4>current skin</h4>${dropdown('skin', 'Current skin', [['argon', 'argon (osu!)'], ['classic', 'osu! "classic" (2013)'], ...userSkins.map(n => [`user:${n}`, n])], settings.skin || 'argon')}
      ${button('import', 'Import skin…')} ${userSkins.length ? button('delskin', 'Delete current user skin', 'danger') : ''}
      ${check('beatmapSkins', 'Beatmap skins')}${check('beatmapColours', 'Beatmap colours')}${check('beatmapHitsounds', 'Beatmap hitsounds')}</section>
    <section id="st-input"><h3>${osuIcon('input', 20)} input</h3>
      <h4>mouse</h4>${check('disableMouseButtons', 'Disable mouse buttons during gameplay')}${slider('cursorSize', 'Cursor size', 0.1, 2, 0.01, v => `${(+v).toFixed(2)}x`)}
      <h4>key bindings</h4><div class="st-item"><div class="st-label">osu! (Left / Right button)</div><div class="st-keys">${settings.osuKeys.map((k, i) => `<button class="st-key" data-bind="osu:${i}">${keyLabel(k)}</button>`).join('')}</div></div>
      ${dropdown('mk', 'osu!mania key count', [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(n => [n, `${n}K`]), mk)}
      <div class="st-item"><div class="st-keys">${keys.map((k, i) => `<button class="st-key" data-bind="mania:${mk}:${i}">${keyLabel(k)}</button>`).join('')}</div></div></section>
    <section id="st-ui"><h3>${osuIcon('user-interface', 20)} user interface</h3>
      <h4>main menu</h4>${dropdown('intro', 'Intro sequence', [['triangles', 'Triangles']], 'triangles')}
      <h4>song select</h4>${slider('maniaScrollSpeed', 'osu!mania scroll speed', 1, 40, 1, v => `${v} (${Math.round(11485 / v)}ms)`)}</section>
    <section id="st-gameplay"><h3>${osuIcon('gameplay-c', 20)} gameplay</h3>
      <h4>background</h4>${slider('bgDim', 'Background dim', 0, 1, 0.01, pct)}${slider('bgBlur', 'Background blur', 0, 1, 0.01, pct)}
      <h4>hud</h4>${check('showHud', 'Show HUD')}${check('hitLighting', 'Hit lighting')}${check('showCursorTrail', 'Cursor trail')}</section>
    <section id="st-audio"><h3>${osuIcon('audio', 20)} audio</h3>
      <h4>volume</h4>${slider('masterVolume', 'Master', 0, 1, 0.01, pct)}${slider('effectVolume', 'Effect', 0, 1, 0.01, pct)}${slider('musicVolume', 'Music', 0, 1, 0.01, pct)}
      <h4>offset adjustment</h4>${slider('offset', 'Audio offset', -100, 100, 1, v => `${v}ms`)}</section>
    <section id="st-graphics"><h3>${osuIcon('graphics', 20)} graphics</h3>
      <h4>renderer</h4>${check('showFps', 'Show FPS')}</section>
    <section id="st-maintenance"><h3>${osuIcon('maintenance', 20)} maintenance</h3>
      <h4>beatmaps</h4>${button('import', 'Import beatmaps')} ${button('delall', 'Delete ALL beatmaps', 'danger')}
      <h4>scores</h4>${button('delscores', 'Delete ALL scores', 'danger')}
      <h4>general</h4>${button('reset', 'Reset all settings', 'danger')}
      <p class="st-note">osu! is © ppy Pty Ltd. Game resources are licensed CC-BY-NC 4.0. This web build isn't affiliated with ppy.</p></section>
    </div>`;
  const scroll = $('.st-scroll', o);
  scroll.onscroll = () => {
    const secs = $$('section', scroll);
    let cur = secs[0].id;
    for (const s of secs) if (s.offsetTop - scroll.scrollTop < 120) cur = s.id;
    $$('.st-side', o).forEach(b => b.classList.toggle('on', `st-${b.dataset.goto}` === cur));
  };
  scroll.onscroll();
}

function setupSettingsEvents() {
  const o = $('#settings-ov');
  o.addEventListener('click', async e => {
    const g = e.target.closest('[data-goto]');
    if (g) { const s = $(`#st-${g.dataset.goto}`); $('.st-scroll', o).scrollTo({ top: s.offsetTop - 10, behavior: 'smooth' }); ui('UI/button-sidebar-select', 0.4); return; }
    const c = e.target.closest('[data-check]');
    if (c) { const k = c.dataset.check; settings[k] = !settings[k]; c.classList.toggle('on', settings[k]); ui(settings[k] ? 'UI/check-on' : 'UI/check-off', 0.5); return; }
    const b = e.target.closest('[data-bind]');
    if (b) { $$('.st-key.wait', o).forEach(x => x.classList.remove('wait')); b.classList.add('wait'); bindWait = b.dataset.bind; return; }
    const a = e.target.closest('[data-act]')?.dataset.act;
    if (!a) return;
    ui('UI/default-select', 0.5);
    if (a === 'import') app.importDialog();
    if (a === 'reset') { resetSettings(); renderSettings(); }
    if (a === 'delskin') { const s = settings.skin; if (s?.startsWith('user:')) { await skin.deleteSkin(s.slice(5)); settings.skin = 'argon'; await skin.select('argon'); renderSettings(); } }
    if (a === 'delall') {
      const ok = await dialog({ icon: 'trash', title: 'Confirm deletion of', body: 'All beatmaps?', buttons: [{ label: 'Yes. Go for it.', kind: 'danger', value: true }, { label: 'No! Abort mission!', cancel: true, value: false }] });
      if (ok) await app.deleteAllBeatmaps();
    }
    if (a === 'delscores') {
      const ok = await dialog({ icon: 'trash', title: 'Confirm deletion of', body: 'All scores?', buttons: [{ label: 'Yes. Go for it.', kind: 'danger', value: true }, { label: 'No! Abort mission!', cancel: true, value: false }] });
      if (ok) { for (const [k] of await db.all('scores')) await db.del('scores', k); notify('Deleted all scores!', 'done'); }
    }
  });
  o.addEventListener('change', async e => {
    const dd = e.target.dataset.dd;
    if (!dd) return;
    ui('UI/dropdown-close', 0.4);
    if (dd === 'mk') { o.dataset.mk = e.target.value; renderSettings(); }
    if (dd === 'skin') { settings.skin = e.target.value; await skin.select(e.target.value); notify(`Skin changed to ${e.target.selectedOptions[0].textContent}`, 'info'); renderSettings(); }
  });
  o.addEventListener('pointerover', e => { const b = e.target.closest('.st-side, .st-button, .st-key'); if (b && !b.contains(e.relatedTarget)) ui(b.classList.contains('st-side') ? 'UI/button-sidebar-hover' : 'UI/default-hover', 0.25); });
  // sliders (drag)
  o.addEventListener('pointerdown', e => {
    const s = e.target.closest('.st-slider');
    if (!s) return;
    const set = ev => {
      const r = $('.track', s).getBoundingClientRect();
      const min = +s.dataset.min, max = +s.dataset.max, step = +s.dataset.step;
      let v = min + Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width)) * (max - min);
      v = Math.round(v / step) * step; v = +v.toFixed(4);
      if (v !== settings[s.dataset.key]) { settings[s.dataset.key] = v; ui('UI/notch-tick', 0.25, 0.9 + 0.2 * (v - min) / (max - min)); }
      s.style.setProperty('--p', `${(v - min) / (max - min) * 100}%`);
      const lbl = s.closest('.st-item').querySelector('.st-label').textContent;
      $('.val', s).textContent = fmtFor(s.dataset.key, v);
    };
    set(e); s.classList.add('drag');
    const mv = ev => set(ev);
    const up = () => { s.classList.remove('drag'); window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up);
  });
  window.addEventListener('keydown', e => {
    if (!bindWait) return;
    e.preventDefault(); e.stopPropagation();
    const p = bindWait.split(':');
    if (e.code !== 'Escape') {
      if (p[0] === 'osu') { const k = settings.osuKeys.slice(); k[+p[1]] = e.code; settings.osuKeys = k; }
      else { const all = { ...settings.maniaKeys }; const arr = (all[p[1]] || MANIA_DEFAULT_KEYS[p[1]]).slice(); arr[+p[2]] = e.code; all[p[1]] = arr; settings.maniaKeys = all; }
    }
    bindWait = null; renderSettings();
  }, true);
}
function fmtFor(k, v) {
  if (['masterVolume', 'effectVolume', 'musicVolume', 'bgDim', 'bgBlur'].includes(k)) return `${Math.round(v * 100)}%`;
  if (k === 'offset') return `${v}ms`;
  if (k === 'cursorSize') return `${(+v).toFixed(2)}x`;
  if (k === 'maniaScrollSpeed') return `${v} (${Math.round(11485 / v)}ms)`;
  return String(v);
}

// ===================================================================== mod select
export const MOD_DEFS = [
  { col: 'Difficulty Reduction', colour: '#b2ff66', mods: [['EZ', 'Easy', 'Larger circles, more forgiving HP drain, less accuracy required, and three lives!'], ['NF', 'No Fail', 'You can\'t fail, no matter what.'], ['HT', 'Half Time', 'Less zoom...']] },
  { col: 'Difficulty Increase', colour: '#ff6666', mods: [['HR', 'Hard Rock', 'Everything just got a bit harder...'], ['DT', 'Double Time', 'Zoooooooooom...'], ['HD', 'Hidden', 'Play with no approach circles and fading circles/sliders.', [0]]] },
  { col: 'Automation', colour: '#66ccff', mods: [['AT', 'Autoplay', 'Watch a perfect automated play through the song.']] },
];
const INCOMPAT = { EZ: ['HR'], HR: ['EZ'], HT: ['DT'], DT: ['HT'], NF: [], AT: [] };
export const MOD_MULT = { EZ: 0.5, NF: 0.5, HT: 0.3, HR: 1.06, DT: 1.12, HD: 1.06, AT: 1 };
let modState = null;
export function modIcon(acr, colour, size = 1) {
  return `<span class="mod-icon" style="--col:${colour};--sz:${size}"><img src="res/Textures/Icons/BeatmapDetails/mod-icon.png" alt=""><b>${acr}</b></span>`;
}
export function modColour(acr) { for (const c of MOD_DEFS) if (c.mods.some(m => m[0] === acr)) return c.colour; return '#fff'; }
export function openMods(state, onChange) {
  modState = { state, onChange };
  const o = $('#mods-ov');
  const render = () => {
    const mult = Object.keys(state.mods).filter(k => state.mods[k]).reduce((m, k) => m * (MOD_MULT[k] || 1), 1);
    o.innerHTML = `<div class="mods-head"><h2>Mod Select</h2><p>Mods provide different ways to enjoy gameplay. Some have an effect on the score you can achieve during ranked play. Others are just for fun.</p>
      <div class="mods-mult"><span>Score Multiplier</span><b>${mult.toFixed(2)}x</b></div></div>
      <div class="mods-cols">${MOD_DEFS.map(c => `<div class="mod-col" style="--col:${c.colour}"><div class="mod-col-h"><span class="tog ${c.mods.some(m => state.mods[m[0]]) ? 'on' : ''}"></span>${c.col}</div><div class="mod-col-b">
        ${c.mods.filter(m => !(m[3] && !m[3].includes(state.ruleset))).map(([k, n, d]) => `<button class="mod-panel ${state.mods[k] ? 'on' : ''}" data-mod="${k}">${modIcon(k, c.colour, .7)}<div><b>${n}</b><span>${d}</span></div></button>`).join('')}
      </div></div>`).join('')}</div>
      <div class="mods-foot"><button class="sh-btn" data-mact="clear"><span>Deselect All</span></button><button class="sh-btn close" data-mact="close"><span>Close</span></button></div>`;
  };
  render();
  modState.render = render;
  o.classList.add('on'); dim(true);
  ui('UI/overlay-big-pop-in', 0.5);
  o.onclick = e => {
    const m = e.target.closest('[data-mod]');
    if (m) {
      const k = m.dataset.mod; state.mods[k] = !state.mods[k];
      if (state.mods[k]) (INCOMPAT[k] || []).forEach(x => delete state.mods[x]);
      ui(state.mods[k] ? 'UI/check-on' : 'UI/check-off', 0.5);
      render(); onChange();
      return;
    }
    const a = e.target.closest('[data-mact]')?.dataset.mact;
    if (a === 'clear') { state.mods = {}; ui('UI/check-off', 0.5); render(); onChange(); }
    if (a === 'close') closeMods();
  };
}
export function closeMods() {
  const o = $('#mods-ov');
  if (!o.classList.contains('on')) return;
  o.classList.remove('on'); dim(false); ui('UI/overlay-big-pop-out', 0.5);
}
function modsKey(e) {
  const map = { KeyA: 'EZ', KeyW: 'NF', KeyE: 'HT', KeyS: 'HR', KeyD: 'DT', KeyF: 'HD', KeyV: 'AT' };
  if (map[e.code]) { $(`#mods-ov [data-mod="${map[e.code]}"]`)?.click(); return true; }
  if (e.code === 'Enter' || e.code === 'F1') { closeMods(); return true; }
  if (e.code === 'Backspace') { $('#mods-ov [data-mact="clear"]')?.click(); return true; }
  return true;
}
