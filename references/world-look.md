# World look: a living picture, not a slide

The case-file look puts a headline box on every scene and a small picture beside it. Viewers read it as slides: text
first, the picture as decoration, the same layout scene after scene. The explainers that hold millions of viewers on
long YouTube videos work the other way round. **The picture is the frame**: one world (the deep sea, space, a night
sky) that the whole video lives in, with the characters of the story moving through it at their real sizes. Text is
small and rare: a label, a fact, one underlined line at the turn. Something on screen changes every 2–3 s without a
cut: an animal arrives, a ring pulses, a label lands, the light closes in.

The world look does that in code. No stock footage and nothing to download: the backdrop is drawn by the renderer, and
the actors are flat cut-outs (local SDXL on the GPU, or SVG you draw).

Use it for: animals and nature, space, oceans, "what would happen if", size and scale stories, any topic where the
*things* are more interesting than the words. Keep case file for lists, myths, body explainers with diagrams.

## Turn it on

```json
"world": { "preset": "deep", "scale": 210 },
"subtitles": { "burn": true, "style": "clean", "max_words": 6 }
```

`world` at the top of reel.json applies to every scene; a scene can change it (`"world": "void"`,
`"world": { "preset": "deep", "depth": 0.6 }`) or drop it (`"world": false`, e.g. for an end card). World scenes are
dark-theme scenes with no notebook chrome, no film dust and no headline box. A headline, if you give one, is drawn as a
white-and-red poster line with no box.

| preset | what it draws |
|---|---|
| `deep` | open ocean: teal-to-black water, light rays from the surface, drifting particles |
| `shallow` | near the surface: brighter water, a bright surface band, more rays |
| `abyss` | almost black water, a few particles, heavy vignette |
| `space` | deep navy, twinkling stars |
| `night` | night sky with stars and a moon glow |
| `dusk` | orange-to-violet sky, floating dust, low sun glow |
| `desert` | hot sand-coloured sky with dust |
| `void` | dark charcoal studio for comparisons, lists and line-ups |

Keys: `depth` 0–1 (darker and fewer rays the deeper the story goes: raise it scene by scene for a descent),
`rays` (number or false), `motes` (number or false), `colors` ([top, middle, bottom]), `scale` (px per metre, see
below). The world uses the same seeds in every scene, so particles and rays carry on across hard cuts.

### Ground: draw where the scene is

A gradient with one small thing floating in it reads as an empty screen. A ship belongs on the sea, a tree on the
ground, a fossil on the seabed. `ground` draws the place under the world, in flat layers that drift at different
speeds (far ones slower), tinted with the world's `depth`:

```json
"world": { "preset": "deep", "ground": "sea" },
"actors": [ { "id": "ship", "image_key": "ship", "w": 760, "x": "52%", "stand": "surface" } ]
```

| ground | what it draws | stand on it with |
|---|---|---|
| `sea` | sky, a far coastline, the sea surface with a bright waterline and waves | `"stand": "surface"`: the hull sits in the water, the lower part behind a band of sea. People never stand on it: draw them in their boat as one picture |
| `seabed` | a sandy floor with rocks, kelp swaying either side (the middle is left clear), a far ridge | `"stand": true` for a wreck, a drill, a crab; swimmers just swim above it |
| `ice` | a white ice shelf with cracks and pale mountains behind | `"stand": true` |
| `forest` | far tree line, a ground strip and dark trees framing the edges | `"stand": true` |
| `desert` | three layers of dunes | `"stand": true` |
| `grass` | rolling green hills with grass tufts | `"stand": true` |
| `beach` | a strip of sea behind a sandy shore with a line of surf | `"stand": true` |

Two at once: `"ground": ["sea", "seabed"]` puts the waterline high (30 %) and the floor low (86 %), so a ship floats on
top (`"stand": "surface"`) while a drill, a wreck or a diver works on the floor far below (`"stand": true`).

