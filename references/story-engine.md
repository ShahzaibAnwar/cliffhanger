# Story engine

Decoded from high-retention faceless explainer reels (biology / body-horror / "why does this
happen" genre). The formula is not "explain a fact". It is: **make the viewer need the next sentence.**

## Idea engine

A strong idea sits where an everyday experience meets a hidden, slightly scary mechanism.

**Idea formulas**
1. *Relatable glitch* — "Why does X happen to you?" (mosquitoes pick you; you jerk awake; your eye twitches)
2. *Scarier than fiction* — "No horror movie is scarier than ___" (rabies, prions, brain-eating amoeba)
3. *Impossible comparison* — "X kills more than A and B combined" (mosquito vs snakes + sharks)
4. *Imagine this* — a second-person hypothetical with stakes ("An HIV+ person was just bitten... next it bites you")
5. *Myth trap* — "Everyone thinks ___ means ___. It doesn't." (hydrophobia ≠ fear of water)
6. *The body is a machine* — hijacks, puppets, radars, switches (virus drives the body, mosquito has 3 radars)
7. *Experiment story* — "In 2022 scientists put ___ in a box..." (Subject 33)

**Where to mine ideas**: "why do I…" autocomplete, r/askscience / r/explainlikeimfive top posts,
myth-buster lists, recent science news (last 30 days), comments on the user's own past reels
("do one on ___"), and every Part-2 cliffhanger you've already promised.

**What's already working (data, not guesses)**: `node scripts/outliers.mjs search "<topic or niche>"` finds the
channels making this kind of video, reads their recent Shorts and ranks each one by **views ÷ its own channel's
median** (raw views only rank channel size). `--long` for 16:9, `channels @a @b` for channels the user names,
`--out <workspace>/outliers.md` to keep the table. Read the top 5 for the *idea and the shape*, never to copy a
script or visuals; name the formula they share, then put the ideas this channel could make on the slate (mark
them "outlier-backed"). Public listings only: no sign-in, nothing posted. Before an outlier idea goes on the slate it
must pass the **skyscraper test** and the **everyone test** (engagement.md, rules 29–30): a bigger number, a rule
viewers can count, or one named character; and a topic everyone has, not one group. A copied title is not an idea.
Reading the results: outliers from channels with a median under 1,000 views are hidden as noise (`--min-median 0`
shows them); `?` marks channels whose recent titles almost never use the topic's words (news, podcasts, kids'
cartoons that a broad search drags in): drop them with `--on-topic` or `--exclude "BBC,UCLA Health"`. 50×+ on a big
brand channel is often a paid, promoted Short. A channel with no Shorts tab falls back to its long videos (and the
reverse with `--long`); a handle with few or no uploads probably isn't the channel you mean, so paste its URL.
**Your own channel:** `node scripts/outliers.mjs self @YourChannel` ranks every video against your own median,
best and worst, and the average multiple per hook formula: the shapes that work for *this* audience.

## Hook formulas

`node scripts/hooks.mjs list` prints 17 hook formulas for explainers (The Statistic, Scale Shock, Question, Body
Moment, Myth Flip, Mystery, Impossible Claim, Warning, Mistake, Hidden Thing, Superlative, Comparison, Before and
After, Origin, List, Clock, Direct Address), each with an example and the way it fails.
`node scripts/hooks.mjs score "line" "line" …` (or `--file ideas.md`) scores each hook on SPECIFICITY, CURIOSITY,
BREVITY and PULL (stakes, or "you" early), weighted toward the weakest, and names the formula. Write **five**
hooks off different formulas, score them, keep the top two: the best is the hook, the runner-up becomes
`hook_variants` "b". A heuristic: it catches flat, vague and self-answering lines; it can't pick between two good
ones (the 3-second hold does). It reads English, Urdu and Hindi (numbers spelled out, آپ / आप, polite commands like دیکھیں); for another language, score an English draft. Vary the formula
across episodes (repeating one shape every day is what makes a series feel templated).

