#!/usr/bin/env node
/* Hook lab: score hook lines before voicing them, and name the formula each one uses.

     node hooks.mjs score "line one" "line two" ...     score and rank hook lines (add --long for 16:9 videos)
     node hooks.mjs score --file ideas.md               every hook in a file (one per line, or the hook column of a table)
     node hooks.mjs list                                the formulas, with an example and the way each one fails
     node hooks.mjs ... --json                          machine-readable

   Five properties, 0–100 each: SPECIFICITY (a number, name or date, not adjectives), ADDRESS ("you" early),
   STAKES (what it costs, what goes wrong), CURIOSITY (an open gap the line does not close itself) and BREVITY
   (6–14 words for a reel's first line, 9–24 for a long video's opening). STAKES and ADDRESS are two ways to give
   a line a pull, so only the better of the two counts (PULL); a surprise formula (a mystery, a scale shock, an
   impossible claim, a myth flip...) gives a line pull of its own. The verdict is 60% the mean of SPECIFICITY,
   CURIOSITY, BREVITY and PULL, and 40% the weakest of them: a hook leaks at its weakest point.

   A heuristic, not a predictor: it catches flat, vague or self-answering lines well; it can't tell which of two
   good hooks will win (that is what hook_variants + the 3-second hold are for). English (and romanised Hinglish)
   only; score the English draft of a hook in another script.

   The scoring idea and the formula list are adapted from youtube-agent-skill by Jake Schincariol (MIT,
   https://github.com/Jakeschincariol/youtube-agent-skill), rewritten for faceless explainer reels. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// shape · example (explainer reels) · fails when · patterns that classify a line as this formula
// "X lived closer to Y than to Z": two named moments side by side. Decisive for Scale Shock, and a specific line even with no digits.
const TIME_OVERLAP = /\b(live[sd]?|living|was|were|is|are|existed) closer (in time )?to\b[^?!]{1,60}?\bthan\b|\bcloser in time to\b/i;   // a span, not [^.]: "T. rex" has a dot
export const FORMULAS = [
  { id: 'statistic', name: 'The Statistic', shape: 'A number nobody expected, said flat, then what it means.',
    example: '7 lakh people die from mosquito bites every year. More than snakes and sharks combined.',
    fails: 'Dies when the number is vague or unsourced: put the source in facts.md and on screen.',
    match: [/\b\d+(\.\d+)?\s?(%|percent)/i, /\b\d+ (out of|in) \d+\b/i, /\b\d{1,3}(,\d{3})+\b/, /\b\d+\s?(lakh|crore|million|billion|thousand)\b/i] },
  { id: 'scale', name: 'The Scale Shock', shape: 'Compare something to a thing the viewer can picture.',
    example: 'Your blood vessels, laid end to end, would wrap around the Earth twice.',
    fails: 'The comparison must be true and familiar: "X football fields" only works if X is right.',
    match: [/\b(combined|end to end|times (more|bigger|faster|heavier|older|longer)|(bigger|smaller|taller|shorter|heavier|older|longer|faster|hotter|colder|deeper|wider) than|more than all)\b/i,
      /\b(around the (earth|world)|football fields?|olympic pools?|grains? of sand|from here to)\b/i,
      /\bso (big|huge|small|tiny|fast|far|old|hot|cold|deep|heavy|long|vast|dense)\b/i,
      /\b(can'?t|cannot) (hold|picture|imagine|grasp|comprehend)\b/i,
      /\bup to \d/i, /\b\d[\d,.]*\s?(cm|mm|km|kg|tonnes?|tons?|metres?|meters?|miles?|feet|light[- ]?years?|degrees|°)\s/i,
      /\b(taller|shorter|heavier|lighter|older|younger|bigger|smaller)\b/i, /\blight[- ]?(years?|days?|hours?|minutes?|seconds?)\b/i,
      /\bwere (one|a single|just one) (day|year|hour|minute|calendar|football field|metre|meter|mile)\b/i, /\b11:59\b/,
      TIME_OVERLAP],
    strong: TIME_OVERLAP },
  { id: 'question', name: 'The Question', shape: 'The exact question the viewer has wondered about.',
    example: 'Why do you jerk awake right as you fall asleep?',
    fails: "Must be the viewer's question, phrased the way they'd type it, not a textbook's.",
    match: [/^(why|how|what|when|where|who|should|can|could|do|does|did|is|are|ever wondered)\b/i, /\?\s*$/, /\b(kyun|kaise|kya)\b/i] },
  { id: 'body', name: 'The Body Moment', shape: 'Put the viewer inside a sensation they know, second person, present tense.',
    example: "You're drifting off. Eyes heavy. And then you fall.",
    fails: "Only works when nearly everyone has felt it. Name the feeling in the first 4 words.",
    match: [/^(you're|you are|you've|you have|imagine|picture this)\b/i, /\byou (feel|felt|notice|wake|fall|blink|yawn|sneeze|shiver)\b/i] },
  { id: 'myth', name: 'The Myth Flip', shape: 'State what everyone believes, then break it.',
    example: "Everyone says goldfish forget in 3 seconds. They remember for months.",
    fails: 'Needs the proof in the next line, or it reads as contrarian for its own sake.',
    match: [/\beveryone (says|thinks|believes|was told|tells you)\b/i, /\b(is|are) (actually )?(wrong|a myth|false|a lie)\b/i, /\bmyth\b/i, /\byou were told\b/i, /\bnot what you think\b/i] },
  { id: 'mystery', name: 'The Mystery', shape: 'Something still unexplained, or explained only recently.',
    example: 'Scientists still cannot fully explain why we yawn.',
    fails: 'Say what IS known by the middle, or the viewer feels cheated.',
    match: [/\b(nobody|no one|scientists?|experts?|historians?)( alive| on earth| today)? (still )?(knows?|can'?t|cannot|could not|couldn'?t) (fully )?(explain|figure|say|read|decode|solve|tell)?/i,
      /\b(nobody|no one)( alive| on earth| today)? (can|could|has ever) (read|explain|decode|solve|tell|say|seen)\b/i,
      /\bstill (a )?mystery\b/i, /\b(unexplained|undeciphered|unsolved|untranslated)\b/i, /\bno one knows\b/i, /\bnever (been )?(decoded|deciphered|solved|explained|found)\b/i] },
  { id: 'impossible', name: 'The Impossible Claim', shape: 'Say something that sounds untrue, then prove it.',
    example: 'There is a fish that can walk out of the water and climb trees.',
    fails: 'Start the proof within 5 seconds or it reads as clickbait.',
    match: [/\bwithout (any|a|eating|water|sleep|oxygen)\b/i, /\b(never|zero|immortal|impossible|can'?t die)\b/i, /\bshouldn'?t (exist|be possible)\b/i] },
  { id: 'warning', name: 'The Warning', shape: 'A cost the viewer is about to pay without knowing.',
    example: "Don't scratch a mosquito bite. Here's what it does under your skin.",
    fails: 'If the cost is small, the hook is a lie. Keep it for real stakes; add a safety line for health.',
    match: [/^(don'?t|do not|never|stop)\b/i, /\bbefore you\b/i, /\b(dangerous|deadly|kills?|poison(ous)?)\b/i] },
  { id: 'mistake', name: 'The Mistake', shape: 'The error the viewer is probably making right now.',
    example: "You've been drinking water wrong your whole life.",
    fails: 'Only works if the mistake is common and the viewer can check it in a second.',
    match: [/\byou('ve| have)? (been )?(doing|making|using|eating|drinking|sleeping)\b.*\bwrong\b/i, /\bthe (mistake|thing) (everyone|most people)\b/i, /\bwrong (your whole life|all along)\b/i] },
  { id: 'insider', name: 'The Hidden Thing', shape: 'Something that is there all the time and almost nobody notices.',
    example: "There's a tiny hole in every airplane window. Almost nobody knows why.",
    fails: 'Must be checkable by the viewer: "look at your phone charger right now".',
    match: [/\b(almost nobody|most people|nobody) (knows?|notices?|realises?|realizes?|sees?)\b/i, /\b(hidden|secret|tiny|invisible)\b/i, /\bright (now|under your nose)\b/i] },
  { id: 'superlative', name: 'The Superlative', shape: 'The single most / fastest / deadliest of something.',
    example: 'This is the deadliest animal on Earth, and it weighs 2 milligrams.',
    fails: 'Superlatives are cheap. Earn it with the number or with what it beat.',
    match: [/\bthe (most|deadliest|fastest|biggest|smallest|oldest|strongest|loudest|only|first|last) /i, /\b\w+est (animal|thing|place|person|creature|sound) (on earth|in the world|ever)\b/i] },
  { id: 'comparison', name: 'The Comparison', shape: 'Two things side by side, one surprising winner.',
    example: 'A shark or a cow: which one kills more people every year?',
    fails: 'Say the loser out loud. The surprise is the point.',
    match: [/\bvs\.?\b/i, /\bversus\b/i, /\bwhich (one )?(is|wins|kills|lasts)\b/i, /\b(or|ya) (a |an )?\w+[:?]/i] },
  { id: 'before-after', name: 'Before and After', shape: 'Two states, one cut between them.',
    example: 'This was a forest 10,000 years ago. Now it is the Sahara.',
    fails: 'Needs a visual for both states: plan the two scenes before writing the line.',
    match: [/\bbefore\b.*\bafter\b/i, /\b(this|it) (was|used to be)\b.*\b(now|today)\b/i, /\bused to\b/i, /\byears ago\b/i] },
  { id: 'origin', name: 'The Origin', shape: 'Where a familiar thing actually came from.',
    example: 'The "@" sign was a unit of wine in 1500s Venice.',
    fails: 'Say the year or the place: an origin without one is a rumour.',
    match: [/\b(came|comes) from\b/i, /\b(started|began|invented|named after)\b/i, /\bthe (real )?(reason|story behind)\b/i, /\bin (the )?1[0-9]{3}s?\b/i] },
  { id: 'list', name: 'The List', shape: 'A counted set, count in the first line.',
    example: '3 things your body does while you sleep, and the third one is creepy.',
    fails: 'The count must be exact and each item a different kind of surprise.',
    match: [/^\d+ \w+/i, /\b(here are|these are) \d+\b/i, /\b(three|four|five) (things|reasons|ways|signs)\b/i] },
  { id: 'clock', name: 'The Clock', shape: 'Bound the payoff in time, or race a timer.',
    example: 'In the next 30 seconds, your body will blink about 10 times. Here is why.',
    fails: 'The clock has to be true.',
    match: [/\bin (the next )?\d+ (seconds|minutes|hours)\b/i, /\bby the end of this (video|reel)\b/i, /\bevery (second|minute)\b/i] },
  { id: 'direct', name: 'The Direct Address', shape: 'Name the exact viewer in the first few words.',
    example: 'If you crack your knuckles, watch this before you do it again.',
    fails: "Narrow beats broad: 'if you have a body' addresses nobody.",
    match: [/^if you\b/i, /\bfor (anyone|everyone|people) who\b/i, /\bif you('ve| have) ever\b/i] },
];

const STARTERS = new Set(("the a an this that these those there it it's its you your you're we i if in on at of for to and but or so what why how when where who which whose " +
  "don't do does did never stop every most almost nobody no all some here my our they he she his her their scientists people humans everyone everything " +
  "someone something nothing imagine look watch meet think picture today tonight right after before once now just only even each").split(' '));
const FILLER = new Set('basically actually literally just really very so kind sort like guys hey welcome today video subscribe channel'.split(' '));
const VAGUE = new Set('amazing incredible insane crazy huge massive game changer powerful ultimate revolutionary unbelievable shocking mindblowing'.split(' '));
const CONCRETE = /\b(\d[\d,.]*\s?(%|k|m|x|lakh|crore|million|billion)?|\d+\s?(second|minute|hour|day|week|month|year)s?)\b/gi;
const YOU = /\b(you|your|you're|youre|yourself|aap|tum|tumhara|aapka)\b/gi;
const STAKE = /\b(lose|lost|waste|fail|cost|risk|before|stop|never|die|dies|dying|dead|deadly|kill|kills|danger|dangerous|poison|wrong|hurt|damage)\b/gi;
const CURIOUS = /\b(why|how|what|which|until|but|nobody|almost|except|reason|actually|secret|still|kyun|kaise|kya|lekin)\b/gi;
const count = (re, t) => (t.match(re) || []).length;
const wordsOf = t => (t.toLowerCase().match(/[a-z0-9'%$.]+/g) || []);
const clamp = n => Math.max(0, Math.min(100, Math.round(n)));

const PROPS = {
  SPECIFICITY: t => { const w = wordsOf(t); if (!w.length) return 0;
    const ws = t.split(/\s+/), lead = /^[A-Z][a-z]/.test(ws[0] || '') && !STARTERS.has(ws[0].toLowerCase().replace(/[^a-z']/g, ''));
    const proper = ws.slice(1).filter(x => /^[A-Z][a-z]/.test(x)).length + (lead ? 1 : 0);   // named things; the first word only if it isn't a usual sentence start
    const overlap = TIME_OVERLAP.test(t) ? 12 : 0;   // two dates or eras named, even with no digits
    return clamp(40 + count(CONCRETE, t) * 22 - w.filter(x => VAGUE.has(x)).length * 16 - w.filter(x => FILLER.has(x)).length * 5 + Math.min(18, 6 * proper) + overlap); },
  ADDRESS: t => clamp(26 + count(YOU, t) * 20 + (YOU.test(t.split(/\s+/).slice(0, 6).join(' ')) ? 30 : 0)),
  STAKES: t => clamp(22 + count(STAKE, t) * 26 + (/\d/.test(t) ? 14 : 0)),
  // a matched formula (a contradiction, a mystery, a shock number) opens a gap too, not only question words
  CURIOSITY: t => clamp(24 + count(CURIOUS, t) * 17 + (/[?؟？]\s*$/.test(t.trim()) ? 18 : 0) + 16 * Math.min(2, FORMULAS.filter(f => f.match.some(re => re.test(t))).length)
    - (/\b(because|so that|which means|that's why)\b/i.test(t) ? 18 : 0)),
  BREVITY: (t, long) => { const n = wordsOf(t).length, [lo, hi] = long ? [9, 24] : [6, 14]; if (!n) return 0;
    return n >= lo && n <= hi ? 100 : n < lo ? Math.max(30, 100 - (lo - n) * 11) : Math.max(10, 100 - (n - hi) * 7); },
};
const FIX = {
  SPECIFICITY: 'swap an adjective for a number, a name or a date',
  ADDRESS: 'say "you" in the first six words (put the viewer in it)',
  STAKES: 'say what goes wrong, what it costs, or who it hurts',
  PULL: 'give it a pull: what goes wrong (stakes), the viewer in it ("you" early), or a surprise (a mystery, a scale shock)',
  CURIOSITY: 'cut the half of the line that answers itself; end on the open question',
  BREVITY: 'say it in one breath: 6–14 words for a reel (9–24 for a long video)',
};

export const isEnglish = t => { const s = String(t || ''); const latin = (s.match(/[A-Za-z]/g) || []).length; return latin >= 8 && latin / Math.max(1, (s.match(/\p{L}/gu) || []).length) > 0.8; };
export function classify(line) {
  let best = null, hits = 0, at = Infinity;
  for (const f of FORMULAS) {      // most patterns wins; on a tie, the formula that shows up earliest in the line
    const pos = f.match.map(re => line.search(re)).filter(i => i >= 0), n = pos.length + (f.strong && f.strong.test(line) ? 2 : 0), first = Math.min(...pos);
    if (n > hits || (n && n === hits && first < at)) { best = f; hits = n; at = first; }
  }
  return { formula: best ? best.name : 'Unclassified', id: best ? best.id : null, hits };
}
const SURPRISE = new Set(['scale', 'mystery', 'impossible', 'myth', 'insider', 'superlative', 'origin', 'statistic']);
export const band = v => v >= 72 ? 'STRONG' : v >= 55 ? 'WORKABLE' : 'WEAK';
export function scoreHook(line, { long = false } = {}) {
  const t = String(line || '').trim();
  const props = Object.fromEntries(Object.entries(PROPS).map(([k, fn]) => [k, fn(t, long)]));
  // a surprise formula (a mystery, a scale shock, an impossible claim...) pulls on its own, without stakes words or "you"
  const surprise = FORMULAS.some(f => SURPRISE.has(f.id) && f.match.some(re => re.test(t)));
  const pillars = { SPECIFICITY: props.SPECIFICITY, CURIOSITY: props.CURIOSITY, BREVITY: props.BREVITY, PULL: Math.max(props.STAKES, props.ADDRESS, surprise ? 62 : 0) };
  const vals = Object.values(pillars), verdict = Math.round(0.6 * vals.reduce((a, b) => a + b, 0) / vals.length + 0.4 * Math.min(...vals));
  const weakest = Object.keys(pillars).reduce((a, b) => (pillars[b] < pillars[a] ? b : a));
  return { hook: t, props, verdict, band: band(verdict), ...classify(t), weakest, fix: FIX[weakest] };
}

// hook lines from a file: plain lines, or the "hook" column of a markdown table (ideas.md / script.md)
export function hooksFromText(text) {
  const lines = String(text).split(/\r?\n/), out = [];
  let col = -1;
  for (const l of lines) {
    if (/^\s*\|/.test(l)) {
      const cells = l.split('|').slice(1, -1).map(c => c.trim());
      if (col < 0) { col = cells.findIndex(c => /hook|vo line/i.test(c)); continue; }
      if (cells.every(c => /^:?-+:?$/.test(c))) continue;
      const c = cells[col]; if (c) out.push(c.replace(/^["“]|["”]$/g, ''));
    } else if (l.trim() && !/^#/.test(l.trim()) && col < 0) out.push(l.trim().replace(/^(?:[-*•]\s+|\d+[.)]\s+)/, ''));     // bullets and "1. " / "4) ", not a leading number
  }
  return out.filter(Boolean);
}

function print(r) {
  console.log(`\n  ${r.hook}\n  ${'-'.repeat(Math.min(72, Math.max(20, r.hook.length)))}`);
  const pull = Math.max(r.props.STAKES, r.props.ADDRESS);
  for (const [k, v] of Object.entries(r.props)) console.log(`    ${k.padEnd(12)} ${String(v).padStart(3)}  ${'#'.repeat(Math.floor(v / 5))}${(k === 'STAKES' || k === 'ADDRESS') && v !== pull ? '  (the better of STAKES/ADDRESS counts)' : ''}`);
  console.log(`    ${'VERDICT'.padEnd(12)} ${String(r.verdict).padStart(3)}  ${r.band}`);
  console.log(`    formula      ${r.formula}${r.hits ? '' : '  (no formula matched: usually a summary, not a hook)'}`);
  console.log(`    weakest      ${r.weakest}: ${r.fix}`);
}

function isMain() { try { return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } }
if (process.argv[1] && isMain()) {
  const a = process.argv.slice(2), json = a.includes('--json'), long = a.includes('--long');
  const cmd = a[0];
  if (cmd === 'list') {
    if (json) { console.log(JSON.stringify(FORMULAS.map(({ match, ...f }) => f), null, 1)); process.exit(0); }
    for (const f of FORMULAS) console.log(`\n${f.name}\n  ${f.shape}\n  e.g. "${f.example}"\n  fails: ${f.fails}`);
    console.log('');
  } else if (cmd === 'score') {
    const fi = a.indexOf('--file');
    let lines = fi >= 0 ? hooksFromText(fs.readFileSync(path.resolve(a[fi + 1]), 'utf8')) : a.slice(1).filter((x, i, arr) => !x.startsWith('--') && arr[i - 1] !== '--file');
    if (!lines.length) { console.error('Give hook lines in quotes, or --file <ideas.md>.'); process.exit(1); }
    const skipped = lines.filter(l => !isEnglish(l)); lines = lines.filter(isEnglish);
    const rows = lines.map(l => scoreHook(l, { long })).sort((x, y) => y.verdict - x.verdict);
    if (json) { console.log(JSON.stringify({ hooks: rows, skipped }, null, 1)); process.exit(0); }
    rows.forEach(print);
    if (rows.length > 1) console.log(`\n  best: ${rows[0].hook}  (${rows[0].verdict}, ${rows[0].band})  · runner-up: ${rows[1].verdict} → good pair for hook_variants`);
    if (skipped.length) console.log(`\n  skipped ${skipped.length} line(s) that aren't in English: score the English draft instead`);
    console.log('');
  } else console.log(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('*/')[0].replace('/*', '').trim());
}
