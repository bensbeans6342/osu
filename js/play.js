// PlayerLoader, gameplay lifecycle and the results screen (lazer style).
import { $, $$, esc, sleep, fa, osuIcon, anim, applyScheme, SCHEME, starColour, starTextColour } from './core.js';
import { ui, loadBuffer, playSample, samplePath } from './audio.js';
import { music } from './music.js';
import { settings } from './settings.js';
import * as lib from './library.js';
import * as db from './storage.js';
import { parse, MODE } from './beatmap.js';
import { OsuPlayer } from './play-osu.js';
import { ManiaPlayer } from './play-mania.js';
import { modIcon, modColour, MOD_MULT } from './overlays.js';
import { RULESETS } from './menu.js';

let app;
const P = { player: null, last: null };
export function init(a) {
  app = a;
  applyScheme($('#loader'), SCHEME.Purple);
  applyScheme($('#results'), SCHEME.Aquamarine);
  $('#results').addEventListener('click', e => {
    const a2 = e.target.closest('[data-r]')?.dataset.r;
    if (a2 === 'back') { ui('UI/screen-back', 0.5); app.enterSelect(); }
    if (a2 === 'retry') start(P.last);
  });
  $('#loader').addEventListener('input', e => { const k = e.target.dataset.ls; if (k) { settings[k] = +e.target.value; } });
}
export function resultsKey(e) {
  if (e.code === 'Escape' || e.code === 'Enter') { ui('UI/screen-back', 0.5); app.enterSelect(); return true; }
  if (e.code === 'Backquote') { start(P.last); return true; }
  return false;
}

// ---------------------------------------------------------------- PlayerLoader
export async function start(opts) {
  P.last = opts;
  const { set, diff, mods } = opts;
  app.show('loader');
  const thumb = set.thumb ? URL.createObjectURL(set.thumb) : '';
  const mlist = Object.keys(mods).filter(k => mods[k]);
  $('#loader').innerHTML = `
    <div class="pl-meta">
      <div class="pl-card" style="--img:url('${thumb}')"><div class="pl-spinner"><i></i></div></div>
      <div class="pl-title">${esc(set.titleUnicode || set.title)}</div>
      <div class="pl-artist">${esc(set.artistUnicode || set.artist)}</div>
      <div class="pl-diff"><span class="star-pill" style="--bg:${starColour(diff.stars ?? 0)};--fg:${starTextColour(diff.stars ?? 0)}">${fa('star', 11)}<b>${(diff.stars ?? 0).toFixed(2)}</b></span><span>${esc(diff.version)}</span></div>
      <div class="pl-grid"><span>mapped by</span><b>${esc(set.creator)}</b>${set.source ? `<span>source</span><b>${esc(set.source)}</b>` : ''}</div>
      <div class="pl-mods">${mlist.map(k => modIcon(k, modColour(k), .6)).join('')}</div>
      <div class="pl-status" id="pl-status">loading…</div>
    </div>
    <div class="pl-settings">
      <div class="pl-group"><h4>visual settings</h4>
        <label>background dim<input type="range" min="0" max="1" step="0.01" value="${settings.bgDim}" data-ls="bgDim"></label>
        <label>background blur<input type="range" min="0" max="1" step="0.01" value="${settings.bgBlur}" data-ls="bgBlur"></label></div>
      <div class="pl-group"><h4>audio settings</h4>
        <label>beatmap offset<input type="range" min="-100" max="100" step="1" value="${settings.offset}" data-ls="offset"></label></div>
    </div>`;
  anim($('.pl-meta'), [{ opacity: 0, transform: 'translate(-50%,-50%) scale(.9)' }, { opacity: 1, transform: 'translate(-50%,-50%) scale(1)' }], 500, 'OutQuint');
  const status = $('#pl-status');
  try {
    const files = await lib.loadFiles(set.id);
    const bgBlob = lib.findFile(files, diff.bg);
    app.setBackground(bgBlob ? URL.createObjectURL(bgBlob) : null, 0.5, 4);
    const bm = parse(await files[diff.file].text());
    const Player = diff.mode === MODE.MANIA ? ManiaPlayer : OsuPlayer;
    const m = { ...mods }; if (diff.mode === MODE.MANIA) delete m.HD;
    const p = new Player({
      canvas: $('#game'), bm, files, mods: m,
      onFinish: res => showResults(res, set, diff),
      onQuit: () => { P.player = null; ui('UI/screen-back', 0.5); app.enterSelect(); },
      onRetry: () => { P.player = null; ui('Gameplay/restart', 0.6); start(opts); },
    });
    await p.load(msg => { status.textContent = msg.toLowerCase(); });
    status.textContent = 'get ready!';
    await sleep(900);
    if (app.screen() !== 'loader') { p.destroy(); return; }
    music.stop(300);
    P.player = p;
    app.setBackground(null, 1);
    app.show('game');
    p.start();
  } catch (e) {
    console.error(e);
    app.notify(`Couldn't load the beatmap: ${e.message}`, 'error');
    app.enterSelect();
  }
}

