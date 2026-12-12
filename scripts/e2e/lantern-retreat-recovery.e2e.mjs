import fs from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { pick } from './art-eraser-glow.e2e.mjs';
import { holdToast, resume, runFor } from './clock.mjs';
import {
  abortStroke, across, edit, holdArt, lantern, paintWater, records, revision, saveAgain, start, view, viewport,
} from './lantern-retreat-crystal.e2e.mjs';
import { button, drawing, enter, ok, otherTab, savedFile, seeded, spot, stored } from './lantern-retreat.e2e.mjs';
import { crystal, restore } from './newer-save-safety.e2e.mjs';
import { onDisk } from './storage-never-answers.e2e.mjs';

const blue = {
  ...drawing('a-hill', 1), rev: 'blue', nameAt: 1, n: 1, strokes: [{ i: 1, w: 40, p: [200, 400, 1000, 400] }],
};
const wall = (m) => ({ ids: [m.id], at: 2, versions: { [m.id]: revision(m) } });

async function partial(h, action) {
  const { page, ctx, errors } = await h.open(seeded(h), '?mute', viewport);
  try {
    const art = [blue, { ...drawing('b-wave', 2), t: 2, n: 1 }, { ...drawing('c-box', 3), t: 3, n: 1 }];
    await restore(h, page, savedFile(h, { art }), 'three.json');
    await page.reload();
    const full = await crystal(h, page, 'complete');
    const before = await records(h, page);
    h.expect(!full.incomplete && isDeepStrictEqual(full.art, art) && before.length === 3, 'missing initial drawing');
    await abortStroke(h, page, 'b-wave', false, action !== 'once');
    if (action === 'clear') {
      const files = [];
      page.on('download', (d) => files.push(d));
      await button(page, 'Back up, then clear').click();
      await page.getByText(/nothing was cleared/i).waitFor();
      h.expect(!files.length && !await page.locator('.dq-clear.is-asking').count(), 'incomplete backup allowed Clear');
    } else {
      const file = await crystal(h, page, 'partial');
      await page.getByText(/This Save Crystal is incomplete.*drawings/).waitFor();
      const readable = action === 'once' ? art : [art[0], art[2]];
      h.expect(file.incomplete && isDeepStrictEqual(file.art, readable), 'partial file lost readable ink or labels');
    }
    h.expect(await page.evaluate(() => window.strokeAborted), 'the native read did not abort');
    await page.reload();
    await h.reachHub(page);
    h.expect(isDeepStrictEqual(await records(h, page), before), 'a failed backup changed the original drawings');
    ok(h, errors);
  } finally {
    await ctx.close();
  }
}

async function openBlue(h, page) {
  await lantern(page);
  await page.locator('.dq-tile--art').click();
  await view(h, page, blue);
  await edit(h, page);
}

async function violet(h, page) {
  await openBlue(h, page);
  await pick(page, 'Violet glow ink');
  await across(page, 0.75);
  await abortStroke(h, page, blue.id, true);
  await button(page, 'Save').click();
  await page.getByText(/isn.t keeping drawings/).waitFor();
  await button(page, 'Save image').waitFor();
  h.expect(await page.evaluate(() => window.strokeAborted), 'violet unexpectedly reached disk');
  await lantern(page);
  await page.locator('.dq-piece').waitFor();
  await lantern(page);
  await page.locator('.dq-artroom').waitFor();
  await lantern(page);
  const file = await crystal(h, page, 'before-move');
  const visit = file.art.find((m) => m.id === blue.id);
  h.expect(file.art.length === 2 && visit.strokes[1].i === 2, 'missing the in-memory edit');
  return visit;
}

async function freshWall(h, file, links, expected) {
  const { page, ctx, errors } = await h.open(seeded(h), '?mute', viewport);
  try {
    await restore(h, page, file);
    const next = await crystal(h, page, 'again');
    const sorted = (rows) => rows.toSorted((a, b) => a.id.localeCompare(b.id));
    h.expect(!next.incomplete && isDeepStrictEqual(next.retreat.hung, file.retreat.hung)
      && isDeepStrictEqual(sorted(next.art), sorted(file.art)), 'fresh Restore changed a drawing or the wall');
    await lantern(page);
    await enter(h, page);
    await spot(page, 'gallery');
    await page.locator(`.rt-wall [data-item="w${file.retreat.hung.ids[0]}"] img`).waitFor();
    await checkWall(h, page, file.retreat.hung, file.art);
    h.expect(await page.locator('.rt-art .rt-artcard').count() === file.art.length, 'missing Gallery drawing');
    if (expected) {
      checkLinks(h, next, links, expected);
      await lantern(page);
      await readSky(page);
      await checkReader(h, page, links);
    } else if (links) await readAndEdit(h, page, next, links);
    ok(h, errors);
  } finally {
    await ctx.close();
  }
}

