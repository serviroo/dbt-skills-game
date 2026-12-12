import { holdToast, resume } from './clock.mjs';
import { currentStop } from './lantern-retreat-layout.mjs';
import { aboveMessage, keyboardPosition, tabs } from './lantern-retreat-phone.e2e.mjs';
import { button, enter, ok, seeded, spot, stored } from './lantern-retreat.e2e.mjs';
import { scaleText } from './safe-zone-reach.e2e.mjs';

const supplies = 'Step Away for Supplies';
const stopped = 'Stopped. Your path stays as it is.';
const open = '.rt-walkcard .dq-btn--primary';

async function returnFrom(h, page, name) {
  await page.locator('.dq-skill .dq-intro-name', { hasText: name }).waitFor();
  await button(page, 'Leave this skill').tap();
  await enter(h, page);
  await spot(page, 'path');
  h.expect(await page.locator('.rt-pathpart h1').evaluate((e) => e === document.activeElement
    && e.closest('.dq').scrollTop === 0), 'My path did not open at its heading');
  h.expect(await page.locator('.rt-walk-t').textContent() === name, 'return lost ' + name);
  h.expect(await page.locator('.rt-step.is-now .rt-step-met').isVisible(), name + ' was not marked as met');
}

async function fourthStep(page) {
  const add = page.locator('.rt-adds summary');
  await add.tap();
  await page.locator('#rt-add-skill').selectOption('supplies');
  await button(page, 'Add a skill').tap();
  await add.tap();
  await button(page, 'Go to ' + supplies).tap();
}

async function ringAt(h, page, selector) {
  const ring = await page.evaluate(keyboardPosition, selector);
  h.expect(ring.matches && ring.clear, selector + ' outline ' + JSON.stringify(ring));
}

async function stopWalking(h, page, mode) {
  const touch = mode === 'touch';
  const before = await stored(h, page);
  const source = touch ? 2 : mode === 'wide' ? 3 : 0;
  h.expect(before.walk.step === source && before.path.steps.length === (touch ? 3 : 4), 'wrong stop position');
  const stop = button(page, 'Stop walking');
  if (!touch) {
    await tabs(page, 3);
    h.expect(await stop.evaluate((e) => e.matches(':focus-visible')), 'Tab missed Stop walking');
  }
  await holdToast(h, page, () => touch ? stop.tap() : page.keyboard.press('Enter'));
  const start = await aboveMessage(h, page, 'Walk my path', stopped);
  const idle = await stored(h, page);
  const same = (save) => JSON.stringify(save.path) === JSON.stringify(before.path);
  h.expect(idle.walk.step === -1 && same(idle), 'Stop changed the path or left it walking');
  if (touch) await page.touchscreen.tap(start.x, start.y);
  else {
    await ringAt(h, page, '.rt-start');
    await page.keyboard.press(mode === 'wide' ? 'Tab' : 'Enter');
  }
  const after = await stored(h, page);
  h.expect(start.clear && start.hit && start.focused && same(after),
    'restart ' + JSON.stringify({ start, step: after.walk.step, intact: same(after) }));
  if (mode === 'wide') {
    await ringAt(h, page, '.rt-adds summary');
    h.expect(after.walk.step === -1, 'Tab restarted the path');
  } else {
    h.expect(after.walk.step === 0 && await page.locator('.rt-walk-t').textContent() === 'Senses kit',
      'restart missed Senses kit');
    await currentStop(h, page, 'Open');
    const action = await aboveMessage(h, page, 'Open', stopped);
    h.expect(action.clear && action.hit, 'Stopped covered Open ' + JSON.stringify(action));
    if (!touch) await ringAt(h, page, open);
  }
  await resume(page);
}

async function visit(h, mode) {
  const wide = mode === 'wide' || mode === 'return';
  const device = { isMobile: true, hasTouch: true, deviceScaleFactor: 1, reducedMotion: 'reduce' };
  const { ctx, page, errors } = await h.open(seeded(h), '?mute', { width: 390, height: 844 }, undefined, device);
  try {
    await enter(h, page);
    await spot(page, 'path');
    await button(page, 'Start from a suggestion').tap();
    await button(page, 'Start from Still Center').tap();
    await button(page, 'Open').tap();
    await returnFrom(h, page, 'Still Center');
    if (mode !== 'touch') await fourthStep(page);
    if (mode === 'narrow') {
      await button(page, 'Open').tap();
      await returnFrom(h, page, supplies);
      await button(page, 'Next step').tap();
      await button(page, 'Stop walking').tap();
      h.expect(!await page.locator('.dq-toast.is-on').count(), 'the end card raised a notice');
    } else await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.setViewportSize(wide ? { width: 568, height: 320 } : { width: 320, height: 568 });
    await scaleText(page);
    if (wide) {
      await button(page, 'Go to Senses kit').tap();
      await tabs(page, 14);
      h.expect(await button(page, 'Go to ' + supplies).evaluate((e) => e.matches(':focus-visible')),
        'Tab missed the fourth step');
      await page.keyboard.press('Enter');
      await currentStop(h, page, 'Open');
      await page.keyboard.press('Enter');
      await returnFrom(h, page, supplies);
      await page.keyboard.press('Tab');
    } else if (mode === 'touch') await button(page, 'Go to Let it float').tap();
    else await button(page, 'Walk my path').tap();
    const size = await page.locator('.rt-walk-t').evaluate((e) => parseFloat(getComputedStyle(e).fontSize));
    h.expect(size >= 48 && await page.locator('.dq.is-still').count() === Number(mode === 'narrow'),
      'wrong text size or motion setting for ' + mode);
    if (mode === 'return') {
      await currentStop(h, page, 'Open');
      await ringAt(h, page, open);
      await page.keyboard.press('Enter');
      await page.locator('.dq-skill .dq-intro-name', { hasText: supplies }).waitFor();
    } else await stopWalking(h, page, mode);
    ok(h, errors);
  } finally {
    await ctx.close();
  }
}

export const scenarios = {
  'retreat-path-stop-touch': (h) => visit(h, 'touch'),
  'retreat-path-stop-keys': (h) => visit(h, 'narrow'),
  'retreat-path-stop-landscape': (h) => visit(h, 'wide'),
  'retreat-path-return-landscape': (h) => visit(h, 'return'),
};