Options: `{ "kind": "sea", "line": 0.5, "seed": 2, "land": false }` (`line`: the ground or waterline height as a
share of the frame, default sea 0.44, beach 0.7, seabed/forest/grass 0.8; `seed`: another layout; `land: false`: no far coast;
`weed: false`: a bare seabed with no kelp, the default in the `abyss` world, where nothing grows; `"front": true` then passes rocks).
Each ground layer is named, so a reel's `css` can change one: `.w-layer[data-part=kelp] { display: none }`. Names: `sky`,
`far`, `water`, `waves`, `kelp`, `bed`, `shelf`, `ground`, `near`, `sand`, `mid`.
On a light world (`shallow`, `desert`, `dusk`, light `colors`, or an `ice` / `beach` / `desert` ground) burned captions get a
dark box behind each line (`"subtitles": { "backing": false }` turns it off, `true` turns it on anywhere), and the check
"Chapter cards are readable" names centred chapter cards whose red line is lost on it: give them `"world": "void"`.
Over an underwater preset, `sea`, `ice`, `forest`, `desert` and `grass` add a sky and turn off the light shafts and
plankton. The engagement check fails "Scenes show a setting" when a ship, tree, animal or person sits in an empty
field, and names the ground to add.

### Weather, light, depth and sound

| world key | what it adds |
|---|---|
| `weather` | `"snow"`, `"rain"`, `"bubbles"`, `"dust"`, or `{ "kind": "snow", "amount": 0.5 }`, drifting in front of everything. On by default: light snow on `ice`, a few bubbles on `seabed`; `false` turns it off |
| `caustics` | rippling light on the water and the floor (default on `seabed` and `shallow`); `false` or a strength (0–1) |
| `front` | big, blurred shapes close to the camera sliding past the actors: `"kelp"`, `"rocks"`, `"trees"`, `"ice"`, or `true` for the ground's own (`front_speed`, px/s) |
| `ambience` | the place's sound under the narration, on by default: waves for `sea` and `beach`, an underwater hum for `seabed` and the underwater presets, wind for `ice` and `desert`, birds for `forest` and `grass`. It tries a real recording first (your library, then free CC0 sounds) and falls back to a built-in loop. Scenes in the same place in a row share one take across the cuts. `false` turns it off; a search (`"ambience": "rain on a tent"`) or a cue object replaces it; `ambience_volume` (default 0.16) |

A ship floating at the waterline (`"stand": "surface"`) gets white water along its hull (`"foam": false` on the actor removes it).

### Maps

For "where is this", use a full-frame map that zooms in instead of a globe, and use it once:

```json
"visual": { "type": "map", "full": true, "zoom_from": "world", "highlight": ["Antarctica"],
  "points": [ { "lon": -100, "lat": -75.2, "label": "Pine Island Glacier" } ], "bounds": [-140, -82, -60, -62] }
```

It starts on the whole world, closes in on `bounds` (or on the highlight and pins), then drops the pins and draws
the route. Polar places use a flat projection so Antarctica keeps its shape. Keys: reel-json.md, "Maps and charts".

## Actors

```json
"actors": [
  { "id": "diver", "svg_file": "art/diver.svg", "m": 1.8, "x": "50%", "y": "34%" },
  { "id": "shark", "image_key": "shark", "image_prompt": "one Greenland shark seen from the side, …", "faces": "left",
    "m": 5, "from": "left", "x": "38%", "y": "70%", "at": "word:something", "dur": 4, "silhouette": 0.8, "far": 0.3 }
]
```

