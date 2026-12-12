import {
  family, fromOf, holds, revOf, versionMeta, within, type Draft, type DrawingMeta, type DrawingRec,
} from './artstore';
import { storedStroke } from './stored-strokes';
import type { RetreatStore } from './retreat-store';
import type { ArtMemory } from './art-memory';
import type { StoryStore } from './storystore';
import { req, type IdbLink } from './idb-link';

export type Placement = Pick<DrawingMeta, 'id' | 'rev' | 'updated'>;
export type Move = { from: string; id: string; rev: string; current: boolean };
type Page = { disk?: DrawingRec; mem?: DrawingRec };
export type Destination = {
  scanned?: DrawingMeta;
  fixed: () => boolean;
  temporary: () => string;
  recover?: string;
  drafts: string[];
};

function copyKey(rec: DrawingRec, salt: number) {
  const value = JSON.stringify([salt, versionMeta(rec), rec.strokes.map(storedStroke)]);
  let hash = 14695981039346656037n;
  for (let i = 0; i < value.length; i++) {
    hash = BigInt.asUintN(64, (hash ^ BigInt(value.charCodeAt(i))) * 1099511628211n);
  }
  return `${family(rec.id)}~~${hash.toString(36).padStart(12, '0').slice(-12)}`;
}

export const visitCopy = (id: string) => /~~[a-z0-9]{12}$/.test(id);

function index<T>(map: Map<string, T[]>, key: string, entry: T) {
  const rows = map.get(key);
  if (rows) rows.push(entry);
  else map.set(key, [entry]);
}

export class ArtRestore {
  byId = new Map<string, DrawingRec>();
  placed = new Map<string, Placement>();
  moved = new Map<string, Move[]>();
  private assigned = new Map<string, Map<string, Placement>>();
  private repeated = new Set<string>();
  private edits = new Map<string, Pick<Draft, 'key' | 'bases'>[]>();

  async destinations(link: IdbLink, memory: ArtMemory, stories: StoryStore, disk: Map<string, DrawingMeta>,
    retreat?: RetreatStore) {
    const [pictures, drafts] = await Promise.all([stories.drawingIds(), link.tx(['drafts'], 'readonly',
      (t) => req<Draft[]>(t.objectStore('drafts').getAll()))]);
    const wall = retreat?.sync().hung;
    const pinned = new Set(pictures.ids);
    for (const { editId, key, bases } of [...(drafts?.v ?? []), ...memory.drafts.values()]) {
      if (editId) index(this.edits, editId, { key, bases });
    }
    const refs = [...pinned, ...this.edits.keys(), ...(wall?.ids ?? [])];
    const missing = new Set(refs.filter((id) => visitCopy(id) && !disk.has(id)));
    const families = new Set([...missing].map(family));
    return (rec: DrawingRec, target: string): Destination => {
      const local = this.edits.get(target) ?? [];
      const saved = disk.get(target);
      const split = saved && local.length && local.every((d) => d.bases?.includes(revOf(saved))
        && this.local(target, d.bases.at(-1)) !== target);
      const temporary = () => {
        for (let salt = 0; ; salt++) {
          const id = copyKey(rec, salt);
          if (this.byId.has(id) && !this.placed.has(id)) continue;
          if (!memory.meta.has(id) && !disk.has(id) && !this.assigned.has(id)) return id;
        }
      };
      const fixed = () => {
        if (!drafts || pictures.changed() || retreat?.locked) return true;
        if (pinned.has(target) || (local.length && !split)) return true;
        const hung = retreat?.data.hung;
        if (!hung?.ids.includes(target)) return false;
        const rev = hung.versions?.[target];
        return !rev || rev === revOf(rec);
      };
      const id = families.has(family(rec.id)) ? temporary() : undefined;
      const keys = split ? [...new Set(local.map((d) => d.key))] : [];
      return { scanned: saved, fixed, temporary, recover: id && missing.has(id) ? id : undefined, drafts: keys };
    };
  }

