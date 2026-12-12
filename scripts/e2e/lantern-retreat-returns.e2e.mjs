import { route } from './first-actions.e2e.mjs';
import { crystal, restore } from './newer-save-safety.e2e.mjs';
import { line, strokes } from './art-eraser-glow.e2e.mjs';
import { holdToast, resume, runFor, setFixedTime } from './clock.mjs';
import { button, drawing, enter, find, focusOn, note, ok, savedFile, seeded, spot } from './lantern-retreat.e2e.mjs';

async function gallery(h, page) {
  await enter(h, page);
  await spot(page, 'gallery');
}

async function ready(h, page) {
  await route(page, 'draw');
  await page.waitForFunction(() => window.__daily?.ink && !document.querySelector('.dq-ink-stage')?.inert);
  await h.settled(page, '.dq-ink-live');
}

async function piece(h, page, id) {
  await h.reachHub(page);
  await page.locator('.dq-tile--art').click();
  await page.locator(`.dq-galitem[data-piece="${id}"]`).click();
  await page.locator('.dq-piece-labels').waitFor();
}

async function hang(h, page) {
  await restore(h, page, savedFile(h, { art: [{ ...drawing('shore', 2), rev: 'dawn' }] }));
  await page.goBack();
  await gallery(h, page);
  await button(page, 'Hang Pebble').click();
  await page.locator('.rt-wall [data-item="wshore"]').waitFor();
  await page.reload();
}

async function split(h, page, name) {
  const a = await h.open(seeded(h));
  let file;
  try {
    await hang(h, a.page);
    file = await crystal(h, a.page, name);
    ok(h, a.errors);
  } finally {
    await a.ctx.close();
  }
  await restore(h, page, savedFile(h, { art: [{ ...drawing('shore', 5), rev: 'dusk' }] }));
  await restore(h, page, { ...file, retreat: undefined });
  return file;
}

async function carry(h, page, file) {
  await page.evaluate(([key, retreat]) => {
    const save = JSON.parse(localStorage.getItem(key));
    localStorage.setItem(key, JSON.stringify({ ...save, retreat }));
  }, [h.SAVE, file.retreat]);
  await page.reload();
}

async function edit(h, page, id, count = 1) {
  await page.reload();
  await piece(h, page, id);
  await button(page, 'Keep drawing').click();
  await ready(h, page);
  const saved = page.locator('.dq-tools-saved');
  for (let i = 0; i < count; i++) {
    await line(page, [0.2, 0.6], [0.7, 0.4 + i * 0.02]);
    await saved.waitFor({ state: 'hidden' });
    await button(page, 'Save').click();
    await saved.waitFor();
  }
  await page.reload();
}

async function editedCopy(h, page, name) {
  const file = await split(h, page, name);
  const landed = await crystal(h, page, `${name}-split`);
  const id = landed.art.find((m) => m.rev === 'dawn')?.id;
  h.expect(id?.includes('~'), 'the older page was not kept as a copy');
  await edit(h, page, id);
  const edited = await crystal(h, page, `${name}-edit`);
  const copy = edited.art.find((m) => m.id === id);
  h.expect(copy?.from?.includes(file.retreat.hung.versions.shore), 'the edit did not descend from the hung page');
  return { file, copy };
}

function checkWall(h, file, id, count) {
  const { ids, versions } = file.retreat.hung;
  const page = file.art.find((m) => m.id === id);
  h.expect(ids.join() === id && page?.strokes.length === count, 'the edited drawing left the wall');
  h.expect(versions[id] === `${page.rev}@${page.updated}`, 'the wall kept an older revision');
  h.expect(file.art.some((m) => m.id === 'shore' && m.rev === 'dusk'), 'the independent drawing was replaced');
}

