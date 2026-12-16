import {
  cleanDraft, family, fromOf, holds, revOf, within, type Draft, type DrawingMeta, type DrawingRec,
} from './artstore';
import { storedStroke } from './stored-strokes';
import { cleanRetreat, wallDrawings, type RetreatStore } from './retreat-store';
import type { ArtMemory } from './art-memory';
import type { StoryStore } from './storystore';
import { history, pictureOf, workOf, type Origin, type Picture } from './art-identity';
import { own, pictureChoices, storyHeaders } from './story-art';
import { req, type IdbLink } from './idb-link';

export type Placement = Pick<DrawingMeta, 'id' | 'rev' | 'updated'> & { picture?: string };
export type Move = { from: string; id: string; rev: string; current: boolean };
type Page = { disk?: DrawingRec; mem?: DrawingRec };
type Claim = { id: string; picture?: string; story?: string; bases?: string[]; wall?: string; exact: boolean };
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
  readonly required = new Set<string>();
  private editsOf = new Map<string, string | null>();
  private claims = new Map<string, Claim[]>();
  private chapters = new Map<string, Map<string, string>>();
  private draftPages = new Map<string, Map<string, string>>();
  readonly wallPages = new Map<string, { version: string; page: Placement }>();
  readonly stories = new Set<string>();
  private requested = new Set<string>();
  private selected = new Set<string>();
  readonly headers: ReturnType<typeof storyHeaders>;
  readonly retreat: ReturnType<typeof cleanRetreat>;
  private wallSources: string[] = [];
  readonly incoming = new Map<string, string | null>();

  constructor(drafts: (Draft | null)[], file: Record<string, unknown>) {
    this.headers = storyHeaders(file.stories);
    this.retreat = cleanRetreat(file.retreat);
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
    const { local: choices, selected, pinned } = pictureChoices(pictures.stories, pictures.reading, this,
      pictures.pending);
    this.selected = selected;
    const incoming = this.retreat.hung;
    if (!wall?.at && incoming.ids.length) {
      for (const { id } of wallDrawings(incoming, [...this.byId.values()])) {
        if (this.repeated.has(id)) continue;
        this.wallSources.push(id);
        selected.add(this.picture(id)!);
        if (incoming.versions) this.required.add(id);
      }
    }
    const missing = new Map<string, string[]>();
    for (const d of [...(drafts?.v ?? []).map(cleanDraft), ...memory.drafts.values()]) {
      if (!d?.editId) continue;
      const { editId, key, bases } = d;
      index(this.edits, editId, { key, bases });
      if (this.incoming.size && this.incoming.has(workOf(d))) this.requested.add(family(editId));
    }
    const displayed = new Set<string>();
    if (wall?.ids.length) {
      const here = new Map(disk);
      for (const [id, m] of memory.meta) {
        const saved = here.get(id);
        if (!saved || m.updated > saved.updated) here.set(id, m);
      }
      for (const page of wallDrawings(wall, [...here.values()])) displayed.add(page.id);
    }
    const refs = new Set([...choices.keys(), ...this.edits.keys(), ...(wall?.ids ?? []), ...displayed]);
    this.refs = refs;
    const inUse = new Set([...refs, ...pinned.keys()]);
    const linked = new Set([...inUse].map(family));
    const reserved = new Set([...inUse, ...disk.keys(), ...this.byId.keys()]);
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
        if (displayed.has(target) && selected.has(this.picture(rec.id)!)) return true;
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
        for (const prior of rec.inkHistory ?? []) unique(this.editsOf, prior, rec.id);
        for (const rev of rec.from ?? []) unique(later, rev, rec.id);
      }
      const related = ({ picture, previous }: Picture) => {
        if (!picture) return;
        if (this.editsOf.has(picture)) return this.editsOf.get(picture);
        for (const prior of previous?.slice().reverse() ?? []) if (exact.has(prior)) return exact.get(prior);
        return legacy.get(picture.slice(picture.indexOf('@')));
      };
      const base = (bases: string[] = []) => {
        for (const index of [versions, later]) {
          for (let i = bases.length - 1; i >= 0; i--) {
            if (!bases[i].startsWith('@') && index.has(bases[i])) return index.get(bases[i]);
          }
        }
      };
      const candidates = new Map<string, Claim[]>();
      const slots = new Map<string, number>();
      const vacancies = missing.get(root) ?? [];
      for (const id of vacancies) {
        const claim = (source: string | null | undefined, evidence: Omit<Claim, 'id'>) => {
          slots.set(id, (slots.get(id) ?? 0) + 1);
          if (source && !this.repeated.has(source)) index(candidates, source, { id, ...evidence });
        };
        for (const choice of choices.get(id) ?? []) {
          const { picture, story } = choice;
          const direct = !!picture && exact.has(picture);
          claim(direct ? exact.get(picture) : related(choice), { picture, story, exact: direct });
        }
        const version = own(wall?.versions, id);
        const edits = this.edits.get(id);
        for (const { bases } of edits ?? []) {
          const source = base(bases);
          claim(source, { bases, exact: !!source && !!bases?.includes(revOf(this.byId.get(source)!)) });
        }
        if (version) claim(base([version]), { wall: version, exact: versions.has(version) });
        if (!slots.has(id) && !occupied.has(root) && records.length === 1 && vacancies.length === 1
          && this.byId.has(id)) claim(id, { exact: false });
      }
      for (const [source, claims] of candidates) {
        const direct = claims.filter((c) => c.exact);
        if (direct.some((c) => c.story)) this.required.add(source);
        const shared = claims.some((c) => c.id !== claims[0].id);
        if (!direct.length && (shared || selected.has(this.picture(source)!))) continue;
        const supported = direct.length ? direct : claims;
        this.claims.set(source, supported);
        const counts = new Map<string, number>();
        for (const { id } of supported) counts.set(id, (counts.get(id) ?? 0) + 1);
        const ids = [...counts.keys()].filter((id) => {
          const pending = pinned.get(id);
          return slots.get(id) === counts.get(id)
            && (!pending?.size || (pending.size === 1 && pending.has(this.picture(source)!)));
        });
        const id = ids.includes(source) ? source : ids[0];
        if (!id) continue;
        const rec = this.byId.get(source)!;
        plan.set(source, destination(rec, id, id));
      }
      return (rec: DrawingRec, conflict?: DrawingRec) => {
        const slot = plan.get(rec.id);
        if (slot) return slot;
        if (conflict) return destination(rec, conflict.id);
        if (inUse.has(rec.id) && free(rec.id)) {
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
    const picture = this.localPictures.get(local);
    if (!picture || local === target) return false;
    const source = this.editsOf.get(picture);
    return !!source && this.file(source)?.id === target;
  }

  finish() {
    for (const [source, claims] of this.claims) {
      const page = this.file(source);
      if (!page || revOf(page) !== revOf(this.byId.get(source)!)) continue;
      for (const { id, picture, story, bases, wall, exact } of claims) {
        if (!exact && page.id !== id && this.refs.has(page.id)) continue;
        if (wall) this.wallPages.set(id, { version: wall, page });
        if (page.id === id) continue;
        if (picture && story) {
          this.stories.add(story);
          const targets = this.chapters.get(id) ?? new Map<string, string>();
          targets.set(picture, page.id);
          this.chapters.set(id, targets);
        }
        if (bases) {
          const targets = this.draftPages.get(id) ?? new Map<string, string>();
          targets.set(JSON.stringify(bases), page.id);
          this.draftPages.set(id, targets);
        }
      }
    }
  }

  chapter(id: string, picture?: string) {
    return picture && this.chapters.get(id)?.get(picture);
  }

  get redirectsDrafts() {
    return this.draftPages.size > 0;
  }

  draft(d: Draft) {
    const id = d.editId && this.draftPages.get(d.editId)?.get(JSON.stringify(d.bases));
    return id ? { ...d, editId: id } : d;
  }

  add(rec: DrawingRec) {
    const had = this.byId.get(rec.id);
    if (had) this.repeated.add(rec.id);
    if (!had || rec.updated > had.updated) this.byId.set(rec.id, rec);
  }

  file(id: string) {
    return this.repeated.has(id) ? undefined : this.placed.get(id);
  }

  wall() {
    return this.wallSources.map((id) => this.file(id)).filter((m) => m !== undefined);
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

  place(rec: DrawingRec, target: Placement | DrawingRec) {
    const { id, rev, updated } = target;
    const page: Placement = { id, rev, updated };
    if ('strokes' in target && (target.strokes.length !== rec.strokes.length || revOf(target) !== revOf(rec))) {
      page.picture = pictureOf(target);
    } else if (updated !== rec.updated) {
      page.picture = pictureOf({ ...rec, updated });
    }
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
      if (this.placed.has(rec.id) || this.required.has(rec.id)) continue;
      const descendants = later.get(revOf(rec)) ?? [];
      const restamped = descendants.filter((m) => m.rev === rec.rev);
      take(rec, restamped, false, true);
      if (records.length !== 1 || this.placed.has(rec.id) || this.claims.get(rec.id)?.some((c) => c.exact)) continue;
      const matches = same.get(revOf(rec));
      const independent = (page: DrawingRec) => this.selected.size && this.selected.has(this.picture(rec.id)!)
        && (this.refs.has(page.id) || this.selected.has(pictureOf(page)));
      const held = matches?.find((m) => holds(m, rec)) ?? restamped.find((m) => holds(m, rec, true));
      if (held && !independent(held)) {
        this.place(rec, held);
        continue;
      }
      if (matches) return matches.find((m) => m.id === rec.id) ?? matches[0];
      const edits = descendants.filter((m) => m.rev !== rec.rev);
      if (edits.length !== 1) continue;
      const [edit] = edits;
      if (independent(edit)) continue;
      const lost = !within(edit.strokes, rec.strokes)
        && within(edit.strokes, rec.strokes.filter((s) => !storedStroke(s).m));
      if (!lost) this.place(rec, edit);
    }
  }
}
