import { line } from './art-eraser-glow.e2e.mjs';
import { holdToast, resume, runFor } from './clock.mjs';
import { scaleText } from './safe-zone-reach.e2e.mjs';
import { captions, entrance, readable, textFits } from './lantern-retreat-layout.mjs';
import { button, enter, focusOn, ok, seeded, spot, stored } from './lantern-retreat.e2e.mjs';

const phone = { width: 390, height: 844 };
const narrow = { width: 320, height: 568 };
const touch = { isMobile: true, hasTouch: true };
const allies = ['Moss of the misty valley', 'RosemaryAndHoneysuckle'];
const candle = 'The candle marked RosemaryAndWildHoneysuckle';

async function drawAllies(h, page) {
  await h.reachHub(page);
  await page.locator('.dq-tile--art').click();
  for (const name of allies) {
    await page.locator('.dq-artentry--ally').click();
    await page.locator('.dq-ink-live').waitFor();
    await entrance(page, '.dq-draw');
    await page.locator('.dq-ink-stage:not([inert])').waitFor();
    await h.settled(page, '.dq-ink-live');
    await line(page, [0.2, 0.4], [0.8, name === allies[0] ? 0.6 : 0.2]);
    await button(page, 'Save').click();
    await page.locator('.dq-sheet input').fill(name);
    await button(page, 'Rise').click();
    await button(page, 'Keep drawing').click();
    await button(page, 'Lantern').click();
    await page.locator('.dq-artroom').waitFor();
  }
  await button(page, 'Lantern').click();
}

async function shelf(h, page) {
  const panel = page.locator('.rt-shelf');
  await panel.getByRole('heading', { name: 'Keepsakes', exact: true }).waitFor();
  const sub = 'What you have earned and who keeps you company. Nothing here can be lost.';
  h.expect(await panel.locator('.dq-pagesub').textContent() === sub, 'the Keepsakes description changed');
  await captions(h, page, '.rt-ally', allies.length);
  const bounds = await panel.evaluate((shelf) => {
    const root = shelf.closest('.dq');
    const column = shelf.getBoundingClientRect();
    const font = parseFloat(getComputedStyle(shelf.querySelector('.rt-ally-n')).fontSize);
    const nodes = 'h1, h2, .dq-pagesub, .rt-company, .rt-shelf-p, .rt-allies, .rt-ally, img, .rt-ally-n';
    const cut = [...shelf.querySelectorAll(nodes)].filter((e) => {
      const r = e.getBoundingClientRect();
      return !e.checkVisibility({ opacityProperty: true, visibilityProperty: true })
        || r.left < column.left - 1 || r.right > column.right + 1 || e.scrollWidth > e.clientWidth + 1;
    }).map((e) => e.className);
    return { cut, font, width: root.clientWidth, content: root.scrollWidth, left: root.scrollLeft };
  });
  h.expect(bounds.font >= 32, `the drawing names were only ${bounds.font}px`);
  h.expect(!bounds.cut.length && bounds.content === bounds.width && !bounds.left, JSON.stringify(bounds));
  await readable(h, page, '.rt-shelf :is(h1, h2, .dq-pagesub, .rt-ally-n)');
  for (const name of allies) {
    const image = page.getByRole('img', { name, exact: true });
    const label = panel.locator('.rt-ally', { has: image }).locator('.rt-ally-n');
    await label.scrollIntoViewIfNeeded();
    h.expect(await label.textContent() === name, `the label for ${name} changed`);
    const visible = await label.evaluate((e) => {
      const r = e.getBoundingClientRect();
      return r.top >= document.querySelector('.dq-top').getBoundingClientRect().bottom && r.bottom <= innerHeight
        && r.left >= 0 && r.right <= innerWidth;
    });
    h.expect(visible, `${name} is cut off`);
  }
}

async function keepsakes(h, mobile) {
  const { ctx, page, errors } = await h.open(seeded(h), '?mute&reduced', phone, undefined, mobile ? touch : {});
  try {
    await drawAllies(h, page);
    await h.reachHub(page);
    if (!mobile) await (await ctx.newCDPSession(page)).send('Page.setFontSizes', { fontSizes: { standard: 32 } });
    for (const size of [phone, narrow]) {
      await page.setViewportSize(size);
      await page.reload();
      await enter(h, page);
      if (mobile) await scaleText(page);
      await spot(page, 'shelf');
      await shelf(h, page);
      await page.goBack();
      await focusOn(page, '[data-spot="shelf"]');
      await page.goForward();
      await focusOn(page, '.rt-shelf h1');
      await shelf(h, page);
    }
    ok(h, errors);
  } finally {
    await ctx.close();
  }
}