**Score each idea /25** (5 each): Relatability (has the viewer felt this?) · Stakes (death, pain,
disgust, money, status) · Visual-ability (can it be drawn as objects/diagrams?) · Series potential
(does the answer open another question?) · Fact-checkability (can you source the core claim?).
Ship ideas ≥ 18. Anything < 3 on fact-checkability is out.

**Series design**: plan in arcs of 2–3 parts. Part 1 ends on the arc's biggest question; Part 2
opens with "Remember part 1?" and pays it off, then opens the next. A public promise
("1 question every day for 365 days") turns one-off viewers into followers.

## Beat map (≈ 55 s)

| time | beat | job | example |
|---|---|---|---|
| 0–3 s | **Hook** | stop the scroll with stakes or a contradiction, *before* context | "7 lakh deaths every year — more than snakes and sharks combined." |
| 3–8 s | **Make it personal** | "you", "have you noticed", a scene the viewer has lived | "4 people in a room. The mosquito bites only you." |
| 8–15 s | **Myth / wrong answer** | let them hold the obvious answer, then take it away | "People think hydrophobia = fear of water. The truth is 10x scarier." |
| 15–35 s | **Mechanism, escalating** | 2–4 numbered steps, each a bigger reveal ("Radar 1… Radar 2…") | "Radar 1: your breath. Radar 2: body heat. Radar 3…" |
| 35–45 s | **Strangest part + proof** | the twist nobody expects + one hard number / named study | "Subject 33 attracted up to 100x more. 3 years later — still." |
| 45–52 s | **Bigger question** | turn the answer into a deeper, scarier question | "So why can't the immune system stop it? Why is there no cure?" |
| 52–60 s | **Cliffhanger + series CTA** | promise the answer next part; follow to not miss it | "I'll decode it in part 2. One question every day — follow so you don't miss it." |

Shorter reels (35–45 s) compress steps 3–5; never drop the hook, the twist, or the cliffhanger.

## Open and close loops, over and over

Creators of viral short videos describe the same habit: say something that makes people think "wait, what?", so
they stay to find out; answer it, and let that answer raise the next "wait, what?"; repeat. A viewer stays while
there is something they want to know and leaves when there isn't. So don't hold one big question for a minute and
fill the middle with facts: **close a question and open the next one, again and again**, so there's rarely a moment
where leaving costs nothing. It's a writing habit, not a stopwatch: many lines will open something, some lines just
explain, and that's fine.

How to write it:

1. **Write the questions first.** Under the hook, list the questions a viewer would ask, in order, each caused by
   the answer before it. Then write one line per question that answers it.
2. **Make every answer carry a strange detail**: a place that doesn't fit, a number that is too big, a person, a
   date, a "but". The detail is what opens the next question. A plain answer ("they were different species")
   closes the loop and opens nothing.
3. **Read the script back and ask, line by line, what the viewer wonders now.** Where the answer is "nothing" for
   several lines in a row, add a detail, merge lines, or cut. (Optional: note the question in the scene as
   `"opens": "…"`; the loops check then uses your notes instead of guessing.)
4. **Nest three sizes of loop.** Small loops every few lines. A chapter loop: each chapter starts with a
   promise ("What happened next surprised scientists") and pays it off at its end, where it opens the next
   chapter's question. The video loop: the hook's question, answered last. Then the series loop (Part 2).
5. **Lists are where viewers leave.** Six facts in a row ("since 1870… by 2001… in 2011…") close six times and
   open nothing. Turn a list into a chain: each fact the reason for, or the surprise after, the one before.

Before (a real chapter: four lines that close and open nothing, about 20 s flat):

> The Indus waters one of the largest irrigation systems on Earth. To feed it, a chain of barrages holds back the
> river. · Each barrage is a wall the dolphins can't cross. They cut its old range into 17 sections. · Dolphins have
> vanished from ten of them. · Since 1870, the space it can live in has shrunk by about 80%.

