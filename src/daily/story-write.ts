import { mergePictures, own, place } from './story-art';
import type { ArtRestore } from './art-restore';
import type { Picture } from './art-identity';
import { req, type IdbLink } from './idb-link';
import { CardRoutes } from './story-card-list';
import { uid } from './store';
import { keptTitle, type Chapter, type Live, type Story, type View } from './storystore';
import { canWrite, cleared, mayWrite, setStored } from '../core/cleared';
import { Drafts, draftRev, encodedLive, sameLive, routeWork, workKey, type Mirror, type Routed } from './story-draft';

export interface StoryRemovalContext {
  mem: Memory;
  versions: StoryVersions;
  local: (id: string) => Story | undefined;
  onDisk: (id: string) => Promise<Chapter | null | undefined>;
  mutate: (id: string, change: (story: Story, stamp: number, saved?: Saved) => Story | null | undefined,
    publish: (durable: boolean) => boolean, plan?: StoryVersions, read?: (v: View) => Promise<void>)
    => Promise<Story | null | undefined>;
  mark: (chapterId: string, removal: Removal, discard: boolean) => boolean;
}

export async function removeStoryChapter(context: StoryRemovalContext, storyId: string, chapterId: string,
  shown?: Chapter) {
  const { mem, versions } = context;
  const moved = shown && versions.address(shown);
  if (moved) {
    chapterId = moved.id;
    shown = moved;
  }
  const pending = mem.chapters.get(chapterId);
  let read = await context.onDisk(chapterId);
  const removal = versions.removal(pending, shown,
    read === undefined ? versions.baseline(shown, pending) : read ?? undefined);
  let index = -1, refused = false, target = chapterId, record = removal;
  let action: Removal | undefined;
  const next = await context.mutate(storyId, (s, _, saved) => {
    const held = removal.chapter && versions.holder(removal.chapter, read, saved);
    if (!saved && pending && !held && read && !versions.removed(pending)) refused = true;
    record = held && held !== removal.chapter ? versions.removal(held, held) : removal;
    target = held ? held.id : '';
    index = s.chapters.indexOf(target);
    if (index < 0 || target === s.notes || s.chapters.length <= 1) {
      if (!saved && held && pending) refused = true;
      return null;
    }
    const choice = own(s.choices, target), drawing = own(s.drawings, target);
    record.choice = versions.choice(held) ?? (held !== pending && (choice || drawing)
      ? { id: drawing ?? null, at: choice?.at ?? 1, picture: choice?.picture } : undefined);
    s.chapters.splice(index, 1);
    return s;
  }, (durable) => {
    const prior = versions.removedAt.get(target);
    const entry = { ...record, index, earlier: versions.held(prior, record, [...mem.chapters.values()]) };
    versions.removedAt.set(target, entry);
    if (durable || context.mark(target, entry, true)) {
      action = entry;
      return true;
    }
    if (prior) versions.removedAt.set(target, prior);
    else versions.removedAt.delete(target);
    refused = true;
    return false;
  }, undefined, async (v) => { read = (await v.versions(chapterId)).stored ?? null; });
  if (refused) return false;
  if (next && action) return { index, chapters: next.chapters, id: target, action };
}

export async function putBackStoryChapter(context: StoryRemovalContext, storyId: string, removal: Removal) {
  const { versions, mem } = context, chapter = removal.chapter;
  if (!chapter || chapter.story !== storyId || !await mayWrite()) return false;
  const id = chapter.id, active = () => versions.removedAt.get(id) === removal;
  if (!active() || removal.restoring) return false;
  removal.restoring = true;
  try {
    const plan = versions.without(id);
    let disk = await context.onDisk(id);
    if (disk) removal.latest = disk;
    const pending = mem.chapters.get(id);
    if (pending && pending !== chapter && pending.story !== storyId) return false;
    const resolve = async (v: View, stored?: Chapter) => {
      if (stored && stored.story !== storyId) return;
      if (pending && pending !== chapter && !plan.removed(pending) || stored && stored.rev !== chapter.rev
        && stored.text !== removal.disk?.text && !plan.continues(chapter, stored)) {
        return plan.copy(chapter, v.taken);
      }
      return stored && (stored.rev === chapter.rev || stored.rev !== removal.disk?.rev
        && stored.text === chapter.text && !plan.continues(chapter, stored)) ? stored : chapter;
    };
    const local = memoryView(mem, context.local);
    let fallback = await resolve(local, disk ?? undefined);
    const restored = await context.mutate(storyId, (s, _, saved) => {
      const row = saved ? saved.get(chapter) : fallback;
      if (!active() || !row || row.id === s.notes || row.story !== storyId) return null;
      const choice = removal.choice;
      if (choice && (own(s.choices, row.id)?.at ?? 0) < choice.at) {
        s = place(s, row.id, choice.id, choice.at, choice.picture) ?? s;
      }
      return plan.place(s, row.id, removal.index);
    }, (durable) => {
      if (!durable) {
        if (!fallback || !context.mark(id, removal, false)) return false;
        versions.reinstated.add(fallback);
        if (fallback !== disk) mem.chapters.set(fallback.id, fallback);
        if (fallback !== chapter && mem.chapters.get(id) === chapter) mem.chapters.delete(id);
      }
      if (active()) versions.drop(id);
      return true;
    }, plan, async (v) => {
      const { stored } = await v.versions(id);
      if (stored?.rev !== disk?.rev || stored?.story !== disk?.story) fallback = await resolve(local, stored);
      disk = stored ?? null;
      if (pending === chapter) return;
      const row = await resolve(v, stored);
      if (row) v.putChapter(row, chapter);
    });
    return !!restored;
  } finally {
    removal.restoring = false;
  }
}

