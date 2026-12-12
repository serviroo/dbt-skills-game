import { MUSIC, RETREAT } from '../content/retreat';
import { soon, taper } from '../audio/param';
import { onFrame } from './clock';
import { pageHead } from './page-head';
import { btn, field, focusWhole, h, keptWhole, p, shareOrSave, typo } from './ui';
import { BEAT_ROWS, LIMITS, PITCHES, STEPS, TEMPO, type Loop } from './retreat-store';
import { uid } from './retreat-play';
import type { Ctx, Part } from './retreat';

type AC = typeof AudioContext;
const Ctor: AC | undefined = window.AudioContext
  ?? (window as unknown as { webkitAudioContext?: AC }).webkitAudioContext;
const SCALE = [261.63, 293.66, 329.63, 392, 440, 523.25, 587.33];
const ROWS = ['low', 'tap', 'shaker'] as const;

interface Tune {
  beats: boolean[][];
  notes: number[];
  tempo: number;
}

const blankTune = (): Tune => ({
  beats: Array.from({ length: BEAT_ROWS }, () => Array<boolean>(STEPS).fill(false)),
  notes: Array<number>(STEPS).fill(-1),
  tempo: TEMPO.start,
});
const tuneOf = (l: Loop): Tune => ({
  beats: l.beats.map((b) => [...b].map((x) => x === '1')),
  notes: [...l.notes],
  tempo: l.tempo,
});
const stepSec = (t: Tune) => 60 / t.tempo / 4;

let noise: AudioBuffer | null = null;
function hit(ctx: BaseAudioContext, out: AudioNode, t: Tune, i: number, at: number) {
  const env = (g: GainNode, peak: number, len: number) => {
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(peak, at + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, at + len);
  };
  if (t.beats[0][i]) {
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.frequency.setValueAtTime(150, at);
    o.frequency.exponentialRampToValueAtTime(55, at + 0.2);
    env(g, 0.7, 0.3);
    o.connect(g).connect(out);
    o.start(at);
    o.stop(at + 0.32);
  }
  if (t.beats[1][i]) {
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = 'triangle';
    o.frequency.setValueAtTime(1200, at);
    env(g, 0.25, 0.06);
    o.connect(g).connect(out);
    o.start(at);
    o.stop(at + 0.08);
  }
  if (t.beats[2][i]) {
    if (!noise || noise.sampleRate !== ctx.sampleRate) {
      noise = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 0.1), ctx.sampleRate);
      const d = noise.getChannelData(0);
      for (let k = 0; k < d.length; k++) d[k] = Math.random() * 2 - 1;
    }
    const s = ctx.createBufferSource();
    const f = ctx.createBiquadFilter();
    const g = ctx.createGain();
    s.buffer = noise;
    f.type = 'bandpass';
    f.frequency.value = 4200;
    env(g, 0.3, 0.07);
    s.connect(f).connect(g).connect(out);
    s.start(at);
    s.stop(at + 0.09);
  }
  const n = t.notes[i];
  if (n >= 0) {
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = 'triangle';
    o.frequency.value = SCALE[n];
    env(g, 0.3, stepSec(t) * 1.8);
    o.connect(g).connect(out);
    o.start(at);
    o.stop(at + stepSec(t) * 1.9);
  }
}

function wav(buf: AudioBuffer) {
  const d = buf.getChannelData(0);
  const out = new DataView(new ArrayBuffer(44 + d.length * 2));
  const str = (o: number, s: string) => [...s].forEach((ch, i) => out.setUint8(o + i, ch.charCodeAt(0)));
  str(0, 'RIFF');
  out.setUint32(4, 36 + d.length * 2, true);
  str(8, 'WAVEfmt ');
  out.setUint32(16, 16, true);
  out.setUint16(20, 1, true);
  out.setUint16(22, 1, true);
  out.setUint32(24, buf.sampleRate, true);
  out.setUint32(28, buf.sampleRate * 2, true);
  out.setUint16(32, 2, true);
  out.setUint16(34, 16, true);
  str(36, 'data');
  out.setUint32(40, d.length * 2, true);
  for (let i = 0; i < d.length; i++) out.setInt16(44 + i * 2, Math.max(-1, Math.min(1, d[i])) * 0x7fff, true);
  return out.buffer;
}

