import { LOOKS, SENSES, WEATHERS, type Look, type Sense, type Weather } from '../content/retreat';
import { BESIDE } from '../core/stored-names';
import { dropBefore, fromBefore, marked, onClear, setStored, write } from '../core/cleared';
import { artId, artStore, family, revOf, type ArtStore, type DrawingMeta, type DrawingRec } from './artstore';
import { reading } from './reading';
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
  hung: { ids: string[]; at: number; versions?: Record<string, string> };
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
const ids = (x: unknown, ok = id) => Array.isArray(x) ? [...new Set(x.filter(ok))] : [];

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

export const orderedKit = (kit: KitItem[], sense: Sense) =>
  kit.filter((k) => k.sense === sense).sort((a, b) => a.place - b.place || a.at - b.at || (a.id < b.id ? -1 : 1));

function restoreItem(kit: KitItem[], item: KitItem, at: number) {
  const rows = [...kit, item];
  const list = orderedKit(rows, item.sense);
  const places = new Map<KitItem, number>();
  let last = -Infinity;
  for (const row of list) {
    const place = row.place > last ? row.place : last + 1;
    if (place === last) {
      list.forEach((k, i) => places.set(k, i + 1));
      break;
    }
    places.set(row, place);
    last = place;
  }
  return rows.map((row) => {
    const place = places.get(row);
    return place !== undefined && (row === item || row.place !== place) ? { ...row, place, at } : row;
  });
}

function cleanStep(x: unknown): PathStep | null {
  if (!object(x) || !id(x.id) || (x.kind !== 'skill' && x.kind !== 'spot') || !id(x.ref)) return null;
  return { id: x.id, kind: x.kind, ref: x.ref };
}

const list = <T>(x: unknown, clean: (y: unknown) => T | null) =>
  (Array.isArray(x) ? x.map(clean).filter((y): y is T => y !== null) : []);
const byKey = <T>(xs: [string, T][]) => xs.sort((x, y) => (x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : 0));

type Wall = Retreat['hung'];

function cleanWall(hung: Record<string, unknown>): Wall {
  const wall: Wall = { ids: ids(hung.ids, artId).slice(0, LIMITS.hung), at: time(hung.at) };
  const versions = hung.versions;
  if (object(versions)) {
    wall.versions = Object.fromEntries(wall.ids.map((id) => [id, text(versions[id], 80)]));
  }
  return wall;
}

function wallDrawing(wall: Wall, id: string, all: DrawingMeta[]) {
  const page = all.find((m) => m.id === id);
  if (!wall.versions) return page;
  const rev = wall.versions[id];
  if (page && revOf(page) === rev) return page;
  const root = family(id);
  const related = all.filter((m) => family(m.id) === root);
  const exact = related.find((m) => revOf(m) === rev);
  if (exact) return exact;
  if (page?.from?.includes(rev)) return page;
  const edits = related.filter((m) => m.from?.includes(rev));
  return edits.length === 1 ? edits[0] : undefined;
}

export function wallDrawings(wall: Wall, all: DrawingMeta[]): DrawingMeta[] {
  const pages = wall.ids.map((id) => wallDrawing(wall, id, all));
  return [...new Set(pages.filter((m) => m !== undefined))];
}

function wallOf(pages: Pick<DrawingMeta, 'id' | 'rev' | 'updated'>[], at: number): Wall {
  const versions = Object.fromEntries(pages.map((m) => [m.id, revOf(m)]));
  return { ids: [...new Set(pages.map((m) => m.id))], at, versions };
}

export function missingSpaces(wall: Wall, all: DrawingMeta[]) {
  const missing = wall.ids.filter((id) => !wallDrawing(wall, id, all));
  if (!missing.length) return;
  if (wall.ids.length < LIMITS.hung && !all.some((m) => missing.includes(m.id))) return;
  return {
    count: missing.length,
    release(r: Retreat, at: number, latest: DrawingMeta[]) {
      const current = r.hung;
      if (current.at !== wall.at || missing.some((id) => !current.ids.includes(id)
        || current.versions?.[id] !== wall.versions?.[id] || wallDrawing(current, id, latest))) return false;
      const ids = current.ids.filter((id) => !missing.includes(id));
      r.hung = cleanWall({ ids, versions: current.versions, at });
    },
  };
}

