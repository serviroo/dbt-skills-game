import { route } from './first-actions.e2e.mjs';
import { crystal, restore } from './newer-save-safety.e2e.mjs';
import { line, strokes } from './art-eraser-glow.e2e.mjs';
import { holdToast, resume, runFor, setFixedTime } from './clock.mjs';
import { scaleText } from './safe-zone-reach.e2e.mjs';
import {
  activePicker, captions, currentStop, directions, discovery, kitFits, moteLight, pond, readable,
  stillWeather, textFits,
} from './lantern-retreat-layout.mjs';
import {
  button, drawing, enter, events, find, focusOn, lampY, note, ok, otherTab, savedFile, seeded, silent, spot, stored,
  trackAudio, voices,
} from './lantern-retreat.e2e.mjs';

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

async function originalAndEdit(h, name) {
  const { ctx, page, errors } = await h.open(seeded(h));
  try {
    await hang(h, page);
    const original = await crystal(h, page, name);
    await edit(h, page, 'shore');
    const editFile = await crystal(h, page, `${name}-edited`);
    ok(h, errors);
    return { original, editFile };
  } finally {
    await ctx.close();
  }
}

function checkWall(h, file, id, count) {
  const { ids, versions } = file.retreat.hung;
  const page = file.art.find((m) => m.id === id);
  h.expect(ids.join() === id && page?.strokes.length === count, 'the edited drawing left the wall');
  h.expect(versions[id] === `${page.rev}@${page.updated}`, 'the wall kept an older revision');
  h.expect(file.art.some((m) => m.id === 'shore' && m.rev === 'dusk'), 'the independent drawing was replaced');
}

