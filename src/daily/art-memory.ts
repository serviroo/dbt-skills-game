import { family, type Draft, type DrawingMeta } from './artstore';
import type { Origin } from './art-identity';
import type { Stroke } from './ink';

const same = (a: DrawingMeta, b: DrawingMeta) => a.rev === b.rev && a.updated === b.updated;

export function sibling(used: Set<string>, { id, updated }: Pick<DrawingMeta, 'id' | 'updated'>) {
  const prefix = family(id) + '~';
  const start = BigInt(Math.max(0, Math.floor(updated)));
  for (let n = 0; n <= used.size; n++) {
    const candidate = prefix + (start + BigInt(n)).toString(36).slice(-13);
    if (used.has(candidate)) continue;
    used.add(candidate);
    return candidate;
  }
  throw new Error('No free drawing ID');
}

export class ArtMemory {
  meta = new Map<string, DrawingMeta>();
  strokes = new Map<string, Stroke[]>();
  thumbs = new Map<string, Blob>();
  drafts = new Map<string, Draft>();
  private newer = new Map<string, DrawingMeta>();
  private lastCopy = 0;
  private removals = new Map<string, Origin | undefined>();
  private retries = new Map<string, number>();
  private retry = 0;

  checkRemoval(id: string, origin: Origin | undefined, read: () => Promise<unknown>) {
    this.removals.set(id, origin ?? this.removals.get(id));
    const check = async () => {
      await read();
      if (this.retry || !this.removals.size) return;
      if (typeof window === 'undefined' || typeof indexedDB === 'undefined') return;
      this.retry = window.setTimeout(() => {
        this.retry = 0;
        void check();
      }, 5000);
    };
    void check();
  }

  get checking() { return this.removals.size > 0; }

  verify(ids: Iterable<string>, missing: (id: string, origin?: Origin) => void) {
    if (!this.removals.size) return;
    const saved = new Set(ids), checks = this.removals;
    this.removals = new Map();
    clearTimeout(this.retry);
    this.retry = 0;
    for (const [id, origin] of checks) if (!saved.has(id)) missing(id, origin);
  }

  retryRemoval(id: string, delay: number, run: () => void) {
    clearTimeout(this.retries.get(id));
    this.retries.set(id, window.setTimeout(() => {
      this.retries.delete(id);
      run();
    }, delay));
  }

  copyId(root: string, reserved?: Set<string>) {
    for (;;) {
      this.lastCopy = Math.max(Date.now(), this.lastCopy + 1);
      const id = `${root}~${this.lastCopy.toString(36)}`;
      if (!this.meta.has(id) && !reserved?.has(id)) return id;
    }
  }

  keep(m: DrawingMeta, strokes: Stroke[], thumb?: Blob, disk?: DrawingMeta) {
    this.meta.set(m.id, m);
    this.strokes.set(m.id, strokes);
    if (thumb) this.thumbs.set(m.id, thumb);
    else this.thumbs.delete(m.id);
    if (disk) this.newer.set(m.id, disk);
    else this.newer.delete(m.id);
  }

  drop(id: string) {
    this.meta.delete(id);
    this.strokes.delete(id);
    this.thumbs.delete(id);
    this.newer.delete(id);
  }

  clear() {
    for (const timer of this.retries.values()) clearTimeout(timer);
    this.retries.clear();
    clearTimeout(this.retry);
    this.retry = 0;
    this.removals.clear();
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
