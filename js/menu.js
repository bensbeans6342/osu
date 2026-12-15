// Toolbar, Triangles intro and the main menu (ButtonSystem + OsuLogo), modelled on osu!lazer.
import { $, $$, esc, sleep, C, gray, osuIcon, fa, anim, view } from './core.js';
import { ui, loadBuffer, playSample, samplePath } from './audio.js';
import { music, loadBundledOsz } from './music.js';
import { settings } from './settings.js';

let app; // shared app API from main.js
export function initMenu(a) { app = a; buildToolbar(); buildMenu(); requestAnimationFrame(frame); }

// ===================================================================== toolbar
const RULESETS = [
  { id: 0, name: 'osu!', icon: 'RulesetOsu', desc: 'Play some osu!', sample: 'UI/ruleset-select-osu' },
  { id: 1, name: 'osu!taiko', icon: 'RulesetTaiko', desc: 'Play some osu!taiko', sample: 'UI/ruleset-select-taiko' },
  { id: 2, name: 'osu!catch', icon: 'RulesetCatch', desc: 'Play some osu!catch', sample: 'UI/ruleset-select-fruits' },
  { id: 3, name: 'osu!mania', icon: 'RulesetMania', desc: 'Play some osu!mania', sample: 'UI/ruleset-select-mania' },
];
export { RULESETS };

function tbBtn({ act, icon, title, desc, wide = false, html = null }) {
  return `<button class="tb-btn ${wide ? 'wide' : ''}" data-tb="${act}"><span class="hov"></span><span class="flash"></span>${html || icon}
    <span class="tb-tip"><b>${title}</b><span>${desc}</span></span></button>`;
}

function buildToolbar() {
  const tb = $('#toolbar');
  tb.innerHTML = `<div class="tb-bg"></div><div class="tb-shadow"></div>
    <div class="tb-row">
      <div class="tb-group tb-left">
        ${tbBtn({ act: 'settings', icon: osuIcon('settings', 20), title: 'settings', desc: 'change the way osu! behaves', wide: true })}
        ${tbBtn({ act: 'home', icon: osuIcon('home', 20), title: 'home', desc: 'return to the main menu', wide: true })}
      </div>
      <div class="tb-group tb-mid" id="tb-rulesets"></div>
      <div class="tb-group tb-right">
        ${tbBtn({ act: 'online', icon: osuIcon('news', 20), title: 'news', desc: 'get up-to-date on community happenings' })}
        ${tbBtn({ act: 'online', icon: osuIcon('changelog-a', 20), title: 'changelog', desc: 'track recent dev updates in the osu! ecosystem' })}
        ${tbBtn({ act: 'online', icon: osuIcon('wiki', 20), title: 'wiki', desc: 'knowledge base' })}
        ${tbBtn({ act: 'online', icon: osuIcon('ranking', 20), title: 'ranking', desc: 'find out who\'s the best right now' })}
        ${tbBtn({ act: 'online', icon: osuIcon('beatmap', 20), title: 'beatmap listing', desc: 'browse for new beatmaps' })}
        ${tbBtn({ act: 'online', icon: osuIcon('chat', 20), title: 'chat', desc: 'join the real-time discussion' })}
        ${tbBtn({ act: 'online', icon: osuIcon('team', 20), title: 'friends', desc: 'click to see what\'s going on' })}
        ${tbBtn({ act: 'music', icon: osuIcon('music', 20), title: 'now playing', desc: 'manage the currently playing track' })}
        <button class="tb-btn tb-user" data-tb="user"><span class="hov"></span><span class="flash"></span><span class="ava"></span><span>Guest</span>
          <span class="tb-tip"><b>Guest</b><span>not logged in</span></span></button>
        <button class="tb-btn tb-clock" data-tb="clock"><span class="hov"></span><span class="flash"></span><svg viewBox="0 0 26 26" id="tb-analog"></svg><span class="digital"><b id="tb-time"></b><small id="tb-run"></small></span></button>
        ${tbBtn({ act: 'notifications', icon: osuIcon('notification', 20), title: 'notifications', desc: 'waiting for \'ping\'' })}
      </div>
    </div>`;
  renderRulesets();
  tb.addEventListener('click', e => {
    const b = e.target.closest('[data-tb],[data-rs]');
    if (!b) return;
    const f = $('.flash', b);
    if (f) anim(f, [{ opacity: 1 }, { opacity: 0 }], 800, 'OutQuint');
    if (b.dataset.rs !== undefined) { app.setRuleset(+b.dataset.rs); return; }
    ui('UI/toolbar-select', 0.5);
    const a = b.dataset.tb;
    if (a === 'settings') app.toggleSettings();
    else if (a === 'home') app.goHome();
    else if (a === 'online' || a === 'user') app.notify('This needs an osu! account, which isn\'t available in the web version.', 'info');
    else if (a === 'music') app.notify(music.meta ? `Now playing: ${music.meta.artist} - ${music.meta.title}` : 'Nothing is playing.', 'info');
    else if (a === 'notifications') app.toggleNotifications();
  });
  tb.addEventListener('pointerover', e => { const b = e.target.closest('.tb-btn'); if (b && !b.contains(e.relatedTarget)) ui('UI/toolbar-hover', 0.3); });
  const start = performance.now();
  const tick = () => {
    const d = new Date();
    $('#tb-time').textContent = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
    const run = Math.floor((performance.now() - start) / 1000);
    $('#tb-run').textContent = `running ${String(Math.floor(run / 3600)).padStart(2, '0')}:${String(Math.floor(run / 60) % 60).padStart(2, '0')}:${String(run % 60).padStart(2, '0')}`;
    const h = d.getHours() % 12 + d.getMinutes() / 60, m = d.getMinutes() + d.getSeconds() / 60, s = d.getSeconds();
    const hand = (a, len, w, col) => `<line x1="13" y1="13" x2="${13 + Math.sin(a) * len}" y2="${13 - Math.cos(a) * len}" stroke="${col}" stroke-width="${w}" stroke-linecap="round"/>`;
    $('#tb-analog').innerHTML = `<circle cx="13" cy="13" r="11.5" fill="none" stroke="#fff" stroke-width="2"/>${hand(h / 12 * 2 * Math.PI, 5.5, 2, '#fff')}${hand(m / 60 * 2 * Math.PI, 8, 1.6, '#fff')}${hand(s / 60 * 2 * Math.PI, 8.5, 1, C.Yellow)}`;
  };
  tick(); setInterval(tick, 1000);
}

