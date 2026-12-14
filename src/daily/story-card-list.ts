import { uid } from './store';
import { req, STORAGE_SAVING_CHANGE, type IdbLink } from './idb-link';
import { cleared } from '../core/cleared';
import { CARD_MODES, STORY_CAP, type Card, type CardMode, type Chapter, type Story } from './storystore';
import type { StoryVersions } from './story-write';

const ID = /^[A-Za-z0-9~._-]{1,40}$/;
const LISTED = 2000;
const MAX_STAMP = 8.64e15;
const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
const fin = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const validId = (x: unknown): x is string => typeof x === 'string' && ID.test(x);
const stampOf = (x: unknown) => (fin(x) ? Math.max(0, Math.min(MAX_STAMP, x)) : 0);

export function cleanCard(x: unknown): Card | null {
  if (!isObj(x) || !CARD_MODES.includes(x.mode as CardMode) || typeof x.text !== 'string') return null;
  const c: Card = {
    id: validId(x.id) ? x.id : uid(), mode: x.mode as CardMode,
    text: x.text.slice(0, STORY_CAP.card), t: stampOf(x.t),
  };
  const s = x.sel;
  if (isObj(s) && fin(s.start) && fin(s.end) && typeof s.text === 'string') {
    c.sel = { start: Math.max(0, s.start), end: Math.max(0, s.end), text: s.text.slice(0, STORY_CAP.card) };
  }
  return c;
}

export function mergeCards(local: Card[], incoming: unknown[]) {
  const merged = new Map<string, Card>();
  for (const card of local) {
    const had = merged.get(card.id);
    if (!had || card.t > had.t) merged.set(card.id, card);
  }
  let skipped = Math.max(0, incoming.length - LISTED);
  for (const value of incoming.slice(0, LISTED)) {
    const card = cleanCard(value);
    if (!card) { skipped++; continue; }
    const had = merged.get(card.id);
    if (!had && merged.size >= STORY_CAP.cards) { skipped++; continue; }
    if (!had || card.t > had.t) merged.set(card.id, card);
  }
  return { cards: [...merged.values()], skipped };
}

export function cardLists(x: Record<string, unknown>) {
  const maxCh = STORY_CAP.stories * (STORY_CAP.chapters + 2);
  const entries = Object.entries(x);
  const lists: [string, unknown[]][] = [];
  let skipped = Math.max(0, entries.length - maxCh);
  for (const [id, list] of entries.slice(0, maxCh)) {
    if (validId(id) && Array.isArray(list)) lists.push([id, list]);
    else skipped++;
  }
  return { lists, skipped };
}

export function skippedCards(x: unknown) {
  if (!isObj(x)) return 0;
  const { lists, skipped } = cardLists(x);
  return lists.reduce((n, [, list]) => n + mergeCards([], list).skipped, skipped);
}

export type CardChange = { batch: Card[] } | { edit: Card } | { toss: Card } | { undo: Card; index: number };
type Change = CardChange | ((cards: Card[]) => Card[]);
export type CardOwner = { key: string; story?: string; readonly active: boolean };
const stores = ['cards', 'stories', 'chapters'];
const owners = new WeakMap<Card, string>();
const source = (key: string) => key.split(':')[1] ?? key;

function owned(card: Card, key?: string) {
  if (key?.includes(':')) owners.set(card, key);
  return card;
}

function draftOf(raw: unknown, key: string) {
  return isObj(raw) && typeof raw.draft === 'string' && source(raw.draft) === key ? raw.draft : undefined;
}

function clean(cards: Card[]) {
  const list = cards.flatMap((card) => {
    const next = cleanCard(card);
    return next ? [owned(next, owners.get(card))] : [];
  });
  if (list.length <= STORY_CAP.cards) return list;
  const keep = new Set([...list].sort((a, b) => b.t - a.t).slice(0, STORY_CAP.cards));
  return list.filter((c) => keep.has(c));
}

type Action = CardChange | { incoming: Card[] } | { replace: Card[] };
type Operation = { ref: CardOwner; order: number; action: Action | Change; timer?: number };

