import { inkAt, line, pick } from './art-eraser-glow.e2e.mjs';
import { holdToast, resume, setFixedTime } from './clock.mjs';
import { route } from './first-actions.e2e.mjs';
import { keyboardPosition, tabs } from './lantern-retreat-phone.e2e.mjs';
import { button, enter, ok, otherTab, seeded, spot, stored } from './lantern-retreat.e2e.mjs';
import { scaleText } from './safe-zone-reach.e2e.mjs';
import { onDisk } from './storage-never-answers.e2e.mjs';

const windowView = 'The view from a window you would like to have';
const lantern = 'A lantern somewhere it has never been';
const idea = (page) => page.locator('.rt-prompts .rt-prompt').first();
const drafts = (h, page) => onDisk(page, `${h.SAVE}.art`, 'drafts', 'getAll');
const across = (page, y) => line(page, [0.18, y], [0.82, y]);
const down = (page, x) => line(page, [x, 0.18], [x, 0.82]);

async function draw(h, page, text) {
  for (let i = 0; i < 9 && await idea(page).textContent() !== text; i++) {
    await button(page, 'Another idea').first().click();
  }
  h.expect(await idea(page).textContent() === text, `missing idea: ${text}`);
  await button(page, 'Draw this').click();
  await page.locator('.dq-ink-stage:not([inert]) .dq-ink-live').waitFor();
  await h.settled(page, '.dq-ink-live');
  h.expect(await page.locator('.dq-prompt-t').textContent() === text, 'Draw this opened another prompt');
}

async function leaveDrawing(page) {
  await button(page, 'Lantern').click();
  await idea(page).waitFor();
}

const kit = (page) => page.locator('.rt-kit-t').allTextContents();
const entry = (page) => page.getByRole('textbox', { name: 'Something you like to look at' });
const loopName = (page) => page.getByRole('textbox', { name: 'Name this loop' });
const drum = (page, step) => page.locator('.rt-row--low .rt-cell').nth(step - 1);
const retreatKey = 'dbt.lantern.v1.retreat';
const narrow = { width: 320, height: 568 };
const phone = { isMobile: true, hasTouch: true, deviceScaleFactor: 1, reducedMotion: 'reduce' };

async function openWithHold(h, size, device) {
  let init;
  const visit = await h.open(seeded(h), '?mute', size, async (ctx) => {
    init = await ctx.addInitScript((key) => {
      window.addEventListener('storage', (event) => {
        if (!window.pendingChanges || event.key !== key || event.storageArea !== localStorage) return;
        event.stopImmediatePropagation();
        window.pendingChanges.push(event);
      }, true);
    }, retreatKey);
  }, device);
  await init.dispose();
  return visit;
}

