/**
 * Lantern ink: glowing strokes drawn with a finger.
 * A stroke is a list of points in a fixed logical resolution, so a drawing renders the same on any screen and can be
 * re-rendered for thumbnails, exports and restores. Each stroke is one smoothed path drawn in passes: a blurred halo
 * at quarter resolution (screen-blended, so light adds up between strokes), then body, mid and core. One stroke()
 * call per pass, so nothing builds up where a line crosses itself. A soft-glow stroke is a light instead: a tight
 * bright core and a wide soft halo. An eraser stroke cuts the ink under it and puts out the halo there; strokes keep
 * their order, so what is drawn after it shows again.
 */

export interface Ink {
  id: string;
  name: string;
  body: string;
  mid: string | null;
  core: string | null;
  halo: string;
}

export const INKS: Ink[] = [
  { id: 'ice', name: 'Ice', body: '#b9d8f6', mid: 'rgba(226,240,255,0.7)', core: '#f2f8ff', halo: '#2f6fae' },
  { id: 'system', name: 'Lantern blue', body: '#2f9cf0', mid: 'rgba(110,205,255,0.75)', core: '#d2f5ff', halo: '#1a5fd0' },
  { id: 'violet', name: 'Violet glow', body: '#8a68e8', mid: 'rgba(186,164,255,0.7)', core: '#efe8ff', halo: '#5f2fc0' },
  { id: 'mint', name: 'Mint', body: '#5fae78', mid: 'rgba(150,222,172,0.75)', core: '#e3fbea', halo: '#2a7a52' },
  { id: 'shadow', name: 'Shadow', body: '#080c18', mid: null, core: null, halo: '#4a2aa6' },
];

export const SIZES = [
  { id: 'fine', name: 'Fine', k: 0.009 },
  { id: 'medium', name: 'Medium', k: 0.021 },
  { id: 'bold', name: 'Bold', k: 0.05 },
];

export const TOOLS = [
  { id: 'brush', name: 'Brush' },
  { id: 'glow', name: 'Soft glow' },
  { id: 'erase', name: 'Eraser' },
] as const;
export type Tool = (typeof TOOLS)[number]['id'];
/** What a stroke made with a tool other than the brush stores as its m; a stroke without one is a brush stroke. */
export const STROKE_MODES = ['glow', 'erase'] as const;
export type StrokeMode = (typeof STROKE_MODES)[number];
/** The eraser cuts a little wider than a line of the same size, so one pass along a line takes it away. */
const ERASE = 1.4;

/**
 * i: ink index, w: line width in logical px, p: flat x,y pairs in logical px, m: the tool, when not the brush. A stroke
 * never changes once drawn. One this build can't draw (a tool from a newer build) has no points and draws nothing.
 * Stored, a tool's stroke keeps its points elsewhere (see storedStroke in stored-strokes.ts).
 */
export interface Stroke {
  i: number;
  w: number;
  p: number[];
  m?: StrokeMode;
}

export type Paper = 'today' | 'ally';
export const HALO = 0.25;
const FX = 0.5;
export const PAGE: Record<Paper, { w: number; h: number }> = { today: { w: 1200, h: 1600 }, ally: { w: 1000, h: 1400 } };

const canvas = (w: number, h: number) => {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
};
const contexts = new WeakMap<HTMLCanvasElement, CanvasRenderingContext2D>();
/** A canvas's 2D context, kept: asking the canvas for it each time costs as much as a small drawing. */
const ctx2d = (c: HTMLCanvasElement) => {
  let g = contexts.get(c);
  if (!g) contexts.set(c, (g = c.getContext('2d')!));
  return g;
};
type Box = [number, number, number, number];
/** A group of strokes' light (see InkPad.kept): its canvas and box on the halo, what it holds and whether it's ready. */
type Group = { c: HTMLCanvasElement | null; box: Box | null; key: (Stroke | null)[] | null; ok: boolean };
/**
 * The light of a few strokes an eraser stroke reached, laid together on a canvas the size of the halo: its box there
 * and the strokes. A frame of the eraser lays again only the bins of the strokes it cuts, then the bins, not every
 * stroke.
 */
type Bin = { c: HTMLCanvasElement; box: Box; of: number[] };
const BIN = 6;
const MARK = 32;
/**
 * Replaces everything on g with the canvas from, or only what is in box b (whole canvas px). It clears and draws only
 * that box: Chromium may take a 'copy' draw for one over the whole canvas and drop what lies outside its clip.
 */
const paste = (g: CanvasRenderingContext2D, from: HTMLCanvasElement, b?: Box) => {
  const [x, y, w, h] = b ? [b[0], b[1], b[2] - b[0], b[3] - b[1]] : [0, 0, g.canvas.width, g.canvas.height];
  if (w <= 0 || h <= 0) return;
  g.save();
  g.globalCompositeOperation = 'source-over';
  g.clearRect(x, y, w, h);
  g.drawImage(from, x, y, w, h, x, y, w, h);
  g.restore();
};
const clip = (g: CanvasRenderingContext2D, b: Box) => {
  g.beginPath();
  g.rect(b[0], b[1], b[2] - b[0], b[3] - b[1]);
  g.clip();
};

/** The box around a stroke's points (from point pair k on): left, top, right, bottom. */
function bounds(p: number[], k = 0): Box {
  const b: Box = [Infinity, Infinity, -Infinity, -Infinity];
  for (; k + 1 < p.length; k += 2) {
    b[0] = Math.min(b[0], p[k]);
    b[1] = Math.min(b[1], p[k + 1]);
    b[2] = Math.max(b[2], p[k]);
    b[3] = Math.max(b[3], p[k + 1]);
  }
  return b;
}
const grow = (b: Box, m: number): Box => [b[0] - m, b[1] - m, b[2] + m, b[3] + m];
const meets = (a: Box, b: Box) => a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1];
const join = (a: Box | null, b: Box): Box => (a ? [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])] : b);
/** The longest step between two points of a stroke (from point pair k on). */
function stepOf(p: number[], k = 0) {
  let top = 0;
  for (k += 2; k + 1 < p.length; k += 2) top = Math.max(top, Math.hypot(p[k] - p[k - 2], p[k + 1] - p[k - 1]));
  return top;
}
/** The squared distance from point x, y to the segment from a to b. */
function toSeg(x: number, y: number, ax: number, ay: number, bx: number, by: number) {
  const dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy;
  const t = l ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l)) : 0;
  return (ax + t * dx - x) ** 2 + (ay + t * dy - y) ** 2;
}
const side = (ax: number, ay: number, bx: number, by: number, x: number, y: number) => Math.sign((bx - ax) * (y - ay) - (by - ay) * (x - ax));
/** Whether the line through the points of e (from point pair k on) comes within d of the line through the points of p. */
function touches(p: number[], e: number[], k: number, d: number) {
  const d2 = d * d;
  for (; k + 1 < e.length; k += 2) {
    const ax = e[k], ay = e[k + 1], bx = e[k + 2] ?? ax, by = e[k + 3] ?? ay;
    for (let j = 0; j + 1 < p.length; j += 2) {
      const cx = p[j], cy = p[j + 1], ex = p[j + 2] ?? cx, ey = p[j + 3] ?? cy;
      if (side(ax, ay, bx, by, cx, cy) * side(ax, ay, bx, by, ex, ey) < 0 && side(cx, cy, ex, ey, ax, ay) * side(cx, cy, ex, ey, bx, by) < 0) return true;
      if (Math.min(toSeg(ax, ay, cx, cy, ex, ey), toSeg(bx, by, cx, cy, ex, ey), toSeg(cx, cy, ax, ay, bx, by), toSeg(ex, ey, ax, ay, bx, by)) <= d2) return true;
    }
  }
  return false;
}

/**
 * Adds piece j of the smoothed path through the first n points of p (see trace) to out, as straight pieces (flat
 * x0, y0, x1, y1 runs) at most half a px off it. Piece j runs to the midpoint after point j, the last to its point.
 */
