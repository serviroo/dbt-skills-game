/**
 * Their stories live in IndexedDB on this device: each story, its chapters (pages plus one Notes chapter) and the
 * co-writer cards. Nothing here goes into the localStorage State; the only other place story text touches is the live
 * mirror of a chapter with unsaved words (one localStorage slot per page load and chapter, for crash safety).
 *
 * Every stored version carries a revision id. A save names the revisions it started from (bases); if the version this
 * device holds is one it never saw, theirs is kept beside it as "(kept copy)" instead of replacing it. `updated` is only
 * an order stamp, monotonic per copy of the app, so a clock that steps back can't hide their newest save.
 * If IndexedDB is unavailable or a write fails, this copy keeps what it couldn't store in memory and says so
 * (persistent = false); exports read both.
 */
import type { App } from './app';
import type { ArtRestore } from './art-restore';
import {
  decodeLive, diskView, exportPages, liveTime, memoryView, PendingStories, placeCopies, putBackStoryChapter,
  sameLive,
  readLiveKeys, removeStoryChapter, StoryVersions, visitStory, writePages, type Mirror, type Saved,
  type StoryRemovalContext,
} from './story-write';
import {
  cleanChoices, mergePictures, missingPictures, place, rememberPicture, selection, storyHeaders, translate,
  type Choices,
} from './story-art';
import type { Origin } from './art-identity';
import { cardLists, cleanCard, mergeCards } from './story-card-list';
export { cleanCard, skippedCards } from './story-card-list';
import { uid, validDay } from './store';
import { IdbLink, req } from './idb-link';
import { BESIDE, STORY_DB } from '../core/stored-names';
import {
  canWrite, cleared, dropBefore, fromBefore, marked, onClear, removeStored, setStored, write,
} from '../core/cleared';

export type CardMode = 'continue' | 'whatif' | 'polish' | 'questions';
export interface Story {
  id: string;
  title: string;
  created: number;
  updated: number;
  rev: string;
  chapters: string[];
  notes: string;
  removed?: number;
  /** The drawing placed above a page, by chapter id: the drawing's id in the Art room. */
  drawings?: Record<string, string>;
  choices?: Choices;
}
export interface Chapter {
  id: string;
  story: string;
  kind: (typeof CHAPTER_KINDS)[number];
  title: string;
  text: string;
  updated: number;
  rev: string;
}
export interface Card {
  id: string;
  mode: CardMode;
  text: string;
  t: number;
  sel?: { start: number; end: number; text: string };
}
export interface SaveResult {
  stored: 'wrote' | 'copied' | 'failed';
  id: string;
  rev: string;
  updated: number;
}
export interface Live {
  chapter: string;
  text: string;
  bases: string[];
  t: number;
  discarded?: string;
}
export const STORY_CAP = { title: 120, chapterTitle: 80, text: 400000, stories: 500, chapters: 300, cards: 12, card: 1200 } as const;
export const CARD_MODES: CardMode[] = ['continue', 'whatif', 'polish', 'questions'];
export const CHAPTER_KINDS = ['page', 'notes'] as const;
const ID = /^[A-Za-z0-9~._-]{1,40}$/;
const KEPT = ' (kept copy)';
const MAX_STAMP = 8.64e15;
const CANCEL_STORY = Symbol();
/** A list read from a file may run past the chapter cap (kept copies and merges can); hiding chapters would lose them. */
const LISTED = 2000;

const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
const fin = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const validId = (x: unknown): x is string => typeof x === 'string' && ID.test(x);
const stampOf = (x: unknown, fallback = 0) => (fin(x) ? Math.max(0, Math.min(MAX_STAMP, x)) : fallback);
const revOf = (x: unknown, updated: number) => (validId(x) ? x : `t${Math.round(updated).toString(36)}`);
const storyTitle = (x: unknown, fallback = '') => (typeof x === 'string' ? x.slice(0, STORY_CAP.title) : fallback);
const chapterTitle = (x: unknown, kind: Chapter['kind']) => (typeof x === 'string' ? x.slice(0, STORY_CAP.chapterTitle) : kind === 'notes' ? 'Notes' : 'Chapter');
export const keptTitle = (t: string) => `${t.slice(0, STORY_CAP.chapterTitle - KEPT.length)}${KEPT}`;
const uniqIds = (xs: unknown[]) => [...new Set(xs.filter(validId))];
export const newer = <T extends { updated: number }>(a: T | undefined, b: T | undefined) =>
  !a ? b : !b ? a : b.updated > a.updated ? b : a;
/** Every version a restore writes gets a rev of its own, so an editor still holding the file's rev can't write over it. */
const importRev = () => `imp~${uid()}`;

/** At most this many live mirrors per store key; past it a new one is refused, never one already there dropped. */
const LIVE_CAP = 50;
/**
 * This page load's id, fresh every load and never shared (a tab opened with window.open copies sessionStorage, so a
 * tab id there could be two tabs'): each load writes and clears only its own mirrors.
 */
const LOAD = (() => {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  } catch {
    /* not a secure context */
  }
  return `${uid()}${Math.random().toString(36).slice(2, 10)}`;
})();

export function cleanStory(x: unknown): Story | null {
  if (!isObj(x) || !validId(x.id)) return null;
  const updated = stampOf(x.updated, stampOf(x.created));
  const notes = validId(x.notes) ? x.notes : '';
  const s: Story = {
    id: x.id,
    title: storyTitle(x.title, 'Untitled story'),
    created: stampOf(x.created, updated),
    updated,
    rev: revOf(x.rev, updated),
    chapters: (Array.isArray(x.chapters) ? uniqIds(x.chapters) : []).slice(0, LISTED),
    notes,
  };
  if (fin(x.removed) && x.removed > 0) s.removed = stampOf(x.removed);
  // a drawing id is any Art room id (cleanRec's rule); an entry that isn't a page id and a drawing id is left out
  const drawings = isObj(x.drawings) ? Object.entries(x.drawings).filter((e): e is [string, string] => validId(e[0]) && typeof e[1] === 'string' && !!e[1] && e[1].length <= 40).slice(0, LISTED) : [];
  if (drawings.length) s.drawings = Object.fromEntries(drawings);
  if (x.choices) s.choices = cleanChoices(x.choices, LISTED);
  return s;
}

export function cleanChapter(x: unknown): Chapter | null {
  if (!isObj(x) || !validId(x.id) || !validId(x.story) || !CHAPTER_KINDS.includes(x.kind as Chapter['kind']) || typeof x.text !== 'string') return null;
  const kind = x.kind as Chapter['kind'];
  const updated = stampOf(x.updated);
  return { id: x.id, story: x.story, kind, title: chapterTitle(x.title, kind), text: x.text.slice(0, STORY_CAP.text), updated, rev: revOf(x.rev, updated) };
}

/** Where a decision reads and writes: one IndexedDB transaction, or this copy's memory when that isn't possible. */
export interface View {
  story(id: string): Promise<Story | undefined>;
  /** The stored version and this copy's memory version apart (no stored one when the database can't be used). */
  versions(id: string): Promise<{ disk?: Chapter; mem?: Chapter }>;
  taken(id: string, except?: Chapter): Promise<boolean>;
  putStory(s: Story): void;
  putChapter(c: Chapter, source?: Chapter): void;
}

