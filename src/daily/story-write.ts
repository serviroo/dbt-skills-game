import { mergePictures, own, place } from './story-art';
import type { ArtRestore } from './art-restore';
import type { Picture } from './art-identity';
import { req, type IdbLink } from './idb-link';
import { uid } from './store';
import { keptTitle, type Chapter, type Live, type Story, type View } from './storystore';
import { canWrite, dropBefore, fromBefore, marked, mayWrite, setStored, write } from '../core/cleared';

function decodeLive(value: unknown, chapterId: string | undefined, textLimit: number,
  validId: (value: unknown) => value is string, stamp: (value: unknown) => number): Live | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (!validId(row.chapter) || (chapterId !== undefined && row.chapter !== chapterId)
    || typeof row.text !== 'string') return null;
  const encoded = typeof row.t === 'string' && /^[!~][0-9a-z]+$/.test(row.t) ? row.t : undefined;
  const bases = (Array.isArray(row.bases) ? row.bases : []).filter(validId);
  return {
    chapter: row.chapter,
    text: row.text.slice(0, textLimit),
    bases,
    t: stamp(encoded ? Number.parseInt(encoded.slice(1), 36) : row.t),
    discarded: encoded?.[0] === '!' ? bases.at(-1)
      : validId(row.discarded) ? row.discarded : undefined,
  };
}

export function readLive(key: string, chapterId: string | undefined, link: IdbLink, textLimit: number,
  validId: (value: unknown) => value is string, stamp: (value: unknown) => number,
  onRead?: (raw: string | null) => void): Live | null {
  try {
    const raw = localStorage.getItem(key);
    onRead?.(raw);
    if (!raw) return null;
    const value: unknown = JSON.parse(raw);
    // words mirrored before this device's latest clear (by a copy held up as it mirrored them) are cleared data
    if (fromBefore(value)) return dropBefore(key, raw), null;
    return decodeLive(value, chapterId, textLimit, validId, stamp);
  } catch {
    link.readFails++;
    return null;
  }
}

export const liveTime = (time: number, discard: boolean) =>
  `${discard ? '!' : '~'}${Math.trunc(time).toString(36)}`;

type LiveSlot = { key: string; raw: string };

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

export async function captureLives(prefix: string, chapterId: string, link: IdbLink, textLimit: number,
  validId: (value: unknown) => value is string, stamp: (value: unknown) => number): Promise<LiveSlot[] | null> {
  if (!await mayWrite() || !canWrite()) return null;
  const keys = readLiveKeys(prefix);
  if (!keys) { link.readFails++; return null; }
  const snapshots: LiveSlot[] = [];
  for (const key of keys) {
    let raw: string | null | undefined;
    const live = readLive(key, chapterId, link, textLimit, validId, stamp, (value) => { raw = value; });
    if (raw === undefined) return null;
    if (!live || raw === null) continue;
    const snapshot = raw;
    let ready = false;
    try {
      write(() => {
        try {
          if (localStorage.getItem(key) !== snapshot) return;
          setStored(key, snapshot);
          ready = true;
        } catch {}
      });
    } catch {}
    if (!ready) { link.readFails++; return null; }
    snapshots.push({ key, raw });
  }
  return snapshots;
}

