import { LOOKS, SENSES, WEATHERS, type Look, type Sense, type Weather } from '../content/retreat';
import { BESIDE } from '../core/stored-names';
import { onClear, setStored, write } from '../core/cleared';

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
export const LIMITS = { kit: 60, loops: 40, hung: 6, path: 12, text: 120, gone: 500 } as const;

const object = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
const time = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) && x > 0 ? x : 0);
const id = (x: unknown): x is string => typeof x === 'string' && /^[\w.-]{1,64}$/.test(x);
const text = (x: unknown, max: number = LIMITS.text) => (typeof x === 'string' ? x.slice(0, max) : '');
const pick = <T extends string>(all: readonly T[], x: unknown, or: T) => (all.includes(x as T) ? (x as T) : or);
const ids = (x: unknown, max: number) => (Array.isArray(x) ? [...new Set(x.filter(id))].slice(0, max) : []);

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

const list = <T>(x: unknown, clean: (y: unknown) => T | null, max: number) =>
  (Array.isArray(x) ? x.map(clean).filter((y): y is T => y !== null) : []).slice(0, max);

export function cleanRetreat(raw: unknown): Retreat {
  const o = object(raw) ? raw : {};
  const b = blank();
  const view = object(o.view) ? o.view : {};
  const hung = object(o.hung) ? o.hung : {};
  const path = object(o.path) ? o.path : {};
  const walk = object(o.walk) ? o.walk : {};
  const gone: Record<string, number> = {};
  if (object(o.gone)) for (const [k, v] of Object.entries(o.gone)) if (id(k) && time(v)) gone[k] = time(v);
  const steps = list(path.steps, cleanStep, LIMITS.path);
  const step = Number.isInteger(walk.step) ? Math.max(-1, Math.min(steps.length, walk.step as number)) : -1;
  return {
    view: {
      look: pick(LOOKS, view.look, b.view.look),
      weather: pick(WEATHERS, view.weather, b.view.weather),
      at: time(view.at),
    },
    kit: list(o.kit, cleanKit, LIMITS.kit),
    loops: list(o.loops, cleanLoop, LIMITS.loops),
    hung: { ids: ids(hung.ids, LIMITS.hung), at: time(hung.at) },
    path: { steps, at: time(path.at) },
    walk: { step, at: time(walk.at) },
    found: ids(o.found, 64),
    read: ids(o.read, 64),
    gone,
  };
}

function byId<T extends { id: string; at: number }>(a: T[], b: T[], gone: Record<string, number>) {
  const out = new Map<string, T>();
  for (const x of [...a, ...b]) {
    const have = out.get(x.id);
    if (!have || x.at > have.at) out.set(x.id, x);
  }
  return [...out.values()].filter((x) => !(gone[x.id] >= x.at));
}
const later = <T extends { at: number }>(a: T, b: T) => (b.at > a.at ? b : a);

export function mergeRetreat(a: Retreat, b: Retreat): Retreat {
  const gone = { ...a.gone };
  for (const [k, v] of Object.entries(b.gone)) gone[k] = Math.max(gone[k] ?? 0, v);
  const kept = Object.entries(gone).sort((x, y) => y[1] - x[1]).slice(0, LIMITS.gone);
  return {
    view: later(a.view, b.view),
    kit: byId(a.kit, b.kit, gone).slice(0, LIMITS.kit),
    loops: byId(a.loops, b.loops, gone).slice(0, LIMITS.loops),
    hung: later(a.hung, b.hung),
    path: later(a.path, b.path),
    walk: later(a.walk, b.walk),
    found: [...new Set([...a.found, ...b.found])].slice(0, 64),
    read: [...new Set([...a.read, ...b.read])].slice(0, 64),
    gone: Object.fromEntries(kept),
  };
}

class RetreatStore {
  readonly key: string;
  data: Retreat;
  locked = false;
  saving = true;
  private fns = new Set<() => void>();
  private last = 0;

  constructor(save: string) {
    this.key = `${save}${BESIDE.retreat}`;
    this.data = this.stored() ?? blank();
    window.addEventListener('storage', (e) => {
      if (e.key !== this.key && e.key !== null) return;
      const s = this.stored();
      this.data = s ? mergeRetreat(s, this.data) : this.data;
      this.fns.forEach((f) => f());
    });
    onClear({
      clear: () => {
        this.data = blank();
        this.fns.forEach((f) => f());
      },
    });
  }

  private stored(): Retreat | null {
    let raw: string | null = null;
    try {
      raw = localStorage.getItem(this.key);
      if (raw === null) return null;
      const o: unknown = JSON.parse(raw);
      if (!object(o)) throw new Error('not a retreat');
      this.locked = false;
      return cleanRetreat(o);
    } catch {
      this.locked = raw !== null;
      return null;
    }
  }

  now() {
    this.last = Math.max(Date.now(), this.last + 1);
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
    if (!this.locked) {
      const json = JSON.stringify(this.data);
      write(() => {
        try {
          setStored(this.key, json);
          this.saving = true;
        } catch {
          this.saving = false;
        }
      });
    }
    this.fns.forEach((f) => f());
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
export function retreatStore(save: string) {
  let s = stores.get(save);
  if (!s) stores.set(save, (s = new RetreatStore(save)));
  return s;
}

export function exportRetreat(save: string) {
  const s = retreatStore(save);
  return { retreat: s.sync(), incomplete: s.locked };
}

export function restoreRetreat(raw: unknown, save: string) {
  if (!object(raw)) return true;
  const file = cleanRetreat(raw);
  const s = retreatStore(save);
  s.change((r, at) => {
    const bring = <T extends { id: string; at: number }>(mine: T[], theirs: T[]) => {
      const have = new Set(mine.map((x) => x.id));
      for (const x of theirs) {
        if (have.has(x.id)) continue;
        delete r.gone[x.id];
        mine.push({ ...x, at: Math.max(x.at, at) });
      }
    };
    bring(r.kit, file.kit);
    bring(r.loops, file.loops);
    if (!r.view.at && file.view.at) r.view = { ...file.view, at };
    if (!r.hung.at && file.hung.at) r.hung = { ...file.hung, at };
    if (!r.path.at && file.path.at) r.path = { ...file.path, at };
    r.found = [...new Set([...r.found, ...file.found])];
    r.read = [...new Set([...r.read, ...file.read])];
  });
  return !s.locked && s.saving;
}
