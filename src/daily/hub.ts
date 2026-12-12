import { animate } from '../ui/anim';
import { CALM, css, WINDOW } from '../motion/tokens';
import { FEELINGS, isHeavy, MODULES, MODULE_ORDER, SKILL, STRENGTH_FEELINGS, suggestFor, type Feeling } from '../content/dbt';
import { CHECKIN, QUEST, RANKS } from '../content/daily-lines';
import type { App, Route, ScreenOut, Visit } from './app';
import { cardArtSVG, catSVG, crystalSVG, glyph, icon, mothSVG } from './art';
import { wait } from './clock';
import { breakable, btn, chip, h, holdView, keptWhole, longName, md, panel, redrawn, segmented, typo } from './ui';
import { artStore } from './artstore';
import { storyStore } from './storystore';
import { cardOf, refill, thumbImg } from './art-cards';
import { todayPrompt } from './artroom';
import { linePanel } from './lines';
import { goNext } from './moment';
import { retreatWindow } from './retreat';
import { isSkillId } from './store';
import { loadoutArt } from './widgets';
import { classRow, foilLayer, moonflower, nameRow, titleRow, titleUnlock } from './wave2';
import { cardBackArt, worn } from './wardrobe';

export function skillCard(...args: Parameters<typeof cardFace>) {
  return keptWhole(cardFace(...args));
}

function cardFace(id: string, opts: { label?: string; special?: 'comfort' | 'free'; small?: boolean } = {}) {
  const sk = SKILL[isSkillId(id) ? id : 'wise-mind'];
  const m = MODULES[sk.module];
  if (opts.special === 'comfort')
    return h(
      'div',
      { class: 'dq-cardface dq-cardface--front is-special' },
      h('div', { class: 'dq-cf-top' }, h('span', { class: 'dq-cf-mod', html: `${icon('comfort')}<span>Your inventory</span>` }), h('span', { class: 'dq-cf-min', text: '1 min' })),
      h('div', { class: 'dq-cf-art', html: cardArtSVG(null, 'comfort') }),
      h('div', { class: 'dq-cf-name', text: 'Comfort' }),
      h('div', { class: 'dq-cf-real', text: 'Add one thing that helps' }),
      h('p', { class: 'dq-cf-blurb', text: typo('A song, a hoodie, a show, a person. It shows up in the Safe Zone when you need it.') }),
      h('div', { class: 'dq-cf-foot' }),
    );
  if (opts.special === 'free')
    return h(
      'div',
      { class: 'dq-cardface dq-cardface--front is-special' },
      h('div', { class: 'dq-cf-top' }, h('span', { class: 'dq-cf-mod', html: `${icon('shadows')}<span>Your collection</span>` }), h('span', { class: 'dq-cf-min', text: 'Any' })),
      h('div', { class: 'dq-cf-art', html: cardArtSVG(null, 'shadows') }),
      h('div', { class: 'dq-cf-name', text: 'Free choice' }),
      h('div', { class: 'dq-cf-real', text: 'Any skill, or none' }),
      h('p', { class: 'dq-cf-blurb', text: typo("Every skill you've met is in your collection. Pick whichever fits today.") }),
      h('div', { class: 'dq-cf-foot' }),
    );
  return h(
    'div',
    { class: `dq-cardface dq-cardface--front dq-mod-${sk.module}` },
    h('div', { class: 'dq-cf-top' }, h('span', { class: 'dq-cf-mod', html: `${glyph(sk.module)}<span>${m.name}</span>` }), h('span', { class: 'dq-cf-min', text: sk.minutes })),
    h('div', { class: 'dq-cf-art', html: sk.art ? loadoutArt(sk.art) : cardArtSVG(sk.module) }),
    h('div', { class: `dq-cf-name ${longName(sk.sl) ? 'is-long' : ''}`, text: typo(sk.sl) }),
    h('div', { class: 'dq-cf-real', text: typo(opts.label ? `${sk.real} · ${opts.label}` : sk.real) }),
    opts.small ? null : h('p', { class: 'dq-cf-blurb', text: typo(sk.card) }),
    h('div', { class: 'dq-cf-foot' }, h('div', { class: 'dq-cf-stat', text: `${m.statName} +1` })),
  );
}

