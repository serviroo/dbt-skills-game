import { uid } from './store';
import { req, STORAGE_SAVING_CHANGE, type IdbLink } from './idb-link';
import { canWrite, cleared, mayWrite } from '../core/cleared';
import { STORY_CAP, validId, type Card, type Chapter } from './storystore';
import type { StoryVersions } from './story-write';
import {
  CardRoutes, cardTarget, readCardMoves, source, matches, observed, snapshot, type Evidence,
  type PendingStories, type Restore, type Snapshot, type StoredStory,
} from './story-ownership';
export { CardRoutes, cardTarget, readCardMoves } from './story-ownership';
import type { Erasures } from './story-erasure';
import type { Mirror } from './story-draft';
import { CardScope, LISTED, authority, cleanCard, draftOf, mergeCards,
  type CardChange, type CardOwner, type CardRead, type ImportList } from './story-card-data';
export { cardLists, cleanCard, mergeCards, skippedCards } from './story-card-data';
export type { CardChange, CardOwner, CardRead } from './story-card-data';
type Change = CardChange | ((cards: Card[]) => Card[]);
const stores = ['cards', 'stories', 'chapters'];
const owners = new WeakMap<Card, string>();
const imported = new WeakSet<Card>();

function owned(card: Card, key?: string) {
  if (key?.includes(':')) owners.set(card, key);
  return card;
}

function clean(cards: Card[], prior: Card[], key: string) {
  const list = cards.flatMap((card) => {
    const next = cleanCard(card);
    if (!next) return [];
    const existing = prior.find((item) => item.id === next.id);
    return [owned(next, existing ? owners.get(existing) : key)];
  });
  if (list.length <= STORY_CAP.cards) return list;
  const keep = new Set([...list].sort((a, b) => b.t - a.t).slice(0, STORY_CAP.cards));
  return list.filter((c) => keep.has(c));
}

type Action = CardChange | { incoming: Card[] } | { replace: Card[] };
type Operation = {
  ref: CardOwner; order: number; action: Action | Change; timer?: number; passive?: boolean; failed?: boolean;
};

