# Engagement: what measurably keeps viewers (and what's folklore)

`render.mjs --stills` scores every video against the checkable rules below ("Engagement check: 8/9").
No rule guarantees a viral video: distribution depends on the topic, timing and the audience's response.
These rules remove the things that reliably lose viewers. Tags: **[S]** strong evidence (peer-reviewed
or large sample) · **[P]** platform guidance · **[C]** common practice, no published evidence.
Research summary dated November 2026; packaging rules added December 2026.

## The checklist (checked automatically where marked ✓)

**Hook**
1. ✓ Narration starts by 0.5 s, the headline is on screen and something moves by 1 s. No logo, title card
   or silence at the start. People recall feed content after 0.25 s; on mobile they spend ~1.7 s per item. [S] (M1)
2. ✓ The first line states the why/how question or the surprising claim, short: checked as said in ≤ 5.2 s, so it
   works in every language (Urdu needs more words than English for the same line); best ~9 words in
   informational niches). Curiosity gaps and urgency beat "how to"/"you need to" phrasing. [S, single preprint] (MI)
   `hooks.mjs score` rates each hook line (specificity, curiosity, brevity, pull) and names its formula; the
   stills run prints the same panel. It's a heuristic for catching flat or self-answering lines. [C]
3. Instagram's Reels model predicts whether a viewer watches less than 3 s; YouTube shows "stayed to watch
   vs swiped away". No platform publishes a target percentage. [P] (MT, YT1)

**Pacing**
4. ✓ A new visual (cut, illustration or large motion) every 2.5–4 s; nothing held over 5 s (8 s on 16:9
   long-form; a beat, or a cut-in such as a lens, stamp or chip popping in mid-line, starts a new stretch); average shot not under 2 s. Measured TikToks average one cut per ~2.7 s; in a 242-viewer
   experiment, ~1.9 s per shot cancelled the gain in continued watching, which peaked at 3–5 s. [S] (DH)
32. ✓ Long videos (16:9): **the picture itself changes** every 7 s or less on average, and none stays over 12 s. Labels,
    pills and lists that pop up over the same picture don't count. Real case: a 9-minute video scored "3.8 s per
    visual" while its pictures really stayed 8.4 s. Add a beat with a close-up, a place, a person, footage or a
    comparison. [C]
33. ◆ **Variety:** one picture (the same map, the same 3D scene) fills at most about 40 % of a long video; the report
    names the most used one. Alternate wide map → object close-up → person or place → comparison. [C]
5. Connect consecutive shots (same object, a word that bridges): unrelated cuts cost attention and recall. [S] (L)

**Length and signals**
6. ✓ 45–60 s for reels; past 3:00, Reels aren't recommended to non-followers (and 3:00 is the Shorts cap). [P] (IG3, YT2)
   Correlational data: Reels 45–60 s had the best engagement rate; TikToks over 60 s got more reach. [S] (SI, BU)
7. Platforms rank on watch time/completion, likes per reach and **sends per reach** (shares to friends
   matter most for reaching non-followers). Build a payoff worth sending. [P] (TT1, IG1, IG2)

**Sound and text**
8. Narration always on: Instagram shows muted, text-only, bordered, watermarked or reposted Reels less. [P] (IG1)
9. It must still work on mute: the headline carries the core claim. Captions help completion (self-report
   and ad data, moderate evidence). [P/S] (VZ, MC)
10. ✓ Headlines are short keywords, not the narration word for word: identical on-screen text hurts learning.
    Burned-in subtitles: ≤ 20 characters/s, ≤ 2 lines. [S] (RD, NF)
11. ✓ Narration 160–190 words/min (flag under 140 or over 210); trim pauses (`tighten.py`). [S] (GU, RO)

**Endings**
12. ✓ End on the new, related question Part 2 will answer (last ≤ 5 s); Part 2 must answer it. The urge to
    resume an unfinished story replicates; the "Zeigarnik memory boost" doesn't. [S psychology / C for series] (ZG)
