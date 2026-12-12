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
    return { label: e.textContent, fits: fits && visible && box.left >= 0 && box.right <= innerWidth
      && box.width >= 44 && box.height >= 44 };
  }));
  h.expect(labels.length === count && labels.every((l) => l.fits), `${selector}: ${JSON.stringify(labels)}`);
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
