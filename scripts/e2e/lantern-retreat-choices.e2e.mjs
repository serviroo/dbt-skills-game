import { isDeepStrictEqual as same } from 'node:util';
import { lantern, paintWater, revision, viewport } from './lantern-retreat-crystal.e2e.mjs';
import {
  bring, changeStory, chosen, gallery, matches, reader, remove, storySky,
} from './lantern-retreat-illustrations.e2e.mjs';
import { blue, clearBackup, diskLinks, illustrated, mint } from './lantern-retreat-recovery.e2e.mjs';
import { button, enter, ok, savedFile, seeded, spot, stored } from './lantern-retreat.e2e.mjs';
import { crystal, restore } from './newer-save-safety.e2e.mjs';

const lake = { id: 'lake', title: 'The lake' };
const header = (file, book) => file.stories.stories.find((s) => s.id === book.id);

function start(h, separate) {
  const { stories } = illustrated({ ridge: mint, water: mint });
  delete stories.stories[0].drawings;
  if (separate) {
    stories.stories.push({ ...lake, chapters: ['shore'], updated: 7 });
    stories.chapters.push({ id: 'shore', story: lake.id, kind: 'page', title: 'shore', text: 'Above shore',
      updated: 7 });
  }
  return savedFile(h, { art: [mint], stories });
}

async function profile(h, visit) {
  const { ctx, page, errors } = await h.open(seeded(h), '?mute', viewport);
  try {
    const result = await visit(page);
    ok(h, errors);
    return result;
  } finally {
    await ctx.close();
  }
}

async function toggle(h, page, down) {
  await enter(h, page);
  await spot(page, 'gallery');
  const area = page.locator(down ? '.rt-wall' : '.rt-art');
  await area.getByRole('button', { name: down ? /^Take down / : /^Hang / }).click();
  const wall = (await stored(h, page)).hung;
  h.expect(wall.at > 0 && wall.ids.length === Number(!down), 'the Gallery selection did not change');
  await lantern(page);
  return wall;
}

async function source(h, seed, edited, owner, missing) {
  return profile(h, async (page) => {
    await bring(h, page, seed, 'start');
    await lantern(page);
    if (edited) await paintWater(h, page, mint, false);
    const [drawing] = (await diskLinks(h, page)).art;
    const book = owner === 'shore' ? lake : storySky;
    if (owner === 'wall') await toggle(h, page, false);
    else await changeStory(h, page, false, drawing, owner, /^Add a drawing/, book);
    const file = await crystal(h, page, owner);
    const choice = header(file, book).choices?.[owner];
    h.expect(!file.incomplete && file.art.length === 1 && same(file.art[0], drawing)
      && (edited ? drawing.from.includes(revision(mint)) && drawing.strokes.at(-1).i === 2 : same(drawing, mint)),
      'the source drawing changed');
    h.expect(owner === 'wall' ? same(chosen(file), [drawing]) : choice?.at > 0 && choice.picture
      && header(file, book).drawings[owner] === drawing.id, 'missing source choice');
    const result = { drawing, file, choice, owner, book };
    if (missing) {
      await lantern(page);
      await remove(h, page, drawing);
      result.empty = await crystal(h, page, 'missing');
      h.expect(!result.empty.art.length && header(result.empty, book).choices[owner].picture === choice.picture,
        'the missing chapter forgot its picture');
    }
    return result;
  });
}

function verify(h, file, choices, missing) {
  const expected = choices.filter((c) => c !== missing);
  h.expect(!file.incomplete && file.art.length === expected.length
    && expected.every((c) => file.art.some((m) => matches(m, c.drawing))), 'wrong saved versions');
  for (const c of choices) {
    if (c.owner === 'wall') {
      const shown = chosen(file);
      h.expect(shown.length === 1 && matches(shown[0], c.drawing)
        && file.retreat.hung.at === c.file.retreat.hung.at, 'wrong wall ink or time');
      continue;
    }
    const story = header(file, c.book);
    const choice = story.choices[c.owner];
    const page = file.art.find((m) => m.id === story.drawings[c.owner]);
    h.expect(choice.at === c.choice.at && choice.picture === c.choice.picture
      && (c === missing ? !page : matches(page, c.drawing)), 'wrong picture or selection time for ' + c.owner);
  }
}

