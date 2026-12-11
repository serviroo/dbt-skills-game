export const SAVE_KEY = 'dbt.lantern.v1';
export const LAB_SAVE_KEY = 'dbt.lantern.lab';
export const APP_KEY = 'dbt.app.v1';
export const YOU_KEY = 'dbt.you.v1';
export const AUDIO_KEY = 'dbt.audio.v1';
export const COWRITER_KEY = 'dbt.cowriter.v1';
export const INSTALL_HINT_KEY = 'dbt.install-hint.v1';
/**
 * The last time this game's data was cleared on this device, as an id no other clear has. A clear writes it and never
 * takes it away: it is not game data, so no Save Crystal carries it (see core/cleared).
 */
export const CLEARED_KEY = 'dbt.cleared';
/**
 * The save field that says which clear the save was written after: the CLEARED_KEY id as the page that wrote it knew it
 * (null: none). A save from before this device's latest clear is never read; one without the field counts as current.
 */
export const AFTER_CLEAR = 'afterClear';

export const BESIDE = {
  art: '.art',
  /** a drawing's removal waiting for its Undo, one per drawing: `<save>.art.gone.<drawing id>` */
  artGone: '.art.gone',
  story: '.story',
  storyLive: '.story.live',
  unreadable: '.unreadable',
  stealth: '.stealth',
  safeLight: '.safe-light',
  readSize: '.read-size',
  momentLength: '.moment-length',
  /** unfinished skill answers, per page load and part: `<save>.skill-draft.<load>.<skill>.<part>` */
  skillDraft: '.skill-draft',
  retreat: '.retreat',
} as const;

export const SAVE_FIELDS = [
  ...['v', 'created', 'events', 'diary', 'lists', 'maps', 'lines', 'settings', 'flags', 'gone', 'setAt', 'profile'],
  ...['app', 'exported', 'schema', 'art', 'drafts', 'stories', 'preferences', 'incomplete', 'unreadSaves'],
  ...['skillPins', 'skillDrafts', 'retreat', AFTER_CLEAR],
];

/** How long Give me a moment lasts, kept beside the save on this device: about 1 or 3 minutes, or until the player leaves. */
export const MOMENT_LENGTHS = ['1', '3', 'open'] as const;
export type MomentLength = (typeof MOMENT_LENGTHS)[number];

export const ART_DB = { version: 1, stores: ['meta', 'strokes', 'thumbs', 'drafts'] } as const;
export const STORY_DB = { version: 1, stores: ['stories', 'chapters', 'cards', 'days'], chapterIndex: 'story' } as const;

/** The Story Room's reading text sizes, stored beside a save under BESIDE.readSize. Nothing stored reads as the first. */
export const READ_SIZES = ['regular', 'large', 'largest'] as const;
export type ReadSize = (typeof READ_SIZES)[number];

export const TAB_KEY = 'dbt.tab';
export const CARE_KEY = 'dbt.story.care';
export const REPLAY_KEY = 'dbt.replay';
export const SESSION_KEYS = [TAB_KEY, CARE_KEY, REPLAY_KEY];

/** The offline worker's caches: the names src/pwa/sw-template.js uses (scripts/check-stored-ids.mjs checks they match). */
export const SW_CACHE = { prefix: 'dbt.precache.', meta: 'dbt.precache-meta' } as const;

export const APP_ID = 'the-quiet-lantern';