function pieceOf(out: number[], p: number[], n: number, j: number) {
  if (n === 1) {
    out.push(p[0], p[1], p[0], p[1]);
    return;
  }
  const ax = j === 1 ? p[0] : (p[j * 2 - 2] + p[j * 2]) / 2, ay = j === 1 ? p[1] : (p[j * 2 - 1] + p[j * 2 + 1]) / 2;
  const cx = p[j * 2], cy = p[j * 2 + 1];
  if (j === n - 1) {
    out.push(ax, ay, cx, cy);
    return;
  }
  const bx = (cx + p[j * 2 + 2]) / 2, by = (cy + p[j * 2 + 3]) / 2;
  // a curve strays from the chord over 1/f of it by at most a quarter of |a - 2c + b| / f^2
  const f = Math.max(1, Math.ceil(Math.sqrt(Math.hypot(ax - 2 * cx + bx, ay - 2 * cy + by) / 2)));
  let x = ax, y = ay;
  for (let t = 1; t <= f; t++) {
    const u = t / f, v = 1 - u;
    const nx = v * v * ax + 2 * u * v * cx + u * u * bx, ny = v * v * ay + 2 * u * v * cy + u * u * by;
    out.push(x, y, nx, ny);
    x = nx;
    y = ny;
  }
}
/** The squared distance from x, y to the nearest of the straight pieces in s (flat x0, y0, x1, y1 runs). */
function nearest(x: number, y: number, s: number[]) {
  let top = Infinity;
  for (let i = 0; i + 3 < s.length; i += 4) top = Math.min(top, toSeg(x, y, s[i], s[i + 1], s[i + 2], s[i + 3]));
  return top;
}
/** The grid an eraser's change is looked at on, in logical px (one px of the halo). */
const CELL = 4;
/** How far a point of a grid square is from its centre at most. */
const CORNER = CELL * Math.SQRT1_2;
/**
 * Where an eraser stroke of radius r may cover the page differently now that its smoothed path runs through all of
 * its points p, not only its first n: the centres of the grid squares that may hold such a place (flat x, y pairs).
 * Only the end of the path changes (see trace): its last piece then, its pieces from that piece's start on now. A
 * square is left out when it is beyond the reach of both, or certainly covered before and after, by them or by the
 * unchanged pieces just before them (the half px of soft edge on the halo and of straight pieces allowed for), so a
 * stroke the eraser has already gone over, or only passes alongside, is left alone. Null when the new part is too long
 * to look at this way.
 */
function changedAt(p: number[], n: number, r: number): number[] | null {
  const m = p.length >> 1;
  if (m - n > 16) return null;
  const was: number[] = [], now: number[] = [], kept: number[] = [];
  if (n) pieceOf(was, p, n, n - 1);
  for (let j = Math.max(1, n - 1); j < Math.max(2, m); j++) pieceOf(now, p, m, j);
  const slack = CORNER + 2 + 0.5;
  // the unchanged pieces just before, back as far as the eraser reaches
  for (let j = n - 2, run = 0; j >= 1 && j > n - 34 && run < 2 * r + 2 * slack; j--) {
    const from = kept.length;
    pieceOf(kept, p, n, j);
    for (let i = from; i < kept.length; i += 4) run += Math.hypot(kept[i + 2] - kept[i], kept[i + 3] - kept[i + 1]);
  }
  const b = grow(bounds(was.concat(now)), r + slack);
  const far = (r + slack) ** 2, sure = Math.max(0, r - slack) ** 2;
  const out: number[] = [];
  for (let y = Math.floor(b[1] / CELL) * CELL; y <= b[3]; y += CELL)
    for (let x = Math.floor(b[0] / CELL) * CELL; x <= b[2]; x += CELL) {
      const dw = nearest(x, y, was), dn = nearest(x, y, now);
      if (Math.min(dw, dn) > far || Math.max(dw, dn) <= sure || nearest(x, y, kept) <= sure) continue;
      out.push(x, y);
    }
  return out;
}
/** Whether the line through the points of p comes within d of one of the points q (flat x, y pairs, in box qb). */
function reaches(p: number[], q: number[], qb: Box, d: number) {
  const d2 = d * d;
  for (let j = 0; j + 1 < p.length; j += 2) {
    const ax = p[j], ay = p[j + 1], bx = p[j + 2] ?? ax, by = p[j + 3] ?? ay;
    const x0 = Math.min(ax, bx) - d, x1 = Math.max(ax, bx) + d, y0 = Math.min(ay, by) - d, y1 = Math.max(ay, by) + d;
    if (x0 > qb[2] || x1 < qb[0] || y0 > qb[3] || y1 < qb[1]) continue;
    for (let i = 0; i + 1 < q.length; i += 2) {
      const x = q[i], y = q[i + 1];
      if (x >= x0 && x <= x1 && y >= y0 && y <= y1 && toSeg(x, y, ax, ay, bx, by) <= d2) return true;
    }
  }
  return false;
}

/** The smoothed path through a stroke's points at scale s, moved by ox, oy canvas px. */
function trace(g: CanvasRenderingContext2D, p: number[], s: number, ox = 0, oy = 0) {
  const n = p.length >> 1;
  g.beginPath();
  g.moveTo(p[0] * s - ox, p[1] * s - oy);
  if (n === 1) {
    g.lineTo(p[0] * s - ox + 0.01, p[1] * s - oy);
    return;
  }
  for (let i = 1; i < n - 1; i++) {
    const x = p[i * 2] * s - ox, y = p[i * 2 + 1] * s - oy;
    g.quadraticCurveTo(x, y, (x + p[i * 2 + 2] * s - ox) / 2, (y + p[i * 2 + 3] * s - oy) / 2);
  }
  g.lineTo(p[n * 2 - 2] * s - ox, p[n * 2 - 1] * s - oy);
}

/**
 * The smoothed path of an eraser stroke, only the pieces within reach r (logical px) of box b (logical px), so a long
 * stroke costs only where it is. The stroke is round-capped and joined, so pieces stroked apart cover what it does.
 */
function traceNear(g: CanvasRenderingContext2D, p: number[], s: number, ox: number, oy: number, b: Box, r: number) {
  const n = p.length >> 1;
  if (n < 3) return trace(g, p, s, ox, oy);
  const near = (x0: number, y0: number, x1: number, y1: number, x2: number, y2: number) =>
    Math.min(x0, x1, x2) - r <= b[2] && Math.max(x0, x1, x2) + r >= b[0] && Math.min(y0, y1, y2) - r <= b[3] && Math.max(y0, y1, y2) + r >= b[1];
  g.beginPath();
  let open = false;
  let sx = p[0], sy = p[1];
  // piece i runs from (sx, sy) through point i to the midpoint after it; the last runs straight to the last point
  for (let i = 1; i < n; i++) {
    const last = i === n - 1;
    const cx = p[i * 2], cy = p[i * 2 + 1];
    const ex = last ? cx : (cx + p[i * 2 + 2]) / 2, ey = last ? cy : (cy + p[i * 2 + 3]) / 2;
    if (near(sx, sy, cx, cy, ex, ey)) {
      if (!open) g.moveTo(sx * s - ox, sy * s - oy);
      if (last) g.lineTo(ex * s - ox, ey * s - oy);
      else g.quadraticCurveTo(cx * s - ox, cy * s - oy, ex * s - ox, ey * s - oy);
      open = true;
    } else open = false;
    sx = ex;
    sy = ey;
  }
}

/** One pass of a stroke's light: line width and blur in canvas px, alpha, colour, and whether only its blur lands. */
type Light = [number, number, number, string, boolean];
/**
 * A stroke's light on the halo at scale s, as passes. A soft-glow line is light alone, three blurs of one line no
 * wider than the stroke: a tight bright glow around its core, its halo, and a wider, fainter breath of the same light,
 * as a light source has. None of the line itself lands, so the light fades smoothly from the core at every size. All
 * of it starts from a line an eraser can cut (see haloPass), so one pass takes it all away. An eraser has none.
 */