export function renderRulesets() {
  const host = $('#tb-rulesets');
  if (!host) return;
  host.innerHTML = RULESETS.map(r => `<button class="tb-btn tb-rs ${r.id === app.ruleset() ? 'on' : ''}" data-rs="${r.id}"><span class="hov"></span><span class="flash"></span>${osuIcon(r.icon, 20)}
    <span class="tb-tip"><b>${r.name}</b><span>${r.desc}</span></span></button>`).join('') + '<div class="tb-rs-line"><i></i></div>';
  requestAnimationFrame(() => {
    const on = $('.tb-rs.on', host);
    if (on) $('.tb-rs-line', host).style.left = `${on.offsetLeft + on.offsetWidth / 2 - 20}px`;
  });
}

export function showToolbar(v) { $('#toolbar').classList.toggle('on', v); }

// ===================================================================== intro (IntroTriangles)
export async function playIntro() {
  const el = $('#intro');
  app.show('intro');
  el.innerHTML = `<div class="it-welcome">wel</div><canvas class="it-tris"></canvas>
    <div class="it-rulesets">${RULESETS.map(r => osuIcon(r.icon, 64)).join('')}</div>
    <div class="it-lazer"><img src="res/Textures/Intro/Triangles/logo-background.png" alt="" style="filter:brightness(.6)"><img src="res/Textures/Intro/Triangles/logo-highlight.png" alt=""></div>
    <div class="it-flash"></div>`;
  const welcome = $('.it-welcome', el), tris = $('.it-tris', el), rs = $('.it-rulesets', el), lazer = $('.it-lazer', el), flash = $('.it-flash', el);
  [welcome, tris, rs, lazer].forEach(x => x.style.opacity = 0);
  const files = await loadBundledOsz('triangles.osz');
  const osuFile = Object.keys(files).find(k => k.endsWith('.osu'));
  try { playSample(await loadBuffer(samplePath('Intro/welcome')), 1); } catch { /* */ }
  setTimeout(() => music.playFromFiles(files, osuFile, { key: 'intro:triangles', from: 0, loop: true }), 600);
  const t0 = performance.now();
  const at = (ms, f) => setTimeout(f, Math.max(0, ms - (performance.now() - t0)));
  at(200, () => { welcome.style.opacity = 1; welcome.textContent = 'wel'; });
  at(400, () => { welcome.textContent = 'welcome'; });
  at(700, () => { welcome.textContent = 'welcome to'; });
  at(900, () => { welcome.textContent = 'welcome to osu!'; anim(welcome, [{ letterSpacing: '5px' }, { letterSpacing: '50px' }], 5000, 'Out'); });
  at(1060, () => { tris.style.opacity = 1; glitchTriangles(tris, 390); });
  at(1450, () => { welcome.remove(); tris.remove(); rs.style.opacity = 1; rs.style.gap = '200px'; rs.style.transform = 'translate(-50%,-50%) scale(1)'; anim(rs, [{ scale: 1 }, { scale: .8 }], 1000, 'Out', { composite: 'add' }); });
  at(1650, () => { rs.style.gap = '30px'; rs.style.transform = 'translate(-50%,-50%) scale(2)'; });
  at(1850, () => { rs.style.gap = '10px'; rs.style.transform = 'translate(-50%,-50%) scale(4)'; });
  at(2080, () => {
    rs.remove(); lazer.style.opacity = 1;
    anim(lazer, [{ transform: 'translate(-50%,-50%) scale(1.2)' }, { transform: 'translate(-50%,-50%) scale(1.2)', offset: .7 }, { transform: 'translate(-50%,-50%) scale(.4)' }], 920, 'In');
  });
  await new Promise(r => at(3000, r));
  lazer.remove();
  flash.style.opacity = 1; anim(flash, [{ opacity: 1 }, { opacity: 0 }], 1000, 'Out');
  enterMenu(true);
  await sleep(1000);
  el.innerHTML = '';
}

