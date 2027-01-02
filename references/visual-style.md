# Visual style — the "case file" look

## What makes it work

- **Two backgrounds only.** `paper`: warm off-white notebook (faint ruled lines, centre fold,
  binder holes, grain, vignette). `dark`: charcoal film with a sprocket strip. Paper explains; dark
  is for tension, horror, reveals and the end card. Alternate them to create rhythm (≈ 60/40).
- **Meta row** like a lab report: section label left, `FIG. N` right, brand tag in red. It makes a
  reel feel like evidence, not entertainment.
- **Headline** top-left, condensed heavy caps (Anton). Line 1 ink, line 2 red punch word.
- **One hero object per scene**, centred, floating with a soft ground shadow. Never more than
  3 things competing (hero + one chip/stamp + headline).
- **Red is a signal, not decoration**: punch words, blood, danger, stamps, the pencil. Everything
  else is ink, cream, skin tones, x-ray blue.
- **Props that feel handled**: tape labels, rubber stamps, a red pencil that strikes and ticks,
  index cards, terminal input boxes, rulers, magnifier callouts, newspaper clips.
- **Motion**: something moves in the first 0.3 s of every scene; the payoff lands on a spoken
  word; objects breathe (float) instead of sitting still; impacts get a stamp + thud + shake.
- **Cuts every 2–4 s**. Hard cuts; continuity comes from the shared background and recurring objects
  (same brain/arm/mosquito across scenes, same notepad being edited).

## Drawing objects (SVG, no API needed)

**1. Check the library first.** `assets/art/` has ready, shaded pieces. Use them with
`"svg_file": "@lib/<name>.svg"`: arm (reaching), arm-goosebumps (the same arm with goosebumps and
raised hairs), brain, cat, cat-puffed (scared: arched back, fur on end), dna, eye, glass (of water),
heart, magnifier, mouse, neuron, skull, syringe, virus. Reuse beats redraw. When you draw something
new and good, save it to the library too.
The arm is long and thin (the forearm is about 100 units tall in a 900-wide drawing): for a close-up,
crop it with `"view": "130 84 765 150"` (forearm and hand) and a large `w`.

**2. Draw in layers.** This is what separates an "engraving" from clip art (see `assets/art/brain.svg`):

1. **Silhouette** as one path, then put it in a `<clipPath>`, so everything below stays inside it.
2. **Base volume**: fill a rect with a kit gradient (`url(#kit-flesh)`, `kit-skin`, `kit-bone`,
   `kit-organ`, `kit-metal`, `kit-glass`, `kit-water`, `kit-wood`, `kit-leaf`, `kit-cloth`, `kit-blood`).
3. **Shadow side**: a large ellipse offset to the lower right, filled with `url(#kit-hatch)`; add
   a second with `url(#kit-hatch-r)` for cross-hatching in the deepest shadow.
4. **Highlight**: a soft white ellipse (opacity .3–.4) upper left. Light always comes from the upper left.
5. **Detail strokes**: folds, veins, seams and creases in a darker tint of the base colour, with
   `class="draw"` so they draw themselves on.
6. **Ink outline last**: the silhouette path again, `fill="none" stroke="#2b2420"` at 5–6 px,
   `filter="url(#kit-rough)"` for a subtle hand-drawn wobble. Inner lines go thinner (2–4 px).
7. Glows: `url(#kit-glow-red|blue|warm)` on a circle behind the object.

**Art kit** (always available in reels, no `<defs>` needed): patterns `kit-hatch`, `kit-hatch-r`,
`kit-hatch-fine`, `kit-hatch-dense`, `kit-cross`, `kit-stipple`, `kit-hatch-light` (for dark
scenes), `kit-hatch-red`; the gradients listed above; filters `kit-rough`, `kit-shadow`, `kit-glow`.

**3. Review before using.** Always render new art on its own first:

```bash
node scripts/art-preview.mjs <project>/art --dark --sketch
```

Read the sheet. Check that the silhouette reads at thumbnail size, that there's a clear light side
and shadow side, that nothing breaks the outline, and that the drawing works on dark too (else
use `kit-hatch-light` or light strokes). Fix and re-run until it's clean. Only then put it in scenes.