export function memoryView(mem: Memory, story: (id: string) => Story | undefined): View {
  return {
    story: async (id) => story(id),
    versions: async (id) => ({ mem: mem.chapters.get(id) }),
    taken: async (id, except) => !!mem.chapters.get(id) && mem.chapters.get(id) !== except,
    putStory: (s) => void mem.stories.set(s.id, s),
    putChapter: (c) => void mem.chapters.set(c.id, c),
  };
}

export function diskView(t: IDBTransaction, chapters: Map<string, Chapter>, versions: StoryVersions,
  join: (id: string, disk?: Story) => Promise<Story | undefined>): View {
  const ss = t.objectStore('stories'), cs = t.objectStore('chapters');
  return {
    story: async (id) => join(id, await req<Story | undefined>(ss.get(id))),
    versions: async (id) => {
      const disk = await req<Chapter | undefined>(cs.get(id));
      const mem = chapters.get(id);
      return { disk, mem: mem && disk && versions.skipped(mem, disk) ? undefined : mem };
    },
    taken: async (id, except) => {
      const memory = chapters.get(id);
      if (memory && memory !== except) return true;
      if (!except) return (await req<IDBValidKey | undefined>(cs.getKey(id))) !== undefined;
      const disk = await req<Chapter | undefined>(cs.get(id));
      return !!disk && (disk.story !== except.story || disk.rev !== except.rev);
    },
    putStory: (s) => void ss.put(s),
    putChapter: (c) => void cs.put(c),
  };
}

type Choice = Picture & { id: string | null; at: number };
type Origin = {
  titleBase?: string; kept?: boolean; adopted?: boolean;
  bases?: Set<string>; displaced?: string; source?: Chapter; imported?: boolean; unread?: Chapter;
  original?: Chapter; anchor?: string; choice?: Choice; mirror?: Mirror; version?: string; parent?: string;
};
type Memory = { stories: Map<string, Story>; chapters: Map<string, Chapter> };
type Resolution = { current: Chapter; keep?: Chapter; original?: Chapter; anchor?: string; foreign?: boolean };
export type Removal = {
  restoring?: boolean;
  choice?: Choice;
  marked?: Mirror;
  index: number;
  token: string;
  revision?: string;
  disk?: Chapter;
  latest?: Chapter;
  chapter?: Chapter;
  bases?: Set<string>;
  earlier?: Removal;
};
const revision = (row: Chapter) => JSON.stringify([row.story, row.id, row.rev]);

export type Saved = Map<Chapter, Chapter | null>;

export function placeCopies(list: string[], source: string, copies: string[]) {
  const at = list.indexOf(source);
  const missing = [...new Set(copies)].filter((id) => !list.includes(id));
  list.splice(at < 0 ? list.length : at + 1, 0, ...missing);
}

function mergeOrder(base: string[], local: string[], disk: string[]) {
  const prior = new Set(base), here = new Set(local), there = new Set(disk);
  const shared = (id: string) => prior.has(id) && here.has(id) && there.has(id);
  const before = base.filter(shared), after = local.filter(shared);
  const list = disk.filter((id) => !prior.has(id) || here.has(id));
  const placed = after.filter((id, i) => before[i] !== id);
  const moved = new Set(placed);
  let index = 0;
  const order = list.map((id) => moved.has(id) ? placed[index++] : id);
  let previous: string | undefined;
  for (const id of local) {
    if (!there.has(id)) {
      if (prior.has(id)) continue;
      order.splice(previous ? order.indexOf(previous) + 1 : 0, 0, id);
    }
    previous = id;
  }
  return order.length || !disk.length ? order : disk.slice();
}

export class PendingStories extends Map<string, Story> {
  private bases = new WeakMap<Story, Story>();
  private removals = new WeakMap<Story, { disk?: Story; local?: Story }>();

  rememberRemoval(story: Story) {
    const row = { ...story };
    this.removals.set(row, { disk: this.latest.get(row.id), local: this.get(row.id) });
    return row;
  }

  removal(row: Story) {
    const seen = this.removals.get(row);
    return seen && seen.local === this.get(row.id) ? seen : undefined;
  }

  constructor(private latest: Map<string, Story>) { super(); }

  override set(id: string, story: Story, disk?: Story) {
    if (disk) this.latest.set(id, disk);
    const previous = this.get(id);
    const base = disk ?? (previous && previous.chapters === story.chapters && previous.title === story.title
      ? this.bases.get(previous) : this.latest.get(id));
    if (base) this.bases.set(story, base);
    return super.set(id, story);
  }

  join(disk: Story | undefined, local: Story | undefined, versions: StoryVersions, rows?: Map<string, Chapter>) {
    if (!disk || !local) return disk ?? local;
    const base = this.bases.get(local);
    const top = local.updated > disk.updated ? local : disk, low = top === local ? disk : local;
    const title = local.title === base?.title ? disk.title : disk.title === base?.title ? local.title : top.title;
    const prior = base?.chapters.filter((id) => local.chapters.includes(id) || !versions.rewritten(id, rows)) ?? [];
    const chapters = mergeOrder(prior, local.chapters, disk.chapters);
    const joined = { ...top, title, receipts: disk.receipts, edits: disk.edits,
      chapters: chapters.filter((id) => id !== top.notes) };
    mergePictures(joined, low);
    versions.listed.set(joined, new Set(disk.chapters));
    return joined;
  }
}

