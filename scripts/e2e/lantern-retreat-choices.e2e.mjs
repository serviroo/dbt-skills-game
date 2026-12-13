import { isDeepStrictEqual as same } from 'node:util';
import { lantern, paintWater, revision, viewport } from './lantern-retreat-crystal.e2e.mjs';
import {
  bring, changeStory, chosen, gallery, matches, reader, remove, storySky,
} from './lantern-retreat-illustrations.e2e.mjs';
import {
  blue, clearBackup, diskLinks, illustrated, leaveReader, mint, readSky, signature, thumbnailInk,
} from './lantern-retreat-recovery.e2e.mjs';
import { button, enter, ok, otherTab, savedFile, seeded, spot, stored } from './lantern-retreat.e2e.mjs';
import { crystal, restore } from './newer-save-safety.e2e.mjs';

const lake = { id: 'lake', title: 'The lake' };
const header = (file, book) => file.stories.stories.find((s) => s.id === book.id);

export function start(h, separate) {
  const { stories } = illustrated({ ridge: mint, water: mint });
  delete stories.stories[0].drawings;
  if (separate) {
    stories.stories.push({ ...lake, chapters: ['shore'], updated: 7 });
    stories.chapters.push({ id: 'shore', story: lake.id, kind: 'page', title: 'shore', text: 'Above shore',
      updated: 7 });
  }
  return savedFile(h, { art: [mint], stories });
}