**Rules**: `viewBox` cropped tight to the object; no text inside art; red only for blood, danger or
emphasis; dark-theme art needs light outlines; complex objects are built from simple primitives
(ellipses + béziers); silhouettes are fine for people and animals, while anatomy reads best as cutaways.
For geometric or repeating art (helixes, spikes, grids, cell clusters), write a small script that
generates the SVG instead of hand-placing coordinates.

**Organic shapes: `scripts/artkit.py`.** Hand-placed béziers give lumpy animals. Write a small
Python script in the project (`art/make_art.py`) that imports the kit helpers:

```python
import sys; sys.path.insert(0, r"<skill>/scripts")
from artkit import *
body = [(150, 250), (300, 200), (450, 230), (500, 320), (300, 370), (160, 330)]   # a few points
d = furry_path(body, amp=14, seed=4, skip=lambda x, y: y > 330)                 # fur, smooth belly
save("art/critter.svg", shaded("body", d, "#7D8798",
     shade=[(380, 360, 200, 80, "kit-hatch"), (420, 380, 120, 50, "kit-hatch-r")],
     highlight=(280, 230, 110, 22)), fit_viewbox(body, pad=40))
```

`smooth_path(pts)` draws a smooth closed outline through a few points (Catmull-Rom). `furry_path`
adds fur tufts along the outside, and `skip(x, y)` keeps the belly or face smooth. `tube(centre, w0, w1)`
gives tapered legs, arms and tails, and `furry_path(tube(...))` gives a bottle-brush tail. `shaded()` does
the whole layer stack (clip, base, hatched shadow, highlight, details, outline). Furry outlines get
a thinner ink line (3.6) without `kit-rough`, or they turn into a heavy black smudge.
`python scripts/artkit.py --demo out.svg` draws a sample that uses all of them. Leave room for fur,
whiskers and strokes in the viewBox (`fit_viewbox(..., pad=)`): art-preview warns when ink runs past it.

**See-through cut-aways** (x-ray heads, skin at opacity .5 over the bones): they read on paper and turn a murky grey
on the dark theme, which the contrast check can't see because the outline stays sharp. Put those scenes on paper.

**Entrances for art**: `"enter": "sketch"` draws the whole illustration in by hand (outline, then
colour), which works great for the first appearance of a key object. `spring`/`swing` suit small props,
`slideL`/`slideR` suit reaching arms and incoming objects, and `zoom` suits reveals.

## AI illustrations (Cloudflare free; local SDXL on the GPU; Gemini paid)

When an image provider is set up (settings page → **Images**), the best-looking option for hero
objects is a generated illustration. Ask for it in `reel.json`, and keep an SVG as the fallback:

```json
{ "type": "art", "image_prompt": "human heart, anatomical, front view", "svg_file": "@lib/heart.svg", "w": 780 }
{ "theme": "photo", "bg_prompt": "a mosquito on a bedroom wall at night, lamp glow" }
```

Then generate (once; the images are saved in `<project>/art/gen/`) and review:

```bash
node scripts/imagegen.mjs <project>
node scripts/art-preview.mjs <project>/art/gen
```

- **Styles** (`image_style`, or default from settings): `engraving` (default on paper),
  `engraving-dark` (automatic on dark scenes), `diagram`, `photo`, `photo-dark`, `xray` (dark),
  `cinematic` (photo-scene backgrounds), `ink` / `ink-wide` (full-frame hand-drawn comic frames for ink story
  scenes; local SDXL first, see ink-stories.md), `flat` (flat vector side-view cut-outs for world-look actors; local
  SDXL first; only the main subject is kept when the generator draws two or three copies, and a grey or beige floor
  disc or ground line under it is removed, with the backdrop it trapped between the legs). A white or pale subject
  ("white shalwar", "polar bear", "cotton") is drawn on a teal backdrop instead of white, because white without
  an outline would be cut away with a white backdrop. `flat` on local SDXL is good at animals, people, objects and organs; it fails at
  **microscopic subjects** (a heart muscle cell, a dividing cell, a virus, bacteria come out as hearts, streaks or
  blobs). Draw cells and molecules as SVG (`svg_file`, simple shapes are enough at world-look sizes) or use
  `"image_provider": "cloudflare"` (FLUX follows those prompts better). `imagegen.mjs <project> --provider sdxl` overrides that for one run, e.g. when
  Cloudflare's daily quota is used up (SDXL can't follow a character reference). The style adds the look and background to your prompt, so
  `image_prompt` should only describe **the subject**: what it is, its view or pose, and a key detail.
