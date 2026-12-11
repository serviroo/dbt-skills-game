import { MODULES, MODULE_ORDER, SKILL, SKILLS } from '../content/dbt';
import {
  GALLERY, GALLERY_PROMPTS, PATH, PATH_SPOTS, RETREAT, SPOTS, WRITE_PROMPTS, type Spot,
} from '../content/retreat';
import { artStore, type DrawingMeta } from './artstore';
import { prepImage } from './art-image';
import { thumbImg } from './art-cards';
import { canvasBlob } from './ink';
import { pageHead } from './page-head';
import { storyStore } from './storystore';
import { btn, h, p, shareOrSave, typo } from './ui';
import { LIMITS, type PathStep } from './retreat-store';
import type { Ctx, Part } from './retreat';

const uid = (k: string) => `${k}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
const nameOf = (m: DrawingMeta) => m.name?.trim() || GALLERY.untitled;

async function wallpaper(id: string, key: string) {
  const rec = await artStore(key).get(id);
  const art = rec && (await prepImage(rec));
  if (!art) return null;
  const img = await createImageBitmap(art);
  const c = document.createElement('canvas');
  c.width = 1080;
  c.height = 2340;
  const g = c.getContext('2d');
  if (!g) return null;
  g.fillStyle = '#07080F';
  g.fillRect(0, 0, c.width, c.height);
  const glow = g.createRadialGradient(540, 1170, 60, 540, 1170, 900);
  glow.addColorStop(0, 'rgba(79,184,255,0.22)');
  glow.addColorStop(0.5, 'rgba(123,63,228,0.10)');
  glow.addColorStop(1, 'rgba(7,8,15,0)');
  g.fillStyle = glow;
  g.fillRect(0, 0, c.width, c.height);
  const s = Math.min(900 / img.width, 1300 / img.height);
  const w = img.width * s;
  const hh = img.height * s;
  g.drawImage(img, (c.width - w) / 2, (c.height - hh) / 2, w, hh);
  img.close();
  return canvasBlob(c, 'image/png');
}

export function galleryPart(c: Ctx): Part {
  const { app, rs, visit } = c;
  const key = app.store.key;
  let all: DrawingMeta[] = [];
  let failed = false;
  let roll = Math.floor(Math.random() * GALLERY_PROMPTS.length);
  let wroll = 0;
  const wall = h('ul', { class: 'rt-wall' });
  const grid = h('ul', { class: 'rt-art' });
  const note = h('div', {});
  const hung = () => rs.data.hung.ids.filter((id) => all.some((m) => m.id === id));
  const hang = (m: DrawingMeta) => {
    const on = hung();
    if (!on.includes(m.id) && on.length >= LIMITS.hung) return visit.toast(GALLERY.full);
    rs.change((r, at) => {
      const ids = r.hung.ids.filter((x) => x !== m.id && all.some((d) => d.id === x));
      r.hung = { ids: on.includes(m.id) ? ids : [...ids, m.id], at };
    });
  };
  const paper = async (m: DrawingMeta) => {
    try {
      const blob = await wallpaper(m.id, key);
      if (!blob) return visit.toast(GALLERY.cantRead);
      const r = await shareOrSave(blob, 'lantern-wallpaper.png', 'image/png');
      if (r !== 'cancelled') visit.toast(GALLERY.made);
    } catch {
      visit.toast(GALLERY.cantRead);
    }
  };
  const write = async (m: DrawingMeta) => {
    try {
      const ss = storyStore(key);
      const { story, first } = await ss.create(GALLERY.writeStart);
      await ss.setDrawing(story.id, first.id, m.id);
      app.go({ name: 'write', id: story.id, ch: first.id });
    } catch {
      visit.toast(GALLERY.writeFail);
    }
  };
  const card = (m: DrawingMeta, onWall: boolean) => {
    const t = nameOf(m);
    const on = hung().includes(m.id);
    const b = btn(on ? GALLERY.unhang(t) : GALLERY.hang(t), () => hang(m), { kind: 'link' });
    b.setAttribute('aria-pressed', String(on));
    return h('li', { class: `rt-artcard${onWall ? ' is-hung' : ''}`, 'data-item': `${onWall ? 'w' : 'a'}${m.id}` },
      h('figure', { class: 'rt-frame' }, thumbImg(app, m, t), h('figcaption', { text: typo(t) })),
      onWall ? null : b,
      onWall ? btn(GALLERY.wallpaper, () => void paper(m), { kind: 'link', aria: GALLERY.wallpaperOf(t) }) : null,
      onWall ? btn(GALLERY.write, () => void write(m), { kind: 'link', aria: GALLERY.writeOf(t) }) : null,
      onWall ? b : null);
  };
  const draw = () => {
    const had = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const item = had?.closest('[data-item]')?.getAttribute('data-item');
    const label = had?.getAttribute('aria-label');
    const ids = hung();
    wall.replaceChildren(...(ids.length
      ? ids.map((id) => card(all.find((m) => m.id === id)!, true))
      : [h('li', { class: 'dq-small', text: GALLERY.wallNone })]));
    const none = h('li', { class: 'dq-small', text: GALLERY.none });
    grid.replaceChildren(...(all.length ? all.map((m) => card(m, false)) : [none]));
    note.replaceChildren(failed ? p(GALLERY.cantRead, 'dq-small') : '');
    if (had && !had.isConnected && item) {
      const box = [wall, grid].find((l) => l.querySelector(`[data-item="${CSS.escape(item)}"]`));
      const btns = [...(box?.querySelectorAll<HTMLElement>(`[data-item="${CSS.escape(item)}"] button`) ?? [])];
      (btns.find((x) => x.getAttribute('aria-label') === label) ?? btns[0])?.focus();
    }
  };
  const load = () => artStore(key).shown().then((list) => {
    all = list;
    failed = false;
    draw();
  }, () => {
    failed = true;
    draw();
  });
  void load();
  const offArt = artStore(key).onChange(() => void load());
  const offMine = rs.onChange(draw);
  const prompt = h('p', { class: 'rt-prompt', 'aria-live': 'polite' });
  const wprompt = h('p', { class: 'rt-prompt', 'aria-live': 'polite' });
  const showPrompt = () => {
    prompt.textContent = typo(GALLERY_PROMPTS[roll % GALLERY_PROMPTS.length]);
    wprompt.textContent = typo(WRITE_PROMPTS[wroll % WRITE_PROMPTS.length]);
  };
  showPrompt();
  return {
    el: h('div', { class: 'rt-gallery' },
      pageHead(GALLERY.title, GALLERY.sub),
      note,
      h('h2', { class: 'dq-label', text: GALLERY.wall }), wall,
      h('section', { class: 'rt-prompts' },
        h('h2', { class: 'dq-label', text: GALLERY.prompt }), prompt,
        h('div', { class: 'dq-actions' },
          btn(GALLERY.draw, () => app.go({ name: 'draw', kind: 'today' }, { hand: prompt.textContent ?? '' }),
            { kind: 'primary', ic: 'brush' }),
          btn(GALLERY.another, () => { roll++; showPrompt(); }, { kind: 'quiet', ic: 'shuffle' })),
        h('h2', { class: 'dq-label', text: GALLERY.story }), wprompt,
        h('div', { class: 'dq-actions' },
          btn(GALLERY.another, () => { wroll++; showPrompt(); }, { kind: 'quiet', ic: 'shuffle' }))),
      h('h2', { class: 'dq-label', text: GALLERY.all }), grid),
    stop: () => {
      offArt();
      offMine();
    },
  };
}

const suggestion = (): PathStep[] => {
  const breath = SKILLS.find((s) => s.steps.some((x) => 'kind' in x && x.kind === 'breath')) ?? SKILLS[0];
  return [
    { id: uid('p'), kind: 'spot', ref: 'senses' },
    { id: uid('p'), kind: 'skill', ref: breath.id },
    { id: uid('p'), kind: 'spot', ref: 'float' },
  ];
};

export function pathPart(c: Ctx): Part {
  const { app, rs, visit } = c;
  const met = app.store.derived().collection;
  const box = h('div', { class: 'rt-path' });
  const known = (s: PathStep) => (s.kind === 'skill' ? !!SKILL[s.ref] : SPOTS.includes(s.ref as Spot));
  const title = (s: PathStep) => (s.kind === 'skill'
    ? (SKILL[s.ref] ? typo(SKILL[s.ref].sl) : PATH.gone)
    : (SPOTS.includes(s.ref as Spot) ? RETREAT.spots[s.ref as Spot].t : PATH.gone));
  const set = (steps: PathStep[], walk?: number) => rs.change((r, at) => {
    r.path = { steps, at };
    const w = walk ?? (r.walk.step < 0 ? -1 : Math.min(r.walk.step, steps.length));
    if (w !== r.walk.step) r.walk = { step: w, at };
  });
  const move = (i: number, by: number) => {
    const s = [...rs.data.path.steps];
    [s[i], s[i + by]] = [s[i + by], s[i]];
    set(s);
  };
  const add = (kind: PathStep['kind'], ref: string) => {
    if (rs.data.path.steps.length >= LIMITS.path) return visit.toast(PATH.full);
    set([...rs.data.path.steps, { id: uid('p'), kind, ref }]);
  };
  const walkTo = (step: number) => rs.change((r, at) => void (r.walk = { step, at }));
  const openStep = (s: PathStep) => {
    if (!known(s)) return;
    if (s.kind === 'skill') app.go({ name: 'skill', id: s.ref });
    else c.open(s.ref as Spot);
  };
  const picker = (kind: PathStep['kind']) => {
    const sel = h('select', { class: 'dq-input rt-select', id: `rt-add-${kind}` });
    if (kind === 'skill') {
      for (const m of MODULE_ORDER) {
        const g = h('optgroup', { label: MODULES[m].name });
        for (const s of SKILLS.filter((x) => x.module === m)) {
          g.append(h('option', { value: s.id, text: typo(`${s.sl} (${s.real})`) }));
        }
        sel.append(g);
      }
    } else for (const s of PATH_SPOTS) sel.append(h('option', { value: s, text: RETREAT.spots[s].t }));
    return h('div', { class: 'dq-field rt-pick', 'data-item': `add-${kind}` },
      h('label', { for: sel.id, class: 'dq-label', text: kind === 'skill' ? PATH.pickSkill : PATH.pickSpot }),
      h('div', { class: 'dq-addrow' }, sel,
        btn(kind === 'skill' ? PATH.addSkill : PATH.addSpot, () => add(kind, sel.value),
          { kind: 'quiet', ic: 'plus' })));
  };
  const walking = () => {
    const { steps } = rs.data.path;
    const at = rs.data.walk.step;
    if (at >= steps.length) {
      return h('section', { class: 'rt-walkcard', 'aria-label': PATH.start },
        p(PATH.end, 'dq-text'),
        h('div', { class: 'dq-actions' },
          btn(PATH.again, () => walkTo(0), { kind: 'quiet' }),
          btn(PATH.stop, () => walkTo(-1), { kind: 'link' })));
    }
    const s = steps[at];
    return h('section', { class: 'rt-walkcard', 'aria-label': PATH.start },
      h('p', { class: 'dq-small', text: PATH.stepOf(at + 1, steps.length) }),
      h('h2', { class: 'rt-walk-t', text: title(s) }),
      h('div', { class: 'dq-actions' },
        known(s) ? btn(PATH.open, () => openStep(s), { kind: 'primary' }) : null,
        btn(PATH.next, () => walkTo(at + 1), { kind: 'quiet' }),
        btn(PATH.skip, () => walkTo(at + 1), { kind: 'link' }),
        btn(PATH.stop, () => {
          walkTo(-1);
          visit.toast(PATH.stopped);
        }, { kind: 'link' })));
  };
  const draw = () => {
    const had = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const item = had?.closest('[data-item]')?.getAttribute('data-item');
    const label = had?.getAttribute('aria-label');
    const { steps } = rs.data.path;
    const step = rs.data.walk.step;
    box.replaceChildren(
      step >= 0 ? walking() : '',
      steps.length
        ? h('ol', { class: 'rt-steps' }, ...steps.map((s, i) => {
          const t = title(s);
          return h('li', { class: `rt-step${step === i ? ' is-now' : ''}`, 'data-item': s.id },
            h('span', { class: 'rt-step-k', text: s.kind === 'skill' ? PATH.skill : PATH.spot }),
            h('span', { class: 'rt-step-t', text: t }),
            s.kind === 'skill' && met.has(s.ref) ? h('span', { class: 'rt-step-met', text: PATH.met }) : null,
            h('span', { class: 'rt-step-b' },
              i ? btn('', () => move(i, -1), { kind: 'ghost', ic: 'up', aria: PATH.up(t), cls: 'rt-ic' }) : null,
              i < steps.length - 1
                ? btn('', () => move(i, 1), { kind: 'ghost', ic: 'down', aria: PATH.down(t), cls: 'rt-ic' })
                : null,
              btn('', () => set(steps.filter((x) => x.id !== s.id)),
                { kind: 'ghost', ic: 'close', aria: PATH.remove(t), cls: 'rt-ic' })));
        }))
        : h('div', {}, p(PATH.empty, 'dq-text'), p(PATH.suggestion, 'dq-small'),
          btn(PATH.suggest, () => set(suggestion()), { kind: 'primary', cls: 'rt-suggest' })),
      steps.length && step < 0 ? btn(PATH.start, () => walkTo(0), { kind: 'primary', cls: 'rt-start' }) : '',
      steps.length < LIMITS.path
        ? h('details', { class: 'rt-adds' },
          h('summary', { class: 'dq-btn dq-btn--quiet', text: PATH.add }), picker('skill'), picker('spot'))
        : p(PATH.full, 'dq-small'),
      steps.length ? btn(PATH.clear, () => {
        const was = steps;
        set([], -1);
        visit.toast(PATH.cleared, { label: PATH.undo, run: () => set(was) });
      }, { kind: 'link', cls: 'rt-clear' }) : '',
    );
    if (had && !had.isConnected) {
      const row = item ? box.querySelector(`[data-item="${CSS.escape(item)}"]`) : null;
      const btns = [...(row?.querySelectorAll<HTMLElement>('button') ?? [])];
      const to = btns.find((x) => x.getAttribute('aria-label') === label) ?? btns[0]
        ?? box.querySelector<HTMLElement>('.rt-walkcard button, .rt-suggest, .rt-start, summary');
      to?.focus();
    }
  };
  const open = new Set<string>();
  const offOpen = () => box.querySelectorAll('details[open]').forEach((d) => open.add(d.className));
  const off = rs.onChange(() => {
    offOpen();
    draw();
    box.querySelectorAll<HTMLDetailsElement>('details').forEach((d) => (d.open = open.has(d.className)));
    open.clear();
  });
  draw();
  return { el: h('div', { class: 'rt-pathpart' }, pageHead(PATH.title, PATH.sub), box), stop: off };
}
