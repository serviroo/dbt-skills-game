import { isDeepStrictEqual } from 'node:util';
import { holdArt, releaseArt } from './lantern-retreat-crystal.e2e.mjs';
import { button, drawing, enter, ok, savedFile, seeded, spot, stored } from './lantern-retreat.e2e.mjs';
import { crystal, restore, settings } from './newer-save-safety.e2e.mjs';
import { onDisk } from './storage-never-answers.e2e.mjs';

const art = Array.from({ length: 20 }, (_, i) => {
  const y = 100 + 70 * i;
  return {
    ...drawing('sky' + i, i + 1), t: i + 1, rev: 'line' + i, name: 'Sky ' + i, n: 1,
    strokes: [{ i: 1, w: 40, p: [200, y, 1000, y] }],
  };
});
const pick = (page, name, file) => page.locator('input[type=file]').setInputFiles({
  name, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(file)),
});

async function gallery(h, page) {
  await page.reload();
  await enter(h, page);
  await spot(page, 'gallery');
  const images = page.locator('.rt-art img[src], .rt-wall img[src]');
  await h.poll(page, () => images.count(), (n) => n === art.length + 1, 'missing saved thumbnails');
  const match = await images.evaluateAll(async (imgs, rows) => {
    const c = document.createElement('canvas');
    c.width = 480;
    c.height = 640;
    const g = c.getContext('2d');
    const expected = new Map(rows.map((row) => ['a' + row.id, row]));
    expected.set('wsky3', rows[3]);
    for (const [item, row] of expected) {
      const img = imgs.find((x) => x.closest('li').dataset.item === item);
      if (!img || img.alt !== row.name) return false;
      await img.decode();
      if (img.naturalWidth !== c.width || img.naturalHeight !== c.height) return false;
      g.drawImage(img, 0, 0);
      const y = row.strokes[0].p[1] * 0.4;
      if (g.getImageData(240, y, 1, 1).data[2] < 200 || g.getImageData(10, y, 1, 1).data[2] > 100) return false;
    }
    return true;
  }, art);
  h.expect(match, 'a cold Gallery thumbnail had the wrong label, size or ink');
}

async function collection(h, action) {
  const { page, ctx, errors } = await h.open(seeded(h), '?mute&reduced');
  try {
    await settings(h, page);
    const hung = { ids: ['sky3'], at: 42 };
    await pick(page, 'sky.json', savedFile(h, { art, retreat: { hung } }));
    const confirm = button(page, 'Restore this Save Crystal');
    await confirm.waitFor();
    const status = await page.locator('.dq-settings .dq-hint[aria-live]').elementHandle();
    await holdArt(h, page, art[10], 'put');
    await page.evaluate(() => {
      const idle = window.requestIdleCallback;
      const pending = [];
      window.requestIdleCallback = (...args) => pending.push(args);
      window.resumeIdle = () => {
        window.requestIdleCallback = idle;
        for (const args of pending) window.requestIdleCallback(...args);
      };
      const native = HTMLCanvasElement.prototype.toBlob;
      HTMLCanvasElement.prototype.toBlob = function (...args) {
        if (args[1] === 'image/jpeg') window.jpegCallback = true;
        return native.apply(this, args);
      };
    });
    await confirm.click();
    await page.waitForFunction(() => !!window.finishArt || window.jpegCallback);
    h.expect(!await page.evaluate(() => window.jpegCallback), 'Restore queued a thumbnail on the idle JPEG callback');
    h.expect(/Restoring drawing 11 of 20/.test(await status.textContent()) && await status.isVisible()
      && await button(page, 'Restore').evaluate((b) => b === document.activeElement),
      'Restore did not show progress in place');
    const thumbs = () => onDisk(page, h.SAVE + '.art', 'thumbs', 'getAll');
    h.expect((await thumbs()).length === 11, 'progress did not match the committed drawings');
    await page.evaluate(() => window.resumeIdle());
    if (action === 'finish') {
      await releaseArt(page);
      await page.getByText(/^Restored\. Everything.*20 new/).waitFor();
      const saved = await thumbs();
      h.expect(saved.length === 20 && saved.every((s) => s.type === 'image/jpeg')
        && !await page.evaluate(() => window.jpegCallback), 'missing or delayed JPEG thumbnails');
      const backup = await crystal(h, page, 'collection');
      h.expect(!backup.incomplete && isDeepStrictEqual(backup.art, art)
        && backup.retreat.hung.versions.sky3 === 'line3@4', 'Restore changed the drawings or wall revision');
      await gallery(h, page);
    } else {
      if (action === 'leave') {
        await page.locator('.dq-top .dq-safe').click();
        await page.locator('.dq[data-screen="safe"]').waitFor();
      } else {
        await pick(page, 'next.json', savedFile(h, {}));
        await page.locator('.dq-peek-fname', { hasText: 'next.json' }).waitFor();
      }
      await status.evaluate((el) => {
        new MutationObserver(() => { window.staleRestore = true; }).observe(el, { childList: true });
      });
      await releaseArt(page);
      await h.poll(page, () => stored(h, page), (r) => r?.hung.ids[0] === 'sky3', 'the first restore did not finish');
      h.expect(!await page.evaluate(() => window.staleRestore), 'the first restore wrote over the next screen');
      if (action === 'leave') await page.locator('.dq[data-screen="safe"]').waitFor();
      else h.expect(await page.locator('#dq-peek-h:focus').count(), 'the new preview lost focus');
    }
    ok(h, errors);
  } finally {
    await ctx.close();
  }
}

