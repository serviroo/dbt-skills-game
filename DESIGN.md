# Design

How The Lantern looks, moves, sounds and talks, and the rules the DBT content follows. Read this before you change
anything a player sees or hears.

## The product in three lines

- **You can't fail.** No streaks, no "days missed", no decay, no rank-down, no lives, no timers that run out. XP,
  stats, ranks and the collection only go up. Opening a skill counts as practice, even if you close it on screen one.
- **Give, never ask.** The game hands things over (a card, a line, a small reward). It never asks for a rating, a
  review, a streak or a reason you were away.
- **Spectacle once, calm every day.** The intro cutscene is loud and cinematic. The daily companion is quiet: same
  palette and windows, slow fades, soft or no sound.

## Palette

| Token | Hex | Use |
| --- | --- | --- |
| void | `#07080F` | Background. Never pure black. |
| lantern blue | `#4FB8FF` | The main light: window edges, bars, highlights. Ramp from `#1C43A5` up to `#A4F8FF`. |
| violet | `#7B3FE4` | Glow only, never a flat fill. |
| gold | `#C9A45C` | Rewards only: the chest, ranks, titles. If everything is gold, nothing is. |
| ice | `#E6F1FF` | Text. |
| mint | `#89CF9D` | Tiny doses, only for things that belong to the player. |
| rose | `#E2968C` | The horizon at dawn only (Home and the camp), low and soft in the dawn sky. |
| amber | `#D67048` | The horizon at dusk only (Home and the camp), low and soft in the dusk sky. |

The window material: a dark translucent plate (`rgba(5,17,31,.93)`), one lit hairline on top and a darker one below,
a thin blue rule under the title. Tokens live in `src/styles/tokens.css`.

**Home's sky** follows the device's clock in four calm moods, each a picture of the same place: a sky over three
ridges of hills that fade into the void. Dawn (05:00 to 08:00) is lilac with a rose glow low over the hills, day
(08:00 to 17:00) is the lightest, a clear blue with soft cloud and mist between the ridges, dusk (17:00 to 20:00) is
indigo with an amber horizon, and night is deep blue with stars, which every other screen keeps. The page scrolls over
every part of the sky, so the pictures are graded for the text on them: each keeps its rendered colour and shape, and
only the glow is folded down under a ceiling, about 3% luminance for dawn, day and dusk and 1.4% for night, which
every screen sits on. Home's labels that sit on bare sky use `--t-dim` (`#93ABC8`) rather than the fainter
`--t-faint`, so every text on Home keeps 5.4:1 wherever it sits, and even the faintest text colour keeps 5.4:1 over
night. Opening or leaving Home fades the sky in 0.9 s, a new hour drifts in over 8 s with the old picture held under
the new one, and the Safe Zone always opens on night at once. The pictures live in `public/sky/` (tall ones for
portrait screens, wide ones for landscape), the layers in `src/daily/daily.css`, the timings in
`src/motion/tokens.ts`.

**The camp's sky** follows the player's own night on the same clock. The moon has that night's real phase, lit on
its right as it waxes (its left in a southern time zone), and fades into the sky toward new moon. It climbs from low
on the left at 17:00 to the top of the sky around midnight and down to the right by 08:00, riding over the pine tops;
by day it drifts back, so it never jumps. The moon and the stars, which turn about the pole with the hour, go by
standard time (those hours are 18:00 and 09:00 on a summer-time clock), so a night the clocks change moves neither.
At dusk a soft amber glow comes up low on the right and at dawn a rose one on the left, each over half an hour on the
clock and gone before the top of the frame, and the faint stars fade with it. It's worked out on the device from the
date and time alone, never stored and never fetched (`src/scene/watch/sky.ts`).

## Type

- **Bodoni Moda** for display moments of one to three words (a rank, a title card). Never for body copy.
- **Jost** for all UI and body text.
- On phones: body text at least 16 px (17 px in the companion, 20 px in the Safe Zone). Contrast at least 4.5:1.
- A word never breaks bare: it moves to the next line whole, and only a word wider than its line breaks, with a hyphen.
- Fonts are self-hosted and subset (`scripts/fonts.mjs`). No remote font requests.

## Light

