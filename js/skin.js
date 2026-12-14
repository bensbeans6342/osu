// Skin texture lookup: user .osk skin first, then the bundled osu! "classic" (legacy) skin.
import * as db from './storage.js';

let defaultNames = new Set();
let user = null;           // { name, files: Map(lowercase -> Blob), ini }
const images = new Map();  // name -> {img, d} | null

export const skinInfo = { name: 'osu! (classic)', comboColours: null, sliderBorder: null, sliderTrack: null };

export async function init() {
  try { defaultNames = new Set(await (await fetch('assets/skin/index.json')).json()); } catch { defaultNames = new Set(); }
  const active = await db.get('skins', '__active');
  if (active) {
    const rec = await db.get('skins', active);
    if (rec) applyUser(active, rec);
  }
}

function applyUser(name, files) {
  const map = new Map();
  for (const [k, v] of Object.entries(files)) map.set(k.toLowerCase().split('/').pop(), v);
  user = { name, files: map };
  skinInfo.name = name;
  skinInfo.comboColours = null; skinInfo.sliderBorder = null; skinInfo.sliderTrack = null;
  const ini = map.get('skin.ini');
  if (ini) ini.text().then(parseIni).catch(() => {});
  images.clear();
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
  await db.put('skins', '__active', name);
  applyUser(name, files);
}

export async function useDefault() {
  await db.put('skins', '__active', '');
  user = null; images.clear();
  Object.assign(skinInfo, { name: 'osu! (classic)', comboColours: null, sliderBorder: null, sliderTrack: null });
}

export async function listUserSkins() {
  return (await db.all('skins')).map(e => e[0]).filter(k => k !== '__active');
}
export async function selectSkin(name) {
  const rec = await db.get('skins', name);
  if (rec) { await db.put('skins', '__active', name); applyUser(name, rec); }
}
export async function deleteSkin(name) {
  await db.del('skins', name);
  if (user && user.name === name) await useDefault();
}

function loadImg(src) {
  return new Promise((res) => {
    const img = new Image();
    img.onload = () => res(img);
    img.onerror = () => res(null);
    img.src = src;
  });
}

async function resolve(name) {
  if (user) {
    for (const [file, d] of [[`${name}@2x.png`, 2], [`${name}.png`, 1], [`${name}@2x.jpg`, 2], [`${name}.jpg`, 1]]) {
      const b = user.files.get(file.toLowerCase());
      if (b) {
        const img = await loadImg(URL.createObjectURL(b));
        if (img && img.naturalWidth > 1) return { img, d };
        if (img) return null; // explicit transparent 1px = hidden element
      }
    }
  }
  if (defaultNames.has(`${name}@2x.png`)) { const img = await loadImg(`assets/skin/${name}@2x.png`); if (img) return { img, d: 2 }; }
  if (defaultNames.has(`${name}.png`)) { const img = await loadImg(`assets/skin/${name}.png`); if (img) return { img, d: 1 }; }
  return null;
}

export async function preload(names) {
  await Promise.all(names.filter(n => !images.has(n)).map(async n => images.set(n, await resolve(n))));
}

/** Returns {img, d} where d is the pixel density (2 for @2x) or null. */
export function tex(name) { return images.get(name) || null; }

/** Load an animation `prefix0..N` (or `prefix` single frame). */
export async function preloadAnim(prefix, max = 60, sep = '') {
  const frames = [];
  for (let i = 0; i < max; i++) {
    const n = `${prefix}${sep}${i}`;
    await preload([n]);
    const t = tex(n);
    if (!t) break;
    frames.push(t);
  }
  if (!frames.length) { await preload([prefix]); const t = tex(prefix); if (t) frames.push(t); }
  images.set(`anim:${prefix}`, frames);
  return frames;
}
export function anim(prefix) { return images.get(`anim:${prefix}`) || []; }

/** Skin-provided hit sound sample blob, if any. */
export function userSample(name) {
  if (!user) return null;
  for (const ext of ['wav', 'ogg', 'mp3']) { const b = user.files.get(`${name}.${ext}`); if (b) return b; }
  return null;
}
export function hasUserSkin() { return !!user; }
