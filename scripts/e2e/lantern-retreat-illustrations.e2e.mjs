import { isDeepStrictEqual as same } from 'node:util';
import { inkAt, pick } from './art-eraser-glow.e2e.mjs';
import { holdToast, pauseClock, resume, runFor } from './clock.mjs';
import {
  abortStroke, across, edit, lantern, paintWater, revision, saveAgain, view, viewport,
} from './lantern-retreat-crystal.e2e.mjs';
import {
  blue, checkReader, checkWall, clearBackup, diskLinks, leaveReader, openBlue, readSky, visitBackup, wall,
  illustrated, mint, signature, thumbnailInk,
} from './lantern-retreat-recovery.e2e.mjs';
import { button, enter, ok, savedFile, seeded, spot, stored } from './lantern-retreat.e2e.mjs';
import { crystal, restore } from './newer-save-safety.e2e.mjs';
import { onDisk } from './storage-never-answers.e2e.mjs';

const title = 'Evening water';
const storySky = { id: 'sky', title: 'The sky' };
const story = (file) => file.stories.stories[0];
const picture = (file, key) => file.art.find((m) => m.id === story(file).drawings?.[key]);
const matches = (actual, expected) => actual && same({ ...actual, id: expected.id }, expected);
const chosen = (file) => {
  const { ids, versions } = file.retreat.hung;
  return ids.map((id) => file.art.find((m) => m.id === id && revision(m) === versions[id]));
};

async function bring(h, page, data, name) {
  const status = await restore(h, page, data, name + '.json');
  h.expect(/^Restored\. Everything/.test(status), 'Restore did not finish for ' + name);
}

async function waterInk(h, img, m) {
  if (!m.strokes.some((s) => s.i === 3)) return;
  const hues = await img.evaluate(async (image) => {
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = 480;
    canvas.height = 640;
    const g = canvas.getContext('2d');
    g.drawImage(image, 0, 0);
    const band = (y) => Array.from({ length: 9 }, (_, i) => [...g.getImageData(240, y - 4 + i, 1, 1).data]);
    return [band(320), band(480)];
  });
  const mintBand = hues[0].some(([r, g, b]) => g > r && g > b && g > 140);
  const violetBand = hues[1].some(([r, g, b]) => b > r && r > g && b > 180);
  h.expect(mintBand && violetBand === m.strokes.some((s) => s.i === 2),
    'the mint or violet band changed colour');
}

async function reader(h, page, pages, name, chapters = ['ridge', 'water']) {
  if (name === 'The sky') await readSky(page);
  else {
    await page.locator('.dq-tile--story').click();
    await page.locator('.st-row', { hasText: name }).click();
    await page.getByRole('textbox', { name: /^Page,/ }).waitFor();
    await button(page, 'More').click();
    await page.getByRole('menuitem', { name: 'Read', exact: true }).click();
  }
  await checkReader(h, page, pages);
  for (const key of chapters) {
    const chapter = page.locator(`.st-read-ch[data-id="${key}"]`);
    if (pages[key]) await waterInk(h, chapter.locator('img[src]'), pages[key]);
    else h.expect(await chapter.locator('.st-read-text').textContent() === 'Above ' + key
      && !await chapter.locator('img').count(), key + ' did not show words alone');
  }
  h.expect(await page.locator('.st-reader h1').textContent() === name, 'wrong story title');
  await leaveReader(page);
}

async function changeStory(h, page, unlink, replace, chapter = 'water', opener = /^Change drawing/, book = storySky) {
  await page.locator('.dq-tile--story').click();
  await page.locator('.st-row', { hasText: book.title }).click();
  await page.locator('.st-write .st-title').waitFor();
  await page.getByRole('textbox', { name: /^Page,/ }).waitFor();
  if (unlink || replace) {
    await page.locator('.st-chbtn').click();
    await page.locator('.st-chrow-b', { hasText: chapter }).click();
    await page.locator('.st-chbtn-t', { hasText: chapter }).waitFor();
    await page.getByRole('button', { name: opener }).click();
    if (replace) await page.locator(`.st-pick[data-piece="${replace.id}"]`).click();
    else {
      await button(page, 'Remove drawing').click();
      await button(page, 'Add a drawing').waitFor();
    }
  } else {
    await page.locator('.st-write .st-title').fill(title);
    await page.getByRole('textbox', { name: /^Page,/ }).click();
  }
  await h.poll(page, () => onDisk(page, h.SAVE + '.story', 'stories', 'get', book.id),
    (s) => replace ? s.drawings?.[chapter] === replace.id : unlink ? !s.drawings?.[chapter] : s.title === title,
    'the story change was not stored');
  await lantern(page);
  await page.locator('.st-shelf').waitFor();
  await lantern(page);
}

async function remove(h, page, m, installed = false) {
  await page.locator('.dq-tile--art').click();
  await view(h, page, m);
  await holdToast(h, page, () => button(page, 'Remove').click(), { installed });
  await button(page, 'Undo').waitFor();
  await runFor(page, 6000);
  await resume(page);
  await page.waitForFunction((key) => !localStorage.getItem(key), h.SAVE + '.art.gone.' + m.id);
  await page.locator('.dq-artroom').waitFor();
  await lantern(page);
  const file = await diskLinks(h, page);
  h.expect(!file.art.some((x) => x.id === m.id), 'the drawing survived removal');
  return file;
}

async function paint(h, page, key) {
  const original = picture(await diskLinks(h, page), key);
  const wet = await paintWater(h, page, original, false);
  const edited = picture(await diskLinks(h, page), key);
  h.expect(edited.id === original.id && edited.from.includes(revision(original))
    && edited.updated > original.updated && edited.rev !== original.rev && same(edited.strokes, wet.strokes)
    && edited.name === original.name && edited.nameAt === original.nameAt
    && edited.fav === original.fav && edited.favAt === original.favAt, 'edit changed the drawing or its labels');
  return edited;
}