- **Backgrounds vanish automatically**: light styles get their background cut out to a transparent
  PNG (and blend with `multiply`), and dark styles sit on pure black (and blend with `screen`).
- **Consistency across scenes**: generate the object once, then for its variants set
  `"image_ref": "art/gen/<that file>.png"` with the change in the prompt ("same heart, now with
  the left ventricle glowing red"). Refs go to Cloudflare FLUX.2 [klein] (free), or Gemini if that fails.
- **Same person across scenes**: define them once in `reel.characters` with a `look` and tag each object
  with `"character"` (see reel-json.md → Characters). The first image becomes the reference for the rest.
  Keep the `look` specific and visual (hair colour and shape, glasses, one clothing colour + pattern):
  those survive best. Review the set side by side and re-roll (`image_seed`) the odd one out.
- **Hand-drawn fallback is automatic** — a reel never breaks over images. Chain: generated image →
  the object's `svg_file` → a library drawing matched by keyword in the prompt (heart, brain, neuron,
  eye, skull, dna, virus, syringe, glass/water, magnifier, arm/hand) → nothing (warned). This covers no
  key, provider down, quota used up, AI turned off, a deleted file, and a corrupt file that fails to load.
  Still give every hero object an explicit `svg_file` when no library match fits.
- **Re-roll** a bad result: change `image_seed` (any number) and run `imagegen.mjs` again; `--force`
  regenerates everything. A **scene** (a cloud deck, the deep ocean, a skyline, the surface of Venus) fills the frame
  instead of being cut out: prompts that start with a scene word get that automatically, and `"cutout": false` forces it
  (so they no longer re-roll with "background not removed at the edges"). When reviewing, look for **stray text** (FLUX sometimes adds fake captions or dates
  despite the prompt), extra limbs, and cropped subjects, and re-roll those.
- Every image is saved as an original (`*.orig.*`) plus the PNG the reel uses: background cut out and
  **trimmed to the subject**, so `w` sets the subject's real size. `imagegen.mjs <project> --reprocess`
  redoes the cut-out and trim from the originals without new API calls.
- **Providers**: Cloudflare FLUX schnell (about 170 free images a day, fast, the default) and Google Gemini
  "Nano Banana" (**needs billing**: image models have no free quota as of late 2026; better at following
  detailed instructions and edits). Reference images (`image_ref`, `character`) use Cloudflare
  FLUX.2 [klein] (`images.cloudflare_ref_model`), which is on the free tier too.
  If one fails, the next is tried, and if all fail the `svg_file` fallback is used.
- **Local SDXL (NVIDIA GPU only)**: with Stable Diffusion XL installed (a diffusers folder, default
  `~/models/sdxl/base-1.0`) and a Python with CUDA PyTorch + diffusers (default `~/tools/gpu/.venv`), images are
  made on the computer: no key, no daily limit, nothing uploaded. "auto" order is Cloudflare FLUX → SDXL → Gemini,
  so SDXL takes over when Cloudflare isn't set up, hits its daily limit or fails; `"provider": "sdxl"` uses only
  the local GPU. It never runs on the CPU: if PyTorch can't see CUDA it stops and the next provider is used. The
  model loads once per run (~10 s), then ~25 s per 1024 px image on an 8 GB card (under 10 GB, idle weights wait in
  system memory between steps while all computation stays on the GPU, which is ~2.5× faster than overfilling the
  card; `images.sdxl_memory: "gpu"` keeps everything on the card). SDXL reads only the first ~77 words of a prompt,
  so "no text, no border" goes into a negative prompt automatically. It's weaker than FLUX at hands and anatomy and
  can't follow a reference image, so character scenes keep using FLUX.2 or Gemini (SDXL is their last resort, with
  a warning). `imagegen.mjs --check` shows whether it's ready.
- `"enter": "sketch"` needs SVG strokes, so generated images use `blur` (a "develop" effect) instead.
- **Don't** put text in images, ask for a whole scene in one image, or show real people's faces.
  One object per image, composed in the reel with overlays.