13. One short CTA (≤ 3 s), no "comment YES" bait. [P/C] (TT2)

**Originality (monetization)**
14. Original narration and visuals per video; vary the hook template across episodes. YouTube excludes
    repetitive/mass-produced content from monetization (Jul 2025); Instagram reduces reach for reposts. [P] (YT3, IG4)
    A series and a fixed intro are allowed; each video needs its own story inside. What gets flagged is one
    skeleton under many topics: in a reported case, a channel was refused monetization for "repetitive content" when
    17 of its 35 videos had the same countdown, the same subscribe line and the same last sentence. Before writing,
    read the last 5 scripts and change the skeleton (a countdown → a question → one place's story), plus the CTA
    line and the last sentence. **Swap test:** if the middle of two videos could be swapped and nobody would notice,
    change the next one's structure. [P/C]
15. Drawn, step-by-step explanation beats slide-style frames (1.5–2× engagement in lecture video data). [S] (GU)

**Picture and story (world look)**
24. ✓ The subject fills the frame: at least 5 % of a 16:9 frame (7 % of 9:16) in most world scenes. Small subjects in
    big empty fields read as a blank screen. [C]
25. ✓ Every scene shows a setting: a ship on the sea, a tree on the ground, not floating in an empty field
    (world-look.md, Ground). [C]
26. ✓ The opening follows the recipe of the long-form hits: put the viewer there, state a rule, break it, knock down
    the usual answer, ask the one question (story-engine.md, "The opening recipe"). [C]
27. ◆ Long videos re-hook about every 90 s: a line that pulls the viewer on, a new question or a chapter. The report
    prints the longest gap and where to add one when it runs past 2:00 (advice, not scored). A cold open (2–3 s of the
    climax first) counts as the opening picture. [C]
34. ✓ **The picture agrees with the voice.** The stills run warns about a tick on something the line denies ("it wasn't
    lava" + ✓ LAVA: use `"mark": "cross"`), a move inside a clip that starts under 1.6 s before the cut (a bar that only begins to
    rise), people standing on open water, and a label over a face. Check by eye as well: a bar or counter ends on
    the number being said, an arrow follows the true route, nothing lives where it can't (no kelp or fish in
    lightless or oxygen-free water: `"seabed"` draws kelp in the `deep` preset: use the `abyss` preset, or `"weed": false` on the ground), and sizes are believable
    (a person is smaller than their boat). [C]
28. ◆ The hook panel scores English, Urdu and Hindi openings, each with its own words (Urdu numbers spelled out,
    آپ / आप, polite commands). A heuristic: it catches flat, vague or self-answering lines, not which good hook wins. [C]

**Long-form YouTube (16:9)**
16. Deliver the title's promise in the first 30 s (YouTube shows the share still watching at 0:30). [P] (YT4)
17. Chapters: first at 0:00, at least 3, each ≥ 10 s (`chapters.txt` is checked). [P] (YT5)
18. ✓ End screens run 5–20 s in the final 20 s: give the end card `"min": 10`–`12`. Go longer only when the voice still
    says something new over it: a silent 18 s card is 18 s of people leaving. [P] (YT6) / [C]

**Packaging: title + cover (checked by `package.mjs`, marked ◆)**
19. ◆ Titles are capped at 100 characters. [P] (YT7) Put the subject first and keep the title near 60 characters:
    search results and phone feeds cut long titles (the exact cut varies by device). [C]
20. ◆ The title and the cover say different things with the same promise; 2–4 words on the cover, readable at
    feed size. [C]
21. ◆ The words people search for go in the title and the first two description lines (the lines shown before
    "more"). Tags matter only for words that are often misspelled; YouTube says they otherwise play a minimal role,
    and excessive tags break its spam policy. [P] (YT8)
22. Long videos: YouTube Studio can A/B test up to 3 titles and thumbnails and keeps the one with the most watch
    time. Not available for Shorts; thumbnails under 1280×720 are downscaled. For Shorts and Reels, test hooks as
    separate posts (`hook_variants`). [P] (YT9)