- Two-layer glow: a tight bright core plus a wide soft halo. Nothing else glows.
- Glow only on things that are light sources: window edges, bars, eyes, the gate, the lantern.
- Overshoot (a flash brighter than the resting state) only on light, never on shapes or position.
- The 3D scenes use AgX tone mapping, bloom tuned so only light sources bloom, and a cool grade. Highlights go to
  blue-white, shadows to deep blue, never to grey.

## Motion grammar

- The camera moves; windows don't. A window opens in place and closes in place.
- Windows open in 100 to 133 ms, stepped on 2s (a new pose every 2 frames at 60 fps), then a short glitch on the
  edges only. Closing is a 167 ms collapse into a bar, then a fade.
- Effects run on 2s. Holds aren't frozen: they drift slightly.
- Visuals lead their sound by 1 or 2 frames, never the other way round.
- One camera shake per scene at most.
- Never more than 3 flashes per second, anywhere.
- With `prefers-reduced-motion` or motion turned off in Settings, every animation goes straight to its finished state
  with a short soft fade.
- The daily companion uses slow fades only: no glitch, no shake, no bloom bursts.

All timings live in `src/motion/tokens.ts`. Change them there, not in the components.

## Sound grammar

- Sound arrives before the picture it belongs to. Silence comes right before a big hit.
- Every cue is recognisable through a phone speaker: its character sits between 0.8 and 5 kHz.
- Everything is synthesised with Web Audio (`src/audio/`). No sample files.
- The retreat's music corner plays only when asked. It goes silent on mute, in the Safe Zone, when the page is out
  of sight or when you leave the corner, and never starts again by itself.
- Sound is never required to follow anything. Mute is one tap and it sticks.
- Vibration has its own switch in Settings, off until the player turns it on and shown only where the device can
  vibrate: one short pulse when a skill timer starts, a soft double pulse when it ends or is skipped. Never in the
  Safe Zone or the intro, and never while the page is out of sight.

## Tone

- Short, plain, warm. Talk to the player, not about them.
- Game flavour in the frame (`[Today's quest: Take It Easy.]`), plain words in the content.
- No exclamation-mark hype, no guilt, no "we miss you".
- `{name}` and `{companion}` in any copy string are filled with the player's chosen names (`src/core/you.ts`).

## DBT content principles

1. **Can't fail.** See above. Quitting a skill on its first screen still credits it. No code path removes XP.
2. **Validation first.** Every skill opens by acknowledging how the player feels before it teaches anything. "Check
   the Facts" never implies overreacting, and "it fits the facts" is always a valid answer. "It didn't help" gets a
   thank-you, never a correction.
3. **One to three minutes.** A skill is 4 to 9 screens. Timers are 20 to 90 seconds, skippable and extendable. The
   daily visit fits in about two minutes, and every visit stands on its own.
4. **Choice.** The daily skill is a suggestion. "Pick another" and "Just look around" are always there. Free text is
   always optional. Sound, motion, the diary and every urge row can be turned off.
5. **Private, on this device only.** No accounts, server, analytics, third-party scripts or remote fonts. The only
   network calls are links the player taps. The Home Screen name and icon say nothing about mental health.
6. **The Safe Zone is one tap away** from every screen, the intro too: beside Skip from its title to its end card,
   it opens the Safe Zone at once, with nothing asked or shown first. Inside it, "Talk to someone now" is pinned on
   every screen and numbers dial with one tap. No XP, toasts, particles, glow bursts, sound effects or vibration
   inside, and leaving never asks "are you sure". Whatever comes due while it is open (a rank-up, the first welcome, a
   new day) waits until the player leaves. The button says "Safe Zone", plainly: in a crisis, clarity beats theme.
7. **Point to real support, gently.** The framing is "skills practice that goes with real support". At most one
   therapist mention per session, never on back-to-back screens. The diary card exports plain text "for your
   therapist, if you want". Inside a skill, distress that climbs or doesn't move (a "Higher" answer, or a rating
   that stays the same or rises) leads the next screen with "People to talk to", before Done or more practice.
8. **No diagnosis talk.** Never say disorder, diagnosis, symptoms, patient, illness, treatment or relapse. Talk
   about feelings, urges, skills and practice.
9. **Safe wording.** Follow safe-messaging guidelines: no method or means details, no "committed suicide", no
   "successful/failed attempt". No game-death language ("you died", "game over"). No abandonment cues. No body, food
   or weight numbers. No "compare yourself to those less fortunate"; compare to a time you felt different instead.