async function moves(h, source) {
  const unversioned = source === 'local-legacy';
  const seed = unversioned ? JSON.stringify({ hung: { ids: [blue.id], at: 2 } }) : undefined;
  const { page, ctx, errors } = await h.open(seeded(h, seed), '?mute', viewport);
  try {
    const local = source === 'local' ? { hung: wall(blue) } : undefined;
    await restore(h, page, savedFile(h, { art: [blue], retreat: local }), 'seed.json');
    const visit = source === 'disk' ? null : await violet(h, page);
    if (source === 'memory') {
      await lantern(page);
      await enter(h, page);
      await spot(page, 'gallery');
      await page.getByRole('button', { name: /^Hang / }).click();
      await page.locator('.rt-wall img[src]').waitFor();
      await lantern(page);
    }
    const copy = { ...blue, id: blue.id + '~copy' };
    const mint = {
      ...blue, rev: 'mint', updated: (visit ?? blue).updated + 1, name: 'Water', nameAt: 3, n: 1,
      strokes: [{ i: 3, w: 40, p: [200, 800, 1000, 800] }],
    };
    const hung = source === 'local' ? wall(mint) : wall(copy);
    if (source === 'legacy') delete hung.versions;
    const pair = savedFile(h, { art: [copy, mint], retreat: { hung } });
    if (source === 'unsaved') await abortStroke(h, page, mint.id, true);
    const status = await restore(h, page, pair, 'pair.json');
    const disk = await records(h, page);
    const moved = disk.find((m) => m.rev === blue.rev);
    const saved = (await stored(h, page)).hung;
    const file = await crystal(h, page, 'after-move');
    const holds = (m) => file.art.some((a) => isDeepStrictEqual(a, m));
    const warned = /drawings are here for this visit only/.test(status);
    if (visit) {
      const drafts = await onDisk(page, h.SAVE + '.art', 'drafts', 'getAll');
      const [edit] = file.drafts;
      const target = file.art.find((m) => m.id === edit?.editId);
      h.expect(drafts.length === 1 && drafts[0].editId === moved?.id
        && isDeepStrictEqual(drafts[0].bases, [revision(blue), revision(visit)])
        && isDeepStrictEqual(drafts[0].strokes, visit.strokes), 'the saved edit lost its blue base');
      h.expect(file.drafts.length === 1 && isDeepStrictEqual(target?.strokes, visit.strokes)
        && isDeepStrictEqual(edit, { ...drafts[0], editId: target.id }), 'the backup lost the violet edit');
    }
    if (source === 'unsaved') {
      h.expect(warned && await page.evaluate(() => window.strokeAborted) && disk.length === 1
        && moved.id === blue.id && file.art.length === 3 && holds(mint), 'a temporary import went unreported');
      ok(h, errors);
      return;
    }
    h.expect(disk.length === 2 && moved && moved.id !== blue.id && holds({ ...blue, id: moved.id }) && holds(mint),
      'the original and imported drawings did not both land');
    const other = file.art.find((m) => m.id !== moved.id && m.id !== blue.id);
    h.expect(!file.incomplete && file.art.length === (visit ? 3 : 2)
      && (!visit || (other && isDeepStrictEqual({ ...other, id: visit.id }, visit))), 'the violet edit changed');
    const chosen = source === 'memory' || unversioned ? other : moved;
    const expected = { ...wall(chosen), at: saved.at };
    h.expect(isDeepStrictEqual(file.retreat.hung, expected), 'the backup selected another version');
    if (unversioned) delete expected.versions;
    h.expect(isDeepStrictEqual(saved, expected) && !warned,
      'the wall or storage warning followed the wrong edit');
    await freshWall(h, file);
    ok(h, errors);
  } finally {
    await ctx.close();
  }
}

async function thumbnail(h, action, png) {
  const { page, ctx, errors } = await h.open(seeded(h), '?mute', viewport);
  try {
    const db = h.SAVE + '.art';
    if (action === 'edit' || action === 'repair') {
      await restore(h, page, savedFile(h, { art: [blue] }));
      h.expect((await onDisk(page, db, 'thumbs', 'get', blue.id)).type === 'image/jpeg', 'missing original JPEG');
      if (action === 'edit') await openBlue(h, page);
      else {
        await onDisk(page, db, 'thumbs', 'delete', blue.id);
        await page.reload();
        await h.reachHub(page);
      }
    }
    await page.evaluate((png) => {
      const encode = HTMLCanvasElement.prototype.toDataURL;
      HTMLCanvasElement.prototype.toDataURL = function (type, quality) {
        if (type !== 'image/jpeg') return encode.call(this, type, quality);
        const url = encode.call(this, png ? 'image/png' : type, quality);
        window.encoded = { width: this.width, height: this.height, quality, type: url.split(';')[0].slice(5) };
        return url;
      };
    }, png);
    if (action === 'save') await start(h, page, true);
    if (action === 'restore') await restore(h, page, savedFile(h, { art: [blue] }));
    if (action === 'edit') {
      await pick(page, 'Mint ink');
      await across(page, 0.5);
      await saveAgain(page);
    }
    if (action === 'repair') {
      await enter(h, page);
      await spot(page, 'gallery');
      await page.locator('.rt-art img[src]').waitFor();
    }
    const type = png ? 'image/png' : 'image/jpeg';
    const [m] = await records(h, page);
    const thumb = await onDisk(page, db, 'thumbs', 'get', m.id);
    const encoded = await page.evaluate(() => window.encoded);
    h.expect(isDeepStrictEqual(encoded, { width: 480, height: 640, quality: 0.9, type })
      && thumb?.type === type, 'the stored thumbnail did not match the canvas');
    h.expect(m.strokes[0].i === 1 && (action !== 'edit' || m.strokes[1].i === 3), 'unexpected saved strokes');
    await page.reload();
    await enter(h, page);
    await spot(page, 'gallery');
    const image = page.locator(`.rt-art [data-item="a${m.id}"] img[src]`);
    await image.waitFor();
    h.expect(isDeepStrictEqual(await image.evaluate(thumbnailInk), [true, action === 'edit', false]),
      'the cold Gallery showed the wrong ink');
    ok(h, errors);
  } finally {
    await ctx.close();
  }
}

async function thumbnailInk(img) {
  await img.decode();
  const c = document.createElement('canvas');
  c.width = 480;
  c.height = 640;
  if (img.naturalWidth !== c.width || img.naturalHeight !== c.height) return null;
  const g = c.getContext('2d');
  g.drawImage(img, 0, 0);
  const pixel = (y) => g.getImageData(240, y, 1, 1).data;
  return [pixel(160)[2] > 180, pixel(320)[1] > 140, pixel(480)[2] > 180];
}

const signature = (m) => [1, 3, 2].map((i) => m.strokes.some((s) => s.i === i));

async function checkWall(h, page, hung, art) {
  const grid = page.locator('.rt-art .rt-artcard');
  await grid.first().waitFor();
  h.expect(await grid.count() === art.length, 'the Gallery hid a drawing');
  await grid.locator('img[src]').nth(art.length - 1).waitFor();
  const cards = page.locator('.rt-wall .rt-artcard');
  const shown = hung.ids.map((id) => art.find((m) => m.id === id && revision(m) === hung.versions[id])
    ?? art.find((m) => revision(m) === hung.versions[id]));
  const items = await cards.evaluateAll((rows) => rows.map((row) => row.dataset.item.slice(1)));
  h.expect(isDeepStrictEqual(items, hung.ids)
    && isDeepStrictEqual(await cards.locator('figcaption').allTextContents(), shown.map((m) => m.name)),
    'the wall showed the wrong drawings or order');
  await cards.locator('img[src]').nth(shown.length - 1).waitFor();
  const ink = await Promise.all(shown.map((_, i) => cards.nth(i).locator('img').evaluate(thumbnailInk)));
  h.expect(isDeepStrictEqual(ink, shown.map(signature)),
    'the wall thumbnail showed another drawing');
  const pressed = await grid.locator('[aria-pressed=true]').evaluateAll((buttons) =>
    buttons.map((b) => b.closest('[data-item]').dataset.item.slice(1)));
  h.expect(isDeepStrictEqual(pressed.sort(), hung.ids.toSorted()), 'the selected Gallery cards changed');
}