async function staleRemove(h, page, label, { change, updated, check, keyboard }) {
  const remove = button(page, `Remove ${label}`);
  const original = await remove.elementHandle();
  const id = await original.evaluate((b) => b.closest('[data-item]').dataset.item);
  const initial = await stored(h, page);
  const list = initial.kit.some((row) => row.id === id) ? 'kit' : 'loops';
  const old = initial[list].find((row) => row.id === id);
  await page.evaluate(() => { window.pendingChanges = []; });
  await change();
  await page.waitForFunction(() => window.pendingChanges.length > 0);
  const before = await h.ls(page, retreatKey);
  h.expect(await page.evaluate((raw) => window.pendingChanges.some((e) => e.isTrusted && e.newValue === raw), before),
    'the held event did not match the saved change');
  const latest = JSON.parse(before);
  const now = latest[list].find((row) => row.id === id);
  if (updated) {
    h.expect(now?.at > old.at, 'the other tab did not save a new revision');
    updated(latest);
  } else {
    h.expect(!now && latest.gone[id] > old.at, 'the other tab did not delete the row');
  }
  h.expect(await original.evaluate((b) => b.isConnected) && await remove.isVisible(),
    'the original Remove was replaced');
  if (list === 'kit') {
    const names = initial.kit.sort((a, b) => a.place - b.place).map((row) => row.text);
    h.expect((await kit(page)).join() === names.join(), 'the first tab already changed order');
  } else {
    const open = button(page, `Open ${label}`);
    h.expect(await open.isVisible() && await open.textContent() === label, 'the first tab already changed the loop');
  }
  if (keyboard) {
    h.expect(await original.evaluate((b) => b === document.activeElement), 'Remove lost keyboard focus');
    await page.keyboard.press('Enter');
  } else await original.click();
  h.expect(await h.ls(page, retreatKey) === before, 'the older Remove changed the latest save');
  h.expect(await page.locator('.dq-toast.is-on').textContent() === 'The list changed. Nothing was removed.'
    && !await button(page, 'Undo').count(), 'the older Remove claimed success or offered Undo');
  await check();
  await page.evaluate(() => {
    const held = window.pendingChanges;
    window.pendingChanges = null;
    for (const event of held) window.dispatchEvent(new StorageEvent('storage', event));
  });
  h.expect(await h.ls(page, retreatKey) === before, 'delivery of the held change rewrote the save');
  await check();
}

async function removeAndUndo(h, page, other, label) {
  await holdToast(h, page, () => button(page, `Remove ${label}`).press('Enter'));
  h.expect(!await button(page, `Remove ${label}`).count(), 'Remove left the row visible');
  await button(other, `Remove ${label}`).waitFor({ state: 'hidden' });
  await button(page, 'Undo').press('Enter');
  await resume(page);
  h.expect(await button(page, `Remove ${label}`).isVisible(), 'Undo did not restore the row');
  await button(other, `Remove ${label}`).waitFor();
}

async function focusedItem(h, page, item, move = false) {
  const action = move ? `Move ${item.text} up` : `Remove ${item.text}`;
  const ring = await page.evaluate(keyboardPosition, `.rt-kit-i[data-item="${item.id}"] button`);
  const caption = await page.evaluate(() => {
    const label = document.activeElement.closest('.rt-kit-i').querySelector('.rt-kit-t');
    const bar = document.querySelector('.dq-top').getBoundingClientRect().bottom;
    const floor = document.querySelector('.dq-toast.is-on')?.getBoundingClientRect().top ?? innerHeight;
    const range = document.createRange();
    range.selectNodeContents(label);
    const r = label.getBoundingClientRect();
    const clear = [r, ...range.getClientRects()].every((box) => box.top >= bar && box.bottom <= floor
      && box.left >= 0 && box.right <= innerWidth);
    const x = r.left + r.width / 2;
    const y = r.top + r.height / 2;
    const hits = [[x, y], [r.left + 1, y], [r.right - 1, y], [x, r.top + 1], [x, r.bottom - 1]]
      .every(([u, v]) => label.contains(document.elementFromPoint(u, v)));
    return { text: label.textContent, font: getComputedStyle(label).fontSize, clear, hits, bar, floor, top: r.top };
  });
  h.expect(ring.matches && ring.clear && ring.label === action && caption.text === item.text
    && parseFloat(caption.font) >= 34 && caption.clear && caption.hits, JSON.stringify({ action, ring, caption }));
}

