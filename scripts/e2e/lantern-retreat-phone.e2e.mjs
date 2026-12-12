import { line } from './art-eraser-glow.e2e.mjs';
import { holdToast, resume, runFor } from './clock.mjs';
import { scaleText } from './safe-zone-reach.e2e.mjs';
import { captions, currentStop, entrance, readable, textFits } from './lantern-retreat-layout.mjs';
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

export async function aboveMessage(h, page, action, message) {
  const point = await button(page, action).evaluate(async (b, expected) => {
    const toast = document.querySelector('.dq-toast.is-on');
    const label = toast?.firstElementChild;
    if (label?.textContent !== expected) throw new Error(`expected ${expected}, got ${label?.textContent}`);
    const entrance = toast.getAnimations().findLast((a) => Number.isFinite(a.effect.getComputedTiming().endTime)
      && a.effect.getKeyframes().at(-1).opacity === '1');
    await entrance?.finished;
    const r = b.getBoundingClientRect();
    const t = toast.getBoundingClientRect();
    return {
      x: r.left + r.width / 2, y: r.top + r.height / 2,
      message: toast.matches('.is-on') && toast.firstElementChild === label && label.textContent,
      visible: toast.checkVisibility({ opacityProperty: true, visibilityProperty: true }),
      focused: b === document.activeElement,
      hit: b.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)),
      clear: r.top >= document.querySelector('.dq-top').getBoundingClientRect().bottom
        && r.bottom <= t.top && t.bottom <= innerHeight && t.left >= 0 && t.right <= innerWidth,
    };
  }, message);
  h.expect(point.message === message && point.visible, `${action} needs visible ${message}: ${JSON.stringify(point)}`);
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

  async 'retreat-music-step-travel'(h) {
    const { ctx, page, errors } = await h.open(seeded(h), '?mute&reduced', narrow, undefined, touch);
    const clipped = [];
    try {
      for (const size of [narrow, phone]) {
        await page.setViewportSize(size);
        for (const enlarged of [false, true]) {
          await page.reload();
          await enter(h, page);
          if (enlarged) await scaleText(page);
          await spot(page, 'music');
          await page.evaluate(() => document.fonts.ready);
          const cells = page.locator('.rt-cell');
          const labels = page.locator('.rt-grid-labels');
          const left = await labels.evaluate((e) => e.getBoundingClientRect().left);
          const label = page.locator('.rt-row-t').first();
          const font = await label.evaluate((e) => parseFloat(getComputedStyle(e).fontSize));
          h.expect(enlarged ? font >= 32 : font === 16, 'unexpected grid label size ' + font);
          for (const reverse of [false, true]) {
            const key = reverse ? 'Shift+Tab' : 'Tab';
            await (reverse ? cells.last() : cells.first()).tap();
            for (let i = 1; i < 64; i++) {
              await page.keyboard.press(key);
              const index = reverse ? 63 - i : i;
              const state = await page.evaluate(keyboardPosition);
              h.expect(state.index === index, `${key} expected cell ${index}, got ${state.index}`);
              if (!state.clear || !state.aligned || state.left !== left) {
                clipped.push({ width: size.width, font, key, ...state });
              }
              if (i === 4) {
                await page.keyboard.press('Space');
                const changed = await cells.nth(index).getAttribute(reverse ? 'data-pitch' : 'aria-pressed');
                h.expect(changed === (reverse ? '0' : 'true'), key + ' did not leave the step editable');
              }
            }
            await safeBar(h, page);
          }
          const played = await cells.evaluateAll((steps) => steps.flatMap((e, i) => {
            const value = e.ariaPressed ?? e.dataset.pitch;
            return value === 'false' || value === '-1' ? [] : [[i, value]];
          }));
          h.expect(JSON.stringify(played) === '[[0,"true"],[4,"true"],[59,"0"],[63,"0"]]',
            'unexpected beat or pitch ' + JSON.stringify(played));
        }
      }
      h.expect(!clipped.length, 'grid travel clipped ' + JSON.stringify(clipped));
      ok(h, errors);
    } finally {
      await ctx.close();
    }
  },

  async 'retreat-music-scroll-hit'(h) {
    const { ctx, page, errors } = await h.open(seeded(h), '?mute&reduced', narrow);
    try {
      await (await ctx.newCDPSession(page)).send('Page.setFontSizes', { fontSizes: { standard: 32 } });
      for (const size of [narrow, phone]) {
        await page.setViewportSize(size);
        await page.reload();
        await enter(h, page);
        await spot(page, 'music');
        await page.evaluate(() => document.fonts.ready);
        const grid = page.locator('.rt-grid-wrap');
        await grid.scrollIntoViewIfNeeded();
        const start = await grid.evaluate((e) => {
          const r = e.getBoundingClientRect();
          return { x: r.x + r.width / 2, y: r.y + r.height / 2, distance: e.scrollWidth, left: e.scrollLeft,
            font: getComputedStyle(document.documentElement).fontSize, touch: navigator.maxTouchPoints };
        });
        h.expect(start.font === '32px' && !start.touch && !start.left, 'grid setup ' + JSON.stringify(start));
        await page.mouse.move(start.x, start.y);
        const scroll = await grid.evaluateHandle((e) => {
          const sample = {};
          e.addEventListener('scroll', () => {
            const note = e.querySelector('.rt-note:last-child');
            const r = note.getBoundingClientRect();
            const x = r.left + r.width / 2;
            const hits = Array.from({ length: 12 }, (_, i) =>
              note.contains(document.elementFromPoint(x, r.bottom - i - 0.5)));
            sample.edge = { x, y: r.bottom - 2, hits, pitch: note.dataset.pitch,
              end: e.scrollLeft > 0 && e.scrollLeft + e.clientWidth >= e.scrollWidth - 1 };
          }, { once: true });
          return sample;
        });
        await page.mouse.wheel(start.distance, 0);
        await page.waitForFunction((sample) => !!sample.edge, scroll, { timeout: 3000 });
        const { edge } = await scroll.jsonValue();
        await page.mouse.click(edge.x, edge.y);
        const pitch = await page.locator('.rt-note').last().getAttribute('data-pitch');
        h.expect(edge.end && edge.hits.every(Boolean) && edge.pitch === '-1' && pitch === '0',
          'the lower edge of Notes 16 missed the click ' + JSON.stringify({ edge, pitch }));
        await safeBar(h, page);
      }
      ok(h, errors);
    } finally {
      await ctx.close();
    }
  },

  'retreat-senses-long-remove': undoVisit(narrow, (h, page) => smellUndo(h, page, 'long')),
  'retreat-senses-editor-key-undo': undoVisit(narrow, (h, page) => smellUndo(h, page, 'editor')),
  'retreat-senses-walk-key-undo': undoVisit(phone, (h, page) => smellUndo(h, page, 'walk')),

  'retreat-music-key-undo': undoVisit(narrow, async (h, page) => {
    const before = await twoLoops(h, page, 'Rosemary');
    await page.getByRole('textbox', { name: 'Name this loop' }).tap();
    await tabs(page, 4);
    await removeByKey(h, page, 'Remove Rosemary');
    const left = (await stored(h, page)).loops;
    h.expect(left.length === 1 && left[0].name === 'Fern', 'the wrong loop was removed');
    const row = `.rt-loop[data-item="${before.find((l) => l.name === 'Rosemary').id}"]`;
    await undoByKey(h, page, 2, row + ' .dq-btn--quiet', row + ' .rt-ic');
    const snapshot = (loops) => JSON.stringify(loops.map(({ id, name, tempo, beats, notes }) =>
      ({ id, name, tempo, beats, notes })).sort((a, b) => a.id.localeCompare(b.id)));
    h.expect(snapshot(before) === snapshot((await stored(h, page)).loops), 'Undo changed the loops');
    h.expect(await button(page, 'Save changes').isVisible()
      && await page.locator('.rt-note').nth(1).getAttribute('data-pitch') === '0', 'Undo lost the open loop');
  }),

  'retreat-path-key-undo': undoVisit(phone, async (h, page) => {
    await enter(h, page);
    await spot(page, 'path');
    await button(page, 'Start from a suggestion').tap();
    const before = await stored(h, page);
    h.expect(before.path.steps.length === 3, 'the suggestion did not appear');
    await tabs(page, 2);
    await removeByKey(h, page, 'Clear path');
    h.expect(!(await stored(h, page)).path.steps.length && !await page.locator('.rt-step').count(), 'path remained');
    await undoByKey(h, page, 2, '.rt-start', '.rt-adds summary');
    const after = await stored(h, page);
    const ids = await page.locator('.rt-step').evaluateAll((steps) => steps.map((s) => s.dataset.item));
    h.expect(JSON.stringify(before.path.steps) === JSON.stringify(after.path.steps)
      && before.path.steps.map((s) => s.id).join() === ids.join()
      && before.walk.step === after.walk.step, 'Undo changed the suggested path');
  }),

  'retreat-path-active-key-undo': undoVisit(narrow, (h, page) => activeUndo(h, page, 'keys')),
  'retreat-path-active-mixed-undo': undoVisit(narrow, (h, page) => activeUndo(h, page, 'mixed')),
  'retreat-path-active-touch-undo': undoVisit(narrow, (h, page) => activeUndo(h, page, 'touch')),
  'retreat-path-start-above-message': (h) => pathArrival(h, 'start'),
  'retreat-path-go-landscape': (h) => pathArrival(h, 'go'),
  'retreat-path-clear-outline': (h) => pathArrival(h, 'clear'),
  'retreat-path-clear-outline-centered': (h) => pathArrival(h, 'centered'),
};