// ---------------------------------------------------------------- results
const RANK_COL = { X: '#de31ae', XH: '#de31ae', S: '#02b5c3', SH: '#02b5c3', A: '#88da20', B: '#e3b130', C: '#ff8e5d', D: '#ff5a5a' };
const RANK_TEXT = { X: 'SS', XH: 'SS', S: 'S', SH: 'S', A: 'A', B: 'B', C: 'C', D: 'D' };

async function showResults(res, set, diff) {
  if (P.player) { P.player.destroy(); P.player = null; }
  const key = `${set.id}|${diff.file}`;
  if (!res.mods.AT) {
    const list = (await db.get('scores', key)) || [];
    list.push({ ...res, date: Date.now() });
    list.sort((a, b) => b.score - a.score);
    await db.put('scores', key, list.slice(0, 50));
  }
  app.show('results');
  const files = await lib.loadFiles(set.id);
  const bgBlob = lib.findFile(files, diff.bg);
  app.setBackground(bgBlob ? URL.createObjectURL(bgBlob) : null, 0.5, 6);
  music.playFromFiles(files, diff.file, { key: `set:${set.id}`, fadeIn: 1000 });
  const c = res.counts;
  const mania = res.ruleset === MODE.MANIA;
  const rows = mania
    ? [['PERFECT', c[320], '#99eeff'], ['GREAT', c[300], '#66ccff'], ['GOOD', c[200], '#b3d944'], ['OK', c[100], '#88b300'], ['MEH', c[50], '#ffcc22'], ['MISS', c[0], '#ed1121']]
    : [['GREAT', c[300], '#66ccff'], ['OK', c[100], '#88b300'], ['MEH', c[50], '#ffcc22'], ['MISS', c[0], '#ed1121']];
  const mlist = Object.keys(res.mods).filter(k => res.mods[k]);
  // accuracy circle: grade segments (D..SS) with 2° spacing, then the accuracy arc
  const segs = [[0, 0.7, 'D'], [0.7, 0.8, 'C'], [0.8, 0.9, 'B'], [0.9, 0.95, 'A'], [0.95, 0.99, 'S'], [0.99, 1, 'X']];
  const R = 100, arc = (a0, a1, r) => {
    const p = a => [R + r * Math.sin(a * 2 * Math.PI), R - r * Math.cos(a * 2 * Math.PI)];
    const [x0, y0] = p(a0), [x1, y1] = p(a1);
    return `M${x0},${y0} A${r},${r} 0 ${a1 - a0 > 0.5 ? 1 : 0} 1 ${x1},${y1}`;
  };
  const gap = 1 / 180;
  $('#results').innerHTML = `
    <div class="rs-panel">
      <div class="rs-top">
        <div class="rs-beatmap"><div class="t">${esc(set.titleUnicode || set.title)}</div><div class="a">${esc(set.artistUnicode || set.artist)}</div>
          <div class="d"><span class="star-pill sm" style="--bg:${starColour(diff.stars ?? 0)};--fg:${starTextColour(diff.stars ?? 0)}">${fa('star', 9)}<b>${(diff.stars ?? 0).toFixed(2)}</b></span> ${esc(diff.version)} <span class="by">mapped by <b>${esc(set.creator)}</b></span></div></div>
        <div class="rs-circle">
          <svg viewBox="0 0 200 200">
            <circle cx="100" cy="100" r="84" fill="none" stroke="rgba(0,0,0,.3)" stroke-width="14"/>
            ${segs.map(([a, b, r]) => `<path d="${arc(a + gap / 2, b - gap / 2, 66)}" fill="none" stroke="${RANK_COL[r]}" stroke-width="6" opacity=".9"/>`).join('')}
            <path class="rs-acc" d="${arc(0, Math.max(0.0001, Math.min(0.9999, res.accuracy)), 84)}" fill="none" stroke="#fff" stroke-width="14" pathLength="1" stroke-dasharray="1" stroke-dashoffset="1"/>
          </svg>
          <div class="rs-rank" style="--rc:${RANK_COL[res.rank]}">${RANK_TEXT[res.rank]}</div>
        </div>
        <div class="rs-score" id="rs-score">0</div>
        <div class="rs-player"><span class="ava"></span><div><b>Guest</b><small>Played on ${new Date().toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })} ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</small></div></div>
      </div>
      <div class="rs-stats">
        <div class="rs-tiles"><div><small>Accuracy</small><b>${(res.accuracy * 100).toFixed(2)}%</b></div><div><small>Max Combo</small><b>${res.maxCombo.toLocaleString()}x</b></div><div><small>Mods</small><b class="mods">${mlist.length ? mlist.map(k => modIcon(k, modColour(k), .45)).join('') : '-'}</b></div></div>
        <div class="rs-judges">${rows.map(([n, v, col]) => `<div><small style="color:${col}">${n}</small><b>${v}</b></div>`).join('')}</div>
        ${res.mods.AT ? '<div class="rs-note">Autoplay scores aren\'t saved.</div>' : ''}
      </div>
    </div>
    <div class="footer"><button class="ft-back" data-r="back">${fa('chevronLeft', 17)}<span>back</span></button>
      <button class="ft-retry" data-r="retry">${fa('redo', 16)}<span>Retry</span></button></div>`;
  anim($('.rs-panel'), [{ transform: 'translate(-50%, 40px)', opacity: 0 }, { transform: 'translate(-50%, 0)', opacity: 1 }], 600, 'OutQuint');
  ui('Results/swoosh-up', 0.5);
  // accuracy arc fill (3000ms OutPow10-ish), score count up, rank reveal at TEXT_APPEAR_DELAY
  const acc = $('.rs-acc');
  setTimeout(() => anim(acc, [{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }], 3000, 'OutQuint'), 650);
  const t0 = performance.now() + 650, el = $('#rs-score');
  let lastTick = 0;
  const step = now => {
    if (app.screen() !== 'results') return;
    const k = Math.max(0, Math.min(1, (now - t0) / 3000));
    const e = 1 - Math.pow(1 - k, 5);
    el.textContent = Math.round(res.score * e).toLocaleString().padStart(7, '0');
    if (k > 0 && k < 1 && now - lastTick > 60) { ui('Results/score-tick', 0.15, 0.8 + e * 0.6); lastTick = now; }
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
  setTimeout(() => {
    if (app.screen() !== 'results') return;
    const rk = $('.rs-rank'); rk.classList.add('on');
    const r = res.rank[0];
    ui(r === 'X' ? 'Results/rank-impact-pass-ss' : r === 'D' ? 'Results/rank-impact-fail-d' : 'Results/rank-impact-pass', 0.7);
    setTimeout(() => app.screen() === 'results' && ui(`Results/applause-${{ X: 's', S: 's', A: 'a', B: 'b', C: 'c', D: 'd' }[r]}`, 0.5), 300);
  }, 650 + 1500 + 200);
}
export const current = () => P.player;
