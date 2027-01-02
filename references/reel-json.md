# reel.json reference

Canvas is **1080 × 1920** by default (x, y below are in these pixels; `x,y` = the element's centre).
Safe area: keep important things between y = 180 and y = 1770; headline zone is y ≈ 196–460.

**16:9 (long YouTube videos):** `"format": { "width": 1920, "height": 1080 }` (any size works). Wide videos
use the **split layout** by default: the headline sits in the left column, art defaults to the right
(x ≈ 1380, y ≈ 560), and chips, captions, big numbers and ransom words default to the left column
(x ≈ 480). `"layout": "center"` keeps everything centred instead. `headline_style: "center"` makes
full-width chapter cards. The safe-zone check watches the YouTube player bar instead of Reels buttons, and
the final render also writes `out/thumbnail.jpg` (1280 × 720).

16:9 recipe (used across several long videos): art slot centre x = 1380, y = 560 (`w` 560–900; tall art is shrunk to fit
between the top bar and the subtitles, `"fit": false` keeps the given size); chips, captions
and big numbers at x = 480, y = 620–880; left-column captions ≤ 40 characters; chapter cards dark, ~1.7 s,
`transition: "glitch"`, `headline_style: "center"`, `headline_y: 360`, `headline_size: 170`; end card `"min": 12`.
Overlays are kept inside the canvas automatically (with room for the camera push), and the stills check
reports anything that still runs off the edge.

```jsonc
{
  "title": "Why your body jerks awake",      // used for output file name (or "slug")
  "slug": "hypnic-jerk",
  "series": { "name": "Body Glitches", "part": 1, "next": "The exploding head" },
  "brand": { "name": "YOUR BRAND", "handle": "@yourhandle", "accent": "#C8302A" },
  "format": { "fps": 30 },                   // 16:9: { "width": 1920, "height": 1080, "fps": 30 }
  "layout": "split",                          // 16:9 only: split (default) | center
  "voice": {
    "provider": "auto",                       // auto | elevenlabs | edge
    "elevenlabs": { "voice_id": "nPczCjzI2devNBz1zQrb", "model_id": "eleven_multilingual_v2",
                    "stability": 0.38, "similarity_boost": 0.8, "style": 0.4, "speed": 1.05 },
    "edge": { "voice": "en-US-AndrewMultilingualNeural", "rate": "+8%" }
  },
  "audio": { "bed": "drone", "bed_volume": 0.07, "music": null, "music_volume": 0.18, "sfx": true, "lufs": -14,
             "story": true, "story_swell": 1.7, "drops": [] },   // music follows the story, see below
  "shorts": [ { "from": "b3", "to": "b7", "title": ["THE SOIL", "HAD ROOTS"] } ],   // optional: your own Shorts picks (shorts.mjs)
  "tail": 0.25,                               // seconds of hold after the last scene
  "css": "",                                  // optional extra CSS injected into the page
  "scenes": [ /* see below */ ]
}
```

## Scene

| key | meaning |
|---|---|
| `id` | unique id (also the VO file name) |
| `theme` | `paper` (explain) · `dark` (tension/reveal) · `photo` (full-bleed `bg_image`) |
| `section` | small mono label top-left ("THE BITE"); FIG. numbers are automatic |
| `chapter` | starts a YouTube chapter here: the final render writes `out/chapters.txt` (`0:00 Title` lines). `reel.chapter_intro` names the first one if no chapter starts at 0 (default "Intro") |
| `chrome` | `false` hides meta row + brand tag (use on end card) |
| `vo` | the spoken line. Scene length = VO length + `pad` (0.08 s) unless `duration` is set |
| `vo_tts` | optional alternate text sent to TTS (pronunciation fixes: spell out years and codes, e.g. vo "July 1969 … 1202" → vo_tts "July nineteen sixty-nine … twelve oh two"; the subtitles keep `vo`: each script word takes the timing of the words spoken for it, and `word:` cues match `vo` words) |
| `duration`, `min`, `pad`, `lead` | timing overrides; `lead` delays the VO inside the scene |
| `headline` | `["LINE ONE", "PUNCH LINE"]` — line 2 is red. One string = one line |
| `accent_line` | which line is red (default 1) |
| `hold` | `true`: an intentional still (play-along test, "stare at the dot"). No camera move or art drift; between consecutive hold scenes a hard cut with no cut sound, and an unchanged visual stays put instead of entering again. Not counted by "no visual held over 5 s" (scenes with a `countdown` aren't either) |
| `jumps_ok` | `true`: the flicker or shake in this scene's clip is meant (a failing lamp, a heartbeat), so the "out of order" check skips it. Set it only after watching those seconds: a clip that really jumps looks the same to the check |
| `punch_at` | when the red line appears. Default: when its first word is spoken (`--stills` warns when that's over 3 s in, 5.5 s on 16:9) |
| `headline_at` | force line-1 time (default: each word appears as it is spoken) |
| `headline_style` | `""` · `label` (white tape label, default on photo) · `glow` (small white setup line, big glowing line, top left: the 3D explainer look) · `center` · `slide` (giant words one at a time as they're spoken; the line slides so the newest word sits in the middle: a kinetic hook for scene 1; `headline_y`, `headline_size`) |
| `headline_size`, `headline_y` | override auto-fit size / top position |
| `bg_image`, `bg_motion` | photo theme background (`kenburns` / `kenout` / `drift`); `photo_shade: false` drops the dark top/bottom shade |
| `bg_three` | a 3D scene that fills the frame: `"@three/chai-night"`, or `{ "three": "art/three/street.html", "set": { "shot": "kettle" }, "max_minutes": 3 }`. Rendered once at the scene's length and cached; headline, subtitles and overlays go on top (visual-style.md → "Rainy night") |
| `ink` | an ink story scene: shots of an ink-style picture filmed by a 3D camera, cut on spoken words (`[{ "image_prompt": "…", "move": "push", "at": "word:x" }, …]`), instead of `visual`. Full-frame (theme `photo`). `ink_style`, `ink_grade` per scene or reel. See ink-stories.md |
| `visual` | the main component (below) |
| `beat` | which opening move this line is, for the "Opening follows the story recipe" check: `"you"` (puts the viewer there), `"rule"`, `"break"`, `"myth"` (the usual answer), `"question"`, or a list. Optional: without it the check guesses from cue words (story-engine.md) |
| `opens` | the question this line leaves in the viewer's head (`"why was the car at the airport?"`), or `false` when it closes one on purpose. Optional: the loops advice (story-engine.md) uses it instead of guessing |
| `world` | world look: a backdrop drawn in code (`"deep"`, `"shallow"`, `"abyss"`, `"space"`, `"night"`, `"dusk"`, `"desert"`, `"void"`, or `{ "preset", "depth", "rays", "motes", "colors", "scale", "ground" }`; `ground`: `"sea"`, `"seabed"`, `"ice"`, `"forest"`, `"desert"`, `"grass"`, `"beach"`, or a list such as `["sea", "seabed"]`); `false` turns a reel-level world off for this scene. See world-look.md |
| `actors` | world look: cut-outs or drawings that move through the scene (`[{ "id", "image_prompt" / "svg_file", "m", "x", "y", "from", "path", "exit", "move", "silhouette", "far", "stand", "group" }]`), sized by `m` (metres) to one scale. See world-look.md |
| `overlays` | list of extra elements (below) |
| `cut_sfx` | `false` = no transition sound on this cut |
| `transition` | how this scene enters: `cut` · `whip` · `glitch` · `zoom` · `slide` · `page` · `flash` · `auto` (default from settings: glitch into dark, whip back to paper, cut otherwise) |
| `camera` | `push` (default slow push-in) · `pull` · `pan` · `tilt` · `drift` (handheld) · `crash` (fast punch-in that settles) · `none`; or an object `{ "move", "amount", "arrive", "to", "zoom", "at", "dur", "back" }` for a stronger move, one that lands on a word (`"arrive": "word:million"`), or a zoom that follows an actor (world-look.md → Camera) |
| `headline_fx` | punch-word emphasis: `underline` · `marker` · `shake` (default from settings) |
| `film_fx` | `false` turns off dust/scratch/flicker on a dark scene |
| `sfx` | list of sound cues: `[{"at": "word:bang", "type": "boom"}, {"at": 1.2, "prompt": "glass shattering on tile", "dur": 1.5, "fallback": "impact", "vol": 0.6}]` |
| `footage` | a few seconds of real video, full-frame, at a cue: `{"find": "humpback whale breaching", "at": "word:breach", "dur": 3, "from": 12, "pick": 1, "label": "Real footage"}` (Wikimedia Commons, free licences only; `node scripts/footage.mjs search "…"` lists the clips, `pick` chooses one, `from` is the second in that clip) or `{"file": "clips/mine.mp4", "credit": "…"}` for your own. CC BY clips show their author while they play; all go to credits.txt. Fetched once into `footage/` and reused offline |
| `climax` | `true` on the scene the cold open flashes forward to (with `"cold_open": true`) |
| `stage` | `"gold"`, `"blue"`, `"red"`, `"teal"` or a colour: a lit backdrop with a soft vignette for a stat scene (photo theme) |
| `headline_color` | the glow colour of a `glow` headline: gold (default), `#7FD3FF` blue, `#FF5A4E` red |
| `stress` | words to say a little slower, after a short breath (`["1875"]`; any language); `false` leaves the scene alone. Without it, the hook and every reveal, climax and re-hook stress their numbers by themselves (emphasis.py, after the voiceover) |
| `reveal` | `true` on the scene where an answer lands (the line waits half a second first: `reveal_pause` on the reel, 0 for none, `lead` on the scene): the music swells for ~6 s before it, cuts to near-silence for the last ¾ s, and comes back under a deep hit as it lands. `reveal_at`: seconds into the scene or `"word:x"` (default the scene start); `reveal_sfx`: the hit (`"braam"` default, `false` for none). Scenes marked `climax` or `rehook` get the same swell and drop (no extra hit) |
| `rehook` | a line that pulls the viewer on mid-video ("but that's not the strangest part"): `true` adds a hit, a string adds a stamp with those words (`rehook_at`) |
| `ambience` | looped background sound for the scene (world scenes get their place's sound by default, see world-look.md; `false` turns it off): `"heartbeat"` / `"clock"` / `"buzz"` or `{"prompt": "night crickets, distant dog", "vol": 0.2, "fallback": "buzz"}` |

**Music that follows the story** (`audio.story`, on by default when there is a bed or music): before each reveal, climax and re-hook the music rises (`story_swell`, 1.7× by default), drops to near-silence just before the moment, and comes back over 1.6 s. Reveals closer than 12 s to the last one, in the first 4 s or the last 2 s are skipped. `audio.drops`: extra moments, in seconds or scene ids. `"story": false` keeps the old flat level. Render prints where the drops are.

Top-level extras: `"animation": {...}` overrides the animation settings for the whole reel;
`"cover": {"scene": "twist", "at": 1.5}` picks the thumbnail frame saved as `out/cover.png`.
`"first_frame": "cover"` (or settings `video.first_frame`) makes frame 0 of the video the cover: WhatsApp, X and
LinkedIn previews show the first frame, which is otherwise the empty page (`--stills` says so). One frame, so it isn't
noticed in playback.

## Time specs (`at`, `punch_at`, `reveal_at`, `strike_at`, `until` …)

Relative to scene start: `1.2` · `"40%"` · `"vo:0.42"` (42% through the spoken line) · `"word:fall"` (when that word is spoken — prefix match,
case/punctuation-insensitive) · `"word:fall+0.2"` / `"word:fall-0.3"` · `"word:fall#2"` (the second time it is said) · `"end-0.5"` · `"start"`.
Add `"until": <time>` to any visual/overlay to fade it out.

## Common object keys

`x`, `y`, `w` (width px), `rot` (deg), `at`, `dur` (entrance length), `enter`, `until`, `z`.
`enter`: `fadeUp` (default) · `fade` · `fadeDown` · `pop` · `spring` · `swing` · `slam` · `zoom` ·
`blur` · `wipe` · `wipeDown` · `slideL` · `slideR` · `slideUp` (slides get motion blur) · `drop` ·
`sketch` (SVG art only: outlines draw themselves on, then colour/hatching fade in; `sketch_dur`) · `none`.
Any object/overlay can carry `"sfx": "impact"`, `"sfx": {"prompt": "...", "fallback": "pop"}` or a real recording
`"sfx": {"find": "cat hiss"}` (same cues as a scene's `sfx` list; it plays when the object enters).
Art entrances make their own sound unless the object has an `sfx` (`audio.entrance_sfx: false` turns it off):
`slideL`/`slideR`/`slideUp` whoosh, `zoom` a low whoosh, `drop`/`slam`/`stick` a thud as they land, `spring`/`swing`/`pop`
a pop. A whoosh right on a cut is left to the cut's own swish. `--stills` warns when most drawings are still
(`"motion": "none"`) or one entrance repeats in 4+ scenes in a row.

## Visual components (`visual.type`)

**art** — an illustration. `svg_file` (`"@lib/heart.svg"` uses the shared library in
`assets/art/`) | `svg` (inline string) | `image` (png/jpg path) | **`image_prompt`** (AI-generated
by `imagegen.mjs`; keep an `svg_file` as fallback; `"ai_label": true` at the top of the reel, or a text, marks every
generated picture "AI ILLUSTRATION" in its corner, and `"ai_label": false` on one object hides it there). AI keys: `image_style`, `image_seed`,
`cutout` (`false`: keep the whole frame, for scenes such as a cloud deck or the deep ocean; prompts that start with a scene word, like "the deep ocean…" or "a sea of clouds…", get this automatically, and `true` forces a cut-out),
`image_ref` (reference image for a consistent variant), `character` (a name from `reel.characters`),
`finish` (`collage`: grayscale halftone cut-out with a paper edge · `print`: photo print with a white border and
tape · `torn`: torn-paper edges · `tone: "bw"` makes a print black and white), `photo_query` (real free-licence photo,
fetched by `photos.mjs`; `photo_id` pins the exact photo `photos.mjs search` showed, `photo_pick` takes the Nth
result, `photo_source`: `nasa` · `openverse` · `aic`). An explicit `image`/`video` wins over `svg_file`, which becomes
its fallback, `video` (a clip: muted,
looped, frame-exact; `rate`, `from`, `loop`), `video_prompt` (a clip to make in Veo/any app via `inbox.mjs pack`),
`backing` (`block` · `disc` · `torn` · `none`,
a paint shape behind the art; `backing_color`, `backing_rot`, `backing_scale`), `halftone` (false to skip the dots),
`image_provider` (`cloudflare`/`gemini`),
`feather` (soft oval edge), `three` (a 3D clip: `"@three/nerve"` or your own page, with `set`, `dur`, `bg`; rendered and cached at build time, the `svg_file` is its fallback; see visual-style.md → "3D clips"), `view` (`"x y w h"`: crop a drawing to part of itself, e.g. `"view": "130 84 765 150"` on `@lib/arm.svg` for a forearm close-up). `"ink": "auto"` on an `svg_file` drawing: on dark scenes its near-black lines, fills and labels take the page's light ink (no pale copy needed); dark details drawn on a light shape of the drawing (eyes on a white ghost or on skin, text on a pale card) stay dark, and large filled areas (dark hair, a black coat) keep their colour. `--stills` flags labels in a drawing that blend into the page. Photo scenes: `bg_prompt`, `bg_style`, `bg_seed`.
Keys: `x`(540) `y`(1180) `w`(820) `motion`: `float`(default) · `hover` (insects) · `kenburns` ·
`kenout` · `drift` (`dx`,`dy`) · `pulse` · `spin` · `shiver` · `flutter` (paper sway; default for prints) · `none`. `shadow` (ground shadow, default
true). `blend`: `multiply` (white-background PNGs on paper) / `screen` (black-background PNGs on dark).
`mystery: true` + `reveal_at` → pixelated until revealed. SVG paths with `class="draw"` draw on
(`draw_dur`, `draw_stagger`).

**stat** — giant counting number. `value` ("7,00,000" Indian grouping kept, "70%", "~1 CRORE"),
`label`, `y`(640), `count` (false = no count-up), `count_dur`, `color`, optional `art` {…, mystery}.

**bars** — comparison bars. `rows: [{label, value, display, svg_file|image, mystery}]`, `y`, `max`, `stagger`.

**notepad** — lined paper with a red pencil that writes. `x` (centre; default: art slot on 16:9), `y`, `w`, `title`, `rot`, `min_rows`(4),
`pencil` (false hides). `lines: [{ text, at, write_dur, box, mark: "check"|"x", mark_at,
strike, strike_at, replace, replace_at, highlight, highlight_at, circle, circle_at }]` (plain strings work too).
Myth-bust pattern: scene A writes the myth; scene B repeats the pad with `"enter":"none","at":0`,
the line pre-written (`"write_dur":0.01`), then `strike` + `replace`.

**terminal** — `> PROMPT: TEXT_` typing box. `prompt`, `text`, `y`, `w`, `progress` (0–1), `progress_dur`, `type_dur`.

**labfile** — index card. `kicker`, `title`, `rows: [[label, value, redBool]]`, `x`, `y`, `w`, `rot`.
`"style": "document"` turns it into a letter or prescription (letterhead, serif text); `signature` (+ `signed_by`) adds a signed line.

**question** — giant red "?" (`mark` to change) with optional `art` on top.

**endcard** — `kicker` ("DECODED IN"), `title` ("PART 2"; a long word shrinks to fit the frame), `sub`, `brand` (defaults to brand.name;
false hides), `next` (next-episode teaser), `next_label`, `cta` ("Follow"; false hides), `y`.

**none** — headline + overlays only.

## Overlays (`overlays: [...]`)

Any overlay can take `"carry": true`: it stays, already in place and silent, through the following scenes for as long
as the visual is the same (`"carry": 2` = through the next 2 scenes whatever they show). Saves repeating it with
`enter: none, at: 0` in every scene of a sequence.

| type | keys | notes |
|---|---|---|
| `art` | as art component (`w` default 400) | extra objects, hands, icons |
| `chip` | `text`, `style`: "" (black) · `red` (accent) · `light`, `color` | mono caption pill: "FEMALE · DRINKS BLOOD". Text turns dark on light accents/colours automatically |
| `stamp` | `text`, `size`: "" · `big`, `rot` | slams in with a thud + screen shake |
| `tag` | `text`, `kicker`, `style`: `red` | torn tape label: "DAY 06" |
| `caption` | `text` | small grey mono line; long text wraps inside the frame |
| `big` | `text`, `size`, `style`: `red` | huge condensed word / symbol |
| `counter` | `value` ("x 4", "100x", "DAY 10", "-272°C"), `size`, `count_dur` | big counting number: the number inside the text counts up (decimals kept: "3.5 KM"), the words around it stay; without `size`, long values shrink to fit the frame |
| `terminal` | as terminal component + `x`,`y` | |
| `labfile` | as labfile component | |
| `progress` | `text`, `from`, `value` (0–1), `color`, `fill_at`, `fill_dur` | "BODY WATER", draining bars |
| `callout` | `x`,`y`,`r`, `text`, `tx`,`ty`, `label_at`, `color`, `leader` | ring drawn around a detail; the label takes the ring's `color`, and a line joins them when the label sits away from the ring (`"leader": false` hides it) |
| `arrow` | `x1,y1,x2,y2`, `dashed`, `color`, `stroke` | hand-drawn red arrow |
| `ecg` | `x`,`y`,`w`,`beats` | heartbeat line drawing itself |
| `path` | `d` (SVG path in canvas coords), `dashed` | any drawn line (trails, zig-zags) |
| `flash` | `max` (0–1), `dur` | white flash on an impact word |
| `pill` | `text`, `mark` (`check`/`cross`/`?`), `style` (`red`/`light`), `on` | world look: small dark label, bottom-left or riding above an actor |
| `line` | `text`, `style` (`red`), `size`, `color` | world look: one big keyword line with a red marker underline |
| `facts` | `items` (`["…" or {text, at, red}]`), `gap`, `red_last` | world look: facts stacking one by one, the last one red |
| `checklist` | `items` (`[{text, at, mark}]`) | ticks or red crosses drawn in |
| `suspects` | `title`, `items` (`[{text, image / actor / image_key, out, reveal, answer}]`) | the usual answers as cards, crossed out one by one, then the real one revealed (world-look.md) |
| `unitgrid` | `n` (100), `hl` (a count, or `[from, to]` for a range), `shape` (person, dot, bottle, virus, house), `cols`, `label`, `color`, `hl_color`, `range_color`, `hl_at`, `count` (false hides the number) | "40 to 75 of every 100": icons in a grid, the counted ones turn red one after another and the count shows under them (3D explainer look, references/render-look.md) |
| `gauge` | `value` (0..1, or with `max`), `low`, `high`, `label`, `colors`, `swing_dur` | a dial whose needle swings to the value: risk, chances, how strong the evidence is |
| `strike` | `text`, `strike` (the word to cross out), `write` (the truth, handwritten in red), `kicker`, `strike_at`, `lines` (false: no column lines) | a printed claim, one word struck out and corrected |
| `echo` | `on` (the actor that pings), `to` (the one it finds), `pings` (cues, or `at`), `travel` (0.9 s), `color`, `sfx` / `echo_sfx` (`false` for none) | echolocation: a ring spreads from one actor to the other, which glows, and a fainter dashed echo comes back, each with a ping |
| `lineup` | `subject` (`{text, shape, size}`: size in metres, or left out to read it from the narration: "eighteen metres long", "60 feet"), or `items` (`[{text, shape, size, subject}]`), `title`, `unit` (`m`/`ft`), `gap` | a size line-up: the subject in red next to things viewers know, all to one scale on a ground line, smallest first; with only a subject it adds a person and the nearest references below and above it, measured the same way (long things with long things: car, bus, blue whale, jumbo jet; tall with tall: house, tree, Big Ben, Eiffel Tower, Burj Khalifa). Shapes: person (diver, you), car, bus, whale, shark (megalodon), dino (T. rex), plane, house, tree, tower, box. Render points at scenes that say a size without one |
| `rings` | `on` or `x,y`, `r`, `n`, `period`, `dir`, `spread`, `color`, `until` | sonar / sound rings, or arcs with `dir` |
| `reticle` | `on` or `x,y,w,h`, `text`, `color` | red target brackets closing in |
| `spotlight` | `on` or `x,y`, `r`, `dark`, `until` | everything dark except a circle of light |
| `radar` | `size`, `blips` (`[{x, y, label, at, red}]`, x/y −1..1), `speed`, `color` | sweeping radar screen |
| `ruler` | `m` (actor scale) or `w`, `text` | scale bar |
| `meter` | `value`, `max`, `unit`, `label`, `marks` (`[{v, label}]`), `color`, `fill_dur` (default 1.4 s, starts 0.3 s after the cue) | level that fills and counts up |
| `flip` | `from` ("1977", "0"), `to` ("2018", "42%"), `label`, `size` (190), `step` (0.11 s per digit flip) | split-flap tiles: each digit rolls forward to the new value, `%` `:` `,` stay put. A year that changed, a score, "10 → 90" |
| `clock` | `minutes` (time that passes, 10), `start` ("10:00"), `label`, `r`, `color`, `sweep_dur` (1.6 s) | a wall clock: the hands sweep forward and a red wedge fills the time that passed ("25 MINUTE BAAD") |
| `paper` | `title`, `source` ("BMJ Case Reports · 2018"), `authors`, `highlight` (words of the title, or `true` for all), `highlight_at`, `lines` (abstract lines, 5; 0 hides), `kicker`, `w`, `rot` | a research paper printout; a yellow highlighter swipes over the key words. The "proof" beat of a myth-buster: only a real, checked study |

World-look overlays take `on: "<actor id>"` to follow an actor (they fade with it), and `x`/`y` in px or "%".

Any overlay can take `sfx` ("thud", "swish", "pop", "riser", "typing", "scratch") and `sfx_vol`.

## Layout recipes

- Headline + one hero object: art `y` 1100–1200, `w` 700–900.
- Object + card: art at x 330, labfile at x 700 y 1450.
- Two objects reaching (hands, arms): two `art` overlays with `slideL` / `slideR`.
- Data beat: `stat` at y 640 + mystery art at y 1300, or `bars`.
- Dark reveal: `question` or `art` + `stamp` + `flash` on the reveal word.


## Beats: several visuals for one long line

```json
{ "id": "rare", "vo": "About eight percent of people have had it. Students? Nearly one in three.",
  "visual": { "type": "stat", "value": "~8%", "label": "of people" },
  "beats": [ { "at": "word:students", "visual": { "type": "stat", "value": "28%", "label": "of students" },
               "overlays": [ ... ], "headline": ["optional", "NEW HEADLINE"], "transition": "cut" } ] }
```
The voice plays once; at each beat the visual (and overlays) switch. Without its own `headline` a beat
keeps the current one on screen.

## More components

**newspaper**: `masthead`, `date`, `issue`, `headline`, `lines` (per column), `highlight` (line indexes
turned red), `highlight_at`, `x`, `y`, `w`, `rot`.

**matchcut**: "every paper ran it". Newspaper pages cut fast while one word stays locked on the same spot in a red box.
`word` (the key word, found in each headline; added at the end where missing), `pages` (headlines as strings, or
`{headline, masthead, date, issue}`; 5–8 reads best), `first` (0.15 s) and `last` (0.45 s): each page stays a little
longer than the one before, and the last stays to the end of the scene. `x`, `y` (where the word sits), `w`, `rot`,
`at`, `box_until` (hide the box). Use it for the beat where the story spread: the viewer reads the word, not the pages.

**compare**: `left` / `right` = `{svg_file|image|image_prompt, label, value, w, at}`, `vs`, `winner`, `cards` (true: each side on a light card, a "this vs that" split); tall art is fitted to `max_h` (560) and its label placed below it unless `label_dy` is set
(`left`/`right` gets a red underline at `winner_at`), `y`.

**timeline**: `items: [{year, text, at}]`, `x`, `y`, `gap`, `stagger`.

Overlay **lens**: zoom callout on the scene's main `art`: `fx`, `fy` (0–1 point in the art), `x`, `y`
(lens centre), `r`, `zoom`, `text`, `at`. Read `fx`/`fy` off `node scripts/grid.mjs <image>` instead of guessing.
Overlay **countdown** (quiz "think" pauses): `from` (3), `at`, `label` ("seconds"), `x`, `y`, `size` (260), `tick`
(sound each second, default `clock`; `false` = silent count), `end_sfx` (`ding`; `false` = none), `end_text`.
Without narration the scene shows no captions, so the countdown may sit where captions normally go. Pair it with a scene that has no `vo` and a
`duration` of a few seconds; it shows a ring emptying while the digit counts down.
Overlay **ransom**: a ransom-note word, letters cut from different papers and stuck down one per frame:
`text` (≤ 10 characters reads best), `at`, `x`, `y`, `size` (130), `align` (`center`/`left`).
Overlay **pins**: `items: [{x, y, label, at}]`, for maps
(use an `image_prompt` like "vintage engraved world map" as the visual).

## Images shared across scenes

`"image_key": "brain"` on several objects → one generated picture used in all of them (on paper and
dark). The first object with the key and an `image_prompt` defines it.

## Characters: the same person in every scene

```json
"characters": {
  "sleeper": { "look": "young woman, short curly red hair, round glasses, mustard-yellow striped pyjamas" }
}
```

Put `"character": "sleeper"` on every art object that shows her and describe only the pose or action in
`image_prompt` ("sitting up in bed, startled, hand on chest"). The `look` is added to each prompt, and the
first generated image of the character becomes the reference image for all later ones, so face, hair and
clothes carry over. `"ref": "none"` turns the reference off; `"ref": "art/me.png"` uses your own picture
as the reference instead. Use `image_key` (above) when you want the identical picture, and `character`
when you want the same person in a new pose.

## Collage look

`"animation": { "look": "collage" }` (or settings → animation) sets `finish: "collage"` on every art object,
`stop_motion: 2` (poses held for 2 frames, like paper animated by hand; grain still moves every frame) and
scribble wipes when the theme changes. Per scene: `"stop_motion": 0` to turn it off, `"transition": "scribble"`
for a marker-scribble wipe anywhere (`transition_color` sets its colour; default paint yellow).

## Reel-level extras

- `"subtitles": { "burn": true, "style": "word"|"karaoke"|"pop"|"box"|"tape"|"line"|"ink"|"clean", "y": 1500, "size": 60, "max_words": 4, "lang": "auto"|"vo", "backing": "auto"|true|false }` (`backing`: a dark box behind each line; `auto` puts it on light worlds)
  (karaoke: a colour fill sweeps through each word · pop: words pop in, one key word per caption (two in long ones; headline words first) bigger and highlighted · box: the
  spoken word in an accent box; captions take the accent of the scene's look, kept readable on the tape and in the box). See them all in `gallery/index.html`. `y` defaults to 1500 on 9:16 and just above
  the player bar on 16:9; a `y` that doesn't fit the canvas is ignored. Stills are taken while a caption is showing, and the stills report lists each frame's caption text.
- `"look": "case-file"|"collage"|"chalkboard"|"blueprint"|"comic"|"vhs"|"newsprint"`: the visual world (any scene can
  override with its own `look`). Each works on paper and dark scenes. `"look": "render"` is the 3D explainer look
  (glossy photoreal 3D pictures filmed by the 3D camera, glow headlines, lit stat stages): references/render-look.md. `"look": "auto"` (+ `"topic": "…"`) picks look,
  caption style and music mood from the topic with the style map (`style.mjs`); values set in the reel are kept.
- `"mascot": { "image": "art/me.png", "mouth": [0.5, 0.62], "chin": 0.7, "jaw_w": 0.22, "mouth_style": "stretch"|"gap", "scenes": "all", "x", "y", "w" }`:
  a talking paper puppet (jaw follows the voice).
- `"cover": { "scene": "builds", "text": ["SOMEONE'S", "IN THE ROOM"], "size": 150, "theme": "dark", "keep_overlays": false, "overlays": [ … ] }`
  `"at": 4.2` shows that second of the scene's clip (default 2.95): pick one where numbers baked into a 3D clip don't sit under the words.
  (`overlays` are added to the cover only, e.g. an arrow to the tiny diver; on world scenes actors hold where they end up and the text is a white/red poster line)
  `"style": "poster"` (world scenes): the big-channel thumbnail. The world sinks to near-black, the biggest actor is
  drawn huge, facing the words, with most of its body off the right edge; the smallest one is tiny for scale with a red
  arrow to it; heavy white + red words top left. Pick with `subject` / `small` (actor ids, `small: false` for none),
  tune with `subject_w`, `subject_left` (0.34), `subject_y`, `small_x`, `small_y`, `small_w`, `arrow: false`, `flip`.
  `"variants": [ { "text": ["5 METRES", "OF TEETH"] }, { "text": ["DON'T", "MOVE."], "small": false } ]` adds up to two more
  (`thumbnail-2.jpg`, `thumbnail-3.jpg`) for YouTube's Test & Compare; any cover key can differ.
- `"world": "deep"` or `{ "preset": "deep", "scale": 210 }`: the world look for every scene (references/world-look.md); `"actor_style"`: image style for actor `image_prompt`s (default `flat`)
- `"opening_ok": "<why>"`: keep a weak opening on purpose. Without it, a 16:9 video over 3 minutes whose opening is weak
  stops before the full render and before a batch run pays for voice and art (story-engine.md, "The opening recipe")
- `"cold_open": { "scene": "a3", "from": "word:thirty", "dur": 2.8, "label": "2017" }` (or `"cold_open": "a3"`, or `true` with
  `"climax": true` on the scene): the video opens on 2–3 s of the climax, its picture, its own words and sounds, then a
  white flash and the story from the start. `from` is seconds into that scene or a spoken word; the window runs on to the
  end of the sentence (5 s at most); `"voice": false` keeps only the picture and sounds. A chapter that starts right
  after it starts at 0:00.
- `"hook_variants": [ { "id": "b", "vo": "...", "headline": [...], "visual": {...} } ]` → `variants.mjs`
- `"audio": { "bed": "drone|tension|mystery|pulse|calm|none", "ai_music": false, "music_prompt": "..." }`

## Maps and charts

**map** — `highlight` (ISO-3 codes or country names, as in Natural Earth; unknown names are warned about with close matches; Antarctica (`"ATA"`) is a simplified outline drawn on flat maps only; `highlight_style`: `solid` · `soft`, automatic soft fill when the
view sits inside a highlighted country), `route: [[lon, lat], …]` (`route_at`, `route_dur`, `curve`:
false for straight lines, `dashed`), `points: [{lon, lat, label, at}]`, `bounds: [west, south, east, north]`, `x`,
`y`, `w`, `h`, `at`. `full: true` fills the whole frame (ocean, sand-coloured land, a faint grid; good for world-look videos);
`zoom_from: "world"` (or `[west, south, east, north]`) starts wide and zooms in to the place (`zoom_at`, `zoom_dur`, default 2.6 s),
and pins and the route then appear once it lands; `projection: "flat"` keeps polar places in shape (full maps switch to it
by themselves near the poles). Use one map that zooms in rather than the same globe scene after scene. Outlines: Natural Earth 1:110m (public domain), bundled in `assets/geo/`: right for countries and
regions, too coarse for a city (the render warns; use a photo or illustrated map there).

**chart** — `kind`: `line` (default) · `bar`; data from `csv` + `x_col` + `y_col` (+ `last`: N most recent rows), or
inline `data: [{x, y}]`; `title`, `unit`, `prefix`, `format: "raw"` (no thousands separators), `zero: false`,
`highlight_last` (bars), `draw_dur`, `x`, `y`, `w`, `h`, `at`.