function glitchTriangles(canvas, duration) {
  const g = canvas.getContext('2d');
  canvas.width = 410; canvas.height = 123;
  const t0 = performance.now();
  const step = () => {
    const t = performance.now() - t0;
    if (t > duration || !canvas.isConnected) return;
    g.clearRect(0, 0, canvas.width, canvas.height);
    for (let i = 0; i < 6; i++) {
      const s = 30 + Math.random() * 60, x = Math.random() * canvas.width, y = Math.random() * canvas.height;
      g.beginPath(); g.moveTo(x, y - s * .58); g.lineTo(x - s / 2, y + s * .29); g.lineTo(x + s / 2, y + s * .29); g.closePath();
      g.fillStyle = '#fff'; g.fill();
      g.beginPath(); const s2 = s - 5; g.moveTo(x, y - s2 * .58 + 2); g.lineTo(x - s2 / 2, y + s2 * .29); g.lineTo(x + s2 / 2, y + s2 * .29); g.closePath();
      g.fillStyle = '#000'; g.fill();
    }
    setTimeout(() => requestAnimationFrame(step), 22);
  };
  step();
}

// ===================================================================== main menu
const BUTTONS = {
  top: [
    { id: 'settings', label: 'settings', icon: osuIcon('settings', 32), col: 'rgb(85,85,85)', pad: '0 20px 0 0', sample: 'UI/button-select', left: true },
    { id: 'play', label: 'play', icon: osuIcon('Logo', 32), col: 'rgb(102,68,204)', sample: 'Menu/button-play-select' },
    { id: 'import', label: 'import', icon: fa('fileImport', 30), col: 'rgb(238,170,0)', sample: 'Menu/button-play-select' },
    { id: 'browse', label: 'browse', icon: osuIcon('beatmap', 32), col: 'rgb(165,204,0)', sample: 'Menu/button-default-select' },
    { id: 'exit', label: 'exit', icon: osuIcon('cross-circle', 32), col: 'rgb(238,51,153)', sample: 'UI/button-select' },
  ],
  play: [
    { id: 'back', label: 'back', icon: osuIcon('prev-circle', 32), col: 'rgb(51,58,94)', pad: '0 20px 0 0', sample: 'Menu/back-to-top', left: true },
    { id: 'solo', label: 'solo', icon: osuIcon('player', 32), col: 'rgb(102,68,204)', pad: '0 0 0 20px', sample: 'Menu/button-default-select' },
    { id: 'multi', label: 'multi', icon: osuIcon('online', 32), col: 'rgb(94,63,186)', sample: 'Menu/button-default-select' },
    { id: 'playlists', label: 'playlists', icon: osuIcon('tournament', 32), col: 'rgb(94,63,186)', sample: 'Menu/button-default-select' },
    { id: 'daily', label: 'daily challenge', icon: osuIcon('daily-challenge', 32), col: 'rgb(94,63,186)', sample: 'Menu/button-daily-select' },
  ],
};
const TIPS = [
  'Press Ctrl-O anywhere in the game to access settings!',
  'All settings are dynamic and take effect in real-time. Try changing the skin while watching autoplay!',
  'Get more details, hide or delete a beatmap by right-clicking on its panel at song select!',
  'Try scrolling right in mod select to find a bunch of new fun mods!',
  'Ctrl-Enter at song select will start a beatmap in autoplay mode!',
  '"Lazer" is not an English word. The correct spelling for the bright light is "laser".',
  'Most of the hotkeys in the game are configurable and can be changed to anything you want. Check the bindings panel under input settings!',
  'Try holding your right mouse button near the beatmap carousel to quickly scroll to an absolute position!',
];