export const scenarios = {
  async 'retreat-phone-choices'(h) {
    const size = { width: 320, height: 568 };
    const still = seeded(h, undefined, { settings: { motion: 'reduce' } });
    const { ctx, page, errors } = await h.open(still, '?mute', size, undefined, { isMobile: true, hasTouch: true });
    const pick = async (name) => {
      const b = page.getByRole('radio', { name });
      await b.click();
      h.expect(await b.getAttribute('aria-checked') === 'true', `${name} was not selected`);
    };
    try {
      await enter(h, page);
      await textFits(h, page, '.rt-seg button', 7);
      await pick('Meadow');
      await pick('Rain');
      const rain = await stillWeather(h, page, 'rain');
      await pick('Snow');
      await stillWeather(h, page, 'snow');
      await pick('Rain');
      h.expect(await stillWeather(h, page, 'rain') === rain, 'rain shifted on redraw');
      await spot(page, 'garden');
      await textFits(h, page, '.rt-seg button', 4);
      await pick('Distress Tolerance');
      await page.keyboard.press('ArrowRight');
      await focusOn(page, '.rt-seg button[aria-checked=true]');
      h.expect(await page.locator('.rt-seg :focus').innerText() === 'Emotion Regulation', 'wrong next bed');
      await scaleText(page);
      await textFits(h, page, '.rt-seg button', 4);
      await pick('Interpersonal');
      await page.locator('.rt-backto').click();
      await textFits(h, page, '.rt-seg button', 7);
      await spot(page, 'senses');
      await textFits(h, page, '.rt-seg button', 5);
      await pick('Smell');
      await page.getByRole('textbox', { name: 'A smell that feels safe' }).waitFor();
      ok(h, errors);
    } finally {
      await ctx.close();
    }
  },

  async 'retreat-path-phone-pickers'(h) {
    const size = { width: 320, height: 568 };
    const { ctx, page, errors } = await h.open(seeded(h), '?mute', size, undefined, { isMobile: true, hasTouch: true });
    try {
      await enter(h, page);
      await spot(page, 'path');
      await button(page, 'Start from a suggestion').click();
      await page.locator('.rt-adds summary').press('Enter');
      await page.keyboard.press('Tab');
      await focusOn(page, '#rt-add-skill');
      await textFits(h, page, '.rt-choice', 2);
      await scaleText(page);
      const skill = page.locator('#rt-add-skill');
      const longest = await skill.evaluate((s) =>
        [...s.options].sort((a, b) => b.text.length - a.text.length)[0].value);
      await skill.selectOption(longest);
      await page.locator('#rt-add-spot').selectOption('pool');
      await textFits(h, page, '.rt-choice', 2);
      h.expect(await page.locator('.rt-pick').evaluateAll((fields) => fields.every((field) => {
        const sel = field.querySelector('select');
        return field.querySelector('.rt-choice').textContent === sel.selectedOptions[0].text
          && sel.getBoundingClientRect().bottom <= field.querySelector('button').getBoundingClientRect().top;
      })), 'the displayed choice is clipped or differs from the one to add');
      await button(page, 'Add a quiet thing').press('Enter');
      await focusOn(page, '.rt-adds[open] [data-item="add-spot"] button');
      await button(page, 'Move Tide pool earlier').click();
      await focusOn(page, '.rt-step:nth-child(3) [aria-label="Move Tide pool earlier"]');
      await button(page, 'Start from Tide pool').press('Enter');
      await currentStop(h, page, 'Open');
      h.expect(await page.locator('.rt-walk-t').innerText() === 'Tide pool', 'another stop opened');
      await page.keyboard.press('Enter');
      await focusOn(page, '.rt-poolpart h1');
      ok(h, errors);
    } finally {
      await ctx.close();
    }
  },

  async 'retreat-device-motion-and-pool-keys'(h) {
    const auto = seeded(h, undefined, { settings: { motion: 'system' } });
    const { ctx, page, errors } = await h.open(auto, '?mute', undefined, undefined, { reducedMotion: 'reduce' });
    try {
      await enter(h, page);
      await spot(page, 'pool');
      for (let i = 0; i < 6; i++) {
        await page.keyboard.press('Tab');
        const stone = page.locator('.rt-pool-s').nth(i);
        h.expect(await stone.evaluate((e) => e === document.activeElement), `Tab missed spot ${i + 1}`);
        const before = await stone.locator('svg').innerHTML();
        await page.keyboard.press('Enter');
        h.expect(await stone.locator('svg').innerHTML() !== before, 'the cover did not lift');
        await discovery(h, page, stone);
      }
      await button(page, 'Look again').click();
      h.expect(await page.locator('.rt-pool-s[aria-pressed=false]').count() === 6, 'the next pool was uncovered');
      await page.locator('.rt-backto').click();
      await spot(page, 'glide');
      await directions(h, page, true);
      await button(page, 'Rise').click();
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      await focusOn(page, '.rt-hold');
      await directions(h, page, false);
      await page.keyboard.down('Space');
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await focusOn(page, '.rt-glidepart .dq-actions button:first-child');
      await page.keyboard.up('Space');
      await directions(h, page, true);
      const held = await lampY(page);
      const rise = held > 85;
      await button(page, rise ? 'Rise' : 'Sink').click();
      const moved = await lampY(page);
      h.expect(rise ? moved < held : moved > held, 'the lantern did not step toward the middle');
      await button(page, rise ? 'Sink' : 'Rise').click();
      h.expect(await lampY(page) === held, 'a step out and back lost the position');
      ok(h, errors);
    } finally {
      await ctx.close();
    }
  },

  async 'retreat-gallery-wrapped-captions'(h) {
    const size = { width: 390, height: 844 };
    const { ctx, page, errors } = await h.open(seeded(h), '?mute', size, undefined, { isMobile: true, hasTouch: true });
    try {
      const art = [{ ...drawing('bay', 2), name: 'Moon over the quiet bay' }, drawing('ally', 3, 'ally')];
      await restore(h, page, savedFile(h, { art }));
      await page.goBack();
      await gallery(h, page);
      await button(page, 'Hang Moon over the quiet bay').click();
      await page.locator('.rt-wall figcaption').waitFor();
      await captions(h, page, '.rt-wall .rt-artcard', 1);
      await captions(h, page, '.rt-art .rt-artcard', 2);
      await scaleText(page);
      for (const width of [390, 320]) {
        await page.setViewportSize({ width, height: 568 });
        await captions(h, page, '.rt-wall .rt-artcard', 1);
        await captions(h, page, '.rt-art .rt-artcard', 2);
      }
      await page.locator('.rt-backto').click();
      await spot(page, 'shelf');
      await page.locator('.rt-ally-n', { hasText: 'Pebble' }).waitFor();
      await captions(h, page, '.rt-ally', 1);
      ok(h, errors);
    } finally {
      await ctx.close();
    }
  },

  async 'retreat-music-exit-and-sound-switch'(h) {
    const query = '?lab=daily&screen=retreat:music&nogreet';
    const { ctx, page, errors } = await h.open({}, query, { width: 320, height: 568 }, trackAudio);
    const play = async () => {
      await page.locator('.rt-note').first().click();
      await button(page, 'Play').click();
      await button(page, 'Stop').waitFor();
      h.expect((await voices(page)).some((state) => state !== 'closed'), 'Play did not open a music context');
    };
    try {
      await play();
      await page.evaluate(() => window.addEventListener('pagehide', () => {
        sessionStorage.setItem('music-at-exit', document.querySelector('.rt-play')?.getAttribute('aria-pressed'));
      }, { once: true }));
      await page.goto(`${h.server.url}/${query}&keep`);
      const playing = await page.evaluate(() => sessionStorage.getItem('music-at-exit'));
      h.expect(playing === 'false', 'Play stayed on at exit');
      const other = await ctx.newPage();
      other.on('pageerror', (e) => errors.push(`pageerror B: ${e.message}`));
      await other.goto(`${h.server.url}/?lab=daily&keep&screen=settings`);
      const sound = other.getByRole('switch', { name: /^Sound/ });
      await sound.waitFor();
      await page.bringToFront();
      await play();
      await sound.uncheck();
      await page.locator('.rt-music .rt-live', { hasText: 'Sound is off' }).waitFor();
      await silent(page);
      await button(page, 'Play').waitFor();
      ok(h, errors);
    } finally {
      await ctx.close();
    }
  },

  async 'retreat-path-last-step'(h) {
    const steps = [{ id: 'one', kind: 'spot', ref: 'senses' }];
    const seed = seeded(h, JSON.stringify({ path: { steps, at: 1 }, walk: { step: 0, at: 1 } }));
    const { ctx, page: a, errors } = await h.open(seed);
    try {
      const b = await otherTab(h, ctx, errors);
      await enter(h, b);
      await a.bringToFront();
      await enter(h, a);
      await a.locator('.rt-walkbar').waitFor();
      await b.bringToFront();
      await b.getByRole('radio', { name: /Rain$/ }).click();
      await spot(b, 'path');
      const before = await events(b);
      await button(b, 'Remove Senses kit').press('Enter');
      h.expect(!(await b.locator('.rt-walkcard').count()), 'an empty path showed a completed walk');
      h.expect((await stored(h, b)).walk.step === -1, 'an empty path kept an active step');
      await a.bringToFront();
      await a.locator('.rt-walkbar').waitFor({ state: 'detached', timeout: 5000 });
      await a.locator('.rt-controls [aria-checked=true]', { hasText: 'Rain' }).waitFor();
      await a.reload();
      await enter(h, a);
      await spot(a, 'path');
      await a.locator('.rt-adds summary').press('Enter');
      await a.locator('#rt-add-spot').selectOption('pool');
      await button(a, 'Add a quiet thing').press('Enter');
      await button(a, 'Walk my path').waitFor();
      h.expect((await stored(h, a)).walk.step === -1, 'adding a step started a walk');
      await a.locator('#rt-add-spot').selectOption('senses');
      await button(a, 'Add a quiet thing').press('Enter');
      await button(a, 'Start from Senses kit').click();
      await a.locator('.rt-walkcard .rt-walk-t', { hasText: 'Senses kit' }).waitFor();
      await button(a, 'Remove Senses kit').click();
      const rest = await stored(h, a);
      h.expect(rest.path.steps.length === 1 && rest.path.steps[0].ref === 'pool', 'the earlier step changed');
      h.expect(rest.walk.step === -1 && !await a.locator('.rt-walkcard').count(), 'removing a step finished the walk');
      await button(a, 'Walk my path').waitFor();
      h.expect(await events(a) === before, 'planning a path gave credit');
      ok(h, errors);
    } finally {
      await ctx.close();
    }
  },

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
    const { original, editFile } = await originalAndEdit(h, 'retreat-original');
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

  async 'retreat-wall-remove-carried-copy'(h) {
    const { original, editFile } = await originalAndEdit(h, 'retreat-carried-original');
    const { page, ctx, errors } = await h.open(seeded(h));
    try {
      const edit = editFile.art[0];
      const local = { ...drawing('shore', 5), rev: 'dusk', updated: edit.updated + 1 };
      await restore(h, page, savedFile(h, { art: [local] }));
      await restore(h, page, { ...original, retreat: undefined });
      await carry(h, page, original);
      await restore(h, page, editFile);
      const before = await crystal(h, page, 'retreat-carried-three');
      const id = before.art.find((m) => m.rev === 'dawn')?.id;
      const branch = before.art.find((m) => m.rev === edit.rev);
      h.expect(id?.includes('~') && before.retreat.hung.ids.join() === id, 'the carried copy was not on the wall');
      h.expect(branch?.id.includes('~') && branch.from.includes(original.retreat.hung.versions.shore),
        'the edit did not land beside the carried copy');
      h.expect((await stored(h, page)).hung.ids.join() === 'shore', 'the original slot was already rewritten');
      await page.goBack();
      await gallery(h, page);
      await page.locator(`.rt-wall [data-item="w${id}"]`).waitFor();
      await page.reload();
      await piece(h, page, id);
      await holdToast(h, page, () => button(page, 'Remove').click());
      await runFor(page, 6000);
      await resume(page);
      await h.poll(page, () => stored(h, page), (r) => !r.hung.ids.length, 'the carried slot survived removal');
      await page.reload();
      await gallery(h, page);
      for (const kept of [local, branch]) await page.locator(`.rt-art [data-item="a${kept.id}"]`).waitFor();
      await page.locator('.rt-wall .dq-small').waitFor();
      await page.reload();
      const after = await crystal(h, page, 'retreat-carried-removed');
      h.expect(!after.retreat.hung.ids.length && after.art.length === 2, 'a survivor took the removed copy’s place');
      for (const kept of [local, branch]) {
        h.expect(after.art.some((m) => m.id === kept.id && m.rev === kept.rev), 'a surviving drawing changed');
      }
      ok(h, errors);
    } finally {
      await ctx.close();
    }
  },

  async 'retreat-gallery-release-focus'(h) {
    const art = Array.from({ length: 7 }, (_, i) => ({
      ...drawing(`stone-${i}`, i + 2), name: `Stone ${i}`, rev: `ink${i}`,
    }));
    const six = art.slice(0, 6);
    const versions = Object.fromEntries(six.map((m) => [m.id, `${m.rev}@${m.updated}`]));
    const hung = { ids: six.map((m) => m.id), at: 15, versions };
    for (const arrival of ['unrelated', 'missing', 'none']) {
      const { ctx, page, errors } = await h.open(seeded(h));
      try {
        const other = await otherTab(h, ctx, errors);
        await page.bringToFront();
        const initial = arrival === 'unrelated' ? art.slice(1) : six.slice(1);
        await restore(h, page, savedFile(h, { art: initial }));
        await carry(h, page, { retreat: { hung } });
        await gallery(h, page);
        const free = button(page, 'Free the space saved for a missing drawing');
        await free.waitFor();
        const kept = async () => JSON.stringify((await stored(h, page)).hung);
        const before = await kept();
        h.expect((await stored(h, page)).hung.ids.join() === hung.ids.join(), 'the six places were not held');
        if (arrival === 'unrelated') {
          const hang = button(page, 'Hang Stone 6');
          for (let i = 0; i < 32 && !await hang.evaluate((b) => b === document.activeElement); i++) {
            await page.keyboard.press('Tab');
          }
          h.expect(await hang.evaluate((b) => b === document.activeElement), 'Tab missed Hang Stone 6');
          await page.keyboard.press('Enter');
        } else await page.keyboard.press('Tab');
        h.expect(await free.evaluate((b) => b === document.activeElement), 'the release action did not get focus');
        if (arrival === 'missing') {
          await other.bringToFront();
          await restore(h, other, savedFile(h, { art: [art[0]] }));
          await page.bringToFront();
          await page.locator('.rt-wall [data-item="wstone-0"]').waitFor();
          h.expect(!await free.count() && await kept() === before, 'the late drawing lost its place');
          await focusOn(page, '.rt-prompts .dq-btn--primary');
        } else {
          if (arrival === 'unrelated') {
            await other.bringToFront();
            await gallery(h, other);
            await button(other, 'Draw this').click();
            await ready(h, other);
            await line(other, [0.3, 0.3], [0.7, 0.6]);
            await button(other, 'Save').click();
            await other.getByText('Saved in your Art room.').waitFor();
            await page.bringToFront();
            await button(page, 'Hang Untitled drawing').waitFor();
            h.expect(await free.evaluate((b) => b === document.activeElement), 'the refresh lost release focus');
          }
          h.expect(await kept() === before, 'a place was freed without asking');
          await page.keyboard.press('Enter');
          await free.waitFor({ state: 'detached' });
          await focusOn(page, arrival === 'none' ? '.rt-prompts .dq-btn--primary' : '.rt-art [aria-pressed=false]');
          const wall = (await stored(h, page)).hung;
          h.expect(wall.ids.join() === hung.ids.slice(1).join(), 'the release changed other choices');
          await page.reload();
          const after = await crystal(h, page, `release-${arrival}`);
          h.expect(after.art.length === initial.length + Number(arrival === 'unrelated')
            && initial.every((m) => after.art.some((d) => d.id === m.id && d.rev === m.rev
              && JSON.stringify(d.strokes) === JSON.stringify(m.strokes))), 'releasing a space changed the artwork');
        }
        ok(h, errors);
      } finally {
        await ctx.close();
      }
    }
  },

  async 'retreat-full-wall-after-upgrade'(h) {
    const art = Array.from({ length: 7 }, (_, i) => ({
      ...drawing(`stone-${i}`, i + 2), name: `Stone ${i}`, rev: `ink${i}`,
    }));
    const onWall = (page, m) => page.locator(`.rt-wall [data-item="w${m.id}"]`);
    const free = (page) => button(page, 'Free the space saved for a missing drawing');
    const a = await h.open(seeded(h));
    let file;
    try {
      await restore(h, a.page, savedFile(h, { art }));
      await a.page.goBack();
      await gallery(h, a.page);
      for (const m of art.slice(0, 6)) {
        await button(a.page, `Hang ${m.name}`).click();
        await onWall(a.page, m).waitFor();
      }
      await button(a.page, 'Hang Stone 6').click();
      await a.page.getByText('The wall holds six. Take one down first.', { exact: true }).waitFor();
      h.expect(!await free(a.page).count(), 'a full wall offered to release a visible drawing');
      const other = await otherTab(h, a.ctx, a.errors);
      await piece(h, other, art[0].id);
      await holdToast(h, other, () => button(other, 'Remove').click());
      await onWall(a.page, art[0]).waitFor({ state: 'detached' });
      h.expect(!await free(a.page).count(), 'the wall offered to release a drawing during Undo');
      await button(other, 'Undo').click();
      await resume(other);
      await onWall(a.page, art[0]).waitFor();
      await other.close();
      await a.page.reload();
      file = await crystal(h, a.page, 'retreat-six-on-wall');
      h.expect(file.retreat.hung.ids.length === 6, 'the first Crystal did not hold six choices');
      ok(h, a.errors);
    } finally {
      await a.ctx.close();
    }

    const { page, ctx, errors } = await h.open(seeded(h));
    try {
      await restore(h, page, { ...file, retreat: undefined });
      await page.reload();
      await piece(h, page, art[0].id);
      await holdToast(h, page, () => button(page, 'Remove').click());
      const pending = () => h.ls(page, `${h.SAVE}.art.gone.${art[0].id}`);
      h.expect(await pending(), 'the removal was not waiting for Undo');
      await runFor(page, 6000);
      await resume(page);
      await h.poll(page, pending, (v) => v === null, 'the removal never finished');
      await carry(h, page, file);
      await gallery(h, page);
      await onWall(page, art[1]).waitFor();
      h.expect(await page.locator('.rt-wall [data-item]').count() === 5, 'the carried wall should show five drawings');
      await button(page, 'Hang Stone 6').click();
      h.expect((await stored(h, page)).hung.ids.join() === file.retreat.hung.ids.join(), 'Hang replaced a choice');
      await free(page).click();
      await h.poll(page, () => stored(h, page), (r) => r.hung.ids.length === 5, 'the missing place stayed taken');
      await button(page, 'Hang Stone 6').click();
      await onWall(page, art[6]).waitFor();
      await page.reload();
      await gallery(h, page);
      for (const m of art.slice(1)) await onWall(page, m).waitFor();
      await page.reload();
      const after = await crystal(h, page, 'retreat-six-again');
      const { ids, versions } = after.retreat.hung;
      h.expect(ids.join() === art.slice(1).map((m) => m.id).join(), 'the new wall did not survive export');
      h.expect(after.art.length === 6 && art.slice(1).every((m) => versions[m.id] === `${m.rev}@${m.updated}`
        && after.art.some((d) => d.id === m.id && d.rev === m.rev)), 'making room changed the saved drawings');
      ok(h, errors);
    } finally {
      await ctx.close();
    }
  },

  async 'retreat-wall-before-the-drawing-arrives'(h) {
    const { page, ctx, errors } = await h.open(seeded(h));
    try {
      const shore = { ...drawing('shore', 2), rev: 'dawn' };
      const hung = { ids: ['shore'], versions: { shore: 'dawn@2' }, at: 5 };
      await restore(h, page, savedFile(h, { art: [drawing('lake', 3)] }));
      await carry(h, page, { retreat: { hung } });
      await gallery(h, page);
      await button(page, 'Hang Pebble').click();
      await page.locator('.rt-wall [data-item="wlake"]').waitFor();
      await page.reload();
      await restore(h, page, savedFile(h, { art: [shore] }));
      await page.goBack();
      await gallery(h, page);
      await page.locator('.rt-wall [data-item="wlake"]').waitFor();
      await page.locator('.rt-wall [data-item="wshore"]').waitFor();
      ok(h, errors);
    } finally {
      await ctx.close();
    }
  },

  async 'retreat-wall-remove-carried-edit-on-reload'(h) {
    const { page, ctx, errors } = await h.open(seeded(h));
    try {
      const { file, copy } = await editedCopy(h, page, 'retreat-carried-pending');
      await carry(h, page, file);
      await piece(h, page, copy.id);
      await holdToast(h, page, () => button(page, 'Remove').click());
      h.expect((await stored(h, page)).hung.ids.join() === 'shore', 'the choice went away during Undo');
      await resume(page);
      await page.reload();
      await h.poll(page, () => stored(h, page), (r) => !r.hung.ids.length, 'reopening left the carried edit selected');
      const after = await crystal(h, page, 'retreat-carried-swept');
      h.expect(after.art.length === 1 && after.art[0].rev === 'dusk', 'reopening removed the wrong branch');
      h.expect(!after.retreat.hung.ids.length, 'the wall still held a removed edit');
      ok(h, errors);
    } finally {
      await ctx.close();
    }
  },

  async 'retreat-gallery-companion-rename'(h) {
    const { page, ctx, errors } = await h.open(seeded(h));
    try {
      const other = await otherTab(h, ctx, errors);
      await h.openSettings(other);
      const companion = other.locator('#set-companion');
      await page.bringToFront();
      await gallery(h, page);
      const idea = page.locator('.rt-prompts .rt-prompt').first();
      const writing = page.locator('.rt-prompts .rt-prompt').last();
      const writingText = await writing.evaluateHandle((el) => el.firstChild);
      const tail = 'asleep in an odd place';
      for (let i = 0; i < 9 && !(await idea.textContent()).endsWith(tail); i++) {
        await button(page, 'Another idea').first().click();
      }
      await companion.fill('Pip');
      await companion.blur();
      await idea.filter({ hasText: `Pip ${tail}` }).waitFor();
      h.expect(await writingText.evaluate((node) => node.isConnected), 'drawing updates replaced the writing prompt');
      const drawingText = await idea.evaluateHandle((el) => el.firstChild);
      const before = await writing.textContent();
      await button(page, 'Another idea').last().click();
      h.expect(await writing.textContent() !== before, 'the writing prompt stayed the same');
      h.expect(await drawingText.evaluate((node) => node.isConnected), 'a writing update replaced the drawing prompt');
      await button(page, 'Draw this').click();
      await ready(h, page);
      const prompt = page.locator('.dq-prompt-t');
      await prompt.filter({ hasText: `Pip ${tail}` }).waitFor();
      await companion.fill('Lumen');
      await companion.blur();
      await prompt.filter({ hasText: `Lumen ${tail}` }).waitFor();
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

  async 'retreat-picker-keyboard-viewport'(h) {
    for (const [width, height, standard] of [[320, 568, 16], [390, 844, 16], [320, 568, 32], [390, 844, 32]]) {
      const { page, ctx, errors } = await h.open(seeded(h), '?mute&reduced', { width, height });
      try {
        const cdp = await ctx.newCDPSession(page);
        await cdp.send('Page.setFontSizes', { fontSizes: { standard } });
        await enter(h, page);
        await spot(page, 'path');
        await button(page, 'Start from a suggestion').click();
        const summary = page.locator('.rt-adds summary');
        await summary.click();
        await page.locator('#rt-add-spot').selectOption('pool');
        await button(page, 'Add a quiet thing').click();
        await button(page, 'Move Tide pool earlier').click();
        await page.locator('#rt-add-skill').selectOption('interpersonal-myths');
        await button(page, 'Add a skill').click();
        await button(page, 'Start from Tide pool').click();
        await page.locator('.rt-backto').click();
        await spot(page, 'path');
        await page.mouse.move(width / 2, height / 2);
        await page.mouse.wheel(0, await page.locator('.dq').evaluate((e) => e.scrollHeight));
        await page.waitForFunction(() => {
          const e = document.querySelector('.dq');
          return e.scrollTop + e.clientHeight >= e.scrollHeight - 1;
        });
        await summary.click();
        await page.keyboard.press('Tab');
        await activePicker(h, page, '#rt-add-skill', 'Still Center (Wise Mind)');
        await page.keyboard.type('room');
        await activePicker(h, page, '#rt-add-skill', 'Room to Ask (Myths in the Way of Interpersonal Effectiveness)');
        await page.keyboard.press('Tab');
        await focusOn(page, '[data-item="add-skill"] button');
        await page.keyboard.press('Tab');
        await activePicker(h, page, '#rt-add-spot', 'Senses kit');
        await page.keyboard.press('t');
        await activePicker(h, page, '#rt-add-spot', 'Tide pool');
        ok(h, errors);
      } finally {
        await ctx.close();
      }
    }
  },

  async 'retreat-senses-mobile-items'(h) {
    const text = 'The candle marked RosemaryAndWildHoneysuckle';
    for (const size of [{ width: 320, height: 568 }, { width: 390, height: 844 }]) {
      const device = { isMobile: true, hasTouch: true };
      const { ctx, page, errors } = await h.open(seeded(h), '?mute&reduced', size, undefined, device);
      try {
        await enter(h, page);
        await scaleText(page);
        await spot(page, 'senses');
        const pick = (name) => page.getByRole('radio', { name }).tap();
        await pick('Smell');
        await button(page, 'Fresh coffee').tap();
        await page.getByRole('textbox', { name: 'A smell that feels safe' }).fill(text);
        await button(page, 'Add').tap();
        const saved = (await stored(h, page)).kit.filter((k) => k.sense === 'smell').map((k) => k.text);
        h.expect(saved.join() === ['Fresh coffee', text].join(), 'the saved smells changed');
        const check = async () => {
          const items = await page.locator('.rt-kit-i').allTextContents();
          h.expect(items.join() === saved.join(), `smells on the page: ${items}`);
          await kitFits(h, page);
        };
        await check();
        await button(page, `Move ${text} up`).waitFor();
        await button(page, `Remove ${text}`).waitFor();
        await button(page, 'Go through my kit').tap();
        for (let i = 0; i < 3; i++) await button(page, 'Next sense').tap();
        await check();
        await readable(h, page, '.rt-walk .rt-kit-i');
        await button(page, 'Next sense').tap();
        await button(page, 'Previous sense').tap();
        await check();
        await button(page, 'Next sense').tap();
        await button(page, 'Finish').tap();
        await button(page, 'Finish').tap();
        for (const name of ['See', 'Hear', 'Touch', 'Taste', 'Smell']) {
          await pick(name);
          await textFits(h, page, '.rt-seg button', 5);
          await kitFits(h, page);
        }
        await check();
        await readable(h, page, '.rt-sense .rt-kit-t');
        ok(h, errors);
      } finally {
        await ctx.close();
      }
    }
  },

  async 'retreat-enlarged-art-names'(h) {
    const name = 'Moonlight over the hills';
    const ally = 'RosemaryAndHoneysuckle';
    for (const mobile of [false, true]) {
      const device = { isMobile: mobile, hasTouch: mobile };
      const { ctx, page, errors } = await h.open(seeded(h), '?mute&reduced', undefined, undefined, device);
      try {
        const art = [{ ...drawing('hill', 2), name }, { ...drawing('leaf', 3, 'ally'), name: ally }];
        await restore(h, page, savedFile(h, { art }));
        await page.goBack();
        await gallery(h, page);
        if (mobile) await scaleText(page);
        else await (await ctx.newCDPSession(page)).send('Page.setFontSizes', { fontSizes: { standard: 32 } });
        await button(page, `Hang ${name}`).click();
        await button(page, `Hang ${ally}`).click();
        await page.locator('.rt-wall figcaption').nth(1).waitFor();
        const sizes = mobile ? [[390, 844], [320, 568]] : [[390, 844], [844, 390], [1440, 900]];
        for (const [width, height] of sizes) {
          await page.setViewportSize({ width, height });
          await captions(h, page, '.rt-wall .rt-artcard', 2);
          await captions(h, page, '.rt-art .rt-artcard', 2);
          await textFits(h, page, '.rt-artcard .dq-btn-t', 8);
          await readable(h, page, '.rt-frame figcaption, .rt-artcard .dq-btn-t');
          for (const title of [name, ally]) await button(page, `Make a wallpaper from ${title}`).waitFor();
        }
        await page.locator('.rt-backto').click();
        await spot(page, 'shelf');
        await captions(h, page, '.rt-ally', 1);
        h.expect(await page.locator('.rt-ally-n').textContent() === ally, 'the ally name changed');
        await readable(h, page, '.rt-ally-n');
        ok(h, errors);
      } finally {
        await ctx.close();
      }
    }
  },

  async 'retreat-meadow-reflection'(h) {
    const { ctx, page, errors } = await h.open(seeded(h), '?mute&reduced');
    try {
      await enter(h, page);
      await page.getByRole('radio', { name: 'Meadow' }).click();
      await page.getByRole('radio', { name: 'Rain' }).click();
      await pond(h, page);
      await page.setViewportSize({ width: 1440, height: 900 });
      await pond(h, page);
      ok(h, errors);
    } finally {
      await ctx.close();
    }
  },

  async 'retreat-drift-light'(h) {
    const { ctx, page, errors } = await h.open(seeded(h), '?mute&reduced');
    try {
      await enter(h, page);
      await spot(page, 'glide');
      await button(page, 'Rise').click();
      await moteLight(h, page);
      ok(h, errors);
    } finally {
      await ctx.close();
    }
  },
};
