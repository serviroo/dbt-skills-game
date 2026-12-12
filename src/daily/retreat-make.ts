import { MODULES, MODULE_ORDER, SKILL, SKILLS } from '../content/dbt';
import {
  GALLERY, GALLERY_PROMPTS, PATH, PATH_SPOTS, RETREAT, WRITE_PROMPTS, type Spot,
} from '../content/retreat';
import { artStore, type DrawingMeta } from './artstore';
import { prepImage } from './art-image';
import { thumbImg } from './art-cards';
import { canvasBlob } from './ink';
import { pageHead, wholeText } from './page-head';
import { reading } from './reading';
import { storyStore } from './storystore';
import { btn, focusWhole, h, keptWhole, p, shareOrSave, typo } from './ui';
import { LIMITS, missingSpaces, toggleWall, walkAt, wallDrawings, type PathStep } from './retreat-store';
import { isSkillId } from './store';
import { uid } from './retreat-play';
import type { Ctx, Part } from './retreat';

const nameOf = (m: DrawingMeta) => m.name?.trim() || GALLERY.untitled;

async function wallpaper(id: string, key: string) {
  const rec = await artStore(key).get(id);
  const art = rec && (await prepImage(rec));
  if (!art) return null;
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
  const img = await createImageBitmap(art);
  try {
    const s = Math.min(900 / img.width, 1300 / img.height);
    const w = img.width * s;
    const hh = img.height * s;
    g.drawImage(img, (c.width - w) / 2, (c.height - hh) / 2, w, hh);
  } finally {
    img.close();
  }
  return canvasBlob(c, 'image/png');
}