const M = { state: 'initial', logo: null, tri: [], triVel: 0.5, vis: new Float32Array(200), visIdx: 0, lastVis: 0, lastBeat: null, spec: new Float32Array(256), amp: 1, beatScale: 1, beatAnimT: -1e9, beatLen: 500, ripples: [] };

function mmb(b, group) {
  const w = 140 + (b.pad ? 20 : 0);
  return `<div class="mmb off" data-mmb="${b.id}" data-group="${group}" style="--w:${w}px;--bw:${w}px;--bw0:${w}px;--col:${b.col};--pad:${b.pad || 0}">
    <div class="mmb-bg"></div>
    <div class="mmb-content"><div><span class="mmb-icon"><span>${b.icon}</span></span><span class="mmb-label">${esc(b.label)}</span></div></div></div>`;
}

function buildMenu() {
  const m = $('#menu');
  const left = [...BUTTONS.top.filter(b => b.left).map(b => mmb(b, 'top')), ...BUTTONS.play.filter(b => b.left).map(b => mmb(b, 'play'))];
  const right = [...BUTTONS.play.filter(b => !b.left).map(b => mmb(b, 'play')), ...BUTTONS.top.filter(b => !b.left).map(b => mmb(b, 'top'))];
  m.innerHTML = `<div class="side-flash l"></div><div class="side-flash r"></div>
    <div class="btn-area"><div class="btn-area-bg"></div><div class="btn-flow">${left.join('')}<div class="logo-facade"></div>${right.join('')}</div></div>
    <div class="osu-logo" id="logo"><div class="hover"><div class="bounce"><div class="amp"><img class="ripple" src="res/Textures/Menu/logo.png" alt=""><div class="beat">
      <div class="vis"><canvas></canvas></div>
      <div class="disc"><canvas></canvas><div class="flash"></div></div>
      <img class="logo-tex" src="res/Textures/Menu/logo.png" alt="" draggable="false">
      <div class="impact"></div></div></div></div></div></div>
    <div class="song-ticker"><div class="t"></div><div class="a"></div></div>
    <div class="menu-tip"></div>
    <div class="version"><b>osu!lazer</b><br>2026.804.2 · web</div>`;
  M.logo = $('#logo');
  const disc = $('.disc', m);
  disc.addEventListener('pointerdown', e => { if (e.button === 0) M.logo.classList.add('pressed'); });
  window.addEventListener('pointerup', () => M.logo.classList.remove('pressed'));
  disc.addEventListener('click', () => onLogo());
  disc.addEventListener('pointerenter', () => { if (M.state !== 'exit') ui('Menu/osu-logo-heartbeat', 0); });
  m.addEventListener('pointerover', e => {
    const b = e.target.closest('.mmb');
    if (!b || b.contains(e.relatedTarget) || b.classList.contains('off')) return;
    hoverButton(b, true);
  });
  m.addEventListener('pointerout', e => { const b = e.target.closest('.mmb'); if (b && !b.contains(e.relatedTarget)) hoverButton(b, false); });
  m.addEventListener('click', e => { const b = e.target.closest('.mmb'); if (b && !b.classList.contains('off')) trigger(b.dataset.mmb); });
  m.addEventListener('pointerdown', e => { const b = e.target.closest('.mmb'); if (b) b.style.setProperty('--hl', 0.1); });
  m.addEventListener('pointerup', e => { const b = e.target.closest('.mmb'); if (b) b.style.setProperty('--hl', 0); });
  music.onChange(meta => showTicker(meta));
  for (let i = 0; i < 26; i++) M.tri.push(newTri(true));
}

