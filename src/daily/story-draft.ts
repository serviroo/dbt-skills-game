import { marked, setStored } from '../core/cleared';
import { uid } from './store';
import { STORAGE_SAVING_CHANGE } from './idb-link';
import { stampOf, type Chapter, type Live, type Story, type StoryStore, type View } from './storystore';
import type { Saved, StoryVersions } from './story-write';

export type Mirror = Live & { key: string; raw?: string };

export function omitPage(s: Story, id: string, put: (c: Chapter) => void) {
  const next = { ...s, chapters: s.chapters.filter((key) => key !== id) };
  if (s.notes === id) {
    next.notes = uid();
    put({ id: next.notes, story: s.id, kind: 'notes', title: 'Notes', text: '', updated: s.updated, rev: uid() });
  }
  for (const field of ['drawings', 'choices'] as const) {
    if (!next[field]) continue;
    const entries = Object.entries(next[field]).filter(([key]) => key !== id);
    if (entries.length) Object.assign(next, { [field]: Object.fromEntries(entries) });
    else delete next[field];
  }
  return next;
}

export async function resolveEdit(v: View, saved: Saved, versions: StoryVersions, pages: Map<string, Chapter>,
  c: Pick<Chapter, 'id' | 'story'>, baseSet: Set<string>, prior?: Chapter, owned?: Mirror) {
  const story = await v.story(c.story), shown = prior && versions.address(prior);
  const address = shown?.id ?? c.id, memC = pages.get(address);
  const replaced = memC && !versions.removed(memC) && memC.story === c.story
    && (memC === shown || baseSet.has(memC.rev) || owned && versions.matches(memC, owned)) ? memC : undefined;
  const planned = replaced && saved.get(replaced);
  const resolved = planned && planned.text === replaced?.text ? planned : undefined;
  const { disk, mem, target, exact } = await new Drafts(story).resolve(v, address, owned, resolved,
    undefined, versions.parent(prior));
  const based = new Set(baseSet);
  if (shown) based.add(shown.rev);
  if (target) based.add(target.rev);
  const candidates = [disk, mem];
  const relevant = candidates.filter((x): x is Chapter => !!x && !versions.removed(x));
  const conflict = relevant.some((x) => x.story !== c.story || !based.has(x.rev));
  const base = target ?? (shown && shown !== prior ? shown : undefined);
  return { story, replaced, base, based, id: target?.id ?? address, target, exact, relevant, conflict, candidates };
}

const pendingNames = new WeakMap<Chapter, string>();

export async function renamePage(view: View, versions: StoryVersions, from: Chapter, title: string,
  rev: string, updated: number, unread: boolean) {
  const story = await view.story(from.story);
  const { disk, stored, mem } = await view.versions(from.id);
  const current = disk ?? (unread && versions.baseline(from) ? from : undefined);
  if (!story || story.removed || story.notes === from.id || !story.chapters.includes(from.id) || mem ||
    !current || current.story !== from.story || current.kind !== 'page' || current.rev !== from.rev ||
    current.title !== from.title || current.text !== from.text || versions.removed(current)) return;
  const row = { ...current, title, rev, updated: Math.max(updated, current.updated + 1) };
  versions.edit(row, current, new Set([current.rev]), current.id, undefined, { titleBase: from.title, from });
  const base = !disk || current === stored ? current.title : pendingNames.get(current);
  if (base !== undefined) pendingNames.set(row, base);
  view.putChapter(row, undefined, current);
  view.putStory({ ...story, updated: Math.max(story.updated, row.updated) });
  return row;
}

export function replayName(row: Chapter, story: Story | undefined, pair: { disk?: Chapter }, view: View, saved: Saved,
  versions: StoryVersions) {
  const base = pendingNames.get(row);
  if (base === undefined) return false;
  const { disk } = pair;
  if (!('disk' in pair)) view.putChapter(row, row);
  else if (!story || story.removed || !story.chapters.includes(row.id) || story.notes === row.id ||
    disk?.story !== row.story || disk.kind !== 'page' || disk.title !== base || view.planned?.has(row.id))
    saved.set(row, null);
  else if (versions.continues(row, disk) && row.text === disk.text) view.putChapter(row, row, disk);
  else {
    const next = { ...disk, title: row.title, rev: uid(), updated: Math.max(row.updated, disk.updated + 1) };
    versions.edit(next, disk, new Set([disk.rev]), row.id, undefined, { titleBase: base, from: disk });
    pendingNames.set(next, base);
    view.putChapter(next, row, disk);
  }
  return true;
}

