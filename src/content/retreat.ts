import type { TitleId } from './roster-lines';

export const LOOKS = ['shore', 'meadow', 'ridge'] as const;
export type Look = (typeof LOOKS)[number];
export const WEATHERS = ['clear', 'mist', 'rain', 'snow'] as const;
export type Weather = (typeof WEATHERS)[number];

export const SPOTS = [
  ...['garden', 'sky', 'shelf', 'pool', 'glide'] as const,
  ...['float', 'senses', 'music', 'gallery', 'path'] as const,
];
export type Spot = (typeof SPOTS)[number];

export const SENSES = ['see', 'hear', 'touch', 'smell', 'taste'] as const;
export type Sense = (typeof SENSES)[number];

export const RETREAT = {
  title: 'Retreat',
  sub: 'A quiet place of your own. Wander, play, or just look out of the window.',
  home: {
    t: 'Your retreat',
    first: 'A window, a lantern, a night outside. Step in.',
    back: 'The lantern is lit.',
    step: 'Step into the retreat',
  },
  locked: 'Your retreat on this device could not be read, so nothing here is saved for now. Nothing was overwritten.',
  unsaved: 'This device could not save the last change. It stays here until you leave.',
  listChanged: 'The list changed. Nothing was removed.',
  undoChanged: 'The list changed. There is nothing to undo.',
  homeSky: (n: number) => (n === 1 ? 'One star lit in your sky.' : `${n} stars lit in your sky.`),
  homeWalk: (at: number, of: number) => `Your path: step ${at} of ${of}.`,
  view: 'View',
  weather: 'Weather',
  looks: { shore: 'Shore', meadow: 'Meadow', ridge: 'Ridge' } satisfies Record<Look, string>,
  weathers: { clear: 'Clear', mist: 'Mist', rain: 'Rain', snow: 'Snow' } satisfies Record<Weather, string>,
  sceneLabel: (look: string, weather: string) => `The view from your window: ${look}, ${weather.toLowerCase()}.`,
  places: 'Places in the retreat',
  groups: { grow: 'Grow', play: 'Play', make: 'Make' },
  spots: {
    garden: { t: 'Garden', s: 'Skills you have met, growing' },
    sky: { t: 'Night sky', s: 'Every skill, as stars' },
    shelf: { t: 'Keepsakes', s: 'Titles, allies and letters' },
    pool: { t: 'Tide pool', s: 'Look closely' },
    glide: { t: 'Drift', s: 'A lantern on the wind' },
    float: { t: 'Let it float', s: 'A thought you need not keep' },
    senses: { t: 'Senses kit', s: 'Five of your own anchors' },
    music: { t: 'Music corner', s: 'Make a small loop' },
    gallery: { t: 'Gallery', s: 'Your drawings on the wall' },
    path: { t: 'My path', s: 'Your own practice, in order' },
  } satisfies Record<Spot, { t: string; s: string }>,
  backTo: 'Back to the window',
};

export const GARDEN = {
  title: 'Garden',
  sub: 'Every skill you meet takes root here. Tap a plant to see it or practise it.',
  none: 'Nothing planted yet. Meet any skill and it grows here.',
  bed: (n: number) => (n === 1 ? '1 met' : `${n} met`),
  times: (n: number) => (n === 1 ? 'Practised once' : `Practised ${n} times`),
  seed: 'Not met yet',
};

export const SKY = {
  title: 'Night sky',
  sub: 'Four constellations, one for each module. Stars you have met shine. Tap a star to see its name.',
  lit: 'Met',
  dim: 'Not met yet',
  hint: 'Arrow keys move between stars.',
  pick: 'Tap a star to see which skill it is.',
  open: 'Open this skill',
};

export const SHELF = {
  title: 'Keepsakes',
  sub: 'What you have earned and who keeps you company. Nothing here can be lost.',
  titles: 'Titles',
  noTitles: 'Titles arrive on their own as you go. There is no list to finish.',
  company: 'Company',
  allies: 'Allies you drew',
  noAllies: 'Draw a shadow ally in the Art room and it joins this shelf.',
  cantRead: 'Your drawings could not be read on this device just now. They are left as they are.',
  read: 'Read the letter',
  close: 'Fold it away',
  unread: 'New letter',
};

export const LETTERS: Record<'companion' | TitleId, { from: string; lines: string[] }> = {
  companion: {
    from: '{companion}',
    lines: [
      '{name},',
      'I found a quiet corner and hung a lantern in it. It is yours now.',
      'Come when it is easy and when it is not. I keep the light on either way.',
    ],
  },
  'professional-lurker': {
    from: '{companion}',
    lines: ['{name},', 'Resting unseen counts. You let the noise pass without joining it.', 'I kept watch.'],
  },
  'left-the-lobby': {
    from: '{companion}',
    lines: ['{name},', 'Stepping away from a room is a skill too.', 'The door is always yours to use.'],
  },
  'self-healer': {
    from: '{companion}',
    lines: ['{name},', 'You spoke to yourself the way you would speak to a friend.', 'Keep that voice near.'],
  },
  'default-skin-day': {
    from: '{companion}',
    lines: ['{name},', 'Some days the plain version of you is plenty.', 'No costume needed in here.'],
  },
  'night-warden': {
    from: '{companion}',
    lines: ['{name},', 'Look how much light you have gathered, one evening at a time.', 'The watch is yours too.'],
  },
};