export class StoryStore {
  private link: IdbLink;
  get persistent() { return this.link.persistent && !this.mem.stories.size && !this.mem.chapters.size; }
  set persistent(value: boolean) { this.link.persistent = value; }
  get fails() { return this.link.readFails; }
  private cardImports = new Set<string>();
  private cardChanges = new Map<string, { base: Card[]; ops: ((cards: Card[]) => Card[])[] }>();
  /** For a chapter kept only in memory: the revisions it was saved over (a stored one in this set is its own past). */
  private versions = new StoryVersions();
  destination(row: Chapter) { return this.versions.destination(row); }
  pendingCopy(row: Chapter) { return this.versions.pendingCopy(row, this.mem.chapters); }
  choice(row?: Chapter) { return row && this.versions.choice(row); }
  /** The last stored version of each story this copy read, so a failed write still has the story to add to. */
  private lastStory = new Map<string, Story>();
  private mem = {
    stories: new PendingStories(this.lastStory), chapters: new Map<string, Chapter>(),
    cards: new Map<string, Card[]>(), days: new Set<string>(),
  };
  /** Chapters this copy took out of a list, so an older list held in memory doesn't bring them back. */
  /** Where this copy took each of those chapters out, so a later save with new words puts it back in its place. */
  private get removedAt() { return this.versions.removedAt; }
  private seen = new Map<string, number>();
  private cache: Story[] | null = null;
  private liveSlots = new Map<string, string | null>();
  private swept: Promise<void> | null = null;
  private gen = 0;
  private lastStamp = -Infinity;
  private channel: BroadcastChannel | null = null;
  private listeners = new Set<() => void>();

  constructor(
    readonly name: string,
    readonly liveKey: string,
  ) {
    onClear({ hold: () => Promise.allSettled([...this.link.writes]), clear: () => this.dispose() });
    if (typeof BroadcastChannel !== 'undefined') {
      try {
        this.channel = new BroadcastChannel(name);
        this.channel.onmessage = () => {
          this.drop();
          this.listeners.forEach((f) => f());
        };
      } catch {
        this.channel = null;
      }
    }
    this.link = new IdbLink(name, STORY_DB.version, (db) => {
      const [stories, chapters, ...plain] = STORY_DB.stores;
      if (!db.objectStoreNames.contains(stories)) db.createObjectStore(stories, { keyPath: 'id' });
      if (!db.objectStoreNames.contains(chapters))
        db.createObjectStore(chapters, { keyPath: 'id' }).createIndex(STORY_DB.chapterIndex, 'story');
      for (const s of plain) if (!db.objectStoreNames.contains(s)) db.createObjectStore(s);
    });
  }

  private tx<T>(stores: string[], mode: IDBTransactionMode, fn: (t: IDBTransaction) => Promise<T>) {
    return this.link.tx(stores, mode, fn);
  }

  /** This game's data is being cleared: the database closes so it can go, and nothing stays in memory. */
  private dispose() {
    this.link.close();
    try {
      this.channel?.close();
    } catch {
      /* already closed */
    }
    this.channel = null;
    for (const m of Object.values(this.mem)) m.clear();
    this.versions = new StoryVersions();
    for (const m of [this.cardImports, this.cardChanges, this.lastStory, this.seen]) m.clear();
    this.drop();
  }

  private idbView(t: IDBTransaction): View {
    return diskView(t, this.mem.chapters, this.versions, (id, disk) => this.join(t, disk, this.mem.stories.get(id)));
  }

  private local(id: string) {
    const header = this.mem.stories.join(this.lastStory.get(id), this.mem.stories.get(id), this.versions);
    return this.versions.local(header, this.mem.chapters.values());
  }
  private memView(): View { return memoryView(this.mem, (id) => this.local(id)); }

  private async writeStory<T>(id: string, decide: (v: View, disk?: Story) => Promise<T>, replaced?: Chapter,
    change?: (story?: Story, saved?: Saved) => Story | null | undefined | typeof CANCEL_STORY, plan = this.versions) {
    const r = await this.link.tx(['stories', 'chapters'], 'readwrite', async (t) => {
      const base = this.idbView(t);
      const disk = await req<Story | undefined>(t.objectStore('stories').get(id));
      const header = this.mem.stories.get(id), local = await this.join(t, disk, header, plan);
      const pending = [...this.mem.chapters.values()].filter((c) => c.story === id);
      const pages = await writePages(base, local, pending, plan, (v) => decide(v, disk),
        disk, (updated) => this.stamp(updated), replaced);
      const applied = change?.(pages.next, pages.saved);
      if (applied === CANCEL_STORY) return null;
      const next = applied ??
        (header || pending.length || pages.next !== disk ? pages.next : undefined);
      for (const row of pages.rows.values()) base.putChapter(row);
      if (next) base.putStory(next);
      return { ...pages, next, header, pending, applied };
    }, id);
    if (!r?.v) return null;
    const { result, header, pending, next, saved } = r.v;
    if (next) {
      this.lastStory.set(id, next);
      if (this.mem.stories.get(id) === header) this.mem.stories.delete(id);
      for (const c of pending) if (this.mem.chapters.get(c.id) === c) this.mem.chapters.delete(c.id);
      this.versions.commit(saved);
      for (const c of saved.keys()) {
        for (const key of [this.myLive(c.id), this.versions.mirror(c)?.key]) {
          const l = key && this.readLive(key, c.id);
          if (key && l && this.versions.matches(c, { ...l, key })) this.dropLive(key, c.id, { ...l, key });
        }
      }
    }
    if (!this.pending(id)) this.link.settled(id);
    return { v: result, committed: !!next, applied: r.v.applied };
  }

  private pending(id: string) {
    return this.mem.stories.has(id) || [...this.mem.chapters.values()].some((m) => m.story === id);
  }

  /** The stored story and the one this copy holds in memory as one: the newer one, plus chapters only the other lists. */
  private async join(t: IDBTransaction, disk?: Story, local?: Story, versions = this.versions) {
    if (disk) this.lastStory.set(disk.id, disk);
    await versions.readRemoved(t, disk, local);
    return this.mem.stories.join(disk, local, versions);
  }

  private stamp(...known: (number | undefined)[]) {
    let s = Math.max(Date.now(), this.lastStamp + 1);
    for (const k of known) if (fin(k)) s = Math.max(s, k + 1);
    return (this.lastStamp = s);
  }
  private above(s: number, k: number | undefined) {
    if (fin(k) && k >= s) this.lastStamp = Math.max(this.lastStamp, (s = k + 1));
    return s;
  }
  private note(x: { id: string; updated: number } | undefined | null) {
    if (x && fin(x.updated)) this.seen.set(x.id, Math.max(this.seen.get(x.id) ?? -Infinity, x.updated));
  }

  /** A story for a chapter whose story is gone (deleted elsewhere while it was open), so the chapter stays reachable. */
  private kept(id: string, stamp: number, v: View): Story {
    const notes: Chapter = { id: uid(), story: id, kind: 'notes', title: 'Notes', text: '', updated: stamp, rev: uid() };
    v.putChapter(notes);
    return { id, title: 'Kept story', created: stamp, updated: stamp, rev: uid(), chapters: [], notes: notes.id };
  }

  private drop() { this.cache = null; this.gen++; }
  private changed(announce: boolean) {
    this.drop();
    if (announce)
      try {
        this.channel?.postMessage('changed');
      } catch {
        this.channel = null;
      }
    this.listeners.forEach((f) => f());
  }

  onChange(fn: () => void) {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  }

  private async allStories(): Promise<Story[]> {
    const { stories } = await this.drawingSources();
    for (const s of stories.values()) this.note(s);
    return [...stories.values()];
  }

  async drawingSources() {
    const gen = this.gen;
    const r = await this.tx(this.removedAt.size ? ['stories', 'chapters'] : ['stories'], 'readonly', async (t) => {
      const all = await req<Story[]>(t.objectStore('stories').getAll());
      for (const s of all) await this.versions.readRemoved(t, s, this.mem.stories.get(s.id));
      return all;
    });
    const stories = new Map((r?.v ?? []).map((s) => [s.id, s]));
    for (const s of stories.values()) this.lastStory.set(s.id, s);
    for (const m of this.mem.stories.values()) stories.set(m.id, this.local(m.id) ?? m);
    const reading = [...(r?.v ?? this.lastStory.values()), ...this.mem.stories.values()];
    const pending = [...this.versions.dependencies(this.mem.chapters.values())];
    return { stories, reading, pending, changed: () => !r || gen !== this.gen };
  }

