# Ink stories: illustrated story videos with a moving 3D camera

The "ink" style turns a true story into a video that looks like a hand-drawn animated film: bold ink outlines, flat
comic colour, painted sets in warm orange light against deep blue shadow, and a camera that never stops moving, with a new
shot about every 1.3 seconds, cut on the spoken words. Every picture becomes a small 3D set: the character is cut out and
stands at their own depth, the set behind them is painted back in and pushed back along a depth map, and a camera
dollies, orbits and cranes through it. It reads as animation, not a slideshow with a zoom.

Adapted from **inkcast** (MIT, github.com/rkstory1/inkcast): its layer splitter, 3D shot, camera moves, grade and its
lessons. Here it runs inside cliffhanger: pictures from local SDXL on the NVIDIA GPU (or the other providers), layers
split on the GPU, the shots filmed by three.js, then the normal pipeline: voice, subtitles, music, mix, captions.

## How a scene is written

An ink scene is a normal scene with `"ink"` instead of a `visual`: a list of shots, each a picture and a camera move,
cut on a spoken word. It is a full-frame scene (theme `photo`, no headline or chrome).

```json
{ "id": "s2", "vo": "Frank Butler laughs. Then she hits twenty-five targets in a row. He misses one.",
  "ink": [
    { "image_key": "butler", "move": "face" },
    { "image_key": "aim", "image_prompt": "extreme close-up of a girl's eye aiming down a rifle barrel, sunset", "move": "facein", "at": "word:then" },
    { "image_key": "shatter", "image_prompt": "glass ball targets shattering in mid air, puff of gun smoke", "move": "pushfast",
      "at": "word:twenty-five", "nochar": true, "shake": [[0.15, 1.4]], "flash": [0.12] },
    { "image_key": "butler", "move": "hold", "at": "word:misses", "grade": { "sat": 0.75 } } ] }
```

- **Picture:** `image_prompt` (made by `imagegen.mjs` in the `ink` style, `ink-wide` on 16:9) or `image` (a file of
  your own: a ChatGPT or Gemini drawing, a scan). `image_key` reuses one picture in several shots: a wide first, its
  face later. That is how 10 pictures make 16 shots.
- **Cut:** `at` is when the shot starts (`word:x`, `word:x#2`, `word:x-0.1`, seconds, `40%`). The first shot starts the
  scene. A shot runs until the next one; the last runs to the end of the scene. No `at`: shots share the scene evenly.
- **Move:** one of the moves below. No `move`: picked for you, never the same twice in a row.
- Reel-wide: `"subtitles": { "burn": true, "style": "ink", "max_words": 3, "y": 1400 }` gives the golden yellow
  sentence-case captions of the style. `"ink_style"` picks a different picture style for every ink shot,
  `"ink_grade"` changes the colour finish (also per scene).

## The moves

| move | use it for |
|---|---|
| `push` | the default: a slow push-in, tension building |
| `pushfast` | hit words (shoot, falls, wins): with `shake` and `flash` |
| `pull` | opening a new place, an ending, loneliness |
| `reveal` | from the face out to the whole set |
| `orbitL` / `orbitR` | two people, a standoff, a decision (3.5 degrees: past 5, faces stretch like rubber) |
| `rise` / `drop` | crane up for hope or scale, down for defeat |
| `truckL` / `truckR` | a sideways slide: travel, montage, time passing |
| `face` | close on the face (found by the face model; aim it with `"aim_at": [x, y]` when it is not found) |
| `facein` | a slow zoom from the frame into the face: a realisation, a vow |
| `low` | a heroic push with a slight tilt |
| `tilt` | a dutch drift: unease, fear |
| `hold` | almost still: a sad beat after a hit |

Extras on a shot: `"shake": [[t, strength]]` (t in shot seconds; 0.6 a bump, 1.6 a gunshot), `"flash": [t]` (a white-hot
frame), `"from"` / `"to"` (change one end of the move: `{"to": {"zoom": 2.1}}`), `"aim_at": [x, y]` (fractions of the
picture), `"who": 1` (the second face), `"grade": {"sat": 0.8}`, `"tint": "#ff8a3c", "tintAmt": 0.2` (fire light),
`"nochar": true` (no character to cut out: a landscape, a prop, a crowd), `"depth": 0.5` (a flatter set), `"castDepth": 0.3`
(a slightly rounded cut-out), `"drift": 2` (nervous hand-held), `"sway"`, `"breath"`, `"bob": [[t, height]]`, `"ease"`.
Camera values: `z` dolly, `x` truck, `y` crane, `yaw` / `pitch` orbit (degrees), `roll`, `zoom`, `px` / `py` lens pan, `aim` 0..1.