export class StoryVersions {
  readonly listed = new WeakMap<Story, Set<string>>();
  readonly reinstated = new WeakSet<Chapter>();
  readonly moves = new CardRoutes();
  readonly transfers = new Map<string, Set<string>>();
  private cardOwners = new WeakMap<Chapter, string>();

  cardsFor(row: Chapter, remember = true) {
    let key = this.cardOwners.get(row);
    if (!key) {
      const slot = this.mirror(row);
      key = slot?.work ? workKey(row.story, slot) : `${row.story}:${row.id}:${this.version(row) ?? row.rev}`;
      if (remember) this.cardOwners.set(row, key);
    }
    return key;
  }

  cardMoves(saved: Saved, rows: Map<string, Chapter>, moves: Map<string, string>) {
    for (const [source, target] of saved) {
      const key = this.cardOwners.get(source);
      if (!key || !target || target.story !== source.story || target.kind !== 'page') continue;
      this.cardOwners.set(target, key);
      if (target.id !== key.split(':')[1]) moves.set(key, target.id);
    }
    for (const row of rows.values()) {
      const slot = this.mirror(row);
      if (row.kind !== 'page') continue;
      const key = this.cardOwners.get(row);
      if (key && key.split(':')[1] !== row.id) moves.set(key, row.id);
      if (slot && this.version(row) === draftRev(slot)) routeWork(moves, row.story, slot, row.id);
    }
  }

  associate(id: string, moves: Map<string, string>) {
    if (!moves.size) return;
    const pending = this.transfers.get(id) ?? new Set();
    for (const [from, to] of moves) {
      this.moves.set(from, to, id);
      pending.delete(from);
      pending.add(to);
    }
    this.transfers.set(id, pending);
  }
  readonly removedAt = new Map<string, Removal>();
  without(id: string): StoryVersions {
    const removedAt = new Map(this.removedAt);
    this.drop(id, removedAt);
    return Object.create(this, { removedAt: { value: removedAt } });
  }
  drop(id: string, removedAt = this.removedAt) {
    const earlier = removedAt.get(id)?.earlier;
    return earlier ? removedAt.set(id, earlier) : removedAt.delete(id);
  }
  private origins = new WeakMap<Chapter, Origin>();
  private destinations = new WeakMap<Chapter, Chapter>();
  private copies = new WeakMap<Chapter, Chapter>();
  private observed = new WeakMap<Chapter, Chapter>();
  private projected = new WeakMap<Chapter, Chapter>();
  private visible = new WeakMap<Story, Map<string, Chapter | undefined>>();
  private lastCopy = 0;

  async freeId(id: string, taken: View['taken'], version?: string) {
    if (version) {
      const copy = `${id.split('~')[0].slice(0, 10)}~${version}`;
      if (copy.length <= 40 && !await taken(copy)) return copy;
    }
    const ms = (this.lastCopy = Math.max(Date.now(), this.lastCopy + 1));
    let out = `${id.split('~')[0].slice(0, 26)}~${ms.toString(36)}`;
    while (await taken(out)) out = `${out.slice(0, 35)}${Math.random().toString(36).slice(2, 6)}`;
    return out;
  }

  async replace(v: View, row: Chapter, current: Chapter, stored: Chapter | undefined, unread: boolean) {
    const copy = await this.copy(current, v.taken);
    v.putChapter(copy, current);
    v.putChapter(this.incoming(row, stored, unread, current, copy.id));
    return copy.id;
  }

  show(story: Story, rows: Map<string, Chapter>, seen: Map<string, { disk?: Chapter }>) {
    const visible = new Map<string, Chapter | undefined>();
    for (const [id, { disk }] of seen) {
      visible.set(id, disk);
      this.remember(disk, disk);
    }
    for (const [id, row] of rows) if (!this.removed(row)) {
      visible.set(id, row);
      this.remember(row, seen.get(id)?.disk);
    }
    this.visible.set(story, visible);
  }

  shown(header?: Story) {
    return header && this.visible.get(header);
  }

  project(row: Chapter, target: Chapter, exact: boolean) {
    const title = this.title(row, target);
    if (exact && title === target.title) return target;
    const origin = this.origins.get(row);
    if (row.id === target.id && row.title === title && this.continues(row, target)
      && (!exact || origin?.adopted)) return row;
    const updated = Math.max(row.updated, target.updated + 1);
    const moved = { ...row, id: target.id, kind: target.kind, title, updated };
    this.origins.set(moved, { ...origin, adopted: exact, bases: new Set([target.rev]),
      kept: origin?.kept || row.id !== target.id,
      titleBase: title === target.title ? undefined : target.title });
    return moved;
  }

  rename(row: Chapter, disk?: Chapter) {
    const origin = this.origins.get(row);
    if (!origin?.adopted || !disk || disk.story !== row.story || this.continues(row, disk)) return;
    const title = this.title(row, disk);
    if (title === disk.title) return disk;
    const renamed = { ...disk, title, updated: Math.max(row.updated, disk.updated + 1), rev: uid() };
    this.origins.set(renamed, { adopted: true, titleBase: disk.title, version: this.version(disk),
      bases: new Set([disk.rev]), choice: this.choice(row) });
    return renamed;
  }

  publish(saved: Saved, rows: Map<string, Chapter>, seen: Map<string, { disk?: Chapter }>) {
    for (const [source, row] of saved) {
      if (!row || source === row || source.text !== row.text || rows.get(row.id) !== row) continue;
      if (seen.get(row.id)?.disk === row) this.destinations.set(source, row);
      else this.projected.set(source, row);
    }
    for (const row of rows.values()) {
      this.moves.delete(row.id);
      this.remember(row, seen.get(row.id)?.disk);
    }
  }

