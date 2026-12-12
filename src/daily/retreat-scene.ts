import { SKILLS } from '../content/dbt';
import type { Look, Weather } from '../content/retreat';

export interface SceneOpts {
  look: Look;
  weather: Weather;
  met: Set<string>;
  finds: number;
  loops: number;
  kit: number;
  path: { steps: number; at: number };
  id: string;
}

const seed = (s: string) => {
  let x = 2166136261;
  for (let i = 0; i < s.length; i++) x = Math.imul(x ^ s.charCodeAt(i), 16777619);
  return x;
};
export const hash = (s: string) => (seed(s) >>> 0) / 4294967296;
export const scatter = (s: string) => {
  let x = seed(s);
  x = Math.imul(x ^ (x >>> 16), 0x85ebca6b);
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35);
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
};
const r1 = (n: number) => Math.round(n * 10) / 10;

const FAR: Record<Look, string> = {
  shore: 'M0 150 L40 146 L70 138 L96 141 L128 132 L150 140 L180 148 L214 151 L400 151 L400 152 L0 152 Z',
  meadow: 'M0 150 C60 128 110 134 160 144 C210 130 280 126 330 140 C360 134 385 136 400 140 L400 260 L0 260 Z',
  ridge: 'M0 152 L36 118 L58 132 L92 92 L120 126 L150 110 L188 140 L232 98 L270 128 L300 104 L340 136 L372 116 '
    + 'L400 128 L400 190 L0 190 Z',
};
const MID: Record<Look, string> = {
  shore: 'M0 204 C50 196 110 200 160 210 C200 218 236 236 256 260 L0 260 Z',
  meadow: 'M0 196 C70 176 150 178 220 192 C280 182 340 180 400 190 L400 260 L0 260 Z',
  ridge: 'M0 178 L28 170 L44 180 L70 166 L96 182 L130 196 L170 228 L192 260 L0 260 Z '
    + 'M400 214 L384 220 L372 240 L366 260 L400 260 Z',
};
const WATER: Record<Look, { y: number; gap: number }> = {
  shore: { y: 151, gap: 9 },
  meadow: { y: 210, gap: 2.4 },
  ridge: { y: 189, gap: 6 },
};

function water(look: Look, p: string) {
  const { y: y0, gap } = WATER[look];
  const band = look === 'meadow'
    ? `<ellipse cx="318" cy="216" rx="64" ry="10" fill="url(#${p}w)"/>`
      + '<ellipse cx="318" cy="216" rx="64" ry="10" fill="none" stroke="#2d4a52" stroke-width="1.2"/>'
    : `<rect x="0" y="${y0}" width="400" height="${260 - y0}" fill="url(#${p}w)"/>`;
  const reach = look === 'meadow' ? 7 : 9;
  const lines = [0, 1, 2, 3, 4, 5]
    .map((i) => {
      const y = r1(y0 + 3 + i * gap);
      const w = 10 + i * reach;
      return `<line class="rt-shimmer" x1="${318 - w}" y1="${y}" x2="${318 + w}" y2="${y}" stroke="#E6F1FF" `
        + `stroke-opacity="${r1(0.55 - i * 0.06)}" stroke-width="1" stroke-linecap="round"/>`;
    })
    .join('');
  return band + lines;
}

function details(look: Look) {
  if (look === 'shore') {
    return '<path d="M196 182 L224 182 L219 188 L201 188 Z" fill="#141a2c"/><line x1="210" y1="182" x2="210" y2="166" '
      + 'stroke="#2a3550"/><path d="M211 167 L222 180 L211 180 Z" fill="#9fb6d6" opacity=".35"/>'
      + '<ellipse cx="266" cy="240" rx="14" ry="5" fill="#0d1222"/>'
      + '<ellipse cx="292" cy="250" rx="9" ry="3.5" fill="#0d1222"/>';
  }
  if (look === 'meadow') {
    const posts = [150, 172, 194, 216]
      .map((x) => `<rect x="${x}" y="186" width="2.4" height="14" fill="#141a2c"/>`)
      .join('');
    return `${posts}<path d="M150 190 L218 190 M150 196 L218 196" stroke="#141a2c" stroke-width="1.4"/>`
      + [30, 74, 118, 252, 384].map((x) => `<path d="M${x} 238 l-3 -8 M${x} 238 l0 -10 M${x} 238 l3 -8" `
        + 'stroke="#2d4a52" stroke-width="1.1"/>').join('');
  }
  return '<path d="M86 176 L86 160 L98 150 L110 160 L110 176 Z" fill="#141a2c"/>'
    + '<rect x="94" y="163" width="6" height="6" fill="#C9A45C" opacity=".75"/>';
}