export function updateCards(cards: Card[], action: Action, key: string, unread = false): Card[] {
  if ('incoming' in action) {
    const all = new Map(cards.map((card) => [card.id, card]));
    for (const card of action.incoming) {
      const prior = all.get(card.id);
      if (prior && card.t <= prior.t) continue;
      const next = owned({ ...card }, prior ? owners.get(prior) : key);
      if (imported.has(card) && (!prior || imported.has(prior))) imported.add(next);
      all.set(card.id, next);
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

const editKey = (ref: CardOwner, id: string) => [ref.story, ref.key, id].join('/');

export class CardLists {
  private changes = new Map<string, Set<Operation>>();
  private waiting = new Set<ImportList>();
  private outstanding = 0;
  private failures = 0;
  private order = 0;
  private edits = new Map<string, Operation>();
  private live = new Map<string, object>();
  private get known() { return this.stories.latest; }
  private get restores() { return this.stories.restores; }
  private chapters = new Map<string, string>();
  private settled = new Map<string, string>();
  private superseded = new WeakSet<Operation>();
  constructor(private versions: StoryVersions, private local: Map<string, Chapter>, private stories: PendingStories,
    private saveParent: (file: Restore) => Promise<void>, private abandon: (id: string) => void,
    private cardsChanged: (page: string, stored: boolean, source?: CardRead) => void) {}

  get pending() { return !!(this.changes.size || this.waiting.size || this.restores.deferred.size); }
  get unresolved() {
    for (const group of this.changes.values()) for (const op of group) if (typeof op.action === 'function') return true;
    return false;
  }

  get status() {
    if (this.waiting.size || this.failures || this.restores.deferred.size ||
      [...this.restores.pending.values()].some((file) => !file.creation))
      return 'failed';
    return this.outstanding ? 'saving' : 'saved';
  }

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

  private provisional(key: string, story?: string, dry = false) {
    const row = this.local.get(key), header = story && this.known.get(story);
    if (row && row.story === story && row.kind === 'page' && header && !header.chapters.includes(key)
      && this.stories.get(story)?.chapters.includes(key)) return this.versions.cardsFor(row, !dry);
    return key;
  }

  private bind(list: ImportList, dry = false) {
    const address = list.file?.moves?.get(list.from) ?? list.key, row = this.local.get(address);
    if (list.version && row && row.story === list.story && this.versions.version(row) === list.version)
      return this.versions.cardsFor(row, !dry);
    if (list.key.includes(':')) return list.key;
    return list.file ? address : this.provisional(address, list.evidence?.story, dry);
  }

  async prepare() {
    await this.restores.prepare();
    for (const row of this.waiting) if (row.file && !this.restores.deferred.has(row.file)) row.key = this.bind(row);
  }

  private publish(file: Restore) {
    if (cleared() || file.seen.changed || this.restores.pending.get(file.id) !== file) return;
    return file.publishing ??= this.saveParent(file).finally(() => { delete file.publishing; });
  }

  async drain(link: IdbLink, explicit = false) {
    const parents = this.restores.retries();
    if (cleared() || !parents.length && this.status === 'saved') return;
    if (parents.length || this.status === 'failed') link.wake(explicit);
    const through = this.order, moves = this.versions.moves;
    if (this.restores.deferred.size) await this.prepare();
    if (this.ready) await this.resume(link);
    const work = this.operations(moves, undefined, through).filter((op) => !op.passive);
    const ready = work.filter((op) => {
      clearTimeout(op.timer);
      return !op.ref.story || !this.restores.pending.has(op.ref.story);
    });
    await Promise.all([this.submit(link, ready, through),
      ...this.restores.retries(work).map((file) => this.publish(file))]);
    this.fail(work.filter(({ ref }) => ref.story && this.restores.pending.has(ref.story)));
  }

  private fail(ops: Operation[]) {
    const before = this.status;
    for (const op of ops) if (!op.passive && !op.failed && this.held(op)) {
      op.failed = true;
      this.failures++;
    }
    this.notify(before);
  }

  private async submit(link: IdbLink, work: Operation[], through: number, transfers: CardOwner[] = []) {
    const recovered: { ref: CardOwner; target: string; revision: number; rows: Card[] }[] = [];
    if (this.ready) {
      this.fail(work);
      return { wrote: false, unsaved: work.length, recovered };
    }
    const groups = new Map<string, { ref: CardOwner; owed: Operation[]; transfer?: boolean }>();
    const binding = (ref: CardOwner) => (ref.story ?? '') + '/' + ref.key;
    for (const ref of transfers) groups.set(binding(ref), { ref, owed: [], transfer: true });
    for (const op of work) if (this.held(op)) {
      const key = binding(op.ref), group = groups.get(key) ?? { ref: op.ref, owed: [] };
      group.owed.push(op);
      groups.set(key, group);
    }
    const results = await Promise.all([...groups.values()].map(async ({ ref, owed, transfer }) => {
      const options = { through, owed: transfer ? undefined : owed };
      const result = await this.write(link, this.versions.moves, ref, undefined, options);
      if (result.recovery) recovered.push(result.recovery);
      return result.saved && !owed.some((op) => this.held(op) || this.superseded.has(op));
    }));
    this.fail(work);
    return { wrote: results.some(Boolean), unsaved: results.filter((saved) => !saved).length, recovered };
  }

  private hold(op: Operation) {
    const before = this.status, page = source(op.ref.key);
    const group = this.changes.get(page) ?? new Set();
    this.changes.set(page, group.add(op));
    if (!op.passive) this.outstanding++;
    if (op.failed) this.failures++;
    this.notify(before);
  }

  private held(op: Operation) {
    return this.changes.get(source(op.ref.key))?.has(op);
  }

  private release(op: Operation) {
    const before = this.status, page = source(op.ref.key), group = this.changes.get(page);
    if (!group?.delete(op)) return;
    clearTimeout(op.timer);
    if ('edit' in op.action) {
      const key = editKey(op.ref, op.action.edit.id);
      if (this.edits.get(key) === op) this.edits.delete(key);
    }
    if (!group.size) this.changes.delete(page);
    if (!op.passive) this.outstanding--;
    if (op.failed) this.failures--;
    this.notify(before);
  }

  edit(link: IdbLink, ref: CardOwner, edit: Card) {
    if (!ref.active || cleared()) return;
    const key = editKey(ref, edit.id), last = this.edits.get(key);
    const op: Operation = { ref, action: { edit: { ...edit } }, order: ++this.order, failed: last?.failed };
    this.edits.set(key, op);
    this.hold(op);
    if (last) this.release(last);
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
      if (key.startsWith(next.id + ':') && versions.transfers.get(next.id)?.has(to) && homes.get(key) !== to)
        routes.set(key, to);
    }
    for (const [key, to] of moves) if (key.includes(':')) routes.set(key, to);
    for (const key of routes.keys()) homes.delete(key);
    if (homes.size) next.cardHomes = [...homes];
    else delete next.cardHomes;
    next.cardRevision = uid();
    if (routes.size) next.draftCards = [...routes];
    else delete next.draftCards;
  }

  private get ready() { return [...this.waiting].some((l) => !l.file || !this.restores.deferred.has(l.file)); }

  private async resume(link: IdbLink) {
    const read = await link.tx(stores, 'readonly', (t) => snapshot(t, this.verify));
    if (read && this.waiting.size && !cleared()) this.resolve(read.v, this.versions.moves);
  }

  async flush(link: IdbLink, versions: StoryVersions, story: StoredStory) {
    const owner = this.owner(story.id, undefined, story.id);
    if (this.ready) await this.resume(link);
    if (!owner.active || cleared()) return;
    const transfers = new Set(versions.transfers.get(story.id));
    for (const [, target] of story.draftCards ?? []) transfers.add(target);
    if (transfers.size) versions.transfers.set(story.id, transfers);
    const work = this.operations(versions.moves).filter(({ ref }) => ref.story === story.id);
    await this.submit(link, work, this.order, [...transfers].map((key) => this.owner(key, undefined, story.id)));
  }

  owner(key: string, card?: Card, story?: string): CardOwner {
    key = card && owners.get(card) || key;
    story ??= key.includes(':') ? key.split(':')[0] : this.chapters.get(key) ?? this.local.get(key)?.story;
    const id = story ? story + ':' : key, live = this.live;
    const token = live.get(id) ?? {};
    live.set(id, token);
    return { key, story, get active() { return live.get(id) === token; } };
  }

  stale(id: string, header?: StoredStory) {
    const prior = this.known.get(id);
    const seen = this.restores.pending.get(id)?.seen ?? (prior && observed(id, prior));
    return !!seen && !matches(seen, id, header);
  }

  observe(id: string, header?: StoredStory, published = false) {
    if (cleared()) return;
    const before = this.status;
    if (published) this.restores.publish(id, header, this.waiting);
    if (this.restores.observe(id, header)) {
      for (const list of this.waiting) if (authority(list)?.changed) this.waiting.delete(list);
    }
    if (!published && this.stale(id, header)) {
      this.abandon(id);
      this.retire(id);
    }
    if (header) {
      this.known.set(id, header);
      readCardMoves(header, this.versions.moves);
      for (const [key, to] of this.settled) {
        if (key.startsWith(id + ':') && this.versions.moves.get(key) !== to) this.settled.delete(key);
      }
    }
    this.notify(before);
  }

  verify = (headers: StoredStory[]) => {
    const current = new Set(headers.map((s) => s.id));
    const ids = new Set([...this.known.keys(), ...this.restores.watchingIds]);
    for (const id of ids) if (!current.has(id)) this.observe(id);
    for (const header of headers) this.observe(header.id, header);
    return headers;
  };

  clear() {
    for (const group of this.changes.values()) for (const op of group) this.release(op);
    const before = this.status;
    this.waiting.clear();
    this.restores.clear();
    this.notify(before);
    this.known.clear();
    this.live.clear();
    this.versions.moves.listeners.clear();
    this.versions.moves.clear();
    this.chapters.clear();
    this.settled.clear();
  }

  private async deletionRows(cur: StoredStory, base: StoredStory | undefined, t?: IDBTransaction) {
    const { id } = cur, { moves } = this.versions;
    const pages = t?.objectStore('chapters'), cards = t?.objectStore('cards');
    const chapters = new Map<string, string>(), changes = new Map<string, unknown[]>();
    const contents: string[] = [];
    if (t && pages) {
      const disk = await req<StoredStory | undefined>(t.objectStore('stories').get(id));
      this.observe(id, disk);
      if (disk && cur.cardLife !== disk.cardLife || JSON.stringify(disk) !== JSON.stringify(base)) return;
      const rows = pages.index('story').openCursor(id);
      for (let row = await req(rows); row; row.continue(), row = await req(rows)) {
        const page: Chapter = row.value;
        if (!validId(page.id)) return;
        chapters.set(page.id, page.rev || JSON.stringify(page));
      }
    }
    const pending = [...this.local.values()].filter((row) => row.story === id);
    const gone = new Set(chapters.keys());
    const include = async (key: string) => {
      if (!key || gone.has(key)) return;
      const local = this.local.get(key);
      if (local && local.story !== id) return;
      if (!pages || await req(pages.getKey(key)) === undefined) gone.add(key);
    };
    for (const key of [...cur.chapters, cur.notes, ...pending.map((row) => row.id)]) await include(key);
    for (const key of moves.keys()) {
      if (!key.includes(':') && moves.story(key) === id && gone.has(cardTarget(key, moves))) await include(key);
    }
    if (cards) {
      const rows = cards.openCursor();
      for (let row = await req(rows); row; row.continue(), row = await req(rows)) {
        const key = row.key, list: unknown = row.value;
        if (!validId(key)) continue;
        if (!Array.isArray(list)) {
          if (gone.has(key)) return;
          continue;
        }
        const owned: unknown[] = [], keep: unknown[] = [];
        for (const item of list) {
          const draft = draftOf(item, key);
          const mine = draft !== null && (draft ? draft.startsWith(id + ':') : gone.has(key));
          (mine ? owned : keep).push(item);
        }
        if (owned.length) contents.push(JSON.stringify([key, owned]));
        if (t?.mode === 'readwrite' && (owned.length || !list.length && gone.has(key))) changes.set(key, keep);
      }
    }
    return { chapters, gone, pending, contents, changes };
  }

  async erase(link: IdbLink, cur: StoredStory, base: StoredStory | undefined, intent: {
    erasures: Erasures; unwritten(): boolean; active(): boolean; confirm?: () => Promise<boolean>; mirrors(): Mirror[];
  }) {
    const { id } = cur;
    const active = () => !cleared() && intent.active();
    const inspect = async (t?: IDBTransaction) => {
      const rows = await this.deletionRows(cur, base, t);
      if (!rows || !active() || !t && !intent.unwritten()) return;
      const { chapters, gone, pending, contents } = rows;
      const fails = link.readFails;
      const mirrors = intent.mirrors().filter((slot) => slot.story ? slot.story === id : gone.has(slot.chapter))
        .sort((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
      if (fails !== link.readFails) return;
      const evidence = [
        JSON.stringify([[...chapters], [...gone].sort()]), ...contents, ...pending,
        ...this.operations(this.versions.moves).filter(({ ref }) => this.bound(ref, id, gone)),
        ...[...this.waiting].filter((list) => this.belongs(list, id, gone)),
        ...mirrors.map((slot) => JSON.stringify(slot)),
      ];
      return { evidence, rows, mirrors };
    };
    const read = await link.tx(stores, 'readonly', async (t) => (await inspect(t))?.evidence);
    const before = read ? read.v : intent.unwritten() ? (await inspect())?.evidence : undefined;
    if (!before || !active()) return false;
    if (intent.confirm && !await intent.confirm()) return;
    if (!active() || !read && !await mayWrite()) return false;
    const result = await intent.erasures.erase(stores, async (stage, t) => {
      const now = await inspect(t);
      if (!now || !active() || before.length !== now.evidence.length ||
        before.some((item, i) => item !== now.evidence[i])) return;
      const { gone, pending, chapters, changes } = now.rows;
      if (t) {
        const cards = t.objectStore('cards'), pages = t.objectStore('chapters');
        for (const key of chapters.keys()) pages.delete(key);
        for (const [key, keep] of changes) {
          if (keep.length) cards.put(keep, key);
          else cards.delete(key);
        }
        t.objectStore('stories').delete(id);
      }
      stage(now.mirrors);
      return { gone, pending };
    }, !!read, id);
    if (!result) return false;
    this.retire(id, result.gone);
    for (const row of result.pending) if (this.local.get(row.id) === row) this.local.delete(row.id);
    return { stored: !!read };
  }

  private bound(ref: CardOwner, id: string, gone: Set<string>) {
    return ref.story ? ref.story === id : gone.has(source(ref.key));
  }

  private belongs(list: ImportList, id: string, gone: Set<string>) {
    const owner = list.story ?? list.evidence?.story;
    return owner ? owner === id : gone.has(list.from);
  }

  private retire(id: string, erased?: Set<string>) {
    const gone = erased ?? new Set<string>(), versions = this.versions;
    const before = this.status;
    this.known.delete(id);
    this.restores.pending.delete(id);
    if (erased) {
      this.restores.observe(id, undefined, true);
      for (const list of this.waiting) if (this.belongs(list, id, gone)) this.waiting.delete(list);
    }
    this.notify(before);
    this.live.delete(id + ':');
    versions.forget(id);
    versions.moves.forget(id);
    for (const [key, sid] of this.chapters) if (sid === id) this.chapters.delete(key);
    for (const key of gone) this.live.delete(key);
    for (const group of this.changes.values()) for (const op of group) {
      if (this.bound(op.ref, id, gone)) this.release(op);
    }
    for (const from of versions.moves.keys()) if (versions.moves.story(from) === id) {
      versions.moves.delete(from);
      this.settled.delete(from);
    }
    versions.transfers.delete(id);
    versions.moves.changed();
  }

  private claim(page: string, story: string) {
    this.chapters.set(page, story);
    for (const op of this.changes.get(page) ?? []) {
      if (op.ref.story || !('incoming' in op.action)) continue;
      this.superseded.add(op);
      this.release(op);
    }
  }

  private project(disk: Map<string, unknown>, scope: CardScope, unread = false) {
    const consumed = new Map<unknown, Card>();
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
      const home = scope.raw(key);
      if (!Array.isArray(value)) {
        if (value !== undefined && (home || !scope.focus)) skip(home ?? key);
        continue;
      }
      if (home) insert(home);
      if (!scope.focus && value.length > LISTED) skip(key, value.length - LISTED);
      for (const raw of value.slice(0, LISTED)) {
        const owner = draftOf(raw, key);
        const id = scope.raw(key, owner);
        if (!id) {
          if (!scope.focus) skip(key);
          continue;
        }
        const card = cleanCard(raw);
        if (!card) { skip(id); continue; }
        if (scope.focus) consumed.set(raw, card);
        if (owner) owned(card, owner);
        if (id === key) insert(id, card);
        else arrivals.push([id, card]);
      }
    }
    for (const [id, card] of arrivals) insert(id, card);
    const lists = new Map(Array.from(groups, ([id, cards]) => [id, [...cards.values()]]));
    const apply = (op: Operation, evaluated?: Action[]) => {
      const { ref } = op, id = scope.target(ref.key, ref.story);
      if (!id) {
        if (!scope.focus) skip(source(ref.key));
        return;
      }
      const cards = lists.get(id) ?? [];
      let { action } = op;
      if (typeof action === 'function') {
        if (unread) return id;
        action = { replace: clean(action(cards.slice(0, STORY_CAP.cards)), cards, ref.key) };
      }
      evaluated?.push(action);
      lists.set(id, updateCards(cards, action, ref.key, unread));
      return id;
    };
    return { lists, skipped, groups, apply, consumed };
  }

  private operations(moves: CardRoutes, target?: string, through = this.order) {
    const pages = target ? moves.sources(target) : undefined;
    const groups = pages ? [...pages].map((id) => this.changes.get(id) ?? []) : this.changes.values();
    return Array.from(groups).flatMap((group) => [...group])
      .filter(({ ref, order }) => order <= through && ref.active
        && (!target || cardTarget(ref.key, moves, ref.story) === target))
      .sort((a, b) => a.order - b.order);
  }

  private partition(disk: Map<string, unknown>, scope: CardScope, unread: boolean, ops: Operation[]) {
    const { lists, skipped, groups, apply, consumed } = this.project(disk, scope, unread);
    const actions: Action[] = [];
    const taken = ops.filter((op) => apply(op, actions));
    const rest = new Map<string, Card[]>();
    for (const [id, cards] of lists) {
      const extra = cards.splice(STORY_CAP.cards);
      if (extra.length) rest.set(id, extra);
    }
    return { cards: lists, skipped, rest, taken, groups, actions, consumed };
  }

  private async refill(link: IdbLink, cards: Map<string, Card[]>, pages: Map<string, string>) {
    if (!canWrite() || this.waiting.size || this.restores.deferred.size) return;
    const { moves } = this.versions, through = this.order;
    const work = this.operations(moves).filter(({ action, ref }) => ref.story && this.known.has(ref.story)
      && !this.restores.pending.has(ref.story) && 'incoming' in action && action.incoming.some((c) => imported.has(c)));
    const { recovered } = await this.submit(link, work, through);
    if (!canWrite() || through !== this.order) return;
    for (const { ref, target, revision, rows } of recovered) {
      if (pages.has(target) && pages.get(target) !== ref.story) continue;
      if (ref.active && revision === moves.revision && !cards.has(target)) cards.set(target, rows);
    }
  }

  async export(link: IdbLink, disk: Map<string, unknown>, moves: CardRoutes,
    headers: StoredStory[] | undefined, chapters: Map<string, Chapter>, stored: Chapter[]) {
    for (const row of stored) if (this.changes.has(row.id)) this.claim(row.id, row.story);
    const pages = new Map([...chapters].map(([id, row]) => [id, row.story]));
    if (headers && this.waiting.size)
      this.resolve({ headers, pages: new Map(pages), disk }, moves, [], false, chapters);
    const ops = this.operations(moves).filter(({ ref: { story } }) => headers || story && this.stories.fresh(story));
    const { cards, skipped, rest } = this.partition(disk, new CardScope(moves, pages), !headers, ops);
    for (const [id, extra] of rest) skipped.set(id, (skipped.get(id) ?? 0) + extra.length);
    if (this.waiting.size) skipped.set('', this.waiting.size);
    if (!headers) await this.refill(link, cards, pages);
    return { cards, skipped, rest };
  }

  private async read(t: IDBTransaction, ref: CardOwner, moves: CardRoutes, through?: number,
    state?: CardRead) {
    const { key } = ref, page = source(key);
    const row = await req<Chapter | undefined>(t.objectStore('chapters').get(page));
    const story = ref.story ?? row?.story ?? this.local.get(page)?.story ?? moves.story(key);
    const header = story ? await req<StoredStory | undefined>(t.objectStore('stories').get(story)) : undefined;
    if (story) {
      this.observe(story, header);
      if (!ref.active) return;
      if (row) this.claim(row.id, row.story);
    }
    if (this.ready) {
      if (state) state.failed = 'ideas';
      const data = await snapshot(t, this.verify);
      if (state) state.failed = 'owner';
      if (!ref.active || cleared()) return;
      this.resolve(data, moves);
      if (!ref.active) return;
    }
    const target = cardTarget(key, moves, story), revision = moves.revision;
    if (state) state.revision = revision;
    const destination = target === page ? row : await req<Chapter | undefined>(t.objectStore('chapters').get(target));
    const keys = moves.sources(target);
    const pages = new Map<string, string>();
    if (row) pages.set(page, row.story);
    if (destination) pages.set(target, destination.story);
    await Promise.all([...keys].filter((id) => id !== page && id !== target && moves.has(id)).map(async (id) => {
      const chapter = await req<Chapter | undefined>(t.objectStore('chapters').get(id));
      if (chapter) pages.set(id, chapter.story);
    }));
    if (revision !== moves.revision) throw new Error('The chapter changed while reading ideas.');
    if (!ref.active || cleared()) return;
    if (!destination && story && (target === page || this.local.get(target)?.story === story))
      pages.set(target, story);
    const scope = new CardScope(moves, pages, target);
    if (!scope.target(key, story)) return;
    if (story && (!header || this.restores.pending.has(story)) && t.mode === 'readwrite')
      throw new Error('The story has not been saved yet.');
    if (state) state.failed = 'ideas';
    const store = t.objectStore('cards');
    const pairs = await Promise.all([...keys].map(async (id) => [id, await req<unknown>(store.get(id))] as const));
    if (revision !== moves.revision) throw new Error('The chapter changed while reading ideas.');
    const disk = new Map(pairs);
    if (!ref.active || cleared()) return;
    const ops = this.operations(moves, target, through);
    if (story && !ref.story) for (const op of ops) {
      if (op.ref === ref && !('incoming' in op.action))
        op.ref = this.owner(key, undefined, story);
    }
    const { cards, skipped, rest, taken, groups, actions, consumed } = this.partition(disk, scope, false, ops);
    return { cards: cards.get(target) ?? [], extra: rest.get(target) ?? [], skipped: skipped.get(target) ?? 0,
      disk, target, taken, actions, story, revision, consumed, durable: groups.get(target),
      provisional: destination ? undefined : story };
  }

  async list(link: IdbLink, moves: CardRoutes, id: string, state?: CardRead, retry = true):
    Promise<{ cards: Card[]; skipped: number }> {
    if (this.restores.deferred.size) await this.prepare();
    const ref = this.owner(id, undefined, state?.story);
    const r = await link.tx(stores, 'readonly', (t) => {
      if (state) {
        state.failed = 'owner';
        state.revision = moves.revision;
      }
      return this.read(t, ref, moves, undefined, state);
    });
    if (ref.active && !cleared() && r?.v && r.v.revision === moves.revision) {
      if (state) delete state.failed;
      return { cards: r.v.cards, skipped: r.v.skipped + r.v.extra.length };
    }
    if (retry && r && !cleared() && (r.v && ref.active || !state && !ref.active))
      return this.list(link, moves, id, state, false);
    if (state && state.failed !== 'ideas') state.failed = this.stories.fresh(state.story) ? 'ideas' : 'owner';
    if (!ref.active || cleared()) return { cards: [], skipped: 0 };
    const target = cardTarget(id, moves, ref.story);
    const pages = new Map<string, string>();
    if (ref.story) pages.set(target, ref.story);
    const scope = new CardScope(moves, pages, target);
    const local = this.partition(new Map(), scope, true, this.operations(moves, target));
    return { cards: local.cards.get(target) ?? [], skipped: local.rest.get(target)?.length ?? 0 };
  }

  private store(store: IDBObjectStore, disk: Map<string, unknown>, target: string,
    cards: Card[], consumed: Map<unknown, Card>, residual: Map<string, Card>, provisional?: string) {
    for (const [key, raw] of disk) {
      const rows = Array.isArray(raw) ? raw : raw === undefined ? [] : [raw];
      const keep: unknown[] = [];
      let changed = false;
      for (const item of rows.slice(0, LISTED)) {
        const card = consumed.get(item);
        if (!card) { keep.push(item); continue; }
        const extra = residual.get(card.id);
        if (!extra) continue;
        if (card.text === extra.text && card.t === extra.t) keep.push(item);
        else {
          const draft = owners.get(card);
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

  private resolve({ headers, pages, disk }: Snapshot, moves: CardRoutes,
    incoming: ImportList[] = [], dry = false, planned = this.local) {
    if (!dry && planned === this.local) for (const page of this.changes.keys()) {
      const story = pages.get(page);
      if (story) this.claim(page, story);
    }
    const current = new Map(headers.map((s) => [s.id, s]));
    const stale = new Set<string>();
    if (dry) for (const id of [...this.known.keys(), ...this.restores.pending.keys()]) {
      if (this.stale(id, current.get(id))) stale.add(id);
    }
    if (dry) for (const key of moves.keys()) {
      const owner = moves.story(key);
      if (owner && stale.has(owner)) moves.delete(key);
    }
    for (const story of headers) {
      if (dry) readCardMoves(story, moves);
      for (const id of [...story.chapters, story.notes]) if (!pages.has(id)) pages.set(id, story.id);
    }
    for (const row of planned.values()) if (!pages.has(row.id)) pages.set(row.id, row.story);
    if (dry) for (const row of this.local.values()) {
      if (!stale.has(row.story) && !pages.has(row.id)) pages.set(row.id, row.story);
    }
    const related = new Map<string, Set<string>>();
    const connect = (a: string, b: string) => related.set(a, (related.get(a) ?? new Set()).add(b));
    const scope = new CardScope(moves, pages);
    for (const key of moves.keys()) {
      const a = source(key), sid = pages.get(a);
      if (!sid || moves.story(key) !== sid) continue;
      const b = scope.target(key, sid);
      if (!b || a === b) continue;
      connect(a, b);
      connect(b, a);
    }
    const prior = this.operations(moves).filter(({ ref }) => !(dry && ref.story && stale.has(ref.story)))
      .filter((op) => !dry || typeof op.action !== 'function');
    const view = this.project(disk, scope);
    const ids = new Map<string, Map<string, Card>>();
    const contains = (id: string, card: Card) => {
      if (!ids.has(id)) ids.set(id, new Map(view.lists.get(id)?.map((c) => [c.id, c])));
      return ids.get(id)?.get(card.id);
    };
    let at = 0;
    const advance = (order: number) => {
      while (at < prior.length && prior[at].order < order) {
        const id = view.apply(prior[at++]);
        if (id) ids.delete(id);
      }
    };
    const batches: Operation[] = [], selected = new Set(incoming);
    const requested = new Map<string, Set<string>>();
    const before = this.status;
    let skipped = 0;
    for (const list of [...this.waiting, ...incoming].sort((a, b) => a.order - b.order)) {
      const { from, cards, order, file } = list;
      if (file && this.restores.deferred.has(file)) continue;
      const evidence = authority(list);
      const key = this.bind(list, dry);
      const fresh = selected.has(list);
      advance(order);
      const story = list.story ?? evidence?.story ?? pages.get(source(key)) ?? moves.story(key);
      const home = cardTarget(from, moves, story), target = scope.target(key, story);
      const header = story ? current.get(story) : undefined;
      const qualified = story && key.startsWith(story + ':');
      if (file?.blocked?.has(from) || evidence && !matches(evidence, story, header) ||
        story && !header && planned.get(target ?? source(key))?.story !== story
          && this.local.get(source(key))?.story !== story ||
        !qualified && (!target || pages.has(from) && pages.get(from) !== story)) {
        if (fresh) skipped += cards.length;
        if (!dry) this.waiting.delete(list);
        continue;
      }
      if (!target) {
        if (!dry) {
          for (const card of cards) imported.add(card);
          const op = { ref: this.owner(key, undefined, story), action: { incoming: cards }, order, failed: true };
          this.hold(op);
          batches.push(op);
          this.waiting.delete(list);
        }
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
        if (!dry && (!existing || imported.has(existing))) imported.add(card);
        const route = existing ? owners.get(existing) ?? id : id === target ? key : id;
        const group = groups.get(route) ?? [];
        group.push(card);
        groups.set(route, group);
      }
      for (const [route, incoming] of groups) {
        const id = cardTarget(route, moves, story);
        const owner = dry ? { key: route, story, active: true } : this.owner(route, undefined, story);
        const op = { ref: owner, action: { incoming }, order, failed: !fresh };
        view.apply(op);
        ids.delete(id);
        if (fresh) {
          const wanted = requested.get(id) ?? new Set();
          for (const card of incoming) wanted.add(card.id);
          requested.set(id, wanted);
        }
        if (!dry) {
          this.hold(op);
          batches.push(op);
        }
      }
      if (!dry) this.waiting.delete(list);
    }
    advance(Infinity);
    for (const [id, wanted] of requested) {
      for (const card of view.lists.get(id)?.slice(STORY_CAP.cards) ?? []) if (wanted.has(card.id)) skipped++;
    }
    if (!dry) {
      this.notify(before);
      for (const id of new Set(batches.map(({ ref }) => cardTarget(ref.key, moves, ref.story))))
        this.cardsChanged(id, false);
    }
    return { batches, skipped };
  }

  async restore(link: IdbLink, preview: Map<string, Evidence>, lists: [string, unknown[]][], moves: CardRoutes,
    destinations: Map<string, string>, rejected: Set<string>, dry: boolean,
    owner: (source: string, id: string) => Pick<ImportList, 'key' | 'story' | 'file' | 'version'>,
    planned?: Map<string, Chapter>) {
    let skipped = 0, unsaved = 0, file = 0, wrote = false;
    if (!lists.length && !this.waiting.size) return { skipped, unsaved, file, wrote };
    const incoming: ImportList[] = [];
    if (!dry) this.edits.clear();
    const order = dry ? this.order + 1 : ++this.order;
    for (const [from, list] of lists) {
      if (rejected.has(from)) { skipped += list.length; continue; }
      if (dry) file += mergeCards([], list).skipped;
      const cards = list.slice(0, LISTED).map(cleanCard).filter((c): c is Card => !!c);
      skipped += list.length - cards.length;
      const binding = owner(from, destinations.get(from) ?? from);
      const evidence = dry || binding.file ? undefined : preview.get(from);
      const intent = { from, ...binding, cards, order, evidence };
      if (!dry && (!intent.file || !this.restores.deferred.has(intent.file))) intent.key = this.bind(intent);
      incoming.push(intent);
    }
    const read = await link.tx(stores, 'readonly', (t) => snapshot(t, dry ? undefined : this.verify));
    if (cleared()) return { skipped, unsaved, file, wrote };
    if (!dry) for (const list of incoming) if (list.file && this.restores.deferred.has(list.file)) {
      this.waiting.add(list);
      unsaved++;
    }
    if (!read) {
      const before = this.status;
      const chapters = new Map(this.chapters);
      for (const s of this.known.values()) for (const id of [...s.chapters, s.notes]) chapters.set(id, s.id);
      if (!dry) for (const list of incoming) {
        if (this.waiting.has(list)) continue;
        if (authority(list)?.changed) { skipped += list.cards.length; continue; }
        if (!list.file && !list.evidence && (!list.story || !this.local.has(source(list.key)))) {
          const story = list.story ?? chapters.get(list.from);
          const header = story ? this.known.get(story) : undefined;
          if (header) list.evidence = this.restores.track(observed(story, header));
        }
        this.waiting.add(list);
        unsaved++;
      }
      this.notify(before);
      return { skipped, unsaved, file, wrote };
    }
    const selected = incoming.filter((list) => !this.waiting.has(list));
    const result = this.resolve(read.v, moves, selected, dry, planned);
    if (dry) {
      const headers = new Map(read.v.headers.map((s) => [s.id, s]));
      for (const { from, story: sid, key } of incoming) {
        const story = sid ?? read.v.pages.get(source(key)) ?? moves.story(key);
        const header = story ? headers.get(story) : undefined;
        const seen = story && preview.get(':' + story) || this.restores.track(observed(story, header));
        if (!matches(seen, story, header)) seen.changed = true;
        preview.set(from, seen);
        if (story && !preview.has(':' + story)) preview.set(':' + story, seen);
      }
    }
    skipped += result.skipped;
    if (!dry) {
      const saved = await this.submit(link, result.batches, order);
      wrote = saved.wrote;
      unsaved += saved.unsaved;
    }
    return { skipped, unsaved, file, wrote };
  }

  async write(link: IdbLink, moves: CardRoutes, owner: CardOwner | string, change?: Change,
    { through = this.order, owed, state }: { through?: number; owed?: Operation[]; state?: CardRead } = {}) {
    const ref = typeof owner === 'string'
      ? this.owner(this.provisional(owner, this.chapters.get(owner) ?? this.local.get(owner)?.story)) : owner;
    const { key, story } = ref;
    const transfers = story && this.versions.transfers.get(story);
    if (!ref.active || cleared()) return { cards: undefined, saved: false };
    const order = change ? ++this.order : through;
    const op = change && { ref, action: change, order };
    if (op) {
      this.edits.clear();
      this.hold(op);
    }
    if (this.restores.deferred.size) await this.prepare();
    const parent = story && this.restores.pending.get(story);
    if (op && parent && ref.active && this.held(op)) {
      await this.publish(parent);
      if (this.restores.pending.get(parent.id) === parent) this.fail([op]);
      const read = state ?? { story: parent.id };
      const result = ref.active && !cleared() ? await this.list(link, moves, key, read) : undefined;
      if (!ref.active || cleared()) return { cards: undefined, saved: false };
      return { cards: result?.cards, saved: !this.held(op) };
    }
    let seen: Card[] | undefined;
    let attempted: Operation[] | undefined;
    const failed = () => this.fail(attempted ?? owed ??
      this.operations(moves, cardTarget(key, moves, story), order)
        .filter((item) => item.ref.story === story || item === op));
    const needed = () => ref.active && !cleared() && (!owed || owed.some((item) => this.held(item)));
    const r = await link.tx(stores, 'readwrite', async (t) => {
      if (!needed()) return;
      const local = await this.read(t, ref, moves, order);
      if (!local || !needed() || op && !this.held(op)) return;
      if (local.revision !== moves.revision) throw new Error('The chapter changed while saving ideas.');
      const { target, cards, extra: remaining, taken, durable } = local;
      attempted = taken;
      if (op && !taken.includes(op)) {
        this.fail([op]);
        return;
      }
      const accepted = new Set<string>();
      for (const action of local.actions) {
        if ('toss' in action) accepted.delete(action.toss.id);
        if ('edit' in action) accepted.add(action.edit.id);
        if ('undo' in action) accepted.add(action.undo.id);
        if ('batch' in action) for (const card of action.batch) accepted.add(card.id);
        if ('replace' in action) for (const card of action.replace) accepted.add(card.id);
      }
      const residual = new Map<string, Card>(), stored = cards.slice(), passive: Card[] = [];
      for (const card of remaining) {
        if (durable?.has(card.id)) residual.set(card.id, card);
        else if (accepted.has(card.id)) stored.push(card);
        else passive.push(card);
      }
      seen = cards;
      const unchanged = taken.length && taken.every((item) => item.passive) && !transfers &&
        local.disk.size === 1 && [...stored, ...residual.values()].every((card) => durable?.get(card.id) === card);
      if (!unchanged && (taken.length || stored.length)) {
        this.store(t.objectStore('cards'), local.disk, target, stored, local.consumed, residual, local.provisional);
      }
      const rows = local.provisional ? [] : [...cards, ...passive]
        .filter((c) => imported.has(c) && !durable?.has(c.id)).slice(0, STORY_CAP.cards);
      return { cards, taken, target, passive, revision: local.revision, rows };
    }, failed);
    if (!ref.active || cleared()) return { cards: undefined, saved: false };
    if (!r?.v) {
      failed();
      return { cards: seen, saved: !!owed && !needed() };
    }
    const { target, taken, passive, revision } = r.v;
    const current = target === cardTarget(key, moves, story) && (revision === moves.revision ||
      taken.every(({ ref }) => ref.active && target === cardTarget(ref.key, moves, ref.story)));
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
      for (const card of passive) {
        const route = owners.get(card) ?? target;
        const group = held.get(route) ?? [];
        group.push(card);
        held.set(route, group);
      }
      for (const [route, incoming] of held) {
        this.hold({ ref: this.owner(route, undefined, ref.story), action: { incoming }, order, passive: true });
      }
    }
    if (taken.length) this.cardsChanged(target, true, state);
    const read = state ?? (story ? { story } : undefined);
    const cards = saved ? r.v.cards : (await this.list(link, moves, key, read)).cards;
    if (!ref.active || cleared()) return { cards: undefined, saved: false };
    const recovery = saved && story && r.v.rows.length ? { ref, target, revision, rows: r.v.rows } : undefined;
    return { cards, saved, recovery };
  }
}
