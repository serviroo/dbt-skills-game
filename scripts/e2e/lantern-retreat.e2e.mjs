import { addDays, dayOf, returning, route } from './first-actions.e2e.mjs';
import { crystal, restore } from './newer-save-safety.e2e.mjs';
import { line } from './art-eraser-glow.e2e.mjs';

const RT = 'dbt.lantern.v1.retreat';
const SPOTS = ['garden', 'sky', 'shelf', 'pool', 'glide', 'float', 'senses', 'music', 'gallery', 'path'];
const NARROW = { width: 320, height: 568 };
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const label = (day) => {
  const [y, m, d] = day.split('-').map(Number);
  const year = y === new Date().getFullYear() ? '' : ` ${y}`;
  return `${DOW[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]} ${d} ${MON[m - 1]}${year}`;
};

const seeded = (h, retreat, extra) => ({
  ...returning(h, 3, extra),
  ...(retreat === undefined ? {} : { [RT]: retreat }),
});
const stored = async (h, page) => {
  const raw = await h.ls(page, RT);
  return raw === null ? null : JSON.parse(raw);
};
const focusOn = (page, sel) => page.waitForFunction((s) => document.activeElement?.matches(s), sel, { timeout: 5000 });
const tile = (page, s) => page.locator(`.rt-places [data-spot="${s}"]`);
const button = (page, name) => page.getByRole('button', { name, exact: true });
const ok = (h, errors) => h.expect(!errors.length, errors.join('\n'));

async function enter(h, page) {
  await h.reachHub(page);
  await page.locator('.rt-home-go').click();
  await route(page, 'retreat');
  await page.locator('.rt-places').waitFor();
}
async function spot(page, s) {
  await tile(page, s).click();
  await focusOn(page, '.rt-body h1');
}

const trackAudio = (ctx) => ctx.addInitScript(() => {
  const A = window.AudioContext;
  window.__made = [];
  window.AudioContext = class extends A {
    constructor(...a) {
      super(...a);
      if (!a.length) window.__made.push(this);
    }
  };
});
const voices = (page) => page.evaluate(() => window.__made.map((c) => c.state));
const lampY = (page) => page.locator('.rt-gl-lamp')
  .evaluate((g) => Number(/ ([\d.]+)\)/.exec(g.getAttribute('transform'))[1]));
const sound = async (page, name) => {
  const open = page.getByRole('button', { name: 'Sound settings', exact: true });
  if ((await open.getAttribute('aria-expanded')) !== 'true') await open.click();
  await page.getByRole('dialog', { name: 'Sound', exact: true }).getByRole('button', { name, exact: true }).click();
  await page.keyboard.press('Escape');
};
const events = (page) => page.evaluate(() => window.__daily.store.state.events.length);
const silent = (page) => page.waitForFunction(() => window.__made.every((c) => c.state === 'closed'), null,
  { timeout: 5000 });