function verify(h, file, { pages, name, selected, draft, other, originals, count }) {
  h.expect(!file.incomplete && story(file).title === name, 'incomplete backup or lost title');
  if (count) h.expect(file.art.length === count, 'wrong number of saved revisions');
  for (const [key, m] of Object.entries(pages)) {
    h.expect(matches(picture(file, key), m), key + ' has the wrong ink, history or labels');
  }
  if (!pages.water) h.expect(!story(file).drawings?.water, 'an explicit removal was undone');
  for (const m of originals) {
    h.expect(file.art.some((row) => matches(row, m)), 'lost an independently supplied drawing');
  }
  const shown = chosen(file);
  h.expect(shown.length === selected.length && shown.every((m, i) => matches(m, selected[i])),
    'the selected wall revisions or order changed');
  h.expect(file.drafts.length === Number(!!draft) + Number(!!other), 'unfinished work duplicated or lost');
  if (other) h.expect(file.drafts.some((d) => same(d, other)), 'a separate unfinished drawing changed');
  if (draft) {
    const saved = file.drafts.find((d) => d.key === draft.key);
    h.expect(same(saved, { ...draft, editId: picture(file, 'water').id }), 'the unfinished edit changed target or ink');
  }
}

async function inspect(h, page, expected, name) {
  const disk = await diskLinks(h, page);
  verify(h, disk, expected);
  const file = await crystal(h, page, name);
  verify(h, file, expected);
  verify(h, await clearBackup(h, page, name + '-clear'), expected);
  await lantern(page);
  await gallery(h, page, disk, expected.selected);
  await reader(h, page, expected.pages, expected.name);
  return file;
}

async function gallery(h, page, disk, selected) {
  await enter(h, page);
  await spot(page, 'gallery');
  if (selected.length) await checkWall(h, page, disk.retreat.hung, disk.art);
  else {
    await page.locator('.rt-art .rt-artcard img[src]').first().waitFor();
    h.expect(!await page.locator('.rt-wall .rt-artcard, .rt-art [aria-pressed=true]').count(), 'a drawing rehung');
  }
  for (const [i, m] of selected.entries()) {
    await waterInk(h, page.locator('.rt-wall .rt-artcard img[src]').nth(i), m);
  }
  for (const m of disk.art) {
    const img = page.locator(`.rt-art [data-item="a${m.id}"] img[src]`);
    h.expect(same(await img.evaluate(thumbnailInk), signature(m)), 'the Gallery showed different ink');
  }
  await lantern(page);
}

function journey(h, temporary, action) {
  const files = action === 'files', returned = action === 'return', unlink = action === 'unlink';
  const local = action === 'local';
  return visitBackup(h, temporary, action, false, async ({ page, download, visit, pages, input }) => {
    const first = download('visit');
    let second;
    if (files) {
      await bring(h, page, first, 'recover');
      const saved = await crystal(h, page, 'recovered');
      verify(h, saved, {
        name: 'The sky', pages, selected: Object.values(pages), draft: visit.drafts[0], originals: [],
      });
      second = download('recovered');
    }
    const transfer = local ? null : await h.open(seeded(h), '?mute', viewport);
    const p = transfer?.page ?? page;
    try {
      const other = action === 'suffix' ? { key: 'water', kind: 'today', t: 4, strokes: blue.strokes } : undefined;
      if (other) await bring(h, p, savedFile(h, { drafts: [other] }), 'separate');
      if (!local) await bring(h, p, first, 'first');
      if (second) await bring(h, p, second, 'second');
      const start = await diskLinks(h, p);
      const draft = start.drafts.find((d) => d.editId);
      if (other) h.expect(draft.key !== other.key, 'the draft keys did not collide');
      if (!unlink) {
        const before = visit.drafts[0];
        h.expect(same(draft.strokes, before.strokes) && same(draft.bases, before.bases)
          && draft.kind === before.kind && draft.prompt === before.prompt && draft.t === before.t,
        'transfer changed the draft');
      }
      verify(h, start, { pages, name: 'The sky', selected: Object.values(pages), draft, other, originals: [] });
      if (!local) await lantern(p);
      await reader(h, p, pages, 'The sky');
      const originals = Object.values(pages);
      const expected = { pages: { ...pages }, name: title, draft, other, originals };
      let destination = p;
      if (files) {
        await changeStory(h, p, false);
        expected.pages.ridge = await paint(h, p, 'ridge');
        const detached = await remove(h, p, picture(start, 'water'));
        const [loose] = detached.drafts;
        h.expect(detached.drafts.length === 1 && loose.key === draft.key && same(loose.strokes, draft.strokes)
          && !loose.editId && !loose.bases && loose.base === undefined, 'removal lost the freestanding drawing');
        expected.selected = [expected.pages.ridge];
      } else if (returned) {
        expected.pages.water = await paint(h, p, 'water');
        expected.name = 'The sky';
        expected.selected = [pages.ridge, temporary ? expected.pages.water : pages.water];
        expected.originals = expected.selected;
        const back = await crystal(h, p, 'edited');
        verify(h, back, { ...expected, selected: Object.values(expected.pages), originals: [] });
        second = download('edited');
        destination = page;
      } else {
        if (!unlink && !local) await remove(h, p, picture(start, 'ridge'));
        expected.pages.water = await paint(h, p, 'water');
        expected.selected = [expected.pages.water];
        if (local) {
          await remove(h, p, picture(start, 'ridge'));
          second = input;
          const original = JSON.parse(input);
          expected.originals = original.art;
          expected.pages.ridge = picture(original, 'ridge');
        }
        if (unlink) {
          await remove(h, p, picture(start, 'ridge'));
          await changeStory(h, p, true);
          await enter(h, p);
          await spot(p, 'gallery');
          const id = expected.pages.water.id;
          await p.locator(`.rt-art [data-item="a${id}"] button`).click();
          await p.locator(`.rt-wall [data-item="w${id}"]`).waitFor({ state: 'detached' });
          await lantern(p);
          const before = await diskLinks(h, p);
          h.expect(!before.drafts.length && !before.retreat.hung.ids.length && !story(before).drawings.water,
            'water still had a draft, wall selection or chapter link');
          expected.name = 'The sky';
          expected.selected = [];
          expected.originals = [pages.ridge, expected.pages.water];
          delete expected.pages.water;
        } else await changeStory(h, p, false);
      }
      await bring(h, destination, second ?? first, 'repeat');
      await inspect(h, destination, expected, 'after');
      const fresh = await h.open(seeded(h), '?mute', viewport);
      try {
        await bring(h, fresh.page, download('after'), 'fresh');
        await inspect(h, fresh.page, expected, 'final');
        if (files) {
          await fresh.page.locator('.dq-tile--art').click();
          await edit(h, fresh.page);
          await button(fresh.page, 'Save').click();
          await button(fresh.page, 'Save image').waitFor();
          const done = await diskLinks(h, fresh.page);
          const saved = picture(done, 'water');
          h.expect(done.drafts.length === 1 && done.drafts[0].key === draft.key && same(done.drafts[0].strokes,
            draft.strokes) && saved.from.includes(revision(pages.water))
            && same(saved.strokes, draft.strokes) && matches(picture(done, 'ridge'), expected.pages.ridge),
          'the restored draft was not usable on its original drawing');
        }
        ok(h, fresh.errors);
      } finally {
        await fresh.ctx.close();
      }
      if (transfer) ok(h, transfer.errors);
    } finally {
      await transfer?.ctx.close();
    }
  });
}

