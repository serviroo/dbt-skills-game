import { family, fromOf, holds, revOf, within, type DrawingMeta, type DrawingRec } from './artstore';
import { storedStroke } from './stored-strokes';
import type { Story } from './storystore';
import { req, type IdbLink } from './idb-link';

export type Placement = Pick<DrawingMeta, 'id' | 'rev' | 'updated'>;
export type Move = { from: string; id: string; rev: string; current: boolean; disk?: string };
type Page = { disk?: DrawingRec; mem?: DrawingRec };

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

  local(id: string, bases?: string[], current = true) {
    for (;;) {
      const moves = this.moved.get(id);
      if (!moves) return id;
      const match = Array.isArray(bases) && bases.slice().reverse()
        .find((rev) => moves.some((m) => m.rev === rev || m.disk === rev));
      const move = moves.find((m) => match ? m.rev === match : current && m.current);
      if (!move) return id;
      id = move.id;
    }
  }

  async moveStories(link: IdbLink, memory: Map<string, Story>, last: Map<string, Story>) {
    const move = (s: Story) => {
      if (!s.drawings) return s;
      const entries = Object.entries(s.drawings);
      if (!entries.some(([, id]) => this.local(id) !== id)) return s;
      return { ...s, drawings: Object.fromEntries(entries.map(([key, id]) => [key, this.local(id)])) };
    };
    const changed: Story[] = [];
    const result = await link.tx(['stories'], 'readwrite', async (t) => {
      const store = t.objectStore('stories');
      for (const s of await req<Story[]>(store.getAll())) {
        const next = move(s);
        if (next === s) continue;
        changed.push(next);
        store.put(next);
      }
    });
    for (const stories of [memory, last]) for (const [id, s] of stories) stories.set(id, move(s));
    if (!result) {
      for (const s of changed) {
        const held = memory.get(s.id);
        if (!held || held.updated <= s.updated) memory.set(s.id, { ...s, updated: s.updated + 1 });
      }
    }
    return result && changed.length > 0;
  }

  move(move: Move) {
    index(this.moved, move.from, move);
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
