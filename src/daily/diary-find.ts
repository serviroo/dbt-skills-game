import { SKILL } from '../content/dbt';
import { FIND } from '../content/retreat';
import type { App, Route, ScreenOut, Visit } from './app';
import { icon } from './art';
import { dayLabel } from './lines';
import { pageHead } from './page-head';
import { firstDay } from './pages';
import { addDays, isSkillId, type Ev } from './store';
import { btn, field, h, typo } from './ui';

interface FindKept {
  q: string;
  start: string;
  first: string;
  day: string | null;
  from: 'results' | 'week';
}

const fold = (s: string) => s.toLocaleLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

export function findScreen(app: App, _route: Route, visit: Visit): ScreenOut {
  const st = app.store;
  const kept = visit.again ? (visit.kept as FindKept | undefined) : undefined;
  let today = st.today();
  let first = kept?.first ?? today;
  const label = (d: string) => (d.slice(0, 4) === today.slice(0, 4) ? dayLabel(d) : `${dayLabel(d)} ${d.slice(0, 4)}`);
  const byDay = new Map<string, Ev[]>();
  const index = () => {
    const earliest = firstDay(st.state, today);
    if (earliest < first) first = earliest;
    byDay.clear();
    for (const e of st.state.events) {
      if (!isSkillId(e.skill)) continue;
      const on = byDay.get(e.day);
      if (on) on.push(e);
      else byDay.set(e.day, [e]);
    }
  };
  index();
  let q = kept?.q ?? '';
  let opened: string | null = kept?.day ?? null;
  let from = kept?.from ?? 'results';
  const open = (d: string, list: FindKept['from']) => {
    opened = d;
    from = list;
    app.go({ name: 'day' }, { hand: d });
  };
  const rated = (d: string) => {
    const e = st.state.diary[d];
    return !!e && [...Object.values(e.emotions), ...Object.values(e.urges)].some((v) => typeof v === 'number');
  };
  const skillsOn = (d: string) => Object.keys(st.skillCodes(d, byDay.get(d) ?? []));
  const holds = (d: string) => [
    st.state.diary[d]?.note.trim() && FIND.holds.note,
    rated(d) && FIND.holds.rated,
    skillsOn(d).length && FIND.holds.skills,
  ].filter((x): x is string => !!x);
  const dayBtn = (d: string, extra: string, list: FindKept['from']) => h('button', {
    type: 'button',
    class: 'dq-dayrow rt-dayrow',
    'data-day': d,
    'aria-label': FIND.open(label(d)),
    'aria-describedby': `rt-${list}-${d}`,
    onclick: () => open(d, list),
  }, h('span', { class: 'dq-dayrow-d', text: label(d) }),
  h('span', { class: 'dq-dayrow-w', id: `rt-${list}-${d}`, text: extra }),
  h('span', { class: 'dq-dayrow-c', html: icon('chev') }));

  const results = h('div', { class: 'rt-results', 'aria-live': 'polite' });
  const search = (now = Infinity) => {
    const w = fold(q.trim());
    results.ariaBusy = null;
    if (!w) return void results.replaceChildren(h('p', { class: 'dq-small', text: FIND.blank }));
    const days = new Set([...Object.keys(st.state.diary), ...byDay.keys()]);
    const hits: [string, string][] = [];
    for (const d of [...days].filter((x) => x <= today).sort().reverse()) {
      const e = st.state.diary[d];
      const said: string[] = [];
      const note = e?.note ?? '';
      const at = fold(note).indexOf(w);
      if (at >= 0) said.push(`${at > 24 ? '…' : ''}${note.slice(Math.max(0, at - 24), at + w.length + 40).trim()}`);
      if (e) {
        for (const [k, v] of [...Object.entries(e.emotions), ...Object.entries(e.urges)]) {
          if (typeof v === 'number' && fold(k).includes(w)) said.push(`${k} ${v}`);
        }
      }
      for (const id of skillsOn(d)) {
        const s = SKILL[id];
        if (fold(s.sl).includes(w) || fold(s.real).includes(w)) said.push(typo(s.sl));
      }
      if (said.length) hits.push([d, said.join(', ')]);
    }
    const rows = (n: number) => hits.splice(0, n).map(([d, t]) => h('li', { 'data-item': d }, dayBtn(d, t, 'results')));
    const count = h('p', { class: 'dq-small', text: hits.length ? FIND.count(hits.length) : FIND.none });
    const list = hits.length ? h('ul', { class: 'dq-dayrows' }, ...rows(now)) : '';
    results.replaceChildren(count, list);
    const fill = () => {
      if (!list || !list.isConnected) return;
      list.append(...rows(now));
      results.ariaBusy = hits.length ? 'true' : null;
      if (hits.length) setTimeout(fill);
    };
    if (hits.length) {
      results.ariaBusy = 'true';
      setTimeout(fill);
    }
  };
  const f = field(FIND.field, {
    value: q,
    type: 'search',
    max: 80,
    oninput: (v) => {
      q = v;
      search(50);
    },
  });

  const week = h('section', { class: 'rt-week', 'aria-label': FIND.week });
  const monday = (d: string) => {
    const [y, m, n] = d.split('-').map(Number);
    return addDays(d, -((new Date(Date.UTC(y, m - 1, n)).getUTCDay() + 6) % 7));
  };
  let start = kept?.start ?? monday(today);
  const redraw = (box: HTMLElement, draw: () => void) => {
    const was = document.activeElement;
    const had = was instanceof HTMLElement && box.contains(was) ? was : null;
    const sel = had?.dataset.day ? `[data-day="${had.dataset.day}"]` : had && `.${[...had.classList].pop()}`;
    draw();
    if (!had || had.isConnected) return;
    const to = sel ? box.querySelector<HTMLButtonElement>(sel) : null;
    (to && !to.disabled ? to : box.querySelector<HTMLElement>('button:not(:disabled)') ?? f.input).focus();
  };
  const goWeek = (to: string) => {
    start = to;
    redraw(week, drawWeek);
  };
  const drawWeek = () => {
    const now = monday(today);
    const days = Array.from({ length: 7 }, (_, i) => addDays(start, i)).filter((d) => d <= today && d >= first);
    const later = btn(FIND.nextWeek, () => goWeek(addDays(start, 7)),
      { kind: 'link', ic: 'chev', cls: 'rt-week-later' });
    later.disabled = start >= now;
    const earlier = btn(FIND.prevWeek, () => goWeek(addDays(start, -7)),
      { kind: 'link', ic: 'back', cls: 'rt-week-earlier' });
    earlier.disabled = start <= first;
    week.replaceChildren(
      h('h2', { class: 'dq-label', text: start === now ? FIND.thisWeek : FIND.weekOf(label(start)) }),
      h('div', { class: 'dq-actions' },
        earlier,
        later,
        start === now ? null : btn(FIND.thisWeek, () => goWeek(now), { kind: 'link', cls: 'rt-week-now' })),
      h('ul', { class: 'dq-dayrows rt-weekdays' }, ...days.map((d) => {
        const has = holds(d);
        return h('li', { 'data-item': d }, dayBtn(d, has.length ? has.join(', ') : FIND.nothing, 'week'));
      })),
    );
  };
  search();
  drawWeek();
  const off = st.onChange(() => {
    today = st.today();
    index();
    redraw(results, () => search());
    redraw(week, drawWeek);
  });
  return {
    el: h('div', { class: 'dq-page rt-search' }, pageHead(FIND.title, FIND.sub), f.el, results, week),
    title: FIND.title,
    mode: 'sub',
    keep: (): FindKept => ({ q, start, first, day: opened, from }),
    leave: off,
    after: () => {
      if (!kept?.day) return;
      const sel = `[data-day="${kept.day}"]`;
      const [mine, other] = kept.from === 'week' ? [week, results] : [results, week];
      (mine.querySelector<HTMLElement>(sel) ?? other.querySelector<HTMLElement>(sel))?.focus();
    },
  };
}