After (the same facts as a chain; the question each line leaves is in brackets):

> To water Pakistan's farms, engineers built a chain of walls across the river. *(what did that do to the
> dolphins?)* · The dolphins can't cross them. One river became 17 separate pools. *(so what happens in a pool?)* ·
> In ten of them, there are no dolphins left. *(why ten, and not all of them?)* · Because every dry season, so much
> water is taken out that there's nowhere left to swim. *(then how did any survive?)*

`node scripts/hooks.mjs loops <project>` prints the script line by line (? opens a question, – doesn't) and the
longest stretch with nothing to wonder about; the render shows the same as advice under the engagement check (worth
a look past ~12 s in a reel, ~30 s in a long video). It guesses from cue words unless scenes carry `opens`, so
treat it as a pointer to read those lines again, not a score.

## The opening recipe (checked)

The whale explainers with millions of views open the same way, in about the first 40 seconds:

1. **Put the viewer there.** "Picture this. You're floating in open water." Second person, present tense.
2. **State a rule.** "Nothing out here is looking for you."
3. **Break it.** "Then you feel a knocking in your chest."
4. **Knock down the usual answer.** "Most people would guess the orca. And yes, orcas hunt big prey. But…" Name two or
   three suspects, grant what is true, cross them out. On screen, show them as cards and strike them.
5. **Ask the one question** the whole video answers. Then answer it slowly, with each section closing one smaller
   question and opening the next.

One question for the whole video beats a list ("4 lies your brain tells you", "5 strangest fossils"). A list spreads
the viewer's interest over items they can skip; one mystery holds it to the end. If the topic is a list, find the one
question behind it ("why is your brain lying about time at all?") and make the items the evidence.

**Build the middle as evidence.** After the question, each section answers one smaller question ("how would
it even know the orca is there?") and ends on the next one. Each section shows something happening, not a fact on a
card: the pod circles (`circle`), the shark gives chase (`chase`), the seal bolts (`flee`), the diver sees the scale
(actors with `m`). The usual answers in step 4 become `suspects` cards that get crossed out on the words that rule them
out; the last card stays "?" until the reveal. Keep the answer for the last third: the reveal is the payoff.

The engagement report prints "story shape: built as a list" when the title or several lines count items ("4 lies…",
"LIE 1 OF 4"). That is advice, not a fail: lists can work in reels, but in long videos one question holds better.

The engagement check scores this as "Opening follows the story recipe": 4 of the 5 in the first 50 s of a long video,
3 of 5 in the first 15 s of a reel. It guesses from cue words (English, Urdu, Hindi); label the lines with
`"beat": "you" | "rule" | "break" | "myth" | "question"` to tell it exactly.

**Don't list what is coming.** "We'll drain it all the way down. Past a canyon deeper than a tower. Past a pile of mud
bigger than a country. And the last thing we find…" sounds exciting to write, but it is a contents page: nothing
happens while it is read, and in real retention curves this is where long videos lose most people (0:15–0:35). Go from
the question straight into the first thing that happens, with the viewer standing in it: "You're on the beach, and the
sea is leaving." One short tease is fine; seconds of it are not. The check is "Opening starts the story".

**Check the opening before paying for voice and art:** `node scripts/opening.mjs <project>` reads the script alone. On
a 16:9 video longer than 3 minutes a weak opening also **stops the full render** (exit 3) before any frame is drawn.
Rewrite the lines first. If the guess is wrong, label them with `"beat"`. Only when the user wants it as it is:
`--weak-opening`, or `"opening_ok": "<why>"` in reel.json. Stills, previews, reels and videos that were rendered before
are never stopped.

### Flash the climax first, then re-hook

**Cold open.** Before "Picture this…", show 2–3 seconds of the most dramatic moment: the core turning dark, the orcas
scattering. The viewer sees where this is going and stays to find out how it got there. Set `"cold_open"` in
reel.json (reel-json.md): it plays that scene's own picture, words and sounds, flashes white, and starts the story.
Pick a moment that raises a question rather than answers it ("thirty metres down, the core changed colour", not "it
was a rainforest"), and keep the answer for the last third. One sentence, 2–4 seconds.

**Re-hooks.** In a long video, every 60–90 seconds give the viewer a fresh reason to stay: "but that's not the strangest
part", "and that's when it went wrong", a new open question, a new chapter. Mark the line with '"rehook": "BUT…"'
to stamp it on screen (or `true` for a hit). The engagement report prints "re-hooks: N · longest gap m:ss" for 16:9
videos and names where to add one when a gap runs past two minutes.

**Real footage at the peak.** Two or three times in a long video, cut to a few seconds of real video at the moment the
animation builds to (the real whale breaching after the drawn one dives): `"footage"` on the scene (reel-json.md).
It proves the drawing is true. Keep each cut 2–4 seconds and land it on the word that names it.

## Story shapes from long explainers that hold viewers

Patterns shared by animal / science explainers that keep millions of viewers for 10 minutes. They work at 60 s too.

- **Put the viewer in the scene.** Second person, present tense, a place they can picture: "You're under Arctic ice."
  Not "Today we look at…".
- **State a rule, then break it.** Set up what is normal ("nothing down here is fast", "the ice is always safe"), then
  bring in the thing that should not be there. The broken rule is the hook; the video explains it.
- **Concede, then turn.** Name what most people believe, grant the part that is true ("and yes, tortoises do
  live a long time"), then "but…". Granting a point makes the turn believable.
- **Escalate in threes.** Three claims, each bigger, the last one the shock ("older than your country, slower than
  you walk, and it has eaten a polar bear"). On screen: a `facts` stack, last fact red.
- **One-word answers.** Ask the obvious question out loud, answer in one word on its own line, then explain. The
  pause before the word is the hold.
- **Every number gets a human-sized twin**: a bus, six elephants, your hand, one breath in a pool, walking pace.
  Draw it (actors at true scale, a `ruler`, a `meter`).
- **A small joke each minute** from ordinary life ("it has been late to everything since 1620"). It resets attention without
  breaking the mood.
- **Feel before see.** Describe the sensation before the reveal ("the water goes cold before you see anything").
- **End on the opening picture**, now understood, with one new unsettling line.

## Myth-buster shape (health and home beliefs)

For "is it true that…" videos about the body, food, home remedies and daily habits. The same eight steps every time,
written new every time:

1. **Hook (first 5–8 s)**: the common belief or habit plus a danger twist or a question ("You've probably heard
   that…", "Most people do … but…", "Is it really true…?").
2. **Bridge**: one line that promises the explanation ("Let's understand why.").
3. **Science**: what really happens in the body, step by step, with 1–3 hard numbers (a `flip`, `meter`, `gauge`
   or `clock` on screen).
4. **Proof**: a real study, case report or expert body with its year (`paper` overlay with the key words
   highlighted). Only if it is real and checked; never invent one.
5. **Twist / nuance**: "but it's very rare", "that was in a lab dish", or bust a second related myth.
6. **What to do**: clear practical steps (`checklist`).
7. **Warning**: when to see a doctor. No dosages, no prescriptions, no "100% cure".
8. **CTA**: "Next time someone says …, tell them …" plus a comment question ("What does your family believe?").

Long videos repeat steps 3–6 as 3–5 chapters, each with its own mini-hook and a callback to the opening scene.

**Neutral Hinglish for India and Pakistan** (when the user wants one video for both): spoken, friendly, "aap" not
"tum". Use the everyday words both countries share (sawal, jawab, asal mein, yaani, khatarnak, nuksan, fayda,
dimaag, khoon, saans, zyada, sach, galat, zaroori, waqt). Where the Hindi and Urdu words differ, use the English
word (body, science, research, doctor, brain, heart, infection, temperature, result). Avoid Sanskrit-heavy Hindi
(sharir, vigyan, upchaar, pratishat, mitron) and religious or Persian-heavy Urdu (Inshallah, khuda hafiz, sehat-mand,
fil-haal). No religion, festivals, country names, cities, currencies or politicians: "ghar mein", "aksar log",
"hamare yahan". Numbers as digits, units in English.

## Curiosity and suspense devices (use 4+ per reel)

- **Open loop** — ask, then delay the answer by 2+ lines. Keep one loop open at all times (see the question chain above:
  close one question and open the next, again and again).
- **Escalators** — "But wait…", "And that's not all.", "Now the strangest part.", "It gets worse."
- **Withheld subject** — show it pixelated or as "???" (stat/bars with `mystery`), name it later.
- **Personification** — the threat has intent: "She *chose* you." "The virus is driving the body." "Puppet."
- **Countdown / log** — "DAY 06", "FIG. 7", lab file cards: makes it feel documented and real.
- **Specificity = credibility** — 10 metres, 100x, 3 years, "Subject 33", a year, a unit.
- **Callback** — "Remember part 1?", or return to the opening image with new meaning.
- **Sensory horror detail** — "fully conscious", "one sip of water", "throat locks".
- **Rhetorical question → silence** — a 0.3 s pause before the reveal (use "..." in VO).
- **Myth strike** — show the wrong answer written, then strike it in red (notepad `strike` + `replace`).

## Script rules

- 120–170 words for 45–60 s (English ≈ 2.7 words/s; Hindi/Urdu ≈ 2.4–2.6).
- Sentences ≤ 12 words. One idea per sentence = one scene.
- Second person, present tense, spoken register. Contractions. Fragments allowed ("Fast.").
- First 7 words must contain the stakes. No greeting, no "in this video".
- Numbers as words in VO if the TTS mangles them ("seventy percent"); keep digits on screen.
- Every 3–5 s something new: a reveal, a number, a turn, or a question.
- The last line before the CTA must be a question the viewer now *needs* answered.
- CTA is one line, tied to the series: "Part 2 tomorrow — follow so you don't miss it."

## On-screen headline rules

- 1–2 lines, 2–5 words total, ALL CAPS. Line 1 = setup (ink), line 2 = **punch word** (red).
- It's a keyword echo of the VO, not a subtitle: VO "your muscles go limp, fast" → `MUSCLES / GO LIMP`.
- Line 2 pops in exactly when the punch word is spoken (`punch_at: "word:limp"` or automatic match).
- Reuse a headline across 2 scenes when a thought continues (keeps visual continuity).

## Scorecard (rewrite until every box is ✅)

- [ ] Stakes or contradiction in the first sentence (≤ 2 s)
- [ ] "You" appears in the first 8 s
- [ ] A wrong/obvious answer is set up and knocked down
- [ ] ≥ 3 escalation beats; ≥ 1 hard number; ≥ 1 named source/study/year
- [ ] An open loop exists at every point until the end: questions keep closing and reopening, no long run of plain
  facts (`node scripts/hooks.mjs loops <project>` shows the longest)
- [ ] Every line maps to one drawable visual
- [ ] Ending question is bigger than the opening question
- [ ] Every claim is in facts.md with a source; estimates are labelled
- [ ] Read aloud in ≤ 60 s

## Example (tested, see examples/hypnic-jerk)

Hook "You're drifting off to sleep. Eyes heavy. And then… you fall." → jolt → "70% of people" →
myth "just a weird dream" struck out → "your brain thinks you're falling" → mechanism (muscles go
limp → brainstem misreads → emergency signal) → theory (ancestors in trees; a slip meant death) →
triggers checklist → twist "for some it's not a jolt — it's a gunshot inside their head" →
"real, harmless, unexplained" → Part 2: The exploding head.
