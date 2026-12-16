import { artStore, family, revOf, type DrawingMeta, type DrawingRec } from './artstore';
import { sibling } from './art-memory';
import { cleanPicture, missingId, pictureOf, storedPicture, type Origin, type Picture } from './art-identity';
import { req, type IdbLink } from './idb-link';
import { BESIDE } from '../core/stored-names';
import { cleanStory, STORY_CAP, type Story } from './storystore';
import type { ArtRestore } from './art-restore';

export type Choices = Record<string, { at: number } & Picture>;

export function storyHeaders(raw: unknown) {
  const rows = raw && typeof raw === 'object' && 'stories' in raw && Array.isArray(raw.stories) ? raw.stories : [];
  const stories = new Map<string, Story>();
  let skipped = Math.max(0, rows.length - STORY_CAP.stories);
  for (const row of rows.slice(0, STORY_CAP.stories)) {
    const s = cleanStory(row);
    if (!s) skipped++;
    else if (!stories.has(s.id) || s.updated > stories.get(s.id)!.updated) stories.set(s.id, s);
  }
  return { stories, skipped };
}

export function own<T>(map: Record<string, T> | undefined, key: string) {
  return map && Object.hasOwn(map, key) ? map[key] : undefined;
}

function accepts(local: Story | undefined, key: string, file?: Story, picture?: string, advance = false) {
  const at = own(file?.choices, key)?.at ?? 0;
  const prior = own(local?.choices, key);
  const before = prior?.at ?? 0;
  if (before !== at) return at > before;
  const current = own(local?.drawings, key), incoming = own(file?.drawings, key);
  if (!at && local && file && current && incoming && file.updated > local.updated && incoming !== current
    && (family(current) !== family(incoming) || picture)) return true;
  return advance || !(prior || current);
}

export function pictureChoices(here: Map<string, Story>, reading: Story[], links: ArtRestore,
  pending: { story: string; id: string; choice: Picture }[]) {
  const incoming = links.headers.stories;
  const pinned = new Map<string, Set<string | undefined>>();
  for (const story of reading) {
    const current = here.get(story.id);
    for (const [key, id] of Object.entries(story.drawings ?? {})) {
      const pictures = pinned.get(id) ?? new Set<string | undefined>();
      const picture = own(story.choices, key)?.picture;
      if (own(current?.drawings, key) !== id || own(current?.choices, key)?.picture !== picture) pictures.add(picture);
      pinned.set(id, pictures);
    }
  }
  const local = new Map<string, (Picture & { story: string })[]>();
  for (const { story, id, choice } of pending) {
    const choices = local.get(id) ?? [];
    choices.push({ ...choice, story });
    local.set(id, choices);
    const pictures = pinned.get(id) ?? new Set<string | undefined>();
    pictures.add(choice.picture);
    pinned.set(id, pictures);
  }
  const selected = new Set<string>();
  for (const id of new Set([...here.keys(), ...incoming.keys()])) {
    const story = here.get(id), file = incoming.get(id);
    const keys = new Set([...Object.keys(story?.drawings ?? {}), ...Object.keys(file?.drawings ?? {})]);
    for (const key of keys) {
      const source = own(file?.drawings, key);
      const choice = own(file?.choices, key);
      const slot = own(story?.drawings, key);
      const current = own(story?.choices, key);
      const picture = source && (choice?.picture || links.picture(source));
      if (accepts(story, key, file, picture)) {
        const unlink = !source && choice && !choice.picture;
        if (picture || unlink) {
          if (slot) pinned.get(slot)?.add(current?.picture);
          if (picture) selected.add(picture);
          if (source && picture === links.picture(source)) links.required.add(source);
          continue;
        }
      }
      if (!slot) continue;
      const choices = local.get(slot) ?? [];
      choices.push({ ...current, story: id });
      local.set(slot, choices);
    }
  }
  return { local, selected, pinned };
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
      choices[key] = snapshot(story, key, picture, page.inkHistory);
    }
    if (Object.keys(choices).length) story.choices = choices;
  }
}