## The rhythm (what holds viewers in this style)

- A new shot every 1 to 2.5 s, on a spoken word, about 1.3 s on average. About one picture per 2 s of voice.
- Never the same move twice in a row; a wide (`pull`, `rise`) to open each new place; `pushfast` + shake on every hit
  word; `face` or `facein` on emotion words. Hits: cut a moment before the word (`word:shoot-0.1`).
- **The story:** one real person, a shocking first moment in the first 6 s (place and year, then the act), a long
  build that cuts fast (training, saving, waiting), a public test, the reveal of who they became, and a twist the
  viewer can check today ("A free ticket is still called an Annie Oakley"). The last line calls back to the first
  picture. When the record is thin, one honest line says so.
- Sentences of 3 to 12 words, one idea each, numbers as spoken. Violence implied (the flash, the fallen hat), never shown.

## The pictures

- One look for the whole video. `ink` adds the look to every prompt; describe only the shot: `<shot size> of <who>
  <doing what>, <where>, <light>`. Mix sizes like a film: wide, medium, close-up, extreme close-up (eyes, hands).
- Keep people the same by describing them the same way every time (age, hair, the same 3 or 4 clothes), and fix
  `image_seed` once a picture is right. With a provider that follows a reference (Cloudflare FLUX.2, Gemini),
  `characters` + `image_ref` keep a face (see reel-json.md). What works: describe each person once in `characters`
  (a real person: their real look, `"Annie Oakley: small, slim, fair skin, long wavy light-brown hair worn loose"`), put
  `"character"` on every shot of them and describe only the pose and place in the prompt. The first shot (local SDXL)
  becomes the reference; Cloudflare FLUX.2 draws every later shot from it, so the face, hair and clothes carry over.
  Get the first shot right (period clothes, one rifle, no modern details) before the rest: they copy it. A dropped
  connection is retried twice before falling back to SDXL, which cannot follow the reference (it warns when it does).
- One clear subject with room around it (the camera crops in), light from one side, no text in the picture.
- Local SDXL is tried first for ink pictures: it draws true 9:16 (16:9) frames and the closer ink look. FLUX schnell
  returns squares, which a tall video crops by almost half.
- Real living people, brands and team mascots are not drawn as themselves: describe a generic look.

## Models (free, on the GPU)

`node scripts/ink-models.mjs` lists them; `--install` downloads the missing ones (about 480 MB, once, into ~/models;
a download, so ask the user first). Without them the scene still renders, flatter: no cut-out in front of the set, a
guessed depth, a soft fill, close-ups aimed at a guess. The render says which are missing.

| model | does |
|---|---|
| isnet-anime | cuts a drawn character out (BiRefNet, optional, for small figures against a bright sky) |
| Depth Anything V2 small | how far away every pixel is |
| LaMa | paints the set back in behind the character |
| YuNet | finds faces for `face` / `facein` (drawn faces: many, not all) |

Each picture is split once (`art/ink/layers/<hash>/`, about 5 s on the GPU) and each scene filmed once
(`art/ink/<scene>-<hash>.mp4`); edits re-film only the scenes that changed.

## Limits learned the hard way

- Dolly (`z`) under about 1.5 and orbits under 5 degrees, or edges smear and faces stretch. Add `zoom` for punch.
- Long slow moves on a character show the painted-in hole behind them: keep those shots under 2.5 s, or use `face`.
- An object against open sky (a bird, a thrown thing): big moves stretch it into a streak. `"depth": 0.4` or `hold`.
- A person lying along the floor, a crowd, a close prop: `"nochar": true` (the cut-out ghosts otherwise).
- Check a contact sheet (`render.mjs --stills`) before the full render: a face cut by the edge, a caption over a face,
  two shots in a row that look the same.

**Two people in one picture.** `orbitL`, `orbitR` and `reveal` stretch the face at the side like rubber. Use `push` or `hold` with
`"nochar": true` and `"depth": 0.5`. The render warns when it finds two faces and one of those moves, and never picks them by itself.