export const POOL = {
  title: 'Tide pool',
  sub: 'Lift a stone or part the weed. Take your time. Nothing hides for long.',
  look: (n: number) => `Spot ${n}`,
  lookAgain: 'Look again',
  found: 'Found so far',
  none: 'Whatever you find is noted here.',
  empty: 'Only water and light here. That is worth seeing too.',
};

export const FINDS = [
  { id: 'star', t: 'Sea star', d: 'Five slow arms. It moves so slowly you only see it if you wait.' },
  { id: 'crab', t: 'Hermit crab', d: 'Living in a borrowed shell, and fine with that.' },
  { id: 'anemone', t: 'Anemone', d: 'Opens when the water is calm. Closes when it needs to.' },
  { id: 'glass', t: 'Sea glass', d: 'Sharp once. The tide took its time with it.' },
  { id: 'snail', t: 'Periwinkle', d: 'A tiny snail holding on through every wave.' },
  { id: 'fish', t: 'Blenny', d: 'A small fish resting in a crack, watching you watch it.' },
  { id: 'shell', t: 'Spiral shell', d: 'Count the turns of it. There are more than you think.' },
  { id: 'kelp', t: 'Kelp', d: 'Bends with every pull and is still here.' },
  { id: 'urchin', t: 'Urchin', d: 'Spiky outside. Mostly it just wants to be left in peace.' },
  { id: 'shrimp', t: 'Glass shrimp', d: 'So clear you can see the light through it.' },
] as const;

export const GLIDE = {
  title: 'Drift',
  sub: 'Your lantern rides the night wind. Hold to rise, let go to sink. There is nowhere to get to.',
  stepSub: 'Choose Rise or Sink to move your lantern. There is nowhere to get to.',
  hold: 'Hold to rise',
  rise: 'Rise',
  sink: 'Sink',
  still: 'Motion is off, so the lantern moves a step at a time.',
  motes: (n: number) => (n === 1 ? 'One light drifted close.' : `${n} lights drifted close.`),
  label: 'A lantern drifting over the dark water',
};

export const FLOAT = {
  title: 'Let it float',
  sub: 'Write a thought if you like, or leave it blank. It goes up with the lantern and is not saved anywhere.',
  field: 'A thought to let go of (optional)',
  go: 'Let it float',
  again: 'Another one',
  gone: 'It is gone. Nothing was kept.',
  blank: 'An empty lantern, letting go of something unnamed.',
};

export const SENSES_KIT = {
  title: 'Senses kit',
  sub: 'Your own anchors, one sense at a time. Use them when a moment is too loud.',
  names: { see: 'See', hear: 'Hear', touch: 'Touch', smell: 'Smell', taste: 'Taste' } satisfies Record<Sense, string>,
  ask: {
    see: 'Something you like to look at',
    hear: 'A sound that settles you',
    touch: 'Something good to hold or feel',
    smell: 'A smell that feels safe',
    taste: 'A taste that brings you back',
  } satisfies Record<Sense, string>,
  ideas: {
    see: ['A candle flame', 'Photos of a calm place', 'Clouds moving'],
    hear: ['Rain sounds', 'A favourite song', 'A fan humming'],
    touch: ['A soft blanket', 'A soft sleeve', 'A smooth stone'],
    smell: ['Fresh coffee', 'Lavender', 'Clean laundry'],
    taste: ['Mint', 'Hot tea', 'Something sour'],
  } satisfies Record<Sense, string[]>,
  add: 'Add',
  none: 'Nothing here yet. Add your own, or tap an idea.',
  ideasLabel: 'Ideas',
  use: 'Go through my kit',
  next: 'Next sense',
  prev: 'Previous sense',
  done: 'Finish',
  step: (i: number, n: number) => `Sense ${i} of ${n}`,
  empty: 'Nothing for this one yet. Just notice what is around you.',
  finished: 'That was all five. Come back to them any time.',
  remove: (t: string) => `Remove ${t}`,
  up: (t: string) => `Move ${t} up`,
  removed: 'Removed.',
  undo: 'Undo',
  full: 'The kit holds sixty things. Remove one to add another.',
};