export function updateLives(slots: LiveSlot[], chapterId: string, discard: boolean,
  link: IdbLink, textLimit: number, validId: (value: unknown) => value is string,
  stamp: (value: unknown) => number, applies: (live: Live) => boolean): LiveSlot[] | null {
  if (!canWrite()) return null;
  const rows: { key: string; raw: string; next: string }[] = [];
  for (const slot of slots) {
    let raw: string | null | undefined;
    const live = readLive(slot.key, chapterId, link, textLimit, validId, stamp, (value) => { raw = value; });
    if (raw === undefined || (raw !== slot.raw && (discard || raw !== null))) return null;
    if (raw === null || !live || !applies(live)) continue;
    const next = JSON.stringify(marked({ chapter: live.chapter, text: live.text, bases: live.bases,
      t: liveTime(stamp(live.t), discard) }));
    rows.push({ key: slot.key, raw: slot.raw, next });
  }
  for (const row of rows) {
    let ready = false;
    write(() => {
      try {
        if (localStorage.getItem(row.key) !== row.raw) return;
        setStored(row.key, row.raw);
        ready = true;
      } catch {}
    });
    if (!ready) { link.readFails++; return null; }
  }
  const updated: typeof rows = [];
  for (const row of rows) {
    let saved = false;
    write(() => {
      try {
        if (localStorage.getItem(row.key) !== row.raw) return;
        setStored(row.key, row.next);
        saved = true;
      } catch {}
    });
    if (saved) { updated.push(row); continue; }
    for (const prior of updated.reverse()) {
      write(() => {
        try {
          if (localStorage.getItem(prior.key) === prior.next) setStored(prior.key, prior.raw);
        } catch {}
      });
    }
    link.readFails++;
    return null;
  }
  return updated.map((row) => ({ key: row.key, raw: row.next }));
}

export class RemovedLives {
  private readonly rows = new Map<string, LiveSlot[]>();
  constructor(
    private readonly prefix: string, private readonly link: IdbLink, private readonly textLimit: number,
    private readonly validId: (value: unknown) => value is string,
    private readonly stamp: (value: unknown) => number,
  ) {}
  capture(chapterId: string) {
    return captureLives(this.prefix, chapterId, this.link, this.textLimit, this.validId, this.stamp);
  }
  keys(token: string) { return this.rows.get(token) ?? []; }
  discard(token: string, chapterId: string, slots: LiveSlot[], applies: (live: Live) => boolean) {
    const markedKeys = updateLives(slots, chapterId, true, this.link, this.textLimit, this.validId,
      this.stamp, applies);
    if (markedKeys === null) return false;
    if (markedKeys.length) this.rows.set(token, markedKeys);
    return true;
  }
  restore(token: string, chapterId: string) {
    const slots = updateLives(this.keys(token), chapterId, false, this.link, this.textLimit, this.validId,
      this.stamp, (live) => live.discarded === token);
    if (slots === null) return false;
    if (slots.length) this.rows.set(token, slots);
    else this.rows.delete(token);
    return true;
  }
  remember(token: string, slots: LiveSlot[]) {
    if (slots.length) this.rows.set(token, slots);
    else this.rows.delete(token);
  }
  forget(token: string) { this.rows.delete(token); }
  clear() { this.rows.clear(); }
}

export interface StoryRemovalContext {
  mem: Memory;
  versions: StoryVersions;
  lives: RemovedLives;
  local: (id: string) => Story | undefined;
  onDisk: (id: string) => Promise<Chapter | null | undefined>;
  chapter: (id: string) => Promise<Chapter | null | undefined>;
  mutate: (id: string, change: (story: Story) => Story | null | undefined) => Promise<Story | null | undefined>;
}

export async function removeStoryChapter(context: StoryRemovalContext, storyId: string, chapterId: string,
  shown?: Chapter) {
  const { mem, versions, lives } = context;
  await versions.accept(mem, context.local(storyId));
  const pending = mem.chapters.get(chapterId);
  const read = await context.onDisk(chapterId);
  const disk = read === undefined ? versions.baseline(shown, pending) : read ?? undefined;
  const mirrors = await lives.capture(chapterId);
  if (!mirrors) return;
  let index = -1, token: string | undefined;
  const next = await context.mutate(storyId, (s) => {
    const at = s.chapters.indexOf(chapterId);
    if (at < 0 || chapterId === s.notes || s.chapters.length <= 1) return null;
    index = at;
    if (!token) {
      versions.remove(chapterId, at, pending, shown, disk);
      token = versions.removedAt.get(chapterId)?.token;
      if (!token) return null;
      if (!lives.discard(token, chapterId, mirrors, (live) => versions.discardToken(live) === token)) {
        versions.restore(chapterId);
        token = undefined;
        return null;
      }
    } else {
      const removal = versions.removedAt.get(chapterId);
      if (removal) removal.index = at;
    }
    s.chapters.splice(at, 1);
    return s;
  });
  if (!next || index < 0 || !token) return;
  return { index, chapters: next.chapters };
}

