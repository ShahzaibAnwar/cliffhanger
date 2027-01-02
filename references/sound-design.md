# Sound design

Sound carries half the suspense. The renderer mixes four layers, ducks everything under the voice,
and masters to ‑14 LUFS:

1. **Voiceover** (always on top)
2. **Bed**: a generated mood (`audio.bed`: drone, tension, mystery, pulse, calm), composed music (`"bed": "composed"`), AI music (`audio.ai_music` + `music_prompt`, ElevenLabs paid plans, cached), or your own file (`audio.music`)
3. **Automatic SFX**: placed by the engine on visual events
4. **Directed SFX**: per-scene `sfx` cues and `ambience`, written by Claude in the sound pass

## Automatic SFX (no work needed)

| event | sound |
|---|---|
| hard cut | `swish` (quiet) |
| whip / zoom / glitch / slide transition | `whoosh` / `whoosh_low` / `glitch` / `paper` |
| entering a dark scene from paper | `braam` (low horror hit) |
| stamp | `impact` + screen shake |
| flash overlay | `boom` |
| callout ring | `ding` |
| chip / tag / mystery reveal | `pop` / `swish` / `pop` |
| counter, terminal typing, notepad writing, strike, sketch art | `tick_roll`, `typing`, `scribble`, `scratch`, `scribble` |
| end card title / Follow button | `thud` / `pop` |

## Built-in presets (free, offline)

`node scripts/sfx.mjs list` prints them; `node scripts/sfx.mjs preview out.wav` renders them all to
one file so you can listen and pick. Presets: swish, whoosh, whoosh_low, paper, pop, ding, thud, impact,
boom, braam, riser, heartbeat, clock, buzz, glitch, shutter, tick_roll, typing, scribble, scratch,
water.

## AI sound effects (ElevenLabs)

Any cue can describe a sound in words instead of naming a preset:

```json
"sfx": [
  { "at": "word:gunshot", "prompt": "single gunshot in a small room, sharp, close", "dur": 1.2, "fallback": "boom", "vol": 0.7 },
  { "at": 0.4, "prompt": "mosquito buzzing close to the ear, passing left to right", "dur": 2.5, "fallback": "buzz" }
],
"ambience": { "prompt": "quiet bedroom at night, clock ticking, faint wind", "vol": 0.18, "fallback": "clock" }
```

- Generation only runs when `audio.ai_sfx` is true in settings and an ElevenLabs key is set.
  Otherwise, and on any API error, the `fallback` preset is used, so a render never fails over sound.
- Each unique (prompt, duration, loop) is generated once and cached in `sfx-cache/`, then reused
  by every future reel for free.
- Test a sound alone: `node scripts/sfx.mjs gen "glass shattering on tile" --dur 1.5`.
- Prompt style: say what it is, where it is and how it feels: "deep cinematic impact with a long
  reverb tail", "paper being torn slowly, close mic". Keep `dur` short for hits (0.6–1.5 s) and
  2–6 s for textures. `"loop": true` (set automatically for ambience) makes it seamless.

## The sound pass (Claude, after the stills QA)

Go scene by scene and add, at most, **one directed cue per scene** where the story has a
sound-shaped moment:

- Literal sounds the viewer imagines: a gunshot, a bite, a heartbeat, water, a door, a scream far away.
- World scenes get their place's sound automatically (waves, underwater hum, wind, birds; world-look.md). The built-in
  loops are `waves`, `underwater`, `wind` and `birds`; use them as `ambience` or `fallback` anywhere.
- Tension: `riser` 2 s before a big reveal, `heartbeat` ambience under a fear beat, `clock` under a countdown.
- Silence is a cue too: on the biggest reveal, set `cut_sfx: false`, add no other cue, and let the
  voice land with only the drone under it.

Don't stack more than three sounds in one second, and keep any one cue's `vol` at 0.8 or below.

## Music beds