export function updateCards(cards: Card[], action: Action, key: string, unread = false): Card[] {
  if ('incoming' in action) {
    const all = new Map(cards.map((card) => [card.id, card]));
    for (const card of action.incoming) {
      const prior = all.get(card.id);
      if (!prior || card.t > prior.t) all.set(card.id, owned({ ...card }, prior ? owners.get(prior) : key));
    }
    return [...all.values()];
  }
  if ('replace' in action) {
    const ids = new Set(action.replace.map((c) => c.id));
    return [...action.replace, ...cards.slice(STORY_CAP.cards).filter((c) => !ids.has(c.id))];
  }
  if ('edit' in action) {
    const edit = action.edit;
    if (unread && !cards.some((c) => c.id === edit.id)) return [...cards, owned({ ...edit }, key)];
    return cards.map((c) => c.id === edit.id ? owned({ ...c, text: edit.text }, owners.get(c) ?? key) : c);
  }
  if ('toss' in action) return cards.filter((c) => c.id !== action.toss.id);
  const add = 'batch' in action ? action.batch : [action.undo];
  const ids = new Set(add.map((card) => card.id));
  const keep = (card: Card) => !ids.has(card.id);
  const added = add.map((card) => owned({ ...card }, key));
  if ('batch' in action) {
    const visible = cards.slice(0, STORY_CAP.cards).filter(keep);
    return [...added, ...visible].slice(0, STORY_CAP.cards).concat(cards.slice(STORY_CAP.cards).filter(keep));
  }
  const next = cards.filter(keep);
  next.splice(action.index, 0, ...added);
  return next;
}

export class CardRoutes extends Map<string, string> {
  private reverse = new Map<string, Set<string>>();
  revision = 0;
  readonly listeners = new Set<() => void>();
  readonly loaded = new Map<string, string>();

  changed() {
    const n = ++this.revision;
    queueMicrotask(() => {
      if (n === this.revision) for (const fn of this.listeners) fn();
    });
  }

  override set(key: string, target: string) {
    if (this.get(key) === target) return this;
    this.delete(key);
    this.reverse.set(target, (this.reverse.get(target) ?? new Set()).add(key));
    this.changed();
    return super.set(key, target);
  }

  override delete(key: string) {
    const prior = this.get(key);
    if (!prior) return false;
    const group = this.reverse.get(prior);
    group?.delete(key);
    if (!group?.size) this.reverse.delete(prior);
    this.changed();
    return super.delete(key);
  }

  sources(target: string) {
    const keys = new Set([target]);
    for (const id of keys) for (const key of this.reverse.get(id) ?? []) {
      if (!key.includes(':')) keys.add(key);
    }
    for (const id of [...keys]) for (const key of this.reverse.get(id) ?? []) keys.add(source(key));
    return keys;
  }
}

export function cardTarget(id: string, moves: Map<string, string>) {
  if (!moves.has(id)) id = source(id);
  for (let i = 0; i < moves.size; i++) {
    const next = moves.get(id);
    if (!next) break;
    id = next;
  }
  return id;
}

type StoredStory = Story & {
  draftCards?: [string, string][];
  cardHomes?: [string, string][];
  cardLife?: string;
  cardRevision?: string;
};

type ImportList = { from: string; key: string; story?: string; cards: Card[]; order: number; ref?: CardOwner };
type Snapshot = { headers: StoredStory[]; pages: Map<string, string>; disk: Map<string, unknown> };

async function snapshot(t: IDBTransaction): Promise<Snapshot> {
  const store = t.objectStore('cards'), index = t.objectStore('chapters').index('story');
  const [headers, keys, values] = await Promise.all([
    req<StoredStory[]>(t.objectStore('stories').getAll()),
    req<IDBValidKey[]>(store.getAllKeys()), req<unknown[]>(store.getAll()),
  ]);
  const pages = new Map<string, string>();
  await Promise.all(headers.map(async ({ id }) => {
    for (const key of await req(index.getAllKeys(id))) if (validId(key)) pages.set(key, id);
  }));
  return { headers, pages, disk: new Map(keys.map((k, i) => [String(k), values[i]])) };
}

export function fileStory({ receipts, edits, draftCards, cardLife, cardHomes, cardRevision, ...s }: StoredStory) {
  return { ...s, chapters: [...s.chapters] };
}

