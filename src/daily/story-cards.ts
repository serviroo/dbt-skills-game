import { STORY_ACTION } from '../content/story-lines';
import type { CowriteTurn } from '../cowriter/types';
import { animate } from '../ui/anim';
import { cantOpen } from './cant-open';
import type { Visit } from './app';
import { updateCards, type CardChange, type CardOwner, type CardRead } from './story-card-list';
import { MODE_LABEL, STORY } from './storyroom';
import { STORY_CAP, type Card, type StoryStore } from './storystore';
import { breakable, btn, h } from './ui';

type Selection = { start: number; end: number; text: string };
export function contextFor(page: string, sel: Selection | null, caret: number | null, m: Card['mode']) {
  let usedSel: Selection | undefined;
  let before = '', selection = '', after = '';
  if (m === 'polish' && sel) {
    let at = page.slice(sel.start, sel.end) === sel.text ? sel.start : -1;
    if (at < 0) {
      const i = page.indexOf(sel.text);
      if (i >= 0 && page.indexOf(sel.text, i + 1) < 0) at = i;
    }
    if (at < 0) at = page.length;
    usedSel = { start: at, end: at + sel.text.length, text: sel.text };
    before = page.slice(0, at);
    selection = sel.text;
    after = page.slice(at + sel.text.length);
  } else {
    const at = Math.min(caret ?? page.length, page.length);
    before = page.slice(0, at);
    after = page.slice(at);
  }
  return { before, selection, after, usedSel };
}

export function historyFor(m: Card['mode'], cards: Card[], steers: Map<number, string>): CowriteTurn[] {
  const batches: { t: number; texts: string[] }[] = [];
  for (const c of cards) {
    if (c.mode !== m) continue;
    const b = batches.find((x) => x.t === c.t);
    if (b) b.texts.push(c.text);
    else batches.push({ t: c.t, texts: [c.text] });
  }
  const out: CowriteTurn[] = [];
  for (const b of batches.sort((a, b2) => b2.t - a.t).slice(0, 2).reverse()) {
    const s = steers.get(b.t);
    if (s) out.push({ role: 'me', text: s.slice(0, 600) });
    out.push({ role: 'cowriter', text: b.texts.join('\n\n').slice(0, 600) });
  }
  return out.slice(-4);
}

type Options = {
  owner: (card: Card) => CardOwner;
  matches: (owner: CardOwner, next: Card) => boolean;
  cardsEl: HTMLElement; cards: Card[]; unread: boolean; reduced: () => boolean;
  retry: (present: () => boolean) => Promise<boolean>;
  done: () => void;
  valid: (card: Card) => boolean; edit: (card: Card, value: string) => void; toss: (card: Card) => void;
  chapter: () => string;
  insertText: (text: string, owner: CardOwner) => Promise<string | null | undefined>;
  replaceSel: (sel: Selection | undefined, text: string, owner: CardOwner) =>
    Promise<{ next: string; moved: boolean } | null | undefined>;
  appendNotes: (line: string) => Promise<'ok' | 'full' | 'fail'>;
  afterChange: (msg: string, next: string, owner: CardOwner) => void; say: (text: string) => void;
};

const bindings = new WeakMap<HTMLElement, (card: Card, options: Options) => boolean>();
const answers = new WeakMap<HTMLElement, () => HTMLElement | undefined>();

