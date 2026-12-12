import fs from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { inkAt, line, pick } from './art-eraser-glow.e2e.mjs';
import { holdToast, resume, runFor } from './clock.mjs';
import { returning, route } from './first-actions.e2e.mjs';
import { button, enter, ok, otherTab, seeded, spot, stored } from './lantern-retreat.e2e.mjs';
import { crystal, restore, settings } from './newer-save-safety.e2e.mjs';
import { onDisk } from './storage-never-answers.e2e.mjs';

const revision = (m) => `${m.rev}@${m.updated}`;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const across = (page, y) => line(page, [0.2, y], [0.8, y]);
const promptText = (page) => page.locator('.dq-prompt-t').textContent();
const lantern = (page) => button(page, 'Lantern').click();
const viewport = { width: 520, height: 940 };
export { abortStroke, across, edit, lantern, records, revision, saveAgain, start, view, viewport };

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

export async function paintWater(h, page, water, fail) {
  await page.locator('.dq-tile--art').click();
  await view(h, page, water);
  await edit(h, page);
  await pick(page, 'Violet glow ink');
  await across(page, 0.75);
  const drafts = () => onDisk(page, h.SAVE + '.art', 'drafts', 'getAll');
  const autosaved = await h.poll(page, drafts, (rows) => rows.some((d) =>
    d.editId === water.id && d.strokes.at(-1).i === 2), 'violet was not autosaved before Save');
  const wet = autosaved.find((d) => d.strokes.at(-1).i === 2);
  h.expect(isDeepStrictEqual(wet.bases, [revision(water)])
    && isDeepStrictEqual(wet.strokes.slice(0, water.n), water.strokes), 'wrong ink before Save');
  if (fail) {
    await abortStroke(h, page, { ink: 2 }, true);
    await button(page, 'Save').click();
    await page.getByText(/isn.t keeping drawings/).waitFor();
    await button(page, 'Save image').waitFor();
    h.expect(await page.evaluate(() => window.strokeAborted), 'violet unexpectedly reached disk');
  } else await saveAgain(page);
  await lantern(page);
  await page.locator('.dq-piece').waitFor();
  await lantern(page);
  await page.locator('.dq-artroom').waitFor();
  await lantern(page);
  return wet;
}

async function safe(page) {
  await page.locator('.dq-top .dq-safe').click();
  await route(page, 'safe');
}

async function back(h, page) {
  await page.goBack();
  await ready(h, page);
}

async function abortStroke(h, page, id, write = false, repeat = false) {
  await page.evaluate(({ db, id, write, repeat }) => {
    const op = write ? 'put' : 'get';
    const original = IDBObjectStore.prototype[op];
    window.strokeAborted = false;
    IDBObjectStore.prototype[op] = function (...args) {
      const request = original.apply(this, args);
      const tx = this.transaction;
      if (tx.db.name === db && this.name === 'strokes'
        && (typeof id === 'string' ? args.at(-1) === id : args[0].at(-1)?.i === id.ink)
        && tx.mode === (write ? 'readwrite' : 'readonly')) {
        if (!repeat) IDBObjectStore.prototype[op] = original;
        tx.addEventListener('abort', (e) => { window.strokeAborted = e.isTrusted; });
        tx.abort();
      }
      return request;
    };
  }, { db: `${h.SAVE}.art`, id, write, repeat });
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
  'retreat-drawing-prompt-only-save': (h) => promptOnly(h, false),
  'retreat-drawing-prompt-only-conflict': (h) => promptOnly(h, true),
  'retreat-crystal-prompt-drafts': promptDrafts,
  'retreat-drawing-long-family-ids': longIds,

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
  'retreat-crystal-marked-clock': (h) => clock(h, 'marked-clock', 8.64e15),
  'retreat-crystal-marked-before-limit': (h) => clock(h, 'marked-before-limit', 8.64e15 - 1),
  'retreat-crystal-clock-headroom': (h) => clock(h, 'headroom', Number.MAX_SAFE_INTEGER - 2 ** 32),
  'retreat-crystal-wall-during-edit': (h) => wall(h, false),
  'retreat-crystal-clear-backup-during-edit': (h) => wall(h, true),
  'retreat-crystal-wall-during-read': (h) => movingWall(h, 1, false),
  'retreat-crystal-wall-moves-twice': (h) => movingWall(h, 2, false),
  'retreat-crystal-clear-wall-moves-twice': (h) => movingWall(h, 2, true),
  'retreat-crystal-restore-during-backup': displaced,
  'retreat-crystal-live-no-prompt': (h) => livePrompt(h, 'No prompt'),
  'retreat-crystal-live-show-prompt': (h) => livePrompt(h, 'Show a prompt'),
  'retreat-crystal-live-another-prompt': (h) => livePrompt(h, 'Another prompt'),
};