async function scrollEnd(page) {
  const { width, height } = page.viewportSize();
  await page.mouse.move(width / 2, height / 2);
  await page.mouse.wheel(0, await page.locator('.dq').evaluate((e) => e.scrollHeight));
  await page.waitForFunction(() => {
    const e = document.querySelector('.dq');
    return e.scrollTop + e.clientHeight >= e.scrollHeight - 1;
  });
}

async function aboveMessage(h, page, action, message) {
  const point = await button(page, action).evaluate((b) => {
    const r = b.getBoundingClientRect();
    const toast = document.querySelector('.dq-toast.is-on');
    const t = toast?.getBoundingClientRect();
    const visible = toast?.checkVisibility({ opacityProperty: true, visibilityProperty: true });
    return {
      x: r.left + r.width / 2, y: r.top + r.height / 2, message: toast?.firstElementChild.textContent,
      clear: visible && r.top >= document.querySelector('.dq-top').getBoundingClientRect().bottom
        && r.bottom <= t.top && t.bottom <= innerHeight && t.left >= 0 && t.right <= innerWidth,
    };
  });
  h.expect(point.message === message, `expected ${message} while tapping ${action}: ${JSON.stringify(point)}`);
  return point;
}

async function tapAboveMessage(h, page, action, message) {
  await scrollEnd(page);
  const point = await aboveMessage(h, page, action, message);
  await page.touchscreen.tap(point.x, point.y);
  h.expect(point.clear, `${action} and ${message} did not both fit: ${JSON.stringify(point)}`);
}

async function addSmells(page) {
  await spot(page, 'senses');
  const smell = page.getByRole('radio', { name: 'Smell' });
  await smell.tap();
  await button(page, 'Fresh coffee').tap();
  await page.getByRole('textbox', { name: 'A smell that feels safe' }).fill(candle);
  await button(page, 'Add').tap();
  return smell;
}

async function sevenSteps(h, page) {
  await spot(page, 'path');
  await button(page, 'Start from a suggestion').tap();
  const add = page.locator('.rt-adds summary');
  await add.tap();
  await page.locator('#rt-add-spot').selectOption('pool');
  await button(page, 'Add a quiet thing').tap();
  await button(page, 'Move Tide pool earlier').tap();
  await page.locator('#rt-add-skill').selectOption('interpersonal-myths');
  for (let i = 0; i < 2; i++) await button(page, 'Add a skill').tap();
  await button(page, 'Add a quiet thing').tap();
  await add.tap();
  const steps = (await stored(h, page)).path.steps;
  const labels = page.locator('.rt-step-t');
  const before = await labels.allTextContents();
  h.expect(before.length === 7, 'the seven steps did not appear');
  await button(page, 'Walk my path').tap();
  return { steps, labels, before };
}

const dismissed = (page) => page.waitForFunction(() => !document.querySelector('.dq-toast.is-on')
  && getComputedStyle(document.querySelector('.dq')).scrollPaddingBottom === '0px');

async function tapThroughDismissal(h, page, action, message, tabs, duration) {
  await scrollEnd(page);
  for (let i = 0; i < tabs; i++) await page.keyboard.press('Tab');
  await scrollEnd(page);
  const target = button(page, action);
  const { x, y, clear } = await aboveMessage(h, page, action, message);
  h.expect(clear && await target.evaluate((b) => document.activeElement === b), action + ' was covered or unfocused');
  const events = await target.evaluateHandle((b) => {
    const hits = [];
    for (const name of ['touchstart', 'touchend', 'click']) {
      document.addEventListener(name, (event) => {
        hits.push([name, event.isTrusted, b.contains(event.target), !!document.querySelector('.dq-toast.is-on')]);
      }, { once: true, capture: true });
    }
    return hits;
  });
  const cdp = await page.context().newCDPSession(page);
  const fade = 240;
  await runFor(page, duration - 1000 - 1);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  await runFor(page, fade + 1);
  await dismissed(page);
  const stable = await target.evaluate((b, { x, y }) => {
    const r = b.getBoundingClientRect();
    return b.contains(document.elementFromPoint(x, y)) && r.left + r.width / 2 === x && r.top + r.height / 2 === y;
  }, { x, y });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await resume(page);
  await page.waitForFunction((hits) => hits.length === 3, events);
  const hits = await events.jsonValue();
  const expected = [['touchstart', true, true, true], ['touchend', true, true, false], ['click', true, true, false]];
  h.expect(stable && JSON.stringify(hits) === JSON.stringify(expected), action + ' moved: ' + JSON.stringify(hits));
}

