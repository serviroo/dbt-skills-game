import { MODULES, MODULE_ORDER, SKILLS, type ModuleId } from '../content/dbt';
import { TITLES } from '../content/roster-lines';
import {
  GARDEN, LETTERS, LOOKS, RETREAT, SHELF, SKY, SPOTS, WEATHERS, type Spot,
} from '../content/retreat';
import type { App, Place, Route, ScreenOut, Visit } from './app';
import { mothSVG } from './art';
import { artStore, type DrawingMeta } from './artstore';
import { thumbImg } from './art-cards';
import { pageHead } from './page-head';
import { reading } from './reading';
import { btn, h, keptWhole, p, panel, redrawn, segmented, typo } from './ui';
import { retreatStore, type Retreat } from './retreat-store';
import { hash, sceneSVG } from './retreat-scene';
import { earnedTitles } from './wave2';
import { floatPart, glidePart, poolPart, sensesPart } from './retreat-play';
import { musicPart } from './retreat-music';
import { galleryPart, pathPart } from './retreat-make';

export type RetreatStoreT = ReturnType<typeof retreatStore>;
export interface Ctx {
  app: App;
  visit: Visit;
  rs: RetreatStoreT;
  open(spot: Spot): void;
}
export interface Part {
  el: HTMLElement;
  stop?(): void;
}

const GROUPS: [keyof typeof RETREAT.groups, Spot[]][] = [
  ['grow', ['garden', 'sky', 'shelf']],
  ['play', ['pool', 'glide', 'float', 'senses']],
  ['make', ['music', 'gallery', 'path']],
];

const isSpot = (x: unknown): x is Spot => SPOTS.includes(x as Spot);
const met = (app: App) => app.store.derived().collection;
const practised = (app: App, id: string) =>
  app.store.state.events.filter((e) => e.k === 'skill' && e.skill === id).length;
const go = (app: App, id: string) => app.go({ name: 'skill', id });
const walking = (r: Retreat) => r.walk.step >= 0 && r.walk.step < r.path.steps.length;

function scene(app: App, r: Retreat, id: string) {
  const svg = sceneSVG({
    look: r.view.look,
    weather: r.view.weather,
    met: met(app),
    finds: r.found.length,
    loops: r.loops.length,
    kit: r.kit.length,
    path: { steps: r.path.steps.length, at: walking(r) ? r.walk.step : -1 },
    id,
  });
  const label = RETREAT.sceneLabel(RETREAT.looks[r.view.look], RETREAT.weathers[r.view.weather]);
  return h('div', { class: 'rt-window', role: 'img', 'aria-label': label, html: svg });
}

export function retreatWindow(app: App) {
  const rs = retreatStore(app.store);
  rs.sync();
  const view = redrawn(() => homePanel(app, rs.data), () => null);
  const off = rs.onChange(view.update);
  return { el: view.node, sync: view.update, off };
}

function homePanel(app: App, r: Retreat) {
  const fresh = !r.view.at && !r.kit.length && !r.loops.length && !r.path.steps.length && !r.found.length;
  const n = met(app).size;
  return panel(
    { title: RETREAT.home.t, cls: 'rt-home', label: RETREAT.home.t },
    h('button', {
      type: 'button', class: 'rt-home-pic', 'aria-label': RETREAT.home.t, onclick: () => app.go({ name: 'retreat' }),
    },
      scene(app, r, 'home')),
    p(fresh ? RETREAT.home.first : RETREAT.home.back, 'dq-text rt-home-t'),
    n ? p(RETREAT.homeSky(n), 'dq-small') : null,
    walking(r) ? p(RETREAT.homeWalk(r.walk.step + 1, r.path.steps.length), 'dq-small') : null,
    btn(RETREAT.home.step, () => app.go({ name: 'retreat' }), { kind: 'quiet', cls: 'rt-home-go' }),
  );
}