async function twoPictures(h, mode) {
  const { page, ctx, errors } = await h.open(seeded(h), '?mute', viewport);
  try {
    const local = mode === 'local';
    const temporary = mode !== 'saved';
    const retreat = local ? { hung: wall(blue) } : undefined;
    await restore(h, page, savedFile(h, { art: [blue], retreat }), 'seed.json');
    const copy = { ...blue, id: blue.id + '~copy' };
    const mint = mode === 'edit' ? await violet(h, page) : {
      ...blue, rev: 'mint', updated: 2, name: 'Water', nameAt: 3,
      strokes: [{ i: 3, w: 40, p: [200, 800, 1000, 800] }],
    };
    if (mode === 'reverse') {
      mint.t = 0;
      mint.from = [revision(blue)];
    }
    const art = mode === 'reverse' ? [mint, copy] : [copy, mint];
    const hung = { ids: [copy.id, mint.id], at: 3, versions: { ...wall(copy).versions, ...wall(mint).versions } };
    if (temporary && mode !== 'edit') await abortStroke(h, page, mint.id, true);
    const status = await restore(h, page, savedFile(h, { art, retreat: { hung } }), 'pair.json');
    const disk = JSON.parse(JSON.stringify(await records(h, page)));
    const saved = (await stored(h, page)).hung;
    const file = await crystal(h, page, 'two-pictures');
    const exact = (rows) => rows.length === 2 && rows[0].id !== rows[1].id
      && art.every((m) => rows.some((r) => isDeepStrictEqual({ ...r, id: m.id }, m)));
    const selection = local ? [blue] : [blue, mint];
    const selected = (w) => isDeepStrictEqual(w.ids.map((id) => w.versions[id]), selection.map(revision));
    h.expect(/drawings are here for this visit only/.test(status) === temporary, 'wrong storage warning');
    h.expect(temporary ? await page.evaluate(() => window.strokeAborted) && isDeepStrictEqual(disk, [blue])
      : exact(disk), 'unexpected drawings on disk');
    const exported = file.retreat.hung;
    h.expect(!file.incomplete && exact(file.art) && selected(exported)
      && exported.ids.every((id) => revision(file.art.find((m) => m.id === id)) === exported.versions[id]),
      'the download lost a drawing or its selection');
    await freshWall(h, file);
    h.expect(selected(saved), 'the device lost a selection');
    await lantern(page);
    await enter(h, page);
    await spot(page, 'gallery');
    await checkWall(h, page, saved, art);
    await rehang(h, page, saved, art);
    ok(h, errors);
  } finally {
    await ctx.close();
  }
}

async function rehang(h, page, saved, art) {
  const first = page.locator(`.rt-art [data-item="a${saved.ids[0]}"] button`);
  await first.click();
  await page.locator(`.rt-wall [data-item="w${saved.ids[0]}"]`).waitFor({ state: 'detached' });
  const left = (await stored(h, page)).hung;
  h.expect(isDeepStrictEqual(left.ids, saved.ids.slice(1)), 'another card came down');
  if (left.ids.length) await checkWall(h, page, left, art);
  await first.click();
  const again = (await stored(h, page)).hung;
  h.expect(isDeepStrictEqual(again.ids, [...saved.ids.slice(1), saved.ids[0]]), 'could not hang one picture again');
  await checkWall(h, page, again, art);
}

const copy = { ...blue, id: blue.id + '~k1' };
const mint = {
  ...blue, t: 0, updated: 2, rev: 'mint', from: [revision(blue)], name: 'Water', nameAt: 2, n: 2,
  strokes: [...blue.strokes, { i: 3, w: 40, p: [200, 800, 1000, 800] }],
};
const later = {
  ...blue, updated: 3, rev: 'violet', from: [revision(blue), revision(mint)], name: 'Cloud', nameAt: 3, n: 3,
  strokes: [...mint.strokes, { i: 2, w: 40, p: [200, 1200, 1000, 1200] }],
};

function illustrated(pages) {
  const drawings = Object.fromEntries(Object.entries(pages).map(([key, m]) => [key, m.id]));
  const chapters = Object.keys(pages);
  return {
    stories: {
      stories: [{ id: 'sky', title: 'The sky', updated: 7, chapters, drawings }],
      chapters: chapters.map((id) => ({ id, story: 'sky', kind: 'page', title: id, text: 'Above ' + id, updated: 7 })),
    },
    drafts: chapters.map((key) => {
      const m = pages[key];
      const t = key === 'water' ? 10 : key === 'home' ? 5 : m.updated;
      return { key, t, kind: m.kind, editId: m.id, bases: [revision(m)],
        strokes: [...m.strokes, { i: 1, w: 40, p: [200, t * 20, 1000, t * 20] }] };
    }),
  };
}

function checkLinks(h, file, pages, expected = illustrated(pages)) {
  const [story] = file.stories.stories;
  h.expect(file.drafts.length === expected.drafts.length, 'an edit was duplicated or dropped');
  for (const draft of expected.drafts) {
    const id = story.drawings?.[draft.key];
    const target = file.art.find((a) => a.id === id);
    const found = file.drafts.find((d) => d.key === draft.key);
    const chapter = file.stories.chapters.find((c) => c.id === draft.key);
    h.expect(story.chapters.includes(draft.key) && chapter?.text === 'Above ' + draft.key
      && target && isDeepStrictEqual({ ...target, id: draft.editId }, pages[draft.key])
      && isDeepStrictEqual(found, { ...draft, editId: id }), 'wrong picture or unfinished edit for ' + draft.key);
  }
}

async function diskLinks(h, page) {
  const art = await records(h, page);
  const drafts = await onDisk(page, h.SAVE + '.art', 'drafts', 'getAll');
  const stories = await onDisk(page, h.SAVE + '.story', 'stories', 'getAll');
  const chapters = await onDisk(page, h.SAVE + '.story', 'chapters', 'getAll');
  return JSON.parse(JSON.stringify({ art, drafts, stories: { stories, chapters }, retreat: await stored(h, page) }));
}