export function toggleWall(wall: Wall, all: DrawingMeta[], drawing: DrawingMeta, at: number): Wall | null {
  const refs = new Map<string, string>();
  let takeDown = false;
  for (const id of wall.ids) {
    const page = wallDrawing(wall, id, all);
    if (page === drawing) takeDown = true;
    else if (page) refs.set(page.id, revOf(page));
    else if (wall.versions?.[id] && !refs.has(id)) refs.set(id, wall.versions[id]);
  }
  if (!takeDown) {
    if (refs.has(drawing.id) || refs.size >= LIMITS.hung) return null;
    refs.set(drawing.id, revOf(drawing));
  }
  return { ids: [...refs.keys()], versions: Object.fromEntries(refs), at };
}

const LOGICAL_START = 2 ** 52;
const FILE_CLOCK_LIMIT = Number.MAX_SAFE_INTEGER - 2 ** 32;
const dated = (r: Retreat) => [r.view, r.hung, r.path, r.walk, ...r.kit, ...r.loops];

function latest(r: Retreat) {
  const at = dated(r).reduce((t, x) => Math.max(t, x.at), 0);
  return Object.values(r.gone).reduce((t, x) => Math.max(t, x), at);
}

function snapshot(r: Retreat, local = false) {
  let clock = latest(r);
  if (!local && clock > FILE_CLOCK_LIMIT) {
    r = cleanRetreat(r);
    clock = latest(r);
  }
  return clock > LOGICAL_START ? { ...r, clock } : r;
}

function rebaseTimes(r: Retreat, clock: number) {
  const max = latest(r);
  if (max <= LOGICAL_START || (clock === max && Number.isSafeInteger(max))) return;
  const times = dated(r).map((x) => x.at).concat(Object.values(r.gone));
  const high = [...new Set(times.filter((t) => t > LOGICAL_START))].sort((a, b) => a - b);
  const rank = new Map(high.map((t, i) => [t, LOGICAL_START + i + 1]));
  for (const x of dated(r)) x.at = rank.get(x.at) ?? x.at;
  for (const [id, t] of Object.entries(r.gone)) r.gone[id] = rank.get(t) ?? t;
}