export const scenarios = {
  async 'retreat-spots-focus-and-history'(h) {
    const { ctx, page, errors } = await h.open(seeded(h), '?mute', NARROW);
    try {
      await enter(h, page);
      const had = await events(page);
      for (const s of SPOTS) {
        await spot(page, s);
        const top = await page.evaluate(() => window.__daily.root.scrollTop);
        h.expect(top === 0, `${s} opened scrolled ${top}px down`);
        await page.locator('.rt-backto').click();
        await focusOn(page, `[data-spot="${s}"]`);
      }
      h.expect(await events(page) === had, 'looking around the retreat credited something');
      await spot(page, 'path');
      await page.goBack();
      await focusOn(page, '[data-spot="path"]');
      await page.goForward();
      await focusOn(page, '.rt-pathpart h1');
      await h.shot(page, 'retreat-path-320');
      ok(h, errors);
    } finally {
      await ctx.close();
    }
  },

  async 'retreat-sky-stars-and-pool-finds'(h) {
    const { ctx, page, errors } = await h.open(seeded(h), '?mute', NARROW);
    try {
      await enter(h, page);
      await spot(page, 'sky');
      const clash = await page.evaluate(() => [...document.querySelectorAll('.rt-const-f')].flatMap((f) => {
        const box = f.getBoundingClientRect();
        const stars = [...f.querySelectorAll('.rt-star-b')].map((b) => [b, b.getBoundingClientRect()]);
        return stars.flatMap(([b, r], i) => [
          ...(r.left < box.left - 1 || r.right > box.right + 1 ? [`${b.ariaLabel} leaves its sky`] : []),
          ...stars.slice(i + 1).filter(([, q]) => Math.abs(q.x - r.x) < 44 && Math.abs(q.y - r.y) < 44)
            .map(([c]) => `${b.ariaLabel} overlaps ${c.ariaLabel}`),
        ]);
      }));
      h.expect(!clash.length, `stars are not each tappable at 320px: ${clash.join('; ')}`);
      const skills = () => page.evaluate(() => window.__daily.store.state.events.filter((e) => e.k === 'skill').length);
      const before = await skills();
      const star = page.locator('.rt-star-b').nth(3);
      const name = (await star.getAttribute('aria-label')).split(',')[0];
      await star.click();
      const detail = page.locator('.rt-star-d').filter({ has: page.locator('.rt-star-go') });
      await detail.waitFor();
      h.expect((await detail.locator('.rt-star-n').textContent()) === name, `the star did not name ${name}`);
      h.expect(await page.evaluate(() => window.__daily.route.name) === 'retreat', 'a star tap left the sky');
      h.expect(await skills() === before, 'a star tap credited a skill before it was opened');
      await h.shot(page, 'retreat-sky-320');

      await page.locator('.rt-backto').click();
      await spot(page, 'pool');
      const lefts = new Set();
      for (let round = 0; round < 6; round++) {
        const stones = page.locator('.rt-pool-s');
        for (let i = 0; i < await stones.count(); i++) {
          lefts.add(await stones.nth(i).evaluate((b) => b.style.left));
          await stones.nth(i).click();
        }
        await button(page, 'Look again').click();
      }
      const found = (await stored(h, page))?.found ?? [];
      h.expect(found.length >= 2, `the pool turned up ${found.length} finds in 36 stones`);
      h.expect(await page.locator('.rt-found-i').count() === found.length,
        'the found list does not match what was kept');
      h.expect(lefts.size > 12, `stones barely move between rounds: ${[...lefts].join(' ')}`);

      await page.locator('.rt-backto').click();
      await spot(page, 'sky');
      await page.locator('.rt-star-b').nth(3).click();
      await page.locator('.rt-star-go').first().click();
      await route(page, 'skill');
      await page.goBack();
      await route(page, 'retreat');
      await page.locator('.rt-const-f').first().waitFor();
      ok(h, errors);
    } finally {
      await ctx.close();
    }
  },

  async 'retreat-path-start-anywhere'(h) {
    const steps = [
      { id: 'p1', kind: 'spot', ref: 'senses' },
      { id: 'p2', kind: 'skill', ref: 'wise-mind' },
      { id: 'p3', kind: 'spot', ref: 'float' },
      { id: 'p4', kind: 'skill', ref: 'not-a-skill' },
    ];
    const retreat = JSON.stringify({ path: { steps, at: 1 }, walk: { step: -1, at: 1 } });
    const { ctx, page, errors } = await h.open(seeded(h, retreat), '?mute', NARROW);
    const walk = async () => (await stored(h, page)).walk.step;
    const order = async () => (await stored(h, page)).path.steps.map((s) => s.id).join(',');
    const row = (id) => page.locator(`.rt-step[data-item="${id}"]`);
    try {
      await enter(h, page);
      await spot(page, 'path');
      h.expect(await row('p4').locator('.rt-step-t').textContent()
        === 'A step this version does not know. It stays in your path.', 'an unknown step is not named as one');
      await row('p3').locator('.rt-step-go').click();
      h.expect(await walk() === 2, 'Start here did not start at the third step');
      h.expect(await page.locator('.rt-walkcard .rt-walk-t').textContent()
        === await row('p3').locator('.rt-step-t').textContent(), 'the walk card shows another step');
      await row('p3').getByRole('button', { name: /earlier$/ }).click();
      h.expect(await order() === 'p1,p3,p2,p4' && await walk() === 1, 'moving the current step lost its place');
      await button(page, 'Clear path').click();
      h.expect(await order() === '' && await walk() === -1, 'Clear path left steps');
      await button(page, 'Undo').click();
      h.expect(await order() === 'p1,p3,p2,p4' && await walk() === 1,
        'Undo did not bring back the steps and the place');
      await button(page, 'Skip').click();
      h.expect(await walk() === 2, 'Skip did not move on');
      await row('p4').locator('.rt-step-go').click();
      h.expect(await walk() === 3, 'Go here did not jump');
      h.expect(!await page.locator('.rt-walkcard').getByRole('button', { name: 'Open', exact: true }).count(),
        'an unknown step offers Open');
      await button(page, 'Next step').click();
      await page.locator('.rt-walkcard', { hasText: 'That is the whole path.' }).waitFor();
      await button(page, 'Stop walking').click();
      h.expect(await walk() === -1, 'Stop walking kept walking');
      await row('p3').locator('.rt-step-go').click();
      await page.locator('.rt-walkcard').getByRole('button', { name: 'Open', exact: true }).click();
      await focusOn(page, '.rt-floatpart h1');
      ok(h, errors);
    } finally {
      await ctx.close();
    }
  },

  async 'retreat-music-falls-silent'(h) {
    const { ctx, page, errors } = await h.open(seeded(h), '', NARROW, trackAudio);
    const play = () => page.locator('.rt-play').click();
    try {
      await enter(h, page);
      await spot(page, 'music');
      await page.locator('.rt-row--low .rt-cell').first().click();
      await play();
      h.expect((await voices(page)).some((v) => v === 'running' || v === 'suspended'), 'Play made no sound');
      await page.locator('.dq-top .dq-safe').click();
      await route(page, 'safe');
      await silent(page);
      await page.goBack();
      await route(page, 'retreat');
      await page.locator('.rt-play').waitFor();

      await play();
      await page.evaluate(() => {
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
        document.dispatchEvent(new Event('visibilitychange'));
      });
      await silent(page);
      const made = (await voices(page)).length;
      await page.evaluate(() => {
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
        document.dispatchEvent(new Event('visibilitychange'));
      });
      await page.waitForTimeout(400);
      h.expect((await voices(page)).length === made, 'coming back to the page started the music again');

      await play();
      await sound(page, 'Mute');
      await silent(page);
      await page.locator('.rt-music .rt-live', { hasText: 'Sound is off' }).waitFor();
      const muted = (await voices(page)).length;
      await play();
      await sound(page, 'Unmute');
      await page.waitForTimeout(400);
      h.expect((await voices(page)).length === muted, 'music started while muted or on unmute');

      await play();
      await play();
      await silent(page);
      await play();
      await page.locator('.rt-backto').click();
      await silent(page);
      ok(h, errors);
    } finally {
      await ctx.close();
    }
  },

  async 'retreat-music-keep-open-and-take-away'(h) {
    const { ctx, page, errors } = await h.open(seeded(h), '?mute', NARROW);
    const loops = async () => (await stored(h, page))?.loops ?? [];
    const low = (i) => page.locator('.rt-row--low .rt-cell').nth(i);
    try {
      await enter(h, page);
      await spot(page, 'music');
      await low(2).click();
      await page.locator('.rt-note').nth(4).click();
      await page.locator('#rt-tempo').focus();
      for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowRight');
      await page.getByRole('textbox', { name: 'Name this loop' }).fill('Tide');
      await button(page, 'Keep loop').click();
      const [kept] = await loops();
      h.expect(kept?.name === 'Tide' && kept.tempo === 102 && kept.beats[0].indexOf('1') === 2 && kept.notes[4] >= 0,
        `Keep loop did not keep what was made: ${JSON.stringify(kept)}`);
      const [file] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }),
        button(page, 'Save as sound file').click()]);
      h.expect(file.suggestedFilename() === 'Tide.wav', `the sound file is named ${file.suggestedFilename()}`);

      await page.goto(`${h.server.url}/?mute`);
      await enter(h, page);
      await spot(page, 'music');
      await button(page, 'Open Tide').click();
      h.expect(await low(2).getAttribute('aria-pressed') === 'true', 'Open did not bring the beats back');
      h.expect(await page.locator('#rt-tempo').inputValue() === '102', 'Open did not bring the tempo back');
      await low(3).click();
      await button(page, 'Save changes').click();
      const after = await loops();
      h.expect(after.length === 1 && after[0].beats[0].slice(2, 4) === '11',
        'Save changes made a copy or lost the edit');
      await button(page, 'Remove Tide').click();
      h.expect(!(await loops()).length, 'Remove kept the loop');
      await button(page, 'Undo').click();
      h.expect((await loops()).length === 1, 'Undo did not bring the loop back');
      ok(h, errors);
    } finally {
      await ctx.close();
    }
  },

  async 'retreat-gallery-draw-hang-and-share'(h) {
    const { ctx, page, errors } = await h.open(seeded(h), '?mute', NARROW);
    try {
      await enter(h, page);
      await spot(page, 'gallery');
      await page.locator('.rt-art li.dq-small').waitFor();
      const prompt = page.locator('.rt-prompts .rt-prompt').first();
      const first = await prompt.textContent();
      await page.getByRole('button', { name: 'Another idea' }).first().click();
      const idea = await prompt.textContent();
      h.expect(idea !== first, 'Another idea showed the same idea');
      await button(page, 'Draw this').click();
      await route(page, 'draw');
      h.expect(await page.locator('.dq-prompt-t').textContent() === idea, 'the drawing page lost the idea');
      await page.waitForFunction(() => window.__daily?.ink && !document.querySelector('.dq-ink-stage')?.inert);
      await page.waitForFunction(() => !document.querySelector('.dq-draw')?.getAnimations()
        .some((a) => a.playState === 'running'));
      await line(page, [0.3, 0.3], [0.7, 0.6]);
      await button(page, 'Save').click();
      await page.getByText('Saved in your Art room.').waitFor();
      await page.goBack();
      await route(page, 'retreat');
      await page.getByRole('button', { name: /^Hang / }).click();
      const [id] = (await stored(h, page)).hung.ids;
      await page.locator(`.rt-wall [data-item="w${id}"]`).waitFor();
      const [file] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }),
        page.getByRole('button', { name: /^Make a wallpaper from / }).click()]);
      h.expect(file.suggestedFilename() === 'lantern-wallpaper.png', `the wallpaper is ${file.suggestedFilename()}`);
      await page.getByRole('button', { name: /^Write a story page about / }).click();
      await route(page, 'write');
      ok(h, errors);
    } finally {
      await ctx.close();
    }
  },

  async 'retreat-garden-and-drift'(h) {
    const full = seeded(h, undefined, { settings: { motion: 'full' } });
    const { ctx, page, errors } = await h.open(full, '?mute', NARROW, undefined, { reducedMotion: 'reduce' });
    const moving = () => page.evaluate(() => document.querySelector('.rt').getAnimations({ subtree: true }).length);
    try {
      await enter(h, page);
      h.expect(await moving() > 0, 'the device setting stilled a retreat saved on Full motion');
      await spot(page, 'garden');
      const dt = page.getByRole('radio', { name: 'Distress Tolerance' });
      await dt.click();
      h.expect(await dt.getAttribute('aria-checked') === 'true', 'the garden did not switch beds');
      await page.locator('.rt-plantbtn').first().click();
      await route(page, 'skill');
      await page.goBack();
      await route(page, 'retreat');
      await page.locator('.rt-garden').waitFor();
      await page.locator('.rt-backto').click();
      await spot(page, 'glide');
      await page.locator('.rt-hold').hover();
      const y = await lampY(page);
      await page.mouse.down();
      await h.poll(page, () => lampY(page), (now) => now < y - 10, 'the lantern did not rise while held',
        { timeout: 5000 });
      await page.mouse.up();

      const other = await ctx.newPage();
      other.on('pageerror', (e) => errors.push(`pageerror B: ${e.message}`));
      await other.goto(`${h.server.url}/?mute`);
      await h.openSettings(other);
      await other.getByRole('radio', { name: 'Motion: Reduced', exact: true }).click();
      await page.bringToFront();
      await button(page, 'Rise').waitFor();
      h.expect(!await page.locator('.rt-hold').count(), 'Drift kept the hold control with motion off');
      const held = await lampY(page);
      await page.evaluate(() => {
        window.rtFrames = 0;
        const count = () => ++window.rtFrames < 20 && requestAnimationFrame(count);
        requestAnimationFrame(count);
      });
      await h.poll(page, () => page.evaluate(() => window.rtFrames), (n) => n >= 20,
        'the page drew no frames with motion off', { timeout: 5000 });
      h.expect(await lampY(page) === held, 'the lantern kept drifting with motion off');
      await button(page, 'Rise').click();
      h.expect(await lampY(page) < held, 'Rise did not lift the lantern after motion turned off');
      h.expect(await moving() === 0, 'the retreat kept moving with motion off');
      ok(h, errors);
    } finally {
      await ctx.close();
    }
  },

  async 'retreat-path-from-blank'(h) {
    const { ctx, page, errors } = await h.open(seeded(h), '?mute', NARROW);
    const refs = async () => (await stored(h, page)).path.steps.map((s) => s.ref);
    try {
      await enter(h, page);
      await spot(page, 'path');
      await button(page, 'Start from a suggestion').click();
      h.expect((await refs()).length === 3, 'the suggestion is not three steps');
      await page.locator('.rt-adds summary').click();
      await page.locator('#rt-add-skill').selectOption('wise-mind');
      await button(page, 'Add a skill').click();
      h.expect((await refs()).at(-1) === 'wise-mind', 'Add a skill did not add it last');
      await button(page, 'Remove Senses kit').click();
      const left = await refs();
      h.expect(left.length === 3 && !left.includes('senses'), `Remove took the wrong step: ${left}`);
      await page.goto(`${h.server.url}/?mute`);
      await enter(h, page);
      await spot(page, 'path');
      h.expect(await page.locator('.rt-step').count() === 3, 'the path did not survive a reload');
      ok(h, errors);
    } finally {
      await ctx.close();
    }
  },

  async 'retreat-saves-old-locked-tabs'(h) {
    const old = await h.open(seeded(h), '?mute', NARROW);
    try {
      await enter(h, old.page);
      await old.page.locator('.rt-window').waitFor();
      h.expect(await stored(h, old.page) === null, 'opening the retreat wrote to an old save');
      await old.page.getByRole('radio', { name: 'Rain' }).click();
      h.expect((await stored(h, old.page)).view.weather === 'rain', 'a change on an old save was not kept');
      ok(h, old.errors);
    } finally {
      await old.ctx.close();
    }

    const locked = await h.open(seeded(h, '{not a retreat'), '?mute', NARROW);
    try {
      await enter(h, locked.page);
      await locked.page.locator('.rt-notice', { hasText: 'could not be read' }).waitFor();
      await locked.page.getByRole('radio', { name: 'Mist' }).click();
      h.expect(await h.ls(locked.page, RT) === '{not a retreat', 'an unreadable retreat was overwritten');
    } finally {
      await locked.ctx.close();
    }

    const { ctx, page: a, errors } = await h.open(seeded(h), '?mute', NARROW);
    try {
      const b = await ctx.newPage();
      b.on('pageerror', (e) => errors.push(`pageerror B: ${e.message}`));
      await b.goto(`${h.server.url}/?mute`);
      for (const [page, text] of [[a, 'Sea glass'], [b, 'Warm tea']]) {
        await page.bringToFront();
        await enter(h, page);
        await spot(page, 'senses');
        await page.locator('.rt-sense .dq-input').fill(text);
        await page.locator('.rt-sense').getByRole('button', { name: 'Add', exact: true }).click();
      }
      const kit = (await stored(h, a)).kit.map((k) => k.text).sort().join(',');
      h.expect(kit === 'Sea glass,Warm tea', `two tabs did not merge: ${kit}`);
      await a.bringToFront();
      await a.locator('.rt-kit-t', { hasText: 'Warm tea' }).waitFor();
      ok(h, errors);
    } finally {
      await ctx.close();
    }
  },

  async 'retreat-crystal-adds-to-a-device'(h) {
    const mine = {
      view: { look: 'ridge', weather: 'snow', at: 50 },
      kit: [{ id: 'ka', sense: 'see', text: 'Moonlight', at: 40, place: 1 }],
      loops: [{ id: 'la', name: 'Night', tempo: 80, beats: ['1000100010001000', '', ''], notes: [], at: 40 }],
      found: ['crab'],
      read: [],
      gone: {},
    };
    const a = await h.open(seeded(h, JSON.stringify(mine)), '?mute', NARROW);
    let file;
    try {
      file = await crystal(h, a.page, 'retreat-crystal');
      h.expect(file.retreat?.kit?.[0]?.text === 'Moonlight', 'the Save Crystal left the retreat out');
      ok(h, a.errors);
    } finally {
      await a.ctx.close();
    }

    const theirs = {
      view: { look: 'meadow', weather: 'clear', at: 9e12 },
      kit: [{ id: 'kb', sense: 'hear', text: 'Rain on glass', at: 30, place: 1 }],
      found: ['star'],
      gone: { ka: 45 },
    };
    const b = await h.open(seeded(h, JSON.stringify(theirs)), '?mute', NARROW);
    try {
      await restore(h, b.page, file);
      const r = await stored(h, b.page);
      h.expect(r.view.look === 'meadow', 'restoring replaced this device\'s view');
      h.expect(r.kit.map((k) => k.id).join() === 'kb',
        `restoring brought back a removed item: ${JSON.stringify(r.kit)}`);
      h.expect(r.loops.map((l) => l.id).join() === 'la', 'restoring did not add the loop');
      h.expect(r.found.join() === 'crab,star', 'finds were not joined');
      await enter(h, b.page);
      await b.page.getByRole('radio', { name: 'Shore' }).click();
      const after = await stored(h, b.page);
      h.expect(after.view.look === 'shore', 'a later change lost to a stamp from the future');
      ok(h, b.errors);
    } finally {
      await b.ctx.close();
    }

    const c = await h.open(seeded(h), '?mute', NARROW);
    try {
      await restore(h, c.page, file);
      const r = await stored(h, c.page);
      h.expect(r.view.look === 'ridge' && r.kit[0]?.text === 'Moonlight' && r.loops[0]?.id === 'la',
        `an empty device did not get the whole retreat: ${JSON.stringify(r)}`);
      ok(h, c.errors);
    } finally {
      await c.ctx.close();
    }
  },

  async 'retreat-still-float-and-unreadable-art'(h) {
    const failArt = (ctx) => ctx.addInitScript(() => {
      const getAll = IDBObjectStore.prototype.getAll;
      IDBObjectStore.prototype.getAll = function (...a) {
        if (this.name === 'meta') throw new DOMException('The disk could not be read.', 'NotReadableError');
        return getAll.apply(this, a);
      };
    });
    const hung = { ids: ['art-a'], at: 5 };
    const { ctx, page, errors } = await h.open(seeded(h, JSON.stringify({ hung })), '?mute&reduced', NARROW, failArt);
    try {
      await enter(h, page);
      await spot(page, 'glide');
      const y = await lampY(page);
      await button(page, 'Rise').click();
      h.expect(await lampY(page) < y, 'Rise did not lift a still lantern');
      await page.locator('.rt-backto').click();
      await spot(page, 'float');
      await page.locator('.rt-floatpart textarea, .rt-floatpart input').fill('The meeting');
      await button(page, 'Let it float').click();
      await page.locator('.rt-floatpart .rt-live', { hasText: 'It is gone.' }).waitFor();
      const look = await page.locator('.rt-float-l').evaluate((l) => {
        const s = getComputedStyle(l);
        return { moved: s.transform !== 'none', faint: Number(s.opacity) < 1, still: s.animationName === 'none' };
      });
      h.expect(look.moved && look.faint && look.still, `a still lantern shows no change: ${JSON.stringify(look)}`);
      await page.locator('.rt-backto').click();
      await spot(page, 'shelf');
      await page.locator('.rt-shelf', { hasText: 'could not be read' }).waitFor();
      h.expect(!await page.locator('.rt-shelf', { hasText: 'Draw a shadow ally' }).count(),
        'unreadable art reads as no allies');
      await page.locator('.rt-backto').click();
      await spot(page, 'gallery');
      await page.locator('.rt-gallery', { hasText: 'Some drawings could not be read' }).waitFor();
      h.expect(JSON.stringify((await stored(h, page)).hung) === JSON.stringify(hung),
        'unreadable art took drawings down');
      ok(h, errors);
    } finally {
      await ctx.close();
    }
  },

  async 'retreat-find-keeps-search-on-back'(h) {
    const now = Date.now();
    const today = dayOf(now);
    const near = addDays(today, -40);
    const far = addDays(today, -400);
    const entry = (day, note) => ({ day, emotions: {}, urges: {}, note, updatedAt: now - 1e6 });
    const diary = { [near]: entry(near, 'Walked by the lighthouse.'), [far]: entry(far, 'The lighthouse in fog.') };
    const { ctx, page, errors } = await h.open(seeded(h, undefined, { diary }), '?mute', NARROW);
    const title = () => page.locator('.dq-today .dq-chip-t').textContent();
    try {
      await h.reachHub(page);
      await page.locator('.dq-tile', { hasText: 'Diary card' }).click();
      await route(page, 'diary');
      await button(page, 'Find a word').click();
      await route(page, 'find');
      await page.getByRole('searchbox', { name: 'Search words' }).fill('lighthouse');
      const rows = page.locator('.rt-results [data-day]');
      await page.waitForFunction(() => document.querySelectorAll('.rt-results [data-day]').length === 2);
      h.expect((await rows.nth(1).textContent()).includes(far.slice(0, 4)), 'a day from another year has no year');
      await page.locator(`.rt-results [data-day="${near}"]`).click();
      await route(page, 'day');
      h.expect(await title() === label(near), 'Find opened another day');
      const trail = await page.evaluate(() => location.href + JSON.stringify(history.state));
      h.expect(!trail.includes('lighthouse'), 'the search words went into the address or history');
      await page.goBack();
      await route(page, 'find');
      h.expect(await page.getByRole('searchbox', { name: 'Search words' }).inputValue() === 'lighthouse',
        'Back lost the search');
      await focusOn(page, `.rt-results [data-day="${near}"]`);
      await page.goForward();
      await route(page, 'day');
      await page.goBack();
      await route(page, 'find');

      const earlier = button(page, 'Earlier week');
      for (let i = 0; i < 80 && await earlier.isEnabled(); i++) await earlier.click();
      h.expect(!await earlier.isEnabled(), 'the weeks go on past the first day');
      const days = await page.locator('.rt-weekdays [data-day]').evaluateAll((b) => b.map((x) => x.dataset.day));
      h.expect(days.length && days.every((d) => d >= far), `the first week lists days before the diary: ${days}`);
      await page.locator(`.rt-weekdays [data-day="${far}"]`).click();
      await route(page, 'day');
      h.expect(await title() === label(far), 'a day in an old week opened today');
      await page.goBack();
      await route(page, 'find');
      await focusOn(page, `.rt-weekdays [data-day="${far}"]`);
      ok(h, errors);
    } finally {
      await ctx.close();
    }
  },
};