function statusPanel(app: App, toast: Visit['toast']) {
  const st = app.store;
  const { from } = app.statFrom();
  // each part shows the save as it is now: gains and choices made in another open copy land in it at once, quietly
  let d = st.derived();
  const letter = redrawn(() => {
    const r = d.rank;
    return r > 0
      ? h('span', { class: 'dq-rank-letter', text: RANKS[r] })
      : h('span', { class: 'dq-rank-mark', html: '<svg viewBox="0 0 20 30" width="20" height="30" aria-hidden="true"><path d="M10 1.5 L18.5 15 L10 28.5 L1.5 15 Z"/><path class="dq-rank-slit" d="M10 7.5 C11.4 11 11.4 19 10 22.5 C8.6 19 8.6 11 10 7.5 Z"/></svg>' });
  }, () => null);
  const name = redrawn(() => nameRow(app), () => null);
  const title = titleRow(app);
  const rank = redrawn(() => (d.rank > 0 ? h('div', { class: 'dq-kv' }, h('dt', { text: 'Rank' }), h('dd', { text: `${RANKS[d.rank]}-Rank Wanderer` })) : null), () => null);
  const xp = redrawn(() => h('div', { class: 'dq-kv' }, h('dt', { text: 'XP' }), h('dd', {}, h('span', { class: 'dq-num', text: String(d.xp) }))), () => null);
  const flower = redrawn(() => moonflower(app, toast), () => el.querySelector('.w2-moonflower'));
  const stats = redrawn(
    () =>
      h(
        'dl',
        { class: 'dq-stats', id: 'dq-stats' },
        MODULE_ORDER.map((mid) => {
          const m = MODULES[mid];
          return h('div', { class: `dq-stat dq-mod-${mid}` }, h('dt', {}, h('span', { class: 'dq-stat-ic', html: glyph(mid) }), h('span', { class: 'dq-stat-k', text: m.statName }), h('span', { class: 'dq-stat-m', text: m.name })), h('dd', { class: 'dq-stat-n dq-num', text: String(d.stats[m.stat]) }));
        }),
      ),
    () => null,
  );
  const parts = [letter, name, rank, xp, flower, stats];
  const moth = h('div', { class: 'dq-firstshadow', html: mothSVG({ size: 84 }) });
  // the companion's name, renamed in another open copy too (the art mints new ids, so it is named in place)
  const nameMoth = () => {
    moth.title = typo('{companion}, asleep');
    moth.querySelector('svg')?.setAttribute('aria-label', typo('{companion}, a small night moth, asleep'));
  };
  nameMoth();
  const el = panel(
    { title: 'Status', ic: icon('status'), cls: 'dq-status', label: 'Status' },
    h('div', { class: 'dq-hairbar', 'aria-hidden': 'true' }),
    h(
      'div',
      { class: 'dq-player' },
      h('div', { class: 'dq-crystal', 'aria-hidden': 'true', html: crystalSVG(58) }, letter.node),
      h('dl', { class: 'dq-kvs' }, name.node, title.el, classRow(), rank.node, xp.node),
      moth,
      flower.node,
    ),
    titleUnlock(app),
    h(
      'button',
      {
        type: 'button',
        class: 'dq-stats-toggle',
        'aria-expanded': 'false',
        'aria-controls': 'dq-stats',
        onclick: (e: Event) => {
          const open = el.classList.toggle('is-open');
          (e.currentTarget as HTMLElement).setAttribute('aria-expanded', String(open));
          if (open) animate(stats.node as Element, app.reduced() ? [{ opacity: 0 }, { opacity: 1 }] : [{ opacity: 0, transform: 'translateY(-6px)' }, { opacity: 1, transform: 'none' }], { duration: app.reduced() ? WINDOW.reducedFadeMs : 220, easing: 'cubic-bezier(.16,1,.3,1)' });
        },
      },
      h('span', { text: 'Stats' }),
      h('span', { class: 'dq-stats-chev', 'aria-hidden': 'true' }),
    ),
    stats.node,
  );
  // count up anything earned since the panel was last shown: drawn as they are now, the numbers start from then
  const xpEl = (xp.node as Element).querySelector<HTMLElement>('.dq-num')!;
  const grow: [HTMLElement, number, number][] = [];
  if (d.xp > from.xp) grow.push([xpEl, from.xp, d.xp]);
  for (const mid of MODULE_ORDER) {
    const s = MODULES[mid].stat;
    if (d.stats[s] > from.stats[s]) grow.push([(stats.node as Element).querySelector<HTMLElement>(`.dq-mod-${mid} .dq-stat-n`)!, from.stats[s], d.stats[s]]);
  }
  for (const [node, a] of grow) node.textContent = String(a);
  if (grow.length) {
    if (grow.some(([node]) => node !== xpEl)) {
      el.classList.add('is-open');
      el.querySelector('.dq-stats-toggle')?.setAttribute('aria-expanded', 'true');
    }
    void wait(0.5).then(async () => {
      const steps = app.reduced() ? 1 : 24;
      for (const [e] of grow) e.closest('.dq-stat, .dq-kv')?.classList.add('is-up');
      for (let i = 1; i <= steps; i++) {
        const k = i / steps;
        const e = 1 - Math.pow(1 - k, 3);
        for (const [node, a, b] of grow) node.textContent = String(Math.round(a + (b - a) * e));
        await wait(1 / 30);
      }
      await wait(1.6);
      for (const [e] of grow) e.closest('.dq-stat, .dq-kv')?.classList.remove('is-up');
    });
  }
  const sync = () => {
    d = st.derived();
    parts.forEach((x) => x.update());
    title.sync();
    nameMoth();
    // shown now, so it never counts up on a later visit to Home
    app.shown = { xp: d.xp, stats: { ...d.stats } };
  };
  return { el, sync };
}