async function freshCopy(h, backup, expected, name = 'fresh') {
  const fresh = await h.open(seeded(h), '?mute', viewport);
  try {
    await bring(h, fresh.page, backup, 'fresh');
    await inspect(h, fresh.page, expected, name);
    ok(h, fresh.errors);
  } finally {
    await fresh.ctx.close();
  }
}

async function replay(h, page, backup, expected) {
  await page.reload();
  await h.reachHub(page);
  await bring(h, page, backup, 'return');
  verify(h, await diskLinks(h, page), expected);
  await bring(h, page, backup, 'repeat');
  const again = await inspect(h, page, expected, 'again');
  await freshCopy(h, again, expected);
}

function revisions(h, action, reverse = false) {
  return visitBackup(h, false, action, reverse, async ({ page, download }) => {
    const first = download('visit');
    const transfer = await h.open(seeded(h), '?mute', viewport);
    const p = transfer.page;
    try {
      await bring(h, p, first, 'original');
      await lantern(p);
      const start = await diskLinks(h, p);
      const plain = picture(start, 'water'), ridge = picture(start, 'ridge');
      const [draft] = start.drafts;
      const edited = await paint(h, p, 'water');
      h.expect(edited.strokes.at(-1).i === 2 && same(draft.bases, [revision(plain)]), 'wrong edit or base');
      await changeStory(h, p, false);
      const expected = { pages: { ridge, water: edited }, name: title, draft, originals: [ridge, plain], count: 2 };
      if (action === 'earlier') {
        expected.pages.water = plain;
        expected.selected = [ridge];
        await remove(h, p, edited);
        await replay(h, p, first, expected);
      } else {
        const returning = action === 'later' || action === 'wall';
        if (returning) expected.originals = [ridge];
        if (!returning) {
          await bring(h, p, first, 'both');
          expected.count = 3;
        }
        expected.selected = [ridge, edited];
        const pair = await inspect(h, p, expected, 'pair');
        if (action === 'wall') {
          await bring(h, page, pair, 'edited');
          expected.count = 3;
          expected.originals = [ridge, plain];
          expected.selected = [ridge, plain];
          const separate = await inspect(h, page, expected, 'separate');
          await freshCopy(h, separate, expected, 'wall-fresh');
          await remove(h, page, picture(await diskLinks(h, page), 'water'));
          await replay(h, page, separate, expected);
          ok(h, transfer.errors);
          return;
        }
        const here = returning ? page : p;
        if (!returning) {
          const rows = await diskLinks(h, p);
          const older = rows.art.find((m) => matches(m, plain));
          h.expect(rows.art.length === 3 && older && older.id !== edited.id
            && matches(picture(rows, 'water'), edited), 'the two separate water revisions were not available');
          if (action !== 'edited') await remove(h, p, older);
        }
        if (action !== 'plain') {
          const removed = await remove(h, here, picture(await diskLinks(h, here), 'water'), action === 'both');
          h.expect(removed.drafts.length === 1 && !removed.drafts[0].editId
            && same(removed.drafts[0].strokes, draft.strokes), 'removal changed the loose edit');
          expected.selected = [ridge];
        }
        await replay(h, here, pair, expected);
        await bring(h, here, first, 'older');
        expected.count = 3;
        expected.originals = [ridge, plain];
        await inspect(h, here, expected, 'older-again');
      }
      ok(h, transfer.errors);
    } finally {
      await transfer.ctx.close();
    }
  });
}

const oldPages = { ridge: blue, water: { ...mint, id: 'pond' } };