  remember(row: Chapter | undefined, disk: Chapter | undefined) {
    if (row && disk) this.observed.set(row, disk);
  }

  baseline(row: Chapter | undefined, fallback?: Chapter) {
    return (row && this.observed.get(row)) ?? (fallback && this.observed.get(fallback));
  }

  removal(pending?: Chapter, shown?: Chapter, disk?: Chapter): Omit<Removal, 'index'> {
    const chapter = pending && shown && (pending.rev === shown.rev || this.continues(pending, shown)) ? pending
      : shown ?? pending ?? disk;
    const base = this.baseline(chapter) ?? this.baseline(shown) ?? disk ?? chapter;
    const bases = new Set(chapter ? this.origins.get(chapter)?.bases : undefined);
    if (base) bases.add(base.rev);
    return { token: chapter?.rev ?? uid(), revision: chapter?.rev, disk: base, chapter, bases };
  }

  mirror(row: Chapter | undefined): Mirror | undefined {
    const origin = row && this.origins.get(row);
    return origin && (origin.mirror ?? this.mirror(origin.source));
  }
  own(row: Chapter, mirror: Mirror) { this.origins.set(row, { ...this.origins.get(row), mirror }); }

  holder(row: Chapter, disk: Chapter | null | undefined, saved?: Saved) {
    if (saved?.has(row)) return saved.get(row) ?? undefined;
    if (disk && disk.story !== row.story) return;
    if (!disk || disk.rev === row.rev || this.continues(row, disk)) return row;
    if (!this.origins.get(row)?.bases && disk.text === row.text) return disk;
  }

  private retires(removal: Removal, text: string, revision?: string, bases?: Set<string>, live?: Live) {
    return removal.chapter?.text === text && (removal.revision === revision || (!!removal.revision
      && (bases?.has(removal.revision) || live?.bases.at(-1) === removal.revision))
      || (!!live && this.represents(removal.chapter, live)));
  }

  held(removal: Removal | undefined, record: Omit<Removal, 'index'>, rows: Chapter[]): Removal | undefined {
    const earlier = removal && this.held(removal.earlier, record, rows);
    if (!removal || removal.revision === record.revision || !rows.some((r) => this.retains(r, removal))) return earlier;
    return removal.earlier === earlier ? removal : { ...removal, earlier };
  }
  private retirement(id: string, text: string, revision?: string, bases?: Set<string>, live?: Live) {
    for (let r = this.removedAt.get(id); r; r = r.earlier) if (this.retires(r, text, revision, bases, live)) return r;
  }
  private represents(row: Chapter | undefined, live: Live): boolean {
    return !!row && (this.matches(row, live) || this.represents(this.origins.get(row)?.source, live));
  }
  private retains(row: Chapter | undefined, r: Removal): boolean {
    return !!row && (row.id === r.chapter?.id && this.retires(r, row.text, row.rev, this.origins.get(row)?.bases)
      || this.retains(this.origins.get(row)?.source, r));
  }

  pendingCopy(row: Chapter) {
    let next = this.projected.get(row);
    while (next && this.projected.has(next)) next = this.projected.get(next);
    return next;
  }

  destination(row: Chapter) {
    return this.destinations.get(this.pendingCopy(row) ?? row);
  }

  address(row: Chapter, saved?: Saved) {
    const current = this.destination(row) ?? this.pendingCopy(row) ?? row;
    return saved?.has(current) ? saved.get(current) : current;
  }

  commit(saved: Saved) {
    for (const [source, row] of saved) {
      if (!row || source.text !== row.text) continue;
      this.destinations.set(source, row);
      if (this.source(row)) this.destinations.set(row, row);
    }
  }

  edit(row: Chapter, previous: Chapter | undefined, bases: Set<string>, id: string, slot?: Mirror,
    opts?: { copy?: Mirror; titleBase?: string; from?: Chapter; work?: string }) {
    const prior = previous && bases.has(previous.rev) ? this.origins.get(previous) : undefined;
    const parent = previous && this.removed(previous) ? undefined : prior?.source && this.removed(prior.source)
      ? { ...prior, source: undefined, mirror: undefined, unread: undefined } : prior;
    const source = id === row.id ? parent?.source : { ...row, id };
    if (source && opts?.copy && row.id !== id) this.origins.set(source, { mirror: opts.copy });
    const owned = slot?.text === row.text ? slot : undefined;
    const key = opts?.work ? `${row.story}:${id}:${opts.work}` : opts?.from && this.cardOwners.get(opts.from);
    if (key) this.cardOwners.set(row, key);
    this.origins.set(row, {
      ...parent, imported: false, adopted: parent?.adopted && previous?.text === row.text,
      version: previous?.text === row.text ? parent?.version : undefined,
      parent: owned?.parent ?? this.parent(opts?.from) ?? parent?.parent,
      bases: new Set([...(parent?.bases ?? []), ...bases]),
      kept: row.id !== id || parent?.kept,
      titleBase: row.id !== id && opts?.titleBase !== undefined ? keptTitle(opts.titleBase)
        : parent?.titleBase ?? opts?.titleBase ?? (parent && previous?.title),
      source, ...(owned && { mirror: owned }),
    });
  }

  title(row: Chapter, target: Chapter, base = this.origins.get(row)?.titleBase, from = row) {
    if (base === undefined || row.title === base) return target.title;
    const original = row.id === target.id || this.origins.get(from)?.kept ? base : keptTitle(base);
    return target.title === original || row.updated > target.updated ? row.title : target.title;
  }

