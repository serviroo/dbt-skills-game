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
export type CardOwner = { key: string; readonly active: boolean };
const owners = new WeakMap<Card, string>();
const source = (key: string) => key.split(':')[1] ?? key;

function owned(card: Card, key?: string) {
  if (key?.includes(':')) owners.set(card, key);
  return card;
}

function draftOf(raw: unknown, key: string) {
  return isObj(raw) && typeof raw.draft === 'string' && source(raw.draft) === key ? raw.draft : undefined;
}

function importCards(cards: Card[], incoming: unknown[], key: string) {
  const result = mergeCards(cards, incoming);
  for (const card of result.cards) {
    const prior = cards.find((c) => c.id === card.id);
    owned(card, prior ? owners.get(prior) : key);
  }
  return result;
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

class PendingCards {
  revision = 0;
  private replacement?: Card[];
  private incoming: Card[] = [];
  private edits = new Map<string, Card | null>();
  private added: { card: Card; index: number }[] = [];

  keep(key: string, change?: Change, incoming?: unknown[], seen?: Card[]) {
    this.revision++;
    if (!change) {
      this.incoming = mergeCards(this.incoming, incoming ?? []).cards;
    } else if (typeof change === 'function') {
      this.replacement = seen ?? clean(change(this.apply([], key).cards));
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

  apply(cards: Card[], key: string, moved = false, unread = false) {
    const merged = importCards(this.replacement ?? cards, this.incoming, key);
    let next = merged.cards.flatMap((c) => {
      const edit = this.edits.get(c.id);
      return edit === null ? [] : [edit ? owned({ ...c, text: edit.text }, key) : c];
    });
    if (unread) for (const edit of this.edits.values()) {
      if (!edit || next.some((c) => c.id === edit.id)) continue;
      if (next.length < STORY_CAP.cards) next.push(owned(edit, key));
      else merged.skipped++;
    }
    for (const { card, index } of this.added) {
      if (moved && next.length >= STORY_CAP.cards && !next.some((c) => c.id === card.id)) merged.skipped++;
      else next = updateCards(next, { undo: card, index }, key);
    }
    return { cards: next, skipped: merged.skipped };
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

type StoredStory = Story & { draftCards?: [string, string][] };

export function fileStory({ receipts, edits, draftCards, ...s }: StoredStory) {
  return { ...s, chapters: [...s.chapters] };
}

export function readCardMoves(story: StoredStory | undefined, moves: Map<string, string>) {
  for (const [key, target] of story?.draftCards ?? []) if (!moves.has(key)) moves.set(key, target);
}

export class CardLists {
  private changes = new Map<string, PendingCards>();
  private live = new Map<string, object>();
  private settled = new Map<string, string>();

  record(next: StoredStory, disk: StoredStory | undefined, versions: StoryVersions, moves: Map<string, string>) {
    const routes = new Map(disk?.draftCards);
    for (const [key, to] of routes) if (this.settled.get(key) === to) routes.delete(key);
    for (const [key, to] of versions.moves) {
      if (key.startsWith(next.id + ':') && versions.transfers.get(next.id)?.has(to)) routes.set(key, to);
    }
    for (const [key, to] of moves) if (key.includes(':')) routes.set(key, to);
    if (routes.size) next.draftCards = [...routes];
    else delete next.draftCards;
  }

  async flush(link: IdbLink, versions: StoryVersions, story: StoredStory) {
    const transfers = versions.transfers.get(story.id) ?? new Set<string>();
    for (const [, target] of story.draftCards ?? []) transfers.add(target);
    for (const key of this.changes.keys()) {
      if (key.startsWith(story.id + ':')) transfers.add(cardTarget(key, versions.moves));
    }
    if (!transfers.size) return;
    versions.transfers.set(story.id, transfers);
    await Promise.all([...transfers].map(async (target) => {
      if (!(await this.write(link, versions.moves, target)).saved) return;
      transfers.delete(target);
      for (const [key, to] of story.draftCards ?? []) if (to === target) this.settled.set(key, to);
    }));
    if (!transfers.size) versions.transfers.delete(story.id);
  }

  owner(key: string, card?: Card) {
    key = card && owners.get(card) || key;
    const id = key.includes(':') ? key.split(':')[0] + ':' : key, live = this.live;
    const token = live.get(id) ?? {};
    live.set(id, token);
    return { key, get active() { return live.get(id) === token; } };
  }

  clear() {
    this.changes.clear();
    this.live.clear();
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
    const sources = new Set([...moves.keys()].filter((key) => key.startsWith(cur.id + ':')).map(source));
    for (const key of sources) if (!gone.has(key)) {
      const list = await req<unknown>(cards.get(key));
      if (!Array.isArray(list)) continue;
      const keep = list.filter((card) => !draftOf(card, key)?.startsWith(cur.id + ':'));
      if (keep.length !== list.length) cards.put(keep, key);
    }
    for (const key of gone) cards.delete(key);
    t.objectStore('stories').delete(cur.id);
    return gone;
  }

  retire(id: string, gone: Set<string>, versions: StoryVersions) {
    this.live.delete(id + ':');
    for (const key of gone) this.live.delete(key);
    for (const key of this.changes.keys()) {
      if (gone.has(source(key)) || key.startsWith(id + ':')) this.changes.delete(key);
    }
    for (const [from, to] of versions.moves) {
      if (gone.has(source(from)) || gone.has(to) || from.startsWith(id + ':')) {
        versions.moves.delete(from);
        this.settled.delete(from);
      }
    }
    versions.transfers.delete(id);
  }

  private group(id: string, moves: Map<string, string>) {
    const target = cardTarget(id, moves);
    const keys = new Set([target]);
    for (const key of moves.keys()) if (cardTarget(key, moves) === target) keys.add(source(key));
    return [...keys];
  }

  private partition(disk: Map<string, unknown>, moves: Map<string, string>) {
    const lists = new Map<string, Card[]>(), skipped = new Map<string, number>();
    const skip = (id: string, n = 1) => skipped.set(id, (skipped.get(id) ?? 0) + n);
    for (const [key, value] of disk) {
      const target = cardTarget(key, moves);
      if (!Array.isArray(value)) {
        if (value !== undefined) skip(target);
        continue;
      }
      if (!lists.has(target)) lists.set(target, []);
      if (value.length > LISTED) skip(target, value.length - LISTED);
      for (const raw of value.slice(0, LISTED)) {
        const card = cleanCard(raw);
        if (!card) { skip(target); continue; }
        const owner = draftOf(raw, key);
        const id = owner ? cardTarget(owner, moves) : target;
        const list = lists.get(id) ?? [];
        const index = list.findIndex((c) => c.id === card.id);
        if (index < 0 && list.length >= STORY_CAP.cards) { skip(id); continue; }
        if (index < 0 || card.t > list[index].t) list[index < 0 ? list.length : index] = owned(card, owner);
        lists.set(id, list);
      }
    }
    for (const [key, changes] of this.changes) {
      const id = cardTarget(key, moves);
      const result = changes.apply(lists.get(id) ?? [], key, source(key) !== id, !disk.size);
      if (result.skipped) skip(id, result.skipped);
      lists.set(id, result.cards);
    }
    return { cards: lists, skipped };
  }

  export(disk: Map<string, unknown>, moves: Map<string, string>) {
    const sources = new Set(Array.from(moves.keys(), source));
    const ordered = new Map([...disk].sort(([a], [b]) => Number(sources.has(a)) - Number(sources.has(b))));
    return this.partition(ordered, moves);
  }

  private async read(store: IDBObjectStore, key: string, moves: Map<string, string>) {
    const keys = this.group(key, moves);
    const pairs = await Promise.all(keys.map(async (id) => [id, await req<unknown>(store.get(id))] as const));
    const current = this.group(key, moves);
    if (keys.join() !== current.join()) throw new Error('The chapter changed while reading ideas.');
    const disk = new Map(pairs);
    const { cards, skipped } = this.partition(disk, moves);
    return { cards: cards.get(keys[0]) ?? [], skipped: skipped.get(keys[0]) ?? 0, disk, keys };
  }

  async list(link: IdbLink, moves: Map<string, string>, id: string, retry = true):
    Promise<{ cards: Card[]; skipped: number }> {
    const r = await link.tx(['cards'], 'readonly', (t) => this.read(t.objectStore('cards'), id, moves));
    if (r && r.v.keys[0] === cardTarget(id, moves)) return r.v;
    if (r && retry) return this.list(link, moves, id, false);
    const local = this.partition(new Map(), moves);
    return { cards: local.cards.get(cardTarget(id, moves)) ?? [], skipped: 0 };
  }

  private store(store: IDBObjectStore, disk: Map<string, unknown>, target: string,
    cards: Card[], moves: Map<string, string>) {
    for (const [key, raw] of disk) {
      const keep = Array.isArray(raw)
        ? raw.filter((card) => cardTarget(draftOf(card, key) ?? key, moves) !== target) : [];
      if (key === target) {
        const list = cards.map((card) => {
          const draft = owners.get(card);
          return draft && source(draft) === key ? { ...card, draft } : card;
        });
        store.put([...list, ...keep], key);
      } else if (Array.isArray(raw) && keep.length !== raw.length) {
        if (keep.length) store.put(keep, key);
        else store.delete(key);
      }
    }
  }

  async write(link: IdbLink, moves: Map<string, string>, owner: CardOwner | string,
    change?: Change, incoming?: unknown[]) {
    const ref = typeof owner === 'string' ? this.owner(owner) : owner;
    const { key } = ref;
    const apply = (cards: Card[]) => {
      if (!change) return importCards(cards, incoming ?? [], key);
      return { cards: updateCards(cards, change, key), skipped: 0 };
    };
    let seen: Card[] | undefined;
    const r = await link.tx(['cards'], 'readwrite', async (t) => {
      const store = t.objectStore('cards');
      const local = await this.read(store, key, moves);
      const target = local.keys[0];
      if (!ref.active || cleared() || cardTarget(key, moves) !== target) return;
      const result = apply(local.cards);
      seen = result.cards;
      const taken = [...this.changes].filter(([id]) => cardTarget(id, moves) === target)
        .map(([id, ops]) => ({ id, ops, revision: ops.revision }));
      if (!local.skipped && (change || incoming || taken.length || result.cards.length)) {
        this.store(store, local.disk, target, result.cards, moves);
      }
      return { ...result, taken, target, pending: local.skipped };
    });
    if (!ref.active || cleared()) return { cards: undefined, skipped: 0, saved: false };
    if (r?.v && !r.v.pending) {
      for (const { id, ops, revision } of r.v.taken) {
        if (this.changes.get(id) === ops && ops.revision === revision) this.changes.delete(id);
      }
      const cards = r.v.target === cardTarget(key, moves) ? r.v.cards : (await this.list(link, moves, key)).cards;
      return { cards, skipped: r.v.skipped, saved: ref.active };
    }
    const pending = r?.v?.pending ?? 0;
    let skipped = pending + (r?.v?.skipped ?? 0);
    if (change || incoming && !pending) {
      if (incoming) {
        const local = await this.list(link, moves, key);
        const merged = apply(local.cards);
        if (!ref.active || cleared() || local.skipped) {
          return { ...merged, skipped: merged.skipped + local.skipped, saved: false };
        }
        seen = merged.cards;
        skipped = merged.skipped;
      }
      const held = this.changes.get(key) ?? new PendingCards();
      held.keep(key, change, incoming, seen);
      this.changes.set(key, held);
    }
    return { cards: seen, skipped, saved: false };
  }
}