**Screenshots, receipts, tweets, chat logs** (viral-news reels): the `newsprint` look with each screenshot as
`"image"` + `"finish": "print"` reads as taped news clippings (paper border, tape, and a flutter by default); give
them `slam` / `drop` entrances. Blur names and faces of private people before using a screenshot.

Supplied images work the same way: `"image": "art/my-photo.png"` with `"blend": "multiply"` (white
background) or `"screen"` (black background).

## 3D clips and close-ups (three.js)

SVG is best for characters, objects and diagrams. Use 3D for **surfaces, depth, glow and macro views**:
skin texture, goosebumps rising, cells drifting in blood, a signal racing down a nerve, light flooding an eye.
These look flat or fake when drawn by hand.

**A moving clip** is just art with `"three"`. render.mjs renders it once, at the scene's length, on the NVIDIA
GPU, caches it in `<project>/art/three/` and plays it as the scene's clip. Its `svg_file` is the fallback when
three.js is missing or the page fails, so a reel never breaks over it:

```json
{ "type": "art", "three": "@three/nerve", "set": { "pulses": 2 }, "svg_file": "@lib/neuron.svg", "w": 900 }
```

`set` passes the template's options, `dur` overrides the length, `bg` the background (default: the scene's page
colour), `clip_w`/`clip_h` the size (1080). Clips get a soft feathered edge (`"feather": false` keeps the square).
A page of your own works too: `"three": "art/three/eye.html"`.

**A still** (as the art `image`, with an `svg_file` fallback):

```bash
node scripts/three-render.mjs @three/skin <project>/art/skin-raised.png --bg F1EBDF
node scripts/three-render.mjs @three/cells <project>/art/cells.png --set n=18
node scripts/three-render.mjs @three/nerve <project>/art/nerve.mp4 --video 4      # a clip by hand
```

- **Templates** (`assets/three/`, each lists its options at the top): `skin` (goosebump skin; in a clip the
  bumps rise and the hairs stand up; `raised=0`, `rise=0.4,1.6`), `cells` (red blood cells drifting and
  turning; `n=`, `color=`, `flow=`), `nerve` (a glowing pulse racing down a nerve, a flash where it lands;
  `pulses=`, `color=`, `speed=`), `throat` (a side cut-away of head and throat: air paths blue, food amber;
  `shot=1`–`7`: breathing push-in, the crossroads, soft palate seals the nose, voice box lifts, epiglottis trapdoor,
  peristalsis, the larynx dropping from baby to adult; dark backgrounds). For something new, copy the closest one.
- **The page contract**: an importmap `{"three": "__THREE__", "three/addons/": "__THREE_ADDONS__"}` (filled in by
  three-render.mjs); `w`, `h`, `bg` (and `t` for a still) from the query string; `WebGLRenderer({ preserveDrawingBuffer:
  true, powerPreference: 'high-performance' })`; `window.renderAt(t)` draws the frame at `t` seconds; `window.sceneReady
  = true` when loaded. `?clip=1` is set in a clip, for pages that animate only then.
- **Deterministic**: `renderAt(t)` uses nothing but `t` (no clocks, `Math.random` seeded or replaced), so a re-render
  gives the same frames and the cache stays valid.
- **Realistic light**: `"set": { "light": "studio" }` on `@three/cells` and `@three/skin` gives soft shadows, darker contact
  edges and reflections instead of the ink outline (about 3× the time, so for the shots that matter). It suits glossy and
  photo-like reels; on drawn paper looks the ink outline fits better. In a page of your own: add `"studio": "__STUDIO__"`
  to the importmap, `import { studio } from 'studio'`, then `const draw = studio({ renderer, scene, camera, W, H, bg:
  q.get('bg'), floor: 0 })` and call `draw()` where you called `renderer.render(scene, camera)`. Use MeshStandardMaterial
  or MeshPhysicalMaterial, mark a big floor or wall `userData.ground = true`, and give curved shapes enough segments
  (edges show more in good light). Options are at the top of `assets/three/studio.js`. Glow (bloom) pages keep their own light.
