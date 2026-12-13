import { req, type IdbLink } from './idb-link';
import { uid } from './store';
import { keptTitle, type Chapter, type Story, type View } from './storystore';

export function memoryView(mem: { stories: Map<string, Story>; chapters: Map<string, Chapter> },
  last: Map<string, Story>): View {
  return {
    story: async (id) => mem.stories.get(id) ?? last.get(id),
    versions: async (id) => ({ mem: mem.chapters.get(id) }),
    taken: async (id) => mem.chapters.has(id),
    putStory: (s) => void mem.stories.set(s.id, s),
    putChapter: (c) => void mem.chapters.set(c.id, c),
  };
}

export function diskView(t: IDBTransaction, chapters: Map<string, Chapter>, versions: StoryVersions,
  join: (id: string, disk?: Story) => Story | undefined): View {
  const ss = t.objectStore('stories'), cs = t.objectStore('chapters');
  return {
    story: async (id) => join(id, await req<Story | undefined>(ss.get(id))),
    versions: async (id) => {
      const disk = await req<Chapter | undefined>(cs.get(id));
      const mem = chapters.get(id);
      return { disk, mem: mem && disk && versions.skipped(mem, disk) ? undefined : mem };
    },
    taken: async (id) => chapters.has(id) || (await req<IDBValidKey | undefined>(cs.getKey(id))) !== undefined,
    putStory: (s) => void ss.put(s),
    putChapter: (c) => void cs.put(c),
  };
}

type Origin = { bases?: Set<string>; displaced?: string; source?: Chapter; imported?: boolean; unread?: boolean };

export class StoryVersions {
  private origins = new WeakMap<Chapter, Origin>();

  edit(row: Chapter, previous: Chapter | undefined, bases: Set<string>) {
    const parent = previous && bases.has(previous.rev) ? this.origins.get(previous) : undefined;
    this.origins.set(row, {
      bases: new Set([...(parent?.bases ?? []), ...bases]), displaced: parent?.displaced, source: parent?.source,
    });
  }

  incoming(row: Chapter, disk: Chapter | undefined, unread: boolean) {
    this.origins.set(row, { imported: true, displaced: disk?.rev, unread });
    return row;
  }

  keep(row: Chapter, source: Chapter) {
    this.origins.set(row, { source });
    return row;
  }

  source(row: Chapter) {
    return this.origins.get(row)?.source;
  }

  imported(row: Chapter) {
    return this.origins.get(row)?.imported;
  }

  covered(rows: Iterable<Chapter>, id: string, text: string) {
    for (const row of rows) {
      const source = this.source(row);
      if (source?.id === id && source.text === text) return true;
    }
    return false;
  }

  displaced(row: Chapter | undefined, disk: Chapter) {
    return !!row && this.origins.get(row)?.displaced === disk.rev;
  }

  continues(row: Chapter, disk: Chapter) {
    return row.story === disk.story && (this.displaced(row, disk) || this.origins.get(row)?.bases?.has(disk.rev));
  }

  skipped(row: Chapter, disk: Chapter) {
    return row.story !== disk.story || (this.origins.get(row)?.unread && row.updated <= disk.updated);
  }

  reconcile(row: Chapter, disk?: Chapter) {
    if (!disk) return { current: row };
    const origin = this.origins.get(row);
    if (this.skipped(row, disk)) return { current: disk, foreign: row.story !== disk.story };
    if (this.continues(row, disk)) return { current: row };
    const current = origin?.bases || disk.updated >= row.updated ? disk : row;
    const other = current === row ? disk : row;
    return { current, keep: other.text !== current.text ? other : undefined };
  }
}