async function pathArrival(h, mode) {
  const device = { ...touch, deviceScaleFactor: 1, reducedMotion: 'reduce' };
  const { ctx, page, errors } = await h.open(seeded(h), '?mute', phone, undefined, device);
  try {
    await enter(h, page);
    await spot(page, 'path');
    await button(page, 'Start from a suggestion').tap();
    if (mode === 'clear' || mode === 'centered') {
      await button(page, 'Start from Still Center').tap();
      const senses = button(page, 'Go to Senses kit');
      if (mode === 'centered') {
        await senses.evaluate((e) => e.scrollIntoView({ block: 'center', behavior: 'instant' }));
        const { x, y } = await center(h, senses);
        await page.touchscreen.tap(x, y);
      } else await senses.tap();
      await page.keyboard.press('Tab');
      await page.keyboard.press('Enter');
      await currentStop(h, page, 'Open');
      const before = await stored(h, page);
      h.expect(before.walk.step === 1 && await page.locator('.rt-walk-t').textContent() === 'Still Center',
        'Next step missed Still Center');
      await tabs(page, 14);
      const ring = await page.evaluate(keyboardPosition, '.rt-clear');
      h.expect(ring.matches && ring.clear, 'Clear path outline ' + JSON.stringify(ring));
      await removeByKey(h, page, 'Clear path');
      h.expect(!(await stored(h, page)).path.steps.length, 'Enter left the path intact');
      await undoByKey(h, page, 2, '.rt-walkcard .dq-btn--primary', '.rt-walkcard .dq-btn--quiet');
      const after = await stored(h, page);
      h.expect(after.walk.step === 1 && JSON.stringify(after.path.steps) === JSON.stringify(before.path.steps),
        'Undo lost the selected step or changed the path');
    } else {
      await suppliesArrival(h, page, mode);
    }
    ok(h, errors);
  } finally {
    await ctx.close();
  }
}

