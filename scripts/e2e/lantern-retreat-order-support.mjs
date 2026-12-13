import { readFileSync } from 'node:fs';
import { isDeepStrictEqual as same } from 'node:util';
import { pick } from './art-eraser-glow.e2e.mjs';
import { button } from './lantern-retreat.e2e.mjs';
import { across, lantern, records, start } from './lantern-retreat-crystal.e2e.mjs';
import { bring } from './lantern-retreat-illustrations.e2e.mjs';
import { diskLinks, leaveReader, readSky, signature, thumbnailInk } from './lantern-retreat-recovery.e2e.mjs';
import {
  closeEditor, draft, editor, finalWords, liveWords, profile, waitText,
} from './lantern-retreat-choices.e2e.mjs';
import { crystal, settings } from './newer-save-safety.e2e.mjs';

export const book = (file) => file.stories.stories[0];
export const body = (file, id) => file.stories.chapters.find((c) => c.id === id);
export const title = (page) => page.locator('.st-write .st-title');
export const kept = 'water (kept copy)';
export const rename = 'The sky at dawn';
export const saved = (page) => page.locator('.st-state:not(.is-off)', { hasText: 'Saved on this device' }).waitFor();
export const close = (page) => button(page, 'Close the chapter list').click();
export const list = async (page) => {
  const current = page.locator('.st-chrow-b[aria-current="true"]');
  if (!await current.isVisible()) await page.locator('.st-chbtn').click();
  await page.locator('.st-chrow-b[aria-current="true"]').waitFor();
};

export async function pages(h, page, names, current) {
  h.expect(same(await page.locator('.st-chrow-t').allTextContents(), names)
    && await page.locator('.is-cur .st-chrow-t').textContent() === current, 'wrong list or active chapter');
}

export async function firstEditor(page) {
  await page.locator('.dq-tile--story').click();
  await page.locator('.st-row').first().click();
  await page.getByRole('textbox', { name: /^Page,/ }).waitFor();
}

export async function pageIds(h, page, ids, names, current) {
  const rows = page.locator('.st-chrow-b');
  const expected = ids.map((id) => names.get(id));
  h.expect(same(await page.locator('.st-chrow-t').allTextContents(), expected)
    && await rows.evaluateAll((els) => els.findIndex((el) => el.getAttribute('aria-current') === 'true'))
      === ids.indexOf(current), 'wrong list, ids or active chapter');
}

export async function chapterList(h, page, ids, names, current) {
  await firstEditor(page); await list(page);
  await pageIds(h, page, ids, names, current);
}

export async function chapterRows(h, page, ids, names, words, current) {
  await pageIds(h, page, ids, names, current);
  const rows = page.locator('.st-chrow-b');
  const open = async (id) => {
    const at = ids.indexOf(id);
    h.expect(at >= 0, 'the chapter is not on the expected list');
    await rows.nth(at).click();
    const field = page.getByRole('textbox', { name: 'Page, ' + names.get(id), exact: true });
    await h.poll(page, () => field.inputValue(), (text) => text === words.get(id),
      'wrong words for the selected chapter id');
    await list(page);
    await pageIds(h, page, ids, names, id);
  };
  for (const id of ids) await open(id);
  await open(current);
}

export async function restoredPeer(h, page, expected, names, water, ridge, displaced, verify) {
  const restored = await diskLinks(h, page);
  h.expect(same(book(restored).chapters, expected) && expected[0] === water
    && expected[1] === displaced && expected.at(-1) === ridge && book(restored).notes
    && body(restored, water)?.text === finalWords
    && body(restored, water)?.id === water && body(restored, displaced)?.text === 'Above water'
    && body(restored, ridge)?.text === 'Above ridge' && !restored.stories.chapters.some((c) => c.text === draft)
    && !book(restored).drawings?.[displaced], 'peer Restore changed Q identity or retained B');
  await verifyFiles(h, page, verify, 'peer-q-first');
  await chapterList(h, page, expected, names, water);
  await chapterRows(h, page, expected, names,
    new Map([[water, finalWords], [displaced, 'Above water'], [ridge, 'Above ridge']]), water);
}

