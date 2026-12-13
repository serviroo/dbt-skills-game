import { marked } from '../core/cleared';
import { uid } from './store';
import type { Chapter, Live, Story, View } from './storystore';
import type { Saved, StoryVersions } from './story-write';

export type Mirror = Live & { key: string };

export function decodeLive(value: unknown, chapterId: string | undefined, textLimit: number,
  validId: (value: unknown) => value is string, stamp: (value: unknown) => number): Live | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (!validId(row.chapter) || (chapterId !== undefined && row.chapter !== chapterId)
    || typeof row.text !== 'string') return null;
  const encoded = typeof row.t === 'string' && /^[!~][0-9a-z]+$/.test(row.t) ? row.t : undefined;
  const bases = (Array.isArray(row.bases) ? row.bases : []).filter(validId);
  return {
    chapter: row.chapter,
    story: validId(row.story) ? row.story : undefined,
    source: validId(row.source) ? row.source : undefined,
    parent: validId(row.parent) ? row.parent : undefined,
    version: validId(row.version) ? row.version : undefined,
    prior: Array.isArray(row.prior) ? row.prior.filter((p) => Array.isArray(p) && p.length === 2
      && p.every((s) => typeof s === 'string')).slice(-64) : undefined,
    text: row.text.slice(0, textLimit),
    bases,
    t: stamp(encoded ? Number.parseInt(encoded.slice(1), 36) : row.t),
    discarded: encoded?.[0] === '!' ? bases.at(-1)
      : validId(row.discarded) ? row.discarded : undefined,
  };
}

const liveTime = (time: number, discard: boolean) =>
  `${discard ? '!' : '~'}${Math.trunc(time).toString(36)}`;

export function identity(live: Live) {
  if (live.version) return live.version;
  let hash = 2166136261;
  for (let i = 0; i < live.text.length; i++) hash = Math.imul(hash ^ live.text.charCodeAt(i), 16777619);
  return JSON.stringify([live.chapter, live.t, live.bases, hash]);
}

export function encodedLive(live: Live, discard: boolean) {
  const { chapter, story, source, parent, version, prior, text, bases } = live;
  const t = liveTime(live.t, discard);
  return JSON.stringify(marked({ chapter, story, source, parent, version, prior, text, bases, t }));
}

export function activeMirrors(slots: Mirror[], all: boolean) {
  const prior = new Set<string>();
  const byKey = new Map(slots.map((slot) => [slot.key, slot]));
  for (const slot of slots) for (const [key, token] of slot.prior ?? []) {
    const earlier = byKey.get(key);
    if (earlier && (!earlier.story || earlier.story === slot.story) && identity(earlier) === token) prior.add(key);
  }
  const groups = new Map<string, Mirror[]>();
  for (const slot of slots) {
    if (!all && prior.has(slot.key)) continue;
    const key = slot.source ?? slot.chapter;
    groups.set(key, [...(groups.get(key) ?? []), slot]);
  }
  return groups;
}

export function sameLive(a: Live, b: Live) {
  if (a.parent !== b.parent || a.version !== b.version || a.story !== b.story || a.source !== b.source
    || JSON.stringify(a.prior) !== JSON.stringify(b.prior)) return false;
  return a.chapter === b.chapter && a.text === b.text && a.t === b.t && a.discarded === b.discarded
    && a.bases.length === b.bases.length && a.bases.every((base, i) => base === b.bases[i]);
}

export function readLiveKeys(prefix: string) {
  try {
    const keys: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key?.startsWith(`${prefix}.`)) keys.push(key);
    }
    return keys;
  } catch { return null; }
}

export function draftRev(slot: Mirror) {
  if (slot.version) return slot.version;
  let hash = 2166136261;
  for (const ch of slot.key + identity(slot)) hash = Math.imul(hash ^ ch.charCodeAt(0), 16777619);
  return `live~${slot.t.toString(36)}~${(hash >>> 0).toString(36)}`;
}

export type Routed = { slot: Mirror; bases: string[] };

export function recovery(row: Chapter, slots: Routed[], orphan = false) {
  let recover: Routed | undefined;
  const keep: Routed[] = [];
  for (const draft of slots.sort((a, b) => b.slot.t - a.slot.t || a.slot.key.localeCompare(b.slot.key))) {
    if (draft.bases.includes(row.rev) || orphan) {
      if (!orphan && draft.slot.text === row.text) continue;
      if (!recover) {
        recover = draft;
        continue;
      }
    }
    keep.push(draft);
  }
  return { recover, keep };
}

type Target = Pick<Chapter, 'id' | 'rev'>;

export class Drafts {
  private edits = new Map<string, Target>();
  private pending = new Map<string, Target>();
  private covered = new Set<string>();
  private listed: Set<string>;

  constructor(private story?: Story) {
    this.listed = new Set(story?.chapters);
    for (const [version, id, rev] of story?.edits ?? []) {
      this.edits.set(version, { id, rev });
      this.edits.set(rev, { id, rev });
    }
  }

  target(slot?: Mirror) {
    if (slot && (!slot.story || slot.story === this.story?.id)) return this.edits.get(draftRev(slot));
  }

  parent(slot?: Mirror) {
    if (slot?.parent && (!slot.story || slot.story === this.story?.id)) return this.edits.get(slot.parent);
  }

  async resolve(view: View, id: string, slot?: Mirror, saved?: Chapter | null) {
    const exact = this.target(slot), link = exact ?? this.parent(slot);
    const pair = await view.versions(saved?.id ?? link?.id ?? id);
    const { disk } = pair;
    const target = saved ?? (disk && disk.story === this.story?.id && link?.rev === disk.rev ? disk : undefined);
    return { ...pair, target, exact: !!exact && target?.text === slot?.text };
  }

