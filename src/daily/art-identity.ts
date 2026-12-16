import { artId, cleanDraft, draftBases, family, revOf, storedDraft, type Draft, type DrawingRec } from './artstore';
import { req } from './idb-link';
import { storedStroke } from './stored-strokes';
import type { ArtRestore } from './art-restore';

function digest(fields: unknown[]) {
  const value = JSON.stringify(fields);
  let hash = 14695981039346656037n;
  for (let i = 0; i < value.length; i++) {
    hash = BigInt.asUintN(64, (hash ^ BigInt(value.charCodeAt(i))) * 1099511628211n);
  }
  return hash.toString(36);
}

export function missingId(id: string, picture: string) {
  return family(id) + '~' + digest([picture]);
}

export function storedPicture(page: DrawingRec) {
  const { id, kind, day, t, strokes } = page;
  return revOf(page) + ':' + digest([family(id), kind, day, t, strokes]);
}

export function history(entries: unknown, from?: string[]) {
  return Array.isArray(entries) ? entries.slice(-16).filter((entry): entry is string =>
    typeof entry === 'string' && entry.length <= 96 && from?.includes(entry.split(':')[0]) === true) : [];
}

export function pictureOf(page: DrawingRec) {
  return storedPicture({ ...page, strokes: page.strokes.map(storedStroke) });
}

export function labelKey({ name, nameAt, fav, favAt }: Pick<DrawingRec, 'name' | 'nameAt' | 'fav' | 'favAt'>) {
  return digest([name, nameAt, fav, favAt]);
}

export function editOf(page: DrawingRec) {
  return [...history(page.inkHistory, page.from), pictureOf(page)].slice(-16);
}

export type Picture = { picture?: string; previous?: string[] };
export type Origin = Pick<Draft, 'bases' | 'base'> & Picture & { id: string };

export function cleanPicture(raw: Picture): Picture {
  const picture = typeof raw.picture === 'string' && raw.picture.length <= 96 ? raw.picture : undefined;
  const previous = Array.isArray(raw.previous) ? raw.previous.slice(-16).filter((p) =>
    typeof p === 'string' && p.length <= 96) : undefined;
  return { picture, previous };
}

export function cleanOrigin(value: unknown): Origin | undefined {
  if (!value || typeof value !== 'object') return;
  const raw = value as Origin;
  if (!artId(raw.id)) return;
  const bases = draftBases(raw.bases);
  const base = Number.isFinite(raw.base) ? raw.base : undefined;
  return { id: raw.id, bases, base, ...cleanPicture(raw) };
}

export function detached(d: Draft, page?: Picture): Draft {
  const { editId, bases, base, ...draft } = d;
  if (editId) draft.detachedFrom = { id: editId, bases, base, picture: page?.picture, previous: page?.previous };
  return draft;
}

export function detachDrafts(store: IDBObjectStore, id: string, page?: Picture) {
  return new Promise<void>((ok, bad) => {
    const cursor = store.openCursor();
    cursor.onerror = () => bad(cursor.error);
    cursor.onsuccess = () => {
      const c = cursor.result;
      if (!c) return ok();
      if (c.value.editId === id) c.update(detached(c.value, page));
      c.continue();
    };
  });
}

export function workOf(d: Draft) {
  const from = !d.editId && typeof d.detachedFrom === 'object' ? d.detachedFrom : d;
  return JSON.stringify([d.sourceKey ?? d.key, d.kind, from.bases, from.base, d.prompt !== undefined, d.prompt,
    d.strokes.map(storedStroke)]);
}

export function keepOrigin(d: Draft, destination?: Draft, source?: Draft | null) {
  const prior = source === undefined && destination?.key === d.key ? destination : source;
  if (!prior || prior.kind !== d.kind || (d.editId && prior.editId !== d.editId)) return d;
  if (prior.sourceKey || prior.key !== d.key) d.sourceKey = prior.sourceKey ?? prior.key;
  if (d.editId && prior.base !== undefined) d.base = prior.base;
  if (!d.editId) d.detachedFrom = prior.editId ? detached(prior).detachedFrom : prior.detachedFrom;
  return d;
}

function compatible(a: Origin, b: Origin) {
  if (family(a.id) !== family(b.id)) return false;
  if (a.picture && b.picture) {
    return a.picture === b.picture || a.previous?.includes(b.picture) || b.previous?.includes(a.picture);
  }
  const known = a.picture ? a : b;
  const bases = a.bases ?? b.bases;
  if (!known.picture) return a.id === b.id;
  const versions = [known.picture, ...(known.previous ?? [])].map((p) => p.split(':')[0]);
  return bases?.some((rev) => !rev.startsWith('@') && versions.includes(rev));
}