function lights(st: Stroke, s: number): Light[] {
  const got = lightsKept.get(st);
  if (got?.s === s) return got.l;
  const l = lightsOf(st, s);
  lightsKept.set(st, { s, l });
  return l;
}
/** Each stroke's light at the scale last asked for: it depends only on the stroke's ink, size and tool. */
const lightsKept = new WeakMap<Stroke, { s: number; l: Light[] }>();
function lightsOf(st: Stroke, s: number): Light[] {
  if (st.m === 'erase' || !st.p.length) return [];
  const ink = INKS[st.i] ?? INKS[0];
  if (st.m === 'glow') {
    const w = Math.max(1, st.w * 1.2 * s);
    return [
      [w, (st.w * 0.7 + 4) * s, 1, ink.mid ?? ink.halo, true],
      [w, (st.w * 2 + 28) * s, 0.9, ink.halo, true],
      [w, (st.w * 3.6 + 56) * s, 0.55, ink.halo, true],
    ];
  }
  return [[Math.max(1, st.w * 1.25 * s), Math.max(4, (st.w * 2.2 + 26) * s), 1, ink.halo, false]];
}
/** How far a stroke's light reaches from its points, in logical px (a blur has faded out at 1.5 times its size). */
const reach = (st: Stroke, s: number) => Math.max(0, ...lights(st, s).map(([w, blur]) => (w / 2 + blur * 1.5 + 2) / s));
/** Half the widest line a stroke's light starts from, in logical px at the halo's scale. */
const lineHalf = (st: Stroke) => Math.max(2, st.w * 0.65);
/** Whether eraser stroke e (in box eb) may pass over the line stroke a (in box ab) takes its light from. */
const crosses = (a: Stroke, ab: Box, e: Stroke, eb: Box) => meets(grow(ab, lineHalf(a) + (e.w * ERASE) / 2 + 4), eb);
/** For each stroke, the eraser strokes after it that pass over it (none for most). */
function eraserCuts(strokes: Stroke[]) {
  const out: (Stroke[] | undefined)[] = [];
  const at = strokes.flatMap((s, k) => (s.m === 'erase' ? [k] : []));
  if (!at.length) return out;
  const box = strokes.map((s) => bounds(s.p));
  strokes.forEach((s, i) => {
    if (s.m === 'erase') return;
    for (const k of at) if (k > i && crosses(s, box[i], strokes[k], box[k])) (out[i] ??= []).push(strokes[k]);
  });
  return out;
}

/**
 * Scratch canvases for cut lines, used in turn. The canvas a scratch canvas was drawn on holds its picture until that
 * one is drawn itself, and drawing on the scratch canvas before then makes the browser copy it first: with one scratch
 * canvas, that copy took most of an eraser frame. Each is never smaller than any use of it, so it isn't made again.
 */