async function suppliesArrival(h, page, mode) {
  const title = 'Step Away for Supplies';
  if (mode === 'start') {
    await button(page, 'Start from Let it float').tap();
    await holdToast(h, page, () => button(page, 'Stop walking').tap());
  }
  const add = page.locator('.rt-adds summary');
  await add.tap();
  await page.locator('#rt-add-skill').selectOption('supplies');
  await button(page, 'Add a skill').tap();
  await add.tap();
  const start = button(page, 'Start from ' + title);
  if (mode === 'go') await start.tap();
  await page.setViewportSize(mode === 'start' ? narrow : { width: 568, height: 320 });
  await scaleText(page);
  if (mode === 'start') await start.tap();
  else {
    await button(page, 'Go to Senses kit').tap();
    h.expect(await page.locator('.rt-walk-t').textContent() === 'Senses kit', 'Go here missed the first step');
    await button(page, 'Go to ' + title).tap();
  }
  await currentStop(h, page, 'Open');
  const step = await page.locator('.rt-walkcard').evaluate((card) => {
    const name = card.querySelector('h2');
    const { left, right } = name.getBoundingClientRect();
    return {
      number: card.querySelector('p').textContent, title: name.textContent,
      font: parseFloat(getComputedStyle(name).fontSize),
      visible: left >= 0 && right <= innerWidth
        && name.checkVisibility({ opacityProperty: true, visibilityProperty: true }),
    };
  });
  h.expect(step.number === 'Step 4 of 4' && step.title === title && step.font >= 48 && step.visible,
    'fourth step at doubled text size ' + JSON.stringify(step));
  if (mode === 'start') {
    const point = await aboveMessage(h, page, 'Open', 'Stopped. Your path stays as it is.');
    h.expect(point.clear, 'the stop message covered Open');
  }
  const { x, y } = await center(h, button(page, 'Open'));
  await page.touchscreen.tap(x, y);
  if (mode === 'start') await resume(page);
  await page.locator('.dq-skill .dq-intro-name', { hasText: title }).waitFor();
  const saved = await stored(h, page);
  h.expect(saved.walk.step === 3 && saved.path.steps[3].ref === 'supplies', 'Open lost the chosen skill');
}