function restoredDrafts(here: Map<string, Draft>, links?: ArtRestore) {
  const work = new Map<string, Map<string, Draft>>();
  const remember = (d: Draft) => {
    const key = workOf(d);
    const group = work.get(key) ?? new Map<string, Draft>();
    group.set(d.key, d);
    work.set(key, group);
    here.set(d.key, d);
  };
  for (const d of here.values()) remember(d);
  return (draft: Draft, local = false): Draft => {
    const source = local ? undefined : draft.editId;
    const target = source && links?.file(source);
    const d = local ? { ...draft } : target ? { ...draft, editId: target.id } : detached(draft);
    const key = workOf(d);
    const same = Array.from(work.get(key)?.values() ?? []);
    const exact = same.find((p) => {
      if (p.editId !== d.editId) return false;
      const a = p.detachedFrom, b = d.detachedFrom;
      return !!d.editId || a === b || (typeof a === 'object' && typeof b === 'object'
        && a.id === b.id && a.picture === b.picture && (a.previous?.length ?? 0) >= (b.previous?.length ?? 0));
    });
    if (exact) return exact;
    const from = source && target ? links?.origin(source, true) : d.detachedFrom;
    if (from && typeof from === 'object' && (!links || links.incoming.get(key) === from.id)) {
      const matches = same.filter((p) => {
        if (p.editId && source && target) {
          return links?.advances(p.editId, target.id) || links?.continues(p.editId, source);
        }
        const prior = p.editId ? links?.origin(p.editId, false) : p.detachedFrom;
        return prior && typeof prior === 'object' && compatible(prior, from);
      });
      if (matches.length === 1) {
        const [prior] = matches;
        if (prior.editId && (!target || (source && links?.continues(prior.editId, source)))) return prior;
        const next = { ...prior };
        if (target) {
          next.editId = target.id;
          next.bases = d.bases;
          next.base = d.base;
          delete next.detachedFrom;
        } else {
          const old = prior.detachedFrom;
          if (typeof old !== 'object' || !from.picture) return prior;
          if (old.picture && old.picture !== from.picture && !from.previous?.includes(old.picture)) return prior;
          next.detachedFrom = from;
        }
        remember(next);
        return next;
      }
    }
    if (here.has(d.key)) {
      const base = `${d.key.slice(0, 102)}~${Math.max(0, Math.floor(d.t)).toString(36).slice(-11)}`;
      d.sourceKey ??= d.key;
      d.key = base;
      for (let n = 2; here.has(d.key); n++) d.key = `${base}${n.toString(36)}`;
    }
    remember(d);
    return d;
  };
}

export function draftChanges(rows: unknown[], memory: Map<string, Draft>, incoming: Draft[],
  prefer: (m: Draft, d: Draft) => boolean, links?: ArtRestore) {
  const saved = new Map<string, Draft>();
  for (const row of rows) {
    const d = cleanDraft(row);
    if (d) saved.set(d.key, d);
  }
  const here = new Map(saved);
  const displaced: Draft[] = [];
  for (const m of memory.values()) {
    const d = saved.get(m.key);
    if (d && !prefer(m, d)) continue;
    if (d && workOf(d) !== workOf(m)) displaced.push(d);
    here.set(m.key, m);
  }
  const needed = new Set<string>();
  if (links?.redirectsDrafts) {
    for (const [key, d] of here) {
      const next = links.draft(d);
      if (next === d) continue;
      here.set(key, next);
      needed.add(key);
    }
  }
  const restore = restoredDrafts(here, links);
  const pairs = new Map<string, Set<string>>();
  const pair = (key: string, other: string) => {
    const keys = pairs.get(key) ?? new Set<string>();
    keys.add(other);
    pairs.set(key, keys);
  };
  for (const d of displaced) {
    const next = links?.draft(d) ?? d;
    if (next !== d) needed.add(d.key);
    const copy = restore(next, true);
    pair(d.key, copy.key);
    pair(copy.key, d.key);
  }
  for (const draft of incoming) needed.add(restore(draft).key);
  const changes = new Map<string, Draft>();
  for (const key of needed) {
    for (const other of pairs.get(key) ?? []) needed.add(other);
    const next = here.get(key);
    if (next && next !== saved.get(key)) changes.set(key, next);
  }
  return changes;
}

export async function writeDrafts(t: IDBTransaction, changes: Map<string, Draft>,
  keeps: (id: string, saved: boolean) => boolean) {
  const meta = t.objectStore('meta');
  const store = t.objectStore('drafts');
  await Promise.all([...changes.values()].map(async (d) => {
    if (d.editId && !keeps(d.editId, !!await req(meta.get(d.editId)))) changes.set(d.key, detached(d));
  }));
  for (const d of changes.values()) store.put(storedDraft(d), d.key);
}