async function existing(h, pages = oldPages) {
  const profile = await h.open(seeded(h, { hung: wall(blue) }), '?mute', viewport);
  const { page } = profile;
  try {
    await h.reachHub(page);
    const { stories } = illustrated(pages);
    const old = { ...stories.stories[0], created: 1, notes: 'notes', rev: 'initial' };
    const chapters = [...stories.chapters, { id: 'notes', story: 'sky', title: 'Notes', text: '', kind: 'notes' }];
    await page.evaluate(async ({ key, art, old, chapters }) => {
      const write = (db, stores, apply) => new Promise((done, fail) => {
        const open = indexedDB.open(key + db, 1);
        open.onerror = () => fail(open.error);
        open.onupgradeneeded = () => {
          for (const name of stores) {
            const keyed = name === 'chapters' || name === 'stories';
            const store = open.result.createObjectStore(name, keyed ? { keyPath: 'id' } : undefined);
            if (name === 'chapters') store.createIndex('story', 'story');
          }
        };
        open.onsuccess = () => {
          const tx = open.result.transaction(stores, 'readwrite');
          tx.onabort = () => fail(tx.error);
          tx.oncomplete = () => { open.result.close(); done(); };
          apply(tx);
        };
      });
      await write('.art', ['meta', 'strokes', 'thumbs', 'drafts'], (tx) => {
        for (const { strokes, ...m } of art) {
          tx.objectStore('meta').put(m, m.id);
          tx.objectStore('strokes').put(strokes, m.id);
        }
      });
      await write('.story', ['stories', 'chapters', 'cards', 'days'], (tx) => {
        tx.objectStore('stories').put(old);
        for (const c of chapters) tx.objectStore('chapters').put({ updated: 7, rev: 'initial', ...c });
      });
    }, { key: h.SAVE, art: Object.values(oldPages), old, chapters });
    await page.reload();
    await h.reachHub(page);
    h.expect(same(story(await diskLinks(h, page)), old), 'the existing illustrated story changed before use');
    return profile;
  } catch (error) {
    await profile.ctx.close();
    throw error;
  }
}

async function upgrade(h, action) {
  const shared = action === 'shared';
  const { page, ctx, errors } = await existing(h, shared ? { ridge: blue, water: blue } : oldPages);
  let other;
  try {
    const expected = { pages: { ...oldPages }, name: 'The sky', selected: [blue], originals: [blue], count: 2 };
    let backup;
    if (action === 'drawing') {
      const disk = await diskLinks(h, page);
      backup = savedFile(h, { art: disk.art, stories: disk.stories });
      await remove(h, page, oldPages.water);
    } else if (shared) {
      await changeStory(h, page, false, oldPages.water);
      const water = await paint(h, page, 'water');
      await changeStory(h, page, false, water, 'ridge');
      expected.pages = { ridge: water, water };
      backup = await inspect(h, page, expected, 'shared');
      await remove(h, page, water);
    } else {
      other = await existing(h);
      const unlink = action === 'unlink';
      await changeStory(h, page, unlink, unlink ? undefined : blue);
      if (unlink) delete expected.pages.water;
      else expected.pages.water = blue;
      expected.originals.push(oldPages.water);
      const changed = story(await diskLinks(h, page));
      await changeStory(h, other.page, false);
      expected.name = title;
      backup = await inspect(h, other.page, { ...expected, pages: oldPages }, 'renamed');
      h.expect(story(backup).updated > changed.updated, 'the title did not change after the picture choice');
      ok(h, other.errors);
    }
    await replay(h, page, backup, expected);
    ok(h, errors);
  } finally {
    await other?.ctx.close();
    await ctx.close();
  }
}

async function unfinished(h, hung) {
  const { page, ctx, errors } = await h.open(seeded(h), '?mute', viewport);
  try {
    const water = oldPages.water;
    const { drafts } = illustrated({ water });
    const retreat = { hung: hung ? wall(water) : { ids: [], at: 2 } };
    await abortStroke(h, page, water.id, true);
    const status = await restore(h, page, savedFile(h, { art: [water], drafts, retreat }));
    h.expect(/drawings are here for this visit only/.test(status) && await page.evaluate(() => window.strokeAborted),
      'the drawing did not stay in memory');
    const visit = await crystal(h, page, 'draft-only');
    const disk = await diskLinks(h, page);
    h.expect(!disk.art.length && !disk.stories.stories.length && same(disk.drafts, visit.drafts)
      && disk.drafts.length === 1 && same(disk.drafts[0], { ...drafts[0], editId: visit.art[0].id }),
      'missing the surviving unfinished edit');
    await page.reload();
    await h.reachHub(page);
    await bring(h, page, visit, 'return');
    const saved = await diskLinks(h, page);
    for (const file of [saved, await crystal(h, page, 'after'), await clearBackup(h, page, 'after-clear')]) {
      h.expect(!file.incomplete && file.art.length === 1 && matches(file.art[0], water)
        && same(file.drafts, [{ ...drafts[0], editId: file.art[0].id }])
        && same(chosen(file), hung ? file.art : []), 'wrong saved page, draft or wall before opening the editor');
    }
    await lantern(page);
    await enter(h, page);
    await spot(page, 'gallery');
    if (hung) await checkWall(h, page, saved.retreat.hung, saved.art);
    else h.expect(!await page.locator('.rt-wall .rt-artcard').count(), 'a drawing was hung without a choice');
    await lantern(page);
    await page.locator('.dq-tile--art').click();
    await edit(h, page);
    const ink = await page.locator('.dq-ink-ink').evaluate((c) =>
      [...c.getContext('2d').getImageData(600, 800, 1, 1).data]);
    h.expect(ink[1] > ink[0] && ink[1] > ink[2], 'missing mint in the resumed edit');
    ok(h, errors);
  } finally {
    await ctx.close();
  }
}

async function interruptDraft(h, page) {
  await page.evaluate((name) => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      const request = put.apply(this, args);
      if (this.transaction.db.name === name && this.name === 'drafts') {
        IDBObjectStore.prototype.put = put;
        this.transaction.addEventListener('abort', (e) => { window.draftAborted = e.isTrusted; });
        this.transaction.abort();
      }
      return request;
    };
  }, h.SAVE + '.art');
}