export function keyboardPosition(selector) {
  const e = document.activeElement;
  const r = e.getBoundingClientRect();
  const style = getComputedStyle(e);
  const ring = parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset);
  const x = r.left + r.width / 2;
  const y = r.top + r.height / 2;
  const grid = e.closest('.rt-grid-wrap')?.getBoundingClientRect();
  const message = document.querySelector('.dq-toast.is-on')?.getBoundingClientRect();
  const bar = document.querySelector('.dq-top').getBoundingClientRect().bottom;
  const name = e.closest('.rt-kit-i')?.querySelector('.rt-kit-t').getBoundingClientRect();
  const clear = e.matches(':focus-visible') && style.outlineStyle !== 'none' && ring > 0
    && (!name || (name.top >= bar && name.bottom <= innerHeight))
    && parseFloat(style.outlineWidth) > 0 && style.outlineColor !== 'rgba(0, 0, 0, 0)'
    && e.checkVisibility({ opacityProperty: true, visibilityProperty: true })
    && r.left - ring >= (grid?.left ?? 0) && r.right + ring <= (grid?.right ?? innerWidth)
    && r.top - ring >= Math.max(bar, grid?.top ?? 0)
    && r.bottom + ring <= Math.min(innerHeight, grid?.bottom ?? innerHeight, message?.top ?? innerHeight)
    && [[x, y], [r.left + 1, y], [r.right - 1, y], [x, r.top + 1], [x, r.bottom - 1]]
      .every(([u, v]) => e.contains(document.elementFromPoint(u, v)));
  if (selector) return { clear, matches: e.matches(selector), label: e.ariaLabel || e.textContent.slice(0, 40) };
  const index = [...document.querySelectorAll('.rt-cell')].indexOf(e);
  const label = document.querySelectorAll('.rt-row-t')[Math.floor(index / 16)]?.getBoundingClientRect();
  const root = document.querySelector('.dq');
  const aligned = label && label.right <= grid.left && label.top <= y && label.bottom >= y
    && !root.scrollLeft && root.scrollWidth === root.clientWidth && r.width === 44 && r.height === 44;
  return { clear, aligned, index, left: label?.left, x, y, ring };
}

function undoVisit(size, run) {
  return async (h) => {
    const { ctx, page, errors } = await h.open(seeded(h), '?mute&reduced', size, undefined, touch);
    try {
      await scaleText(page);
      await run(h, page);
      ok(h, errors);
    } finally {
      await ctx.close();
    }
  };
}

