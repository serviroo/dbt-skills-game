import { req } from './idb-link';
import { uid } from './store';
import { cleared } from '../core/cleared';
import { mergePictures } from './story-art';
import type { StoryVersions } from './story-write';
import { validId, type Chapter, type Story } from './storystore';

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

export type Restore = {
  id: string;
  seen: Evidence;
  moves?: Map<string, string>;
  blocked?: Set<string>;
};

export class Restores {
  private previews = new WeakMap<object, Map<string, Evidence>>();
  private watching = new Map<string, Set<WeakRef<Evidence>>>();
  readonly pending = new Map<string, Restore>();
  readonly deferred = new Map<Restore, () => Promise<boolean>>();
  private resolving?: Promise<void>;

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
    if (!result && !cleared()) this.deferred.set(file, async () => !!await apply());
    return result;
  }

  prepare() {
    if (!this.deferred.size || cleared()) return;
    return this.resolving ??= this.read().finally(() => { this.resolving = undefined; });
  }

  private async read() {
    for (const [file, apply] of [...this.deferred]) {
      if (cleared() || !this.deferred.has(file)) continue;
      if (await apply()) this.deferred.delete(file);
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
    mergePictures(joined, low);
    versions.listed.set(joined, new Set(disk.chapters));
    return joined;
  }
}
