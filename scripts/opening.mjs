#!/usr/bin/env node
/* Is the opening strong enough to keep people? Checks a script before any voice, art or rendering is paid for.

     node opening.mjs <project>          reads reel.json (and build/timings.json when the voice is made)

   Two things, both seen in real retention curves:
   1. the opening recipe (references/story-engine.md): you are there, a rule, it breaks, the usual answer is wrong, one question;
   2. no list of what is coming ("we'll go past a canyon, past a pile of mud, and the last thing we find…"). A list of
      stops promises a video instead of starting one, and it is where viewers of long videos leave.
   render.mjs uses the same check: on a long video a weak opening stops the full render (references/story-engine.md). */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const LONG_FROM = 180;                                     // seconds: a 16:9 video longer than this is "long"
const MARKS = /[\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g;        // zer, zabar, pesh: voice spellings must match too
const plain = s => String(s || '').normalize('NFC').replace(MARKS, '').replace(/[\u2018\u2019]/g, "'");

const CUE = {
  you: /\b(you|you're|you'd|you'll|your|imagine|picture this)\b|آپ|تم |تصور|سوچیں|आप|तुम|कल्पना/i,
  rule: /\b(nothing|no one|nobody|never|always|every|the rule|almost nothing|no animal|none)\b|کبھی نہیں|کوئی نہیں|کچھ نہیں|ہمیشہ|कभी नहीं|कोई नहीं|कुछ नहीं|हमेशा/i,
  brk: /\b(except|but|until|then one|and yet|yet)\b|لیکن|مگر|سوائے|پھر|लेकिन|मगर|सिवाय|फिर/i,
  myth: /\b(most people|you'd think|you would think|you might think|you probably think|everyone (thinks|knows|assumes)|the usual answer|textbooks? say|we were told|you were told)\b|زیادہ تر لوگ|اکثر لوگ|سمجھتے ہیں|ज़्यादातर लोग|ज्यादातर लोग|सोचते हैं/i,
  question: /[?\u061F\uFF1F]/,
};
export const NAMES = { you: 'puts the viewer there', rule: 'states a rule', brk: 'breaks it', myth: 'knocks down the usual answer', question: 'asks the question' };

// "in this video", "we'll see…", "the last thing we find…": talking about the video instead of showing it
const AHEAD = [
  /\b(in|by the end of|later in) this (video|episode|story)\b|\bstay (with me )?(until|till|to) the end\b|\bcoming up\b|\balong the way\b|\bhere's what (we'll|we will|we're going to)\b/i,
  /\b(we'll|we will|we're going to|we are going to|let's) (\w+ ){0,2}(see|look|explore|cover|find|meet|visit|learn|discover|talk|go|walk|travel|drain|count|follow|start with)\b/i,
  /\bthe (last|final|strangest|biggest) (thing|one|stop|place) (we|you)('ll| will)? (find|see|meet|reach|visit)\b/i,
  /اس ویڈیو میں|آخر تک (دیکھ|رک|ساتھ)|آگے چل کر|ہم (\S+ ){0,6}(دیکھیں|جانیں|کریں|چلیں|جائیں|ڈھونڈیں|سمجھیں) ?گے|آخر میں جو|سب سے آخر میں/,
  /इस वीडियो में|अंत तक|आगे चलकर|हम (\S+ ){0,6}(देखेंगे|जानेंगे|करेंगे|चलेंगे|जाएंगे|जाएँगे|समझेंगे)|आखिर में जो|आख़िर में जो/,
  /\b(is|iss) video (mein|me)\b|\baakhir tak\b|\baakhir (mein|me) jo\b|\bhum (\w+ ){0,6}(dekhenge|dekhein ?ge|jaanenge|karenge|karein ?ge|chalenge|jayenge)\b/i,
];
// stops in a row, in a line about what is coming: "We'll go… Past a canyon. Past a pile of mud." / "…سے آگے … سے آگے"
function stops(v) {
  const starts = {}; for (const s of v.split(/[.!?;\u06D4\u061F\u0964]+/)) { const m = s.trim().match(/^(?:then |and )?(past|through|under|into|down to|across|over)\b/i); if (m) starts[m[1].toLowerCase()] = (starts[m[1].toLowerCase()] || 0) + 1; }
  return Math.max(0, ...Object.values(starts), (v.match(/سے آگے/g) || []).length, (v.match(/से आगे/g) || []).length);
}
export function looksAhead(line) { const v = plain(line); return !AHEAD.some(r => r.test(v)) ? null : stops(v) >= 2 ? 'a list of stops' : 'says what is coming'; }

/** lines: [{ id, vo, start, dur, beat, opens }] in order. One short tease is fine; seconds of it are not. */
export function checkOpening(lines, { wide = false } = {}) {
  const span = wide ? 50 : 15, early = lines.filter(x => x.vo && x.start < span);
  if (early.length < 2) return null;
  const got = {};
  early.forEach((x, k) => { const v = plain(x.vo);
    for (const b of [].concat(x.beat || [])) got[b === 'break' ? 'brk' : b] = true;
    for (const b of Object.keys(CUE)) if (CUE[b].test(v) && (b !== 'brk' || got.rule || k > 0)) got[b] = true;
    if (x.opens) got.question = true; });
  const have = Object.keys(NAMES).filter(b => got[b]), miss = Object.keys(NAMES).filter(b => !got[b]), need = wide ? 4 : 3;
  const ahead = early.map(x => ({ id: x.id, why: looksAhead(x.vo), dur: x.dur || 0, start: x.start, vo: plain(x.vo) })).filter(x => x.why);
  const secs = ahead.reduce((a, x) => a + x.dur, 0), limit = wide ? 6 : 3;
  const listed = ahead.some(x => x.why === 'a list of stops') || (ahead.length >= 2 && secs > limit);
  return { span, have, miss, need, recipe: have.length >= need, labelled: early.some(x => x.beat), ahead, secs: +secs.toFixed(1), clear: !listed };
}
export const weak = c => !!c && (!c.recipe || !c.clear);
export function explain(c) {
  const q = x => `${x.id} (${x.start.toFixed(0)} s): "${x.vo.slice(0, 70)}${x.vo.length > 70 ? '…' : ''}"`;
  return [
    { ok: c.recipe, rule: 'Opening follows the story recipe', detail: `${c.have.length}/5 in the first ${c.span} s: ${c.have.map(b => NAMES[b]).join(', ') || 'none'}${c.labelled ? '' : ' (a rough guess from cue words; label scenes with "beat")'}`,
      fix: `add: ${c.miss.map(b => NAMES[b]).join(', ')} (references/story-engine.md, "The opening recipe")` },
    { ok: c.clear, rule: 'Opening starts the story', detail: c.clear ? (c.ahead.length ? `one short look ahead (${c.ahead[0].id}), then the story` : 'no list of what is coming') : `${c.secs.toFixed(0)} s spent on what is coming: ${c.ahead.slice(0, 3).map(q).join(' · ')}`,
      fix: 'cut those lines and go straight to the first thing that happens; keep at most one short tease' },
  ];
}

if (process.argv[1] && fs.existsSync(process.argv[1]) && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) {
  const proj = process.argv[2]; if (!proj || !fs.existsSync(path.join(proj, 'reel.json'))) { console.error('usage: node opening.mjs <project with a reel.json>'); process.exit(2); }
  const reel = JSON.parse(fs.readFileSync(path.join(proj, 'reel.json'), 'utf8')), wide = (reel.format?.width || 1080) > (reel.format?.height || 1920);
  let T = {}; try { T = JSON.parse(fs.readFileSync(path.join(proj, 'build', 'timings.json'), 'utf8')).scenes || {}; } catch { /* no voice yet: about 2.5 words a second */ }
  let t = 0; const lines = (reel.scenes || []).map(s => { const dur = T[s.id]?.duration ?? (s.vo ? String(s.vo).split(/\s+/).length / 2.5 : s.duration || 1), x = { ...s, start: t, dur }; t += dur + 0.3; return x; });
  // --gate (batch.mjs, before it pays for voice and art): only what the full render would stop, see render.mjs
  if (process.argv.includes('--gate')) {
    const made = fs.existsSync(path.join(proj, 'out')) && fs.readdirSync(path.join(proj, 'out')).some(f => f.endsWith('.mp4') && !f.endsWith('_preview.mp4'));
    if (!wide || t <= LONG_FROM || reel.opening_ok || made) { console.log('opening: not a new long video, or kept on purpose'); process.exit(0); }
  }
  const c = checkOpening(lines, { wide }); if (!c) { console.log('opening: fewer than two spoken lines, nothing to check'); process.exit(0); }
  for (const r of explain(c)) console.log(`${r.ok ? '✔' : '✘'} ${r.rule}: ${r.detail}${r.ok ? '' : '\n   → ' + r.fix}`);
  process.exit(weak(c) ? 1 : 0);
}