export function galleryPart(c: Ctx): Part {
  const { app, rs, visit } = c;
  const key = app.store.key;
  const art = artStore(key);
  let all: DrawingMeta[] = [];
  let failed = false;
  let roll = Math.floor(Math.random() * GALLERY_PROMPTS.length);
  let wroll = 0;
  const idea = () => GALLERY_PROMPTS[roll % GALLERY_PROMPTS.length];
  const wall = h('ul', { class: 'rt-wall' });
  const grid = h('ul', { class: 'rt-art' });
  const note = h('div', {});
  let alive = true;
  let busy = false;
  const hang = (m: DrawingMeta) => {
    if (failed) return visit.toast(GALLERY.cantRead);
    rs.change((r, at) => {
      const next = toggleWall(r.hung, all, m, at);
      if (!next) {
        const free = note.querySelector('button');
        if (free) focusWhole(free);
        else visit.toast(GALLERY.full);
        return false;
      }
      r.hung = next;
    });
  };
  const once = (job: () => Promise<void>, fail: string) => async () => {
    if (busy) return;
    busy = true;
    try {
      await job();
    } catch {
      if (alive) visit.toast(fail);
    } finally {
      busy = false;
    }
  };
  const paper = (m: DrawingMeta) => once(async () => {
    const blob = await wallpaper(m.id, key);
    if (!alive) return;
    if (!blob) return visit.toast(GALLERY.cantRead);
    const r = await shareOrSave(blob, 'lantern-wallpaper.png', 'image/png');
    if (alive && r !== 'cancelled') visit.toast(GALLERY.made);
  }, GALLERY.cantRead)();
  const write = (m: DrawingMeta) => once(async () => {
    const ss = storyStore(key);
    const { story, first } = await ss.create(GALLERY.writeStart);
    await ss.setDrawing(story.id, first.id, m.id);
    if (alive) visit.go({ name: 'write', id: story.id, ch: first.id });
  }, GALLERY.writeFail)();
  const card = (m: DrawingMeta, onWall: boolean, on = true) => {
    const t = nameOf(m);
    const b = btn(on ? GALLERY.unhang(t) : GALLERY.hang(t), () => hang(m), { kind: 'link' });
    b.setAttribute('aria-pressed', String(on));
    const item = `${onWall ? 'w' : 'a'}${m.id}`;
    return keptWhole(h('li', { class: `rt-artcard${onWall ? ' is-hung' : ''}`, 'data-item': item },
      h('figure', { class: 'rt-frame', 'data-paper': m.kind },
        thumbImg(app, m, t), h('figcaption', { text: typo(t) })),
      onWall ? null : b,
      onWall ? btn(GALLERY.wallpaper, () => void paper(m), { kind: 'link', aria: GALLERY.wallpaperOf(t) }) : null,
      onWall ? btn(GALLERY.write, () => void write(m), { kind: 'link', aria: GALLERY.writeOf(t) }) : null,
      onWall ? b : null));
  };
  const start = btn(GALLERY.draw, () => app.go({ name: 'draw', kind: 'today' }, { hand: idea() }),
    { kind: 'primary', ic: 'brush' });
  let turn = 0;
  const draw = () => {
    const had = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const atNote = note.contains(had);
    const item = had?.closest('[data-item]')?.getAttribute('data-item');
    const label = had?.getAttribute('aria-label');
    const shown = art.visible(all);
    const on = wallDrawings(rs.data.hung, all).filter((m) => shown.includes(m));
    wall.replaceChildren(...(on.length
      ? on.map((m) => card(m, true))
      : [h('li', { class: 'dq-small', text: GALLERY.wallNone })]));
    const none = h('li', { class: 'dq-small', text: GALLERY.none });
    grid.replaceChildren(...(shown.length ? shown.map((m) => card(m, false, on.includes(m))) : [none]));
    const spaces = !failed && !rs.locked && missingSpaces(rs.data.hung, all);
    note.replaceChildren();
    if (failed) note.append(p(GALLERY.cantRead, 'dq-small'));
    else if (spaces) {
      const offered = turn;
      note.append(btn(GALLERY.free(spaces.count), () => {
        if (offered === turn) void load(spaces);
      }, { kind: 'quiet' }));
    }
    if (atNote) {
      const available = failed ? null : grid.querySelector<HTMLButtonElement>('[aria-pressed=false]');
      focusWhole(note.querySelector('button') ?? available ?? start);
    } else if (had && !had.isConnected && item) {
      const at = (x: string) => wall.querySelector(`[data-item="${CSS.escape(x)}"]`)
        ?? grid.querySelector(`[data-item="${CSS.escape(x)}"]`);
      const btns = [...((at(item) ?? at(`a${item.slice(1)}`))?.querySelectorAll<HTMLElement>('button') ?? [])];
      focusWhole(btns.find((x) => x.getAttribute('aria-label') === label) ?? btns[0] ?? start);
    }
  };
  const load = async (spaces?: ReturnType<typeof missingSpaces>) => {
    const mine = ++turn;
    note.querySelector('button')?.setAttribute('aria-disabled', 'true');
    const read = reading(art);
    const list = await art.list(true).catch(() => null);
    if (mine !== turn || !alive) return;
    if (!list || read.failed()) {
      failed = true;
      return draw();
    }
    if (spaces && rs.change((r, at) => rs.locked ? false : spaces.release(r, at, list))) return;
    failed = false;
    all = list;
    draw();
  };
  const refresh = () => void load();
  refresh();
  const offArt = art.onChange(refresh);
  const offMine = rs.onChange(refresh);
  const prompt = h('p', { class: 'rt-prompt', 'aria-live': 'polite' });
  const wprompt = h('p', { class: 'rt-prompt', 'aria-live': 'polite' });
  const showPrompt = () => {
    const drawing = typo(idea());
    const writing = typo(WRITE_PROMPTS[wroll % WRITE_PROMPTS.length]);
    if (prompt.textContent !== drawing) prompt.textContent = drawing;
    if (wprompt.textContent !== writing) wprompt.textContent = writing;
  };
  showPrompt();
  const offPrompt = app.store.onChange(showPrompt);
  return {
    el: h('div', { class: 'rt-gallery' },
      pageHead(GALLERY.title, GALLERY.sub),
      h('h2', { class: 'dq-label', text: GALLERY.wall }), note, wall,
      h('section', { class: 'rt-prompts' },
        h('h2', { class: 'dq-label', text: GALLERY.prompt }), prompt,
        h('div', { class: 'dq-actions' },
          start,
          btn(GALLERY.another, () => { roll++; showPrompt(); }, { kind: 'quiet', ic: 'shuffle' })),
        h('h2', { class: 'dq-label', text: GALLERY.story }), wprompt,
        h('div', { class: 'dq-actions' },
          btn(GALLERY.another, () => { wroll++; showPrompt(); }, { kind: 'quiet', ic: 'shuffle' }))),
      h('h2', { class: 'dq-label', text: GALLERY.all }), grid),
    stop: () => {
      alive = false;
      offArt();
      offMine();
      offPrompt();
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
  let undo = 0;
  const known = (s: PathStep) => (s.kind === 'skill' ? isSkillId(s.ref) : PATH_SPOTS.includes(s.ref as Spot));
  const title = (s: PathStep) => (!known(s) ? PATH.gone
    : s.kind === 'skill' ? typo(SKILL[s.ref].sl) : RETREAT.spots[s.ref as Spot].t);
  const set = (edit: (steps: PathStep[]) => PathStep[] | null) => rs.change((r, at) => {
    const steps = edit([...r.path.steps]);
    if (!steps) return false;
    const step = walkAt(r);
    let w = steps.findIndex((x) => x.id === r.path.steps[step]?.id);
    if (steps.length && step === r.path.steps.length) w = steps.length;
    else if (w < 0 && step < steps.length) w = step;
    r.path = { steps, at };
    if (w !== r.walk.step) r.walk = { step: w, at };
  });
  const move = (id: string, by: number) => set((s) => {
    const i = s.findIndex((x) => x.id === id);
    if (i < 0 || !s[i + by]) return null;
    [s[i], s[i + by]] = [s[i + by], s[i]];
    return s;
  });
  const add = (kind: PathStep['kind'], ref: string) => {
    if (rs.sync().path.steps.length >= LIMITS.path) return visit.toast(PATH.full);
    set((s) => (s.length < LIMITS.path ? [...s, { id: uid('p'), kind, ref }] : null));
  };
  let showStop: 'walk' | 'undo' | null = null;
  const walkTo = (target: 'start' | 'next' | 'stop' | PathStep) => {
    rs.change((r, at) => {
      const steps = r.path.steps;
      let step = -1;
      if (target === 'start') step = 0;
      else if (target === 'next') step = Math.min(r.walk.step + 1, steps.length);
      else if (target !== 'stop') {
        step = steps.findIndex((s) => s.id === target.id);
        if (step < 0) return false;
      }
      showStop = target === 'stop' && walkAt(r) === steps.length ? null : 'walk';
      r.walk = { step, at };
    });
    showStop = null;
  };
  const walkOn = () => walkTo('next');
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
    const choice = h('span', { class: 'rt-choice', 'aria-hidden': 'true' });
    const control = h('div', { class: 'dq-input rt-picker' }, choice, sel);
    const reveal = () => {
      if (document.activeElement === sel) control.scrollIntoView({ block: 'nearest' });
    };
    const show = () => {
      wholeText(choice, sel.selectedOptions[0].text);
      reveal();
    };
    sel.addEventListener('focus', reveal);
    sel.addEventListener('input', show);
    show();
    return h('div', { class: 'dq-field rt-pick', 'data-item': `add-${kind}` },
      h('label', { for: sel.id, class: 'dq-label', text: kind === 'skill' ? PATH.pickSkill : PATH.pickSpot }),
      control,
      btn(kind === 'skill' ? PATH.addSkill : PATH.addSpot, () => add(kind, sel.value),
        { kind: 'quiet', ic: 'plus' }));
  };
  const adds = h('details', { class: 'rt-adds' },
    h('summary', { class: 'dq-btn dq-btn--quiet', text: PATH.add }), picker('skill'), picker('spot'));
  const walking = () => {
    const { steps } = rs.data.path;
    const at = walkAt(rs.data);
    if (at >= steps.length) {
      return h('section', { class: 'rt-walkcard', 'aria-label': PATH.start },
        p(PATH.end, 'dq-text'),
        h('div', { class: 'dq-actions' },
          btn(PATH.again, () => walkTo('start'), { kind: 'quiet' }),
          btn(PATH.stop, () => walkTo('stop'), { kind: 'link' })));
    }
    const s = steps[at];
    return h('section', { class: 'rt-walkcard', 'aria-label': PATH.start },
      h('p', { class: 'dq-small', text: PATH.stepOf(at + 1, steps.length) }),
      h('h2', { class: 'rt-walk-t', text: title(s) }),
      h('div', { class: 'dq-actions' },
        known(s) ? btn(PATH.open, () => openStep(s), { kind: 'primary' }) : null,
        btn(PATH.next, walkOn, { kind: 'quiet' }),
        btn(PATH.skip, walkOn, { kind: 'link' }),
        btn(PATH.stop, () => {
          visit.toast(PATH.stopped);
          walkTo('stop');
        }, { kind: 'link' })));
  };
  const draw = () => {
    const had = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const item = had?.closest('[data-item]')?.getAttribute('data-item');
    const label = had?.getAttribute('aria-label');
    const { steps } = rs.data.path;
    const step = walkAt(rs.data);
    box.replaceChildren(
      step >= 0 ? walking() : '',
      steps.length
        ? h('ol', { class: 'rt-steps' }, ...steps.map((s, i) => {
          const t = title(s);
          return h('li', { class: `rt-step${step === i ? ' is-now' : ''}`, 'data-item': s.id },
            h('span', { class: 'rt-step-k', text: s.kind === 'skill' ? PATH.skill : PATH.spot }),
            h('span', { class: 'rt-step-t', text: t }),
            s.kind === 'skill' && met.has(s.ref) ? h('span', { class: 'rt-step-met', text: PATH.met }) : null,
            step === i ? null : btn(step < 0 ? PATH.startHere : PATH.goHere, () => walkTo(s),
              { kind: 'link', aria: step < 0 ? PATH.here(t) : PATH.goTo(t), cls: 'rt-step-go' }),
            h('span', { class: 'rt-step-b' },
              i ? btn('', () => move(s.id, -1), { kind: 'ghost', ic: 'up', aria: PATH.up(t), cls: 'rt-ic' }) : null,
              i < steps.length - 1
                ? btn('', () => move(s.id, 1), { kind: 'ghost', ic: 'down', aria: PATH.down(t), cls: 'rt-ic' })
                : null,
              btn('', () => set((x) => x.filter((y) => y.id !== s.id)),
                { kind: 'ghost', ic: 'close', aria: PATH.remove(t), cls: 'rt-ic' })));
        }))
        : h('div', {}, p(PATH.empty, 'dq-text'), p(PATH.suggestion, 'dq-small'),
          btn(PATH.suggest, () => set((x) => (x.length ? null : suggestion())),
            { kind: 'primary', cls: 'rt-suggest' })),
      steps.length && step < 0 ? btn(PATH.start, () => walkTo('start'), { kind: 'primary', cls: 'rt-start' }) : '',
      steps.length < LIMITS.path ? adds : p(PATH.full, 'dq-small'),
      steps.length ? btn(PATH.clear, () => rs.change((was, mine) => {
        if (!was.path.steps.length) return false;
        const back = { steps: was.path.steps, step: walkAt(was) };
        was.path = { steps: [], at: mine };
        was.walk = { step: -1, at: mine };
        visit.toast(PATH.cleared, {
          label: PATH.undo,
          focusAfter: () => box.querySelector<HTMLElement>('.rt-walkcard button, .rt-start'),
          end: () => {
            if (undo === mine) undo = 0;
          },
          run: () => {
            undo = 0;
            rs.change((r, at) => {
              if (r.path.at !== mine || r.path.steps.length) {
                visit.toast(PATH.moved);
                return false;
              }
              r.path = { steps: back.steps, at };
              r.walk = { step: back.step, at };
              if (back.step >= 0) showStop = 'undo';
            });
            showStop = null;
          },
        });
        undo = mine;
      }), { kind: 'link', cls: 'rt-clear' }) : '',
    );
    const card = box.querySelector('.rt-walkcard');
    if (showStop === 'walk' && !card) {
      const start = box.querySelector<HTMLElement>('.rt-start');
      if (start) focusWhole(start);
    } else if (!showStop && had && adds.isConnected && adds.contains(had)) focusWhole(had);
    else if (!showStop && had && !had.isConnected) {
      const row = item ? box.querySelector(`[data-item="${CSS.escape(item)}"]`) : null;
      const btns = [...(row?.querySelectorAll<HTMLElement>('button') ?? [])];
      const to = btns.find((x) => x.getAttribute('aria-label') === label) ?? btns[0]
        ?? box.querySelector<HTMLElement>('.rt-walkcard button, .rt-suggest, .rt-start, summary');
      if (to) focusWhole(to);
    }
    if (!card) return;
    const action = card.querySelector('button')!;
    const reveal = () => {
      app.pin();
      card.firstElementChild!.scrollIntoView({ block: 'nearest' });
      action.scrollIntoView({ block: 'nearest' });
    };
    if (showStop === 'walk') action.focus({ preventScroll: true });
    if (showStop) reveal();
    if (step < steps.length) action.addEventListener('focus', () => {
      if (action.matches(':focus-visible')) reveal();
    });
  };
  let path = JSON.stringify([rs.data.path, rs.data.walk]);
  const off = rs.onChange(() => {
    const next = JSON.stringify([rs.data.path, rs.data.walk]);
    if (path === next) return;
    path = next;
    if (undo && (rs.data.path.at !== undo || rs.data.path.steps.length)) {
      undo = 0;
      visit.toast(PATH.moved);
    }
    draw();
  });
  draw();
  return { el: h('div', { class: 'rt-pathpart' }, pageHead(PATH.title, PATH.sub), box), stop: off };
}
