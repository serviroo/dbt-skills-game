import { mergePictures, own, place } from './story-art';
import type { ArtRestore } from './art-restore';
import type { Picture } from './art-identity';
import { req, type IdbLink } from './idb-link';
import { uid } from './store';
import { keptTitle, type Chapter, type Live, type Story, type View } from './storystore';
import { canWrite, marked, mayWrite, setStored } from '../core/cleared';

export function decodeLive(value: unknown, chapterId: string | undefined, textLimit: number,
  validId: (value: unknown) => value is string, stamp: (value: unknown) => number): Live | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (!validId(row.chapter) || (chapterId !== undefined && row.chapter !== chapterId)
    || typeof row.text !== 'string') return null;
  const encoded = typeof row.t === 'string' && /^[!~][0-9a-z]+$/.test(row.t) ? row.t : undefined;
  const bases = (Array.isArray(row.bases) ? row.bases : []).filter(validId);
  return {
    chapter: row.chapter,
    story: validId(row.story) ? row.story : undefined,
    source: validId(row.source) ? row.source : undefined,
    version: validId(row.version) ? row.version : undefined,
    prior: Array.isArray(row.prior) ? row.prior.filter((p) => Array.isArray(p) && p.length === 2
      && p.every((s) => typeof s === 'string')).slice(-64) : undefined,
    text: row.text.slice(0, textLimit),
    bases,
    t: stamp(encoded ? Number.parseInt(encoded.slice(1), 36) : row.t),
    discarded: encoded?.[0] === '!' ? bases.at(-1)
      : validId(row.discarded) ? row.discarded : undefined,
  };
}

const liveTime = (time: number, discard: boolean) =>
  `${discard ? '!' : '~'}${Math.trunc(time).toString(36)}`;

export function identity(live: Live) {
  if (live.version) return live.version;
  let hash = 2166136261;
  for (let i = 0; i < live.text.length; i++) hash = Math.imul(hash ^ live.text.charCodeAt(i), 16777619);
  return JSON.stringify([live.chapter, live.t, live.bases, hash]);
}

export function encodedLive(live: Live, discard: boolean) {
  const { chapter, story, source, version, prior, text, bases } = live;
  return JSON.stringify(marked({ chapter, story, source, version, prior, text, bases, t: liveTime(live.t, discard) }));
}

export function activeMirrors(slots: Mirror[], all: boolean) {
  const prior = new Set<string>();
  const byKey = new Map(slots.map((slot) => [slot.key, slot]));
  for (const slot of slots) for (const [key, token] of slot.prior ?? []) {
    const earlier = byKey.get(key);
    if (earlier && (!earlier.story || earlier.story === slot.story) && identity(earlier) === token) prior.add(key);
  }
  const groups = new Map<string, Mirror[]>();
  for (const slot of slots) {
    if (!all && prior.has(slot.key)) continue;
    const key = slot.source ?? slot.chapter;
    groups.set(key, [...(groups.get(key) ?? []), slot]);
  }
  return groups;
}

export function represented(story: Story | undefined, live: Mirror) {
  return story?.receipts?.some(([key, token]) => key === live.key && token === identity(live));
}

export function sameLive(a: Live, b: Live) {
  if (a.version !== b.version || a.story !== b.story || a.source !== b.source
    || JSON.stringify(a.prior) !== JSON.stringify(b.prior)) return false;
  return a.chapter === b.chapter && a.text === b.text && a.t === b.t && a.discarded === b.discarded
    && a.bases.length === b.bases.length && a.bases.every((base, i) => base === b.bases[i]);
}