const scratch: HTMLCanvasElement[] = [];
let turn = 0;
/** A colour as its opaque part and its alpha, so a see-through light draws the same with or without a cut. */
function solid(c: string): [string, number] {
  let o = solids.get(c);
  if (!o) {
    const m = /^rgba\((\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\)$/.exec(c);
    solids.set(c, (o = m ? [`rgb(${m[1]},${m[2]},${m[3]})`, +m[4]] : [c, 1]));
  }
  return o;
}
const solids = new Map<string, [string, number]>();
/**
 * Halo pass at scale s onto an opaque black canvas, or a clear one laid over it later with the same blend (screen, so
 * overlapping light adds softly), its origin at ox, oy canvas px of the halo. cut: the eraser strokes drawn after this
 * one. They cut its line before it glows, so its light goes out where it was erased while the light of everything
 * else stays. An eraser stroke adds no light of its own.
 */
export function haloPass(g: CanvasRenderingContext2D, st: Stroke, s: number, cut?: Stroke[], ox = 0, oy = 0) {
  const passes = lights(st, s);
  if (!passes.length) return;
  g.save();
  g.globalCompositeOperation = 'screen';
  g.lineCap = 'round';
  g.lineJoin = 'round';
  // a cut line is drawn on a scratch canvas holding the part of the line whose light reaches this canvas (box r, in
  // its px), so the light of a line partly off this canvas is all there; passes from the same line share one cut
  const W = g.canvas.width, H = g.canvas.height;
  const M = cut?.length ? Math.ceil(Math.max(...passes.map(([w, blur]) => w / 2 + blur * 1.5))) + 2 : 0;
  const lb = bounds(st.p), lw = Math.max(...passes.map(([w]) => w)) / 2 + 2;
  const r: Box = [Math.floor(Math.max(-M, lb[0] * s - ox - lw)), Math.floor(Math.max(-M, lb[1] * s - oy - lw)), Math.ceil(Math.min(W + M, lb[2] * s - ox + lw)), Math.ceil(Math.min(H + M, lb[3] * s - oy + lw))];
  const rw = r[2] - r[0], rh = r[3] - r[1];
  if (cut?.length && (rw <= 0 || rh <= 0)) {
    g.restore();
    return;
  }
  // a pass whose blur alone lands draws its line this far to the left, off the canvas, and its blur back in place
  const far = Math.ceil(Math.max(W, lb[2] * s - ox) + 2 * M + 2 * lw) + 2;
  let held = '';
  let c: HTMLCanvasElement | null = null;
  for (const [w, blur, a, color, only] of passes) {
    const [rgb, alpha] = solid(color);
    const off = only ? far : 0;
    g.globalAlpha = a * alpha;
    g.lineWidth = w;
    g.shadowBlur = blur;
    g.shadowOffsetX = off;
    g.strokeStyle = g.shadowColor = rgb;
    if (!cut?.length) {
      trace(g, st.p, s, ox + off, oy);
      g.stroke();
      continue;
    }
    // only box r of a scratch canvas is used. A line whose blur alone lands may be any colour there, so passes from
    // one line share one cut
    const key = only ? `${w}` : `${w} ${rgb}`;
    if (held !== key || !c) {
      held = key;
      turn = (turn + 1) % 16;
      c = scratch[turn] ??= document.createElement('canvas');
      if (c.width < rw + 2 || c.height < rh + 2) [c.width, c.height] = [Math.max(c.width, rw + 2), Math.max(c.height, rh + 2)];
      const cg = ctx2d(c);
      cg.clearRect(0, 0, rw + 2, rh + 2);
      cg.lineCap = 'round';
      cg.lineJoin = 'round';
      cg.strokeStyle = rgb;
      cg.lineWidth = w;
      trace(cg, st.p, s, ox + r[0], oy + r[1]);
      cg.stroke();
      // an opaque cut, so it takes the light out completely
      cg.globalCompositeOperation = 'destination-out';
      cg.strokeStyle = '#000';
      // the part of the scratch canvas in use covers this box of the page, in logical px
      const box: Box = [(ox + r[0]) / s, (oy + r[1]) / s, (ox + r[2]) / s, (oy + r[3]) / s];
      for (const e of cut) {
        // one with no points cuts nothing
        if (!e.p.length) continue;
        cg.lineWidth = e.w * ERASE * s;
        traceNear(cg, e.p, s, ox + r[0], oy + r[1], box, (e.w * ERASE) / 2 + 2 / s);
        cg.stroke();
      }
      cg.globalCompositeOperation = 'source-over';
    }
    g.drawImage(c, 0, 0, rw, rh, r[0] - off, r[1], rw, rh);
  }
  g.restore();
}

export function inkPass(g: CanvasRenderingContext2D, st: Stroke, s: number) {
  if (!st.p.length) return;
  const ink = INKS[st.i] ?? INKS[0];
  g.lineCap = 'round';
  g.lineJoin = 'round';
  trace(g, st.p, s);
  if (st.m === 'erase') {
    g.save();
    g.globalCompositeOperation = 'destination-out';
    g.strokeStyle = '#000';
    g.lineWidth = st.w * ERASE * s;
    g.stroke();
    g.restore();
    return;
  }
  if (st.m === 'glow') {
    // the core: a thin bright line (its soft edge is light, on the halo: see lights)
    g.strokeStyle = ink.core ?? ink.body;
    g.lineWidth = Math.max(1.4, st.w * 0.26) * s;
    g.stroke();
    return;
  }
  g.strokeStyle = ink.body;
  g.lineWidth = st.w * s;
  g.stroke();
  if (ink.mid) {
    g.strokeStyle = ink.mid;
    g.lineWidth = st.w * 0.62 * s;
    g.stroke();
  }
  if (ink.core) {
    g.strokeStyle = ink.core;
    g.lineWidth = Math.max(1.4, st.w * 0.3) * s;
    g.stroke();
  }
}

/**
 * The least change of light in a px (r + g + b) that shows. Less is the light's rounding: a cut far off the page moves
 * the light on it by a fraction of a step, which rounds up or down with the light already there.
 */
const LIT = 4;
/** A canvas the CPU reads back, for takes. */
let probe: CanvasRenderingContext2D | null = null;
/**
 * Whether eraser stroke e, drawn after the strokes (each in its box, logical px) on a page of kind W by H, takes
 * anything the page shows: at least half a px of a stroke's ink or of the line its light starts from, which no eraser
 * stroke after that stroke took already, on the page, or off it where that changes the light the page shows (see dims).
 * They are laid out as the ink layer is (see renderDrawing), only where e can meet them, then kept only under e.
 * Passing close beside a line, over paper an eraser already cleared, or over ink too far off the page to show takes
 * nothing.
 */
function takes(strokes: Stroke[], boxes: Box[], e: Stroke, kind: Paper, W: number, H: number) {
  const eb = grow(bounds(e.p), (e.w * ERASE) / 2 + 1);
  // where each stroke e may meet shows: on the page, and as far off it as its light reaches
  const shows = new Map<number, Box>();
  let b: Box | null = null;
  for (let i = 0; i < strokes.length; i++) {
    const s = strokes[i];
    if (s.m === 'erase' || !s.p.length) continue;
    const pg = grow([0, 0, W, H], reach(s, HALO)), sb = grow(boxes[i], lineHalf(s) + 1);
    const v: Box = [Math.max(sb[0], pg[0]), Math.max(sb[1], pg[1]), Math.min(sb[2], pg[2]), Math.min(sb[3], pg[3])];
    if (v[2] <= v[0] || v[3] <= v[1] || !meets(v, eb)) continue;
    shows.set(i, pg);
    b = join(b, v);
  }
  if (!b) return false;
  const x0 = Math.floor(Math.max(b[0], eb[0])), y0 = Math.floor(Math.max(b[1], eb[1]));
  const w = Math.ceil(Math.min(b[2], eb[2])) - x0, h = Math.ceil(Math.min(b[3], eb[3])) - y0;
  if (w <= 0 || h <= 0) return false;
  const pb: Box = [x0, y0, x0 + w, y0 + h];
  const g = (probe ??= document.createElement('canvas').getContext('2d', { willReadFrequently: true })!);
  // a new size clears it and its state
  g.canvas.width = w;
  g.canvas.height = h;
  g.translate(-x0, -y0);
  g.lineCap = 'round';
  g.lineJoin = 'round';
  for (let i = Math.min(...shows.keys()); i < strokes.length; i++) {
    const s = strokes[i], pg = shows.get(i);
    if (s.m === 'erase') {
      if (meets(grow(boxes[i], (s.w * ERASE) / 2 + 1), pb)) inkPass(g, s, 1);
      continue;
    }
    if (!pg) continue;
    g.save();
    clip(g, pg);
    inkPass(g, s, 1);
    g.strokeStyle = '#000';
    g.lineWidth = Math.max(...lights(s, HALO).map(([lw]) => lw)) / HALO;
    trace(g, s.p, 1);
    g.stroke();
    g.restore();
  }
  g.globalCompositeOperation = 'destination-in';
  g.lineWidth = e.w * ERASE;
  trace(g, e.p, 1);
  g.stroke();
  const a = g.getImageData(0, 0, w, h).data;
  g.canvas.width = g.canvas.height = 0;
  let off = false;
  for (let k = 3; k < a.length; k += 4) {
    if (a[k] < 128) continue;
    const at = (k - 3) >> 2, x = x0 + (at % w), y = y0 + Math.floor(at / w);
    if (x >= 0 && x < W && y >= 0 && y < H) return true;
    off = true;
  }
  return off && dims(strokes, e, kind, W, H);
}
/**
 * Whether eraser stroke e, drawn after the strokes on a page of kind W by H, changes what the page shows: its render
 * (paper, light and ink) with e differs from its render with the same eraser stroke without points, which cuts
 * nothing, by at least LIT in some px. Both lay the light of the lines e passes over the same way, so only what e's
 * cut takes counts, and only where nothing over it hides it.
 */
function dims(strokes: Stroke[], e: Stroke, kind: Paper, W: number, H: number) {
  const cuts = eraserCuts([...strokes, e]), none: Stroke = { ...e, p: [] };
  const was = renderDrawing([...strokes, none], kind, W, W, H, cuts.map((c) => c?.map((k) => (k === e ? none : k)))), now = renderDrawing([...strokes, e], kind, W, W, H, cuts);
  const a = ctx2d(was).getImageData(0, 0, was.width, was.height).data, b = ctx2d(now).getImageData(0, 0, now.width, now.height).data;
  was.width = was.height = now.width = now.height = 0;
  for (let k = 0; k < a.length; k += 4) if (Math.abs(a[k] - b[k]) + Math.abs(a[k + 1] - b[k + 1]) + Math.abs(a[k + 2] - b[k + 2]) >= LIT) return true;
  return false;
}

/** The page under the ink: void with a cold lift; an ally page adds a violet shadow pool to stand in. */
export function paintPaper(g: CanvasRenderingContext2D, w: number, h: number, kind: Paper) {
  g.save();
  g.globalCompositeOperation = 'source-over';
  g.fillStyle = '#07080f';
  g.fillRect(0, 0, w, h);
  const lift = g.createRadialGradient(w * 0.5, h * 0.3, 0, w * 0.5, h * 0.3, Math.max(w, h) * 0.78);
  lift.addColorStop(0, 'rgba(22,48,86,0.62)');
  lift.addColorStop(0.55, 'rgba(12,26,50,0.32)');
  lift.addColorStop(1, 'rgba(7,8,15,0)');
  g.fillStyle = lift;
  g.fillRect(0, 0, w, h);
  if (kind === 'ally') {
    g.globalCompositeOperation = 'screen';
    const cx = w * 0.5, cy = h * 0.8;
    g.translate(cx, cy);
    g.scale(1, 0.16);
    const pool = g.createRadialGradient(0, 0, 0, 0, 0, w * 0.42);
    pool.addColorStop(0, 'rgba(123,63,228,0.55)');
    pool.addColorStop(0.45, 'rgba(80,40,170,0.3)');
    pool.addColorStop(1, 'rgba(40,20,90,0)');
    g.fillStyle = pool;
    g.beginPath();
    g.arc(0, 0, w * 0.42, 0, Math.PI * 2);
    g.fill();
    g.lineWidth = w * 0.006;
    g.strokeStyle = 'rgba(150,120,255,0.35)';
    g.beginPath();
    g.arc(0, 0, w * 0.3, 0, Math.PI * 2);
    g.stroke();
  }
  g.restore();
}

/**
 * Renders a stored drawing to a new canvas outW px wide (paper, halo, ink). Pure function of its inputs. cuts: for each
 * stroke, the eraser strokes after it that pass over it.
 */
export function renderDrawing(strokes: Stroke[], kind: Paper, outW: number, W = PAGE[kind].w, H = PAGE[kind].h, cuts = eraserCuts(strokes)) {
  const q = outW / W;
  const out = canvas(outW, H * q);
  const g = ctx2d(out);
  paintPaper(g, out.width, out.height, kind);
  const hc = canvas(W * HALO, H * HALO);
  const hg = ctx2d(hc);
  hg.fillStyle = '#000';
  hg.fillRect(0, 0, hc.width, hc.height);
  strokes.forEach((st, i) => haloPass(hg, st, HALO, cuts[i]));
  g.save();
  g.globalCompositeOperation = 'screen';
  g.imageSmoothingEnabled = true;
  g.imageSmoothingQuality = 'high';
  g.drawImage(hc, 0, 0, out.width, out.height);
  g.restore();
  // an eraser cuts ink only, so a drawing that has one inks its own layer and lays it over the paper
  const layer = strokes.some((st) => st.m === 'erase') ? canvas(out.width, out.height) : null;
  const ig = layer ? ctx2d(layer) : g;
  for (const st of strokes) inkPass(ig, st, q);
  if (layer) g.drawImage(layer, 0, 0);
  return out;
}

export function canvasBlob(c: HTMLCanvasElement, type = 'image/png', quality?: number): Promise<Blob | null> {
  return new Promise((r) => {
    try {
      c.toBlob((b) => r(b), type, quality);
    } catch {
      r(null);
    }
  });
}

export interface PadOpts {
  kind: Paper;
  /** reduced motion: no fingertip glow, motes or settle */
  still?: () => boolean;
  strokes?: Stroke[];
  onChange?: () => void;
  onStroke?: () => void;
}

/**
 * The drawing surface: paper, committed halo, live halo, committed ink, live ink.
 * Pointer events with coalesced points, streamlined toward the finger and smoothed with quadratic midpoints.
 * Two-finger tap undoes. touch-action: none, so nothing scrolls or zooms while drawing. An eraser stroke works on the
 * committed layers themselves, from a copy of them taken as it starts, so the page shows exactly what it will keep.
 */
export class InkPad {
  readonly el: HTMLDivElement;
  readonly W: number;
  readonly H: number;
  inkIdx = 1;
  sizeIdx = 1;
  private picked: Tool = 'brush';
  strokes: Stroke[] = [];
  /**
   * The light of the strokes in groups of a few (see restAt), kept between eraser strokes while the eraser is the
   * tool and made ahead of it a group at a time, so an eraser stroke reaching a stroke draws again only the light of
   * its group, from its first reach on.
   */
  private kept: { size: number; groups: Group[] } = { size: 0, groups: [] };
  private warming: (() => void) | null = null;
  get tool() {
    return this.picked;
  }
  set tool(t: Tool) {
    this.picked = t;
    if (t === 'erase') this.warmSoon();
    else this.dropKept();
  }
  /**
   * The eraser stroke in progress (see erase): the committed ink and light as they were when it started, the light of
   * the strokes it hasn't reached, each stroke's box, longest step, earlier cuts and the box its light fills on the
   * halo, the strokes it has reached with their own light as it cuts them, that light laid together in bins of a few
   * in the order it reached them, and how many of its points are done.
   */
  private er: {
    ink: HTMLCanvasElement;
    halo: HTMLCanvasElement;
    rest: HTMLCanvasElement;
    box: Box[];
    step: number[];
    cuts: (Stroke[] | undefined)[];
    lit: (Box | undefined)[];
    near: Map<number, HTMLCanvasElement>;
    bins: Bin[];
    bin: Map<number, Bin>;
    groups: Group[];
    size: number;
    done: number;
  } | null = null;
  private spare: { ink: HTMLCanvasElement; halo: HTMLCanvasElement; rest: HTMLCanvasElement } | null = null;
  private undoStack: Stroke[][] = [];
  private redoStack: Stroke[][] = [];
  private paper: HTMLCanvasElement;
  private halo: HTMLCanvasElement;
  private haloLive: HTMLCanvasElement;
  private ink: HTMLCanvasElement;
  private live: HTMLCanvasElement;
  private fx: HTMLCanvasElement;
  private fg: CanvasRenderingContext2D;
  private tip: { x: number; y: number; off: number; ring: number } | null = null;
  private motes: { x: number; y: number; vx: number; vy: number; born: number; life: number; r: number; c: string }[] = [];
  private travel = 0;
  private fxBusy = false;
  private hg: CanvasRenderingContext2D;
  private hlg: CanvasRenderingContext2D;
  private ig: CanvasRenderingContext2D;
  private lg: CanvasRenderingContext2D;
  private cur: { st: Stroke; id: number; left: number; top: number; k: number; t0: number; box: [number, number, number, number] } | null = null;
  private lastBox: [number, number, number, number] | null = null;
  private pointers = new Map<number, { x: number; y: number; t: number }>();
  private twoFinger: { t: number; moved: boolean } | null = null;
  private raf = 0;
  private offs: (() => void)[] = [];
  /**
   * when each frame while drawing began and how long it took, in ms (an eraser's: only those that erased more), for
   * the perf check
   */
  readonly frames: [number, number][] = [];

  constructor(readonly opts: PadOpts) {
    const { w, h } = PAGE[opts.kind];
    this.W = w;
    this.H = h;
    const mk = (cls: string, cw: number, ch: number) => {
      const c = canvas(cw, ch);
      c.className = `dq-ink-c ${cls}`;
      c.setAttribute('aria-hidden', 'true');
      return c;
    };
    this.paper = mk('dq-ink-paper', w * HALO, h * HALO);
    this.halo = mk('dq-ink-halo', w * HALO, h * HALO);
    this.haloLive = mk('dq-ink-halo', w * HALO, h * HALO);
    this.ink = mk('dq-ink-ink', w, h);
    this.live = mk('dq-ink-live', w, h);
    this.hg = ctx2d(this.halo);
    this.hlg = ctx2d(this.haloLive);
    this.ig = ctx2d(this.ink);
    this.lg = ctx2d(this.live);
    this.fx = mk('dq-ink-fx', w * FX, h * FX);
    this.fg = ctx2d(this.fx);
    paintPaper(ctx2d(this.paper), this.paper.width, this.paper.height, opts.kind);
    this.hlg.fillStyle = '#000';
    this.hlg.fillRect(0, 0, this.haloLive.width, this.haloLive.height);
    this.el = document.createElement('div');
    this.el.className = `dq-ink-stage dq-ink-stage--${opts.kind}`;
    this.el.style.aspectRatio = `${w} / ${h}`;
    this.el.append(this.paper, this.halo, this.haloLive, this.ink, this.fx, this.live);
    this.strokes = opts.strokes ? opts.strokes.slice() : [];
    this.redraw();
    const on = <K extends keyof HTMLElementEventMap>(t: EventTarget, type: K | string, fn: (e: never) => void, o?: AddEventListenerOptions) => {
      t.addEventListener(type, fn as EventListener, o);
      this.offs.push(() => t.removeEventListener(type, fn as EventListener, o));
    };
    on(this.live, 'pointerdown', this.down);
    on(this.live, 'pointermove', this.move);
    on(this.live, 'pointerup', this.up);
    on(this.live, 'pointercancel', this.up);
    on(this.live, 'lostpointercapture', this.up);
    on(this.live, 'contextmenu', (e: Event) => e.preventDefault());
    const stop = (e: Event) => e.cancelable && e.preventDefault();
    on(this.el, 'touchstart', stop, { passive: false });
    on(this.el, 'touchmove', stop, { passive: false });
    on(this.el, 'gesturestart', stop);
  }

  get canUndo() {
    return this.undoStack.length > 0;
  }
  get canRedo() {
    return this.redoStack.length > 0;
  }
  get drawing() {
    return !!this.cur;
  }
  /** The page moved or changed size under a stroke in progress: its next points land where the pointer is on it now. */
  moved() {
    const c = this.cur;
    if (!c) return;
    const r = this.live.getBoundingClientRect();
    c.left = r.left;
    c.top = r.top;
    c.k = this.W / Math.max(1, r.width);
  }

  private push() {
    this.undoStack.push(this.strokes);
    if (this.undoStack.length > 300) this.undoStack.shift();
    this.redoStack = [];
  }

  undo() {
    const prev = this.undoStack.pop();
    if (!prev) return false;
    this.redoStack.push(this.strokes);
    this.strokes = prev;
    this.redraw();
    this.opts.onChange?.();
    return true;
  }

  redo() {
    const next = this.redoStack.pop();
    if (!next) return false;
    this.undoStack.push(this.strokes);
    this.strokes = next;
    this.redraw();
    this.opts.onChange?.();
    return true;
  }

  clear() {
    if (!this.strokes.length) return false;
    this.push();
    this.strokes = [];
    this.redraw();
    this.opts.onChange?.();
    return true;
  }

  /** Replaces the page (a saved drawing or a draft opened again). History starts fresh from here. */
  load(strokes: Stroke[]) {
    this.strokes = strokes.slice();
    this.undoStack = [];
    this.redoStack = [];
    this.redraw();
    this.opts.onChange?.();
  }

  private mark: { of: Stroke[]; ink: HTMLCanvasElement; halo: HTMLCanvasElement } | null = null;
  private keepMark(of: Stroke[]) {
    const m = (this.mark ??= { of, ink: canvas(this.W, this.H), halo: canvas(this.halo.width, this.halo.height) });
    m.of = of;
    paste(ctx2d(m.ink), this.ink);
    paste(ctx2d(m.halo), this.halo);
  }
  private erasedFrom(k: number) {
    return this.strokes.some((st, i) => i >= k && st.m === 'erase');
  }
  private pasteMark() {
    const m = this.mark;
    if (!m || !m.of.every((st, i) => st === this.strokes[i]) || this.erasedFrom(m.of.length)) return 0;
    if (!ctx2d(m.halo).getImageData(0, 0, 1, 1).data[3]) return 0;
    paste(this.ig, m.ink);
    paste(this.hg, m.halo);
    return m.of.length;
  }

  redraw() {
    this.endSettle();
    this.hg.globalCompositeOperation = 'source-over';
    const from = this.pasteMark();
    if (!from) {
      this.ig.clearRect(0, 0, this.W, this.H);
      this.hg.fillStyle = '#000';
      this.hg.fillRect(0, 0, this.halo.width, this.halo.height);
    }
    const cuts = eraserCuts(this.strokes);
    const at = this.strokes.length - MARK;
    const keep = at - from >= MARK && !this.erasedFrom(at);
    this.strokes.forEach((st, i) => {
      if (i < from) return;
      if (keep && i === at) this.keepMark(this.strokes.slice(0, at));
      haloPass(this.hg, st, HALO, cuts[i]);
      inkPass(this.ig, st, 1);
    });
    // the page changed under an eraser stroke in progress (undo by key): it goes on from the page as it is now
    if (this.cur?.st.m === 'erase') {
      this.keepBefore();
      this.erase(this.cur.st);
    }
    this.warmSoon();
  }

  private keepBefore() {
    this.letGo();
    const sp = (this.spare ??= { ink: canvas(this.W, this.H), halo: canvas(this.halo.width, this.halo.height), rest: canvas(this.halo.width, this.halo.height) });
    paste(ctx2d(sp.ink), this.ink);
    paste(ctx2d(sp.halo), this.halo);
    paste(ctx2d(sp.rest), this.halo);
    const cuts = eraserCuts(this.strokes);
    const groups = this.groupsNow(cuts);
    this.er = { ...sp, box: this.strokes.map((s) => bounds(s.p)), step: this.strokes.map((s) => stepOf(s.p)), cuts, lit: [], near: new Map(), bins: [], bin: new Map(), groups, size: this.kept.size, done: 0 };
  }
  /** Lets go of the eraser stroke in progress and the light it kept for the strokes it reached. */
  private letGo() {
    for (const c of this.er?.near.values() ?? []) c.width = c.height = 0;
    for (const bin of this.er?.bins ?? []) bin.c.width = bin.c.height = 0;
    // a group drawn without the strokes this one reached is made again, whole, for the next
    for (const g of this.er?.groups ?? []) if (!g.key) g.ok = false;
    this.er = null;
    this.warmSoon();
  }
  /** The kept groups for the strokes as they are now: one whose strokes or their cuts changed is made again. */
  private groupsNow(cuts: (Stroke[] | undefined)[]) {
    const n = this.strokes.length;
    // a power of two, so adding strokes changes only the last group
    const size = Math.max(4, 2 ** Math.round(Math.log2(Math.sqrt(n / 8))));
    if (this.kept.size !== size) {
      this.dropKept();
      this.kept.size = size;
    }
    const kp = this.kept;
    const count = Math.ceil(n / size);
    while (kp.groups.length > count) {
      const g = kp.groups.pop()!;
      if (g.c) g.c.width = g.c.height = 0;
    }
    for (let k = 0; k < count; k++) {
      const key = this.strokes.slice(k * size, (k + 1) * size).flatMap((st, j) => [st, ...(cuts[k * size + j] ?? []), null]);
      const g = (kp.groups[k] ??= { c: null, box: null, key: null, ok: false });
      if (!g.key || g.key.length !== key.length || g.key.some((v, j) => v !== key[j])) Object.assign(g, { key, box: null, ok: false });
    }
    return kp.groups;
  }
  /** Group k's box on the halo: where the light of its strokes falls (null for none). */
  private groupBox(k: number) {
    const g = this.kept.groups[k], size = this.kept.size;
    const b = (g.box ??= this.strokes.slice(k * size, (k + 1) * size).reduce<Box | null>((a, st) => (lights(st, HALO).length ? join(a, this.lightBox(st)) : a), null));
    return b && b[2] > b[0] && b[3] > b[1] ? b : null;
  }
  /** Draws group k's light again: of all its strokes, or only of those not in near (reached by an eraser stroke). */
  private makeGroup(k: number, cuts: (Stroke[] | undefined)[], near?: Map<number, unknown>) {
    const g = this.kept.groups[k], size = this.kept.size;
    const gb = this.groupBox(k);
    g.ok = true;
    if (!gb) return;
    const [w, h] = [gb[2] - gb[0], gb[3] - gb[1]];
    const c = (g.c ??= canvas(w, h));
    if (c.width !== w || c.height !== h) [c.width, c.height] = [w, h];
    const cg = ctx2d(c);
    cg.clearRect(0, 0, w, h);
    for (let i = k * size; i < Math.min(this.strokes.length, (k + 1) * size); i++) {
      if (near?.has(i)) g.key = null;
      else haloPass(cg, this.strokes[i], HALO, cuts[i], gb[0], gb[1]);
    }
  }
  /** Makes the kept light ahead of the eraser, in the time between frames, while the eraser is the tool. */
  private warm = (idle?: IdleDeadline) => {
    this.warming = null;
    if (this.picked !== 'erase' || this.er) return;
    const cuts = eraserCuts(this.strokes);
    const groups = this.groupsNow(cuts);
    const end = performance.now() + 4;
    for (let k = groups.findIndex((g) => !g.ok); k >= 0; k = groups.findIndex((g) => !g.ok)) {
      if (idle && !idle.didTimeout ? idle.timeRemaining() < 1 : performance.now() > end) return this.warmSoon();
      this.makeGroup(k, cuts);
    }
  };
  private warmSoon() {
    if (this.warming || this.picked !== 'erase' || !this.strokes.length) return;
    if (typeof requestIdleCallback === 'function') {
      const id = requestIdleCallback(this.warm, { timeout: 250 });
      this.warming = () => cancelIdleCallback(id);
    } else {
      const id = window.setTimeout(this.warm, 0);
      this.warming = () => clearTimeout(id);
    }
  }
  /** Lets go of the kept light (not while an eraser stroke uses it). */
  private dropKept() {
    this.warming?.();
    this.warming = null;
    if (this.er) return;
    for (const g of this.kept.groups) if (g.c) g.c.width = g.c.height = 0;
    this.kept = { size: 0, groups: [] };
  }
  /**
   * The light of the strokes the eraser stroke hasn't reached, drawn again in box b of the halo after it reaches more.
   * Each group of strokes keeps its light, drawn again only when one of its strokes was reached, so reaching one
   * more stroke draws again the light of its group alone; the groups' light is laid together.
   */
  private restAt(b: Box) {
    const er = this.er!;
    const g = ctx2d(er.rest);
    g.save();
    clip(g, b);
    g.fillStyle = '#000';
    g.fillRect(b[0], b[1], b[2] - b[0], b[3] - b[1]);
    g.globalCompositeOperation = 'screen';
    er.groups.forEach((grp, k) => {
      const gb = this.groupBox(k);
      if (!gb || !meets(gb, b)) return;
      if (!grp.ok) this.makeGroup(k, er.cuts, er.near);
      g.drawImage(grp.c!, gb[0], gb[1]);
    });
    g.restore();
  }
  /** Box b of the page (logical px) on the halo, in its whole px. */
  private onHalo(b: Box): Box {
    return [Math.max(0, Math.floor(b[0] * HALO)), Math.max(0, Math.floor(b[1] * HALO)), Math.min(this.halo.width, Math.ceil(b[2] * HALO)), Math.min(this.halo.height, Math.ceil(b[3] * HALO))];
  }
  /** The box stroke st's light fills on the halo, in its px. */
  private lightBox(st: Stroke) {
    return this.onHalo(grow(bounds(st.p), reach(st, HALO)));
  }
  /** The box stroke i's light fills on the halo, in its px. */
  private litOf(i: number): Box {
    const er = this.er!;
    return (er.lit[i] ??= this.onHalo(grow(er.box[i], reach(this.strokes[i], HALO))));
  }
  /** The committed ink cut by eraser stroke st from its copy, within box b (all of it without one). */
  private cutInk(st: Stroke, b?: Box) {
    const er = this.er!;
    // in whole px, so nothing at the box's edge is part cut and part copied
    if (b) b = [Math.floor(b[0]), Math.floor(b[1]), Math.ceil(b[2]), Math.ceil(b[3])];
    paste(this.ig, er.ink, b);
    const g = this.ig;
    g.save();
    if (b) {
      // only the pieces of its path that reach the box, so a long stroke costs only where it is
      const w = st.w * ERASE;
      clip(g, b);
      g.lineCap = 'round';
      g.lineJoin = 'round';
      g.globalCompositeOperation = 'destination-out';
      g.strokeStyle = '#000';
      g.lineWidth = w;
      traceNear(g, st.p, 1, 0, 0, b, w / 2 + 2);
      g.stroke();
    } else inkPass(g, st, 1);
    g.restore();
  }
  /**
   * The committed layers cut by the eraser stroke in progress, for its points not done yet (null puts them back as
   * they were). Only what the newest part of the stroke changes is drawn again. The ink is cut again around it from
   * its copy. The light: each stroke it cuts keeps its own light, drawn again, cut, only when the stroke is cut further.
   * A stroke reached for the first time leaves the light of the strokes not reached, drawn again only where its light
   * was. The light is then laid together only where the light of the strokes it cut falls.
   */
  private erase(st: Stroke | null) {
    const er = this.er!;
    if (!st) {
      paste(this.ig, er.ink);
      paste(this.hg, er.halo);
      return;
    }
    const p = st.p;
    if (p.length >> 1 <= er.done) return;
    // the path is smoothed through midpoints, so the last two points done change shape as more arrive
    const k = Math.max(0, er.done - 2) * 2;
    const was = er.done;
    er.done = p.length >> 1;
    const r = (st.w * ERASE) / 2;
    const tail = bounds(p, k);
    this.cutInk(st, grow(tail, r + 4));
    // the strokes whose line the eraser now covers differently: their light changes. A smoothed line stays within a
    // quarter step of the line through its points, and its edge on the halo is soft for half a px (2 here)
    const q = changedAt(p, was, r);
    const cut: number[] = [];
    if (q) {
      if (!q.length) return;
      const qb = bounds(q);
      this.strokes.forEach((s, i) => {
        const b = er.box[i], d = lineHalf(s) + 2 + er.step[i] * 0.3 + CORNER;
        if (b[0] - d > qb[2] || b[2] + d < qb[0] || b[1] - d > qb[3] || b[3] + d < qb[1]) return;
        if (lights(s, HALO).length && reaches(s.p, q, qb, d)) cut.push(i);
      });
    } else {
      // too many new points at once to look at closely: every stroke near them, 6 more for the light's soft edge
      const slack = stepOf(p, k) * 0.3 + 6;
      this.strokes.forEach((s, i) => {
        const d = lineHalf(s) + r + er.step[i] * 0.3 + slack;
        if (lights(s, HALO).length && meets(grow(er.box[i], d), tail) && touches(s.p, p, k, d)) cut.push(i);
      });
    }
    if (!cut.length) return;
    let fresh: Box | null = null;
    let area: Box | null = null;
    // where each stroke's light changes: around the newest part of the eraser, as far as its light reaches. Only there
    // the page is laid together again; one reached for the first time gets its own light whole, the same as the
    // page shows of it elsewhere, as the eraser hadn't reached its line before
    const at = new Map<number, Box>();
    const newly: number[] = [];
    for (const i of cut) {
      const lb = this.litOf(i);
      const b = this.onHalo(grow(tail, r + 2 + reach(this.strokes[i], HALO)));
      const ch: Box = [Math.max(b[0], lb[0]), Math.max(b[1], lb[1]), Math.min(b[2], lb[2]), Math.min(b[3], lb[3])];
      if (er.near.has(i)) at.set(i, ch);
      else {
        fresh = join(fresh, lb);
        newly.push(i);
        er.near.set(i, canvas(lb[2] - lb[0], lb[3] - lb[1]));
        // in a bin with those reached just before it, which the eraser is likely cutting with it
        let bin = er.bins[er.bins.length - 1];
        if (!bin || bin.of.length >= BIN) er.bins.push((bin = { c: canvas(this.halo.width, this.halo.height), box: lb, of: [] }));
        bin.of.push(i);
        bin.box = join(bin.box, lb);
        er.bin.set(i, bin);
        at.set(i, lb);
      }
      area = join(area, ch);
    }
    if (fresh) {
      // their groups' light no longer holds theirs
      for (const i of newly) er.groups[Math.floor(i / er.size)].ok = false;
      this.restAt(fresh);
    }
    for (const i of cut) {
      const c = er.near.get(i)!, lb = this.litOf(i), b = at.get(i)!;
      const g = ctx2d(c);
      const cb: Box = [b[0] - lb[0], b[1] - lb[1], b[2] - lb[0], b[3] - lb[1]];
      g.save();
      clip(g, cb);
      g.clearRect(cb[0], cb[1], cb[2] - cb[0], cb[3] - cb[1]);
      haloPass(g, this.strokes[i], HALO, [...(er.cuts[i] ?? []), st], lb[0], lb[1]);
      g.restore();
    }
    // the bins of the strokes it cut lay their strokes' light together again where it changed
    const redo = new Map<Bin, Box>();
    for (const i of cut) {
      const bin = er.bin.get(i)!;
      redo.set(bin, join(redo.get(bin) ?? null, at.get(i)!));
    }
    for (const [bin, b] of redo) {
      const g = ctx2d(bin.c);
      g.save();
      clip(g, b);
      g.clearRect(b[0], b[1], b[2] - b[0], b[3] - b[1]);
      g.globalCompositeOperation = 'screen';
      for (const i of bin.of) {
        const lb = this.litOf(i);
        if (meets(lb, b)) g.drawImage(er.near.get(i)!, lb[0], lb[1]);
      }
      g.restore();
    }
    const g = this.hg;
    paste(g, er.rest, area!);
    g.save();
    clip(g, area!);
    g.globalCompositeOperation = 'screen';
    for (const bin of er.bins) if (meets(bin.box, area!)) g.drawImage(bin.c, 0, 0);
    g.restore();
  }
  /** Lets go of the stroke in progress without keeping it. */
  private drop() {
    const c = this.cur;
    this.cur = null;
    if (c?.st.m === 'erase') {
      this.erase(null);
      this.letGo();
    }
    this.clearLive();
  }

  private down = (e: PointerEvent) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, t: performance.now() });
    if (this.pointers.size === 2 && this.cur && performance.now() - this.cur.t0 < 260 && this.cur.st.p.length < 24) {
      this.drop();
      this.twoFinger = { t: performance.now(), moved: false };
      return;
    }
    if (this.cur || this.twoFinger) return;
    try {
      this.live.setPointerCapture(e.pointerId);
    } catch {
      /* capture is best effort */
    }
    const r = this.live.getBoundingClientRect();
    const k = this.W / Math.max(1, r.width);
    const x = (e.clientX - r.left) * k, y = (e.clientY - r.top) * k;
    const w = Math.round(SIZES[this.sizeIdx].k * this.W * 10) / 10;
    this.endSettle();
    const st: Stroke = { i: this.inkIdx, w, p: [x, y] };
    if (this.tool !== 'brush') st.m = this.tool;
    if (st.m === 'erase') this.keepBefore();
    this.cur = { st, id: e.pointerId, left: r.left, top: r.top, k, t0: performance.now(), box: [x, y, x, y] };
    this.schedule();
  };

  private move = (e: PointerEvent) => {
    const p0 = this.pointers.get(e.pointerId);
    if (this.twoFinger && p0 && Math.hypot(e.clientX - p0.x, e.clientY - p0.y) > 14) this.twoFinger.moved = true;
    const c = this.cur;
    if (!c || e.pointerId !== c.id) return;
    const list = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : [];
    for (const ev of list.length ? list : [e]) this.addPoint(ev.clientX, ev.clientY, false);
    this.schedule();
  };

  private up = (e: PointerEvent) => {
    const had = this.pointers.delete(e.pointerId);
    if (this.twoFinger) {
      if (!this.pointers.size) {
        const quick = performance.now() - this.twoFinger.t < 450 && !this.twoFinger.moved;
        this.twoFinger = null;
        if (quick && had) this.undo();
      }
      return;
    }
    const c = this.cur;
    if (!c || e.pointerId !== c.id) return;
    if (e.type === 'pointerup') this.addPoint(e.clientX, e.clientY, true);
    this.commit();
  };

  private addPoint(cx: number, cy: number, final: boolean) {
    const c = this.cur!;
    const x = (cx - c.left) * c.k, y = (cy - c.top) * c.k;
    const p = c.st.p;
    const n = p.length;
    const lx = p[n - 2], ly = p[n - 1];
    const t = final ? 1 : 0.62;
    const sx = lx + (x - lx) * t, sy = ly + (y - ly) * t;
    if (Math.hypot(sx - lx, sy - ly) < (final ? 0.5 : 1.25) * c.k) return;
    p.push(sx, sy);
    const erasing = c.st.m === 'erase';
    if (!this.opts.still?.()) this.tip = { x: sx, y: sy, off: 0, ring: erasing ? (c.st.w * ERASE) / 2 : 0 };
    this.travel += Math.hypot(sx - lx, sy - ly) / c.k;
    if (this.travel > 15 && this.motes.length < 36 && !erasing && !this.opts.still?.()) {
      this.travel = 0;
      const ink = INKS[c.st.i] ?? INKS[0];
      const a = Math.random() * Math.PI * 2;
      this.motes.push({ x: sx + Math.cos(a) * c.st.w * 0.6, y: sy + Math.sin(a) * c.st.w * 0.6, vx: (Math.random() - 0.5) * 0.05, vy: -0.04 - Math.random() * 0.06, born: performance.now(), life: 600 + Math.random() * 500, r: 2.5 + Math.random() * 3.5, c: ink.core ?? ink.halo });
    }
    const b = c.box;
    if (sx < b[0]) b[0] = sx;
    if (sy < b[1]) b[1] = sy;
    if (sx > b[2]) b[2] = sx;
    if (sy > b[3]) b[3] = sy;
  }

  private schedule() {
    if (!this.raf) this.raf = requestAnimationFrame(this.frame);
  }

  private settleOn = false;
  private endSettle() {
    if (!this.settleOn) return;
    this.settleOn = false;
    this.haloLive.getAnimations().forEach((a) => a.cancel());
    this.hlg.fillStyle = '#000';
    this.hlg.fillRect(0, 0, this.haloLive.width, this.haloLive.height);
  }
  private clearLive() {
    this.endSettle();
    const b = this.lastBox;
    if (b) this.lg.clearRect(b[0], b[1], b[2] - b[0], b[3] - b[1]);
    this.lastBox = null;
    this.hlg.fillStyle = '#000';
    this.hlg.fillRect(0, 0, this.haloLive.width, this.haloLive.height);
  }

  private frame = () => {
    this.raf = 0;
    const c = this.cur;
    this.drawFx(performance.now());
    if (this.fxBusy) this.schedule();
    if (!c) return;
    const t0 = performance.now();
    if (c.st.m === 'erase') {
      // only frames that erased more count: one with no new points does nothing
      const done = this.er?.done;
      this.erase(c.st);
      if (this.er?.done !== done) this.frames.push([t0, performance.now() - t0]);
      if (this.frames.length > 2000) this.frames.splice(0, 1000);
      return;
    }
    const m = c.st.w;
    const box: [number, number, number, number] = [Math.max(0, c.box[0] - m), Math.max(0, c.box[1] - m), Math.min(this.W, c.box[2] + m), Math.min(this.H, c.box[3] + m)];
    const prev = this.lastBox;
    const clr = prev ? [Math.min(prev[0], box[0]), Math.min(prev[1], box[1]), Math.max(prev[2], box[2]), Math.max(prev[3], box[3])] : box;
    this.lg.clearRect(clr[0], clr[1], clr[2] - clr[0], clr[3] - clr[1]);
    this.lastBox = box;
    inkPass(this.lg, c.st, 1);
    this.hlg.fillStyle = '#000';
    this.hlg.fillRect(0, 0, this.haloLive.width, this.haloLive.height);
    haloPass(this.hlg, c.st, HALO);
    this.frames.push([t0, performance.now() - t0]);
    if (this.frames.length > 2000) this.frames.splice(0, 1000);
  };

  private drawFx(now: number) {
    const g = this.fg;
    const fw = this.fx.width, fh = this.fx.height;
    g.clearRect(0, 0, fw, fh);
    let busy = false;
    if (this.opts.still?.()) {
      this.motes = [];
      this.tip = null;
      this.fxBusy = false;
      return;
    }
    g.globalCompositeOperation = 'lighter';
    const t = this.tip;
    if (t) {
      const a = this.cur ? 1 : 1 - (now - t.off) / 280;
      if (a > 0 && t.ring) {
        // the eraser's edge, so the player sees how much it takes
        g.globalAlpha = 0.6 * a;
        g.strokeStyle = '#e6f1ff';
        g.lineWidth = 2;
        g.beginPath();
        g.arc(t.x * FX, t.y * FX, t.ring * FX, 0, Math.PI * 2);
        g.stroke();
        busy = true;
      } else if (a > 0) {
        const ink = INKS[this.cur?.st.i ?? this.inkIdx] ?? INKS[0];
        const w = (this.cur?.st.w ?? SIZES[this.sizeIdx].k * this.W) * FX;
        const r = w * 1.4 + 22 * FX;
        const gr = g.createRadialGradient(t.x * FX, t.y * FX, 0, t.x * FX, t.y * FX, r);
        gr.addColorStop(0, ink.core ?? ink.halo);
        gr.addColorStop(0.25, ink.halo);
        gr.addColorStop(1, 'rgba(0,0,0,0)');
        g.globalAlpha = 0.42 * a;
        g.fillStyle = gr;
        g.fillRect(t.x * FX - r, t.y * FX - r, r * 2, r * 2);
        busy = true;
      } else this.tip = null;
    }
    this.motes = this.motes.filter((m) => now - m.born < m.life);
    for (const m of this.motes) {
      const age = now - m.born, k = age / m.life;
      const x = (m.x + m.vx * age + Math.sin(age * 0.006 + m.r) * 3) * FX, y = (m.y + m.vy * age) * FX;
      const r = m.r * FX * 2.2;
      const gr = g.createRadialGradient(x, y, 0, x, y, r);
      gr.addColorStop(0, m.c);
      gr.addColorStop(1, 'rgba(0,0,0,0)');
      g.globalAlpha = Math.sin(Math.PI * k) * 0.8;
      g.fillStyle = gr;
      g.fillRect(x - r, y - r, r * 2, r * 2);
      busy = true;
    }
    g.globalAlpha = 1;
    g.globalCompositeOperation = 'source-over';
    this.fxBusy = busy;
  }

  private commit() {
    const c = this.cur;
    if (!c) return;
    this.cur = null;
    if (this.raf) {
      cancelAnimationFrame(this.raf);
      this.raf = 0;
    }
    const st = c.st;
    st.p = st.p.map((v) => Math.round(v * 10) / 10);
    if (this.tip) this.tip.off = performance.now();
    if (st.m === 'erase') {
      this.schedule();
      this.erase(st);
      // one that takes nothing from the page isn't kept, so the history and what Redo brings back stay as they were;
      // one that does cuts the ink by its points as they are kept
      const kept = takes(this.strokes, this.er!.box, st, this.opts.kind, this.W, this.H);
      if (kept) this.cutInk(st);
      else this.erase(null);
      this.letGo();
      if (!kept) return;
      this.push();
      this.strokes = [...this.strokes, st];
      // the light it leaves is drawn once more from the strokes, so the page shows exactly what a render of it does
      const cuts = eraserCuts(this.strokes);
      this.hg.fillStyle = '#000';
      this.hg.fillRect(0, 0, this.halo.width, this.halo.height);
      this.strokes.forEach((s, i) => haloPass(this.hg, s, HALO, cuts[i]));
      this.opts.onStroke?.();
      this.opts.onChange?.();
      return;
    }
    this.clearLive();
    if (!this.opts.still?.()) {
      haloPass(this.hlg, st, HALO);
      this.haloLive.animate([{ opacity: 0.38 }, { opacity: 0 }], { duration: 300, easing: 'cubic-bezier(.2,.6,.3,1)', fill: 'forwards' });
      this.settleOn = true;
    }
    this.schedule();
    this.push();
    this.strokes = [...this.strokes, st];
    haloPass(this.hg, st, HALO);
    inkPass(this.ig, st, 1);
    if (this.strokes.length - (this.mark?.of.length ?? 0) >= 2 * MARK) this.keepMark(this.strokes);
    this.opts.onStroke?.();
    this.opts.onChange?.();
  }

  /** The drawing as a canvas outW px wide, rendered fresh from the strokes (same path as restores and thumbnails). */
  render(outW = this.W) {
    return renderDrawing(this.strokes, this.opts.kind, outW, this.W, this.H);
  }

  destroy() {
    if (this.raf) cancelAnimationFrame(this.raf);
    this.offs.forEach((f) => f());
    this.offs = [];
    this.letGo();
    this.picked = 'brush';
    this.dropKept();
    const { mark, spare } = this;
    const own = [this.paper, this.halo, this.haloLive, this.ink, this.fx, this.live];
    for (const c of [...own, mark?.ink, mark?.halo, spare?.ink, spare?.halo, spare?.rest]) {
      if (!c) continue;
      c.width = 1;
      c.height = 1;
    }
  }
}
