import { family, type Draft, type DrawingMeta } from './artstore';
import { visitCopy } from './art-restore';
import type { Stroke } from './ink';

const same = (a: DrawingMeta, b: DrawingMeta) => a.rev === b.rev && a.updated === b.updated;

export function sibling(used: Set<string>, { id, updated }: DrawingMeta) {
  const base = `${family(id)}~${Math.max(0, Math.floor(updated)).toString(36)}`;
  let cid = base;
  for (let n = 2; used.has(cid); n++) cid = `${base}${n.toString(36)}`;
  used.add(cid);
  return cid;
}

export class ArtMemory {
  meta = new Map<string, DrawingMeta>();
  strokes = new Map<string, Stroke[]>();
  thumbs = new Map<string, Blob>();
  drafts = new Map<string, Draft>();
  private newer = new Map<string, DrawingMeta>();
  private lastCopy = 0;

  copyId(root: string) {
    this.lastCopy = Math.max(Date.now(), this.lastCopy + 1);
    const id = `${root}~${this.lastCopy.toString(36)}`;
    return this.meta.has(id) ? `${id}${Math.random().toString(36).slice(2, 6)}` : id;
  }

  keep(m: DrawingMeta, strokes: Stroke[], thumb?: Blob, disk?: DrawingMeta) {
    this.meta.set(m.id, m);
    this.strokes.set(m.id, strokes);
    if (thumb) this.thumbs.set(m.id, thumb);
    else this.thumbs.delete(m.id);
    if (disk && !visitCopy(disk.id)) this.newer.set(m.id, disk);
    else this.newer.delete(m.id);
  }

  drop(id: string) {
    this.meta.delete(id);
    this.strokes.delete(id);
    this.thumbs.delete(id);
    this.newer.delete(id);
  }

  clear() {
    this.meta.clear();
    this.strokes.clear();
    this.thumbs.clear();
    this.drafts.clear();
    this.newer.clear();
  }

  backupIds(records: DrawingMeta[], used: Set<string>) {
    const ids = new Map<string, string>();
    if (!this.newer.size) return ids;
    const pages = new Map(records.map((m) => [m.id, m]));
    const primary = new Map<DrawingMeta, DrawingMeta>();
    for (const [id, original] of this.newer) {
      const saved = pages.get(original.id), visit = pages.get(id);
      if (!saved || !visit || !same(saved, original) || !same(visit, this.meta.get(id)!)) continue;
      if (visit.updated > (primary.get(saved) ?? saved).updated) primary.set(saved, visit);
    }
    for (const [saved, visit] of primary) {
      ids.set(saved.id, sibling(used, saved));
      ids.set(visit.id, saved.id);
    }
    for (const m of records) m.id = ids.get(m.id) ?? m.id;
    return ids;
  }
}
