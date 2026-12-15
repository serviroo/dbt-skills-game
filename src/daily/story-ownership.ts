import { req, STORAGE_SAVING_CHANGE, type IdbLink } from './idb-link';
import { uid } from './store';
import { cleared } from '../core/cleared';
import { mergePictures } from './story-art';
import type { StoryVersions } from './story-write';
import { STORY_CAP, validId, type Chapter, type Story, type View } from './storystore';

export type StoredStory = Story & {
  draftCards?: [string, string][];
  cardHomes?: [string, string][];
  cardLife?: string;
  cardRevision?: string;
};

export type Snapshot = { headers: StoredStory[]; pages: Map<string, string>; disk: Map<string, unknown> };

export async function snapshot(t: IDBTransaction, verify?: (rows: StoredStory[]) => StoredStory[]): Promise<Snapshot> {
  const store = t.objectStore('cards'), index = t.objectStore('chapters').index('story');
  const [headers, keys, values] = await Promise.all([
    req<StoredStory[]>(t.objectStore('stories').getAll()).then(verify),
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

export type Evidence = { story?: string; life?: string; present?: boolean; changed?: boolean };
export const observed = (story: string | undefined, row?: StoredStory): Evidence =>
  ({ story, life: row?.cardLife, present: !!row });

export function matches(seen: Evidence, story: string | undefined, row?: StoredStory) {
  return !seen.changed && seen.story === story && seen.present === !!row && seen.life === row?.cardLife;
}

export const source = (key: string) => key.split(':')[1] ?? key;

type Routes = Map<string, string>;
const observedRoutes = new WeakMap<Routes, Map<string, Routes>>();

export function readCardMoves(story: StoredStory | undefined, moves: Routes) {
  if (!story) return;
  const loaded = observedRoutes.get(moves) ?? new Map<string, Routes>();
  const prior = loaded.get(story.id);
  const current = new Map<string, string>();
  for (const routes of [story.draftCards, story.cardHomes]) {
    for (const [key, target] of routes ?? []) {
      const owner = key.includes(':') ? key.split(':')[0] : moves instanceof CardRoutes && moves.story(key);
      if ((!owner || owner === story.id) && !current.has(key)) current.set(key, target);
    }
  }
  for (const [key, target] of prior ?? []) {
    if (!current.has(key) && moves.get(key) === target) moves.delete(key);
  }
  for (const [key, target] of current) {
    if (moves.has(key) && moves.get(key) !== prior?.get(key)) continue;
    if (moves instanceof CardRoutes) moves.set(key, target, story.id);
    else moves.set(key, target);
  }
  loaded.set(story.id, current);
  observedRoutes.set(moves, loaded);
}

export class CardRoutes extends Map<string, string> {
  private reverse = new Map<string, Set<string>>();
  private stories = new Map<string, string>();
  revision = 0;
  readonly listeners = new Set<() => void>();
  projection() {
    const copy = new CardRoutes();
    for (const [key, to] of this) copy.set(key, to, this.story(key));
    observedRoutes.set(copy, new Map(observedRoutes.get(this)));
    return copy;
  }

  forget(id: string) {
    observedRoutes.get(this)?.delete(id);
  }

  override clear() {
    observedRoutes.delete(this);
    this.stories.clear();
    this.reverse.clear();
    if (this.size) this.changed();
    super.clear();
  }

  changed() {
    const n = ++this.revision;
    if (!this.listeners.size) return;
    queueMicrotask(() => {
      if (n === this.revision) for (const fn of this.listeners) fn();
    });
  }

  story(key: string) {
    return key.includes(':') ? key.split(':')[0] : this.stories.get(key);
  }

  override set(key: string, target: string, story?: string) {
    if (this.get(key) === target && (!story || this.story(key) === story)) return this;
    this.delete(key);
    if (story && !key.includes(':')) this.stories.set(key, story);
    this.reverse.set(target, (this.reverse.get(target) ?? new Set()).add(key));
    this.changed();
    return super.set(key, target);
  }

  override delete(key: string) {
    const prior = this.get(key);
    if (!prior) return false;
    const group = this.reverse.get(prior);
    this.stories.delete(key);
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

export function cardTarget(id: string, moves: Map<string, string>, story?: string) {
  story ??= id.includes(':') ? id.split(':')[0] : undefined;
  if (!moves.has(id)) id = source(id);
  for (let i = 0; i < moves.size; i++) {
    const next = moves.get(id);
    if (!next) break;
    const owner = moves instanceof CardRoutes && moves.story(id);
    if (owner && story && story !== owner) break;
    if (owner) story = owner;
    id = next;
  }
  return id;
}

export type Restore = {
  creation?: boolean;
  editVersion?: number;
  publishing?: Promise<void>;
  id: string;
  seen: Evidence;
  moves?: Map<string, string>;
  blocked?: Set<string>;
};

export const untouched = (claim?: Restore) => !!claim?.creation && !claim.editVersion;

export class Restores {
  private previews = new WeakMap<object, Map<string, Evidence>>();
  private watching = new Map<string, Set<WeakRef<Evidence>>>();
  readonly pending = new Map<string, Restore>();
  readonly deferred = new Map<Restore, () => Promise<boolean>>();
  private resolving?: Promise<void>;

  private notify() {
    if (typeof document !== 'undefined') document.dispatchEvent(new Event(STORAGE_SAVING_CHANGE));
  }

  retries(work: Iterable<{ ref: { story?: string } }> = []) {
    const ids = new Set(Array.from(work, (op) => op.ref.story));
    return [...this.pending.values()].filter((file) => !file.seen.changed && (!untouched(file) || ids.has(file.id)));
  }

  evidence(raw: object, dry: boolean) {
    for (const [id, group] of this.watching) {
      for (const ref of group) if (!ref.deref()) group.delete(ref);
      if (!group.size) this.watching.delete(id);
    }
    const seen = !dry && this.previews.get(raw) || new Map<string, Evidence>();
    if (dry) this.previews.set(raw, seen);
    else this.previews.delete(raw);
    return seen;
  }

  track(seen: Evidence) {
    const id = seen.story;
    if (id) {
      const group = this.watching.get(id) ?? new Set();
      this.watching.set(id, group.add(new WeakRef(seen)));
    }
    return seen;
  }

  observe(id: string, disk?: StoredStory, erased = false) {
    const group = this.watching.get(id);
    if (!group) return false;
    let changed = false;
    for (const ref of group) {
      const seen = ref.deref();
      if (seen) {
        if (seen.present === undefined) Object.assign(seen, observed(id, disk));
        if (!erased && matches(seen, id, disk)) continue;
        seen.changed = true;
        changed = true;
      }
      group.delete(ref);
    }
    if (!group.size) this.watching.delete(id);
    if (changed) for (const file of this.deferred.keys()) {
      if (file.id === id && file.seen.changed) this.deferred.delete(file);
    }
    return changed;
  }

  get watchingIds() { return this.watching.keys(); }

  publish(id: string, header: StoredStory | undefined, waiting: Iterable<{ file?: Restore; evidence?: Evidence }>) {
    const claim = this.pending.get(id);
    if (!claim) return;
    this.pending.delete(id);
    claim.seen = this.track(observed(id, header));
    for (const list of waiting) {
      const seen = list.file?.seen ?? list.evidence;
      if (!seen || !matches(seen, id) || list.file && this.deferred.has(list.file)) continue;
      if (list.file) list.file.seen = claim.seen;
      else list.evidence = claim.seen;
    }
  }

  async stage<T extends { moves: Map<string, string>; blocked: string[] }>(
    file: Restore, read: () => Promise<{ result: T } | null>,
  ) {
    const apply = async () => {
      if (file.seen.changed) return 'changed' as const;
      const plan = await read();
      if (file.seen.changed) return 'changed' as const;
      if (!plan || cleared()) return;
      const { result } = plan;
      file.moves = result.moves;
      file.blocked = new Set(result.blocked);
      return result;
    };
    const result = await apply();
    if (file.seen.changed) return 'changed' as const;
    if (!result && !cleared()) {
      this.deferred.set(file, async () => !!await apply());
      if (this.deferred.size === 1) this.notify();
    }
    return result;
  }

  prepare() {
    if (!this.deferred.size || cleared()) return;
    return this.resolving ??= this.read().finally(() => { this.resolving = undefined; });
  }

  private async read() {
    for (const [file, apply] of [...this.deferred]) {
      if (cleared() || !this.deferred.has(file)) continue;
      if (await apply() && this.deferred.delete(file) && !this.deferred.size) this.notify();
    }
  }

  clear() {
    for (const id of this.watching.keys()) this.observe(id, undefined, true);
    this.previews = new WeakMap();
    this.pending.clear();
    this.deferred.clear();
  }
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

export async function wholeStory(view: View, id: string) {
  const story = await view.story(id);
  if (story) await Promise.all([...story.chapters, story.notes].map((key) => view.versions(key)));
}

export function storyChanges(stored: Story, title?: string, order?: string[], base?: Story) {
  const current = new Set(stored.chapters);
  const prior = base?.chapters ?? stored.chapters;
  const known = new Set(prior);
  const requested = order?.filter((id) => known.has(id) && current.has(id));
  const moved = new Set(requested);
  const chapters = requested ? mergeOrder(prior, [...requested, ...prior.filter((id) => !moved.has(id))],
    stored.chapters) : stored.chapters;
  return { chapters, title: title === undefined || title === base?.title ? stored.title : title };
}

export class PendingStories extends Map<string, Story> {
  private bases = new WeakMap<Story, Story>();
  private removals = new WeakMap<Story, { disk?: Story; local?: Story }>();

  rememberRemoval(story: Story) {
    const row = { ...story };
    this.removals.set(row, { disk: this.latest.get(row.id), local: this.get(row.id) });
    return row;
  }

  removal(row: Story) {
    const seen = this.removals.get(row);
    return seen && seen.local === this.get(row.id) ? seen : undefined;
  }

  readonly latest = new Map<string, StoredStory>();
  readonly restores = new Restores();

  async room(store?: IDBObjectStore, preview?: Set<string>) {
    if (store) {
      const count = await req(store.count());
      if (count >= STORY_CAP.stories) return false;
      if (count + this.size + (preview?.size ?? 0) < STORY_CAP.stories) return true;
    }
    const ids = new Set<IDBValidKey>(store ? await req(store.getAllKeys()) : this.latest.keys());
    for (const id of this.keys()) ids.add(id);
    if (preview) for (const id of preview) ids.add(id);
    return ids.size < STORY_CAP.stories;
  }

  async create(link: IdbLink, story: Story, chapters: Chapter[], pending = false) {
    const result = await link.tx(['stories', 'chapters'], 'readwrite', async t => {
      const library = t.objectStore('stories');
      if (!await this.room(library)) return false;
      library.put(story);
      for (const chapter of chapters) t.objectStore('chapters').put(chapter);
      return true;
    }, pending ? story.id : undefined);
    if (result?.v) return true;
    if (!result) {
      if (!pending) return false;
      const read = await link.tx(['stories'], 'readonly', t => this.room(t.objectStore('stories')));
      if (read?.v ?? await this.room()) return false;
      link.settled(story.id);
    }
    throw new RangeError('This device already holds as many stories as it can.');
  }

  edited(claim?: Restore) {
    if (!claim?.creation || cleared() || claim.seen.changed || !this.has(claim.id)) return;
    const { id, seen } = claim, current = this.restores.pending.get(id);
    if (current === claim) current.editVersion = (current.editVersion ?? 0) + 1;
    else if (!current && seen.present && matches(seen, id, this.latest.get(id)))
      this.restores.pending.set(id, { id, seen, creation: true, editVersion: 1 });
  }

  fresh(id: string) {
    const seen = this.restores.pending.get(id)?.seen;
    return !this.latest.has(id) && !!seen && matches(seen, id);
  }

  unverified(pages: Map<string, Chapter>) {
    const stories = new PendingStories();
    for (const [id, story] of this) if (this.fresh(id)) stories.set(id, story);
    const chapters = new Map([...pages].filter(([, row]) => stories.has(row.story)));
    return { stories, chapters };
  }

  detach(id: string, pages: Map<string, Chapter>, versions: StoryVersions, create: () => Story) {
    this.delete(id);
    let kept: Story | undefined;
    for (const [key, row] of pages) {
      if (row.story !== id) continue;
      pages.delete(key);
      if (!versions.independentEdit(row)) continue;
      kept ??= create();
      const dest = row.kind === 'notes' ? kept.notes : uid();
      if (row.kind === 'page') kept.chapters.push(dest);
      const title = row.kind === 'notes' ? 'Notes' : 'Chapter';
      pages.set(dest, { ...row, story: kept.id, id: dest, title, rev: uid() });
    }
    if (kept) {
      this.set(kept.id, kept);
      this.restores.pending.set(kept.id, { id: kept.id, seen: observed(kept.id) });
    }
  }

  override set(id: string, story: Story, disk?: Story) {
    const previous = this.get(id);
    const base = disk ?? (previous && previous.chapters === story.chapters && previous.title === story.title
      ? this.bases.get(previous) : this.latest.get(id));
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
    const joined = { ...top, title, receipts: disk.receipts, edits: disk.edits,
      chapters: chapters.filter((id) => id !== top.notes) };
    if (base && local.removed === base.removed) {
      if (disk.removed) joined.removed = disk.removed;
      else delete joined.removed;
    }
    mergePictures(joined, low);
    versions.listed.set(joined, new Set(disk.chapters));
    return joined;
  }
}