function plant(on: boolean, seed: string) {
  const lean = Math.floor(hash(seed) * 9) - 4;
  const svg = on
    ? `<svg viewBox="0 0 40 48" aria-hidden="true"><path d="M20 46 Q${20 + lean} 30 ${20 + lean} 18" class="rt-stem"/>`
      + '<path d="M20 36 q-9 -2 -11 -9 q8 0 11 7" class="rt-leaf"/>'
      + '<path d="M20 30 q9 -2 11 -9 q-8 0 -11 7" class="rt-leaf"/>'
      + `<circle cx="${20 + lean}" cy="14" r="8" class="rt-halo"/>`
      + `<circle cx="${20 + lean}" cy="14" r="4.5" class="rt-bloom"/></svg>`
    : '<svg viewBox="0 0 40 48" aria-hidden="true"><ellipse cx="20" cy="44" rx="9" ry="3" class="rt-soil"/>'
      + '<circle cx="20" cy="41" r="2.5" class="rt-seed"/></svg>';
  return h('span', { class: `rt-plant${on ? ' is-on' : ''}`, html: svg });
}

function gardenPart(c: Ctx): Part {
  const seen = met(c.app);
  let mod: ModuleId = MODULE_ORDER[0];
  const bed = h('div', { class: 'rt-bed' });
  const draw = () => {
    const list = SKILLS.filter((s) => s.module === mod);
    const on = list.filter((s) => seen.has(s.id)).length;
    bed.replaceChildren(
      h('p', { class: 'dq-small rt-bed-n', text: GARDEN.bed(on) }),
      h('ul', { class: 'rt-plants' }, ...list.map((s) => {
        const n = practised(c.app, s.id);
        const lit = seen.has(s.id);
        return h('li', {}, h('button', { type: 'button', class: 'rt-plantbtn', onclick: () => go(c.app, s.id) },
          plant(lit, s.id),
          h('span', { class: 'rt-plant-t', text: typo(s.sl) }),
          h('span', { class: 'rt-plant-r', text: typo(s.real) }),
          h('span', { class: 'rt-plant-s', text: lit ? (n ? GARDEN.times(n) : s.minutes) : GARDEN.seed }),
        ));
      })),
      seen.size ? '' : p(GARDEN.none, 'dq-small'),
    );
  };
  const pick = segmented(GARDEN.title, MODULE_ORDER, mod, (v) => {
    mod = v as ModuleId;
    draw();
  }, { labels: MODULE_ORDER.map((m) => MODULES[m].name), cls: 'rt-seg' });
  draw();
  return { el: h('div', { class: 'rt-garden' }, pageHead(GARDEN.title, GARDEN.sub), pick, bed) };
}

const COLS = 5;

function skyPart(c: Ctx): Part {
  const seen = met(c.app);
  const groups = MODULE_ORDER.map((m) => {
    const list = SKILLS.filter((s) => s.module === m);
    const rows = Math.ceil(list.length / COLS);
    const pts = list.map((s, i) => {
      const row = Math.floor(i / COLS);
      const col = row % 2 ? COLS - 1 - (i % COLS) : i % COLS;
      const x = Math.max(0, Math.min(1, (col + (hash(s.id) - 0.5) * 0.2) / (COLS - 1))) * 100;
      const y = ((row + 0.5 + (hash(`${s.id}y`) - 0.5) * 0.3) / rows) * 100;
      return { s, x, y, lit: seen.has(s.id) };
    });
    const lines = pts.slice(1).map((q, i) => `<line x1="${pts[i].x}" y1="${pts[i].y}" x2="${q.x}" y2="${q.y}"`
      + `${pts[i].lit && q.lit ? ' class="is-lit"' : ''}/>`).join('');
    const detail = h('div', { class: 'rt-star-d', role: 'status' }, p(SKY.pick, 'dq-small'));
    const show = (s: (typeof list)[number], lit: boolean) => detail.replaceChildren(
      h('p', { class: 'rt-star-n', text: typo(s.sl) }),
      p(`${typo(s.real)}. ${lit ? SKY.lit : SKY.dim}`, 'dq-small'),
      btn(SKY.open, () => go(c.app, s.id), { kind: 'quiet', cls: 'rt-star-go' }));
    const stars = pts.map(({ s, x, y, lit }, i) => {
      const b = h('button', {
        type: 'button',
        class: `rt-star-b${lit ? ' is-lit' : ''}`,
        tabindex: i ? -1 : 0,
        'aria-pressed': 'false',
        'aria-label': `${typo(s.sl)}, ${typo(s.real)}. ${lit ? SKY.lit : SKY.dim}`,
        onclick: () => {
          stars.forEach((x) => {
            x.setAttribute('aria-pressed', String(x === b));
            x.tabIndex = x === b ? 0 : -1;
          });
          show(s, lit);
        },
      }, h('span', { class: 'rt-star-dot', 'aria-hidden': 'true' }));
      b.style.left = `calc(22px + (100% - 44px) * ${x / 100})`;
      b.style.top = `${y}%`;
      return b;
    });
    const field = h('div', { class: 'rt-const-f' },
      h('div', {
        class: 'rt-const-l',
        'aria-hidden': 'true',
        html: `<svg viewBox="0 0 100 100" preserveAspectRatio="none">${lines}</svg>`,
      }),
      ...stars);
    field.style.setProperty('--rows', String(rows));
    field.addEventListener('keydown', (e) => {
      const k = e.key;
      const by = k === 'ArrowRight' || k === 'ArrowDown' ? 1 : k === 'ArrowLeft' || k === 'ArrowUp' ? -1 : 0;
      const at = stars.indexOf(e.target as HTMLButtonElement);
      if (!by || at < 0) return;
      e.preventDefault();
      const to = stars[(at + by + stars.length) % stars.length];
      stars.forEach((b) => (b.tabIndex = b === to ? 0 : -1));
      to.focus();
    });
    const on = pts.filter((x) => x.lit).length;
    return h('section', { class: 'rt-const', 'aria-label': MODULES[m].name },
      h('h2', { class: 'rt-const-t', text: MODULES[m].name }),
      h('p', { class: 'dq-small', text: GARDEN.bed(on) }),
      field,
      detail);
  });
  return { el: h('div', { class: 'rt-sky' }, pageHead(SKY.title, SKY.sub), p(SKY.hint, 'dq-small'), ...groups) };
}