export function readCardMoves(story: StoredStory | undefined, moves: Map<string, string>) {
  if (!story) return;
  if (moves instanceof CardRoutes && story.cardRevision) {
    if (moves.loaded.get(story.id) === story.cardRevision) return;
    moves.loaded.set(story.id, story.cardRevision);
  }
  for (const routes of [story.draftCards, story.cardHomes]) {
    for (const [key, target] of routes ?? []) if (!moves.has(key)) moves.set(key, target);
  }
}

export class CardLists {
  private changes = new Map<string, Set<Operation>>();
  private actions = new Set<Operation>();
  private failed = new Set<Operation>();
  private waiting = new Set<ImportList>();
  private order = 0;
  private lastEdit?: Operation;
  private live = new Map<string, object>();
  private known = new Map<string, StoredStory>();
  private chapters = new Map<string, string>();
  private settled = new Map<string, string>();

  constructor(private versions: StoryVersions, private local: Map<string, Chapter>) {}

  get pending() { return this.changes.size > 0 || this.waiting.size > 0; }
  get status() { return this.failed.size ? 'failed' : this.actions.size ? 'saving' : 'saved'; }

  private notify(before: CardLists['status']) {
    if (before !== this.status && typeof document !== 'undefined')
      document.dispatchEvent(new Event(STORAGE_SAVING_CHANGE));
  }

  watch(link: IdbLink) {
    if (typeof window === 'undefined') return;
    const drain = () => this.drain(link);
    window.addEventListener('pagehide', drain);
    window.addEventListener('pageshow', drain);
    document.addEventListener('visibilitychange', drain);
    document.addEventListener('resume', drain);
    return () => {
      window.removeEventListener('pagehide', drain);
      window.removeEventListener('pageshow', drain);
      document.removeEventListener('visibilitychange', drain);
      document.removeEventListener('resume', drain);
    };
  }

  drain(link: IdbLink) {
    if (!this.actions.size || cleared()) return;
    if (this.failed.size) link.wake();
    const latest = new Map<string, Operation>();
    for (const op of this.actions) {
      clearTimeout(op.timer);
      latest.set(op.ref.key, op);
    }
    for (const op of latest.values()) void this.write(link, this.versions.moves, op.ref, undefined, op);
  }

  private hold(op: Operation) {
    const page = source(op.ref.key);
    if (op.ref.story) this.chapters.set(page, op.ref.story);
    const group = this.changes.get(page) ?? new Set();
    this.changes.set(page, group.add(op));
    if (!('incoming' in op.action)) {
      const before = this.status;
      this.actions.add(op);
      this.notify(before);
    }
  }

  private release(op: Operation) {
    const page = source(op.ref.key), group = this.changes.get(page);
    if (op.timer) clearTimeout(op.timer);
    if (this.lastEdit === op) this.lastEdit = undefined;
    group?.delete(op);
    if (!group?.size) this.changes.delete(page);
    const before = this.status;
    this.actions.delete(op);
    this.failed.delete(op);
    this.notify(before);
  }

  edit(link: IdbLink, ref: CardOwner, edit: Card) {
    if (!ref.active || cleared()) return;
    const last = this.lastEdit;
    const op: Operation = { ref, action: { edit: { ...edit } }, order: ++this.order };
    this.lastEdit = op;
    this.hold(op);
    if (last && last.order === op.order - 1 && last.ref === ref && 'edit' in last.action &&
      last.action.edit.id === edit.id) this.release(last);
    op.timer = window.setTimeout(() => this.drain(link), 500);
  }

  record(next: StoredStory, disk: StoredStory | undefined, versions: StoryVersions, moves: Map<string, string>) {
    if (!disk) next.cardLife = uid();
    else next.cardLife = disk.cardLife;
    const routes = new Map(disk?.draftCards);
    const homes = new Map(disk?.cardHomes);
    for (const [key, to] of routes) if (this.settled.get(key) === to) {
      routes.delete(key);
      homes.set(key, to);
    }
    for (const [key, to] of versions.moves) {
      if (key.startsWith(next.id + ':') && versions.transfers.get(next.id)?.has(to)) routes.set(key, to);
    }
    for (const [key, to] of moves) if (key.includes(':')) routes.set(key, to);
    for (const key of routes.keys()) homes.delete(key);
    if (homes.size) next.cardHomes = [...homes];
    else delete next.cardHomes;
    if (routes.size || homes.size) next.cardRevision = uid();
    else delete next.cardRevision;
    if (routes.size) next.draftCards = [...routes];
    else delete next.draftCards;
  }

