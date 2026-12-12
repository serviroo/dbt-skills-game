import sharp from 'sharp';
import { screenshot } from './harness.mjs';
import { hyphens } from './story-names-spoken.e2e.mjs';

export async function entrance(page, selector) {
  await page.waitForFunction((s) => {
    const screen = document.querySelector(s)?.closest('.dq-view > *');
    return screen && !screen.inert && !screen.getAnimations().some((a) =>
      Number.isFinite(a.effect?.getComputedTiming().endTime) && (a.pending || a.playState === 'running'));
  }, selector, { timeout: 10000 });
}

export async function textFits(h, page, selector, count) {
  await page.evaluate(() => document.fonts.ready);
  const labels = await page.locator(selector).evaluateAll((nodes) => nodes.map((e) => {
    const box = e.closest('button, .rt-picker, figure, .rt-ally').getBoundingClientRect();
    const range = document.createRange();
    const words = document.createTreeWalker(e, NodeFilter.SHOW_TEXT);
    const rects = [];
    for (let t = words.nextNode(); t; t = words.nextNode()) {
      for (const word of t.data.matchAll(/\S+/g)) {
        range.setStart(t, word.index);
        range.setEnd(t, word.index + word[0].length);
        rects.push(...range.getClientRects());
      }
    }
    const fits = rects.length && rects.every((r) => r.left >= box.left - 1 && r.right <= box.right + 1
      && r.top >= box.top - 1 && r.bottom <= box.bottom + 1 && r.width > 0);
    const visible = e.checkVisibility({ opacityProperty: true, visibilityProperty: true });
    const inside = box.left >= 0 && box.right <= innerWidth;
    const target = box.width >= 44 && box.height >= 44;
    return { label: e.textContent, fits, visible, inside, target };
  }));
  h.expect(labels.length === count && labels.every((l) => l.fits && l.visible && l.inside && l.target),
    `${selector}: expected ${count}, got ${JSON.stringify(labels)}`);
}

export async function activePicker(h, page, id, title) {
  const state = await page.locator(id).evaluate((select) => {
    const field = select.parentElement;
    const style = getComputedStyle(field);
    const ring = parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset);
    const r = field.getBoundingClientRect();
    const bar = document.querySelector('.dq-top').getBoundingClientRect().bottom;
    const { offsetLeft, offsetTop, width, height } = visualViewport;
    const fits = r.top - ring >= Math.max(bar, offsetTop) && r.bottom + ring <= offsetTop + height
      && r.left - ring >= offsetLeft && r.right + ring <= offsetLeft + width;
    return { fits, top: r.top, bottom: r.bottom, ring, focus: select === document.activeElement,
      outline: style.outlineStyle, choice: field.querySelector('.rt-choice').textContent,
      selected: select.selectedOptions[0].text };
  });
  h.expect(state.focus && state.fits && state.ring > 0 && state.outline !== 'none'
    && state.choice === title && state.selected === title, JSON.stringify(state));
  await textFits(h, page, '.rt-picker:focus-within .rt-choice', 1);
}

export async function readable(h, page, scope) {
  const issues = await hyphens(page, scope);
  h.expect(!issues.length, issues.join('\n'));
}

export async function kitFits(h, page) {
  const cut = await page.locator('.rt-senses').evaluate((kit) => {
    const box = kit.closest('.rt-sensespart').getBoundingClientRect();
    const fields = 'button, input, label, p, .rt-kit-i, .rt-kit-t';
    return [...kit.querySelectorAll(fields)].filter((e) => {
      const r = e.getBoundingClientRect();
      return r.left < Math.max(0, box.left - 1) || r.right > Math.min(innerWidth, box.right + 1)
        || e.scrollWidth > e.clientWidth + 1 || (e.matches('button, input') && (r.width < 44 || r.height < 44));
    }).map((e) => [e.className, e.textContent, e.getBoundingClientRect().right]);
  });
  h.expect(!cut.length, `kit overflow: ${JSON.stringify(cut)}`);
}

export async function pond(h, page) {
  const ripples = await page.locator('.rt-pic svg').evaluate((svg) => {
    const water = svg.querySelector('ellipse').getBoundingClientRect();
    const dx = (x) => (x - water.left) * 2 / water.width - 1;
    return [...svg.querySelectorAll('.rt-shimmer')].map((e) => {
      const r = e.getBoundingClientRect();
      const dy = (r.top - water.top) * 2 / water.height - 1;
      return Math.hypot(Math.max(Math.abs(dx(r.left)), Math.abs(dx(r.right))), dy);
    });
  });
  h.expect(ripples.length && ripples.every((radius) => radius < 1), `reflection outside pond: ${ripples}`);
}

