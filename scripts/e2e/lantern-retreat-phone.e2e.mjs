import { line } from './art-eraser-glow.e2e.mjs';
import { scaleText } from './safe-zone-reach.e2e.mjs';
import { captions, entrance, readable } from './lantern-retreat-layout.mjs';
import { button, enter, focusOn, ok, seeded, spot, stored } from './lantern-retreat.e2e.mjs';

const phone = { width: 390, height: 844 };
const touch = { isMobile: true, hasTouch: true };
const allies = ['Moss of the misty valley', 'RosemaryAndHoneysuckle'];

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
    for (const size of [phone, { width: 320, height: 568 }]) {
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

async function tapAboveMessage(h, page, action, message) {
  await page.mouse.move(phone.width / 2, phone.height / 2);
  await page.mouse.wheel(0, await page.locator('.dq').evaluate((e) => e.scrollHeight));
  await page.waitForFunction(() => {
    const e = document.querySelector('.dq');
    return e.scrollTop + e.clientHeight >= e.scrollHeight - 1;
  });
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
  await page.touchscreen.tap(point.x, point.y);
  h.expect(point.clear, `${action} and ${message} did not both fit: ${JSON.stringify(point)}`);
}

export const scenarios = {
  'retreat-keepsakes-browser-text': (h) => keepsakes(h, false),
  'retreat-keepsakes-mobile-text': (h) => keepsakes(h, true),

  async 'retreat-senses-walk-during-undo'(h) {
    const { ctx, page, errors } = await h.open(seeded(h), '?mute&reduced', phone, undefined, touch);
    try {
      await enter(h, page);
      await scaleText(page);
      await spot(page, 'senses');
      const smell = page.getByRole('radio', { name: 'Smell' });
      await smell.tap();
      const text = 'The candle marked RosemaryAndWildHoneysuckle';
      await button(page, 'Fresh coffee').tap();
      await page.getByRole('textbox', { name: 'A smell that feels safe' }).fill(text);
      await button(page, 'Add').tap();
      const remove = button(page, `Remove ${text}`);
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
      const names = ['Fresh coffee', text].join();
      const items = page.locator('.rt-kit-t');
      h.expect((await items.allTextContents()).join() === names, 'Undo lost a smell in the walk');
      await page.locator('.rt-backto').tap();
      await page.goBack();
      await focusOn(page, '.rt-sensespart h1');
      await smell.tap();
      h.expect((await items.allTextContents()).join() === names, 'the saved smells changed on Back');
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