async function center(h, control) {
  const point = await control.evaluate((b) => {
    const r = b.getBoundingClientRect();
    const x = r.left + r.width / 2;
    const y = r.top + r.height / 2;
    const grid = b.closest('.rt-grid-wrap')?.getBoundingClientRect();
    const visible = r.width >= 44 && r.height >= 44
      && r.left >= (grid?.left ?? 0) && r.right <= (grid?.right ?? innerWidth)
      && r.top >= 0 && r.bottom <= innerHeight && b.contains(document.elementFromPoint(x, y));
    return { x, y, visible };
  });
  h.expect(point.visible, control + ' is not reachable at ' + JSON.stringify(point));
  return point;
}

async function safeBar(h, page) {
  const bar = page.locator('.dq-top .dq-safe');
  const point = await center(h, bar);
  h.expect(await page.locator('.dq').evaluate((e) => !e.scrollLeft && e.scrollWidth === e.clientWidth),
    'the page scrolled sideways');
  return point;
}

async function twoLoops(h, page, name) {
  await enter(h, page);
  await spot(page, 'music');
  const field = page.getByRole('textbox', { name: 'Name this loop' });
  for (const [i, title] of ['Fern', name].entries()) {
    if (i) await button(page, 'New loop').tap();
    await page.locator('.rt-note').nth(i).tap();
    await field.fill(title);
    await button(page, 'Keep loop').tap();
  }
  const loops = (await stored(h, page)).loops;
  h.expect(loops.length === 2 && loops.find((l) => l.name === 'Fern')?.notes[0] === 0
    && loops.find((l) => l.name === name)?.notes[1] === 0, 'the two loops were not kept');
  return loops;
}

async function focusRemove(h, page, name) {
  await page.getByRole('textbox', { name: 'Name this loop' }).tap();
  for (let i = 0; i < 3; i++) await page.keyboard.press('Tab');
  const open = button(page, 'Open ' + name);
  h.expect(await open.evaluate((b) => b === document.activeElement), 'Tab missed the loop');
  await page.keyboard.press('Tab');
  const remove = button(page, 'Remove ' + name);
  h.expect(await remove.evaluate((b) => b === document.activeElement), 'Tab missed Remove');
  await safeBar(h, page);
  await scrollEnd(page);
  await center(h, open);
  return center(h, remove);
}

async function survivor(h, page) {
  const open = button(page, 'Open Fern');
  h.expect(await open.evaluate((b) => b === document.activeElement), 'removing a loop lost focus');
  await page.locator('.dq-toast.is-on').evaluate(async (e) => {
    await Promise.all(e.getAnimations().map((a) => a.finished));
  });
  const point = await aboveMessage(h, page, 'Open Fern', 'Loop removed.');
  h.expect(point.clear, 'the message covered the focused loop');
  await center(h, button(page, 'Remove Fern'));
  await center(h, button(page, 'Undo'));
  await safeBar(h, page);
  return center(h, open);
}

