/**
 * Story Room: their stories on this device (chapters and a Notes page), and a co-writer the player asks only when the player wants.
 * Their words are only ever set through textContent or .value. The co-writer runs on this device and never touches the network.
 */
import { animate } from '../ui/anim';
import { cowrite } from '../cowriter/local';
import type { CowriteReq, CowriteRes } from '../cowriter/types';
import { CARE_KEY, READ_SIZES, type ReadSize } from '../core/stored-names';
import { STORY_ACTION, STORY_DRAWING, STORY_FIND, STORY_IMPORT, STORY_READ, STORY_START } from '../content/story-lines';
import { CANT_OPEN } from '../content/daily-lines';
import { write } from '../core/cleared';
import type { App, Route, ScreenOut, Visit } from './app';
import { icon } from './art';
import { artStore } from './artstore';
import { STORAGE_SAVING_CHANGE } from './idb-link';
import { cantOpen } from './cant-open';
import { outcome, reading } from './reading';
import { drawingFig, drawingsOf, picOf, storyPictures } from './story-pics';
import { firstPage } from './first-page';
import { clearFind, findIn as searchStories, marked, renderFind } from './story-find';
import { contextFor, historyFor, storyCards } from './story-cards';
import type { CardOwner } from './story-card-list';
import { storyMeta } from './story-meta';
import { draftRev, type Mirror } from './story-draft';
import { spans, terms } from './storyfind';
import {
  creditStory, STORY_CAP, storyStore, type Card, type CardMode, type Chapter, type Story,
} from './storystore';
import { clip, IMPORT_MAX, pieces, storyFromText, storyToText, type StoryText } from './storytext';
import { editChapterName, pageControls, saveState, storySaving, type Open } from './story-saving';
import { shuffled } from './story-start';
import { keepTextSize, textSize } from './text-size';
import { breakable, btn, h, keptWhole, p, segmented, shareOrSave } from './ui';
import { storyHead, wholeText } from './page-head';
import { notesOf, pageOf, writeKept } from './write-visit';

export const STORY = {
  title: 'Story Room',
  sub: 'Write whatever you like. It stays on this device.',
  empty: 'No stories yet. Start one whenever you like.',
  privacyShelf: 'Your stories stay on this device.',
  privacyCw: 'Ask works right here on this device. Your story never leaves it.',
  saved: 'Saved on this device',
  notSaving: 'Not saving right now. Download the story to keep a copy.',
  copied: 'A newer version of this chapter arrived, so yours was kept as its own chapter.',
  recovered: 'Recovered your last words.',
  untitled: 'Untitled story',
  cardsEmpty: 'Ideas show up here as cards. Use what helps, toss the rest.',
  selectFirst: 'Select a few lines first.',
  moved: 'Your text changed, so this went at the end.',
  full: 'That’s the most one chapter can hold. Start a new chapter to keep going.',
  fullShort: 'Chapter full',
  addedNotes: 'Added to Notes.',
  gone: 'This story isn’t on this device any more.',
  deleteAsk: 'Delete for good? This can’t be undone.',
  care: 'If you need it tonight, the Safe Zone is one tap away.',
  msg: {
    toolong: 'That’s a lot of text at once. Select a smaller piece and ask again.',
  },
};
export const MODE_LABEL: Record<CardMode, string> = { continue: 'Keep going', whatif: 'What if', polish: 'Help with this bit', questions: 'Ask me questions' };
const MODES: CardMode[] = ['continue', 'whatif', 'polish', 'questions'];
const UNDO_CAP = 200;
/** Care shows at most once per page life even when sessionStorage can't keep the flag. */
let cared = false;

const store = (app: App) => storyStore(app.store.key);
const rid = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
const shownTitle = (t: string) => t.trim() || STORY.untitled;

const SEARCH_IC = '<svg class="dq-ic" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><circle cx="10.5" cy="10.5" r="5.5"/><path d="M14.6 14.6l4.6 4.6"/></svg>';