async function memoryDraft(h) {
  const { page, ctx, errors } = await existing(h);
  try {
    const { drafts } = illustrated({ water: oldPages.water });
    const backup = savedFile(h, { art: Object.values(oldPages), drafts });
    await interruptDraft(h, page);
    await restore(h, page, backup);
    const visit = await crystal(h, page, 'memory');
    h.expect(same(visit.drafts, drafts) && !(await diskLinks(h, page)).drafts.length,
      'the failed draft write did not leave one edit in memory alone');
    await lantern(page);
    await remove(h, page, oldPages.water);
    const loose = await crystal(h, page, 'loose');
    h.expect(loose.drafts.length === 1 && !loose.drafts[0].editId && same(loose.drafts[0].strokes, drafts[0].strokes),
      'memory lost the loose draft');
    await bring(h, page, visit, 'recover');
    const expected = { pages: oldPages, name: 'The sky', selected: [blue], originals: [], draft: drafts[0], count: 2 };
    await inspect(h, page, expected, 'saved');
    await replay(h, page, visit, expected);
    ok(h, errors);
  } finally {
    await ctx.close();
  }
}

async function wetPage(h, page, m) {
  await page.locator('.dq-tile--art').click();
  await view(h, page, m);
  await edit(h, page);
  await pick(page, 'Violet glow ink');
  await across(page, 0.75);
  await lantern(page);
  await page.locator('.dq-piece').waitFor();
  await lantern(page);
  await page.locator('.dq-artroom').waitFor();
  await lantern(page);
  const file = await crystal(h, page, 'attached');
  const [original] = file.drafts;
  h.expect(file.drafts.length === 1 && original.editId === m.id && same(original.bases, [revision(m)])
    && original.strokes.at(-1).i === 2, 'unfinished violet missing');
  return file;
}

async function redraw(h, action) {
  const { page, ctx, errors } = await existing(h);
  let transfer;
  try {
    const file = await wetPage(h, page, oldPages.water);
    const [original] = file.drafts;
    await lantern(page);
    await remove(h, page, oldPages.water);
    const loose = await crystal(h, page, 'loose');
    h.expect(loose.drafts.length === 1 && !loose.drafts[0].editId && loose.drafts[0].key === original.key
      && same(loose.drafts[0].strokes, original.strokes), 'removal changed the draft');
    const expected = { pages: oldPages, name: 'The sky', selected: [blue], originals: [], draft: original, count: 2 };
    if (action === 'first' || action === 'last') {
      transfer = await h.open(seeded(h), '?mute', viewport);
      const p = transfer.page;
      await bring(h, p, action === 'first' ? loose : file, 'first');
      const one = await diskLinks(h, p);
      h.expect(one.drafts.length === 1 && !!one.drafts[0].editId === (action === 'last'), 'wrong first draft');
      await bring(h, p, action === 'first' ? file : loose, 'second');
      verify(h, await diskLinks(h, p), expected);
      await replay(h, p, loose, expected);
      ok(h, transfer.errors);
      ok(h, errors);
      return;
    }
    if (action === 'retry') {
      await interruptDraft(h, page);
      const status = await restore(h, page, file);
      const disk = await diskLinks(h, page);
      h.expect(await page.evaluate(() => window.draftAborted) && same(disk.drafts, loose.drafts)
        && matches(picture(disk, 'water'), oldPages.water), 'the stopped attachment changed disk');
      verify(h, await crystal(h, page, 'temporary'), expected);
      await bring(h, page, file, 'again');
      await page.reload();
      await h.reachHub(page);
      const again = await inspect(h, page, expected, 'durable');
      await freshCopy(h, again, expected);
      h.expect(/drawings are here for this visit only/.test(status), 'missing temporary draft warning');
      ok(h, errors);
      return;
    }
    if (action === 'open') {
      await page.reload();
      await h.reachHub(page);
    } else await lantern(page);
    await page.locator('.dq-tile--art').click();
    await edit(h, page);
    if (action !== 'open') {
      await pick(page, 'Mint ink');
      await across(page, 0.375);
      const drafts = () => onDisk(page, h.SAVE + '.art', 'drafts', 'getAll');
      await h.poll(page, drafts, ([d]) => d?.strokes.at(-1).i === 3, 'mint did not autosave');
      if (action === 'undo') await button(page, 'Undo').click();
    }
    await lantern(page);
    await page.locator('.dq-artroom').waitFor();
    await lantern(page);
    const rows = (await diskLinks(h, page)).drafts;
    const [changed] = rows;
    h.expect(rows.length === 1 && changed.key === original.key && !changed.editId, 'opening forked the loose draft');
    if (action !== 'keep') {
      h.expect(same(changed.strokes, original.strokes), 'the original strokes did not return');
      const back = { ...expected, draft: { ...original, t: changed.t } };
      await bring(h, page, file, 'same-tab');
      verify(h, await diskLinks(h, page), back);
      await replay(h, page, file, back);
      ok(h, errors);
      return;
    }
    h.expect(!changed.editId && changed.key === original.key && changed.strokes.length === original.strokes.length + 1
      && changed.strokes.at(-1).i === 3, 'the loose drawing was not edited independently');
    await bring(h, page, file, 'return');
    await bring(h, page, file, 'repeat');
    const again = await crystal(h, page, 'both');
    h.expect(again.drafts.length === 2 && again.drafts.some((d) => same(d, changed))
      && again.drafts.some((d) => d.editId === picture(again, 'water').id && same(d.strokes, original.strokes)
        && same(d.bases, original.bases)), 'the loose edit or the original was replaced');
    const both = { ...expected, draft: again.drafts.find((d) => d.editId), other: changed };
    verify(h, await diskLinks(h, page), both);
    verify(h, await clearBackup(h, page, 'both-clear'), both);
    await freshCopy(h, again, both);
    ok(h, errors);
  } finally {
    await transfer?.ctx.close();
    await ctx.close();
  }
}