function letter(c: Ctx, id: keyof typeof LETTERS, read: boolean) {
  const l = LETTERS[id];
  const body = h('div', { class: 'rt-letter is-hidden', role: 'document' },
    ...l.lines.map((t) => h('p', { class: 'rt-letter-l', text: typo(t) })),
    h('p', { class: 'rt-letter-from', text: typo(l.from) }));
  const badge = read ? null : h('span', { class: 'rt-new', text: SHELF.unread });
  const toggle = btn(SHELF.read, () => {
    const opening = body.classList.toggle('is-hidden') === false;
    toggle.setAttribute('aria-expanded', String(opening));
    toggle.querySelector('.dq-btn-t')!.textContent = typo(opening ? SHELF.close : SHELF.read);
    if (opening && !c.rs.data.read.includes(id)) {
      c.rs.change((r) => void (r.read.includes(id) || r.read.push(id)));
      badge?.remove();
    }
  }, { kind: 'link' });
  toggle.setAttribute('aria-expanded', 'false');
  return h('div', { class: 'rt-letterbox' }, badge, toggle, body);
}

function shelfPart(c: Ctx): Part {
  const read = new Set(c.rs.data.read);
  const titles = earnedTitles(c.app.store);
  const allies = h('ul', { class: 'rt-allies' });
  const alliesNote = p('', 'dq-small');
  const art = artStore(c.app.store.key);
  let turn = 0;
  const load = () => {
    const at = ++turn;
    const reads = reading(art);
    const say = (t: string) => {
      if (at !== turn) return;
      alliesNote.textContent = typo(t);
      alliesNote.hidden = !t;
    };
    art.shown().then((all: DrawingMeta[]) => {
      if (at !== turn) return;
      if (reads.failed()) return say(SHELF.cantRead);
      const mine = all.filter((m) => m.kind === 'ally');
      say(mine.length ? '' : SHELF.noAllies);
      allies.replaceChildren(...mine.map((m) => h('li', { class: 'rt-ally' },
        thumbImg(c.app, m, m.name || SHELF.allies),
        keptWhole(h('span', { class: 'rt-ally-n', text: m.name || '' })))));
    }, () => say(SHELF.cantRead));
  };
  load();
  const off = art.onChange(load);
  const company = h('div', { class: 'rt-company' },
    h('div', { class: 'rt-moth', html: mothSVG({ size: 96 }) }),
    h('div', {},
      h('p', { class: 'rt-company-n', text: typo('{companion}') }),
      letter(c, 'companion', read.has('companion'))));
  return {
    el: keptWhole(h('div', { class: 'rt-shelf' },
      pageHead(SHELF.title, SHELF.sub),
      panel({ title: SHELF.company, cls: 'rt-shelf-p' }, company),
      panel({ title: SHELF.titles, cls: 'rt-shelf-p' },
        titles.length
          ? h('ul', { class: 'rt-titles' }, ...titles.map((x) => h('li', { class: 'rt-title' },
            h('span', { class: 'rt-title-n', text: typo(TITLES[x.id].name) }), letter(c, x.id, read.has(x.id)))))
          : p(SHELF.noTitles, 'dq-small')),
      panel({ title: SHELF.allies, cls: 'rt-shelf-p' }, allies, alliesNote))),
    stop: () => { turn++; off(); },
  };
}