`node scripts/sfx.mjs beds out.wav` plays all five, 12 s each. drone: low suspense (default) ·
tension: slow heartbeat + thin string (horror) · mystery: music-box arpeggio (curiosity) · pulse: ticking
(investigation, countdowns) · calm: gentle arpeggio (wonder). All are levelled to the same loudness and
ducked under the voice.

**Composed music** (`"audio": { "bed": "composed", "bed_mood": "curious" }`): a real little track written here from
scratch by `scripts/composer.py` (keys, bass, pads, drums, reverb, a dip at 1–3 kHz so the voice stays clear), so no
one can claim it. Moods: curious (explainers, the default), upbeat, warm, hopeful, tense, mysterious, dark. Each reel
gets its own take, the same on every re-render; `"bed_seed": 1234` picks another take, `"bed_bpm"` sets the tempo.
It plays at `music_volume` (0.18) and follows the story like any music (swells and drops at reveals). It needs the
Python with numpy + scipy (the GPU Python); without it the render falls back to the drone bed and says so.
Use it for bright everyday explainers (health myths, "why does…") where the moody beds feel too dark.

## Sound names
Built-in names: `node scripts/sfx.mjs list`. Common other names are understood (tick/ticking → clock, bell/chime → ding,
hit/punch → impact, bang/explosion → boom, camera/snap → shutter, keyboard → typing, swoosh → whoosh, splash → water…);
anything else warns at render time with the closest name, or use `{ "find": "<words>" }` for a real recording.

## Real recordings and your own sound library

- `audio.real_sfx` (default on): every built-in effect (whoosh, impact, heartbeat, clock, typing, paper,
  pencil, glitch, braam…) is played from a real CC0 recording instead of the synthesized one. The first
  render downloads up to 3 takes per effect from Freesound (through Openverse; CC0 only, no key needed),
  trims the silence, evens the loudness and stores them in `sfx-library/` for every later project. Takes
  rotate so repeated cues don't sound identical. Offline, or with `--offline`, the synthesized presets play.
  Every take is checked after download and before use (it must play and last 0.1 s or more): a broken cached
  take is deleted and fetched again, and a broken file of your own is skipped with a warning (a preset plays
  instead). A bad sound never stops the render.
- Any cue can ask for a specific sound: `{ "find": "thunder rumble", "at": "word:storm", "vol": 0.5, "dur": 2 }`.
  When nothing can be found or downloaded (the next search result is tried, and a failed download once more), the render
  lists each such cue with the reason and skips it, or plays its `"fallback"` preset if it has one: a cat hiss turning
  into an unrelated buzz is worse than silence. `node scripts/sfx.mjs find "cat hiss"` fetches it ahead of time.
  `credits.json` / `out/credits.txt` list only the sounds and music this render mixed in.
- Your own file: `{ "file": "sfx/door.wav" }` (path inside the project). A project's `sfx/` folder and
  `sfx-library/` are searched by file name first, so drop in sound packs (Sonniss GDC bundles,
  purchased libraries) and name files by what they are.
- Order for every cue: your file → your folders → real CC0 recording → ElevenLabs AI sound (if on) → preset.
- Credits for downloaded sounds are added to the project's `credits.json` (CC0 needs none, but it's recorded).
- Off-topic takes are left out: a search result is only downloaded when its title names what you asked for (the
  last real word, "bubbles" in "underwater bubbles", or half the words) and not another sound source you didn't ask
  for ("Retro Laser Shot", "footsteps on beach", "motorboat passes underwater"). Takes already in the library are
  checked the same way. If nothing fits at all, the closest take plays with a warning rather than silence.
- `node scripts/sfx.mjs find "glass shatter"` pre-fetches a sound and lists the takes a cue rotates through, with
  their titles; `node scripts/sfx.mjs find --drop <file>` removes a take that sounds wrong (it is never fetched again,
  and the next find or render gets another). `node scripts/sfx.mjs library` lists the library.

## Real music by mood