  async flush(link: IdbLink, versions: StoryVersions, story: StoredStory) {
    if (this.waiting.size) {
      const read = await link.tx(stores, 'readonly', snapshot);
      if (read && this.waiting.size) this.resolve(read.v, versions.moves);
    }
    const transfers = new Set(versions.transfers.get(story.id));
    for (const [, target] of story.draftCards ?? []) transfers.add(target);
    for (const group of this.changes.values()) for (const { ref } of group) {
      if (ref.story === story.id) transfers.add(cardTarget(ref.key, versions.moves));
    }
    if (!transfers.size) return;
    versions.transfers.set(story.id, transfers);
    await Promise.all([...transfers].map((target) =>
      this.write(link, versions.moves, this.owner(target, undefined, story.id))));
  }

  owner(key: string, card?: Card, story?: string): CardOwner {
    key = card && owners.get(card) || key;
    story ??= key.includes(':') ? key.split(':')[0] : this.chapters.get(key) ?? this.local.get(key)?.story;
    const id = story ? story + ':' : key, live = this.live;
    const token = live.get(id) ?? {};
    live.set(id, token);
    return { key, story, get active() { return live.get(id) === token; } };
  }

  observe(id: string, header?: StoredStory) {
    const known = this.known.get(id);
    if (known && (!header || header.cardLife !== known.cardLife)) {
      this.retire(id, new Set(), this.versions);
    }
    if (header) {
      this.known.set(id, header);
      readCardMoves(header, this.versions.moves);
    }
  }

  verify(current: Map<string, StoredStory>) {
    for (const id of this.known.keys()) if (!current.has(id)) this.observe(id);
    for (const header of current.values()) this.observe(header.id, header);
  }

  clear() {
    for (const group of this.changes.values()) for (const op of group) this.release(op);
    this.waiting.clear();
    this.known.clear();
    this.live.clear();
    this.chapters.clear();
    this.settled.clear();
  }

  async erase(t: IDBTransaction, cur: Story, pending: Chapter[], moves: Map<string, string>,
    base?: StoredStory, shown?: StoredStory) {
    const pages = t.objectStore('chapters'), cards = t.objectStore('cards');
    const disk = await req<StoredStory | undefined>(t.objectStore('stories').get(cur.id));
    if (shown && disk && shown.cardLife !== disk.cardLife) return;
    if (disk && (disk.cardLife !== base?.cardLife || !disk.removed && disk.rev !== base?.rev)) return;
    const keys = await req<IDBValidKey[]>(pages.index('story').getAllKeys(cur.id));
    const gone = new Set(keys.filter(validId));
    const check = new Set([...cur.chapters, cur.notes, ...pending.map((row) => row.id)]);
    for (const key of moves.keys()) {
      const target = cardTarget(key, moves);
      if (!key.includes(':') && (gone.has(target) || check.has(target))) check.add(key);
    }
    for (const key of check) {
      if (key && !gone.has(key) && await req(pages.getKey(key)) === undefined) gone.add(key);
    }
    for (const key of keys) pages.delete(key);
    const [cardKeys, lists] = await Promise.all([
      req<IDBValidKey[]>(cards.getAllKeys()), req<unknown[]>(cards.getAll()),
    ]);
    for (const [i, key] of cardKeys.entries()) if (validId(key) && !gone.has(key)) {
      const list = lists[i];
      if (!Array.isArray(list)) continue;
      const keep = list.filter((card) => !draftOf(card, key)?.startsWith(cur.id + ':'));
      if (!keep.length && list.length) cards.delete(key);
      else if (keep.length !== list.length) cards.put(keep, key);
    }
    for (const key of gone) cards.delete(key);
    t.objectStore('stories').delete(cur.id);
    return gone;
  }