export async function freshPath(h, page, verify, ids, names, label, settings = false) {
  if (settings) await lantern(page);
  verify(await diskLinks(h, page));
  await chapterList(h, page, ids, names, ids[0]);
  await close(page); await closeEditor(page); await verifyFiles(h, page, verify, label);
}

export async function choose(h, page, drawing, change = false) {
  await page.getByRole('button', { name: change ? /^Change drawing/ : /^Add a drawing/ }).click();
  await page.locator('.st-pick[data-piece="' + drawing.id + '"]').click();
  await h.poll(page, () => page.locator('.st-pic-thumb img[src]').evaluate(thumbnailInk),
    (ink) => same(ink, signature(drawing)), 'wrong drawing on the page');
}

export async function original(h, single) {
  return profile(h, async (page) => {
    const blue = await start(h, page, true);
    await button(page, 'Art room').click();
    await page.getByRole('button', { name: /^Draw today/ }).click();
    await page.locator('.dq-ink-stage:not([inert]) .dq-ink-live').waitFor();
    await h.settled(page, '.dq-ink-live');
    await pick(page, 'Mint ink');
    await across(page, 0.5);
    await button(page, 'Save').click();
    await page.getByText('Saved in your Art room.').waitFor();
    const mint = (await records(h, page)).find((m) => m.id !== blue.id);
    h.expect(mint?.strokes[0].i === 3 && blue.strokes[0].i === 1, 'missing source ink');
    await button(page, 'Art room').click();
    await lantern(page);
    await page.locator('.dq-tile--story').click();
    await page.locator('.st-shelfpage button:visible', { hasText: 'New story' }).first().click();
    await page.getByRole('textbox', { name: /^Page,/ }).waitFor();
    await title(page).fill('The sky');
    await title(page).press('Enter');
    for (const [name, drawing] of single ? [['water', mint]] : [['water', mint], ['ridge', blue]]) {
      if (name === 'ridge') {
        await list(page);
        await button(page, 'New chapter').click();
      }
      await page.getByRole('textbox', { name: /^Page, Chapter/ }).waitFor();
      await list(page);
      await page.locator('.is-cur [data-act="pencil"]').click();
      await page.locator('.st-rename').fill(name);
      await page.locator('.st-rename').press('Enter');
      await button(page, 'Rename ' + name).waitFor();
      await close(page);
      await page.getByRole('textbox', { name: 'Page, ' + name }).fill('Above ' + name);
      await choose(h, page, drawing);
      await saved(page);
    }
    await closeEditor(page);
    const file = await crystal(h, page, 'original');
    h.expect(book(file).title === 'The sky' && book(file).chapters.every((id) =>
      body(file, id).text === 'Above ' + body(file, id).title), 'incomplete starting story');
    return { file, mint, blue };
  });
}