- **Real places** (built with the same kit as the rainy night; fill the frame with `bg_three`). Ready ones, each with its shots:
  - `@three/kitchen`: `wide`, `stove` (a pot boiling; `boil=0` stops it), `counter`, `window`. Food, cooking, water, morning topics.
  - `@three/clinic`: `wide`, `desk`, `bp` (the needle falls and settles: `bp=120`), `bed`. `sign=` is the head of the prescription.
  - `@three/day-street`: a bazaar in the sun. `wide`, `fruit`, `shop`, `road`; boards with `sign=دودھ دہی` and `sign2=`.
  - `@three/chai-night`: below.
  All are Pakistani places with Urdu boards, and nobody is in them: use AI pictures for people. To change one, copy the page into
  the project's `art/three/`. Ready objects are in `assets/three/props.js` (stove, pots, jars, fruit, bed, blood-pressure dial,
  stethoscope, scale, clock, curtain, window, tree, awning, shop board, motorbike…). New rooms: `night({ time: 'room' })`, place
  everything, one `n.sun()` through the window, then `n.ambient(x, y, z)` last. Outdoors by day: `time: 'day'`. A clip of 4 s at full
  size takes 9–16 s on an RTX 2000 laptop.
- **Rainy night** (`assets/three/night.js`; worked example `@three/chai-night`, shots `wide`, `kettle`, `road`, `bike`, `window`): a
  film look for night streets. Worn materials (`asphalt`, `timber`, `rust`, `steel`, `brass`, `plaster`, `brick`, `rubber`,
  `cloth`), a wet road that mirrors the lights, rain with splashes and roof drips, lit steam, hanging bulbs, a lit sign in any
  script (`sign=چائے`), haze and light rays, glow, 35 mm lens, teal shadows with amber lamps. Everything is made in code: no
  downloads. Fill the frame with `"bg_three": { "three": "@three/chai-night", "set": { "shot": "kettle" } }`. For another
  place, copy `chai-night.html` into the project's `art/three/` and change the objects.
  - **Wet things:** whatever rain can reach gets darker and shinier by itself, with standing and running drops on metal, paint and
    rubber (`wetness`, 0–1). Under a `n.roof()` it stays dry. The drops show in close-ups; they belong to places, so don't put them
    on something that moves. `n.mist({ amount: .5, height: .45 })` is fog lying low over the road (`mist=` on the stall; above 1 it
    hides the wheels). `n.rainyWindow()` or `shot=window` looks out through a wet window: a strong first shot, and text stays
    readable over it. `n.pane(w, h)` is glass that mirrors the scene live; each one draws the scene again, so one or two.
  - **When:** a real place at night, a hook, a mood shot. Not for diagrams or paper looks.
  - **Time:** a full-size clip takes about 10–20 s on an RTX 2000 laptop (the first one after an update 10 s more, while the graphics
    card prepares its programs: they are kept in `sfx-cache/three/`). So a minute of night shots is about 4 minutes. The single effects cost almost nothing: never drop one to save
    time. Shorter clips, `samples` and `clip_w`/`clip_h` are what count. `max_minutes` is the limit.
  - **Keep it readable:** the lamps do the lighting, so put the subject under one; keep the headline over the dark part (wall, sky).
    Three to five lamps with light are enough, the rest can be `light: false`.
  - **Look first:** draw one still of every shot (`--set shot=kettle,t=2`) before the reel.
- **Close-ups at full size first**: before the long render, look at one still of every face or close-up at the final
  size. A shape that looks fine at 640×360 can have broken eyes, lips or edges in Full HD. Put the detail where the camera
  goes (a finer head on a coarse body), not everywhere.
- **White specks at night**: a hard moon or lamp on shiny hair, skin or fur sparkles. Use MeshPhysicalMaterial with
  `specularIntensity` around 0.2 for those shots, or a higher `roughness`.