  version(row: Chapter) {
    const mirror = this.mirror(row);
    return mirror && mirror.text === row.text ? draftRev(mirror) : this.origins.get(row)?.version;
  }

  parent(row?: Chapter) {
    return row && (this.version(row) ?? this.origins.get(row)?.parent);
  }

  identify(row: Chapter, version: string) {
    this.origins.set(row, { ...this.origins.get(row), version });
    return row;
  }

  incoming(row: Chapter, disk: Chapter | undefined, unread: boolean, prior?: Chapter, kept?: string) {
    const parent = prior && this.origins.get(prior);
    this.origins.set(row, {
      mirror: this.mirror(row), version: this.version(row), imported: true, displaced: disk?.rev ?? parent?.displaced,
      unread: parent?.unread ?? (unread && !disk && !parent?.displaced ? row : undefined),
      original: parent?.original, anchor: parent?.anchor ?? (parent?.unread ? kept : undefined),
    });
    return row;
  }

  keep(row: Chapter, source: Chapter) {
    const base = this.origins.get(source)?.titleBase;
    this.origins.set(row, { source, kept: true, version: this.version(source),
      titleBase: base === undefined ? undefined : keptTitle(base) });
    this.copies.set(source, row);
    return row;
  }

  source(row: Chapter) {
    const source = this.origins.get(row)?.source;
    return source && !this.removed(source) ? source : undefined;
  }

  imported(row: Chapter) {
    return this.origins.get(row)?.imported;
  }

  choose(row: Chapter, choice: Choice) {
    this.origins.set(row, { ...this.origins.get(row), choice });
  }

  choice(row?: Chapter): Choice | undefined {
    for (let c: Chapter | undefined = row; c && !this.destinations.has(c); c = this.source(c)) {
      const choice = this.origins.get(c)?.choice;
      if (choice) return choice;
    }
  }

  *dependencies(rows: Iterable<Chapter>) {
    for (const row of rows) {
      const choice = this.choice(row);
      if (choice?.id) yield { story: row.story, id: choice.id, choice };
    }
  }

  redirect(rows: Iterable<Chapter>, links: ArtRestore) {
    for (const { id, choice } of this.dependencies(rows)) {
      const target = links.chapter(id, choice.picture);
      if (target) choice.id = target;
    }
  }

  matches(row: Chapter, live: Live & { key?: string }) {
    if (live.story && live.story !== row.story) return false;
    const mirror = this.mirror(row);
    return row.text === live.text && (mirror && live.key
      ? draftRev(mirror) === draftRev({ ...live, key: live.key })
      : row.id === live.chapter && live.bases.at(-1) === row.rev);
  }

  independent(rows: Iterable<Chapter>, live: Mirror, bases: string[]) {
    for (const row of rows) {
      for (let prior: Chapter | undefined = row; prior; prior = this.source(prior)) {
        if (this.matches(prior, live)) return !this.removed(prior) && !bases.includes(prior.rev) ? prior : undefined;
      }
    }
  }

  drafts(story: Story, rows: Iterable<Chapter>, saved?: Saved) {
    const drafts = new Drafts(story);
    for (const row of rows) {
      if (row.story !== story.id) continue;
      const target = saved ? saved.get(row) : row;
      if (target) drafts.track(row, this.version(target), target);
    }
    return drafts;
  }

  displaced(row: Chapter | undefined, disk: Chapter) {
    return !!row && this.origins.get(row)?.displaced === disk.rev;
  }

  continues(row: Chapter, disk: Chapter) {
    return row.story === disk.story && (this.displaced(row, disk) || this.origins.get(row)?.bases?.has(disk.rev));
  }

  async readRemoved(t: IDBTransaction, disk?: Story, local?: Story) {
    if (!disk || !local || !this.removedAt.size) return;
    for (const id of disk.chapters) {
      const removal = this.removedAt.get(id);
      if (removal && !local.chapters.includes(id)) {
        removal.latest = await req<Chapter | undefined>(t.objectStore('chapters').get(id));
      }
    }
  }

  rewritten(id: string, rows?: Map<string, Chapter>) {
    const removal = this.removedAt.get(id);
    const latest = rows ? rows.get(id) : removal?.latest;
    return removal?.disk && latest && removal.disk.story === latest.story && removal.disk.text !== latest.text;
  }

  removed(row: Chapter) {
    const removal = this.retirement(row.id, row.text, row.rev, this.origins.get(row)?.bases);
    return removal && row.story === removal.chapter?.story ? removal : undefined;
  }

  discardToken(live: Live) {
    return this.retirement(live.chapter, live.text, undefined, undefined, live)?.token;
  }

  mark(id: string, removal: Removal, discard: boolean, mine: string, read: (key: string) => Live | null | undefined,
    admit: () => boolean) {
    if (!canWrite()) return false;
    const snapshot = discard ? this.mirror(removal.chapter) : removal.marked;
    if (!discard && !snapshot) return true;
    const key = snapshot?.key ?? mine, current = read(key);
    if (current === undefined) return false;
    const live = current && { ...current, key };
    if (discard) {
      if (!live || live.discarded || !this.represents(removal.chapter, live)) return !snapshot;
    } else if (live) {
      if (!snapshot || !sameLive({ ...live, discarded: undefined }, snapshot)) return false;
    } else if (!admit()) return false;
    if (!removal.chapter || removal.chapter.id !== id) return false;
    const target = discard ? live : snapshot && { ...snapshot, text: removal.chapter.text };
    if (!target) return false;
    try {
      setStored(key, encodedLive(target, discard));
      if (discard) removal.marked = target;
      else this.own(removal.chapter, target);
      return true;
    } catch { return false; }
  }