export async function observe(h, page, fail) {
  await page.evaluate(({ db, fail }) => {
    const put = IDBObjectStore.prototype.put;
    const get = IDBObjectStore.prototype.get;
    const events = window.changes = [];
    const reads = window.reads = [];
    window.interrupted = fail;
    const pending = new WeakMap();
    IDBObjectStore.prototype.get = function (...args) {
      const req = get.apply(this, args), tx = this.transaction;
      if (tx.db.name !== db || !['stories', 'chapters'].includes(this.name)) return req;
      const read = { order: reads.length, store: this.name, key: args[0], mode: tx.mode, state: 'pending' };
      reads.push(read);
      if (read.store === 'chapters' && read.key === window.failChapterRead && tx.mode === 'readonly') {
        window.failChapterRead = null;
        window.readFailure = { id: read.key, index: read.order, aborted: false };
        tx.addEventListener('abort', () => { window.readFailure.aborted = true; });
        tx.abort();
      }
      req.addEventListener('success', () => {
        read.state = 'success';
        if (this.name === 'stories' && req.result)
          read.story = { id: req.result.id, rev: req.result.rev, chapters: [...req.result.chapters] };
      });
      req.addEventListener('error', () => Object.assign(read, { state: 'error', error: req.error?.name }));
      return req;
    };
    IDBObjectStore.prototype.put = function (value, ...args) {
      const req = put.call(this, value, ...args), tx = this.transaction;
      if (tx.db.name !== db || !['stories', 'chapters'].includes(this.name)) return req;
      if (!pending.has(tx)) {
        const rows = { chapters: [] };
        pending.set(tx, rows);
        for (const type of ['abort', 'complete']) tx.addEventListener(type, (event) => {
          if (event.isTrusted) events.push({ type, ...rows });
        });
      }
      const rows = pending.get(tx);
      if (this.name === 'chapters') rows.chapters.push(value);
      else {
        rows.story = value;
        if (window.interrupted) tx.abort();
      }
      return req;
    };
  }, { db: h.SAVE + '.story', fail });
}

export async function failNextChapterRead(page, id) {
  await page.evaluate((key) => {
    window.readFailureStart = window.reads.length; window.failChapterRead = key;
  }, id);
}

export function failLocalEnumeration(page) {
  return page.evaluate(() => {
    const descriptor = Object.getOwnPropertyDescriptor(Storage.prototype, 'key');
    window.liveKeyDescriptor = descriptor;
    Object.defineProperty(Storage.prototype, 'key', {
      configurable: true,
      enumerable: descriptor.enumerable,
      writable: true,
      value(index) {
        if (this === localStorage) throw new DOMException('Storage key lookup failed.', 'UnknownError');
        return descriptor.value.call(this, index);
      },
    });
  });
}

export function restoreLocalEnumeration(page) {
  return page.evaluate(() => {
    const descriptor = window.liveKeyDescriptor;
    if (descriptor) Object.defineProperty(Storage.prototype, 'key', descriptor);
    delete window.liveKeyDescriptor;
  });
}

export function denyStorageWrite(page, key) {
  return page.evaluate((key) => {
    const set = window.storageSet = Storage.prototype.setItem;
    Storage.prototype.setItem = function (name, value) {
      if (this === localStorage && name === key) throw new DOMException('Storage write failed.', 'QuotaExceededError');
      return set.call(this, name, value);
    };
  }, key);
}

export function allowStorageWrite(page) {
  return page.evaluate(() => {
    Storage.prototype.setItem = window.storageSet;
    delete window.storageSet;
  });
}

export function denyMirrorExtension(page, chapter, base) {
  return page.evaluate(({ chapter, base }) => {
    const set = window.storageSet = Storage.prototype.setItem;
    window.deniedMirrors = 0;
    Storage.prototype.setItem = function (name, value) {
      let live;
      try { live = JSON.parse(value); } catch { live = null; }
      if (this === localStorage && live?.chapter === chapter && live.bases?.length > 1 && live.bases[0] === base) {
        window.deniedMirrors++;
        throw new DOMException('Storage write failed.', 'QuotaExceededError');
      }
      return set.call(this, name, value);
    };
  }, { chapter, base });
}

export const changes = (page) => page.evaluate(() => JSON.parse(JSON.stringify(window.changes)));
export const commits = async (page) => (await changes(page)).filter((e) => e.type === 'complete');
export const mirrorRows = (page, chapter, text) => page.evaluate(({ chapter, text }) =>
  Object.keys(localStorage).flatMap((key) => {
    try {
      const live = JSON.parse(localStorage.getItem(key));
      return live?.chapter === chapter && live.text === text && Array.isArray(live.bases)
        ? [{ key, bases: live.bases, t: live.t, discarded: live.discarded }] : [];
    } catch { return []; }
  }), { chapter, text });

