export function storySaving(
  commit: () => void,
  live: (force: boolean) => void,
  pending: () => Promise<void> | null,
  dirty: () => boolean,
  liveTimer: () => boolean,
  save: () => Promise<void>,
) {
  const pinLive = () => {
    if (dirty() || pending() || liveTimer()) live(true);
  };
  const flushAll = async () => {
    commit();
    pinLive();
    for (let i = 0; i < 6 && (pending() || dirty()); i++) await (pending() ?? save());
  };
  return { pinLive, flushAll };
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
  copy: { notSaving: string; fullShort: string; saved: string }) {
  const full = !off && atCap;
  el.textContent = off ? copy.notSaving : full ? copy.fullShort : copy.saved;
  el.classList.toggle('is-off', off);
  el.classList.toggle('is-full', full);
}