export function cleanRetreat(raw: unknown, local = false): Retreat {
  const o = object(raw) ? raw : {};
  const b = blank();
  const view = object(o.view) ? o.view : {};
  const hung = object(o.hung) ? o.hung : {};
  const path = object(o.path) ? o.path : {};
  const walk = object(o.walk) ? o.walk : {};
  const gone: [string, number][] = [];
  if (object(o.gone)) for (const [k, v] of Object.entries(o.gone)) if (id(k) && time(v)) gone.push([k, time(v)]);
  const steps = list(path.steps, cleanStep).slice(0, LIMITS.path);
  const at = Number.isInteger(walk.step) ? (walk.step as number) : -1;
  const step = steps.length ? Math.max(-1, Math.min(steps.length, at)) : -1;
  const r: Retreat = {
    view: {
      look: pick(LOOKS, view.look, b.view.look),
      weather: pick(WEATHERS, view.weather, b.view.weather),
      at: time(view.at),
    },
    kit: list(o.kit, cleanKit),
    loops: list(o.loops, cleanLoop),
    hung: cleanWall(hung),
    path: { steps, at: time(path.at) },
    walk: { step, at: time(walk.at) },
    found: ids(o.found),
    read: ids(o.read),
    gone: Object.fromEntries(byKey(gone)),
  };
  const clock = time(o.clock);
  rebaseTimes(r, local || clock <= FILE_CLOCK_LIMIT ? clock : 0);
  return r;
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

function removals(a: Retreat, b: Retreat, held?: Set<string>) {
  const gone = new Map(Object.entries(a.gone));
  for (const [k, v] of Object.entries(b.gone)) if (!held?.has(k)) gone.set(k, Math.max(gone.get(k) ?? 0, v));
  return Object.fromEntries(byKey([...gone]));
}

export function mergeRetreat(a: Retreat, b: Retreat): Retreat {
  const gone = removals(a, b);
  return {
    view: later(a.view, b.view),
    kit: byId(a.kit, b.kit, gone),
    loops: byId(a.loops, b.loops, gone),
    hung: later(a.hung, b.hung),
    path: later(a.path, b.path),
    walk: later(a.walk, b.walk),
    found: union(a.found, b.found),
    read: union(a.read, b.read),
    gone,
  };
}

export class RetreatStore {
  readonly key: string;
  data: Retreat;
  locked = false;
  saving = true;
  private fns = new Set<() => void>();
  private last = 0;
  private carried: unknown;
  private source?: Store;
  private off?: () => void;

  constructor(save: string) {
    this.key = `${save}${BESIDE.retreat}`;
    this.data = this.stored() ?? blank();
    artStore(save).onRemove((id, before) => {
      if (!before) return;
      this.change((r, at) => {
        const ids = r.hung.ids.filter((slot) => wallDrawing(r.hung, slot, before)?.id !== id);
        if (ids.length === r.hung.ids.length) return false;
        r.hung = cleanWall({ ids, versions: r.hung.versions, at });
      });
    });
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
        this.carried = undefined;
        this.tell();
      },
    });
  }

  adopt(store: Store) {
    if (store !== this.source) {
      this.off?.();
      this.source = store;
      this.off = store.onChange(() => this.adopt(store));
    }
    const carried = 'retreat' in store.state ? store.state.retreat : undefined;
    if (this.carried === carried || !object(carried)) return;
    this.carried = carried;
    const r = this.sync();
    const was = JSON.stringify(r);
    const file = cleanRetreat(carried);
    if (file.hung.ids.length && !file.hung.versions) file.hung = blank().hung;
    addFrom(r, file);
    if (JSON.stringify(r) === was) return;
    this.persist();
    this.tell();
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
      if (!fromBefore(o)) return cleanRetreat(o, true);
      dropBefore(this.key, raw);
      return null;
    } catch {
      this.locked = true;
      return null;
    }
  }

  private persist() {
    if (this.locked) return null;
    const json = JSON.stringify(marked(snapshot(this.data, true)));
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
    this.last = Math.max(Date.now(), this.last + 1, latest(this.data) + 1);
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

  moveLegacy(from: string, id: string) {
    const wall = this.data.hung;
    if (wall.versions || !wall.ids.includes(from)) return;
    this.change((r, at) => {
      if (r.hung.versions || !r.hung.ids.includes(from)) return false;
      r.hung = remap(r.hung, new Map([[from, id]]), at);
    });
  }

  change(fn: (r: Retreat, at: number) => void | false) {
    this.sync();
    if (fn(this.data, this.now()) === false) return null;
    const json = this.persist();
    this.tell();
    return json;
  }

  remove<K extends 'kit' | 'loops'>(k: K, rec: Retreat[K][number], notice: (undo: (() => number) | null) => void) {
    this.change((r, at) => {
      const i = r[k].findIndex((x) => x.id === rec.id && x.at === rec.at);
      if (i < 0) {
        notice(null);
        this.tell();
        return false;
      }
      const [removed] = r[k].splice(i, 1);
      r.gone = { ...r.gone, [rec.id]: at };
      notice(() => this.putBack(k, removed, at));
    });
  }

  private putBack(k: 'kit' | 'loops', rec: KitItem | Loop, stamp: number) {
    let restored = 0;
    this.change((r, at) => {
      if (r.gone[rec.id] !== stamp || r[k].some((x) => x.id === rec.id)) {
        this.tell();
        return false;
      }
      delete r.gone[rec.id];
      if ('sense' in rec) r.kit = restoreItem(r.kit, rec, at);
      else r.loops.push({ ...rec, at });
      restored = at;
    });
    return restored;
  }
}

const stores = new Map<string, RetreatStore>();
export function retreatStore(store: Store) {
  let s = stores.get(store.key);
  if (!s) stores.set(store.key, (s = new RetreatStore(store.key)));
  s.adopt(store);
  return s;
}