export async function putBackStoryChapter(context: StoryRemovalContext, storyId: string, chapterId: string,
  index: number) {
  const { versions, lives } = context;
  const removal = versions.removedAt.get(chapterId);
  const chapter = removal?.chapter ?? await context.chapter(chapterId);
  if (!chapter || chapter.story !== storyId || !await mayWrite()) return false;
  const token = versions.restore(chapterId);
  const restored = await context.mutate(storyId, (s) => {
    if (chapterId === s.notes) return null;
    const next = versions.place(s, chapterId, index);
    if (next && token && !lives.restore(token, chapterId)) return null;
    return next;
  });
  if (restored) {
    if (token) lives.forget(token);
    return true;
  }
  if (removal) versions.removedAt.set(chapterId, removal);
  if (token) lives.remember(token, lives.keys(token));
  return false;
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
type Removal = {
  index: number;
  token: string;
  revision?: string;
  disk?: Chapter;
  latest?: Chapter;
  chapter?: Chapter;
  bases?: Set<string>;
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
    const joined = { ...top, title, chapters: chapters.filter((id) => id !== top.notes) };
    mergePictures(joined, low);
    return joined;
  }
}

export class StoryVersions {
  readonly removedAt = new Map<string, Removal>();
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

  async replace(v: View, row: Chapter, disk: Chapter | undefined, mem: Chapter | undefined, unread: boolean) {
    const copies: Chapter[] = [];
    const current = mem && !this.removed(mem) ? mem : undefined;
    let anchor: string | undefined;
    const independent = current && disk && !this.continues(current, disk);
    for (const source of [disk, current]) {
      if (!source || (source === disk && this.displaced(current, source))) continue;
      if (!independent && (source.text === row.text || copies.some((c) => c.text === source.text))) continue;
      const existing = this.copies.get(source);
      const id = existing && !await v.taken(existing.id, existing) ? existing.id : await this.freeId(row.id, v);
      const copy = existing?.id === id ? existing :
        this.keep({ ...source, id, kind: 'page', title: keptTitle(source.title), rev: uid() }, source);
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

  remove(id: string, index: number, pending?: Chapter, shown?: Chapter, disk?: Chapter) {
    const chapter = pending && shown && this.continues(pending, shown) ? pending : shown ?? pending ?? disk;
    const base = this.baseline(chapter) ?? this.baseline(shown) ?? disk ?? chapter;
    const bases = new Set(chapter ? this.origins.get(chapter)?.bases : undefined);
    if (base) bases.add(base.rev);
    this.removedAt.set(id, { index, token: chapter?.rev ?? uid(), revision: chapter?.rev, disk: base, chapter, bases });
  }

  restore(id: string) {
    const token = this.removedAt.get(id)?.token;
    this.removedAt.delete(id);
    return token;
  }

  private known(row: Chapter) {
    return this.resolve(row, this.observed.get(row));
  }

  private retirement(id: string, text: string, revision?: string, bases?: Set<string>, lastBase?: string) {
    const removal = this.removedAt.get(id);
    if (!removal?.chapter || removal.chapter.text !== text) return;
    return removal.revision === revision || (!!removal.revision && (bases?.has(removal.revision)
      || lastBase === removal.revision)) ? removal : undefined;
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

  edit(row: Chapter, previous: Chapter | undefined, bases: Set<string>, id: string, mirror?: Mirror) {
    const prior = previous && bases.has(previous.rev) ? this.origins.get(previous) : undefined;
    const parent = previous && this.removed(previous) ? undefined : prior?.source && this.removed(prior.source)
      ? { ...prior, source: undefined, mirror: undefined, rivals: undefined, unread: undefined } : prior;
    const source = id === row.id ? parent?.source : { ...row, id };
    if (source && mirror && row.id !== id) this.origins.set(source, { mirror });
    this.origins.set(row, {
      ...parent, imported: false, bases: new Set([...(parent?.bases ?? []), ...bases]),
      source,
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

  choice(row: Chapter): Choice | undefined {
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

  matches(row: Chapter, live: Mirror) {
    const mirror = this.origins.get(row)?.mirror;
    return row.id === live.chapter && row.text === live.text && (live.bases.includes(row.rev)
      || (mirror?.key === live.key && mirror.t === live.t));
  }

  independent(rows: Iterable<Chapter>, live: Mirror, bases: string[]) {
    for (const row of rows) {
      for (let prior: Chapter | undefined = row; prior; prior = this.source(prior)) {
        if (this.matches(prior, live)) return !this.removed(prior) && !bases.includes(prior.rev);
      }
    }
    return false;
  }

  covered(rows: Iterable<Chapter>, live: Mirror) {
    if (this.removedLive(live)) return true;
    for (const row of rows) {
      if ((this.removed(row) || this.known(row).keep === row) && this.matches(row, live)) return true;
      let source = this.source(row);
      while (source) {
        if (this.matches(source, live)) return true;
        source = this.source(source);
      }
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
    return !!removal && row.story === removal.chapter?.story;
  }

  discardToken(live: Live) {
    return this.retirement(live.chapter, live.text, undefined, undefined, live.bases.at(-1))?.token;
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

  withPage(story: Story, row: Chapter, previous: Chapter | undefined, stored: boolean, live?: Live) {
    if (row.kind !== 'page' || row.id === story.notes) return story;
    if (this.removed(row) || (live && this.removedLive(live))) {
      const chapters = story.chapters.filter((id) => id !== row.id);
      return chapters.length === story.chapters.length ? story : { ...story, chapters };
    }
    if (story.chapters.includes(row.id)
      || (previous ? row.text === previous.text : !stored || !row.text)) return story;
    return this.place(story, row.id, this.removedAt.get(row.id)?.index ?? story.chapters.length);
  }

  withLive(story: Story | undefined, row: Chapter | undefined, live: Mirror) {
    if (!story || !row || row.kind !== 'page' || row.id !== live.chapter
      || !live.bases.includes(row.rev)) return story;
    return this.withPage(story, { ...row, text: live.text, updated: live.t }, row, true, live);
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
    if (!disk || this.continues(row, disk)) return { current: row, ...history };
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
    if (versions.removed(row)) {
      matches.set(row, { current: pair.disk ?? row });
      const removal = versions.removedAt.get(row.id);
      const replaced = pair.disk && removal?.disk && pair.disk.text !== row.text
        && pair.disk.text !== removal.disk.text && !removal.bases?.has(pair.disk.rev);
      if (replaced) saved.set(row, null);
      else if (pair.disk?.text === row.text) saved.set(row, pair.disk);
      else {
        const retained = pair.disk?.story === row.story
          ? { ...pair.disk, text: row.text, updated: row.updated, rev: row.rev } : row;
        view.putChapter(retained, row);
      }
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
    const source = versions.source(copy);
    if (source && next && !next.chapters.includes(copy.id)) next = insert(next, source.id, copy.id);
  }
  for (const [row, match] of matches) {
    if (row === replaced) continue;
    const planned = rows.get(row.id);
    if (planned && planned !== row) {
      if (planned.text === row.text) {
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
  const targets: [Chapter, Chapter | null][] = [];
  for (const [id, group] of groups) {
    const view = { ...base, versions: async (key: string) => ({ disk: chapters.get(key) }) };
    const plan = await writePages(view, stories.get(id), group, versions, async () => null);
    if (plan.next) stories.set(id, plan.next);
    for (const row of plan.rows.values()) chapters.set(row.id, row);
    for (const pair of plan.saved) targets.push(pair);
  }
  const lives = new Map<string, Mirror[]>();
  for (const [id, list] of mirrors) {
    for (const live of list) {
      const current = chapters.get(id);
      const story = current && stories.get(current.story);
      const next = versions.withLive(story, current, live);
      if (story && next && next !== story) stories.set(story.id, next);
      if (versions.removedLive(live)) continue;
      if (targets.some(([c]) => versions.matches(c, live))) continue;
      const row = targets.find(([c]) => c.id === id && live.bases.at(-1) === c.rev)?.[1];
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