export async function newer(h, file, water) {
  return profile(h, async (page) => {
    await bring(h, page, file, 'same-origin');
    await lantern(page);
    await (await editor(page)).fill(finalWords);
    await waitText(h, page, water, finalWords);
    await closeEditor(page);
    return crystal(h, page, 'newer');
  });
}

export async function preview(h, page, file, before, interrupted = false) {
  await settings(h, page);
  const events = await changes(page);
  await page.locator('input[type=file]').setInputFiles({
    name: 'newer.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(file)),
  });
  const confirm = button(page, 'Restore this Save Crystal');
  await confirm.waitFor();
  h.expect(await page.locator('.dq-peek-fname').textContent() === 'newer.json'
    && same(await page.locator('.dq-peek-list dd.dq-num').allTextContents().then((v) => v.slice(-2)), ['2', '1'])
    && !await page.locator('.dq-peek-note').count() && same(await changes(page), events)
    && same((await diskLinks(h, page)).stories, before.stories), 'preview skipped pages or wrote to storage');
  if (!interrupted) await page.evaluate(() => { window.interrupted = false; });
  const status = page.locator('.dq-settings [aria-live]');
  const earlier = await status.allTextContents();
  const outcome = (texts) => texts.find((text) => text.includes('Restored') && !earlier.includes(text));
  await confirm.click();
  await h.poll(page, async () => [await changes(page), await status.allTextContents()],
    ([after, texts]) => after.length > events.length && outcome(texts), 'Restore did not report its own outcome');
  return outcome(await status.allTextContents());
}

export async function verifyFiles(h, page, verify, name) {
  const file = await crystal(h, page, name);
  verify(file);
  await lantern(page);
  await readSky(page);
  await page.locator('.st-read-ch').first().waitFor();
  const rows = page.locator('.st-read-ch');
  h.expect(same(await rows.evaluateAll((els) => els.map((el) => el.dataset.id)), book(file).chapters)
    && await page.locator('.st-reader h1').textContent() === book(file).title, 'wrong Reader order or title');
  for (const id of book(file).chapters) {
    const section = page.locator('.st-read-ch[data-id="' + id + '"]');
    const drawing = file.art.find((m) => m.id === book(file).drawings[id]);
    const img = section.locator('img[src]');
    h.expect(await section.locator('.st-read-text').textContent() === body(file, id).text
      && (drawing ? same(await img.evaluate(thumbnailInk), signature(drawing)) : !await img.count()),
    'wrong Reader words or ink');
  }
  await leaveReader(page);
  return file;
}

export async function holdOrder(h, page) {
  await page.evaluate((db) => {
    const start = IDBDatabase.prototype.transaction;
    const get = IDBObjectStore.prototype.get;
    const reads = window.pageReads = [];
    let initial = false;
    IDBObjectStore.prototype.get = function (id) {
      const req = get.call(this, id);
      if (this.transaction.db.name === db && this.name === 'chapters') {
        req.addEventListener('success', (e) => {
          if (e.isTrusted) reads.push({ id, text: req.result?.text });
        });
      }
      return req;
    };
    IDBDatabase.prototype.transaction = function (...args) {
      const tx = start.apply(this, args);
      if (this.name !== db || tx.mode !== 'readonly' || !tx.objectStoreNames.contains('stories')) return tx;
      if (tx.objectStoreNames.contains('chapters')) {
        tx.addEventListener('complete', (e) => { initial = e.isTrusted; });
      } else if (initial) {
        IDBDatabase.prototype.transaction = start;
        tx.addEventListener('complete', (e) => {
          e.stopImmediatePropagation();
          if (e.isTrusted) window.releaseOrder = () => tx.oncomplete(e);
        });
      }
      return tx;
    };
  }, h.SAVE + '.story');
  await button(page, 'Move ridge up').click();
  await page.waitForFunction(() => !!window.releaseOrder);
}