export function planMirror(current: Live, key: string, prior: Live | null, page: Chapter | undefined,
  moved: Mirror | undefined, versions: StoryVersions, pending: Map<string, Chapter>,
  captured: Map<string, Mirror>, branchKey: () => string) {
  const foreign = prior?.story && prior.story !== current.story;
  const same = prior && !foreign && !prior.discarded && prior.bases.join() === current.bases.join();
  const snapshot = captured.get(key) ?? (!prior && page ? versions.mirror(page) : undefined);
  if (!prior && snapshot?.text === current.text && snapshot.work === current.work &&
    (snapshot.bases.join() === current.bases.join() || page && versions.matches(page, snapshot))) return false;
  const changed = prior && snapshot && !sameLive(snapshot, prior) && !prior.discarded;
  if (same && !changed && !moved && prior.text === current.text && prior.work === current.work) return true;
  const keep = prior && !same && versions.independent(pending.values(), { ...prior, key }, current.bases);
  const branch = foreign || changed || keep || prior?.discarded ? branchKey() : undefined;
  const save = () => {
    const row = page?.id === current.chapter ? page : pending.get(current.chapter);
    const parent = row && row.story === current.story && current.bases.includes(row.rev)
      ? versions.mirror(row) : undefined;
    const previous = moved?.story && moved.story !== current.story ? undefined :
      moved ?? (same && !changed ? { ...prior, key } : undefined);
    const slot = nextDraft(current, branch ?? key, parent, previous);
    setStored(branch ?? key, encodedLive(slot, !!versions.discardToken(current)));
    const mirror = { ...slot, key: branch ?? key };
    captured.set(mirror.key, mirror);
    if (row && row.story === slot.story && row.text === slot.text && slot.bases.at(-1) === row.rev)
      versions.own(row, mirror);
    if (branch && keep && prior) versions.own(keep, { ...prior, key });
  };
  return { branch, save };
}

export class MirrorFailures {
  private failed = new Map<string, Live>();
  get pending() { return this.failed.size > 0; }

  private notify(before: boolean) {
    if (before !== this.pending && typeof document !== 'undefined')
      document.dispatchEvent(new Event(STORAGE_SAVING_CHANGE));
  }

  record(row: Live, saved: boolean) {
    const before = this.pending, key = (row.story ?? '') + ':' + row.chapter;
    if (saved) this.failed.delete(key);
    else this.failed.set(key, row);
    this.notify(before);
  }

  settle(story: string, rows?: Map<string, Chapter>, saved?: Saved) {
    const before = this.pending;
    for (const [key, slot] of this.failed) {
      if (slot.story && slot.story !== story) continue;
      if (!rows ? slot.story === story : rows.get(slot.chapter)?.text === slot.text ||
        [...saved ?? []].some(([from, to]) => from.id === slot.chapter && to?.text === slot.text))
        this.failed.delete(key);
    }
    this.notify(before);
  }
}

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
    work: validId(row.work) ? row.work : undefined,
    workPage: validId(row.workPage) ? row.workPage : undefined,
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
  const { chapter, story, source, parent, version, work, workPage, prior, text, bases } = live;
  const t = liveTime(live.t, discard);
  return JSON.stringify(marked({ chapter, story, source, parent, version, work, workPage, prior, text, bases, t }));
}

export function activeMirrors(keys: string[], read: (key: string) => Live | null, all: boolean) {
  const slots = keys.flatMap((key) => {
    const live = read(key);
    return live ? [{ ...live, key }] : [];
  });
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
  if (a.work !== b.work || a.workPage !== b.workPage || a.parent !== b.parent
    || a.version !== b.version || a.story !== b.story
    || a.source !== b.source
    || JSON.stringify(a.prior) !== JSON.stringify(b.prior)) return false;
  return a.chapter === b.chapter && a.text === b.text && a.t === b.t && a.discarded === b.discarded
    && a.bases.length === b.bases.length && a.bases.every((base, i) => base === b.bases[i]);
}