  add(rec: DrawingRec) {
    const had = this.byId.get(rec.id);
    if (had) this.repeated.add(rec.id);
    if (!had || rec.updated > had.updated) this.byId.set(rec.id, rec);
  }

  file(id: string) {
    return this.repeated.has(id) ? undefined : this.placed.get(id);
  }

  illustrations(drawings: Record<string, string>) {
    return Object.fromEntries(Object.entries(drawings).flatMap(([key, id]) => {
      const page = this.file(id);
      return page ? [[key, page.id]] : [];
    }));
  }

  local(id: string, rev?: string) {
    for (;;) {
      const moves = this.moved.get(id);
      if (!moves) return id;
      const move = moves.find((m) => rev === undefined ? m.current : m.rev === rev);
      if (!move) return id;
      id = move.id;
    }
  }

  move(move: Move, memory: ArtMemory) {
    index(this.moved, move.from, move);
    for (const { key } of this.edits.get(move.from) ?? []) {
      const d = memory.drafts.get(key);
      if (d?.editId === move.from && d.bases?.at(-1) === move.rev) memory.drafts.set(key, { ...d, editId: move.id });
    }
    const source = this.assigned.get(move.from);
    const page = source?.get(move.rev);
    if (page) {
      source?.delete(move.rev);
      page.id = move.id;
      this.assigned.set(move.id, new Map([[move.rev, page]]));
    }
  }

  place(rec: DrawingRec, { id, rev, updated }: Placement) {
    const page = { id, rev, updated };
    this.placed.set(rec.id, page);
    const versions = this.assigned.get(id) ?? new Map<string, Placement>();
    versions.set(revOf(page), page);
    this.assigned.set(id, versions);
  }

  families(memory: Iterable<string>) {
    const groups = new Map<string, DrawingRec[]>();
    for (const rec of this.byId.values()) index(groups, family(rec.id), rec);
    const local = new Map<string, string[]>();
    for (const id of memory) index(local, family(id), id);
    return Array.from(groups, ([root, records]) => ({ root, records, ids: local.get(root) ?? [] }));
  }

  reserve(records: DrawingRec[], pages: Page[]) {
    const same = new Map<string, DrawingRec[]>();
    const later = new Map<string, DrawingRec[]>();
    for (const { disk, mem } of pages) {
      for (const page of [disk, mem]) {
        if (!page || (page === mem && disk && revOf(disk) === revOf(page))) continue;
        index(same, revOf(page), page);
        for (const rev of fromOf(page.from) ?? []) index(later, rev, page);
      }
    }
    const take = (rec: DrawingRec, candidates: DrawingRec[], own: boolean, restamp = false) => {
      if (this.placed.has(rec.id)) return;
      const by = candidates.find((m) => (!own || m.id === rec.id)
        && !this.assigned.get(m.id)?.has(revOf(m)) && m.strokes.length === rec.strokes.length
        && holds(m, rec, restamp));
      if (by) this.place(rec, by);
    };
    for (const own of [true, false]) {
      for (const rec of records) take(rec, same.get(revOf(rec)) ?? [], own);
    }
    for (const rec of records) {
      if (this.placed.has(rec.id)) continue;
      const descendants = later.get(revOf(rec)) ?? [];
      const restamped = descendants.filter((m) => m.rev === rec.rev);
      take(rec, restamped, false, true);
      if (records.length !== 1 || this.placed.has(rec.id)) continue;
      const matches = same.get(revOf(rec));
      const held = matches?.find((m) => holds(m, rec)) ?? restamped.find((m) => holds(m, rec, true));
      if (held) {
        this.place(rec, held);
        continue;
      }
      if (matches) return matches.find((m) => m.id === rec.id) ?? matches[0];
      const edits = descendants.filter((m) => m.rev !== rec.rev);
      if (edits.length !== 1) continue;
      const [edit] = edits;
      const lost = !within(edit.strokes, rec.strokes)
        && within(edit.strokes, rec.strokes.filter((s) => !storedStroke(s).m));
      if (!lost) this.place(rec, edit);
    }
  }
}
