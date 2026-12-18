import { useSyncExternalStore } from 'react';
import { SIM_PALETTE, SIM_PALETTE_ORIGINAL } from './simulationWorld';

// Ton's colour-tuning tool (SimColorPanel), dev build only: his picks are written over the
// scene's palette and kept in this browser. Shop staff on the live site never get any of this,
// so everything that reads or applies a pick sits behind import.meta.env.DEV.

// THEME NOTE (Ton 12-18): the colours the scene had before he tuned it, kept to become a second
// theme one day. Nothing reads them and no user can choose them yet. Same keys as `const C`:
//   leaf: ['#37945f', '#2e8654', '#42a06a'], trunk: '#8a6a4a', grass: '#65b779',
//   road: '#7c848b', dash: '#e6e9eb', foot: '#e0dbd0', footLine: '#cdc8bb', kerb: '#aaa69b',
//   lot: '#cfcbc1', lotLine: '#c2bdb2', floor: '#ffffff', floorLine: '#dfe3e5', hqFloor: '#f7f8fa'
// `grass` is also the fallback of --sim-grass in simulation.css: change both together.

/** The palette keys that can be tuned, grouped as the panel shows them. `leaf.0` = C.leaf[0]. */
export const COLOR_GROUPS = [
  { id: 'trees', keys: ['leaf.0', 'leaf.1', 'leaf.2', 'trunk'] },
  { id: 'grass', keys: ['grass'] },
  { id: 'road', keys: ['road', 'dash'] },
  { id: 'footpath', keys: ['foot', 'footLine', 'kerb'] },
  { id: 'lot', keys: ['lot', 'lotLine'] },
  { id: 'indoor', keys: ['floor', 'floorLine', 'hqFloor'] },
] as const;
export type ColorKey = (typeof COLOR_GROUPS)[number]['keys'][number];
export type ColorPicks = Partial<Record<ColorKey, string>>;

const KEYS: ColorKey[] = COLOR_GROUPS.flatMap(g => [...g.keys]);
const STORE = 'nnf.simulation.colors';
const HEX = /^#[0-9a-f]{6}$/;

type Palette = typeof SIM_PALETTE;
type FlatKey = Exclude<ColorKey, `leaf.${number}`>;
const leafIndex = (key: ColorKey) => (key.startsWith('leaf.') ? Number(key.slice(5)) : -1);
const read = (p: Palette, key: ColorKey) => {
  const i = leafIndex(key);
  return i >= 0 ? p.leaf[i] : p[key as FlatKey];
};
const write = (key: ColorKey, hex: string) => {
  const i = leafIndex(key);
  if (i >= 0) SIM_PALETTE.leaf[i] = hex;
  else SIM_PALETTE[key as FlatKey] = hex;
};

export const originalColor = (key: ColorKey) => read(SIM_PALETTE_ORIGINAL, key);

function load(): ColorPicks {
  try {
    const saved = JSON.parse(localStorage.getItem(STORE) ?? '{}') as Record<string, unknown>;
    const out: ColorPicks = {};
    KEYS.forEach(k => {
      const v = saved?.[k];
      if (typeof v === 'string' && HEX.test(v) && v !== originalColor(k)) out[k] = v;
    });
    return out;
  } catch {
    return {};
  }
}

let picks: ColorPicks = import.meta.env.DEV ? load() : {};
function save() {
  try {
    if (Object.keys(picks).length) localStorage.setItem(STORE, JSON.stringify(picks));
    else localStorage.removeItem(STORE);
  } catch {
    /* no storage: the picks last until the page is reloaded */
  }
}
// A pick that has become the default is dropped from the store now: left there, it would come
// back as an old pick over the next set of defaults.
if (import.meta.env.DEV) save();
const apply = () => KEYS.forEach(k => write(k, picks[k] ?? originalColor(k)));
// Before any world is built: a reload opens with the picks already in the palette.
if (import.meta.env.DEV) apply();

const panels = new Set<() => void>();
const scenes = new Set<() => void>();
let frame = 0;

function change(next: ColorPicks) {
  picks = next;
  apply();
  save();
  panels.forEach(f => f());
  // The colour picker fires on every pointer move: the scene is redrawn once a frame at most.
  if (!frame) frame = requestAnimationFrame(() => { frame = 0; scenes.forEach(f => f()); });
}

/** Picking the original colour again is the same as resetting it. */
export function setColor(key: ColorKey, hex: string) {
  const v = hex.toLowerCase();
  if (!HEX.test(v)) return;
  const next = { ...picks };
  if (v === originalColor(key)) delete next[key];
  else next[key] = v;
  change(next);
}
export const resetColor = (key: ColorKey) => setColor(key, originalColor(key));
export const resetAllColors = () => change({});
/** Puts back the picks that "reset all" took away. */
export const restoreColors = (p: ColorPicks) => change(p);

/** The scene redraws itself when a colour changes; returns the unsubscribe. */
export function onColorsChanged(redraw: () => void) {
  scenes.add(redraw);
  return () => { scenes.delete(redraw); };
}

const subscribe = (f: () => void) => { panels.add(f); return () => { panels.delete(f); }; };
export const useColorPicks = () => useSyncExternalStore(subscribe, () => picks);

/** Every tunable key as it would read in `const C`, a changed one with the colour it had. */
export function colorsAsText(p: ColorPicks) {
  const now = (k: ColorKey) => p[k] ?? originalColor(k);
  const leaf = KEYS.filter(k => leafIndex(k) >= 0);
  const list = (f: (k: ColorKey) => string) => `[${leaf.map(k => `'${f(k)}'`).join(', ')}]`;
  const lines = [
    `leaf: ${list(now)},${leaf.some(k => p[k]) ? ` // was ${list(originalColor)}` : ''}`,
    ...KEYS.filter(k => leafIndex(k) < 0).map(k => `${k}: '${now(k)}',${p[k] ? ` // was '${originalColor(k)}'` : ''}`),
  ];
  return ['// Simulation colours: const C in simulationWorld.ts', ...lines].join('\n');
}
