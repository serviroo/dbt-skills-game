import { readFileSync } from 'node:fs';
import { isDeepStrictEqual as same } from 'node:util';
import { pick } from './art-eraser-glow.e2e.mjs';
import { button, otherTab } from './lantern-retreat.e2e.mjs';
import { across, lantern, records, start } from './lantern-retreat-crystal.e2e.mjs';
import { bring } from './lantern-retreat-illustrations.e2e.mjs';
import { diskLinks, leaveReader, readSky, signature, thumbnailInk } from './lantern-retreat-recovery.e2e.mjs';
import {
  closeEditor, draft, editor, finalWords, liveWords, profile, reflections, waitText,
} from './lantern-retreat-choices.e2e.mjs';
import { crystal, settings } from './newer-save-safety.e2e.mjs';

const book = (file) => file.stories.stories[0];
const body = (file, id) => file.stories.chapters.find((c) => c.id === id);
const title = (page) => page.locator('.st-write .st-title');
const kept = 'water (kept copy)';
const rename = 'The sky at dawn';
const saved = (page) => page.locator('.st-state:not(.is-off)', { hasText: 'Saved on this device' }).waitFor();
const close = (page) => button(page, 'Close the chapter list').click();
const list = async (page) => {
  const current = page.locator('.st-chrow-b[aria-current="true"]');
  if (!await current.isVisible()) await page.locator('.st-chbtn').click();
  await page.locator('.st-chrow-b[aria-current="true"]').waitFor();
};

async function pages(h, page, names, current) {
  h.expect(same(await page.locator('.st-chrow-t').allTextContents(), names)
    && await page.locator('.is-cur .st-chrow-t').textContent() === current, 'wrong list or active chapter');
}

async function chapterList(h, page, ids, names, current) {
  await editor(page); await list(page);
  await pages(h, page, ids.map((id) => names.get(id)), names.get(current));
}

async function restoredPeer(h, page, water, ridge, names, draft, finalWords) {
  const restored = await diskLinks(h, page);
  h.expect(same(book(restored).chapters, [water, ridge]) && body(restored, water)?.text === finalWords
    && body(restored, water)?.id === water && !restored.stories.chapters.some((c) => c.text === draft),
  'peer Restore changed Q identity or retained the removed draft');
  const file = await crystal(h, page, 'peer-q-first');
  h.expect(!file.incomplete && same(book(file).chapters, [water, ridge]) && body(file, water)?.text === finalWords
    && !file.stories.chapters.some((c) => c.text === draft), 'peer first file lost Q or retained the removed draft');
  await lantern(page); await chapterList(h, page, [water, ridge], names, water);
}

async function freshPath(h, page, verify, ids, names, label, settings = false) {
  if (settings) await lantern(page);
  verify(await diskLinks(h, page));
  await chapterList(h, page, ids, names, ids[0]);
  await close(page); await closeEditor(page); await verifyFiles(h, page, verify, label);
}

async function choose(h, page, drawing, change = false) {
  await page.getByRole('button', { name: change ? /^Change drawing/ : /^Add a drawing/ }).click();
  await page.locator('.st-pick[data-piece="' + drawing.id + '"]').click();
  await h.poll(page, () => page.locator('.st-pic-thumb img[src]').evaluate(thumbnailInk),
    (ink) => same(ink, signature(drawing)), 'wrong drawing on the page');
}

