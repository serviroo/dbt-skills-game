import { artStore } from './artstore';
import { pictureOf } from './art-identity';
import { BESIDE } from '../core/stored-names';
import type { Story } from './storystore';
import type { ArtRestore } from './art-restore';

export type Choices = Record<string, { at: number; picture?: string }>;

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
    const picture = typeof item.picture === 'string' && item.picture.length <= 96 ? item.picture : undefined;
    choices[key] = { at, picture };
  }
  return choices;
}

export function place(story: Story, chapter: string, id: string | null, at: number, picture?: string) {
  const { [chapter]: had, ...rest } = story.drawings ?? {};
  if ((had ?? null) === id) return null;
  const choices = { ...story.choices, [chapter]: { at, picture } };
  const next: Story = { ...story, choices, drawings: id ? { ...rest, [chapter]: id } : rest };
  if (!id && !Object.keys(rest).length) delete next.drawings;
  return next;
}

export function translate(story: Story, links?: ArtRestore | null) {
  const drawings: Record<string, string> = Object.create(null);
  const choices = { ...story.choices };
  for (const [chapter, id] of Object.entries(story.drawings ?? {})) {
    const page = links?.file(id);
    if (!page) {
      delete choices[chapter];
      continue;
    }
    drawings[chapter] = page.id;
    choices[chapter] = { at: choices[chapter]?.at ?? story.updated, picture: links?.picture(id) };
  }
  if (story.drawings) story.drawings = drawings;
  if (Object.keys(choices).length) story.choices = choices;
  else delete story.choices;
}

export function mergePictures(next: Story, file: Story, added: string[], links?: ArtRestore | null) {
  const changes = new Set([...Object.keys(file.drawings ?? {}), ...Object.keys(file.choices ?? {})]);
  const drawings = { ...next.drawings }, choices = { ...next.choices };
  let changed = false;
  for (const key of changes) {
    const incoming = file.drawings?.[key];
    const choice = file.choices?.[key];
    const prior = next.choices?.[key];
    const at = choice?.at ?? file.updated;
    const before = prior?.at ?? next.updated;
    if (at < before && (prior || !added.includes(key))) continue;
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
