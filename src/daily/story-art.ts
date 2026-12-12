import { artStore, type DrawingRec } from './artstore';
import { cleanPicture, pictureOf, storedPicture, type Origin, type Picture } from './art-identity';
import { req, type IdbLink } from './idb-link';
import { BESIDE } from '../core/stored-names';
import type { Story } from './storystore';
import type { ArtRestore } from './art-restore';

export type Choices = Record<string, { at: number } & Picture>;

export function own<T>(map: Record<string, T> | undefined, key: string) {
  return map && Object.hasOwn(map, key) ? map[key] : undefined;
}

function snapshot(story: Story, key: string, picture: string, previous?: string[]) {
  const at = own(story.choices, key)?.at ?? 0;
  return { at, picture, previous };
}

export function backupPictures(stories: Story[], records: DrawingRec[]) {
  const pages = new Map(records.map((page) => [page.id, page]));
  const pictures = new Map<string, string>();
  for (const story of stories) {
    if (!story.drawings) continue;
    const choices: Choices = Object.assign(Object.create(null), story.choices);
    for (const [key, id] of Object.entries(story.drawings)) {
      const page = pages.get(id);
      if (!page) continue;
      const picture = pictures.get(id) ?? storedPicture(page);
      pictures.set(id, picture);
      choices[key] = snapshot(story, key, picture);
    }
    if (Object.keys(choices).length) story.choices = choices;
  }
}

export async function rememberPicture(link: IdbLink, memory: Map<string, Story>, last: Map<string, Story>,
  { id, picture, previous }: Origin & { picture: string }) {
  const update = (story: Story) => {
    const keys = Object.entries(story.drawings ?? {}).filter(([, target]) => target === id);
    if (!keys.length) return;
    const choices: Choices = Object.assign(Object.create(null), story.choices);
    for (const [key] of keys) choices[key] = snapshot(story, key, picture, previous);
    return { ...story, choices };
  };
  const saved = await link.tx(['stories'], 'readwrite', async (t) => {
    const store = t.objectStore('stories');
    for (const story of await req<Story[]>(store.getAll())) {
      const next = update(story);
      if (next) store.put(next);
    }
  });
  for (const map of [memory, last]) {
    for (const story of map.values()) {
      const next = update(story);
      if (next) map.set(story.id, next);
    }
  }
  return !!saved || !link.there();
}

export async function selection(name: string, id: string | null) {
  const page = id && await artStore(name.slice(0, -BESIDE.story.length)).get(id);
  return page ? pictureOf(page) : undefined;
}

export function cleanChoices(raw: unknown, limit: number): Choices | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return;
  const choices: Choices = Object.create(null);
  for (const [key, item] of Object.entries(raw).slice(0, limit)) {
    if (!/^[A-Za-z0-9~._-]{1,40}$/.test(key) || !item || !Number.isFinite(item.at)) continue;
    const at = Math.min(8.64e15, Math.max(0, item.at));
    choices[key] = { at, ...cleanPicture(item) };
  }
  return choices;
}

export function place(story: Story, chapter: string, id: string | null, at: number, picture?: string) {
  if ((own(story.drawings, chapter) ?? null) === id) return null;
  const rest = { ...story.drawings };
  delete rest[chapter];
  const choices = { ...story.choices, [chapter]: { at, picture } };
  const next: Story = { ...story, choices, drawings: id ? { ...rest, [chapter]: id } : rest };
  if (!id && !Object.keys(rest).length) delete next.drawings;
  return next;
}

export function translate(story: Story, links?: ArtRestore | null) {
  const drawings: Record<string, string> = Object.create(null);
  const choices: Choices = Object.assign(Object.create(null), story.choices);
  for (const [chapter, id] of Object.entries(story.drawings ?? {})) {
    const page = links?.file(id);
    const picture = links?.picture(id);
    if (!page || !picture) {
      delete choices[chapter];
      continue;
    }
    drawings[chapter] = page.id;
    choices[chapter] = snapshot(story, chapter, picture);
  }
  if (story.drawings) story.drawings = drawings;
  if (Object.keys(choices).length) story.choices = choices;
  else delete story.choices;
}

export function mergePictures(next: Story, file: Story, links?: ArtRestore | null) {
  const changes = new Set([...Object.keys(file.drawings ?? {}), ...Object.keys(file.choices ?? {})]);
  const drawings: Record<string, string> = Object.assign(Object.create(null), next.drawings);
  const choices: Choices = Object.assign(Object.create(null), next.choices);
  let changed = false;
  for (const key of changes) {
    const incoming = own(file.drawings, key);
    const choice = own(file.choices, key);
    const prior = choices[key];
    const at = choice?.at ?? 0;
    const before = prior?.at ?? 0;
    if (at < before) continue;
    if (at === before && (prior || drawings[key]) && !(incoming && links?.advances(drawings[key], incoming))) continue;
    if (incoming) drawings[key] = incoming;
    else if (choice && !choice.picture) delete drawings[key];
    else continue;
    if (choice) choices[key] = choice;
    changed = true;
  }
  if (!changed) return false;
  if (Object.keys(drawings).length) next.drawings = drawings;
  else delete next.drawings;
  if (Object.keys(choices).length) next.choices = choices;
  return true;
}