function answer(card: HTMLElement, msg: HTMLElement, question: () => string, chapter: string,
  owner: CardOwner, appendNotes: Options['appendNotes']) {
  const open = card.querySelector<HTMLInputElement>('.st-answer input');
  if (open) return open.focus();
  const input = h('input', { class: 'dq-input', type: 'text', maxlength: 600, autocomplete: 'off',
    'aria-label': 'Your answer', autocapitalize: 'sentences', spellcheck: 'true', enterkeyhint: 'done' });
  let draft: HTMLElement | undefined, saving = false;
  msg.textContent = '';
  const save = async () => {
    if (saving || !input.isConnected || !owner.active || input.closest('[inert]')) return;
    const text = input.value;
    if (!text.trim()) return input.focus();
    saving = true;
    const result = await appendNotes(`Q: ${question()}\nA: ${text.trim()}`).catch(() => 'fail');
    saving = false;
    if (result === 'ok' && text !== input.value) return;
    msg.textContent = result === 'ok' ? 'Saved to Notes.' : result === 'full' ? STORY.full : STORY.notSaving;
    if (result === 'ok') (draft ?? row).remove();
  };
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); void save(); }
  });
  const row = h('div', { class: 'st-answer' }, input, btn('Save', save, { kind: 'primary', cls: 'dq-btn--sm' }));
  answers.set(row, () => {
    if (!input.value && document.activeElement !== input) return;
    const original = question();
    question = () => original;
    draft = h('section', { class: 'dq-panel st-answer-draft' },
      h('p', { class: 'st-card-msg' }, breakable(STORY_ACTION.answerDraft(chapter))),
      h('p', { class: 'st-card-t', text: original }), row, msg,
      btn(STORY_ACTION.discardAnswer, () => { if (!saving) draft?.remove(); }, { kind: 'link' }));
    return draft;
  });
  msg.before(row);
  input.focus();
}