| key | meaning |
|---|---|
| `svg_file` / `svg` / `image` / `image_prompt` | the picture. `image_prompt` uses the `flat` style (flat side-view cut-out, SDXL first, one subject kept); `image_key` reuses it in later scenes |
| `m` | real length in metres. Every actor with `m` is drawn to one scale, so a 1.8 m diver next to a 16 m whale looks as small as it really is. The scale is the world's `scale` (px per metre; set it once at reel level so sizes match across scenes) or, without one, the largest actor fills ~60 % of a 16:9 frame (80 % of 9:16) |
| `w` | width in px instead of `m` |
| `x`, `y` | where it sits (px or "%") |
| `from` | `left` / `right` / `top` / `bottom`: glides in from off-screen at `at`, over `dur` s (default 2.6) |
| `path` | `[{ "at": "word:dives", "x": "50%", "y": "80%", "dur": 2 }, …]`: from each cue it glides to that spot |
| `exit`, `exit_at` | leaves the frame (`"exit": "right"`) from that cue |
| `drift` | px/s it cruises in the way it faces (default 9 when it has no path, so nothing stands dead still; 0 stops it) |
| `move` | `swim` (default: bob, roll, a slight body flex), `hover`, `sway`, `still` |
| `faces` | `left` if the picture faces left. Actors turn to face the way they move; `flip` forces a mirror |
| `silhouette` | true or an opacity (0.8): a black shape, for "something is out there" |
| `far` | 0–1: haze and blur for distance |
| `stand` | `true`: stands on the ground line (its bottom on the ground, `y` ignored); `"surface"`: floats at the sea's waterline, about a third under water. `sink` (0–1) sets how much is below the line |
| `group` | a number (3–40): a pod, a school, a herd from one actor. Copies spread around it, smaller and hazier further back, moving with their own timing. `spread` (px or "%" of the width) sets how far apart |
| `chase` / `approach` / `circle` / `flee` | another actor's `id`, or `{ "who": "seal", "at": "word:hunts", "dur": 1.4 }`: from the cue it follows behind it (`lag`, `gap`), swims up and stops beside it (`gap`), orbits it passing in front and behind (`r`, `period`), or bolts away from it (`speed`). Works with `group` (a pod circling a whale) |
| `z` | layer among actors: 0 by default, higher is in front (`"z": 1` puts a tumour on the heart it sits on, `-1` behind); actors always stay above the backdrop and below the spotlight and labels |
| `glow`, `blur`, `opacity`, `shadow: false`, `until`, `fade`, `sfx` | extras |

Let the animals do things to each other: a pod circling its prey, a shark chasing a seal, a school
bolting from a predator says more than one animal drifting across the frame. Prefer one or two actors per scene, and make them big: the subject should fill at least 5 % of a 16:9 frame
(7 % of 9:16), and the check flags scenes where it doesn't. Big, cut by the frame edge, beats small and centred. When
the story is about many animals (a pod hunting, a school fleeing), use `group` instead of one lonely animal. Re-use the same actor across scenes (same `image_key`, same `m`) so the viewer
follows a character, not a series of pictures.

**Drawing actors in code.** Simple side-view shapes (a diver, a submarine, a boat, a rocket, a person for scale) are
often better as SVG than as AI images: SDXL is weak at exact poses. Flat fills are fine here (the drawing check does not
ask world actors for kit gradients or hatching). Draw it facing right, side view, about 3:1 wide.

### The channel guide

One small character stands in for the viewer in every world video: a diver in ocean worlds, an astronaut in space
(`assets/art/guide-*.svg`). When a scene speaks to the viewer ("you", آپ, आप) and has no stand-in of its own (an actor
called `you`, `diver`, `astronaut`, `viewer` or `guide`), the guide joins it at about 64% / 34%, with a pale rim so it
reads in dark water. Seeing the same small figure in every video, viewers learn the channel. The poster thumbnail's tiny
figure with the red arrow is usually the guide too. Settings `channel.guide` (or reel `"guide"`): `false` turns it off;
`{ "ocean": "art/my-diver.svg", "space": "art/me.png", "land": "…", "m": 1.8, "x": "60%", "y": "30%", "every": "all" }`
changes the drawings, size, spot, or puts it in every scene. A scene's `"guide": false` / `true` overrides.

**Swim strokes:** `"strokes": true` on a swimming actor plays a soft swish on each flex of its body, in step with the
picture (a sound name or `{find, fallback, vol}` for another). `"rim": true` gives any actor the same pale outline.

## Labels and graphics

All take `at` (a time spec: `"word:…"`), and most take `on: "<actor id>"` to ride along with an actor.