function hoverButton(b, on) {
  const def = [...BUTTONS.top, ...BUTTONS.play].find(x => x.id === b.dataset.mmb);
  const w = 140 + (def.pad ? 20 : 0);
  b.style.setProperty('--bw', `${on ? w * 1.5 : w}px`);
  const icon = $('.mmb-icon > span', b);
  if (on) {
    ui('Menu/button-hover', 0.5);
    b.dataset.hover = '1';
  } else {
    delete b.dataset.hover;
    icon.style.transition = 'transform .5s var(--e-Out)';
    icon.style.transform = '';
  }
}

function showTicker(meta) {
  const tk = $('.song-ticker');
  if (!tk || !meta) return;
  $('.t', tk).textContent = meta.titleUnicode || meta.title;
  $('.a', tk).textContent = meta.artistUnicode || meta.artist;
  tk.getAnimations().forEach(a => a.cancel());
  anim(tk, [{ opacity: 0 }, { opacity: 1, offset: .2 }, { opacity: 1, offset: .75 }, { opacity: 0 }], 5200, 'linear');
}

function showTip() {
  const t = $('.menu-tip');
  const tip = TIPS[Math.floor(Math.random() * TIPS.length)];
  t.innerHTML = `<span class="hdr">${fa('lightbulb', 14)} a tip for you:</span> ${esc(tip)}`;
  t.getAnimations().forEach(a => a.cancel());
  anim(t, [{ opacity: 0 }, { opacity: 0, offset: .1 }, { opacity: 1, offset: .25 }, { opacity: 1, offset: .9 }, { opacity: 0 }], 600 + 800 + 1000 + 80 * tip.length + 750, 'linear');
}

/** Lay the flow out so that the logo facade sits at the screen centre (FlowContainerWithOrigin). */
function layoutFlow() {
  const flow = $('.btn-flow');
  const facade = $('.logo-facade');
  // compute target widths (transitions make offsetLeft lag), so do it from the model
  let x = 0, facadeX = 0;
  for (const el of flow.children) {
    if (el === facade) { facadeX = x; x += 190 - 20; continue; }
    if (el.classList.contains('off')) continue;
    x += parseFloat(el.style.getPropertyValue('--w')) - 20;
  }
  flow.style.left = `${view.w / 2 - facadeX - 95}px`;
}