  removedLive(live: Live) {
    return !!live.discarded || !!this.discardToken(live);
  }

  place(story: Story, id: string, index: number) {
    const chapters = story.chapters.filter((key) => key !== id);
    const at = Number.isFinite(index) ? Math.max(0, Math.min(chapters.length, Math.round(index))) : chapters.length;
    chapters.splice(at, 0, id);
    return chapters.every((key, i) => story.chapters[i] === key) && chapters.length === story.chapters.length
      ? story : { ...story, chapters };
  }

  withPage(story: Story, row: Chapter, previous: Chapter | undefined, stored: boolean) {
    if (row.kind !== 'page' || row.id === story.notes || this.removed(row) || story.chapters.includes(row.id)
      || (previous ? row.text === previous.text : !stored || !row.text)) return story;
    return this.place(story, row.id, this.removedAt.get(row.id)?.index ?? story.chapters.length);
  }

  withLive(story: Story | undefined, row: Chapter | undefined, live: Mirror) {
    if (!story || !row || row.kind !== 'page' || row.id !== live.chapter
      || !live.bases.includes(row.rev)) return story;
    return this.withPage(story, { ...row, text: live.text, updated: live.t }, row, true);
  }

  pendingPage(story: Story, row: Chapter, disk?: Chapter) {
    return disk && disk.story === row.story && this.origins.get(row)?.bases?.has(disk.rev)
      ? this.withPage(story, row, disk, false) : story;
  }

  local(story: Story | undefined, pending: Iterable<Chapter>) {
    if (!story) return;
    for (const row of pending) {
      if (row.story === story.id) story = this.pendingPage(story, row, this.observed.get(row));
    }
    return story;
  }

  skipped(row: Chapter, disk: Chapter) {
    const origin = this.origins.get(row);
    return row.story !== disk.story || this.removed(row)
      || (origin?.imported && origin.unread && row.updated <= disk.updated);
  }

  resolve(row: Chapter, disk?: Chapter): Resolution {
    const origin = this.origins.get(row);
    if (disk && origin?.unread && row.story === disk.story && origin.unread.updated > disk.updated) {
      origin.displaced = disk.rev;
      if (origin.unread.text !== disk.text) origin.original = disk;
      origin.unread = undefined;
    }
    const history = { original: origin?.original, anchor: origin?.anchor };
    if (!disk || row.story === disk.story && row.rev === disk.rev || this.continues(row, disk)) {
      return { current: row, ...history };
    }
    if (this.skipped(row, disk)) return { current: disk, foreign: row.story !== disk.story };
    const current = origin?.bases || origin?.displaced || disk.updated >= row.updated ? disk : row;
    const other = current === row ? disk : row;
    const keep = origin?.bases || other.text !== current.text ? other : undefined;
    return { current, ...history, keep };
  }

  async copy(source: Chapter, taken: View['taken']) {
    let copy = this.copies.get(source);
    if (!copy || await taken(copy.id, copy)) {
      const id = await this.freeId(source.id, taken, this.version(source));
      copy = this.keep({ ...source, id, kind: 'page', title: keptTitle(source.title), rev: uid() }, source);
    }
    return copy;
  }
}

function omitPage(s: Story, id: string, put: (c: Chapter) => void) {
  const next = { ...s, chapters: s.chapters.filter((key) => key !== id) };
  if (s.notes === id) {
    next.notes = uid();
    put({ id: next.notes, story: s.id, kind: 'notes', title: 'Notes', text: '', updated: s.updated, rev: uid() });
  }
  for (const field of ['drawings', 'choices'] as const) {
    if (!next[field]) continue;
    const entries = Object.entries(next[field]).filter(([key]) => key !== id);
    if (entries.length) Object.assign(next, { [field]: Object.fromEntries(entries) });
    else delete next[field];
  }
  return next;
}

export async function keepPage(v: View, page: Chapter, story: Story | undefined, versions: StoryVersions,
  slot?: Mirror) {
  const updated = Math.max(story?.updated ?? 0, page.updated);
  const id = await versions.freeId(page.id, v.taken, slot && draftRev(slot));
  const row: Chapter = { ...page, id, kind: 'page', title: keptTitle(page.title) };
  v.putChapter(row);
  if (story) {
    const chapters = [...story.chapters];
    placeCopies(chapters, page.id, [id]);
    v.putStory({ ...story, chapters, updated, rev: uid() });
  }
  return row;
}