function renderStoryCards(view: Options, fresh: boolean) {
  const { cardsEl, cards, unread, retry, reduced, insertText, replaceSel, appendNotes, afterChange, say } = view;
  const cardEl = (c: Card, options: Options) => {
    const textEl = h('p', { class: 'st-card-t', text: c.text });
    const msg = h('p', { class: 'st-card-msg', role: 'status' });
    let editor: HTMLTextAreaElement | null = null;
    const value = () => (editor ? editor.value : c.text).trim();
    const tell = (t: string) => (msg.textContent = t);
    const acts = h('div', { class: 'st-card-acts' });
    const card = h('article', { class: `st-card st-card--${c.mode}`, 'data-id': c.id },
      h('span', { class: 'st-card-k', text: MODE_LABEL[c.mode] }), textEl, acts, msg);
    bindings.set(card, (next, handlers) => {
      const owner = options.owner(c);
      if (!owner.active || !handlers.matches(owner, next) || c.mode !== next.mode || c.t !== next.t ||
        c.text !== next.text || c.sel?.start !== next.sel?.start || c.sel?.end !== next.sel?.end ||
        c.sel?.text !== next.sel?.text) return false;
      c = next;
      options = handlers;
      return true;
    });
    card.addEventListener('click', (event) => {
      if (!card.isConnected || !options.valid(c)) event.stopImmediatePropagation();
    }, true);
    let main: HTMLButtonElement;
    if (c.mode === 'continue')
      main = btn('Insert', async () => {
        const owner = options.owner(c);
        const next = await insertText(value(), owner);
        if (next === undefined) return;
        if (next === null) return tell(STORY.full);
        afterChange('Added to your page.', next, owner);
      }, { kind: 'primary', cls: 'dq-btn--sm' });
    else if (c.mode === 'polish')
      main = btn('Replace', async () => {
        const owner = options.owner(c);
        const done = await replaceSel(c.sel, value(), owner);
        if (done === undefined) return;
        if (!done) return tell(STORY.full);
        const { next, moved } = done;
        if (moved) {
          tell(STORY.moved);
          say(STORY.moved);
        }
        afterChange(moved ? STORY.moved : 'Replaced.', next, owner);
      }, { kind: 'primary', cls: 'dq-btn--sm' });
    else if (c.mode === 'whatif')
      main = btn('Add to Notes', async () => {
        const r2 = await appendNotes(`• ${value()}`);
        tell(r2 === 'ok' ? STORY.addedNotes : r2 === 'full' ? STORY.full : STORY.notSaving);
      }, { kind: 'primary', cls: 'dq-btn--sm' });
    else main = btn('Answer', () => answer(card, msg, value, options.chapter(), options.owner(c), appendNotes),
      { kind: 'primary', cls: 'dq-btn--sm' });
    const editB = btn('Edit', () => {
      if (editor) {
        if (editor.value !== c.text) options.edit(c, editor.value);
        options.done();
        textEl.textContent = c.text;
        editor.replaceWith(textEl);
        editor = null;
        editB.querySelector('.dq-btn-t')!.textContent = 'Edit';
        return;
      }
      editor = h('textarea', { class: 'st-card-edit', 'aria-label': `Edit this ${MODE_LABEL[c.mode]} card`,
        maxlength: STORY_CAP.card, spellcheck: 'true', autocapitalize: 'sentences' }) as HTMLTextAreaElement;
      editor.value = c.text;
      editor.addEventListener('input', (event) => {
        if (!editor?.isConnected || event.target !== editor) return;
        options.edit(c, editor.value);
        editor.style.height = 'auto';
        editor.style.height = `${editor.scrollHeight + 2}px`;
      });
      textEl.replaceWith(editor);
      editor.style.height = `${Math.max(88, editor.scrollHeight + 2)}px`;
      editor.focus();
      editB.querySelector('.dq-btn-t')!.textContent = 'Done';
    }, { kind: 'quiet', cls: 'dq-btn--sm' });
    const tossB = btn('Toss', () => {
      options.toss(c);
    }, { kind: 'link', cls: 'st-toss' });
    acts.append(main, editB, tossB);
    return card;
  };
  const retryPanel = () => {
    const box = cantOpen('ideas', () => retry(() => box.isConnected));
    return box;
  };
  const groups: Card[][] = [];
  for (const c of cards) {
    const g = groups[groups.length - 1];
    if (g && g[0].t === c.t) g.push(c);
    else groups.push([c]);
  }
  const active = cardsEl.contains(document.activeElement) ? document.activeElement : null;
  const prior = new Map([...cardsEl.querySelectorAll<HTMLElement>('.st-card')].map(el => [el.dataset.id, el]));
  const drafts = [...cardsEl.querySelectorAll<HTMLElement>('.st-answer-draft')];
  const rowsByGroup = groups.map(group => group.map(c => {
    const row = prior.get(c.id);
    if (!row || !bindings.get(row)?.(c, view)) return cardEl(c, view);
    prior.delete(c.id);
    return row;
  }));
  for (const removed of prior.values()) {
    const row = removed.querySelector<HTMLElement>('.st-answer');
    const draft = row && answers.get(row)?.();
    if (draft) drafts.push(draft);
  }
  const available = new Set(cardsEl.querySelectorAll<HTMLElement>('.st-batch'));
  const batches = rowsByGroup.map((rows, i) => {
    const batch = rows.find(row => row.parentElement && available.has(row.parentElement))?.parentElement
      ?? h('div', { class: 'st-batch' });
    available.delete(batch);
    batch.classList.toggle('is-older', i > 0);
    if (i === 1) rows.unshift(batch.querySelector<HTMLElement>('.st-batch-k') ??
      h('p', { class: 'st-batch-k', text: 'Earlier' }));
    arrange(batch, rows);
    return batch;
  });
  if (unread) batches.push(retryPanel());
  else if (!cards.length) batches.push(h('p', { class: 'st-cards-empty', text: STORY.cardsEmpty }));
  arrange(cardsEl, [...drafts, ...batches]);
  if (active instanceof HTMLElement && active.isConnected && active !== document.activeElement)
    active.focus({ preventScroll: !active.closest('.st-answer-draft') });
  if (fresh && !reduced()) {
    const first = cardsEl.querySelector('.st-batch');
    if (first) animate(first as HTMLElement,
      [{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }],
      { duration: 360, easing: 'cubic-bezier(.16,1,.3,1)' });
  }
}

function arrange(parent: HTMLElement, children: HTMLElement[]) {
  const keep = new Set<Element>(children);
  for (const node of [...parent.children]) if (!keep.has(node)) node.remove();
  children.forEach((node, i) => {
    if (parent.children[i] !== node) parent.insertBefore(node, parent.children.item(i));
  });
}

type CardActions = Pick<Options, 'chapter' | 'insertText' | 'replaceSel' | 'appendNotes' | 'afterChange' |
  'say' | 'reduced'>;