export const MUSIC = {
  title: 'Music corner',
  sub: 'Tap the grid to place beats and notes. Nothing plays until you press Play.',
  play: 'Play',
  stop: 'Stop',
  tempo: 'Tempo',
  bpm: (n: number) => `${n} beats a minute`,
  rows: { low: 'Low drum', tap: 'Tap', shaker: 'Shaker' },
  notes: 'Notes',
  step: (i: number) => `Step ${i}`,
  name: 'Name this loop',
  untitled: 'Untitled loop',
  keep: 'Keep loop',
  kept: 'Kept.',
  update: 'Save changes',
  fresh: 'New loop',
  mine: 'Your loops',
  none: 'Loops you keep are listed here.',
  open: (t: string) => `Open ${t}`,
  remove: (t: string) => `Remove ${t}`,
  removed: 'Loop removed.',
  takeAway: 'Save as sound file',
  saved: 'Saved as a sound file.',
  shared: 'Shared.',
  muted: 'Sound is off in the speaker control, so nothing plays. Turn it on and press Play.',
  noAudio: 'This browser cannot play sound here. Your grid is still here to edit and keep.',
  clear: 'Clear grid',
  on: 'on',
  pitch: (n: number) => (n < 0 ? 'no note' : `note ${n + 1} of 7`),
  full: 'Forty loops is the most this corner holds. Remove one to keep another.',
  copied: 'That loop changed in another tab, so this one was kept as a new loop.',
  undo: 'Undo',
};

export const GALLERY = {
  title: 'Gallery',
  sub: 'Your drawings, and the ones you choose to hang. Only you see this wall.',
  wall: 'On the wall',
  wallNone: 'Choose drawings below to hang them here.',
  all: 'All your drawings',
  none: 'No drawings yet. Choose Draw this to start one.',
  cantRead: 'Some drawings could not be read on this device. They are left as they are.',
  hang: (t: string) => `Hang ${t}`,
  unhang: (t: string) => `Take down ${t}`,
  full: 'The wall holds six. Take one down first.',
  free: (n: number) => n === 1
    ? 'Free the space saved for a missing drawing'
    : `Free the ${n} spaces saved for missing drawings`,
  untitled: 'Untitled drawing',
  wallpaper: 'Make a phone wallpaper',
  wallpaperOf: (t: string) => `Make a wallpaper from ${t}`,
  made: 'Wallpaper saved.',
  prompt: 'Something to draw',
  another: 'Another idea',
  draw: 'Draw this',
  write: 'Write about it',
  writeOf: (t: string) => `Write a story page about ${t}`,
  writeStart: 'A page about a drawing',
  writeFail: 'The Story Room could not open a page just now.',
  story: 'Something to write',
};

export const GALLERY_PROMPTS = [
  'The view from a window you would like to have',
  'A lantern somewhere it has never been',
  'What calm would look like as weather',
  '{companion} asleep in an odd place',
  'A door that only opens for you',
  'Three things on a quiet shelf',
  'A small boat on still water',
  'The shape of a deep breath',
  'Somewhere safe, drawn from above',
  'A plant that grows at night',
];

export const WRITE_PROMPTS = [
  'Write the moment just before this picture, or just after.',
  'Who lives here? Give them one ordinary evening.',
  'Describe this picture to someone who cannot see it.',
];

export const PATH = {
  title: 'My path',
  sub: 'Line up skills and quiet things in the order that helps you. Walk it when you like, one step at a time.',
  empty: 'No steps yet. Start from a suggestion or add your own.',
  suggest: 'Start from a suggestion',
  suggestion: 'A gentle start: notice your senses, breathe with a skill, then let a thought float.',
  add: 'Add a step',
  addSkill: 'Add a skill',
  addSpot: 'Add a quiet thing',
  pickSkill: 'Pick a skill',
  pickSpot: 'Pick a quiet thing',
  up: (t: string) => `Move ${t} earlier`,
  down: (t: string) => `Move ${t} later`,
  remove: (t: string) => `Remove ${t}`,
  clear: 'Clear path',
  cleared: 'Path cleared.',
  moved: 'The path changed since then, so there is nothing to undo.',
  undo: 'Undo',
  start: 'Walk my path',
  stepOf: (at: number, of: number) => `Step ${at} of ${of}`,
  open: 'Open',
  startHere: 'Start here',
  goHere: 'Go here',
  here: (t: string) => `Start from ${t}`,
  goTo: (t: string) => `Go to ${t}`,
  next: 'Next step',
  skip: 'Skip',
  stop: 'Stop walking',
  stopped: 'Stopped. Your path stays as it is.',
  end: 'That is the whole path. Walk it again whenever you want.',
  again: 'From the top',
  skill: 'Skill',
  spot: 'Quiet thing',
  met: 'Met',
  gone: 'A step this version does not know. It stays in your path.',
  full: 'A path holds twelve steps.',
};

export const PATH_SPOTS: Spot[] = ['senses', 'pool', 'glide', 'float', 'music', 'garden', 'sky', 'gallery'];

export const FIND = {
  title: 'Find in your diary',
  sub: 'Search your notes, feelings, urges and skills, or walk through a week.',
  field: 'Search words',
  none: 'Nothing matches. Try a shorter word.',
  blank: 'Type a word to search every day you have filled in.',
  count: (n: number) => (n === 1 ? '1 day' : `${n} days`),
  week: 'Week',
  prevWeek: 'Earlier week',
  nextWeek: 'Later week',
  thisWeek: 'This week',
  weekOf: (d: string) => `Week of ${d}`,
  nothing: 'Nothing on this day',
  holds: { note: 'note', rated: 'ratings', skills: 'skills' },
  open: (d: string) => `Open ${d}`,
  link: 'Find a word',
};