export function orphanPage(id: string, updated: number, stories: Map<string, Story>,
  chapters: Map<string, Chapter>, limit: number): Chapter {
  const existing = [...stories.values()];
  const parent = existing.find((s) => s.notes === id || s.chapters.includes(id))
    ?? (stories.size >= limit ? existing.find((s) => !s.removed) ?? existing[0] : undefined);
  const base = `${id.slice(0, 30)}~live`;
  let sid = base, n = 0;
  if (parent) {
    sid = parent.id;
    const listed = parent.notes === id || parent.chapters.includes(id);
    stories.set(sid, { ...parent, chapters: listed ? [...parent.chapters] : [...parent.chapters, id],
      removed: undefined, updated: Math.max(parent.updated, updated), rev: uid() });
  } else {
    while (stories.has(sid)) sid = `${base}~${++n}`;
    let notes = `${id.slice(0, 28)}~notes`;
    n = 0;
    while (chapters.has(notes)) notes = `${id.slice(0, 28)}~notes~${++n}`;
    stories.set(sid, { id: sid, title: 'Kept story', created: updated, updated, rev: uid(), chapters: [id], notes });
    chapters.set(notes, { id: notes, story: sid, kind: 'notes', title: 'Notes', text: '', updated, rev: uid() });
  }
  const kind = parent?.notes === id ? 'notes' : 'page';
  return { id, story: sid, kind, title: kind === 'notes' ? 'Notes' : 'Chapter', text: '', updated, rev: uid() };
}