  track(row: Chapter, slot: Mirror | undefined, target?: Chapter | null) {
    if (slot) this.covered.add(draftRev(slot));
    if (target) this.pending.set(row.rev, target);
  }

  represented(slot: Mirror) {
    return !!this.target(slot) || this.covered.has(draftRev(slot))
      || this.story?.receipts?.some(([key, token]) => key === slot.key && token === identity(slot));
  }

  route(slot: Mirror) {
    if (this.represented(slot) || slot.story && this.story && slot.story !== this.story.id) return;
    const base = slot.bases.at(-1);
    const target = (base && this.pending.get(base)) || this.parent(slot) || (base && this.edits.get(base));
    const id = target ? target.id : this.listed.has(slot.chapter) ? slot.chapter : slot.source ?? slot.chapter;
    const bases = target && !slot.bases.includes(target.rev) ? [...slot.bases, target.rev] : slot.bases;
    return { id, bases, slot };
  }

  recover(row: Chapter, index: Map<string, Mirror[]>, versions: StoryVersions) {
    const out: Routed[] = [];
    for (const slots of index.values()) for (const slot of slots) {
      const route = this.route(slot);
      if (route?.id === row.id && !versions.removedLive(slot)) out.push(route);
    }
    return recovery(row, out);
  }
}

export function nextDraft(current: Live, key: string, parent?: Mirror, previous?: Mirror) {
  const prior = new Map<string, string>();
  for (const slot of [parent, previous]) {
    if (!slot || slot.story && slot.story !== current.story) continue;
    for (const [k, token] of slot.prior ?? []) if (k !== key) prior.set(k, token);
    if (slot.key !== key) prior.set(slot.key, identity(slot));
  }
  const source = previous?.source ?? parent?.source ?? parent?.chapter;
  const same = previous?.text === current.text ? previous : parent?.text === current.text ? parent : undefined;
  return { ...current, version: same ? draftRev(same) : uid(),
    parent: current.parent ?? (parent && parent !== same ? draftRev(parent) : same?.parent ?? previous?.parent),
    source: source !== current.chapter ? source : undefined, prior: prior.size ? [...prior] : undefined };
}

export function settleDrafts(story: Story, stored: Chapter, slots: Mirror[], versions: StoryVersions,
  mine: string, read: (key: string) => Live | null | undefined, drop: (slot: Mirror) => void) {
  const drafts = new Drafts(story);
  for (const l of slots) {
    if (!drafts.represented(l) && !versions.matches(stored, l)
      && (!l.discarded || l.key.startsWith(mine))) continue;
    const retained = l.prior?.some(([key, token]) => {
      const slot = read(key);
      if (slot === undefined) return true;
      if (!slot || slot.story && slot.story !== l.story || identity(slot) !== token) return false;
      drop({ ...slot, key });
      return read(key) !== null;
    });
    if (!retained) drop(l);
  }
}

export function fileChapter(row: Chapter, versions: StoryVersions) {
  const slot = versions.mirror(row);
  return { ...row, rev: slot && slot.text === row.text ? draftRev(slot) : row.rev };
}

export function fileDrafts(slots: Map<string, Mirror[]>, versions: StoryVersions) {
  const drafts = new Map<string, Mirror>();
  for (const group of slots.values()) for (const slot of group) {
    if (!versions.removedLive(slot)) drafts.set(draftRev(slot), slot);
  }
  return (file: Chapter, row: Chapter) => {
    const slot = drafts.get(file.rev);
    if (slot && (!slot.story || slot.story === file.story) && slot.text === file.text) versions.own(row, slot);
    return row;
  };
}

export function recordDrafts(story: Story, disk: Story | undefined, versions: StoryVersions,
  { saved, rows, titles }: { saved: Saved; rows: Map<string, Chapter>; titles: Map<string, string> },
  read: (key: string) => Live | null | undefined) {
  const edits = new Map((disk?.edits ?? []).map(([version, id, rev]) => [id, { version, rev }]));
  for (const row of rows.values()) {
    const edit = edits.get(row.id);
    if (edit && titles.get(row.id) === edit.rev) edit.rev = row.rev;
    else if (edit?.rev !== row.rev) edits.delete(row.id);
  }
  const candidates = new Map<string, Set<string>>();
  const add = (key: string, token: string) => candidates.set(key, (candidates.get(key) ?? new Set()).add(token));
  for (const [key, token] of disk?.receipts ?? []) add(key, token);
  for (const [row, target] of [...saved, ...Array.from(rows.values(), (r) => [r, r] as const)]) {
    if (row.story !== story.id) continue;
    const mirror = versions.mirror(row);
    if (!mirror) continue;
    for (const [key, token] of mirror.prior ?? []) add(key, token);
    add(mirror.key, identity(mirror));
    if (!target || target.text !== mirror.text || titles.has(target.id) && edits.has(target.id)) continue;
    if (rows.has(target.id) && rows.get(target.id) !== target) continue;
    edits.set(target.id, { version: draftRev(mirror), rev: target.rev });
  }
  if (edits.size) story.edits = Array.from(edits, ([id, { version, rev }]) => [version, id, rev]);
  else delete story.edits;
  const cleanup: Mirror[] = [], receipts: [string, string][] = [];
  for (const [key, tokens] of candidates) {
    const slot = read(key);
    if (slot === undefined) {
      for (const token of tokens) receipts.push([key, token]);
    } else if (slot && tokens.has(identity(slot))) {
      receipts.push([key, identity(slot)]);
      cleanup.push({ ...slot, key });
    }
  }
  if (receipts.length) story.receipts = receipts;
  else delete story.receipts;
  return cleanup;
}