function questSection(app: App) {
  const st = app.store;
  let q = st.quest();
  const today = st.today();
  const practised = () => st.state.events.some((e) => e.k === 'skill' && e.day === today);
  let open = st.state.flags.cardDay === today;
  let done = practised();
  const face = () => {
    const f = skillCard(q.skill, { label: q.label, special: q.special });
    f.append(h('span', { class: 'dq-sheen', 'aria-hidden': 'true' }));
    return f;
  };
  let front = face();
  let foil = foilLayer(app, front, today);
  const openLabel = () => `Today's skill card: ${q.special === 'comfort' ? 'Comfort' : q.special === 'free' ? 'Free choice' : SKILL[isSkillId(q.skill) ? q.skill : 'wise-mind'].sl}. Open it.`;
  const back = h('div', { class: 'dq-cardface dq-cardface--back', html: cardBackArt(app) }, h('span', { class: 'dq-cb-orn', 'aria-hidden': 'true' }), h('span', { class: 'dq-cb-t', text: 'Tap to reveal' }));
  let backWorn = worn(st, 'cardBack');
  const inner = h('div', { class: 'dq-card-inner' }, back, front);
  const note = h('p', { class: 'dq-quest-note', 'aria-live': 'polite', text: done ? typo(QUEST.done) : '' });
  const card = h('button', { type: 'button', class: `dq-card ${open ? 'is-open' : ''}`, 'aria-label': open ? openLabel() : "Reveal today's skill card" }, inner);
  const begin = () => {
    if (q.special === 'comfort') app.go({ name: 'comfort' });
    else if (q.special === 'free') app.go({ name: 'shadows' });
    else app.go({ name: 'skill', id: q.skill, entry: q.entry });
  };
  const go = btn(q.special ? 'Open' : 'Begin', begin, { kind: done ? 'quiet' : 'primary', cls: 'dq-quest-go' });
  const pick = btn('Pick another', () => app.go({ name: 'library' }), { kind: 'quiet' });
  const acts = h('div', { class: 'dq-actions dq-actions--center dq-quest-acts' }, go, pick);
  if (!open) go.classList.add('is-hidden');
  const look = btn(QUEST.look, () => setAside(true), { kind: 'link', cls: 'dq-quest-look' });
  const asideText = h('p', { class: 'dq-quest-aside-t', tabindex: '-1', text: typo(QUEST.aside) });
  const aside = h('div', { class: 'dq-quest-aside' }, asideText, h('div', { class: 'dq-actions dq-actions--center' }, btn(QUEST.back, () => setAside(false), { kind: 'quiet', cls: 'dq-quest-back' })));
  const fade = (...els: Element[]) => {
    for (const e of els) animate(e, [{ opacity: 0 }, { opacity: 1 }], { duration: app.reduced() ? WINDOW.reducedFadeMs : CALM.fadeMs, easing: css(CALM.ease) });
  };
  const shown = (from: number) => [...section.children].slice(from).filter((e) => e.getClientRects().length);
  const flip = async () => {
    if (open) return begin();
    open = true;
    const isNew = !st.derived().collection.has(q.skill) && !q.special;
    card.classList.add('is-open');
    card.setAttribute('aria-label', openLabel());
    st.state.flags.cardDay = today;
    st.add('card', 0, q.special ? { data: { slot: q.slot, special: q.special } } : { skill: q.skill, data: { slot: q.slot } });
    app.sound('card_flip');
    if (app.reduced()) {
      animate(front, [{ opacity: 0 }, { opacity: 1 }], { duration: WINDOW.reducedFadeMs });
    } else {
      animate(inner, [{ transform: 'rotateY(0deg)' }, { transform: 'rotateY(180deg)' }], { duration: 900, easing: 'cubic-bezier(.3,.05,.15,1)' });
      animate(front.querySelector('.dq-sheen')!, [{ transform: 'translateX(-120%) skewX(-18deg)', opacity: 0 }, { opacity: 0.9, offset: 0.4 }, { transform: 'translateX(140%) skewX(-18deg)', opacity: 0 }], {
        duration: 1100,
        delay: 650,
        easing: 'cubic-bezier(.4,0,.2,1)',
      });
    }
    foil?.play();
    await wait(app.reduced() ? 0 : 0.9);
    if (!q.special && !done) note.textContent = typo(isNew ? QUEST.acquired(SKILL[isSkillId(q.skill) ? q.skill : 'wise-mind'].sl) : QUEST.again);
    go.classList.remove('is-hidden');
    fade(...shown(2));
  };
  card.addEventListener('click', flip);
  const section = h(
    'section',
    { class: `dq-quest ${done ? 'is-done' : ''} ${st.questAside() ? 'is-aside' : ''}`, 'aria-labelledby': 'dq-quest-h' },
    h('h2', { class: 'dq-sec-h', id: 'dq-quest-h' }, h('span', { text: "Today's quest" }), h('span', { class: 'dq-sec-sub', text: 'One skill card' })),
    h('div', { class: 'dq-card-scene' }, card),
    acts,
    h('div', { class: 'dq-quest-alt' }, look),
    note,
    h('p', { class: 'dq-quest-foot', text: typo(QUEST.foot) }),
    aside,
  );
  const sync = () => {
    // a card back kept in another open copy's Wardrobe
    if (worn(st, 'cardBack') !== backWorn) {
      backWorn = worn(st, 'cardBack');
      back.firstElementChild?.replaceWith(h('span', { html: cardBackArt(app) }).firstElementChild!);
    }
    // today's card as every open copy deals it: until it is revealed, visit days restored in another copy can deal
    // another, and one revealed there is the one shown here; Begin opens it
    const now = st.quest();
    if (now.slot !== q.slot) {
      q = now;
      const next = face();
      front.replaceWith(next);
      front = next;
      foil = foilLayer(app, front, today);
      go.querySelector('.dq-btn-t')!.textContent = q.special ? 'Open' : 'Begin';
      if (open) card.setAttribute('aria-label', openLabel());
    }
    if (!open && st.state.flags.cardDay === today) {
      open = true;
      card.classList.add('is-open');
      card.setAttribute('aria-label', openLabel());
      go.classList.remove('is-hidden');
      fade(card, ...shown(2));
    }
    if (!done && practised()) {
      done = true;
      section.classList.add('is-done');
      note.textContent = typo(QUEST.done);
      go.classList.replace('dq-btn--primary', 'dq-btn--quiet');
    }
    const on = st.questAside();
    if (on === section.classList.contains('is-aside')) return;
    const had = section.contains(document.activeElement) ? document.activeElement : null;
    section.classList.toggle('is-aside', on);
    fade(...shown(1));
    if (had && !had.getClientRects().length) (on ? asideText : card).focus({ preventScroll: true });
  };
  const setAside = (on: boolean) => {
    st.setQuestAside(on);
    sync();
    (on ? aside : card).scrollIntoView({ block: 'nearest', behavior: app.reduced() ? 'auto' : 'smooth' });
    (on ? asideText : card).focus({ preventScroll: true });
  };
  return { el: section, sync };
}

