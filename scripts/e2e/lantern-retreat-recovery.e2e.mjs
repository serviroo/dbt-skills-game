import { isDeepStrictEqual } from 'node:util';
import { pick } from './art-eraser-glow.e2e.mjs';
import {
  abortStroke, across, edit, lantern, records, revision, saveAgain, start, view, viewport,
} from './lantern-retreat-crystal.e2e.mjs';
import { button, drawing, enter, ok, savedFile, seeded, spot, stored } from './lantern-retreat.e2e.mjs';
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

async function freshWall(h, file) {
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
    h.expect(isDeepStrictEqual(await image.evaluate(thumbnailInk), [true, action === 'edit']),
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
  return [pixel(160)[2] > 180, pixel(320)[1] > 140];
}

async function checkWall(h, page, hung, art) {
  const grid = page.locator('.rt-art .rt-artcard');
  await grid.first().waitFor();
  h.expect(await grid.count() === art.length, 'the Gallery hid a drawing');
  await grid.locator('img[src]').nth(art.length - 1).waitFor();
  const cards = page.locator('.rt-wall .rt-artcard');
  const shown = hung.ids.map((id) => art.find((m) => revision(m) === hung.versions[id]));
  const items = await cards.evaluateAll((rows) => rows.map((row) => row.dataset.item.slice(1)));
  h.expect(isDeepStrictEqual(items, hung.ids)
    && isDeepStrictEqual(await cards.locator('figcaption').allTextContents(), shown.map((m) => m.name)),
    'the wall showed the wrong drawings or order');
  await cards.locator('img[src]').nth(shown.length - 1).waitFor();
  const ink = await Promise.all(shown.map((_, i) => cards.nth(i).locator('img').evaluate(thumbnailInk)));
  h.expect(isDeepStrictEqual(ink, shown.map((m) => [m.strokes[0].i === 1, m.strokes[0].i === 3])),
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
    const first = page.locator(`.rt-art [data-item="a${saved.ids[0]}"] button`);
    await first.click();
    await page.locator(`.rt-wall [data-item="w${saved.ids[0]}"]`).waitFor({ state: 'detached' });
    h.expect(isDeepStrictEqual((await stored(h, page)).hung.ids, saved.ids.slice(1)), 'another card came down');
    await first.click();
    const again = (await stored(h, page)).hung;
    h.expect(isDeepStrictEqual(again.ids, [...saved.ids.slice(1), saved.ids[0]]), 'could not hang one picture again');
    await checkWall(h, page, again, art);
    ok(h, errors);
  } finally {
    await ctx.close();
  }
}

export const scenarios = {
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
