#!/usr/bin/env node
/* Script check: read the narration before it is voiced (the cheapest place to fix a story) and point at the lines
   that lose viewers. English, Urdu and Hindi.

     node scriptcheck.mjs <project | reel.json> [--json]

   Notes, most useful first:
     hook          the first line, scored (hooks.mjs): weak hooks cost the most viewers
     fact pile     3+ sentences in a row that each carry a number, with no question or "you" between them
     no "you"      a long stretch that never speaks to the viewer (over ~40 s on a long video, ~15 s on a reel)
     flat stretch  a long stretch where no line leaves a question open (hooks.mjs loops)
     answered      a question answered in the very next sentence: let it hang (a detail or a scene between)
     same rhythm   5 sentences in a row of nearly the same length: vary them (a 3-word line lands hard)
     long line     a sentence over ~26 words: split it
     stock phrase  phrases that sound written by a machine ("it's worth noting", "delve", "buckle up")
     ending        on a series part, the last line should open the next question
   Timings are estimated from word counts (about 2.6 words a second), so this runs before any audio exists. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { scoreHook, langOf, numbersIn, talksToYou, questionChain, lineOpens } from './hooks.mjs';

const STOCK = {
  en: ['it is worth noting', "it's worth noting", 'it is important to note', "it's important to note", 'interestingly', 'fascinatingly',
    'in conclusion', 'delve', 'tapestry', 'a testament to', "in today's world", 'buckle up', "let's dive", 'dive into', 'mind-blowing',
    'nestled', 'little did they know', 'imagine a world', 'what if i told you', 'stay tuned', 'without further ado', 'game-changer',
    'the answer may surprise you', 'you won\'t believe'],
  ur: ['دلچسپ بات یہ ہے کہ', 'یہ بات قابل ذکر ہے', 'آخر میں', 'تو آئیے', 'بغیر کسی تاخیر کے', 'آپ یقین نہیں کریں گے'],
  hi: ['दिलचस्प बात यह है कि', 'यह ध्यान देने योग्य है', 'अंत में', 'तो चलिए', 'बिना किसी देरी के', 'आप यकीन नहीं करेंगे'],
};
const ANSWERS = /^(because|the answer|it'?s because|it was because|simple|the reason|that's because|کیونکہ|اس کی وجہ|وجہ یہ|جواب|क्योंकि|इसकी वजह|वजह यह|जवाब)/iu;
const sentences = t => String(t || '').replace(/\s+/g, ' ').trim().split(/(?<=[.!?؟۔।])\s+/u).map(x => x.trim()).filter(Boolean);
const words = t => String(t).split(/\s+/).filter(Boolean).length;
const clip = (t, n = 90) => (t = String(t)).length > n ? t.slice(0, n - 1) + '…' : t;
const mmss = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const hasNum = (t, lang) => lang === 'ur' || lang === 'hi' ? numbersIn(t, lang).n > 0
  : /\d/.test(t) || /\b(hundred|thousand|million|billion|trillion|dozen|half|twice|three times|ten times)\b/i.test(t);

export function checkScript(reel) {
  const scenes = (reel.scenes || []).filter(s => String(s.vo || '').trim() && s.visual?.type !== 'endcard');
  const wide = (+reel.format?.width || 1080) > (+reel.format?.height || 1920);
  const all = scenes.map(s => s.vo).join(' '), lang = langOf(all) || 'en';
  const wps = lang === 'en' ? 2.6 : 2.4;
  // one row per sentence, with the scene it belongs to and an estimated start time
  const S = []; let t = 0;
  for (const sc of scenes) for (const x of sentences(sc.vo)) { S.push({ id: sc.id, text: x, t, n: words(x), q: /[?؟]\s*$/u.test(x) }); t += words(x) / wps; }
  const total = t, notes = [];
  const note = (kind, where, text, fix, weight) => notes.push({ kind, where, text: text ? clip(text) : '', fix, weight });
  if (!S.length) return { lang, total, notes, sentences: 0 };

  // hook: the first line carries the most weight
  // the opening thought: sentences up to ~8 words ("Ohio, 1875." alone is a dateline, not the hook)
  let hookLine = S[0].text; for (let i = 1; i < S.length && words(hookLine) < 8 && S[i].id === S[0].id; i++) hookLine += ' ' + S[i].text;
  const hk = scoreHook(hookLine, { long: wide, lang });
  if (hk.verdict < 72) note('hook', `${S[0].id} 0:00`, hookLine, `${hk.band} hook (${hk.verdict}/100). ${hk.fix || 'Open on a concrete, strange detail and leave the question open.'} (node scripts/hooks.mjs score "…" tries rewrites)`, hk.verdict < 55 ? 100 : 70);

  // fact pile: numbers back to back with nothing for the viewer to hold on to
  for (let i = 0; i < S.length;) {
    let j = i; while (j < S.length && hasNum(S[j].text, lang) && !S[j].q && !talksToYou(S[j].text, lang)) j++;
    if (j - i >= 3) note('fact pile', `${S[i].id} ${mmss(S[i].t)}`, S[i].text, `${j - i} sentences of numbers in a row. Keep the one that matters, turn one into a question, or compare it to something human-sized.`, 60);
    i = Math.max(j, i + 1);
  }
  // no "you": long stretches the viewer is only told things
  const gapMax = wide ? 40 : 15, gaps = []; let last = 0, lastI = 0;
  for (let i = 0; i <= S.length; i++) {
    const at = i < S.length ? S[i].t : total;
    if (i === S.length || talksToYou(S[i].text, lang) || S[i].q) {
      if (at - last > gapMax) { const where = `${S[lastI].id} ${mmss(last)}–${mmss(at)}`, txt = S[lastI].text, secs = Math.round(at - last);
        gaps.push(() => note('no "you"', where, txt, `${secs} s without speaking to the viewer or asking anything. Put them in it once: "you'd hear it before you saw it".`, 50)); gaps[gaps.length - 1].len = secs; }
      last = at; lastI = Math.min(i, S.length - 1);
    }
  }
  gaps.sort((p, q) => q.len - p.len).slice(0, 2).forEach(g => g());      // the two longest are enough to act on
  // open questions: hooks.mjs judges which lines leave one open
  const qc = questionChain(scenes.map(s => ({ ...s })), { wps });
  const cap = wide ? 30 : 12;
  if (qc.judged && qc.flat?.secs > cap) note('flat stretch', `${qc.flat.ids[0]} ~${mmss(qc.flat.from || 0)}`, scenes.find(s => s.id === qc.flat.ids[0])?.vo, `about ${Math.round(qc.flat.secs)} s (${qc.flat.ids.join(', ')}) where no line leaves a question open. Give one of them a detail that makes viewers ask "wait, why?".`, 55);
  // a question answered at once
  for (let i = 0; i < S.length - 1; i++) if (S[i].q && ANSWERS.test(S[i + 1].text)) note('answered', `${S[i].id} ${mmss(S[i].t)}`, S[i].text + ' ' + S[i + 1].text, 'the answer comes in the next breath. Let the question hang: a detail, a scene or a "but first" between them.', 45);
  // rhythm: five sentences of near-equal length
  let flagged = 0;
  for (let i = 0; i + 5 <= S.length && flagged < 3; i++) {
    const w = S.slice(i, i + 5).map(x => x.n), m = w.reduce((a, b) => a + b, 0) / 5;
    if (m >= 7 && w.every(x => Math.abs(x - m) <= 3)) { note('same rhythm', `${S[i].id} ${mmss(S[i].t)}`, S[i].text, `5 sentences of about ${Math.round(m)} words each. Break the pattern: a 3–5 word line after a long one lands hard.`, 30); flagged++; i += 4; }
  }
  // long lines
  for (const x of S) if (x.n > (lang === 'en' ? 26 : 30)) note('long line', `${x.id} ${mmss(x.t)}`, x.text, `${x.n} words in one breath. Split it where the meaning turns.`, 25);
  // stock phrases
  const stock = STOCK[lang] || STOCK.en;
  for (const x of S) { const lo = x.text.toLowerCase(), hit = stock.find(p => lo.includes(p)); if (hit) note('stock phrase', `${x.id} ${mmss(x.t)}`, x.text, `"${hit}" sounds written by a machine. Say the thing itself.`, 35); }
  // ending: a series part should open the next question
  const endOpen = lineOpens(scenes[scenes.length - 1]).open;
  if ((reel.series || reel.part || reel.next) && endOpen === false) note('ending', scenes[scenes.length - 1].id, scenes[scenes.length - 1].vo, 'the last line closes everything; for a series part, end on the question the next part answers.', 40);
  notes.sort((a, b) => b.weight - a.weight);
  return { lang, total: +total.toFixed(1), sentences: S.length, hook: { score: hk.verdict, line: hookLine }, notes };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const a = process.argv.slice(2), p = path.resolve(a.find(x => !x.startsWith('--')) || '.');
  const f = fs.existsSync(p) && fs.statSync(p).isDirectory() ? path.join(p, 'reel.json') : p;
  if (!fs.existsSync(f)) { console.log(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('*/')[0].replace('/*', '').trim()); process.exit(0); }
  const r = checkScript(JSON.parse(fs.readFileSync(f, 'utf8').replace(/^﻿/, '')));
  if (a.includes('--json')) { console.log(JSON.stringify(r, null, 1)); process.exit(0); }
  console.log(`Script check: ${r.sentences} sentences, about ${mmss(r.total)} spoken (${r.lang}) · hook ${r.hook?.score ?? '–'}/100`);
  if (!r.notes.length) console.log('  no notes: the script reads well on these checks');
  r.notes.forEach((n, i) => console.log(`\n${i + 1}. ${n.kind.toUpperCase()}  ${n.where}${n.text ? `\n   "${n.text}"` : ''}\n   → ${n.fix}`));
  if (r.notes.length > 3) console.log(`\nFix the first three before voicing; the rest are smaller.`);
}