function checkinPanel(app: App) {
  const st = app.store;
  /** the check-in made here (and one being made): its answer shows until another open copy checks in after it */
  let mine: string | null = null;
  let answering = false;
  /** the player put something else in the panel since it was drawn: their answer, or the question again */
  let theirs = false;
  /** today's latest check-in as the panel last showed it, and whether it was heavy */
  const latest = () => `${app.lastCheckin()?.id ?? ''} ${app.hushed()}`;
  let showing = latest();
  const again = () => {
    theirs = true;
    body().replaceChildren(...ask());
    fade();
  };
  const ask = () => [
    h('p', { class: 'dq-text dq-ask', text: typo(CHECKIN.ask) }),
    h(
      'div',
      { class: 'dq-opts dq-opts--wrap dq-feels' },
      FEELINGS.map((f) => chip(f, () => answer(f))),
    ),
  ];
  /** After a heavy check-in today: no question, no task, a door left open. */
  const after = () => [
    h('p', { class: 'dq-lead dq-after' }, CHECKIN.after.map((l) => h('span', { text: typo(l) }))),
    h('div', { class: 'dq-actions dq-actions--end' }, btn('Check in again', again, { kind: 'link' })),
  ];
  // as Home opens, and whenever another open copy checks in later, it shows the latest check-in today: after a heavy one
  // only the open door, after a lighter one the question again
  const view = redrawn(() => h('div', { class: 'dq-checkin-body' }, app.hushed() ? after() : ask()), (): HTMLElement | null => body().querySelector('button'));
  const body = () => view.node as HTMLElement;
  const el = panel({ title: 'Check-in', ic: icon('checkin'), cls: 'dq-checkin', label: 'Check-in' }, view.node);
  const fade = () => animate(body(), [{ opacity: 0 }, { opacity: 1 }], { duration: app.reduced() ? 150 : 380 });
  const answer = (feel: Feeling) => {
    st.sync();
    const first = st.state.flags.checkinDay !== st.today();
    answering = theirs = true;
    const ev = st.add('checkin', first ? 10 : 0, { data: { feel, level: null } });
    answering = false;
    mine = ev.id;
    st.state.flags.checkinDay = st.today();
    st.save();
    const s0 = suggestFor(feel, null, st.quest().skill);
    // heavy: comfort comes first, on its own quiet screen, before any skill
    if (s0.heavy) return app.go({ name: 'ease', next: s0.next });
    app.sound('check');
    let level: number | null = null;
    const sug = h('div', { class: 'dq-suggest-wrap' });
    const render = () => {
      const s = suggestFor(feel, level, st.quest().skill);
      const alt = s.alt ? btn(s.alt.label, () => goNext(app, s.alt!.next), { kind: 'quiet' }) : null;
      const n = s.next;
      if (n.to === 'skill' && isSkillId(n.id)) {
        const sk = SKILL[n.id];
        sug.replaceChildren(
          h(
            'div',
            { class: `dq-suggest dq-mod-${sk.module}` },
            h('span', { class: 'dq-suggest-ic', html: glyph(sk.module) }),
            h('div', {}, h('div', { class: 'dq-suggest-name', text: typo(sk.sl) }), h('div', { class: 'dq-suggest-real', text: `${typo(sk.real)} · ${sk.minutes}` }), h('p', { class: 'dq-suggest-why', text: typo(s.why) })),
          ),
          h('div', { class: 'dq-actions' }, btn('Try it', () => goNext(app, n), { kind: 'primary' }), alt),
        );
        return;
      }
      const quiet = n.to === 'moment';
      sug.replaceChildren(
        h(
          'div',
          { class: 'dq-suggest dq-suggest--rest' },
          h('div', { class: 'dq-cat', html: catSVG(132) }),
          h('div', {}, h('div', { class: 'dq-suggest-name', text: quiet ? 'Give me a moment' : 'Stealth room' }), h('p', { class: 'dq-suggest-why', text: typo(s.why) })),
        ),
        h('div', { class: 'dq-actions' }, btn(quiet ? 'Open' : 'Go rest', () => goNext(app, quiet ? n : { to: 'rest' }), { kind: 'primary', ic: 'rest' }), alt),
      );
    };
    render();
    const strength = STRENGTH_FEELINGS.includes(feel)
      ? h('div', { class: 'dq-level' }, h('p', { class: 'dq-label', text: CHECKIN.level }), segmented('How strong', [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], null, (v) => {
          level = typeof v === 'number' ? v : null;
          if (ev.data) ev.data.level = level;
          st.save();
          if (isHeavy(feel, level)) return app.go({ name: 'ease', next: suggestFor(feel, level, st.quest().skill).next });
          render();
        }, { allowClear: true, cls: 'dq-seg--10', manual: true }))
      : null;
    const s = suggestFor(feel, null, st.quest().skill);
    // Numb gets no label echoed back; the two newest answers get their own first line
    const lead = s.lead ?? (feel === 'Numb' ? CHECKIN.thanks : `${feel}. ${CHECKIN.thanks}`);
    body().replaceChildren(
      h('p', { class: 'dq-lead' }, h('span', { text: typo(lead) })),
      ...(strength ? [strength] : []),
      sug,
      h('div', { class: 'dq-actions dq-actions--end' }, btn('Check in again', again, { kind: 'link' })),
    );
    fade();
  };
  const sync = () => {
    if (answering || (mine && app.lastCheckin()?.id === mine)) return;
    const now = latest();
    if (now === showing) return;
    showing = now;
    // what the player put in the panel gives way too
    if (view.update(theirs)) fade();
    theirs = false;
  };
  return { el, sync };
}

