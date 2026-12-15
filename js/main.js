import { $, $$, esc, sleep, installEasings, layoutUI, view, anim, fa, osuIcon } from './core.js';
import { loadFonts } from './fonts.js';
import { ctx, unlock, ui, loadUiSamples, setResourceIndex, loadBuffer, playSample, samplePath } from './audio.js';
import { settings } from './settings.js';
import * as lib from './library.js';
import * as db from './storage.js';
import { music } from './music.js';
import { initMenu, playIntro, enterMenu, menuKey, menuResize, renderRulesets, showToolbar } from './menu.js';
import * as select from './select.js';
import * as overlays from './overlays.js';
import * as play from './play.js';
import * as skin from './skin.js';

const S = { screen: 'boot', ruleset: settings.ruleset ?? 0 };
const BUILTIN_MAPS = ['christmas2024.osz'];

export const app = {
  screen: () => S.screen,
  show(name) {
    $$('#ui > .screen').forEach(s => s.classList.toggle('on', s.id === name));
    S.screen = name;
    $('#game').classList.toggle('hidden', name !== 'game');
    $('#cursor').classList.toggle('off', name === 'game');
    $('#stage').classList.toggle('in-game', name === 'game');
    if (name !== 'menu' && name !== 'boot' && name !== 'intro') showToolbar(name === 'select');
  },
  ruleset: () => S.ruleset,
  setRuleset(id) {
    if (id === S.ruleset) return;
    S.ruleset = id; settings.ruleset = id;
    ui(['UI/ruleset-select-osu', 'UI/ruleset-select-taiko', 'UI/ruleset-select-fruits', 'UI/ruleset-select-mania'][id], 0.6);
    renderRulesets();
    select.onRulesetChanged();
  },
  setBackground(url, dim = 0, blur = 0) {
    const bg = $('#bg'), imgs = $$('.bg-img', bg);
    const cur = imgs.find(i => i.classList.contains('on'));
    if (!cur || cur.dataset.url !== (url || '')) {
      const next = imgs.find(i => i !== cur) || imgs[0];
      next.dataset.url = url || '';
      next.style.backgroundImage = url ? `url("${url}")` : 'none';
      next.classList.add('on'); if (cur) cur.classList.remove('on');
    }
    $('.bg-dim', bg).style.opacity = dim;
    bg.classList.toggle('blur', blur > 0); bg.style.setProperty('--blur', `${blur}px`);
  },
  notify: (msg, kind) => overlays.notify(msg, kind),
  toggleSettings: (force) => overlays.toggleSettings(force),
  toggleNotifications: () => overlays.toggleNotifications(),
  importDialog: () => $('#file').click(),
  enterSelect: () => select.enter(),
  goHome() { overlays.closeAll(); if (S.screen === 'game') return; select.leave(); enterMenu(false); },
  async exitGame() {
    overlays.closeAll();
    try { playSample(await loadBuffer(samplePath('Intro/seeya')), 1); } catch { /* */ }
    music.stop(2000);
    const ui_ = $('#ui');
    anim(ui_, [{ opacity: 1 }, { opacity: 0 }], 2000, 'In');
    await sleep(2300);
    ui_.getAnimations().forEach(a => a.cancel());
    app.show('boot');
    $('#boot-hint').textContent = 'click to start';
    waitForStart();
  },
  startPlay: (opts) => play.start(opts),
  async deleteAllBeatmaps() {
    music.stop();
    for (const set of await lib.listSets()) { if (set.builtin) lib.forgetBuiltin(set.builtin); await lib.deleteSet(set.id); }
    overlays.notify('Deleted all beatmaps!', 'done');
    if (S.screen === 'select') select.enter();
  },
  layout() { layoutUI(); menuResize(); select.resize(); },
};
window.cooker = { app, S, lib, select, play, music };

// ------------------------------------------------------------------ cursor (MenuCursor)
function setupCursor() {
  const c = $('#cursor');
  const fine = matchMedia('(pointer: fine)').matches;
  if (!fine) { c.classList.add('off'); document.body.classList.add('native-cursor'); }
  window.addEventListener('pointermove', e => {
    if (e.pointerType !== 'mouse') return;
    c.style.transform = `translate(${e.clientX}px, ${e.clientY}px)`;
    c.style.setProperty('--cs', view.s);
  });
  window.addEventListener('pointerdown', e => { if (e.pointerType === 'mouse') c.classList.add('down'); });
  window.addEventListener('pointerup', () => c.classList.remove('down'));
  document.addEventListener('mouseleave', () => c.style.opacity = 0);
  document.addEventListener('mouseenter', () => c.style.opacity = 1);
}