export function setMenuState(s) {
  const prev = M.state;
  M.state = s;
  const area = $('.btn-area');
  for (const b of $$('.mmb')) {
    const g = b.dataset.group;
    const visible = (s === 'top' && g === 'top') || (s === 'play' && g === 'play');
    b.classList.remove('explode');
    if (visible) { b.classList.remove('off'); }
    else if (s === 'play' && g === 'top' && prev === 'top') { b.classList.add('explode'); setTimeout(() => { if (M.state === 'play') { b.classList.add('off'); b.classList.remove('explode'); layoutFlow(); } }, 200); }
    else b.classList.add('off');
  }
  area.classList.toggle('on', s === 'top' || s === 'play');
  layoutFlow();
  const L = M.logo;
  if (s === 'initial' || s === 'exit') {
    setTimeout(() => { showToolbar(false); placeLogo(0.5, 1, 800); }, prev === 'initial' ? 0 : 150);
    if (prev === 'top') ui('Menu/osu-logo-swoosh', 0.6);
  } else if (s === 'top' || s === 'play') {
    if (prev === 'initial') {
      placeLogo(0.5, 0.5, 200, 'In');
      setTimeout(() => { impact(); showToolbar(true); }, 200);
    } else placeLogo(0.5, 0.5, 200, 'OutQuint');
  }
  L.classList.toggle('small', s !== 'initial');
}

function placeLogo(rx, scale, dur, easing = 'OutExpo') {
  const L = M.logo;
  L.style.transition = `transform ${dur}ms var(--e-${easing})`;
  L.style.transform = `translate(${view.w * rx}px, ${view.h * 0.5}px) scale(${scale})`;
}

function impact() {
  const im = $('.impact', M.logo);
  anim(im, [{ opacity: 1, transform: 'scale(1)' }, { opacity: 0, transform: 'scale(1.19)' }], 250, 'In');
}

function onLogo() {
  const fl = $('.disc .flash', M.logo);
  fl.getAnimations().forEach(a => a.cancel());
  anim(fl, [{ opacity: .4 }, { opacity: 0 }], 1500, 'OutExpo');
  if (M.state === 'initial') { ui('Menu/osu-logo-select', 0.8); setMenuState('top'); }
  else if (M.state === 'top') trigger('play');
  else if (M.state === 'play') trigger('solo');
}

function flashButton(id) {
  const b = $(`.mmb[data-mmb="${id}"]`);
  if (!b) return;
  b.style.transition = 'none'; b.style.setProperty('--hl', .9);
  requestAnimationFrame(() => { b.style.transition = ''; b.style.setProperty('--hl', 0); });
}

function trigger(id) {
  const def = [...BUTTONS.top, ...BUTTONS.play].find(x => x.id === id);
  if (def) ui(def.sample, 0.7);
  flashButton(id);
  switch (id) {
    case 'settings': app.toggleSettings(true); break;
    case 'play': setMenuState('play'); break;
    case 'back': setMenuState('top'); break;
    case 'import': app.importDialog(); break;
    case 'solo': enteringMode(() => app.enterSelect()); break;
    case 'browse': case 'multi': case 'playlists': case 'daily':
      app.notify('This needs an osu! account, which isn\'t available in the web version.', 'info'); break;
    case 'exit': app.exitGame(); break;
  }
}

function enteringMode(next) {
  M.state = 'entering';
  for (const b of $$('.mmb')) { b.classList.add('off'); }
  $('.btn-area').classList.remove('on');
  // logo flies off towards the bottom-right like it docks into song select
  const L = M.logo;
  L.style.transition = 'transform 400ms var(--e-InSine), opacity 400ms';
  L.style.transform = `translate(${view.w * 0.5}px, ${view.h * 0.5}px) scale(0.3)`;
  L.style.opacity = '0';
  setTimeout(() => { L.style.opacity = ''; next(); }, 300);
}

export function enterMenu(first = false) {
  app.show('menu');
  app.setBackground(`res/Textures/Menu/menu-background-${1 + Math.floor(Math.random() * 8)}.jpg`, 0);
  if (!music.playing()) loadBundledOsz('triangles.osz').then(files => music.playFromFiles(files, Object.keys(files).find(k => k.endsWith('.osu')), { key: 'intro:triangles', from: 0 }));
  M.logo.style.opacity = '';
  if (first) { placeLogo(0.5, 1, 0); setMenuState('initial'); }
  else { placeLogo(0.5, 1, 0); M.state = 'initial'; setMenuState('top'); ui('UI/screen-back', 0.4); }
  showTip();
  if (music.meta) showTicker(music.meta);
}

