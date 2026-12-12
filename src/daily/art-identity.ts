import { artId, draftBases, family, revOf, type Draft, type DrawingRec } from './artstore';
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

export function keepOrigin(d: Draft, prior?: Draft) {
  if (d.editId || d.detachedFrom || !prior?.detachedFrom) return d;
  const next = { ...d, sourceKey: prior.sourceKey, detachedFrom: prior.detachedFrom };
  return workOf(next) === workOf(prior) ? next : d;
}

export function restoredDrafts(here: Map<string, Draft>, links?: ArtRestore) {
  const work = new Map<string, Map<string, Draft>>();
  const remember = (d: Draft) => {
    const key = workOf(d);
    const group = work.get(key) ?? new Map<string, Draft>();
    group.set(d.key, d);
    work.set(key, group);
    here.set(d.key, d);
  };
  for (const d of here.values()) remember(d);
  return (draft: Draft) => {
    const source = draft.editId;
    const target = source && links?.file(source);
    const d = target ? { ...draft, editId: target.id } : detached(draft);
    const key = workOf(d);
    const same = Array.from(work.get(key)?.values() ?? []);
    if (same.some((prior) => prior.editId === d.editId
      && (d.editId || JSON.stringify(prior.detachedFrom) === JSON.stringify(d.detachedFrom)))) return;
    if (source && target && links?.incoming.get(key) === source) {
      if (same.some((p) => p.editId && links.continues(p.editId, source))) return;
      const matches = same.filter((p) => p.editId ? links.advances(p.editId, target.id)
        : typeof p.detachedFrom === 'object' && links.related(p.detachedFrom, source));
      if (matches.length === 1) {
        const next = { ...matches[0], editId: target.id, bases: d.bases, base: d.base };
        delete next.detachedFrom;
        remember(next);
        return next;
      }
    }
    if (here.has(d.key)) {
      const base = `${d.key.slice(0, 108)}~${Math.max(0, Math.floor(d.t)).toString(36)}`;
      d.sourceKey ??= d.key;
      d.key = base;
      for (let n = 2; here.has(d.key); n++) d.key = `${base}${n.toString(36)}`;
    }
    remember(d);
    return d;
  };
}
