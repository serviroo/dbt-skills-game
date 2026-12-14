import type { Chapter, StoryStore } from './storystore';
import { STORY_ACTION } from '../content/story-lines';

export interface Open {
  id: string;
  kind: 'page' | 'notes';
  title: string;
  bases: string[];
  pending?: Chapter;
  work?: string;
  text: string;
}

export function editChapterName(input: HTMLInputElement, save: (title: string) => Promise<void>,
  done: () => Promise<void>, failed: () => void) {
  let busy = false;
  const finish = async (keep: boolean) => {
    if (busy) return;
    busy = true;
    const title = input.value.trim();
    input.readOnly = true;
    try {
      if (keep && title) await save(title);
    } catch {
      busy = false;
      input.readOnly = false;
      if (input.isConnected) {
        input.focus();
        failed();
      }
      return;
    }
    if (input.isConnected) await done();
  };
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') void finish(true);
    if (e.key === 'Escape') (e.stopPropagation(), void finish(false));
  });
  input.addEventListener('blur', () => void finish(true));
}

export function storySaving(
  commit: () => void,
  live: (force: boolean) => void,
  pending: () => Promise<void> | null,
  dirty: () => boolean,
  liveTimer: () => boolean,
  save: () => Promise<void>,
) {
  let tail: Promise<unknown> = Promise.resolve();
  const queue = <T>(run: () => Promise<T>) => {
    const next = tail.then(run);
    tail = Promise.allSettled([next]);
    return next;
  };
  const pinLive = () => {
    if (dirty() || pending() || liveTimer()) live(true);
  };
  const flushAll = async () => {
    commit();
    pinLive();
    for (let i = 0; i < 6 && (pending() || dirty()); i++) await (pending() ?? save());
  };
  const settle = async () => {
    await flushAll();
    await tail;
  };
  return { pinLive, flushAll, queue, settle, written: () => tail };
}

export function pageControls(
  field: HTMLTextAreaElement, frame: HTMLElement, start: HTMLElement,
  page: { kind: 'notes' | 'page'; title: string }, closeStart: () => void,
) {
  const notes = page.kind === 'notes';
  field.placeholder = notes ? 'Characters, places, anything you want to remember.' : 'Start anywhere.';
  field.setAttribute('aria-label', notes ? 'Notes for this story' : `Page, ${page.title}`);
  frame.classList.toggle('is-notes', notes);
  start.classList.toggle('is-hidden', notes);
  if (notes) closeStart();
}

export function saveState(el: HTMLElement, off: boolean, atCap: boolean,
  copy: { notSaving: string; fullShort: string; saved: string }, cards: StoryStore['cardStatus'], retry: HTMLElement) {
  const full = !off && atCap;
  const failed = cards === 'failed';
  const ideas = failed ? STORY_ACTION.unsaved : cards === 'saving' ? STORY_ACTION.saving : '';
  const warning = ideas ? STORY_ACTION.writing : copy.notSaving;
  const writing = off ? warning : full ? copy.fullShort : '';
  el.textContent = [writing, ideas].filter(Boolean).join(' ') || copy.saved;
  retry.classList.toggle('is-hidden', !failed);
  el.classList.toggle('is-off', off || failed);
  el.classList.toggle('is-full', full);
}