export function storyCards(ss: StoryStore, storyId: string, cardsEl: HTMLElement, toast: Visit['toast'],
  pageId: () => string, active: () => boolean, ready: () => boolean, syncAsk: () => boolean, actions: CardActions) {
  let cards: Card[] = [];
  let cardsUnread = false, cardTurn = 0, bound = -1, rendered = 0;
  const revisions = new Map<string, number>();
  let edits = 0;
  const readCards = async (id: string) => {
    const state: CardRead = { story: storyId }, revision = ss.cardRevision, turn = cardTurn;
    let version: number, next: Card[];
    do {
      version = revisions.get(id) ?? 0;
      revisions.set(id, version);
      next = id ? await ss.cards(id, state) : [];
    } while (active() && turn === cardTurn && version !== revisions.get(id));
    return { id, next, unread: !!state.failed, ownerFailed: state.failed === 'owner',
      revision: state.revision ?? revision, turn, version };
  };
  const stale = (read: Awaited<ReturnType<typeof readCards>>) =>
    read.turn !== cardTurn || read.version !== revisions.get(read.id) || read.revision !== ss.cardRevision;
  const takeCards = (result: Awaited<ReturnType<typeof readCards>>) => {
    cards = result.next;
    cardsUnread = result.unread;
    bound = result.revision;
    syncAsk();
    cardTurn++;
    renderCards(false);
  };
  const loadCards = async (present = () => true): Promise<boolean> => {
    const turn = ++cardTurn;
    if (!active()) { syncAsk(); return false; }
    if (bound !== ss.cardRevision) syncAsk();
    const result = await readCards(pageId());
    if (!active() || turn !== cardTurn || result.id !== pageId() || !present()) return false;
    if (stale(result)) return loadCards(present);
    if (result.unread && bound === result.revision) {
      if (!cardsUnread) { cardsUnread = true; renderCards(false); }
      return false;
    }
    takeCards(result);
    return !result.unread;
  };
  const changeCards = async (id: CardOwner, change: CardChange, fresh = false) => {
    const here = id.active && active() && bound === ss.cardRevision && ss.cardId(id) === pageId();
    const turn = here ? ++cardTurn : cardTurn;
    const state: CardRead = { story: storyId };
    const writing = ss.changeCards(id, change, state);
    if (here) {
      cards = updateCards(cards, change, id.key).slice(0, STORY_CAP.cards);
      renderCards(fresh);
    }
    const next = await writing;
    if (!active() || !id.active || !here || ss.cardId(id) !== pageId()) return false;
    if (bound !== ss.cardRevision) return loadCards();
    if (next && turn === cardTurn) {
      cardsUnread = !!state.failed;
      if (!cardsUnread) cards = next;
      renderCards(false);
    }
    return true;
  };
  const tossCard = (id: CardOwner, card: Card) => {
    const index = Math.max(0, cards.findIndex((c) => c.id === card.id));
    void changeCards(id, { toss: card });
    let undone = false;
    toast('Tossed.', { label: 'Undo', run: () => {
      if (!undone) { undone = true; void changeCards(id, { undo: card, index }); }
    } });
  };
  const renderCards = (fresh: boolean) => {
    const generation = ++rendered;
    const owners = new Map(cards.map((c) => [c, ss.cardOwner(pageId(), undefined, c, storyId)]));
    const valid = (card: Card) => bound === ss.cardRevision && ready() &&
      active() && generation === rendered && ss.cardId(owners.get(card)!) === pageId();
    renderStoryCards({
      ...actions, cardsEl, cards, valid, owner: card => owners.get(card)!,
      matches: (owner, next) => {
        const key = owners.get(next)!.key;
        return key === owner.key || key === pageId() && ss.cardId(owner) === key;
      },
      unread: cardsUnread, retry: loadCards, done: ss.saveCards,
      edit: (card, text) => {
        if (!valid(card)) return;
        edits++;
        cardTurn++;
        card.text = text;
        ss.editCard(owners.get(card)!, card);
      },
      toss: (card) => valid(card) && tossCard(owners.get(card)!, card),
    }, fresh);
  };
  renderCards(false);
  return {
    readCards, takeCards, loadCards, changeCards, stale,
    async changed(id: string) {
      const prior = revisions.get(id);
      if (prior === undefined) return;
      const version = prior + 1;
      revisions.set(id, version);
      while (active() && id === pageId() && version === revisions.get(id)) {
        const before = edits;
        await loadCards();
        if (before === edits) break;
      }
    },
    get cards() { return cards; },
    get bound() { return bound; },
    invalidate() { bound = -1; },
  };
}