export async function rememberPicture(link: IdbLink, memory: Map<string, Story>, last: Map<string, Story>,
  { id, picture, previous, hiddenAt }: Origin & { picture: string; hiddenAt?: number },
  verify: (stories: Story[]) => Story[]) {
  const update = (story: Story) => {
    const keys = Object.entries(story.drawings ?? {}).filter(([key, target]) => {
      const choice = own(story.choices, key);
      if (choice?.picture && hiddenAt !== undefined && choice.at > hiddenAt && !previous?.includes(choice.picture))
        return false;
      return target === id && choice?.picture !== picture && !choice?.previous?.includes(picture);
    });
    if (!keys.length) return;
    const choices: Choices = Object.assign(Object.create(null), story.choices);
    for (const [key] of keys) choices[key] = snapshot(story, key, picture, previous);
    return { ...story, choices };
  };
  const saved = await link.tx(['stories'], 'readwrite', async (t) => {
    const store = t.objectStore('stories');
    for (const story of await req<Story[]>(store.getAll()).then(verify)) {
      const next = update(story);
      if (next) store.put(next);
    }
  });
  if (!saved && typeof indexedDB !== 'undefined') return false;
  for (const map of [memory, last]) {
    for (const story of map.values()) {
      const next = update(story);
      if (next) map.set(story.id, next);
    }
  }
  return true;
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
  if (id && own(story.drawings, chapter) === id) return null;
  const rest = { ...story.drawings };
  delete rest[chapter];
  const choices = { ...story.choices, [chapter]: { at, picture } };
  const next: Story = { ...story, choices, drawings: id ? { ...rest, [chapter]: id } : rest };
  if (!id && !Object.keys(rest).length) delete next.drawings;
  return next;
}

export function missingPictures(name: string) {
  let pages: Map<string, DrawingMeta[]> | undefined;
  let incomplete = false;
  const ids = new Set<string>();
  const matches = new Map<string, string>();
  return async (id: string, picture?: string) => {
    const root = family(id);
    const key = JSON.stringify(picture ? [root, picture] : [id]);
    const known = matches.get(key);
    if (known) return known;
    const art = artStore(name.slice(0, -BESIDE.story.length));
    if (!pages) {
      pages = new Map();
      const fails = art.fails;
      for (const m of await art.list(true)) {
        ids.add(m.id);
        const rev = revOf(m);
        const rows = pages.get(rev) ?? [];
        rows.push(m);
        pages.set(rev, rows);
      }
      incomplete = fails !== art.fails;
    }
    const found = [];
    for (const m of picture ? pages.get(picture.split(':')[0]) ?? [] : []) {
      if (family(m.id) !== root) continue;
      const page = await art.get(m.id);
      if (page && pictureOf(page) === picture) found.push(m.id);
    }
    let slot = found.length === 1 ? found[0] : id;
    if (found.length !== 1) {
      if (picture || incomplete || ids.has(id)) slot = missingId(id, picture || JSON.stringify([id]));
      if (ids.has(slot)) slot = sibling(ids, { id, updated: 0 });
      ids.add(slot);
    }
    matches.set(key, slot);
    return slot;
  };
}

export async function translate(story: Story, missing: ReturnType<typeof missingPictures>, links?: ArtRestore | null) {
  const drawings: Record<string, string> = Object.create(null);
  const choices: Choices = Object.assign(Object.create(null), story.choices);
  for (const [chapter, id] of Object.entries(story.drawings ?? {})) {
    const page = links?.file(id);
    const picture = page?.picture ?? links?.picture(id);
    const selected = choices[chapter]?.picture;
    if (!page || !picture || (selected && picture !== selected)) {
      drawings[chapter] = await missing(id, selected);
      continue;
    }
    drawings[chapter] = page.id;
    choices[chapter] = snapshot(story, chapter, picture, links?.byId.get(id)?.inkHistory);
  }
  if (story.drawings) story.drawings = drawings;
  if (Object.keys(choices).length) story.choices = choices;
  else delete story.choices;
}

export function mergePictures(next: Story, file?: Story, links?: ArtRestore | null) {
  const changes = new Set([...Object.keys(file?.drawings ?? {}), ...Object.keys(file?.choices ?? {})]);
  const drawings: Record<string, string> = Object.assign(Object.create(null), next.drawings);
  const choices: Choices = Object.assign(Object.create(null), next.choices);
  let changed = false;
  for (const [key, id] of Object.entries(drawings)) {
    const target = links?.chapter(id, choices[key]?.picture);
    if (!target) continue;
    drawings[key] = target;
    changed = true;
  }
  for (const key of changes) {
    const incoming = own(file?.drawings, key);
    const choice = own(file?.choices, key);
    const advance = !!incoming && !!links?.advances(drawings[key], incoming);
    if (!accepts(next, key, file, choice?.picture, advance)) continue;
    if (incoming) drawings[key] = incoming;
    else if (choice && !choice.picture) delete drawings[key];
    else continue;
    if (choice) choices[key] = choice;
    else delete choices[key];
    changed = true;
  }
  if (!changed) return false;
  if (Object.keys(drawings).length) next.drawings = drawings;
  else delete next.drawings;
  if (Object.keys(choices).length) next.choices = choices;
  else delete next.choices;
  return true;
}