  remember(page: Origin & { picture: string }) {
    for (const { id, choice } of this.versions.dependencies(this.mem.chapters.values()))
      if (id === page.id) Object.assign(choice, { picture: page.picture, previous: page.previous });
    return rememberPicture(this.link, this.mem.stories, this.lastStory, page);
  }

  async list(): Promise<Story[]> {
    if (this.cache) return this.cache;
    const gen = this.gen, fails = this.link.readFails;
    const out = (await this.allStories()).filter((s) => !s.removed).sort((a, b) => b.updated - a.updated);
    if (gen === this.gen && this.link.readFails === fails) this.cache = out;
    return out;
  }

  async removed(): Promise<Story[]> {
    return (await this.allStories()).filter((s) => !!s.removed).sort((a, b) => (b.removed ?? 0) - (a.removed ?? 0));
  }

  async story(id: string, whole = false): Promise<Story | null> {
    if ((whole || this.removedAt.size) && this.pending(id)) {
      const plan = await visitStory(id, this.link, this.mem, this.memView(), (t) => this.idbView(t),
        this.versions, async () => null, true);
      return whole && plan.unread && this.lastStory.has(id) ? null : plan.next ?? null;
    }
    const r = await this.tx(['stories'], 'readonly', (t) => req<Story | undefined>(t.objectStore('stories').get(id)));
    if (r?.v) this.lastStory.set(id, r.v);
    const s = this.mem.stories.join(r?.v, this.mem.stories.get(id), this.versions);
    this.note(s);
    return !r && whole && this.lastStory.has(id) ? null : this.versions.local(s, this.mem.chapters.values()) ?? null;
  }

  async chapter(id: string, owner?: string): Promise<Chapter | null> {
    const r = await this.tx(['chapters'], 'readonly', (t) => req<Chapter | undefined>(t.objectStore('chapters').get(id)));
    const m = this.mem.chapters.get(id);
    this.note(r?.v);
    this.note(m);
    const row = m ? this.versions.resolve(m, r?.v).current : r?.v ?? this.versions.pending(this.mem, id, owner);
    this.versions.remember(row, r?.v);
    return row && (!owner || row.story === owner) ? row : null;
  }

  /** The version written on this device only (never one held in memory), or null when there is none or it can't be read. */
  async onDisk(id: string): Promise<Chapter | null | undefined> {
    const r = await this.tx(['chapters'], 'readonly', (t) => req<Chapter | undefined>(t.objectStore('chapters').get(id)));
    return r ? r.v ?? null : undefined;
  }

  async create(title?: string): Promise<{ story: Story; first: Chapter }> {
    if ((await this.allStories()).length >= STORY_CAP.stories) throw new RangeError('This device already holds as many stories as it can.');
    const now = this.stamp();
    const sid = uid();
    const first: Chapter = { id: uid(), story: sid, kind: 'page', title: 'Chapter 1', text: '', updated: now, rev: uid() };
    const notes: Chapter = { id: uid(), story: sid, kind: 'notes', title: 'Notes', text: '', updated: now, rev: uid() };
    const story: Story = { id: sid, title: storyTitle(title).trim() ? storyTitle(title) : 'Untitled story', created: Date.now(), updated: now, rev: uid(), chapters: [first.id], notes: notes.id };
    const r = await this.link.tx(['stories', 'chapters'], 'readwrite', async (t) => {
      t.objectStore('stories').put(story);
      t.objectStore('chapters').put(first);
      t.objectStore('chapters').put(notes);
    }, sid);
    if (r) this.lastStory.set(sid, story);
    else {
      this.mem.stories.set(sid, story);
      this.mem.chapters.set(first.id, first);
      this.mem.chapters.set(notes.id, notes);
    }
    this.changed(!!r);
    return { story: { ...story, chapters: [...story.chapters] }, first: { ...first } };
  }

  /**
   * A new story with its chapters and notes, written in one go (all of it or none), next to every story already here.
   * Null when this device couldn't write it: then nothing is kept, not even in memory, so it never looks saved.
   */
  async createFrom(s: { title: string; chapters: { title: string; text: string }[]; notes: string }): Promise<Story | null> {
    if ((await this.allStories()).length >= STORY_CAP.stories) throw new RangeError('This device already holds as many stories as it can.');
    if (!s.chapters.length || s.chapters.length > STORY_CAP.chapters) throw new RangeError('A story holds 1 to 300 chapters.');
    const now = this.stamp();
    const sid = uid();
    const chs: Chapter[] = s.chapters.map((c, i) => ({ id: uid(), story: sid, kind: 'page', title: c.title.trim() ? chapterTitle(c.title.trim(), 'page') : `Chapter ${i + 1}`, text: c.text.slice(0, STORY_CAP.text), updated: now, rev: uid() }));
    const notes: Chapter = { id: uid(), story: sid, kind: 'notes', title: 'Notes', text: s.notes.slice(0, STORY_CAP.text), updated: now, rev: uid() };
    const story: Story = { id: sid, title: storyTitle(s.title.trim()) || 'Untitled story', created: Date.now(), updated: now, rev: uid(), chapters: chs.map((c) => c.id), notes: notes.id };
    const r = await this.tx(['stories', 'chapters'], 'readwrite', async (t) => {
      t.objectStore('stories').put(story);
      for (const c of [...chs, notes]) t.objectStore('chapters').put(c);
    });
    if (!r) return null;
    this.lastStory.set(sid, story);
    this.changed(true);
    return { ...story, chapters: [...story.chapters] };
  }

  /** Title and chapter order. If the story changed elsewhere since their bases, their order wins and chapters only it lists are added at the end. */
  async saveStory(s: { id: string; title?: string; chapters?: string[] }): Promise<SaveResult> {
    if (!isObj(s) || !validId(s.id)) throw new RangeError('That story id is not valid.');
    const title = s.title === undefined ? undefined : storyTitle(s.title);
    const order = Array.isArray(s.chapters) ? uniqIds(s.chapters) : [];
    if (s.chapters) await this.versions.accept(this.mem, this.local(s.id));
    const rev = uid();
    let stamp = this.stamp(this.seen.get(s.id), this.mem.stories.get(s.id)?.updated);
    const decide = async (v: View, create: boolean) => {
      const known = await v.story(s.id);
      if (!known && !create) return null;
      stamp = this.above(stamp, known?.updated);
      const stored = known ?? this.kept(s.id, stamp, v);
      const chapters = s.chapters ? order.filter((c) => stored.chapters.includes(c)) : stored.chapters;
      if (s.chapters) chapters.push(...stored.chapters.filter((c) => !chapters.includes(c)));
      const next: Story = { ...stored, title: title ?? stored.title, chapters, updated: stamp, rev };
      v.putStory(next);
      return next;
    };
    const r = await this.writeStory(s.id, (v) => decide(v, true));
    if (!r) await decide(this.memView(), !this.link.there());
    this.note({ id: s.id, updated: stamp });
    this.changed(!!r);
    return { stored: r ? 'wrote' : 'failed', id: s.id, rev, updated: stamp };
  }

