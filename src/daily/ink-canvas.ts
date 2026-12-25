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

const MARK = 32;
const afterEraser = (strokes: Stroke[]) => strokes.map((st) => st.m).lastIndexOf('erase') + 1;
export const markAt = (strokes: Stroke[], from: number) => {
  const at = Math.max(strokes.length - MARK, afterEraser(strokes));
  return at - from >= MARK ? at : -1;
};

const lay = (g: CanvasRenderingContext2D, from: HTMLCanvasElement, sy: number, dy: number, w: number, h: number) => {
  g.clearRect(0, dy, w, h);
  g.drawImage(from, 0, sy, w, h, 0, dy, w, h);
};
type Mark = { of: Stroke[]; page: HTMLCanvasElement };
export class Marks {
  private all: Mark[] = [];

  private usable(strokes: Stroke[]) {
    const from = afterEraser(strokes);
    return this.all.filter(({ of }) => of.length >= from && of.every((st, i) => st === strokes[i]));
  }

  keep(of: Stroke[], ink: HTMLCanvasElement, halo: HTMLCanvasElement) {
    const usable = this.usable(of);
    let m = this.all.find((x) => !usable.includes(x));
    if (this.all.length < 2) this.all.push((m = { of, page: canvas(ink.width, ink.height + halo.height) }));
    m ??= this.all[0];
    m.of = of;
    const g = ctx2d(m.page);
    lay(g, ink, 0, 0, ink.width, ink.height);
    lay(g, halo, 0, ink.height, halo.width, halo.height);
    this.all.sort((a, b) => a.of.length - b.of.length);
  }

  keepDue(strokes: Stroke[], ink: HTMLCanvasElement, halo: HTMLCanvasElement) {
    if (strokes.length - (this.usable(strokes).pop()?.of.length ?? 0) >= MARK) this.keep(strokes, ink, halo);
  }

  paste(strokes: Stroke[], ink: CanvasRenderingContext2D, halo: CanvasRenderingContext2D) {
    const m = this.usable(strokes).pop();
    if (!m) return 0;
    const { width, height } = ink.canvas;
    if (!ctx2d(m.page).getImageData(0, height, 1, 1).data[3]) {
      this.drop();
      return 0;
    }
    lay(ink, m.page, 0, 0, width, height);
    lay(halo, m.page, height, 0, halo.canvas.width, halo.canvas.height);
    return m.of.length;
  }

  drop() {
    for (const { page } of this.all.splice(0)) page.width = page.height = 1;
  }
}