  retire(id: string, gone: Set<string>, versions: StoryVersions) {
    this.known.delete(id);
    for (const list of this.waiting) {
      if (gone.has(list.from) || list.ref?.story === id) this.waiting.delete(list);
    }
    this.live.delete(id + ':');
    versions.moves.loaded.delete(id);
    for (const [key, sid] of this.chapters) if (sid === id) this.chapters.delete(key);
    for (const key of gone) this.live.delete(key);
    for (const [page, group] of this.changes) for (const op of group) {
      if (gone.has(page) || op.ref.story === id) this.release(op);
    }
    for (const [from, to] of versions.moves) {
      if (gone.has(source(from)) || gone.has(to) || from.startsWith(id + ':')) {
        versions.moves.delete(from);
        this.settled.delete(from);
      }
    }
    versions.transfers.delete(id);
    versions.moves.changed();
  }

  private project(disk: Map<string, unknown>, moves: Map<string, string>, unread = false) {
    const groups = new Map<string, Map<string, Card>>(), skipped = new Map<string, number>();
    const skip = (id: string, n = 1) => skipped.set(id, (skipped.get(id) ?? 0) + n);
    const insert = (id: string, card?: Card) => {
      const group = groups.get(id) ?? new Map<string, Card>();
      if (card) {
        const prior = group.get(card.id);
        if (!prior || card.t > prior.t) group.set(card.id, card);
      }
      groups.set(id, group);
    };
    const arrivals: [string, Card][] = [];
    for (const [key, value] of disk) {
      const home = cardTarget(key, moves);
      if (!Array.isArray(value)) {
        if (value !== undefined) skip(home);
        continue;
      }
      insert(home);
      if (value.length > LISTED) skip(home, value.length - LISTED);
      for (const raw of value.slice(0, LISTED)) {
        const card = cleanCard(raw);
        if (!card) { skip(home); continue; }
        const owner = draftOf(raw, key);
        const id = owner ? cardTarget(owner, moves) : home;
        if (id === key) insert(id, owned(card, owner));
        else arrivals.push([id, owned(card, owner)]);
      }
    }
    for (const [id, card] of arrivals) insert(id, card);
    const lists = new Map(Array.from(groups, ([id, cards]) => [id, [...cards.values()]]));
    const apply = (op: Operation) => {
      const { ref } = op, id = cardTarget(ref.key, moves);
      let cards = lists.get(id) ?? [];
      if (typeof op.action === 'function') {
        if (unread) return id;
        op.action = { replace: clean(op.action(cards.slice(0, STORY_CAP.cards))) };
      }
      const { action } = op;
      if ('replace' in action) {
        const durable = groups.get(id);
        cards = cards.filter((c, i) => i < STORY_CAP.cards || durable?.has(c.id));
      }
      lists.set(id, updateCards(cards, action, ref.key, unread));
      return id;
    };
    return { lists, skipped, groups, apply };
  }

  private operations(moves: Map<string, string>, target?: string, through = this.order) {
    const pages = target && moves instanceof CardRoutes ? moves.sources(target) : undefined;
    const groups = pages ? [...pages].map((id) => this.changes.get(id) ?? []) : this.changes.values();
    return Array.from(groups).flatMap((group) => [...group])
      .filter(({ ref, order }) => order <= through && ref.active && (!target || cardTarget(ref.key, moves) === target))
      .sort((a, b) => a.order - b.order);
  }

  private partition(disk: Map<string, unknown>, moves: Map<string, string>, unread: boolean,
    target?: string, through?: number) {
    const { lists, skipped, groups, apply } = this.project(disk, moves, unread);
    const taken = this.operations(moves, target, through);
    for (const op of taken) apply(op);
    const rest = new Map<string, Card[]>();
    for (const [id, cards] of lists) {
      const extra = cards.splice(STORY_CAP.cards);
      if (extra.length) rest.set(id, extra);
    }
    return { cards: lists, skipped, rest, taken, groups };
  }

  export(disk: Map<string, unknown>, moves: Map<string, string>, headers: StoredStory[] | undefined,
    chapters: Map<string, Chapter>) {
    if (headers && this.waiting.size) {
      const pages = new Map([...chapters].map(([id, row]) => [id, row.story]));
      this.resolve({ headers, pages, disk }, moves, [], false, chapters);
    }
    const { cards, skipped, rest } = this.partition(disk, moves, !headers);
    for (const [id, extra] of rest) skipped.set(id, (skipped.get(id) ?? 0) + extra.length);
    return { cards, skipped, rest };
  }

