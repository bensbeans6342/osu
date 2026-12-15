const KEY = 'cooker.settings.v1';

export const MANIA_DEFAULT_KEYS = {
  1: ['Space'],
  2: ['KeyF', 'KeyJ'],
  3: ['KeyF', 'Space', 'KeyJ'],
  4: ['KeyD', 'KeyF', 'KeyJ', 'KeyK'],
  5: ['KeyD', 'KeyF', 'Space', 'KeyJ', 'KeyK'],
  6: ['KeyS', 'KeyD', 'KeyF', 'KeyJ', 'KeyK', 'KeyL'],
  7: ['KeyS', 'KeyD', 'KeyF', 'Space', 'KeyJ', 'KeyK', 'KeyL'],
  8: ['KeyA', 'KeyS', 'KeyD', 'KeyF', 'KeyJ', 'KeyK', 'KeyL', 'Semicolon'],
  9: ['KeyA', 'KeyS', 'KeyD', 'KeyF', 'Space', 'KeyJ', 'KeyK', 'KeyL', 'Semicolon'],
  10: ['KeyA', 'KeyS', 'KeyD', 'KeyF', 'KeyV', 'KeyN', 'KeyJ', 'KeyK', 'KeyL', 'Semicolon'],
};

const DEFAULTS = {
  masterVolume: 0.8,
  musicVolume: 0.8,
  effectVolume: 0.7,
  offset: 0,              // ms, positive = hit objects later
  bgDim: 0.7,
  cursorSize: 1,
  showCursorTrail: true,
  osuKeys: ['KeyZ', 'KeyX'],
  disableMouseButtons: false,
  maniaKeys: MANIA_DEFAULT_KEYS,
  maniaScrollSpeed: 20,   // lazer-style 1..40
  showFps: false,
  hitLighting: true,
  ruleset: 0,
  skipIntro: false,
  skin: 'argon',
  beatmapSkins: true,
  beatmapColours: true,
  beatmapHitsounds: true,
  bgBlur: 0,
  showHud: true,
};

let state = load();

function load() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) || '{}');
    return { ...DEFAULTS, ...s, maniaKeys: { ...MANIA_DEFAULT_KEYS, ...(s.maniaKeys || {}) } };
  } catch { return { ...DEFAULTS }; }
}

export const settings = new Proxy({}, {
  get: (_, k) => state[k],
  set: (_, k, v) => { state[k] = v; save(); listeners.forEach(f => f(k, v)); return true; },
});

const listeners = new Set();
export function onSettingChange(f) { listeners.add(f); return () => listeners.delete(f); }

function save() { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* storage blocked */ } }

export function resetSettings() { state = { ...DEFAULTS }; save(); listeners.forEach(f => f('*')); }

export function keyLabel(code) {
  if (!code) return '—';
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  return ({ Space: 'Space', Semicolon: ';', Comma: ',', Period: '.', Slash: '/', ShiftLeft: 'LShift', ShiftRight: 'RShift',
    BracketLeft: '[', BracketRight: ']', Quote: "'", Backslash: '\\', ControlLeft: 'LCtrl', ControlRight: 'RCtrl' })[code] || code;
}