10. **No nagging.** No push notifications (never request the permission), no badges, no "you haven't visited", no
    count of days away. Welcome back reads the same after one day or three months.
11. **Medically safe instructions.** Cold water is only ever offered beside cool air, as two choices of the same
    weight, with a short caution right under them before anything starts (`COOL` in `src/content/dbt.ts`). Intense
    exercise always carries a short caution and an equal-weight "breathe instead" option. Both show without
    scrolling. Cold, not icy (above 10 °C / 50 °F, about 30 seconds).
12. **Nobody else in the flows.** The skills, diary and Safe Zone never mention who made the game or anyone the
    player didn't add themselves. Nothing that could feel like being watched or owing someone.
13. **Calm by default** in the companion. The cinematic language belongs to the intro.
14. **Scripted only.** No AI chat and no generated replies. Every line the player can see is written in
    `src/content/`.

## Safe Zone order

Body first, then a pause, then the player's own lists, then people and services, with services one tap away the
whole time:

1. Calm the body: cool air or cold water (the caution right with it), paced breathing (in 4, out 6), squeeze and
   release, an optional minute of movement.
2. "Is it even a little lower?" A "Higher" answer brings "Talk to someone now" to the top.
3. STOP: stop, step back, notice, next step. One line per tap.
4. The player's reasons, people (call or text buttons) and comfort kit, each with a kind empty state.
5. Crisis lines for the player's region, with the local emergency number first when they say they might not be safe.

Every step is skippable. The lists are set up only when the player chooses to, and stay theirs to change: on Comfort,
and in the Safe Zone after "Edit the list", each entry's words (a person's name and number) can be fixed in place, moved
up or down, the order kept everywhere the list shows, and removed. The list stays calm until they ask, and changing it
never plays, credits or shows anything: a removal in the Safe Zone leaves Undo in the entry's place, not a toast.

## Accessibility checklist

- At most 3 flashes per second.
- `prefers-reduced-motion` and the in-game motion setting are both honoured, and a change to either (the device's
  setting, or Motion in any open tab) reaches every scene and animation at once, without a reload.
- Text contrast at least 4.5:1; body text sizes as above.
- Higher contrast in Settings lifts every line of text to at least 7:1 and every control edge to at least 3:1, on
  every screen and in the Safe Zone with its lights up or down.
- Nothing depends on sound.
- Every control has a label a screen reader can read, and every tap target is at least 44 px.
- Back and Forward (and a phone's back gesture) follow the companion. Back closes whatever is open on top first, and
  coming back to a screen never credits it twice. Escape closes whatever is open on top too, and with nothing open
  it leaves the Safe Zone the way Leave does.
- Every radio group is one Tab stop: arrow keys, Home and End move through it.
- A hold ends when focus or the key leaves it, and never finishes later on its own.
- Focus never lands on nothing or out of sight: when the control it is on goes away or scrolls off (Start on a
  countdown, a preview opening below), it moves to what takes its place.
- Nothing scrolled to or focused sits under a pinned bar: it stops clear of the top bar and of a bar pinned at the
  bottom (the Write dock, the try-on bar) at their real heights, at any size and zoom. Where a bottom bar and the top
  bar would leave the page less than a third of the screen (200% zoom on a small phone), the bottom bar scrolls with
  the page after everything else instead. "Talk to someone now" always stays pinned. Typing where the top bar would
  leave too little room under it (200% zoom with the keyboard up), the bar is one row of the back control and the Safe
  Zone button, its other buttons stepping aside; held sideways, where even that leaves no room, the Safe Zone button
  sits alone at the side and the page takes the height beside it. With the page panned to a field under the keyboard,
  its top hidden above what shows, the top bar pins at the top of what shows, as a bar at the bottom rides above the
  keyboard.
- The Safe Zone starts each screen at the top with "Talk to someone now" one Tab away, and Tab reaches every control
  in reading order. It says each step politely to a screen reader, and a countdown as it starts and ends, never each
  second. Its words follow Text size in Settings, and it fits at 200% zoom on a 320 px phone at any text size, and
  with the phone's own text at 200%. Typing with the keyboard up, it fits in the part above the keyboard: "Talk to
  someone now" pins at the top with Leave, Lights up and Sound, in their row held sideways (or beside them where its
  words don't fit there) and just under them upright, and the field stays in view.