**Ideas from data**
23. Rank a niche's videos by views ÷ their own channel's median (`outliers.mjs`): raw views mostly measure channel
    size. Use the outliers for topics and shapes, never to copy a script or visuals (rule 14). Naming a title's
    formula describes its words, not why it worked. Ignore multiples from channels with tiny medians (noise) and
    50×+ spikes on brand channels (often paid promotion). `outliers.mjs self` does the same for your own channel. [C]
29. **Make the proven idea bigger; never re-use its title (the skyscraper test).** Copies of a viral title mostly
    flop, probably because viewers have already seen it: in one reported case, 12 of 15 channels copying one title
    got under 500 views, while a channel that made the idea bigger (doubling every hour → ten times every hour) got
    1M. An outlier idea must pass at least one of three: a **bigger number**; a **rule viewers can count along
    with** (a cat with 9 lives, one fewer each death; water rising a foot an hour: when does the house go under?);
    **one named character** the story follows. Passes none → it's a copy; drop it. [C]
30. **Pick a topic everyone has.** Same channel, same format: "what happens when you drink water" 480K and sleep
    391K, but exercise 11K and quitting sugar 7.6K. Ask "is this everybody's topic or some people's?" before
    scripting. A niche topic isn't wrong, its audience is just smaller: widen it to an everyday act everyone does
    (exercise → climbing stairs). Platforms don't give the reason; this is a pattern across one channel. [C]

**When a video stays under ~10 views**
31. That is distribution, not the hook or the edit: the platform barely showed it. A weak video still gets a few
    hundred test views on a healthy account. Check before changing the content: the video's **impressions /
    "shown in feed" / reach** (if near zero, nobody saw the first second); the account's status page (Instagram and
    Facebook: Account Status → "recommendation eligibility"; YouTube Studio: Channel → Feature eligibility and any
    strikes); posts carrying another app's watermark or the same file reposted across pages; a missing AI or
    synthetic-content label where the platform asks for one; brand-new accounts that post many videos in a burst.
    Fix the account first; then use rules 29–30 for topics and `outliers.mjs self` for what works on this channel. [P/C]

32. **Most of a channel's videos hardly shown = stop the schedule, not the edit.** More uploads in the same style get the
    same nothing. Hold the queued ones, find the one video that was shown most (`analytics.mjs posts` names it), and make
    the next one in that format. One hit is a hint; a second one in the same format is a pattern. Keep to one subject for
    a few weeks: health, space and car loans on one channel leave the platform guessing whom to show it to. [C]
33. **Views are not viewers.** Home-page autoplay counts as a view. Impressions × CTR, or watch hours ÷ average view
    duration, estimates the people who chose to watch; judge a hook on those. [C]

## Myths to avoid
- "85% watch muted": a 2016 Facebook-publisher figure. TikTok/Reels are sound-on, and muted Reels are shown less.
- "Faster cuts are always better": pacing vs memory is an inverted U; ~1.9 s per shot reduced continued watching.
- "Open loops make viewers remember (Zeigarnik)": the memory effect doesn't replicate (the urge to resume does).
- "7–15 s loops win": large datasets favour 30–60+ s.
- "Swipe-away above X% kills a Short": YouTube publishes no threshold.
- "Shorts views = people who watched": since 31 Mar 2025 every start or replay counts as a view.

