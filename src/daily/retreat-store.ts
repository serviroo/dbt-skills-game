import { LOOKS, SENSES, WEATHERS, type Look, type Sense, type Weather } from '../content/retreat';
import { BESIDE } from '../core/stored-names';
import { dropBefore, fromBefore, marked, onClear, setStored, write } from '../core/cleared';
import type { Store } from './store';

export interface KitItem {
  id: string;
  sense: Sense;
  text: string;
  at: number;
  place: number;
}
export interface Loop {
  id: string;
  name: string;
  tempo: number;
  beats: string[];
  notes: number[];
  at: number;
}
export interface PathStep {
  id: string;
  kind: 'skill' | 'spot';
  ref: string;
}
export interface Retreat {
  view: { look: Look; weather: Weather; at: number };
  kit: KitItem[];
  loops: Loop[];
  hung: { ids: string[]; at: number };
  path: { steps: PathStep[]; at: number };
  walk: { step: number; at: number };
  found: string[];
  read: string[];
  gone: Record<string, number>;
}

export const STEPS = 16;
export const BEAT_ROWS = 3;
export const PITCHES = 7;
export const TEMPO = { min: 60, max: 140, start: 92 } as const;
export const LIMITS = { kit: 60, loops: 40, hung: 6, path: 12, text: 120 } as const;

const object = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
const time = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) && x > 0 ? x : 0);
const id = (x: unknown): x is string => typeof x === 'string' && /^[\w.-]{1,64}$/.test(x);
const text = (x: unknown, max: number = LIMITS.text) => (typeof x === 'string' ? x.slice(0, max) : '');
const pick = <T extends string>(all: readonly T[], x: unknown, or: T) => (all.includes(x as T) ? (x as T) : or);
const artId = (x: unknown): x is string => typeof x === 'string' && /^[\w~.-]{1,64}$/.test(x);
const ids = (x: unknown, max: number, ok = id) => (Array.isArray(x) ? [...new Set(x.filter(ok))].slice(0, max) : []);

export const blank = (): Retreat => ({
  view: { look: 'shore', weather: 'clear', at: 0 },
  kit: [],
  loops: [],
  hung: { ids: [], at: 0 },
  path: { steps: [], at: 0 },
  walk: { step: -1, at: 0 },
  found: [],
  read: [],
  gone: {},
});

const bits = (x: unknown) =>
  typeof x === 'string' ? x.replace(/[^01]/g, '').padEnd(STEPS, '0').slice(0, STEPS) : '0'.repeat(STEPS);
const note = (x: unknown) =>
  Number.isInteger(x) && (x as number) >= -1 && (x as number) < PITCHES ? (x as number) : -1;

function cleanLoop(x: unknown): Loop | null {
  if (!object(x) || !id(x.id)) return null;
  const beats = Array.from({ length: BEAT_ROWS }, (_, i) => bits(Array.isArray(x.beats) ? x.beats[i] : ''));
  const notes = Array.from({ length: STEPS }, (_, i) => note(Array.isArray(x.notes) ? x.notes[i] : -1));
  const tempo = typeof x.tempo === 'number' && Number.isFinite(x.tempo) ? Math.round(x.tempo) : TEMPO.start;
  const bpm = Math.max(TEMPO.min, Math.min(TEMPO.max, tempo));
  return { id: x.id, name: text(x.name, 40), tempo: bpm, beats, notes, at: time(x.at) };
}

function cleanKit(x: unknown): KitItem | null {
  if (!object(x) || !id(x.id) || !SENSES.includes(x.sense as Sense) || !text(x.text).trim()) return null;
  const place = typeof x.place === 'number' && Number.isFinite(x.place) ? x.place : 0;
  return { id: x.id, sense: x.sense as Sense, text: text(x.text), at: time(x.at), place };
}

function cleanStep(x: unknown): PathStep | null {
  if (!object(x) || !id(x.id) || (x.kind !== 'skill' && x.kind !== 'spot') || !id(x.ref)) return null;
  return { id: x.id, kind: x.kind, ref: x.ref };
}

const HOLD = 500;
const list = <T>(x: unknown, clean: (y: unknown) => T | null, max: number) =>
  (Array.isArray(x) ? x.slice(0, max).map(clean).filter((y): y is T => y !== null) : []);
const byKey = <T>(xs: [string, T][]) => xs.sort((x, y) => (x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : 0));