export async function tabs(page, count, key = 'Tab') {
  for (let i = 0; i < count; i++) await page.keyboard.press(key);
}

async function removeByKey(h, page, name) {
  const remove = button(page, name);
  h.expect(await remove.evaluate((e) => e === document.activeElement), 'keyboard missed ' + name);
  await page.keyboard.press('Enter');
  h.expect(await button(page, 'Undo').isVisible(), name + ' did not offer Undo');
}

async function undoByKey(h, page, count, target, next, checkRestored) {
  await tabs(page, count);
  const undo = button(page, 'Undo');
  h.expect(await undo.evaluate((e) => e.matches(':focus-visible')), 'Tab missed Undo');
  await center(h, undo);
  await page.keyboard.press('Enter');
  const restored = await page.evaluate(keyboardPosition, target);
  if (checkRestored) await checkRestored();
  await page.keyboard.press('Tab');
  const following = await page.evaluate(keyboardPosition, next);
  h.expect(!await undo.isVisible() && restored.matches && restored.clear && following.matches && following.clear,
    'keyboard after Undo ' + JSON.stringify({ target, restored, next, following }));
}

async function activeUndo(h, page, input) {
  await enter(h, page);
  await spot(page, 'path');
  await button(page, 'Start from a suggestion').tap();
  await button(page, 'Walk my path').tap();
  await button(page, 'Next step').tap();
  if (input === 'keys') {
    await page.keyboard.press('Tab');
    await page.keyboard.press('Enter');
  } else if (input === 'touch') await button(page, 'Next step').tap();
  const step = input === 'mixed' ? 2 : 3;
  const title = step === 2 ? 'Still Center' : 'Let it float';
  await currentStop(h, page, 'Open');
  const before = await stored(h, page);
  h.expect(before.walk.step === step - 1 && before.path.steps.length === 3, 'wrong step before Clear path');
  if (input === 'keys') {
    await tabs(page, 14);
    await removeByKey(h, page, 'Clear path');
  } else await button(page, 'Clear path').tap();
  h.expect(!(await stored(h, page)).path.steps.length && !await page.locator('.rt-step').count(), 'path remained');

  const checkStep = async () => {
    const state = await page.locator('.rt-walkcard').evaluate((card) => {
      const bar = document.querySelector('.dq-top').getBoundingClientRect().bottom;
      const parts = ['p', 'h2', 'button'].map((selector) => {
        const e = card.querySelector(selector);
        const { top, bottom, left, right } = e.getBoundingClientRect();
        const visible = top >= bar && bottom <= innerHeight && left >= 0 && right <= innerWidth
          && e.checkVisibility({ opacityProperty: true, visibilityProperty: true });
        return { text: e.textContent, top, bottom, visible };
      });
      return { bar, parts, focused: card.matches(':focus-within'), ring: !!card.querySelector(':focus-visible') };
    });
    const [number, name, open] = state.parts;
    h.expect(number.text === `Step ${step} of 3` && name.text === title && open.text === 'Open'
      && state.parts.every((p) => p.visible), 'restored step ' + JSON.stringify(state));
    if (input === 'touch') h.expect(!state.focused && !state.ring, 'touch Undo took keyboard focus');
    await center(h, button(page, 'Open'));
  };
  if (input === 'touch') {
    await button(page, 'Undo').tap();
  } else {
    await undoByKey(h, page, 2, '.rt-walkcard .dq-btn--primary', '.rt-walkcard .dq-btn--quiet', checkStep);
  }
  await checkStep();
  const after = await stored(h, page);
  h.expect(after.walk.step === before.walk.step
    && JSON.stringify(after.path.steps) === JSON.stringify(before.path.steps)
    && await page.locator('.rt-step.is-now').getAttribute('data-item') === before.path.steps[step - 1].id,
    'Undo changed the active path');
}