export function menuKey(e) {
  if (e.code === 'Escape') {
    if (M.state === 'play') { trigger('back'); return true; }
    if (M.state === 'top') { setMenuState('initial'); ui('Menu/back-to-logo', 0.6); return true; }
    return true;
  }
  if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return false;
  if (M.state === 'initial') { onLogo(); return true; }
  const keys = { top: { KeyP: 'play', KeyM: 'play', KeyO: 'settings', KeyS: 'settings', KeyE: 'import', KeyB: 'browse', KeyQ: 'exit' }, play: { KeyP: 'solo', KeyM: 'multi', KeyL: 'playlists', KeyD: 'daily' } };
  const id = keys[M.state]?.[e.code];
  if (id) { trigger(id); return true; }
  if (e.code === 'Enter' || e.code === 'Space') { onLogo(); return true; }
  return false;
}
export function menuResize() { if (app.screen() === 'menu') { layoutFlow(); const s = M.state === 'initial' ? 1 : 0.5; M.logo.style.transition = 'none'; M.logo.style.transform = `translate(${view.w / 2}px, ${view.h / 2}px) scale(${s})`; } }

// ---------------- per-frame effects (beat, visualiser, triangles, side flashes) ----------------
function newTri(initial) {
  const s = 0.08 + Math.random() * 0.2;
  return { x: Math.random(), y: initial ? Math.random() * 1.3 : 1 + s, s, a: 0.4 + Math.random() * 0.6 };
}

let lastT = performance.now();
function frame(now) {
  const dt = Math.min(100, now - lastT); lastT = now;
  if (app.screen() === 'menu' && M.logo) {
    const b = music.beat();
    const playing = music.playing();
    const amp = music.amplitude();
    // beat events
    if (playing && b.beatIndex !== M.lastBeat && b.beatIndex >= 0) {
      M.lastBeat = b.beatIndex;
      const adj = Math.min(1, 0.4 + amp);
      M.beatLen = b.beatLength;
      const beat = $('.beat', M.logo);
      anim(beat, [{ transform: 'scale(1)' }, { transform: `scale(${1 - 0.02 * adj})`, offset: Math.min(.3, 60 / (60 + b.beatLength * 2)) }, { transform: 'scale(1)' }], 60 + b.beatLength * 2, 'OutQuint');
      const rp = $('.ripple', M.logo);
      anim(rp, [{ transform: 'scale(1)', opacity: 0.15 * adj }, { transform: `scale(${1 + 0.04 * adj})`, opacity: 0 }], b.beatLength, 'OutQuint');
      if (b.kiai) {
        anim($('.disc .flash', M.logo), [{ opacity: 0 }, { opacity: 0.2 * adj, offset: .06 }, { opacity: 0 }], 60 + b.beatLength, 'Out');
        anim($('.vis', M.logo), [{ opacity: .5 }, { opacity: .9 * adj, offset: .06 }, { opacity: .5 }], 60 + b.beatLength, 'Out');
      }
      setTimeout(() => { M.triVel += adj * (b.kiai ? 6 : 3); }, 60);
      if (M.logo.matches(':hover') && M.state !== 'exit') setTimeout(() => ui(b.beatIndex % b.meter === 0 ? 'Menu/osu-logo-downbeat' : 'Menu/osu-logo-heartbeat', 0.5, 1 - 0.05 + Math.random() * 0.1), 60);
      // side flashes (MenuSideFlashes)
      const strength = b.kiai ? Math.max(0, (amp - 0.25 * 0.95) * ((1 - 0.25 * 0.95) / 0.8)) : Math.max(0, (amp - 0.25) * ((1 - 0.25) / 0.55));
      if (b.kiai || b.beatIndex % b.meter === 0) {
        const which = b.kiai ? (b.beatIndex % 2 === 0 ? ['l'] : ['r']) : ['l', 'r'];
        for (const w of which) anim($(`.side-flash.${w}`), [{ opacity: 0 }, { opacity: Math.min(1, strength) * 0.8, offset: Math.min(.3, 65 / b.beatLength) }, { opacity: 0 }], b.beatLength, 'In');
      }
      // button icon bounce on beat while hovered
      for (const btn of $$('.mmb[data-hover]')) {
        const icon = $('.mmb-icon > span', btn);
        const r = btn.dataset.rw === '1'; btn.dataset.rw = r ? '0' : '1';
        const half = b.beatLength / 2;
        icon.style.transition = 'none';
        anim(icon, [{ transform: `translateY(0) scale(1.2, 1.08) rotate(${r ? -8 : 8}deg)` }, { transform: `translateY(-10px) scale(1.2) rotate(0deg)`, offset: .5 }, { transform: `translateY(0) scale(1.2, 1.08) rotate(${r ? 8 : -8}deg)` }], half * 2, 'InOutSine');
      }
    }
    // amplitude scale
    const target = 1 - Math.max(0, amp - 0.4) * 0.04;
    M.amp += (target - M.amp) * (1 - Math.pow(0.9, dt));
    $('.amp', M.logo).style.transform = `scale(${M.amp})`;
    // triangles
    M.triVel += ((playing ? 0.5 * (b.kiai ? 4 : 2) : 0.5) - M.triVel) * (1 - Math.pow(playing ? 0.995 : 0.9, dt));
    drawTriangles(dt);
    // visualiser
    drawVisualiser(now, dt);
  }
  requestAnimationFrame(frame);
}