function selectedPair(h, file) {
  const { ids, versions } = file.retreat.hung;
  const pages = ids.map((id) => file.art.find((m) => m.id === id && revision(m) === versions[id]));
  h.expect(isDeepStrictEqual(pages.map((m) => m?.strokes), [blue.strokes, mint.strokes])
    && isDeepStrictEqual(ids.map((id) => versions[id]), [revision(blue), revision(mint)]),
    'the wall lost a selection or paired it with another revision');
}

async function clearBackup(h, page, name) {
  const [dl] = await Promise.all([page.waitForEvent('download'), button(page, 'Back up, then clear').click()]);
  const target = path.join(h.out, name + '.json');
  await dl.saveAs(target);
  await button(page, 'Keep everything').click();
  return JSON.parse(fs.readFileSync(target, 'utf8'));
}

async function changeBlue(h, page, action) {
  const before = await diskLinks(h, page);
  const [story] = before.stories.stories;
  const ridge = before.art.find((m) => m.id === story.drawings.ridge);
  h.expect(isDeepStrictEqual(ridge?.strokes, blue.strokes), 'ridge did not open the original blue drawing');
  await page.locator('.dq-tile--art').click();
  await view(h, page, ridge);
  if (action === 'remove') {
    await holdToast(h, page, () => button(page, 'Remove').click());
    await button(page, 'Undo').waitFor();
    await runFor(page, 6000);
    await resume(page);
    await page.waitForFunction((key) => !localStorage.getItem(key), h.SAVE + '.art.gone.' + ridge.id);
  } else {
    await edit(h, page);
    await pick(page, 'Violet glow ink');
    await across(page, 0.75);
    await saveAgain(page);
    await lantern(page);
    await page.locator('.dq-piece').waitFor();
    await lantern(page);
  }
  await page.locator('.dq-artroom').waitFor();
  await lantern(page);
  const after = await diskLinks(h, page);
  const [next] = after.stories.stories;
  h.expect(isDeepStrictEqual(after.drafts, before.drafts) && after.drafts.length === 1
    && after.drafts[0].editId === next.drawings.water && next.drawings.water !== ridge.id
    && isDeepStrictEqual(after.drafts[0].bases, [revision(mint)]), 'changing blue detached the water edit');
  if (action === 'remove') {
    h.expect(isDeepStrictEqual(after.art, before.art.filter((m) => m.id !== ridge.id)),
      'Undo expired without removing just blue');
    return { removed: true, unlinked: !next.drawings.ridge };
  }
  const edited = after.art.find((m) => m.id === ridge.id);
  h.expect(edited?.rev !== ridge.rev && edited?.updated > ridge.updated && edited.from.includes(revision(ridge))
    && edited.strokes.length === 2 && edited.strokes[1].i === 2
    && isDeepStrictEqual(edited.strokes[0], blue.strokes[0]),
    'the violet stroke did not advance blue in place');
  return { edited };
}

export { blue, checkReader, checkWall, clearBackup, diskLinks, leaveReader, openBlue, readSky, visitBackup, wall };
export { illustrated, mint, signature, thumbnailInk };