  private async read(t: IDBTransaction, ref: CardOwner, moves: CardRoutes, through?: number) {
    const { key } = ref, page = source(key);
    const row = await req<Chapter | undefined>(t.objectStore('chapters').get(page));
    const story = ref.story ?? row?.story ?? this.local.get(page)?.story;
    if (story) {
      const header = await req<StoredStory | undefined>(t.objectStore('stories').get(story));
      this.observe(story, header);
      if (!ref.active || row && row.story !== story) return;
      if (row) this.chapters.set(row.id, story);
      if (!header && t.mode === 'readwrite') throw new Error('The story has not been saved yet.');
    }
    if (this.waiting.size) {
      const data = await snapshot(t);
      if (!ref.active || cleared()) return;
      this.resolve(data, moves);
      if (!ref.active) return;
    }
    const target = cardTarget(key, moves), revision = moves.revision;
    const destination = target === page ? row : await req<Chapter | undefined>(t.objectStore('chapters').get(target));
    if (story && destination && story !== destination.story) return;
    const store = t.objectStore('cards'), keys = moves.sources(target);
    const pairs = await Promise.all([...keys].map(async (id) => [id, await req<unknown>(store.get(id))] as const));
    if (revision !== moves.revision) throw new Error('The chapter changed while reading ideas.');
    const disk = new Map(pairs);
    const { cards, skipped, rest, taken, groups } = this.partition(disk, moves, false, target, through);
    return { cards: cards.get(target) ?? [], extra: rest.get(target) ?? [], skipped: skipped.get(target) ?? 0,
      disk, target, taken, story, revision, durable: groups.get(target), provisional: destination ? undefined : story };
  }

  async list(link: IdbLink, moves: CardRoutes, id: string, retry = true):
    Promise<{ cards: Card[]; skipped: number }> {
    const ref = this.owner(id);
    const r = await link.tx(stores, 'readonly', (t) => this.read(t, ref, moves));
    if (r?.v && r.v.revision === moves.revision) {
      return { cards: r.v.cards, skipped: r.v.skipped + r.v.extra.length };
    }
    if (r?.v && retry) return this.list(link, moves, id, false);
    const target = cardTarget(id, moves);
    const local = this.partition(new Map(), moves, true, target);
    return { cards: local.cards.get(target) ?? [], skipped: local.rest.get(target)?.length ?? 0 };
  }

  private store(store: IDBObjectStore, disk: Map<string, unknown>, target: string,
    cards: Card[], moves: CardRoutes, residual: Map<string, Card>, provisional?: string) {
    for (const [key, raw] of disk) {
      const rows = Array.isArray(raw) ? raw : raw === undefined ? [] : [raw];
      const keep: unknown[] = [];
      let changed = false;
      for (const item of rows.slice(0, LISTED)) {
        const draft = draftOf(item, key);
        const card = cardTarget(draft ?? key, moves) === target && cleanCard(item);
        if (!card) { keep.push(item); continue; }
        const extra = residual.get(card.id);
        if (!extra) continue;
        if (card.text === extra.text && card.t === extra.t) keep.push(item);
        else {
          keep.push(draft ? { ...extra, draft } : extra);
          changed = true;
        }
      }
      const untouched = rows.length > LISTED ? keep.concat(rows.slice(LISTED)) : keep;
      if (key === target) {
        const list = cards.map((card) => {
          const draft = owners.get(card);
          if (draft && source(draft) === key) return { ...card, draft };
          const token = draft?.split(':')[2] ?? card.id;
          return provisional ? { ...card, draft: `${provisional}:${key}:${token}` } : card;
        });
        store.put([...list, ...untouched], key);
      } else if (changed || untouched.length !== rows.length) {
        if (untouched.length) store.put(untouched, key);
        else store.delete(key);
      }
    }
  }

