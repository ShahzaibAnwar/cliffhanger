#!/usr/bin/env node
/* One-command language versions.
     node localize.mjs <source-project> --lang ur --lines lines.ur.json [--out <dir>] [--voice <elevenlabs id>] [--brand brand.json] [--tts tts.ur.json]

   lines.<lang>.json (Claude writes it):  { "<scene id>": { "vo": "...", "roman": "...", "cues": { "frozen": "جم" } }, ... }
   Another channel or brand: a top-level "reel" block is merged into reel.json (brand, series, cover, css, look,
   subtitles…), and each scene can replace its own text: "headline", "section", "chapter", "visual" (merged: end card
   kicker/title/next…), "overlays" (by position: [{ "text": "…" }, {}, { "kicker": "…", "text": "…" }] or { "2": {…} }; false leaves one out),
   and "beats": [{ "headline": …, "overlays": […], "visual": {…} }, …] (by position) for the text inside beats.
   "pad" / "min" set a scene's tail and minimum length for this language; "world" its world (centred chapter cards on a
   light world move to the dark "void" one unless the lines file sets it). Scenes with no narration (play-along
   holds) take the same text keys without a "vo".
   --brand brand.json: the same as a "reel" block, kept in one file per channel (lines' own "reel" block wins).
   --tts tts.ur.json: { "<scene id>": "<the line with aerab>" } → each scene's vo_tts (what the voice reads; captions
   keep vo). Each is checked to strip back to the same words as vo. Urdu / Arabic / Persian lines without aerab are
   listed (homographs like جلد, jild / jald, get misread).
   - vo:    the spoken line in the target language (native script; English terms in Latin are fine)
   - roman: optional romanised line → out/<slug>-roman.srt
   - cues:  optional, English cue word → target word. Cue words you don't map are placed automatically at the
            same relative position in the line ("vo:0.42"), using the source voiceover's word timings.
   Visuals, art (and AI images in art/gen) are copied unchanged; headlines stay as they are.
   Voice: --voice, else the series' voice for this language (series.json in the destination's workspace, then the
   source's), else your default. */
import fs from 'node:fs';
import path from 'node:path';
import { loadSettings } from './settings-lib.mjs';
import { isLightWorld } from './world-tone.mjs';

const a = process.argv.slice(2), opt = (n, d) => { const i = a.indexOf('--' + n); return i >= 0 ? a[i + 1] : d; };
const src = path.resolve(a.find(x => !x.startsWith('--')) || '.');
const lang = opt('lang'); const linesPath = opt('lines');
if (!lang || !linesPath) { console.error('usage: node localize.mjs <source-project> --lang ur --lines lines.ur.json [--out dir] [--voice id]'); process.exit(1); }
const LANG = { ur: 'Urdu/Hindi', hi: 'Hindi', ar: 'Arabic', es: 'Spanish', fr: 'French', tr: 'Turkish', bn: 'Bengali', pa: 'Punjabi', en: 'English' };
const EDGE = { ur: 'ur-PK-AsadNeural', hi: 'hi-IN-MadhurNeural', ar: 'ar-SA-HamedNeural', es: 'es-MX-JorgeNeural', fr: 'fr-FR-HenriNeural', tr: 'tr-TR-AhmetNeural', bn: 'bn-BD-PradeepNeural', en: 'en-US-AndrewMultilingualNeural' };