async function visitBackup(h, temporary, action, reverse = false, follow) {
  const { page, ctx, errors } = await h.open(seeded(h), '?mute', viewport);
  const transfer = action === 'transfer';
  const recover = action === 'recover' || transfer;
  const ink = action === 'ink';
  let second;
  try {
    await restore(h, page, savedFile(h, { art: [{ ...blue, fav: true, favAt: 1 }] }), 'seed.json');
    await lantern(page);
    await page.locator('.dq-tile--art').click();
    await view(h, page, blue);
    await button(page, 'Rename').click();
    await page.getByLabel('Name this page').fill('Blue dusk');
    await button(page, 'Save name').click();
    await page.locator('.dq-piece-h', { hasText: 'Blue dusk' }).waitFor();
    await button(page, 'Favourite').click();
    const [named] = await h.poll(page, () => records(h, page),
      ([m]) => m?.name === 'Blue dusk' && m.nameAt > mint.nameAt && m.fav === false && m.favAt > 2,
      'the new name and cleared favourite were not stored');
    await lantern(page);
    await page.locator('.dq-artroom').waitFor();
    await lantern(page);

    const repeat = action === 'repeat';
    const wave = { ...mint, t: reverse ? 2 : 0, id: repeat ? blue.id + '~pond' : mint.id, fav: true, favAt: 2 };
    const hung = { ids: [copy.id, wave.id], at: 3, versions: { ...wall(copy).versions, ...wall(wave).versions } };
    const links = illustrated({ ridge: copy, water: wave });
    if (ink || action === 'unlink') links.drafts = [];
    else if (action === 'edit' || action === 'remove' || recover || follow) links.drafts.shift();
    else links.drafts[0].strokes.push(later.strokes[2]);
    const art = reverse ? [copy, wave] : [wave, copy];
    const input = JSON.stringify(savedFile(h, { art, retreat: { hung }, ...links }));
    const labels = { name: 'Blue dusk', nameAt: named.nameAt, fav: false, favAt: named.favAt };
    const original = { ...copy, ...labels };
    const pages = { ridge: original, water: repeat ? wave : { ...wave, ...labels } };
    const water = pages.water;
    let unfinished;
    let change = {};
    const selected = () => change.removed ? [pages.water] : [pages.ridge, pages.water];
    const check = (file) => {
      h.expect(!file.incomplete && file.art.length === (change.edited || change.restored ? 3 : 2)
        && file.art.some((m) => isDeepStrictEqual({ ...m, id: original.id }, original)),
        'the visit lost or duplicated a picture');
      if (change.restored) h.expect(file.art.some((m) => isDeepStrictEqual({ ...m, id: water.id }, water)),
        'the original mint drawing was lost');
      if (ink) {
        const target = file.stories.stories[0].drawings.water;
        const saved = file.art.find((m) => m.id === target);
        h.expect(saved && isDeepStrictEqual({ ...saved, id: pages.water.id }, pages.water)
          && isDeepStrictEqual(file.drafts, unfinished ? [{ ...unfinished, editId: target }] : []),
          'the water edit changed, split or followed blue');
      } else checkLinks(h, file, pages, links);
      const id = file.stories.stories[0].drawings.ridge;
      const ridge = file.art.find((m) => m.id === id);
      h.expect(change.unlinked ? !id : ridge && isDeepStrictEqual({ ...ridge, id: pages.ridge.id }, pages.ridge),
        'the ridge chapter lost its drawing or changed ink');
      if (!change.edited && !change.removed && pages.water === water) selectedPair(h, file);
      else {
        const { ids, versions } = file.retreat.hung;
        const shown = ids.map((id) => file.art.find((m) => m.id === id && revision(m) === versions[id]));
        h.expect(isDeepStrictEqual(shown.map((m) => m?.strokes), selected().map((m) => m.strokes)),
          'the wall reversed a local choice');
      }
    };
    const show = async (p) => {
      await lantern(p);
      await enter(h, p);
      await spot(p, 'gallery');
      const selection = (await stored(h, p)).hung;
      const shown = selected();
      h.expect(isDeepStrictEqual(selection.ids.map((id) => selection.versions[id]), shown.map(revision)),
        'the wall changed order during the visit');
      const gallery = change.edited || change.removed || change.restored ? await records(h, p)
        : shown.map((m, i) => ({ ...m, id: selection.ids[i] }));
      await checkWall(h, p, selection, gallery);
      for (const m of gallery) {
        const img = p.locator(`.rt-art [data-item="a${m.id}"] img[src]`);
        h.expect(isDeepStrictEqual(await img.evaluate(thumbnailInk), signature(m)), 'wrong Gallery ink');
      }
      await lantern(p);
      await readSky(p);
      await checkReader(h, p, change.unlinked ? { water: pages.water } : pages);
      if (change.unlinked) {
        h.expect(!await p.locator('.st-read-ch[data-id="ridge"] img').count(), 'Restore reversed an unlink');
      }
    };
    if (temporary) await abortStroke(h, page, { ink: 3 }, true);
    const status = await restore(h, page, input, 'pair.json');
    h.expect(/drawings are here for this visit only/.test(status) === temporary, 'incorrect visit warning');
    const first = await diskLinks(h, page);
    if (temporary) {
      const aborted = await page.evaluate(() => window.strokeAborted);
      h.expect(aborted && isDeepStrictEqual(first.art, [{ ...blue, ...labels }]),
        'the temporary write changed the saved picture');
    } else check(first);
    const visit = await crystal(h, page, 'visit');
    check(visit);
    h.expect(isDeepStrictEqual(visit.art.map(revision), art.map(revision)), 'unexpected visit drawing order');
    check(await clearBackup(h, page, 'visit-clear'));
    await show(page);
    const download = (name) => fs.readFileSync(path.join(h.out, name + '.json'), 'utf8');
    const paint = async (p, fail) => {
      const before = await diskLinks(h, p);
      const id = before.stories.stories[0].drawings.water;
      if (ink) h.expect(!before.drafts.length, 'an unfinished drawing was already present');
      const wet = await paintWater(h, p, { ...water, id }, fail);
      const after = await diskLinks(h, p);
      const file = await crystal(h, p, 'violet');
      const edited = file.art.find((m) => m.id === file.stories.stories[0].drawings.water);
      h.expect(edited?.rev !== water.rev && edited.updated > water.updated && edited.from.includes(revision(water))
        && isDeepStrictEqual(edited.strokes, wet.strokes), 'violet did not stay on mint');
      pages.water = edited;
      if (fail) {
        [unfinished] = after.drafts;
        h.expect(isDeepStrictEqual(after.art, before.art) && after.drafts.length === 1
          && unfinished.key === wet.key && unfinished.editId === id && after.stories.stories[0].drawings.water === id
          && isDeepStrictEqual(unfinished.bases, [revision(water), revision(edited)])
          && isDeepStrictEqual(unfinished.strokes, wet.strokes), 'Save lost or duplicated the autosave');
      } else {
        h.expect(after.art.some((m) => m.id === id && revision(m) === revision(edited)), 'mint moved on Save');
        if (ink) check(after);
      }
      if (ink) {
        check(file);
        check(await clearBackup(h, p, 'violet-clear'));
        await show(p);
      } else await lantern(p);
    };
    if (ink) {
      await leaveReader(page);
      await paint(page, temporary);
    }
    await page.reload();
    await h.reachHub(page);
    await readSky(page);
    await checkReader(h, page, temporary ? { ridge: pages.ridge } : pages);
    if (temporary) {
      h.expect(!await page.locator('.st-read-ch[data-id="water"] img').count(), 'blue appeared in place of mint');
    }
    await leaveReader(page);
    if (follow) {
      await follow({ page, download, visit, pages, input });
      ok(h, errors);
      return;
    }
    if (action === 'edit' || action === 'remove') {
      change = await changeBlue(h, page, action);
      if (change.edited) pages.ridge = change.edited;
    }
    if (repeat) {
      await abortStroke(h, page, { ink: 3 }, true);
      const said = await restore(h, page, download('visit'), 'visit.json');
      h.expect(/drawings are here for this visit only/.test(said) && await page.evaluate(() => window.strokeAborted),
        'the second mint write did not fail');
      check(await crystal(h, page, 'second-visit'));
      await show(page);
      await page.reload();
      await h.reachHub(page);
    }
    const bringBack = async (p, raw, name) => {
      const said = await restore(h, p, raw, name + '.json');
      h.expect(/^Restored\. Everything/.test(said), 'could not restore ' + name);
      check(await diskLinks(h, p));
      check(await crystal(h, p, name + '-again'));
      if (recover || ink) check(await clearBackup(h, p, name + '-clear-again'));
      await show(p);
    };
    if (transfer) second = await h.open(seeded(h), '?mute', viewport);
    const p = second?.page ?? page;
    if (recover) {
      await bringBack(p, download('visit'), 'initial');
      await leaveReader(p);
      if (transfer) change = await changeBlue(h, p, 'remove');
      await paint(p, false);
      if (!transfer) change = await changeBlue(h, p, 'remove');
      change.restored = true;
    }
    await bringBack(p, download(ink ? 'violet' : 'visit'), 'visit');
    await leaveReader(p);
    if (ink) {
      const moved = await h.open(seeded(h), '?mute', viewport);
      try {
        await bringBack(moved.page, download('violet'), 'moved');
        ok(h, moved.errors);
      } finally {
        await moved.ctx.close();
      }
      change.restored = true;
      await bringBack(p, download('visit'), 'original');
      await leaveReader(p);
    }
    await bringBack(p, input, 'pair');
    if (recover || ink) {
      await p.reload();
      await h.reachHub(p);
      check(await diskLinks(h, p));
      await readSky(p);
      await checkReader(h, p, pages);
    }
    if (second) ok(h, second.errors);
    const fresh = await h.open(seeded(h), '?mute', viewport);
    try {
      await bringBack(fresh.page, download('pair-again'), 'fresh');
      ok(h, fresh.errors);
    } finally {
      await fresh.ctx.close();
    }
    ok(h, errors);
  } finally {
    await second?.ctx.close();
    await ctx.close();
  }
}