  private resolve({ headers, pages, disk }: Snapshot, moves: Map<string, string>,
    incoming: ImportList[] = [], dry = false, planned = this.local) {
    const current = new Map(headers.map((s) => [s.id, s]));
    const stale = new Set<string>();
    for (const [id, known] of this.known) {
      const header = current.get(id);
      if (!header || header.cardLife !== known.cardLife) stale.add(id);
    }
    if (!dry) for (const id of stale) this.observe(id, current.get(id));
    else for (const key of moves.keys()) if (stale.has(key.split(':')[0])) moves.delete(key);
    for (const story of headers) {
      if (dry) readCardMoves(story, moves);
      else this.observe(story.id, story);
      for (const id of [...story.chapters, story.notes]) if (!pages.has(id)) pages.set(id, story.id);
    }
    for (const row of planned.values()) if (!pages.has(row.id)) pages.set(row.id, row.story);
    const related = new Map<string, Set<string>>();
    const connect = (a: string, b: string) => related.set(a, (related.get(a) ?? new Set()).add(b));
    for (const [key, to] of moves) {
      const a = source(key), b = cardTarget(to, moves);
      const sid = pages.get(a);
      if (!sid || sid !== pages.get(b) || key.includes(':') && !key.startsWith(sid + ':')) continue;
      connect(a, b);
      connect(b, a);
    }
    const prior = this.operations(moves).filter(({ ref }) => !(dry && ref.story && stale.has(ref.story)))
      .map((op) => dry ? { ...op } : op);
    const view = this.project(disk, moves);
    const ids = new Map<string, Map<string, Card>>();
    const contains = (id: string, card: Card) => {
      if (!ids.has(id)) ids.set(id, new Map(view.lists.get(id)?.map((c) => [c.id, c])));
      return ids.get(id)?.get(card.id);
    };
    let at = 0;
    const advance = (order: number) => {
      while (at < prior.length && prior[at].order < order) ids.delete(view.apply(prior[at++]));
    };
    const batches = new Map<string, CardOwner>();
    let skipped = 0;
    for (const list of [...this.waiting, ...incoming].sort((a, b) => a.order - b.order)) {
      const { from, key, cards, order, ref } = list;
      advance(order);
      if (!dry) this.waiting.delete(list);
      const home = cardTarget(from, moves), target = cardTarget(key, moves);
      const story = list.story ?? ref?.story ?? pages.get(target);
      if (ref && (!ref.active || ref.story && stale.has(ref.story)) ||
        story && (pages.has(target) && pages.get(target) !== story ||
          !current.has(story) && planned.get(target)?.story !== story)) {
        skipped += cards.length;
        continue;
      }
      const groups = new Map<string, Card[]>();
      if (!cards.length) groups.set(key, []);
      for (const card of cards) {
        let id = target;
        if (story && pages.get(home) === story && contains(home, card)) id = home;
        else if (!contains(target, card)) {
          for (const other of related.get(home) ?? []) {
            if (pages.get(other) === story && contains(other, card)) { id = other; break; }
          }
        }
        const existing = contains(id, card);
        const route = existing && owners.get(existing) || (id === target ? key : id);
        const group = groups.get(route) ?? [];
        group.push(card);
        groups.set(route, group);
      }
      for (const [route, incoming] of groups) {
        const id = cardTarget(route, moves);
        const owner = dry ? { key: route, story, active: true } : this.owner(route, undefined, story);
        batches.set(id, owner);
        const op = { ref: owner, action: { incoming }, order };
        ids.delete(view.apply(op));
        if (!dry) this.hold(op);
      }
    }
    advance(Infinity);
    for (const id of batches.keys()) {
      skipped += Math.max(0, (view.lists.get(id)?.length ?? 0) - STORY_CAP.cards) + (view.skipped.get(id) ?? 0);
    }
    return { batches, skipped };
  }

