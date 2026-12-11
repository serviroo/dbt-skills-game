import { SKILL } from '../content/dbt';
import { FIND } from '../content/retreat';
import type { App, Route, ScreenOut, Visit } from './app';
import { icon } from './art';
import { dayLabel } from './lines';
import { pageHead } from './page-head';
import { addDays } from './store';
import { btn, field, h, typo } from './ui';

interface FindKept {
  q: string;
  off: number;
  day: string | null;
}

const fold = (s: string) => s.toLocaleLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

export function findScreen(app: App, _route: Route, visit: Visit): ScreenOut {
  const st = app.store;
  const today = st.today();
  const kept = visit.again ? (visit.kept as FindKept | undefined) : undefined;
  let q = kept?.q ?? '';
  let off = kept?.off ?? 0;
  let opened: string | null = kept?.day ?? null;
  const open = (d: string) => {
    opened = d;
    if (d === today) app.go({ name: 'diary' });
    else app.go({ name: 'diary' }, { hand: d });
  };
  const rated = (d: string) => {
    const e = st.state.diary[d];
    return !!e && [...Object.values(e.emotions), ...Object.values(e.urges)].some((v) => typeof v === 'number');
  };
  const skillsOn = (d: string) => Object.keys(st.skillCodes(d)).filter((id) => SKILL[id]);
  const holds = (d: string) => [
    st.state.diary[d]?.note.trim() && FIND.holds.note,
    rated(d) && FIND.holds.rated,
    skillsOn(d).length && FIND.holds.skills,
  ].filter((x): x is string => !!x);
  const dayBtn = (d: string, extra: string) => h('button', {
    type: 'button',
    class: 'dq-dayrow rt-dayrow',
    'data-day': d,
    'aria-label': FIND.open(dayLabel(d)),
    onclick: () => open(d),
  }, h('span', { class: 'dq-dayrow-d', text: dayLabel(d) }), h('span', { class: 'dq-dayrow-w', text: extra }),
  h('span', { class: 'dq-dayrow-c', html: icon('chev') }));

  const results = h('div', { class: 'rt-results', 'aria-live': 'polite' });
  const search = () => {
    const w = fold(q.trim());
    if (!w) return void results.replaceChildren(h('p', { class: 'dq-small', text: FIND.blank }));
    const days = new Set([...Object.keys(st.state.diary), ...st.state.events.map((e) => e.day)]);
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
        ? h('ul', { class: 'dq-dayrows' }, ...hits.map(([d, t]) => h('li', { 'data-item': d }, dayBtn(d, t))))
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
    const days = Array.from({ length: 7 }, (_, i) => addDays(start, i)).filter((d) => d <= today);
    const later = btn(FIND.nextWeek, () => {
      off++;
      drawWeek('.rt-week-later');
    }, { kind: 'link', ic: 'chev', cls: 'rt-week-later' });
    later.disabled = off >= 0;
    week.replaceChildren(
      h('h2', { class: 'dq-label', text: off ? FIND.weekOf(dayLabel(start)) : FIND.thisWeek }),
      h('div', { class: 'dq-actions' },
        btn(FIND.prevWeek, () => {
          off--;
          drawWeek('.rt-week-earlier');
        }, { kind: 'link', ic: 'back', cls: 'rt-week-earlier' }),
        later,
        off ? btn(FIND.thisWeek, () => { off = 0; drawWeek('.rt-week-earlier'); }, { kind: 'link' }) : null),
      h('ul', { class: 'dq-dayrows rt-weekdays' }, ...days.map((d) => {
        const has = holds(d);
        return h('li', { 'data-item': d }, dayBtn(d, has.length ? has.join(', ') : FIND.nothing));
      })),
    );
    if (focus) week.querySelector<HTMLElement>(focus)?.focus();
  };
  search();
  drawWeek();
  return {
    el: h('div', { class: 'rt-find' }, pageHead(FIND.title, FIND.sub), f.el, results, week),
    title: FIND.title,
    mode: 'sub',
    keep: (): FindKept => ({ q, off, day: opened }),
    after: () => {
      if (!kept?.day) return;
      const sel = `[data-day="${kept.day}"]`;
      (results.querySelector<HTMLElement>(sel) ?? week.querySelector<HTMLElement>(sel))?.focus();
    },
  };
}
