import { uid } from './store';
import { CARD_MODES, STORY_CAP, stampOf, validId, type Card, type CardMode } from './storystore';
import { CardRoutes, cardTarget, source, type Evidence, type Restore } from './story-ownership';

export type CardRead = { story: string; failed?: 'owner' | 'ideas'; revision?: number };
export type CardChange = { batch: Card[] } | { edit: Card } | { toss: Card } | { undo: Card; index: number };
export type CardOwner = { key: string; story?: string; readonly active: boolean };
export type ImportList = {
  from: string; key: string; story?: string; version?: string; cards: Card[]; order: number;
  evidence?: Evidence; file?: Restore;
};
export const authority = (list: ImportList) => list.file?.seen ?? list.evidence;

export const LISTED = 2000;
const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
const fin = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);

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

export function draftOf(raw: unknown, key: string) {
  if (!isObj(raw) || raw.draft === undefined) return;
  if (typeof raw.draft !== 'string') return null;
  const [story, page, work] = raw.draft.split(':');
  return validId(story) && page === key && work ? raw.draft : null;
}

export class CardScope {
  constructor(readonly moves: CardRoutes, readonly pages: Map<string, string>, readonly focus?: string) {}

  target(key: string, story?: string) {
    const page = source(key), home = this.pages.get(page);
    const qualified = key.includes(':');
    if (qualified && !key.startsWith(story + ':')) return;
    const id = cardTarget(key, this.moves, story);
    if (this.focus && id !== this.focus) return;
    if (home && home !== story && (!qualified || !this.moves.has(key))) return;
    if (this.pages.get(id) !== story) return;
    return id;
  }

  raw(key: string, draft?: string | null) {
    if (draft === null) return;
    const story = draft ? this.moves.story(draft) : this.pages.get(key) ?? this.moves.story(key);
    return this.target(draft ?? key, story);
  }
}