const labReset = (seed) => async (h) => {
  const { ctx, page, errors } = await h.open(seeded(h));
  const lab = `${h.server.url}/?lab=daily&mute`;
  const check = async (look, weather, items) => {
    await h.reachHub(page);
    const scene = `The view from your window: ${look}, ${weather.toLowerCase()}.`;
    h.expect(await page.locator('.rt-home .rt-window').getAttribute('aria-label') === scene, 'wrong view on Home');
    await enter(h, page);
    for (const option of [`View: ${look}`, `Weather: ${weather}`]) {
      const radio = page.getByRole('radio', { name: option, exact: true });
      h.expect(await radio.getAttribute('aria-checked') === 'true', `${option} was not selected`);
    }
    await spot(page, 'senses');
    h.expect((await kit(page)).join() === items.join(), 'the wrong kit opened');
  };
  const choose = async (look, weather, item) => {
    await button(page, 'Back to the window').click();
    await pick(page, `View: ${look}`);
    await pick(page, `Weather: ${weather}`);
    await spot(page, 'senses');
    await entry(page).fill(item);
    await button(page, 'Add').click();
    h.expect((await kit(page)).join() === item, 'the kit item was not added');
  };
  try {
    await check('Shore', 'Clear', []);
    await choose('Meadow', 'Mist', 'Green leaf');
    const normal = await h.ls(page, retreatKey);
    const save = await h.ls(page, h.SAVE);
    await page.goto(lab);
    await check('Shore', 'Clear', []);
    await choose('Ridge', 'Snow', 'Blue pebble');
    await page.goto(`${lab}&keep`);
    await check('Ridge', 'Snow', ['Blue pebble']);
    await page.goto(lab + seed);
    await check('Shore', 'Clear', []);
    h.expect(await h.ls(page, 'dbt.lantern.lab.retreat') === null, 'the reset left a lab retreat behind');
    h.expect(await h.ls(page, retreatKey) === normal && await h.ls(page, h.SAVE) === save,
      'the lab changed the ordinary save');
    await page.goto(`${h.server.url}/?mute`);
    await check('Meadow', 'Mist', ['Green leaf']);
    ok(h, errors);
  } finally {
    await ctx.close();
  }
};