const read = p => JSON.parse(fs.readFileSync(p, 'utf8').replace(/^﻿/, ''));
const reel = read(path.join(src, 'reel.json'));
const lines = read(path.resolve(linesPath));
const isObj = o => o && typeof o === 'object' && !Array.isArray(o);
const merge = (a, b) => { if (!isObj(a) || !isObj(b)) return b; const o = { ...a }; for (const [k, v] of Object.entries(b)) o[k] = isObj(v) && isObj(a[k]) ? merge(a[k], v) : v; return o; };
// a scene's "visual" in the lines file: arrays of items (notepad lines, timeline items, bar rows) merge by position like
// overlays, so [{ "text": "…" }, {}, { "label": "…" }] changes only the text and keeps each item's "at" cue; a list of
// plain strings still replaces the whole list
const mergeVis = (a, b) => {
  if (Array.isArray(a) && Array.isArray(b) && (a.some(isObj) || b.some(isObj)))
    return [...a.map((x, i) => (i >= b.length || b[i] == null || (isObj(b[i]) && !Object.keys(b[i]).length) ? x : isObj(x) && isObj(b[i]) ? mergeVis(x, b[i]) : b[i])), ...b.slice(a.length)];
  if (!isObj(a) || !isObj(b)) return b;
  const o = { ...a }; for (const [k, v] of Object.entries(b)) o[k] = (isObj(v) || Array.isArray(v)) && a[k] !== undefined ? mergeVis(a[k], v) : v; return o;
};
// an overlay's list (checklist items): the translated list decides how many there are, but each one keeps the source item's
// "at" and "mark" unless it sets its own. Without this a red cross came back as a green tick in the translation
const mergeOv = (a, b) => {
  if (!isObj(a) || !isObj(b)) return b;
  const item = (x, v) => !isObj(x) || x.text === undefined ? v : isObj(v) ? { ...x, ...v } : typeof v === 'string' ? { ...x, text: v } : v;
  const o = merge(a, b); for (const [k, v] of Object.entries(b)) if (Array.isArray(v) && Array.isArray(a[k])) o[k] = v.map((x, i) => item(a[k][i], x));
  return o;
};
// channel / brand changes: --brand file, then lines' own "reel" block (a scene can't be called "reel" then)
const brandFile = opt('brand'), reelBlock = isObj(lines.reel) && !reel.scenes.some(s => s.id === 'reel') ? lines.reel : null;
const changed = [];
for (const b of [brandFile ? read(path.resolve(brandFile)) : null, reelBlock]) if (b) { Object.assign(reel, merge(reel, b)); changed.push(...Object.keys(b)); }
if (reelBlock) delete lines.reel;
const timings = fs.existsSync(path.join(src, 'build', 'timings.json')) ? read(path.join(src, 'build', 'timings.json')).scenes : {};
const out = path.resolve(opt('out', path.join(path.dirname(src), `${reel.slug || path.basename(src)}-${lang}`)));

// voice for this language: --voice, else the series' voice in the destination workspace (a new channel), then the source's
let voiceId = opt('voice'), voiceFrom = voiceId ? '--voice' : '';
if (!voiceId && reel.series?.name) for (const ws of [...new Set([path.dirname(out), path.dirname(src)])]) {
  const sj = path.join(ws, 'series.json');
  const v = fs.existsSync(sj) ? read(sj).series?.[reel.series.name]?.voices?.[lang]?.voice_id : null;
  if (v) { voiceId = v; voiceFrom = `series "${reel.series.name}" in ${sj}`; break; }
}
if (!voiceId) { voiceId = loadSettings().voice?.elevenlabs?.default_voice_id || reel.voice?.elevenlabs?.voice_id; voiceFrom = 'your default voice (no series voice for this language: pass --voice, or add one to series.json)'; }