export async function exportRetreat(store: Store, art: ArtStore, reserved: string[]) {
  store.sync();
  const s = retreatStore(store);
  const before = s.sync().hung;
  let drawings = await art.exportAll([...reserved, ...before.ids]);
  let r = s.sync();
  const moved = (wall: Wall) => JSON.stringify(wall) !== JSON.stringify(r.hung);
  if (!s.locked && !drawings.incomplete && moved(before)) {
    const wall = r.hung;
    drawings = await art.exportAll([...reserved, ...wall.ids]);
    r = s.sync();
    if (moved(wall)) return { drawings, retreat: snapshot(r), incomplete: true };
  }
  const wall = remap(r.hung, drawings.ids, r.hung.at);
  const hung = drawings.incomplete ? wall : wallOf(wallDrawings(wall, drawings.records), wall.at);
  return { drawings, retreat: snapshot({ ...r, hung }), incomplete: s.locked };
}

function addFrom(r: Retreat, file: Retreat) {
  const held = new Set([...r.kit, ...r.loops].map((x) => x.id));
  const fresh = (x: KitItem | Loop) => !held.has(x.id) && !Object.hasOwn(r.gone, x.id);
  const gone = removals(r, file, held);
  r.kit = byId(r.kit, file.kit.filter(fresh), gone);
  r.loops = byId(r.loops, file.loops.filter(fresh), gone);
  r.gone = gone;
  if (!r.view.at) r.view = file.view;
  if (!r.hung.at) r.hung = file.hung;
  if (!r.path.at && !r.walk.at) Object.assign(r, { path: file.path, walk: file.walk });
  r.found = union(r.found, file.found);
  r.read = union(r.read, file.read);
}

export type ArtImport = Awaited<ReturnType<ArtStore['importAll']>>;

function remap(wall: Wall, map: Map<string, string>, at: number): Wall {
  const to = (id: string) => map.get(id) ?? id;
  const refs = wall.versions;
  const versions = refs && Object.fromEntries(wall.ids.map((id) => [to(id), refs[id]]));
  return { ids: [...new Set(wall.ids.map(to))], at, versions };
}

export async function prepareWallEdit(store: Store, art: ArtStore, { id, bases }: DrawingRec) {
  const s = retreatStore(store);
  const wall = s.sync().hung;
  if (!wall.versions) return;
  let slot = id;
  if (!bases?.includes(wall.versions[id])) {
    const root = family(id);
    if (!wall.ids.some((x) => family(x) === root)) return;
    const read = reading(art);
    const all = await art.list().catch(() => null);
    if (!all || read.failed()) return;
    const match = wall.ids.find((x) => wallDrawing(wall, x, all)?.id === id);
    if (!match) return;
    slot = match;
  }
  const before = wall.versions[slot];
  return (rev: string) => s.change((r, at) => {
    const { ids, versions } = r.hung;
    if (!versions || versions[slot] !== before) return false;
    const next = { ...r.hung, versions: { ...versions, [slot]: rev }, at };
    r.hung = ids.includes(id) ? next : remap(next, new Map([[slot, id]]), at);
  });
}

export function restoreRetreat(raw: unknown, store: Store, art: ArtImport | null) {
  const links = art?.links;
  if (!object(raw) && !links?.moved.size && !links?.wallPages.size) return true;
  const s = retreatStore(store);
  const file = cleanRetreat(raw);
  const json = s.change((r, at) => {
    if (r.hung.at && links) {
      const moves = new Map<string, string>();
      for (const slot of r.hung.ids) {
        const ref = r.hung.versions?.[slot];
        const match = links.wallPages.get(slot);
        const recovered = match && match.version === ref ? match.page : undefined;
        if (recovered && r.hung.versions) {
          const version = revOf(recovered);
          if (version !== ref) r.hung = { ...r.hung, at, versions: { ...r.hung.versions, [slot]: version } };
        }
        const id = recovered ? recovered.id : links.local(slot, ref);
        if (id !== slot) moves.set(slot, id);
      }
      if (moves.size) r.hung = remap(r.hung, moves, at);
    } else if (!r.hung.at && file.hung.ids.length) {
      const pages = links ? wallDrawings(file.hung, [...links.byId.values()]) : [];
      const placed = pages.map((m) => links?.file(m.id)).filter((m) => m !== undefined);
      file.hung = placed.length ? wallOf(placed, file.hung.at) : blank().hung;
    }
    addFrom(r, file);
  });
  try {
    return json !== null && localStorage.getItem(s.key) === json;
  } catch {
    return false;
  }
}