// ---------------- the shelf ----------------
export function storiesScreen(app: App, _route: Route, visit: Visit): ScreenOut {
  const ss = store(app);
  void ss.sweepLives();
  const xp = creditStory(app);
  const list = h('div', { class: 'st-shelf' });
  const removedBox = h('section', { class: 'st-removed is-hidden', 'aria-label': 'Removed stories' });
  let creating = false;
  const newStory = async () => {
    if (creating) return;
    creating = true;
    try {
      const { story, first } = await ss.create();
      app.go({ name: 'write', id: story.id, ch: first.id });
    } finally {
      creating = false;
    }
  };
  const newBtn = btn('New story', () => void newStory(), { kind: 'primary', ic: 'plus', cls: 'st-new' });

  // ---- bring in a story: a .txt or .md file read here as plain text, shown first, then added only as a new story ----
  const fileIn = h('input', { type: 'file', class: 'dq-sr', tabindex: '-1', 'aria-hidden': 'true', accept: '.txt,.md,.markdown,.text,text/plain,text/markdown', onchange: () => void pick() });
  let from: HTMLElement | null = null;
  const bringBtn = () => {
    const b = btn(STORY_IMPORT.open, () => ((from = b), fileIn.click()), { kind: 'quiet', ic: 'import', cls: 'st-bring' });
    return b;
  };
  const bringBox = h('section', { class: 'dq-panel st-bring-box is-hidden' });
  const bringSaid = h('p', { class: 'st-bring-said', role: 'status', 'aria-live': 'polite' });
  let bringing: StoryText | null = null;
  let bringDone: (() => void) | null = null;
  // each file picked and each close or leave gets a new number; a read or save that finishes after it changes nothing
  let bringN = 0;
  const closeBring = (focus = true) => {
    bringN++;
    bringing = null;
    bringDone?.();
    bringDone = null;
    bringBox.classList.add('is-hidden');
    bringBox.replaceChildren();
    bringBox.removeAttribute('aria-labelledby');
    if (focus && from?.isConnected) from.focus({ preventScroll: true });
  };
  const showBring = (head: string, kids: (HTMLElement | null)[], acts: HTMLElement[]) => {
    const hd = h('h2', { class: 'st-bring-h', id: 'st-bring-h', tabindex: '-1', text: head });
    bringBox.replaceChildren(hd, ...kids.filter((k): k is HTMLElement => !!k), h('div', { class: 'dq-actions st-bring-acts' }, acts));
    // named by its heading only once the heading is there
    bringBox.setAttribute('aria-labelledby', hd.id);
    bringBox.classList.remove('is-hidden');
    // Back and Escape close it like any panel
    bringDone ??= app.sheet(() => closeBring());
    bringSaid.textContent = '';
    hd.focus({ preventScroll: true });
    bringBox.scrollIntoView({ block: 'nearest' });
  };
  const oops = (msg: string) => showBring(STORY_IMPORT.open, [p(msg, 'dq-text st-bring-t')], [btn(STORY_IMPORT.close, () => closeBring(), { kind: 'quiet' })]);
  const shownLine = (title: string, text: string) => {
    const line = text.trim().split('\n')[0] ?? '';
    return h('li', { class: 'st-bring-ch' }, h('span', { class: 'st-bring-ct', text: title }), line ? h('span', { class: 'st-bring-cx', text: line.length > 90 ? `${line.slice(0, 90).trimEnd()}…` : line }) : null);
  };
  const SHOWN = 8;
  const pick = async () => {
    const f = fileIn.files?.[0];
    fileIn.value = '';
    if (!f) return;
    const n = ++bringN;
    if (f.size > IMPORT_MAX) return oops(STORY_IMPORT.tooBig);
    let raw: string;
    try {
      raw = new TextDecoder('utf-8', { fatal: true }).decode(await f.arrayBuffer());
    } catch {
      if (n === bringN) oops(STORY_IMPORT.notText);
      return;
    }
    if (n !== bringN) return;
    if (raw.includes('\u0000')) return oops(STORY_IMPORT.notText);
    const s = fitted(storyFromText(raw, f.name));
    if (!s.chapters.some((c) => c.text.trim()) && !s.notes.trim()) return oops(STORY_IMPORT.empty);
    if (s.chapters.length > STORY_CAP.chapters) return oops(STORY_IMPORT.tooMany);
    const read = reading(ss);
    const stories = await ss.list();
    const same = read.failed() || stories.some((x) => x.title.trim().toLowerCase() === s.title.toLowerCase());
    if (n === bringN) offer(s, same);
  };
  /** what the file holds, before anything is added; after a write this device couldn't make, it says so and Add tries again */
  const offer = (s: StoryText, same: boolean, notSaved = false) => {
    bringing = s;
    // the first chapters show at once and the rest are one tap away, so every chapter can be seen before Add
    const rows = s.chapters.map((c) => shownLine(c.title, c.text));
    const rest = rows.slice(SHOWN);
    const showRest = (e: Event) => {
      rows[SHOWN - 1].after(...rest);
      (e.currentTarget as HTMLElement).remove();
      // focus goes on to the first chapter it showed, where the button was
      rest[0].tabIndex = -1;
      rest[0].focus({ preventScroll: true });
      rest[0].scrollIntoView({ block: 'nearest' });
    };
    showBring(
      STORY_IMPORT.ask(s.title),
      [
        notSaved ? h('p', { class: 'st-bring-fail', role: 'alert', text: STORY_IMPORT.notSaved }) : null,
        p(STORY_IMPORT.count(s.chapters.length, !!s.notes.trim()), 'dq-text st-bring-t'),
        h('ol', { class: 'st-bring-list' }, [...rows.slice(0, SHOWN), ...(s.notes.trim() ? [shownLine('Notes', s.notes)] : [])]),
        rest.length ? btn(STORY_IMPORT.more(rest.length), showRest, { kind: 'quiet', cls: 'st-bring-more' }) : null,
        same ? p(STORY_IMPORT.same, 'dq-small st-bring-same') : null,
        p(STORY_IMPORT.privacy, 'dq-small st-bring-p'),
      ],
      [btn(STORY_IMPORT.add, () => void add(same), { kind: 'primary', ic: 'plus' }), btn(STORY_IMPORT.cancel, () => closeBring(), { kind: 'quiet' })],
    );
  };
  const add = async (same: boolean) => {
    const s = bringing;
    // one tap adds it once
    if (!s) return;
    bringing = null;
    const n = bringN;
    let kept;
    try {
      kept = await ss.createFrom(s);
    } catch (e) {
      if (n === bringN) oops(e instanceof RangeError && /stories/.test(e.message) ? STORY_IMPORT.full : STORY_IMPORT.tooMany);
      return;
    }
    // closed, another file picked or the shelf left while it wrote: a story it wrote is on the shelf, nothing opens again
    if (n !== bringN) return;
    // not written to this device: it stays off the shelf, and the file's story stays here to add again
    if (!kept) return offer(s, same, true);
    closeBring(false);
    bringSaid.textContent = STORY_IMPORT.added(s.title);
    // the newest story is first on the shelf
    await render();
    list.querySelector<HTMLElement>('.st-row')?.focus({ preventScroll: true });
  };

  // shown once the shelf is known to have stories (an empty shelf has these in its panel), so nothing tapped moves away
  const top = h('div', { class: 'st-shelf-acts is-hidden' }, newBtn, bringBtn());
  // ---- search: titles, chapters and notes, matched here on the device and kept nowhere ----
  const findIn = h('input', { id: `st-find-${rid()}`, class: 'dq-input st-find-in', type: 'search', maxlength: 80, placeholder: STORY_FIND.label, autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', enterkeyhint: 'search' });
  const findBox = h('div', { class: 'st-find is-hidden', role: 'search' }, h('label', { for: findIn.id, class: 'dq-sr', text: STORY_FIND.label }), h('span', { class: 'st-find-ic', html: SEARCH_IC }), findIn);
  const findN = h('p', { class: 'st-find-n', role: 'status', 'aria-live': 'polite' });
  const found = h('ul', { class: 'st-found' });
  const el = h(
    'div',
    { class: 'dq-page st-page st-shelfpage' },
    storyHead(STORY.title, STORY.sub, xp ? h('span', { class: 'dq-xp st-xp', text: `+${xp} XP` }) : null),
    top, fileIn, bringBox, bringSaid, findBox, findN, list, found, removedBox,
    h('p', { class: 'dq-small st-privacy', text: STORY.privacyShelf }),
  );
  let showRemoved = false, alive = true, seq = 0, intent = 0;
  el.addEventListener('click', () => intent++, true);
  const render = async (): Promise<boolean> => {
    const n = ++seq;
    const storyRead = reading(ss);
    const stories = await ss.list();
    if (!alive || n !== seq) return false;
    const storyFailed = storyRead.failed();
    const removedRead = reading(ss);
    const gone = await ss.removed();
    const removedFailed = removedRead.failed();
    if (!alive || n !== seq) return false;
    if (storyFailed) {
      if (!list.querySelector('.dq-cant')) list.replaceChildren(cantOpen('stories', render));
    } else {
      top.classList.toggle('is-hidden', !stories.length);
      findBox.classList.toggle('is-hidden', !stories.length);
      if (!stories.length) {
        // nothing left to search (Back after removing the last story): a kept search goes, so the empty shelf shows
        if (findIn.value) {
          findIn.value = '';
          void find();
        }
        list.replaceChildren(h('div', { class: 'dq-panel st-empty' },
          h('p', { class: 'st-empty-t', text: STORY.empty }),
          h('div', { class: 'dq-actions' }, btn('New story', () => void newStory(), { kind: 'primary', ic: 'plus' }),
            bringBtn())));
      } else {
        list.replaceChildren(
          ...stories.map((s) =>
            h(
              'button',
              { type: 'button', class: 'dq-panel st-row', onclick: () => app.go({ name: 'write', id: s.id }) },
              h('span', { class: `st-row-t ${s.title.trim() ? '' : 'is-untitled'}` }, breakable(shownTitle(s.title))),
              h('span', { class: 'st-row-m', text: storyMeta(app, s) }),
              h('span', { class: 'st-row-go', 'aria-hidden': 'true', html: icon('chev') }),
            ),
          ),
        );
      }
    }
    if (removedFailed) {
      removedBox.classList.remove('is-hidden');
      if (!removedBox.querySelector('.dq-cant')) removedBox.replaceChildren(cantOpen('stories', render));
      return false;
    }
    removedBox.classList.toggle('is-hidden', !gone.length);
    if (!gone.length) {
      removedBox.replaceChildren();
      return !storyFailed;
    }
    const rows = h(
      'ul',
      { class: 'st-removed-list', id: 'st-removed-list' },
      gone.map((s) =>
        h(
          'li',
          { class: 'st-removed-row' },
          h('span', { class: `st-removed-t ${s.title.trim() ? '' : 'is-untitled'}` }, breakable(shownTitle(s.title))),
          h(
            'span',
            { class: 'st-removed-acts' },
            btn('Put back', () => void ss.putBack(s.id), { kind: 'quiet', cls: 'dq-btn--sm' }),
            btn('Delete for good', () => void deleteForGood(s), { kind: 'link', cls: 'st-del' }),
          ),
        ),
      ),
    );
    rows.classList.toggle('is-hidden', !showRemoved);
    const tg = h(
      'button',
      {
        type: 'button',
        class: 'st-removed-tg',
        'aria-expanded': String(showRemoved),
        'aria-controls': 'st-removed-list',
        onclick: () => {
          showRemoved = !showRemoved;
          tg.setAttribute('aria-expanded', String(showRemoved));
          rows.classList.toggle('is-hidden', !showRemoved);
        },
      },
      h('span', { text: 'Removed' }),
      h('span', { class: 'st-removed-n', text: String(gone.length) }),
      h('span', { class: 'st-removed-chev', 'aria-hidden': 'true', html: icon('chevdown') }),
    );
    removedBox.replaceChildren(tg, rows);
    return !storyFailed;
  };
  const deleteForGood = async (row: Story) => {
    const tap = intent;
    const active = () => alive && tap === intent && showRemoved;
    const confirm = async () => await app.window({
      kind: 'notification', title: 'Story Room', icon: 'alert', html: `<p>${STORY.deleteAsk}</p>`,
      actions: [{ label: 'Delete', value: 'delete' }, { label: 'Keep it', value: 'keep', variant: 'quiet' }],
    }) === 'delete';
    if (await ss.deleteForever(row.id, row, { active, confirm }) === false && active()) {
      visit.toast('Couldn’t delete this story. Try again.');
      void render();
    }
  };

  let fseq = 0, fTimer = 0;
  const find = async (): Promise<boolean> => {
    const n = ++fseq;
    const q = findIn.value;
    const words = terms(q);
    el.classList.toggle('is-finding', words.length > 0);
    if (!words.length) {
      findN.textContent = '';
      found.replaceChildren();
      return true;
    }
    const result = await searchStories(ss, q);
    if (!alive || n !== fseq) return false;
    if (result === 'unread') {
      findN.textContent = '';
      if (!found.querySelector('.dq-cant')) {
        found.replaceChildren(h('li', {}, cantOpen('search', async () => { await render(); return alive && find(); })));
      }
      return false;
    }
    // the route keeps only the place, since history keeps every route; the words go across in memory, to this
    // opening only.
    // They are the words that found the result, so a tap before the next search runs still opens what it showed
    const open = (story: Story, ch?: Chapter, at?: number) =>
      ch && at !== undefined
        ? app.go({ name: 'write', id: story.id, ch: ch.id, find: { at } }, { hand: q })
        : app.go({ name: 'write', id: story.id });
    found.replaceChildren(...renderFind(result, open, (story) => storyMeta(app, story), shownTitle));
    findN.textContent = result.length ? STORY_FIND.found(result.length) : STORY_FIND.none;
    return true;
  };
  findIn.addEventListener('input', () => {
    clearTimeout(fTimer);
    fTimer = window.setTimeout(() => void find(), 120);
  });
  findIn.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !findIn.value) return;
    e.preventDefault();
    findIn.value = '';
    void find();
  });
  // coming Back or Forward here (from a story or the Safe Zone) shows the search they left: memory only, as a skill keeps
  // its answers, never in history or storage
  const was = visit.again ? (visit.kept as { q?: string } | undefined)?.q : undefined;
  if (was) {
    findIn.value = was;
    void find();
  }

  const off = ss.onChange(() => {
    clearFind(ss);
    void render();
    if (findIn.value.trim()) void find();
  });
  void render();
  return {
    el,
    title: STORY.title,
    mode: 'sub',
    bubbles: [1.4, 0.55],
    leave: () => {
      alive = false;
      seq++;
      fseq++;
      clearFind(ss);
      off();
      clearTimeout(fTimer);
      bringN++;
    },
    keep: () => ({ q: findIn.value }),
  };
}

/**
 * A story read from a file, shaped the way the Story Room holds one: every chapter named, none longer than a chapter
 * can hold (a longer one goes on in a chapter after it, split between paragraphs), Notes longer than Notes hold going
 * on in pages after the chapters, titles within their caps. Nothing in the file is left out.
 */
function fitted(s: StoryText): StoryText {
  const chapters: StoryText['chapters'] = [];
  s.chapters.forEach((c, i) => {
    const name = c.title.trim() || `Chapter ${i + 1}`;
    pieces(c.text).forEach((text, k) => chapters.push({ title: k ? `${clip(name, STORY_CAP.chapterTitle - 6)} (${k + 1})` : clip(name, STORY_CAP.chapterTitle), text }));
  });
  const [notes, ...more] = pieces(s.notes);
  more.forEach((text, k) => chapters.push({ title: `Notes (${k + 2})`, text }));
  if (!chapters.length) chapters.push({ title: 'Chapter 1', text: '' });
  return { title: clip(s.title.trim(), STORY_CAP.title) || STORY.untitled, chapters, notes };
}

// ---------------- writing view ----------------
interface Snap { text: string; s: number; e: number }
interface Hist { undo: Snap[]; redo: Snap[]; base: Snap }
type Sel = { start: number; end: number; text: string };