  /**
   * Their chapter. Lands under its own id unless the version stored (or held in memory) is one their editor never had
   * (not in bases), or opts.copy asks for it: then the stored one stays as it is and theirs becomes a new chapter
   * "(kept copy)" right after it. A page taken out of the list comes back when the save brings new words.
   */
  async saveChapter(c: Pick<Chapter, 'id' | 'story' | 'kind' | 'title' | 'text'>, bases: string[],
    opts?: { copy?: Mirror }): Promise<SaveResult & { chapter: Chapter; header?: Story }> {
    if (!isObj(c) || !validId(c.id) || !validId(c.story)) throw new RangeError('That chapter id is not valid.');
    if (typeof c.text !== 'string' || c.text.length > STORY_CAP.text) throw new RangeError('That chapter is longer than this device can keep in one piece.');
    const kind: Chapter['kind'] = c.kind === 'notes' ? 'notes' : 'page', title = chapterTitle(c.title, kind);
    const given = Array.isArray(bases) ? bases : [], baseSet = new Set(given), slot = this.live(c.id), rev = uid();
    const owned = slot?.bases.join() === given.filter(validId).slice(-64).join() ? slot : undefined;
    await this.versions.accept(this.mem, this.local(c.story), c.id, baseSet);
    const memC = this.mem.chapters.get(c.id);
    let stamp = this.stamp(this.seen.get(c.id), memC?.updated);
    let prior: Chapter | undefined;
    const decide = async (v: View, versions: (Chapter | undefined)[], stored: boolean, hasDb: boolean) => {
      const relevant = versions.filter((x): x is Chapter => !!x && !this.versions.removed(x));
      const conflict = opts?.copy || relevant.some((x) => x.story !== c.story || !baseSet.has(x.rev));
      const prev = relevant.reduce<Chapter | undefined>((a, x) => newer(a, x), undefined);
      for (const x of versions) stamp = this.above(stamp, x?.updated);
      let story = await v.story(c.story);
      if (!story && (stored || !hasDb)) {
        story = this.kept(c.story, stamp, v);
        if (kind === 'page' && !conflict) story.chapters.push(c.id);
      }
      if (!conflict) {
        const row = { id: c.id, story: c.story, kind, title, text: c.text, updated: stamp, rev };
        v.putChapter(row, replaced);
        // (prev is unknown only when the stored version couldn't be read: then nothing is assumed to have changed)
        const next = story && this.versions.withPage(story, row, prev, stored);
        if (next && next !== story) {
          // taken out of the list while an editor still had it open: new words bring it back
          v.putStory({ ...next, updated: Math.max(next.updated, stamp), rev: uid() });
        } else if (story) v.putStory(stored ? { ...story, updated: Math.max(story.updated, stamp) } : story);
        return row;
      }
      const id = await this.versions.freeId(c.id, v);
      const row: Chapter = { id, story: c.story, kind: 'page', title: keptTitle(title),
        text: c.text, updated: stamp, rev };
      v.putChapter(row, replaced);
      if (!story) return row;
      const list = [...story.chapters];
      placeCopies(list, c.id, [id]);
      v.putStory({ ...story, chapters: list, updated: Math.max(story.updated, stamp), rev: uid() });
      return row;
    };
    const replaced = memC && !this.versions.removed(memC) && baseSet.has(memC.rev) ? memC : undefined;
    const r = await this.writeStory(c.story, async (v) => {
      const { disk, mem } = await v.versions(c.id);
      if (disk && mem && mem === replaced && this.versions.continues(mem, disk)) baseSet.add(disk.rev);
      if (disk && baseSet.has(disk.rev)) prior = disk;
      return decide(v, [disk, mem], true, true);
    }, replaced);
    const chapter = r ? r.v : opts?.copy && replaced && this.versions.matches(replaced, opts.copy) ? replaced :
      await decide(this.memView(), [prior, memC], false, this.link.there());
    if (!r && chapter !== replaced) this.versions.edit(chapter, memC, baseSet, c.id, opts?.copy, owned);
    this.note(chapter);
    this.changed(!!r);
    return { stored: !r ? 'failed' : chapter.id === c.id ? 'wrote' : 'copied', id: chapter.id, rev, updated: stamp,
      chapter, header: r ? this.lastStory.get(c.story) : undefined };
  }

  /** Runs a change to one story's record (removal, put back, chapter list) in one transaction, or in memory. */
  private async mutate(id: string, fn: (s: Story, stamp: number, saved?: Saved) => Story | null | undefined,
    publish?: (durable: boolean) => boolean, plan?: StoryVersions, read?: (v: View) => Promise<void>) {
    const rev = uid();
    let stamp = this.stamp(this.seen.get(id), this.mem.stories.get(id)?.updated);
    let cancelled = false;
    const apply = (cur?: Story, saved?: Saved): Story | typeof CANCEL_STORY => {
      if (!cur) { cancelled = true; return CANCEL_STORY; }
      stamp = this.above(stamp, cur.updated);
      const next = fn({ ...cur, chapters: [...cur.chapters] }, stamp, saved);
      if (next === undefined) return cur;
      if (!next) { cancelled = true; return CANCEL_STORY; }
      return { ...next, updated: stamp, rev };
    };
    const r = await this.writeStory(id, read ?? (async () => undefined), undefined, apply, plan);
    if (!r && cancelled) return;
    const next = r ? r.applied : apply(this.local(id));
    if (next === CANCEL_STORY || (next && publish && !publish(!!r))) return;
    if (!r && next) this.mem.stories.set(id, next);
    if (!next && !r?.committed) return;
    this.note({ id, updated: stamp });
    this.changed(!!r);
    return next;
  }

  remove(id: string) { return this.mutate(id, (s) => ({ ...s, removed: Date.now() })); }

  putBack(id: string) {
    return this.mutate(id, (s) => {
      if (!s.removed) return null;
      const next = { ...s };
      delete next.removed;
      return next;
    });
  }

  /** Deletes a removed story and its chapters for good. Does nothing to a story that isn't in the Removed list. */
  async deleteForever(id: string) {
    const cur = await this.story(id);
    if (!cur?.removed) return;
    const gone = new Set<string>();
    const r = await this.tx(['stories', 'chapters', 'cards'], 'readwrite', async (t) => {
      const keys = await req<IDBValidKey[]>(t.objectStore('chapters').index('story').getAllKeys(id));
      for (const k of keys) {
        if (typeof k === 'string') gone.add(k);
        t.objectStore('chapters').delete(k);
        t.objectStore('cards').delete(k);
      }
      for (const c of [...cur.chapters, cur.notes])
        if (c && !gone.has(c) && (await req<IDBValidKey | undefined>(t.objectStore('chapters').getKey(c))) === undefined) {
          gone.add(c);
          t.objectStore('cards').delete(c);
        }
      t.objectStore('stories').delete(id);
    });
    for (const ch of [...this.mem.chapters.values()])
      if (ch.story === id) {
        gone.add(ch.id);
        this.mem.chapters.delete(ch.id);
        this.mem.cards.delete(ch.id);
        this.cardImports.delete(ch.id);
        this.cardChanges.delete(ch.id);
      }
    this.mem.stories.delete(id);
    if (r) this.link.settled(id);
    this.lastStory.delete(id);
    // the player chose to delete the story, so its chapters' mirrors go too; a failed delete leaves it stored, mirrors and all
    if (r || !this.link.there()) {
      const index = this.liveIndex();
      for (const c of gone) this.liveSlots.delete(c);
      for (const c of gone) for (const l of index.get(c) ?? []) this.dropLive(l.key, c);
    }
    this.changed(!!r);
  }

  async addChapter(storyId: string, title?: string): Promise<Chapter> {
    const cur = await this.story(storyId, true);
    if (!cur) throw new RangeError('That story is not on this device.');
    await this.versions.accept(this.mem, this.local(storyId));
    if (cur.chapters.length >= STORY_CAP.chapters) throw new RangeError('This story already holds as many chapters as it can.');
    const rev = uid();
    let stamp = this.stamp(cur.updated);
    const ch: Chapter = { id: uid(), story: storyId, kind: 'page', title: '', text: '', updated: stamp, rev: uid() };
    const decide = async (v: View) => {
      const s = (await v.story(storyId)) ?? cur;
      stamp = this.above(stamp, s.updated);
      ch.title = typeof title === 'string' && title.trim() ? chapterTitle(title, 'page') : `Chapter ${s.chapters.length + 1}`;
      ch.updated = stamp;
      v.putChapter(ch);
      const next = { ...s, chapters: [...s.chapters, ch.id], updated: stamp, rev };
      v.putStory(next);
      return next;
    };
    const r = await this.writeStory(storyId, decide);
    if (!r) await decide(this.memView());
    this.note(ch);
    this.changed(!!r);
    return { ...ch };
  }