const PARTS: Record<Spot, (c: Ctx) => Part> = {
  garden: gardenPart,
  sky: skyPart,
  shelf: shelfPart,
  pool: poolPart,
  glide: glidePart,
  float: floatPart,
  senses: sensesPart,
  music: musicPart,
  gallery: galleryPart,
  path: pathPart,
};

function revealItem(root: HTMLElement, action: HTMLButtonElement, caption: Element) {
  if (document.activeElement !== action || !action.matches(':focus-visible')) return;
  const view = getComputedStyle(root);
  const top = parseFloat(view.scrollPaddingTop);
  const bar = top - parseFloat(view.getPropertyValue('--top-shade'));
  const vv = window.visualViewport;
  const visible = vv ? vv.offsetTop + vv.height : innerHeight;
  const bottom = Math.min(root.clientHeight - parseFloat(view.scrollPaddingBottom), visible);
  const style = getComputedStyle(action);
  const ring = Math.max(0, parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset));
  const button = action.getBoundingClientRect();
  const label = caption.getBoundingClientRect();
  const first = Math.min(label.top, button.top - ring);
  const last = Math.max(label.bottom, button.bottom + ring);
  const fits = last - first <= bottom - bar;
  const start = fits ? first : button.top - ring;
  const end = fits ? last : button.bottom + ring;
  const above = Math.max(bar, Math.min(top, bottom - (end - start)));
  if (start < above) root.scrollTop += Math.floor(start - above);
  else if (end > bottom) root.scrollTop += Math.ceil(Math.min(end - bottom, start - above));
}

