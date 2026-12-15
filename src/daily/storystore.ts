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
import {
  fileStory, observed, PendingStories, storyChanges, untouched, wholeStory, type Evidence, type Restore,
} from './story-ownership';
import { Erasures } from './story-erasure';
import type { App } from './app';
import type { ArtRestore } from './art-restore';
import {
  diskView, exportPages, memoryView, putBackStoryChapter, type Removal,
  removeStoryChapter, keepPage, StoryVersions, visitStory, writePages, type Saved, type StoryRemovalContext,
} from './story-write';
import {
  activeMirrors, decodeLive, resolveEdit, editDraft, fileChapter, fileDestinations, fileDrafts, MirrorFailures,
  fileHeader, mergedChapters, sweepMirrors, planMirror, recordDrafts, renamePage, replaces, sameLive, settleDrafts,
  type Mirror,
} from './story-draft';
import {
  cleanChoices, mergePictures, missingPictures, place, rememberPicture, selection, storyHeaders, translate,
  type Choices,
} from './story-art';
import type { Origin } from './art-identity';
import {
  CardLists, cardLists, cardTarget, readCardMoves, type CardChange, type CardOwner, type CardRead,
} from './story-card-list';
export { cleanCard, skippedCards } from './story-card-list';
import { uid, validDay } from './store';
import { IdbLink, req } from './idb-link';
import { BESIDE, STORY_DB } from '../core/stored-names';
import {
  canWrite, cleared, dropBefore, fromBefore, onClear, removeStored, write,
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
  receipts?: [string, string][];
  edits?: [string, string, string][];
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
  story?: string;
  source?: string;
  parent?: string;
  work?: string;
  workPage?: string;
  version?: string;
  prior?: [string, string][];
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
export const validId = (x: unknown): x is string => typeof x === 'string' && ID.test(x);
export const stampOf = (x: unknown, fallback = 0) => (fin(x) ? Math.max(0, Math.min(MAX_STAMP, x)) : fallback);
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
  library?: IDBObjectStore;
  planned?: Map<string, Chapter>;
  story(id: string): Promise<Story | undefined>;
  /** The stored version and this copy's memory version apart (no stored one when the database can't be used). */
  versions(id: string): Promise<{ disk?: Chapter; mem?: Chapter; stored?: Chapter }>;
  taken(id: string, except?: Chapter): Promise<boolean>;
  putStory(s: Story): void;
  putChapter(c: Chapter, source?: Chapter, prior?: Chapter): void;
}

export class StoryStore {
  private link: IdbLink;
  private erasures: Erasures;
  get persistent() { return this.writingSaved && !this.mem.cards.pending && !this.versions.transfers.size; }
  get writingSaved() {
    return this.link.persistent && !this.stories.size && !this.pages.size &&
      !this.restores.deferred.size && !this.mirrorFailures.pending;
  }
  set persistent(value: boolean) { this.link.persistent = value; }
  get fails() { return this.link.readFails; }
  /** For a chapter kept only in memory: the revisions it was saved over (a stored one in this set is its own past). */
  private versions = new StoryVersions();
  destination(row: Chapter) { return this.versions.destination(row); }
  pendingCopy(row: Chapter) { return this.versions.pendingCopy(row); }
  address(row: Chapter) { return this.versions.address(row) ?? row; }
  choice(row: Chapter) { return this.versions.choice(this.address(row)); }
  /** The last stored version of each story this copy read, so a failed write still has the story to add to. */
  private stories = new PendingStories();
  private lastStory = this.stories.latest;
  private restores = this.stories.restores;
  private unwritten = new Set<string>();
  private pages = new Map<string, Chapter>();
  private cardsForVisit(): CardLists {
    return new CardLists(this.versions, this.pages, this.stories, async (story) => {
      const result = await this.writeStory(story.id, async () => null, undefined, this.versions, story);
      if (result?.committed) this.changed(true);
    }, (id) => this.abandon(id), this.cardsChanged.bind(this));
  }
  private mem = { stories: this.stories, chapters: this.pages, cards: this.cardsForVisit(), days: new Set<string>() };
  /** Chapters this copy took out of a list, so an older list held in memory doesn't bring them back. */
  /** Where this copy took each of those chapters out, so a later save with new words puts it back in its place. */
  private get removedAt() { return this.versions.removedAt; }
  private seen = new Map<string, number>();
  private liveSlots = new Map<string, string>();
  private captured = new Map<string, Mirror>();
  private mirrorFailures = new MirrorFailures();
  private swept: Promise<void> | null = null;
  private gen = 0;
  private lastStamp = -Infinity;
  private channel: BroadcastChannel | null = null;
  private listeners = new Set<() => void>();
  private cardListeners = new Set<(page: string, source?: CardRead) => void>();

