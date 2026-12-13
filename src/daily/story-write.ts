import { req } from './idb-link';
import { uid } from './store';
import { keptTitle, newer, type Chapter, type Story, type View } from './storystore';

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

export function diskView(t: IDBTransaction, chapters: Map<string, Chapter>,
  join: (id: string, disk?: Story) => Story | undefined): View {
  const ss = t.objectStore('stories'), cs = t.objectStore('chapters');
  return {
    story: async (id) => join(id, await req<Story | undefined>(ss.get(id))),
    versions: async (id) => ({ disk: await req<Chapter | undefined>(cs.get(id)), mem: chapters.get(id) }),
    taken: async (id) => chapters.has(id) || (await req<IDBValidKey | undefined>(cs.getKey(id))) !== undefined,
    putStory: (s) => void ss.put(s),
    putChapter: (c) => void cs.put(c),
  };
}

export async function writePages<T>(
  base: View, local: Story | undefined, pending: Chapter[], bases: Map<string, Set<string>>,
  freeId: (id: string) => Promise<string>, decide: (v: View) => Promise<T>,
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
  for (const m of pending) {
    if (written.has(m.id)) continue;
    const { disk } = await base.versions(m.id);
    if (disk && disk.story !== m.story) throw new Error('Chapter belongs to another story');
    const top = newer(disk, m);
    if (top === m) base.putChapter(m);
    if (!disk || disk.text === m.text || (top === m && bases.get(m.id)?.has(disk.rev))) continue;
    const low = top === m ? disk : m;
    if (low === m) copied.push(m);
    const kid = await freeId(m.id);
    base.putChapter({ ...low, id: kid, kind: 'page', title: keptTitle(low.title), rev: uid() });
    const chapters: string[] = [...next.chapters];
    const at = chapters.indexOf(m.id);
    chapters.splice(at < 0 ? chapters.length : at + 1, 0, kid);
    next = { ...next, chapters };
  }
  base.putStory(next);
  return { result, next, copied };
}