/** Home's top strip: the daily gift chest (opens only when tapped) and Give me a moment, next to the Safe Zone. */
let chestN = 0;
function chestSVG() {
  const n = ++chestN;
  return `<svg class="dq-chest-svg" viewBox="0 0 48 40" aria-hidden="true">
<defs><linearGradient id="dqcb${n}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1b2a3e"/><stop offset="1" stop-color="#0a121e"/></linearGradient>
<radialGradient id="dqcg${n}" cx="50%" cy="60%" r="55%"><stop offset="0" stop-color="#ffe2a0" stop-opacity=".95"/><stop offset=".45" stop-color="#c9a45c" stop-opacity=".45"/><stop offset="1" stop-color="#c9a45c" stop-opacity="0"/></radialGradient></defs>
<ellipse class="dq-chest-glow" cx="24" cy="18" rx="22" ry="13" fill="url(#dqcg${n})"/>
<path d="M7.5 19.5h33v15c0 .8-.7 1.5-1.5 1.5H9c-.8 0-1.5-.7-1.5-1.5z" fill="url(#dqcb${n})" stroke="#c9a45c" stroke-width="1.4" stroke-linejoin="round"/>
<path d="M7.5 25.5h33" stroke="#c9a45c" stroke-opacity=".45" stroke-width="1"/>
<path d="M15.5 19.5V36M32.5 19.5V36" stroke="#c9a45c" stroke-opacity=".6" stroke-width="1.2"/>
<g class="dq-chest-lid"><path d="M7.5 19.5v-4.2c0-4.6 3.8-8.3 8.5-8.3h16c4.7 0 8.5 3.7 8.5 8.3v4.2z" fill="url(#dqcb${n})" stroke="#c9a45c" stroke-width="1.4" stroke-linejoin="round"/>
<path d="M15.5 7.4v12.1M32.5 7.4v12.1" stroke="#c9a45c" stroke-opacity=".6" stroke-width="1.2"/><path class="dq-chest-shine" d="M11 12.5q2-3.6 6-3.9" stroke="#f3dca6" stroke-opacity=".7" stroke-width="1.1" fill="none" stroke-linecap="round"/></g>
<path class="dq-chest-lock" d="M24 16.6l2.9 3.4-2.9 3.4-2.9-3.4z" fill="#e6f1ff" stroke="#c9a45c" stroke-width="1"/>
<path class="dq-chest-spark" d="M42.5 2.5l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z" fill="#f6e2b0"/>
</svg>`;
}