export function musicPart(c: Ctx): Part {
  const { app, rs, visit } = c;
  let tune = blankTune();
  let id: string | null = null;
  let seen = 0;
  let name = '';
  let ctx: AudioContext | null = null;
  let out: GainNode | null = null;
  let timer = 0;
  let next = 0;
  let step = 0;
  let offFrame: (() => void) | null = null;
  let offLevel: (() => void) | null = null;
  const queue: { i: number; at: number }[] = [];
  const level = () => {
    const l = app.opts.volume?.get();
    if (app.opts.sound?.muted) return 0;
    return l ? (l.muted ? 0 : taper(l.master) * taper(l.music)) : app.store.state.settings.sound ? 1 : 0;
  };
  const say = h('p', { class: 'dq-small rt-live', 'aria-live': 'polite' });
  const cells: HTMLButtonElement[][] = [];
  const noteCells: HTMLButtonElement[] = [];
  const playBtn = btn(MUSIC.play, () => (ctx ? stop() : play()), { kind: 'primary', cls: 'rt-play' });
  playBtn.setAttribute('aria-pressed', 'false');
  const lit = (i: number) => {
    for (const row of [...cells, noteCells]) row.forEach((b, j) => b.classList.toggle('is-now', j === i));
  };
  const stop = () => {
    clearInterval(timer);
    timer = 0;
    offFrame?.();
    offFrame = null;
    offLevel?.();
    offLevel = null;
    queue.length = 0;
    out?.disconnect();
    const was = ctx;
    if (was) void was.close().catch(() => (was.state === 'closed' ? undefined : was.suspend().catch(() => undefined)));
    ctx = null;
    out = null;
    lit(-1);
    playBtn.setAttribute('aria-pressed', 'false');
    playBtn.querySelector('.dq-btn-t')!.textContent = MUSIC.play;
  };
  const hidden = () => document.hidden && stop();
  document.addEventListener('visibilitychange', hidden);
  window.addEventListener('pagehide', stop);
  const syncLevel = () => {
    if (!ctx || !out) return;
    const gain = level();
    if (gain) return out.gain.setTargetAtTime(gain, soon(ctx), 0.02);
    stop();
    say.textContent = typo(MUSIC.muted);
  };
  const play = () => {
    if (!Ctor) return void (say.textContent = typo(MUSIC.noAudio));
    if (!level()) return void (say.textContent = typo(MUSIC.muted));
    try {
      ctx = new Ctor();
    } catch {
      return void (say.textContent = typo(MUSIC.noAudio));
    }
    void ctx.resume?.();
    out = ctx.createGain();
    out.gain.value = level();
    out.connect(ctx.destination);
    say.textContent = '';
    offLevel = app.opts.volume?.subscribe(syncLevel) ?? app.store.onChange(syncLevel);
    step = 0;
    next = ctx.currentTime + 0.06;
    const fill = () => {
      if (!ctx || !out) return;
      while (next < ctx.currentTime + 0.12) {
        hit(ctx, out, tune, step, next);
        queue.push({ i: step, at: next });
        next += stepSec(tune);
        step = (step + 1) % STEPS;
      }
    };
    fill();
    timer = window.setInterval(fill, 25);
    offFrame = onFrame(() => {
      if (!ctx) return;
      let i = -1;
      while (queue.length && queue[0].at <= ctx.currentTime) i = queue.shift()!.i;
      if (i >= 0) lit(i);
    });
    playBtn.setAttribute('aria-pressed', 'true');
    playBtn.querySelector('.dq-btn-t')!.textContent = MUSIC.stop;
  };

  const labels = h('div', { class: 'rt-grid-labels' });
  const grid = h('div', { class: 'rt-grid-wrap' });
  grid.addEventListener('focusin', ({ target }) => {
    if (target instanceof HTMLButtonElement && target.matches(':focus-visible')) {
      target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  });
  const label = (r: string, i: number, on: boolean) => `${r}, ${MUSIC.step(i + 1)}${on ? `, ${MUSIC.on}` : ''}`;
  const noteLabel = (i: number) => `${MUSIC.notes}, ${MUSIC.step(i + 1)}, ${MUSIC.pitch(tune.notes[i])}`;
  const paint = () => {
    cells.forEach((row, r) => row.forEach((b, i) => {
      b.setAttribute('aria-pressed', String(tune.beats[r][i]));
      b.setAttribute('aria-label', label(MUSIC.rows[ROWS[r]], i, tune.beats[r][i]));
    }));
    noteCells.forEach((b, i) => {
      b.dataset.pitch = String(tune.notes[i]);
      b.setAttribute('aria-label', noteLabel(i));
    });
    tempo.value = String(tune.tempo);
    bpm.textContent = MUSIC.bpm(tune.tempo);
    nameField.input.value = name;
    keep.querySelector('.dq-btn-t')!.textContent = typo(id ? MUSIC.update : MUSIC.keep);
  };
  for (let r = 0; r < BEAT_ROWS; r++) {
    const row = Array.from({ length: STEPS }, (_, i) => h('button', {
      type: 'button',
      class: `rt-cell${i % 4 ? '' : ' is-bar'}`,
      onclick: () => {
        tune.beats[r][i] = !tune.beats[r][i];
        paint();
      },
    }));
    cells.push(row);
    labels.append(h('span', { class: 'rt-row-t', text: MUSIC.rows[ROWS[r]] }));
    grid.append(h('div', { class: `rt-row rt-row--${ROWS[r]}` }, ...row));
  }
  for (let i = 0; i < STEPS; i++) {
    noteCells.push(h('button', {
      type: 'button',
      class: `rt-cell rt-note${i % 4 ? '' : ' is-bar'}`,
      onclick: () => {
        tune.notes[i] = tune.notes[i] + 1 >= PITCHES ? -1 : tune.notes[i] + 1;
        paint();
      },
    }, h('span', { class: 'rt-note-dot', 'aria-hidden': 'true' })));
  }
  labels.append(h('span', { class: 'rt-row-t', text: MUSIC.notes }));
  grid.append(h('div', { class: 'rt-row rt-row--notes' }, ...noteCells));

  const tempo = h('input', {
    type: 'range', min: TEMPO.min, max: TEMPO.max, step: 2, class: 'rt-tempo', id: 'rt-tempo',
    oninput: () => {
      tune.tempo = Number(tempo.value);
      bpm.textContent = MUSIC.bpm(tune.tempo);
    },
  });
  const bpm = h('output', { for: 'rt-tempo', class: 'dq-small' });
  const nameField = field(MUSIC.name, { max: 40, oninput: (v) => (name = v) });
  const keep = btn(MUSIC.keep, () => {
    const before = id;
    let full = false;
    rs.change((r, at) => {
      const editing = r.loops.find((x) => x.id === id && x.at === seen);
      if (!editing && r.loops.length >= LIMITS.loops) {
        full = true;
        return false;
      }
      id = editing?.id ?? uid('l');
      r.loops = [...r.loops.filter((x) => x.id !== id), {
        id, at, name: name.trim(), tempo: tune.tempo,
        beats: tune.beats.map((b) => b.map((x) => (x ? '1' : '0')).join('')),
        notes: [...tune.notes],
      }];
      seen = at;
    });
    if (full) return visit.toast(MUSIC.full);
    paint();
    if (rs.saving && !rs.locked) visit.toast(before && before !== id ? MUSIC.copied : MUSIC.kept);
  }, { kind: 'primary' });
  const load = (t: Tune, lid: string | null, n: string) => {
    stop();
    tune = t;
    id = lid;
    name = n;
    paint();
  };
  const mine = h('ul', { class: 'rt-loops' });
  const list = () => {
    const had = document.activeElement instanceof HTMLElement && mine.contains(document.activeElement)
      ? document.activeElement : null;
    const was = had ? [...mine.children].findIndex((li) => li.contains(had)) : -1;
    const item = had?.closest('[data-item]')?.getAttribute('data-item');
    const loops = [...rs.data.loops].sort((a, b) => b.at - a.at);
    mine.replaceChildren(...(loops.length ? loops.map((l) => {
      const t = l.name || MUSIC.untitled;
      const open = btn('', () => {
        load(tuneOf(l), l.id, l.name);
        seen = l.at;
        grid.querySelector<HTMLElement>('.rt-cell')?.focus();
      }, { kind: 'quiet', aria: MUSIC.open(t) });
      open.querySelector('.dq-btn-t')!.textContent = t;
      return h('li', { class: 'rt-loop', 'data-item': l.id }, keptWhole(open),
        btn('', () => rs.remove('loops', l, (undo) => {
          if (!undo) return visit.toast(RETREAT.listChanged);
          const editing = id === l.id && seen === l.at ? tune : null;
          if (id === l.id) id = null;
          visit.toast(MUSIC.removed, {
            label: MUSIC.undo,
            focusAfter: () => mine.querySelector<HTMLButtonElement>(`[data-item="${CSS.escape(l.id)}"] button`),
            run: () => {
              const restored = undo();
              if (!restored) return visit.toast(RETREAT.undoChanged);
              if (id || tune !== editing) return;
              id = l.id;
              seen = restored;
              paint();
            },
          });
          paint();
        }), { kind: 'ghost', ic: 'trash', aria: MUSIC.remove(t), cls: 'rt-ic' }));
    }) : [h('li', { class: 'dq-small', text: MUSIC.none })]));
    if (!had || had.isConnected) return;
    const rows = mine.children;
    const row = (item && mine.querySelector(`[data-item="${CSS.escape(item)}"]`))
      || rows[Math.min(was, rows.length - 1)];
    const btns = [...row?.querySelectorAll<HTMLElement>('button') ?? []];
    focusWhole(btns.find((x) => x.getAttribute('aria-label') === had.getAttribute('aria-label')) ?? btns[0] ?? keep);
  };
  const off = rs.onChange(list);
  let alive = true;
  let busy = false;
  const takeAway = btn(MUSIC.takeAway, async () => {
    const O = window.OfflineAudioContext;
    if (!O) return visit.toast(MUSIC.noAudio);
    if (busy) return;
    busy = true;
    try {
      const rate = 44100;
      const len = stepSec(tune) * STEPS * 2;
      const oc = new O(1, Math.ceil(rate * (len + 0.6)), rate);
      const g = oc.createGain();
      g.gain.value = 0.8;
      g.connect(oc.destination);
      for (let i = 0; i < STEPS * 2; i++) hit(oc, g, tune, i % STEPS, 0.02 + i * stepSec(tune));
      const buf = await oc.startRendering();
      if (!alive) return;
      const r = await shareOrSave(wav(buf), `${(name.trim() || 'loop').replace(/[^\w-]+/g, '-')}.wav`, 'audio/wav');
      if (alive && r !== 'cancelled') visit.toast(r === 'shared' ? MUSIC.shared : MUSIC.saved);
    } catch {
      if (alive) visit.toast(MUSIC.noAudio);
    } finally {
      busy = false;
    }
  }, { kind: 'quiet', ic: 'export' });

  paint();
  list();
  return {
    el: h('div', { class: 'rt-music' },
      pageHead(MUSIC.title, MUSIC.sub),
      h('div', { class: 'rt-grid', role: 'group', 'aria-label': MUSIC.title }, labels, grid),
      h('div', { class: 'dq-actions' }, playBtn,
        btn(MUSIC.clear, () => load(blankTune(), id, name), { kind: 'quiet' }),
        btn(MUSIC.fresh, () => load(blankTune(), null, ''), { kind: 'quiet' })),
      say,
      h('div', { class: 'dq-field rt-tempo-f' },
        h('label', { for: 'rt-tempo', class: 'dq-label', text: MUSIC.tempo }), tempo, bpm),
      nameField.el,
      h('div', { class: 'dq-actions' }, keep, takeAway),
      h('h2', { class: 'dq-label', text: MUSIC.mine }),
      mine,
      Ctor ? null : p(MUSIC.noAudio, 'dq-small')),
    stop: () => {
      alive = false;
      stop();
      off();
      document.removeEventListener('visibilitychange', hidden);
      window.removeEventListener('pagehide', stop);
    },
  };
}