  private removalContext(): StoryRemovalContext {
    return {
      mem: this.mem, versions: this.versions, local: (id) => this.local(id), onDisk: (id) => this.onDisk(id),
      chapter: (id) => this.chapter(id), mutate: (...change) => this.mutate(...change),
      mark: (chapterId, removal, discard) => {
        const m = this.versions.mirror(removal.chapter), key = m?.key ?? this.myLive(chapterId);
        const fails = this.link.readFails, old = !discard && m ? { ...m, discarded: removal.token } : null;
        const l = canWrite() && (this.readLive(key) ?? old);
        const next = l && this.versions.marking({ ...l, key }, removal, discard);
        if (l === false || this.link.readFails > fails) return false;
        try { if (next) setStored(key, next); return true; } catch { return false; }
      },
    };
  }
  /** Takes a page out of the story's list; the chapter itself stays and putBackChapter returns it. Notes can't be removed. */
  removeChapter(storyId: string, chapterId: string, shown?: Chapter) {
    return removeStoryChapter(this.removalContext(), storyId, chapterId, shown);
  }
  putBackChapter(storyId: string, chapterId: string, index: number) {
    return putBackStoryChapter(this.removalContext(), storyId, chapterId, index);
  }
  /** Places a drawing above a page (its Art room id), or with null takes it off. Read and written in one go, so a page another tab gave a drawing keeps it. */
  async setDrawing(storyId: string, chapterId: string, drawingId: string | null, page?: Chapter) {
    await this.versions.accept(this.mem, this.local(storyId), chapterId);
    const picture = await selection(this.name, drawingId);
    return this.mutate(storyId, (s, at, saved) => {
      if (!saved && page && this.mem.chapters.get(page.id) === page) {
        this.versions.choose(page, { id: drawingId, at, picture });
        return;
      }
      const target = page && (saved?.get(page) ?? this.destination(page));
      return place(s, target?.id ?? chapterId, drawingId, at, picture);
    });
  }

  private pendingCards(id: string, disk: Card[]) {
    const pending = this.cardChanges.get(id);
    if (!pending) return mergeCards(disk, this.mem.cards.get(id) ?? []);
    const merged = mergeCards(disk, pending.base);
    return { ...merged, cards: pending.ops.reduce((cards, fn) => fn(cards), merged.cards) };
  }

  async cards(chapterId: string): Promise<Card[]> {
    const m = this.mem.cards.get(chapterId);
    if (m && !this.cardImports.has(chapterId)) return m.map((c) => ({ ...c, ...(c.sel ? { sel: { ...c.sel } } : {}) }));
    const r = await this.tx(['cards'], 'readonly', (t) => req<unknown>(t.objectStore('cards').get(chapterId)));
    const disk = Array.isArray(r?.v) ? r.v.map(cleanCard).filter((c): c is Card => !!c) : [];
    const list = m ? this.pendingCards(chapterId, disk).cards : disk;
    return list.map((c) => ({ ...c, ...(c.sel ? { sel: { ...c.sel } } : {}) }));
  }

  async changeCards(chapterId: string, fn: (stored: Card[]) => Card[]): Promise<Card[] | null> {
    if (!validId(chapterId)) return null;
    const clean = (cards: Card[]) => {
      const list = cards.map(cleanCard).filter((c): c is Card => !!c);
      if (list.length <= STORY_CAP.cards) return list;
      const keep = new Set([...list].sort((a, b) => b.t - a.t).slice(0, STORY_CAP.cards));
      return list.filter((c) => keep.has(c));
    };
    const seen: { list?: Card[] } = {};
    const r = await this.tx(['cards'], 'readwrite', async (t) => {
      const store = t.objectStore('cards');
      const raw = await req<unknown>(store.get(chapterId));
      const disk = Array.isArray(raw) ? raw.map(cleanCard).filter((c): c is Card => !!c) : [];
      const memory = this.mem.cards.get(chapterId);
      const list = clean(fn(memory ? this.pendingCards(chapterId, disk).cards : disk));
      seen.list = list;
      store.put(list, chapterId);
      return list;
    });
    if (r) {
      this.mem.cards.delete(chapterId);
      this.cardImports.delete(chapterId);
      this.cardChanges.delete(chapterId);
      return r.v;
    }
    const memory = this.mem.cards.get(chapterId) ?? [];
    const pending = this.cardChanges.get(chapterId) ?? { base: memory, ops: [] };
    pending.ops.push((cards) => clean(fn(cards)));
    this.cardChanges.set(chapterId, pending);
    const list = clean(fn(memory));
    this.mem.cards.set(chapterId, list);
    this.cardImports.add(chapterId);
    return seen.list ?? null;
  }

  /**
   * A chapter's unsaved words as the player types, written at once (localStorage is synchronous) so a crash or a killed app
   * loses nothing. One slot per page load and chapter (`<liveKey>.<load id>.<chapter id>`), so moving to another chapter
   * or another tab never writes over or clears one. False when it couldn't be written (storage full, more than a
   * chapter holds, or LIVE_CAP mirrors already waiting): nothing is cut short or pushed out, the caller says so.
   */
  setLive(l: Live): boolean {
    if (cleared()) return false;
    try {
      if (!isObj(l) || !validId(l.chapter) || typeof l.text !== 'string' || l.text.length > STORY_CAP.text) return false;
      const bases = (Array.isArray(l.bases) ? l.bases : []).filter(validId).slice(-64);
      const key = this.myLive(l.chapter), known = this.liveSlots.has(l.chapter), fails = this.link.readFails;
      const prior = this.readLive(key, l.chapter);
      if (this.link.readFails > fails) return false;
      const carried = prior?.discarded && prior.text === l.text && prior.bases.length === bases.length
        && prior.bases.every((base, i) => bases[i] === base) ? prior.discarded : undefined;
      const discarded = carried ?? this.versions.discardToken({ ...l, bases });
      const keep = prior && this.versions.independent(this.mem.chapters.values(), { ...prior, key }, bases);
      const branch = keep && `${this.liveKey}.${LOAD}.${uid()}.${l.chapter}`;
      const keys = keep || (!prior && !known) ? this.liveKeys() : [];
      if (!keys || keys.length >= LIVE_CAP || (branch && keys.includes(branch))) return false;
      const out = JSON.stringify(marked({ chapter: l.chapter, text: l.text, bases,
        t: liveTime(stampOf(fin(l.t) ? l.t : Date.now()), !!discarded) }));
      const save = () => { setStored(branch ?? key, out);
        if (branch && keep && prior) this.versions.own(keep, { ...prior, key });
        if (this.liveSlots.get(l.chapter) === null) this.liveSlots.delete(l.chapter); };
      if (branch) this.liveSlots.set(l.chapter, branch);
      else if (!prior && !known) this.liveSlots.set(l.chapter, null);
      if (!canWrite()) {
        // a clear is checking its Save Crystal: the mirror is written once it lets go
        write(() => { try { save(); } catch { /* the chapter's own save still holds the words */ } }); return true;
      }
      save(); return true;
    } catch { return false; }
  }
  private myLive(chapterId: string) { return this.liveSlots.get(chapterId) ?? `${this.liveKey}.${LOAD}.${chapterId}`; }
  private isLiveKey(k: string) { return k.startsWith(`${this.liveKey}.`); }
  /** Every mirror slot of this store, from any page load. */
  private liveKeys(): string[] | null {
    const keys = readLiveKeys(this.liveKey);
    if (!keys) this.link.readFails++;
    return keys;
  }
  /** One mirror slot, if it holds a mirror of this chapter (of any chapter when none is named). */
  private readLive(key: string, chapterId?: string): Live | null {
    try {
      const raw = localStorage.getItem(key);
      const x: unknown = raw && JSON.parse(raw);
      // words mirrored before this device's latest clear (by a copy held up as it mirrored them) are cleared data
      if (raw && fromBefore(x)) return dropBefore(key, raw), null;
      return decodeLive(x, chapterId, STORY_CAP.text, validId, stampOf);
    } catch {
      this.link.readFails++;
      return null;
    }
  }
  /** Every mirror of this store by chapter, each slot read once. */
  private liveIndex() {
    const out = new Map<string, Mirror[]>();
    const keys = this.liveKeys();
    if (!keys) return out;
    for (const key of keys) {
      const l = this.readLive(key);
      if (l) out.set(l.chapter, [...(out.get(l.chapter) ?? []), { ...l, key }]);
    }
    return out;
  }

