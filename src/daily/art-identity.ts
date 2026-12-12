import { family, revOf, type Draft, type DrawingRec } from './artstore';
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

function inkOf(page: DrawingRec) {
  const { id, kind, day, t, strokes } = page;
  return digest([family(id), kind, day, t, strokes.map(storedStroke)]);
}

export function history(entries: unknown, from?: string[]) {
  return Array.isArray(entries) ? entries.slice(-16).filter((entry): entry is string =>
    typeof entry === 'string' && entry.length <= 96 && from?.includes(entry.split(':')[0]) === true) : [];
}

export function pictureOf(page: DrawingRec) {
  return revOf(page) + ':' + inkOf(page);
}

export function editOf(page: DrawingRec) {
  return [...history(page.inkHistory, page.from), pictureOf(page)].slice(-16);
}

function draftOf(d: Draft, picture?: string) {
  return digest([d.sourceKey ?? d.key, d.kind, picture, d.bases, d.base, d.prompt !== undefined, d.prompt,
    d.strokes.map(storedStroke)]);
}

export function detached(d: Draft, picture?: string): Draft {
  const { editId, bases, base, ...draft } = d;
  return picture ? { ...draft, detachedFrom: draftOf(d, picture) } : draft;
}

export function restoredDrafts(here: Map<string, Draft>, drawn: (d: Draft) => string, links?: ArtRestore) {
  const held = new Set<string>();
  const edits = new Map<string, Draft[]>();
  const loose = new Map<string, Draft>();
  const remember = (d: Draft) => {
    held.add(drawn(d));
    if (d.detachedFrom) loose.set(d.detachedFrom, d);
    if (!d.editId) return;
    const key = draftOf(d);
    const group = edits.get(key) ?? [];
    group.push(d);
    edits.set(key, group);
  };
  for (const d of here.values()) remember(d);
  return (draft: Draft) => {
    const source = draft.editId;
    const target = source && links?.file(source);
    const d = target ? { ...draft, editId: target.id } : detached(draft);
    if (held.has(drawn(d))) return;
    if (links && source && target) {
      const same = edits.get(draftOf(d))?.filter((prior) => drawn(prior) === drawn({ ...d, editId: prior.editId }));
      if (same?.some((prior) => links.continues(prior.editId!, source))) return;
      const previous = same?.find((prior) => links.advances(prior.editId!, target.id));
      const removed = loose.get(draftOf(d, links.picture(source)));
      const prior = previous ?? (removed && drawn(removed) === drawn(detached(d)) ? removed : undefined);
      if (prior) {
        const next = { ...prior, editId: target.id, bases: d.bases, base: d.base };
        delete next.detachedFrom;
        if (removed) loose.delete(removed.detachedFrom!);
        here.set(next.key, next);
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
    here.set(d.key, d);
    remember(d);
    return d;
  };
}
