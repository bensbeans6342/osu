// Beatmap library: .osz import, storage, lookup.
import * as db from './storage.js';
import { parseHeader, MODE } from './beatmap.js';

const SKIP_EXT = /\.(mp4|avi|flv|mkv|wmv|m4v|webm|mov)$/i;

export function norm(name) { return name.replace(/\\/g, '/').toLowerCase(); }

export function findFile(files, name) {
  if (!name) return null;
  const n = norm(name);
  if (files[n]) return files[n];
  for (const k of Object.keys(files)) if (norm(k) === n) return files[k];
  // some maps reference files only by base name
  const base = n.split('/').pop();
  for (const k of Object.keys(files)) if (norm(k).split('/').pop() === base) return files[k];
  return null;
}

async function makeThumb(blob) {
  try {
    const bmp = await createImageBitmap(blob);
    const w = 480, h = Math.round(w * bmp.height / bmp.width);
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    c.getContext('2d').drawImage(bmp, 0, 0, w, h);
    bmp.close && bmp.close();
    return await new Promise(r => c.toBlob(r, 'image/jpeg', 0.82));
  } catch { return null; }
}

/** Import an .osz (Blob/File). Returns set metadata. */
export async function importOsz(blob, { builtin = null, fileName = '' } = {}) {
  const zip = await window.JSZip.loadAsync(blob);
  const files = {};
  const entries = Object.values(zip.files).filter(f => !f.dir && !SKIP_EXT.test(f.name));
  await Promise.all(entries.map(async f => {
    const data = await f.async('blob');
    files[norm(f.name)] = data;
  }));
  return importFiles(files, { builtin, fileName });
}

export async function importFiles(files, { builtin = null, fileName = '' } = {}) {
  const diffs = [];
  for (const [name, b] of Object.entries(files)) {
    if (!name.endsWith('.osu')) continue;
    const text = await b.text();
    const bm = parseHeader(text);
    const mode = +bm.general.Mode || 0;
    diffs.push({
      file: name, version: bm.metadata.Version || 'Normal', mode,
      cs: bm.difficulty.CircleSize, ar: bm.difficulty.ApproachRate, od: bm.difficulty.OverallDifficulty, hp: bm.difficulty.HPDrainRate,
      bpm: bm.bpm, length: Math.max(0, bm.lastTime - bm.firstTime), lastTime: bm.lastTime, objectCount: bm.objectCount,
      density: bm.objectCount / Math.max(1, (bm.lastTime - bm.firstTime) / 1000),
      audio: bm.general.AudioFilename, counts: bm.counts, genre: '', language: '', v: 2, preview: +bm.general.PreviewTime, bg: bm.background,
      title: bm.metadata.Title, titleUnicode: bm.metadata.TitleUnicode, artist: bm.metadata.Artist, artistUnicode: bm.metadata.ArtistUnicode,
      creator: bm.metadata.Creator, source: bm.metadata.Source, tags: bm.metadata.Tags,
    });
  }
  if (!diffs.length) throw new Error('No .osu difficulties found in this file.');
  diffs.sort((a, b) => a.mode - b.mode || (a.mode === MODE.MANIA ? a.cs - b.cs : 0) || a.density - b.density);
  const d0 = diffs[0];
  const key = `${d0.artist} - ${d0.title} (${d0.creator})`.toLowerCase();
  const existing = (await listSets()).find(s => s.key === key);
  const id = existing ? existing.id : `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
  let thumb = null;
  const bgBlob = findFile(files, d0.bg) || findFile(files, diffs.find(d => d.bg)?.bg);
  if (bgBlob) thumb = await makeThumb(bgBlob);
  const meta = {
    id, key, builtin, fileName,
    title: d0.title, titleUnicode: d0.titleUnicode, artist: d0.artist, artistUnicode: d0.artistUnicode, creator: d0.creator,
    source: d0.source, tags: d0.tags, diffs, thumb, added: Date.now(),
  };
  await db.put('files', id, files);
  await db.put('sets', id, meta);
  return meta;
}

export async function listSets() {
  const all = await db.all('sets');
  return all.map(e => e[1]).filter(Boolean).sort((a, b) => (a.artist + a.title).localeCompare(b.artist + b.title));
}

export async function loadFiles(id) { return (await db.get('files', id)) || {}; }

export async function deleteSet(id) { await db.del('sets', id); await db.del('files', id); }

/** Import the maps that ship inside the game resources (res/Tracks/*.osz, untouched), once each. */
export async function ensureBuiltins(list, onProgress) {
  const sets = await listSets();
  const have = new Set(sets.map(s => s.builtin).filter(Boolean));
  const removed = new Set(JSON.parse(localStorage.getItem('cooker.removedBuiltins') || '[]'));
  for (const f of list) {
    if (have.has(f) || removed.has(f)) continue;
    onProgress && onProgress(f);
    try {
      const blob = await (await fetch(`res/Tracks/${encodeURIComponent(f)}`)).blob();
      await importOsz(blob, { builtin: f, fileName: f });
    } catch (e) { console.warn('Could not import built-in map', f, e); }
  }
}

export function forgetBuiltin(name) {
  const removed = new Set(JSON.parse(localStorage.getItem('cooker.removedBuiltins') || '[]'));
  removed.add(name);
  localStorage.setItem('cooker.removedBuiltins', JSON.stringify([...removed]));
}

/** Import an .osk skin archive → { name, files } */
export async function readOsk(blob, fallbackName) {
  const zip = await window.JSZip.loadAsync(blob);
  const files = {};
  await Promise.all(Object.values(zip.files).filter(f => !f.dir).map(async f => { files[norm(f.name)] = await f.async('blob'); }));
  let name = fallbackName;
  const iniKey = Object.keys(files).find(k => k.endsWith('skin.ini'));
  if (iniKey) {
    const m = /^\s*Name\s*:\s*(.+)$/mi.exec(await files[iniKey].text());
    if (m) name = m[1].trim();
  }
  return { name, files };
}

/** Re-read difficulty metadata for sets imported by an older build. */
export async function upgradeSets() {
  for (const set of await listSets()) {
    if (set.diffs.every(d => d.v === 2)) continue;
    const files = await loadFiles(set.id);
    if (!Object.keys(files).length) continue;
    await importFiles(files, { builtin: set.builtin, fileName: set.fileName });
  }
}
export async function saveSetMeta(set) { await db.put('sets', set.id, set); }
