import type { FINDS } from '../content/retreat';

export const poolWater = '<svg viewBox="0 0 320 200" preserveAspectRatio="none">'
  + '<defs><radialGradient id="rt-deep" cx=".48" cy=".43" r=".57">'
  + '<stop stop-color="#09172d"/><stop offset=".67" stop-color="#103453"/>'
  + '<stop offset="1" stop-color="#215066"/></radialGradient></defs>'
  + '<path fill="#17253b" d="M5 96Q6 37 80 20C126 12 146 3 202 9Q306 21 316 82'
  + 'Q329 170 214 186C120 207 56 177 34 159Q0 138 5 96Z"/>'
  + '<path fill="url(#rt-deep)" d="M13 97Q18 46 82 29C105 25 160 7 207 19Q294 26 307 87'
  + 'Q317 154 211 176C141 190 82 172 42 148Q14 131 13 97Z"/>'
  + '<g fill="none" stroke-linecap="round"><path stroke="#6094b4" opacity=".6"'
  + ' d="M26 65Q42 41 82 31M103 26Q142 16 159 18M197 181Q253 174 276 152M281 42L288 48"/>'
  + '<path stroke="#b6e3ff" opacity=".42" d="M20 89q10-3 20-1M80 51q14-4 28-2M63 95q32-5 68 1'
  + 'M82 100h18M185 115q15-4 41-3M196 119h13M241 91q30-6 55 1M112 156q14-3 22-2"/>'
  + '<path stroke="#4fb8ff" opacity=".38" d="M93 77q13-7 22 4t24 2M185 36q17 6 18 15t17 14'
  + 'M46 118q25-16 50 2t27-1M177 166q31 0 48-14M289 101q6 7-2 19"/>'
  + '<g stroke="#9fddff" opacity=".57"><circle cx="113" cy="64" r="3"/><circle cx="108" cy="72" r="1"/>'
  + '<circle cx="228" cy="127" r="2"/><circle cx="222" cy="137" r="4"/><circle cx="218" cy="147" r="1"/>'
  + '</g></g></svg>';

type Find = typeof FINDS[number]['id'];