async function promptOnly(h, conflict) {
  const { page, ctx, errors } = await h.open(seeded(h), '?mute', viewport);
  try {
    const first = await start(h, page);
    const other = conflict && await secondEditor(h, ctx, errors, first);
    await page.bringToFront();
    const choice = conflict ? undefined : await changePrompt(page);
    if (conflict) await button(page, 'No prompt').click();
    await safe(page);
    let remote;
    if (other) {
      const prompt = await changePrompt(other);
      await across(other, 0.5);
      await saveAgain(other);
      [remote] = await records(h, other);
      h.expect(remote.id === first.id && remote.prompt === prompt && remote.strokes[1].i === 3
        && same(remote.strokes.slice(0, -1), first.strokes), 'the other edit did not land on the original');
    }
    await page.bringToFront();
    await back(h, page);
    h.expect(conflict ? await button(page, 'Show a prompt').isVisible() : await promptText(page) === choice,
      'Back lost the prompt choice');
    h.expect(await inkAt(page, 600, 400) && !await inkAt(page, 600, 800), 'Back changed the ink under the choice');
    await button(page, 'Save').click();
    await page.getByText(conflict ? /kept as its own page/ : 'Saved again.').waitFor();
    const all = await records(h, page);
    const saved = all.find((m) => m.id !== remote?.id);
    h.expect(saved && saved.prompt === choice && same(saved.strokes, first.strokes)
      && saved.from.includes(revision(first)),
      'the prompt edit lost its ink or base');
    if (remote) {
      h.expect(all.length === 2 && same(all.find((m) => m.id === remote.id), remote)
        && !saved.from.includes(revision(remote)), 'the prompt edit replaced or claimed the other version');
    } else h.expect(all.length === 1 && saved.id === first.id, 'an uncontested choice split the page');
    h.expect(!(await onDisk(page, `${h.SAVE}.art`, 'drafts', 'getAll')).length, 'a saved prompt left a draft');
    for (const tab of [page, other].filter(Boolean)) {
      await button(tab, 'Art room').click();
      await view(h, tab, tab === other ? remote : saved);
    }
    ok(h, errors);
  } finally {
    await ctx.close();
  }
}

async function promptDrafts(h) {
  const { page, ctx, errors } = await h.open(seeded(h), '?mute', viewport);
  let file;
  try {
    const first = await start(h, page);
    const other = await secondEditor(h, ctx, errors, first);
    const prompt = await changePrompt(other);
    await safe(other);
    await button(page, 'No prompt').click();
    await safe(page);
    const settingsTab = await otherTab(h, ctx, errors);
    file = await crystal(h, settingsTab, 'two-choices');
    h.expect(!file.incomplete && file.drafts.length === 2 && [null, prompt].every((choice) =>
      file.drafts.some((d) => d.editId === first.id && d.prompt === choice && same(d.strokes, first.strokes)
        && same(d.bases, [revision(first)]))), 'the backup lost a prompt choice or its ink base');
    ok(h, errors);
  } finally {
    await ctx.close();
  }
  const fresh = await h.open(seeded(h));
  try {
    await restore(h, fresh.page, file);
    await restore(h, fresh.page, file);
    const again = await crystal(h, fresh.page, 'both-choices');
    h.expect(isDeepStrictEqual(again.drafts, file.drafts), 'Restore merged different choices on the same ink');
    ok(h, fresh.errors);
  } finally {
    await fresh.ctx.close();
  }
}