  /** This page load's mirror of the chapter, or null. */
  live(chapterId: string): Mirror | null {
    const key = this.myLive(chapterId), l = this.readLive(key, chapterId);
    return l && { ...l, key };
  }

  /** Every mirror of the chapter, from any page load (this load's first), each with its key. */
  lives(chapterId: string): Mirror[] {
    const keys = this.liveKeys();
    if (!keys) return [];
    const mine = this.myLive(chapterId);
    keys.sort((a, b) => (a === mine ? -1 : b === mine ? 1 : 0));
    const out: Mirror[] = [];
    for (const k of keys) {
      const l = this.readLive(k, chapterId);
      if (l && !this.versions.covered(this.mem.chapters.values(), { ...l, key: k })) out.push({ ...l, key: k });
    }
    return out;
  }

  /** Clears this page load's mirror of the chapter (never another load's), when given only if it holds exactly `text`. */
  clearLive(chapterId: string, text?: string) {
    const l = this.live(chapterId);
    if (l && (text === undefined || l.text === text)) this.dropLive(l.key, chapterId, l);
  }

  /**
   * Once a chapter is open: drops every mirror of it whose words are stored now, and any other load's mirror that this
   * load's own mirror already holds word for word (built on all of its bases).
   */
  settleLives(chapterId: string, stored: string | null) {
    const mine = this.live(chapterId), pending = this.mem.chapters.get(chapterId);
    for (const l of this.lives(chapterId)) {
      if (pending && this.versions.matches(pending, l)) continue;
      const held = !!mine && l.key !== mine.key && l.text === mine.text && l.bases.every((b) => mine.bases.includes(b));
      if ((stored !== null && l.text === stored) || held) this.dropLive(l.key, chapterId, l);
    }
  }

  /**
   * Once per page load, when the Story Room opens: drops every mirror another load left whose words are stored now,
   * so mirrors nobody reopens never fill the LIVE_CAP slots. A mirror whose chapter isn't stored here, or can't be read
   * right now, stays: it may be the only copy of their words.
   */
  sweepLives(): Promise<void> {
    this.swept ??= (async () => {
      const own = `${this.liveKey}.${LOAD}.`;
      for (const [chapterId, ls] of this.liveIndex()) {
        const theirs = ls.filter((l) => !l.key.startsWith(own));
        if (!theirs.length) continue;
        const stored = await this.onDisk(chapterId);
        if (!stored) continue;
        for (const l of theirs) if (l.text === stored.text || l.discarded) this.dropLive(l.key, chapterId, l);
      }
    })().catch(() => undefined);
    return this.swept;
  }

  /** The version of a chapter this copy holds only in memory (a write that failed), or null. */
  unsaved(id: string, owner?: string): Chapter | null {
    const m = this.versions.pending(this.mem, id, owner);
    return m && (!owner || (m.story === owner && !this.versions.imported(m))) ? { ...m } : null;
  }

  /** Clears one mirror slot if it still holds this chapter (and, when given, exactly this text). */
  dropLive(key: string, chapterId: string, expected?: Mirror) {
    try { if (!this.isLiveKey(key)) return;
      write(() => { const l = this.readLive(key, chapterId);
        if (!l || (expected && (expected.key !== key || !sameLive(l, expected)))) return;
        removeStored(key);
        const slot = this.liveSlots.get(chapterId), base = `${this.liveKey}.${LOAD}.${chapterId}`;
        const fails = this.link.readFails;
        if ((!slot && key === base) || (slot && slot !== base && !this.readLive(slot, chapterId)
          && !this.readLive(base, chapterId) && this.link.readFails === fails)) this.liveSlots.delete(chapterId);
      });
    } catch { /* nothing to clear */ }
  }

  async markOpened(day: string) {
    if (!validDay(day)) return;
    this.mem.days.add(day);
    await this.tx(['days'], 'readwrite', async (t) => void t.objectStore('days').put(Date.now(), day));
  }

  async openedDays(): Promise<string[]> {
    const r = await this.tx(['days'], 'readonly', (t) => req<IDBValidKey[]>(t.objectStore('days').getAllKeys()));
    const days = new Set(this.mem.days);
    for (const k of r?.v ?? []) if (validDay(k)) days.add(k);
    return [...days].sort();
  }