function lobby(app: App, giftLine: HTMLElement) {
  const st = app.store;
  const today = st.today();
  const sub = h('span', { class: 'dq-chest-s' });
  const chest = h('button', { type: 'button', class: 'dq-chest' }, h('span', { class: 'dq-chest-art', html: chestSVG() }), h('span', { class: 'dq-chest-txt' }, h('span', { class: 'dq-chest-t', text: 'Daily gift' }), sub));
  const sync = () => {
    const open = st.state.flags.giftDay === today;
    chest.classList.toggle('is-open', open);
    chest.classList.remove('is-opening');
    chest.setAttribute('aria-label', open ? 'Daily gift, opened. Read it again.' : 'Daily gift. Tap to open.');
    sub.textContent = open ? CHECKIN.gift.open : CHECKIN.gift.closed;
    giftLine.classList.toggle('is-hidden', !open);
  };
  let busy = false;
  chest.addEventListener('click', async () => {
    if (busy) return;
    busy = true;
    const first = st.state.flags.giftDay !== today;
    if (first) {
      chest.classList.add('is-opening');
      await wait(app.reduced() ? 0.05 : 0.55);
    }
    try {
      if (chest.isConnected) await app.openGift();
    } finally {
      busy = false;
      sync();
      if (first && !giftLine.classList.contains('is-hidden')) animate(giftLine, app.reduced() ? [{ opacity: 0 }, { opacity: 1 }] : [{ opacity: 0, transform: 'translateY(4px)' }, { opacity: 1, transform: 'none' }], { duration: app.reduced() ? WINDOW.reducedFadeMs : 600, easing: 'cubic-bezier(.16,1,.3,1)' });
    }
  });
  sync();
  // opened in another open copy: it shows open here too, the lid already up rather than swinging, and the gift fades in
  const follow = () => {
    if (busy || (st.state.flags.giftDay === today) === chest.classList.contains('is-open')) return;
    chest.classList.add('is-quiet');
    // the gift's line comes in above what follows it, which stays where it is if the player is looking at it
    const after = giftLine.parentElement?.nextElementSibling ?? null;
    const hold = holdView(after);
    sync();
    hold({ part: after });
    // the lid's open place is taken while nothing moves, so letting go of is-quiet starts no swing
    void getComputedStyle(chest.querySelector('.dq-chest-lid')!).transform;
    chest.classList.remove('is-quiet');
    if (!giftLine.classList.contains('is-hidden')) animate(giftLine, [{ opacity: 0 }, { opacity: 1 }], { duration: app.reduced() ? WINDOW.reducedFadeMs : CALM.fadeMs, easing: css(CALM.ease) });
  };
  const moment = h(
    'button',
    { type: 'button', class: 'dq-momentbtn', onclick: () => app.go({ name: 'moment' }) },
    h('span', { class: 'dq-momentbtn-ring', 'aria-hidden': 'true' }),
    h('span', { class: 'dq-momentbtn-t', text: 'Give me a moment' }),
  );
  return { el: h('div', { class: 'dq-lobby' }, chest, moment), sync: follow };
}