async function afterReload(h, mode) {
  const { page, ctx, errors } = await h.open(seeded(h), '?mute', viewport);
  try {
    const local = mode === 'interrupt' || mode === 'finish';
    const failed = mode === 'temporary';
    const pages = local ? { home: blue } : { ridge: copy, water: mint };
    const links = illustrated(pages);
    links.drafts[0].strokes.push(later.strokes[2]);
    const seed = savedFile(h, { art: [blue], ...(local ? links : {}) });
    await restore(h, page, seed, 'seed.json');
    const hung = { ids: [copy.id, mint.id], at: 3, versions: { ...wall(copy).versions, ...wall(mint).versions } };
    const wave = Array.from({ length: 10 }, (_, i) => ({ ...blue, id: 'wave' + i, rev: 'wave' + i, t: 10 + i }));
    const art = local ? [copy, mint, ...wave] : [mint, copy];
    const input = JSON.stringify(savedFile(h, { art, retreat: { hung }, ...(local ? {} : links) }));
    const check = (file, count) => {
      h.expect(file.art.length === count && art.slice(0, count).every((m) =>
        file.art.some((row) => isDeepStrictEqual({ ...row, id: m.id }, m))), 'incorrect Restore prefix');
      checkLinks(h, file, pages, links);
      if (count === art.length) selectedPair(h, file);
    };
    let firstCount = art.length;
    if (mode === 'interrupt') {
      await page.locator('input[type=file]').setInputFiles({
        name: 'pair.json', mimeType: 'application/json', buffer: Buffer.from(input),
      });
      await button(page, 'Restore this Save Crystal').waitFor();
      await holdArt(h, page, wave[2], 'put');
      await button(page, 'Restore this Save Crystal').click();
      await page.waitForFunction(() => !!window.finishArt);
      const partial = await diskLinks(h, page);
      h.expect(partial.art.some((m) => m.id === wave[2].id) && partial.art.length < art.length,
        'a later drawing must commit before interrupting an unfinished Restore');
      firstCount = partial.art.length;
      check(partial, firstCount);
      const other = await otherTab(h, ctx, errors);
      const crossing = await crystal(h, other, 'partial-restore');
      h.expect(!crossing.incomplete, 'a committed prefix could not be read');
      check(crossing, partial.art.length);
      await other.close();
      await page.bringToFront();
    } else {
      if (failed) await abortStroke(h, page, { ink: 3 }, true);
      const said = await restore(h, page, input, 'pair.json');
      h.expect(/drawings are here for this visit only/.test(said) === failed, 'incorrect first Restore warning');
      if (failed) {
        h.expect(await page.evaluate(() => window.strokeAborted), 'the mint write did not fail');
        await lantern(page);
        await readSky(page);
        await checkReader(h, page, pages);
      } else check(await diskLinks(h, page), art.length);
    }
    await page.reload();
    await h.reachHub(page);
    const reopened = await diskLinks(h, page);
    await readSky(page);
    if (failed) {
      const [story] = reopened.stories.stories;
      const water = reopened.drafts.find((d) => d.key === 'water');
      h.expect(isDeepStrictEqual(reopened.art, [blue]) && water?.editId && water.editId !== blue.id
        && story.drawings.water === water.editId && reopened.drafts.length === 2
        && isDeepStrictEqual(water.bases, [revision(mint)]), 'a temporary edit followed disk blue');
      await checkReader(h, page, { ridge: copy });
      h.expect(!await page.locator('.st-read-ch[data-id="water"] img').count(), 'another picture replaced mint');
    } else {
      check(reopened, firstCount);
      await checkReader(h, page, pages);
    }
    await page.reload();
    const said = await restore(h, page, input, 'pair.json');
    h.expect(/^Restored\. Everything/.test(said), 'the second Restore failed');
    const disk = await diskLinks(h, page);
    check(disk, art.length);
    const file = await crystal(h, page, 'retry');
    for (const out of [file, await clearBackup(h, page, 'retry-clear')]) {
      h.expect(!out.incomplete, 'incomplete after successful retry');
      check(out, art.length);
    }
    await lantern(page);
    await enter(h, page);
    await spot(page, 'gallery');
    await checkWall(h, page, disk.retreat.hung, disk.art);
    await lantern(page);
    await readSky(page);
    await checkReader(h, page, pages);
    await freshWall(h, file, pages, links);
    if (mode === 'saved') {
      await page.reload();
      await enter(h, page);
      await spot(page, 'gallery');
      const [ridge, water] = disk.retreat.hung.ids;
      await page.locator(`.rt-art [data-item="a${ridge}"] button`).click();
      await page.locator(`.rt-wall [data-item="w${ridge}"]`).waitFor({ state: 'detached' });
      await lantern(page);
      await page.locator('.dq-tile--story').click();
      await page.locator('.st-row', { hasText: 'The sky' }).click();
      await button(page, 'Change drawing, Pebble').click();
      await button(page, 'Remove drawing').click();
      await button(page, 'Add a drawing').waitFor();
      await h.poll(page, () => onDisk(page, h.SAVE + '.story', 'stories', 'get', 'sky'),
        (s) => !s.drawings?.ridge && s.drawings?.water === water, 'the illustration was not removed');
      await page.reload();
      await restore(h, page, input, 'pair.json');
      const next = await crystal(h, page, 'choices');
      h.expect(isDeepStrictEqual(next.retreat.hung.ids, [water])
        && isDeepStrictEqual(next.stories.stories[0].drawings, { water })
        && isDeepStrictEqual(next.drafts, file.drafts), 'Restore reversed a local choice or changed an edit');
    }
    ok(h, errors);
  } finally {
    await ctx.close();
  }
}

async function readSky(page) {
  await page.locator('.dq-tile--story').click();
  await page.locator('.st-row', { hasText: 'The sky' }).click();
  await page.getByRole('textbox', { name: /^Page,/ }).waitFor();
  await button(page, 'More').click();
  await page.getByRole('menuitem', { name: 'Read', exact: true }).click();
}

async function checkReader(h, page, pages) {
  for (const [id, m] of Object.entries(pages)) {
    const section = page.locator(`.st-read-ch[data-id="${id}"]`);
    const img = section.locator('.st-read-pic img[src]');
    h.expect(await section.locator('.st-read-text').textContent() === 'Above ' + id
      && isDeepStrictEqual(await img.evaluate(thumbnailInk), signature(m)), 'incorrect chapter image for ' + id);
  }
}