export async function writePages<T>(
  base: View, local: Story | undefined, pending: Chapter[], versions: StoryVersions,
  decide: (v: View, saved: Saved) => Promise<T>, diskStory?: Story,
  stamp?: (updated: number) => number,
) {
  const rows = new Map<string, Chapter>();
  const relocating = new Set<Chapter>();
  const moves = new Map<string, string>();
  const titles = new Map<string, string>();
  const saved: Saved = new Map();
  const seen = new Map<string, Awaited<ReturnType<View['versions']>>>();
  const identities = new Map(local?.edits?.map(([version, id, rev]) => [id, { version, rev }]));
  const read = async (id: string) => {
    const cached = seen.get(id);
    if (cached) return cached;
    const pair = await base.versions(id);
    const edit = identities.get(id);
    if (edit && pair.disk?.rev === edit.rev && pair.disk.story === local?.id) {
      versions.identify(pair.disk, edit.version);
    }
    seen.set(id, pair);
    return pair;
  };
  let next = local;
  const view: View = {
    story: async () => next,
    planned: rows,
    versions: async (id) => {
      const { disk, mem } = await read(id);
      return { stored: disk, disk: rows.get(id) ?? disk, mem: mem && mem.story !== local?.id ? mem : undefined };
    },
    taken: async (id, except) => {
      const row = rows.get(id);
      return (!!row && row !== except) || await base.taken(id, except);
    },
    putChapter: (row, source, prior) => {
      const previous = rows.get(row.id);
      if (previous && previous !== row && (!saved.has(previous) || saved.get(previous) === previous)) {
        saved.set(previous, row);
      }
      rows.set(row.id, row);
      if (prior && prior.id === row.id && prior.story === row.story && prior.text === row.text) {
        titles.set(row.id, titles.get(row.id) ?? prior.rev);
      } else titles.delete(row.id);
      if (source) saved.set(source, row);
    },
    putStory: (s) => { next = s; },
  };
  const drafts = new Drafts(local);
  const listed = local && versions.listed.get(local);
  const retained = new Set<string>();
  for (const row of pending) {
    for (let source = versions.source(row); source; source = versions.source(source)) retained.add(revision(source));
  }
  const keep = async (source: Chapter, anchor?: string) => {
    const copy = await versions.copy(source, view.taken);
    view.putChapter(copy, source);
    if (next) next = insert(next, source.id, copy.id, anchor);
  };
  for (const row of pending) {
    const { disk, mem } = await view.versions(row.id);
    const removal = versions.removed(row);
    const version = versions.version(row);
    const slot = version ? versions.mirror(row) : undefined;
    const { target, exact } = await drafts.resolve(view, row.id, slot, undefined, version, versions.parent(row));
    if (target && (exact ? target.text === row.text : !removal)) {
      if (next && row.id === target.id && listed && !listed.has(row.id) && !versions.reinstated.has(row)
        && versions.source(row)
        && next.chapters.includes(row.id) && next.chapters.length > 1) {
        next = { ...next, chapters: next.chapters.filter((id) => id !== row.id) };
      }
      if (next && target.id !== row.id && !disk && !mem && row.id !== next.notes
        && (versions.source(row) || versions.imported(row))) {
        if (target.id !== next.notes && !removal) relocating.add(row);
        next = relocate(next, row.id, target.id);
      }
      if (removal) saved.set(row, null);
      else {
        const moved = versions.project(row, target, exact);
        view.putChapter(moved, row, exact ? target : undefined);
        if (next) next = versions.withPage(next, moved, target, true);
      }
      continue;
    }
    if (removal) {
      saved.set(row, null);
      continue;
    }
    const renamed = versions.rename(row, disk);
    if (renamed) {
      view.putChapter(renamed, row, disk);
      continue;
    }
    const match = versions.resolve(row, disk);
    if (match.foreign) {
      if (next) next = omitPage(next, row.id, view.putChapter);
      continue;
    }
    if (match.current === row) {
      view.putChapter(row, row, disk && versions.continues(row, disk) && !versions.imported(row) ? disk : undefined);
      if (next) next = versions.pendingPage(next, row, disk);
    } else if (!match.keep) saved.set(row, null);
    if (match.keep) await keep(match.keep);
    if (match.original && !retained.has(revision(match.original))) await keep(match.original, match.anchor);
  }
  const result = await decide(view, saved);
  let header = next;
  for (const row of rows.values()) {
    const source = !versions.removed(row) && versions.source(row);
    if (source) saved.set(source, row);
  }
  for (const [row, destination] of saved) {
    let final = destination;
    while (final && rows.get(final.id) !== final && saved.has(final) && saved.get(final) !== final) {
      final = saved.get(final) ?? null;
    }
    if (final && rows.has(final.id) && rows.get(final.id) !== final) final = null;
    saved.set(row, final);
    if (!final || versions.removed(row)) continue;
    if (relocating.has(row) && !rows.has(row.id) && final.kind === 'page') moves.set(row.id, final.id);
    const choice = versions.choice(row);
    if (!choice || !next || (own(next.choices, final.id)?.at ?? 0) >= choice.at) continue;
    next = place(next, final.id, choice.id, choice.at, choice.picture) ?? next;
    if (header && final === seen.get(final.id)?.disk) {
      header = place(header, final.id, choice.id, choice.at, choice.picture) ?? header;
    }
  }
  if (stamp && diskStory && next && next.rev === diskStory.rev && (next.notes !== diskStory.notes
    || next.chapters.length !== diskStory.chapters.length
    || next.chapters.some((id, i) => diskStory.chapters[i] !== id))) {
    next = { ...next, rev: uid(), updated: stamp(next.updated) };
  }
  versions.cardMoves(saved, rows, moves);
  return { result, next, header, saved, rows, seen, titles, moves };
}

function relocate(story: Story, from: string, to: string) {
  const at = story.chapters.indexOf(from);
  if (at < 0 || from === story.notes) return story;
  const next = omitPage(story, from, () => undefined);
  if (to === story.notes) return next;
  if (story.chapters.includes(to)) {
    next.chapters = story.chapters.filter((id) => id !== to).map((id) => id === from ? to : id);
  }
  const choice = own(story.choices, from), drawing = own(story.drawings, from);
  if (!choice && !drawing || (own(next.choices, to)?.at ?? 0) >= (choice?.at ?? 1)) return next;
  return place(next, to, drawing ?? null, choice?.at ?? 1, choice?.picture) ?? next;
}