**Copyright claims: use your own tracks.** CC0 and CC BY let you use a track, but they don't stop its artist (or someone
else) from registering it with YouTube Content ID or Facebook Rights Manager, and then the video gets a claim. Music you
own is the safe choice for a monetised channel:

- Put tracks in one folder, named by mood: `suspense-1.mp3`, `suspense-2.mp3`, `calm-1.mp3` (or folders named `suspense/`,
  `calm/`). mp3, wav, m4a, flac or ogg. Instrumentals you made, or generated with a tool whose terms allow commercial use.
  Subfolders count too, except `raw/` and names starting with `_` (keep unmastered files there). The same file name twice
  for a mood is one track: the copy nearest the top folder.
- `"audio": { "music_dir": "D:/Music/Mine" }`: `music_mood` picks from that folder first, one track per reel, skipping
  tracks the last reels used; a re-render keeps its track. Set it on the settings page for every reel, in a channel
  folder's `style.json` (`{ "music_dir": "music", "music_own_only": true }`, relative to that folder) or in one reel.
- `"music_own_only": true`: never an online track, not even one already downloaded. A mood you have no track for uses the
  nearest mood you do have, then the generated `bed` (also claim-free: it is synthesized here).
- `node scripts/sfx.mjs own <folder>` lists which track each mood gets and files whose name has no mood.
- The render warns whenever an online track is used. Already claimed? Set `music_dir`, then `render.mjs <project> --remux`
  swaps the music without drawing the frames again; upload the new file (or use YouTube Studio's "Replace song").


For "why / how" explainers pick `suspense` or `mystery` (auto style does when the topic is a question); `--stills`
prints the track the reel will get with its genre tags, so a mismatch shows before the render. `"music_avoid":
["rock", "guitar"]` skips genres or title words (inside compound tags too: `psychedelicrock`), and a file name skips one
track. Suspense, mystery and the other quiet moods skip band and dance tags (rock, punk, guitar, techno, house…) on their own.
Tags can't tell whether a track has vocals: listen to an untagged track, and put a track or artist you don't want in
`music_avoid` (a `style.json` in the channel folder applies it to every reel there).
Music starts where the track's music starts: a silent intro is skipped (`"music_trim_silence": false` keeps it), and
`"music_start": 12.5` starts that many seconds in (e.g. to land a drop on the twist).
`"audio": { "music_mood": "suspense" }` picks a free track for the mood (suspense, mystery, cinematic, epic, calm,
uplifting, playful, scifi, ambient) from Jamendo / ccMixter / Wikimedia through Openverse: CC0 or CC BY only, titles
that suggest vocals skipped. Four tracks per mood are downloaded once into `sfx-library/music/`; each reel gets one
(chosen by its name, so re-renders keep it), loudness-matched, faded in and ducked under the voice. CC BY needs the
credit from `out/credits.txt` in the description. `node scripts/sfx.mjs music <mood>` pre-fetches a mood.

**Final level.** The finished mix gets one volume change for the whole video (to `audio.lufs`, −14 by default) and a limiter
that only touches peaks (`scripts/loudness.mjs`). So a planned quiet moment stays as quiet as you mixed it: use real silence
and softer music before a reveal, and don't make everything loud to "help". The render prints the level it reached; a
warning that the sound is under its target means a few very loud effects hold it down, so lower those.

**Is every word still clear?** With `audio.transcriber` set (settings.md), every full render turns the finished video's speech back
into text, does the same with the voice alone, and lists the words that are heard only in the voice alone, with their time: music or
an effect covers them, so lower it there. `node scripts/heard.mjs <project>` runs it again. One odd word can be the transcriber's
own mistake. It can't judge pronunciation, so still listen once yourself. No transcriber: do the same comparison by hand.

**A `find` that finds something else.** When no recording is clearly about the words (a laser for "starting pistol"), the cue's
`"fallback"` preset plays instead; without one, a sound that names another source is left out. So give every `find` a `"fallback"`.