  /**
   * Every story and chapter, removed ones included, read fresh. Where this copy holds a version in memory that differs
   * from the stored one and isn't built on it, both go out: the newer under its id, the other as a "(kept copy)".
   */
  async exportAll(): Promise<{ stories: Story[]; chapters: Chapter[]; cards: Record<string, Card[]>; incomplete: boolean }> {
    this.drop();
    const fails = this.link.readFails;
    const r = await this.tx(['stories', 'chapters', 'cards'], 'readonly', (t) => Promise.all([
      req<Story[]>(t.objectStore('stories').getAll()),
      req<Chapter[]>(t.objectStore('chapters').getAll()),
      req<IDBValidKey[]>(t.objectStore('cards').getAllKeys()),
      req<unknown[]>(t.objectStore('cards').getAll()),
    ]));
    const [ds, dc, cardKeys, cardValues] = r?.v ?? [[], [], [], []];
    const cards = new Map<string, Card[]>();
    let cardIncomplete = false;
    cardKeys.forEach((k, i) => {
      const value = cardValues[i];
      if (!validId(k) || !Array.isArray(value)) { cardIncomplete = true; return; }
      const merged = mergeCards([], value);
      cards.set(k, merged.cards);
      cardIncomplete ||= merged.skipped > 0;
    });
    for (const [k, v] of this.mem.cards) {
      if (this.cardImports.has(k)) {
        const merged = this.pendingCards(k, cards.get(k) ?? []);
        cards.set(k, merged.cards);
        cardIncomplete ||= merged.skipped > 0;
      } else cards.set(k, v);
    }
    const stories = new Map(ds.map((s) => [s.id, s]));
    const after = new Map<string, string[]>();
    const plan = await exportPages(dc, stories, this.mem, this.versions, this.liveIndex());
    const { chapters } = plan;
    for (const [id, lives] of plan.lives) {
      let original = chapters.get(id);
      const orphan = !original;
      if (!original) {
        const existing = [...stories.values()];
        const parent = existing.find((s) => s.notes === id || s.chapters.includes(id)) ?? (stories.size >= STORY_CAP.stories ? existing.find((s) => !s.removed) ?? existing[0] : undefined);
        const base = `${id.slice(0, 30)}~live`;
        let sid = base, n = 0;
        while (stories.has(sid)) sid = `${base}~${++n}`;
        let notes = `${id.slice(0, 28)}~notes`;
        n = 0;
        while (chapters.has(notes)) notes = `${id.slice(0, 28)}~notes~${++n}`;
        const updated = stampOf(Math.max(...lives.map((l) => l.t)));
        if (parent) {
          sid = parent.id;
          stories.set(sid, { ...parent, chapters: parent.notes === id || parent.chapters.includes(id) ? [...parent.chapters] : [...parent.chapters, id], removed: undefined, updated: Math.max(parent.updated, updated), rev: uid() });
        } else {
          stories.set(sid, { id: sid, title: 'Kept story', created: updated, updated, rev: uid(), chapters: [id], notes });
          chapters.set(notes, { id: notes, story: sid, kind: 'notes', title: 'Notes', text: '', updated, rev: uid() });
        }
        const kind = parent?.notes === id ? 'notes' : 'page';
        original = { id, story: sid, kind, title: kind === 'notes' ? 'Notes' : 'Chapter', text: '', updated, rev: uid() };
        chapters.set(id, original);
      }
      const texts = new Set([original.text]);
      let recovered = false;
      for (const l of [...lives].sort((a, b) => b.t - a.t || a.key.localeCompare(b.key))) {
        if (texts.has(l.text)) continue;
        texts.add(l.text);
        const updated = stampOf(Math.max(l.t, original.updated + 1));
        const rev = `live~${updated.toString(36)}`;
        if (!recovered && (l.bases.includes(original.rev) || orphan)) {
          chapters.set(id, { ...original, text: l.text, updated, rev });
          recovered = true;
        } else {
          const base = `${id.slice(0, 20)}~live${updated.toString(36)}`;
          let kid = base, n = 0;
          while (chapters.has(kid)) kid = `${base.slice(0, 34)}~${++n}`;
          chapters.set(kid, { ...original, id: kid, kind: 'page', title: keptTitle(original.title), text: l.text, updated, rev });
          after.set(id, [...(after.get(id) ?? []), kid]);
        }
      }
    }
    for (const [orig, kids] of after) {
      const sid = chapters.get(orig)?.story;
      const s = sid ? stories.get(sid) : undefined;
      if (!s) continue;
      const list = [...s.chapters];
      placeCopies(list, orig, kids);
      stories.set(s.id, { ...s, chapters: list });
    }
    return {
      stories: [...stories.values()].map((s) => ({ ...s, chapters: [...s.chapters] })).sort((a, b) => a.created - b.created || (a.id < b.id ? -1 : 1)),
      chapters: [...chapters.values()].map((c) => ({ ...c })).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)),
      cards: Object.fromEntries(cards),
      incomplete: this.link.readFails > fails || cardIncomplete,
    };
  }

  /**
   * Adds stories from a Save Crystal. Never removes and never overwrites silently: a chapter from the file that is newer
   * and reads differently takes its place and the version here stays as a "(kept copy)" right after it; an older or
   * identical one changes nothing, whatever kind of chapter it is. Every version written gets a fresh rev, so an editor
   * still holding the file's rev keeps a copy instead of writing over it. The file's Notes pointer is used only when it
   * names a notes chapter of that story in the same file. Story lists and drawings are united, the newer title (and drawing on a page both give one) wins. Counts are per story; skipped counts the
   * unreadable entries (and chapters whose story is in neither place); unsaved counts stories from the file that live
   * only in memory on this device for now.
   */
  async importAll(raw: unknown, links: ArtRestore | null) { return (await this.bring(raw, false, links)).out; }

  /**
   * What Restore would leave out of a Save Crystal's stories on this device as it is now: the same decisions importAll
   * makes, with nothing written. all counts every entry it would skip. Apart from the ones the file itself can't give
   * (unreadable, past a cap), here counts the ones that clash with this device (a page whose id belongs to another story
   * here, cards past what a page holds next to the ones here) and lost the pages whose story is in neither the file nor
   * this device, so all = file's own + here + lost.
   */
  async skips(raw: unknown): Promise<{ all: number; here: number; lost: number }> {
    const { out, file, lost } = await this.bring(raw, true);
    return { all: out.skipped, here: Math.max(0, out.skipped - file - lost), lost };
  }

  /** A view that reads through to base and keeps what a restore would write in memory, so a dry run decides alike. */
  private dryView(base: View, over: { stories: Map<string, Story>; chapters: Map<string, Chapter> }): View {
    return {
      story: async (id) => over.stories.get(id) ?? base.story(id),
      versions: async (id) => {
        const v = await base.versions(id);
        const o = over.chapters.get(id);
        return o ? { disk: o, mem: v.mem } : v;
      },
      taken: async (id, except) =>
        (!!over.chapters.get(id) && over.chapters.get(id) !== except) || await base.taken(id, except),
      putStory: (s) => void over.stories.set(s.id, s),
      putChapter: (c) => void over.chapters.set(c.id, c),
    };
  }

  /**
   * importAll, or with dry its decisions only. Dry runs only: file counts the entries skipped for the file's own sake,
   * lost the pages skipped because their story is in neither the file nor this device.
   */
  private async bring(raw: unknown, dry: boolean, links?: ArtRestore | null) {
    const out = { added: 0, updated: 0, unchanged: 0, skipped: 0, unsaved: 0 };
    let file = 0, lost = 0, wrote = false;
    /** skipped for the file's own sake: the cards a page's list can't give even with no cards here */
    let fileCards = 0;
    if (!isObj(raw)) return { out, file, lost };
    if (!dry) this.drop();
    const over = { stories: new Map<string, Story>(), chapters: new Map<string, Chapter>() };
    const { stories: fileStories, skipped } = links?.headers ?? storyHeaders(raw);
    const rc = Array.isArray(raw.chapters) ? raw.chapters : [];
    const maxCh = STORY_CAP.stories * (STORY_CAP.chapters + 2);
    file += skipped + Math.max(0, rc.length - maxCh);
    const missing = missingPictures(this.name);
    if (!dry && links) this.versions.redirect(this.mem.chapters.values(), links);
    if (!dry) for (const s of fileStories.values()) await translate(s, missing, links);
    const byStory = new Map<string, Map<string, Chapter>>();
    for (const x of rc.slice(0, maxCh)) {
      const c = cleanChapter(x);
      if (!c) { file++; continue; }
      const m = byStory.get(c.story) ?? new Map<string, Chapter>();
      byStory.set(c.story, m);
      const had = m.get(c.id);
      if (!had || c.updated > had.updated) m.set(c.id, c);
    }
    const ids = [...new Set([...fileStories.keys(), ...byStory.keys(), ...(links?.stories ?? [])])];
    let mirrors: Map<string, Mirror[]> | null = null;
    for (const sid of ids) {
      const fs = fileStories.get(sid);
      const fcs = [...(byStory.get(sid)?.values() ?? [])];
      const saved = new Map<string, Chapter>();
      // the file's Notes pointer counts only when it names a notes chapter of this story in the same file
      const fileNotes = fs?.notes && fcs.some((c) => c.id === fs.notes && c.kind === 'notes') ? fs.notes : '';
      const fileList = fs ? fs.chapters.filter((c) => c !== fileNotes) : fcs.filter((c) => c.kind === 'page').map((c) => c.id);
      const merge = async (v: View, unread = false) => {
        const local = await v.story(sid);
        if (!local && !fs) return { result: 'orphan' as const, n: fcs.length, written: new Map<string, Set<string>>() };
        let skipped = 0;
        let changed = false;
        const after: [string, string[]][] = [];
        const known = new Set<string>();
        /** The texts this restore wrote for each chapter id from the file (under that id or as its kept copy). */
        const written = new Map<string, Set<string>>();
        const mark = (id: string, text: string) => written.set(id, (written.get(id) ?? new Set()).add(text));
        const notesId = local ? local.notes : fileNotes;
        const extraNotes = local && fileNotes && fileNotes !== local.notes ? fileNotes : '';
        let extraAdded = false;
        for (const fc of fcs) {
          const { disk, mem } = await v.versions(fc.id);
          if (disk) saved.set(fc.id, disk);
          const prior = saved.get(fc.id);
          const lc = newer(prior, mem);
          if ((prior && prior.story !== sid) || (mem && mem.story !== sid)) {
            skipped++;
            continue;
          }
          if (!lc) {
            // the file's own Notes, when this story already has Notes here, comes in as a page (only if it says anything)
            if (fc.id === extraNotes && !fc.text) continue;
            known.add(fc.id);
            const kind = fc.id === notesId ? 'notes' : 'page';
            const title = fc.id === extraNotes ? keptTitle(fc.title) : fc.title;
            v.putChapter(this.versions.incoming({ ...fc, kind, title, rev: importRev() }, prior, unread));
            mark(fc.id, fc.text);
            if (fc.id === extraNotes) extraAdded = true;
            changed = true;
            continue;
          }
          known.add(fc.id);
          if (fc.text !== lc.text && fc.updated > lc.updated) {
            // the stored version and the one in memory are two versions: each text that differs from the file's is kept
            // as its own copy, written in this same transaction before the file's text takes the id
            const incoming = { ...fc, kind: lc.kind, rev: importRev() };
            const copies = await this.versions.replace(v, incoming, prior, mem, unread);
            for (const copy of copies) mark(fc.id, copy.text);
            mark(fc.id, fc.text);
            after.push([fc.id, copies.map((c) => c.id)]);
            changed = true;
          }
        }
        let next: Story;
        if (!local) {
          const notes = fileNotes && known.has(fileNotes) ? fileNotes : '';
          next = { ...fs!, chapters: fileList.filter((c) => known.has(c) && c !== notes), notes };
          if (!next.notes) {
            const n: Chapter = { id: uid(), story: sid, kind: 'notes', title: 'Notes', text: '', updated: next.updated, rev: uid() };
            v.putChapter(n);
            next.notes = n.id;
          }
          changed = true;
        } else {
          next = { ...local, chapters: [...local.chapters] };
          const add = fileList.filter((c) => known.has(c) && c !== local.notes && c !== extraNotes && !next.chapters.includes(c));
          if (extraAdded && !next.chapters.includes(extraNotes)) add.push(extraNotes);
          if (add.length) {
            next.chapters.push(...add);
            changed = true;
          }
          // drawings as the title: the file's for pages with none here, and in place of these when the file's story is newer
          if (mergePictures(next, fs, links)) changed = true;
          if (fs && fs.updated > local.updated) {
            if (fs.title !== local.title) changed = true;
            next.title = fs.title;
            if (local.removed && !fs.removed) {
              changed = true;
              delete next.removed;
            }
            next.updated = fs.updated;
          }
        }
        for (const [orig, kids] of after) placeCopies(next.chapters, orig, kids);
        if (!dry && changed && local) next = { ...next, rev: uid(), updated: this.stamp(next.updated, local.updated) };
        if (changed) v.putStory(next);
        return { result: !local ? ('added' as const) : changed ? ('updated' as const) : ('unchanged' as const), n: skipped, written };
      };
      if (dry) {
        const r = await this.tx(['stories', 'chapters'], 'readonly', (t) => merge(this.dryView(this.idbView(t), over)));
        const res = r ? r.v : await merge(this.dryView(this.memView(), over));
        out.skipped += res.n;
        if (res.result === 'orphan') lost += res.n;
        continue;
      }
      const r = await this.writeStory(sid, (v) => merge(v));
      const res = r ? r.v : (await visitStory(sid, this.link, this.mem, this.memView(),
        (t) => this.idbView(t), this.versions, merge)).result;
      out.skipped += res.n;
      if (res.result === 'orphan') continue;
      out[r?.committed && res.result === 'unchanged' ? 'updated' : res.result]++;
      if (r?.committed) {
        wrote = true;
        // a version held only in memory (and a mirror of it) goes only once this restore put that exact text on disk
        for (const fc of fcs) {
          const w = res.written.get(fc.id);
          if (!w) continue;
          const ls = (mirrors ??= this.liveIndex()).get(fc.id) ?? [];
          for (const l of ls) if (w.has(l.text)) this.dropLive(l.key, fc.id, l);
        }
      }
      if (!r || this.pending(sid)) out.unsaved++;
    }
    if (isObj(raw.cards)) {
      const { lists, skipped } = cardLists(raw.cards);
      file += skipped;
      // a dry run reads every card list here in one go: a file can name thousands of pages
      const here = dry && lists.length
        ? await this.tx(['cards'], 'readonly', async (t) => {
            const store = t.objectStore('cards');
            const [keys, values] = await Promise.all([req<IDBValidKey[]>(store.getAllKeys()), req<unknown[]>(store.getAll())]);
            return new Map(keys.map((k, i) => [String(k), values[i]]));
          })
        : null;
      for (const [id, list] of lists) {
        const plan = (disk: unknown) => {
          const local = Array.isArray(disk) ? disk.map(cleanCard).filter((c): c is Card => !!c) : [];
          const memory = this.mem.cards.get(id);
          const pending = memory && !this.cardImports.has(id)
            ? { cards: memory, skipped: 0 } : this.pendingCards(id, local);
          return { ...mergeCards(pending.cards, list), pendingSkipped: pending.skipped };
        };
        if (dry) {
          const r = here && plan(here.v.get(id));
          out.skipped += r ? r.skipped + r.pendingSkipped : mergeCards(await this.cards(id), list).skipped;
          fileCards += mergeCards([], list).skipped;
          continue;
        }
        const r = await this.tx(['cards'], 'readwrite', async (t) => {
          const store = t.objectStore('cards');
          const merged = plan(await req<unknown>(store.get(id)));
          store.put(merged.cards, id);
          return merged;
        });
        if (r) {
          if (r.v.pendingSkipped) out.unsaved++;
          else {
            this.mem.cards.delete(id);
            this.cardImports.delete(id);
            this.cardChanges.delete(id);
          }
          out.skipped += r.v.skipped + r.v.pendingSkipped;
          wrote = true;
        } else {
          const explicitPending = this.mem.cards.has(id) && !this.cardImports.has(id);
          const merged = mergeCards(await this.cards(id), list);
          this.mem.cards.set(id, merged.cards);
          const pending = this.cardChanges.get(id);
          if (pending) pending.ops.push((cards) => mergeCards(cards, list).cards);
          if (!explicitPending) this.cardImports.add(id);
          out.skipped += merged.skipped;
          out.unsaved++;
        }
      }
    }
    out.skipped += file;
    if (!dry) this.changed(wrote);
    // a card the file can't give counts once, as the file's (a list here can only add to what is left out)
    return { out, file: file + Math.min(fileCards, out.skipped - file - lost), lost };
  }
}

