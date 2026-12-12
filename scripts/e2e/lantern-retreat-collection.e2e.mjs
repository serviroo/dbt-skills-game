import { isDeepStrictEqual } from 'node:util';
import { holdArt, releaseArt } from './lantern-retreat-crystal.e2e.mjs';
import { button, drawing, enter, ok, savedFile, seeded, spot, stored } from './lantern-retreat.e2e.mjs';
import { crystal, settings } from './newer-save-safety.e2e.mjs';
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

export const scenarios = {
  'retreat-crystal-collection': (h) => collection(h, 'finish'),
  'retreat-crystal-collection-new-file': (h) => collection(h, 'replace'),
  'retreat-crystal-collection-safe-zone': (h) => collection(h, 'leave'),
};
