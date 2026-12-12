import { FINDS, FLOAT, GLIDE, POOL, RETREAT, SENSES, SENSES_KIT, type Sense } from '../content/retreat';
import { onFrame } from './clock';
import { pageHead } from './page-head';
import { btn, chip, field, focusWhole, h, keptWhole, p, segmented, typo } from './ui';
import { LIMITS, type KitItem } from './retreat-store';
import { hash, scatter } from './retreat-scene';
import { cover, poolWater, reveal } from './tide-pool';
import type { Ctx, Part } from './retreat';

const SPOTS_N = 6;
export const uid = (k: string) => `${k}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
const live = () => h('p', { class: 'dq-small rt-live', 'aria-live': 'polite' });

export function poolPart(c: Ctx): Part {
  let round = 0;
  const shown = h('div', { class: 'rt-find', 'aria-live': 'polite' });
  const found = h('ul', { class: 'rt-found' });
  const water = h('div', { class: 'rt-pool' });
  const list = () => {
    const ids = new Set(c.rs.data.found);
    const have = FINDS.filter((f) => ids.has(f.id));
    found.replaceChildren(...(have.length
      ? have.map((f) => h('li', { class: 'rt-found-i', text: f.t }))
      : [h('li', { class: 'dq-small', text: POOL.none })]));
  };
  const draw = () => {
    water.replaceChildren(h('div', { class: 'rt-pool-bg', 'aria-hidden': 'true', html: poolWater }));
    for (let i = 0; i < SPOTS_N; i++) {
      const k = (x: string) => scatter(`${round}:${i}${x}`);
      const row = Math.floor(i / 3);
      const variant = (i + row + round) % 3;
      const tile = h('span', { class: 'rt-pool-c', 'aria-hidden': 'true', html: cover(variant, k('w') < 0.5) });
      const b = h('button', {
        type: 'button',
        class: 'rt-pool-s',
        'aria-label': POOL.look(i + 1),
        onclick: () => {
          const f = FINDS[Math.floor(k('f') * (FINDS.length + 3))] ?? null;
          tile.innerHTML = reveal(f?.id);
          b.setAttribute('aria-pressed', 'true');
          b.setAttribute('aria-description', f?.t ?? POOL.empty);
          shown.replaceChildren(
            h('p', { class: 'rt-find-t', text: f ? f.t : POOL.look(i + 1) }),
            p(f ? f.d : POOL.empty, 'dq-text'),
          );
          if (f) c.rs.change((r) => void (r.found.includes(f.id) || r.found.push(f.id)));
          list();
        },
      }, tile);
      b.setAttribute('aria-pressed', 'false');
      b.style.left = `${17 + (i % 3) * 29 + Math.floor(k('x') * 9)}%`;
      b.style.top = `${30 + row * 34 + Math.floor(k('y') * 7)}%`;
      water.append(b);
    }
  };
  draw();
  list();
  return {
    el: h('div', { class: 'rt-poolpart' },
      pageHead(POOL.title, POOL.sub),
      water,
      shown,
      btn(POOL.lookAgain, () => {
        round++;
        shown.replaceChildren();
        draw();
      }, { kind: 'quiet' }),
      h('h2', { class: 'dq-label', text: POOL.found }),
      found),
  };
}

export function glidePart(c: Ctx): Part {
  const W = 320;
  const H = 200;
  let y = H / 2;
  let vy = 0;
  let up = false;
  let near = 0;
  const motes = [0, 1, 2].map((i) => ({ x: W + i * 120, y: 40 + i * 50, close: false }));
  const lamp = '<g class="rt-gl-lamp"><circle r="16" class="rt-gl-halo"/>'
    + '<rect x="-6" y="-9" width="12" height="16" rx="3"'
    + ' class="rt-gl-body"/><circle r="4" class="rt-gl-core"/></g>';
  const glow = '<defs><radialGradient id="rt-mote-light"><stop offset=".16" stop-color="#e6f1ff"/>'
    + '<stop offset=".24" stop-color="#7b3fe4" stop-opacity=".8"/>'
    + '<stop offset="1" stop-color="#7b3fe4" stop-opacity="0"/></radialGradient></defs>';
  const dots = motes.map(() => '<circle r="10" class="rt-gl-mote" fill="url(#rt-mote-light)"/>').join('');
  const stage = h('div', {
    class: 'rt-glide',
    role: 'img',
    'aria-label': GLIDE.label,
    html: `<svg viewBox="0 0 ${W} ${H}"><path d="M0 170 Q80 160 160 172 T320 166 V200 H0 Z" class="rt-gl-sea"/>`
      + `${glow}${dots}${lamp}</svg>`,
  });
  const g = stage.querySelector('.rt-gl-lamp')!;
  const ms = [...stage.querySelectorAll('.rt-gl-mote')];
  const say = live();
  const put = () => {
    g.setAttribute('transform', `translate(110 ${y.toFixed(1)})`);
    motes.forEach((m, i) => {
      ms[i].setAttribute('cx', m.x.toFixed(1));
      ms[i].setAttribute('cy', m.y.toFixed(1));
    });
  };
  const touch = () => {
    for (const m of motes) {
      const close = Math.abs(m.x - 110) < 18 && Math.abs(m.y - y) < 18;
      if (close && !m.close) {
        near++;
        say.textContent = typo(GLIDE.motes(near));
      }
      m.close = close;
    }
  };
  let last = 0;
  let off: (() => void) | null = null;
  const tick = (t: number) => {
    const dt = last ? Math.min(0.05, t - last) : 0;
    last = t;
    vy += (up ? -160 : 70) * dt;
    vy *= 0.96;
    y = Math.max(20, Math.min(150, y + vy * dt));
    if (y === 20 || y === 150) vy = 0;
    for (const m of motes) {
      m.x -= 40 * dt;
      if (m.x < -10) {
        m.x = W + 10;
        m.y = 30 + hash(`${t}`) * 110;
      }
    }
    touch();
    put();
  };
  const step = (by: number) => {
    y = Math.max(20, Math.min(150, y + by));
    for (const m of motes) m.x = m.x - 30 < -10 ? W : m.x - 30;
    touch();
    put();
  };
  put();
  const hold = h('button', { type: 'button', class: 'dq-btn dq-btn--primary rt-hold' },
    h('span', { class: 'dq-btn-t', text: GLIDE.hold }));
  const press = (on: boolean) => (e: Event) => {
    if (e instanceof KeyboardEvent && e.key !== ' ' && e.key !== 'Enter') return;
    if (e instanceof KeyboardEvent) e.preventDefault();
    up = on;
  };
  hold.addEventListener('pointerdown', press(true));
  hold.addEventListener('keydown', press(true));
  for (const k of ['pointerup', 'pointercancel', 'pointerleave', 'keyup', 'blur']) {
    hold.addEventListener(k, press(false));
  }
  const steps = h('div', {}, p(GLIDE.still, 'dq-small'), h('div', { class: 'dq-actions' },
    btn(GLIDE.rise, () => step(-24), { kind: 'quiet' }), btn(GLIDE.sink, () => step(24), { kind: 'quiet' })));
  const controls = h('div', {});
  const head = pageHead(GLIDE.title, GLIDE.sub);
  const guidance = head.querySelector('.dq-pagesub')!;
  const fit = () => {
    const still = c.app.reduced();
    const next = still ? steps : hold;
    if (controls.firstChild === next) return;
    const had = controls.contains(document.activeElement);
    off?.();
    off = null;
    up = false;
    vy = 0;
    last = 0;
    guidance.textContent = typo(still ? GLIDE.stepSub : GLIDE.sub);
    if (!still) off = onFrame(tick);
    controls.replaceChildren(next);
    if (had) focusWhole(controls.querySelector('button')!);
  };
  fit();
  const offMotion = c.app.onMotion(fit);
  return {
    el: h('div', { class: 'rt-glidepart' }, head, stage, controls, say),
    stop: () => {
      offMotion();
      off?.();
      off = null;
      up = false;
    },
  };
}

export function floatPart(c: Ctx): Part {
  const f = field(FLOAT.field, { max: LIMITS.text, lines: 2 });
  const sky = h('div', { class: 'rt-float', 'aria-hidden': 'true' });
  const say = live();
  const again = btn(FLOAT.again, () => {
    again.classList.add('is-hidden');
    f.input.focus();
  }, { kind: 'quiet', cls: 'is-hidden' });
  const go = btn(FLOAT.go, () => {
    const had = f.input.value.trim();
    f.input.value = '';
    const l = h('span', { class: 'rt-float-l' },
      h('span', { class: 'rt-float-core' }), h('span', { class: 'rt-float-w', text: had ? ' ' : '' }));
    sky.replaceChildren(l);
    say.textContent = typo(had ? FLOAT.gone : FLOAT.blank);
    again.classList.remove('is-hidden');
  }, { kind: 'primary' });
  const el = h('div', { class: 'rt-floatpart' },
    pageHead(FLOAT.title, FLOAT.sub), sky, f.el, h('div', { class: 'dq-actions' }, go, again), say);
  return { el };
}

const ordered = (kit: KitItem[], s: Sense) =>
  kit.filter((k) => k.sense === s).sort((a, b) => a.place - b.place || a.at - b.at || (a.id < b.id ? -1 : 1));

export function sensesPart(c: Ctx): Part {
  let sense: Sense = SENSES[0];
  let walking = -1;
  const box = h('div', { class: 'rt-senses' });
  const add = (text: string) => {
    const t = text.trim().slice(0, LIMITS.text);
    if (!t) return false;
    if (c.rs.sync().kit.length >= LIMITS.kit) {
      c.visit.toast(SENSES_KIT.full);
      return false;
    }
    c.rs.change((r, at) => {
      const place = (ordered(r.kit, sense).pop()?.place ?? 0) + 1;
      r.kit.push({ id: uid('k'), sense, text: t, at, place });
    });
    return true;
  };
  const up = (id: string) => {
    c.rs.change((r, at) => {
      const list = ordered(r.kit, sense);
      const i = list.findIndex((k) => k.id === id);
      if (i < 1) return;
      [list[i - 1], list[i]] = [list[i], list[i - 1]];
      const place = new Map(list.map((k, j) => [k.id, j + 1]));
      r.kit = r.kit.map((k) => {
        const to = place.get(k.id);
        return to !== undefined && to !== k.place ? { ...k, place: to, at } : k;
      });
    });
  };
  const remove = (k: KitItem) => c.rs.remove('kit', k, (undo) => {
    if (!undo) return c.visit.toast(RETREAT.listChanged);
    c.visit.toast(SENSES_KIT.removed, {
      label: SENSES_KIT.undo,
      run: () => {
        if (!undo()) c.visit.toast(RETREAT.undoChanged);
      },
      focusAfter: () => {
        const row = box.querySelector(`[data-item="${CSS.escape(k.id)}"]`);
        row?.scrollIntoView({ block: 'nearest' });
        return row?.querySelector('button')
          ?? box.querySelector<HTMLElement>('.rt-walk-t, .rt-walk button, [role=radio][aria-checked=true]');
      },
    });
  });
  const entry = (k: KitItem) => keptWhole(h('span', { class: 'rt-kit-t', text: k.text }));
  const edit = () => {
    const list = ordered(c.rs.data.kit, sense);
    const f = field(SENSES_KIT.ask[sense], { max: LIMITS.text });
    const submit = () => {
      const typed = f.input.value;
      f.input.value = '';
      if (!add(typed)) f.input.value = typed;
      box.querySelector<HTMLInputElement>('.dq-input')?.focus();
    };
    f.input.addEventListener('keydown', (e) => (e as KeyboardEvent).key === 'Enter' && submit());
    return h('div', { class: 'rt-sense' },
      list.length
        ? h('ul', { class: 'rt-kit' }, ...list.map((k, i) => h('li', { class: 'rt-kit-i', 'data-item': k.id },
          entry(k), h('span', { class: 'rt-kit-tools' },
            i ? btn('', () => up(k.id), { kind: 'ghost', ic: 'up', aria: SENSES_KIT.up(k.text), cls: 'rt-ic' }) : null,
            btn('', () => remove(k), { kind: 'ghost', ic: 'close', aria: SENSES_KIT.remove(k.text), cls: 'rt-ic' })))))
        : p(SENSES_KIT.none, 'dq-small'),
      h('div', { class: 'dq-addrow' }, f.el, btn(SENSES_KIT.add, submit, { kind: 'quiet', ic: 'plus' })),
      h('p', { class: 'dq-label', text: SENSES_KIT.ideasLabel }),
      h('div', { class: 'rt-ideas' }, ...SENSES_KIT.ideas[sense].map((t) => chip(t, () => add(t)))),
    );
  };
  const walk = () => {
    if (walking >= SENSES.length) {
      return h('div', { class: 'rt-walk' }, p(SENSES_KIT.finished, 'dq-text'),
        btn(SENSES_KIT.done, () => { walking = -1; draw(true); }, { kind: 'primary' }));
    }
    const s = SENSES[walking];
    const list = ordered(c.rs.data.kit, s);
    return h('div', { class: 'rt-walk' },
      h('p', { class: 'dq-small', text: SENSES_KIT.step(walking + 1, SENSES.length) }),
      h('h2', { class: 'rt-walk-t', tabindex: -1, text: SENSES_KIT.names[s] }),
      list.length ? h('ul', { class: 'rt-kit' }, ...list.map((k) => h('li', { class: 'rt-kit-i' }, entry(k))))
        : p(SENSES_KIT.empty, 'dq-text'),
      h('div', { class: 'dq-actions' },
        walking ? btn(SENSES_KIT.prev, () => { walking--; draw(true); }, { kind: 'quiet' }) : null,
        btn(walking === SENSES.length - 1 ? SENSES_KIT.done : SENSES_KIT.next, () => {
          walking++;
          draw(true);
        }, { kind: 'primary' })));
  };
  const draw = (focus = false) => {
    const had = document.activeElement;
    const input = box.querySelector<HTMLInputElement>('.dq-input');
    const typed = input?.value ?? '';
    const at = had instanceof HTMLElement ? had.closest('[data-item]')?.getAttribute('data-item') : null;
    const was = [...box.querySelectorAll('[data-item]')].findIndex((x) => x.getAttribute('data-item') === at);
    box.replaceChildren(walking >= 0 ? walk() : h('div', {},
      segmented(SENSES_KIT.title, [...SENSES], sense, (v) => {
        sense = v as Sense;
        draw();
      }, { labels: SENSES.map((s) => SENSES_KIT.names[s]), cls: 'rt-seg' }),
      edit(),
      btn(SENSES_KIT.use, () => { walking = 0; draw(true); }, { kind: 'quiet', cls: 'rt-use' })));
    const next = box.querySelector<HTMLInputElement>('.dq-input');
    if (next) next.value = typed;
    if (next && had === input) next.focus();
    else if (focus) box.querySelector<HTMLElement>('.rt-walk-t, .rt-walk .dq-btn, .rt-use')?.focus();
    else if (had && !had.isConnected && at) {
      const rows = box.querySelectorAll('[data-item]');
      const row = box.querySelector(`[data-item="${CSS.escape(at)}"]`) ?? rows[Math.min(was, rows.length - 1)];
      const to = row?.querySelector('button') ?? next;
      if (to) focusWhole(to);
    } else if (had && !had.isConnected) box.querySelector<HTMLElement>('[role=radio][aria-checked=true]')?.focus();
  };
  const off = c.rs.onChange(() => draw());
  draw();
  return { el: h('div', { class: 'rt-sensespart' }, pageHead(SENSES_KIT.title, SENSES_KIT.sub), box), stop: off };
}
