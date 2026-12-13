import { isDeepStrictEqual as same } from 'node:util';
import { lantern, paintWater, revision, viewport } from './lantern-retreat-crystal.e2e.mjs';
import {
  bring, changeStory, chosen, gallery, matches, reader, remove, storySky,
} from './lantern-retreat-illustrations.e2e.mjs';
import { clearBackup, diskLinks, illustrated, mint } from './lantern-retreat-recovery.e2e.mjs';
import { enter, ok, savedFile, seeded, spot, stored } from './lantern-retreat.e2e.mjs';
import { crystal } from './newer-save-safety.e2e.mjs';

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

export const scenarios = {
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