export function retreatScreen(app: App, route: Route, visit: Visit): ScreenOut {
  const rs = retreatStore(app.store);
  const body = h('div', { class: 'rt-body' });
  const el = h('div', { class: 'dq-page rt' }, body);
  let inset = 0;
  let space = 0;
  const fitToast = (height: number) => {
    inset = height;
    if (space > inset) {
      const { scrollHeight, scrollTop, clientHeight } = app.root;
      const below = Math.max(0, Math.floor(scrollHeight - scrollTop - clientHeight));
      space = scrollTop > 0 ? space - below : 0;
    }
    space = Math.max(space, inset);
    el.style.paddingBottom = `${space}px`;
  };
  const trim = () => {
    if (space > inset) fitToast(inset);
  };
  const reveal = ({ target }: FocusEvent) => {
    if (!(target instanceof HTMLButtonElement) || !el.contains(target)) return;
    const row = target.closest('[data-item]');
    const caption = row?.querySelector('.rt-kit-t, .rt-loop .dq-btn-t, .rt-step-t, figcaption');
    if (caption) queueMicrotask(() => revealItem(app.root, target, caption));
  };
  app.root.addEventListener('focusin', reveal);
  app.root.addEventListener('scroll', trim);
  let part: Part | null = null;
  let spot: Spot | null = null;
  let off: (() => void) | null = null;
  const notice = h('p', { class: 'dq-small rt-notice', role: 'status' });
  const tell = () => {
    const t = rs.locked ? RETREAT.locked : rs.saving ? '' : RETREAT.unsaved;
    notice.textContent = t && typo(t);
    notice.hidden = !t;
  };
  const offNotice = rs.onChange(tell);
  const stop = () => {
    part?.stop?.();
    part = null;
    off?.();
    off = null;
  };
  const home = () => {
    const r = rs.sync();
    const pic = h('div', { class: 'rt-pic' }, scene(app, r, 'room'));
    const set = (k: 'look' | 'weather', v: string) => rs.change((x, at) => {
      x.view = { ...x.view, [k]: v, at };
    });
    const segs = () => [
      segmented(RETREAT.view, [...LOOKS], rs.data.view.look, (v) => set('look', String(v)),
        { labels: LOOKS.map((l) => RETREAT.looks[l]), cls: 'rt-seg' }),
      segmented(RETREAT.weather, [...WEATHERS], rs.data.view.weather, (v) => set('weather', String(v)),
        { labels: WEATHERS.map((w) => RETREAT.weathers[w]), cls: 'rt-seg' }),
    ];
    const walkBar = () => {
      const { walk, path } = rs.data;
      return walking(rs.data) ? h('div', { class: 'rt-walkbar' },
        p(RETREAT.homeWalk(walk.step + 1, path.steps.length), 'dq-small'),
        btn(RETREAT.spots.path.t, () => open('path', true), { kind: 'quiet' })) : document.createTextNode('');
    };
    const controls = h('div', { class: 'rt-controls' }, ...segs());
    let bar = walkBar();
    off = rs.onChange(() => {
      pic.replaceChildren(scene(app, rs.data, 'room'));
      const i = [...controls.querySelectorAll('button')].indexOf(document.activeElement as HTMLButtonElement);
      controls.replaceChildren(...segs());
      if (i >= 0) controls.querySelectorAll('button')[i]?.focus();
      const had = bar.contains(document.activeElement);
      const next = walkBar();
      bar.replaceWith(next);
      bar = next;
      if (!had) return;
      (next instanceof HTMLElement ? next.querySelector('button') : el.querySelector<HTMLElement>('.rt-spot'))?.focus();
    });
    return h('div', { class: 'rt-room' },
      pageHead(RETREAT.title, RETREAT.sub),
      notice,
      pic,
      controls,
      bar,
      h('nav', { class: 'rt-places', 'aria-label': RETREAT.places }, ...GROUPS.map(([g, spots]) =>
        h('section', { class: 'rt-group' }, h('h2', { class: 'rt-group-t', text: RETREAT.groups[g] }),
          h('ul', { class: 'rt-spots' }, ...spots.map((s) => h('li', {}, h('button', {
            type: 'button', class: `rt-spot rt-spot--${s}`, 'data-spot': s, onclick: () => open(s, true),
          }, h('span', { class: 'rt-spot-t', text: RETREAT.spots[s].t }),
          h('span', { class: 'rt-spot-s', text: RETREAT.spots[s].s })))))))));
  };
  const open = (to: Place | undefined, mark: boolean, focus = true) => {
    stop();
    space = 0;
    fitToast(inset);
    const next = isSpot(to) ? to : null;
    const from = spot;
    spot = next;
    const ctx: Ctx = { app, visit, rs, open: (s) => open(s, true) };
    if (next) {
      part = PARTS[next](ctx);
      body.replaceChildren(
        btn(RETREAT.backTo, () => open('room', true), { kind: 'link', ic: 'back', cls: 'rt-backto' }),
        notice,
        part.el,
      );
    } else body.replaceChildren(home());
    tell();
    if (mark) visit.mark(next ?? 'room');
    if (!focus) return;
    const head = next ? part!.el.querySelector<HTMLElement>('[data-focus]') : null;
    if (head) {
      head.tabIndex = -1;
      app.root.scrollTop = 0;
      head.focus({ preventScroll: true });
    } else if (from) body.querySelector<HTMLElement>(`[data-spot="${from}"]`)?.focus();
  };
  const first = isSpot(route.name === 'retreat' ? route.at : undefined) ? (route as { at: Spot }).at : undefined;
  open(visit.again ? visit.at : first, false, visit.again);
  return {
    el,
    title: RETREAT.title,
    mode: 'sub',
    fitToast,
    after: () => {
      if (!visit.again) visit.mark(spot ?? 'room');
    },
    silence: () => part?.stop?.(),
    leave: () => {
      app.root.removeEventListener('focusin', reveal);
      app.root.removeEventListener('scroll', trim);
      stop();
      offNotice();
    },
    moveTo: (place) => open(place, false),
  };
}