function omitPage(s: Story, id: string, put: (c: Chapter) => void) {
  const next = { ...s, chapters: s.chapters.filter((key) => key !== id) };
  if (s.notes === id) {
    next.notes = uid();
    put({ id: next.notes, story: s.id, kind: 'notes', title: 'Notes', text: '', updated: s.updated, rev: uid() });
  }
  for (const field of ['drawings', 'choices'] as const) {
    if (!next[field]) continue;
    const entries = Object.entries(next[field]).filter(([key]) => key !== id);
    if (entries.length) Object.assign(next, { [field]: Object.fromEntries(entries) });
    else delete next[field];
  }
  return next;
}

export async function writePages<T>(
  base: View, local: Story | undefined, pending: Chapter[], versions: StoryVersions,
  freeId: (id: string) => Promise<string>, decide: (v: View) => Promise<T>,
  diskStory: Story | undefined, stamp: (updated: number) => number, replaced?: Chapter,
) {
  const written = new Set<string>();
  const copied: Chapter[] = [];
  let next = local;
  const result = await decide({
    ...base,
    putChapter: (c) => { written.add(c.id); base.putChapter(c); },
    putStory: (s) => { next = s; },
  });
  if (!next) return { result, next, copied };
  for (const row of pending) {
    const source = versions.source(row);
    if (source) copied.push(source);
    if (written.has(row.id)) continue;
    const { disk } = await base.versions(row.id);
    const { current, keep, foreign } = versions.reconcile(row, disk);
    if (foreign) {
      next = omitPage(next, row.id, base.putChapter);
      continue;
    }
    if (row === replaced) continue;
    if (current === row || keep === row || current.text === row.text) copied.push(row);
    if (current === row) base.putChapter(row);
    if (!keep) continue;
    const kid = await freeId(row.id);
    base.putChapter({ ...keep, id: kid, kind: 'page', title: keptTitle(keep.title), rev: uid() });
    const chapters: string[] = [...next.chapters];
    const at = chapters.indexOf(row.id);
    chapters.splice(at < 0 ? chapters.length : at + 1, 0, kid);
    next = { ...next, chapters };
  }
  if (diskStory && next.rev === diskStory.rev && (next.notes !== diskStory.notes
    || next.chapters.length !== diskStory.chapters.length
    || next.chapters.some((id, i) => diskStory.chapters[i] !== id))) {
    next = { ...next, rev: uid(), updated: stamp(next.updated) };
  }
  base.putStory(next);
  return { result, next, copied };
}

export function exportPages(
  disk: Chapter[], stories: Map<string, Story>, pending: Iterable<Chapter>, versions: StoryVersions,
) {
  const chapters = new Map(disk.map((c) => [c.id, c]));
  const after = new Map<string, string[]>();
  for (const row of pending) {
    const { current, keep, foreign } = versions.reconcile(row, chapters.get(row.id));
    const story = stories.get(row.story);
    if (foreign && story) stories.set(row.story, omitPage(story, row.id, (c) => chapters.set(c.id, c)));
    chapters.set(row.id, current);
    if (!keep) continue;
    const base = `${row.id.split('~')[0].slice(0, 26)}~x${keep.rev.replace(/[^A-Za-z0-9]/g, '').slice(0, 10)}`;
    let kid = base, n = 0;
    while (chapters.has(kid)) kid = `${base.slice(0, 32)}~${++n}`;
    chapters.set(kid, { ...keep, id: kid, kind: 'page', title: keptTitle(keep.title) });
    after.set(row.id, [kid]);
  }
  return { chapters, after };
}

export async function visitStory<T>(link: IdbLink, memory: View,
  read: (t: IDBTransaction, over: { stories: Map<string, Story>; chapters: Map<string, Chapter> }) => View,
  merge: (view: View, unread?: boolean) => Promise<T>) {
  const over = { stories: new Map<string, Story>(), chapters: new Map<string, Chapter>() };
  const r = await link.tx(['stories', 'chapters'], 'readonly', (t) => merge(read(t, over)));
  if (!r) return merge(memory, true);
  for (const row of over.chapters.values()) memory.putChapter(row);
  for (const story of over.stories.values()) memory.putStory(story);
  return r.v;
}