function menu(app: App) {
  /** the companion, every skill met and every ally drawn */
  const allyLine = (allies: number) => {
    const n = app.store.derived().collection.size;
    return n || allies ? `${n + 1 + allies} allies` : 'Your first shadow';
  };
  let allies = 0;
  const items: [string, string, string, () => void][] = [
    ['rest', 'Stealth', 'Unseen. No task.', () => app.go({ name: 'rest' })],
    ['shadows', 'Shadows', allyLine(allies), () => app.go({ name: 'shadows' })],
    ['book', 'Skills', 'All of them, any time', () => app.go({ name: 'library' })],
    ['diary', 'Diary card', 'Optional', () => app.go({ name: 'diary' })],
    ['comfort', 'Comfort', 'Your own lists', () => app.go({ name: 'comfort' })],
    ['settings', 'Settings', 'Your name, sound, backup', () => app.go({ name: 'settings' })],
  ];
  const artThumb = h('span', { class: 'dq-tile-thumb', 'aria-hidden': 'true' });
  // today's prompt as every open copy deals it: visit days restored there, or the companion renamed, change it here too
  const prompt = redrawn(() => h('span', { class: 'dq-tile-s', text: typo(todayPrompt(app)) }), () => null);
  const as = artStore(app.store.key);
  let turn = 0;
  // the newest drawing and the allies, as every tab has them now (a drawing saved, removed or brought back)
  const showArt = async () => {
    const t = ++turn;
    const list = await as.shown();
    if (t !== turn) return;
    if (list[0]) {
      art.append(artThumb);
      refill(artThumb, cardOf(list[0]), () => [thumbImg(app, list[0], '')]);
    } else artThumb.remove();
    allies = list.filter((m) => m.kind === 'ally').length;
    shadowsSub.textContent = typo(allyLine(allies));
  };
  const art = h(
    'button',
    { type: 'button', class: 'dq-tile dq-tile--art', onclick: () => app.go({ name: 'art' }) },
    h('span', { class: 'dq-tile-ic', html: icon('brush') }),
    h('span', { class: 'dq-tile-t', text: 'Art room' }),
    prompt.node,
    artThumb,
  );
  const storySub = h('span', { class: 'dq-tile-s dq-tile-story', text: 'Start your first story' });
  const ss = storyStore(app.store.key);
  const story = h(
    'button',
    { type: 'button', class: 'dq-tile dq-tile--story', onclick: () => app.go({ name: 'stories' }) },
    h('span', { class: 'dq-tile-ic', html: icon('quill') }),
    h('span', { class: 'dq-tile-t', text: 'Story Room' }),
    storySub,
  );
  // the newest story, as every tab has it now
  let told = 0;
  const showStory = () => {
    const t = ++told;
    void ss
      .list()
      .then((list) => {
        if (t !== told) return;
        const title = list[0]?.title.trim();
        storySub.replaceChildren(!list[0] ? 'Start your first story' : title ? breakable(title) : 'Untitled story');
        storySub.classList.toggle('is-title', !!list[0]);
      })
      .catch(() => undefined);
  };
  showStory();
  const tiles = items.map(([ic, t, sub, fn]) => h('button', { type: 'button', class: 'dq-tile', onclick: fn }, h('span', { class: 'dq-tile-ic', html: icon(ic) }), h('span', { class: 'dq-tile-t', text: t }), h('span', { class: 'dq-tile-s', text: typo(sub) })));
  const shadowsSub = tiles[1].querySelector<HTMLElement>('.dq-tile-s')!;
  const off = as.onChange(() => void showArt());
  const offStory = ss.onChange(showStory);
  void showArt();
  return {
    el: h('nav', { class: 'dq-menu', 'aria-label': 'Places' }, art, story, tiles),
    // a skill met, or today's prompt dealt anew, in another open copy
    sync: () => {
      prompt.update();
      const line = typo(allyLine(allies));
      if (shadowsSub.textContent !== line) shadowsSub.textContent = line;
    },
    off: () => {
      turn++;
      told++;
      off();
      offStory();
    },
  };
}

