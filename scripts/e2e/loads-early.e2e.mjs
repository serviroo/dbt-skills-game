import { until } from './harness.mjs';

export const scenarios = {
  async 'scene-loads-while-names-are-typed'({ open, expect }) {
    let asks = 0;
    const { ctx, page, errors } = await open({}, '?fresh&mute&nopost&msaa=0&dpr=1', undefined, (c) =>
      c.route('**/models/hero.glb', (r) => (asks++ ? r.fallback() : r.abort('failed'))));
    const title = page.locator('.title-screen');
    await title.waitFor({ timeout: 30000 });
    const failed = page.waitForEvent('requestfailed', {
      predicate: (r) => r.url().endsWith('/models/hero.glb'),
      timeout: 30000,
    });
    await Promise.all([failed, title.click()]);
    await page.getByRole('button', { name: 'Continue' }).click({ timeout: 15000 });
    await until(page, () => !!window.__stage.scene.getObjectByName('hero'), null, { timeout: 60000 });
    expect(asks === 2, `the hero model was asked for ${asks} times, not once early and once more after that failed`);
    const real = errors.filter((e) => !/Failed to load resource: net::ERR_FAILED/.test(e));
    expect(!real.length, real.join('\n'));
    await ctx.close();
  },
};
