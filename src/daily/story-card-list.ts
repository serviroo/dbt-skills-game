import { uid } from './store';
import { req, type IdbLink } from './idb-link';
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

export function updateCards(cards: Card[], action: Change, key: string) {
  if (typeof action === 'function') return clean(action(cards));
  if ('edit' in action) return cards.map((c) => c.id === action.edit.id
    ? owned({ ...c, text: action.edit.text }, owners.get(c) ?? key) : c);
  if ('toss' in action) return cards.filter((c) => c.id !== action.toss.id);
  const add = 'batch' in action ? action.batch : [action.undo];
  const next = cards.filter((c) => !add.some((a) => a.id === c.id));
  next.splice('batch' in action ? 0 : action.index, 0, ...add.map((c) => owned(c, key)));
  return clean(next.slice(0, STORY_CAP.cards));
}

export class CardRoutes extends Map<string, string> {
  private reverse = new Map<string, Set<string>>();
  revision = 0;
  readonly listeners = new Set<() => void>();
  readonly loaded = new Map<string, string>();

  private changed() {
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

function heldCards(prior: Card[], incoming: Card[]) {
  const held = new Map(prior.map((card) => [card.id, card]));
  for (const card of incoming) {
    const old = held.get(card.id);
    if (old ? card.t > old.t : held.size < LISTED) held.set(card.id, card);
  }
  return [...held.values()];
}

class PendingCards {
  constructor(readonly ref: CardOwner) {}

  revision = 0;
  replaced = 0;
  private replacement?: Card[];
  private incoming: Card[] = [];
  private edits = new Map<string, Card | null>();
  private added: { card: Card; index: number }[] = [];

  keep(key: string, change: Change | Card[], seen?: Card[]) {
    this.revision++;
    if (Array.isArray(change)) {
      this.incoming = heldCards(this.incoming, change);
    } else if (typeof change === 'function') {
      this.replacement = seen ?? clean(change(this.apply([], key).slice(0, STORY_CAP.cards)));
      this.incoming = [];
      this.edits.clear();
      this.added = [];
    } else if ('batch' in change) {
      const batch = change.batch.map((card, index) => ({ card, index }));
      for (const item of this.added) item.index += batch.length;
      this.added = [...batch, ...this.added].slice(0, STORY_CAP.cards);
    } else {
      const card = 'edit' in change ? change.edit : 'toss' in change ? change.toss : change.undo;
      const at = this.added.findIndex((item) => item.card.id === card.id);
      if ('edit' in change) {
        if (at >= 0) this.added[at].card = card;
        else if (this.edits.get(card.id) !== null) this.edits.set(card.id, card);
      } else {
        if (at >= 0) {
          const [removed] = this.added.splice(at, 1);
          for (const item of this.added) if (item.index > removed.index) item.index--;
        } else if ('toss' in change) this.edits.set(card.id, null);
        if ('undo' in change) {
          for (const item of this.added) if (item.index >= change.index) item.index++;
          this.added.splice(change.index, 0, { card, index: change.index });
          this.added.splice(STORY_CAP.cards);
        }
      }
    }
  }

  residual(ids: Set<string>) {
    const left = new PendingCards(this.ref);
    left.incoming = this.incoming.filter((c) => ids.has(c.id));
    left.added = this.added.filter(({ card }) => ids.has(card.id));
    for (const [id, edit] of this.edits) if (ids.has(id)) left.edits.set(id, edit);
    if (left.incoming.length || left.added.length || left.edits.size) return left;
  }

  apply(cards: Card[], key: string, unread = false) {
    const base = this.replacement ? [...this.replacement, ...cards.slice(STORY_CAP.cards)] : cards;
    const all = new Map(base.map((card) => [card.id, card]));
    for (const card of this.incoming) {
      const prior = all.get(card.id);
      if (!prior || card.t > prior.t) all.set(card.id, owned(card, prior ? owners.get(prior) : key));
    }
    for (const [id, edit] of this.edits) {
      const prior = all.get(id);
      if (!edit) all.delete(id);
      else if (prior || unread) all.set(id, owned({ ...(prior ?? edit), text: edit.text }, key));
    }
    const next = [...all.values()];
    for (const { card, index } of this.added) {
      const had = next.findIndex((c) => c.id === card.id);
      if (had >= 0) next.splice(had, 1);
      if (next.length >= STORY_CAP.cards) next.push(owned(card, key));
      else next.splice(index, 0, owned(card, key));
    }
    return next;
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

type ImportList = { from: string; ref: CardOwner; cards: Card[]; order: number };

async function snapshot(t: IDBTransaction) {
  const store = t.objectStore('cards');
  const [headers, keys, values] = await Promise.all([
    req<StoredStory[]>(t.objectStore('stories').getAll()),
    req<IDBValidKey[]>(store.getAllKeys()), req<unknown[]>(store.getAll()),
  ]);
  return { headers, disk: new Map(keys.map((k, i) => [String(k), values[i]])) };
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
  private changes = new Map<string, PendingCards>();
  private waiting = new Map<string, ImportList>();
  private order = 0;
  private byPage = new Map<string, Set<string>>();
  private live = new Map<string, object>();
  private chapters = new Map<string, string>();
  private settled = new Map<string, string>();

  constructor(private known: Map<string, StoredStory>) {}

  get pending() { return this.changes.size > 0 || this.waiting.size > 0; }

  private hold(key: string, ops?: PendingCards) {
    const page = source(key);
    if (ops) {
      this.changes.set(key, ops);
      this.byPage.set(page, (this.byPage.get(page) ?? new Set()).add(key));
    } else {
      this.changes.delete(key);
      const group = this.byPage.get(page);
      group?.delete(key);
      if (!group?.size) this.byPage.delete(page);
    }
  }

  record(next: StoredStory, disk: StoredStory | undefined, versions: StoryVersions, moves: Map<string, string>) {
    if (!disk) next.cardLife = uid();
    else next.cardLife = disk.cardLife;
    const routes = new Map(disk?.draftCards);
    const homes = new Map(disk?.cardHomes?.map(([key, id]) => [id, key]));
    for (const [key, to] of routes) if (this.settled.get(key) === to) {
      routes.delete(key);
      homes.set(to, key);
    }
    for (const [key, to] of versions.moves) {
      if (key.startsWith(next.id + ':') && versions.transfers.get(next.id)?.has(to)) routes.set(key, to);
    }
    for (const [key, to] of moves) if (key.includes(':')) routes.set(key, to);
    if (homes.size) next.cardHomes = [...homes].map(([id, key]) => [key, id]);
    else delete next.cardHomes;
    if (routes.size || homes.size) next.cardRevision = uid();
    else delete next.cardRevision;
    if (routes.size) next.draftCards = [...routes];
    else delete next.draftCards;
  }

  async flush(link: IdbLink, versions: StoryVersions, story: StoredStory) {
    if (this.waiting.size) {
      const read = await link.tx(['stories', 'cards'], 'readonly', snapshot);
      if (read && this.waiting.size) this.resolve(read.v.headers, read.v.disk, versions.moves);
    }
    const transfers = new Set(versions.transfers.get(story.id));
    const routes = new Map<string, string[]>();
    for (const [key, target] of story.draftCards ?? []) {
      transfers.add(target);
      const group = routes.get(target) ?? [];
      group.push(key);
      routes.set(target, group);
    }
    for (const [key, ops] of this.changes) {
      if (ops.ref.story === story.id) transfers.add(cardTarget(key, versions.moves));
    }
    if (!transfers.size) return;
    versions.transfers.set(story.id, transfers);
    await Promise.all([...transfers].map(async (target) => {
      const ref = this.owner(target, undefined, story.id);
      if (!(await this.write(link, versions.moves, ref)).saved || !ref.active) return;
      if (versions.transfers.get(story.id) !== transfers || cardTarget(target, versions.moves) !== target) return;
      transfers.delete(target);
      for (const key of routes.get(target) ?? []) {
        if (versions.moves.get(key) === target) this.settled.set(key, target);
      }
    }));
    if (!transfers.size && versions.transfers.get(story.id) === transfers) versions.transfers.delete(story.id);
  }

  owner(key: string, card?: Card, story?: string) {
    key = card && owners.get(card) || key;
    story ??= key.includes(':') ? key.split(':')[0] : this.chapters.get(key);
    const known = this.known, header = story && known.get(story);
    const id = story ? story + ':' : key, live = this.live;
    const token = live.get(id) ?? {};
    live.set(id, token);
    return { key, story, get active() {
      return live.get(id) === token && (!header || known.get(header.id)?.cardLife === header.cardLife);
    } };
  }

  verify(disk: Map<string, StoredStory>, versions: StoryVersions, cards: Map<string, unknown>) {
    for (const [id, known] of this.known) {
      const current = disk.get(id);
      if (current && current.cardLife === known.cardLife) continue;
      this.retireOwner(id, versions.moves);
      versions.transfers.delete(id);
    }
    if (this.waiting.size) this.resolve([...disk.values()], cards, versions.moves);
  }

  private retireOwner(id: string, routes: CardRoutes) {
    this.live.delete(id + ':');
    routes.loaded.delete(id);
    for (const [key, list] of this.waiting) if (list.ref.story === id) this.waiting.delete(key);
    for (const [key, sid] of this.chapters) if (sid === id) this.chapters.delete(key);
    for (const [key, ops] of this.changes) if (ops.ref.story === id) this.hold(key);
    for (const key of routes.keys()) if (key.startsWith(id + ':')) routes.delete(key);
  }

  clear() {
    this.changes.clear();
    this.waiting.clear();
    this.byPage.clear();
    this.live.clear();
    this.chapters.clear();
    this.settled.clear();
  }

  async erase(t: IDBTransaction, cur: Story, pending: Chapter[], moves: Map<string, string>, base?: Story) {
    const pages = t.objectStore('chapters'), cards = t.objectStore('cards');
    const disk = await req<Story | undefined>(t.objectStore('stories').get(cur.id));
    if (disk && !disk.removed && disk.rev !== base?.rev) return;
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
    for (const [key, list] of this.waiting) {
      if (gone.has(list.from) || list.ref.story === id) this.waiting.delete(key);
    }
    this.live.delete(id + ':');
    versions.moves.loaded.delete(id);
    for (const key of gone) {
      this.live.delete(key);
      this.chapters.delete(key);
    }
    for (const key of this.changes.keys()) {
      if (gone.has(source(key)) || this.changes.get(key)?.ref.story === id) this.hold(key);
    }
    for (const [from, to] of versions.moves) {
      if (gone.has(source(from)) || gone.has(to) || from.startsWith(id + ':')) {
        versions.moves.delete(from);
        this.settled.delete(from);
      }
    }
    versions.transfers.delete(id);
  }

  private partition(disk: Map<string, unknown>, moves: Map<string, string>, target?: string) {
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
    const taken = [];
    const pages = target && moves instanceof CardRoutes ? moves.sources(target) : undefined;
    const keys = pages ? [...pages].flatMap((id) => [...this.byPage.get(id) ?? []]) : this.changes.keys();
    for (const key of keys) {
      const id = cardTarget(key, moves), ops = this.changes.get(key);
      if (!ops?.ref.active || target && id !== target) continue;
      lists.set(id, ops.apply(lists.get(id) ?? [], key, !disk.size));
      taken.push({ key, ops, revision: ops.revision });
    }
    const rest = new Map<string, Card[]>();
    for (const [id, cards] of lists) {
      const extra = cards.splice(STORY_CAP.cards);
      if (extra.length) rest.set(id, extra);
    }
    return { cards: lists, skipped, rest, taken };
  }

  export(disk: Map<string, unknown>, moves: Map<string, string>) {
    const { cards, skipped, rest } = this.partition(disk, moves);
    for (const [id, extra] of rest) skipped.set(id, (skipped.get(id) ?? 0) + extra.length);
    return { cards, skipped, rest };
  }

  private async read(t: IDBTransaction, ref: CardOwner, moves: CardRoutes) {
    const { key } = ref;
    const row = await req<Chapter | undefined>(t.objectStore('chapters').get(source(key)));
    const held = this.byPage.get(source(key));
    const pending = held && [...held].map((id) => this.changes.get(id)?.ref).find((r) => r?.active && r.story);
    const story = ref.story ?? row?.story ?? pending?.story
      ?? [...this.waiting.values()].find((list) => list.ref.active && list.ref.key === key)?.ref.story;
    if (row) this.chapters.set(row.id, row.story);
    let header: StoredStory | undefined;
    if (story) {
      header = await req<StoredStory | undefined>(t.objectStore('stories').get(story));
      const known = this.known.get(story);
      if (known && (!header || known.cardLife !== header.cardLife)) {
        this.retireOwner(story, moves);
        return;
      }
      if (row && row.story !== story) return;
      if (!header && t.mode === 'readwrite') throw new Error('The story has not been saved yet.');
      if (header && !known) this.known.set(story, header);
      readCardMoves(header, moves);
    }
    const target = cardTarget(key, moves), revision = moves.revision;
    const store = t.objectStore('cards'), keys = moves.sources(target);
    const imports = new Map<string, ImportList>();
    const related = new Set<string>();
    for (const [id, list] of this.waiting) {
      if (list.ref.story && list.ref.story !== story) continue;
      const home = cardTarget(list.from, moves), to = cardTarget(list.ref.key, moves);
      if (!keys.has(home) && to !== target) continue;
      imports.set(id, list);
      related.add(home);
      related.add(to);
    }
    if (imports.size) {
      for (const [route, to] of [...header?.draftCards ?? [], ...header?.cardHomes ?? []]) {
        if (related.has(source(route))) related.add(to);
      }
      for (const id of related) for (const page of moves.sources(id)) keys.add(page);
    }
    const destination = target === source(key) ? row
      : await req<Chapter | undefined>(t.objectStore('chapters').get(target));
    if (story && destination && story !== destination.story) return;
    const pairs = await Promise.all([...keys].map(async (id) => [id, await req<unknown>(store.get(id))] as const));
    if (revision !== moves.revision) throw new Error('The chapter changed while reading ideas.');
    const disk = new Map(pairs);
    if (imports.size) this.resolve(header ? [header] : [], disk, moves, [], false, imports);
    const { cards, skipped, rest, taken } = this.partition(disk, moves, target);
    return { cards: cards.get(target) ?? [], extra: rest.get(target) ?? [], skipped: skipped.get(target) ?? 0,
      disk, target, taken, story, revision, provisional: destination ? undefined : story };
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
    const local = this.partition(new Map(), moves, target);
    return { cards: local.cards.get(target) ?? [], skipped: local.rest.get(target)?.length ?? 0 };
  }

  private store(store: IDBObjectStore, disk: Map<string, unknown>, target: string,
    cards: Card[], moves: CardRoutes, residual: Set<string>, provisional?: string) {
    for (const [key, raw] of disk) {
      const rows = Array.isArray(raw) ? raw : raw === undefined ? [] : [raw];
      const keep = rows.slice(0, LISTED).filter((item) => {
        if (cardTarget(draftOf(item, key) ?? key, moves) !== target) return true;
        const card = cleanCard(item);
        return !card || residual.has(card.id);
      });
      const untouched = rows.length > LISTED ? keep.concat(rows.slice(LISTED)) : keep;
      if (key === target) {
        const list = cards.map((card) => {
          const draft = owners.get(card);
          if (draft && source(draft) === key) return { ...card, draft };
          const token = draft?.split(':')[2] ?? card.id;
          return provisional ? { ...card, draft: `${provisional}:${key}:${token}` } : card;
        });
        store.put(list.concat(untouched), key);
      } else if (untouched.length !== rows.length) {
        if (untouched.length) store.put(untouched, key);
        else store.delete(key);
      }
    }
  }

  private resolve(headers: StoredStory[], disk: Map<string, unknown>, moves: Map<string, string>,
    incoming: ImportList[] = [], dry = false, waiting = this.waiting) {
    const related = new Map<string, Set<string>>();
    const chapters = new Map<string, string>();
    const current = new Map(headers.map((s) => [s.id, s]));
    for (const story of headers) {
      readCardMoves(story, moves);
      if (!dry && !this.known.has(story.id)) this.known.set(story.id, story);
      for (const id of [...story.chapters, story.notes]) chapters.set(id, story.id);
      for (const [key, to] of [...story.draftCards ?? [], ...story.cardHomes ?? []]) {
        const id = source(key);
        if (chapters.get(id) === story.id && chapters.get(to) === story.id) {
          related.set(id, (related.get(id) ?? new Set()).add(to));
        }
      }
    }
    const preview = this.export(disk, moves);
    const batches = new Map<string, { ref: CardOwner; cards: Card[] }>();
    const ids = new Map<string, Set<string>>();
    const contains = (id: string, card: Card) => {
      if (!ids.has(id)) {
        const cards = [...preview.cards.get(id) ?? [], ...preview.rest.get(id) ?? []];
        ids.set(id, new Set(cards.map((c) => c.id)));
      }
      return ids.get(id)?.has(card.id);
    };
    let skipped = 0;
    const lists = [];
    for (const [key, list] of waiting) {
      if (this.waiting.get(key) !== list) continue;
      lists.push(list);
      if (!dry) this.waiting.delete(key);
    }
    for (const { from, ref, cards, order } of [...lists, ...incoming]) {
      const home = cardTarget(from, moves), target = cardTarget(ref.key, moves);
      const known = ref.story && this.known.get(ref.story);
      const header = ref.story && current.get(ref.story);
      const foreign = ref.story && chapters.has(target) && chapters.get(target) !== ref.story;
      if (!ref.active || foreign || known && (!header || header.cardLife !== known.cardLife)) {
        skipped += cards.length;
        continue;
      }
      const add = (key: string, card?: Card) => {
        if ((this.changes.get(key === target ? ref.key : key)?.replaced ?? 0) > order) return;
        let batch = batches.get(key);
        if (!batch) {
          const binding = key === target && ref.story ? ref : this.owner(key, undefined, chapters.get(key));
          batches.set(key, batch = { ref: binding, cards: [] });
        }
        if (card) batch.cards.push(card);
      };
      if (!cards.length) add(target);
      for (const card of cards) {
        let key = target;
        if (home !== target && ref.story && chapters.get(home) === ref.story && contains(home, card)) key = home;
        else if (home === target && !contains(home, card)) {
          for (const other of related.get(home) ?? []) if (contains(other, card)) { key = other; break; }
        }
        add(key, card);
      }
    }
    for (const [id, batch] of batches) {
      const extra = new Set(preview.rest.get(id)?.map((c) => c.id));
      const unique = new Map<string, Card>();
      for (const card of batch.cards) {
        const prior = unique.get(card.id);
        if (!prior || card.t > prior.t) unique.set(card.id, card);
      }
      const fresh = [...unique.values()].filter((c) => !extra.has(c.id));
      skipped += mergeCards(preview.cards.get(id) ?? [], fresh).skipped + (preview.skipped.get(id) ?? 0);
      if (dry) continue;
      const { ref } = batch, prior = this.changes.get(ref.key);
      const held = prior?.ref.active ? prior : new PendingCards(ref);
      held.keep(ref.key, [...unique.values()]);
      this.hold(ref.key, held);
    }
    return { batches, skipped };
  }

  async restore(link: IdbLink, lists: [string, unknown[]][], moves: Map<string, string>,
    destinations: Map<string, string>, rejected: Set<string>, dry: boolean,
    owner: (source: string, id: string) => CardOwner) {
    let skipped = 0, unsaved = 0, file = 0, wrote = false;
    if (!lists.length && !this.waiting.size) return { skipped, unsaved, file, wrote };
    const incoming: ImportList[] = [];
    for (const [from, list] of lists) {
      if (rejected.has(from)) { skipped += list.length; continue; }
      if (dry) file += mergeCards([], list).skipped;
      const cards = list.slice(0, LISTED).map(cleanCard).filter((c): c is Card => !!c);
      skipped += list.length - cards.length;
      incoming.push({ from, ref: owner(from, destinations.get(from) ?? from), cards, order: this.order });
    }
    const read = await link.tx(['stories', 'cards'], 'readonly', snapshot);
    if (!read) {
      const chapters = new Map<string, string>();
      if (!dry) for (const story of this.known.values()) {
        for (const id of [...story.chapters, story.notes]) chapters.set(id, story.id);
      }
      for (const { from, ref: owner, cards, order } of incoming) {
        skipped += mergeCards([], cards).skipped;
        if (dry || cleared() || !owner.active) continue;
        const ref = owner.story ? owner : this.owner(owner.key, undefined, chapters.get(from));
        const key = JSON.stringify([from, ref.story, ref.key, order]);
        const prior = this.waiting.get(key);
        const held = heldCards(prior?.ref.active ? prior.cards : [], cards);
        this.waiting.set(key, { from, ref, cards: held, order });
        unsaved++;
      }
      return { skipped, unsaved, file, wrote };
    }
    const result = this.resolve(read.v.headers, read.v.disk, moves, incoming, dry);
    skipped += result.skipped;
    if (!dry && moves instanceof CardRoutes) for (const { ref } of result.batches.values()) {
      if ((await this.write(link, moves, ref)).saved) wrote = true;
      else unsaved++;
    }
    return { skipped, unsaved, file, wrote };
  }

  async write(link: IdbLink, moves: CardRoutes, owner: CardOwner | string, change?: Change) {
    let ref = typeof owner === 'string' ? this.owner(owner) : owner;
    const { key } = ref;
    let seen: Card[] | undefined;
    const r = await link.tx(stores, 'readwrite', async (t) => {
      const local = await this.read(t, ref, moves);
      if (!local || !ref.active || cleared()) return;
      if (local.revision !== moves.revision) throw new Error('The chapter changed while saving ideas.');
      const { target, extra, taken } = local;
      if (!ref.story && local.story) ref = this.owner(key, undefined, local.story);
      const cards = change ? updateCards(local.cards, change, key) : local.cards;
      const ids = new Set(cards.map((c) => c.id));
      const remaining = extra.filter((c) => !ids.has(c.id));
      cards.push(...remaining.splice(0, STORY_CAP.cards - cards.length));
      const residual = new Set(remaining.map((c) => c.id));
      seen = cards;
      if (change || taken.length || cards.length) {
        this.store(t.objectStore('cards'), local.disk, target, cards, moves, residual, local.provisional);
      }
      return { cards, taken, target, residual, revision: local.revision };
    });
    if (!ref.active || cleared() || r && !r.v) return { cards: undefined, saved: false };
    if (r?.v) {
      const { target, taken, residual, revision } = r.v;
      let current = revision === moves.revision;
      for (const { key, ops, revision } of taken) {
        if (this.changes.get(key) !== ops || ops.revision !== revision || target !== cardTarget(key, moves)) {
          current = false;
          continue;
        }
        this.hold(key, ops.residual(residual));
      }
      const cards = current ? r.v.cards : (await this.list(link, moves, key)).cards;
      return { cards, saved: current && ref.active && !residual.size };
    }
    if (change) {
      const prior = this.changes.get(key);
      const held = prior?.ref.active ? prior : new PendingCards(ref);
      if (typeof change === 'function') held.replaced = ++this.order;
      held.keep(key, change, seen);
      this.hold(key, held);
    }
    return { cards: seen, saved: false };
  }
}