export async function sweepMirrors(store: StoryStore, index: Map<string, Mirror[]>, own: string) {
  for (const [chapterId, ls] of index) {
    const theirs = ls.filter((l) => !l.key.startsWith(own));
    if (!theirs.length) continue;
    const stored = await store.onDisk(chapterId);
    if (!stored) continue;
    const story = await store.story(stored.story);
    if (story) store.settleLives(stored, story, theirs);
  }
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

export function readdress(story: Story, from: string, to: string) {
  const next = remapPictures(story, new Map([[from, to]]));
  if (story.notes === from) next.notes = to;
  else next.chapters = [...new Set(story.chapters.map((id) => id === from ? to : id))];
  return next;
}

export async function exportMirrors(mirrors: Map<string, Mirror[]>, stories: Map<string, Story>,
  chapters: Map<string, Chapter>, targets: Map<string, Drafts>, versions: StoryVersions) {
  const lives = new Map<string, Routed[]>(), vacant = new Set<string>();
  const redirects = new Map<string, string>();
  let incomplete = false;
  for (const [id, list] of mirrors) for (const live of list) {
    if (versions.removedLive(live)) continue;
    const sid = live.story ?? chapters.get(id)?.story;
    const story = sid ? stories.get(sid) : undefined;
    if (live.story && !story) {
      incomplete = true;
      continue;
    }
    const drafts = (story && targets.get(story.id)) || new Drafts(story);
    if (story) targets.set(story.id, drafts);
    const route = drafts.route(live);
    if (!route) continue;
    let current = chapters.get(route.id);
    if (story && current?.story !== story.id) {
      const from = route.id, key = story.id + ':' + from;
      const to = redirects.get(key) ?? (current
        ? await versions.freeId(from, async (candidate) => chapters.has(candidate), draftRev(live)) : from);
      route.id = to;
      if (!redirects.has(key)) {
        redirects.set(key, to);
        const next = readdress(story, from, to), notes = next.notes === to;
        if (!notes && !next.chapters.includes(to)) next.chapters.push(to);
        stories.set(story.id, next);
        vacant.add(to);
        chapters.set(to, { id: to, story: story.id, kind: notes ? 'notes' : 'page',
          title: notes ? 'Notes' : 'Chapter', updated: stampOf(live.t), rev: uid(), text: '' });
      }
      current = chapters.get(to);
    }
    const next = versions.withLive(story, current, { ...live, chapter: route.id, bases: route.bases });
    if (story && next && next !== story) stories.set(story.id, next);
    const group = lives.get(route.id) ?? [];
    group.push(route);
    lives.set(route.id, group);
  }
  return { lives, vacant, incomplete };
}

type Target = Pick<Chapter, 'id' | 'rev'>;

export class Drafts {
  private edits = new Map<string, Target>();
  private pending = new Map<string, Target>();
  private covered = new Map<string, Chapter>();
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

  async resolve(view: View, id: string, slot?: Mirror, saved?: Chapter | null, version?: string, parent?: string) {
    const exact = version ? this.edits.get(version) : this.target(slot);
    const link = exact ?? this.parent(slot) ?? (parent ? this.edits.get(parent) : undefined);
    const address = saved?.id ?? link?.id ?? id;
    const pair = await view.versions(address);
    const { disk } = pair;
    const available = address === id || !pair.mem && (!this.listed.has(id) || this.accepts(disk));
    const target = available && disk && disk.story === this.story?.id && (saved === disk ||
      link?.rev === disk.rev && (!exact || !slot || disk.text === slot.text))
      ? disk : undefined;
    const checked = !target && address !== id ? await view.versions(id) : pair;
    return { ...checked, target, exact: !!exact && target?.rev === exact.rev };
  }

  accepts(row?: Chapter) {
    return row?.kind === 'page' && row.story === this.story?.id && row.id !== this.story.notes
      && this.listed.has(row.id);
  }

  unlist(id: string) { this.listed.delete(id); }

  track(row: Chapter, version: string | undefined, target: Chapter) {
    this.pending.set(row.rev, target);
    if (version) {
      this.covered.set(version, target);
      this.pending.set(version, target);
    }
  }

  represented(slot: Mirror) {
    if (slot.story && slot.story !== this.story?.id) return false;
    return !!this.target(slot) || this.covered.get(draftRev(slot))?.text === slot.text
      || this.story?.receipts?.some(([key, token]) => key === slot.key && token === identity(slot));
  }

  route(slot: Mirror) {
    if (this.represented(slot) || slot.story && this.story && slot.story !== this.story.id) return;
    const base = slot.bases.at(-1);
    const target = (base && this.pending.get(base)) || (slot.parent && this.pending.get(slot.parent))
      || this.parent(slot) || (base && this.edits.get(base));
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

export function editDraft(page: Pick<Chapter, 'id' | 'story' | 'text'>, bases: string[], work: string | undefined,
  key: string, slot: Live | null | undefined, captured?: Mirror) {
  const matches = (edit: Live) => edit.chapter === page.id && (!edit.story || edit.story === page.story) &&
    edit.work === work && edit.bases.join() === bases.join() && edit.text === page.text;
  if (slot && matches(slot) && (!captured || sameLive(slot, captured))) return { owned: { ...slot, key } };
  if (!captured || !matches(captured)) return {};
  const receipt: [string, string] | undefined = slot === undefined ? [key, identity(captured)] : undefined;
  return { ack: { version: draftRev(captured), receipt } };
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
  const version = same ? draftRev(same) : uid();
  const ancestor = parent && draftRev(parent) !== version ? draftRev(parent) : same?.parent ?? previous?.parent;
  const work = current.work;
  const earlier = work ? [previous, parent].find((slot) => slot?.work === work) : undefined;
  const workPage = earlier && earlier.chapter !== current.chapter ? earlier.workPage ?? earlier.chapter
    : earlier?.workPage;
  return { ...current, version, work, workPage,
    parent: current.parent && current.parent !== version ? current.parent : ancestor,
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

export function workKey(story: string, slot: Mirror) {
  return `${story}:${slot.chapter}:${slot.work ?? draftRev(slot)}`;
}

export function routeWork(moves: Map<string, string>, story: string, slot: Mirror, to: string) {
  if (slot.chapter !== to) moves.set(workKey(story, slot), to);
  if (slot.work && slot.workPage && slot.workPage !== to) moves.set(`${story}:${slot.workPage}:${slot.work}`, to);
}

export function fileChapter(row: Chapter, versions: StoryVersions) {
  return { ...row, rev: versions.version(row) ?? row.rev };
}

export function fileDrafts(slots: Map<string, Mirror[]>, versions: StoryVersions) {
  const drafts = new Map<string, Mirror>();
  for (const group of slots.values()) for (const slot of group) {
    if (!versions.removedLive(slot)) drafts.set(draftRev(slot), slot);
  }
  return (file: Chapter, row: Chapter) => {
    const slot = drafts.get(file.rev);
    if (slot && (!slot.story || slot.story === file.story) && slot.text === file.text) versions.own(row, slot);
    return /^t[0-9a-z]{1,11}$/.test(file.rev) ? row : versions.identify(row, file.rev);
  };
}

export async function fileDestinations(view: View, story: Story | undefined, files: Chapter[],
  versions: StoryVersions, list: string[]) {
  const drafts = new Drafts(story);
  const index = new Map<string, Target>();
  for (const [version, id, rev] of story?.edits ?? []) {
    if (!view.planned?.has(id)) index.set(version, { id, rev });
  }
  for (const row of view.planned?.values() ?? []) {
    index.set(versions.version(row) ?? row.rev, row);
  }
  const moves = new Map<string, string>();
  const counterparts = new Map<string, Chapter>();
  const incoming = new Map(files.map((file) => [file.id, file]));
  const displaced = new Map<string, string>();
  for (const file of files) {
    const target = index.get(file.rev);
    if (!target || target.id === file.id || file.kind === 'notes') continue;
    const { disk, mem } = await view.versions(target.id);
    if (mem || disk?.story !== file.story || disk.rev !== target.rev || disk.text !== file.text) continue;
    if (disk.kind !== (disk.id === story?.notes ? 'notes' : 'page')) continue;
    if (drafts.accepts(disk)) moves.set(file.id, disk.id);
    else {
      const replacement = incoming.get(disk.id);
      if (replacement && replaces(replacement, disk)) displaced.set(file.id, disk.id);
    }
  }
  for (const start of displaced.keys()) {
    const chain = new Set<string>();
    let id = start;
    for (let target = displaced.get(id); target; target = displaced.get(id)) {
      chain.add(id);
      displaced.delete(id);
      id = target;
    }
    if (chain.has(id)) continue;
    for (const from of [...chain].reverse()) {
      if (!moves.has(id)) moves.set(from, id);
      id = from;
    }
  }
  for (const id of list) {
    const target = moves.get(id), file = incoming.get(id);
    if (target && file && !counterparts.has(target)) counterparts.set(target, file);
  }
  return { moves, counterparts };
}

export function mergedChapters(local: string[], list: string[], known: Set<string>, notes: string, extra: string,
  moves: Map<string, string>, after: Map<string, string>) {
  const ids = new Set(local);
  for (const key of list) {
    const id = moves.get(key) ?? key;
    if (known.has(id) && id !== notes && id !== extra) ids.add(id);
  }
  if (extra) ids.add(extra);
  const chapters: string[] = [];
  for (const id of ids) {
    chapters.push(id);
    const copy = after.get(id);
    if (copy && !ids.has(copy)) chapters.push(copy);
  }
  for (const [id, copy] of after) if (!ids.has(id) && !ids.has(copy)) chapters.push(copy);
  return chapters;
}

export function replaces(file: Chapter, current: Chapter) {
  return file.text !== current.text && file.updated > current.updated;
}

export function fileHeader(story: Story | undefined, moves: Map<string, string>) {
  return story && moves.size ? remapPictures(story, moves) : story;
}

function remapPictures(story: Story, moves: Map<string, string>) {
  const next = { ...story };
  for (const field of ['choices', 'drawings'] as const) {
    if (!story[field]) continue;
    Object.assign(next, { [field]: Object.fromEntries(Object.entries(story[field])
      .map(([id, value]) => [moves.get(id) ?? id, value])) });
  }
  return next;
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
    if (row.story !== story.id || (target ? rows.get(target.id) !== target : !versions.removed(row))) continue;
    const receipt = versions.receipt(row);
    if (receipt) add(...receipt);
    const mirror = versions.mirror(row);
    if (mirror) {
      for (const [key, token] of mirror.prior ?? []) add(key, token);
      add(mirror.key, identity(mirror));
    }
    if (!target || titles.has(target.id) && edits.has(target.id)) continue;
    const version = versions.version(target);
    if (version) edits.set(target.id, { version, rev: target.rev });
  }
  if (edits.size) story.edits = Array.from(edits, ([id, { version, rev }]) => [version, id, rev]);
  else delete story.edits;
  const cleanup: Mirror[] = [], receipts: [string, string][] = [];
  for (const [key, tokens] of candidates) {
    const slot = read(key);
    if (slot === undefined) {
      for (const token of tokens) receipts.push([key, token]);
    } else if (slot && (!slot.story || slot.story === story.id) && tokens.has(identity(slot))) {
      receipts.push([key, identity(slot)]);
      cleanup.push({ ...slot, key });
    }
  }
  if (receipts.length) story.receipts = receipts;
  else delete story.receipts;
  return cleanup;
}
