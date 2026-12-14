import { uid } from './store';
import { req, type IdbLink } from './idb-link';
import { cleared } from '../core/cleared';
import { CARD_MODES, STORY_CAP, type Card, type CardMode } from './storystore';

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

type Change = (cards: Card[]) => Card[];

function clean(cards: Card[]) {
  const list = cards.map(cleanCard).filter((c): c is Card => !!c);
  if (list.length <= STORY_CAP.cards) return list;
  const keep = new Set([...list].sort((a, b) => b.t - a.t).slice(0, STORY_CAP.cards));
  return list.filter((c) => keep.has(c));
}

export function cardTarget(id: string, moves: Map<string, string>) {
  for (let i = 0; i < moves.size; i++) {
    const next = moves.get(id);
    if (!next) break;
    id = next;
  }
  return id;
}

export class CardLists {
  private changes = new Map<string, { base: Card[]; ops: Change[] }>();
  private held = new Map<string, Card[]>();

  clear() {
    this.changes.clear();
    this.held.clear();
  }

  delete(id: string) {
    this.changes.delete(id);
    this.held.delete(id);
  }

  private group(id: string, moves: Map<string, string>) {
    const target = cardTarget(id, moves);
    return [target, ...Array.from(moves.keys()).filter((key) => cardTarget(key, moves) === target)];
  }

  private combine(keys: string[], disk: Map<string, unknown>) {
    let cards: Card[] = [], skipped = 0;
    for (const id of keys) {
      const value = disk.get(id);
      if (disk.has(id) && value !== undefined && !Array.isArray(value)) skipped++;
      const pending = this.changes.get(id);
      const stored = mergeCards([], Array.isArray(value) ? value : []);
      const local = mergeCards(stored.cards, pending?.base ?? this.held.get(id) ?? []);
      const list = pending && id !== keys[0] ? pending.ops.reduce((all, fn) => fn(all), local.cards) : local.cards;
      const merged = mergeCards(cards, list);
      cards = merged.cards;
      skipped += stored.skipped + local.skipped + merged.skipped;
    }
    for (const op of this.changes.get(keys[0])?.ops ?? []) cards = op(cards);
    return { cards, skipped };
  }

  export(disk: Map<string, unknown>, moves: Map<string, string>) {
    const cards = new Map<string, Card[]>();
    const skipped = new Map<string, number>();
    const groups = new Map<string, string[]>();
    for (const key of new Set([...disk.keys(), ...this.held.keys()])) {
      const id = cardTarget(key, moves);
      const keys = groups.get(id) ?? [id];
      if (key !== id) keys.push(key);
      groups.set(id, keys);
    }
    for (const [id, keys] of groups) {
      const merged = this.combine(keys, disk);
      cards.set(id, merged.cards);
      if (merged.skipped) skipped.set(id, merged.skipped);
    }
    return { cards, skipped };
  }

  private async read(store: IDBObjectStore, keys: string[]) {
    const pairs = await Promise.all(keys.map(async (key) => [key, await req<unknown>(store.get(key))] as const));
    return this.combine(keys, new Map(pairs));
  }

  async list(link: IdbLink, moves: Map<string, string>, id: string) {
    const r = await link.tx(['cards'], 'readonly', (t) => this.read(t.objectStore('cards'), this.group(id, moves)));
    return r?.v ?? this.combine(this.group(id, moves), new Map());
  }

  async write(link: IdbLink, moves: Map<string, string>, id: string, change?: Change, incoming?: unknown[]) {
    let seen: Card[] | undefined;
    const r = await link.tx(['cards'], 'readwrite', async (t) => {
      const store = t.objectStore('cards'), keys = this.group(id, moves);
      const local = await this.read(store, keys);
      const result = change ? { cards: clean(change(local.cards)), skipped: 0 }
        : mergeCards(local.cards, incoming ?? []);
      seen = result.cards;
      if (!local.skipped) {
        if (change || incoming || result.cards.length) store.put(result.cards, keys[0]);
        for (const key of keys.slice(1)) store.delete(key);
      }
      return { ...result, keys, pending: local.skipped };
    });
    if (r && !r.v.pending) {
      for (const key of r.v.keys) this.delete(key);
      return { ...r.v, saved: true };
    }
    const target = cardTarget(id, moves);
    const memory = this.held.get(target) ?? [];
    if (change) {
      const pending = this.changes.get(target) ?? { base: memory, ops: [] };
      if (!cleared()) {
        pending.ops.push((cards) => clean(change(cards)));
        this.changes.set(target, pending);
        this.held.set(target, clean(change(memory)));
      }
      return { cards: seen, skipped: 0, saved: false };
    }
    if (r || !incoming) return { cards: seen, skipped: r ? r.v.skipped + r.v.pending : 0, saved: false };
    const local = await this.list(link, moves, target);
    const merged = mergeCards(local.cards, incoming);
    if (!cleared() && !local.skipped) {
      this.held.set(target, merged.cards);
      this.changes.get(target)?.ops.push((cards) => mergeCards(cards, incoming).cards);
    }
    return { cards: merged.cards, skipped: merged.skipped + local.skipped, saved: false };
  }
}