| type | keys | use |
|---|---|---|
| `pill` | `text`, `mark`: `check` · `cross` · `?`, `style`: `red` · `light`, `on` | small dark label (bottom-left, or above the actor it is `on`): "ICE: SAFE ✓" |
| `line` | `text`, `style`: `red`, `size`, `color` | the one big line of a scene, underlined by a red marker stroke: "IT NEVER STOPPED GROWING" |
| `facts` | `items` (strings or `{text, at, red}`), `gap`, `red_last` | facts stacking one by one; the last one lands red |
| `checklist` | `items` (`{text, at, mark: "cross"}`) | ticks (or red crosses) drawn in. A tick says "true": anything the line rules out gets `"mark": "cross"` |
| `suspects` | `title`, `items` (`{text, image \| actor \| image_key \| image_prompt, in, out, reveal, answer}`; an `image_prompt` gets the actors' style, `flat` unless `actor_style` says), `gap`, `card_w` | "most people think…" as cards: the usual answers appear one by one, each is crossed out in red at its `out` cue, and a hidden card (`reveal`) shows "?" until its cue, then the real answer (`answer`) with its picture |
| `echo` | `on` (the actor that pings), `to` (the one it finds), `pings` (cues, or `at`), `travel` (0.9 s), `color`, `sfx` / `echo_sfx` (`false` for none) | echolocation: a ring spreads from one actor to the other, which glows, and a fainter dashed echo comes back, each with a ping |
| `lineup` | `subject` (`{text, shape, size}`: size in metres, or left out to read it from the narration: "eighteen metres long", "60 feet"), or `items` (`[{text, shape, size, subject}]`), `title`, `unit` (`m`/`ft`), `gap` | a size line-up: the subject in red next to things viewers know, all to one scale on a ground line, smallest first; with only a subject it adds a person and the nearest references below and above it, measured the same way (long things with long things: car, bus, blue whale, jumbo jet; tall with tall: house, tree, Big Ben, Eiffel Tower, Burj Khalifa). Shapes: person (diver, you), car, bus, whale, shark (megalodon), dino (T. rex), plane, house, tree, tower, box. Render points at scenes that say a size without one |
| `rings` | `on` or `x`,`y`, `r`, `n`, `period`, `dir` (`right`/`left`/`up`/`down` or degrees: arcs instead of circles), `spread`, `color`, `until` | sonar pings, sound, a heartbeat, a signal |
| `reticle` | `on` or `x`,`y`,`w`,`h`, `text`, `color` | red target brackets closing in, with a small label |
| `spotlight` | `on` or `x`,`y`, `r`, `dark` (0–1), `until` | everything goes dark except a circle of light |
| `radar` | `size`, `blips` (`[{x: -1..1, y: -1..1, label, at, red}]`), `speed`, `color` | a sweeping radar screen |
| `ruler` | `m` (same scale as the actors) or `w`, `text` | a scale bar: "16 m" |
| `meter` | `value`, `max`, `unit`, `label`, `marks` (`[{v, label}]`), `color`, `fill_dur` (seconds to count up, default 1.4; it starts 0.3 s after the cue, so cue it at least ~2 s before the cut) | a level that fills and counts: "392 YRS" against a human lifetime |

The old overlays (`stamp`, `arrow`, `counter`, `callout`, `flash`) work on world scenes too; keep them rare.

## Camera

The named moves (`push`, `pan`, …) are gentle on purpose. For more movement, give a scene's `camera` as an object:

| key | what it does |
|---|---|
| `move` | the named move underneath (`push` by default, `none` when `to` is set) |
| `amount` | how strong that move is: `1` normal, `2` twice as far, up to `4`. `"animation": { "camera_amount": 2 }` sets it for every scene |
| `to` | an actor's `id`: the camera zooms in on it and keeps it framed while it walks or swims |
| `zoom` | how close, with `to`: `1.3` (default) a clear close-up, `2` a big one (1–3) |
| `arrive` | the word the move lands on: `"word:teeth"`. It starts `dur` seconds before, arrives as the word is said, then keeps gliding. Works with `push`, `pull`, `pan`, `tilt` and with `to` (instead of `at`). `amount` is 2 unless you set it. Pick a word at least 0.8 s into the scene |
| `at` / `dur` | when the zoom starts (a time or `"word:…"`, default the scene start) and how long it takes (default 1.2 s) |
| `back` | when to zoom out again (a time or `"word:…"`); without it the camera stays close until the cut |

```json
"camera": { "to": "shark", "zoom": 1.6, "arrive": "word:teeth", "back": "word:but" }
"camera": { "move": "push", "arrive": "word:million" }
```

The camera never shows past the edge of the scene: an actor near a corner is framed as close to the centre as that
allows.

**The camera never stops.** A slow glide runs under every move, so no scene starts or ends on a frozen picture (only
`"camera": "none"` and `"hold": true` stand still, on purpose). On top of that glide, **one clear move per scene, landing on
the word that matters** (the number, the reveal, the detail: "its **teeth**"): give about one scene in three an `arrive`.
More than one big move in a scene stops meaning anything. Change direction between neighbours: push, then pull or pan.

## Pacing in this look

A world scene does not need a cut to change: each label, list item, ring or actor move counts as a new visual in the
pacing check. Aim for something new every 2–3 s: open on the picture, then let the narration call the changes with
`"at": "word:…"`. Long lines are fine as one scene if 3–4 things happen inside them. Hard cuts between scenes (the
default here) keep the energy; the world carrying on across the cut keeps it calm.

## The story shape that goes with it

The look only works with a script that thinks in pictures. The pattern of the strongest long explainers:

1. **Put the viewer in the scene** (second person, present tense): where they are, what they can see. 5–8 s, with the
   picture doing the work.
2. **State the rule, then break it.** "Nothing down here is fast." Then something arrives that should not be there.
   The broken rule is the hook; the rest of the video explains it.
3. **What most people think**: name the usual answer, grant what is true in it, then "but". Viewers trust a narrator
   who concedes a point.
4. **An escalating triple**: three facts, each bigger than the last, the third one the shock. Show them as a `facts`
   stack with the last one red.
5. **One-word beats**: ask the obvious question, answer in one word on its own line ("Cold." "Slow."), then explain.
6. **Human-scale comparisons** for every number: a bus, an elephant, your hand, a swimming pool, a walking pace. Draw
   them (`ruler`, `meter`, actors at true scale).
7. **One small joke per minute** from everyday life (a late bus, a parking ticket). It resets attention.
8. **End where you started**: back to the opening picture, now understood, with one new unsettling line.

Each beat gets one picture idea: who is on screen, where they move, which one label lands, and on which word.

## Thumbnail

The cover of a world video uses the same world: `"cover": { "scene": "s2", "text": ["OLDER THAN", "YOUR COUNTRY"],
"overlays": [ { "type": "arrow", "x1": 1180, "y1": 420, "x2": 960, "y2": 640 } ] }`. Actors hold still where they end
up in that scene; the headline is a white line over a red line with no box; extra overlays (an arrow to the tiny
diver, a red ring) are added on top. Two to four words, the subject large, something small for scale.

For the look the big animal channels use, add `"style": "poster"`: `"cover": { "scene": "s2", "style": "poster",
"text": ["IT HEARS", "YOU.."] }`. The world goes near-black; the biggest actor is drawn huge, facing the words, cut off
by the right edge; the smallest is tiny with a red arrow to it (the scale is the story). Words: two to four, a threat or
a question aimed at the viewer ("IT HEARS YOU..", "ORCA KILLER", "DON'T MOVE."), the second line red. Add
`"variants"` with other words or another subject to get `thumbnail-2.jpg` and `thumbnail-3.jpg` for YouTube's Test & Compare.

**Camera target.** `"to"` takes an actor's id, not a position like `[0.5, 0.52]`. To aim at a spot, zoom to the actor nearest it.