function trees(look: Look) {
  if (look !== 'ridge') return '';
  return [24, 58, 84, 146, 196, 248, 288, 336, 372]
    .map((x, i) => {
      const t = 22 + (i % 3) * 8;
      const y = 186 - (i % 2) * 6;
      return `<path d="M${x} ${y - t} L${x - 7} ${y} L${x + 7} ${y} Z" fill="#0a0e1a"/>`;
    })
    .join('');
}

function stars(met: Set<string>, p: string) {
  return SKILLS.map((s) => {
    const x = r1(10 + hash(s.id) * 380);
    const y = r1(8 + hash(`${s.id}y`) * 104);
    if (!met.has(s.id)) return `<circle cx="${x}" cy="${y}" r=".7" fill="#E6F1FF" opacity=".22"/>`;
    const d = r1(hash(`${s.id}t`) * 4);
    return `<g class="rt-star" style="animation-delay:-${d}s"><circle cx="${x}" cy="${y}" r="4.5" fill="url(#${p}h)"/>`
      + `<circle cx="${x}" cy="${y}" r="1.3" fill="#E6F1FF"/></g>`;
  }).join('');
}

function garden(met: Set<string>) {
  const ids = SKILLS.filter((s) => met.has(s.id)).slice(0, 28);
  if (!ids.length) {
    return [40, 88, 150, 200].map((x) => `<path d="M${x} 246 q-2 -6 0 -10 q4 2 0 10" fill="#2d4a52"/>`).join('');
  }
  return ids
    .map((s, i) => {
      const x = r1(16 + ((i * 47) % 220) + hash(s.id) * 10);
      const base = 246 - (i % 3) * 3;
      const tall = 12 + hash(`${s.id}g`) * 14;
      const top = r1(base - tall);
      const lean = r1((hash(`${s.id}l`) - 0.5) * 6);
      return `<path d="M${x} ${base} Q${x + lean} ${r1(base - tall / 2)} ${x + lean} ${top}" stroke="#2d4a52" `
        + `stroke-width="1.4" fill="none"/><circle cx="${x + lean}" cy="${top}" r="3.2" fill="#4FB8FF" opacity=".85"/>`
        + `<circle cx="${x + lean}" cy="${top}" r="1.1" fill="#89CF9D"/>`;
    })
    .join('');
}

function fireflies(n: number) {
  return Array.from({ length: Math.min(n + 2, 12) }, (_, i) => {
    const x = r1(40 + ((i * 121 + 56) % 320) + scatter(`f${i}`) * 12);
    const y = r1(170 + scatter(`g${i}`) * 50);
    return `<circle class="rt-fly" style="animation-delay:-${i * 0.7}s" cx="${x}" cy="${y}" r="1.4" fill="#E6F1FF"/>`;
  }).join('');
}

function trail(path: SceneOpts['path']) {
  if (!path.steps) return '';
  const pts = Array.from({ length: path.steps }, (_, i) => {
    const k = path.steps === 1 ? 0.5 : i / (path.steps - 1);
    return [r1(20 + k * 130 + Math.sin(k * 5) * 10), r1(242 - k * 36)] as const;
  });
  const d = `M${pts.map(([x, y]) => `${x} ${y}`).join(' L')}`;
  const marks = pts
    .map(([x, y], i) => {
      const lit = path.at >= 0 && i <= path.at;
      return `<circle cx="${x}" cy="${y}" r="${lit ? 2.4 : 1.6}" fill="${lit ? '#4FB8FF' : '#E6F1FF'}" `
        + `opacity="${lit ? 1 : 0.35}"/>`;
    })
    .join('');
  return `<path d="${d}" stroke="#E6F1FF" stroke-opacity=".18" stroke-dasharray="2 5" fill="none"/>${marks}`;
}

function weather(w: Weather, p: string) {
  if (w === 'mist') {
    return `<g filter="url(#${p}b)" opacity=".55"><rect x="-20" y="150" width="440" height="22" fill="#9fb6d6" `
      + `opacity=".35" class="rt-mist"/><rect x="-20" y="196" width="440" height="30" fill="#9fb6d6" opacity=".25" `
      + `class="rt-mist rt-mist--b"/></g>`;
  }
  if (w === 'clear') return '';
  const rain = w === 'rain';
  return [0, 1].map((layer) => {
    const id = `${p}fall${layer}`;
    const drops = Array.from({ length: rain ? 32 : 24 }, (_, i) => {
      const key = `${w}${layer}:${i}`;
      const x = r1(2 + scatter(key) * 396);
      const y = r1(2 + scatter(key + 'y') * (rain ? 245 : 256));
      const size = scatter(key + 's') + layer * 0.6;
      return rain
        ? `<path d="M${x} ${y}l${r1(-1 - size)} ${r1(5 + size * 4)}"/>`
        : `<circle cx="${x}" cy="${y}" r="${r1(0.6 + size * 0.85)}"/>`;
    }).join('');
    const paint = rain ? 'stroke="#9fc7ef" stroke-linecap="round"' : 'fill="#E6F1FF"';
    return `<g class="rt-fall--${w}" opacity="${layer ? 0.65 : 0.32}" ${paint}>`
      + `<g id="${id}">${drops}</g><use href="#${id}" y="-260"/></g>`;
  }).join('');
}

