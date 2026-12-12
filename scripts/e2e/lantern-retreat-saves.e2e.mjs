import { inkAt, line, pick } from './art-eraser-glow.e2e.mjs';
import { holdToast, resume, setFixedTime } from './clock.mjs';
import { route } from './first-actions.e2e.mjs';
import { button, enter, ok, otherTab, seeded, spot, stored } from './lantern-retreat.e2e.mjs';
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

async function staleRemove(h, page, label, change, check) {
  await page.evaluate((key) => {
    const held = [];
    const hold = (event) => {
      if (event.key !== key) return;
      event.stopImmediatePropagation();
      held.push(event);
    };
    window.addEventListener('storage', hold, true);
    window.pendingChanges = held;
    window.releaseChanges = () => {
      window.removeEventListener('storage', hold, true);
      for (const event of held) window.dispatchEvent(new StorageEvent('storage', event));
    };
  }, retreatKey);
  await change();
  await page.waitForFunction(() => window.pendingChanges.length > 0);
  const before = await h.ls(page, retreatKey);
  await button(page, `Remove ${label}`).click();
  h.expect(await h.ls(page, retreatKey) === before, 'the older Remove changed the latest save');
  h.expect(await page.locator('.dq-toast.is-on').textContent() === 'The list changed. Nothing was removed.'
    && !await button(page, 'Undo').count(), 'the older Remove claimed success or offered Undo');
  await check();
  await page.evaluate(() => window.releaseChanges());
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
    const { ctx, page, errors } = await h.open(seeded(h));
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
      const tide = async () => {
        const loops = (await stored(h, page)).loops;
        const [l] = loops;
        h.expect(loops.length === 1 && l.id === moon.id && l.at > moon.at && l.name === 'Tide'
          && l.beats[0] === '0110000000000000' && l.notes[1] === 0, 'the saved edit was lost');
        h.expect(await button(page, 'Open Tide').isVisible(), 'the renamed loop did not appear');
      };
      await staleRemove(h, page, 'Moon', () => button(other, 'Save changes').click(), async () => {
        await tide();
        h.expect(await loopName(page).inputValue() === 'Still writing' && await button(page, 'Save changes').isVisible()
          && await drum(page, 4).getAttribute('aria-pressed') === 'true', 'the unsaved edit was lost or detached');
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
      await staleRemove(h, page, 'Wave', () => button(other, 'Remove Wave').click(), async () => {
        h.expect(!(await stored(h, page)).loops.length && !await button(page, 'Open Wave').count(),
          'a removed loop came back');
      });
      ok(h, errors);
    } finally {
      await ctx.close();
    }
  },

  async 'retreat-senses-stale-remove'(h) {
    const { ctx, page, errors } = await h.open(seeded(h));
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
      const moved = async () => {
        const rows = (await stored(h, page)).kit;
        h.expect(rows.length === 2 && rows.find((k) => k.text === photos)?.place === 1
          && rows.find((k) => k.text === candle)?.place === 2, 'the saved order changed');
        h.expect((await kit(page)).join() === [photos, candle].join(), 'the reordered rows did not appear');
        h.expect(await entry(page).inputValue() === 'Still writing', 'the entry in progress was lost');
      };
      await staleRemove(h, page, photos, () => button(other, `Move ${photos} up`).click(), moved);
      await removeAndUndo(h, page, other, photos);
      await moved();
      await staleRemove(h, page, photos, () => button(other, `Remove ${photos}`).click(), async () => {
        h.expect((await kit(page)).join() === candle && (await stored(h, page)).kit.length === 1,
          'a removed kit item came back');
      });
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