export function readLiveKeys(prefix: string) {
  try {
    const keys: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key?.startsWith(`${prefix}.`)) keys.push(key);
    }
    return keys;
  } catch { return null; }
}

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
  await versions.accept(mem, context.local(storyId));
  const copy = shown && versions.pendingCopy(shown, mem.chapters);
  if (copy && mem.chapters.get(copy.id) === copy) {
    chapterId = copy.id;
    shown = copy;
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
  }, undefined, async (v) => { read = (await v.versions(chapterId)).disk ?? null; });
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
      if (pending && pending !== chapter || stored && stored.rev !== chapter.rev
        && stored.text !== removal.disk?.text && !plan.continues(chapter, stored)) {
        return plan.copy(chapter, v.taken);
      }
      return stored?.rev === chapter.rev || stored?.text === chapter.text ? stored : chapter;
    };
    const local = memoryView(mem, context.local);
    let fallback = await resolve(local, disk ?? undefined);
    const restored = await context.mutate(storyId, (s, _, saved) => {
      const row = saved ? saved.get(chapter) : fallback;
      if (!active() || !row || row.id === s.notes || row.story !== storyId) return null;
      const choice = removal.choice;
      if (choice && row.id !== id) s = place(s, row.id, choice.id, choice.at, choice.picture) ?? s;
      return plan.place(s, row.id, removal.index);
    }, (durable) => {
      if (!durable) {
        if (!fallback || !context.mark(id, removal, false)) return false;
        if (fallback !== disk) mem.chapters.set(fallback.id, fallback);
        if (fallback !== chapter && mem.chapters.get(id) === chapter) mem.chapters.delete(id);
      }
      if (active()) versions.drop(id);
      return true;
    }, plan, async (v) => {
      const stored = (await v.versions(id)).disk;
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

export type Mirror = Live & { key: string };
type Choice = Picture & { id: string | null; at: number };
type Origin = {
  bases?: Set<string>; displaced?: string; source?: Chapter; imported?: boolean; unread?: Chapter;
  original?: Chapter; anchor?: string; choice?: Choice; mirror?: Mirror; rivals?: Set<string>;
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

  constructor(private latest: Map<string, Story>) { super(); }

  override set(id: string, story: Story) {
    const previous = this.get(id);
    const base = previous && previous.chapters === story.chapters && previous.title === story.title
      ? this.bases.get(previous) : this.latest.get(id);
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
    const joined = { ...top, title, receipts: disk.receipts, chapters: chapters.filter((id) => id !== top.notes) };
    mergePictures(joined, low);
    return joined;
  }
}

export class StoryVersions {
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
  private lastCopy = 0;

  async freeId(id: string, v: View) {
    const ms = (this.lastCopy = Math.max(Date.now(), this.lastCopy + 1));
    let out = `${id.split('~')[0].slice(0, 26)}~${ms.toString(36)}`;
    while (await v.taken(out)) out = `${out.slice(0, 35)}${Math.random().toString(36).slice(2, 6)}`;
    return out;
  }

  async replace(v: View, row: Chapter, disk: Chapter | undefined, mem: Chapter | undefined,
    unread: boolean, dry: boolean) {
    const copies: Chapter[] = [];
    const current = mem && !this.removed(mem) ? mem : undefined;
    let anchor: string | undefined;
    const independent = current && disk && !this.continues(current, disk);
    for (const source of [disk, current]) {
      if (!source || (source === disk && this.displaced(current, source))) continue;
      if (!independent && (source.text === row.text || copies.some((c) => c.text === source.text))) continue;
      const existing = this.copies.get(source);
      const id = existing && !await v.taken(existing.id, existing) ? existing.id : await this.freeId(row.id, v);
      const copy: Chapter = existing?.id === id ? existing :
        { ...source, id, kind: 'page', title: keptTitle(source.title), rev: uid() };
      if (!dry && copy !== existing) this.keep(copy, source);
      if (source === current) anchor = copy.id;
      v.putChapter(copy);
      copies.push(copy);
    }
    v.putChapter(this.incoming(row, disk, unread, current, anchor));
    return copies;
  }

  observe(rows: Chapter[], seen: Map<string, { disk?: Chapter }>) {
    for (const row of rows) {
      const disk = seen.get(row.id)?.disk;
      if (disk) this.observed.set(row, disk);
      else this.observed.delete(row);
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

  receipts(story: Story, disk: Story | undefined, rows: Iterable<Chapter>,
    read: (key: string) => Live | null | undefined) {
    const candidates = new Map<string, Set<string>>();
    const add = (key: string, token: string) => candidates.set(key, (candidates.get(key) ?? new Set()).add(token));
    for (const [key, token] of disk?.receipts ?? []) add(key, token);
    for (const row of rows) {
      if (row.story !== story.id) continue;
      const mirror = this.mirror(row);
      if (!mirror) continue;
      for (const [key, token] of mirror.prior ?? []) add(key, token);
      add(mirror.key, identity(mirror));
    }
    const cleanup: Mirror[] = [], receipts: [string, string][] = [];
    for (const [key, tokens] of candidates) {
      const slot = read(key);
      if (slot === undefined) {
        for (const token of tokens) receipts.push([key, token]);
      } else if (slot && tokens.has(identity(slot))) {
        receipts.push([key, identity(slot)]);
        cleanup.push({ ...slot, key });
      }
    }
    if (receipts.length) story.receipts = receipts;
    else delete story.receipts;
    return cleanup;
  }

  continuation(row: Chapter | undefined, current: Live, key: string, moved?: Mirror) {
    const parent = row && current.bases.includes(row.rev) ? this.mirror(row) : undefined;
    const prior = new Map(parent?.prior);
    if (parent && parent.key !== key) prior.set(parent.key, identity(parent));
    if (moved && moved.key !== key && moved.text === current.text && (!moved.story || moved.story === current.story)) {
      for (const [k, token] of moved.prior ?? []) prior.set(k, token);
      prior.set(moved.key, identity(moved));
    }
    const source = parent?.source ?? parent?.chapter ?? (row && current.bases.includes(row.rev)
      ? this.source(row)?.id : undefined);
    return { ...current, version: uid(), story: current.story ?? row?.story,
      source: source !== current.chapter ? source : undefined, prior: prior.size ? [...prior] : undefined };
  }
  holder(row: Chapter, disk: Chapter | null | undefined, saved?: Saved) {
    if (saved?.has(row)) return saved.get(row) ?? undefined;
    if (disk && disk.story !== row.story) return;
    if (!disk || disk.rev === row.rev || this.continues(row, disk)) return row;
    if (!this.origins.get(row)?.bases && disk.text === row.text) return disk;
  }

  private known(row: Chapter) {
    return this.resolve(row, this.observed.get(row));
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

  private *branches(chapters: Map<string, Chapter>, story: string) {
    for (const row of chapters.values()) {
      if (row.story !== story) continue;
      const match = this.known(row);
      for (const source of [match.keep, match.original]) {
        const copy = source && this.copies.get(source);
        if (!copy || chapters.has(copy.id)) continue;
        yield { row, copy, anchor: source === match.original ? match.anchor : undefined };
      }
    }
  }

  pending(memory: Memory, id: string, story?: string) {
    const row = memory.chapters.get(id);
    if (!story) return row;
    if (row) return this.known(row).current === row ? row : undefined;
    for (const { copy } of this.branches(memory.chapters, story)) if (copy.id === id) return copy;
  }

  pendingCopy(row: Chapter, chapters: Map<string, Chapter>) {
    const copy = this.copies.get(row);
    if (copy && (chapters.get(copy.id) === copy ||
      (chapters.get(row.id) === row && this.known(row).keep === row))) return copy;
  }

  destination(row: Chapter) {
    return this.destinations.get(row);
  }

  commit(saved: Saved) {
    for (const [source, row] of saved) {
      if (!row) continue;
      this.destinations.set(source, row);
      if (this.source(row)) this.destinations.set(row, row);
    }
  }

  edit(row: Chapter, previous: Chapter | undefined, bases: Set<string>, id: string, mirror?: Mirror,
    slot?: Mirror) {
    const prior = previous && bases.has(previous.rev) ? this.origins.get(previous) : undefined;
    const parent = previous && this.removed(previous) ? undefined : prior?.source && this.removed(prior.source)
      ? { ...prior, source: undefined, mirror: undefined, rivals: undefined, unread: undefined } : prior;
    const source = id === row.id ? parent?.source : { ...row, id };
    if (source && mirror && row.id !== id) this.origins.set(source, { mirror });
    const owned = slot?.text === row.text ? slot : undefined;
    this.origins.set(row, {
      ...parent, imported: false, bases: new Set([...(parent?.bases ?? []), ...bases]),
      source, ...(owned && { mirror: owned }),
    });
  }

  incoming(row: Chapter, disk: Chapter | undefined, unread: boolean, prior?: Chapter, kept?: string) {
    const parent = prior && this.origins.get(prior);
    this.origins.set(row, {
      imported: true, displaced: disk?.rev ?? parent?.displaced,
      unread: parent?.unread ?? (unread && !disk && !parent?.displaced ? row : undefined),
      original: parent?.original, anchor: parent?.anchor ?? (parent?.unread ? kept : undefined),
    });
    return row;
  }

  keep(row: Chapter, source: Chapter) {
    this.origins.set(row, { source });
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
    for (let c: Chapter | undefined = row; c && !this.destination(c); c = this.source(c)) {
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
    const mirror = this.origins.get(row)?.mirror;
    return row.text === live.text && (!!mirror && mirror.key === live.key && sameLive(mirror, live)
      || row.id === live.chapter && live.bases.at(-1) === row.rev);
  }

  independent(rows: Iterable<Chapter>, live: Mirror, bases: string[]) {
    for (const row of rows) {
      for (let prior: Chapter | undefined = row; prior; prior = this.source(prior)) {
        if (this.matches(prior, live)) return !this.removed(prior) && !bases.includes(prior.rev) ? prior : undefined;
      }
    }
  }

  covered(rows: Iterable<Chapter>, live: Mirror) {
    if (this.removedLive(live)) return true;
    for (const row of rows) {
      if (this.represents(row, live)) return true;
    }
    return false;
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
    const target = discard ? live : snapshot && { ...snapshot, text: removal.chapter.text, version: uid() };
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
    if (keep === row && origin) (origin.rivals ??= new Set()).add(disk.rev);
    return { current, ...history, keep };
  }

  async accept(memory: Memory, header: Story | undefined, id?: string, bases?: Set<string>) {
    if (!header) return;
    const current = id ? memory.chapters.get(id) : undefined;
    const rivals = current && this.origins.get(current)?.rivals;
    const separate = current && !this.removed(current) && bases && !bases.has(current.rev)
      && rivals && [...bases].some((r) => rivals.has(r));
    const branches = [...this.branches(memory.chapters, header.id)];
    if (separate && !branches.some(({ copy }) => this.source(copy) === current)) {
      const copy = await this.copy(current, async (key, except) => {
        const taken = memory.chapters.get(key);
        return !!taken && taken !== except;
      });
      branches.push({ row: current, copy, anchor: undefined });
    }
    for (const { row, copy, anchor } of branches) {
      if (id && copy.id !== id && !(separate && row === current)) continue;
      if (this.source(copy) === row) memory.chapters.delete(row.id);
      memory.chapters.set(copy.id, copy);
      header = insert(header, row.id, copy.id, anchor);
      memory.stories.set(header.id, header);
    }
  }

  async copy(source: Chapter, taken: View['taken']) {
    let copy = this.copies.get(source);
    if (!copy || await taken(copy.id, copy)) {
      let id: string;
      do id = source.id.split('~')[0].slice(0, 20) + '~' + uid().slice(-18);
      while (await taken(id));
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

export async function writePages<T>(
  base: View, local: Story | undefined, pending: Chapter[], versions: StoryVersions,
  decide: (v: View) => Promise<T>, diskStory?: Story, stamp?: (updated: number) => number, replaced?: Chapter,
) {
  const rows = new Map<string, Chapter>();
  const saved: Saved = new Map();
  const seen = new Map<string, Awaited<ReturnType<View['versions']>>>();
  let next = local;
  const view: View = {
    story: async () => next,
    versions: async (id) => seen.get(id) ?? base.versions(id),
    taken: async (id, except) => {
      const row = rows.get(id);
      return (!!row && row !== except) || await base.taken(id, except);
    },
    putChapter: (row, source) => {
      rows.set(row.id, row);
      if (source) saved.set(source, row);
    },
    putStory: (s) => { next = s; },
  };
  const matches = new Map<Chapter, Resolution>();
  const retained = new Set<string>();
  for (const row of pending) {
    for (let source = versions.source(row); source; source = versions.source(source)) retained.add(revision(source));
  }
  for (const row of pending) {
    const pair = await base.versions(row.id);
    seen.set(row.id, pair);
    const removal = versions.removed(row);
    if (removal) {
      matches.set(row, { current: pair.disk ?? row });
      const replaced = pair.disk && (pair.disk.story !== row.story || removal.disk && pair.disk.text !== row.text
        && pair.disk.text !== removal.disk.text && !removal.bases?.has(pair.disk.rev));
      if (replaced) saved.set(row, null);
      else if (pair.disk?.text === row.text) saved.set(row, pair.disk);
      else view.putChapter(pair.disk ? { ...pair.disk, text: row.text, updated: row.updated, rev: row.rev } : row, row);
      continue;
    }
    const match = versions.resolve(row, pair.disk);
    matches.set(row, match);
    if (next && match.current === row) next = versions.pendingPage(next, row, pair.disk);
    if (!next || !match.original || retained.has(revision(match.original))) continue;
    const copy = await versions.copy(match.original, view.taken);
    view.putChapter(copy);
    next = insert(next, row.id, copy.id, match.anchor);
  }
  const result = await decide(view);
  for (const copy of rows.values()) {
    const source = !versions.removed(copy) && versions.source(copy);
    if (source && next && !next.chapters.includes(copy.id)) next = insert(next, source.id, copy.id);
  }
  for (const [row, match] of matches) {
    if (row === replaced) continue;
    const planned = rows.get(row.id);
    if (planned && planned !== row) {
      if (planned.text === row.text && !match.keep) {
        if (!versions.removed(row)) saved.set(row, null);
        continue;
      }
      if (versions.removed(row)) {
        saved.set(row, null);
        continue;
      }
      const held = versions.pendingCopy(row, rows);
      if (held) {
        saved.set(row, held);
        continue;
      }
      const copy = await versions.copy(row, view.taken);
      view.putChapter(copy, row);
      if (next) next = insert(next, row.id, copy.id);
      continue;
    }
    if (planned === row) continue;
    if (versions.removed(row)) {
      saved.set(row, null);
      continue;
    }
    if (match.foreign) {
      if (next) next = omitPage(next, row.id, view.putChapter);
      continue;
    }
    if (match.current === row) view.putChapter(row, row);
    else if (!match.keep && (match.current.text === row.text || versions.removed(row))) saved.set(row, null);
    if (match.keep && next) {
      const copy = await versions.copy(match.keep, view.taken);
      view.putChapter(copy);
      next = insert(next, row.id, copy.id);
    }
  }
  for (const row of rows.values()) {
    const source = versions.source(row);
    if (source) saved.set(source, row);
  }
  const header = next;
  for (const [row, destination] of saved) {
    const source = versions.source(row);
    if (source) saved.set(source, destination);
    const choice = versions.choice(row);
    if (!choice || !next || !destination || (own(next.choices, destination.id)?.at ?? 0) >= choice.at) continue;
    next = place(next, destination.id, choice.id, choice.at, choice.picture) ?? next;
  }
  if (stamp && diskStory && next && next.rev === diskStory.rev && (next.notes !== diskStory.notes
    || next.chapters.length !== diskStory.chapters.length
    || next.chapters.some((id, i) => diskStory.chapters[i] !== id))) {
    next = { ...next, rev: uid(), updated: stamp(next.updated) };
  }
  return { result, next, header, saved, rows, seen };
}

function insert(story: Story, id: string, kid: string, anchor?: string) {
  if (story.chapters.includes(kid)) return story;
  const chapters = [...story.chapters];
  const at = chapters.indexOf(anchor ?? id);
  const before = anchor && id === story.notes;
  chapters.splice(at < 0 ? chapters.length : before ? at : at + 1, 0, kid);
  return { ...story, chapters };
}

export async function exportPages(
  disk: Chapter[], stories: Map<string, Story>, memory: Memory & { stories: PendingStories }, versions: StoryVersions,
  mirrors: Map<string, Mirror[]>,
) {
  const chapters = new Map(disk.map((c) => [c.id, c]));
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
  const targets = new Map<string, Saved>();
  for (const [id, group] of groups) {
    const view = { ...base, versions: async (key: string) => ({ disk: chapters.get(key) }) };
    const plan = await writePages(view, stories.get(id), group, versions, async () => null);
    if (plan.next) stories.set(id, plan.next);
    for (const row of plan.rows.values()) chapters.set(row.id, row);
    for (const [row, target] of plan.saved) {
      const destinations = targets.get(row.id) ?? new Map<Chapter, Chapter | null>();
      targets.set(row.id, destinations.set(row, target));
    }
  }
  const lives = new Map<string, Mirror[]>();
  for (const [id, list] of mirrors) {
    for (const live of list) {
      const current = chapters.get(id);
      const story = current && stories.get(current.story);
      const saved = targets.get(live.chapter);
      if (represented(story, live) || live.story && story && live.story !== story.id
        || versions.covered(saved?.keys() ?? [], live)) continue;
      const next = versions.withLive(story, current, live);
      if (story && next && next !== story) stories.set(story.id, next);
      const row = saved && [...saved].find(([c]) => live.bases.at(-1) === c.rev)?.[1];
      const key = row?.id ?? id;
      const group = lives.get(key) ?? [];
      group.push(row ? { ...live, chapter: key, bases: [row.rev] } : live);
      lives.set(key, group);
    }
  }
  return { chapters, lives };
}

export async function visitStory<T>(
  id: string, link: IdbLink, memory: Memory,
  fallback: View, read: (t: IDBTransaction) => View, versions: StoryVersions,
  decide: (view: View, unread?: boolean) => Promise<T>, reading = false,
) {
  const header = memory.stories.get(id);
  const pending = [...memory.chapters.values()].filter((c) => c.story === id);
  const plan = async (base: View, unread = false) => {
    const local = await base.story(id);
    return writePages(base, local, pending, versions, (v) => decide(v, unread));
  };
  const r = await link.tx(['stories', 'chapters'], 'readonly', (t) => plan(read(t)));
  const { result, next, rows, seen, header: pendingHeader } = r?.v ?? await plan(fallback, true);
  const current = memory.stories.get(id) === header && pending.every((row) => memory.chapters.get(row.id) === row);
  if (reading && r && current) versions.observe(pending, seen);
  if (pendingHeader && !reading && current) {
    for (const row of pending) memory.chapters.delete(row.id);
    for (const row of rows.values()) memory.chapters.set(row.id, row);
    memory.stories.set(id, pendingHeader);
  }
  return { result, next, unread: !r };
}