export const scenarios = {
  async 'retreat-gallery-resumes-each-prompt'(h) {
    const { ctx, page, errors } = await h.open(seeded(h));
    try {
      await enter(h, page);
      await spot(page, 'gallery');
      await draw(h, page, windowView);
      await across(page, 0.26);
      await leaveDrawing(page);
      await draw(h, page, lantern);
      await down(page, 0.32);
      await leaveDrawing(page);
      const before = await drafts(h, page);
      h.expect(before.length === 2 && before.every((d) => d.strokes.length === 1), 'missing first marks');
      await draw(h, page, windowView);
      h.expect(await inkAt(page, 600, 416) > 0, 'the first horizontal mark was missing');
      await across(page, 0.74);
      await leaveDrawing(page);
      await draw(h, page, lantern);
      h.expect(await inkAt(page, 384, 800) > 0, 'the older prompt opened blank');
      await down(page, 0.68);
      h.expect(await inkAt(page, 384, 800) > 0 && await inkAt(page, 816, 800) > 0, 'a vertical mark was lost');
      await leaveDrawing(page);
      await draw(h, page, windowView);
      h.expect(await inkAt(page, 600, 416) > 0 && await inkAt(page, 600, 1184) > 0, 'a horizontal mark was lost');
      await leaveDrawing(page);
      const after = await drafts(h, page);
      h.expect(after.length === 2 && before.every((d) => after.some((x) => x.key === d.key && x.prompt === d.prompt
        && x.strokes.length === 2 && JSON.stringify(x.strokes[0]) === JSON.stringify(d.strokes[0]))),
        'a prompt split across drafts or lost its first stroke');
      await draw(h, page, 'What calm would look like as weather');
      h.expect(!await inkAt(page, 384, 800) && !await inkAt(page, 600, 416), 'another prompt brought old ink');
      await button(page, 'No prompt').click();
      await page.locator('.dq-top .dq-safe').click();
      await route(page, 'safe');
      await page.goBack();
      await page.locator('.dq-ink-stage:not([inert])').waitFor();
      h.expect(await button(page, 'Show a prompt').isVisible(), 'support brought back a dismissed prompt');
      ok(h, errors);
    } finally {
      await ctx.close();
    }
  },

  async 'retreat-gallery-resumes-an-older-session'(h) {
    const { ctx, page, errors } = await h.open(seeded(h));
    try {
      await enter(h, page);
      await spot(page, 'gallery');
      await draw(h, page, windowView);
      await across(page, 0.26);
      await leaveDrawing(page);
      const other = await otherTab(h, ctx, errors);
      await enter(h, other);
      await spot(other, 'gallery');
      await draw(h, other, lantern);
      await down(other, 0.32);
      await leaveDrawing(other);
      const foreign = (await drafts(h, page)).find((d) => d.prompt === lantern);
      await draw(h, page, lantern);
      h.expect(!await inkAt(page, 384, 800), 'the drawing from the other active tab opened');
      await leaveDrawing(page);
      await other.close();
      await setFixedTime(page, foreign.t + 121000);
      await draw(h, page, lantern);
      h.expect(await inkAt(page, 384, 800) > 0, 'the abandoned matching draft was missed');
      await down(page, 0.68);
      await leaveDrawing(page);
      const all = await drafts(h, page);
      h.expect(all.some((d) => d.key === foreign.key && d.strokes.length === 1)
        && all.some((d) => d.key !== foreign.key && d.prompt === lantern && d.strokes.length === 2),
        'the new session overwrote the old draft or lost a stroke');
      await draw(h, page, windowView);
      h.expect(await inkAt(page, 600, 416) > 0, 'continuing the older session overwrote the local draft');
      ok(h, errors);
    } finally {
      await ctx.close();
    }
  },

  async 'retreat-music-stale-remove'(h) {
    const { ctx, page, errors } = await openWithHold(h);
    try {
      await enter(h, page);
      await spot(page, 'music');
      await drum(page, 2).click();
      await loopName(page).fill('Moon');
      await button(page, 'Keep loop').click();
      const [moon] = (await stored(h, page)).loops;
      await drum(page, 4).click();
      await loopName(page).fill('Still writing');
      const other = await otherTab(h, ctx, errors);
      await enter(h, other);
      await spot(other, 'music');
      await button(other, 'Open Moon').click();
      await drum(other, 3).click();
      await other.locator('.rt-note').nth(1).click();
      await loopName(other).fill('Tide');
      const savedTide = ({ loops }) => {
        const [l] = loops;
        h.expect(loops.length === 1 && l.id === moon.id && l.at > moon.at && l.name === 'Tide'
          && l.beats[0] === '0110000000000000' && l.notes[1] === 0, 'the saved edit was lost');
      };
      const tide = async () => {
        savedTide(await stored(h, page));
        h.expect(await button(page, 'Open Tide').isVisible(), 'the renamed loop did not appear');
      };
      await staleRemove(h, page, 'Moon', {
        change: () => button(other, 'Save changes').click(),
        updated: savedTide,
        check: async () => {
          await tide();
          h.expect(await loopName(page).inputValue() === 'Still writing'
            && await button(page, 'Save changes').isVisible()
            && await drum(page, 4).getAttribute('aria-pressed') === 'true', 'the unsaved edit was lost or detached');
        },
      });
      await button(page, 'Open Tide').click();
      await removeAndUndo(h, page, other, 'Tide');
      await tide();
      await drum(page, 4).click();
      await loopName(page).fill('Wave');
      await button(page, 'Save changes').click();
      const loops = (await stored(h, page)).loops;
      h.expect(loops.length === 1 && loops[0].id === moon.id && loops[0].beats[0].startsWith('0111'),
        'editing after Undo made another loop or changed the wrong one');
      await staleRemove(h, page, 'Wave', {
        change: () => button(other, 'Remove Wave').click(),
        check: async () => {
          h.expect(!(await stored(h, page)).loops.length && !await button(page, 'Open Wave').count(),
            'a removed loop came back');
          h.expect(await loopName(page).inputValue() === 'Wave', 'the edited name disappeared');
        },
      });
      ok(h, errors);
    } finally {
      await ctx.close();
    }
  },

  async 'retreat-senses-stale-remove'(h) {
    const { ctx, page, errors } = await openWithHold(h);
    const candle = 'A candle flame';
    const photos = 'Photos of a calm place';
    try {
      await enter(h, page);
      await spot(page, 'senses');
      await button(page, candle).click();
      await button(page, photos).click();
      await entry(page).fill('Still writing');
      const other = await otherTab(h, ctx, errors);
      await enter(h, other);
      await spot(other, 'senses');
      const savedMove = ({ kit: rows }) => {
        h.expect(rows.length === 2 && rows.find((k) => k.text === photos)?.place === 1
          && rows.find((k) => k.text === candle)?.place === 2, 'the saved order changed');
      };
      const moved = async () => {
        savedMove(await stored(h, page));
        h.expect((await kit(page)).join() === [photos, candle].join(), 'the reordered rows did not appear');
        h.expect(await entry(page).inputValue() === 'Still writing', 'the entry in progress was lost');
      };
      await staleRemove(h, page, photos, {
        change: () => button(other, `Move ${photos} up`).click(),
        updated: savedMove,
        check: moved,
      });
      await removeAndUndo(h, page, other, photos);
      await moved();
      await staleRemove(h, page, photos, {
        change: () => button(other, `Remove ${photos}`).click(),
        check: async () => {
          h.expect((await kit(page)).join() === candle && (await stored(h, page)).kit.length === 1,
            'a removed kit item came back');
          h.expect(await entry(page).inputValue() === 'Still writing', 'the entry in progress was lost');
        },
      });
      ok(h, errors);
    } finally {
      await ctx.close();
    }
  },

  async 'retreat-senses-keyboard-captions'(h) {
    const { ctx, page, errors } = await openWithHold(h, narrow, phone);
    try {
      await enter(h, page);
      await scaleText(page);
      await spot(page, 'senses');
      await button(page, 'A candle flame').tap();
      await button(page, 'Photos of a calm place').tap();
      const [candle, photos] = (await stored(h, page)).kit.sort((a, b) => a.place - b.place);
      await entry(page).evaluate((e) => e.scrollIntoView({ block: 'center', behavior: 'instant' }));
      await entry(page).fill('Still writing');
      await page.keyboard.press('Shift+Tab');
      await focusedItem(h, page, photos);
      const other = await otherTab(h, ctx, errors);
      await enter(h, other);
      await spot(other, 'senses');
      const moved = ({ kit }) => {
        h.expect(kit.length === 2 && kit.find((k) => k.id === photos.id)?.place === 1
          && kit.find((k) => k.id === candle.id)?.place === 2, 'the move from the other tab was lost');
      };
      const check = async () => {
        await focusedItem(h, page, photos);
        moved(await stored(h, page));
        h.expect((await kit(page)).join() === [photos.text, candle.text].join()
          && await entry(page).inputValue() === 'Still writing', 'the new order or draft was lost');
      };
      await staleRemove(h, page, photos.text, {
        change: () => button(other, `Move ${photos.text} up`).click(),
        updated: moved,
        keyboard: true,
        check,
      });
      await page.locator('.dq-toast.is-on').waitFor({ state: 'hidden' });
      await check();
      await holdToast(h, page, () => page.keyboard.press('Enter'));
      await focusedItem(h, page, candle);
      const left = (await stored(h, page)).kit;
      h.expect(left.length === 1 && left[0].id === candle.id && left[0].place === 2
        && await page.locator('.dq-toast.is-on span').textContent() === 'Removed.', 'Remove changed the wrong row');
      await tabs(page, 7);
      h.expect(await button(page, 'Undo').evaluate((b) => b.matches(':focus-visible')), 'Tab missed Undo');
      await page.keyboard.press('Enter');
      await resume(page);
      await check();
      await page.keyboard.press('Tab');
      await focusedItem(h, page, candle, true);
      await page.keyboard.press('Enter');
      await focusedItem(h, page, candle);
      const restored = (await stored(h, page)).kit.sort((a, b) => a.place - b.place);
      h.expect(restored[0].id === candle.id && restored[1].id === photos.id
        && await entry(page).inputValue() === 'Still writing', 'Move up lost the order or draft');
      ok(h, errors);
    } finally {
      await ctx.close();
    }
  },

  async 'retreat-senses-keyboard-above-undo'(h) {
    const { ctx, page, errors } = await h.open(seeded(h), '?mute', narrow, undefined, phone);
    try {
      await enter(h, page);
      await scaleText(page);
      await spot(page, 'senses');
      for (const text of ['A candle flame', 'Blue beside the hill', 'Clouds moving', 'Photos of a calm place']) {
        await entry(page).fill(text);
        await page.keyboard.press('Enter');
      }
      const rows = (await stored(h, page)).kit.sort((a, b) => a.place - b.place);
      await pick(page, 'Senses kit: See');
      await page.keyboard.press('Tab');
      await focusedItem(h, page, rows[0]);
      await holdToast(h, page, () => page.keyboard.press('Enter'));
      await focusedItem(h, page, rows[1]);
      for (const row of rows.slice(2)) {
        await page.keyboard.press('Tab');
        await focusedItem(h, page, row, true);
        await page.keyboard.press('Tab');
        await focusedItem(h, page, row);
      }
      h.expect(await button(page, 'Undo').isVisible(), 'Undo disappeared during keyboard travel');
      await page.keyboard.press('Shift+Tab');
      await focusedItem(h, page, rows[3], true);
      await page.keyboard.press('Enter');
      await focusedItem(h, page, rows[3], true);
      const saved = (await stored(h, page)).kit.sort((a, b) => a.place - b.place);
      h.expect(saved.map((k) => k.id).join() === [rows[1].id, rows[3].id, rows[2].id].join(),
        'the move during Undo changed the wrong row');
      await resume(page);
      ok(h, errors);
    } finally {
      await ctx.close();
    }
  },

  'retreat-lab-fresh-visit': labReset(''),
  'retreat-lab-seeded-visit': labReset('&seed=demo&nogreet'),
  'retreat-senses-undo-after-add': (h) => sensesOrder(h, 'add'),
  'retreat-senses-undo-after-move': (h) => sensesOrder(h, 'move'),
  'retreat-senses-undo-after-tab-move': (h) => sensesOrder(h, 'tab'),
  'retreat-senses-undo-old-ties': (h) => sensesOrder(h, 'ties'),
};