async function drawingOnly(h, hung, temporary) {
  const { page, ctx, errors } = await h.open(seeded(h), '?mute', viewport);
  const fresh = await h.open(seeded(h), '?mute', viewport);
  try {
    const water = oldPages.water;
    const retreat = { hung: hung ? wall(water) : { ids: [], at: 2 } };
    if (temporary) await abortStroke(h, page, water.id, true);
    const status = await restore(h, page, savedFile(h, { art: [water], retreat }));
    const before = await crystal(h, page, 'drawing-only');
    h.expect(!before.drafts.length && matches(before.art[0], water)
      && /drawings are here for this visit only/.test(status) === temporary, 'wrong starting drawing');
    await lantern(page);
    const visit = await wetPage(h, page, before.art[0]);
    const disk = await diskLinks(h, page);
    h.expect(disk.art.length === Number(!temporary) && same(disk.drafts, visit.drafts), 'wrong stored edit');
    const check = (file) => h.expect(!file.incomplete && file.art.length === 1 && matches(file.art[0], water)
      && same(file.drafts, [{ ...visit.drafts[0], editId: file.art[0].id }])
      && same(chosen(file), hung ? file.art : []), 'drawing-only Restore lost the base, wall or edit');
    await page.reload();
    await h.reachHub(page);
    await bring(h, page, before, 'drawing');
    check(await diskLinks(h, page));
    const result = await crystal(h, page, 'after');
    check(result);
    check(await clearBackup(h, page, 'after-clear'));
    await bring(h, fresh.page, result, 'again');
    check(await diskLinks(h, fresh.page));
    check(await crystal(h, fresh.page, 'fresh'));
    ok(h, errors);
    ok(h, fresh.errors);
  } finally {
    await fresh.ctx.close();
    await ctx.close();
  }
}

async function missingChoice(h, first, empty = false) {
  const { page, ctx, errors } = await existing(h);
  const other = await h.open(seeded(h), '?mute', viewport);
  try {
    await changeStory(h, page, false, blue);
    const earlier = await crystal(h, page, 'blue');
    await lantern(page);
    await changeStory(h, page, false, oldPages.water);
    await reader(h, page, oldPages, 'The sky');
    await remove(h, page, oldPages.water);
    if (empty) await remove(h, page, blue, true);
    const remaining = empty ? {} : { ridge: blue };
    await reader(h, page, remaining, 'The sky');
    const missing = await crystal(h, page, 'missing');
    const p = other.page;
    if (!first) await bring(h, p, earlier, 'blue');
    await bring(h, p, missing, 'missing');
    if (first) {
      const saved = await crystal(h, p, 'transferred');
      h.expect(!picture(saved, 'water') && saved.art.length === Number(!empty), 'absent choice used another drawing');
      await lantern(p);
      await reader(h, p, remaining, 'The sky');
      await page.reload();
      await h.reachHub(page);
      await bring(h, page, saved, 'transferred');
      await p.reload();
      await h.reachHub(p);
      await bring(h, p, earlier, 'blue');
    }
    const expected = { pages: oldPages, name: 'The sky', selected: empty ? [] : [blue], originals: [], count: 2 };
    const next = await inspect(h, p, expected, 'mint');
    await freshCopy(h, next, expected);
    await replay(h, page, earlier, expected);
    ok(h, errors);
    ok(h, other.errors);
  } finally {
    await other.ctx.close();
    await ctx.close();
  }
}

async function newerDraft(h, interrupted) {
  const { page, ctx, errors } = await existing(h);
  const fresh = await h.open(seeded(h), '?mute', viewport);
  try {
    const attached = await wetPage(h, page, oldPages.water);
    await lantern(page);
    await remove(h, page, oldPages.water);
    await page.locator('.dq-tile--art').click();
    await edit(h, page);
    await pick(page, 'Lantern blue ink');
    const [older] = (await diskLinks(h, page)).drafts;
    h.expect(!older.editId && same(older.strokes, attached.drafts[0].strokes), 'wrong loose draft on disk');
    if (interrupted) await interruptDraft(h, page);
    await pauseClock(page);
    await runFor(page, 50);
    await across(page, 0.375);
    await lantern(page);
    await resume(page);
    await page.locator('.dq-artroom').waitFor();
    await lantern(page);
    const visit = await crystal(h, page, 'visit');
    const [ink] = visit.drafts;
    h.expect(!visit.incomplete && visit.drafts.length === 1 && ink.key === older.key
      && same(ink.strokes.slice(0, -1), older.strokes) && ink.strokes.at(-1).i === 1, 'missing new blue ink');
    h.expect(await page.evaluate(() => !!window.draftAborted) === interrupted
      && same((await diskLinks(h, page)).drafts, interrupted ? [older] : [ink]), 'wrong write interrupted');
    const check = (file) => {
      const expected = interrupted ? [older, ink] : [ink];
      h.expect(!file.incomplete && file.drafts.length === expected.length && expected.every((d) =>
        file.drafts.some(({ key, sourceKey, ...rest }) => same({ ...rest, key: sourceKey ?? key }, d))),
      'the offered ink or the earlier edit was lost or duplicated');
    };
    await bring(h, page, visit, 'offered');
    check(await diskLinks(h, page));
    check(await crystal(h, page, 'immediate'));
    await bring(h, page, visit, 'repeat');
    check(await diskLinks(h, page));
    await page.reload();
    await h.reachHub(page);
    check(await diskLinks(h, page));
    const saved = await crystal(h, page, 'after');
    check(saved);
    check(await clearBackup(h, page, 'after-clear'));
    await bring(h, fresh.page, visit, 'visit');
    h.expect(same((await diskLinks(h, fresh.page)).drafts, visit.drafts), 'fresh import lost the blue ink');
    await bring(h, fresh.page, saved, 'both');
    check(await diskLinks(h, fresh.page));
    check(await crystal(h, fresh.page, 'transferred'));
    ok(h, fresh.errors);
    ok(h, errors);
  } finally {
    await fresh.ctx.close();
    await ctx.close();
  }
}

function selections(file) {
  const { ridge, water } = story(file).choices;
  return [ridge, water].map(({ at, picture, previous = [] }) => ({ at, picture, previous }));
}