  async restore(link: IdbLink, lists: [string, unknown[]][], moves: Map<string, string>,
    destinations: Map<string, string>, rejected: Set<string>, dry: boolean,
    owner: (source: string, id: string) => { key: string; story?: string }, planned?: Map<string, Chapter>) {
    let skipped = 0, unsaved = 0, file = 0, wrote = false;
    if (!lists.length && !this.waiting.size) return { skipped, unsaved, file, wrote };
    const incoming: ImportList[] = [];
    const order = dry ? this.order + 1 : ++this.order;
    for (const [from, list] of lists) {
      if (rejected.has(from)) { skipped += list.length; continue; }
      if (dry) file += mergeCards([], list).skipped;
      const cards = list.slice(0, LISTED).map(cleanCard).filter((c): c is Card => !!c);
      skipped += list.length - cards.length;
      incoming.push({ from, ...owner(from, destinations.get(from) ?? from), cards, order });
    }
    const chapters = new Map<string, string>();
    if (!dry) for (const story of this.known.values()) {
      for (const id of [...story.chapters, story.notes]) chapters.set(id, story.id);
    }
    const deferred = dry ? [] : incoming.map((list) => {
      const ref = this.owner(list.key, undefined, list.story ?? chapters.get(list.from));
      if (list.story && !this.local.has(source(list.key))) list.ref = ref;
      return { ...list, ref };
    });
    const read = await link.tx(stores, 'readonly', snapshot);
    if (cleared()) return { skipped, unsaved, file, wrote };
    if (!read) {
      for (const list of deferred) {
        if (!list.ref.active) { skipped += list.cards.length; continue; }
        if (list.ref.story) this.chapters.set(source(list.key), list.ref.story);
        this.waiting.add(list);
        unsaved++;
      }
      return { skipped, unsaved, file, wrote };
    }
    const result = this.resolve(read.v, moves, incoming, dry, planned);
    skipped += result.skipped;
    if (!dry && moves instanceof CardRoutes) for (const ref of result.batches.values()) {
      if ((await this.write(link, moves, ref)).saved) wrote = true;
      else unsaved++;
    }
    return { skipped, unsaved, file, wrote };
  }

  async write(link: IdbLink, moves: CardRoutes, owner: CardOwner | string, change?: Change, retry?: Operation) {
    const ref = typeof owner === 'string' ? this.owner(owner) : owner;
    const { key, story } = ref;
    const transfers = story && this.versions.transfers.get(story);
    if (!ref.active || cleared()) return { cards: undefined, saved: false };
    const order = ++this.order;
    const op = change && { ref, action: change, order };
    if (op) this.hold(op);
    let seen: Card[] | undefined;
    let attempted: Operation[] | undefined;
    const failed = () => {
      if (!ref.active || cleared()) return;
      const before = this.status;
      for (const item of attempted ?? this.operations(moves, cardTarget(key, moves), order)) {
        if (this.actions.has(item)) this.failed.add(item);
      }
      this.notify(before);
    };
    const r = await link.tx(stores, 'readwrite', async (t) => {
      if (!ref.active || retry && !this.actions.has(retry)) return;
      const local = await this.read(t, ref, moves, order);
      if (!local || !ref.active || cleared() || retry && !this.actions.has(retry)) return;
      if (local.revision !== moves.revision) throw new Error('The chapter changed while saving ideas.');
      const { target, cards, extra: remaining, taken, durable } = local;
      attempted = taken;
      if (op && !ref.story && local.story) op.ref = this.owner(key, undefined, local.story);
      const residual = new Map(remaining.map((c) => [c.id, c]));
      seen = cards;
      if (taken.length || cards.length) {
        this.store(t.objectStore('cards'), local.disk, target, cards, moves, residual, local.provisional);
      }
      return { cards, taken, target, remaining, durable, revision: local.revision };
    }, failed);
    if (!ref.active || cleared()) return { cards: undefined, saved: false };
    if (r && !r.v && op) this.release(op);
    if (!r?.v) return { cards: seen, saved: false };
    const { target, taken, remaining, durable, revision } = r.v;
    const current = target === cardTarget(key, moves) && (revision === moves.revision ||
      taken.every(({ ref }) => ref.active && target === cardTarget(ref.key, moves)));
    if (!current) failed();
    const saved = current && revision === moves.revision;
    if (saved && story && transfers && this.versions.transfers.get(story) === transfers && transfers.delete(target)) {
      for (const [route, to] of this.known.get(story)?.draftCards ?? []) {
        if (to === target && moves.get(route) === target) this.settled.set(route, target);
      }
      if (!transfers.size) this.versions.transfers.delete(story);
    }
    if (current && taken.length) {
      for (const item of taken) this.release(item);
      const held = new Map<string, Card[]>();
      for (const card of remaining) {
        if (durable?.has(card.id)) continue;
        const route = owners.get(card) ?? target;
        const group = held.get(route) ?? [];
        group.push(card);
        held.set(route, group);
      }
      for (const [route, incoming] of held) {
        this.hold({ ref: this.owner(route, undefined, ref.story), action: { incoming }, order });
      }
    }
    const cards = saved ? r.v.cards : (await this.list(link, moves, key)).cards;
    return { cards, saved: saved && ref.active };
  }
}