async function sensesOrder(h, during) {
  const candle = 'A candle flame';
  const photos = 'Photos of a calm place';
  const clouds = 'Clouds moving';
  const old = during === 'ties' ? JSON.stringify({ kit: [
    { id: 'b', sense: 'see', text: clouds, place: 1, at: 2 },
    { id: 'a', sense: 'see', text: candle, place: 1, at: 2 },
    { id: 'p', sense: 'see', text: photos, place: 1, at: 1 },
    { id: 'sky', sense: 'see', text: 'Blue sky', place: 8, at: 3 },
  ] }) : undefined;
  const device = { isMobile: true, hasTouch: true };
  const { ctx, page, errors } = await h.open(seeded(h, old), '?mute&reduced', undefined, undefined, device);
  const ids = (tab) => tab.locator('.rt-kit-i').evaluateAll((rows) => rows.map((row) => row.dataset.item));
  try {
    await enter(h, page);
    await spot(page, 'senses');
    await pick(page, 'Senses kit: Hear');
    await button(page, 'Rain sounds').tap();
    await pick(page, 'Senses kit: See');
    if (old) {
      h.expect((await ids(page)).join() === 'p,a,b,sky', 'the old kit opened out of order');
    } else {
      const start = during === 'add' ? [candle] : [candle, photos, clouds];
      for (const text of start) await button(page, text).tap();
    }
    const mover = during === 'tab' ? await otherTab(h, ctx, errors) : page;
    if (mover !== page) {
      await enter(h, mover);
      await spot(mover, 'senses');
    }
    const before = (await stored(h, page)).kit;
    const removed = before.find((row) => row.text === candle);
    await holdToast(h, page, () => button(page, `Remove ${candle}`).tap());
    await button(mover, `Remove ${candle}`).waitFor({ state: 'hidden' });
    if (during === 'add') await button(page, photos).tap();
    else if (!old) {
      await button(mover, `Move ${clouds} up`).tap();
      await button(page, `Move ${photos} up`).waitFor();
    }
    const survivors = await ids(page);
    const expected = old ? [photos, clouds, 'Blue sky'] : during === 'add' ? [photos] : [clouds, photos];
    h.expect((await kit(page)).join() === expected.join(), 'the change during Undo did not reach the editor');
    const live = (await stored(h, page)).kit;
    await button(page, 'Undo').tap();
    await resume(page);
    const first = await ids(page);
    const saved = (await stored(h, page)).kit;
    const kept = first.filter((id) => id !== removed.id);
    h.expect(first.length === survivors.length + 1 && kept.join() === survivors.join(),
      'Undo changed the surviving items or their order');
    if (old) h.expect(first.join() === 'p,a,b,sky', 'Undo reordered the old positions');
    const originals = new Map([...live, ...before].map((row) => [row.id, row]));
    h.expect(originals.size === first.length + 1, 'the kit replaced an item');
    const texts = first.map((id) => originals.get(id).text);
    h.expect((await kit(page)).join() === texts.join(), 'Undo changed an item');
    await button(mover, `Remove ${candle}`).waitFor();
    h.expect((await ids(mover)).join() === first.join(), 'the tabs disagree after Undo');

    const again = during === 'add' ? photos : clouds;
    await holdToast(h, page, () => button(page, `Remove ${again}`).tap(), { installed: true });
    await button(mover, `Remove ${again}`).waitFor({ state: 'hidden' });
    h.expect((await ids(page)).join() === first.filter((id) => originals.get(id).text !== again).join(),
      'the second Remove changed the wrong rows');
    await button(page, 'Undo').tap();
    await resume(page);
    await button(mover, `Remove ${again}`).waitFor();
    h.expect((await ids(mover)).join() === first.join(), 'the second Undo changed the displayed order');
    const check = async () => {
      h.expect((await ids(page)).join() === first.join(), 'the editor order changed');
      const current = (await stored(h, page)).kit;
      h.expect(current.length === first.length + 1 && saved.length === current.length, 'the kit size changed');
      for (const item of originals.values()) {
        const was = saved.find((row) => row.id === item.id);
        const now = current.find((row) => row.id === item.id);
        h.expect(now?.text === item.text && now.sense === item.sense && now.place === was.place,
          'Undo changed the saved item or its place');
        if (item.text !== again) h.expect(now.at === was.at, 'Undo rewrote a survivor');
        if (item.sense === 'hear' || item.id === 'sky') {
          h.expect(now.place === item.place && now.at === item.at, 'Undo rewrote an unrelated item');
        }
      }
      const places = first.map((id) => current.find((row) => row.id === id).place);
      h.expect(places.every((place, i) => !i || place > places[i - 1]), 'restored places overlap or run backwards');
      await button(page, 'Go through my kit').tap();
      h.expect((await kit(page)).join() === texts.join(), 'the walk changed the order');
      await button(page, 'Next sense').tap();
      h.expect((await kit(page)).join() === 'Rain sounds', 'the walk changed another sense');
    };
    await check();
    await page.reload();
    await enter(h, page);
    await spot(page, 'senses');
    await check();
    ok(h, errors);
  } finally {
    await ctx.close();
  }
}