async function sharedMissing(h, missingFirst) {
  const { page, ctx, errors } = await existing(h);
  const other = await h.open(seeded(h), '?mute', viewport);
  try {
    const water = oldPages.water;
    await changeStory(h, page, true, undefined, 'ridge');
    await changeStory(h, page, false, blue);
    await changeStory(h, page, false, water);
    await remove(h, page, blue);
    const first = await crystal(h, page, 'water');
    await lantern(page);
    await bring(h, other.page, first, 'water');
    await lantern(other.page);
    await changeStory(h, other.page, false, water, 'ridge', /^Add a drawing/);
    await remove(h, other.page, water);
    const missing = await crystal(h, other.page, 'missing');
    const { choices } = story(missing);
    h.expect(!missing.art.length && choices.ridge.picture && choices.ridge.picture === choices.water.picture
      && choices.water.at === story(first).choices.water.at, 'not the same missing selection');
    await remove(h, page, water, true);
    await bring(h, page, missingFirst ? missing : first, 'one');
    const interval = await crystal(h, page, 'interval');
    h.expect(interval.art.length === Number(!missingFirst), 'wrong art between backups');
    if (missingFirst) h.expect(same(selections(interval), selections(missing)), 'a missing choice was dropped');
    await lantern(page);
    await reader(h, page, missingFirst ? {} : { water }, 'The sky');
    await page.reload();
    await h.reachHub(page);
    const expected = { pages: { ridge: water, water }, name: 'The sky', selected: [], originals: [], count: 1 };
    const last = missingFirst ? first : missing;
    await bring(h, page, last, 'two');
    verify(h, await diskLinks(h, page), expected);
    await bring(h, page, last, 'repeat');
    await page.reload();
    await h.reachHub(page);
    const saved = await inspect(h, page, expected, 'joined');
    h.expect(same(selections(saved), selections(missing)), 'the selection times or ink changed');
    await freshCopy(h, saved, expected);
    ok(h, errors);
    ok(h, other.errors);
  } finally {
    await other.ctx.close();
    await ctx.close();
  }
}

async function separateOwners(h, plainFirst, keep = false) {
  const { page, ctx, errors } = await existing(h);
  const other = await existing(h);
  try {
    const plain = oldPages.water;
    const before = await crystal(h, page, 'plain');
    const edited = await paint(h, other.page, 'water');
    const after = await crystal(h, other.page, 'edited');
    await bring(h, page, after, 'edited');
    await lantern(page);
    const pair = await diskLinks(h, page);
    const water = picture(pair, 'water');
    const ridge = pair.art.find((m) => matches(m, plain));
    h.expect(pair.art.length === 3 && ridge && matches(water, edited), 'the two versions were not kept');
    await changeStory(h, page, false, ridge, 'ridge');
    const pages = { ridge, water };
    await reader(h, page, pages, 'The sky');
    const key = plainFirst ? 'ridge' : 'water';
    const absent = plainFirst ? 'water' : 'ridge';
    if (!keep || !plainFirst) await remove(h, page, ridge);
    if (!keep || plainFirst) await remove(h, page, water, !keep);
    await reader(h, page, keep ? { [key]: pages[key] } : {}, 'The sky');
    const prior = selections(await crystal(h, page, 'waiting'));
    h.expect(prior[1].at === story(before).choices.water.at && prior[1].at === story(after).choices.water.at,
      'Water was selected again');
    for (const name of ['one', 'repeat-one']) {
      await bring(h, page, plainFirst ? before : after, name);
      const one = await diskLinks(h, page);
      h.expect(one.art.length === 2 && matches(picture(one, key), pages[key])
        && !picture(one, absent), 'the first version went to the wrong chapter');
      h.expect(same(selections(await crystal(h, page, name)), prior), 'the waiting choice changed');
      await lantern(page);
      await reader(h, page, { [key]: pages[key] }, 'The sky');
    }
    const expected = { pages, name: 'The sky', selected: [blue], originals: [blue, plain, edited], count: 3 };
    await replay(h, page, plainFirst ? after : before, expected);
    await page.reload();
    await h.reachHub(page);
    verify(h, await diskLinks(h, page), expected);
    await reader(h, page, pages, 'The sky');
    ok(h, errors);
    ok(h, other.errors);
  } finally {
    await other.ctx.close();
    await ctx.close();
  }
}