const norm = w => String(w).toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}']+/gu, '');
function autoPos(sceneId, vo, word) {                 // relative position of an English cue word in its line
  const T = timings[sceneId];
  const n = norm(word);
  if (T?.words?.length) {
    const w = T.words.find(x => { const m = norm(x.w); return m === n || (n.length >= 3 && m.startsWith(n)) || (m.length >= 4 && n.startsWith(m)); });
    if (w) return Math.max(0, Math.min(0.98, w.s / T.duration));
  }
  const toks = String(vo || '').split(/\s+/); const i = toks.findIndex(t => norm(t).startsWith(n));
  return i >= 0 ? i / Math.max(1, toks.length) : 0.4;
}
let explicit = 0, auto = 0, overridden = 0;
const missing = [], warnings = [], noAerab = [], earlyPunch = [], srcById = {}, darkCards = [];
let addedBeats = 0;
const estimate = [], srcCues = {};
const TTS = opt('tts') ? read(path.resolve(opt('tts'))) : {};
const norm2 = w => String(w).toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, '');   // the engine's word match
for (const s of reel.scenes) {
  const L = lines[s.id];
  srcById[s.id] = s.vo; srcCues[s.id] = JSON.parse(JSON.stringify({ actors: s.actors || [], beats: s.beats || [], overlays: s.overlays || [] }));
  if (!L) { if (s.vo) missing.push(s.id); continue; }
  const srcVo = s.vo; const cmap = Object.fromEntries(Object.entries(L.cues || {}).map(([k, v]) => [k.toLowerCase(), v]));
  const remap = o => {
    if (Array.isArray(o)) return o.map(remap);
    if (o && typeof o === 'object') return Object.fromEntries(Object.entries(o).map(([k, v]) => [k, remap(v)]));
    if (typeof o === 'string' && o.startsWith('word:')) {
      const m = o.match(/^word:(.+?)([+-]\d*\.?\d+)?$/); const w = m[1], off = m[2] || '';
      if (cmap[w.toLowerCase()]) { explicit++; return `word:${cmap[w.toLowerCase()]}${off}`; }
      auto++; return `vo:${autoPos(s.id, srcVo, w).toFixed(3)}${off}`;
    }
    return o;
  };
  for (const k of ['headline_at', 'punch_at', 'visual', 'overlays', 'sfx', 'ambience', 'beats', 'subtitles', 'camera', 'actors', 'footage']) if (s[k] !== undefined) s[k] = remap(s[k]);
  // cues inside the lines file's own visual / overlays / beats: a word that is in the translated line stays as it is
  // ("word:چار+0.25", "word:قریب#2"); a source-language word ("word:four", copied from reel.json) is mapped like above
  const inTarget = w => { const n = norm2(String(w).replace(/#\d+\s*$/, '')); return !!n && String(L.vo || '').split(/\s+/).some(t => { const m = norm2(t); return m && (m === n || (m.startsWith(n) && n.length >= 3)); }); };
  const remapL = o => {
    if (Array.isArray(o)) return o.map(remapL);
    if (isObj(o)) return Object.fromEntries(Object.entries(o).map(([k, v]) => [k, remapL(v)]));
    if (typeof o === 'string' && o.startsWith('word:')) { const m = o.match(/^word:(.+?)([+-]\d*\.?\d+)?$/); return m && inTarget(m[1]) ? o : remap(o); }
    return o;
  };
  // a hold scene with no narration (a play-along word list, a think pause): only its text changes
  const silent = !s.vo && L.vo == null;
  if (!silent) { s.vo = L.vo; if (L.roman) s.vo_roman = L.roman; else delete s.vo_roman; }
  const tts = TTS[s.id] ?? L.vo_tts;
  if (tts) {
    s.vo_tts = tts;
    // the marked line must say the same words as vo: strip aerab, tatweel and punctuation, then compare word by word
    const bare = t => String(t).replace(/[\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g, '').normalize('NFC').split(/\s+/).map(w => w.replace(/[^\p{L}\p{N}]+/gu, '')).filter(Boolean);
    const A = bare(L.vo), B = bare(tts);
    const k = A.findIndex((w, i) => w !== B[i]);
    if (k >= 0 || A.length !== B.length) { const i = k >= 0 ? k : Math.min(A.length, B.length); warnings.push(`${s.id}: vo_tts doesn't match vo at word ${i + 1}: "${A[i] ?? '(end)'}" in vo, "${B[i] ?? '(end)'}" in vo_tts (fine if respelled on purpose for the voice; otherwise a word is missing or changed)`); }
  } else delete s.vo_tts;
  if (['ur', 'ar', 'fa'].includes(lang) && /[\u0600-\u06FF]/.test(s.vo_tts || L.vo) && !/[\u064B-\u0652\u0670]/.test(s.vo_tts || L.vo)) noAerab.push(s.id);
  // text the viewer reads, for this language / channel: the scene, and each of its beats ("beats": [{…}, {…}] by position)
  const applyText = (tgt, Lx, where) => {
    // pad / min: a translated line often says its cue word later, so the scene may need a longer tail in this language
    for (const k of ['headline', 'section', 'chapter', 'punch_at', 'headline_static', 'pad', 'min', 'world']) if (Lx[k] !== undefined) { tgt[k] = remapL(Lx[k]); overridden++; }
    if (isObj(Lx.visual)) { tgt.visual = mergeVis(tgt.visual || {}, remapL(Lx.visual)); overridden++; }
    if (Lx.overlays) {
      const ov = Array.isArray(tgt.overlays) ? tgt.overlays : [];
      const ent = Array.isArray(Lx.overlays) ? Lx.overlays.map((v, i) => [i, v]) : Object.entries(Lx.overlays).map(([i, v]) => [+i, v]);
      const drop = new Set();
      for (const [i, v] of ent) if (v === false || (isObj(v) && Object.keys(v).length)) {
        if (!ov[i]) { warnings.push(`${where}: overlay ${i} doesn't exist (it has ${ov.length})`); continue; }
        if (v === false) drop.add(i); else ov[i] = mergeOv(ov[i], remapL(v));           // false: leave that overlay out
        overridden++;
      }
      if (drop.size) tgt.overlays = ov.filter((_, i) => !drop.has(i));
    }
  };
  // numbers and labels the translation may break: meter / counter units, and "labels" lists ("A|B") on 3D bars and clips
  const scan = (o, p = '', out = { units: {}, labels: {} }) => {
    if (Array.isArray(o)) o.forEach((v, i) => scan(v, p + '/' + i, out));
    else if (isObj(o)) for (const [k, v] of Object.entries(o)) {
      if (k === 'unit' && (o.type === 'meter' || o.type === 'counter')) out.units[p] = String(v);
      else if (k === 'labels' && (typeof v === 'string' || Array.isArray(v))) out.labels[p] = (Array.isArray(v) ? v : String(v).split('|')).map(String);
      else scan(v, p + '/' + k, out);
    }
    return out;
  };
  const before = scan({ v: s.visual, o: s.overlays, b: s.beats });
  applyText(s, L, s.id);
  if (Array.isArray(L.beats)) L.beats.forEach((Lb, i) => {
    if (!isObj(Lb) || !Object.keys(Lb).length) return;
    if (!s.beats?.[i]) {        // a new beat for this language (translations run longer): needs "at" and a "visual"
      const n = s.beats?.length || 0;
      if (i === n && Lb.at != null && isObj(Lb.visual) && Object.keys(Lb.visual).length) { (s.beats = s.beats || []).push(remapL(Lb)); addedBeats++; return; }
      warnings.push(`${s.id}: beat ${i} doesn't exist (the scene has ${n})${i === n ? '; a new beat needs "at" and a "visual"' : ''}`); return;
    }
    applyText(s.beats[i], Lb, `${s.id} beat ${i}`);
  });
  const after = scan({ v: s.visual, o: s.overlays, b: s.beats }), sig = u => (String(u).match(/[\d+%]/g) || []).join('');
  for (const [p, u0] of Object.entries(before.units)) { const u1 = after.units[p];
    if (u1 != null && u1 !== u0 && sig(u0) && sig(u1) !== sig(u0)) warnings.push(`${s.id}: unit "${u0}" became "${u1}" (${p.replace(/^\//, '')}): the counter loses "${sig(u0)}", so the number reads wrong; keep the digits and "+" in the unit ("${u0.replace(/[^\d,.+%]+/g, '').trim()} …")`); }
  for (const [p, l1] of Object.entries(after.labels)) { const l0 = before.labels[p] || [], long = l1.filter((x, i) => x !== l0[i] && x.trim().length > 12);
    if (long.length) warnings.push(`${s.id}: label${long.length > 1 ? 's' : ''} ${long.map(x => `"${x}"`).join(', ')} over 12 letters (${p.replace(/^\//, '')}): bar labels this long run into each other; use a word or two`); }
  // a centred chapter card keeps the source's world: on a light one the red line is hard to read in any language
  if (s.chapter && s.headline && s.headline_style === 'center' && L.world === undefined && isLightWorld(s.world, reel.world)) {
    s.world = { preset: 'void', colors: null, ground: [], weather: false, front: false, caustics: false }; darkCards.push(s.id); }
  if (silent) continue;
  // verb-final languages (Urdu, Hindi…) often say the punch word at the end of the line: without punch_at, line 1
  // of the headline would sit alone until then. Show the punch line early unless the lines file decides.
  const HL = Array.isArray(s.headline) ? s.headline : null, ai = s.accent_line != null ? s.accent_line : 1;
  if (HL && HL.length >= 2 && HL[ai] && s.punch_at == null && !s.headline_static) {
    const vt = String(L.vo).split(/\s+/).filter(Boolean).map(norm2), first = norm2(String(HL[ai]).split(/\s+/)[0]);
    const at = first ? vt.findIndex(m => m && (m === first || (m.startsWith(first) && first.length >= 3) || (first.startsWith(m) && m.length >= 4))) : -1;
    if (at >= 0 && at / Math.max(1, vt.length) > 0.5) { s.punch_at = 0.6; earlyPunch.push(s.id); }
  }
  // a cue must point at one place: the engine takes the cue's first word and the first spoken word that matches it
  const toks = String(L.vo).split(/\s+/).filter(Boolean), tn = toks.map(norm2);
  const hits = w => { const n = norm2(w); return n ? tn.map((m, i) => (m && (m === n || (m.startsWith(n) && n.length >= 3) || (n.startsWith(m) && m.length >= 4)) ? i : -1)).filter(i => i >= 0) : []; };
  for (const [k, v0] of Object.entries(L.cues || {})) {
    const oc = String(v0).match(/#(\d+)\s*$/), v = oc ? String(v0).slice(0, oc.index) : String(v0);   // "قریب#2": its 2nd occurrence
    const words = v.split(/\s+/).filter(Boolean), first = words[0], h = hits(first);
    const better = words.find(w => hits(w).length === 1);
    if (!h.length) warnings.push(`${s.id}: cue "${k}" → "${v0}" isn't in the line, so it falls back to 40% of the scene`);
    else if (oc && +oc[1] > h.length) warnings.push(`${s.id}: cue "${k}" → "${v0}": "${first}" is said only ${h.length} time(s), so the last one is used`);
    else if (h.length > 1 && !oc) {
      // which occurrence did the English word mean? the one at about the same place in the line. Quiet when that's the first.
      const rel = autoPos(s.id, srcVo, k), near = h.reduce((b, i) => (Math.abs(i / toks.length - rel) < Math.abs(b / toks.length - rel) ? i : b), h[0]);
      if (near !== h[0]) warnings.push(`${s.id}: cue "${k}" → "${v0}" matches ${h.map(i => `"${toks[i]}" (word ${i + 1})`).join(' and ')}; the first one wins, but "${k}" sits nearer word ${near + 1}: write "${first}#${h.indexOf(near) + 1}" to use that one${better && better !== first ? `, or map it to "${better}"` : ''}`);
    }
  }
  // length before voicing: the source line's duration × how much longer the translation is. Words alone overshoot
  // (Urdu has many short words) and letters alone undershoot; their average was within ~2% on three Urdu twins.
  const T = timings[s.id], letters = t => (String(t || '').match(/\p{L}/gu) || []).length;
  const sw = String(srcVo || '').split(/\s+/).filter(Boolean).length, tw = toks.length, sl = letters(srcVo), tl = letters(L.vo);
  if (T?.duration && sw && tw && sl && tl) {
    const CUT = new Set(['lens', 'stamp', 'chip', 'callout', 'art', 'labfile', 'terminal', 'counter', 'tag']);
    const pieces = 1 + (s.beats?.length || 0) + (s.overlays || []).filter(o => CUT.has(o.type) && o.at != null && o.at !== 0).length;
    // actors that come, move or leave on a cue change the picture too: the longest stretch between changes is what counts
    const O = srcCues[s.id], at = v => { if (typeof v === 'number') return v / T.duration; const m = String(v ?? '').match(/^(word|vo):(.+?)(?:#\d+)?([+-]\d*\.?\d+)?$/); return m ? (m[1] === 'vo' ? +m[2] : autoPos(s.id, srcVo, m[2])) + (+m[3] || 0) / T.duration : NaN; };
    const cuts = [].concat(O.actors).flatMap(x => [x.at, x.until, x.exit_at, ...[].concat(x.path || []).map(p => p && p.at)]).concat(O.beats.map(b => b.at), O.overlays.filter(o => CUT.has(o.type)).map(o => o.at)).map(at).filter(v => v > 0.08 && v < 0.96).sort((p, q) => p - q);
    const gap = cuts.length ? Math.max(...[...cuts, 1].map((v, i) => v - (i ? cuts[i - 1] : 0))) : 1;
    estimate.push({ id: s.id, src: T.duration, est: T.duration * (tw / sw + tl / sl) / 2, pieces: Math.max(pieces, 1 / gap), shown: Math.max(pieces, cuts.length + 1), hold: !!s.hold });
  }
}
if (missing.length) {                 // name them, and spot a translation that still holds a line the source split off
  const sent = t => String(t || '').split(/[.!?؟۔।]+/).map(x => x.trim()).filter(Boolean).length;
  console.error(`Missing lines for ${missing.length} scene(s) in ${path.basename(linesPath)}:`);
  for (const id of missing) {
    const i = reel.scenes.findIndex(x => x.id === id), src = reel.scenes[i], prev = reel.scenes[i - 1], Lp = prev && lines[prev.id];
    let hint = '';
    if (Lp && sent(Lp.vo) > sent(srcById[prev.id])) hint = `
     "${prev.id}" in the lines file has ${sent(Lp.vo)} sentences where the source has ${sent(srcById[prev.id])}: the source split that line, so move the sentence that matches "${String(src.vo).slice(0, 30)}" into "${id}"`;
    console.error(`   - ${id}: "${String(src.vo).slice(0, 60)}"${hint}`);
  }
  process.exit(1);
}

reel.slug = `${reel.slug || path.basename(src)}-${lang}`;
if (!changed.includes('title')) reel.title = `${reel.title} (${LANG[lang] || lang})`;
reel.voice = reel.voice || {};
reel.voice.elevenlabs = { ...(reel.voice.elevenlabs || {}), voice_id: voiceId, language_code: lang };
reel.voice.edge = { voice: EDGE[lang] || reel.voice.edge?.voice, rate: '+6%' };

fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, 'reel.json'), JSON.stringify(reel, null, 1) + '\n');
fs.copyFileSync(path.resolve(linesPath), path.join(out, `lines.${lang}.json`));
if (fs.existsSync(path.join(src, 'art'))) fs.cpSync(path.join(src, 'art'), path.join(out, 'art'), { recursive: true });
{ // the project's own sounds and clips outside art/ (an ambience in sfx/, a music track): the copy needs them too
  const seen = new Set(), walk = v => { if (Array.isArray(v)) return v.forEach(walk); if (v && typeof v === 'object') return Object.values(v).forEach(walk);
    if (typeof v !== 'string' || v.length > 260 || !/\.(wav|mp3|ogg|flac|m4a|aiff?|mp4|webm|mov|png|jpe?g|webp|svg)$/i.test(v) || /^(https?|data|file):|^@/.test(v) || path.isAbsolute(v)) return;
    const from = path.resolve(src, v), rel = path.relative(src, from), to = path.join(out, rel);
    if (rel.startsWith('..') || seen.has(rel) || !fs.existsSync(from)) return; seen.add(rel);
    if (!fs.existsSync(to)) { fs.mkdirSync(path.dirname(to), { recursive: true }); fs.copyFileSync(from, to); } };
  walk(reel);
}
const rows = reel.scenes.map((s, i) => `| ${i + 1} | ${s.vo || ''} | ${s.vo_roman || ''} | ${(s.headline || []).join(' / ') || 'end card'} |`);
fs.writeFileSync(path.join(out, 'script.md'), `# ${reel.title}\n\nBuilt from \`${path.basename(src)}\` with localize.mjs. Visuals and facts are identical to the source (see its facts.md).\nVoice: ElevenLabs ${voiceId} (${lang}).\n\n| # | spoken | roman | headline |\n|---|---|---|---|\n${rows.join('\n')}\n`);
// what the viewer still reads in the source's words (fine for names; otherwise translate it in lines.<lang>.json)
const kept = [];
for (const s of reel.scenes) {
  const L = lines[s.id] || {}, ov = L.overlays || {};
  if (s.headline && L.headline === undefined) kept.push(`${s.id} headline`);
  (s.overlays || []).forEach((o, i) => { if ((o.text || o.kicker) && !(isObj(ov[i]) && Object.keys(ov[i]).length)) kept.push(`${s.id} ${o.type}`); });
  if (s.visual?.type === 'endcard' && !isObj(L.visual)) kept.push(`${s.id} end card`);
  (s.beats || []).forEach((b, bi) => {
    const Lb = (Array.isArray(L.beats) && isObj(L.beats[bi]) ? L.beats[bi] : {}), bov = Lb.overlays || {};
    if (b.headline && Lb.headline === undefined) kept.push(`${s.id} beat ${bi} headline`);
    (b.overlays || []).forEach((o, i) => { if ((o.text || o.kicker) && !(isObj(bov[i]) && Object.keys(bov[i]).length)) kept.push(`${s.id} beat ${bi} ${o.type}`); });
  });
}
if (noAerab.length) warnings.push(`${noAerab.length} line(s) have no aerab (${noAerab.join(', ')}): homographs like جلد may be misread; give them vo_tts with zer/zabar/pesh (--tts tts.${lang}.json)`);
if (earlyPunch.length) console.log(`  punch line said late in ${earlyPunch.length} line(s) (${earlyPunch.join(', ')}): "punch_at": 0.6 shows it early (set "punch_at" or "headline_static" in lines.${lang}.json to choose)`);
if (darkCards.length) console.log(`  ${darkCards.length} chapter card(s) moved to the dark "void" world (${darkCards.join(', ')}): the red line is hard to read on a light one ("world" in lines.${lang}.json chooses)`);
if (addedBeats) console.log(`  ${addedBeats} new beat(s) from lines.${lang}.json`);
if (estimate.length) {        // flag the scenes likely to need a beat before spending a voice round-trip
  const wide = +(reel.format?.width || 1080) > +(reel.format?.height || 1920), cap = wide ? 8 : 5;
  const S = estimate.reduce((a, e) => a + e.src, 0), E = estimate.reduce((a, e) => a + e.est, 0);
  const long = estimate.filter(e => !e.hold && e.est / e.pieces > cap + 0.5).sort((a, b) => b.est / b.pieces - a.est / a.pieces);
  console.log(`  estimated voice length: ~${E.toFixed(0)} s (source ${S.toFixed(0)} s, ${E >= S ? '+' : ''}${Math.round((E / S - 1) * 100)}%), from the source's timing and the translation's length`);
  if (long.length) console.log(`  likely held over ${cap} s once voiced (${long.length}): ${long.slice(0, 10).map(e => `${e.id} ~${e.est.toFixed(1)} s / ${e.shown} visual${e.shown > 1 ? 's' : ''}${e.src / e.pieces > cap + 0.5 ? ' (long in the source too)' : ''}`).join(', ')}${long.length > 10 ? ', …' : ''}\n    → add a beat for them now in lines.${lang}.json ("beats": [ …, { "at": "word:<a word in the line>", "visual": {…} } ]), before voicing`);
}
if (warnings.length) { console.warn(`! ${warnings.length} warning(s):`); for (const w of warnings) console.warn('   - ' + w); }
console.log(`${out}\n  ${reel.scenes.length} scenes · cues: ${explicit} mapped by you, ${auto} placed automatically · ${overridden} text override(s)${changed.length ? ` · reel: ${[...new Set(changed)].join(', ')}` : ''}`);
console.log(`  voice ${voiceId}: ${voiceFrom}`);
if (kept.length) console.log(`  still in the source's words (${kept.length}): ${kept.slice(0, 12).join(', ')}${kept.length > 12 ? ', …' : ''}\n    → to change them: "headline" / "overlays" / "visual" on those scenes in lines.${lang}.json, a "reel" block for brand, series, cover`);
console.log(`  next: voiceover.py → (tighten) → render.mjs   (Roman subtitles are written automatically when lines have "roman")`);