async function longIds(h) {
  const { page, ctx, errors } = await h.open(seeded(h), '?mute', viewport);
  try {
    await start(h, page);
    await lantern(page);
    await page.locator('.dq-artroom').waitFor();
    await lantern(page);
    const file = await crystal(h, page, 'drawing-ids');
    const root = 'a'.repeat(26);
    const target = { ...file.art[0], id: root + '\uffffx', name: 'Blue hills' };
    const strokes = [{ ...target.strokes[0], i: 3 }];
    const sibling = { ...target, id: root + '~s', name: 'Mint valley', rev: 'mint', strokes };
    await restore(h, page, { ...file, art: [target, sibling] });
    const before = await records(h, page);
    await lantern(page);
    await page.locator('.dq-tile--art').click();
    await view(h, page, target);
    await holdToast(h, page, () => button(page, 'Remove').click());
    await button(page, 'Undo').waitFor();
    const card = page.locator(`[data-piece="${target.id}"]`);
    const key = `${h.SAVE}.art.gone.${target.id}`;
    h.expect(!await card.count() && before.length === 3 && await h.ls(page, key), 'the selected drawing did not hide');
    await runFor(page, 6000);
    await resume(page);
    await page.waitForFunction((key) => !localStorage.getItem(key), key);
    const kept = before.filter((m) => m.id !== target.id);
    h.expect(same(await records(h, page), kept) && !await onDisk(page, `${h.SAVE}.art`, 'strokes', 'get', target.id)
      && !await onDisk(page, `${h.SAVE}.art`, 'thumbs', 'get', target.id), 'removal changed the wrong drawing');
    await page.reload();
    await enter(h, page);
    await spot(page, 'gallery');
    await page.locator(`.rt-art [data-item="a${sibling.id}"]`).waitFor();
    h.expect(await page.locator('.rt-art .rt-artcard').count() === 2, 'Gallery brought the drawing back');
    await lantern(page);
    const backup = await crystal(h, page, 'after-removal');
    h.expect(!backup.incomplete && backup.art.length === 2
      && kept.every((m) => backup.art.some((a) => a.id === m.id && same(a.strokes, m.strokes))),
      'the backup changed the remaining drawings');
    await restore(h, page, { ...file, art: [target] });
    await restore(h, page, { ...file, art: [{ ...target, id: root + '~copy' }] });
    h.expect(same(await records(h, page), before), 'repeated restore duplicated a long drawing ID');
    ok(h, errors);
  } finally {
    await ctx.close();
  }
}

async function senses(h, page) {
  await enter(h, page);
  await spot(page, 'senses');
}

async function add(page, text) {
  await page.getByRole('textbox', { name: 'Something you like to look at' }).fill(text);
  await button(page, 'Add').click();
  await button(page, `Remove ${text}`).waitFor();
}