function watchCocoa() {
  const readings = [];
  const read = () => {
    const toast = document.querySelector('.dq-toast.is-on').getBoundingClientRect();
    const bar = document.querySelector('.dq-top').getBoundingClientRect().bottom;
    const row = document.querySelector('[aria-label="Move Cocoa up"]').closest('.rt-kit-i');
    const checks = [...row.querySelectorAll('button')].map((e, i) => {
      const r = e.getBoundingClientRect();
      const s = getComputedStyle(e);
      const ring = i ? 0 : parseFloat(s.outlineWidth) + parseFloat(s.outlineOffset);
      const active = i ? e.ariaLabel === 'Remove Cocoa' : e.matches(':focus-visible') && ring > 0;
      return active && e.checkVisibility({ opacityProperty: true, visibilityProperty: true })
        && r.top - ring >= bar && r.bottom + ring <= toast.top
        && r.left - ring >= 0 && r.right + ring <= innerWidth
        && e.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
    });
    readings.push({ checks, top: toast.top, row: row.getBoundingClientRect().bottom });
  };
  document.addEventListener('click', read, { once: true });
  return { readings, read };
}

async function smellUndo(h, page, visit) {
  await enter(h, page);
  const walk = visit === 'walk';
  const long = visit === 'long';
  const first = long ? ['Fresh coffee', candle] : ['Coffee', 'Linen'];
  const names = walk ? ['Pine', 'Honey']
    : [...first, 'Mint', 'Lemon', 'Roses', 'Pine', 'Honey', 'Cocoa', 'Tea', 'Rain'];
  const smell = page.getByRole('radio', { name: 'Smell' });
  if (long) await addSmells(page);
  else {
    await spot(page, 'senses');
    await smell.tap();
  }
  for (const name of names.slice(long ? 2 : 0)) {
    await page.locator('.rt-sense input').fill(name);
    await page.keyboard.press('Enter');
  }
  const items = page.locator('.rt-kit-t');
  const order = async () => (await stored(h, page)).kit.sort((a, b) => a.place - b.place).map((k) => k.id);
  const before = await order();
  const honey = before[names.indexOf('Honey')];
  const reopen = async () => {
    await page.locator('.rt-backto').tap();
    await focusOn(page, '[data-spot="senses"]');
    await spot(page, 'senses');
    await smell.tap();
  };
  if (long) {
    await reopen();
    await tabs(page, 13);
  } else await tabs(page, walk ? 1 : 7, 'Shift+Tab');
  h.expect((await items.allTextContents()).join() === names.join(), 'the smells were out of order');
  const watch = long && await page.evaluateHandle(watchCocoa);
  await removeByKey(h, page, 'Remove Honey');
  h.expect((await order()).join() === before.filter((id) => id !== honey).join(), 'wrong smell removed');
  if (watch) {
    const readings = await watch.evaluate(async ({ readings, read }) => {
      const toast = document.querySelector('.dq-toast.is-on');
      await Promise.all(toast.getAnimations().map((a) => a.finished));
      read();
      return readings;
    });
    h.expect(readings.length === 2 && readings.every((r) => r.checks.length === 2 && r.checks.every(Boolean)),
      'Cocoa behind Undo ' + JSON.stringify(readings));
  }
  if (walk) {
    await tabs(page, 6);
    await focusOn(page, '.rt-use');
    await page.keyboard.press('Enter');
    await undoByKey(h, page, 2, '.rt-walk-t', '.rt-walk button');
    h.expect(await page.locator('.rt-walk-t').textContent() === 'See', 'Undo moved to a different sense');
    await page.keyboard.press('Enter');
    for (let i = 0; i < 2; i++) await button(page, 'Next sense').tap();
    h.expect(await page.locator('.rt-walk-t').textContent() === 'Smell', 'Next skipped Smell');
  } else {
    const row = `.rt-kit-i[data-item="${honey}"] .rt-kit-tools`;
    await undoByKey(h, page, 12, row + ' button:first-child', row + ' button:last-child');
  }
  h.expect((await items.allTextContents()).join() === names.join(), 'Undo lost a smell');
  await reopen();
  h.expect((await items.allTextContents()).join() === names.join() && (await order()).join() === before.join(),
    'the restored kit changed on return');
}