export function cleanRetreat(raw: unknown): Retreat {
  const o = object(raw) ? raw : {};
  const b = blank();
  const view = object(o.view) ? o.view : {};
  const hung = object(o.hung) ? o.hung : {};
  const path = object(o.path) ? o.path : {};
  const walk = object(o.walk) ? o.walk : {};
  const gone: [string, number][] = [];
  if (object(o.gone)) for (const [k, v] of Object.entries(o.gone)) if (id(k) && time(v)) gone.push([k, time(v)]);
  const steps = list(path.steps, cleanStep, LIMITS.path);
  const at = Number.isInteger(walk.step) ? (walk.step as number) : -1;
  const step = steps.length ? Math.max(-1, Math.min(steps.length, at)) : -1;
  return {
    view: {
      look: pick(LOOKS, view.look, b.view.look),
      weather: pick(WEATHERS, view.weather, b.view.weather),
      at: time(view.at),
    },
    kit: list(o.kit, cleanKit, HOLD),
    loops: list(o.loops, cleanLoop, HOLD),
    hung: { ids: ids(hung.ids, LIMITS.hung, artId), at: time(hung.at) },
    path: { steps, at: time(path.at) },
    walk: { step, at: time(walk.at) },
    found: ids(o.found, HOLD),
    read: ids(o.read, HOLD),
    gone: Object.fromEntries(byKey(gone)),
  };
}

function byId<T extends { id: string; at: number }>(a: T[], b: T[], gone: Record<string, number>) {
  const out = new Map<string, T>();
  for (const x of [...a, ...b]) {
    const have = out.get(x.id);
    if (!have || x.at > have.at) out.set(x.id, x);
  }
  return byKey([...out.entries()]).map(([, x]) => x).filter((x) => !(gone[x.id] >= x.at));
}
const later = <T extends { at: number }>(a: T, b: T) => (b.at > a.at ? b : a);
const union = (a: string[], b: string[]) => [...new Set([...a, ...b])].sort();
export const walkAt = (r: Retreat) => (r.path.steps.length ? Math.min(r.walk.step, r.path.steps.length) : -1);

export function mergeRetreat(a: Retreat, b: Retreat): Retreat {
  const gone = { ...a.gone };
  for (const [k, v] of Object.entries(b.gone)) gone[k] = Math.max(gone[k] ?? 0, v);
  return {
    view: later(a.view, b.view),
    kit: byId(a.kit, b.kit, gone),
    loops: byId(a.loops, b.loops, gone),
    hung: later(a.hung, b.hung),
    path: later(a.path, b.path),
    walk: later(a.walk, b.walk),
    found: union(a.found, b.found),
    read: union(a.read, b.read),
    gone: Object.fromEntries(byKey(Object.entries(gone))),
  };
}

class RetreatStore {
  readonly key: string;
  data: Retreat;
  locked = false;
  saving = true;
  private fns = new Set<() => void>();
  private last = 0;
  wallFrom = 0;

  constructor(save: string, carried: unknown) {
    this.key = `${save}${BESIDE.retreat}`;
    this.data = this.stored() ?? blank();
    if (object(carried)) {
      const was = JSON.stringify(this.data);
      addFrom(this.data, cleanRetreat(carried));
      if (JSON.stringify(this.data) !== was) this.persist();
    }
    window.addEventListener('storage', (e) => {
      if (e.key !== this.key && e.key !== null) return;
      const s = this.stored();
      if (s) {
        this.data = mergeRetreat(s, this.data);
        if (JSON.stringify(this.data) !== JSON.stringify(s)) this.persist();
      }
      this.tell();
    });
    onClear({
      clear: () => {
        this.data = blank();
        this.tell();
      },
    });
  }

  private tell() {
    this.fns.forEach((f) => f());
  }

  private stored(): Retreat | null {
    let raw: string | null = null;
    try {
      raw = localStorage.getItem(this.key);
      const o: unknown = raw === null ? {} : JSON.parse(raw);
      if (!object(o)) throw new Error('not a retreat');
      this.locked = false;
      if (raw === null) return null;
      if (!fromBefore(o)) return cleanRetreat(o);
      dropBefore(this.key, raw);
      return null;
    } catch {
      this.locked = true;
      return null;
    }
  }