async function clock(h, name, marker) {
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
  if (marker) {
    silver.at = marker;
    file.retreat = { ...file.retreat, clock: marker };
  }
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
    if (name === 'date-limit' || marker) {
      await button(page, 'Move Blue hill up').click();
      await button(other, 'Move Silver lake up').waitFor();
      const moved = await stored(h, other);
      const at = row(moved).at;
      h.expect(Number.isSafeInteger(at) && at > added && moved.kit.find((x) => x.id === blue.id).at === at
        && moved.kit.find((x) => x.text === 'Pine path').at === added, 'the next edit reused a revision after reload');
      await lantern(other);
      const backup = await crystal(h, other, 'after-' + name);
      const fresh = await h.open(seeded(h));
      try {
        await restore(h, fresh.page, backup);
        const imported = await stored(h, fresh.page);
        if (name === 'headroom') {
          const rows = (r) => r.kit.map(({ id, sense, text, place }) => ({ id, sense, text, place }));
          h.expect(row(initial).at === marker && at > marker && row(imported).at < marker
            && same(rows(imported), rows(moved)), 'crossing the portable range changed the rows or left no headroom');
        } else h.expect(same(imported.kit, moved.kit), 'the backup renumbered the edited rows');
        if (marker) {
          const again = await crystal(h, fresh.page, 'again-' + name);
          const top = row(imported).at;
          h.expect(!backup.incomplete && !again.incomplete && same(again.retreat, backup.retreat)
            && isDeepStrictEqual({ ...backup.retreat, afterClear: null }, { ...imported, clock: top })
            && imported.kit.find((x) => x.id === blue.id).at === top
            && imported.gone[silver.id] < imported.kit.find((x) => x.text === 'Pine path').at
            && imported.kit.find((x) => x.text === 'Pine path').at < top
            && (name === 'headroom' || imported.gone[silver.id] === removed),
            'the next download changed the clock, tied stamps or removal');
          await lantern(fresh.page);
          await senses(h, fresh.page);
          await add(fresh.page, 'Cloud');
          const next = await stored(h, fresh.page);
          h.expect(next.kit.find((x) => x.text === 'Cloud').at === top + 1
            && isDeepStrictEqual(next, { ...imported, kit: next.kit, clock: top + 1 }),
            'the next addition did not advance the restored clock');
        }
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

async function holdDrawing(h, page, first) {
  await page.evaluate(({ db, key, id, rev }) => {
    const get = IDBObjectStore.prototype.get;
    const all = IDBObjectStore.prototype.getAll;
    const metadata = new WeakMap();
    IDBObjectStore.prototype.getAll = function (...args) {
      const request = all.apply(this, args);
      const tx = this.transaction;
      if (tx.db.name === db && this.name === 'meta' && tx.mode === 'readonly' && args[0] === undefined) {
        metadata.set(tx, request);
      }
      return request;
    };
    IDBObjectStore.prototype.get = function (...args) {
      const request = get.apply(this, args);
      const tx = this.transaction;
      const rows = metadata.get(tx);
      if (!rows || this.name !== 'strokes' || args[0] !== id) return request;
      IDBObjectStore.prototype.get = get;
      IDBObjectStore.prototype.getAll = all;
      const complete = tx.oncomplete;
      tx.oncomplete = (event) => {
        if (!event.isTrusted) return complete.call(tx, event);
        window.held = { meta: rows.result.find((m) => m.id === id), strokes: request.result };
        const saved = new Promise((resolve) => { window.finishArt = resolve; });
        window.addEventListener('storage', function changed(e) {
          if (e.key !== key || !e.isTrusted || !e.newValue) return;
          const version = JSON.parse(e.newValue).hung.versions?.[id];
          if (!version || version.startsWith(rev + '@')) return;
          window.removeEventListener('storage', changed);
          window.releasedBy = version;
          saved.then(() => complete.call(tx, event));
        });
      };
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

async function hang(h, page, first) {
  await lantern(page);
  await page.locator('.dq-artroom').waitFor();
  await lantern(page);
  await enter(h, page);
  await spot(page, 'gallery');
  await page.getByRole('button', { name: /^Hang / }).click();
  await page.locator(`.rt-wall [data-item="w${first.id}"]`).waitFor();
  await lantern(page);
}

export async function holdArt(h, page, m, op, count = 1) {
  await page.evaluate(({ db, key, id, rev, op, count }) => {
    const original = IDBObjectStore.prototype[op];
    window.artReads = [];
    window.wallMoves = [];
    window.addEventListener('storage', (event) => {
      if (!event.isTrusted || event.key !== key || !event.newValue) return;
      const wall = JSON.parse(event.newValue).hung;
      window.wallMoves.push(wall);
    });
    IDBObjectStore.prototype[op] = function (...args) {
      const request = original.apply(this, args);
      const tx = this.transaction;
      if (tx.db.name !== db || tx.mode !== (op === 'put' ? 'readwrite' : 'readonly')
        || this.name !== (op === 'get' ? 'strokes' : 'meta')) return request;
      if (op === 'get' && args[0] !== id) return request;
      if (op === 'put' && (args[1] !== id || args[0].rev !== rev)) return request;
      const complete = tx.oncomplete;
      tx.oncomplete = (event) => {
        const result = request.result;
        if (!event.isTrusted || (op === 'getAll' && !result.some((x) => x.id === id && x.rev === rev))) {
          return complete.call(tx, event);
        }
        window.artReads.push(result);
        if (window.artReads.length === count) IDBObjectStore.prototype[op] = original;
        window.finishArt = () => {
          delete window.finishArt;
          complete.call(tx, event);
        };
      };
      return request;
    };
  }, { db: `${h.SAVE}.art`, key: `${h.SAVE}.retreat`, id: m.id, rev: m.rev, op, count });
}

const heldArt = (page) => page.waitForFunction(() => !!window.finishArt);
export const releaseArt = (page) => page.evaluate(() => window.finishArt());

async function movingWall(h, count, clear) {
  const { page, ctx, errors } = await h.open(seeded(h), '?mute', viewport);
  try {
    let current = await start(h, page);
    await hang(h, page, current);
    await settings(h, page);
    const other = await secondEditor(h, ctx, errors, current);
    await holdArt(h, page, current, 'get', count);
    const files = [];
    page.on('download', (file) => files.push(file));
    await button(page, clear ? 'Back up, then clear' : 'Save Crystal').click();
    for (let i = 0; i < count; i++) {
      await heldArt(page);
      h.expect(same(await page.evaluate(() => window.artReads.at(-1)), current.strokes),
        'the held read missed the last saved strokes');
      if (i) await pick(other, 'Violet glow ink');
      await across(other, i ? 0.75 : 0.5);
      await button(other, 'Save').click();
      await page.waitForFunction((n) => window.wallMoves.length > n, i);
      await other.locator('.dq-tools-saved').waitFor();
      current = await onlyPage(h, other, current);
      const wall = await page.evaluate(() => window.wallMoves.at(-1));
      h.expect(wall.versions[current.id] === revision(current), 'the next edit missed the pending backup');
      await releaseArt(page);
    }
    if (clear) {
      await page.getByText(/nothing was cleared/i).waitFor();
      h.expect(!files.length && !await page.locator('.dq-clear.is-asking').count()
        && same(await records(h, page), [current]), 'two moves let the clear continue');
    } else {
      await page.getByText(count === 1 ? /Save Crystal downloaded/ : /This Save Crystal is incomplete/).waitFor();
      const file = files[0] ?? await page.waitForEvent('download');
      const target = path.join(h.out, `moving-wall-${count}.json`);
      await file.saveAs(target);
      const download = JSON.parse(fs.readFileSync(target, 'utf8'));
      if (count === 1) await checkWall(h, download, [current]);
      else h.expect(download.incomplete, 'two wall changes still produced a complete backup');
    }
    ok(h, errors);
  } finally {
    await ctx.close();
  }
}

async function sampleArt(h, name, blue) {
  const { page, ctx, errors } = await h.open(seeded(h), '?mute', viewport);
  try {
    if (!blue) await start(h, page);
    else {
      await restore(h, page, blue);
      await lantern(page);
      await page.locator('.dq-tile--art').click();
      await view(h, page, blue.art[0]);
      await edit(h, page);
      await changePrompt(page);
      const mint = name === 'mint';
      await pick(page, mint ? 'Mint ink' : 'Violet glow ink');
      await across(page, mint ? 0.5 : 0.75);
      await saveAgain(page);
      const next = await onlyPage(h, page, blue.art[0]);
      h.expect(next.strokes[1].i === (mint ? 3 : 2), 'the sample has the wrong ink');
      await lantern(page);
      await page.locator('.dq-piece').waitFor();
    }
    if (name === 'mint') await hang(h, page, blue.art[0]);
    else {
      await lantern(page);
      await page.locator('.dq-artroom').waitFor();
      await lantern(page);
    }
    const file = await crystal(h, page, name);
    h.expect(!file.incomplete && file.art.length === 1, 'missing sample art');
    ok(h, errors);
    return file;
  } finally {
    await ctx.close();
  }
}

async function checkDisplaced(h, file, mint, violet) {
  const { hung } = file.retreat;
  const hungPage = file.art.find((m) => m.id === hung.ids[0]);
  h.expect(!file.incomplete && hung.ids.length === 1 && hungPage && hung.versions[hungPage.id] === revision(mint)
    && isDeepStrictEqual({ ...hungPage, id: mint.id }, mint), 'the backup lost the displayed mint version');
  h.expect(violet ? file.art.length === 2 && hungPage.id !== mint.id
    && file.art.some((m) => isDeepStrictEqual(m, violet)) : file.art.length === 1 && hungPage.id === mint.id,
    'the backup split or duplicated the two versions');
  const { page, ctx, errors } = await h.open(seeded(h), '?mute', viewport);
  try {
    await restore(h, page, file);
    await restore(h, page, file);
    const restored = await records(h, page);
    h.expect(restored.length === file.art.length && same((await stored(h, page)).hung, hung)
      && file.art.every((a) => restored.some((m) => m.id === a.id && m.prompt === a.prompt
        && revision(m) === revision(a) && same(m.strokes, a.strokes))), 'Restore changed the drawings or placement');
    await lantern(page);
    await enter(h, page);
    await spot(page, 'gallery');
    await page.locator(`.rt-wall [data-item="w${hungPage.id}"] img`).waitFor();
    h.expect(await page.locator('.rt-art .rt-artcard').count() === file.art.length, 'Gallery lost an edit');
    ok(h, errors);
  } finally {
    await ctx.close();
  }
}

async function displaced(h) {
  const blue = await sampleArt(h, 'blue');
  const mint = await sampleArt(h, 'mint', blue);
  const violet = await sampleArt(h, 'violet', blue);
  const [first] = mint.art;
  const [next] = violet.art;
  h.expect(first.id === next.id && next.updated > first.updated && first.rev !== next.rev,
    'the two edits did not start from the same page in order');
  const { page, ctx, errors } = await h.open(seeded(h), '?mute', viewport);
  try {
    await restore(h, page, mint);
    const other = await otherTab(h, ctx, errors);
    await settings(h, other);
    await other.locator('input[type=file]').setInputFiles({
      name: 'violet.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(violet)),
    });
    const confirm = button(other, 'Restore this Save Crystal');
    await confirm.waitFor();
    await holdArt(h, page, first, 'getAll');
    await holdArt(h, other, next, 'put');
    await button(page, 'Save Crystal').click();
    await heldArt(page);
    await confirm.click();
    await heldArt(other);
    const both = await records(h, other);
    h.expect(both.length === 2 && both.some((m) => m.id !== first.id && revision(m) === revision(first))
      && both.some((m) => m.id === first.id && revision(m) === revision(next)), 'Restore did not move mint');
    const [file] = await Promise.all([page.waitForEvent('download'), releaseArt(page)]);
    const target = path.join(h.out, 'overlapping.json');
    await file.saveAs(target);
    h.expect(same((await stored(h, page)).hung, mint.retreat.hung), 'the wall moved before the download');
    await releaseArt(other);
    await other.locator('.dq-settings [aria-live]').filter({ hasText: /Restored/ }).first().waitFor();
    await page.waitForFunction((id) => window.wallMoves.some((w) => w.ids[0] && w.ids[0] !== id), first.id);
    const settled = await crystal(h, page, 'settled');
    const crossing = JSON.parse(fs.readFileSync(target, 'utf8'));
    await checkDisplaced(h, settled, first, next);
    await checkDisplaced(h, crossing, first, crossing.art.length === 1 ? null : next);
    ok(h, errors);
  } finally {
    await ctx.close();
  }
}

async function wall(h, clear) {
  const { page, ctx, errors } = await h.open(seeded(h), '?mute', viewport);
  try {
    const first = await start(h, page);
    await hang(h, page, first);
    await settings(h, page);
    const other = await secondEditor(h, ctx, errors, first);
    await holdDrawing(h, page, first);
    const download = page.waitForEvent('download', { timeout: 15000 });
    await button(page, clear ? 'Back up, then clear' : 'Save Crystal').click();
    const held = await (await page.waitForFunction(() => window.held)).jsonValue();
    h.expect(revision(held.meta) === revision(first) && same(held.strokes, first.strokes),
      'the pending backup missed the first revision or its ink');
    await across(other, 0.5);
    await saveAgain(other);
    const second = await onlyPage(h, other, first);
    await releaseArt(page);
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

async function livePrompt(h, action) {
  const { page, ctx, errors } = await h.open(returning(h, 0), '?mute', viewport);
  try {
    await h.reachHub(page);
    const [other] = await Promise.all([
      page.waitForEvent('popup'),
      page.evaluate(() => void window.open('/?mute', '_blank', 'popup,width=520,height=940')),
    ]);
    other.on('pageerror', (e) => errors.push(e.message));
    await settings(h, other);
    await page.locator('.dq-tile--art').click();
    await page.getByRole('button', { name: /^Draw today/ }).click();
    await ready(h, page);
    for (const win of [page, other]) {
      await win.evaluate(() => {
        window.stayedVisible = !document.hidden;
        const left = () => { window.stayedVisible = false; };
        document.addEventListener('visibilitychange', left);
        window.addEventListener('pagehide', left);
      });
    }
    const canvas = await page.locator('.dq-ink-live').elementHandle();
    const db = `${h.SAVE}.art`;
    const drafts = (win) => onDisk(win, db, 'drafts', 'getAll');
    const download = async (name) => {
      const file = await crystal(h, other, name);
      for (const win of [page, other]) {
        h.expect(await win.evaluate(() => window.stayedVisible && !document.hidden), 'a window left view');
      }
      h.expect(!file.incomplete && await canvas.isVisible(), 'incomplete backup or the editor closed');
      return file;
    };
    const initial = await promptText(page);
    const show = action === 'Show a prompt';
    if (show) {
      await button(page, 'No prompt').click();
      const blank = await download('blank');
      h.expect(!blank.drafts.length && !blank.art.length, 'a prompt choice saved an empty page');
    }
    const check = async (name, prompt, count, previous, saved) => {
      const matches = (ds) => ds.length === 1 && ds[0].t > (previous?.t ?? 0) && ds[0].strokes.length === count;
      const error = await h.poll(page, () => drafts(other), matches, `${name} did not autosave`, { timeout: 5000 })
        .then(() => null, (e) => e);
      const disk = await drafts(page);
      const file = await download(name);
      h.expect(same(file.drafts, disk) && same(disk, await drafts(other)) && file.drafts[0]?.prompt === prompt,
        `${name} lost the visible choice in storage or the download`);
      if (error) throw error;
      const [d] = disk;
      h.expect(matches(disk) && d.kind === 'today' && same(d, await onDisk(other, db, 'drafts', 'get', d.key))
        && d.editId === saved?.id && same(d.bases, saved && [revision(saved)])
        && same(file.art, saved ? [saved] : []), `${name} changed the ink, attachment or saved page`);
      if (previous) {
        h.expect(d.key === previous.key && same(d.strokes.slice(0, previous.strokes.length), previous.strokes),
          `${name} replaced the draft key or the original strokes`);
      }
      return d;
    };
    await across(page, 0.25);
    const first = await check('blue', show ? null : initial, 1);
    h.expect(first.strokes[0].i === 1 && await inkAt(page, 600, 400), 'the first blue stroke is missing');
    await button(page, action).click();
    const free = action === 'No prompt';
    const choice = free ? null : await promptText(page);
    h.expect(free ? await button(page, 'Show a prompt').isVisible() : show ? choice === initial : choice !== initial,
      'the editor did not change the prompt');
    const edited = await check('choice', choice, 1, first);
    await pick(page, 'Mint ink');
    await across(page, 0.5);
    const mint = await check('mint', choice, 2, edited);
    h.expect(mint.strokes[1].i === 3, 'the ordinary ink edit missed the draft');
    await button(page, 'Save').click();
    await page.getByText('Saved in your Art room.').waitFor();
    const [saved] = await records(h, page);
    h.expect(saved && same(saved.strokes, mint.strokes) && saved.prompt === (choice ?? undefined)
      && !(await drafts(page)).length, 'Save left the prompt edit unfinished');
    if (action === 'Another prompt') {
      await button(page, 'No prompt').click();
      await check('attached', null, 2, mint, saved);
      await saveAgain(page);
      const final = await download('saved');
      h.expect(!final.drafts.length && final.art.length === 1 && final.art[0].id === saved.id
        && !final.art[0].prompt && same(final.art[0].strokes, saved.strokes), 'the attached choice did not save');
    }
    ok(h, errors);
  } finally {
    await ctx.close();
  }
}