export function hubScreen(app: App, _route: Route, visit: Visit): ScreenOut {
  // today's gift as every open copy deals it: visit days restored there, or the companion renamed, change it here too
  const giftText = redrawn(() => h('span', { class: 'dq-gift-t', html: md(app.store.giftLine()) }), () => null);
  const gift = h('p', { class: 'dq-gift' }, h('span', { class: 'dq-gift-k', text: 'Daily gift' }), giftText.node);
  const quest = questSection(app);
  const chest = lobby(app, gift);
  const line = linePanel(app);
  const status = statusPanel(app, visit.toast);
  const checkin = checkinPanel(app);
  const places = menu(app);
  const retreat = retreatWindow(app);
  const el = h(
    'div',
    { class: 'dq-hub' },
    h('h1', { class: 'dq-sr', text: 'The Lantern' }),
    h('div', { class: 'dq-col dq-col--t' }, chest.el),
    h('div', { class: 'dq-hcol dq-hcol--m' }, h('div', { class: 'dq-col dq-col--b' }, quest.el), h('div', { class: 'dq-col dq-col--g' }, gift), h('div', { class: 'dq-col dq-col--l' }, line.el)),
    h('div', { class: 'dq-hcol dq-hcol--l' }, h('div', { class: 'dq-col dq-col--a' }, status.el, retreat.el)),
    h('div', { class: 'dq-hcol dq-hcol--r' }, h('div', { class: 'dq-col dq-col--c' }, checkin.el), h('div', { class: 'dq-col dq-col--m' }, places.el)),
  );
  // what another open copy changes shows here as it lands: nothing it did plays, counts up or celebrates here
  const off = app.store.onChange(() => {
    giftText.update();
    [chest, quest, line, status, checkin, places, retreat].forEach((x) => x.sync());
  });
  return {
    el, title: 'The Lantern', mode: 'hub', bubbles: [2.4, 0.75],
    leave: () => { off(); places.off(); retreat.off(); },
  };
}