function drawTriangles(dt) {
  const c = $('.disc canvas', M.logo);
  const r = c.getBoundingClientRect();
  const w = Math.max(1, Math.round(r.width * devicePixelRatio)), h = w;
  if (c.width !== w) { c.width = w; c.height = h; }
  const g = c.getContext('2d');
  g.clearRect(0, 0, w, h);
  const grad = g.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, '#ff66ab'); grad.addColorStop(1, '#b6346f');
  g.strokeStyle = grad;
  g.lineWidth = Math.max(1, 0.009 * w * 1.2);
  g.lineJoin = 'miter';
  for (let i = 0; i < M.tri.length; i++) {
    const t = M.tri[i];
    t.y -= M.triVel * dt * 0.00009 * (0.6 + t.s * 2);
    if (t.y < -t.s) M.tri[i] = newTri(false);
    const s = t.s * w, x = t.x * w, y = t.y * h;
    g.globalAlpha = t.a;
    g.beginPath(); g.moveTo(x, y - s * 0.577); g.lineTo(x - s / 2, y + s * 0.289); g.lineTo(x + s / 2, y + s * 0.289); g.closePath(); g.stroke();
  }
  g.globalAlpha = 1;
}

function drawVisualiser(now, dt) {
  // LogoVisualisation: 200 bars × 5 rounds, updated every 50ms, decaying 0.0024/ms
  const v = M.vis;
  for (let i = 0; i < 200; i++) v[i] = Math.max(0, v[i] - 0.0024 * dt);
  if (now - M.lastVis >= 50) {
    M.lastVis = now;
    music.spectrum(M.spec);
    for (let i = 0; i < 200; i++) {
      const a = M.spec[(i + M.visIdx) % 200] * 0.5 * (music.beat().kiai ? 1 : 0.5) * 2;
      if (a > v[i]) v[i] = a;
    }
    M.visIdx = (M.visIdx + 5) % 200;
  }
  const c = $('.vis canvas', M.logo);
  const r = c.getBoundingClientRect();
  const size = Math.max(1, Math.round(r.width * devicePixelRatio));
  if (c.width !== size) { c.width = size; c.height = size; }
  const g = c.getContext('2d');
  g.clearRect(0, 0, size, size);
  const R = size / 6; // logo disc radius in this canvas (canvas is 3x the disc)
  const cx = size / 2, cy = size / 2;
  g.fillStyle = 'rgba(255,255,255,0.2)';
  const barW = 2 * Math.PI * R / 200;
  for (let j = 0; j < 5; j++)
    for (let i = 0; i < 200; i++) {
      const amp = v[i];
      if (amp < 1 / 600) continue;
      const len = amp * 600 * (R / 240);
      const ang = (i / 200 + j / 5) * 2 * Math.PI;
      g.save(); g.translate(cx + Math.cos(ang) * R, cy + Math.sin(ang) * R); g.rotate(ang);
      g.fillRect(0, -barW / 2, len, barW); g.restore();
    }
}