export const scenarios = {
  async 'retreat-wall-after-removal'(h) {
    const a = await h.open(seeded(h));
    let removed;
    try {
      await hang(h, a.page);
      await piece(h, a.page, 'shore');
      await holdToast(h, a.page, () => button(a.page, 'Remove').click());
      await button(a.page, 'Undo').click();
      await resume(a.page);
      await a.page.reload();
      await gallery(h, a.page);
      await a.page.locator('.rt-wall [data-item="wshore"]').waitFor();
      await a.page.reload();
      await piece(h, a.page, 'shore');
      await holdToast(h, a.page, () => button(a.page, 'Remove').click(), { installed: true });
      await runFor(a.page, 6000);
      await resume(a.page);
      const gone = () => a.page.evaluate(async (name) => {
        const read = (request) => new Promise((resolve, reject) => {
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        const db = await read(indexedDB.open(name));
        try {
          const stores = ['meta', 'strokes', 'thumbs'];
          const tx = db.transaction(stores, 'readonly');
          const counts = await Promise.all(stores.map((store) => read(tx.objectStore(store).count())));
          return counts.every((count) => count === 0);
        } finally {
          db.close();
        }
      }, `${h.SAVE}.art`);
      await h.poll(a.page, gone, Boolean, 'the removal never finished');
      await a.page.reload();
      removed = await crystal(h, a.page, 'retreat-after-removal');
      h.expect(!removed.art.length, 'the file still contains the removed drawing');
      ok(h, a.errors);
    } finally {
      await a.ctx.close();
    }

    const { page, ctx, errors } = await h.open(seeded(h));
    try {
      await restore(h, page, savedFile(h, { art: [{ ...drawing('shore', 5), rev: 'dusk' }] }));
      const orphan = { hung: { ids: ['shore'], at: 10 } };
      await restore(h, page, savedFile(h, { retreat: orphan, art: [drawing('sand', 1)] }));
      const older = await crystal(h, page, 'retreat-missing-page');
      h.expect(!older.retreat.hung.ids.length, 'a dangling ID in an older file selected a local drawing');
      await restore(h, page, removed);
      await page.reload();
      await gallery(h, page);
      await page.locator('.rt-art [data-item="ashore"]').getByRole('button', { name: 'Hang Pebble' }).waitFor();
      h.expect(!await page.locator('.rt-wall [data-item]').count(), 'the empty wall picked a local drawing');
      h.expect(!removed.retreat.hung.ids.length, 'the file retained a removed wall ID');
      ok(h, errors);
    } finally {
      await ctx.close();
    }
  },

  async 'retreat-wall-through-older-restore'(h) {
    const { page, ctx, errors } = await h.open(seeded(h));
    try {
      const file = await split(h, page, 'retreat-before-upgrade');
      await carry(h, page, file);
      const after = await crystal(h, page, 'retreat-after-upgrade');
      const copy = after.art.find((m) => m.rev === 'dawn');
      h.expect(copy?.id.includes('~') && after.art.some((m) => m.rev === 'dusk'), 'the two branches did not land');
      h.expect(after.retreat.hung.ids.join() === copy.id, 'the older restore hung the local branch');
      await restore(h, page, file);
      await page.goBack();
      await gallery(h, page);
      await page.locator(`.rt-wall [data-item="w${copy.id}"]`).waitFor();
      await edit(h, page, copy.id);
      const edited = await crystal(h, page, 'retreat-edited-copy');
      const hung = edited.art.find((m) => m.id === edited.retreat.hung.ids[0]);
      h.expect(hung?.id === copy.id && hung.strokes.length === 2, 'an edit detached the chosen copy');
      ok(h, errors);
    } finally {
      await ctx.close();
    }
  },

  async 'retreat-wall-edited-before-upgrade'(h) {
    const { page, ctx, errors } = await h.open(seeded(h));
    try {
      const { file, copy } = await editedCopy(h, page, 'retreat-carried');
      await carry(h, page, file);
      checkWall(h, await crystal(h, page, 'retreat-carried-upgrade'), copy.id, 2);
      await edit(h, page, copy.id);
      const edited = await crystal(h, page, 'retreat-carried-again');
      checkWall(h, edited, copy.id, 3);
      const { hung } = JSON.parse(await h.ls(page, `${h.SAVE}.retreat`));
      h.expect(hung.versions[copy.id] === edited.retreat.hung.versions[copy.id], 'the first save lost the placement');
      await page.goBack();
      await gallery(h, page);
      await page.locator(`.rt-wall [data-item="w${copy.id}"]`).waitFor();
      ok(h, errors);
    } finally {
      await ctx.close();
    }
  },

  async 'retreat-wall-outlives-edit-history'(h) {
    const { page, ctx, errors } = await h.open(seeded(h));
    try {
      const { file, copy } = await editedCopy(h, page, 'retreat-held');
      await restore(h, page, file);
      const { hung } = JSON.parse(await h.ls(page, `${h.SAVE}.retreat`));
      await edit(h, page, copy.id, 16);
      const edited = await crystal(h, page, 'retreat-history-full');
      const current = edited.art.find((m) => m.id === copy.id);
      h.expect(current?.from?.length === 16 && !current.from.includes(file.retreat.hung.versions.shore),
        'the imported revision never left the edit history');
      checkWall(h, edited, copy.id, 18);
      h.expect(hung.versions[copy.id] === `${copy.rev}@${copy.updated}`, 'restore missed the existing edit');
      await page.goBack();
      await gallery(h, page);
      await page.locator(`.rt-wall [data-item="w${copy.id}"]`).waitFor();
      ok(h, errors);
    } finally {
      await ctx.close();
    }
  },

  async 'retreat-wall-remove-original-with-edit'(h) {
    const a = await h.open(seeded(h));
    let original, editFile;
    try {
      await hang(h, a.page);
      original = await crystal(h, a.page, 'retreat-original');
      await edit(h, a.page, 'shore');
      editFile = await crystal(h, a.page, 'retreat-original-edited');
      ok(h, a.errors);
    } finally {
      await a.ctx.close();
    }
    const { page, ctx, errors } = await h.open(seeded(h));
    try {
      await restore(h, page, original);
      await restore(h, page, editFile);
      const both = await crystal(h, page, 'retreat-original-both');
      const id = both.art.find((m) => m.rev === 'dawn')?.id;
      h.expect(id?.includes('~') && both.retreat.hung.ids.join() === id, 'the edit displaced the chosen original');
      await page.reload();
      await piece(h, page, id);
      await holdToast(h, page, () => button(page, 'Remove').click());
      await runFor(page, 6000);
      await resume(page);
      const wall = async () => JSON.parse(await h.ls(page, `${h.SAVE}.retreat`)).hung.ids;
      await h.poll(page, wall, (ids) => !ids.length, 'the removed original kept its wall slot');
      await page.reload();
      const after = await crystal(h, page, 'retreat-original-removed');
      h.expect(after.art.length === 1 && after.art[0].rev === editFile.art[0].rev, 'the surviving edit changed');
      h.expect(!after.retreat.hung.ids.length, 'an edit took the removed original’s place');
      ok(h, errors);
    } finally {
      await ctx.close();
    }
  },

  async 'retreat-free-page-return'(h) {
    const { page, ctx, errors } = await h.open(seeded(h));
    try {
      await gallery(h, page);
      const idea = page.locator('.rt-prompts .rt-prompt').first();
      const first = await idea.textContent();
      await button(page, 'Draw this').click();
      await ready(h, page);
      await line(page, [0.2, 0.2], [0.7, 0.7]);
      await page.goBack();
      await route(page, 'retreat');
      if (await idea.textContent() === first) await button(page, 'Another idea').first().click();
      await button(page, 'Draw this').click();
      await ready(h, page);
      const tray = page.locator('.dq-tray-b');
      const folded = await tray.isVisible();
      if (folded) await tray.click();
      await button(page, 'No prompt').click();
      if (folded) await page.keyboard.press('Escape');
      await page.locator('.dq-top .dq-safe').click();
      await route(page, 'safe');
      await page.goBack();
      await ready(h, page);
      const free = async () => {
        const label = await page.locator('.dq-prompt-k span').textContent();
        h.expect(label === 'Free page', 'a free page regained a prompt');
        h.expect(!(await strokes(page)).length, 'another draft took over the free page');
      };
      await free();
      await page.goBack();
      await route(page, 'retreat');
      await page.goForward();
      await ready(h, page);
      await free();
      await line(page, [0.3, 0.7], [0.7, 0.3]);
      await button(page, 'Save').click();
      await page.locator('.dq-tools-saved').waitFor();
      await page.reload();
      await h.reachHub(page);
      await page.locator('.dq-tile--art').click();
      await button(page, 'Keep drawing').click();
      await ready(h, page);
      h.expect(await page.locator('.dq-prompt-t').textContent() === first, 'the original idea was lost');
      h.expect((await strokes(page)).length === 1, 'the original draft was overwritten');
      ok(h, errors);
    } finally {
      await ctx.close();
    }
  },

  async 'retreat-find-oldest-blank-rollover'(h) {
    const day = '2025-12-29';
    const row = `.rt-weekdays [data-day="${day}"]`;
    const { page, ctx, errors } = await h.open(seeded(h, undefined, { created: new Date(2026, 0, 3, 12).getTime() }));
    try {
      await h.reachHub(page);
      const before = await page.evaluate(() => new Date(2026, 0, 5, 5, 59).getTime());
      await setFixedTime(page, before);
      await find(h, page, '');
      await page.locator(row).waitFor();
      h.expect(await button(page, 'Earlier week').isDisabled(), 'the blank day was not the oldest one');
      await setFixedTime(page, before + 120000);
      await page.locator(row).click();
      await route(page, 'day');
      const title = page.locator('.dq-today .dq-chip-t');
      h.expect(await title.textContent() === 'Mon 29 Dec 2025', 'the blank row opened today');
      await page.goBack();
      await route(page, 'find');
      await focusOn(page, row);
      await page.goForward();
      await route(page, 'day');
      h.expect(await title.textContent() === 'Mon 29 Dec 2025', 'Forward lost the empty day');
      const xp = (save) => save.events.reduce((sum, event) => sum + event.xp, 0);
      const start = xp(JSON.parse(await h.ls(page, h.SAVE)));
      await note(page).fill('Winter light');
      await button(page, 'Save').click();
      const save = JSON.parse(await h.ls(page, h.SAVE));
      h.expect(save.diary[day]?.note === 'Winter light' && !save.diary['2026-01-05'], 'the wrong date was saved');
      h.expect(xp(save) === start && !save.events.some((e) => e.k === 'diary'), 'a past day gave credit');
      ok(h, errors);
    } finally {
      await ctx.close();
    }
  },
};