const stores = new Map<string, StoryStore>();
/** One store per storage key, so the lab never touches their real stories. */
export function storyStore(key: string) {
  let s = stores.get(key);
  if (!s) stores.set(key, (s = new StoryStore(`${key}${BESIDE.story}`, `${key}${BESIDE.storyLive}`)));
  return s;
}

/**
 * The first time the player opens their stories on a day: +10 XP, once (the event id is the day, so two open copies can't both
 * add it). The day is also kept with their stories, so a day whose event went missing (a build that didn't know story
 * events dropped them) is added back on the next open. Returns the XP added for today (10 or 0).
 */
export function creditStory(app: App): number {
  const st = app.store;
  st.sync();
  const today = st.today();
  const has = (day: string) => st.state.events.some((e) => e.id === `story-${day}` || (e.k === 'story' && e.day === day));
  let got = 0;
  if (!has(today)) {
    st.add('story', 10, { id: `story-${today}`, day: today });
    got = 10;
  }
  const s = storyStore(st.key);
  void (async () => {
    await s.markOpened(today);
    const missing = (await s.openedDays()).filter((d) => !has(d));
    if (!missing.length) return;
    st.sync();
    const now = st.now();
    for (const day of missing) if (!has(day)) st.state.events.push({ id: `story-${day}`, t: now, day, k: 'story', xp: 10 });
    st.state.events.sort((a, b) => a.t - b.t);
    st.save();
  })().catch(() => undefined);
  return got;
}