export const scenarios = {
  async 'retreat-music-enlarged-grid'(h) {
    const { ctx, page, errors } = await h.open(seeded(h), '?mute&reduced', narrow, undefined, touch);
    try {
      await enter(h, page);
      await scaleText(page);
      await spot(page, 'music');
      for (const size of [narrow, phone]) {
        await page.setViewportSize(size);
        await page.evaluate(() => document.fonts.ready);
        const rows = await page.locator('.rt-row-t').evaluateAll((labels) => labels.map((label, i) => {
          const range = document.createRange();
          range.selectNodeContents(label);
          const text = range.getBoundingClientRect();
          const steps = document.querySelectorAll('.rt-row')[i].querySelectorAll('.rt-cell');
          const first = steps[0].getBoundingClientRect();
          const targets = [...steps].every((cell) => cell.offsetWidth >= 44 && cell.offsetHeight >= 44);
          return { label: label.textContent, font: parseFloat(getComputedStyle(label).fontSize), x: first.left,
            fits: text.width > 0 && text.left >= 0 && text.right < first.left
              && text.top < first.bottom && text.bottom > first.top && steps.length === 16 && targets };
        }));
        h.expect(rows.map((r) => r.label).join() === 'Low drum,Tap,Shaker,Notes'
          && rows.every((r) => r.font >= 32 && r.fits && r.x === rows[0].x), JSON.stringify(rows));
        const shaker = page.locator('.rt-row--shaker .rt-cell');
        await shaker.first().tap();
        h.expect(await shaker.first().getAttribute('aria-pressed') === String(size === narrow),
          'the first beat did not toggle');
        for (let i = 1; i < 16; i++) await page.keyboard.press('Tab');
        await focusOn(page, '.rt-row--shaker .rt-cell:last-child');
        await center(h, shaker.last());
        await safeBar(h, page);
        await page.keyboard.press('Tab');
        await focusOn(page, '.rt-note:first-of-type');
        await center(h, page.locator('.rt-note').first());
        await page.keyboard.press('Space');
        const pitch = await page.locator('.rt-note').first().getAttribute('data-pitch');
        h.expect(pitch === (size === narrow ? '0' : '1'), 'the first note was not editable');
        await safeBar(h, page);
      }
      ok(h, errors);
    } finally {
      await ctx.close();
    }
  },

  async 'retreat-music-phone-loops'(h) {
    const { ctx, page, errors } = await h.open(seeded(h), '?mute&reduced', narrow, undefined, touch);
    const name = 'RosemaryAndHoneysuckleByTheRiver';
    const open = button(page, 'Open ' + name);
    const labels = '.rt-loop .dq-btn--quiet .dq-btn-t';
    try {
      const original = await twoLoops(h, page, name);
      for (const size of [narrow, phone]) {
        await page.setViewportSize(size);
        for (const large of [false, true]) {
          await page.reload();
          await enter(h, page);
          if (large) await scaleText(page);
          await spot(page, 'music');
          const { x, y } = await focusRemove(h, page, name);
          const caption = open.locator('.dq-btn-t');
          h.expect(await caption.textContent() === name, 'the loop name changed');
          const font = await caption.evaluate((e) => parseFloat(getComputedStyle(e).fontSize));
          h.expect(font >= (large ? 28 : 14), 'the name was shrunk');
          await textFits(h, page, labels, 2);
          await readable(h, page, labels);
          await page.touchscreen.tap(x, y);
          await survivor(h, page);
          h.expect((await stored(h, page)).loops.length === 1 && !await open.count(), 'Remove kept the loop');
          await button(page, 'Undo').tap();
          await safeBar(h, page);
          await textFits(h, page, labels, 2);
          await open.tap();
          await focusOn(page, '.rt-row--low .rt-cell:first-of-type');
          await safeBar(h, page);
          const notes = await page.locator('.rt-note').evaluateAll((cells) => cells.map((c) => +c.dataset.pitch));
          h.expect(notes[0] === -1 && notes[1] === 0
            && await page.getByRole('textbox', { name: 'Name this loop' }).inputValue() === name,
            'Open did not load the restored tune');
        }
      }
      await page.reload();
      await enter(h, page);
      await scaleText(page);
      await spot(page, 'music');
      const saved = (await stored(h, page)).loops;
      h.expect(saved.length === 2 && original.every(({ id, name, tempo, beats, notes }) => saved.some((l) =>
        l.id === id && l.name === name && l.tempo === tempo && l.beats.join() === beats.join()
        && l.notes.join() === notes.join())), 'the restored loops changed on return');
      await focusRemove(h, page, name);
      const safe = await safeBar(h, page);
      await page.touchscreen.tap(safe.x, safe.y);
      await page.locator('.dq[data-screen="safe"]').waitFor();
      ok(h, errors);
    } finally {
      await ctx.close();
    }
  },

  async 'retreat-music-remove-focus'(h) {
    const { ctx, page, errors } = await h.open(seeded(h), '?mute&reduced', narrow, undefined, touch);
    try {
      await twoLoops(h, page, 'Tide');
      await page.reload();
      await enter(h, page);
      await scaleText(page);
      await spot(page, 'music');
      await focusRemove(h, page, 'Tide');
      const rest = await center(h, button(page, 'Open Fern'));
      await holdToast(h, page, () => page.keyboard.press('Enter'));
      await survivor(h, page);
      await page.keyboard.press('Tab');
      await focusOn(page, '.rt-loop .rt-ic');
      await page.keyboard.press('Tab');
      await focusOn(page, '.dq-toast-btn');
      await page.keyboard.press('Enter');
      await resume(page);
      await button(page, 'Open Tide').waitFor();
      await focusRemove(h, page, 'Tide');
      await holdToast(h, page, () => page.keyboard.press('Enter'), { installed: true });
      const before = await survivor(h, page);
      await runFor(page, 5240);
      await resume(page);
      await dismissed(page);
      await focusOn(page, '.rt-loop .dq-btn--quiet');
      const after = await center(h, button(page, 'Open Fern'));
      h.expect(before.x === after.x && before.y === after.y, 'the focused loop moved when Undo ended');
      await page.keyboard.press('Enter');
      await focusOn(page, '.rt-row--low .rt-cell:first-of-type');
      h.expect(await page.locator('.rt-note').first().getAttribute('data-pitch') === '0'
        && (await stored(h, page)).loops.length === 1, 'the surviving loop changed');
      await scrollEnd(page);
      const back = await center(h, button(page, 'Open Fern'));
      h.expect(Math.abs(back.y - rest.y) < 1, 'the empty message space remained after scrolling away');
      ok(h, errors);
    } finally {
      await ctx.close();
    }
  },

  async 'retreat-gallery-late-first-save'(h) {
    const { ctx, page, errors } = await h.open(seeded(h), '?mute&reduced', phone);
    try {
      await enter(h, page);
      await spot(page, 'gallery');
      await button(page, 'Draw this').click();
      await page.locator('.dq-ink-live').waitFor();
      await entrance(page, '.dq-draw');
      await page.locator('.dq-ink-stage:not([inert])').waitFor();
      await h.settled(page, '.dq-ink-live');
      await line(page, [0.2, 0.5], [0.7, 0.3]);
      const held = await page.evaluateHandle(() => {
        const canvas = HTMLCanvasElement.prototype;
        const native = canvas.toBlob;
        const jpeg = {};
        canvas.toBlob = function (callback, type, quality) {
          if (type !== 'image/jpeg') return native.call(this, callback, type, quality);
          canvas.toBlob = native;
          native.call(this, (blob) => {
            if (!blob?.size || blob.type !== type) throw new Error('The drawing thumbnail was empty');
            jpeg.release = () => callback(blob);
          }, type, quality);
        };
        return jpeg;
      });
      await button(page, 'Save').click();
      await page.waitForFunction((jpeg) => !!jpeg.release, held);
      await button(page, 'Lantern').click();
      await page.locator('.rt-art .dq-small', { hasText: 'No drawings yet' }).waitFor();
      const gallery = await page.locator('.rt-gallery').elementHandle();
      await held.evaluate((jpeg) => jpeg.release());
      const hang = button(page, 'Hang Untitled drawing');
      await hang.waitFor();
      h.expect(await hang.isEnabled() && await gallery.evaluate((e) => e === document.querySelector('.rt-gallery')),
        'Gallery did not update in place');
      const card = page.locator('.rt-art .rt-artcard', { has: hang });
      const id = (await card.getAttribute('data-item')).slice(1);
      const source = await card.locator('img[src]').evaluate(async (img) => {
        await img.decode();
        return img.src;
      });
      await hang.click();
      const wall = page.locator(`.rt-wall [data-item="w${id}"] img[src]`);
      await wall.waitFor();
      h.expect(await wall.evaluate(async (img) => { await img.decode(); return img.src; }) === source
        && (await stored(h, page)).hung.ids.join() === id, 'Hang put a different drawing on the wall');
      ok(h, errors);
    } finally {
      await ctx.close();
    }
  },

  async 'retreat-clear-path-through-dismissal'(h) {
    const { ctx, page, errors } = await h.open(seeded(h), '?mute&reduced', phone, undefined, touch);
    try {
      await enter(h, page);
      await scaleText(page);
      const { labels } = await sevenSteps(h, page);
      await holdToast(h, page, () => button(page, 'Stop walking').tap());
      await tapThroughDismissal(h, page, 'Clear path', 'Stopped. Your path stays as it is.', 2, 5000);
      h.expect(!await labels.count() && await button(page, 'Undo').isVisible(), 'the tap did not clear the path');
      await page.goBack();
      await focusOn(page, '[data-spot="path"]');
      await page.goForward();
      await focusOn(page, '.rt-pathpart h1');
      const after = await stored(h, page);
      h.expect(!after.path.steps.length && after.walk.step === -1 && !await labels.count(),
        'the path came back or started walking');
      ok(h, errors);
    } finally {
      await ctx.close();
    }
  },

  async 'retreat-senses-through-dismissal'(h) {
    const { ctx, page, errors } = await h.open(seeded(h), '?mute&reduced', narrow, undefined, touch);
    try {
      await enter(h, page);
      await scaleText(page);
      const smell = await addSmells(page);
      await button(page, 'Lavender').tap();
      await holdToast(h, page, () => button(page, 'Remove Lavender').tap());
      await tapThroughDismissal(h, page, 'Go through my kit', 'Removed.', 7, 6000);
      h.expect(await page.locator('.rt-walk-t', { hasText: 'See' }).isVisible(), 'the tap did not open the walk');
      await page.goBack();
      await focusOn(page, '[data-spot="senses"]');
      await page.goForward();
      await focusOn(page, '.rt-sensespart h1');
      await smell.tap();
      const items = await page.locator('.rt-kit-t').allTextContents();
      const kit = (await stored(h, page)).kit;
      h.expect(items.join() === ['Fresh coffee', candle].join()
        && kit.length === 2 && items.every((text) => kit.some((k) => k.text === text)), 'the saved smells changed');
      ok(h, errors);
    } finally {
      await ctx.close();
    }
  },

  'retreat-keepsakes-browser-text': (h) => keepsakes(h, false),
  'retreat-keepsakes-mobile-text': (h) => keepsakes(h, true),

  async 'retreat-senses-walk-during-undo'(h) {
    const { ctx, page, errors } = await h.open(seeded(h), '?mute&reduced', phone, undefined, touch);
    try {
      await enter(h, page);
      await scaleText(page);
      const smell = await addSmells(page);
      const remove = button(page, `Remove ${candle}`);
      const undo = button(page, 'Undo');
      await remove.tap();
      await undo.tap();
      await remove.tap();
      await tapAboveMessage(h, page, 'Go through my kit', 'Removed.');
      h.expect(await page.locator('.rt-walk-t', { hasText: 'See' }).isVisible() && await undo.isVisible(),
        'the center tap did not start the walk while Undo was available');
      await page.keyboard.press('Tab');
      await focusOn(page, '.rt-walk button');
      await page.keyboard.press('Tab');
      await focusOn(page, '.dq-toast-btn');
      await page.keyboard.press('Enter');
      for (let i = 0; i < 3; i++) await button(page, 'Next sense').tap();
      const names = ['Fresh coffee', candle].join();
      const items = page.locator('.rt-kit-t');
      h.expect((await items.allTextContents()).join() === names, 'Undo lost a smell in the walk');
      await page.locator('.rt-backto').tap();
      await focusOn(page, '[data-spot="senses"]');
      await page.waitForFunction(() => history.state?.place === 'room');
      await page.goForward();
      await focusOn(page, '.rt-sensespart h1');
      await smell.tap();
      h.expect((await items.allTextContents()).join() === names, 'the saved smells changed on return');
      await remove.waitFor();
      ok(h, errors);
    } finally {
      await ctx.close();
    }
  },

  async 'retreat-clear-path-after-stop'(h) {
    const { ctx, page, errors } = await h.open(seeded(h), '?mute&reduced', phone, undefined, touch);
    try {
      await enter(h, page);
      const { steps, labels, before } = await sevenSteps(h, page);
      await button(page, 'Stop walking').tap();
      await tapAboveMessage(h, page, 'Clear path', 'Stopped. Your path stays as it is.');
      h.expect(!await labels.count(), 'Clear path did not clear the steps');
      await button(page, 'Undo').tap();
      const after = await stored(h, page);
      h.expect(after.walk.step === -1 && JSON.stringify(after.path.steps) === JSON.stringify(steps),
        'Undo changed the path or restarted the walk');
      await page.goBack();
      await focusOn(page, '[data-spot="path"]');
      await page.goForward();
      await focusOn(page, '.rt-pathpart h1');
      h.expect((await labels.allTextContents()).join() === before.join(), 'the path labels changed on return');
      ok(h, errors);
    } finally {
      await ctx.close();
    }
  },
};
