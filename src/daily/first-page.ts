import type { Chapter } from './storystore';

export function firstPage(add: () => Promise<Chapter>) {
  const missing = new Set<string>();
  let made: Promise<Chapter | undefined> | undefined;
  return async (id: string, chapters: readonly string[]) => {
    missing.add(id);
    const next = chapters.find((c) => !missing.has(c));
    if (next) return { id: next };
    const page = await (made ??= Promise.resolve().then(add).catch(() => undefined));
    return page && !missing.has(page.id) ? { id: page.id, page } : undefined;
  };
}
