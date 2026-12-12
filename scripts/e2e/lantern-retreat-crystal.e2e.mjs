import fs from 'node:fs';
import path from 'node:path';
import { inkAt, line, pick } from './art-eraser-glow.e2e.mjs';
import { holdToast, resume } from './clock.mjs';
import { route } from './first-actions.e2e.mjs';
import { button, enter, ok, otherTab, seeded, spot, stored } from './lantern-retreat.e2e.mjs';
import { crystal, restore, settings } from './newer-save-safety.e2e.mjs';
import { onDisk } from './storage-never-answers.e2e.mjs';

const revision = (m) => `${m.rev}@${m.updated}`;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const across = (page, y) => line(page, [0.2, y], [0.8, y]);
const promptText = (page) => page.locator('.dq-prompt-t').textContent();
const lantern = (page) => button(page, 'Lantern').click();
const viewport = { width: 520, height: 940 };

async function records(h, page) {
  const db = `${h.SAVE}.art`;
  const pages = await onDisk(page, db, 'meta', 'getAll');
  for (const m of pages) m.strokes = await onDisk(page, db, 'strokes', 'get', m.id);
  return pages;
}

async function onlyPage(h, page, previous) {
  const all = await records(h, page);
  h.expect(all.length === 1, `expected one saved drawing, found ${all.length}`);
  const [m] = all;
  const before = previous?.strokes ?? [];
  h.expect(m.strokes.length === before.length + 1 && same(m.strokes.slice(0, -1), before), 'the saved ink changed');
  if (previous) {
    h.expect(m.id === previous.id && m.from.includes(revision(previous)) && m.updated > previous.updated,
      'the edit did not advance the opened page');
  }
  h.expect(!(await onDisk(page, `${h.SAVE}.art`, 'drafts', 'getAll')).length, 'a saved draft remained');
  return m;
}

async function ready(h, page) {
  await page.locator('.dq-ink-stage:not([inert]) .dq-ink-live').waitFor();
  await h.settled(page, '.dq-ink-live');
}

async function changePrompt(page) {
  const was = await promptText(page);
  for (let i = 0; i < 3; i++) {
    await button(page, 'Another prompt').click();
    const text = await promptText(page);
    if (text !== was && !text.endsWith('on an adventure.')) return text;
  }
  throw new Error('Another prompt did not offer a different drawing');
}

async function start(h, page, free = false) {
  await h.reachHub(page);
  await page.locator('.dq-tile--art').click();
  await page.getByRole('button', { name: /^Draw today/ }).click();
  await ready(h, page);
  const initial = await promptText(page);
  const prompt = free ? undefined : await changePrompt(page);
  if (free) await button(page, 'No prompt').click();
  await across(page, 0.25);
  await button(page, 'Save').click();
  await page.getByText('Saved in your Art room.').waitFor();
  const m = await onlyPage(h, page);
  h.expect(initial && prompt !== initial && m.prompt === prompt, 'first save used the wrong prompt');
  return m;
}

async function view(h, page, m) {
  await page.locator(`.dq-galitem[data-piece="${m.id}"]`).click();
  h.expect(await page.locator('.dq-piece-prompt').textContent() === (m.prompt ?? 'A free page.'),
    'the viewer showed another prompt');
}

async function edit(h, page) {
  await button(page, 'Keep drawing').click();
  await ready(h, page);
}

async function secondEditor(h, ctx, errors, m) {
  const other = await otherTab(h, ctx, errors);
  await h.reachHub(other);
  await other.locator('.dq-tile--art').click();
  await view(h, other, m);
  await edit(h, other);
  await pick(other, 'Mint ink');
  return other;
}

async function saveAgain(page) {
  await button(page, 'Save').click();
  await page.getByText('Saved again.', { exact: true }).waitFor();
}

async function safe(page) {
  await page.locator('.dq-top .dq-safe').click();
  await route(page, 'safe');
}

async function back(h, page) {
  await page.goBack();
  await ready(h, page);
}