async function original(h, single) {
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

async function observe(h, page, fail) {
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

async function failNextChapterRead(page, id) {
  await page.evaluate((key) => {
    window.readFailureStart = window.reads.length; window.failChapterRead = key;
  }, id);
}

const changes = (page) => page.evaluate(() => JSON.parse(JSON.stringify(window.changes)));
const commits = async (page) => (await changes(page)).filter((e) => e.type === 'complete');
const mirrorRows = (page, chapter, text) => page.evaluate(({ chapter, text }) =>
  Object.keys(localStorage).flatMap((key) => {
    try {
      const live = JSON.parse(localStorage.getItem(key));
      return live?.chapter === chapter && live.text === text && Array.isArray(live.bases)
        ? [{ key, bases: live.bases, t: live.t, discarded: live.discarded }] : [];
    } catch { return []; }
  }), { chapter, text });

async function newer(h, file, water) {
  return profile(h, async (page) => {
    await bring(h, page, file, 'same-origin');
    await lantern(page);
    await (await editor(page)).fill(finalWords);
    await waitText(h, page, water, finalWords);
    await closeEditor(page);
    return crystal(h, page, 'newer');
  });
}

async function preview(h, page, file, before) {
  await settings(h, page);
  await page.locator('input[type=file]').setInputFiles({
    name: 'newer.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(file)),
  });
  const confirm = button(page, 'Restore this Save Crystal');
  await confirm.waitFor();
  h.expect(await page.locator('.dq-peek-fname').textContent() === 'newer.json'
    && same(await page.locator('.dq-peek-list dd.dq-num').allTextContents().then((v) => v.slice(-2)), ['2', '1'])
    && !await page.locator('.dq-peek-note').count() && !(await commits(page)).length
    && same((await diskLinks(h, page)).stories, before.stories), 'preview skipped pages or wrote to storage');
  await page.evaluate(() => { window.interrupted = false; });
  await confirm.click();
  await page.locator('.dq-settings [aria-live]', { hasText: /Restored\. Everything/ }).first().waitFor();
}

async function verifyFiles(h, page, verify, name) {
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

async function order(h, mode) {
  const single = mode === 'drop-kept-original';
  const incoming = mode.startsWith('restore');
  const conflict = single || incoming || mode === 'move-kept';
  const continued = mode.startsWith('new-words');
  const reverse = mode === 'reverse';
  const remove = single || continued || ['remove', 'undo'].includes(mode);
  const move = !remove && !reverse && mode !== 'restore';
  const { file, blue, mint } = await original(h, single);
  const [water, ridge] = book(file).chapters;
  await profile(h, async (page, errors) => {
    await bring(h, page, file, 'start');
    await lantern(page);
    const box = await editor(page);
    const peer = await otherTab(h, page.context(), errors);
    await h.reachHub(peer);
    const other = await editor(peer);
    const initial = await diskLinks(h, peer);
    h.expect(book(initial).drawings[water] === mint.id && (single || book(initial).drawings[ridge] === blue.id),
      'wrong starting illustration owners');
    await observe(h, peer, mode === 'new-words-failed');
    await page.bringToFront();
    await observe(h, page, !continued);
    if (conflict) {
      await box.fill(draft);
      await page.locator('.st-state.is-off').waitFor();
      await choose(h, page, blue, true);
      const [b, art] = await changes(page);
      h.expect(b.type === 'abort' && b.chapters[0].text === draft && art.type === 'abort'
        && art.story.drawings[water] === blue.id && same((await diskLinks(h, peer)).stories, initial.stories),
      'B and blue did not fail before D');
      await peer.bringToFront();
      await other.fill(reflections);
      await waitText(h, peer, water, reflections);
      await page.bringToFront();
    }
    const before = await diskLinks(h, peer);
    if (conflict) {
      const [d] = await commits(peer);
      h.expect(d.chapters[0].id === water && d.chapters[0].text === reflections
        && same(d.chapters[0], body(before, water)) && d.story.drawings[water] === mint.id
        && same(await liveWords(h, page, water), [draft]), 'D replaced the pending words or changed the picture');
    }
    const names = ['water', ...(conflict ? [kept] : []), ...(single ? [] : ['ridge'])];
    const current = conflict ? kept : 'water';
    if (reverse) {
      await title(page).fill(rename);
      await title(page).press('Enter');
      await page.locator('.st-state.is-off').waitFor();
    }
    await list(page);
    await pages(h, page, names, current);
    if (remove) {
      await button(page, 'Remove water').click();
      await button(page, 'Remove water').waitFor({ state: 'detached' });
      names.shift();
      await pages(h, page, names, names[0]);
      if (mode === 'undo') {
        await button(page.locator('.dq-toast'), 'Undo').click();
        await button(page, 'Remove water').waitFor();
        names.unshift('water');
      }
    } else if (move) {
      await button(page, 'Move ' + names[1] + ' up').click();
      await page.locator('.st-chrow:first-child .st-chrow-t', { hasText: names[1] }).waitFor();
      [names[0], names[1]] = [names[1], names[0]];
    }
    const active = remove && !single ? 'ridge' : current;
    await pages(h, page, names, active);
    await close(page);
    const attempts = await changes(page);
    let copy = conflict && attempts.at(-1).story.chapters.find((id) => !book(file).chapters.includes(id));
    const ids = { water, ridge, [kept]: copy };
    const expected = names.map((name) => ids[name]);
    const field = page.getByRole('textbox', { name: 'Page, ' + active, exact: true });
    h.expect(await field.inputValue() === (conflict ? draft : 'Above ' + active), 'active editor changed');
    if (!continued) {
      await page.locator('.st-state.is-off').waitFor();
      h.expect(attempts.every((e) => e.type === 'abort') && same((await diskLinks(h, peer)).stories, before.stories)
        && (!move && !remove || same(attempts.at(-1).story.chapters, expected)), 'wrong interrupted operation');
    }
    let wanted = reverse ? rename : book(file).title;
    if (incoming) {
      await closeEditor(page);
      const waiting = await crystal(h, page, 'waiting');
      if (!move) copy = expected[1] = book(waiting).chapters[1];
      h.expect(copy && same(book(waiting).chapters, expected) && body(waiting, copy).text === draft
        && book(waiting).drawings[copy] === blue.id, 'lost provisional identity before Restore');
      const q = await newer(h, file, water);
      const d = body(before, water), b = attempts[0].chapters[0];
      h.expect(body(q, water).updated > Math.max(b.updated, d.updated) && body(q, water).text === finalWords
        && d.text === reflections && !body(q, copy) && same(book(q).chapters, [water, ridge]),
      'Q did not come after B and D independently');
      await page.bringToFront();
      await preview(h, page, q, before);
    } else if (continued) {
      h.expect(same(book(await diskLinks(h, peer)).chapters, [ridge]), 'removal did not commit first');
      await peer.bringToFront();
      await other.fill(finalWords);
      if (mode === 'new-words-failed') {
        await peer.locator('.st-state.is-off').waitFor();
        h.expect(same(await liveWords(h, peer, water), [finalWords]), 'missing new words before recovery');
        await peer.evaluate(() => { window.interrupted = false; });
        wanted = rename;
        await title(peer).fill(wanted);
        await title(peer).press('Enter');
      }
      await waitText(h, peer, water, finalWords);
      await saved(peer);
      expected.push(water);
    } else {
      if (reverse) {
        await peer.bringToFront();
        await list(peer);
        await button(peer, 'Move ridge up').click();
        await peer.locator('.st-chrow:first-child .st-chrow-t', { hasText: 'ridge' }).waitFor();
        expected.reverse();
        names.reverse();
        const [e] = await commits(peer);
        h.expect(e.story.title === book(file).title && same(e.story.chapters, expected), 'peer changed the title');
      } else if (mode !== 'no-rename') {
        await peer.bringToFront();
        wanted = rename;
        await title(peer).fill(wanted);
        await title(peer).press('Enter');
        await h.poll(peer, () => diskLinks(h, peer), (f) => book(f).title === wanted, 'missing peer rename');
        const latest = await diskLinks(h, peer), e = (await commits(peer)).at(-1);
        h.expect(e.story.title === wanted && !e.chapters.length && e.story.updated > attempts.at(-1).story.updated
          && same(e.story.chapters, book(file).chapters) && same(e.story.drawings, book(before).drawings)
          && same(latest.stories.chapters, before.stories.chapters), 'rename also changed pages or order');
        if (mode === 'addition') {
          await list(peer);
          await button(peer, 'New chapter').click();
          const extra = peer.getByRole('textbox', { name: 'Page, Chapter 3' });
          await extra.fill('Clouds');
          const added = book(await diskLinks(h, peer)).chapters[2];
          await waitText(h, peer, added, 'Clouds');
          expected.push(added);
          names.push('Chapter 3');
        }
      }
      await page.bringToFront();
      if (mode !== 'direct') {
        await list(page);
        await pages(h, page, names, active);
        await close(page);
        h.expect(await title(page).inputValue() === wanted, 'wrong title before recovery');
      }
      h.expect(!(await commits(page)).length && await field.inputValue() === (conflict ? draft : 'Above ' + active),
        'lost editor before recovery');
      await page.evaluate(() => { window.interrupted = false; });
      await field.fill(finalWords);
      await waitText(h, page, ids[active], finalWords);
      await saved(page);
      h.expect(await title(page).inputValue() === wanted, 'title changed on recovery');
    }
    const writer = continued ? peer : page;
    const first = (await commits(writer))[0];
    const disk = await diskLinks(h, writer);
    for (const id of new Set([water, ...expected])) {
      h.expect(!(await liveWords(h, writer, id)).length, 'a recovery mirror survived its commit');
    }
    if (incoming) {
      const displaced = first.chapters.find((c) => c.text === reflections);
      h.expect(displaced && displaced.id !== copy && displaced.id !== water, 'D was not kept independently');
      expected.splice(expected.indexOf(water) + 1, 0, displaced.id);
    }
    const words = new Map(before.stories.chapters.map((c) => [c.id, c.text]));
    if (conflict) words.set(copy, draft);
    if (incoming) words.set(expected[expected.indexOf(water) + 1], reflections);
    if (mode === 'addition') words.set(expected.at(-1), 'Clouds');
    words.set(incoming || continued ? water : ids[active], finalWords);
    const drawings = { ...book(file).drawings };
    if (conflict) drawings[copy] = blue.id;
    const verify = (f) => {
      const s = book(f);
      h.expect(!f.incomplete && s.title === wanted && same(s.chapters, expected)
        && new Set(s.chapters).size === expected.length && same(s.drawings, drawings)
        && s.notes === book(file).notes && f.stories.chapters.length === words.size
        && [...words].every(([id, text]) => body(f, id)?.text === text && body(f, id).story === s.id)
        && [blue, mint].every((m) => same(f.art.find((a) => a.id === m.id)?.strokes, m.strokes)),
      'wrong title, membership, owner, ink or words');
    };
    h.expect(same(first.story, book(disk)) && first.chapters.every((c) => same(body(disk, c.id), c))
      && first.chapters.some((c) => c.text === finalWords), 'first transaction differed from disk');
    verify(disk);
    await peer.close();
    await page.bringToFront();
    if (!incoming) await closeEditor(page);
    const actual = await verifyFiles(h, page, verify, 'first');
    await page.reload();
    await h.reachHub(page);
    verify(await diskLinks(h, page));
    await verifyFiles(h, page, verify, 'cold');
    await profile(h, async (fresh) => {
      await bring(h, fresh, actual, 'transfer');
      verify(await diskLinks(h, fresh));
      await verifyFiles(h, fresh, verify, 'fresh');
      if (incoming) {
        await editor(fresh);
        await list(fresh);
        await fresh.locator('.st-chrow-b').nth(expected.indexOf(copy)).click();
        const next = fresh.getByRole('textbox', { name: 'Page, ' + kept, exact: true });
        h.expect(await next.inputValue() === draft, 'the chosen copy opened the wrong version');
        await next.fill(reflections);
        await waitText(h, fresh, copy, reflections);
        await saved(fresh);
        words.set(copy, reflections);
        verify(await diskLinks(h, fresh));
        await closeEditor(fresh);
        await verifyFiles(h, fresh, verify, 'equal-words');
      }
    });
  });
}

async function holdOrder(h, page) {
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

async function downloadText(h, page, expected, rows) {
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

async function returning(h, mode) {
  const { file, blue, mint } = await original(h, false);
  const [water, ridge] = book(file).chapters;
  const notes = book(file).notes;
  const drawings = new Map([[water, mint.id], [ridge, blue.id]]);
  const action = ['move', 'ridge', 'water', 'undo', 'move-undo', 'move-undo-revert',
    'move-undo-recover'].includes(mode);
  const ordinaryUndo = mode.startsWith('plain-undo');
  const undoRevert = mode === 'plain-undo-revert';
  const undoRecover = mode === 'plain-undo-recover';
  const ordinaryRestore = mode === 'restore-pending';
  const overlap = mode.startsWith('overlap');
  const discard = mode.startsWith('discard');
  const backup = ['backup-first', 'backup-control'].includes(mode);
  const continuation = /^discard-(peer|restore)-edit-(failed|write)$/.test(mode);
  const readFailure = mode.startsWith('read-failure');
  const download = mode.startsWith('title');
  await profile(h, async (page, errors) => {
    await bring(h, page, file, 'start');
    await lantern(page);
    if (download) {
      await (await editor(page, true)).fill('Beyond the bridge');
      await waitText(h, page, notes, 'Beyond the bridge');
      await closeEditor(page);
    }
    const box = await editor(page);
    const peer = await otherTab(h, page.context(), errors);
    await h.reachHub(peer);
    const other = await editor(peer);
    const start = await diskLinks(h, peer);
    const words = new Map(start.stories.chapters.map((c) => [c.id, c.text]));
    const names = new Map([[water, 'water'], [ridge, 'ridge']]);
    const selectPage = (on, id) => on.locator('.st-chrow-b').filter({
      has: on.getByText(names.get(id), { exact: true }),
    });
    let expected = [water, ridge], wanted = book(file).title;
    const verify = (f) => {
      const s = book(f);
      h.expect(!f.incomplete && s.title === wanted && same(s.chapters, expected) && s.notes === notes
        && f.stories.chapters.length === words.size && same(s.drawings, Object.fromEntries(drawings))
        && [...words].every(([id, text]) => body(f, id)?.text === text && body(f, id).story === s.id)
        && [blue, mint].every((m) => same(f.art.find((a) => a.id === m.id)?.strokes, m.strokes)),
      'wrong accessible chapters, retained bodies, title or drawings');
    };
    await observe(h, peer, false);
    await page.bringToFront();
    await observe(h, page, !download);
    let failedRevision;
    const renameBook = async (tab, value) => {
      await title(tab).fill(value);
      await title(tab).press('Enter');
      await h.poll(tab, () => diskLinks(h, tab), (f) => book(f).title === value, 'missing title');
    };
    const remove = async (tab, name) => {
      await button(tab, 'Remove ' + name).click();
      await button(tab, 'Remove ' + name).waitFor({ state: 'detached' });
      await button(tab.locator('.dq-toast'), 'Undo').waitFor();
      if (tab === page && name === 'water' && failedRevision) {
        const mirrors = await mirrorRows(tab, water, draft);
        h.expect(mirrors.some((live) => live.bases.at(-1) === failedRevision
          && (live.t?.[0] === '!' || live.discarded === failedRevision)),
        'removal did not mark the failed editor revision');
      }
    };
    if (download) {
      await peer.bringToFront();
      await renameBook(peer, rename);
      const [edit] = await commits(peer);
      h.expect(!edit.chapters.length && same(edit.story.chapters, expected), 'peer also edited chapters');
      await page.bringToFront();
      wanted = rename;
      if (mode === 'title-local') {
        wanted = 'The sky above';
        await renameBook(page, wanted);
      }
      h.expect((await changes(page)).length === Number(mode === 'title-local'), 'unexpected local save');
      await downloadText(h, page, wanted, [
        ['water', 'Above water'], ['ridge', 'Above ridge'], ['Notes for this story', 'Beyond the bridge'],
      ]);
    } else {
      if (action) {
        await peer.bringToFront();
        await list(peer);
        await remove(peer, 'water');
        h.expect(same((await commits(peer))[0].story.chapters, [ridge]), 'removal did not land first');
        await page.bringToFront();
      }
      if (action || discard || overlap || ordinaryUndo || ordinaryRestore) {
        await box.fill(draft);
        await page.locator('.st-state.is-off').waitFor();
        const [b] = await changes(page);
        failedRevision = b.chapters[0].rev;
        const mirrors = await mirrorRows(page, water, draft);
        h.expect(b.type === 'abort' && b.chapters[0].text === draft && b.chapters[0].id === water
          && same(await liveWords(h, page, water), [draft]) && mirrors.some((live) =>
            same(live.bases, [body(start, water).rev, failedRevision])), 'failed editor lost its revision lineage');
      }
      await list(page);
      await pages(h, page, action ? ['ridge', 'water'] : ['water', 'ridge'], 'water');
      let active = 'ridge';
      if (action) {
        words.set(water, draft);
        active = mode === 'water' || mode === 'undo' ? 'ridge' : 'water';
        if (mode === 'move' || mode.startsWith('move-undo')) {
          await button(page, 'Move water up').click();
          await page.locator('.st-chrow:first-child.is-cur').waitFor();
          if (mode !== 'move') {
            await remove(page, 'water');
            expected = [ridge];
            await pages(h, page, expected.map((id) => names.get(id)), 'ridge');
            const beforeUndo = (await changes(page)).length;
            if (mode === 'move-undo-recover') await page.evaluate(() => { window.interrupted = false; });
            await button(page.locator('.dq-toast'), 'Undo').click();
            if (mode === 'move-undo-recover') {
              await h.poll(page, () => changes(page), (events) => events.length > beforeUndo,
                'Undo did not save');
            }
            await selectPage(page, water).waitFor();
            expected = [water, ridge];
            active = 'ridge';
            if (mode === 'move-undo-revert') {
              await selectPage(page, water).click();
              const reverted = page.getByRole('textbox', { name: 'Page, water', exact: true });
              await reverted.waitFor();
              await reverted.fill('Above water');
              await page.locator('.st-state.is-off').waitFor();
              words.set(water, 'Above water');
              await list(page);
              await selectPage(page, ridge).click();
              active = 'ridge';
            }
          }
        } else {
          await remove(page, mode === 'ridge' ? 'ridge' : 'water');
          expected = [active === 'water' ? water : ridge];
          await pages(h, page, [active], active);
          h.expect(await button(page, 'Remove ' + active).isDisabled(), 'last chapter can be removed');
          if (mode === 'undo') {
            await button(page.locator('.dq-toast'), 'Undo').click();
            await button(page, 'Remove water').waitFor();
            expected.push(water);
          }
        }
        const attempts = await changes(page);
        const recovered = mode === 'move-undo-recover';
        const failed = attempts.filter((e) => e.type === 'abort');
        const live = mode === 'move-undo-revert' ? 'Above water' : draft;
        const disk = await diskLinks(h, page);
        const diskOrder = book(disk).chapters;
        const diskBody = body(disk, water)?.text;
        const result = attempts.at(-1);
        h.expect(failed.length >= 2 && (recovered ? result.type === 'complete' : result.type === 'abort')
          && (!recovered || same(result.story.chapters, expected) && diskBody === live)
          && same(result.story.chapters, expected)
          && same(await liveWords(h, page, water), recovered ? [] : [live])
          && same(diskOrder, recovered ? expected : [ridge]), 'wrong failed chapter action');
      } else {
        if (ordinaryUndo) {
          await remove(page, 'water');
          expected = [ridge];
          await pages(h, page, ['ridge'], 'ridge');
          if (undoRecover) {
            const before = (await changes(page)).length;
            await page.evaluate(() => { window.interrupted = false; });
            await close(page);
            wanted = 'A keeps the place';
            await renameBook(page, wanted);
            const recovery = (await changes(page)).slice(before).at(-1);
            h.expect(recovery.type === 'complete' && same(recovery.story.chapters, [ridge])
              && recovery.chapters.some((c) => c.id === water && c.text === draft),
            'recovery did not keep the removed words off the list');
          }
          const beforeUndo = (await changes(page)).length;
          await button(page.locator('.dq-toast'), 'Undo').click();
          const mirrors = await mirrorRows(page, water, draft);
          h.expect(mirrors.some((live) => live.bases.at(-1) === failedRevision
            && live.t?.[0] !== '!' && live.discarded !== failedRevision), 'Undo left the failed revision discarded');
          if (undoRecover) {
            await h.poll(page, () => changes(page), (events) => events.length > beforeUndo,
              'Undo did not save');
            const undo = (await changes(page)).slice(beforeUndo).at(-1);
            const restored = await diskLinks(h, page);
            h.expect(undo.type === 'complete' && same(undo.story.chapters, [water, ridge])
              && same(book(restored).chapters, [water, ridge]) && body(restored, water).text === draft
              && !(await liveWords(h, page, water)).length, 'successful Undo kept its recovery mirror');
          }
          expected = [water, ridge]; words.set(water, undoRevert ? 'Above water' : draft);
          if (undoRecover) await list(page);
          await selectPage(page, water).waitFor();
          await pages(h, page, ['water', 'ridge'], 'ridge');
          await selectPage(page, water).click();
          const restored = page.getByRole('textbox', { name: 'Page, water', exact: true });
          await restored.waitFor();
          if (undoRevert) {
            await restored.fill('Above water');
            await page.locator('.st-state.is-off').waitFor();
            words.set(water, 'Above water');
          } else h.expect(await restored.inputValue() === draft, 'Undo lost the interrupted words');
          await list(page);
          await selectPage(page, ridge).click();
          active = 'ridge';
        } else if (ordinaryRestore) {
          expected = [water, ridge];
          active = 'water';
          await pages(h, page, ['water', 'ridge'], 'water');
        } else if (overlap) {
          await page.evaluate(() => { window.interrupted = false; });
          await holdOrder(h, page);
        } else {
          if (backup) await page.evaluate(() => { window.interrupted = false; });
          const beforeRemoval = (await changes(page)).length;
          if (readFailure) {
            await failNextChapterRead(page, water);
            await button(page, 'Remove water').click();
            await selectPage(page, water).waitFor({ state: 'detached' });
            await button(page.locator('.dq-toast'), 'Undo').waitFor();
            const trace = await page.evaluate(({ chapter, owner }) => {
              const { readFailure: failure, readFailureStart: start, reads } = window;
              return { failure, failed: reads[failure?.index], owner: reads.slice(start, failure?.index)
                .find((r) => r.store === 'stories' && r.state === 'success' && r.story?.id === owner
                  && r.story.chapters.includes(chapter)) };
            }, { chapter: water, owner: book(start).id });
            h.expect(trace.failure?.id === water && trace.failure.aborted && trace.failed?.store === 'chapters'
              && trace.failed.key === water && trace.failed.mode === 'readonly' && trace.failed.state === 'error'
              && trace.failed.error === 'AbortError' && trace.owner && trace.owner.order < trace.failed.order,
            'Remove skipped successful owner-list validation before its failed chapter read');
          } else await remove(page, 'water');
          await pages(h, page, ['ridge'], 'ridge');
          const last = (await changes(page)).slice(beforeRemoval).at(-1);
          const savedPage = await diskLinks(h, page);
          h.expect(last.story.id === book(start).id
            && (backup ? last.type === 'complete' && same(book(savedPage).chapters, [ridge])
            : last.type === 'abort' && same(savedPage.stories, start.stories))
            && same(last.story.chapters, [ridge]), 'removal was not interrupted');
          expected = [ridge];
          if (!backup) await close(page);
        }
        await peer.bringToFront();
        if (mode === 'backup-first') {
          await peer.evaluate(() => { window.interrupted = true; });
          await other.fill(reflections);
          await peer.locator('.st-state.is-off').waitFor();
          const failedWrite = (await changes(peer)).at(-1);
          const mirrors = await mirrorRows(peer, water, reflections);
          h.expect(failedWrite.type === 'abort' && failedWrite.chapters[0].id === water
            && failedWrite.chapters[0].text === reflections
            && same(await liveWords(h, peer, water), [reflections]) && mirrors.some((live) =>
              same(live.bases, [body(start, water).rev, failedWrite.chapters[0].rev])),
          'peer backup was not pending with its revision lineage');
          words.set(water, reflections);
          expected = [water, ridge];
        } else if (mode === 'backup-control') {
          expected = [ridge];
        } else if (mode === 'read-failure-title') {
          const peerTitle = 'The wider sky';
          const before = (await changes(peer)).length;
          await renameBook(peer, peerTitle);
          const titleSave = (await changes(peer)).slice(before).at(-1);
          h.expect(titleSave.type === 'complete' && titleSave.story.id === book(start).id
            && titleSave.story.title === peerTitle && same(titleSave.story.chapters, [water, ridge])
            && titleSave.chapters.length === 0, 'title-only peer changed chapter data');
          expected = [ridge];
        } else if (ordinaryRestore || mode === 'restore' || mode.startsWith('discard-restore-edit-')) {
          const target = ordinaryRestore ? page : peer;
          if (ordinaryRestore) {
            await selectPage(page, water).click();
            const pending = page.getByRole('textbox', { name: 'Page, water', exact: true });
            h.expect(await pending.inputValue() === draft && same(await liveWords(h, page, water), [draft]),
              'Restore started without the pending edit');
          }
          await closeEditor(target);
          const q = await newer(h, file, water);
          h.expect(same(book(q).chapters, [water, ridge]) && body(q, water)?.id === water
            && body(q, water).updated > body(start, water).updated, 'Q is not newer on the original identity');
          await target.bringToFront();
          await bring(h, target, q, 'independent');
          if (mode.startsWith('discard-restore-edit-')) {
            await restoredPeer(h, target, water, ridge, names, draft, finalWords);
            await selectPage(target, water).click();
          }
          if (ordinaryRestore) {
            await lantern(page);
            await editor(page);
            await list(page);
            const restored = await diskLinks(h, page);
            expected = [...book(restored).chapters];
            const originals = expected.filter((id) => id !== water && body(restored, id)?.text === 'Above water');
            const drafts = expected.filter((id) => id !== water && body(restored, id)?.text === draft);
            h.expect(expected.length === 4 && new Set(expected).size === expected.length
              && expected[0] === water && expected.at(-1) === ridge
              && originals.length === 1 && drafts.length === 1
              && expected.indexOf(originals[0]) < expected.indexOf(ridge)
              && expected.indexOf(drafts[0]) < expected.indexOf(ridge)
              && body(restored, water).text === finalWords,
            'Restore lost a planned winner, original page or pending edit');
            for (const id of expected) {
              const row = body(restored, id);
              words.set(id, row.text);
              if (id !== water && id !== ridge) names.set(id, kept);
            }
            const drawing = book(start).drawings?.[water];
            if (drawing) drawings.set(originals[0], drawing);
            active = 'water';
          } else {
            const displaced = (await commits(peer))[0].chapters.find((c) => c.text === 'Above water');
            expected.splice(1, 0, displaced.id);
            names.set(displaced.id, kept);
            words.set(displaced.id, 'Above water');
            const drawing = book(start).drawings?.[water];
            if (drawing) drawings.set(displaced.id, drawing);
            words.set(water, finalWords);
          }
        } else if (mode === 'discard') {
          expected = [ridge]; words.set(water, draft);
        } else if (!ordinaryUndo) {
          const different = mode === 'other';
          if (different) {
            await list(peer);
            await selectPage(peer, ridge).click();
            expected = [ridge];
          }
          const id = different ? ridge : water;
          await (different ? peer.getByRole('textbox', { name: 'Page, ridge' }) : other).fill(reflections);
          await waitText(h, peer, id, reflections);
          const [d] = await commits(peer);
          h.expect(d.story.rev === book(start).rev && d.chapters[0].text === reflections
            && d.chapters[0].id === id, 'peer edit changed the order revision');
          words.set(id, reflections);
          if (readFailure) expected = [water, ridge];
        }
        if (!backup) await peer.close();
        await page.bringToFront();
        if (backup) {
          await close(page);
          await closeEditor(page);
          const source = await diskLinks(h, page);
          const actual = await crystal(h, page, mode);
          verify(actual);
          const afterExport = await diskLinks(h, page);
          h.expect(same(source.stories, afterExport.stories) && same(source.art, afterExport.art)
            && (mode !== 'backup-first' || body(actual, water)?.text === reflections),
          'Save Crystal changed the source disk or missed the pending edit');
          await peer.close();
          await profile(h, async (fresh) => {
            await bring(h, fresh, actual, 'transfer');
            await freshPath(h, fresh, verify, expected, names, 'transfer', true);
            await fresh.reload();
            await h.reachHub(fresh);
            await freshPath(h, fresh, verify, expected, names, 'cold');
          });
          return;
        }
        if (overlap) {
          let observed;
          if (mode === 'overlap-refresh') {
            await button(page, 'Rename ridge').click();
            await page.locator('.st-rename').press('Escape');
            await button(page, 'Rename ' + kept).waitFor();
            await pages(h, page, ['water', kept, 'ridge'], kept);
            const reads = await page.evaluate(() => window.pageReads);
            observed = reads.find((r) => ![water, ridge, notes].includes(r.id) && r.text === undefined)?.id;
            h.expect(observed && reads.some((r) => r.id === water && r.text === reflections)
              && same(await liveWords(h, page, water), [draft]) && (await changes(page)).length === 1,
            'refresh missed the rival or saved early');
          }
          await page.evaluate(() => window.releaseOrder());
          await page.locator('.st-chrow:first-child .st-chrow-t', { hasText: 'ridge' }).waitFor();
          const copy = (await commits(page))[0].chapters.find((c) => c.text === draft);
          h.expect(copy && (!observed || observed === copy.id), 'kept identity changed during Move');
          names.set(copy.id, kept);
          words.set(copy.id, draft);
          expected = [ridge, water, copy.id];
          active = kept;
        } else if (mode !== 'peer') await list(page);
      }
      if (mode !== 'peer') {
        await pages(h, page, expected.map((id) => names.get(id)), active);
        if (continuation) {
          await selectPage(page, water).click();
          const later = mode.includes('restore') ? finalWords : reflections;
          const continued = later + ' Two turned.';
          const current = page.getByRole('textbox', { name: 'Page, water', exact: true });
          await current.waitFor();
          h.expect(await current.inputValue() === later, 'did not open the later page version');
          const before = (await changes(page)).length;
          if (mode.endsWith('-write')) await page.evaluate(() => { window.interrupted = false; });
          await current.fill(continued);
          words.set(water, continued);
          if (mode.endsWith('-write')) {
            await saved(page);
            const write = (await changes(page)).slice(before).at(-1);
            h.expect(write.type === 'complete' && same(write.story.chapters, expected)
              && write.chapters.some((c) => c.id === water && c.text === continued),
              'working continuation did not save the current identity');
          } else {
            await page.locator('.st-state.is-off').waitFor();
            const write = (await changes(page)).slice(before).at(-1);
            h.expect(write.type === 'abort' && write.chapters[0].id === water
              && write.chapters[0].text === continued, 'interrupted continuation used the wrong identity');
          }
          active = 'water';
          await list(page);
          await pages(h, page, expected.map((id) => names.get(id)), 'water');
        }
        await close(page);
      }
      const field = page.getByRole('textbox', { name: 'Page, ' + active, exact: true });
      h.expect(await field.inputValue() === words.get(active), 'wrong active words');
      if (active !== kept) {
        await h.poll(page, () => page.locator('.st-pic-thumb img[src]').evaluate(thumbnailInk),
          (ink) => same(ink, signature(active === 'water' ? mint : blue)), 'wrong active illustration');
      }
      if (!overlap) {
        if (mode === 'discard-peer' || mode === 'restore' || continuation) {
          const reads = (await changes(page)).length;
          await closeEditor(page);
          await verifyFiles(h, page, verify, 'pending');
          h.expect(await (await editor(page)).inputValue() === words.get(water), 'reopened the removed draft');
          h.expect((await changes(page)).length === reads, 'reading triggered recovery');
        }
        if (continuation && mode.endsWith('-write')) {
          await saved(page);
        } else if (mode === 'move-undo-recover' || undoRecover) {
          await saved(page);
        } else {
          await page.locator('.st-state.is-off').waitFor();
          h.expect(!(await commits(page)).length, 'recovered before the chosen save');
        }
        await page.evaluate(() => { window.interrupted = false; });
        if (mode === 'peer') {
          await field.fill(finalWords);
          await waitText(h, page, ridge, finalWords);
          words.set(ridge, finalWords);
        } else {
          wanted = rename;
          const before = (await changes(page)).length;
          await renameBook(page, wanted);
          const recovery = (await changes(page)).slice(before).at(-1);
          const current = await diskLinks(h, page);
          h.expect(recovery.type === 'complete' && recovery.story.title === wanted
            && same(recovery.story.chapters, expected) && same(book(current).chapters, expected)
            && (mode !== 'read-failure-title' || recovery.chapters.some((c) => c.id === water
              && c.text === 'Above water') && body(current, water)?.text === 'Above water')
            && expected.every((id) => body(current, id)?.text === words.get(id)),
          'title recovery lost the chosen chapter version');
        }
      }
      await saved(page);
      const writes = await commits(page);
      const first = writes.at(-1);
      const disk = await diskLinks(h, page);
      h.expect(same(first.story, book(disk)) && first.chapters.every((c) => same(c, body(disk, c.id)))
        && same(first.story.chapters, expected) && first.story.title === wanted, 'wrong first recovery');
      for (const id of words.keys()) h.expect(!(await liveWords(h, page, id)).length, 'left a recovery mirror');
      await downloadText(h, page, wanted, expected.map((id) => [names.get(id), words.get(id)]));
    }
    verify(await diskLinks(h, page));
    if (!peer.isClosed()) await peer.close();
    await closeEditor(page);
    const actual = await verifyFiles(h, page, verify, 'first');
    await page.reload();
    await h.reachHub(page);
    const cold = await diskLinks(h, page);
    verify(cold);
    h.expect(mode !== 'read-failure-title' || body(cold, water)?.text === 'Above water',
      'cold reopen lost the retained off-list words');
    await verifyFiles(h, page, verify, 'cold');
    await profile(h, async (fresh) => {
      await bring(h, fresh, actual, 'transfer');
      verify(await diskLinks(h, fresh));
      await verifyFiles(h, fresh, verify, 'fresh');
    });
  });
}

export const scenarios = {
  'retreat-return-peer': (h) => returning(h, 'peer'),
  'retreat-return-other': (h) => returning(h, 'other'),
  'retreat-return-move': (h) => returning(h, 'move'),
  'retreat-return-move-undo': (h) => returning(h, 'move-undo'),
  'retreat-return-move-undo-revert': (h) => returning(h, 'move-undo-revert'),
  'retreat-return-move-undo-recover': (h) => returning(h, 'move-undo-recover'),
  'retreat-return-ridge': (h) => returning(h, 'ridge'),
  'retreat-return-water': (h) => returning(h, 'water'),
  'retreat-return-undo': (h) => returning(h, 'undo'),
  'retreat-return-plain-undo': (h) => returning(h, 'plain-undo'),
  'retreat-return-plain-undo-revert': (h) => returning(h, 'plain-undo-revert'),
  'retreat-return-plain-undo-recover': (h) => returning(h, 'plain-undo-recover'),
  'retreat-return-discard': (h) => returning(h, 'discard'),
  'retreat-return-discard-peer': (h) => returning(h, 'discard-peer'),
  'retreat-return-discard-peer-edit-failed': (h) => returning(h, 'discard-peer-edit-failed'),
  'retreat-return-discard-peer-edit-write': (h) => returning(h, 'discard-peer-edit-write'),
  'retreat-return-discard-restore-edit-failed': (h) => returning(h, 'discard-restore-edit-failed'),
  'retreat-return-discard-restore-edit-write': (h) => returning(h, 'discard-restore-edit-write'),
  'retreat-return-restore': (h) => returning(h, 'restore'),
  'retreat-return-read-failure': (h) => returning(h, 'read-failure'),
  'retreat-return-read-failure-title': (h) => returning(h, 'read-failure-title'),
  'retreat-return-restore-pending': (h) => returning(h, 'restore-pending'),
  'retreat-return-backup-first': (h) => returning(h, 'backup-first'),
  'retreat-return-backup-control': (h) => returning(h, 'backup-control'),
  'retreat-return-overlap-refresh': (h) => returning(h, 'overlap-refresh'),
  'retreat-return-overlap': (h) => returning(h, 'overlap'),
  'retreat-return-title': (h) => returning(h, 'title'),
  'retreat-return-title-local': (h) => returning(h, 'title-local'),
  'retreat-order-remove': (h) => order(h, 'remove'),
  'retreat-order-move': (h) => order(h, 'move'),
  'retreat-order-direct': (h) => order(h, 'direct'),
  'retreat-order-no-rename': (h) => order(h, 'no-rename'),
  'retreat-order-undo': (h) => order(h, 'undo'),
  'retreat-order-new-words': (h) => order(h, 'new-words'),
  'retreat-order-new-words-failed': (h) => order(h, 'new-words-failed'),
  'retreat-order-reverse': (h) => order(h, 'reverse'),
  'retreat-order-addition': (h) => order(h, 'addition'),
  'retreat-order-drop-original': (h) => order(h, 'drop-kept-original'),
  'retreat-order-move-kept': (h) => order(h, 'move-kept'),
  'retreat-order-restore-moved': (h) => order(h, 'restore-moved'),
  'retreat-order-restore': (h) => order(h, 'restore'),
};
