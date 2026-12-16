import type { Route, Visit } from './app';
import { revOf, type ArtStore, type Draft, type DrawingRec } from './artstore';
import type { Paper } from './ink';

/** A draft untouched this long was left by an earlier session (iOS can hand a relaunched app a new tab id). */
const ORPHAN_MS = 120e3;

export interface DrawKept {
  readonly id: string | null;
  readonly key: string | undefined;
  readonly pending: Promise<unknown> | null;
  readonly name: string | null;
  readonly prompt?: string | null;
}

export class DrawVisit {
  private readonly was: DrawKept | undefined;
  private held = false;
  choice?: string | null;
  source?: Draft | null;
  occupied = false;

  get editId() {
    return this.was ? this.was.id : this.route.id;
  }
  get from() {
    return this.was ? this.was.key : this.route.draft;
  }
  get pending() {
    return this.was?.pending;
  }
  get name() {
    return this.was?.name ?? null;
  }
  get prompt() {
    return this.held || this.choice !== undefined ? this.choice : this.was?.prompt;
  }

  constructor(private readonly route: Extract<Route, { name: 'draw' }>, visit: Visit) {
    this.was = visit.again ? (visit.kept as DrawKept | undefined) : undefined;
    if (typeof visit.handed === 'string') this.choice = visit.handed;
  }

  promptFor(rec: DrawingRec | null, draft: Draft | null, suggestion: string | null) {
    const choice = this.prompt;
    if (choice !== undefined) return choice;
    if (draft?.prompt !== undefined) return draft.prompt;
    if (draft && rec && !draft.bases?.includes(revOf(rec))) return null;
    return rec ? rec.prompt || null : suggestion;
  }

  bases(rec: DrawingRec, draft: Draft | null) {
    if (!draft) return [revOf(rec)];
    if (draft.editId !== rec.id) return [];
    return draft.bases ?? [];
  }

  async draft(as: ArtStore, kind: Paper, tab: string, own: string, prompt?: string | null) {
    const kept = this.from ? await as.getDraft(this.from) : null;
    if (kept === undefined) return undefined;
    const ours = kept && (!this.editId || this.same(kept)) ? kept : null;
    if (this.was && this.from && !ours) {
      this.occupied = !!kept;
      return null;
    }
    const candidate = !ours || !ours.key.endsWith(`:${tab}`) ? await as.getDraft(own) : null;
    if (candidate === undefined) return undefined;
    const matches = (d: Draft) => prompt === undefined || d.prompt === prompt;
    this.occupied = !!candidate && (!!ours || !this.same(candidate) || !matches(candidate));
    const draft = ours ?? (this.occupied ? null : candidate);
    if (draft || this.from) return draft;
    const id = this.editId;
    // this tab's other draft of the same page (a page first saved from a fresh screen), else one an earlier session
    // left; a younger draft may belong to a tab that is still open, so it only waits in the Art room
    const same = (await as.drafts()).filter((d) => (id ? d.editId === id : d.kind === kind && !d.editId && matches(d)));
    const mine = same.find((d) => d.key.endsWith(`:${tab}`));
    return mine ?? same.find((d) => !(Date.now() - d.t < ORPHAN_MS)) ?? null;
  }

  private same(d: Draft) {
    if (this.editId && !d.editId && typeof d.detachedFrom === 'object') return d.detachedFrom.id === this.editId;
    return d.editId === this.editId || (!d.editId && d.key.startsWith(`edit:${this.editId}:`));
  }

  hold() {
    this.choice = this.prompt;
    this.held = true;
  }

  keep(
    id: () => string | null,
    key: () => string,
    pending: () => Promise<unknown> | null,
    name: () => string | null,
  ): DrawKept {
    const v = this;
    return {
      get name() {
        return name();
      },
      get prompt() {
        return v.prompt;
      },
      get pending() {
        return pending();
      },
      get id() {
        return v.held ? id() : (v.editId ?? null);
      },
      get key() {
        return v.held ? key() : v.from;
      },
    };
  }
}