async function sizes(h, refuse, overlap) {
  const { page, ctx, errors } = await h.open(seeded(h), '?mute&reduced');
  try {
    await settings(h, page);
    const size = (name) => page.getByRole('radio', { name: 'Text size: ' + name }).getAttribute('aria-checked');
    const key = h.SAVE + '.read-size';
    h.expect(await size('Regular') === 'true' && await h.ls(page, key) === null, 'a size was already chosen');
    if (refuse) await page.evaluate((key) => {
      const set = Storage.prototype.setItem;
      Storage.prototype.setItem = function (k, v) {
        if (k === key) throw new DOMException('Full', 'QuotaExceededError');
        return set.call(this, k, v);
      };
    }, key);
    const first = savedFile(h, {
      art: [art[0]], preferences: { readSize: 'largest' }, retreat: { hung: { ids: ['sky0'], at: 1 } },
    });
    const next = savedFile(h, { preferences: { readSize: 'large', safeLight: 'up' } });
    if (overlap) {
      await pick(page, 'largest.json', first);
      await holdArt(h, page, art[0], 'put');
      await button(page, 'Restore this Save Crystal').click();
      await page.waitForFunction(() => !!window.finishArt);
    } else {
      const result = await restore(h, page, first, 'largest.json');
      h.expect(/Some choices couldn.t be saved/.test(result) === refuse, 'wrong first size warning');
    }
    const result = await restore(h, page, next, 'larger.json');
    const selected = await size('Largest');
    if (overlap) await releaseArt(page);
    await h.poll(page, () => stored(h, page), (r) => r?.hung.ids[0] === 'sky0', 'first Restore did not finish');
    const status = page.locator('.dq-settings .dq-hint[aria-live]');
    h.expect(/^Restored\. Everything/.test(result) && await status.textContent() === result,
      'the newer result was lost');
    const file = await crystal(h, page, 'sizes');
    h.expect(!file.incomplete && isDeepStrictEqual(file.art, first.art) && file.preferences.safeLight === 'up',
      'lost the first drawing or second light choice');
    h.expect(selected === 'true' && await size('Largest') === 'true' && file.preferences.readSize === 'largest'
      && await h.ls(page, key) === (refuse ? null : 'largest'), 'the first confirmed size did not survive');
    ok(h, errors);
  } finally {
    await ctx.close();
  }
}

export const scenarios = {
  'retreat-crystal-size-overlap': (h) => sizes(h, false, true),
  'retreat-crystal-size-held-overlap': (h) => sizes(h, true, true),
  'retreat-crystal-size-sequential': (h) => sizes(h, false, false),
  'retreat-crystal-size-held-sequential': (h) => sizes(h, true, false),
  'retreat-crystal-collection': (h) => collection(h, 'finish'),
  'retreat-crystal-collection-new-file': (h) => collection(h, 'replace'),
  'retreat-crystal-collection-safe-zone': (h) => collection(h, 'leave'),
  'retreat-crystal-view-progress': (h) => preview(h, 'progress'),
  'retreat-crystal-view-cancel': (h) => preview(h, 'cancel'),
  'retreat-crystal-view-escape': (h) => preview(h, 'escape'),
  'retreat-crystal-view-short': (h) => preview(h, 'short'),
  'retreat-crystal-view-long': (h) => preview(h, 'long'),
  'retreat-crystal-view-scroll': (h) => preview(h, 'scroll'),
  'retreat-crystal-view-tab': (h) => preview(h, 'tab'),
  'retreat-crystal-view-regular': (h) => preview(h, 'regular'),
};