export async function moteLight(h, page) {
  const image = await screenshot(page.locator('.rt-gl-mote').first());
  const { data, info } = await sharp(image).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const pixel = (x) => (Math.floor(info.height / 2) * info.width + Math.floor(info.width * x)) * info.channels;
  const center = pixel(0.5);
  const halo = pixel(0.75);
  h.expect(data[center + 1] > 180 && data[halo + 2] > data[pixel(0.96) + 2] + 25
    && data[halo + 2] > data[halo], 'the drifting light needs a bright core and a fading halo');
}

export async function stillWeather(h, page, kind) {
  const scene = await page.locator('.rt-pic .rt-scene-svg').evaluate((svg, weather) => {
    const box = svg.getBoundingClientRect();
    const positions = (s) => [...svg.querySelectorAll(s)].map((e) => {
      const r = e.getBoundingClientRect();
      return [Math.round(r.left - box.left) / box.width, Math.round(r.top - box.top) / box.height];
    });
    const drops = positions(`.rt-fall--${weather} :is(line, path, circle)`);
    const cells = new Set(drops.map(([x, y]) => Math.floor(x * 4) + 4 * Math.floor(y * 4)));
    const flies = positions('.rt-fly').map(([x]) => x);
    return { cells: cells.size, span: Math.max(...flies) - Math.min(...flies), drops,
      still: !svg.getAnimations({ subtree: true }).length };
  }, kind);
  h.expect(scene.still && scene.cells >= 10 && scene.span > 0.1,
    `${kind} in ${scene.cells} of 16 areas, firefly spread ${scene.span}, still ${scene.still}`);
  return JSON.stringify(scene.drops);
}

export async function captions(h, page, selector, count) {
  await page.waitForFunction(([s, n]) => {
    const pics = [...document.querySelectorAll(`${s} img`)];
    return pics.length === n && pics.every((img) => img.complete && img.naturalWidth);
  }, [selector, count]);
  await textFits(h, page, `${selector} :is(figcaption, .rt-ally-n)`, count);
  const clashes = await page.locator(selector).evaluateAll((cards) => cards.flatMap((card) => {
    const img = card.querySelector('img');
    const image = img.getBoundingClientRect();
    const name = card.querySelector('figcaption, .rt-ally-n');
    const caption = name.getBoundingClientRect();
    const frame = name.parentElement.getBoundingClientRect();
    const actions = [...card.querySelectorAll('button')];
    return image.width && Math.abs(image.height - image.width * img.naturalHeight / img.naturalWidth) < 1
      && image.bottom <= caption.top && caption.bottom <= frame.bottom
      && actions.every((b) => b.getBoundingClientRect().top >= frame.bottom) ? [] : [name.textContent];
  }));
  h.expect(!clashes.length, `art, name and controls run together: ${clashes.join(', ')}`);
}

export async function currentStop(h, page, action) {
  const state = await page.locator('.rt-walkcard').evaluate((card) => {
    const top = document.querySelector('.dq-top').getBoundingClientRect().bottom;
    const title = card.querySelector('h2') ?? card.querySelector('p');
    const button = card.querySelector('button');
    const rect = button.getBoundingClientRect();
    return { action: button.textContent.trim(), focused: button === document.activeElement,
      visible: title.getBoundingClientRect().top >= top && rect.top >= top && rect.bottom <= innerHeight };
  });
  h.expect(state.action === action && state.focused && state.visible, `expected ${action}: ${JSON.stringify(state)}`);
}

export async function directions(h, page, still) {
  const text = await page.locator('.rt-glidepart .dq-pagesub').innerText();
  const step = /Rise or Sink/.test(text);
  const hold = /Hold to rise, let go to sink/.test(text);
  h.expect(step === still && hold !== still && text.includes('There is nowhere to get to.'), text);
}

export async function stillFrames(h, page) {
  await page.evaluate(() => {
    window.rtFrames = 0;
    const count = () => ++window.rtFrames < 20 && requestAnimationFrame(count);
    requestAnimationFrame(count);
  });
  await h.poll(page, () => page.evaluate(() => window.rtFrames), (n) => n >= 20,
    'the page drew no frames with motion off', { timeout: 5000 });
}

export async function discovery(h, page, spot) {
  const title = await page.locator('.rt-find-t').innerText();
  const empty = title === await spot.getAttribute('aria-label');
  const picture = await spot.locator('svg').evaluate((svg) => {
    const box = svg.getBoundingClientRect();
    return box.width >= 44 && box.height >= 44 && svg.getBBox().width > 20
      && svg.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  });
  const name = empty ? 'Only water and light here. That is worth seeing too.' : title;
  h.expect(picture && await spot.getAttribute('aria-description') === name, `no picture for ${name}`);
  if (empty) h.expect(await page.locator('.rt-find .dq-text').innerText() === name, 'the empty pool lost its line');
  else await page.locator('.rt-found-i', { hasText: name }).waitFor();
}