## Sources
M1 Meta Foresight, Capturing Attention in Feed — https://www.facebook.com/business/news/insights/capturing-attention-feed-video-creative ·
MT Meta, Instagram Reels ranking system card — https://transparency.meta.com/features/explaining-ranking/ig-reels/ ·
IG1 Instagram Ranking Explained — https://about.instagram.com/blog/announcements/instagram-ranking-explained ·
IG2 Mosseri on top signals (Social Media Today, 2025) — https://www.socialmediatoday.com/news/instagram-shares-algorithm-insights-2025/738034/ ·
IG3 Instagram, Tips for Improving Your Reach — https://creators.instagram.com/blog/tips-for-improving-your-reach ·
IG4 Instagram Original Content Guidelines — https://creators.instagram.com/original-content-guidelines ·
TT1 TikTok, How TikTok recommends videos — https://newsroom.tiktok.com/how-tiktok-recommends-videos-for-you?lang=en ·
TT2 TikTok Creative Codes — https://ads.tiktok.com/business/en-US/blog/creative-best-practices-top-performing-ads ·
YT1 YouTube, change to how Shorts views are counted — https://support.google.com/youtube/thread/333869549 ·
YT2 YouTube, Tall updates coming to Shorts — https://blog.youtube/news-and-events/tall-updates-coming-to-shorts/ ·
YT3 YouTube monetization policies — https://support.google.com/youtube/answer/1311392 ·
YT4 YouTube key moments for audience retention — https://support.google.com/youtube/answer/9314415 ·
YT5 YouTube video chapters — https://support.google.com/youtube/answer/9884579 ·
YT6 YouTube end screens — https://support.google.com/youtube/answer/6388789 ·
YT7 YouTube, Edit video settings (100-character titles) — https://support.google.com/youtube/answer/57404 ·
YT8 YouTube, Add tags to your videos — https://support.google.com/youtube/answer/146402 ·
YT9 YouTube, A/B test titles & thumbnails — https://support.google.com/youtube/answer/16391400 ·
DH Dost & Huang (2026), jump cuts and transition frequency — https://archives.marketing-trends-congress.com/2026/PDF/paper_professor_DOST_HUANG.pdf ·
L Lang et al. (1999), production pacing — https://www.tandfonline.com/doi/abs/10.1080/08838159909364504 ·
MI Mishra (2025), The Science of the First Three Seconds — https://doi.org/10.31235/osf.io/rj2mz_v1 ·
BU Buffer, Longer TikToks Get More Views — https://buffer.com/resources/longer-tiktoks-get-more-views-data/ ·
SI Socialinsider, Reels length — https://www.socialinsider.io/blog/instagram-reels-length/ ·
VZ Verizon Media/Publicis survey (Forbes, 2019) — https://www.forbes.com/sites/tjmccue/2019/07/31/verizon-media-says-69-percent-of-consumers-watching-video-with-sound-off/ ·
MC Meta, captioned video ads — https://business.meta.com/news/updated-features-for-video-ads/ ·
RD Two types of redundancy in multimedia learning — https://pmc.ncbi.nlm.nih.gov/articles/PMC10192876/ ·
NF Netflix Timed Text Style Guide — https://partnerhelp.netflixstudios.com/hc/en-us/articles/217350977-English-USA-Timed-Text-Style-Guide ·
GU Guo, Kim & Rubin (2014), MOOC video engagement — https://up.csail.mit.edu/other-pubs/las2014-pguo-engagement.pdf ·
RO Speech rate and comprehension — https://www.sciencedirect.com/science/article/pii/S0271530925000709 ·
ZG Ghibellini & Meier (2025), Zeigarnik/Ovsiankina meta-analysis — https://www.nature.com/articles/s41599-025-05000-w

## Your own numbers beat general rules
For one video, `analytics.mjs show` splits the loss into three problems with three fixes: the **hook leak** (lost by
3 s on a reel, 30 s on a long video: fix the first line and frame), **cliffs** (single moments people left at,
with the scene and the line being said) and the **slide** (steady loss through the middle: pacing, so cut). It names
ONE fix; if the hook holds and there are no cliffs, the problem is packaging (rules 19–22).
After 5–10 videos, `analytics.mjs report` shows what holds *your* audience (hook formulas, looks, lengths, scene
kinds: full maps, actors in action, suspect cards, real footage, cold opens…). `analytics.mjs import <Studio zip>`
brings a whole Studio download in at once. From 3 videos on, the render's report lists the scenes in a new video
that are of the kinds your viewers leave fastest at. When it disagrees with the general rules above, follow your own data, and keep testing (hook variants,
`variants.mjs`).