async function inspect(h, page, choices, missing, name) {
  await page.reload();
  await h.reachHub(page);
  const disk = await diskLinks(h, page);
  verify(h, disk, choices, missing);
  const file = await crystal(h, page, name);
  verify(h, file, choices, missing);
  verify(h, await clearBackup(h, page, name + '-clear'), choices, missing);
  await lantern(page);
  const wall = choices.find((c) => c.owner === 'wall');
  await gallery(h, page, disk, wall ? [wall.drawing] : []);
  const pages = {};
  for (const c of choices) {
    if (c === wall || c === missing) continue;
    if (c.book === lake) await reader(h, page, { shore: c.drawing }, lake.title, ['shore']);
    else pages[c.owner] = c.drawing;
  }
  await reader(h, page, pages, storySky.title);
  return file;
}

async function combine(h, owner, plainFirst, missing, fileFirst = false) {
  const seed = start(h, owner === 'shore');
  const edited = await source(h, seed, true, 'water', missing === 'water' && fileFirst);
  const plain = await source(h, seed, false, owner, false);
  const choices = plainFirst ? [plain, edited] : [edited, plain];
  const [first, second] = choices;
  const waiting = choices.find((c) => c.owner === missing);
  const result = await profile(h, async (page) => {
    await bring(h, page, first.empty ?? first.file, 'first');
    verify(h, await diskLinks(h, page), [first], first.empty ? first : undefined);
    if (waiting && !fileFirst) {
      await lantern(page);
      await remove(h, page, first.drawing);
      verify(h, await diskLinks(h, page), [first], waiting);
    }
    for (const name of ['second', 'repeat']) {
      await bring(h, page, second.empty ?? second.file, name);
      verify(h, await diskLinks(h, page), choices, waiting);
    }
    if (waiting) {
      await inspect(h, page, choices, waiting, 'waiting');
      await bring(h, page, waiting.file, 'return');
      verify(h, await diskLinks(h, page), choices);
    }
    return inspect(h, page, choices, undefined, 'together');
  });
  await profile(h, async (page) => {
    await bring(h, page, result, 'transfer');
    verify(h, await diskLinks(h, page), choices);
    await inspect(h, page, choices, undefined, 'fresh');
  });
}

async function cleared(h) {
  const seed = start(h, false);
  const plain = await source(h, seed, false, 'wall', false);
  const edited = await source(h, seed, true, 'water', false);
  await profile(h, async (page) => {
    await bring(h, page, edited.file, 'edited');
    await lantern(page);
    await toggle(h, page, false);
    const empty = await toggle(h, page, true);
    await bring(h, page, plain.file, 'old-wall');
    h.expect(same((await stored(h, page)).hung, empty), 'the empty wall was replaced');
    const file = await inspect(h, page, [edited], undefined, 'empty');
    h.expect(!chosen(file).length && file.retreat.hung.at === empty.at, 'the old wall returned');
  });
}

const sky = (file) => header(file, storySky);
const pick = (h, page, drawing, key) => changeStory(h, page, false, drawing, key, /^Add a drawing/);

function checkStory(h, file, expected) {
  const { art, story, pages } = expected;
  const saved = sky(file);
  h.expect(!file.incomplete && !file.drafts.length && !chosen(file).length && file.art.length === art.length
    && art.every((m) => file.art.some((row) => matches(row, m))), 'wrong drawings, wall or drafts');
  for (const key of ['ridge', 'water']) {
    const id = saved.drawings?.[key];
    const choice = saved.choices?.[key], wanted = story.choices?.[key];
    const row = file.art.find((m) => m.id === id);
    h.expect(choice?.at === wanted?.at && choice?.picture === wanted?.picture
      && (pages[key] ? choice?.at > 0 && choice.picture && matches(row, pages[key]) : !id && !choice?.picture),
      'wrong ink, link or time for ' + key);
  }
}

async function reopen(h, page, expected, name) {
  await page.reload();
  await h.reachHub(page);
  checkStory(h, await diskLinks(h, page), expected);
  const file = await crystal(h, page, name);
  checkStory(h, file, expected);
  checkStory(h, await clearBackup(h, page, name + '-clear'), expected);
  await lantern(page);
  await reader(h, page, expected.pages, storySky.title);
  return file;
}

