import { isDeepStrictEqual as same } from 'node:util';
import { inkAt, pick } from './art-eraser-glow.e2e.mjs';
import { holdToast, resume, runFor } from './clock.mjs';
import {
  across, edit, lantern, paintWater, revision, saveAgain, view, viewport,
} from './lantern-retreat-crystal.e2e.mjs';
import {
  blue, checkReader, checkWall, clearBackup, diskLinks, leaveReader, openBlue, readSky, visitBackup, wall,
} from './lantern-retreat-recovery.e2e.mjs';
import { button, enter, ok, savedFile, seeded, spot, stored } from './lantern-retreat.e2e.mjs';
import { crystal, restore } from './newer-save-safety.e2e.mjs';
import { onDisk } from './storage-never-answers.e2e.mjs';

const title = 'Evening water';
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

async function reader(h, page, pages, name) {
  if (name === 'The sky') await readSky(page);
  else {
    await page.locator('.dq-tile--story').click();
    await page.locator('.st-row', { hasText: name }).click();
    await page.getByRole('textbox', { name: /^Page,/ }).waitFor();
    await button(page, 'More').click();
    await page.getByRole('menuitem', { name: 'Read', exact: true }).click();
  }
  await checkReader(h, page, pages);
  h.expect(await page.locator('.st-reader h1').textContent() === name, 'wrong story title');
  if (!pages.water) h.expect(!await page.locator('.st-read-ch[data-id="water"] img').count(), 'water came back');
  await leaveReader(page);
}

async function changeStory(h, page, unlink) {
  await page.locator('.dq-tile--story').click();
  await page.locator('.st-row', { hasText: 'The sky' }).click();
  await page.locator('.st-write .st-title').waitFor();
  await page.getByRole('textbox', { name: /^Page,/ }).waitFor();
  if (unlink) {
    await page.locator('.st-chbtn').click();
    await page.locator('.st-chrow-b', { hasText: 'water' }).click();
    await page.locator('.st-chbtn-t', { hasText: 'water' }).waitFor();
    await page.getByRole('button', { name: /^Change drawing/ }).click();
    await button(page, 'Remove drawing').click();
    await button(page, 'Add a drawing').waitFor();
  } else {
    await page.locator('.st-write .st-title').fill(title);
    await page.getByRole('textbox', { name: /^Page,/ }).click();
  }
  await h.poll(page, () => onDisk(page, h.SAVE + '.story', 'stories', 'get', 'sky'),
    (s) => unlink ? !s.drawings?.water : s.title === title, 'the story change was not stored');
  await lantern(page);
  await page.locator('.st-shelf').waitFor();
  await lantern(page);
}

async function remove(h, page, m) {
  await page.locator('.dq-tile--art').click();
  await view(h, page, m);
  await holdToast(h, page, () => button(page, 'Remove').click());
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

function verify(h, file, { pages, name, selected, draft, other, originals }) {
  h.expect(!file.incomplete && story(file).title === name, 'incomplete backup or lost title');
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
  verify(h, await crystal(h, page, name), expected);
  verify(h, await clearBackup(h, page, name + '-clear'), expected);
  await lantern(page);
  await enter(h, page);
  await spot(page, 'gallery');
  if (expected.selected.length) await checkWall(h, page, disk.retreat.hung, disk.art);
  else {
    await page.locator('.rt-art .rt-artcard img[src]').first().waitFor();
    h.expect(!await page.locator('.rt-wall .rt-artcard, .rt-art [aria-pressed=true]').count(), 'a drawing rehung');
  }
  await lantern(page);
  await reader(h, page, expected.pages, expected.name);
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

export const scenarios = {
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
