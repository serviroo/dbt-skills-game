import {
  cleanDraft, family, fromOf, holds, revOf, within, type Draft, type DrawingMeta, type DrawingRec,
} from './artstore';
import { storedStroke } from './stored-strokes';
import type { RetreatStore } from './retreat-store';
import type { ArtMemory } from './art-memory';
import type { StoryStore } from './storystore';
import { history, pictureOf, workOf, type Origin, type Picture } from './art-identity';
import { own } from './story-art';
import { req, type IdbLink } from './idb-link';

export type Placement = Pick<DrawingMeta, 'id' | 'rev' | 'updated'>;
export type Move = { from: string; id: string; rev: string; current: boolean };
type Page = { disk?: DrawingRec; mem?: DrawingRec };
export type Destination = {
  page: DrawingRec;
  scanned?: DrawingMeta;
  fixed: () => boolean;
  recover?: string;
  sibling: () => string;
  drafts: string[];
};

function unique<T>(map: Map<string, T | null>, key: string, value: T) {
  map.set(key, map.has(key) && map.get(key) !== value ? null : value);
}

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
  private localPictures = new Map<string, string>();
  private refs = new Set<string>();
  private previous = new Map<string, string[]>();
  private prints = new Map<string, string>();
  private editsOf = new Map<string, string | null>();
  private recovered = new Map<string, DrawingRec>();
  private requested = new Set<string>();
  private exactOwners = new Set<string>();
  readonly incoming = new Map<string, string | null>();

  constructor(drafts: (Draft | null)[]) {
    for (const d of drafts) {
      if (!d) continue;
      const id = d.editId ?? (typeof d.detachedFrom === 'object' ? d.detachedFrom.id : undefined);
      if (id) unique(this.incoming, workOf(d), id);
    }
  }

  async destinations(link: IdbLink, memory: ArtMemory, stories: StoryStore, disk: Map<string, DrawingMeta>,
    retreat?: RetreatStore) {
    const [pictures, drafts] = await Promise.all([stories.drawingSources(), link.tx(['drafts'], 'readonly',
      (t) => req<Draft[]>(t.objectStore('drafts').getAll()))]);
    const wall = retreat?.sync().hung;
    const pinned = new Set<string>();
    const missing = new Map<string, string[]>();
    const choices = new Map<string, Picture[]>();
    for (const story of pictures.stories) {
      for (const [chapter, id] of Object.entries(story.drawings ?? {})) {
        pinned.add(id);
        const choice = own(story.choices, chapter);
        if (choice?.picture) index(choices, id, choice);
      }
    }
    for (const d of [...(drafts?.v ?? []).map(cleanDraft), ...memory.drafts.values()]) {
      if (!d?.editId) continue;
      const { editId, key, bases } = d;
      index(this.edits, editId, { key, bases });
      if (this.incoming.size && this.incoming.has(workOf(d))) this.requested.add(family(editId));
    }
    const refs = new Set([...pinned, ...this.edits.keys(), ...(wall?.ids ?? [])]);
    this.refs = refs;
    const linked = new Set([...refs].map(family));
    const reserved = new Set([...refs, ...disk.keys(), ...this.byId.keys()]);
    const free = (id: string) => !memory.meta.has(id) && !disk.has(id);
    for (const id of refs) if (free(id)) index(missing, family(id), id);
    const occupied = new Set([...disk.keys(), ...memory.meta.keys()].map(family));
    const destination = (rec: DrawingRec, target: string, recover?: string): Destination => {
      const local = this.edits.get(target) ?? [];
      const saved = disk.get(target);
      const split = saved && local.length && local.every((d) => d.bases?.includes(revOf(saved))
        && this.local(target, d.bases.at(-1)) !== target);
      const sibling = () => memory.copyId(family(rec.id), reserved);
      const fixed = () => {
        if (!drafts || pictures.changed() || retreat?.locked) return true;
        if (pinned.has(target) || (local.length && !split)) return true;
        const hung = retreat?.data.hung;
        if (!hung?.ids.includes(target)) return false;
        const rev = hung.versions?.[target];
        return !rev || rev === revOf(rec);
      };
      const keys = split ? [...new Set(local.map((d) => d.key))] : [];
      const page = target === rec.id ? rec : { ...rec, id: target };
      return { page, scanned: saved, fixed, sibling, recover, drafts: keys };
    };
    return (root: string, records: DrawingRec[]) => {
      if (!linked.has(root)) return (rec: DrawingRec, clash?: DrawingRec) => destination(rec, clash?.id ?? rec.id);
      const plan = new Map<string, Destination>();
      const exact = new Map<string, string | null>();
      const legacy = new Map<string, string | null>();
      const versions = new Map<string, string | null>();
      const later = new Map<string, string | null>();
      for (const rec of records) {
        if (this.repeated.has(rec.id)) continue;
        const picture = this.picture(rec.id)!;
        unique(exact, picture, rec.id);
        unique(versions, revOf(rec), rec.id);
        if (!rec.rev) unique(legacy, picture, rec.id);
        for (const prior of rec.inkHistory ?? []) {
          unique(this.editsOf, prior, rec.id);
          unique(later, prior.split(':')[0], rec.id);
        }
      }
      const related = ({ picture, previous }: Picture) => {
        if (!picture) return;
        if (this.editsOf.has(picture)) return this.editsOf.get(picture);
        for (const prior of previous?.slice().reverse() ?? []) if (exact.has(prior)) return exact.get(prior);
        return legacy.get(picture.slice(picture.indexOf('@')));
      };
      const base = (bases: string[] = []) => {
        for (const index of [versions, later]) {
          for (let i = bases.length - 1; i >= 0; i--) if (index.has(bases[i])) return index.get(bases[i]);
        }
      };
      const targets = new Map<string, string | null>();
      const alternatives = new Map<string, string | null>();
      const vacancies = missing.get(root) ?? [];
      for (const id of vacancies) {
        const evidence = choices.get(id);
        const version = own(wall?.versions, id);
        const edits = this.edits.get(id);
        let source: string | null | undefined;
        let direct = false;
        if (evidence) {
          const matches = new Set(evidence.map((choice) => {
            if (!choice.picture || !exact.has(choice.picture)) return related(choice);
            direct = true;
            return exact.get(choice.picture);
          }));
          if (matches.size !== 1) continue;
          [source] = matches;
        } else if (!pinned.has(id)) {
          const matches = new Set(edits?.map((d) => base(d.bases)));
          if (version) matches.add(base([version]));
          if (matches.size > 1) continue;
          [source] = matches;
          if (source) {
            const rev = revOf(this.byId.get(source)!);
            direct = version === rev || !!edits?.some((d) => d.bases?.includes(rev));
          }
          if (!version && !edits && !occupied.has(root) && records.length === 1 && vacancies.length === 1
            && this.byId.has(id)) source = id;
        }
        if (!source || this.repeated.has(source)) continue;
        unique(direct ? targets : alternatives, source, id);
      }
      for (const source of targets.keys()) this.exactOwners.add(source);
      for (const [source, id] of alternatives) if (!targets.has(source)) targets.set(source, id);
      for (const [source, id] of targets) {
        if (!id) continue;
        const rec = this.byId.get(source)!;
        this.recovered.set(id, rec);
        plan.set(source, destination(rec, id, id));
      }
      return (rec: DrawingRec, conflict?: DrawingRec) => {
        const slot = plan.get(rec.id);
        if (slot) return slot;
        if (conflict) return destination(rec, conflict.id);
        if (refs.has(rec.id) && !disk.has(rec.id) && !memory.meta.has(rec.id)) {
          return destination(rec, memory.copyId(root, reserved));
        }
        return destination(rec, rec.id);
      };
    };
  }

  picture(id: string) {
    let picture = this.prints.get(id);
    const rec = this.byId.get(id);
    if (!picture && rec) {
      picture = pictureOf(rec);
      this.prints.set(id, picture);
    }
    return picture;
  }

  continues(local: string, source: string) {
    const picture = this.picture(source);
    return picture && this.previous.get(local)?.includes(picture);
  }

  origin(id: string, file: boolean): Origin {
    if (file) return { id, picture: this.picture(id), previous: this.byId.get(id)?.inkHistory };
    return { id, picture: this.localPictures.get(id), previous: this.previous.get(id) };
  }

  advances(local: string, target: string) {
    const recovered = this.recovered.get(local);
    if (recovered && local !== target && this.file(recovered.id)?.id === target) return true;
    const picture = this.localPictures.get(local);
    if (!picture || local === target) return false;
    const source = this.editsOf.get(picture);
    return !!source && this.file(source)?.id === target;
  }

  recoveredVersion(id: string, rev: string) {
    const rec = this.recovered.get(id);
    return rec && this.file(rec.id)?.id === id && rec.from?.includes(rev) ? revOf(rec) : rev;
  }

  add(rec: DrawingRec) {
    const had = this.byId.get(rec.id);
    if (had) this.repeated.add(rec.id);
    if (!had || rec.updated > had.updated) this.byId.set(rec.id, rec);
  }

  file(id: string) {
    return this.repeated.has(id) ? undefined : this.placed.get(id);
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
    for (const root of this.requested) if (!groups.has(root)) groups.set(root, []);
    const local = new Map<string, string[]>();
    for (const id of memory) index(local, family(id), id);
    return Array.from(groups, ([root, records]) => ({ root, records, ids: local.get(root) ?? [] }));
  }

  reserve(records: DrawingRec[], pages: Page[]) {
    const same = new Map<string, DrawingRec[]>();
    const later = new Map<string, DrawingRec[]>();
    for (const { disk, mem } of pages) {
      const current = mem && (!disk || mem.updated > disk.updated) ? mem : disk;
      if (current && this.refs.has(current.id)) {
        this.localPictures.set(current.id, pictureOf(current));
        this.previous.set(current.id, history(current.inkHistory, current.from));
      }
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
      if (records.length !== 1 || this.placed.has(rec.id) || this.exactOwners.has(rec.id)) continue;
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