async function leaveReader(page) {
  for (const selector of ['.st-write', '.st-shelf', '.dq-tile--art']) {
    await lantern(page);
    await page.locator(selector).waitFor();
  }
}

async function readAndEdit(h, page, file, pages) {
  checkLinks(h, file, pages);
  await lantern(page);
  await readSky(page);
  await checkReader(h, page, pages);
  await leaveReader(page);
  await page.locator('.dq-tile--art').click();
  await edit(h, page);
  await button(page, 'Save').click();
  await button(page, 'Save image').waitFor();
  const disk = await records(h, page);
  const story = await onDisk(page, h.SAVE + '.story', 'stories', 'get', 'sky');
  const edited = disk.find((m) => m.id === story.drawings.water);
  const draft = file.drafts.find((d) => d.key === 'water');
  h.expect(disk.length === file.art.length && edited?.from?.includes(revision(mint))
    && isDeepStrictEqual(edited.strokes, draft.strokes), 'Keep drawing did not continue the mint page');
  for (const [key, expected] of Object.entries(pages)) {
    if (key === 'water') continue;
    const untouched = disk.find((m) => m.id === story.drawings[key]);
    h.expect(isDeepStrictEqual(untouched?.strokes, expected.strokes), 'saving mint changed ' + key);
  }
}

async function restorePair(h, seed, reverse, temporary = false, linked = false) {
  const { page, ctx, errors } = await h.open(seeded(h), '?mute', viewport);
  try {
    const local = linked ? { home: seed } : {};
    if (seed) {
      const initial = savedFile(h, { art: [seed], ...(linked ? illustrated(local) : {}) });
      await restore(h, page, initial, 'seed.json');
    }
    const reader = linked && seed === blue ? await otherTab(h, ctx, errors) : null;
    if (reader) {
      await h.reachHub(reader);
      await readSky(reader);
      await checkReader(h, reader, local);
      await page.bringToFront();
    }
    const pages = { ridge: copy, water: mint };
    const links = { ...local, ...pages };
    const hung = { ids: [copy.id, mint.id], at: 3, versions: { ...wall(copy).versions, ...wall(mint).versions } };
    const art = reverse ? [mint, copy] : [copy, mint];
    const pair = savedFile(h, { art, retreat: { hung }, ...illustrated(pages) });
    if (temporary) await abortStroke(h, page, { ink: 3 }, true);
    let file;
    for (const pass of [1, 2]) {
      const said = await restore(h, page, pair, 'pair.json');
      h.expect(/drawings are here for this visit only/.test(said) === temporary, 'incorrect storage warning');
      file = await crystal(h, page, 'pair-' + pass);
      const selected = file.retreat.hung.ids.map((id) =>
        file.art.find((m) => m.id === id && revision(m) === file.retreat.hung.versions[id]));
      h.expect(!file.incomplete && file.art.length === (seed === later ? 3 : 2) && file.art[0].rev === mint.rev
        && isDeepStrictEqual(selected.map((m) => m?.strokes), [blue.strokes, mint.strokes]),
        'the download lost the original ink or changed the wall order');
      checkLinks(h, file, links);
    }
    if (reader) {
      await reader.bringToFront();
      await checkReader(h, reader, local);
      await reader.close();
      await page.bringToFront();
    }
    const disk = await records(h, page);
    const drafts = await onDisk(page, h.SAVE + '.art', 'drafts', 'getAll');
    const story = await onDisk(page, h.SAVE + '.story', 'stories', 'get', 'sky');
    const saved = (await stored(h, page)).hung;
    h.expect(drafts.length === Object.keys(links).length && saved.ids.length === 2, 'missing draft or selection');
    for (const [key, m] of Object.entries(links)) {
      const id = story.drawings[key];
      const storedPage = disk.find((a) => a.id === id);
      h.expect(drafts.find((d) => d.key === key)?.editId === id && id
        && (temporary && m === mint ? !storedPage : storedPage && revision(storedPage) === revision(m)),
        'saved links point at another drawing for ' + key);
    }
    if (temporary) h.expect(await page.evaluate(() => window.strokeAborted)
      && disk.every((m) => m.rev !== mint.rev), 'mint was not temporary');
    const [download] = await Promise.all([page.waitForEvent('download'), button(page, 'Back up, then clear').click()]);
    const target = path.join(h.out, 'before-clear.json');
    await download.saveAs(target);
    const backup = JSON.parse(fs.readFileSync(target, 'utf8'));
    h.expect(!backup.incomplete && isDeepStrictEqual(backup.art, file.art)
      && isDeepStrictEqual(backup.retreat.hung, file.retreat.hung), 'the second backup changed a selection');
    checkLinks(h, backup, links);
    await button(page, 'Keep everything').click();
    await freshWall(h, file, links);
    if (!temporary) await page.reload();
    else await lantern(page);
    await enter(h, page);
    await spot(page, 'gallery');
    await checkWall(h, page, saved, file.art);
    await rehang(h, page, saved, file.art);
    await rehang(h, page, (await stored(h, page)).hung, file.art);
    await readAndEdit(h, page, file, links);
    ok(h, errors);
  } finally {
    await ctx.close();
  }
}

async function loneAncestor(h) {
  const { page, ctx, errors } = await h.open(seeded(h), '?mute', viewport);
  try {
    await restore(h, page, savedFile(h, { art: [later] }));
    const file = savedFile(h, { art: [copy], retreat: { hung: wall(copy) } });
    for (const pass of [1, 2]) {
      await restore(h, page, file);
      const out = await crystal(h, page, 'one-' + pass);
      h.expect(!out.incomplete && isDeepStrictEqual(out.art, [later])
        && isDeepStrictEqual(out.retreat.hung, wall(later)), 'a lone ancestor displaced its edit');
    }
    ok(h, errors);
  } finally {
    await ctx.close();
  }
}