function sill(o: SceneOpts, p: string) {
  const chime = o.loops
    ? `<g class="rt-chime" stroke="#E6F1FF" stroke-opacity=".6"><line x1="352" y1="0" x2="352" y2="34"/>`
      + `<line x1="346" y1="34" x2="358" y2="34"/><line x1="347" y1="34" x2="347" y2="48"/>`
      + `<line x1="352" y1="34" x2="352" y2="54"/><line x1="357" y1="34" x2="357" y2="44"/></g>`
    : '';
  const bowl = o.kit
    ? `<path d="M300 250 Q312 262 324 250 Z" fill="#1a2236"/><circle cx="306" cy="248" r="2.4" fill="#89CF9D" `
      + `opacity=".8"/><circle cx="313" cy="247" r="2.6" fill="#E6F1FF" opacity=".7"/>`
    : '';
  return `${chime}<rect x="0" y="250" width="400" height="10" fill="#0d1222"/>`
    + `<circle cx="58" cy="232" r="34" fill="url(#${p}l)"/>`
    + `<path d="M50 250 L52 226 L64 226 L66 250 Z" fill="#141a2c" stroke="#2a3550" stroke-width=".8"/>`
    + `<rect x="53" y="230" width="10" height="16" rx="2" fill="#4FB8FF" opacity=".55"/>`
    + `<ellipse cx="58" cy="238" rx="2.6" ry="4" fill="#E6F1FF"/>`
    + `<path d="M49 226 L58 218 L67 226 Z" fill="#141a2c"/>${bowl}`;
}

export function sceneSVG(o: SceneOpts) {
  const p = `rt${o.id}`;
  const moon = o.weather === 'clear' || o.weather === 'snow' ? 1 : 0.45;
  const defs = `<defs><linearGradient id="${p}s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#07080F"/>`
    + `<stop offset=".7" stop-color="#0e1830"/><stop offset="1" stop-color="#16274a"/></linearGradient>`
    + `<linearGradient id="${p}w" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1b3358"/>`
    + `<stop offset="1" stop-color="#07080F"/></linearGradient>`
    + `<radialGradient id="${p}h"><stop offset="0" stop-color="#4FB8FF" stop-opacity=".8"/>`
    + `<stop offset="1" stop-color="#4FB8FF" stop-opacity="0"/></radialGradient>`
    + `<radialGradient id="${p}m"><stop offset=".35" stop-color="#E6F1FF" stop-opacity=".35"/>`
    + `<stop offset="1" stop-color="#7B3FE4" stop-opacity="0"/></radialGradient>`
    + `<radialGradient id="${p}l"><stop offset="0" stop-color="#4FB8FF" stop-opacity=".55"/>`
    + `<stop offset=".45" stop-color="#4FB8FF" stop-opacity=".16"/>`
    + `<stop offset="1" stop-color="#4FB8FF" stop-opacity="0"/>`
    + `</radialGradient><filter id="${p}b" x="-10%" y="-50%" width="120%" height="200%">`
    + `<feGaussianBlur stdDeviation="6"/></filter></defs>`;
  const moonG = `<g opacity="${moon}"><circle cx="318" cy="52" r="34" fill="url(#${p}m)"/>`
    + `<circle cx="318" cy="52" r="13" fill="#E6F1FF"/>`
    + `<circle cx="324" cy="48" r="11" fill="#0b1224" opacity=".9"/></g>`;
  return `<svg class="rt-scene-svg rt-look--${o.look}" viewBox="0 0 400 260" preserveAspectRatio="xMidYMid slice" `
    + `aria-hidden="true" focusable="false">${defs}<rect width="400" height="260" fill="url(#${p}s)"/>`
    + `${stars(o.met, p)}${moonG}<path d="${FAR[o.look]}" fill="#0b1124"/>`
    + `${o.look === 'meadow' ? `<path d="${MID.meadow}" fill="#080c18"/>${water('meadow', p)}` : water(o.look, p)}`
    + `${o.look === 'meadow' ? '' : `<path d="${MID[o.look]}" fill="#080c18"/>`}${trees(o.look)}${details(o.look)}`
    + `${trail(o.path)}${garden(o.met)}${fireflies(o.finds)}`
    + `${weather(o.weather, p)}${sill(o, p)}</svg>`;
}