export function writeScreen(app: App, route: Route, visit: Visit): ScreenOut {
  const r = route as Extract<Route, { name: 'write' }>;
  // a search result opening this page hands over its words; Back or Forward to it brings none, so the page is as they left it
  const found = r.find && typeof visit.handed === 'string' ? { q: visit.handed, at: r.find.at } : null;
  const ss = store(app);
  const storyId = r.id;
  const offs: (() => void)[] = [];
  const on = <K extends string>(t: EventTarget, ev: K, fn: (e: Event) => void, opt?: AddEventListenerOptions) => {
    t.addEventListener(ev, fn, opt);
    offs.push(() => t.removeEventListener(ev, fn, opt));
  };
  let alive = true;
  let story: Story | null = null;
  let notesId = '';
  let pageId = '', page: Open | undefined;
  let session: CardOwner | undefined;
  let tab: 'page' | 'notes' = 'page';
  let cur: Open | null = null;
  /** every tab switch and page open takes a number, and only the newest one's chapter reaches the editor, however
   * slowly storage answers; `shown` is the number whose chapter the editor holds */
  let picks = 0, shown = 0;
  let dirty = false;
  let saving: Promise<void> | null = null;
  let again = false;
  const failed = new Set<string>();
  let mirrorOff = false;
  let saveTimer = 0, liveTimer = 0, lastLive = 0;
  let idle = 0;
  let caret: number | null = null;
  let sel: Sel | null = null;
  const hist = new Map<string, Hist>();
  let pageIn!: (readBack: boolean) => void;
  let pic: Promise<void> = Promise.resolve();
  /** settles once the first page is in the editor: nothing that edits the page runs before there is one */
  const pageLoaded = new Promise<boolean>((done) => (pageIn = done));
  const storyRead = ss.sweepLives().then(() => ss.story(storyId));

  // ---- head: title, chapter bar ----
  const titleIn = h('input', { class: 'st-title', type: 'text', maxlength: 120, placeholder: STORY.untitled, 'aria-label': 'Story title', autocomplete: 'off', autocapitalize: 'words', spellcheck: 'true', enterkeyhint: 'done' });
  const chLabel = h('span', { class: 'st-chbtn-t' });
  const chBtn = h('button', { type: 'button', class: 'st-chbtn', 'aria-haspopup': 'dialog', onclick: () => void openChapters() }, h('span', { class: 'st-chbtn-k', text: 'Chapter' }), chLabel, h('span', { class: 'st-chbtn-ic', 'aria-hidden': 'true', html: icon('chevdown') }));
  const seg = segmented('Show', ['page', 'notes'], 'page', (v) => void switchTab(v === 'notes' ? 'notes' : 'page'), { labels: ['Page', 'Notes'], cls: 'st-seg' });
  const segBtns = [...seg.querySelectorAll<HTMLButtonElement>('.dq-seg-b')];
  const moreBtn = h('button', { type: 'button', class: 'dq-icbtn st-more', 'aria-label': 'More', 'aria-haspopup': 'menu', 'aria-expanded': 'false', html: icon('more') });
  const menu = h('div', { class: 'st-menu is-hidden', role: 'menu', 'aria-label': 'Story' });
  const moreWrap = h('div', { class: 'st-morewrap' }, moreBtn, menu);
  const note = h('p', { class: 'st-note', role: 'status', 'aria-live': 'polite' });

  // ---- a starting point: one scripted line at a time, written to the page only on Use this ----
  const starts = shuffled(STORY_START.prompts);
  let startAt = 0;
  const startT = h('p', { class: 'st-start-t', 'aria-live': 'polite' });
  const startBox = h(
    'div',
    { class: 'st-start-box is-hidden', id: `st-start-${rid()}` },
    startT,
    h('div', { class: 'st-start-acts' }, btn(STORY_START.another, () => showStart(startAt + 1), { kind: 'ghost', ic: 'shuffle', cls: 'dq-btn--sm' }), btn(STORY_START.use, () => void useStart(), { kind: 'primary', cls: 'dq-btn--sm' })),
  );
  const startBtn = h(
    'button',
    {
      type: 'button', class: 'st-start-tg', 'aria-expanded': 'false', 'aria-controls': startBox.id,
      onclick: () => (startBox.classList.contains('is-hidden') ? showStart(startAt) : closeStart()),
    },
    h('span', { class: 'st-start-ic', 'aria-hidden': 'true', html: icon('pencil') }),
    h('span', { text: STORY_START.ask }),
  );
  // ---- a drawing of theirs above the page: picked beside the starting point, shown in full when they read ----
  const picIc = h('span', { class: 'st-start-ic', 'aria-hidden': 'true', html: icon('image') });
  const picThumb = h('span', { class: 'st-pic-thumb is-hidden', 'aria-hidden': 'true' });
  const picT = h('span', { class: 'st-pic-t', text: STORY_DRAWING.add });
  const picBtn = h('button', { type: 'button', class: 'st-start-tg st-pic-b', 'aria-haspopup': 'dialog', onclick: () => void openDrawings() }, picIc, picThumb, picT);
  const start = h('div', { class: 'st-start' }, startBtn, picBtn, startBox);

  // ---- the page ----
  const ta = h('textarea', { class: 'st-ta', maxlength: STORY_CAP.text, spellcheck: 'true', autocapitalize: 'sentences', autocomplete: 'off', 'aria-label': 'Your page', placeholder: 'Start anywhere.', rows: 8 }) as HTMLTextAreaElement;
  // a place found by search, marked behind the text (same box and type as the page) until the page changes
  const hl = h('div', { class: 'st-hl', 'aria-hidden': 'true' });
  const readError = h('div');
  const frame = h('div', { class: 'dq-panel st-frame' }, h('span', { class: 'dq-hairbar', 'aria-hidden': 'true' }), hl, ta);
  const unmark = () => hl.firstChild && hl.replaceChildren();
  // once they type, the page is theirs: a search still opening it marks nothing and leaves the cursor where they are
  let typed = false;

  // ---- dock ----
  const undoB = h('button', { type: 'button', class: 'dq-icbtn st-dock-b', 'aria-label': 'Undo', html: icon('undo'), disabled: true, onclick: () => undo() });
  const redoB = h('button', { type: 'button', class: 'dq-icbtn st-dock-b', 'aria-label': 'Redo', html: icon('redo'), disabled: true, onclick: () => redo() });
  const stateEl = h('span', { class: 'st-state', role: 'status', 'aria-live': 'polite' });
  const retryCards = btn(STORY_ACTION.retry, ss.saveCards, { kind: 'quiet' });
  const cwBtn = btn('Co-writer', () => openCw(), { kind: 'primary', ic: 'quill', cls: 'st-cwbtn' });
  cwBtn.setAttribute('aria-expanded', 'false');
  cwBtn.setAttribute('aria-controls', 'st-cw');
  const dock = h('div', { class: 'st-dock' }, h('div', { class: 'st-dock-in' }, undoB, redoB, stateEl, cwBtn));
  /** Where the page shows down to: above the dock and any keyboard under it, where a scroll stops (app.ts). */
  const pageEnd = () => app.root.getBoundingClientRect().bottom - (parseFloat(getComputedStyle(app.root).scrollPaddingBottom) || 0);

  // ---- co-writer ----
  let mode: CardMode = 'continue';
  let asking = false;
  const steers = new Map<number, string>();
  const cwHead = h('h2', { class: 'st-cw-h', id: 'st-cw-h', tabindex: '-1' }, h('span', { class: 'dq-chip-ic', html: icon('quill') }), h('span', { class: 'dq-chip-t', text: 'Co-writer' }));
  const cwClose = h('button', { type: 'button', class: 'dq-icbtn st-cw-x', 'aria-label': 'Close the co-writer', html: icon('close'), onclick: () => closeCw() });
  const modeBtns = MODES.map((m) =>
    h(
      'button',
      { type: 'button', class: `dq-opt st-mode st-mode--${m}`, 'aria-pressed': String(m === mode), 'data-mode': m, onclick: () => setMode(m) },
      h('span', { class: 'st-mode-t', text: MODE_LABEL[m] }),
      m === 'polish' ? h('span', { class: 'st-mode-h', text: STORY.selectFirst }) : null,
    ),
  );
  const steerId = `st-steer-${rid()}`;
  const steerIn = h('input', { id: steerId, class: 'dq-input st-steer', type: 'text', maxlength: 240, placeholder: 'Spookier, shorter, more dialogue…', autocomplete: 'off', autocapitalize: 'sentences', spellcheck: 'true', enterkeyhint: 'send' });
  const askB = btn('Ask', () => void ask(), { kind: 'primary', cls: 'st-ask' });
  const syncAsk = (): boolean => {
    cardsEl.inert = !session?.active || shown !== picks || panel.bound !== ss.cardRevision;
    return askB.disabled = asking || cardsEl.inert;
  };
  const pick = () => { picks++; syncAsk(); ss.saveCards(); return picks; };
  const askT = askB.querySelector('.dq-btn-t')!;
  const cwMsg = h('p', { class: 'st-cwmsg is-hidden', role: 'status', 'aria-live': 'polite' });
  const careBox = h('div', { class: 'st-careslot' });
  const wait = h('div', { class: 'st-wait is-hidden', 'aria-hidden': 'true' }, h('span', { class: 'st-scan' }), h('span', { class: 'st-wait-l' }), h('span', { class: 'st-wait-l st-wait-l--b' }), h('span', { class: 'st-wait-l st-wait-l--c' }));
  const cardsEl = h('div', { class: 'st-cards', 'aria-live': 'polite' });
  const cw = h(
    'aside',
    { class: 'st-cw dq-panel', id: 'st-cw', 'aria-labelledby': 'st-cw-h' },
    h('span', { class: 'dq-hairbar', 'aria-hidden': 'true' }),
    h('header', { class: 'st-cw-top' }, cwHead, cwClose),
    h('div', { class: 'dq-opts dq-opts--grid st-modes', role: 'group', 'aria-label': 'What kind of help' }, modeBtns),
    h('div', { class: 'dq-field st-steerf' }, h('label', { for: steerId, class: 'dq-label st-steer-l', text: 'Anything to steer it?' }), steerIn),
    askB,
    h('p', { class: 'st-privacy st-privacy--cw', text: STORY.privacyCw }),
    cwMsg, careBox, wait, retryCards, cardsEl,
  );

  const main = h('div', { class: 'st-main' }, titleIn, h('div', { class: 'st-bar' }, chBtn, seg, moreWrap),
    note, start, readError, frame, dock);
  const first = firstPage(() => ss.addChapter(storyId));
  const shut = (box: HTMLElement) => (main.replaceChildren(box), cw.remove());
  const cant = () => shut(cantOpen('story', async () =>
    (app.go(route, { replace: true, quiet: true, hand: visit.handed }), true)));
  const el = h('div', { class: 'st-write' }, h('h1', { class: 'dq-sr', 'data-focus': '', text: 'Your story' }), main, cw);

  // ---------- save state ----------
  const atCap = () => !!cur && ta.value.length >= STORY_CAP.text;
  const syncState = () => saveState(stateEl, failed.size > 0 || mirrorOff || !ss.writingSaved,
    atCap(), STORY, ss.cardStatus, retryCards);
  syncState();
  let noteTimer = 0;
  const say = (text: string, ms = 7000) => {
    note.textContent = text;
    clearTimeout(noteTimer);
    if (ms) noteTimer = window.setTimeout(() => (note.textContent = ''), ms);
  };

  // ---------- undo / redo ----------
  const snap = (): Snap => ({ text: ta.value, s: ta.selectionStart, e: ta.selectionEnd });
  const refreshSnap = (prev: Snap, next: Snap) => prev.text === next.text ? Object.assign(prev, next) : next;
  const H = () => {
    let hh = hist.get(cur!.id);
    if (!hh) hist.set(cur!.id, (hh = { undo: [], redo: [], base: snap() }));
    return hh;
  };
  const syncUndo = () => {
    if (!cur) return;
    const hh = H();
    undoB.disabled = !hh.undo.length && ta.value === hh.base.text;
    redoB.disabled = !hh.redo.length;
  };
  const commit = () => {
    clearTimeout(idle);
    idle = 0;
    if (!cur) return;
    const hh = H();
    const now = refreshSnap(hh.base, snap());
    if (now !== hh.base) {
      hh.undo.push(hh.base);
      if (hh.undo.length > UNDO_CAP) hh.undo.shift();
    }
    hh.base = now;
    syncUndo();
  };
  const applySnap = (s: Snap) => {
    unmark();
    ta.value = s.text;
    const n = s.text.length;
    try {
      ta.setSelectionRange(Math.min(s.s, n), Math.min(s.e, n));
    } catch {
      /* detached */
    }
    if (tab === 'page') caret = Math.min(s.e, n);
    grow();
    edited();
    syncUndo();
  };
  const undo = () => {
    if (!cur) return;
    commit();
    const hh = H();
    const prev = hh.undo.pop();
    if (!prev) return syncUndo();
    hh.redo.push(hh.base);
    hh.base = prev;
    applySnap(prev);
  };
  const redo = () => {
    if (!cur) return;
    commit();
    const hh = H();
    const next = hh.redo.pop();
    if (!next) return syncUndo();
    hh.undo.push(hh.base);
    hh.base = next;
    applySnap(next);
  };
  /** A change the player asked for (Insert, Replace, Add to Notes): exactly one Undo step. False when it would pass the cap. */
  const change = (next: string, s: number, e: number) => {
    if (next.length > STORY_CAP.text) {
      say(STORY.full);
      return false;
    }
    commit();
    const hh = H();
    hh.redo.length = 0;
    hh.undo.push(hh.base);
    if (hh.undo.length > UNDO_CAP) hh.undo.shift();
    unmark();
    ta.value = next;
    try {
      ta.setSelectionRange(s, e);
    } catch {
      /* detached */
    }
    hh.base = snap();
    grow();
    edited();
    syncUndo();
    return true;
  };

  // ---------- page size ----------
  const grow = () => {
    const sc = app.root.scrollTop;
    ta.style.height = 'auto';
    ta.style.height = `${ta.scrollHeight + 2}px`;
    app.root.scrollTop = sc;
  };

  // ---------- saving ----------
  let carried: Mirror | undefined, writing: string | undefined;
  const live = (force = false, moved = carried) => {
    if (!cur || !session?.active) return;
    const now = Date.now();
    if (!force && now - lastLive < 300) {
      if (!liveTimer) liveTimer = window.setTimeout(() => ((liveTimer = 0), live(true)), 300 - (now - lastLive));
      return;
    }
    clearTimeout(liveTimer); liveTimer = 0;
    lastLive = now;
    const draft = { story: storyId, chapter: cur.id, text: ta.value, bases: [...cur.bases],
      t: now, parent: writing, work: cur.work };
    const off = !ss.setLive(draft, cur.pending, moved, session);
    carried = off ? moved : undefined;
    if (off !== mirrorOff) {
      mirrorOff = off;
      if (alive) syncState();
    }
  };
  const edited = () => {
    if (cur?.kind === 'page') cur.work ??= rid();
    dirty = true;
    live();
    clearTimeout(saveTimer);
    saveTimer = window.setTimeout(() => void save(), 600);
  };
  const follow = (c: Open, row: Chapter, pending = false, retry = false) => {
    const old = c.id, prior = cur === c ? ss.live(old) : null;
    const moved = prior && prior.bases.join() === c.bases.slice(-64).join() ? prior : undefined;
    c.bases = pending && old === row.id ? [...new Set([...c.bases, row.rev])].slice(-64) : [row.rev];
    c.pending = pending ? row : undefined;
    c.text = row.text;
    if (!pending && (!dirty || cur !== c)) c.work = undefined;
    c.id = row.id;
    c.kind = row.kind;
    failed.delete(old);
    // words typed while it was saving move to the copy's mirror before the old one goes
    if (cur === c && (ta.value !== row.text || moved || pending && retry)) live(true, moved);
    c.title = row.title;
    if (cur === c && alive) pageControls(ta, frame, start, c, closeStart);
    if (old === row.id) return;
    const hh = hist.get(old);
    if (hh) hist.set(row.id, hh), hist.delete(old);
    if (cur !== c && page !== c) return;
    panel.invalidate();
    if (cur === c && tab === 'notes') { clearSelection(); page = c; }
    pageId = row.id;
    if (cur === c) tab = c.kind;
    if (!alive) return;
    syncSeg();
    pic = showPic();
    void loadCards();
    say(STORY.copied, 0);
    void refreshStory();
  };
  const followPending = () => {
    if (session && !session.active) { if (alive) cant(); return; }
    for (const open of new Set([cur, page])) if (open?.pending) {
      const row = ss.destination(open.pending), target = row ?? ss.pendingCopy(open.pending);
      if (target && (row || target !== open.pending)) follow(open, target, !row);
    }
    if (alive && cur && pageId && panel.bound !== ss.cardRevision) void loadCards();
  };
  offs.push(ss.onChange(() => { changes++; followPending(); }), ss.onCardMove(followPending));
  const save = (recover?: Mirror): Promise<void> => {
    clearTimeout(saveTimer); saveTimer = 0;
    if (saving) {
      if (dirty) again = true;
      return saving;
    }
    if (!cur || !dirty) return Promise.resolve();
    const c = cur, text = ta.value, work = c.work;
    dirty = false;
    saving = queue(async () => {
      followPending();
      const page = { id: c.id, story: storyId, kind: c.kind, title: c.title, text };
      const slot = recover ?? ss.live(c.id);
      writing = slot ? draftRev(slot) : undefined;
      const opts = { recover, moved: carried, from: c.pending, work };
      const res = await ss.saveChapter(page, c.bases, opts, session).catch(() => null);
      writing = undefined;
      if (alive && res?.header) showStory(res.header);
      if (!res) {
        failed.add(c.id);
        if (cur === c) dirty = true;
      } else follow(c, res.chapter, res.stored === 'failed', !recover);
      if (alive) syncState();
    }).finally(() => {
      saving = null;
      if (again) {
        again = false;
        void save();
      }
    });
    return saving;
  };
  const { pinLive, flushAll, queue, written, settle } = storySaving(commit, live, () => saving, () => dirty,
    () => !!liveTimer, save);

  // ---------- story, chapters ----------
  const syncSeg = () => segBtns.forEach((b, i) => b.setAttribute('aria-checked', String((i === 0 ? 'page' : 'notes') === tab)));
  const showStory = (s: Story) => {
    if (!titleDirty && (!story || titleIn.value === story.title) && titleIn.value !== s.title) titleIn.value = s.title;
    story = s;
    notesId = s.notes;
  };
  let refreshTurn = 0, changes = 0;
  const refreshStory = async () => {
    const turn = picks, read = ++refreshTurn;
    const s = await ss.story(storyId);
    if (!alive || turn !== picks || read !== refreshTurn || !session?.active) return;
    followPending();
    if (!s) return;
    showStory(s);
    if (tab === 'notes' && !s.chapters.includes(pageId)) retarget(s.chapters[0] ?? '');
    const at = pageId;
    const pc = at ? await ss.chapter(at, storyId, s) : null;
    if (!alive || turn !== picks || read !== refreshTurn || !session.active || at !== pageId ||
      story !== s || pc === undefined) return;
    if (tab === 'notes' && !page && pc) page = { ...pc, bases: [pc.rev], pending: pc };
    showChapter(s, pc);
  };
  const showChapter = (s: Story, pc: Pick<Chapter, 'title'> | null) => {
    if (pc && page && page.id === pageId) {
      page.title = pc.title;
      if (cur === page) pageControls(ta, frame, start, page, closeStart);
    }
    labelChapter(s, pc);
  };
  const labelChapter = (s: Pick<Story, 'chapters'>, pc: Pick<Chapter, 'title'> | null) => {
    const idx = s.chapters.indexOf(pageId);
    chLabel.replaceChildren(pc ? breakable(pc.title) : '');
    chBtn.setAttribute('aria-label', pc ? `Chapter: ${pc.title}${idx >= 0 ? `, ${idx + 1} of ${s.chapters.length}` : ''}. Open the chapter list.` : 'Open the chapter list');
  };
  const saveStoryFresh = (patch: { title?: string; chapters?: string[] }, base?: Story) => queue(async () => {
    if (!session?.active) return;
    const res = await ss.saveStory({ id: storyId, ...patch }, session, base).catch(() => null);
    if (res) failed.delete(storyId);
    else failed.add(storyId);
    followPending();
    syncState();
    await refreshStory();
  });
  let titleTimer = 0, titleDirty = false;
  const saveTitle = () => {
    clearTimeout(titleTimer);
    if (!titleDirty) return;
    titleDirty = false;
    void saveStoryFresh({ title: titleIn.value });
  };
  on(titleIn, 'input', () => {
    titleDirty = true;
    clearTimeout(titleTimer);
    titleTimer = window.setTimeout(saveTitle, 600);
  });
  on(titleIn, 'blur', saveTitle);
  on(titleIn, 'keydown', (e) => {
    if ((e as KeyboardEvent).key === 'Enter') titleIn.blur();
  });

  const load = async (id: string, n: number, picking = false, added?: Chapter) => {
    let c: Chapter | null | undefined, header: Story | null, ideas: Awaited<ReturnType<typeof readCards>> | undefined;
    const returning = !picking && id === pageId;
    let snapshot = cur ? null : story;
    let draft: ReturnType<typeof ss.pendingAddition>;
    let candidate: string | undefined;
    const switched = () => {
      if (!cur || !session?.active) return cant(), false;
      return say(CANT_OPEN.switched), syncSeg(), false;
    };
    let background: Chapter | null | undefined;
    for (;;) {
      if (cur && (dirty || saving)) await flushAll();
      if (!alive || n !== picks) return false;
      draft = added && ss.pendingAddition(added);
      if (draft) {
        if (!session?.active || dirty || saving) return switched();
        header = draft.header;
        c = draft.page;
        ideas = undefined;
        break;
      }
      const before = changes, notes = id === notesId;
      header = snapshot ?? await (notes ? ss.storyWithNotes(storyId, id) : ss.story(storyId));
      snapshot = null;
      if (!alive || n !== picks) return false;
      if (!header || header.removed || !session?.active) return switched();
      const current = page?.pending ? ss.address(page.pending).id : pageId;
      const wanted = candidate ?? (notes || returning ? current : id);
      const key = header.chapters.includes(wanted) ? wanted : header.chapters[0] ?? '';
      if (!notes) id = key;
      const cards = picking || key !== pageId || panel.bound !== ss.cardRevision ? readCards(key) : undefined;
      [ideas, c] = await Promise.all([cards, id ? ss.chapter(id, storyId, header) : null]);
      if (!alive || n !== picks) return false;
      if (!session.active) return switched();
      const stale = () => before !== changes || (ideas ? panel.stale(ideas) : panel.bound !== ss.cardRevision);
      if (stale()) continue;
      if (ideas?.ownerFailed) return switched();
      const needPage = notes && !!c && page?.id !== key;
      background = needPage && key ? await ss.chapter(key, storyId, header) : null;
      if (!alive || n !== picks) return false;
      if (stale()) continue;
      if (!session.active || c === undefined || c && c.kind !== (notes ? 'notes' : 'page')) return switched();
      if (needPage && (background === undefined || background?.kind === 'notes')) return switched();
      if (needPage && !background || !c && (!cur || returning || id === pageId || candidate)) {
        const next = await first(c ? key : id, header.chapters);
        if (!alive || n !== picks) return false;
        if (!next || !session.active) return switched();
        candidate = next.id;
        if (!c) { id = candidate; added = next.page; }
        continue;
      }
      if (!c) return syncSeg(), false;
      if (!cur || !(dirty || saving)) break;
      await flushAll();
      if ((failed.size || !ss.writingSaved) && dirty && !saving && (live(true), mirrorOff)) return syncSeg(), false;
      if ((failed.size || !ss.writingSaved) && dirty && !saving) (dirty = false), clearTimeout(saveTimer);
    }
    shown = n;
    syncAsk();
    if (note.textContent === CANT_OPEN.switched) say('', 0);
    if (c.kind === 'page' && (pageId !== c.id || page?.text !== c.text)) clearSelection();
    if (ideas) { pageId = ideas.id; takeCards(ideas); }
    carried = undefined;
    // every tab's mirror of this chapter, and no clock compared: a mirror built on the stored version comes back into
    // the editor, any other mirror that reads differently is kept as its own chapter
    const { recover, keep } = ss.recover(c, header);
    const text = recover?.slot.text ?? c.text, bases = recover?.bases ?? [c.rev];
    const work = recover?.slot.work ?? (c.kind === 'page' ? ss.cardOwner(c.id, c).key.split(':')[2] : undefined);
    cur = { id: c.id, kind: c.kind, title: c.title, bases, pending: c, text, work };
    if (c.kind === 'page') { page = cur; pageId = c.id; }
    else if (background) {
      clearSelection();
      page = { ...background, bases: [background.rev], pending: background };
    }
    showStory(header);
    if (page) showChapter(header, page);
    pageIn(!draft);
    tab = c.kind;
    unmark();
    ta.value = text;
    pageControls(ta, frame, start, c, closeStart);
    if (draft) panel.openDraft();
    pic = showPic(draft?.header);
    const hh = hist.get(c.id);
    if (hh) hh.base = refreshSnap(hh.base, { text, s: text.length, e: text.length });
    syncSeg();
    grow();
    syncUndo();
    let copied = false;
    for (const { slot: k, bases } of keep) {
      const res = await queue(() => ss.saveChapter({ ...c, text: k.text }, bases, { copy: k }, session))
        .catch(() => null);
      if (!res) failed.add(k.key);
      if (res?.stored !== 'copied') continue;
      failed.delete(k.key);
      copied = true;
    }
    if (recover && n === picks && alive) {
      dirty = true;
      say(STORY.recovered);
      await save(recover.slot);
    }
    const stored = draft ? undefined : await ss.onDisk(c.id);
    if (stored) ss.settleLives(stored, header);
    if (copied && alive && n === picks && session.active) {
      say(STORY.copied, 0);
      void refreshStory();
    }
    if (alive) syncState();
    return alive && n === picks && session.active;
  };
  /** Brings `to` into the editor: true once the editor holds it, false when a newer tap took over first, also while the
   * chapter was still settling in. `tab` changes only in load, so it always names what the editor holds and nothing reads
   * or edits a chapter that isn't on screen. */
  const switchTab = async (to: 'page' | 'notes') => {
    if (to === tab && cur && shown === picks) {
      syncSeg();
      return true;
    }
    const n = pick();
    await flushAll();
    if (!session) await storyRead;
    if (!alive || n !== picks || !session) return false;
    const loaded = await load(to === 'notes' ? notesId : pageId, n);
    if (!loaded && n === picks) shown = n, syncAsk();
    return loaded && n === picks;
  };
  const clearSelection = () => { caret = null; sel = null; syncModes(); };
  const retarget = (id: string) => {
    page = undefined;
    pageId = id;
    clearSelection();
    panel.invalidate();
    void loadCards();
  };
  const openPage = async (id: string, added?: Chapter) => {
    const n = pick();
    await flushAll();
    if (!alive || n !== picks) return false;
    // the page's cards are read aside, and the page and its cards are taken only as its chapter reaches the editor with no
    // newer tap first, so an overtaken open leaves the selection and the cards as they were
    const loaded = await load(id, n, true, added);
    if (!alive || n !== picks) return false;
    if (!loaded) { shown = n; syncAsk(); return false; }
    if (!added || !ss.pendingAddition(added)) await refreshStory();
    return alive && n === picks && session?.active;
  };

  // ---------- chapter sheet ----------
  let sheet: HTMLElement | null = null;
  let refreshChapters: (() => Promise<boolean>) | undefined;
  let sheetDone: (() => void) | null = null;
  /** where focus goes back to once the sheet closes */
  let sheetFrom: HTMLElement = chBtn;
  const closeSheet = () => {
    if (!sheet) return;
    sheet.remove();
    sheet = null;
    refreshChapters = undefined;
    sheetDone?.();
    sheetDone = null;
    const back = sheetFrom;
    sheetFrom = chBtn;
    if (back.isConnected) back.focus({ preventScroll: true });
  };
  const showSheet = (wrap: HTMLElement, body: HTMLElement) => {
    wrap.addEventListener('click', (e) => {
      if (e.target === wrap) closeSheet();
    });
    wrap.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') (e.stopPropagation(), closeSheet());
    });
    app.sheetLayer.append(wrap);
    sheetDone = app.sheet(closeSheet);
    if (!app.reduced()) animate(body, [{ opacity: 0, transform: 'translateY(16px)' }, { opacity: 1, transform: 'none' }], { duration: 280, easing: 'cubic-bezier(.16,1,.3,1)' });
  };
  const openChapters = async () => {
    await settle();
    await refreshStory();
    if (!story || !alive) return;
    closeSheet();
    const list = h('ol', { class: 'st-chlist' });
    const body = h('div', { class: 'dq-panel dq-sheet-p st-chsheet', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'st-ch-h' });
    const wrap = h('div', { class: 'dq-sheet st-sheet' }, body);
    sheet = wrap;
    let renderTurn = 0;
    const render = async (report = true): Promise<boolean> => {
      const turn = ++renderTurn;
      const result = await outcome(ss, async (failed) => {
        const s = await ss.story(storyId);
        followPending();
        if (!s) return null;
        const results = await Promise.all(s.chapters.map((id) => ss.chapter(id, storyId, s)));
        if (results.some((c) => !c) && failed()) return null;
        return { s, chs: results.filter((c): c is Chapter => !!c) };
      });
      if (!alive || sheet !== wrap || turn !== renderTurn) return false;
      if (result === 'unread') {
        if (report) list.replaceChildren(h('li', {}, cantOpen('chapters', () => render(false))));
        return false;
      }
      if (!result) return false;
      const { s, chs } = result;
      showStory(s);
      const selected = chs.find(c => c.id === pageId);
      if (selected) showChapter(s, selected);
      const only = chs.length <= 1;
      list.replaceChildren(
        ...chs.map((c, i) => {
          const isCur = c.id === pageId;
          const tbtn = h(
            'button',
            { type: 'button', class: 'st-chrow-b', 'aria-current': isCur ? 'true' : null, onclick: async () => (closeSheet(), await openPage(c.id)) },
            h('span', { class: 'st-chrow-n', text: String(i + 1).padStart(2, '0') }),
            h('span', { class: 'st-chrow-t' }, breakable(c.title)),
          );
          const rename = () => {
            const inp = h('input', { class: 'dq-input st-rename', type: 'text', maxlength: 80, 'aria-label': `New name for ${c.title}`, autocomplete: 'off', autocapitalize: 'sentences', enterkeyhint: 'done' });
            inp.value = c.title;
            editChapterName(inp, async (title) => {
              if (title !== c.title) await renameChapter(c, title);
            }, async () => {
              if (await render()) list.querySelectorAll<HTMLElement>('.st-chrow-b')[i]?.focus();
            }, () => visit.toast('Couldn’t save that name. Check the chapter and try again.'));
            tbtn.replaceWith(inp);
            inp.focus();
            inp.select();
          };
          const ib = (ic: string, label: string, tip: string, fn: () => void, disabled = false) => h('button', { type: 'button', class: 'dq-icbtn st-chrow-i', 'data-act': ic, 'aria-label': label, title: tip, html: icon(ic), disabled, onclick: fn });
          return h(
            'li',
            { class: `st-chrow ${isCur ? 'is-cur' : ''}` },
            tbtn,
            h(
              'span',
              { class: 'st-chrow-acts' },
              ib('pencil', `Rename ${c.title}`, 'Rename', rename),
              ib('up', `Move ${c.title} up`, 'Move up', () => void move(c.id, -1), i === 0),
              ib('down', `Move ${c.title} down`, 'Move down', () => void move(c.id, 1), i === chs.length - 1),
              ib('trash', `Remove ${c.title}`, 'Remove', () => void removeCh(c.id, c), only),
            ),
          );
        }),
      );
      return true;
    };
    const move = async (id: string, d: number) => {
      const s = await ss.story(storyId, true);
      if (!alive || sheet !== wrap || !session?.active) return;
      const i = s?.chapters.indexOf(id) ?? -1;
      if (!s || i < 0) return render();
      const order = [...s.chapters];
      const j = i + d;
      if (j < 0 || j >= order.length) return;
      [order[i], order[j]] = [order[j], order[i]];
      await saveStoryFresh({ chapters: order }, s);
      await render();
      const target = list.querySelectorAll<HTMLElement>('.st-chrow')[j]?.querySelector<HTMLButtonElement>(d < 0 ? '[data-act="up"]' : '[data-act="down"]');
      (target && !target.disabled ? target : list.querySelectorAll<HTMLElement>('.st-chrow-b')[j])?.focus();
    };
    refreshChapters = render;
    const removeCh = async (id: string, row: Chapter) => {
      if (id === pageId) await flushAll();
      const header = await ss.story(storyId);
      if (!alive || sheet !== wrap || !session?.active) return;
      if (!header || header.removed || !header.chapters.includes(ss.address(row).id)) return render();
      const removed = await ss.removeChapter(storyId, id, row).catch(() => false as const);
      if (!session.active) return;
      if (removed && page?.id === pageId && removed.chapters.includes(pageId)) labelChapter(removed, page);
      if (!alive) return;
      if (!removed) { if (removed === false) visit.toast(STORY_ACTION.removeFailed); return refreshChapters?.(); }
      const { index, chapters, id: gone, action } = removed;
      let restoring = false;
      const undo = async () => {
        if (restoring || !alive || !session?.active) return;
        restoring = true;
        const restored = await ss.putBackChapter(storyId, action).catch(() => false);
        restoring = !!restored;
        if (!alive || !session.active) return;
        if (!restored) {
          void refreshChapters?.();
          return visit.toast(STORY_ACTION.undoFailed, { label: 'Undo', run: undo });
        }
        void refreshStory();
        void refreshChapters?.();
      };
      visit.toast('Chapter removed.', { label: 'Undo', run: undo });
      const next = chapters[Math.max(0, index - 1)];
      if (gone === pageId && tab === 'page' && shown === picks) await openPage(next);
      else {
        if (gone === pageId && tab === 'notes') retarget(next);
        void refreshStory();
      }
      if (!restoring && alive && session.active) void refreshChapters?.();
    };
    const addNew = async () => {
      await flushAll();
      if (!alive || sheet !== wrap) return;
      if (!session?.active) { closeSheet(); return visit.toast(STORY.gone); }
      let c: Chapter;
      try {
        c = await ss.addChapter(storyId);
      } catch {
        if (alive && sheet === wrap) {
          closeSheet();
          visit.toast(session.active ? 'Couldn’t add a chapter. Check the story and try again.' : STORY.gone);
        }
        return;
      }
      if (!alive || sheet !== wrap || !session.active) return;
      closeSheet();
      if (await openPage(c.id, c) && !sheet) ta.focus({ preventScroll: true });
    };
    body.append(
      h('div', { class: 'dq-sheet-top' }, h('h2', { class: 'dq-sheet-h', id: 'st-ch-h', text: 'Chapters' }), h('button', { type: 'button', class: 'dq-icbtn dq-sheet-x', 'aria-label': 'Close the chapter list', html: icon('close'), onclick: closeSheet })),
      list,
      h('div', { class: 'dq-actions st-sheet-acts' }, btn('New chapter', () => void addNew(), { kind: 'quiet', ic: 'plus' })),
    );
    await render();
    // the player may have left while the list loaded (Back, the Safe Zone), or opened it again: the sheet layer outlives
    // this screen, so a late sheet would open over the next one, and its Back entry would land on the next screen too
    if (!alive || sheet !== wrap) return;
    showSheet(wrap, body);
    list.querySelector<HTMLElement>('[aria-current="true"]')?.focus({ preventScroll: true });
  };

  // ---------- a drawing above the page ----------
  const { showPic, openDrawings, update: updatePictures } = storyPictures({
    app, ss, storyId, current: () => cur, alive: () => alive, closeSheet, flushAll, syncState, written, queue,
    picThumb, picIc, picT, picBtn, isOpen: (wrap) => sheet === wrap, active: () => !!session?.active,
    openSheet: (wrap, body) => { sheet = wrap; sheetFrom = picBtn; showSheet(wrap, body); },
  });
  // the open page's drawing and the picker follow the Art room: a drawing removed, brought back with its Undo or renamed
  offs.push(artStore(app.store.key).onChange(updatePictures), ss.onChange(updatePictures), ss.onChange(syncState));
  const renameChapter = async (shown: Chapter, title: string) => {
    await queue(async () => {
      const s = await ss.story(storyId);
      const target = ss.address(shown);
      const row = s && !s.removed && s.chapters.includes(target.id) && await ss.chapter(target.id, storyId, s);
      if (!session?.active || !row || row.kind !== 'page' || row.title !== shown.title ||
        ss.address(shown).id !== row.id || target !== shown && target.rev !== row.rev)
        throw new Error('The chapter changed while renaming.');
      const result = await ss.saveChapter({ ...row, title }, [row.rev], { titleBase: row.title, from: row }, session);
      if (result.id !== row.id) {
        if (alive) say(STORY.copied, 0);
        return;
      }
      if (page?.id === row.id && page.text === row.text && page.bases.includes(row.rev)) {
        page.bases = [result.rev];
        page.pending = result.stored === 'failed' ? result.chapter : undefined;
        page.title = result.chapter.title;
      }
    });
    if (alive) await refreshStory();
  };

  // ---------- more menu ----------
  let prepared: ReturnType<typeof storyText> | null = null;
  const storyText = async () => {
    await settle();
    const result = await outcome(ss, async (failed) => {
      const s = await ss.story(storyId);
      followPending();
      if (!s) return null;
      const results = await Promise.all(s.chapters.map((id) => ss.chapter(id, storyId, s)));
      if (results.some((c) => !c) && failed()) return null;
      const chs = results.filter((c): c is Chapter => !!c);
      // the open page always goes out as the editor holds it, saved or not
      if (!session?.active || !alive || s.removed) return null;
      showStory(s);
      const open = cur?.kind === 'page' ? cur : null;
      const shown = chs.map((c) => ({ title: c.title, text: c.id === open?.id ? ta.value : c.text }));
      if (open && !chs.some((c) => c.id === open.id)) shown.push({ title: open.title, text: ta.value });
      if (cur?.kind === 'notes') return { shown, notes: ta.value };
      const notes = await ss.chapter(s.notes, storyId, s);
      if (!notes && failed()) return null;
      return { shown, notes: notes?.text ?? '' };
    });
    if (!result || result === 'unread' || !session?.active || !alive) return null;
    const { shown } = result;
    // then Notes, as it is now: the open editor, else what this copy holds unsaved, else what is stored
    const notes = result.notes;
    const title = shownTitle(titleIn.value);
    const slug = title.normalize('NFKD').replace(/[^\w\s-]/g, '').trim().toLowerCase()
      .replace(/[\s_-]+/g, '-').slice(0, 60) || 'story';
    // headings mark the title, each chapter and Notes, so Bring in a story reads it back exactly
    return { title, text: storyToText({ title, chapters: shown, notes }), name: `${slug}.txt` };
  };
  let menuDone: (() => void) | null = null;
  const closeMenu = (focus = false) => {
    menuDone?.();
    menuDone = null;
    menu.classList.add('is-hidden');
    moreBtn.setAttribute('aria-expanded', 'false');
    if (focus) moreBtn.focus();
  };
  const item = (ic: string, label: string, fn: () => void) => h('button', { type: 'button', role: 'menuitem', class: 'st-menu-i', onclick: () => (closeMenu(), fn()) }, h('span', { class: 'st-menu-ic', html: icon(ic) }), h('span', { text: label }));
  const nav = navigator as Omit<Navigator, 'share'> & { share?: (d: ShareData) => Promise<void> };
  menu.append(
    item('book', STORY_READ.open, () => void openRead()),
    item('export', 'Download story', () => void download()),
    ...(typeof nav.share === 'function' ? [item('share', 'Share', () => void share())] : []),
    item('trash', 'Remove story', () => void removeStory()),
  );
  on(moreBtn, 'click', () => {
    const open = menu.classList.contains('is-hidden');
    if (!open) return closeMenu();
    prepared = storyText();
    menu.classList.remove('is-hidden');
    moreBtn.setAttribute('aria-expanded', 'true');
    menuDone = app.sheet(() => closeMenu(true));
    menu.querySelector<HTMLElement>('.st-menu-i')?.focus();
  });
  on(document, 'pointerdown', (e) => {
    if (!menu.classList.contains('is-hidden') && !moreWrap.contains(e.target as Node)) closeMenu();
  });
  on(menu, 'keydown', (e) => {
    const k = (e as KeyboardEvent).key;
    const items = [...menu.querySelectorAll<HTMLElement>('.st-menu-i')];
    const i = items.indexOf(document.activeElement as HTMLElement);
    if (k === 'Escape') (e.stopPropagation(), closeMenu(true));
    else if (k === 'ArrowDown') (e.preventDefault(), items[(i + 1) % items.length]?.focus());
    else if (k === 'ArrowUp') (e.preventDefault(), items[(i - 1 + items.length) % items.length]?.focus());
  });
  const openRead = async () => {
    await (prepared ?? settle());
    if (!alive) return;
    app.go({ name: 'read', id: storyId, ch: pageId || undefined });
  };
  const download = async (retry = false): Promise<boolean> => {
    const data = await (retry ? storyText() : (prepared ?? storyText()));
    if (!alive) return false;
    if (!data) {
      if (!retry) readError.replaceChildren(cantOpen('storyText', () => download(true)));
      return false;
    }
    readError.replaceChildren();
    const { text, name } = data;
    const r2 = await shareOrSave(text, name, 'text/plain');
    if (r2 === 'saved') say('Story saved to your downloads.');
    else if (r2 === 'shared') say('Story ready. Pick Save to Files to keep it.');
    return true;
  };
  const share = async (retry = false): Promise<boolean> => {
    const data = await (retry ? storyText() : (prepared ?? storyText()));
    if (!alive) return false;
    if (!data) {
      if (!retry) readError.replaceChildren(cantOpen('storyText', () => share(true)));
      return false;
    }
    readError.replaceChildren();
    try {
      await nav.share?.({ title: data.title, text: data.text });
    } catch {
      /* the player closed the share sheet */
    }
    return true;
  };
  const removeStory = async () => {
    await flushAll();
    await ss.remove(storyId);
    visit.back({ text: 'Story removed.', action: { label: 'Undo', run: () => void ss.putBack(storyId) } });
  };

  // ---------- selection ----------
  const syncModes = () => {
    if (mode === 'polish' && !sel) mode = 'continue';
    modeBtns.forEach((b, i) => {
      const m = MODES[i];
      b.setAttribute('aria-pressed', String(m === mode));
      if (m === 'polish') {
        b.disabled = !sel;
        b.classList.toggle('is-locked', !sel);
      }
    });
  };
  const setMode = (m: CardMode) => {
    if (m === 'polish' && !sel) return;
    mode = m;
    syncModes();
  };
  const track = () => {
    if (tab !== 'page' || !cur) return;
    const s = ta.selectionStart, e = ta.selectionEnd;
    caret = e;
    if (e > s) {
      const had = !!sel;
      sel = { start: s, end: e, text: ta.value.slice(s, e) };
      if (!had) syncModes();
    }
  };
  for (const ev of ['select', 'keyup', 'pointerup', 'mouseup', 'touchend', 'focus']) on(ta, ev, track);
  on(document, 'selectionchange', () => {
    if (document.activeElement === ta) track();
  });

  // ---------- typing ----------
  on(ta, 'input', () => ((typed = true), unmark()));
  on(ta, 'input', (e) => {
    if (!cur) return;
    const ie = e as InputEvent;
    const hh = H();
    hh.redo.length = 0;
    const t = ie.inputType ?? '';
    if ((t === 'insertText' && ie.data && /[\s.,!?;:]/.test(ie.data)) || t === 'insertLineBreak' || t === 'insertParagraph' || t === 'insertFromPaste' || t === 'insertFromDrop') commit();
    else {
      clearTimeout(idle);
      idle = window.setTimeout(commit, 800);
    }
    if (tab === 'page') caret = ta.selectionEnd;
    grow();
    edited();
    syncUndo();
    if (atCap()) fullLine();
    else fullToast = false;
    syncState();
  });
  /** The page reached the cap: the calm line up top, and once per reach where the player is typing. */
  let fullToast = false;
  const fullLine = () => {
    say(STORY.full);
    if (!fullToast) {
      fullToast = true;
      visit.toast(STORY.full);
    }
  };
  /** Room left for an insertion that replaces the current selection. */
  const room = () => STORY_CAP.text - (ta.value.length - (ta.selectionEnd - ta.selectionStart));
  on(ta, 'paste', (e) => {
    const t = (e as ClipboardEvent).clipboardData?.getData('text/plain') ?? '';
    if (t.length > room()) fullLine();
  });
  on(ta, 'keydown', (e) => {
    const k = e as KeyboardEvent;
    if (!(k.ctrlKey || k.metaKey) || k.altKey) return;
    const key = k.key.toLowerCase();
    if (key === 'z') {
      k.preventDefault();
      if (k.shiftKey) redo();
      else undo();
    } else if (key === 'y' && k.ctrlKey) {
      k.preventDefault();
      redo();
    }
  });
  on(ta, 'beforeinput', (e) => {
    const ie = e as InputEvent;
    const t = ie.inputType;
    if (t === 'historyUndo') (e.preventDefault(), undo());
    else if (t === 'historyRedo') (e.preventDefault(), redo());
    else if (t?.startsWith('insert') && (ie.data?.length ?? (t === 'insertFromPaste' || t === 'insertFromDrop' ? 0 : 1)) > room()) fullLine();
  });
  on(document, STORAGE_SAVING_CHANGE, syncState);
  const saveOnExit = () => { commit(); pinLive(); void save(); saveTitle(); };
  on(window, 'pagehide', saveOnExit);
  on(document, 'visibilitychange', () => {
    if (document.visibilityState === 'hidden') saveOnExit();
  });

  // ---------- co-writer panel ----------
  const wide = matchMedia('(min-width: 1100px)');
  let cwOpen = false;
  let cwDone: (() => void) | null = null;
  const openCw = () => {
    if (wide.matches) return modeBtns[0].focus();
    // pressed again while open: it is already one sheet, so only focus moves into it
    if (cwOpen) return cwHead.focus({ preventScroll: true });
    cwOpen = true;
    cwDone = app.sheet(closeCw);
    cw.classList.add('is-open');
    cw.setAttribute('role', 'dialog');
    cw.setAttribute('aria-modal', 'false');
    cwBtn.setAttribute('aria-expanded', 'true');
    el.classList.add('is-cw-open');
    cw.scrollTop = 0;
    cwHead.focus({ preventScroll: true });
  };
  const closeCw = () => {
    if (!cwOpen) return;
    ss.saveCards();
    cwOpen = false;
    cwDone?.();
    cwDone = null;
    cw.classList.remove('is-open');
    cw.removeAttribute('role');
    cw.removeAttribute('aria-modal');
    cwBtn.setAttribute('aria-expanded', 'false');
    el.classList.remove('is-cw-open');
    cwBtn.focus({ preventScroll: true });
  };
  on(wide, 'change', () => {
    if (wide.matches && cwOpen) {
      cwOpen = false;
      cwDone?.();
      cwDone = null;
      cw.classList.remove('is-open');
      el.classList.remove('is-cw-open');
    }
  });
  on(steerIn, 'keydown', (e) => {
    if ((e as KeyboardEvent).key === 'Enter') (e.preventDefault(), void ask());
  });

  const notesNow = async () => tab === 'notes' && cur ? ta.value : (await ss.notes(storyId, notesId))?.text ?? '';
  const showMsg = (text: string | null) => {
    cwMsg.textContent = text ?? '';
    cwMsg.classList.toggle('is-hidden', !text);
  };
  const ask = async () => {
    followPending();
    if (syncAsk() || !story || !cur) return;
    if (mode === 'polish' && !sel?.text.trim()) return showMsg(STORY.selectFirst);
    asking = askB.disabled = true;
    askT.textContent = 'Thinking it over…';
    showMsg(null);
    wait.classList.remove('is-hidden');
    const m = mode;
    const steer = steerIn.value.trim().slice(0, 240);
    const askPage = ss.cardOwner(pageId, page?.pending, undefined, storyId, page?.work);
    const backing = page?.pending, cached = tab === 'page' ? ta.value : page?.text ?? '';
    const history = historyFor(m, panel.cards, steers), title = titleIn.value, range = sel, at = caret;
    let res: CowriteRes;
    let usedSel: Sel | undefined;
    try {
      // only the tab that isn't open is read from storage; if that read fails, Ask works from what is on screen
      const notes = notesNow().catch(() => '');
      const key = ss.cardId(askPage);
      const row = tab === 'notes' ? await ss.chapter(key, storyId).catch(() => undefined) : null;
      const moved = backing && ss.address(backing).id !== key;
      const words = !moved && row?.kind === 'page' ? row.text : cached;
      // the remembered range, or the one place the words still appear; never a guess between two matches
      const context = contextFor(words, range, at, m);
      usedSel = context.usedSel;
      const { before, selection, after } = context;
      const req: CowriteReq = { mode: m, title, before, selection, after, notes: await notes, steer, history };
      res = await cowrite(req);
    } finally {
      asking = false;
      syncAsk();
      askT.textContent = 'Ask';
      wait.classList.add('is-hidden');
    }
    if (res.kind === 'cards') {
      const t = Date.now();
      if (steer) steers.set(t, steer);
      const batch: Card[] = res.cards.map((text) => ({ id: rid(), mode: m, text, t, ...(usedSel ? { sel: usedSel } : {}) }));
      if (!(await changeCards(askPage, { batch }, true))) return;
      if (res.care) care();
    } else if (alive) showMsg(STORY.msg[res.kind]);
  };
  const care = () => {
    if (cared) return;
    try {
      if (sessionStorage.getItem(CARE_KEY)) return;
    } catch {
      /* private mode: the page's own flag keeps it to once */
    }
    cared = true;
    write(() => {
      try {
        sessionStorage.setItem(CARE_KEY, '1');
      } catch {
        /* private mode: still show it this once */
      }
    });
    const box: HTMLElement = h(
      'div',
      { class: 'dq-panel st-care', role: 'note' },
      h('p', { class: 'dq-text st-care-t', text: STORY.care }),
      h('div', { class: 'dq-actions' }, btn('Safe Zone', () => app.go({ name: 'safe' }), { kind: 'primary', ic: 'safe' }), btn('Not now', () => box.remove(), { kind: 'quiet' })),
    );
    careBox.replaceChildren(box);
  };

  // ---------- cards ----------
  /** The page in the editor for an Insert or Replace; false when a newer tap took the editor elsewhere first */
  const pageReady = () => alive && session?.active && shown === picks && tab === 'page' && cur === page;
  const onPage = (owner: CardOwner) => pageReady() && owner.active && cur?.id === ss.cardId(owner);
  const changePage = (next: string, start: number, end: number, msg?: string) => {
    if (!change(next, start, end)) return null;
    caret = end;
    if (!msg) return next;
    const applied = H().base;
    if (cwOpen) closeCw();
    visit.toast(msg, { label: 'Undo', run: () => {
      if (pageReady() && cur && hist.get(cur.id)?.base === applied && ta.value === applied.text) undo();
    } });
    return next;
  };
  /** The new page text; null when it doesn't fit, undefined when a newer tap took the editor off the page first */
  const insertText = async (t: string, card?: CardOwner) => {
    const owner = card ?? ss.cardOwner(pageId, page?.pending, undefined, storyId, page?.work);
    if (!(await switchTab('page')) || !onPage(owner)) return undefined;
    const text = ta.value;
    const at = Math.min(caret ?? text.length, text.length);
    const piece = t.trim();
    const multi = /\n\s*\n/.test(piece);
    const b = text.slice(0, at), a = text.slice(at);
    let pre = '', post = '';
    if (b.length) pre = multi ? (b.endsWith('\n\n') ? '' : b.endsWith('\n') ? '\n' : '\n\n') : /\s$/.test(b) ? '' : ' ';
    if (a.length && !/^[\s.,;:!?)\]”’…—-]/.test(a)) post = multi ? '\n\n' : ' ';
    const end = (b + pre + piece).length;
    return changePage(b + pre + piece + post + a, end, end, card && STORY_ACTION.inserted);
  };
  const showStart = (i: number) => {
    startAt = i % starts.length;
    startT.textContent = starts[startAt];
    startBox.classList.remove('is-hidden');
    startBtn.setAttribute('aria-expanded', 'true');
    startInView();
  };
  /**
   * The line, Use this and the first line of the page all in view between the top bar and the dock, so they see where
   * the line will go. The "Need a starting point?" row above may scroll away for that; when even then not everything
   * fits, the starting point's line stays and the page shows less.
   */
  const startInView = () => {
    const box = app.root;
    const top = box.getBoundingClientRect().top + (parseFloat(getComputedStyle(box).scrollPaddingTop) || 0);
    const cs = getComputedStyle(ta);
    const line = ta.getBoundingClientRect().top + (parseFloat(cs.borderTopWidth) || 0) + (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.lineHeight) || 32);
    // whole pixels, so the line ends above the dock rather than a fraction under it
    const dy = Math.min(Math.ceil(line - pageEnd()), Math.floor(startBox.getBoundingClientRect().top - top));
    if (dy > 0) box.scrollBy({ top: dy });
  };
  const closeStart = () => {
    startBox.classList.add('is-hidden');
    startBtn.setAttribute('aria-expanded', 'false');
  };
  const useStart = async () => {
    if ((await insertText(starts[startAt])) == null) return;
    closeStart();
    // the next time they ask, a line they haven't seen yet
    startAt = (startAt + 1) % starts.length;
    ta.focus();
  };
  const replaceSel = async (s: Sel | undefined, t: string, owner: CardOwner) => {
    if (!(await switchTab('page')) || !onPage(owner)) return undefined;
    const text = ta.value;
    const piece = t.trim();
    // only the exact range it was asked about; if those words changed, never search for them elsewhere
    if (s && s.text && text.slice(s.start, s.end) === s.text) {
      // the spaces or line breaks the selection started or ended with stay, so it never glues onto the next word
      const put = `${s.text.slice(0, s.text.length - s.text.trimStart().length)}${piece}${s.text.slice(s.text.trimEnd().length)}`;
      const at = s.start;
      const end = at + put.length;
      const next = text.slice(0, at) + put + text.slice(at + s.text.length);
      if (changePage(next, at, end, STORY_ACTION.replaced) === null) return STORY.full;
      sel = { start: at, end, text: put };
      return;
    }
    const pre = text.length ? (text.endsWith('\n\n') ? '' : text.endsWith('\n') ? '\n' : '\n\n') : '';
    const next = text + pre + piece;
    if (changePage(next, next.length, next.length, STORY.moved) === null) return STORY.full;
    say(STORY.moved);
    return STORY.moved;
  };
  /** A Notes change made from the Page: mirrored first, as typing is, then written; the mirror goes once it is stored. */
  const writeNotes = async (n: Chapter, text: string) => {
    const bases = [...new Set([...(ss.live(n.id)?.bases ?? []), n.rev])];
    const draft = { story: storyId, chapter: n.id, text, bases, t: Date.now() };
    const mirrored = ss.setLive(draft, n, undefined, session);
    const recover = mirrored ? ss.live(n.id) ?? undefined : undefined;
    const opts = { recover, mirrorBases: bases, from: n };
    const res = await queue(() => ss.saveChapter({ ...n, text }, [n.rev], opts, session)).catch(() => null);
    if (res) failed.delete(n.id); else failed.add(n.id);
    if (res?.stored === 'failed' && mirrored)
      ss.setLive({ ...draft, bases: [...bases, res.rev], t: Date.now() }, res.chapter, undefined, session);
    syncState();
    return res;
  };
  /** Adds a line to Notes as one Undo step there, with a toast whose Undo takes back exactly that addition. */
  const appendNotes = async (line: string): Promise<'ok' | 'full' | 'fail'> => {
    const join = (t: string) => (t ? `${t}${t.endsWith('\n') ? '' : '\n'}${line}` : line);
    let prev: string;
    let next: string;
    if (tab === 'notes' && cur) {
      prev = ta.value;
      next = join(prev);
      if (!change(next, next.length, next.length)) return 'full';
    } else {
      const n = await ss.notes(storyId, notesId);
      if (!n) return 'fail';
      prev = n.text;
      next = join(prev);
      if (next.length > STORY_CAP.text) return 'full';
      const res = await writeNotes(n, next);
      if (!res || res.stored === 'failed') {
        syncState();
        return 'fail';
      }
      if (res.stored !== 'wrote') return 'ok';
      let hh = hist.get(n.id);
      if (!hh) hist.set(n.id, (hh = { undo: [], redo: [], base: { text: prev, s: prev.length, e: prev.length } }));
      hh.undo.push({ text: prev, s: prev.length, e: prev.length });
      if (hh.undo.length > UNDO_CAP) hh.undo.shift();
      hh.redo.length = 0;
      hh.base = { text: next, s: next.length, e: next.length };
    }
    const at = prev.length;
    const added = next.slice(at);
    visit.toast(STORY.addedNotes, { label: 'Undo', run: () => void takeBackNotes(at, added, next) });
    return 'ok';
  };
  const takeBackNotes = async (at: number, added: string, next: string) => {
    if (tab === 'notes' && cur && cur.id === notesId) {
      if (ta.value === next) return undo();
      if (ta.value.slice(at, at + added.length) === added) change(ta.value.slice(0, at) + ta.value.slice(at + added.length), at, at);
      return;
    }
    const n = await ss.notes(storyId, notesId);
    if (!n || n.text.slice(at, at + added.length) !== added) return;
    const text = n.text.slice(0, at) + n.text.slice(at + added.length);
    const res = await writeNotes(n, text);
    if (!res || res.stored === 'failed') {
      syncState();
      return;
    }
    const hh = hist.get(n.id);
    if (!hh || res.stored !== 'wrote') return;
    const top = hh.undo[hh.undo.length - 1];
    if (hh.base.text === n.text && top?.text === text) hh.base = hh.undo.pop()!;
    else {
      hh.undo.push(hh.base);
      hh.base = { text, s: at, e: at };
    }
  };
  const panel: ReturnType<typeof storyCards> = storyCards(
    ss, storyId, cardsEl, visit.toast, () => pageId, () => alive && !!session?.active,
    () => shown === picks, syncAsk, {
      chapter: () => page?.title ?? '', insertText, replaceSel, appendNotes, reduced: () => app.reduced(),
    });
  const { readCards, takeCards, loadCards, changeCards } = panel;
  offs.push(ss.onCards(panel.changed));

  // ---------- on-screen keyboard (iPhone): keep the sheet above it (the app keeps the dock above it) ----------
  const vv = window.visualViewport;
  const kb = () => {
    if (!vv) return;
    el.style.setProperty('--st-kb', `${Math.max(0, Math.round(innerHeight - (vv.height + vv.offsetTop)))}px`);
  };
  if (vv) {
    on(vv, 'resize', kb);
    on(vv, 'scroll', kb);
  }
  on(window, 'resize', grow);

  // ---------- start ----------
  const init = async () => {
    const n = pick();
    const read = reading(ss);
    const s = await storyRead;
    if (!alive) return;
    if (!s && read.failed()) return cant();
    if (!s || s.removed) {
      return shut(h('div', { class: 'dq-panel st-empty' }, h('p', { class: 'st-empty-t', text: STORY.gone }),
        h('div', { class: 'dq-actions' },
          btn('Story Room', () => app.go({ name: 'stories' }, { replace: true }), { kind: 'primary' }))));
    }
    showStory(s);
    pageId = pageOf(visit, r.ch, s);
    session = ss.cardOwner(pageId, undefined, undefined, storyId);
    // search can open the notes; the Page tab then goes to the first chapter
    const landing = load(notesOf(visit, r.ch, s) ? notesId : pageId, n);
    const readBack = await Promise.race([pageLoaded, landing]);
    if (readBack && cur && alive) await Promise.all([refreshStory(), pic]);
    void landing.then((landed) => {
      syncState();
      syncModes();
      kb();
      // only on the chapter the result opened, as it opened: a Page or Notes tap, or typing, while it opened wins
      if (alive && session?.active && found && landed && n === picks && !typed) markFound(found);
    });
  };
  /** Marks every place the search words are on this page and brings the one they picked into view. */
  const markFound = (f: { q: string; at: number }) => {
    const text = ta.value;
    const at = spans(text, terms(f.q));
    if (!at.length) return;
    const place = at.reduce((b, x) => (Math.abs(x[0] - f.at) < Math.abs(b[0] - f.at) ? x : b));
    hl.replaceChildren(...marked(text, at, place));
    // the cursor waits at the place for when they start writing
    try {
      ta.setSelectionRange(place[0], place[1]);
    } catch {
      /* an older engine without selection on a field out of focus */
    }
    if (tab === 'page') caret = place[1];
    say(STORY_FIND.here);
    const m = hl.querySelector<HTMLElement>('.is-place');
    if (!m) return;
    const box = app.root;
    const top = box.getBoundingClientRect().top + (parseFloat(getComputedStyle(box).scrollPaddingTop) || 0);
    const room = pageEnd() - top;
    box.scrollBy({ top: m.getBoundingClientRect().top - (top + room / 3) });
  };
  syncModes();

  return {
    el,
    title: STORY.title,
    mode: 'sub',
    bubbles: [0.9, 0.45],
    foot: dock,
    ready: init(),
    keep: () => writeKept(visit, () => ({ opened: shown > 0, tab, open: cur, pageId })),
    leave: () => {
      ss.saveCards();
      saveOnExit();
      alive = false;
      closeMenu();
      if (sheet) sheet.remove();
      offs.forEach((f) => f());
    },
  };
}