  private persist() {
    if (this.locked) return null;
    const json = JSON.stringify(marked(this.data));
    write(() => {
      const was = this.saving;
      try {
        setStored(this.key, json);
        this.saving = true;
      } catch {
        this.saving = false;
      }
      if (this.saving !== was) this.tell();
    });
    return json;
  }

  now() {
    const r = this.data;
    const kept = [r.view, r.hung, r.path, r.walk, ...r.kit, ...r.loops].map((x) => x.at);
    const stamps = [...kept, ...Object.values(r.gone)];
    this.last = Math.max(Date.now(), this.last + 1, ...stamps.map((x) => x + 1));
    return this.last;
  }

  onChange(fn: () => void) {
    this.fns.add(fn);
    return () => void this.fns.delete(fn);
  }

  sync() {
    const s = this.stored();
    if (s) this.data = mergeRetreat(s, this.data);
    return this.data;
  }

  change(fn: (r: Retreat, at: number) => void) {
    this.sync();
    fn(this.data, this.now());
    const json = this.persist();
    this.tell();
    return json;
  }

  remove<K extends 'kit' | 'loops'>(k: K, rid: string) {
    this.change((r, at) => {
      (r[k] as { id: string }[]) = r[k].filter((x) => x.id !== rid);
      r.gone[rid] = at;
    });
  }

  putBack<K extends 'kit' | 'loops'>(k: K, rec: Retreat[K][number]) {
    this.change((r, at) => {
      delete r.gone[rec.id];
      (r[k] as { id: string; at: number }[]) = [...r[k].filter((x) => x.id !== rec.id), { ...rec, at }];
    });
  }
}

const stores = new Map<string, RetreatStore>();
export function retreatStore(store: Pick<Store, 'key' | 'state'>) {
  let s = stores.get(store.key);
  if (!s) stores.set(store.key, (s = new RetreatStore(store.key, Reflect.get(store.state, 'retreat'))));
  return s;
}

export function exportRetreat(store: Store) {
  const s = retreatStore(store);
  return { retreat: s.sync(), incomplete: s.locked };
}

function addFrom(r: Retreat, file: Retreat) {
  if (JSON.stringify(r) === JSON.stringify(blank())) {
    Object.assign(r, file);
    return 0;
  }
  let left = 0;
  const add = <T extends { id: string; at: number }>(mine: T[], theirs: T[]) => {
    const fresh = theirs.filter((x) => !mine.some((y) => y.id === x.id) && !r.gone[x.id] && !(file.gone[x.id] >= x.at));
    left += Math.max(0, fresh.length - (HOLD - mine.length));
    return byId(mine, fresh.slice(0, Math.max(0, HOLD - mine.length)), {});
  };
  const held = new Set([...r.kit, ...r.loops].map((x) => x.id));
  r.kit = add(r.kit, file.kit);
  r.loops = add(r.loops, file.loops);
  if (!r.view.at) r.view = file.view;
  if (!r.hung.at) r.hung = file.hung;
  if (!r.path.at && !r.walk.at) Object.assign(r, { path: file.path, walk: file.walk });
  r.found = union(r.found, file.found.filter((x) => !r.found.includes(x)).slice(0, Math.max(0, HOLD - r.found.length)));
  r.read = union(r.read, file.read.filter((x) => !r.read.includes(x)).slice(0, Math.max(0, HOLD - r.read.length)));
  for (const [k, v] of Object.entries(file.gone)) if (!held.has(k)) r.gone[k] = Math.max(r.gone[k] ?? 0, v);
  r.gone = Object.fromEntries(byKey(Object.entries(r.gone)));
  return left;
}

export function restoreRetreat(raw: unknown, store: Store) {
  if (!object(raw)) return true;
  const s = retreatStore(store);
  let left = 0;
  const had = s.sync().hung.at;
  const json = s.change((r) => void (left = addFrom(r, cleanRetreat(raw))));
  s.wallFrom = had ? 0 : s.data.hung.at;
  try {
    return !left && json !== null && localStorage.getItem(s.key) === json;
  } catch {
    return false;
  }
}

export function followArt<T extends { placed: Map<string, string> }>(art: T, store: Store) {
  const s = retreatStore(store);
  const r = s.sync();
  const to = (x: string) => art.placed.get(x) ?? x;
  if (r.hung.at && r.hung.at === s.wallFrom && r.hung.ids.some((x) => to(x) !== x)) {
    s.change((x, at) => void (x.hung = { ids: [...new Set(x.hung.ids.map(to))], at }));
  }
  return art;
}
