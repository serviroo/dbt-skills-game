import { until } from './harness.mjs';

export const scenarios = {
  async 'app-and-sound-files-load-together'({ open, expect, sleep }) {
    const asked = new Set();
    const late = [];
    const { ctx, page, errors } = await open({}, '?fresh&mute', undefined, async (c) => {
      await c.addInitScript(() => {
        const timeout = window.setTimeout;
        window.setTimeout = (run, ms, ...args) => timeout(run, ms === 2500 ? 60000 : ms, ...args);
      });
      c.on('request', (r) => asked.add(new URL(r.url()).pathname));
      const hold = (url, files) =>
        c.route(url, async (r) => {
          const missing = () => files.filter((f) => !asked.has(f));
          for (let i = 0; i < 100 && missing().length; i++) await sleep(100);
          const held = new URL(r.request().url()).pathname;
          if (missing().length) late.push(`${missing().join(' and ')} waited for ${held}`);
          await r.fallback();
        });
      await hold('**/fonts/*.woff2', ['/src/app.ts']);
      await hold('**/src/audio/engine.ts*', ['/src/audio/wire.ts', '/src/audio/prefs.ts']);
    });
    await page.locator('.title-screen').waitFor({ timeout: 30000 });
    expect(!late.length, late.join('\n'));
    const held = ['/fonts/jost.woff2', '/src/audio/engine.ts'];
    expect(held.every((f) => asked.has(f)), `not held: ${[...asked].join(' ')}`);
    expect(!errors.length, errors.join('\n'));
    await ctx.close();
  },

  async 'scene-loads-from-the-title-on'({ open, expect, poll }) {
    let asks = 0;
    let fail;
    const { ctx, page, errors } = await open({}, '?fresh&mute&nopost&msaa=0&dpr=1', undefined, (c) =>
      c.route('**/models/hero.glb', (r) => {
        if (asks++) return r.fallback();
        fail = () => r.abort('failed');
      }));
    const title = page.locator('.title-screen');
    await title.waitFor({ timeout: 30000 });
    await poll(page, () => asks, Boolean, 'the hero model was not asked for while the title showed', { timeout: 30000 });
    await title.click();
    await page.getByRole('button', { name: 'Continue' }).click({ timeout: 15000 });
    await until(page, () => !!window.__stage.scene.getObjectByName('gate'), null, { timeout: 60000 });
    await fail();
    await until(page, () => !!window.__stage.scene.getObjectByName('hero'), null, { timeout: 60000 });
    expect(asks === 2, `the hero model was asked for ${asks} times, not once early and once more when that failed`);
    const real = errors.filter((e) => !/Failed to load resource: net::ERR_FAILED/.test(e));
    expect(!real.length, real.join('\n'));
    await ctx.close();
  },
};
