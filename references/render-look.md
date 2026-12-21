# The 3D explainer look (`"look": "render"`)

Short health and science explainers (90–130 s, 9:16) told over glossy photoreal 3D pictures: everyday places
(a kitchen, a clinic, a street stall) for the story, and close-ups inside the body (cells, DNA, vessels, germs) for
the science. A 3D camera moves through every picture; a two-line headline glows at the top left; numbers get
their own lit stage (icon grids, a dial, a newspaper claim struck out). It is built for everyday myths and
"what really happens when…" questions in Hindi, Urdu and English.

## Turn it on

```json
{ "title": "Why do we hiccup", "look": "render",
  "voice": { "provider": "edge", "edge": { "voice": "hi-IN-MadhurNeural", "rate": "+8%" } },
  "scenes": [ … ] }
```

`"look": "render"` does three things: every scene with a headline gets the glow headline, ink-shot pictures default
to the `render` style (photoreal 3D), and a scene with no shots, visual or world becomes a lit gold stage for a stat.

## Scenes

**Story scenes** are ink-story scenes (references/ink-stories.md: shots, cuts on words, camera moves), with
`image_style` per shot: `render` for places, people and objects, `macro` for inside the body.

```json
{ "id": "s3", "vo": "देखो, हमारे फेफड़ों के ठीक नीचे एक बड़ी सी मसल होती है, डायफ्राम।",
  "headline": ["UNDER THE LUNGS", "THE DIAPHRAGM"],
  "ink": [ { "image_key": "diaphragm", "image_style": "macro", "move": "rise", "nochar": true,
             "image_prompt": "pink human lungs resting on a dome-shaped red muscle, the diaphragm, inside the chest" } ] }
```

- One picture per spoken line, 3–6 s each. Reuse a picture with `image_key` (a wide shot, then the same picture
  with `pushfast` + `shake` for the hit).
- Describe a real place, with its local details (a steel tumbler, a crochet doily, a blue wooden door): that is
  what makes viewers feel "this is my home". Keep the top third of the picture calm; the headline sits there.
- `"nochar": true` on every shot without one clear person (most of them): the 3D set is then the whole picture.
- **Loop:** the last scene goes back to the first picture (`image_key` of the opening shot, `move: "pull"`). The
  ending line calls back to the hook, and the video restarts where it ended.

**Headlines** are keywords, not the sentence: a small white setup line and a big glowing line (`["35 MS LATER",
"HIC!"]`). One line is drawn big. `headline_color` sets the glow: gold (default) for neutral facts, `#7FD3FF`
blue for calm science, `#FF5A4E` red for danger and myths. English keywords work over Hindi or Urdu speech
(viewers read them at a glance); they appear on time when the words match the narration, otherwise the setup line
comes first and the big line at 40% of the scene.

**Stat scenes**: a scene with `"stage": "gold"` (or `blue`, `red`, `teal`, a colour) and one stat overlay:

| overlay | example | shows |
|---|---|---|
| `unitgrid` | `{ "n": 100, "hl": [40, 75], "shape": "person" }` | 100 icons; 40 turn red, up to 75 orange, counted: "40 to 75 of every 100". `hl: 1` for one; shapes person, dot, bottle, virus, house; `label`, `color`, `hl_color` |
| `gauge` | `{ "value": 0.28, "low": "weak", "high": "strong" }` | a dial whose needle swings to the value: risk, chances, how strong the evidence is |
| `flip` | `{ "from": "1977", "to": "2018", "label": "first report" }` | split-flap tiles rolling to a new year or number |
| `clock` | `{ "minutes": 25, "label": "25 MINUTES LATER" }` | a wall clock sweeping forward, the passed time in red |
| `paper` | `{ "title": "…", "source": "BMJ Case Reports · 2018", "highlight": "sneezing crackling" }` | the study itself, its key words highlighted |
| `strike` | `{ "text": "DEADLIER THAN COVID?", "strike": "covid?", "write": "YES", "kicker": "Daily News" }` | a printed claim; one word struck out in red at `strike_at`, the truth written over it |
| `counter` | `{ "value": "68 YEARS" }` | one big number that counts up |
| `lineup` | `{ "subject": { "text": "Virus", "shape": "box" } }` | sizes next to things viewers know |

Two stat scenes in a row compare best ("Nipah: 40–75 of 100" then "Covid: about 1").

## The script shape

Roughly 190–210 words a minute in Hindi/Urdu (Edge `+8%`), 90–130 s:

1. **Two-question hook** (0–6 s): the question everyone asks, then the doubt. *"Why do we hiccup? Is someone
   really thinking of you, or is it a habit millions of years old?"* Name the myth people believe.
2. **"Let's understand"** (one short line): a promise and a breath.
3. **"Look…"** (देखो / دیکھو): the first plain fact, in everyday words. Imperatives (look, think, imagine) speak to
   the viewer; use one every 15–20 s.
4. **How it works**, with one picture per step and one comparison from home (a rule book, a repair team, a fuse).
5. **The number**: a stat scene, then the comparison that makes it land.
6. **The twist**: "but the strangest part?" Something true and surprising that changes the first answer.
7. **What to do**: two or three plain do's and don'ts, and when to see a doctor. Never more certain than the
   evidence (a gauge says it honestly).
8. **Callback ending**: *"So next time someone says…, remember…"*, back on the first picture, then one question for
   the comments ("did you know this?").

Run `scriptcheck.mjs` before voicing; it reads Hindi and Urdu, counts देखो / سوچو as speaking to the viewer, and
flags flat stretches.

## Topics that work in this niche

Everyday body myths and "what really happens" questions, in the viewer's own words: a home remedy that may be
wrong, a fear after a bite, a sting or a fall, something grandparents say, a disease in the news ("will there be
another lockdown?"), why the body does something odd. The strongest titles are a question people already type,
often in Hinglish/Roman Urdu. Use `comments.mjs` on your own videos and the outlier finder on the niche
(SKILL.md §1) to pick them; check every medical claim against WHO, NHS or a national health body before voicing.

## Pictures

Cloudflare FLUX (settings page → Images) draws these best and is free for about 170 pictures a day; a 2-minute
video needs 10–14. Local SDXL works offline but looks less real; a dropped Cloudflare connection is retried twice
before falling back to it. If one prompt keeps failing while others work, Cloudflare is refusing a word in it
(body sounds and children are common triggers): describe what is seen instead ("eyes wide in surprise, hand on his
chest" rather than "mid-hiccup"; an adult rather than a child). Medical close-ups are illustrations, not
diagnoses: keep them simple and never show a real patient's condition as gore.