function insert(story: Story, id: string, kid: string, anchor?: string) {
  if (story.chapters.includes(kid)) return story;
  const chapters = [...story.chapters];
  const at = chapters.indexOf(anchor ?? id);
  const before = anchor && id === story.notes;
  chapters.splice(at < 0 ? chapters.length : before ? at : at + 1, 0, kid);
  return { ...story, chapters };
}

type Pending = Memory & { stories: PendingStories };

function publish(memory: Pending, versions: StoryVersions, pending: Chapter[], header: Story,
  plan: { saved: Saved; rows: Map<string, Chapter>; seen: Map<string, { disk?: Chapter }>; moves: Map<string, string> },
  disk?: Story) {
  const { rows, seen, saved, moves } = plan;
  versions.associate(header.id, moves);
  versions.publish(saved, rows, seen);
  for (const row of pending) if (saved.get(row)) memory.chapters.delete(row.id);
  for (const row of rows.values()) if (row !== seen.get(row.id)?.disk) memory.chapters.set(row.id, row);
  memory.stories.set(header.id, header, disk);
}

export async function exportPages(
  disk: Chapter[], stories: Map<string, Story>, memory: Pending, versions: StoryVersions,
  mirrors: Map<string, Mirror[]>,
) {
  const chapters = new Map(disk.map((c) => [c.id, c]));
  const stored = new Map(stories), headers = new Map(memory.stories);
  const moves = new Map(versions.moves);
  for (const from of moves.keys()) if (chapters.has(from)) moves.delete(from);
  for (const story of stories.values()) for (const [version, id, rev] of story.edits ?? []) {
    const row = chapters.get(id);
    if (row?.story === story.id && row.rev === rev) versions.identify(row, version);
  }
  for (const m of memory.stories.values()) {
    stories.set(m.id, memory.stories.join(stories.get(m.id), m, versions, chapters) ?? m);
  }
  const groups = new Map<string, Chapter[]>();
  for (const row of memory.chapters.values()) {
    const group = groups.get(row.story) ?? [];
    group.push(row);
    groups.set(row.story, group);
  }
  const base = memoryView({ stories, chapters }, (id) => stories.get(id));
  const targets = new Map<string, Drafts>();
  for (const [id, group] of groups) {
    const view = { ...base, versions: async (key: string) => ({ disk: chapters.get(key) }) };
    const plan = await writePages(view, stories.get(id), group, versions, async () => null);
    const original = stored.get(id);
    if (original && plan.header && !cleared() && headers.get(id) === memory.stories.get(id)
      && group.every((row) => memory.chapters.get(row.id) === row)
      && group.some((row) => {
        const target = plan.saved.get(row);
        return target && plan.seen.get(target.id)?.disk === target;
      })) publish(memory, versions, group, plan.header, plan, original);
    for (const [from, to] of plan.moves) moves.set(from, to);
    if (plan.next) {
      stories.set(id, plan.next);
      targets.set(id, versions.drafts(plan.next, plan.saved.keys(), plan.saved));
    }
    for (const row of plan.rows.values()) chapters.set(row.id, row);
  }
  const lives = new Map<string, Routed[]>();
  for (const [id, list] of mirrors) {
    for (const live of list) {
      const sid = chapters.get(id)?.story ?? live.story;
      const story = sid ? stories.get(sid) : undefined;
      const drafts = (story && targets.get(story.id)) || new Drafts(story);
      if (story) targets.set(story.id, drafts);
      const route = drafts.route(live);
      if (!route || versions.removedLive(live)) continue;
      const current = chapters.get(route.id);
      if (current && story && current.story !== story.id) continue;
      const next = versions.withLive(story, current, { ...live, chapter: route.id, bases: route.bases });
      if (story && next && next !== story) stories.set(story.id, next);
      const group = lives.get(route.id) ?? [];
      group.push(route);
      lives.set(route.id, group);
    }
  }
  return { chapters, lives, moves };
}

export async function visitStory<T>(
  id: string, link: IdbLink, memory: Pending,
  fallback: View, read: (t: IDBTransaction) => View, versions: StoryVersions,
  decide: (view: View, unread: boolean, saved: Saved) => Promise<T>, reading = false, retry = true,
): Promise<{ result: T; next?: Story; published?: Story; unread: boolean }> {
  const header = memory.stories.get(id);
  const pending = [...memory.chapters.values()].filter((c) => c.story === id);
  const plan = async (base: View, unread = false) => {
    const local = await base.story(id);
    return writePages(base, local, pending, versions, (v, saved) => decide(v, unread, saved));
  };
  const r = await link.tx(['stories', 'chapters'], 'readonly', (t) => plan(read(t)));
  const pages = r?.v ?? await plan(fallback, true);
  if (!r) pages.moves.clear();
  const { result, next, rows, seen, saved, header: proposed } = pages;
  const current = memory.stories.get(id) === header && pending.every((row) => memory.chapters.get(row.id) === row);
  if (!reading && !current) {
    if (!retry || cleared()) throw new Error('The story changed while saving.');
    return visitStory(id, link, memory, fallback, read, versions, decide, false, false);
  }
  if (reading && next && r) versions.show(next, rows, seen);
  const changed = pending.some((row) => saved.get(row) && saved.get(row) !== row);
  if (proposed && current && !cleared() && (!reading || r && changed)) {
    publish(memory, versions, pending, proposed, pages);
    return { result, next, published: proposed, unread: !r };
  }
  return { result, next, unread: !r };
}