// ------------------------------------------------------------------ boot
function waitForStart() {
  const go = async () => {
    window.removeEventListener('pointerdown', go); window.removeEventListener('keydown', go);
    $('#boot-hint').textContent = '';
    $('#ui').style.opacity = '';
    await unlock();
    playIntro();
  };
  window.addEventListener('pointerdown', go); window.addEventListener('keydown', go);
}

async function boot() {
  installEasings();
  layoutUI();
  window.addEventListener('resize', () => app.layout());
  setupCursor();
  const hint = $('#boot-hint');
  hint.textContent = 'loading…';
  try { setResourceIndex(await (await fetch('js/res-manifest.json')).json()); } catch { /* */ }
  await loadFonts();
  // a tab icon drawn at runtime from the untouched logo texture
  drawFavicon();
  await skin.init();
  initMenu(app);
  overlays.init(app);
  select.init(app);
  play.init(app);
  setupGlobalInput();
  db.persistent();
  await waitForJSZip();
  lib.ensureBuiltins(BUILTIN_MAPS).catch(e => console.warn(e));
  loadUiSamples(['Menu/button-hover', 'Menu/osu-logo-select', 'Menu/osu-logo-heartbeat', 'Menu/osu-logo-downbeat', 'UI/toolbar-hover', 'UI/toolbar-select', 'UI/default-hover', 'UI/default-select']);
  hint.textContent = 'click to start';
  waitForStart();
}

async function waitForJSZip() { for (let i = 0; i < 200 && !window.JSZip; i++) await sleep(25); }

function drawFavicon() {
  const img = new Image();
  img.onload = () => {
    const c = document.createElement('canvas'); c.width = c.height = 64;
    const g = c.getContext('2d');
    const gr = g.createLinearGradient(0, 0, 0, 64); gr.addColorStop(0, '#ff66ab'); gr.addColorStop(1, '#cc5289');
    g.beginPath(); g.arc(32, 32, 29, 0, Math.PI * 2); g.fillStyle = gr; g.fill();
    g.drawImage(img, 0, 0, 64, 64);
    const l = document.createElement('link'); l.rel = 'icon'; l.href = c.toDataURL(); document.head.appendChild(l);
  };
  img.src = 'res/Textures/Menu/logo.png';
}

// ------------------------------------------------------------------ input / import
function setupGlobalInput() {
  window.addEventListener('keydown', e => {
    if (S.screen === 'boot' || S.screen === 'intro' || S.screen === 'game') return;
    if (overlays.handleKey(e)) { e.preventDefault(); return; }
    if ((e.ctrlKey || e.metaKey) && e.code === 'KeyO') { e.preventDefault(); overlays.toggleSettings(); return; }
    if (S.screen === 'menu' && menuKey(e)) { e.preventDefault(); return; }
    if (S.screen === 'select' && select.key(e)) { e.preventDefault(); return; }
    if (S.screen === 'results' && play.resultsKey(e)) { e.preventDefault(); }
  });
  $('#file').addEventListener('change', e => { importFiles(e.target.files); e.target.value = ''; });
  let depth = 0;
  window.addEventListener('dragenter', e => { if (e.dataTransfer?.types?.includes('Files')) { e.preventDefault(); depth++; } });
  window.addEventListener('dragleave', () => { depth = Math.max(0, depth - 1); });
  window.addEventListener('dragover', e => e.preventDefault());
  window.addEventListener('drop', e => {
    e.preventDefault(); depth = 0;
    if (S.screen === 'game' || S.screen === 'boot') return;
    if (e.dataTransfer?.files?.length) importFiles(e.dataTransfer.files);
  });
  window.addEventListener('contextmenu', e => { if (!e.target.closest('input')) e.preventDefault(); });
}

export async function importFiles(fileList) {
  const files = [...fileList];
  let last = null, n = 0;
  for (const f of files) {
    const name = f.name.toLowerCase();
    try {
      if (name.endsWith('.osk')) {
        const { name: sn, files: sf } = await lib.readOsk(f, f.name.replace(/\.osk$/i, ''));
        await skin.installSkin(sn, sf);
        overlays.notify(`Imported ${sn}!`, 'done');
        continue;
      }
      if (name.endsWith('.osz') || name.endsWith('.zip')) {
        const prog = overlays.notify(`Importing ${f.name}...`, 'progress');
        last = await lib.importOsz(f, { fileName: f.name });
        prog.done(`Imported ${last.artist} - ${last.title}!`);
        n++;
        continue;
      }
      overlays.notify(`${f.name}: only .osz beatmaps and .osk skins can be imported.`, 'error');
    } catch (e) {
      console.error(e);
      overlays.notify(`Import of ${f.name} failed: ${e.message || 'unknown error'}`, 'error');
    }
  }
  if (n) await select.libraryChanged(last);
}
app.importFiles = importFiles;

boot();