export async function profile(h, visit) {
  const { ctx, page, errors } = await h.open(seeded(h), '?mute', viewport);
  try {
    const result = await visit(page, errors);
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

export const sky = (file) => header(file, storySky);
export const pick = (h, page, drawing, key) => changeStory(h, page, false, drawing, key, /^Add a drawing/);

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

export const reflections = 'Water holds seven violet reflections beneath the footbridge.';

async function revise(h, page, change) {
  await page.locator('.dq-tile--story').click();
  await page.locator('.st-row', { hasText: storySky.title }).click();
  await page.getByRole('textbox', { name: /^Page,/ }).waitFor();
  await page.locator('.st-chbtn').click();
  await page.locator('.st-chrow-b', { hasText: 'water' }).click();
  await page.locator('.st-chbtn-t', { hasText: 'water' }).waitFor();
  await page.getByRole('textbox', { name: /^Page,/ }).fill(reflections);
  await page.getByRole('radio', { name: 'Notes' }).click();
  const notes = page.getByRole('textbox', { name: 'Notes for this story' });
  await notes.waitFor();
  if (change === 'notes') await notes.fill('At dusk');
  await lantern(page);
  await page.locator('.st-shelf').waitFor();
  await lantern(page);
  await h.poll(page, () => diskLinks(h, page), (disk) => disk.stories.chapters.some(
    (c) => c.id === 'water' && c.text === reflections), 'Water was not revised');
}

async function replacements(h, unlink, change, beforeRevision) {
  const pebble = { ...blue, id: 'pebble' };
  const seed = start(h, false);
  seed.art.push(pebble);
  if (change === 'notes' && beforeRevision) {
    sky(seed).notes = 'sky-notes';
    seed.stories.chapters.push({ id: 'sky-notes', story: 'sky', kind: 'notes', title: 'Notes',
      text: 'Above the bridge', updated: 7 });
  }
  if (change === 'add') {
    sky(seed).chapters = ['ridge'];
    seed.stories.chapters = seed.stories.chapters.filter((c) => c.id !== 'water');
  }
  const original = await profile(h, async (page) => {
    await bring(h, page, seed, 'seed');
    await lantern(page);
    await pick(h, page, mint, 'ridge');
    return crystal(h, page, 'original');
  });
  if (beforeRevision) await beforeRevision(original);
  const replacement = await profile(h, async (page) => {
    await bring(h, page, original, 'original');
    if (change === 'add') await bring(h, page, start(h, false), 'add-water');
    await lantern(page);
    if (change) await revise(h, page, change);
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
  return { original, replacement, edit, before, partial, complete };
}

async function pending(h, unlink, mode) {
  const { original, replacement, edit, before, partial, complete } = await replacements(h, unlink);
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

function chapters(h, file, expected, change) {
  checkStory(h, file, expected);
  const s = sky(file);
  const rows = file.stories.chapters;
  const ids = [...s.chapters, s.notes];
  const ordered = ids.map((id) => rows.find((c) => c.id === id));
  const words = [['ridge', 'Above ridge'], ['water', expected.water ?? reflections]];
  if (expected.conflict) words.push(['water (kept copy)', finalWords]);
  if (change !== 'add') words.push(['water (kept copy)', 'Above water']);
  if (expected.draft === 'water') words.push(['water (kept copy)', draft]);
  if (change === 'notes') words.push(['Notes (kept copy)', expected.draft ? 'Above the bridge' : '']);
  if (expected.draft === 'notes') words.push(['Notes (kept copy)', draft]);
  words.push(['Notes', change === 'notes' ? 'At dusk' : '']);
  h.expect(s.title === expected.story.title && s.notes === expected.story.notes
    && same(s.chapters.slice(0, 2), ['ridge', 'water']) && new Set(ids).size === rows.length
    && rows.length === words.length && ordered.every((c) => c?.story === s.id
      && c.kind === (c.id === s.notes ? 'notes' : 'page'))
    && same(ordered.map((c) => [c.title, c.text]), words), 'wrong stored chapter order, Notes or kept words');
  return ordered.filter((c) => c.kind === 'page' && c.text);
}

async function readBack(h, page, expected, change, name) {
  const disk = await diskLinks(h, page);
  const rows = chapters(h, disk, expected, change);
  const file = await crystal(h, page, name);
  for (const copy of [file, await clearBackup(h, page, name + '-clear')]) {
    chapters(h, copy, expected, change);
    h.expect(same(sky(copy).chapters, sky(disk).chapters), 'download changed the chapter list');
  }
  await lantern(page);
  await readRows(h, page, expected, rows);
  return file;
}

export async function readRows(h, page, expected, rows) {
  await readSky(page);
  const sections = page.locator('.st-read-ch');
  await sections.first().waitFor();
  h.expect(same(await sections.locator('h2').allTextContents(), rows.map((c) => c.title))
    && same(await sections.locator('.st-read-text').allTextContents(), rows.map((c) => c.text)),
    'reader lost a chapter or its words');
  const illustrated = rows.filter((c) => expected.pages[c.id]);
  for (const { id } of [...illustrated, ...rows.filter((c) => !expected.pages[c.id])]) {
    const img = page.locator(`.st-read-ch[data-id="${id}"] img[src]`);
    const drawing = expected.pages[id];
    h.expect(drawing ? same(await img.evaluate(thumbnailInk), signature(drawing)) : !await img.count(),
      'wrong drawing above ' + id);
  }
  await leaveReader(page);
}

async function storyWrite(h, change, failures) {
  const { original, replacement, edit, partial, complete } = await replacements(h, false, change);
  const old = original.stories.chapters.find((c) => c.id === 'water');
  const water = replacement.stories.chapters.find((c) => c.id === 'water');
  h.expect(water?.text === reflections && sky(original).notes === sky(replacement).notes
    && (change === 'add' ? !old : old?.text === 'Above water' && old.updated < water.updated),
    'the replacement did not add or change Water');
  await profile(h, async (page) => {
    await bring(h, page, original, 'original');
    const initial = await diskLinks(h, page);
    let visit;
    for (let i = 0; i < failures; i++) {
      await observe(h, page, edit, false);
      const status = await restore(h, page, replacement);
      h.expect(status.includes('Some stories are here for this visit only') && !/^Restored\. Everything/.test(status),
        'failed story write reported success');
      await page.waitForFunction(() => window.restoreOrder.includes('story aborted'));
      const events = await page.evaluate(() => window.restoreOrder);
      const disk = await diskLinks(h, page);
      checkStory(h, disk, partial);
      const order = ['story started', 'story aborted'];
      if (!i) order.unshift('edit committed');
      h.expect(same(disk.stories, initial.stories) && same(i ? events.slice(-2) : events, order),
        'unexpected writes around story abort');
      const file = await crystal(h, page, 'pending-' + i);
      chapters(h, file, complete, change);
      if (visit) h.expect(same(file.stories, visit), 'repeat failure changed the temporary story');
      visit = file.stories;
    }
    if (change === 'unlink') {
      await lantern(page);
      await changeStory(h, page, true, null, 'ridge');
      const saved = sky(await diskLinks(h, page));
      h.expect(saved.choices.ridge.at > complete.story.choices.ridge.at, 'the later unlink was not saved');
      complete.story = { ...complete.story, choices: { ...complete.story.choices, ridge: saved.choices.ridge } };
      delete complete.pages.ridge;
    } else await bring(h, page, replacement, 'finish');
    await readBack(h, page, complete, change, 'finished');
    await page.reload();
    await h.reachHub(page);
    const file = await readBack(h, page, complete, change, 'reopened');
    await bring(h, page, replacement, 'again');
    chapters(h, await diskLinks(h, page), complete, change);
    await profile(h, async (fresh) => {
      await bring(h, fresh, file, 'transfer');
      await fresh.reload();
      await h.reachHub(fresh);
      await readBack(h, fresh, complete, change, 'transferred');
    });
  });
}

export const draft = 'Three lanterns by the ford.';
export const finalWords = 'The lanterns reflected in the water.';
export const liveWords = (h, page, id) => page.evaluate(({ prefix, id }) => Object.keys(localStorage)
  .filter((key) => key.startsWith(prefix) && key.endsWith('.' + id))
  .map((key) => JSON.parse(localStorage.getItem(key)).text), { prefix: h.SAVE + '.story.live.', id });

export async function editor(page, notes = false) {
  await page.locator('.dq-tile--story').click();
  await page.locator('.st-row', { hasText: storySky.title }).click();
  await page.getByRole('textbox', { name: /^Page,/ }).waitFor();
  if (notes) await page.getByRole('radio', { name: 'Notes' }).click();
  else {
    await page.locator('.st-chbtn').click();
    await page.locator('.st-chrow-b').filter({ has: page.getByText('water', { exact: true }) }).click();
  }
  const box = page.getByRole('textbox', { name: notes ? 'Notes for this story' : 'Page, water', exact: true });
  await box.waitFor();
  return box;
}

export async function closeEditor(page) {
  await lantern(page);
  await page.locator('.st-shelf').waitFor();
  await lantern(page);
}

export async function failEdit(h, page, box, id) {
  await page.evaluate(({ db, text }) => {
    const put = IDBObjectStore.prototype.put;
    window.editAborted = false;
    IDBObjectStore.prototype.put = function (row, ...args) {
      const request = put.call(this, row, ...args);
      const tx = this.transaction;
      if (tx.db.name === db && this.name === 'chapters' && row.text === text) {
        IDBObjectStore.prototype.put = put;
        tx.addEventListener('abort', (e) => { window.editAborted = e.isTrusted; });
        tx.abort();
      }
      return request;
    };
  }, { db: h.SAVE + '.story', text: draft });
  await box.fill(draft);
  await page.waitForFunction(() => window.editAborted);
  await page.locator('.st-state.is-off').waitFor();
  h.expect(same(await liveWords(h, page, id), [draft]), 'missing editor recovery words');
}

async function holdMove(h, page) {
  await page.locator('.st-chbtn').click();
  const move = button(page, 'Move water up');
  await move.waitFor();
  await page.evaluate((db) => {
    const open = IDBDatabase.prototype.transaction;
    IDBDatabase.prototype.transaction = function (...args) {
      const tx = open.apply(this, args);
      if (this.name === db && tx.mode === 'readonly' && tx.objectStoreNames.contains('stories')) {
        IDBDatabase.prototype.transaction = open;
        tx.addEventListener('complete', (e) => {
          e.stopImmediatePropagation();
          window.releaseOrder = () => tx.oncomplete(e);
        });
      }
      return tx;
    };
  }, h.SAVE + '.story');
  await move.click();
  await page.waitForFunction(() => !!window.releaseOrder);
}

async function versions(h, action, notes = false) {
  const change = notes ? 'notes' : 'revise';
  const editing = ['edit', 'compete', 'outage', 'readable', 'healthy'].includes(action);
  const pendingDraft = !editing && action !== 'move';
  await profile(h, async (page, errors) => {
    const { replacement, edit, partial, complete } = await replacements(h, false, change, async (original) => {
      await bring(h, page, original, 'first');
      if (!pendingDraft) return;
      await lantern(page);
      const box = await editor(page, notes);
      const key = notes ? sky(original).notes : 'water';
      await failEdit(h, page, box, key);
      await closeEditor(page);
    });
    const initial = await diskLinks(h, page);
    const key = notes ? sky(initial).notes : 'water';
    if (pendingDraft) complete.draft = notes ? 'notes' : 'water';
    if (action === 'healthy') await bring(h, page, replacement, 'healthy');
    else if (action === 'outage' || action === 'readable') {
      await interruptRead(h, page, replacement, 'sky', action === 'outage');
      h.expect(same((await diskLinks(h, page)).stories, initial.stories), 'early abort changed the story');
    } else if (action !== 'normal') {
      await observe(h, page, edit, false);
      const status = await restore(h, page, replacement);
      h.expect(status.includes('Some stories are here for this visit only'), 'no story warning');
      await page.waitForFunction(() => window.restoreOrder.includes('story aborted'));
      const disk = await diskLinks(h, page);
      checkStory(h, disk, partial);
      h.expect(same(disk.stories, initial.stories) && same(await page.evaluate(() => window.restoreOrder),
        ['edit committed', 'story started', 'story aborted']), 'did not isolate the failed story transaction');
      if (complete.draft) h.expect(same(await liveWords(h, page, key), [draft]), 'mirror retired before commit');
      const rows = chapters(h, await crystal(h, page, 'visiting'), complete, change);
      chapters(h, await clearBackup(h, page, 'visiting-clear'), complete, change);
      if (complete.draft) {
        await lantern(page);
        await readRows(h, page, complete, rows);
        h.expect(same(await liveWords(h, page, key), [draft]), 'reader retired the mirror');
      }
    }
    let other, oldRev;
    if (action === 'move') {
      other = await otherTab(h, page.context(), errors);
      await h.reachHub(other);
      const box = await editor(other);
      complete.story = { ...complete.story, title: 'Evening water' };
      await other.locator('.st-write .st-title').fill(complete.story.title);
      await box.click();
      await h.poll(other, () => diskLinks(h, other), (f) => sky(f).title === complete.story.title, 'title lost');
      oldRev = sky(await diskLinks(h, other)).rev;
      await holdMove(h, other);
    }
    if (action === 'unlink') {
      await changeStory(h, page, true, null, 'ridge');
      const saved = sky(await diskLinks(h, page));
      h.expect(saved.choices.ridge.at > complete.story.choices.ridge.at, 'unlink was not saved');
      complete.story = { ...complete.story, choices: { ...complete.story.choices, ridge: saved.choices.ridge } };
      delete complete.pages.ridge;
    } else if (editing) {
      await lantern(page);
      const box = await editor(page);
      h.expect(await box.inputValue() === reflections, 'Water did not open the pending chapter');
      await page.getByRole('button', { name: /^Change drawing/ }).waitFor();
      if (action === 'compete') {
        const rival = await otherTab(h, page.context(), errors);
        await h.reachHub(rival);
        const second = await editor(rival);
        complete.water = 'A heron at the ford.';
        await second.fill(complete.water);
        await waitText(h, rival, 'water', complete.water);
        await button(rival, 'Add a drawing').click();
        await rival.locator('.st-pick[data-piece="pebble"]').click();
        await h.poll(rival, () => diskLinks(h, rival), (f) => sky(f).drawings.water === 'pebble', 'lost rival picture');
        const choice = sky(await diskLinks(h, rival)).choices.water;
        complete.story = { ...complete.story, choices: { ...complete.story.choices, water: choice } };
        complete.pages.water = complete.pages.ridge;
        complete.conflict = true;
        await rival.close();
      }
      await box.fill(finalWords);
      if (complete.conflict) {
        await page.getByRole('textbox', { name: 'Page, water (kept copy)', exact: true }).waitFor();
        await button(page, 'Add a drawing').waitFor();
      } else {
        complete.water = finalWords;
        await waitText(h, page, 'water', finalWords);
        await page.getByRole('button', { name: /^Change drawing/ }).waitFor();
      }
      await page.locator('.st-state:not(.is-off)', { hasText: 'Saved on this device' }).waitFor();
      await closeEditor(page);
    } else await bring(h, page, replacement, 'commit');
    h.expect(!(await liveWords(h, page, key)).length, 'mirror remained after commit');
    const committed = await diskLinks(h, page);
    chapters(h, committed, complete, change);
    if (other) {
      const s = sky(committed);
      h.expect(s.rev !== oldRev, 'committed list still uses the old revision');
      await other.evaluate(() => window.releaseOrder());
      await h.poll(other, () => diskLinks(h, other), (f) => sky(f).chapters[0] === 'water', 'move did not land');
      const moved = await diskLinks(h, other);
      h.expect(sky(moved).title === s.title && same([...sky(moved).chapters].sort(), [...s.chapters].sort())
        && same(moved.stories.chapters, committed.stories.chapters), 'stale reorder lost the committed copy');
      await other.close();
      await page.reload();
      await h.reachHub(page);
      h.expect(same((await diskLinks(h, page)).stories, moved.stories), 'reordered story changed on reload');
      return;
    }
    await readBack(h, page, complete, change, 'committed');
    await bring(h, page, replacement, 'repeat');
    await page.reload();
    await h.reachHub(page);
    const file = await readBack(h, page, complete, change, 'cold');
    await profile(h, async (fresh) => {
      await bring(h, fresh, file, 'copy');
      await readBack(h, fresh, complete, change, 'fresh');
    });
  });
}

export async function waitText(h, page, id, text) {
  await h.poll(page, () => diskLinks(h, page), (file) =>
    file.stories.chapters.some((c) => c.id === id && c.text === text), 'missing stored words on ' + id);
}

async function competing(h, action) {
  await profile(h, async (page, errors) => {
    const seed = start(h, action === 'outstanding');
    seed.art.push({ ...blue, id: 'pebble' });
    await bring(h, page, seed, 'seed');
    await lantern(page);
    await pick(h, page, mint, 'water');
    if (action === 'outstanding') {
      await page.locator('.dq-tile--story').click();
      await page.locator('.st-row', { hasText: lake.title }).click();
      await failEdit(h, page, page.getByRole('textbox', { name: /^Page,/ }), 'shore');
      await closeEditor(page);
    }
    const box = await editor(page);
    if (action === 'direct') {
      await failEdit(h, page, box, 'water');
      await box.fill(finalWords);
      await waitText(h, page, 'water', finalWords);
      await page.locator('.st-state:not(.is-off)', { hasText: 'Saved on this device' }).waitFor();
      h.expect(!(await liveWords(h, page, 'water')).length, 'direct edit left a mirror');
      await page.reload();
      await h.reachHub(page);
      const disk = await diskLinks(h, page);
      h.expect(same(sky(disk).chapters, ['ridge', 'water']) && disk.stories.chapters.length === 3
        && disk.stories.chapters.find((c) => c.id === 'water')?.text === finalWords, 'direct edit made a copy');
      return;
    }
    const other = await otherTab(h, page.context(), errors);
    await h.reachHub(other);
    const second = await editor(other);
    await second.fill(reflections);
    await waitText(h, other, 'water', reflections);
    if (action === 'abort') await failEdit(h, page, box, 'water');
    await box.fill(finalWords);
    const copy = page.getByRole('textbox', { name: 'Page, water (kept copy)', exact: true });
    await copy.waitFor();
    await button(page, 'Add a drawing').waitFor();
    await other.getByRole('button', { name: /^Change drawing/ }).waitFor();
    h.expect(await second.inputValue() === reflections && await copy.inputValue() === finalWords
      && await copy.evaluate((el) => el === document.activeElement && el.selectionStart === el.value.length),
      'the conflict changed focus or words');
    const warning = action === 'outstanding';
    await page.locator(warning ? '.st-state.is-off' : '.st-state:not(.is-off)').waitFor();
    const disk = await diskLinks(h, page);
    const s = sky(disk), kid = s.chapters[2];
    const rows = disk.stories.chapters.filter((c) => c.story === s.id);
    h.expect(rows.length === 4 && same(s.chapters, ['ridge', 'water', kid]) && s.drawings.water === mint.id
      && !s.drawings[kid] && rows.find((c) => c.id === kid)?.text === finalWords
      && rows.find((c) => c.id === 'water')?.text === reflections, 'wrong winner or obsolete edit');
    if (warning) h.expect(same(await liveWords(h, page, 'shore'), [draft]), 'unrelated failure disappeared');
    await copy.pressSequentially(' Again.');
    await waitText(h, page, kid, finalWords + ' Again.');
    await button(page, 'Add a drawing').click();
    await page.locator('.st-pick[data-piece="pebble"]').click();
    await h.poll(page, () => diskLinks(h, page), (f) => sky(f).drawings[kid] === 'pebble', 'copy was not illustrated');
    h.expect(sky(await diskLinks(h, page)).drawings.water === mint.id && await second.inputValue() === reflections,
      'copy changed the other editor');
    await other.close();
    await closeEditor(page);
    await readSky(page);
    for (const [id, art] of [['water', mint], [kid, blue]]) {
      const img = page.locator(`.st-read-ch[data-id="${id}"] img[src]`);
      h.expect(same(await img.evaluate(thumbnailInk), signature(art)), 'wrong illustration after conflict');
    }
    await leaveReader(page);
  });
}

async function titleConflict(h, action) {
  const notes = action === 'notes', held = action === 'typing' || action === 'switch';
  await profile(h, async (page, errors) => {
    const seed = start(h, false);
    seed.art.push({ ...blue, id: 'pebble' });
    await bring(h, page, seed, 'seed');
    await lantern(page);
    await pick(h, page, mint, 'water');
    const box = await editor(page, notes);
    const other = await otherTab(h, page.context(), errors);
    await h.reachHub(other);
    const second = await editor(other, notes);
    const id = notes ? sky(await diskLinks(h, page)).notes : 'water';
    await second.fill(reflections);
    await waitText(h, other, id, reflections);
    const original = await diskLinks(h, other);
    const row = (file, key) => file.stories.chapters.find((c) => c.id === key);
    await failEdit(h, page, box, id);
    h.expect(same((await diskLinks(h, page)).stories, original.stories), 'failed edit changed the story');
    if (action === 'picker') {
      await page.getByRole('button', { name: /^Change drawing/ }).click();
      await page.locator('.st-pick[data-piece="pebble"]').click();
      await page.getByRole('textbox', { name: 'Page, water (kept copy)', exact: true }).waitFor();
      const disk = await diskLinks(h, page), s = sky(disk), kid = s.chapters[2];
      h.expect(s.chapters.length === 3 && row(disk, kid).text === draft && s.drawings[kid] === 'pebble'
        && same(s.choices.water, sky(original).choices.water) && s.choices[kid].at > s.choices.water.at
        && same(row(disk, id), row(original, id)) && s.drawings.water === mint.id, 'pick moved to another edit');
      return;
    }
    if (held) await page.evaluate((db) => {
      const open = IDBDatabase.prototype.transaction;
      IDBDatabase.prototype.transaction = function (...args) {
        const tx = open.apply(this, args);
        if (this.name === db && tx.mode === 'readwrite' && tx.objectStoreNames.contains('stories')) {
          IDBDatabase.prototype.transaction = open;
          tx.addEventListener('complete', (e) => {
            e.stopImmediatePropagation();
            window.finishTitle = () => tx.oncomplete(e);
          });
        }
        return tx;
      };
    }, h.SAVE + '.story');
    const title = page.locator('.st-write .st-title');
    await title.fill('The sky at dusk');
    if (held) await page.waitForFunction(() => !!window.finishTitle);
    await h.poll(page, () => diskLinks(h, page), (f) => sky(f).title === 'The sky at dusk', 'title did not land');
    const saved = await diskLinks(h, page), kid = sky(saved).chapters[2];
    const label = (notes ? 'Notes' : 'water') + ' (kept copy)';
    const verify = (f, text, picture) => {
      const s = sky(f), c = row(f, kid);
      h.expect(s.title === 'The sky at dusk' && same(s.chapters, ['ridge', 'water', kid])
        && f.stories.chapters.length === 4 && c?.title === label && c.kind === 'page' && c.text === text
        && row(f, id).text === reflections && s.notes === sky(original).notes && s.drawings.water === mint.id
        && s.choices.water.at === sky(original).choices.water.at && s.drawings[kid] === picture
        && s.choices.water.picture === sky(original).choices.water.picture,
        'wrong words, picture or chapter after title save');
    };
    verify(saved, draft);
    h.expect(same(row(saved, id), row(original, id)) && row(saved, kid).rev !== row(saved, id).rev,
      'title replaced the other revision');
    if (held) {
      if (action === 'typing') {
        await box.fill(finalWords);
        await box.press('Shift+ArrowLeft');
      } else {
        await page.getByRole('radio', { name: 'Notes' }).click();
        await page.getByRole('textbox', { name: 'Notes for this story' }).waitFor();
      }
      await page.evaluate(() => window.finishTitle());
    }
    await page.locator('.st-state:not(.is-off)', { hasText: 'Saved on this device' }).waitFor();
    if (action === 'switch') {
      h.expect(await page.getByRole('textbox', { name: 'Notes for this story' }).inputValue() === '',
        'late title save switched away from Notes');
      return;
    }
    const copy = page.getByRole('textbox', { name: 'Page, ' + label, exact: true });
    await copy.waitFor();
    await button(page, 'Add a drawing').waitFor();
    await page.locator('.st-chbtn-t', { hasText: label }).waitFor();
    h.expect(await page.getByRole('radio', { name: 'Page' }).isChecked()
      && await copy.inputValue() === (held ? finalWords : draft) && await second.inputValue() === reflections
      && !(await liveWords(h, page, id)).length, 'stale editor, tab or mirror');
    if (held) h.expect(await copy.evaluate((el) => document.activeElement === el
      && el.selectionStart === el.value.length - 1 && el.selectionEnd === el.value.length), 'selection moved');
    else h.expect(await title.evaluate((el) => document.activeElement === el), 'title lost focus');
    const picture = action === 'download' ? 'pebble' : undefined;
    if (picture) {
      await button(page, 'More').click();
      const download = page.waitForEvent('download');
      await page.getByRole('menuitem', { name: 'Download story' }).click();
      const stream = await (await download).createReadStream();
      h.expect(Buffer.concat(await stream.toArray()).toString() === ['# The sky at dusk', '## ridge', 'Above ridge',
        '## water', reflections, '## ' + label, draft].join('\n\n') + '\n', 'download lost a version');
      await button(page, 'Add a drawing').click();
      await page.locator('.st-pick[data-piece="pebble"]').click();
      await h.poll(page, () => diskLinks(h, page), (f) => sky(f).drawings[kid] === picture, 'wrong drawing target');
    } else if (!held) await copy.fill(finalWords);
    const text = picture ? draft : finalWords;
    await waitText(h, page, kid, text);
    const end = await diskLinks(h, page);
    verify(end, text, picture);
    h.expect(same(row(end, id), row(original, id)) && (picture || row(end, kid).rev !== row(saved, kid).rev)
      && !(await liveWords(h, page, kid)).length, 'wrong revision after editing');
    await other.close();
    await closeEditor(page);
    const file = await crystal(h, page, 'title');
    verify(file, text, picture);
    verify(await clearBackup(h, page, 'title-clear'), text, picture);
    await page.reload();
    await h.reachHub(page);
    verify(await diskLinks(h, page), text, picture);
    await profile(h, async (fresh) => {
      await bring(h, fresh, file, 'title-copy');
      verify(await diskLinks(h, fresh), text, picture);
      await lantern(fresh);
      const pages = { water: mint, [kid]: picture ? blue : undefined };
      await readRows(h, fresh, { pages }, sky(end).chapters.map((key) => row(end, key)));
    });
  });
}

export async function interruptRead(h, page, incoming, id, outage) {
  await page.evaluate(({ db, id, outage }) => {
    const get = IDBObjectStore.prototype.get;
    const events = window.earlyAborts = [];
    let mode = 'readwrite';
    IDBObjectStore.prototype.get = function (key) {
      const request = get.call(this, key), tx = this.transaction;
      if (tx.db.name === db && tx.mode === mode && this.name === 'stories' && key === id) {
        if (outage && mode === 'readwrite') mode = 'readonly';
        else IDBObjectStore.prototype.get = get;
        tx.addEventListener('abort', (e) => { if (e.isTrusted) events.push(tx.mode); });
        tx.abort();
      }
      return request;
    };
  }, { db: h.SAVE + '.story', id, outage });
  const status = await restore(h, page, incoming);
  const expected = outage ? ['readwrite', 'readonly'] : ['readwrite'];
  await page.waitForFunction((n) => window.earlyAborts.length >= n, expected.length);
  h.expect(same(await page.evaluate(() => window.earlyAborts), expected) && status.includes('this visit only'),
    'did not interrupt the expected story transactions');
  return status;
}

async function earlyRead(h, clash, abort) {
  await profile(h, async (page) => {
    const seed = start(h, false);
    await bring(h, page, seed, 'original');
    const incoming = start(h, true);
    const book = header(incoming, lake);
    const water = incoming.stories.chapters.find((c) => c.id === 'water');
    Object.assign(water, { story: clash ? lake.id : 'sky', text: 'Borrowed', updated: clash ? 9 : 1 });
    if (clash) {
      sky(incoming).chapters = ['ridge'];
      book.chapters.push('water');
    }
    const status = abort ? await interruptRead(h, page, incoming, clash ? lake.id : 'sky', abort === 'both')
      : await restore(h, page, incoming);
    if (clash && abort !== 'both') h.expect(/Some story pages or cards couldn.t be added/.test(status),
      'missing skip notice');
    const verify = (f) => {
      h.expect(same(header(f, lake).chapters, ['shore']) && same(sky(f).chapters, ['ridge', 'water'])
        && f.stories.chapters.find((c) => c.id === 'water')?.text === 'Above water'
        && !f.stories.chapters.some((c) => c.text === 'Borrowed'), 'foreign or older page displaced Water');
    };
    verify(await crystal(h, page, 'early'));
    verify(await clearBackup(h, page, 'early-clear'));
    await lantern(page);
    await page.locator('.dq-tile--story').click();
    await page.locator('.st-row', { hasText: lake.title }).click();
    await page.getByRole('textbox', { name: /^Page,/ }).waitFor();
    await button(page, 'More').click();
    await page.getByRole('menuitem', { name: 'Read', exact: true }).click();
    await page.locator('.st-read-ch').first().waitFor();
    h.expect(same(await page.locator('.st-read-text').allTextContents(), ['Above shore']), 'foreign page in reader');
    await leaveReader(page);
    await reader(h, page, {}, storySky.title);
    const again = await restore(h, page, incoming);
    h.expect(!again.includes('this visit only'), 'valid writes stayed blocked');
    verify(await diskLinks(h, page));
    await lantern(page);
    await page.locator('.dq-tile--story').click();
    await page.locator('.st-row', { hasText: lake.title }).click();
    await page.getByRole('textbox', { name: /^Page,/ }).fill(finalWords);
    await waitText(h, page, 'shore', finalWords);
    await page.reload();
    await h.reachHub(page);
    verify(await diskLinks(h, page));
  });
}

export const scenarios = {
  'retreat-crystal-conflict-picker': (h) => titleConflict(h, 'picker'),
  'retreat-crystal-title-download': (h) => titleConflict(h, 'download'),
  'retreat-crystal-title-continue': (h) => titleConflict(h, 'continue'),
  'retreat-crystal-title-notes': (h) => titleConflict(h, 'notes'),
  'retreat-crystal-title-typing': (h) => titleConflict(h, 'typing'),
  'retreat-crystal-title-switch': (h) => titleConflict(h, 'switch'),
  'retreat-crystal-edit-healthy': (h) => versions(h, 'healthy'),
  'retreat-crystal-edit-readable': (h) => versions(h, 'readable'),
  'retreat-crystal-edit-outage': (h) => versions(h, 'outage'),
  'retreat-crystal-page-clash-outage': (h) => earlyRead(h, true, 'both'),
  'retreat-crystal-older-page-outage': (h) => earlyRead(h, false, 'both'),
  'retreat-crystal-three-water': (h) => versions(h, 'normal'),
  'retreat-crystal-three-water-retry': (h) => versions(h, 'retry'),
  'retreat-crystal-three-notes': (h) => versions(h, 'normal', true),
  'retreat-crystal-three-notes-retry': (h) => versions(h, 'retry', true),
  'retreat-crystal-three-water-unlink': (h) => versions(h, 'unlink'),
  'retreat-crystal-edit-pending-water': (h) => versions(h, 'edit'),
  'retreat-crystal-edit-pending-conflict': (h) => versions(h, 'compete'),
  'retreat-crystal-stale-order': (h) => versions(h, 'move'),
  'retreat-crystal-direct-edit': (h) => competing(h, 'direct'),
  'retreat-crystal-conflict': (h) => competing(h, 'normal'),
  'retreat-crystal-conflict-retry': (h) => competing(h, 'abort'),
  'retreat-crystal-conflict-outstanding': (h) => competing(h, 'outstanding'),
  'retreat-crystal-page-clash': (h) => earlyRead(h, true, false),
  'retreat-crystal-page-clash-retry': (h) => earlyRead(h, true, true),
  'retreat-crystal-older-page-retry': (h) => earlyRead(h, false, true),
  'retreat-crystal-add-water': (h) => storyWrite(h, 'add', 0),
  'retreat-crystal-add-water-retry': (h) => storyWrite(h, 'add', 1),
  'retreat-crystal-revise-water': (h) => storyWrite(h, 'revise', 0),
  'retreat-crystal-revise-water-retry': (h) => storyWrite(h, 'revise', 1),
  'retreat-crystal-revise-water-twice': (h) => storyWrite(h, 'revise', 2),
  'retreat-crystal-revise-notes-retry': (h) => storyWrite(h, 'notes', 1),
  'retreat-crystal-revise-water-unlink': (h) => storyWrite(h, 'unlink', 1),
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