export async function downloadText(h, page, expected, rows) {
  const before = await changes(page);
  await button(page, 'More').click();
  const [file] = await Promise.all([
    page.waitForEvent('download'), page.getByRole('menuitem', { name: 'Download story' }).click(),
  ]);
  const path = h.out + '/' + file.suggestedFilename();
  await file.saveAs(path);
  const parts = rows.flatMap(([name, text]) => ['## ' + name, text]);
  h.expect(file.suggestedFilename() === expected.toLowerCase().replaceAll(' ', '-') + '.txt'
    && readFileSync(path, 'utf8') === ['# ' + expected, ...parts].join('\n\n') + '\n'
    && same(await changes(page), before), 'first text file changed the story or used stale contents');
}

export function row(c, tab, id, ids = c.expected) {
  const at = ids.indexOf(id);
  c.h.expect(at >= 0, 'the chapter is not on the expected list');
  return tab.locator('.st-chrow-b').nth(at);
}

export async function firstWrite(c, tab, before, message) {
  await c.h.poll(tab, () => changes(tab), (events) => events.length > before, message);
  return (await changes(tab))[before];
}

export async function peerWrite(c, text, type) {
  await c.peer.bringToFront();
  await c.peer.evaluate((off) => { window.interrupted = off; }, type === 'abort');
  const before = (await changes(c.peer)).length;
  await c.other.fill(text);
  c.h.expect((await firstWrite(c, c.peer, before, 'peer words did not try to save')).type === type,
    `the peer write did not ${type}`);
  c.words.set(c.water, text);
}

export async function renameBook(c, tab, value) {
  await title(tab).fill(value);
  await title(tab).press('Enter');
  await c.h.poll(tab, () => diskLinks(c.h, tab), (f) => book(f).title === value, 'missing title');
}

export async function removeAction(c, tab, name) {
  await button(tab, 'Remove ' + name).click();
  await button(tab, 'Remove ' + name).waitFor({ state: 'detached' });
  await button(tab.locator('.dq-toast'), 'Undo').waitFor();
  if (tab !== c.page || name !== 'water' || !c.failedRevision) return;
  const mirrors = await mirrorRows(tab, c.water, c.failedText);
  c.h.expect(mirrors.length === 1 && same(mirrors[0].bases, c.mirrorBases) && mirrors[0].t?.[0] === '!',
    'removal did not mark the failed editor revision');
}

export async function failedDraft(c, short = false, { start = c.start, text = draft, origin } = {}) {
  const { h, page, water } = c;
  origin ??= body(c.start, water).rev;
  if (short) await denyMirrorExtension(page, water, origin);
  const prior = await diskLinks(h, page);
  const before = (await changes(page)).length;
  await c.box.fill(text);
  const b = await firstWrite(c, page, before, 'the edit did not finish its first transaction');
  c.failedRevision = b.chapters[0].rev;
  c.failedText = text;
  c.mirrorBases = short ? [origin] : [origin, c.failedRevision];
  if (short) await h.poll(page, () => page.evaluate(() => window.deniedMirrors), (n) => n > 0, 'no extended mirror');
  else {
    await h.poll(page, () => mirrorRows(page, water, text), (rows) => rows.length === 1
      && same(rows[0].bases, c.mirrorBases), 'the mirror never took the failed revision');
  }
  const mirrors = await mirrorRows(page, water, text);
  h.expect(b.type === 'abort' && b.chapters[0].text === text && b.chapters[0].id === water
    && same(await liveWords(h, page, water), [text]) && mirrors.length === 1 && mirrors[0].t?.[0] === '~'
    && same(mirrors[0].bases, c.mirrorBases) && same(prior.stories, start.stories)
    && same((await diskLinks(h, page)).stories, prior.stories),
  'failed editor lost its exact revision lineage');
  if (short) await allowStorageWrite(page);
  return b.chapters[0];
}
