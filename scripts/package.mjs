#!/usr/bin/env node
/* Title + cover check: the title and the cover (thumbnail) text are read together in the feed, so they are checked
   as one pair before posting.

     node package.mjs <project>                          title from out/captions.md (YouTube block) or reel.json,
                                                         cover text from reel.json "cover" (or the cover scene's headline)
     node package.mjs <project> --title "..." --title "..."   rank several title options against the same cover
     node package.mjs <project> --thumb "TWO WORDS"      try another cover text
     node package.mjs <project> --query "why do we yawn" --query "hypnic jerk"
                                                         search test: the words people type must be in the title or the
                                                         first two description lines
     add --json for machine-readable output

   Rules: YouTube cuts titles near 60 characters in desktop search and near 40 on a phone's home feed (100 is the
   hard limit); the cover must not repeat the title's words (different words, same promise); 2–4 words on a cover
   (more turns into a grey smear at feed size); a number, name or date beats any adjective; no more than two
   all-caps words in a title. Rules adapted from youtube-agent-skill by Jake Schincariol (MIT). Nothing is
   posted or sent anywhere. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { classify, isEnglish } from './hooks.mjs';

const DESKTOP = 60, MOBILE = 40, HARD = 100;
const VAGUE = new Set('amazing incredible insane crazy huge massive ultimate best powerful secret revolutionary mindblowing epic perfect complete everything shocking unbelievable'.split(' '));
const STOP = new Set('the a an of for to in on and or is are was with your you my i this that it how what why when do does did can be at by from'.split(' '));
const words = t => (String(t).toLowerCase().match(/[\p{L}\p{N}']+/gu) || []);
const stem = w => w.replace(/'s$/, '').replace(/(ies)$/, 'y').replace(/(es|s)$/, '');
const readJson = p => { try { return JSON.parse(fs.readFileSync(p, 'utf8').replace(/^﻿/, '')); } catch { return null; } };

export function checkPair(title, thumb, { queries = [], description = '' } = {}) {
  const t = String(title || '').trim(), n = [...t].length, en = isEnglish(t);
  const issues = [], good = [], notes = [];
  if (n > HARD) issues.push(['length', `${n} characters: YouTube's hard limit is ${HARD}`]);
  else if (n > DESKTOP) issues.push(['length', `${n} characters: desktop search cuts near ${DESKTOP}`]);
  else good.push(`${n} characters, inside the ${DESKTOP}-character desktop cut`);
  if (n > MOBILE) { const head = [...t].slice(0, MOBILE).join('').replace(/\s+\S*$/, ''); notes.push(`a phone feed shows about "${head}…": check the subject survives`); }
  const caps = t.split(/\s+/).filter(w => w.replace(/[^\p{L}]/gu, '').length > 2 && w === w.toUpperCase() && /\p{Lu}/u.test(w));
  if (caps.length > 2) issues.push(['shouting', `${caps.length} all-caps words: two is the ceiling before it reads as spam`]);
  if (en) {
    const v = [...new Set(words(t).filter(w => VAGUE.has(w)))];
    if (v.length) issues.push(['vague', `${v.join(', ')}: swap for a number, a name or a date`]);
    const proper = t.split(/\s+/).slice(1).some(w => /^[A-Z][a-z]/.test(w));
    const f = classify(t);
    // a plain summary with no number/name is the weak title; a question or myth flip without one is the genre
    if (/\d/.test(t)) good.push('carries a number');
    else if (!proper) (f.hits ? notes.push('a number, name or year could make it sharper') : issues.push(['no-number', 'no number, date or name, and no hook shape: the most reliable single fix']));
    if (!words(t).slice(0, 3).some(w => !STOP.has(w))) issues.push(['front-load', 'the first three words are all filler: move the subject forward']);
    if (f.hits) good.push(`title formula: ${f.formula}`);
  }
  if (/[?؟？]\s*$/.test(t)) good.push('open question');
  if (thumb) {
    const th = [].concat(thumb).join(' ');
    const tw = new Set(words(t).filter(w => !STOP.has(w)).map(stem)), hw = words(th).filter(w => !STOP.has(w)).map(stem);
    const shared = [...new Set(hw.filter(w => tw.has(w)))];
    if (shared.length) issues.push(['duplicate', `the cover repeats the title on "${shared.join('", "')}": let the cover say what the title doesn't`]);
    else good.push('cover and title use different words');
    const nw = words(th).filter(w => w.length > 2 || !STOP.has(w)).length;     // "A", "OF" barely take space
    if (nw > 4) issues.push(['cover-length', `${nw} words on the cover: 2–4 read at feed size`]);
  }
  for (const q of queries) {
    const need = words(q).filter(w => !STOP.has(w)).map(stem), have = new Set(words(t + ' ' + description).map(stem));
    const miss = need.filter(w => !have.has(w));
    if (miss.length) issues.push(['search', `"${q}": ${miss.join(', ')} missing from the title and first two description lines`]);
    else good.push(`search words for "${q}" are up front`);
  }
  const score = Math.max(0, Math.min(100, 100 - 14 * issues.length + 4 * good.length));
  return { title: t, chars: n, thumb: thumb ? [].concat(thumb).join(' / ') : null, score, issues, good, notes };
}

// YouTube block of captions.md: **Title:** … and the first two lines of **Description:**
export function fromCaptions(md) {
  const block = (String(md).split(/^##\s+/m).find(b => /^youtube/i.test(b)) || '');
  const title = (block.match(/\*\*Title:\*\*\s*(.+)/) || [])[1]?.trim();
  const dm = block.match(/\*\*Description:\*\*\s*([\s\S]*?)(\n\s*\n|\n\*\*|$)/);
  const description = dm ? dm[1].split(/\r?\n/).map(s => s.trim()).filter(Boolean).slice(0, 2).join(' ') : '';
  return { title, description };
}
export function coverText(reel) {
  const cv = reel.cover || {};
  if (cv.text) return [].concat(cv.text);
  const scenes = reel.scenes || [];
  const cs = scenes.find(x => x.id === cv.scene) || scenes.find(x => x.visual && x.visual.type !== 'endcard') || scenes[0] || {};
  return cs.headline ? [].concat(cs.headline) : null;
}

function show(r) {
  console.log(`\n  "${r.title}"${r.thumb ? `   + cover "${r.thumb}"` : ''}\n  ${r.chars} chars   score ${r.score}/100`);
  for (const [k, m] of r.issues) console.log(`    ✘ ${k.padEnd(12)} ${m}`);
  for (const m of r.good) console.log(`    ✔ ${m}`);
  for (const m of r.notes) console.log(`    · ${m}`);
}

function isMain() { try { return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } }
if (process.argv[1] && isMain()) {
  const a = process.argv.slice(2), json = a.includes('--json');
  const all = k => a.flatMap((x, i) => (x === k && a[i + 1] != null ? [a[i + 1]] : []));
  const projArg = a.find((x, i) => !x.startsWith('--') && !['--title', '--thumb', '--query'].includes(a[i - 1]));
  if (!projArg && !all('--title').length) { console.log(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('*/')[0].replace('/*', '').trim()); process.exit(1); }
  const proj = projArg ? path.resolve(projArg) : null;
  const reel = proj ? readJson(path.join(proj, 'reel.json')) || {} : {};
  const cap = proj && fs.existsSync(path.join(proj, 'out', 'captions.md')) ? fromCaptions(fs.readFileSync(path.join(proj, 'out', 'captions.md'), 'utf8')) : {};
  const titles = all('--title').length ? all('--title') : [cap.title || reel.title].filter(Boolean);
  if (!titles.length) { console.error('No title found: pass --title "...", or write out/captions.md (YouTube block) first.'); process.exit(1); }
  const thumb = all('--thumb')[0] || coverText(reel);
  const rows = titles.map(t => checkPair(t, thumb, { queries: all('--query'), description: cap.description || '' })).sort((x, y) => y.score - x.score);
  if (json) { console.log(JSON.stringify(rows, null, 1)); process.exit(0); }
  if (!cap.title && !all('--title').length) console.log('  (no out/captions.md yet: checking reel.json "title")');
  rows.forEach(show);
  if (rows.length > 1) console.log(`\n  best: "${rows[0].title}" (${rows[0].score})`);
  console.log('');
}
