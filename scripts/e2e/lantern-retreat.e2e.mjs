import { addDays, dayOf, returning } from './first-actions.e2e.mjs';
import { crystal, restore } from './newer-save-safety.e2e.mjs';

const button = (page, name) => page.getByRole('button', { name, exact: true });
const spot = (page, name) => page.locator(`.rt-places [data-spot="${name}"]`);

async function enter(h, page) {
  await h.reachHub(page);
  await page.locator('.rt-home-go').click();
  await page.locator('.rt-places').waitFor();
}

export const scenarios = {
  async 'retreat-path-from-blank'(h) {
    const { ctx, page, errors } = await h.open(returning(h, 3), '?mute', { width: 320, height: 568 });
    try {
      await enter(h, page);
      for (const place of ['garden', 'sky', 'shelf', 'pool', 'glide', 'float', 'gallery']) {
        await spot(page, place).click();
        await page.locator('.rt-body h1:focus').waitFor();
        await button(page, 'Back to the window').click();
        await spot(page, place).and(page.locator(':focus')).waitFor();
      }
      await spot(page, 'path').click();
      await button(page, 'Start from a suggestion').click();
      await button(page, 'Move Senses kit later').click();
      await button(page, 'Start from Senses kit').click();
      await button(page, 'Clear path').click();
      await button(page, 'Undo').click();
      await page.locator('.rt-walkcard').getByText('Step 2 of 3', { exact: true }).waitFor();
      await page.goto(`${h.server.url}/?mute`);
      await enter(h, page);
      await spot(page, 'path').click();
      h.expect(await page.locator('.rt-walk-t').textContent() === 'Senses kit', 'Lost the current step');
      await button(page, 'Skip').click();
      await button(page, 'Open').click();
      await page.locator('.rt-body h1', { hasText: 'Let it float' }).waitFor();
      h.expect(!errors.length, errors.join('\n'));
    } finally {
      await ctx.close();
    }
  },

  async 'retreat-two-tabs-and-crystal'(h) {
    const { ctx, page, errors } = await h.open(returning(h, 3), '?mute');
    let file;
    try {
      const other = await ctx.newPage();
      other.on('pageerror', (error) => errors.push(error.message));
      await other.goto(`${h.server.url}/?mute`);
      await enter(h, other);
      await page.bringToFront();
      await enter(h, page);
      await spot(page, 'music').click();
      await page.locator('.rt-row--low .rt-cell').nth(2).click();
      await page.getByRole('textbox', { name: 'Name this loop' }).fill('Tide');
      await button(page, 'Keep loop').click();
      await button(page, 'Open Tide').waitFor();
      await other.bringToFront();
      await spot(other, 'senses').click();
      await other.locator('.rt-sense .dq-input').fill('Sea glass');
      await button(other.locator('.rt-sense'), 'Add').click();
      await other.locator('.rt-kit-t', { hasText: 'Sea glass' }).waitFor();
      await other.goto(`${h.server.url}/?mute`);
      file = await crystal(h, other, 'retreat-two-tabs');
      h.expect(!errors.length, errors.join('\n'));
    } finally {
      await ctx.close();
    }

    const fresh = await h.open(returning(h, 3), '?mute');
    try {
      await restore(h, fresh.page, file);
      await fresh.page.goBack();
      await enter(h, fresh.page);
      await spot(fresh.page, 'senses').click();
      await fresh.page.locator('.rt-kit-t', { hasText: 'Sea glass' }).waitFor();
      await button(fresh.page, 'Back to the window').click();
      await spot(fresh.page, 'music').click();
      await button(fresh.page, 'Open Tide').click();
      const beat = fresh.page.locator('.rt-row--low .rt-cell').nth(2);
      h.expect(await beat.getAttribute('aria-pressed') === 'true', 'The restored loop lost its beat');
      h.expect(!fresh.errors.length, fresh.errors.join('\n'));
    } finally {
      await fresh.ctx.close();
    }
  },

  async 'retreat-find-keeps-search-on-back'(h) {
    const now = Date.now();
    const day = addDays(dayOf(now), -2);
    const note = 'Walked by the lighthouse.';
    const diary = { [day]: { day, emotions: {}, urges: {}, note, updatedAt: now - 172800000 } };
    const { ctx, page, errors } = await h.open(returning(h, 3, { diary }), '?mute');
    try {
      await h.reachHub(page);
      await page.locator('.dq-tile', { hasText: 'Diary card' }).click();
      await button(page, 'Find a word').click();
      const search = page.getByRole('searchbox', { name: 'Search words' });
      await search.fill('lighthouse');
      const result = page.locator(`.rt-results [data-day="${day}"]`);
      await result.click();
      const field = page.getByRole('textbox', { name: 'One line, optional' });
      h.expect(await field.inputValue() === note, 'Search opened a different day');
      await page.goBack();
      await result.and(page.locator(':focus')).waitFor();
      h.expect(await search.inputValue() === 'lighthouse', 'Back lost the search');
      h.expect(!page.url().includes('lighthouse'), 'Private words appeared in the URL');
      h.expect(!errors.length, errors.join('\n'));
    } finally {
      await ctx.close();
    }
  },

  async 'retreat-find-lists-every-day'(h) {
    const now = Date.now();
    const days = Array.from({ length: 180 }, (_, i) => addDays(dayOf(now), -i));
    const diary = Object.fromEntries(days.map((day, i) => [day, {
      day, emotions: {}, urges: {}, note: i % 2 ? 'Sunny walk' : 'Sunday soup', updatedAt: now - i * 86400000,
    }]));
    const { ctx, page, errors } = await h.open(returning(h, 3, { diary }), '?mute');
    try {
      await h.reachHub(page);
      await page.evaluate(() => window.__daily.go({ name: 'find' }));
      const input = page.getByRole('searchbox', { name: 'Search words' });
      const listed = () => page.locator('.rt-results li').evaluateAll((all) => all.map((li) => li.dataset.item));
      const atOnce = await input.evaluate((el) => {
        const type = (value) => {
          el.value = value;
          el.dispatchEvent(new Event('input', { bubbles: true }));
          return document.querySelectorAll('.rt-results li').length;
        };
        return [type('sun'), type('soup'), type('sun')];
      });
      h.expect(atOnce.every((n) => n > 0 && n < 90), `rows drawn while typing: ${atOnce}`);
      await page.waitForFunction(() => !document.querySelector('.rt-results').ariaBusy);
      h.expect(JSON.stringify(await listed()) === JSON.stringify(days), 'a search for "sun" does not list every day once');
      await input.fill('soup');
      await page.waitForFunction(() => !document.querySelector('.rt-results').ariaBusy);
      const soup = days.filter((_, i) => i % 2 === 0);
      h.expect(JSON.stringify(await listed()) === JSON.stringify(soup), 'a search for "soup" does not list its days once');
      await page.locator(`[data-day="${soup[80]}"]`).click();
      await page.goBack();
      await page.locator(`.rt-results [data-day="${soup[80]}"]:focus`).waitFor();
      h.expect((await listed()).length === soup.length, 'Back does not list every day again');
      h.expect(!errors.length, errors.join('\n'));
    } finally {
      await ctx.close();
    }
  },
};
