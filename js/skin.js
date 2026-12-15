// Skins: "argon" (lazer default, procedural), "classic" (res/Skins/Legacy, untouched) and imported .osk skins.
// User .osk skins fall back to classic for missing elements, like lazer's LegacySkin.
import * as db from './storage.js';
import { settings } from './settings.js';

let legacyNames = new Set();
let user = null;               // { name, files: Map(lowercase -> Blob) }
const images = new Map();
export const skinInfo = { id: 'argon', name: 'argon (osu!)', comboColours: null, sliderBorder: null, sliderTrack: null };

export function mode() { return skinInfo.id === 'argon' ? 'argon' : 'legacy'; }

export async function init() {
  try {
    const list = await (await fetch('js/res-manifest.json')).json();
    legacyNames = new Set(list.filter(p => p.startsWith('Skins/Legacy/')).map(p => p.slice('Skins/Legacy/'.length)));
  } catch { /* */ }
  await select(settings.skin || 'argon');
}

export async function select(id) {
  images.clear();
  user = null;
  Object.assign(skinInfo, { comboColours: null, sliderBorder: null, sliderTrack: null });
  if (id && id.startsWith('user:')) {
    const name = id.slice(5);
    const rec = await db.get('skins', name);
    if (rec) {
      const map = new Map();
      for (const [k, v] of Object.entries(rec)) map.set(k.toLowerCase().split('/').pop(), v);
      user = { name, files: map };
      Object.assign(skinInfo, { id, name });
      const ini = map.get('skin.ini');
      if (ini) parseIni(await ini.text());
      return;
    }
    id = 'argon';
  }
  if (id === 'classic') Object.assign(skinInfo, { id: 'classic', name: 'osu! "classic" (2013)' });
  else Object.assign(skinInfo, { id: 'argon', name: 'argon (osu!)' });
  settings.skin = skinInfo.id;
}

function parseIni(text) {
  let section = '';
  const combos = [];
  const rgb = s => s.split(',').slice(0, 3).map(n => parseInt(n, 10));
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('//')) continue;
    if (line.startsWith('[')) { section = line.slice(1, line.indexOf(']')); continue; }
    const i = line.indexOf(':'); if (i < 0) continue;
    const k = line.slice(0, i).trim(), v = line.slice(i + 1).split('//')[0].trim();
    if (section === 'Colours') {
      if (/^Combo\d$/.test(k)) combos[+k.slice(5) - 1] = rgb(v);
      if (k === 'SliderBorder') skinInfo.sliderBorder = rgb(v);
      if (k === 'SliderTrackOverride') skinInfo.sliderTrack = rgb(v);
    }
  }
  const c = combos.filter(Boolean);
  if (c.length) skinInfo.comboColours = c;
}

export async function installSkin(name, files) {
  await db.put('skins', name, files);
  await select(`user:${name}`);
  settings.skin = `user:${name}`;
}
export async function listUserSkins() { return (await db.all('skins')).map(e => e[0]).filter(k => k !== '__active'); }
export async function deleteSkin(name) { await db.del('skins', name); if (user && user.name === name) await select('argon'); }

function loadImg(src) {
  return new Promise(res => { const img = new Image(); img.onload = () => res(img); img.onerror = () => res(null); img.src = src; });
}

async function resolve(name) {
  if (user) {
    for (const [file, d] of [[`${name}@2x.png`, 2], [`${name}.png`, 1], [`${name}@2x.jpg`, 2], [`${name}.jpg`, 1]]) {
      const b = user.files.get(file.toLowerCase());
      if (b) {
        const img = await loadImg(URL.createObjectURL(b));
        if (img && img.naturalWidth > 1) return { img, d };
        if (img) return null;
      }
    }
  }
  if (legacyNames.has(`${name}@2x.png`)) { const img = await loadImg(`res/Skins/Legacy/${name}@2x.png`); if (img) return { img, d: 2 }; }
  if (legacyNames.has(`${name}.png`)) { const img = await loadImg(`res/Skins/Legacy/${name}.png`); if (img) return { img, d: 1 }; }
  return null;
}

export async function preload(names) { await Promise.all(names.filter(n => !images.has(n)).map(async n => images.set(n, await resolve(n)))); }
export function tex(name) { return images.get(name) || null; }
export async function preloadAnim(prefix, max = 60) {
  const frames = [];
  for (let i = 0; i < max; i++) { const n = `${prefix}${i}`; await preload([n]); const t = tex(n); if (!t) break; frames.push(t); }
  if (!frames.length) { await preload([prefix]); const t = tex(prefix); if (t) frames.push(t); }
  images.set(`anim:${prefix}`, frames);
  return frames;
}
export function anim(prefix) { return images.get(`anim:${prefix}`) || []; }
export function userSample(name) {
  if (!user) return null;
  for (const ext of ['wav', 'ogg', 'mp3']) { const b = user.files.get(`${name}.${ext}`); if (b) return b; }
  return null;
}
export function hasUserSkin() { return !!user; }