async function transfer(h, page, expected, name) {
  const file = await reopen(h, page, expected, name);
  await profile(h, async (fresh) => {
    await bring(h, fresh, file, name);
    checkStory(h, await diskLinks(h, fresh), expected);
    await reopen(h, fresh, expected, name + '-fresh');
  });
}

async function winning(h, mode, reverse) {
  const seed = start(h, false);
  const first = await profile(h, async (page) => {
    await bring(h, page, seed, 'seed');
    await lantern(page);
    await paintWater(h, page, mint, false);
    const [edit] = (await diskLinks(h, page)).art;
    if (mode !== 'loose') await pick(h, page, edit, 'water');
    const file = await crystal(h, page, 'violet');
    const pages = mode === 'loose' ? {} : { water: edit };
    h.expect(edit.from.includes(revision(mint)) && edit.strokes.at(-1).i === 2, 'missing violet edit');
    return { file, art: [edit], story: sky(file), pages };
  });
  const second = await profile(h, async (page) => {
    await bring(h, page, seed, 'seed');
    await lantern(page);
    await pick(h, page, mint, 'water');
    if (mode === 'unlink') {
      await changeStory(h, page, true);
      await pick(h, page, mint, 'ridge');
    }
    const file = await crystal(h, page, 'chosen-original');
    const story = sky(file);
    const pages = mode === 'unlink' ? { ridge: mint } : { water: mint };
    h.expect(story.choices.water.at > (first.story.choices?.water?.at ?? 0)
      && (mode !== 'unlink' || story.choices.ridge.at > story.choices.water.at), 'missing later decision');
    return { file, art: [mint], story, pages };
  });
  const [local, incoming] = reverse ? [second, first] : [first, second];
  checkStory(h, first.file, first);
  checkStory(h, second.file, second);
  const expected = { ...second, art: [...first.art, mint] };
  await profile(h, async (page) => {
    await bring(h, page, local.file, 'local');
    checkStory(h, await diskLinks(h, page), local);
    for (const name of ['incoming', 'repeat']) {
      await bring(h, page, incoming.file, name);
      checkStory(h, await diskLinks(h, page), expected);
    }
    await transfer(h, page, expected, 'winner');
  });
}

async function observe(h, page, edit, interrupt) {
  await page.evaluate(({ save, edit, interrupt }) => {
    const open = IDBDatabase.prototype.transaction;
    const { put, add } = IDBObjectStore.prototype;
    const writes = new WeakSet();
    const events = window.restoreOrder = [];
    IDBDatabase.prototype.transaction = function (...args) {
      const tx = open.apply(this, args);
      if (tx.mode !== 'readwrite') return tx;
      if (this.name === save + '.art') {
        tx.addEventListener('complete', (event) => {
          if (!event.isTrusted || !writes.has(tx)) return;
          events.push('edit committed');
          if (interrupt) event.stopImmediatePropagation();
        });
      } else if (this.name === save + '.story' && tx.objectStoreNames.contains('stories')) {
        events.push('story started');
        tx.addEventListener('abort', (event) => {
          if (event.isTrusted) events.push('story aborted');
        });
      }
      return tx;
    };
    for (const [op, write] of Object.entries({ put, add })) {
      IDBObjectStore.prototype[op] = function (row, ...args) {
        const request = write.call(this, row, ...args);
        const tx = this.transaction;
        if (tx.db.name === save + '.art' && this.name === 'meta'
          && row.rev === edit.rev && row.updated === edit.updated) writes.add(tx);
        if (!interrupt && tx.db.name === save + '.story' && this.name === 'stories' && row.drawings?.water) {
          IDBDatabase.prototype.transaction = open;
          Object.assign(IDBObjectStore.prototype, { put, add });
          tx.abort();
        }
        return request;
      };
    }
  }, { save: h.SAVE, edit, interrupt });
}