async function visibleReturn(h, page, action) {
  await h.frames(page, 2);
  const seen = await button(page, 'Restore').evaluate((b) => {
    const root = document.querySelector('.dq');
    const safe = document.querySelector('.dq-top .dq-safe');
    const status = document.querySelector('.dq-settings .dq-hint[aria-live]');
    const view = getComputedStyle(root);
    const top = document.querySelector('.dq-top').getBoundingClientRect().bottom
      + parseFloat(view.getPropertyValue('--top-shade'));
    const bottom = innerHeight - parseFloat(view.scrollPaddingBottom);
    const style = getComputedStyle(b);
    const ring = style.outlineStyle === 'none' ? 0 : parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset);
    const button = b.getBoundingClientRect();
    const clear = (el, r, inset = 0) => r.left >= inset && r.right + inset <= innerWidth
      && r.top - inset >= (el === safe ? 0 : top) && r.bottom + inset <= bottom
      && el.checkVisibility({ opacityProperty: true, visibilityProperty: true })
      && el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
    const range = document.createRange();
    range.selectNodeContents(status);
    const lines = [...range.getClientRects()];
    const message = status.getBoundingClientRect();
    const fits = message.bottom - button.top + ring <= bottom - top;
    return {
      focused: b === document.activeElement && !b.disabled && clear(b, button, ring),
      outline: b.matches(':focus-visible') && ring > 0 && style.outlineColor !== 'rgba(0, 0, 0, 0)',
      fits, readable: lines.length > 0 && (!fits || clear(status, message))
        && (fits ? lines : lines.slice(0, 1)).every((r) => clear(status, r)),
      safe: !safe.disabled && clear(safe, safe.getBoundingClientRect()),
      y: root.scrollTop, top, bottom, button: button.top, message: message.top,
    };
  });
  h.expect(seen.focused && seen.readable && seen.safe && (action !== 'escape' || seen.outline)
    && seen.fits === (action !== 'long'), JSON.stringify(seen));
  return seen.y;
}

async function preview(h, action) {
  const size = action === 'regular' ? { width: 390, height: 844 }
    : { width: 320, height: action === 'long' ? 320 : 568 };
  const { ctx, page, errors } = await h.open(seeded(h), '?mute&reduced', size);
  try {
    if (action !== 'regular') {
      await (await ctx.newCDPSession(page)).send('Page.setFontSizes', { fontSizes: { standard: 32 } });
      h.expect(await page.evaluate(() => getComputedStyle(document.documentElement).fontSize === '32px'),
        'browser standard text did not double');
    }
    await settings(h, page);
    const file = action === 'short' ? {} : action === 'long'
      ? { incomplete: true, art: [null], stories: { stories: [null] } } : { art };
    await pick(page, 'sky.json', savedFile(h, file));
    await page.locator('#dq-peek-h:focus').waitFor();
    const status = page.locator('.dq-settings .dq-hint[aria-live]');
    if (action === 'cancel' || action === 'escape') {
      const cancel = button(page, 'Cancel');
      if (action === 'cancel') await cancel.click();
      else {
        await page.keyboard.press('Tab');
        await page.keyboard.press('Tab');
        h.expect(await cancel.evaluate((b) => b === document.activeElement), 'Escape did not start on Cancel');
        await page.keyboard.press('Escape');
      }
      await status.filter({ hasText: 'Closed without restoring. Nothing changed.' }).waitFor();
      await visibleReturn(h, page, action);
    } else if (action === 'short' || action === 'long') {
      await button(page, 'Restore this Save Crystal').click();
      const result = action === 'short' ? 'Restored. Everything' : 'Keep your other backups.';
      await status.filter({ hasText: result }).waitFor();
      await visibleReturn(h, page, action);
    } else {
      await holdArt(h, page, art[0], 'put');
      await button(page, 'Restore this Save Crystal').click();
      await page.waitForFunction(() => !!window.finishArt);
      h.expect(/Restoring drawing 1 of 20/.test(await status.textContent()), 'first progress update missing');
      const y = await visibleReturn(h, page, action);
      if (action === 'scroll') {
        const height = await page.locator('.dq').evaluate((e) => e.scrollHeight);
        await page.mouse.wheel(0, -height);
        await page.waitForFunction(() => document.querySelector('.dq').scrollTop === 0);
      } else if (action === 'tab') await page.keyboard.press('Tab');
      await releaseArt(page);
      await status.filter({ hasText: /Restored\. Everything.*20 new/ }).waitFor();
      if (action === 'scroll') {
        await h.frames(page, 2);
        h.expect(y > 0 && await page.locator('.dq').evaluate((e) => e.scrollTop === 0), 'Restore pulled me back');
      } else if (action === 'tab') {
        h.expect(await button(page, 'Diary card text').evaluate((b) => b === document.activeElement),
          'Restore took focus back');
      } else {
        const end = await visibleReturn(h, page, action);
        h.expect(end === y, 'the view jumped between progress and success');
      }
    }
    ok(h, errors);
  } finally {
    await ctx.close();
  }
}