// ---------------- reading ----------------

/** The story to read straight through, every chapter in order, at the text size they pick. Nothing here changes it. */
export function readScreen(app: App, route: Route): ScreenOut {
  const r = route as Extract<Route, { name: 'read' }>;
  const ss = store(app);
  let alive = true;
  const title = h('h1', { class: 'dq-h1', 'data-focus': '' });
  const sub = h('p', { class: 'dq-text dq-pagesub' });
  const sizeL = h('span', { class: 'st-read-tools-l', id: `st-size-${rid()}`, text: STORY_READ.size });
  const sizeBtns = READ_SIZES.map((v) => h('button', { type: 'button', class: `dq-seg-b st-size-b st-size-b--${v}`, 'aria-label': STORY_READ.sizes[v], 'aria-pressed': 'false', onclick: () => setSize(v, true), text: 'A' }));
  const tools = h('div', { class: 'st-read-tools' }, sizeL, h('div', { class: 'dq-seg st-size', role: 'group', 'aria-labelledby': sizeL.id }, sizeBtns));
  const body = h('div', { class: 'st-read-body' });
  const page = h('article', { class: 'dq-panel st-read', 'aria-label': 'Your story' }, h('span', { class: 'dq-hairbar', 'aria-hidden': 'true' }), body);
  const el = h(
    'div',
    { class: 'st-reader' },
    h('header', { class: 'dq-pagehead st-head' }, h('div', { class: 'st-head-row' }, title), sub),
    tools,
    page,
    h('div', { class: 'dq-actions st-read-acts' }, btn(STORY_READ.back, () => app.back(), { kind: 'quiet', ic: 'pencil' })),
  );
  const setSize = (v: ReadSize, keep = false) => {
    page.dataset.size = v;
    sizeBtns.forEach((b, i) => b.setAttribute('aria-pressed', String(READ_SIZES[i] === v)));
    if (keep) keepTextSize(app, v);
  };
  setSize(textSize(app));
  // a size chosen in another open copy
  const offs: (() => void)[] = [app.store.onChange(() => setSize(textSize(app)))];

  let unkeep = () => {};
  /**
   * The chapter they came from starts just clear of the top bar and its shade (the scroll padding in daily.css), even a
   * short last one: room after the page lets it scroll that far. Measured from the layout, so the screen's entry motion
   * can't shift it, and placed again whenever the page or the screen changes size (the fonts coming in, a turn of the
   * phone) until they scroll.
   */
  const openAt = (sec: HTMLElement) => {
    const box = app.root;
    const room = el.appendChild(h('div', { 'aria-hidden': 'true' }));
    const sizes = () => [box.clientWidth, box.clientHeight, body.offsetHeight].join();
    let put = 0;
    let placedAt = '';
    const place = () => {
      let y = 0;
      for (let n: HTMLElement | null = sec; n && n !== box; n = n.offsetParent as HTMLElement | null) y += n.offsetTop;
      const top = y - (parseFloat(getComputedStyle(box).scrollPaddingTop) || 0);
      // a page shorter than the screen still scrolls a full screen high, so give it a screen of room and trim the excess
      room.style.height = `${box.clientHeight}px`;
      room.style.height = `${Math.max(0, box.clientHeight - (box.scrollHeight - box.clientHeight - top))}px`;
      box.scrollTop = top;
      put = box.scrollTop;
      placedAt = sizes();
    };
    place();
    const keep = new ResizeObserver(place);
    // a scroll with no change of size is theirs and ends it; a screen grown past the end of the page also pulls the
    // scroll back, but that comes with a new size and is placed again
    const theirs = () => Math.abs(box.scrollTop - put) >= 1 && sizes() === placedAt && unkeep();
    keep.observe(box);
    keep.observe(body);
    box.addEventListener('scroll', theirs, { passive: true });
    unkeep = () => (keep.disconnect(), box.removeEventListener('scroll', theirs));
  };

  const init = async (report = true): Promise<boolean> => {
    let named = false;
    const result = await outcome(ss, async (failed) => {
      const s = await ss.story(r.id);
      if (!alive || !s) return null;
      if (s.removed) return { s, chs: [] };
      wholeText(title, shownTitle(s.title));
      sub.textContent = storyMeta(app, s);
      named = true;
      // what this copy holds but couldn't store yet reads as it is in the editor
      const chs = await Promise.all(s.chapters.map((id) => ss.chapter(id, s.id, s)));
      if (chs.some((c) => !c) && failed()) return null;
      return { s, chs };
    });
    if (!alive) return false;
    if (result === 'unread') {
      if (!named) wholeText(title, STORY.title);
      tools.classList.add('is-hidden');
      if (report) body.replaceChildren(cantOpen('story', () => init(false)));
      return false;
    }
    if (!result || result.s.removed) {
      wholeText(title, STORY.title);
      tools.classList.add('is-hidden');
      body.replaceChildren(h('p', { class: 'st-read-empty', text: STORY_READ.gone }));
      return true;
    }
    const { s, chs } = result;
    tools.classList.remove('is-hidden');
    const shown = chs.flatMap((c, i) =>
      c && c.text.trim()
        ? [{ i, id: c.id, sec: h('section', { class: 'st-read-ch', 'data-id': c.id }, h('h2', { class: 'st-read-ch-h', text: c.title.trim() || `Chapter ${i + 1}` }), h('div', { class: 'st-read-text', text: c.text.trimEnd() })) }]
        : [],
    );
    if (!shown.length) {
      body.replaceChildren(h('p', { class: 'st-read-empty', text: STORY_READ.empty }));
      return true;
    }
    body.replaceChildren(...shown.map((x) => x.sec));
    // the words come first; each drawing joins above its chapter once found, its room kept by its shape, and follows the
    // Art room from then on (a drawing removed, brought back with its Undo or renamed, in any tab)
    const pics = new Map<string, string>();
    let turn = 0;
    const showPics = async () => {
      const n = ++turn;
      const story = await outcome(ss, () => ss.story(r.id));
      if (!alive || n !== turn || story === 'unread') return;
      const by = story && !story.removed ? await drawingsOf(app, story) : undefined;
      if (!alive || n !== turn || by === null) return;
      for (const x of shown) {
        const m = by?.get(x.id);
        if ((pics.get(x.id) ?? '') === picOf(m)) continue;
        pics.set(x.id, picOf(m));
        x.sec.querySelector(':scope > .st-read-pic')?.remove();
        if (m) x.sec.prepend(drawingFig(app, m));
      }
    };
    offs.push(artStore(app.store.key).onChange(showPics), ss.onChange(showPics));
    void showPics();
    // an empty chapter isn't shown, so Read from one (a chapter just added) opens at the nearest chapter before it; only
    // chapter 1 opens at the top of the page, so a chapter 2 that comes first (chapter 1 has no words yet) is placed too
    const from = r.ch ? s.chapters.indexOf(r.ch) : -1;
    let at = -1;
    for (const [k, x] of shown.entries()) if (x.i <= from) at = k;
    if (at >= 0 && shown[at].i > 0) openAt(shown[at].sec);
    return true;
  };

  return {
    el,
    title: STORY.title,
    mode: 'sub',
    bubbles: [0.9, 0.45],
    // focus lands on the heading once it holds the story's title
    ready: init(),
    leave: () => {
      alive = false;
      unkeep();
      for (const off of offs) off();
    },
  };
}
