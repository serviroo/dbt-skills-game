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
  await page.locator('.st-chbtn').click();
  await page.locator('.st-chrow-b[aria-current="true"]').waitFor();
};

async function pages(h, page, names, current) {
  h.expect(same(await page.locator('.st-chrow-t').allTextContents(), names)
    && await page.locator('.is-cur .st-chrow-t').textContent() === current, 'wrong list or active chapter');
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
    const events = window.changes = [];
    window.interrupted = fail;
    const pending = new WeakMap();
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

const changes = (page) => page.evaluate(() => JSON.parse(JSON.stringify(window.changes)));
const commits = async (page) => (await changes(page)).filter((e) => e.type === 'complete');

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

export const scenarios = {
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
