import { SKILL } from '../content/dbt';
import { FIND } from '../content/retreat';
import type { App, Route, ScreenOut, Visit } from './app';
import { icon } from './art';
import { dayLabel } from './lines';
import { pageHead } from './page-head';
import { addDays, dayKey, isSkillId, type Ev, type State } from './store';
import { btn, field, h, typo } from './ui';

interface FindKept {
  q: string;
  off: number;
  day: string | null;
  from: 'results' | 'week';
}

// how far back the diary and Print a week go: a week, or to the day the save, its diary or its skills began if that is
// earlier, so every day Pick a day lists opens
export const firstDay = (s: State, today: string) => [
  addDays(today, -6), dayKey(s.created), ...Object.keys(s.diary),
  ...s.events.filter((e) => isSkillId(e.skill)).map((e) => e.day),
].reduce((a, b) => (b < a ? b : a));

const fold = (s: string) => s.toLocaleLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

export function findScreen(app: App, _route: Route, visit: Visit): ScreenOut {
  const st = app.store;
  const today = st.today();
  const first = firstDay(st.state, today);
  const label = (d: string) => (d.slice(0, 4) === today.slice(0, 4) ? dayLabel(d) : `${dayLabel(d)} ${d.slice(0, 4)}`);
  const byDay = new Map<string, Ev[]>();
  for (const e of st.state.events) if (isSkillId(e.skill)) byDay.set(e.day, [...byDay.get(e.day) ?? [], e]);
  const kept = visit.again ? (visit.kept as FindKept | undefined) : undefined;
  let q = kept?.q ?? '';
  let off = kept?.off ?? 0;
  let opened: string | null = kept?.day ?? null;
  let from = kept?.from ?? 'results';
  const open = (d: string, list: FindKept['from']) => {
    opened = d;
    from = list;
    app.go({ name: 'day' }, d === today ? {} : { hand: d });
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
    onclick: () => open(d, list),
  }, h('span', { class: 'dq-dayrow-d', text: label(d) }), h('span', { class: 'dq-dayrow-w', text: extra }),
  h('span', { class: 'dq-dayrow-c', html: icon('chev') }));

  const results = h('div', { class: 'rt-results', 'aria-live': 'polite' });
  const search = () => {
    const w = fold(q.trim());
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
    results.replaceChildren(
      h('p', { class: 'dq-small', text: hits.length ? FIND.count(hits.length) : FIND.none }),
      hits.length
        ? h('ul', { class: 'dq-dayrows' },
          ...hits.map(([d, t]) => h('li', { 'data-item': d }, dayBtn(d, t, 'results'))))
        : '',
    );
  };
  const f = field(FIND.field, {
    value: q,
    type: 'search',
    max: 80,
    oninput: (v) => {
      q = v;
      search();
    },
  });

  const week = h('section', { class: 'rt-week', 'aria-label': FIND.week });
  const monday = (d: string) => {
    const [y, m, n] = d.split('-').map(Number);
    return addDays(d, -((new Date(Date.UTC(y, m - 1, n)).getUTCDay() + 6) % 7));
  };
  const drawWeek = (focus?: string) => {
    const start = addDays(monday(today), off * 7);
    const days = Array.from({ length: 7 }, (_, i) => addDays(start, i)).filter((d) => d <= today && d >= first);
    const later = btn(FIND.nextWeek, () => {
      off++;
      drawWeek('.rt-week-later');
    }, { kind: 'link', ic: 'chev', cls: 'rt-week-later' });
    later.disabled = off >= 0;
    const earlier = btn(FIND.prevWeek, () => {
      off--;
      drawWeek('.rt-week-earlier');
    }, { kind: 'link', ic: 'back', cls: 'rt-week-earlier' });
    earlier.disabled = start <= first;
    week.replaceChildren(
      h('h2', { class: 'dq-label', text: off ? FIND.weekOf(label(start)) : FIND.thisWeek }),
      h('div', { class: 'dq-actions' },
        earlier,
        later,
        off ? btn(FIND.thisWeek, () => { off = 0; drawWeek('.rt-week-earlier'); }, { kind: 'link' }) : null),
      h('ul', { class: 'dq-dayrows rt-weekdays' }, ...days.map((d) => {
        const has = holds(d);
        return h('li', { 'data-item': d }, dayBtn(d, has.length ? has.join(', ') : FIND.nothing, 'week'));
      })),
    );
    if (focus) week.querySelector<HTMLElement>(focus)?.focus();
  };
  search();
  drawWeek();
  return {
    el: h('div', { class: 'dq-page rt-search' }, pageHead(FIND.title, FIND.sub), f.el, results, week),
    title: FIND.title,
    mode: 'sub',
    keep: (): FindKept => ({ q, off, day: opened, from }),
    after: () => {
      if (!kept?.day) return;
      const sel = `[data-day="${kept.day}"]`;
      const [mine, other] = kept.from === 'week' ? [week, results] : [results, week];
      (mine.querySelector<HTMLElement>(sel) ?? other.querySelector<HTMLElement>(sel))?.focus();
    },
  };
}