async function abortStroke(h, page, id, write = false) {
  await page.evaluate(({ db, id, write }) => {
    const op = write ? 'put' : 'get';
    const original = IDBObjectStore.prototype[op];
    window.strokeAborted = false;
    IDBObjectStore.prototype[op] = function (...args) {
      const request = original.apply(this, args);
      const tx = this.transaction;
      if (tx.db.name === db && this.name === 'strokes' && args.at(-1) === id
        && tx.mode === (write ? 'readwrite' : 'readonly')) {
        IDBObjectStore.prototype[op] = original;
        tx.addEventListener('abort', (e) => { window.strokeAborted = e.isTrusted; });
        tx.abort();
      }
      return request;
    };
  }, { db: `${h.SAVE}.art`, id, write });
}

async function freePage(h, free) {
  const { page, ctx, errors } = await h.open(seeded(h), '?mute', viewport);
  try {
    const first = await start(h, page, free);
    await button(page, 'Art room').click();
    await view(h, page, first);
    await edit(h, page);
    if (!free) {
      await button(page, 'No prompt').click();
      await safe(page);
      await back(h, page);
    }
    const unprompted = await button(page, 'Show a prompt').isVisible();
    h.expect(await inkAt(page, 600, 400), 'the free page lost its ink');
    await across(page, 0.5);
    await saveAgain(page);
    const second = await onlyPage(h, page, first);
    h.expect(unprompted && second.prompt === undefined, 'the editor or Save supplied a prompt on a free page');
    await button(page, 'Art room').click();
    await view(h, page, second);
    await edit(h, page);
    h.expect(await button(page, 'Show a prompt').isVisible(), 'Keep drawing added a prompt');
    ok(h, errors);
  } finally {
    await ctx.close();
  }
}

export const scenarios = {
  'retreat-drawing-saved-free-page': (h) => freePage(h, true),
  'retreat-drawing-no-prompt-through-support': (h) => freePage(h, false),

  async 'retreat-drawing-interrupted-read'(h) {
    const { page, ctx, errors } = await h.open(seeded(h), '?mute', viewport);
    try {
      const first = await start(h, page);
      await button(page, 'Art room').click();
      await view(h, page, first);
      for (const via of ['retry', 'support']) {
        await abortStroke(h, page, first.id);
        await button(page, 'Keep drawing').click();
        await page.locator('.dq-cant').waitFor();
        await page.waitForFunction(() => window.strokeAborted);
        if (via === 'retry') {
          await button(page, 'Try again').click();
          await ready(h, page);
        } else {
          await safe(page);
          await back(h, page);
        }
        h.expect(await promptText(page) === first.prompt && await inkAt(page, 600, 400),
          `${via} lost the saved prompt or ink`);
        h.expect(same(await onlyPage(h, page), first), 'recovery changed the saved drawing');
        if (via === 'retry') await lantern(page);
      }
      await across(page, 0.5);
      await saveAgain(page);
      const next = await onlyPage(h, page, first);
      h.expect(next.prompt === first.prompt, 'the next save overwrote the prompt');
      await button(page, 'Art room').click();
      await view(h, page, next);
      await page.reload();
      await enter(h, page);
      await spot(page, 'gallery');
      await button(page, 'Another idea').first().click();
      const idea = await page.locator('.rt-prompts .rt-prompt').first().textContent();
      await button(page, 'Draw this').click();
      await ready(h, page);
      await safe(page);
      await back(h, page);
      h.expect(await promptText(page) === idea, 'Back lost the supplied Gallery prompt');
      ok(h, errors);
    } finally {
      await ctx.close();
    }
  },

  async 'retreat-drawing-reopens-newer-revision'(h) {
    const { page, ctx, errors } = await h.open(seeded(h), '?mute', viewport);
    try {
      const first = await start(h, page);
      await button(page, 'Art room').click();
      await view(h, page, first);
      await edit(h, page);
      await safe(page);
      const other = await secondEditor(h, ctx, errors, first);
      const prompt = await changePrompt(other);
      await across(other, 0.5);
      await saveAgain(other);
      const second = await onlyPage(h, other, first);
      h.expect(prompt !== first.prompt && second.prompt === prompt, 'the second prompt was not saved');
      await page.bringToFront();
      await back(h, page);
      const caption = await promptText(page);
      h.expect(await inkAt(page, 600, 400) && await inkAt(page, 600, 800), 'Back lost the newer ink');
      await pick(page, 'Violet glow ink');
      await across(page, 0.75);
      await button(page, 'Save').click();
      await page.locator('.dq-tools-saved').waitFor();
      const third = await onlyPage(h, page, second);
      h.expect(caption === prompt && third.prompt === prompt && third.strokes[2].i === 2,
        'Back or the third save lost the new prompt or ink');
      for (const tab of [page, other]) {
        await button(tab, 'Art room').click();
        await view(h, tab, third);
        await edit(h, tab);
        for (const y of [400, 800, 1200]) h.expect(await inkAt(tab, 600, y), 'a reopened stroke was missing');
      }
      ok(h, errors);
    } finally {
      await ctx.close();
    }
  },

  async 'retreat-drawing-keeps-conflicting-ink'(h) {
    const { page, ctx, errors } = await h.open(seeded(h), '?mute', viewport);
    try {
      const first = await start(h, page);
      const other = await secondEditor(h, ctx, errors, first);
      await page.bringToFront();
      await pick(page, 'Violet glow ink');
      await across(page, 0.75);
      await abortStroke(h, page, first.id, true);
      await button(page, 'Save').click();
      await page.getByText(/isn.t keeping drawings/).waitFor();
      await button(page, 'Save image').waitFor();
      h.expect(await page.evaluate(() => window.strokeAborted), 'the write did not fail');
      await safe(page);
      const prompt = await changePrompt(other);
      await across(other, 0.5);
      await saveAgain(other);
      const [remote] = await records(h, other);
      h.expect(remote.prompt === prompt && remote.strokes[1].i === 3, 'the second tab did not save mint');
      await back(h, page);
      h.expect(await inkAt(page, 600, 1200) && !await inkAt(page, 600, 800) && await promptText(page) === first.prompt,
        'Back combined different edits');
      await button(page, 'Save').click();
      await page.getByText(/kept as its own page/).waitFor();
      const pages = await records(h, page);
      const copy = pages.find((m) => m.id !== first.id);
      h.expect(pages.length === 2 && same(pages.find((m) => m.id === first.id), remote)
        && copy.prompt === first.prompt && copy.strokes.length === 2 && copy.strokes[1].i === 2
        && !copy.from.includes(revision(remote)), 'a conflicting draft replaced or claimed the later edit');
      ok(h, errors);
    } finally {
      await ctx.close();
    }
  },

  'retreat-crystal-imported-clock': (h) => clock(h, 'imported-clock'),
  'retreat-crystal-ordered-stamps': (h) => clock(h, 'ordered-stamps'),
  'retreat-crystal-date-limit': (h) => clock(h, 'date-limit'),
  'retreat-crystal-wall-during-edit': (h) => wall(h, false),
  'retreat-crystal-clear-backup-during-edit': (h) => wall(h, true),
};