  constructor(readonly name: string, readonly liveKey: string) {
    if (typeof BroadcastChannel !== 'undefined') {
      try {
        this.channel = new BroadcastChannel(name);
        this.channel.onmessage = ({ data }) => {
          if (isObj(data) && typeof data.page === 'string') this.cardsChanged(data.page);
          else this.changed(false);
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
    this.erasures = new Erasures(liveKey, this.link);
    const stop = this.mem.cards.watch(this.link);
    onClear({ hold: () => Promise.allSettled([...this.link.writes]), clear: () => { stop?.(); this.dispose(); } });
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
    this.mirrorFailures = new MirrorFailures();
    this.mem.cards = this.cardsForVisit();
    for (const m of [this.captured, this.unwritten, this.lastStory, this.seen, this.liveSlots]) m.clear();
    this.drop();
  }

  private idbView(t: IDBTransaction): View {
    return diskView(t, this.pages, this.versions, (id, disk) => this.join(t, id, disk));
  }

  private local(id: string) {
    const header = this.mem.stories.join(this.lastStory.get(id), this.mem.stories.get(id), this.versions);
    return this.versions.local(header, this.mem.chapters.values());
  }
  private memView(): View { return memoryView(this.mem, (id) => this.local(id)); }

  private async writeStory<T>(id: string, decide: (v: View, saved: Saved) => Promise<T>,
    change?: (story?: Story, saved?: Saved) => Story | null | undefined | typeof CANCEL_STORY,
    plan = this.versions, retry?: Restore, file?: Restore) {
    let owner = this.mem.cards.owner(id, undefined, id);
    if (!retry && !file && this.restores.deferred.size) await this.mem.cards.prepare();
    const r = await this.link.tx(['stories', 'chapters'], 'readwrite', async (t) => {
      const base = this.idbView(t);
      const disk = await req<Story | undefined>(t.objectStore('stories').get(id));
      const local = await this.join(t, id, disk);
      if (!disk && local && await req(t.objectStore('stories').count()) >= STORY_CAP.stories) return null;
      const header = this.stories.get(id);
      if (file ? file.seen.changed : !owner.active || !local) return null;
      if (file) owner = this.mem.cards.owner(id, undefined, id);
      const claim = this.restores.pending.get(id), editVersion = claim?.editVersion;
      if (retry && (claim !== retry || retry.seen.changed || !header)) return null;
      const pending = [...this.mem.chapters.values()].filter((c) => c.story === id);
      const pages = await writePages(base, local, pending, plan, decide,
        disk, (updated) => this.stamp(updated));
      if (cleared() || !owner.active || file?.seen.changed || retry && (this.restores.pending.get(id) !== retry ||
        retry.seen.changed || retry.editVersion !== editVersion ||
        this.stories.get(id) !== header || pending.some((c) => this.pages.get(c.id) !== c || !pages.saved.has(c))))
        return null;
      const applied = change?.(pages.next, pages.saved);
      if (applied === CANCEL_STORY) return null;
      const selected = applied ?? (header || pending.length || pages.next !== disk ? pages.next : undefined);
      const next = selected && { ...selected };
      const cleanup = next && recordDrafts(next, disk, plan, pages, (key) => this.snapshot(key));
      if (next) this.mem.cards.record(next, disk, plan, pages.moves);
      for (const row of pages.rows.values()) base.putChapter(row);
      if (next) base.putStory(next);
      return { ...pages, next, header, pending, applied, cleanup, claim, editVersion };
    }, id);
    if (!r?.v || cleared() || !owner.active) return null;
    const { result, header, pending, next, saved, claim } = r.v;
    if (next) {
      this.unwritten.delete(id);
      if (!next.removed) this.link.settled('erase:' + id);
      if (file) file.seen = this.restores.track(observed(id, next));
      this.mem.cards.observe(id, next, true);
      if (claim?.editVersion !== r.v.editVersion) this.stories.edited(claim);
      else if (this.stories.get(id) === header) this.stories.delete(id);
      for (const c of pending) if (saved.has(c) && this.mem.chapters.get(c.id) === c) this.mem.chapters.delete(c.id);
      this.versions.commit(saved);
      this.mirrorFailures.settle(id, r.v.rows, saved);
      for (const key of r.v.rows.keys()) this.versions.moves.delete(key);
      this.versions.associate(id, r.v.moves);
      for (const l of r.v.cleanup ?? []) this.dropLive(l);
      await this.mem.cards.flush(this.link, this.versions, next);
    }
    if (!this.pending(id)) this.link.settled(id);
    return { v: result, committed: !!next, applied: r.v.applied };
  }
  pending(id: string) {
    return this.mem.stories.has(id) || [...this.mem.chapters.values()].some((m) => m.story === id);
  }

  /** The stored story and the one this copy holds in memory as one: the newer one, plus chapters only the other lists. */
  private async join(t: IDBTransaction, id: string, disk?: Story) {
    this.mem.cards.observe(id, disk);
    const local = this.stories.get(id);
    await this.versions.readRemoved(t, disk, local);
    return this.mem.stories.join(disk, local, this.versions);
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
  private abandon(story: string) {
    this.mirrorFailures.settle(story);
    this.link.settled('erase:' + story);
    this.unwritten.delete(story);
    this.stories.detach(story, this.pages, this.versions, () => this.kept(uid(), this.stamp(), this.memView()));
    for (const [key, slot] of this.captured) if (slot.story === story) this.captured.delete(key);
    this.link.settled(story);
    this.drop();
  }
  private kept(id: string, stamp: number, v: View): Story {
    const notes: Chapter = { id: uid(), story: id, kind: 'notes', title: 'Notes', text: '', updated: stamp, rev: uid() };
    v.putChapter(notes);
    return { id, title: 'Kept story', created: stamp, updated: stamp, rev: uid(), chapters: [], notes: notes.id };
  }
  private drop() { this.gen++; }
  private announce(message: 'changed' | { page: string }) {
    try { this.channel?.postMessage(message); }
    catch { this.channel = null; }
  }
  private changed(announce: boolean) {
    this.drop();
    if (announce) this.announce('changed');
    this.listeners.forEach((f) => f());
  }
  private cardsChanged(page: string, announce = false, source?: CardRead) {
    if (announce) this.announce({ page });
    this.cardListeners.forEach(fn => fn(page, source));
  }
  onCards(fn: (page: string, source?: CardRead) => void) {
    this.cardListeners.add(fn);
    return () => void this.cardListeners.delete(fn);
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
    if (this.restores.deferred.size) await this.mem.cards.prepare();
    const gen = this.gen;
    const r = await this.link.tx(this.removedAt.size ? ['stories', 'chapters'] : ['stories'], 'readonly', async (t) => {
      const all = await req<Story[]>(t.objectStore('stories').getAll()).then(this.mem.cards.verify);
      for (const s of all) await this.versions.readRemoved(t, s, this.mem.stories.get(s.id));
      return all;
    });
    const stories = new Map((r?.v ?? []).map((s) => [s.id, s]));
    for (const m of this.stories.values()) if (r || !this.lastStory.has(m.id)) stories.set(m.id, this.local(m.id) ?? m);
    for (const s of stories.values()) if (s.removed && (r || this.unwritten.has(s.id))) {
      stories.set(s.id, this.mem.stories.rememberRemoval(s));
    }
    const reading = [...(r?.v ?? this.lastStory.values()), ...this.mem.stories.values()];
    const pending = [...this.versions.dependencies(this.mem.chapters.values())];
    return { stories, reading, pending, changed: () => !r || gen !== this.gen };
  }

  remember(page: Origin & { picture: string }) {
    for (const { id, choice } of this.versions.dependencies(this.mem.chapters.values()))
      if (id === page.id) Object.assign(choice, { picture: page.picture, previous: page.previous });
    return rememberPicture(this.link, this.mem.stories, this.lastStory, page, this.mem.cards.verify);
  }
  async list(): Promise<Story[]> {
    return (await this.allStories()).filter((s) => !s.removed).sort((a, b) => b.updated - a.updated);
  }
  async removed(): Promise<Story[]> {
    return (await this.allStories()).filter((s) => !!s.removed).sort((a, b) => (b.removed ?? 0) - (a.removed ?? 0));
  }
  async story(id: string, whole = false): Promise<Story | null> {
    if (this.restores.deferred.size) await this.mem.cards.prepare();
    if (whole || this.pending(id)) {
      const plan = await visitStory(id, this.link, this.mem, this.memView(), (t) => this.idbView(t),
        this.versions, async (view) => { if (whole) await wholeStory(view, id); }, true);
      return !plan || plan.unread && this.lastStory.has(id) ? null : plan.next ?? null;
    }
    return this.storedStory(id);
  }
  async storyWithNotes(id: string, notes: string) {
    const pending = this.restores.deferred.size || this.pending(id);
    const header = await (pending ? this.story(id) : this.storedStory(id, true));
    return header && !header.removed && header.notes === notes ? header : null;
  }
  private async storedStory(id: string, withNotes = false) {
    const stores = withNotes ? ['stories', 'chapters'] : ['stories'];
    const r = await this.link.tx(stores, 'readonly', async (t) => {
      const header = await req<Story | undefined>(t.objectStore('stories').get(id));
      this.mem.cards.observe(id, header);
      if (withNotes && header?.notes && !header.removed) {
        const disk = await req<Chapter | undefined>(t.objectStore('chapters').get(header.notes));
        this.versions.show(header, new Map(), new Map([[header.notes, { disk }]]));
      }
      return header;
    });
    this.note(r?.v);
    return r?.v ?? null;
  }
  private async storedChapter(id: string) {
    const r = await this.link.tx(['chapters'], 'readonly', (t) =>
      req<Chapter | undefined>(t.objectStore('chapters').get(id)));
    return r ? r.v ?? null : undefined;
  }
  async notes(owner: string, id: string) {
    const header = await this.storyWithNotes(owner, id);
    if (!header) return;
    const row = await this.chapter(id, owner, header);
    return row?.kind === 'notes' ? row : undefined;
  }
  async chapter(id: string, owner?: string, header?: Story): Promise<Chapter | null | undefined> {
    const first = !owner && !this.mem.chapters.has(id) ? this.storedChapter(id) : undefined;
    const sid = owner ?? this.mem.chapters.get(id)?.story ?? (await first)?.story;
    if (sid && this.pending(sid) && !this.versions.shown(header)) {
      header = await this.story(sid) ?? undefined;
      if (!header) return;
    }
    const visible = this.versions.shown(header), m = this.mem.chapters.get(id);
    const pending = m && (!owner || m.story === owner) && !this.versions.removed(m) ? m : undefined;
    const row = visible?.has(id) ? visible.get(id) ?? null : pending ?? await (first ?? this.storedChapter(id));
    this.note(row);
    if (row && !visible?.has(id) && row !== m) this.versions.remember(row, row);
    return row && owner && row.story !== owner ? undefined : row;
  }

  /** The version written on this device only (never one held in memory), or null when there is none or it can't be read. */
  onDisk(id: string) { return this.storedChapter(id); }

  async create(title?: string): Promise<{ story: Story; first: Chapter }> {
    const now = this.stamp();
    const sid = uid();
    const first: Chapter = { id: uid(), story: sid, kind: 'page', title: 'Chapter 1', text: '', updated: now, rev: uid() };
    const notes: Chapter = { id: uid(), story: sid, kind: 'notes', title: 'Notes', text: '', updated: now, rev: uid() };
    const story: Story = { id: sid, title: storyTitle(title).trim() ? storyTitle(title) : 'Untitled story', created: Date.now(), updated: now, rev: uid(), chapters: [first.id], notes: notes.id };
    const r = await this.stories.create(this.link, story, [first, notes], true);
    if (r) this.mem.cards.observe(sid, story, true);
    else if (!cleared()) {
      this.unwritten.add(sid);
      this.mem.stories.set(sid, story);
      this.restores.pending.set(sid, { id: sid, seen: observed(sid), creation: true });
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
    if (!s.chapters.length || s.chapters.length > STORY_CAP.chapters) throw new RangeError('A story holds 1 to 300 chapters.');
    const now = this.stamp();
    const sid = uid();
    const chs: Chapter[] = s.chapters.map((c, i) => ({ id: uid(), story: sid, kind: 'page', title: c.title.trim() ? chapterTitle(c.title.trim(), 'page') : `Chapter ${i + 1}`, text: c.text.slice(0, STORY_CAP.text), updated: now, rev: uid() }));
    const notes: Chapter = { id: uid(), story: sid, kind: 'notes', title: 'Notes', text: s.notes.slice(0, STORY_CAP.text), updated: now, rev: uid() };
    const story: Story = { id: sid, title: storyTitle(s.title.trim()) || 'Untitled story', created: Date.now(), updated: now, rev: uid(), chapters: chs.map((c) => c.id), notes: notes.id };
    const r = await this.stories.create(this.link, story, [...chs, notes]);
    if (!r) return null;
    this.mem.cards.observe(sid, story, true);
    this.changed(true);
    return { ...story, chapters: [...story.chapters] };
  }

  /** Title and chapter order. If the story changed elsewhere since their bases, their order wins and chapters only it lists are added at the end. */
  async saveStory(s: { id: string; title?: string; chapters?: string[] },
    intent: CardOwner | string[] = this.mem.cards.owner(s.id, undefined, s.id), base?: Story): Promise<SaveResult> {
    if (!isObj(s) || !validId(s.id)) throw new RangeError('That story id is not valid.');
    const owner = Array.isArray(intent) ? this.mem.cards.owner(s.id, undefined, s.id) : intent;
    if (Array.isArray(intent)) base = this.local(s.id);
    const title = s.title === undefined ? undefined : storyTitle(s.title);
    const order = Array.isArray(s.chapters) ? uniqIds(s.chapters) : undefined;
    const rev = uid();
    let stamp = this.stamp(this.seen.get(s.id), this.mem.stories.get(s.id)?.updated);
    const decide = async (v: View) => {
      const stored = await v.story(s.id);
      if (!owner.active || !stored) throw new Error('The story changed while saving.');
      stamp = this.above(stamp, stored.updated);
      const next = { ...stored, ...storyChanges(stored, title, order, base), updated: stamp, rev };
      v.putStory(next);
      return next;
    };
    if (!owner.active || owner.story !== s.id || Array.isArray(intent) && (!base || !intent.includes(base.rev)))
      throw new Error('The story changed while saving.');
    const claim = this.restores.pending.get(s.id), local = this.stories.get(s.id);
    if (untouched(claim) && local) {
      const patch = storyChanges(local, title, order, base);
      if (patch.title === local.title && patch.chapters.every((id, i) => id === local.chapters[i]))
        return { stored: 'failed', id: s.id, rev: local.rev, updated: local.updated };
    }
    const r = await this.writeStory(s.id, decide);
    if (!r) {
      await decide(this.memView());
      this.stories.edited(claim);
    }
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
    opts?: { copy?: Mirror; recover?: Mirror; moved?: Mirror; titleBase?: string; from?: Chapter; work?: string;
      mirrorBases?: string[] },
    owner = this.mem.cards.owner(c.id, undefined, c.story)
  ): Promise<SaveResult & { chapter: Chapter; header?: Story }> {
    if (!isObj(c) || !validId(c.id) || !validId(c.story)) throw new RangeError('That chapter id is not valid.');
    if (typeof c.text !== 'string' || c.text.length > STORY_CAP.text) throw new RangeError('That chapter is longer than this device can keep in one piece.');
    const kind: Chapter['kind'] = c.kind === 'notes' ? 'notes' : 'page', title = chapterTitle(c.title, kind);
    const given = Array.isArray(bases) ? bases : [], baseSet = new Set(given), rev = uid();
    const key = this.myLive(c.id), matched = editDraft(c, (opts?.mirrorBases ?? given).filter(validId).slice(-64),
      opts?.work, key, this.snapshot(key), this.captured.get(key));
    const recovered = opts?.recover?.text === c.text ? opts.recover : undefined;
    const owned = opts?.copy ?? recovered ?? matched.owned;
    const prior = opts?.from && opts.from.id === c.id && opts.from.story === c.story && baseSet.has(opts.from.rev)
      ? opts.from : undefined;
    let stamp = this.stamp(this.seen.get(c.id), this.mem.chapters.get(c.id)?.updated);
    const rename = kind === 'page' && opts?.titleBase !== undefined && !opts.copy && !opts.recover && !opts.moved
      && opts.work === undefined && prior?.text === c.text;
    let refused = false;
    const decide = async (v: View, saved: Saved, unread = false) => {
      if (rename) {
        const row = !refused && owner.active && owner.story === c.story && prior?.kind === 'page' &&
          prior.title === opts.titleBase &&
          await renamePage(v, this.versions, prior, title, rev, stamp, unread);
        refused = !row;
        return row || undefined;
      }
      const edit = await resolveEdit(v, saved, this.versions, this.pages, c, baseSet, prior, owned);
      const { story, replaced, base, based, id, target, exact, relevant } = edit;
      if (exact && target && target.text === owned?.text && (opts?.copy || opts?.recover)) return target;
      for (const x of edit.candidates) stamp = this.above(stamp, x?.updated);
      const input = { ...c, title, updated: stamp, rev };
      const name = base ? this.versions.title(input, base, opts?.titleBase, prior) : title;
      const page = { id, story: c.story, kind: target?.kind ?? kind, title: name, text: c.text, updated: stamp, rev };
      const conflict = opts?.copy || edit.conflict;
      if (!story || !owner.active) throw new Error('The story changed while saving.');
      const prev = relevant.reduce<Chapter | undefined>((a, x) => newer(a, x), undefined);
      const row = conflict ? await keepPage(v, page, story, this.versions, owned) : page;
      this.versions.edit(row, conflict ? undefined : prev, based, id, owned, opts);
      if (matched.ack && !owned && !opts?.moved) this.versions.acknowledge(row, matched.ack);
      if (opts?.moved && !owned) this.versions.own(row, opts.moved);
      if (conflict) return row;
      const updated = Math.max(story.updated, page.updated);
      v.putChapter(page, replaced, prev);
      // (prev is unknown only when the stored version couldn't be read: then nothing is assumed to have changed)
      const next = this.versions.withPage(story, page, prev, !unread);
      if (next && next !== story) {
        // taken out of the list while an editor still had it open: new words bring it back
        v.putStory({ ...next, updated, rev: uid() });
      } else v.putStory({ ...story, updated });
      return page;
    };
    if (!owner.active) throw new Error('The story changed while saving.');
    const claim = this.restores.pending.get(c.story), local = this.pages.get(c.id);
    if (!rename && untouched(claim) && !opts?.copy && local?.story === c.story && baseSet.has(local.rev)
      && local.title === title && local.text === c.text)
      return { stored: 'failed', id: c.id, rev: local.rev, updated: local.updated, chapter: local };
    const r = await this.writeStory(c.story, decide, () => refused ? CANCEL_STORY : undefined);
    const chapter = r ? r.v : !refused && owner.active && (await visitStory(c.story, this.link, this.mem,
      this.memView(), (t) => this.idbView(t), this.versions, (v, unread, saved) => decide(v, saved, unread)))?.result;
    if (refused && !this.pending(c.story)) this.link.settled(c.story);
    if (!chapter || !owner.active) throw new Error('The story changed while saving.');
    if (!r) this.stories.edited(claim);
    else if (this.mirrorFailures.pending) this.mirrorFailures.settle(c.story, new Map([[c.id, chapter]]));
    this.note(chapter);
    this.changed(!!r);
    return { stored: !r ? 'failed' : chapter.id === c.id ? 'wrote' : 'copied', id: chapter.id,
      rev: chapter.rev, updated: chapter.updated, chapter, header: r ? this.lastStory.get(c.story) : undefined };
  }

  /** Runs a change to one story's record (removal, put back, chapter list) in one transaction, or in memory. */
  private async mutate(id: string, fn: (s: Story, stamp: number, saved?: Saved) => Story | null | undefined,
    publish?: (durable: boolean) => boolean, plan?: StoryVersions, read?: (v: View) => Promise<void>) {
    const rev = uid();
    let stamp = this.stamp(this.seen.get(id), this.mem.stories.get(id)?.updated);
    const owner = this.mem.cards.owner(id, undefined, id);
    let cancelled = false;
    const apply = (cur?: Story, saved?: Saved): Story | typeof CANCEL_STORY => {
      if (!cur) { cancelled = true; return CANCEL_STORY; }
      stamp = this.above(stamp, cur.updated);
      const next = fn({ ...cur, chapters: [...cur.chapters] }, stamp, saved);
      if (next === undefined) return cur;
      if (!next) { cancelled = true; return CANCEL_STORY; }
      return { ...next, updated: stamp, rev };
    };
    const claim = this.restores.pending.get(id);
    const r = await this.writeStory(id, read ?? (async () => undefined), apply, plan);
    if (!owner.active || !r && cancelled) return;
    const next = r ? r.applied : apply(this.local(id));
    if (next === CANCEL_STORY || (next && publish && !publish(!!r))) return;
    if (!r && next) {
      this.mem.stories.set(id, next);
      this.stories.edited(claim);
    }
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
  async deleteForever(id: string, shown?: Story, intent?: { active(): boolean; confirm(): Promise<boolean> }) {
    const cur = shown ?? (await this.removed()).find((row) => row.id === id);
    const seen = cur && this.mem.stories.removal(cur);
    if (!cur?.removed || cur.id !== id || !seen) return false;
    await this.erasures.reconcile();
    const result = await this.mem.cards.erase(this.link, cur, seen.disk, {
      erasures: this.erasures, unwritten: () => !seen.disk && this.unwritten.has(id) && !this.link.writes.size,
      confirm: intent?.confirm,
      active: () => !!this.mem.stories.removal(cur) && (!intent || intent.active()),
      mirrors: () => [...this.liveIndex(true, false).values()].flat(),
    });
    if (!result) return result;
    this.unwritten.delete(id);
    this.mem.stories.delete(id);
    this.mirrorFailures.settle(id);
    this.link.settled(id);
    // the player chose to delete the story, so its chapters' mirrors go too; a failed delete leaves it stored, mirrors and all
    for (const [key, slot] of this.captured) if (slot.story === id) this.captured.delete(key);
    this.changed(result.stored);
    return true;
  }

  async addChapter(storyId: string, title?: string): Promise<Chapter> {
    const owner = this.mem.cards.owner(storyId, undefined, storyId);
    const cur = await this.story(storyId);
    if (!cur || cur.removed || !owner.active) throw new RangeError('That story is not on this device.');
    if (cur.chapters.length >= STORY_CAP.chapters) throw new RangeError('This story already holds as many chapters as it can.');
    const rev = uid();
    let stamp = this.stamp(cur.updated);
    const ch: Chapter = { id: uid(), story: storyId, kind: 'page', title: '', text: '', updated: stamp, rev: uid() };
    const decide = async (v: View) => {
      const s = await v.story(storyId);
      if (!owner.active || !s || s.removed) throw new Error('The story changed while saving.');
      stamp = this.above(stamp, s.updated);
      ch.title = typeof title === 'string' && title.trim() ? chapterTitle(title, 'page') : `Chapter ${s.chapters.length + 1}`;
      ch.updated = stamp;
      v.putChapter(ch);
      const next = { ...s, chapters: [...s.chapters, ch.id], updated: stamp, rev };
      v.putStory(next);
      return next;
    };
    const claim = this.restores.pending.get(storyId);
    const r = await this.writeStory(storyId, decide);
    if (!r) {
      await decide(this.memView());
      this.stories.edited(claim);
    }
    this.note(ch);
    this.changed(!!r);
    return { ...ch };
  }

  private removalContext(): StoryRemovalContext {
    return {
      mem: this.mem, versions: this.versions, local: (id) => this.local(id), onDisk: (id) => this.onDisk(id),
      mutate: (...change) => this.mutate(...change),
      mark: (id, removal, discard) => this.versions.mark(id, removal, discard, this.myLive(id),
        (key) => this.snapshot(key), () => (this.liveKeys()?.slots.length ?? LIVE_CAP) < LIVE_CAP),
    };
  }
  /** Takes a page out of the story's list; the chapter itself stays and putBackChapter returns it. Notes can't be removed. */
  removeChapter(storyId: string, chapterId: string, shown?: Chapter) {
    return removeStoryChapter(this.removalContext(), storyId, chapterId, shown);
  }
  putBackChapter(storyId: string, action: Removal) {
    return putBackStoryChapter(this.removalContext(), storyId, action);
  }
  /** Places a drawing above a page (its Art room id), or with null takes it off. Read and written in one go, so a page another tab gave a drawing keeps it. */
  async setDrawing(storyId: string, chapterId: string, drawingId: string | null, page?: Chapter) {
    const owner = this.mem.cards.owner(storyId, undefined, storyId);
    const picture = await selection(this.name, drawingId);
    if (!owner.active || cleared()) return;
    return this.mutate(storyId, (s, at, saved) => {
      const target = page && this.versions.address(page, saved);
      if (page && (!target || target.story !== storyId || this.versions.removed(target))) return null;
      const id = target?.id ?? chapterId;
      if (!s.chapters.includes(id)) return null;
      if (drawingId === null && untouched(this.restores.pending.get(storyId))) return null;
      if (!saved && target && this.mem.chapters.get(target.id) === target) {
        this.versions.choose(target, { id: drawingId, at, picture });
        return;
      }
      return place(s, id, drawingId, at, picture);
    });
  }

  onCardMove(fn: () => void) {
    const { listeners } = this.versions.moves;
    listeners.add(fn);
    return () => void listeners.delete(fn);
  }
  get cardRevision() { return this.versions.moves.revision; }
  cardOwner(id: string, row?: Chapter, card?: Card, story = row?.story, work?: string) {
    const current = row && this.address(row);
    const key = current && this.mem.chapters.get(current.id) === current
      ? this.versions.cardsFor(current) : current?.id ?? id;
    return this.mem.cards.owner(work && story ? `${story}:${id}:${work}` : key, card, story);
  }
  cardId(id: string | CardOwner) {
    const { moves } = this.versions;
    return typeof id === 'string' ? cardTarget(id, moves) : cardTarget(id.key, moves, id.story);
  }

  get cardStatus() { return this.mem.cards.status; }
  saveCards = (event?: Event) => this.mem.cards.drain(this.link, !!event);
  editCard(ref: CardOwner, card: Card) { this.mem.cards.edit(this.link, ref, card); }
  async cards(id: string, state?: CardRead) {
    return (await this.mem.cards.list(this.link, this.versions.moves, id, state)).cards;
  }
  async changeCards(id: string | CardOwner, fn: CardChange | ((stored: Card[]) => Card[]), state?: CardRead) {
    if (cleared() || !(typeof id === 'string' ? validId(id) : id.active)) return null;
    return (await this.mem.cards.write(this.link, this.versions.moves, id, fn, { state })).cards ?? null;
  }

  /**
   * A chapter's unsaved words as the player types, written at once (localStorage is synchronous) so a crash or a killed app
   * loses nothing. One slot per page load and chapter (`<liveKey>.<load id>.<chapter id>`), so moving to another chapter
   * or another tab never writes over or clears one. False when it couldn't be written (storage full, more than a
   * chapter holds, or LIVE_CAP mirrors already waiting): nothing is cut short or pushed out, the caller says so.
   */
  setLive(l: Live, page?: Chapter, moved?: Mirror, owner?: CardOwner): boolean {
    if (cleared()) return false;
    try {
      if (!isObj(l) || !validId(l.chapter) || typeof l.text !== 'string' || l.text.length > STORY_CAP.text) return false;
      const current = { ...l, bases: (Array.isArray(l.bases) ? l.bases : []).filter(validId).slice(-64) };
      if (owner && !owner.active) return false;
      const key = this.myLive(current.chapter), fails = this.link.readFails;
      const prior = this.readLive(key, current.chapter);
      if (this.link.readFails > fails) return false;
      const plan = planMirror(current, key, prior, page, moved, this.versions, this.pages, this.captured,
        () => `${this.liveKey}.${LOAD}.${uid()}.${current.chapter}`);
      if (!plan) return false;
      const branch = plan === true ? undefined : plan.branch;
      const keys = branch || !prior ? this.liveKeys()?.slots : [];
      if (!keys || keys.length >= LIVE_CAP || (branch && keys.includes(branch))) return false;
      if (!canWrite()) {
        // a clear is checking its Save Crystal: the mirror is written once it lets go
        write(() => {
          if ((!owner || owner.active) && !this.setLive(current, page, moved, owner))
            this.mirrorFailures.record(current, false);
        });
        return !cleared();
      }
      if (plan !== true) {
        current.t = stampOf(fin(current.t) ? current.t : Date.now());
        plan.save();
        if (branch) this.liveSlots.set(current.chapter, branch);
      }
      this.mirrorFailures.record(current, true);
      return true;
    } catch { return false; }
  }
  private myLive(chapterId: string) { return this.liveSlots.get(chapterId) ?? `${this.liveKey}.${LOAD}.${chapterId}`; }
  private isLiveKey(k: string) { return k.startsWith(`${this.liveKey}.`); }
  /** Every mirror slot of this store, from any page load. */
  private liveKeys() {
    const index = this.erasures.inventory(), keys = index?.slots;
    if (keys) for (const key of this.captured.keys()) if (!keys.includes(key)) this.captured.delete(key);
    return index;
  }
  /** One mirror slot, if it holds a mirror of this chapter (of any chapter when none is named). */
  private readLive(key: string, chapterId?: string, sweep = false, markers?: string[]) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw || this.erasures.hidden(key, raw, markers)) return null;
      const x: unknown = JSON.parse(raw);
      // words mirrored before this device's latest clear (by a copy held up as it mirrored them) are cleared data
      if (fromBefore(x)) return sweep ? (dropBefore(key, raw), null) : null;
      const live = decodeLive(x, chapterId, STORY_CAP.text, validId, stampOf);
      return live && { ...live, raw };
    } catch {
      this.link.readFails++;
      return null;
    }
  }
  private snapshot(key: string) {
    if (!this.isLiveKey(key)) return null;
    const fails = this.fails, slot = this.readLive(key);
    return fails === this.fails ? slot : undefined;
  }

  /** Every mirror of this store by chapter, each slot read once. */
  private liveIndex(all = false, sweep = all) {
    const index = this.liveKeys();
    return activeMirrors(index?.slots ?? [], (key) => this.readLive(key, undefined, sweep, index?.markers), all);
  }

  /** This page load's mirror of the chapter, or null. */
  live(chapterId: string): Mirror | null {
    const key = this.myLive(chapterId), l = this.snapshot(key), captured = this.captured.get(key);
    if (l === undefined) return null;
    return l && (!captured || sameLive(l, captured)) ? { ...l, key } : null;
  }

  /** Every mirror of the chapter, from any page load (this load's first), each with its key. */
  lives(chapterId: string) {
    const mine = this.myLive(chapterId);
    return [...this.liveIndex(true).values()].flat().filter((l) => l.chapter === chapterId)
      .sort((a, b) => Number(b.key === mine) - Number(a.key === mine));
  }
  recover(row: Chapter, story: Story) {
    return this.versions.drafts(story, this.mem.chapters.values()).recover(row, this.liveIndex(), this.versions);
  }

  settleLives(stored: Chapter, story: Story, slots = this.liveIndex(true).get(stored.id) ?? []) {
    settleDrafts(story, stored, slots, this.versions, `${this.liveKey}.${LOAD}.`,
      (key) => this.snapshot(key), (slot) => this.dropLive(slot));
  }

  /**
   * Once per page load, when the Story Room opens: drops every mirror another load left whose words are stored now,
   * so mirrors nobody reopens never fill the LIVE_CAP slots. A mirror whose chapter isn't stored here, or can't be read
   * right now, stays: it may be the only copy of their words.
   */
  async sweepLives() {
    await this.erasures.reconcile();
    return this.swept ??= sweepMirrors(this, this.liveIndex(true), `${this.liveKey}.${LOAD}.`)
      .catch(() => undefined);
  }

  /** The version of a chapter this copy holds only in memory (a write that failed), or null. */
  unsaved(id: string, owner?: string): Chapter | null {
    const page = this.pendingChapter(id, owner);
    return page && { ...page };
  }

  private pendingChapter(id: string, owner?: string) {
    const m = this.mem.chapters.get(id);
    if (m && this.versions.removed(m)) return null;
    return m && (!owner || (m.story === owner && !this.versions.imported(m))) ? m : null;
  }

  pendingAddition(added: Chapter) {
    const page = this.pendingChapter(added.id, added.story);
    if (page?.kind !== 'page' || page.rev !== added.rev) return;
    const header = this.local(page.story);
    if (header && !header.removed && header.chapters.includes(page.id)) return { header, page };
  }

  /** Clears one mirror slot if it still holds this chapter (and, when given, exactly this text). */
  private dropLive(expected: Mirror) {
    const { key, chapter: chapterId } = expected;
    try {
      if (!this.isLiveKey(key)) return;
      write(() => {
        const l = this.readLive(key, chapterId);
        if (!l || !sameLive(l, expected)) return;
        removeStored(key);
        this.captured.delete(key);
        if (this.liveSlots.get(chapterId) === key) this.liveSlots.delete(chapterId);
      });
    } catch { /* nothing to clear */ }
  }

  async markOpened(day: string) {
    if (!validDay(day)) return;
    this.mem.days.add(day);
    await this.link.tx(['days'], 'readwrite', async (t) => void t.objectStore('days').put(Date.now(), day));
  }

  async openedDays(): Promise<string[]> {
    const r = await this.link.tx(['days'], 'readonly', (t) => req<IDBValidKey[]>(t.objectStore('days').getAllKeys()));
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
    if (this.restores.deferred.size) await this.mem.cards.prepare();
    await this.erasures.reconcile();
    const r = await this.link.tx(['stories', 'chapters', 'cards'], 'readonly', (t) => Promise.all([
      req<Story[]>(t.objectStore('stories').getAll()).then(this.mem.cards.verify),
      req<Chapter[]>(t.objectStore('chapters').getAll()),
      req<IDBValidKey[]>(t.objectStore('cards').getAllKeys()),
      req<unknown[]>(t.objectStore('cards').getAll()),
    ]));
    const [ds, dc, cardKeys, cardValues] = r?.v ?? [[], [], [], []];
    const diskCards = new Map<string, unknown>();
    cardKeys.forEach((k, i) => { if (validId(k)) diskCards.set(k, cardValues[i]); });
    const stories = new Map(ds.map((s) => [s.id, s]));
    const memory = r ? this.mem : this.stories.unverified(this.pages);
    const plan = await exportPages(dc, stories, memory, this.versions, this.liveIndex()), { chapters } = plan;
    const { cards, skipped } = await this.mem.cards.export(this.link, diskCards, plan.moves, r?.v[0], chapters, dc);
    return {
      stories: [...stories.values()].map(fileStory)
        .sort((a, b) => a.created - b.created || (a.id < b.id ? -1 : 1)),
      chapters: [...chapters.values()].map((c) => fileChapter(c, this.versions))
        .sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
      cards: Object.fromEntries(cards),
      incomplete: plan.incomplete || this.mirrorFailures.pending || this.link.readFails > fails || !!skipped.size ||
        diskCards.size !== cardKeys.length || stories.size > STORY_CAP.stories ||
        chapters.size > STORY_CAP.stories * (STORY_CAP.chapters + 2) ||
        [...stories.values()].some((story) => story.chapters.length > LISTED) ||
        !!this.restores.deferred.size || !r && (this.mem.cards.pending || !!this.lastStory.size),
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
  async skips(raw: unknown) {
    const before = this.fails;
    const { out: { skipped: all }, file, lost } = await this.bring(raw, true), here = Math.max(0, all - file - lost);
    return { all, here, lost, unknown: before !== this.fails || this.mem.cards.unresolved };
  }

  /** A view that reads through to base and keeps what a restore would write in memory, so a dry run decides alike. */
  private async previewPages<T>(id: string, base: View, over: Map<string, Chapter>, moves: StoryVersions['moves'],
    decide: (v: View) => Promise<T>, versions: StoryVersions, stale: () => boolean) {
    const view = {
      ...base,
      versions: async (key: string) => over.has(key) ? { disk: over.get(key) } : base.versions(key),
      taken: async (key: string, except?: Chapter) => over.has(key) || base.taken(key, except),
    };
    const local = await view.story(id);
    const pending = stale() ? [] : [...this.pages.values()].filter((c) => c.story === id);
    const pages = await writePages(view, local, pending, versions, (v) => decide(v));
    for (const row of pages.rows.values()) over.set(row.id, row);
    for (const [from, to] of pages.moves) moves.set(from, to, id);
    return pages.result;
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
    const over = new Map<string, Chapter>(), localMoves = this.versions.moves.projection();
    const destinations = new Map<string, string>();
    const evidence = this.restores.evidence(raw, dry);
    const { stories: fileStories, skipped } = links?.headers ?? storyHeaders(raw);
    const rc = Array.isArray(raw.chapters) ? raw.chapters : [];
    const maxCh = STORY_CAP.stories * (STORY_CAP.chapters + 2);
    file += skipped + Math.max(0, rc.length - maxCh);
    const byStory = new Map<string, Map<string, Chapter>>();
    const owners = new Map<string, string>(), rejected = new Set<string>();
    for (const x of rc.slice(0, maxCh)) {
      const c = cleanChapter(x);
      if (!c) { file++; continue; }
      if (owners.has(c.id) && owners.get(c.id) !== c.story) rejected.add(c.id);
      owners.set(c.id, c.story);
      const m = byStory.get(c.story) ?? new Map<string, Chapter>();
      byStory.set(c.story, m);
      const had = m.get(c.id);
      if (!had || c.updated > had.updated) m.set(c.id, c);
    }
    const ids = [...new Set([...fileStories.keys(), ...byStory.keys(), ...(links?.stories ?? [])])];
    const confirmed = new Map(ids.map((id) => [id, dry ? undefined :
      { id, seen: evidence.get(':' + id) ?? this.restores.track({ story: id }) }]));
    if (!dry && this.restores.deferred.size) await this.mem.cards.prepare();
    const missing = missingPictures(this.name);
    if (!dry && links) this.versions.redirect(this.mem.chapters.values(), links);
    if (!dry) for (const s of fileStories.values()) await translate(s, missing, links);
    await this.erasures.reconcile(!dry);
    const versions = dry ? this.versions.preview() : this.versions;
    const added = dry ? new Set<string>() : undefined;
    let drafts: ReturnType<typeof fileDrafts> | undefined;
    for (const [sid, claim] of confirmed) {
      const fs = fileStories.get(sid);
      const fcs = [...(byStory.get(sid)?.values() ?? [])];
      // the file's Notes pointer counts only when it names a notes chapter of this story in the same file
      const fileNotes = fs?.notes && fcs.some((c) => c.id === fs.notes && c.kind === 'notes') ? fs.notes : '';
      const fileList = fs ? fs.chapters.filter((c) => c !== fileNotes) : fcs.filter((c) => c.kind === 'page').map((c) => c.id);
      const merge = async (v: View) => {
        const local = await v.story(sid);
        const blocked: string[] = [];
        if (!local && !fs) {
          return { result: 'orphan' as const, n: fcs.length, moves: new Map<string, string>(), blocked };
        }
        if (!local && !await this.stories.room(v.library, added)) {
          for (const c of fcs) blocked.push(c.id);
          return { result: 'full' as const, n: fcs.length + 1, moves: new Map<string, string>(), blocked };
        }
        const adopt = drafts ??= fileDrafts(this.liveIndex(), versions);
        const { moves, counterparts } = await fileDestinations(v, local, fcs, versions, fileList);
        const taken = async (id: string) => owners.has(id) || v.taken(id);
        let skipped = 0, changed = false;
        const after = new Map<string, string>();
        const known = new Set<string>();
        const notesId = local ? local.notes : fileNotes;
        const extraNotes = local && fileNotes && fileNotes !== local.notes ? fileNotes : '';
        let extraAdded = false;
        for (const fc of fcs) {
          if (moves.has(fc.id)) continue;
          const { disk: prior, mem, stored } = await v.versions(fc.id);
          const lc = newer(prior, mem);
          if ((prior && prior.story !== sid) || (mem && mem.story !== sid)) {
            blocked.push(fc.id);
            skipped++;
            continue;
          }
          if (!lc) {
            // the file's own Notes, when this story already has Notes here, comes in as a page (only if it says anything)
            if (fc.id === extraNotes && !fc.text) continue;
            known.add(fc.id);
            const kind = fc.id === notesId ? 'notes' : 'page';
            const title = fc.id === extraNotes ? keptTitle(fc.title) : fc.title;
            v.putChapter(adopt(fc, versions.incoming({ ...fc, kind, title, rev: importRev() }, prior)));
            if (fc.id === extraNotes) extraAdded = true;
            changed = true;
            continue;
          }
          known.add(fc.id);
          if (replaces(fc, lc)) {
            // the stored version and the one in memory are two versions: each text that differs from the file's is kept
            // as its own copy, written in this same transaction before the file's text takes the id
            const incoming = adopt(fc, { ...fc, kind: lc.kind, rev: importRev() });
            const copy = await versions.replace(v, incoming, lc, stored, taken, counterparts.get(fc.id));
            after.set(fc.id, copy);
            changed = true;
          }
        }
        for (const [from, to] of moves) {
          const id = after.get(to) ?? to;
          known.add(id);
          if (id === from) moves.delete(from);
          else moves.set(from, id);
        }
        const incomingStory = fileHeader(fs, moves);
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
          const chapters = mergedChapters(local.chapters, fileList, known, local.notes,
            extraAdded ? extraNotes : '', moves, after);
          next = { ...local, chapters };
          if (chapters.length !== local.chapters.length) changed = true;
          // drawings as the title: the file's for pages with none here, and in place of these when the file's story is newer
          if (mergePictures(next, incomingStory, links)) changed = true;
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
        if (!dry && changed && local) next = { ...next, rev: uid(), updated: this.stamp(next.updated, local.updated) };
        if (changed) v.putStory(next);
        const result = !local ? 'added' : changed ? 'updated' : 'unchanged';
        return { result, n: skipped, moves, blocked } as const;
      };
      if (!claim) {
        let seen: Evidence | undefined, stale = false;
        const preview = (base: View) => this.previewPages(sid, base, over, localMoves, merge, versions, () => stale);
        const r = await this.link.tx(['stories', 'chapters'], 'readonly', (t) =>
          preview(diskView(t, this.pages, versions, async (id, disk) => {
            seen = this.restores.track(observed(id, disk));
            readCardMoves(disk, localMoves);
            stale = this.mem.cards.stale(id, disk);
            return stale ? disk : this.stories.join(disk, this.stories.get(id), versions);
          })));
        if (r && seen) evidence.set(':' + sid, seen);
        const res = r ? r.v : await preview(this.memView());
        if (res.result === 'added') added?.add(sid);
        for (const id of res.blocked) rejected.add(id);
        for (const [from, to] of res.moves) destinations.set(from, to);
        out.skipped += res.n;
        if (res.result === 'orphan') lost += res.n;
        continue;
      }
      const r = await this.writeStory(sid, merge, undefined, this.versions, undefined, claim);
      const res = r ? r.v : await this.restores.stage(claim, () =>
        visitStory(sid, this.link, this.mem, undefined, (t) => this.idbView(t), versions, merge, false, true, claim));
      if (!r && !this.pending(sid)) this.link.settled(sid);
      if (res === 'changed') {
        for (const row of fcs) rejected.add(row.id);
        out.skipped += fcs.length + Number(!!fs);
        continue;
      }
      if (!res) {
        const previous = this.lastStory.get(sid);
        if (previous && claim.seen.present === undefined) Object.assign(claim.seen, observed(sid, previous));
        out.unsaved++;
        continue;
      }
      for (const id of res.blocked) rejected.add(id);
      for (const [from, to] of res.moves) destinations.set(from, to);
      out.skipped += res.n;
      if (res.result === 'orphan' || res.result === 'full') continue;
      out[r?.committed && res.result === 'unchanged' ? 'updated' : res.result]++;
      if (r?.committed) wrote = true;
      if (!r || this.pending(sid) || this.versions.transfers.has(sid)) out.unsaved++;
    }
    drafts = undefined;
    if (isObj(raw.cards)) {
      const { lists, skipped } = cardLists(raw.cards);
      file += skipped;
      // a dry run reads every card list here in one go: a file can name thousands of pages
      const restored = await this.mem.cards.restore(this.link, evidence, lists,
        dry ? localMoves : this.versions.moves, destinations, rejected, dry, (source, id) => {
          const story = owners.get(source);
          return { key: id, story, file: story ? confirmed.get(story) : undefined,
            version: story ? byStory.get(story)?.get(source)?.rev : undefined };
        }, dry ? over : undefined);
      out.skipped += restored.skipped;
      out.unsaved += restored.unsaved;
      fileCards = restored.file;
      wrote ||= restored.wrote;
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