- **GPU**: three-render.mjs starts Chrome with `--force_high_performance_gpu` and prints which GPU drew the frames
  (a laptop otherwise falls back to the integrated GPU, about twice as slow); it warns when that isn't the NVIDIA one.
  Clips encode with NVENC (x264 if NVENC isn't available).
- **Match the drawings**: light from the upper left, `MeshStandardMaterial` (toon shading makes banding artifacts
  on rounded bumps) and an ink outline (an inverted hull: a slightly larger copy with `side: BackSide` in `#2b2420`).
- **Glow** (`UnrealBloomPass` from `three/addons`): dark scenes only, since on paper it washes out. Use threshold 1.0
  and HDR colours (`new Color(2.6, 2, 0.9)`) on what should glow, so lit surfaces don't bloom; keep a bright source
  (the sun) out of frame, or its glow covers the subject.
- **Dark scenes and stills**: dark details (hairs, pores) vanish on a transparent PNG over the dark page. Render on
  the paper colour (`--bg F1EBDF`) and use `"feather": true`, which looks like a magnifier view.
- **three.js is not installed with the skill.** The script finds it in `scripts/node_modules`, the global npm folder
  or `~/node_modules`. If it's missing, installing it (`cd scripts && npm install three`) is a download, so ask the
  user first; until then reels use the `svg_file` fallback.

## Colour tokens

`--paper #ECE8DF` · `--ink #1B1A18` · `--accent #C8302A` (brand.accent) · `--dark #1C1B19` ·
`--dark-ink #EFEAE0` · highlighter `#F4D33A`. Change the accent per brand; keep everything else.

## Collage look (paper cut-out explainer)

An alternative to the notebook style: black-and-white halftone cut-outs with a thin paper edge, slapped on a
torn yellow paint block, animated on twos so it feels hand-made. Turn it on with `"animation": { "look": "collage" }`.

- **Pictures:** `image_style: "archival"` makes 1950s-style black-and-white documentary photos on a plain grey
  backdrop. Their background is removed by a flood fill from the image edge, so white shirts and pale faces stay
  solid. Keep the whole subject in frame with space around it; waist-up people work best.
- **Insides:** engravings (`image_style: "engraving"`) on `"backing": "disc"` read as the "how it works" plate.
- **One accent:** the paint yellow (`--paint`) plus the brand accent for the headline. No extra colours.
- **Payoff:** one `ransom` overlay on the answer word, timed to the spoken word.
- **Point precisely:** run `node scripts/grid.mjs <image>` and read coordinates off the grid; a circle or lens
  that misses its target looks broken.
- Don't mix: in a collage reel, use the collage finish on every scene's art.

## AI image prompting lessons

- Cut-out styles automatically ask for "the whole subject, complete and uncropped, centred with empty space all
  around it"; still describe the full object (the whole planet, the whole device), because half-shown subjects
  come back cropped and can't be cut out cleanly.
- Dark-background styles automatically ask for front light. A subject in deep shadow (Saturn's night side) is
  keyed out with the black background, leaving only the bright parts; prompt "brightly sunlit" when in doubt.
- Labelled objects (vials, record labels, control panels, signs) come back with invented fake text. Draw those as
  SVG, or ask for the object without its label and add the real label as an overlay.
- `editorial-photo` is a realistic full-bleed style that leaves calm, darker space in the lower third for text
  (photo-scene backgrounds with `bg_prompt`, covers).
- Everyday people and places in prompts look **Pakistani** unless the story is set somewhere else (a real
  place, a historical event): Pakistani faces, men in shalwar kameez (or jeans and shirt), women in shalwar kameez
  with a dupatta, Pakistani homes (iron window grills, ceiling fan, desert cooler, charpai, steel glasses) and
  streets (qingqi rickshaw, truck-art colours, shuttered shops). Say "Pakistani" in the prompt, and avoid what
  reads as Indian instead (bindi, sari, yellow-green auto-rickshaw).

## Real photos and found footage

- Prefer real photos for real things (spacecraft, artefacts, places, historical people, archive scenes);
  keep AI or drawn art for insides, diagrams and things no camera saw.
- `photo_query` uses free licences only: CC0, public domain, CC BY (credit written automatically). NC/ND are
  never used; CC BY-SA only with `--licence sa`, because share-alike can bind the whole video.
- Plain backgrounds cut out cleanly (paper cut-outs); busy scenes become taped photo prints or torn paper.
  Ask for "isolated on plain background" style words ("museum object", "studio") when you want a cut-out.
- Not free even if a site shows them: logos, film/cartoon/game characters, and identifiable living private
  people. For historical figures, use genuine public-domain photos (NASA, Library of Congress, Wikimedia).
- Motion from clips: `video` (NASA has public-domain footage; Veo/Flow clips via `inbox.mjs pack`). Clips are
  muted; keep them 3–8 s and calm; one clip per scene at most.