async function wallSave(h, failed) {
  const { page, ctx, errors } = await h.open(seeded(h), '?mute', viewport);
  try {
    await bring(h, page, savedFile(h, { art: [blue], retreat: { hung: wall(blue) } }), 'blue');
    const initial = await crystal(h, page, 'original');
    h.expect(same(chosen(initial), [blue]), 'blue was not hung');
    await openBlue(h, page);
    await pick(page, 'Violet glow ink');
    await across(page, 0.75);
    const drafts = async () => JSON.parse(JSON.stringify(await onDisk(page, h.SAVE + '.art', 'drafts', 'getAll')));
    const wet = await h.poll(page, drafts, ([d]) => d?.strokes.at(-1).i === 2, 'violet did not reach the draft');
    if (failed) await page.evaluate((name) => {
      const transaction = IDBDatabase.prototype.transaction;
      window.blockedSaves = 0;
      IDBDatabase.prototype.transaction = function (stores, mode, ...args) {
        if (this.name === name && mode === 'readwrite') {
          if (stores.includes('strokes')) window.blockedSaves++;
          throw new DOMException('Drawing storage unavailable', 'QuotaExceededError');
        }
        return transaction.call(this, stores, mode, ...args);
      };
    }, h.SAVE + '.art');
    let saved = blue;
    for (const count of [2, 3]) {
      if (count === 3) {
        await pick(page, 'Mint ink');
        await across(page, 0.5);
      }
      if (failed) {
        await button(page, 'Save').click();
        await page.getByText(/isn.t keeping drawings/).waitFor();
        await button(page, 'Save image').waitFor();
        h.expect(await page.evaluate(() => window.blockedSaves) === count - 1, 'Save reached the metadata read');
      } else await saveAgain(page);
      const { art: disk } = await diskLinks(h, page);
      if (failed) h.expect(same(disk, [blue]) && same(await drafts(), wet), 'temporary work reached disk');
      else {
        h.expect(disk.length === 1 && disk[0].id === blue.id && disk[0].from.includes(revision(saved))
          && same(disk[0].strokes.map((s) => s.i), [1, 2, 3].slice(0, count)), 'the edit did not land in place');
        [saved] = disk;
      }
      const hung = (await stored(h, page)).hung;
      h.expect(same(hung.ids, [blue.id]) && hung.versions[blue.id] === revision(saved), 'wrong saved wall revision');
    }
    for (const y of [400, 800, 1200]) h.expect(await inkAt(page, 600, y), 'the editor lost ink');
    await lantern(page);
    await page.locator('.dq-piece').waitFor();
    await lantern(page);
    await page.locator('.dq-artroom').waitFor();
    await lantern(page);
    const live = await crystal(h, page, 'live');
    h.expect(!live.incomplete && matches(chosen(live)[0], saved)
      && live.art.some((m) => same(m.strokes.map((s) => s.i), [1, 2, 3])), 'the backup changed the selection or ink');
    await page.reload();
    await h.reachHub(page);
    const after = await crystal(h, page, 'reopened');
    h.expect(!after.incomplete && same(after.art, [saved]) && same(chosen(after), [saved])
      && same(after.drafts, failed ? wet : []), 'reload lost the wall or saved draft');
    await lantern(page);
    await enter(h, page);
    await spot(page, 'gallery');
    await checkWall(h, page, after.retreat.hung, after.art);
    ok(h, errors);
  } finally {
    await ctx.close();
  }
}

export { bring, changeStory, chosen, gallery, matches, reader, remove, storySky };

export const scenarios = {
  'retreat-crystal-plain-wall-edited-chapter': (h) => revisions(h, 'wall'),
  'retreat-crystal-remove-edited': (h) => revisions(h, 'edited'),
  'retreat-crystal-remove-plain': (h) => revisions(h, 'plain'),
  'retreat-crystal-remove-both': (h) => revisions(h, 'both', true),
  'retreat-crystal-remove-then-earlier': (h) => revisions(h, 'earlier'),
  'retreat-crystal-remove-then-later': (h) => revisions(h, 'later'),
  'retreat-crystal-upgrade-unlink': (h) => upgrade(h, 'unlink'),
  'retreat-crystal-upgrade-replace': (h) => upgrade(h, 'replace'),
  'retreat-crystal-upgrade-removal': (h) => upgrade(h, 'drawing'),
  'retreat-crystal-shared-picture': (h) => upgrade(h, 'shared'),
  'retreat-crystal-just-draft': (h) => unfinished(h, false),
  'retreat-crystal-wall-and-draft': (h) => unfinished(h, true),
  'retreat-crystal-changed-loose-edit': (h) => redraw(h, 'keep'),
  'retreat-crystal-undo-loose-edit': (h) => redraw(h, 'undo'),
  'retreat-crystal-view-loose-edit': (h) => redraw(h, 'open'),
  'retreat-crystal-loose-first': (h) => redraw(h, 'first'),
  'retreat-crystal-loose-last': (h) => redraw(h, 'last'),
  'retreat-crystal-reattach-again': (h) => redraw(h, 'retry'),
  'retreat-crystal-earlier-drawing': (h) => drawingOnly(h, false, true),
  'retreat-crystal-earlier-wall': (h) => drawingOnly(h, true, true),
  'retreat-crystal-earlier-saved': (h) => drawingOnly(h, false, false),
  'retreat-crystal-missing-choice-first': (h) => missingChoice(h, true),
  'retreat-crystal-missing-choice-last': (h) => missingChoice(h, false),
  'retreat-crystal-choices-without-art': (h) => missingChoice(h, true, true),
  'retreat-crystal-plain-owner-first': (h) => separateOwners(h, true),
  'retreat-crystal-edited-owner-first': (h) => separateOwners(h, false),
  'retreat-crystal-plain-owner-kept': (h) => separateOwners(h, true, true),
  'retreat-crystal-edited-owner-kept': (h) => separateOwners(h, false, true),
  'retreat-crystal-shared-missing-first': (h) => sharedMissing(h, true),
  'retreat-crystal-shared-missing-last': (h) => sharedMissing(h, false),
  'retreat-crystal-newer-draft-interrupted': (h) => newerDraft(h, true),
  'retreat-crystal-newer-draft-saved': (h) => newerDraft(h, false),
  'retreat-crystal-loose-memory-edit': memoryDraft,
  'retreat-crystal-wall-save-twice': (h) => wallSave(h, true),
  'retreat-crystal-wall-save-twice-saved': (h) => wallSave(h, false),
  'retreat-crystal-title-files': (h) => journey(h, true, 'files'),
  'retreat-crystal-title-files-saved': (h) => journey(h, false, 'files'),
  'retreat-crystal-title-draft': (h) => journey(h, true, 'draft'),
  'retreat-crystal-title-draft-saved': (h) => journey(h, false, 'draft'),
  'retreat-crystal-title-draft-suffix': (h) => journey(h, true, 'suffix'),
  'retreat-crystal-title-local': (h) => journey(h, false, 'local'),
  'retreat-crystal-unlink': (h) => journey(h, true, 'unlink'),
  'retreat-crystal-unlink-saved': (h) => journey(h, false, 'unlink'),
  'retreat-crystal-edited-return': (h) => journey(h, true, 'return'),
  'retreat-crystal-edited-return-saved': (h) => journey(h, false, 'return'),
};