async function senses(h, page) {
  await enter(h, page);
  await spot(page, 'senses');
}

async function add(page, text) {
  await page.getByRole('textbox', { name: 'Something you like to look at' }).fill(text);
  await button(page, 'Add').click();
  await button(page, `Remove ${text}`).waitFor();
}

async function clock(h, name) {
  const source = await h.open(seeded(h));
  let file;
  try {
    await senses(h, source.page);
    await add(source.page, 'Silver lake');
    await add(source.page, 'Blue hill');
    await lantern(source.page);
    file = await crystal(h, source.page, name);
    ok(h, source.errors);
  } finally {
    await source.ctx.close();
  }
  const { kit, gone, view, hung, path, walk } = file.retreat;
  const silver = kit.find((row) => row.text === 'Silver lake');
  const blue = kit.find((row) => row.text === 'Blue hill');
  const ordered = name === 'ordered-stamps';
  silver.at = name === 'date-limit' ? 8_639_999_999_999_999 : 2 ** 53;
  if (ordered) {
    gone[silver.id] = Number.MAX_SAFE_INTEGER;
    gone[blue.id] = blue.at = 2 ** 54;
    view.at = 2 ** 55;
    hung.at = 2 ** 56;
    path.at = 2 ** 57;
    walk.at = Number.MAX_VALUE;
  }
  const { page, ctx, errors } = await h.open(seeded(h));
  try {
    await restore(h, page, file);
    const initial = await stored(h, page);
    const row = (r) => r.kit.find((x) => x.id === silver.id);
    if (ordered) {
      const stamps = [initial.gone[silver.id], row(initial).at, initial.gone[blue.id], initial.view.at,
        initial.hung.at, initial.path.at, initial.walk.at];
      h.expect(!initial.kit.some((x) => x.id === blue.id)
        && stamps.every((t, i) => Number.isSafeInteger(t) && (!i || t > stamps[i - 1])),
        'the import collapsed distinct stamps or changed a deletion tie');
      await restore(h, page, file);
      const exported = await crystal(h, page, 'ordered-repeated');
      h.expect(same(await stored(h, page), initial) && same({ ...exported.retreat, afterClear: null }, initial),
        'the next Restore or download changed revision order');
    } else h.expect(initial.kit.find((x) => x.id === blue.id).at === blue.at, 'an ordinary stamp changed');
    await lantern(page);
    await senses(h, page);
    const other = await otherTab(h, ctx, errors);
    await senses(h, other);
    const remove = (tab) => button(tab, 'Remove Silver lake');
    await remove(other).waitFor();
    await other.evaluate(({ key, id }) => {
      window.addEventListener('storage', (e) => {
        if (e.key !== key || !e.isTrusted) return;
        const r = JSON.parse(e.newValue);
        if (!r.kit.some((x) => x.id === id)) window.removedAt = r.gone[id];
      });
    }, { key: `${h.SAVE}.retreat`, id: silver.id });
    await holdToast(h, page, () => remove(page).click());
    await remove(other).waitFor({ state: 'hidden' });
    const removed = (await stored(h, other)).gone[silver.id];
    h.expect(removed && await other.evaluate(() => window.removedAt) === removed, 'B missed the removal');
    await button(page, 'Undo').click();
    await resume(page);
    await remove(other).waitFor();
    const restored = row(await stored(h, other)).at;
    await add(other, 'Pine path');
    await button(page, 'Remove Pine path').waitFor();
    const added = (await stored(h, page)).kit.find((x) => x.text === 'Pine path').at;
    h.expect(removed > row(initial).at && restored > removed && added > restored && Number.isSafeInteger(added),
      'Remove, Undo and Add did not each advance the clock');
    for (const tab of [page, other]) {
      await tab.reload();
      await senses(h, tab);
      const names = await tab.locator('.rt-kit-t').allTextContents();
      const saved = await stored(h, tab);
      h.expect(names.join() === (ordered ? 'Silver lake,Pine path' : 'Silver lake,Blue hill,Pine path')
        && row(saved).at === restored && saved.kit.find((x) => x.text === 'Pine path').at === added,
        'the restored row or subsequent write changed on reload');
    }
    if (name === 'date-limit') {
      await button(page, 'Move Blue hill up').click();
      await button(other, 'Move Silver lake up').waitFor();
      const moved = await stored(h, other);
      const at = row(moved).at;
      h.expect(Number.isSafeInteger(at) && at > added && moved.kit.find((x) => x.id === blue.id).at === at
        && moved.kit.find((x) => x.text === 'Pine path').at === added, 'the next edit reused a revision after reload');
      await lantern(other);
      const backup = await crystal(h, other, 'after-date-limit');
      const fresh = await h.open(seeded(h));
      try {
        await restore(h, fresh.page, backup);
        h.expect(same((await stored(h, fresh.page)).kit, moved.kit), 'the backup renumbered the edited rows');
        ok(h, fresh.errors);
      } finally {
        await fresh.ctx.close();
      }
    }
    ok(h, errors);
  } finally {
    await ctx.close();
  }
}