async function pending(h, unlink, mode) {
  const pebble = { ...blue, id: 'pebble' };
  const seed = start(h, false);
  seed.art.push(pebble);
  const original = await profile(h, async (page) => {
    await bring(h, page, seed, 'seed');
    await lantern(page);
    await pick(h, page, mint, 'ridge');
    return crystal(h, page, 'original');
  });
  const replacement = await profile(h, async (page) => {
    await bring(h, page, original, 'original');
    await lantern(page);
    await changeStory(h, page, unlink, unlink ? null : pebble, 'ridge');
    await paintWater(h, page, mint, false);
    const edit = (await diskLinks(h, page)).art.find((m) => m.id === mint.id);
    await pick(h, page, edit, 'water');
    return crystal(h, page, 'replacement');
  });
  const edit = replacement.art.find((m) => m.id === mint.id);
  const before = { art: [mint, pebble], story: sky(original), pages: { ridge: mint } };
  const pages = unlink ? { water: edit } : { ridge: pebble, water: edit };
  const after = { art: [edit, pebble], story: sky(replacement), pages };
  h.expect(edit.from.includes(revision(mint)) && edit.strokes.at(-1).i === 2
    && after.story.choices.ridge.at > before.story.choices.ridge.at, 'no later replacement or edit');
  checkStory(h, original, before);
  checkStory(h, replacement, after);
  const art = [...before.art, edit];
  const partial = { ...before, art }, complete = { ...after, art };
  await profile(h, async (page) => {
    await bring(h, page, original, 'original');
    const initial = await diskLinks(h, page);
    checkStory(h, initial, before);
    if (mode !== 'normal') {
      await observe(h, page, edit, mode === 'reload');
      const order = ['edit committed'];
      if (mode !== 'reload') {
        const status = await restore(h, page, replacement);
        h.expect(status.includes('Some stories are here for this visit only'), 'missing story warning');
        await page.waitForFunction(() => window.restoreOrder.includes('story aborted'));
        order.push('story started', 'story aborted');
      } else {
        await page.locator('input[type=file]').setInputFiles({
          name: 'replace.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(replacement)),
        });
        await button(page, 'Restore this Save Crystal').click();
        await page.waitForFunction(() => window.restoreOrder.includes('edit committed'));
      }
      const disk = await diskLinks(h, page);
      h.expect(same(await page.evaluate(() => window.restoreOrder), order)
        && same(disk.stories, initial.stories), 'did not reach the committed edit with the original story');
      checkStory(h, disk, partial);
      if (mode === 'retry') checkStory(h, await crystal(h, page, 'visiting'), complete);
      else await transfer(h, page, partial, 'interrupted');
    }
    await bring(h, page, replacement, 'finish');
    checkStory(h, await diskLinks(h, page), complete);
    await transfer(h, page, complete, 'finished');
  });
}

export const scenarios = {
  'retreat-crystal-pending-replace': (h) => pending(h, false, 'reload'),
  'retreat-crystal-pending-unlink': (h) => pending(h, true, 'reload'),
  'retreat-crystal-pending-story-abort': (h) => pending(h, false, 'abort'),
  'retreat-crystal-pending-story-retry': (h) => pending(h, true, 'retry'),
  'retreat-crystal-finish-replace': (h) => pending(h, false, 'normal'),
  'retreat-crystal-finish-unlink': (h) => pending(h, true, 'normal'),
  'retreat-crystal-choose-original': (h) => winning(h, 'linked', false),
  'retreat-crystal-choose-original-first': (h) => winning(h, 'linked', true),
  'retreat-crystal-choose-over-loose': (h) => winning(h, 'loose', false),
  'retreat-crystal-choose-before-loose': (h) => winning(h, 'loose', true),
  'retreat-crystal-choose-after-unlink': (h) => winning(h, 'unlink', false),
  'retreat-crystal-choose-before-unlink': (h) => winning(h, 'unlink', true),
  'retreat-crystal-incoming-plain': (h) => combine(h, 'ridge', false),
  'retreat-crystal-incoming-edit': (h) => combine(h, 'ridge', true),
  'retreat-crystal-waiting-edit': (h) => combine(h, 'ridge', false, 'water'),
  'retreat-crystal-waiting-plain': (h) => combine(h, 'ridge', true, 'ridge'),
  'retreat-crystal-incoming-story': (h) => combine(h, 'shore', false, 'water'),
  'retreat-crystal-incoming-wall-held-edit': (h) => combine(h, 'wall', false),
  'retreat-crystal-incoming-edit-held-wall': (h) => combine(h, 'wall', true),
  'retreat-crystal-incoming-wall': (h) => combine(h, 'wall', false, 'water', true),
  'retreat-crystal-incoming-missing': (h) => combine(h, 'wall', true, 'water', true),
  'retreat-crystal-incoming-cleared-wall': cleared,
};