async function sameHistory(h) {
  const { page, ctx, errors } = await h.open(seeded(h), '?mute', viewport);
  try {
    const full = { ...blue, strokes: mint.strokes, n: 2 };
    const hung = { ids: [copy.id, full.id], at: 3, versions: { ...wall(copy).versions, ...wall(full).versions } };
    await restore(h, page, savedFile(h, { art: [full] }));
    for (const art of [[copy, full], [full, copy]]) {
      await restore(h, page, savedFile(h, { art, retreat: { hung } }));
      const file = await crystal(h, page, 'same-' + art[0].n);
      const selected = file.retreat.hung.ids.map((id) => file.art.find((m) => m.id === id)?.strokes);
      h.expect(!file.incomplete && file.art.length === 2 && isDeepStrictEqual(selected, [copy.strokes, full.strokes]),
        'matching revisions hid distinct ink');
      await freshWall(h, file);
    }
    ok(h, errors);
  } finally {
    await ctx.close();
  }
}

async function missingTarget(h) {
  const { page, ctx, errors } = await h.open(seeded(h), '?mute', viewport);
  try {
    await restore(h, page, savedFile(h, { art: [blue] }));
    const pages = { water: mint };
    const links = illustrated(pages);
    for (const art of [[], [{ ...mint, strokes: null }]]) {
      await restore(h, page, savedFile(h, { art, ...links }));
      const file = await crystal(h, page, 'missing-' + art.length);
      const [draft] = file.drafts;
      h.expect(file.drafts.length === 1 && !draft.editId && !draft.bases
        && isDeepStrictEqual(draft.strokes, links.drafts[0].strokes)
        && file.stories.chapters.some((c) => c.text === 'Above water') && !file.stories.stories[0].drawings?.water,
        'a missing picture claimed local ink or lost its words or strokes');
    }
    ok(h, errors);
  } finally {
    await ctx.close();
  }
}

export const scenarios = {
  'retreat-crystal-interrupt-linked': (h) => afterReload(h, 'interrupt'),
  'retreat-crystal-finish-linked': (h) => afterReload(h, 'finish'),
  'retreat-crystal-retry-temporary': (h) => afterReload(h, 'temporary'),
  'retreat-crystal-retry-saved': (h) => afterReload(h, 'saved'),
  'retreat-crystal-visit-temporary': (h) => visitBackup(h, true),
  'retreat-crystal-visit-saved': (h) => visitBackup(h, false),
  'retreat-crystal-visit-edit': (h) => visitBackup(h, true, 'edit'),
  'retreat-crystal-visit-edit-reverse': (h) => visitBackup(h, true, 'edit', true),
  'retreat-crystal-visit-edit-saved': (h) => visitBackup(h, false, 'edit'),
  'retreat-crystal-visit-remove': (h) => visitBackup(h, true, 'remove'),
  'retreat-crystal-visit-remove-reverse': (h) => visitBackup(h, true, 'remove', true),
  'retreat-crystal-visit-remove-saved': (h) => visitBackup(h, false, 'remove'),
  'retreat-crystal-visit-repeat': (h) => visitBackup(h, true, 'repeat'),
  'retreat-crystal-visit-transfer': (h) => visitBackup(h, true, 'transfer'),
  'retreat-crystal-visit-transfer-reverse': (h) => visitBackup(h, true, 'transfer', true),
  'retreat-crystal-visit-transfer-saved': (h) => visitBackup(h, false, 'transfer'),
  'retreat-crystal-visit-recover': (h) => visitBackup(h, true, 'recover'),
  'retreat-crystal-visit-recover-reverse': (h) => visitBackup(h, true, 'recover', true),
  'retreat-crystal-visit-recover-saved': (h) => visitBackup(h, false, 'recover'),
  'retreat-crystal-visit-ink': (h) => visitBackup(h, true, 'ink'),
  'retreat-crystal-visit-ink-reverse': (h) => visitBackup(h, true, 'ink', true),
  'retreat-crystal-visit-ink-saved': (h) => visitBackup(h, false, 'ink'),
  'retreat-crystal-same-history': sameHistory,
  'retreat-crystal-missing-target': missingTarget,
  'retreat-crystal-lineage-blue': (h) => restorePair(h, later, false, false, true),
  'retreat-crystal-lineage-temporary': (h) => restorePair(h, later, false, true, true),
  'retreat-crystal-lineage-mint': (h) => restorePair(h, later, true, false, true),
  'retreat-crystal-empty-blue': (h) => restorePair(h, null, false),
  'retreat-crystal-empty-mint': (h) => restorePair(h, null, true),
  'retreat-crystal-link-saved': (h) => restorePair(h, blue, false),
  'retreat-crystal-link-temporary': (h) => restorePair(h, blue, false, true),
  'retreat-crystal-link-local': (h) => restorePair(h, blue, true, false, true),
  'retreat-crystal-link-local-temporary': (h) => restorePair(h, blue, true, true, true),
  'retreat-crystal-lone-ancestor': loneAncestor,
  'retreat-crystal-readable-pages': (h) => partial(h, 'persistent'),
  'retreat-crystal-readable-once': (h) => partial(h, 'once'),
  'retreat-crystal-readable-clear': (h) => partial(h, 'clear'),
  'retreat-crystal-move-file': (h) => moves(h, 'file'),
  'retreat-crystal-move-local': (h) => moves(h, 'local'),
  'retreat-crystal-move-disk': (h) => moves(h, 'disk'),
  'retreat-crystal-move-legacy': (h) => moves(h, 'legacy'),
  'retreat-crystal-move-local-legacy': (h) => moves(h, 'local-legacy'),
  'retreat-crystal-move-memory': (h) => moves(h, 'memory'),
  'retreat-crystal-move-unsaved': (h) => moves(h, 'unsaved'),
  'retreat-gallery-png-save': (h) => thumbnail(h, 'save', true),
  'retreat-gallery-png-edit': (h) => thumbnail(h, 'edit', true),
  'retreat-gallery-png-restore': (h) => thumbnail(h, 'restore', true),
  'retreat-gallery-png-repair': (h) => thumbnail(h, 'repair', true),
  'retreat-gallery-jpeg-save': (h) => thumbnail(h, 'save', false),
  'retreat-gallery-jpeg-edit': (h) => thumbnail(h, 'edit', false),
  'retreat-gallery-jpeg-restore': (h) => thumbnail(h, 'restore', false),
  'retreat-crystal-two-wall-temporary': (h) => twoPictures(h, 'temporary'),
  'retreat-crystal-two-wall-saved': (h) => twoPictures(h, 'saved'),
  'retreat-crystal-two-wall-reverse': (h) => twoPictures(h, 'reverse'),
  'retreat-crystal-two-wall-local': (h) => twoPictures(h, 'local'),
  'retreat-crystal-two-wall-edit': (h) => twoPictures(h, 'edit'),
};