async function holdDrafts(h, page, first) {
  await page.evaluate(({ db, key, id, rev }) => {
    const get = IDBObjectStore.prototype.get;
    const all = IDBObjectStore.prototype.getAll;
    const seen = new Set();
    IDBObjectStore.prototype.get = function (...args) {
      const request = get.apply(this, args);
      if (this.transaction.db.name === db && args[0] === id && this.transaction.mode === 'readonly') {
        request.addEventListener('success', () => {
          if (this.name === 'meta' && request.result.rev === rev) seen.add('meta');
          if (this.name === 'strokes' && request.result.length === 1) seen.add('strokes');
        });
      }
      return request;
    };
    IDBObjectStore.prototype.getAll = function (...args) {
      const request = all.apply(this, args);
      const tx = this.transaction;
      if (tx.db.name === db && this.name === 'drafts' && tx.mode === 'readonly' && seen.size === 2) {
        IDBObjectStore.prototype.get = get;
        IDBObjectStore.prototype.getAll = all;
        const complete = tx.oncomplete;
        tx.oncomplete = (event) => {
          window.held = event.isTrusted;
          window.addEventListener('storage', function changed(e) {
            if (e.key !== key || !e.isTrusted) return;
            const wall = JSON.parse(e.newValue).hung;
            if (!wall.versions?.[id] || wall.versions[id].startsWith(rev + '@')) return;
            window.removeEventListener('storage', changed);
            window.releasedBy = wall.versions[id];
            complete.call(tx, event);
          });
        };
      }
      return request;
    };
  }, { db: `${h.SAVE}.art`, key: `${h.SAVE}.retreat`, id: first.id, rev: first.rev });
}

