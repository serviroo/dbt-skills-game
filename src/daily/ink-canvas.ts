import type { Stroke } from './ink';

export const canvas = (w: number, h: number) => {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
};
const contexts = new WeakMap<HTMLCanvasElement, CanvasRenderingContext2D>();
/** A canvas's 2D context, kept: asking the canvas for it each time costs as much as a small drawing. */
export const ctx2d = (c: HTMLCanvasElement) => {
  let g = contexts.get(c);
  if (!g) contexts.set(c, (g = c.getContext('2d')!));
  return g;
};
export type Box = [number, number, number, number];
/**
 * Replaces everything on g with the canvas from, or only what is in box b (whole canvas px). It clears and draws only
 * that box: Chromium may take a 'copy' draw for one over the whole canvas and drop what lies outside its clip.
 */
export const paste = (g: CanvasRenderingContext2D, from: HTMLCanvasElement, b?: Box) => {
  const [x, y, w, h] = b ? [b[0], b[1], b[2] - b[0], b[3] - b[1]] : [0, 0, g.canvas.width, g.canvas.height];
  if (w <= 0 || h <= 0) return;
  g.save();
  g.globalCompositeOperation = 'source-over';
  g.clearRect(x, y, w, h);
  g.drawImage(from, x, y, w, h, x, y, w, h);
  g.restore();
};

export const MARK = 32;
const erasedFrom = (strokes: Stroke[], k: number) => strokes.some((st, i) => i >= k && st.m === 'erase');
export const markAt = (strokes: Stroke[], from: number) => {
  const at = strokes.length - MARK;
  return at - from >= MARK && !erasedFrom(strokes, at) ? at : -1;
};

export class Mark {
  of: Stroke[] = [];
  private layers: { ink: HTMLCanvasElement; halo: HTMLCanvasElement } | null = null;

  keep(of: Stroke[], ink: HTMLCanvasElement, halo: HTMLCanvasElement) {
    this.layers ??= { ink: canvas(ink.width, ink.height), halo: canvas(halo.width, halo.height) };
    this.of = of;
    paste(ctx2d(this.layers.ink), ink);
    paste(ctx2d(this.layers.halo), halo);
  }

  paste(strokes: Stroke[], ink: CanvasRenderingContext2D, halo: CanvasRenderingContext2D) {
    const { of, layers } = this;
    if (!layers || !of.every((st, i) => st === strokes[i]) || erasedFrom(strokes, of.length)) return 0;
    if (!ctx2d(layers.halo).getImageData(0, 0, 1, 1).data[3]) return 0;
    paste(ink, layers.ink);
    paste(halo, layers.halo);
    return of.length;
  }

  drop() {
    for (const c of Object.values(this.layers ?? {})) c.width = c.height = 1;
    this.layers = null;
  }
}
