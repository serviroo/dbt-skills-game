import './styles/tokens.css';
import './styles/base.css';
import { Stage } from './core/stage';
import { params } from './core/params';
import { bindClock, tickUI, useRealClock } from './ui/anim';

const labs: Record<string, () => Promise<{ lab?: (s: Stage) => unknown; characterLab?: (s: Stage) => unknown; windowLab?: (s: Stage) => unknown }>> = {
  character: () => import('./labs/character'),
  window: () => import('./labs/window'),
  gate: () => import('./labs/gate'),
  awaken: () => import('./labs/awaken'),
  chest: () => import('./labs/chest'),
  audio: () => import('./labs/audio'),
  daily: () => import('./labs/daily'),
};

async function boot() {
  const canvas = document.getElementById('gl') as HTMLCanvasElement;
  let made: Stage | null | undefined;
  /** The 3D stage, made the first time it is asked for; null on a device without WebGL. */
  const makeStage = (): Stage | null => {
    if (made !== undefined) return made;
    made = null;
    try {
      made = new Stage(canvas);
      (window as any).__stage = made;
    } catch (err) {
      console.warn('[boot] WebGL unavailable, running without the 3D stage', err);
      canvas.style.display = 'none';
    }
    return made;
  };
  // labs and captures follow the stage clock from the first frame. The app makes the stage only for the intro and keeps
  // UI timing on the page clock until the cinematic starts (src/app.ts), so the DOM-only title and name prompt draw no 3D
  // frames and a returning player's companion never sets up WebGL
  const stage = params.lab || params.capture ? makeStage() : null;
  const lab = stage && params.lab ? labs[params.lab] : undefined;
  if (stage && (lab || params.capture)) {
    const s = stage;
    bindClock(() => s.time);
    s.onUpdate(() => tickUI());
  } else useRealClock();
  if (!lab) void import('./app').catch(() => undefined);
  const fonts = ['16px Jost', 'italic 16px Jost', '700 16px "Bodoni Moda"'].map((f) => document.fonts.load(f));
  const fontsIn = Promise.race([Promise.allSettled([...fonts, document.fonts.ready]), new Promise((r) => setTimeout(r, 2500))]);
  await (stage?.loading(fontsIn) ?? fontsIn);
  if (stage && lab) {
    const m = await stage.loading(lab());
    await stage.loading(Promise.resolve((m.lab ?? m.characterLab ?? m.windowLab)?.(stage)));
    stage.start();
    document.documentElement.dataset.ready = '1';
  } else {
    const app = import('./app');
    const { runApp } = await (stage?.loading(app) ?? app);
    document.documentElement.dataset.ready = '1';
    await runApp(stage, makeStage);
  }
}

boot();