async function checkWall(h, file, versions) {
  const { hung } = file.retreat;
  const [m] = file.art;
  const match = versions.find((v) => revision(v) === revision(m));
  h.expect(!file.incomplete && file.art.length === 1 && match?.id === m.id && same(m.strokes, match.strokes)
    && hung.ids.length === 1 && hung.ids[0] === m.id && hung.versions[m.id] === revision(m),
    'the backup did not pair the hung revision with its strokes');
  const { page, ctx, errors } = await h.open(seeded(h));
  try {
    await restore(h, page, file);
    await restore(h, page, file);
    await lantern(page);
    await enter(h, page);
    await spot(page, 'gallery');
    await page.locator(`.rt-wall [data-item="w${m.id}"]`).waitFor();
    const pages = await records(h, page);
    h.expect(pages.length === 1 && pages[0].id === m.id && revision(pages[0]) === revision(m)
      && same(pages[0].strokes, m.strokes) && same((await stored(h, page)).hung, hung),
      'the restored drawing or wall changed');
    ok(h, errors);
  } finally {
    await ctx.close();
  }
}

async function wall(h, clear) {
  const { page, ctx, errors } = await h.open(seeded(h), '?mute', viewport);
  try {
    const first = await start(h, page);
    await lantern(page);
    await page.locator('.dq-artroom').waitFor();
    await lantern(page);
    await enter(h, page);
    await spot(page, 'gallery');
    await page.getByRole('button', { name: /^Hang / }).click();
    await page.locator(`.rt-wall [data-item="w${first.id}"]`).waitFor();
    await lantern(page);
    await settings(h, page);
    const other = await secondEditor(h, ctx, errors, first);
    await holdDrafts(h, page, first);
    const download = page.waitForEvent('download', { timeout: 15000 });
    await button(page, clear ? 'Back up, then clear' : 'Save Crystal').click();
    await page.waitForFunction(() => window.held);
    await across(other, 0.5);
    await saveAgain(other);
    const second = await onlyPage(h, other, first);
    const name = clear ? 'wall-clear' : 'wall-save';
    const target = path.join(h.out, name + '.json');
    await (await download).saveAs(target);
    h.expect(await page.evaluate(() => window.releasedBy) === revision(second), 'the edit missed the export');
    if (clear) await button(page, 'Keep everything').click();
    const crossing = JSON.parse(fs.readFileSync(target, 'utf8'));
    const settled = await crystal(h, page, name + '-settled');
    await checkWall(h, settled, [second]);
    await checkWall(h, crossing, [first, second]);
    await abortStroke(h, page, first.id);
    if (clear) {
      await button(page, 'Back up, then clear').click();
      await page.getByText(/nothing was cleared/i).waitFor();
      h.expect(!await page.locator('.dq-clear.is-asking').count(), 'an incomplete backup allowed clearing');
    } else {
      const broken = await crystal(h, page, name + '-incomplete');
      h.expect(broken.incomplete, 'an unreadable drawing produced a complete download');
      await page.getByText(/This Save Crystal is incomplete/).waitFor();
    }
    h.expect(await page.evaluate(() => window.strokeAborted) && same(await records(h, page), [second]),
      'the failed read missed its target or altered the drawing');
    ok(h, errors);
  } finally {
    await ctx.close();
  }
}