const spiral = '<path fill="none" d="M17 26c-6-10 7-20 13-11s-9 13-8 6q1-4 4-2"/>';
const pictures: Record<Find, string> = {
  star: '<path d="M27 5Q30 4 33 16Q41 14 48 17L36 25Q41 37 38 39L28 31Q16 40 14 38L19 25'
    + 'Q5 18 7 16L22 16Z"/><path stroke="#285378" d="M28 13v10l-11-4m11 4 11-4m-17 12 6-8 6 8"/>',
  crab: '<path d="M33 30Q8 36 10 19C12 2 34 3 36 20Z"/>' + spiral
    + '<path fill="#347198" d="M24 30Q30 18 40 25L44 31Q36 37 24 30Z"/>'
    + '<path fill="none" d="M24 30l-7 2-4 6m16-7-6 4-1 4m13-7 3 6m3-11 6-3'
    + 'q-6-5-4-10l5 4 3-5q3 9-4 11"/><circle cx="37" cy="27" r="1.2"/>',
  anemone: '<path d="M15 36Q20 32 18 23H38Q36 32 41 36Q30 41 15 36Z"/>'
    + '<path fill="none" stroke-width="3" d="M20 29Q7 25 10 15M22 25Q13 14 18 9M26 27Q29 17 24 8'
    + 'M30 28Q28 17 35 7M34 26Q43 19 40 12M36 29Q48 26 47 17"/><ellipse cx="28" cy="24" rx="8" ry="4"/>',
  glass: '<path fill="#529caa" d="M8 30Q7 23 25 8Q31 2 37 8L47 27Q49 34 27 38Q11 37 8 30Z"/>'
    + '<path fill="#a4f8ff" stroke="none" d="M11 28L29 9L21 26Z"/><path d="M23 31L41 27 34 32Z"/>',
  snail: '<path d="M11 30Q4 19 20 6Q34 4 38 26L31 33Z"/>' + spiral
    + '<path d="M6 35Q31 32 34 26Q44 19 47 30L49 35ZM39 25L37 18M44 24L49 18"/>',
  fish: '<path d="M8 23Q15 14 32 17L42 22 51 15 48 31 42 26Q20 35 8 27Z"/>'
    + '<path d="M17 17L20 10 23 13 27 9 35 17M28 22L21 31 31 28"/>'
    + '<circle cx="15" cy="22" r="2" fill="#07080f"/><path d="M26 33L21 36M28 33L34 36"/>',
  shell: '<path d="M44 32Q28 45 13 31C-1 11 26-3 39 12Q44 17 43 24L49 31Z"/>'
    + spiral + '<path fill="none" d="M30 12C43 24 26 38 17 26M39 28L45 31"/>',
  kelp: '<path fill="#388091" d="M26 38C6 26 26 21 10 12Q24 13 23 24L28 33'
    + 'C16 17 39 14 27 4C46 13 25 19 31 34Q32 24 46 17Q37 27 37 33L32 38Z"/>',
  urchin: '<path d="M28 4V39M9 22H47M15 9L41 35M15 35L41 9M21 6L35 38M11 15L45 29'
    + 'M11 29L45 15M21 38L35 6"/><circle cx="28" cy="22" r="11"/>'
    + '<circle cx="25" cy="18" r="2"/><circle cx="32" cy="22" r="1"/>',
  shrimp: '<path fill="none" d="M37 19Q45 5 53 9M37 18Q31 5 19 5M22 21L28 28M25 20L32 27M30 21L36 26"/>'
    + '<path d="M44 18C24 1-1 19 19 34L22 38 31 32 20 31Q10 19 27 21Q39 24 44 18Z"/>'
    + '<path d="M23 13L25 21M17 15L20 21M12 21L17 24"/><circle cx="36" cy="17" r="1" fill="#07080f"/>',
};

const covers = [
  '<path fill="#285d61" d="M8 36Q21 30 11 15Q23 17 24 28C30 17 17 14 27 3Q26 9 33 14Q38 20 32 31'
    + 'Q35 21 47 14Q41 23 44 26Q45 33 36 38Z"/><path d="M18 34L16 25M29 29Q33 21 28 15M36 34L40 27"/>',
  '<path fill="#405778" d="M5 28Q5 18 18 11Q37 5 46 19Q58 34 38 36L13 35Q5 34 5 28Z"/>'
    + '<path fill="#6583a0" stroke="none" d="M7 26Q14 7 34 11L29 19Z"/><path d="M17 15L25 12M11 21L13 19"/>',
  '<path fill="#324968" d="M4 30L14 14Q18 9 31 7L44 14L51 31Q36 40 11 35Z"/>'
    + '<path fill="#546e90" d="M5 29L15 14 30 8 37 15 25 25Z"/><path d="M27 24L32 31M38 16L42 15"/>',
];

export function cover(variant: number, mirror: boolean) {
  return '<svg viewBox="0 0 56 44" stroke-linecap="round" stroke-linejoin="round">'
    + '<ellipse cx="28" cy="35" rx="24" ry="6" fill="#07080f" opacity=".5"/>'
    + `<g stroke="#89bbd0" fill="none" transform="${mirror ? 'translate(56) scale(-1 1)' : ''}">`
    + covers[variant] + '</g></svg>';
}

export function reveal(id?: Find) {
  return '<svg viewBox="0 0 56 44" stroke="#dbf5ff" fill="#3979a1" stroke-width="1.5"'
    + ' stroke-linejoin="round" stroke-linecap="round">'
    + (id ? pictures[id] : '<g fill="none" opacity=".65"><ellipse cx="28" cy="25" rx="23" ry="7"/>'
      + '<ellipse cx="28" cy="24" rx="12" ry="3"/><circle cx="28" cy="12" r="3"/></g>')
    + '</svg>';
}
