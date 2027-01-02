#!/usr/bin/env node
/* Cliffhanger renderer.
   node render.mjs <project-dir> [--stills] [--at 3.2,7] [--preview] [--no-audio] [--fps 30] [--quality 90] [--workers N]

   --stills    QA mode: one PNG per scene + contact sheet (seconds, not minutes)
   --at a,b    capture PNG frames at these absolute times
   --preview   half resolution, 15 fps — fast full-motion check
   --workers N parallel capture tabs (default: auto from CPU threads; settings render.workers)
   default     full render (1080x1920, or reel.format.width x height, e.g. 1920x1080) with mixed audio -> out/<slug>.mp4 + .srt + contact.jpg */
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { gpuPref, browserGpuArgs, pickEncoder as pickEncoderFor } from './gpu.mjs';
import { alignWords } from './align.mjs';
import { lintSvg, overflowProbe, overflowMessage } from './artlint.mjs';
// the hook panel is advice only: if hooks.mjs fails to load (e.g. mid-edit), skip the panel, never the render
import { gpuClaim, gpuOthers } from './gpu-share.mjs';
import { wrongTicks, lateCues, picturePace, samePicture, onWater, scanJumps, jumpRanges } from './picturecheck.mjs';
import { master } from './loudness.mjs';
import { lineupItems, sizeFromText } from './lineup.mjs';
import { isLightWorld } from './world-tone.mjs';
const SIZE_TIPS = [];                      // scenes that say a size but show no line-up (printed once, with the stills/render notes)
const HOOKS = await import('./hooks.mjs').catch(e => { console.warn(`  (hook panel skipped: hooks.mjs did not load: ${String(e.message || e).split('\n')[0]})`); return null; });

const HERE = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const proj = path.resolve(args.find(a => !a.startsWith('--')) || '.');
const flag = n => args.includes('--' + n);
const opt = (n, d) => { const i = args.indexOf('--' + n); return i >= 0 ? args[i + 1] : d; };
if (flag('at') && !String(opt('at') || '').split(',').some(x => x.trim() && Number.isFinite(+x))) { console.error('--at needs times in seconds, e.g. --at 3.2,7.5'); process.exit(1); }
// never stop silently: an error, or a wait that can never finish (a download or the browser hanging up), is printed on
// both stdout and stderr (output is often piped through grep) and the exit code is non-zero
let FINISHED = false;
const say = m => { console.log(m); console.error(m); };
process.on('unhandledRejection', e => { say('! render failed: ' + (e?.stack || e)); process.exit(1); });
process.on('uncaughtException', e => { say('! render failed: ' + (e?.stack || e)); process.exit(1); });
process.on('exit', code => {
  if (FINISHED) return;
  say(`! render.mjs stopped before it finished (exit code ${code || 13})${code ? '' : ': something it was waiting for never answered (a download, or the browser). Run it again; --offline skips downloads'}.`);
  if (!code) process.exitCode = 13;
});

const reelPath = path.join(proj, 'reel.json');
if (!fs.existsSync(reelPath)) { console.error('No reel.json in ' + proj); process.exit(1); }
const reel = JSON.parse(fs.readFileSync(reelPath, 'utf8'));
const { loadSettings, deepMerge } = await import('./settings-lib.mjs');
const SETTINGS = loadSettings();                 // user defaults; reel.json values win
// a channel's own style lock: <workspace>/style.json ({ auto, map }) overrides settings.style for reels in that folder
let WS_MUSIC_AVOID = [];      // <workspace>/style.json "music_avoid": tracks and genres no reel in that folder should get
try { const ws = JSON.parse(fs.readFileSync(path.join(path.dirname(proj), 'style.json'), 'utf8')); WS_MUSIC_AVOID = [].concat(ws.music_avoid || []); delete ws.music_avoid;
  for (const k of ['music_dir', 'music_own_only']) if (k in ws) {      // this channel's own music folder (paths relative to the workspace)
    SETTINGS.audio = { ...(SETTINGS.audio || {}), [k]: k === 'music_dir' ? [].concat(ws[k] || []).map(d => path.resolve(path.dirname(proj), d)) : ws[k] }; delete ws[k]; }
  SETTINGS.style = { ...(SETTINGS.style || {}), ...ws }; } catch { /* none */ }
// automatic style: "look": "auto" (or no look while settings.style.auto is on) → look + caption style + music mood
// from the topic, via the style map; anything the reel sets itself is kept
if (reel.look === 'auto' || (!reel.look && !reel.animation?.look && SETTINGS.style?.auto && (!SETTINGS.animation?.look || SETTINGS.animation.look === 'auto'))) {
  const { pickStyle, styleMap } = await import('./style.mjs');
  const wide = (+reel.format?.width || 1080) > (+reel.format?.height || 1920);
  const text = [reel.topic, reel.niche, reel.title, reel.series?.name, ...(reel.scenes || []).slice(0, 3).map(x => [].concat(x.headline || []).join(' ') + ' ' + (x.vo || ''))].filter(Boolean).join(' ');
  const r = pickStyle(text, { wide, map: styleMap(SETTINGS) });
  reel.look = r.look;
  if (!reel.subtitles?.style) reel.subtitles = { ...(reel.subtitles || {}), style: r.captions };
  if (reel.subtitles?.burn == null && r.burn !== false) reel.subtitles = { ...reel.subtitles, burn: true };   // a caption style in the map means: show captions
  if (!reel.audio?.music_mood && !reel.audio?.music && r.music_mood) reel.audio = { ...(reel.audio || {}), music_mood: r.music_mood };
  console.log(`style: auto → ${r.look} · captions ${r.captions} · music ${r.music_mood || 'bed'}  (${r.why})`);
}
reel.brand = deepMerge(SETTINGS.brand || {}, reel.brand || {});
reel.audio = deepMerge(SETTINGS.audio || {}, reel.audio || {});
if (!reel.audio.music) reel.audio.music = null;
const ANIM = deepMerge(SETTINGS.animation || {}, reel.animation || {});
const LIB = path.join(path.dirname(HERE), 'assets', 'art');        // "@lib/brain.svg" -> shared art library
const build = path.join(proj, 'build'); const outDir = path.join(proj, 'out');
fs.mkdirSync(build, { recursive: true }); fs.mkdirSync(outDir, { recursive: true });
// one render per project at a time: two renders (e.g. a pipe into `head` closed, the first kept going) both wrote
// build/mix.wav and both stalled. A lock from a dead process, or older than 6 h, is taken over.
{
  const lock = path.join(build, '.render.lock'), alive = pid => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
  const take = () => { try { fs.writeFileSync(lock, JSON.stringify({ pid: process.pid, started: new Date().toISOString(), args: process.argv.slice(3) }), { flag: 'wx' }); return true; } catch { return false; } };
  if (!take()) {
    let held = {}; try { held = JSON.parse(fs.readFileSync(lock, 'utf8')); } catch { /* half-written */ }
    const age = Date.now() - (Date.parse(held.started) || 0);
    if (held.pid && held.pid !== process.pid && alive(held.pid) && age < 6 * 3600e3) {
      console.error(`! another render of this project is running (pid ${held.pid}, started ${held.started}${held.args?.length ? ', ' + held.args.join(' ') : ''}).\n  Wait for it, or stop it first. If it is gone, delete ${lock}`);
      process.exit(3);
    }
    fs.rmSync(lock, { force: true }); take();
  }
  const release = () => { try { if (JSON.parse(fs.readFileSync(lock, 'utf8')).pid === process.pid) fs.rmSync(lock, { force: true }); } catch { /* gone */ } };
  process.on('exit', release);
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => process.exit(130));
}
const timingsPath = path.join(build, 'timings.json');
const timings = fs.existsSync(timingsPath) ? JSON.parse(fs.readFileSync(timingsPath, 'utf8')) : { scenes: {} };
if (!fs.existsSync(timingsPath)) console.warn('! No build/timings.json — run voiceover.py first. Estimating durations from word count.');

// ---------- timeline ----------
// "hold": true on a scene: an intentional still (play-along tests, "stare at the dot"). No camera move or art drift; between
// consecutive holds a hard cut with no cut sound, and an unchanged visual stays in place instead of entering again.
// "carry": true on an overlay: it stays, already in place, through the following scenes while the visual is the same
// ("carry": 3 = through the next 3 scenes whatever they show).
{
  const R = reel.scenes, visKey = v => (v ? JSON.stringify(Object.fromEntries(Object.entries(v).filter(([k]) => !['enter', 'at', 'dur', 'motion', 'until'].includes(k)))) : '');
  const keys = R.map(s => visKey(s.visual));
  R.forEach((s, i) => {
    if (s.hold !== true) return;
    if (s.camera == null) s.camera = 'none';
    if (s.visual && s.visual.type === 'art' && s.visual.motion == null) s.visual.motion = 'none';
    const p = R[i - 1];
    if (p && p.hold === true) {
      if (s.transition == null) s.transition = 'cut';
      if (s.cut_sfx == null) s.cut_sfx = false;
      if (s.visual && keys[i] === keys[i - 1] && s.visual.enter == null) { s.visual.enter = 'none'; if (s.visual.at == null) s.visual.at = 0; }
    }
  });
  R.forEach((s, i) => (s.overlays || []).forEach(o => {
    if (!o.carry || o._carried) return;
    const max = typeof o.carry === 'number' ? o.carry : Infinity;
    for (let j = i + 1, n = 0; j < R.length && n < max; j++, n++) {
      if (typeof o.carry !== 'number' && keys[j] !== keys[i]) break;
      const c = { ...JSON.parse(JSON.stringify(o)), enter: 'none', at: 0, _carried: true };
      delete c.carry; delete c.sfx; delete c.until; delete c.label_at;
      (R[j].overlays = R[j].overlays || []).unshift(c);
    }
  }));
}
// cold open: 2–3 s of the climax first (its picture, its own words and sounds), a white flash, then the story from the
// start. "cold_open": { "scene": "<id>", "from": 3.2 | "word:drill", "dur": 2.8, "label": "3 hours later", "voice": true },
// or "cold_open": true with "climax": true on the scene it flashes forward to.
let COLD = null;
if (reel.cold_open) {
  const co = reel.cold_open, spec = typeof co === 'string' ? { scene: co } : co === true ? {} : co;
  const X = (reel.scenes || []).find(x => (spec.scene ? x.id === spec.scene : x.climax));
  const nz = x => String(x).toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, '');
  if (!X) console.warn(`! cold_open: ${spec.scene ? `no scene "${spec.scene}"` : 'no scene has "climax": true'}: no cold open`);
  else if (reel.scenes.indexOf(X) === 0) console.warn('! cold_open: the climax is already the first scene: no cold open');
  else {
    const vo = timings.scenes[X.id], lead = X.lead != null ? X.lead : 0;
    const ws = vo && vo.words ? vo.words.map(w => ({ ...w, s: w.s + lead, e: w.e + lead })) : [];
    let from = typeof spec.from === 'number' ? spec.from : null;
    if (typeof spec.from === 'string') {
      const q = nz(spec.from.replace(/^word:/, '')), w = q && ws.find(x => nz(x.w).includes(q));
      if (w) from = Math.max(0, w.s - 0.12); else console.warn(`! cold_open: "${spec.from}" isn't spoken in scene "${X.id}"${ws.length ? '' : ' (no voice yet)'}: starting at its first word`);
    }
    if (from == null) from = ws.length ? Math.max(0, ws[0].s - 0.12) : 0;
    let dur = +spec.dur || 2.8, inWin = [];
    if (spec.voice !== false && ws.length && vo.file) {          // end on a word, not mid-word
      inWin = ws.filter(w => w.s >= from - 0.05 && w.e <= from + dur + 0.6);
      // run on to the end of the sentence (a full stop, or the pause the voice makes there), up to 5 s
      const done = w => /[.!?؟۔।]$/.test(w.w);
      for (let i = ws.indexOf(inWin[inWin.length - 1]); inWin.length && i >= 0 && i + 1 < ws.length && !done(ws[i]) && ws[i + 1].s - ws[i].e < 0.28 && ws[i + 1].e - from <= 5; i++) inWin.push(ws[i + 1]);
      if (inWin.length) dur = Math.min(5, Math.max(1.5, inWin[inWin.length - 1].e + 0.22 - from));
    }
    dur = +dur.toFixed(3);
    const coLead = inWin.length ? Math.max(0, lead - from) : 0;
    if (inWin.length) timings.scenes._cold = { file: vo.file, duration: dur - coLead, trim: [Math.max(0, from - lead), from + dur - lead],
      words: inWin.map(w => ({ w: w.w, s: w.s - from - coLead, e: w.e - from - coLead })) };
    COLD = { x: X.id, from, dur, voice: inWin.length > 0 };
    reel.scenes = [{ id: '_cold', duration: dur, lead: coLead, vo: inWin.map(w => w.w).join(' '), chrome: false, world: false, ambience: false,
      transition: 'cut', _coldOf: X.id, _coldFrom: from, _coldLabel: spec.label || null }, ...reel.scenes];
    if (!inWin.length && spec.voice !== false) console.warn('! cold_open: no voice in that window yet (run voiceover.py first): the cold open is silent apart from its sounds');
  }
}
let t = 0, fig = 0;
const WPS = reel.voice?.words_per_sec || 2.7;
const scenes = reel.scenes.map((s0, i) => {
  const s = JSON.parse(JSON.stringify(s0));
  s.id = s.id || 's' + (i + 1);
  s.theme = s.theme || ((Array.isArray(s.ink) && s.ink.length) || s.stage ? 'photo' : (s.world || reel.world) && s.world !== false && s.world !== 'none' ? 'dark' : 'paper');
  // 3D explainer look: glowing two-line headlines over 3D-render shots and lit stat stages (references/render-look.md)
  if (reel.look === 'render') {
    if (!s0.theme && !(Array.isArray(s.ink) && s.ink.length) && !s.stage && !s.visual && !s.world && !reel.world) { s.stage = 'gold'; s.theme = 'photo'; }   // a stat scene: a lit stage
    if (!s.headline_style && s.headline) s.headline_style = 'glow';
    if (s.stage) for (const o of s.overlays || []) if (['counter', 'big', 'gauge'].includes(o.type) && o.y == null) {   // stat numbers big and centred on the stage
      o.y = Math.round(parseInt(reel.format?.height || 1920, 10) * 0.52); if (o.type !== 'gauge' && !o.size) o.size = 260; if (o.type === 'gauge' && !o.w) o.w = 860; }
  }
  // a reveal waits a beat before its line: the music drops into that silence, then the hit and the voice land together
  if (s.reveal && s.lead == null && +(reel.reveal_pause ?? 0.5) > 0) s.lead = +(reel.reveal_pause ?? 0.5);
  const vo = timings.scenes[s.id];
  const words = String(s.vo || '').trim().split(/\s+/).filter(Boolean).length;
  const voDur = vo ? vo.duration : (s.vo ? words / WPS : 0);
  const lead = s.lead != null ? s.lead : 0;
  s.vo_dur = voDur;
  s.dur = s.duration != null ? s.duration : Math.max(s.min || 1.0, lead + voDur + (s.pad != null ? s.pad : 0.08));
  s.start = +t.toFixed(3); s.end = +(t + s.dur).toFixed(3); t += s.dur;
  s.vo_at = s.start + lead;
  s.words = vo && vo.words ? vo.words.map(w => ({ w: w.w, s: w.s + lead, e: w.e + lead })) : [];
  if (s.rehook) {          // a re-hook line ("but that's not the strangest part"): a hit, and a stamp when it has words
    if (typeof s.rehook === 'string') s.overlays = [...(s.overlays || []), { type: 'stamp', text: s.rehook, at: s.rehook_at != null ? s.rehook_at : 0.15 }];
    else s.sfx = [...(s.sfx || []), { type: 'impact', at: 0.05, vol: 0.4 }];
  }
  { const z = sizeFromText(s.vo); if (z && !(s.overlays || []).some(o => o && o.type === 'lineup') && s.lineup_tip !== false) SIZE_TIPS.push(`${s.id} ("${z.said}")`); }
  for (const o of s.overlays || []) if (o && o.type === 'lineup') {    // size from the narration, comparisons picked to bracket it
    o._items = lineupItems(o, s.vo);
    if (!o._items.length) console.warn(`! ${s.id}: lineup needs "subject" or "items"`);
    else if (o._items.some(x => x.subject && !(+x.size))) console.warn(`! ${s.id}: lineup subject has no size (none found in the narration either): add "size" in metres`);
  }
  if (s.reveal && s.reveal_sfx !== false)        // the answer lands: a deep hit under it (the music drops just before, see the mix)
    s.sfx = [...(s.sfx || []), { type: s.reveal_sfx || 'braam', at: s.reveal_at ?? +(s.lead || 0) + 0.02, vol: 0.5 }];
  if (s.chrome !== false && s.theme !== 'photo' && s.visual?.type !== 'endcard') s.fig = ++fig;
  return s;
});
const TOTAL = +(t + (reel.tail != null ? reel.tail : 0.25)).toFixed(3);
scenes[scenes.length - 1].end = TOTAL;

// subtitles, SRT and "word:" cues use the script's own words (vo), on the timing of what was spoken (vo_tts or vo):
// "2007," ← "two thousand seven", "WonderByte." ← "Wonder Byte". Each vo token takes the start of its first spoken
// word and the end of its last; several vo tokens on one spoken word share its time.
const nzw = x => String(x).toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, '');
for (const s of scenes) if (s.words.length && s.vo) s.words = alignWords(s.vo, s.words);
if (COLD) { const c = scenes[0], X = scenes.find(x => x.id === COLD.x);
  if (c && X && COLD.voice) { const win = X.words.filter(w => w.s >= COLD.from - 0.05 && w.e <= COLD.from + COLD.dur + 0.05).map(w => ({ ...w, s: w.s - COLD.from, e: w.e - COLD.from }));
    if (win.length) { c.words = win; c.vo = win.map(w => w.w).join(' '); } } }

// time spec in Node (same rules as the engine): number | "40%" | "word:x(+0.2)" | "vo:0.4" | "end-0.5"
function atTime(s, spec, def = 0) {
  if (spec == null) spec = def;
  if (typeof spec === 'number') return s.start + Math.max(0, Math.min(spec, s.dur - 0.05));
  let str = String(spec).trim(), off = 0; const mo = str.match(/^(.+?)([+-]\d*\.?\d+)$/);
  if (mo && !/^[+-]?\d*\.?\d+$/.test(str)) { str = mo[1]; off = parseFloat(mo[2]); }
  let r = 0.4 * s.dur;
  if (/^\d*\.?\d+$/.test(str)) r = parseFloat(str);
  else if (str.endsWith('%') && !str.startsWith('word:') && !str.startsWith('vo:')) r = parseFloat(str) / 100 * s.dur;
  else if (str === 'end') r = s.dur;
  else if (str.startsWith('vo:')) r = (s.vo_at - s.start) + parseFloat(str.slice(3)) * (s.vo_dur || s.dur);
  else if (str.startsWith('word:')) {      // "word:قریب#2": the 2nd time the word is said
    const oc = str.match(/#(\d+)\s*$/), nth = oc ? Math.max(1, +oc[1]) : 1, n = nzw((oc ? str.slice(0, oc.index) : str).slice(5));
    const all = s.words.filter(x => { const m = nzw(x.w); return m === n || (n.length >= 3 && m.startsWith(n)); });
    const w = all[Math.min(nth, all.length) - 1]; if (w) r = w.s;
  }
  if (!isFinite(r)) r = 0.4 * s.dur;
  return s.start + Math.max(0.2, Math.min(r + off, s.dur - 0.3));
}

// beats: one spoken line, several visuals. scene.beats = [{at, visual?, overlays?, headline?, theme?, ...}]
const sceneCountBeforeBeats = scenes.length;
{
  const out = [];
  for (const s of scenes) {
    if (!Array.isArray(s.beats) || !s.beats.length) { out.push(s); continue; }
    const cuts = s.beats.map(b => ({ b, t: atTime(s, b.at, '50%') })).sort((x, y) => x.t - y.t);
    const parent = { ...s }; delete parent.beats; parent.end = cuts[0].t; parent.dur = parent.end - parent.start; out.push(parent);
    cuts.forEach((c, i) => {
      const end = i + 1 < cuts.length ? cuts[i + 1].t : s.end;
      const sub = { ...JSON.parse(JSON.stringify(s)), ...JSON.parse(JSON.stringify(c.b)) };
      delete sub.beats; delete sub.at;
      Object.assign(sub, { id: `${s.id}~${i + 1}`, _beatOf: s.id, start: c.t, end, dur: end - c.t, vo: undefined, vo_roman: undefined,
        words: s.words.map(w => ({ ...w, s: w.s - (c.t - s.start), e: w.e - (c.t - s.start) })), vo_at: s.vo_at,
        transition: c.b.transition || 'cut', overlays: c.b.overlays || [], sfx: c.b.sfx || [], ambience: c.b.ambience || null, cut_sfx: c.b.cut_sfx ?? false });
      if (!c.b.headline) sub.headline_static = true;
      out.push(sub);
    });
  }
  scenes.length = 0; scenes.push(...out);
}

// burned-in subtitle chunks
const SUBS = deepMerge({ burn: false, style: 'word', size: 60, max_words: 4, lang: 'auto' }, deepMerge(SETTINGS.subtitles || {}, reel.subtitles || {}));
// "backing": a dark box behind each caption line; "auto" (the default) turns it on when the reel's world is light
if (SUBS.backing == null || SUBS.backing === 'auto') SUBS.backing = !['tape', 'ink'].includes(SUBS.style) && isLightWorld(undefined, reel.world, { ground: true });
function subtitleChunks() {
  const END = /(\.\.\.|[.?!,;:۔؟،।])$/, chunks = [], maxW = SUBS.max_words || 4;
  const sent = tt => { const o = []; let c = []; for (const w of String(tt).split(/\s+/).filter(Boolean)) { c.push(w); if (/(\.\.\.|[.?!۔؟।])$/.test(w)) { o.push(c); c = []; } } if (c.length) o.push(c); return o; };
  for (const s of scenes) {
    if (s._beatOf || !s.vo) continue;
    const useRoman = s.vo_roman && SUBS.lang !== 'vo';
    let words = [];
    if (useRoman) {        // roman text, spread over the timing of the matching native sentences
      const rs = sent(s.vo_roman), us = sent(s.vo), W = s.words;
      const aligned = W.length && rs.length === us.length && W.length === us.reduce((n, u) => n + u.length, 0);
      let spans = [[s.vo_at - s.start, s.vo_at - s.start + s.vo_dur]], groups = [rs.flat()];
      if (aligned) { let i = 0; spans = us.map(u => { const a = W[i].s, b = W[i + u.length - 1].e; i += u.length; return [a, b]; }); groups = rs; }
      groups.forEach((g, gi) => { const [a, b] = spans[gi]; g.forEach((w, k) => words.push({ w, s: s.start + a + (b - a) * k / g.length, e: s.start + a + (b - a) * (k + 1) / g.length })); });
    } else words = s.words.map(w => ({ w: w.w, s: s.start + w.s, e: s.start + w.e }));
    let cur = [];
    const flush = () => { if (cur.length) chunks.push({ t0: cur[0].s - 0.05, t1: cur[cur.length - 1].e, words: cur }); cur = []; };
    for (const w of words) { cur.push(w); if (cur.length >= maxW || END.test(w.w)) flush(); }
    flush();
  }
  for (let i = 0; i + 1 < chunks.length; i++) chunks[i].t1 = Math.min(Math.max(chunks[i].t1, chunks[i].t0 + 0.5), chunks[i + 1].t0);
  return chunks;
}

// ---------- resolve assets (svg_file -> inline svg with scoped ids, image paths -> file urls) ----------
let svgN = 0;
const ART_FILES = new Map();     // drawings used by the reel → checked by --stills (flat, text inside, cut off)
const FLAT_OK = new Set();       // world actors are meant to be flat shapes: not flagged as flat clip-art
function scopeSvg(svg) {
  const k = ++svgN;
  svg = svg.replace(/<\?xml[^>]*>/, '').replace(/<!DOCTYPE[^>]*>/i, '');
  const ids = [...new Set([...svg.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]))];
  for (const id of ids) {
    const n = `a${k}_${id}`;
    svg = svg.split(`id="${id}"`).join(`id="${n}"`).split(`#${id})`).join(`#${n})`).split(`"#${id}"`).join(`"#${n}"`);
  }
  return svg;
}
function resolveAssets(o) {
  if (Array.isArray(o)) return o.forEach(resolveAssets);
  if (!o || typeof o !== 'object') return;
  for (const k of Object.keys(o)) {
    if (k === 'fallback_svg_file') {             // hand-drawn backup for a generated image
      const p = String(o[k]).startsWith('@lib/') ? path.join(LIB, o[k].slice(5)) : path.resolve(proj, o[k]);
      if (fs.existsSync(p)) o.fallback_svg = scopeSvg(fs.readFileSync(p, 'utf8'));
      delete o[k];
    } else if (k === 'image' && typeof o[k] === 'string' && !/^(https?|data|file):/.test(o[k]) && (o.fallback_svg_file !== undefined || o.fallback_svg)) {
      const p = path.resolve(proj, o[k]);       // generated image missing on disk → use the drawing
      if (!fs.existsSync(p)) {
        console.warn('! image missing, using hand-drawn fallback: ' + o[k]); delete o.image; o.blend = null;
        if (o.fallback_svg_file !== undefined) { o.svg_file = o.fallback_svg_file; resolveAssets(o); } else o.svg = o.fallback_svg;
      } else o[k] = pathToFileURL(p).href;
    } else if (k === 'svg_file') {
      const p = String(o[k]).startsWith('@lib/') ? path.join(LIB, o[k].slice(5)) : path.resolve(proj, o[k]);
      if (!fs.existsSync(p)) { console.error('Missing svg_file: ' + p); process.exit(1); }
      const raw = fs.readFileSync(p, 'utf8'); ART_FILES.set(String(o[k]), raw);
      o.svg = scopeSvg(raw); o._src = String(o[k]); delete o.svg_file;
    } else if ((k === 'image' || k === 'bg_image' || k === 'bg_video' || k === 'video') && typeof o[k] === 'string' && !/^(https?|data|file):/.test(o[k])) {
      const p = String(o[k]).startsWith('@lib/') ? path.join(LIB, o[k].slice(5)) : path.resolve(proj, o[k]);
      if (!fs.existsSync(p)) { console.error('Missing image: ' + p); process.exit(1); }
      o[k] = pathToFileURL(p).href;
    } else if (k === 'svg' && typeof o[k] === 'string') {
      o[k] = scopeSvg(o[k]);
    } else resolveAssets(o[k]);
  }
}
let AI_MISSING = [];
{ // AI illustrations (image_prompt / bg_prompt) → generated files; svg_file stays as fallback
  const { resolveGenerated } = await import('./imagegen.mjs');
  AI_MISSING = resolveGenerated(scenes, proj, SETTINGS.images || {}, reel.characters || null, reel.format || null, { look: reel.look, ink_style: reel.ink_style, actor_style: reel.actor_style, world: reel.world });
  const { resolvePhotos } = await import('./photos.mjs');
  const { resolveClips } = await import('./inbox.mjs');
  AI_MISSING.push(...resolvePhotos(scenes, proj), ...resolveClips(scenes, proj));
  if (AI_MISSING.length) console.warn(`! ${AI_MISSING.length} AI image(s) not generated yet (using svg_file fallback where given). Run: node scripts/imagegen.mjs "${proj}"\n  ` + AI_MISSING.join('\n  '));
}
// repeated as the last thing printed, so it can't scroll away unnoticed
const aiMissingNote = () => { if (AI_MISSING.length) console.warn(`\n!!! ${AI_MISSING.length} picture(s)/clip(s) are missing: these scenes show the hand-drawn fallback.\n!!! Run  node scripts/imagegen.mjs "${proj}"  (AI images),  node scripts/photos.mjs project "${proj}"  (photos),\n!!! or  node scripts/inbox.mjs pack "${proj}"  for a list to make by hand, then render again.`); };
// common names for built-in sounds
const SFX_ALIAS = { tick: 'clock', ticking: 'clock', clock_tick: 'clock', bell: 'ding', chime: 'ding', hit: 'impact', punch: 'impact', bang: 'boom', explosion: 'boom',
  camera: 'shutter', snap: 'shutter', keyboard: 'typing', type: 'typing', pencil: 'scribble', write: 'scratch', heart: 'heartbeat', swoosh: 'whoosh', rise: 'riser', static: 'glitch', splash: 'water' };
// unknown option names used to pass silently ("motion": "sway"): warn with the closest valid name
{
  const KNOWN = {
    enter: ['fade', 'fadeUp', 'fadeDown', 'pop', 'slam', 'slideL', 'slideR', 'slideUp', 'spring', 'swing', 'drop', 'zoom', 'blur', 'wipe', 'wipeDown', 'stick', 'sketch', 'none'],
    motion: ['float', 'hover', 'kenburns', 'kenout', 'drift', 'pulse', 'spin', 'shiver', 'flutter', 'none'],
    transition: ['auto', 'cut', 'whip', 'slide', 'zoom', 'glitch', 'flash', 'page', 'scribble'],
    camera: ['push', 'pull', 'pan', 'tilt', 'drift', 'crash', 'none'],
    look: ['auto', 'case-file', 'collage', 'chalkboard', 'blueprint', 'comic', 'vhs', 'newsprint', 'render'],
    finish: ['collage', 'print', 'torn', 'none'],
    theme: ['paper', 'dark', 'photo'],
  };
  const dist = (a, b) => { const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]); for (let j = 1; j <= b.length; j++) d[0][j] = j;
    for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1].toLowerCase() === b[j - 1].toLowerCase() ? 0 : 1)); return d[a.length][b.length]; };
  const ALIAS = { sway: 'flutter', wobble: 'flutter', wave: 'flutter', bob: 'float', wipe: 'scribble', fadein: 'fade', fade_in: 'fade', slidein: 'slideUp', bounce: 'drop', shake: 'shiver', dissolve: 'cut', kenburn: 'kenburns' };
  const near = (v, list) => (ALIAS[String(v).toLowerCase()] && list.includes(ALIAS[String(v).toLowerCase()])) ? ALIAS[String(v).toLowerCase()] : list.slice().sort((x, y) => dist(v, x) - dist(v, y))[0];
  const warned = new Set(), check = (where, key, val) => {
    if (val == null || val === '' || typeof val !== 'string' || !KNOWN[key] || KNOWN[key].includes(val)) return;
    const msg = `! ${where}: unknown ${key} "${val}" (did you mean "${near(val, KNOWN[key])}"? valid: ${KNOWN[key].join(', ')})`;
    if (!warned.has(msg)) { warned.add(msg); console.warn(msg); }
  };
  check('reel', 'look', reel.look); check('animation', 'look', ANIM.look); check('animation', 'transition', ANIM.transition); check('animation', 'camera', ANIM.camera);
  if (SUBS.burn && !['word', 'karaoke', 'pop', 'box', 'tape', 'line', 'ink', 'clean'].includes(SUBS.style)) console.warn(`! subtitles: unknown style "${SUBS.style}" (valid: word, karaoke, pop, box, tape, line, ink, clean)`);
  if (reel.audio?.music_mood) import('./library.mjs').then(({ MOODS }) => { if (!MOODS[reel.audio.music_mood] && reel.audio.music_mood !== 'none') console.warn(`! audio: unknown music_mood "${reel.audio.music_mood}" (valid: ${Object.keys(MOODS).join(', ')})`); });
  const walk = (o, where) => {
    if (Array.isArray(o)) return o.forEach(x => walk(x, where));
    if (!o || typeof o !== 'object') return;
    for (const k of ['enter', 'motion', 'finish']) check(where, k, o[k]);
    for (const [k, v] of Object.entries(o)) if (v && typeof v === 'object' && k !== 'svg') walk(v, where);
  };
  for (const sc of reel.scenes) { const w = `scene "${sc.id || '?'}"`; for (const k of ['transition', 'camera', 'look', 'theme']) check(w, k, sc[k]); walk([sc.visual, sc.overlays, sc.beats], w);
    const cam = sc.camera;
    if (cam && typeof cam === 'object') {
      check(w, 'camera', cam.move);
      const ids = [].concat(sc.actors || []).map((a, i) => a && (a.id || 'actor' + i));
      if (cam.to != null && typeof cam.to === 'object') console.warn(`! ${w}: camera "to" takes an actor's id, not a position (${JSON.stringify(cam.to)}): the camera won't zoom${ids.length ? ` (actors: ${ids.join(', ')})` : ''}`);
      else if (cam.to != null && !ids.includes(String(cam.to))) console.warn(`! ${w}: camera "to": "${cam.to}" is not an actor in this scene${ids.length ? ` (actors: ${ids.join(', ')})` : ' (it has no actors)'}: the camera won't zoom`);
      for (const k of ['arrive', 'at', 'back']) {                // a cue that isn't in the line would land the move at a random moment
        const v = cam[k]; if (typeof v !== 'string') continue;
        const m = v.match(/^word:(.+?)(#\d+)?([+-]\d*\.?\d+)?$/), n = x => String(x).toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, '');
        if (m && sc.vo && !n(sc.vo).includes(n(m[1]))) console.warn(`! ${w}: camera "${k}": "${v}" is not in this scene's line, so the camera moves at a guessed moment`);
        else if (!m && !/^(vo:|start|end|[+-]?[\d.])/.test(v)) console.warn(`! ${w}: camera "${k}": "${v}" should be "word:${v}" (or a time in seconds)`);
      }
      if (cam.zoom != null && !(+cam.zoom >= 1 && +cam.zoom <= 3)) console.warn(`! ${w}: camera zoom ${cam.zoom} is outside 1–3 (1.3 is a clear close-up, 2 a big one)`);
    } }
  // sound names (cues, ambience, overlay sfx): presets, aliases, or { find / prompt / file }
  const { PRESETS } = await import('./sfx.mjs');
  const sfxOk = n => PRESETS[n] || SFX_ALIAS[n] || ['ai', 'find', 'file'].includes(n);
  const sfxCheck = (where, c) => {
    if (c && typeof c === 'object' && c.file && !fs.existsSync(path.resolve(proj, c.file))) { const m = `! ✘ sound file missing: ${c.file} (first used in ${where}): it will not be heard`; if (!warned.has('f:' + c.file)) { warned.add('f:' + c.file); console.warn(m); } }
    const n = typeof c === 'string' ? c : c && !c.prompt && !c.find && !c.file ? c.type : null;
    if (!n || sfxOk(n)) return;
    const msg = `! ${where}: unknown sound "${n}" (did you mean "${near(n, Object.keys(PRESETS))}"? or use { "find": "${n}" } for a real recording)`;
    if (!warned.has(msg)) { warned.add(msg); console.warn(msg); }
  };
  const sfxWalk = (o, where) => { if (Array.isArray(o)) return o.forEach(x => sfxWalk(x, where)); if (!o || typeof o !== 'object') return;
    if (o.sfx) [].concat(o.sfx).forEach(c => sfxCheck(where, c)); for (const [k, v] of Object.entries(o)) if (v && typeof v === 'object' && k !== 'svg' && k !== 'sfx') sfxWalk(v, where); };
  for (const sc of reel.scenes) { const w = `scene "${sc.id || '?'}"`; [].concat(sc.sfx || []).forEach(c => sfxCheck(w, c)); if (sc.ambience) sfxCheck(w, sc.ambience); sfxWalk([sc.visual, sc.overlays, sc.beats], w); }
}
// talking mascot: how loud the voice is on every frame (0..1), from the voiceover clips
let MOUTH = null;
if (reel.mascot && (reel.mascot.image || reel.mascot.svg_file)) {
  MOUTH = [];
  for (const s of scenes) {
    const vo = timings.scenes[s.id]; if (!vo || s._beatOf) continue;
    const f = path.resolve(proj, vo.file); if (!fs.existsSync(f)) continue;
    const r = spawnSync('ffmpeg', ['-nostdin', '-hide_banner', '-i', f, '-af', 'aresample=8000,asetnsamples=n=267:p=0,astats=metadata=1:reset=1,ametadata=print:key=lavfi.astats.Overall.RMS_level', '-f', 'null', '-'], { encoding: 'utf8', maxBuffer: 1 << 26 });
    const db = [...(r.stderr || '').matchAll(/RMS_level=(-?[\d.]+|-inf)/g)].map(m => m[1] === '-inf' ? -90 : +m[1]);
    db.forEach((d, i) => { const k = Math.round((s.vo_at + i / 30) * 30); MOUTH[k] = +Math.max(0, Math.min(1, (d + 48) / 30)).toFixed(2); });
  }
  for (let i = 0; i < MOUTH.length; i++) if (MOUTH[i] == null) MOUTH[i] = 0;
}
// maps need the bundled world outlines; charts can read a CSV ("csv": "data/x.csv", "x_col": "year", "y_col": "deaths")
let GEO = null;
for (const s of scenes) for (const v of [s.visual, ...(s.beats || []).map(b => b.visual)].filter(Boolean)) {
  if (v.type === 'map' && !GEO) { GEO = JSON.parse(fs.readFileSync(path.join(HERE, '..', 'assets', 'geo', 'world-110m.json'), 'utf8'));
    try { GEO.countries.push(...JSON.parse(fs.readFileSync(path.join(HERE, '..', 'assets', 'geo', 'antarctica.json'), 'utf8')).countries); } catch { /* optional */ } }
  if (v.type === 'map' && [].concat(v.highlight || []).some(hn => /^(antarc|ata$)/i.test(String(hn))) && !v.full && v.projection !== 'flat')
    console.warn(`! scene "${s.id}": Antarctica is drawn on flat maps only (Mercator would stretch it across the frame): add "full": true or "projection": "flat"`);
  if (v.type === 'map') for (const hn of [].concat(v.highlight || [])) {
    const q = String(hn).toLowerCase();
    if (GEO.countries.some(c => String(c.iso).toLowerCase() === q || String(c.n).toLowerCase() === q)) continue;
    const near = GEO.countries.filter(c => String(c.n).toLowerCase().includes(q.slice(0, 4))).slice(0, 3).map(c => `"${c.n}" (${c.iso})`);
    console.warn(`! scene "${s.id}": map highlight "${hn}" isn't in the bundled map${near.length ? `; did you mean ${near.join(', ')}?` : '; use a country name or ISO code (e.g. "CHL")'}`.replace(/\?$/, '?').replace(/([^?])$/, '$1.'));
  }
  // a region (a mountain range, a province: a few degrees across) draws fine; only city-sized views show how coarse the outlines are
  if (v.type === 'map' && v.bounds && Math.min(v.bounds[2] - v.bounds[0], v.bounds[3] - v.bounds[1]) < 2.5)
    console.warn(`! scene "${s.id}": map zoomed in to under ~250 km; the bundled outlines are coarse (1:110m) at that size. Zoom out a little, or use a photo/illustrated map for this scene.`);
  if (v.type === 'chart' && v.csv && !v.data) {
    const rows = fs.readFileSync(path.resolve(proj, v.csv), 'utf8').trim().split(/\r?\n/).map(l => l.split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/).map(c => c.replace(/^"|"$/g, '').trim()));
    const head = rows.shift(), xi = v.x_col ? head.indexOf(v.x_col) : 0, yi = v.y_col ? head.indexOf(v.y_col) : 1;
    if (xi < 0 || yi < 0) { console.error(`chart: column "${xi < 0 ? v.x_col : v.y_col}" not in ${v.csv} (columns: ${head.join(', ')})`); process.exit(1); }
    v.data = rows.filter(r => r[yi] !== '' && !isNaN(+r[yi].replace(/[, ]/g, ''))).map(r => ({ x: r[xi], y: +r[yi].replace(/[, ]/g, '') }));
    if (v.last) v.data = v.data.slice(-v.last);
  }
}
// a cached clip is reused only when it can be played: one cut short by a stopped render has no index and shows nothing
function clipReady(abs, what) {
  if (!fs.existsSync(abs)) return false;
  const r = spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=codec_name:format=duration', '-of', 'csv=p=0', abs], { encoding: 'utf8' });
  if (r.error || (r.status === 0 && parseFloat(String(r.stdout).trim().split(/\s+/).pop()) > 0)) return true;      // no ffprobe: trust the file
  console.warn(`! ${what}: the saved clip ${path.basename(abs)} is broken (a render was stopped while making it): making it again`);
  fs.rmSync(abs, { force: true }); return false;
}
// 3D clips: { "three": "@three/nerve" | "art/three/eye.html", "set": {...}, "dur": 5, "bg": "0D1230" } on any art object →
// rendered once by three-render.mjs at the scene's length (or "dur"), cached in art/three/; its svg_file is the fallback
{
  const jobs = [];
  const walk = (o, s) => { if (Array.isArray(o)) return o.forEach(x => walk(x, s)); if (!o || typeof o !== 'object') return;
    if (typeof o.three === 'string' && !o.video) jobs.push([o, s]); for (const k of Object.keys(o)) if (k !== 'svg') walk(o[k], s); };
  for (const s of scenes) { walk(s.visual, s); walk(s.overlays, s);
    // "bg_three": "@three/chai-night" or { three, set, dur }: the 3D scene fills the whole frame, like a bg_image
    if (s.bg_three) { const o = typeof s.bg_three === 'string' ? { three: s.bg_three } : { ...s.bg_three }; o.clip_w ??= parseInt(reel.format?.width || 1080, 10); o.clip_h ??= parseInt(reel.format?.height || 1920, 10); o.fps ??= reel.format?.fps || 30; o.bg ??= '000000'; o.full = true; jobs.push([o, s]); } }
  for (const [o, s] of jobs) {
    const tpl = o.three.startsWith('@three/') ? path.join(path.dirname(HERE), 'assets', 'three', o.three.slice(7).replace(/\.html$/, '') + '.html') : path.resolve(proj, o.three);
    if (!fs.existsSync(tpl)) { console.warn(`! ${s.id}: 3D page not found: ${o.three}${o.svg_file ? ' (using its svg_file)' : ''}`); continue; }
    const dur = +(o.dur || Math.min(30, s.dur + 0.3)).toFixed(2), fps = o.fps || 30, w = o.clip_w || 1080, h = o.clip_h || 1080;
    if (o.bg == null) o.bg = s.theme === 'dark' ? '2E2D2A' : s.theme === 'photo' ? '111111' : 'ECE8DF';   // the page colours (engine.css)
    if (o.feather == null) o.feather = true;
    const set = Object.entries(o.set || {}).map(([k, v]) => `${k}=${v}`).join(',');
    const key = (await import('node:crypto')).createHash('sha1').update(fs.readFileSync(tpl, 'utf8') + (o.set?.light === 'studio' ? fs.readFileSync(path.join(path.dirname(HERE), 'assets', 'three', 'studio.js'), 'utf8') : '')
      + (/three\/night\.js/.test(fs.readFileSync(tpl, 'utf8')) ? ['night.js', 'props.js'].map(f => fs.readFileSync(path.join(path.dirname(HERE), 'assets', 'three', f), 'utf8')).join('') : '') + JSON.stringify([set, dur, fps, w, h, o.bg || ''])).digest('hex').slice(0, 10);
    const rel = `art/three/${path.basename(tpl, '.html')}-${key}.mp4`, abs = path.resolve(proj, rel);
    if (!clipReady(abs, s.id)) {
      const r = spawnSync(process.execPath, [path.join(HERE, 'three-render.mjs'), tpl, abs, '--video', String(dur), '--fps', String(fps), '--w', String(w), '--h', String(h),
        '--max-minutes', String(o.max_minutes ?? SETTINGS.render?.clip_minutes ?? 5), ...(o.bg ? ['--bg', String(o.bg)] : []), ...(set ? ['--set', set] : [])], { encoding: 'utf8', maxBuffer: 16 << 20 });
      const firstLine = String(r.stderr || '').trim().split(/\r?\n/)[0].slice(0, 120);
      if (r.status !== 0) { console.warn(`! ${s.id}: 3D clip ${o.three} not rendered (${firstLine})${o.svg_file ? ': using its svg_file' : ''}`); continue; }
      const gpuName = (String(r.stdout).match(/· ((?:NVIDIA|Intel|AMD)[^\r\n]*)/) || ['', ''])[1];
      console.log(`3d: ${s.id} ← ${o.three} (${dur}s) → ${rel}${gpuName ? ' · ' + gpuName : ''}`);
    }
    if (o.full) { s.theme = 'photo'; s.bg_video = rel; if (s.chrome == null) s.chrome = false; if (s.photo_shade == null) s.photo_shade = false; continue; }
    o.video = rel; if (o.loop == null) o.loop = false;
  }
}
// ink story scenes: "ink": [{ "image_prompt" | "image", "move": "push", "at": "word:Kansas", ...extras }] (adapted from
// inkcast, MIT). Each picture is split once on the GPU by layers.py (cut-out character, painted-in set, depth), then
// @three/ink films the shots on their spoken words at the scene's length → the scene's full-frame background clip.
{
  const inkScenes = scenes.filter(s => Array.isArray(s.ink) && s.ink.length);
  if (inkScenes.length) {
    const crypto = await import('node:crypto');
    const { sdxlPaths } = await import('./imagegen.mjs');
    const py = (SETTINGS.images || {}).layers_python || sdxlPaths(SETTINGS.images || {}).python;
    // named camera moves: [from, to, ease]. Dolly z under ~1.5 (the nearest grass smears), orbits under 5 degrees (faces stretch)
    const MOVES = {
      push: [{}, { z: 1.2, zoom: 1.05 }, 'inOut'], pushfast: [{}, { z: 1.4, zoom: 1.2 }, 'expo'], pull: [{ z: 1.3, zoom: 1.06 }, {}, 'inOut'],
      reveal: [{ z: 1.4, zoom: 1.35, aim: 1 }, {}, 'quint'], orbitL: [{ yaw: 3.5 }, { yaw: -3.5, z: .5 }, 'inOut'], orbitR: [{ yaw: -3.5 }, { yaw: 3.5, z: .5 }, 'inOut'],
      rise: [{ y: -.35, pitch: -1.2, zoom: 1.06 }, { y: .35, pitch: 1.2, zoom: 1.06 }, 'inOut'], drop: [{ y: .35, pitch: 1.2, zoom: 1.06 }, { y: -.35, pitch: -1.2, zoom: 1.06 }, 'inOut'],
      truckL: [{ x: .7 }, { x: -.7 }, 'linear'], truckR: [{ x: -.7 }, { x: .7 }, 'linear'],
      face: [{ zoom: 1.45, aim: 1 }, { zoom: 1.75, aim: 1, z: .4 }, 'out'], facein: [{ zoom: 1, aim: 0 }, { zoom: 1.7, aim: 1 }, 'inOut'],
      low: [{ zoom: 1.1, aim: .9, roll: -1.5 }, { zoom: 1.22, aim: .9, z: .8, roll: 1 }, 'inOut'], tilt: [{ roll: -3, zoom: 1.08 }, { roll: 2, zoom: 1.12, z: .8 }, 'inOut'],
      hold: [{}, { z: .5 }, 'linear'],
    };
    const AUTO = ['push', 'orbitR', 'facein', 'pull', 'truckL', 'low', 'orbitL', 'rise', 'face', 'tilt'];   // no move given: never the same twice in a row
    const EXTRA = ['shake', 'flash', 'tint', 'tintAmt', 'grade', 'nochar', 'depth', 'castDepth', 'drift', 'sway', 'breath', 'bob', 'who'];
    const IW = parseInt(reel.format?.width || 1080, 10), IH = parseInt(reel.format?.height || 1920, 10), IFPS = reel.format?.fps || 30;
    const layered = new Map(), noted = new Set();
    const layersFor = (img, sh) => {                      // one folder per picture + cut-out options, reused by every shot
      const abs = path.resolve(proj, img);
      const lopts = [...(sh.nochar ? ['--no-char'] : []), ...(sh.cutout_model ? ['--model', sh.cutout_model] : [])];
      const key = crypto.createHash('sha1').update(fs.readFileSync(abs)).update(JSON.stringify(lopts)).digest('hex').slice(0, 10);
      const dir = path.join(proj, 'art', 'ink', 'layers', key);
      if (layered.has(dir)) return layered.get(dir);
      if (!fs.existsSync(path.join(dir, 'layers.json'))) {
        const r = spawnSync(py, [path.join(HERE, 'layers.py'), abs, dir, '--for', `${IW}x${IH}`, ...lopts], { encoding: 'utf8', maxBuffer: 16 << 20 });
        if (r.status !== 0) { console.warn(`! ink: could not split ${img}: ${String(r.stderr || r.error || '').trim().split(/\r?\n/).pop()}`); layered.set(dir, null); return null; }
        const info = JSON.parse(fs.readFileSync(path.join(dir, 'layers.json'), 'utf8'));
        console.log(`ink: ${img} → layers (${info.char ? 'character cut out' : 'no character'}, ${info.faces.length} face(s)${Object.keys(info.providers || {}).length ? ', ' + [...new Set(Object.values(info.providers))].join('/') : ''})`);
        for (const w of info.warnings || []) console.warn(`! ink: ${img}: ${w}`);
        if (info.missing?.length && !noted.has('m')) { noted.add('m'); console.warn(`! ink: models not installed (${info.missing.join(', ')}): the pictures move flatter. See references/ink-stories.md → Models.`); }
      }
      layered.set(dir, dir); return dir;
    };
    for (const s of inkScenes) {
      const shots = s.ink.filter(sh => sh && (sh.image || sh.img));
      if (shots.length < s.ink.length) console.warn(`! ${s.id}: ${s.ink.length - shots.length} ink shot(s) have no picture yet (run imagegen.mjs) and are left out`);
      if (!shots.length) { delete s.ink; continue; }
      const plan = { grade: s.ink_grade || reel.ink_grade || undefined, shots: [] };
      let prevMove = null, prevT = -1;
      shots.forEach((sh, i) => {
        const dir = layersFor(sh.image || sh.img, sh); if (!dir) return;
        let at = i === 0 ? 0 : sh.at != null ? atTime(s, sh.at) - s.start : prevT + s.dur / shots.length;
        at = Math.max(at, prevT + 0.3); prevT = at;
        let move = sh.move && MOVES[sh.move] ? sh.move : null;
        if (sh.move && !MOVES[sh.move]) console.warn(`! ${s.id}: unknown ink move "${sh.move}" (${Object.keys(MOVES).join(' ')})`);
        // two or more faces: a move around them stretches the second face like rubber
        const faces = (() => { try { return JSON.parse(fs.readFileSync(path.join(dir, 'layers.json'), 'utf8')).faces.length; } catch { return 0; } })(), turns = m => /^(orbit|reveal)/.test(m);
        if (!move) move = AUTO.find((m, k) => m !== prevMove && k >= (i % AUTO.length) && !(faces > 1 && turns(m))) || 'push';
        else if (faces > 1 && turns(move)) console.warn(`! ${s.id}: ink move "${move}" on a picture with ${faces} faces stretches the ones at the side: use "move": "push" or "hold" with "nochar": true and "depth": 0.5`);
        prevMove = move;
        const [a, b, ease] = MOVES[move];
        const o = { dir: pathToFileURL(dir).href + '/', s: +at.toFixed(3), move, from: { ...a, ...(sh.from || {}) }, to: { ...b, ...(sh.to || {}) }, ease: sh.ease || ease };
        for (const k of EXTRA) if (sh[k] != null) o[k] = sh[k];
        if (sh.aim_at) o.at = sh.aim_at;
        plan.shots.push(o);
      });
      if (!plan.shots.length) { delete s.ink; continue; }
      const dur = +(s.dur + 0.3).toFixed(2);
      plan.shots.forEach((o, i) => { o.e = i + 1 < plan.shots.length ? plan.shots[i + 1].s : dur; });
      const tpl = path.join(path.dirname(HERE), 'assets', 'three', 'ink.html');
      const key = crypto.createHash('sha1').update(fs.readFileSync(tpl, 'utf8') + JSON.stringify([plan, dur, IFPS, IW, IH])
        + plan.shots.map(o => fs.statSync(new URL(o.dir + 'layers.json')).mtimeMs).join()).digest('hex').slice(0, 10);
      const rel = `art/ink/${s.id}-${key}.mp4`, abs = path.resolve(proj, rel), planFile = abs.replace(/\.mp4$/, '.plan.json');
      if (!clipReady(abs, s.id)) {
        fs.mkdirSync(path.dirname(abs), { recursive: true }); fs.writeFileSync(planFile, JSON.stringify(plan, null, 1));
        const t0 = Date.now();
        const r = spawnSync(process.execPath, [path.join(HERE, 'three-render.mjs'), tpl, abs, '--video', String(dur), '--fps', String(IFPS), '--w', String(IW), '--h', String(IH),
          '--set', 'plan=' + pathToFileURL(planFile).href], { encoding: 'utf8', maxBuffer: 16 << 20 });
        if (r.status !== 0) { console.warn(`! ${s.id}: ink scene not rendered (${String(r.stderr || '').trim().split(/\r?\n/)[0].slice(0, 160)})`); delete s.ink; continue; }
        const gpuName = (String(r.stdout).match(/· ((?:NVIDIA|Intel|AMD)[^\r\n]*)/) || ['', ''])[1];
        console.log(`ink: ${s.id} · ${plan.shots.length} shots (${plan.shots.map(o => o.move).join(' ')}) · ${dur}s → ${rel} in ${((Date.now() - t0) / 1000).toFixed(0)}s${gpuName ? ' · ' + gpuName : ''}`);
      }
      s.theme = 'photo'; s.bg_video = rel; s.chrome = false; if (s.photo_shade == null) s.photo_shade = false;
      s._inkShots = plan.shots.map(o => +(s.start + o.s).toFixed(3));
      delete s.ink;
    }
  }
}
// an explicit image/clip wins over svg_file; the drawing becomes its fallback (shown if the file is missing or fails)
(function mediaFirst(o) {
  if (Array.isArray(o)) return o.forEach(mediaFirst);
  if (!o || typeof o !== 'object') return;
  if ((o.image || o.video) && o.svg_file && o.fallback_svg_file === undefined) { o.fallback_svg_file = o.svg_file; delete o.svg_file; delete o.svg; }
  if (o.video && typeof o.video === 'string' && !/^(https?|data|file):/.test(o.video) && !fs.existsSync(path.resolve(proj, o.video)) && o.fallback_svg_file !== undefined) {
    console.warn('! clip missing, using hand-drawn fallback: ' + o.video); delete o.video; o.svg_file = o.fallback_svg_file; delete o.fallback_svg_file;
  }
  for (const k of Object.keys(o)) if (k !== 'svg') mediaFirst(o[k]);
})(scenes);
for (const s of scenes) for (const a of [].concat(s.actors || [])) if (a && a.svg_file) FLAT_OK.add(String(a.svg_file));
// AI pictures of planets often come out as the wrong planet (a red Earth reads as Mars, Venus gets Saturn's rings,
// Mars comes out grey like the Moon). The art library has drawn ones that can't be mistaken.
{
  const PLANET = /\b(sun|mercury|venus|earth|moon|mars|jupiter|saturn|uranus|neptune)\b/i, seen = new Set();
  const walk = (o, sid) => { if (!o || typeof o !== 'object') return; if (Array.isArray(o)) { o.forEach(x => walk(x, sid)); return; }
    const txt = `${o.image_key || ''} ${o.image_prompt || ''}`, m = (o.image_prompt || o.image_key) && !/\b(planet earth's surface|on earth|earth's surface|landscape|city|ocean|sea|forest)\b/i.test(txt) && txt.match(PLANET);
    if (m && /\b(planet|globe|from space|in space|sphere|disc|disk|orbit|solar system)\b|^\s*(the )?(sun|mercury|venus|earth|moon|mars|jupiter|saturn|uranus|neptune)\s*$/i.test(String(o.image_prompt || o.image_key).trim())) {
      const p = m[1].toLowerCase(); if (!seen.has(p)) { seen.add(p); console.warn(`! ${sid}: AI art of ${p} often comes out as the wrong planet (a red Earth, a ringed Venus, a grey Mars): use the drawn one, "svg_file": "@lib/${p}.svg"`); } }
    for (const v of Object.values(o)) if (v && typeof v === 'object') walk(v, sid); };
  for (const s of scenes) walk(s, s.id);
}
// microscopic actors: the flat style on local SDXL draws a heart cell as a heart, a dividing cell as streaks or a blob
{ const MICRO = /\b(cells?|bacteri\w*|virus(es)?|viral|molecules?|proteins?|neurons?|dna|rna|chromosomes?|mitochondri\w*|microb\w*|enzymes?|antibod\w*|sperm|plankton|amoeba)\b/i;
  const hit = scenes.flatMap(s => [].concat(s.actors || []).filter(a => a && a.image_prompt && !a.image_provider && MICRO.test(a.image_prompt)).map(a => `${s.id}/${a.id || 'actor'}`));
  if (hit.length) console.warn(`! ${hit.length} actor(s) ask AI for something microscopic (${hit.slice(0, 4).join(', ')}): local SDXL often draws these as the wrong thing. Draw them as SVG ("svg_file"), or set "image_provider": "cloudflare"`); }
// footage: a few seconds of real video cut in at a cue (footage.mjs: Wikimedia Commons, free licences only, or your own clip)
{
  const want = scenes.filter(s => s.footage && !s._beatOf && (s.footage.find || s.footage.file)), keep = [];
  const LIB_ = await import('./library.mjs');
  if (want.length) {
    const FT = await import('./footage.mjs');
    for (const s of want) {
      const f = s.footage;
      const r = await FT.fetchFootage(f, { proj, allowNetwork: !flag('offline'), licence: f.licence || SETTINGS.footage?.licence || 'safe' }).catch(e => ({ why: String(e.message || e).split('\n')[0] }));
      if (!r.file) { console.warn(`! scene "${s.id}": footage "${f.find || f.file}" left out: ${r.why}`); delete s.footage; continue; }
      const rel = path.relative(proj, r.file).replace(/\\/g, '/'); keep.push(rel);
      if (r.credit && r.credit.page) LIB_.addCredit(proj, 'video', rel, r.credit);
      f.video = rel; f._credit = FT.creditText(r.credit);          // resolveAssets turns the path into a file URL
    }
  }
  LIB_.pruneCredits(proj, 'video', keep);
}
// ---------- the channel guide: one small character, the viewer's stand-in, in every world video ----------
// When a world scene speaks to the viewer ("you", آپ, आप) and has no stand-in of its own, the guide joins it: the same
// diver (ocean worlds) or astronaut (space) in every video, so the channel is known at a glance. settings channel.guide
// or reel "guide": false (off), true/"auto" (default drawings), or { "svg_file"|"image", "m", "x", "y", "ocean", "space", "land", "every": "you"|"all" }.
{
  const G0 = reel.guide ?? SETTINGS.channel?.guide ?? 'auto';
  const G = G0 === true || G0 === 'auto' ? {} : G0 && typeof G0 === 'object' ? G0 : null;
  const KIND = { deep: 'ocean', shallow: 'ocean', abyss: 'ocean', space: 'space', night: 'land', dusk: 'land', desert: 'land' };
  const DEF = { ocean: { svg_file: '@lib/guide-diver.svg', m: 1.8, move: 'swim' }, space: { svg_file: '@lib/guide-astronaut.svg', m: 1.8, move: 'hover' } };
  const you = HOOKS ? (t => HOOKS.talksToYou(t)) : (t => /\byou(r|'re)?\b/i.test(t));
  let added = 0;
  if (G) for (const s of scenes) {
    const w = s.world ?? reel.world; if (!w || w === 'none' || s.world === false || s.guide === false || Array.isArray(s.ink) || s._beatOf) continue;
    const kind = KIND[typeof w === 'string' ? w : w.preset] || 'land';
    const look = G[kind] !== undefined ? G[kind] : (G.svg_file || G.image ? G : DEF[kind]);
    if (!look) continue;
    const draw = typeof look === 'string' ? (/\.(png|jpe?g|webp)$/i.test(look) ? { image: look } : { svg_file: look }) : look;
    if ((s.actors || []).some(a => a && (a.guide || /^(you|guide|diver|astronaut|viewer)$/i.test(String(a.id || ''))))) continue;
    if ((G.every || 'you') !== 'all' && !(you(s.vo || '') || s.guide === true)) continue;
    s.actors = [...(s.actors || []), { id: 'guide', guide: true, ...(draw.image ? { image: draw.image } : { svg_file: draw.svg_file }),
      m: +(G.m || draw.m || 1.8), x: G.x || '64%', y: G.y || '34%', move: draw.move || (kind === 'space' ? 'hover' : 'swim'), z: 2, rim: G.rim ?? true }];
    added++;
  }
  if (added) console.log(`guide: the channel's stand-in joins ${added} scene(s) that speak to the viewer (settings channel.guide or reel "guide": false turns it off)`);
}

resolveAssets(scenes);
if (reel.mascot) resolveAssets(reel.mascot);

// canvas size: vertical by default; reel.format.width/height switches it (e.g. 1920x1080 for long-form)
const W = parseInt(reel.format?.width || 1080, 10), H = parseInt(reel.format?.height || 1920, 10), WIDE = W > H;
// timeline for analytics.mjs: what was on screen when (written to build/, copied to out/ on the final render)
// what a scene shows, in words the retention report can group by ("viewers leave at full maps")
const sceneKind = x => x._coldOf ? 'cold open' : x.footage ? 'real footage' : x.visual?.type === 'map' ? (x.visual.full ? 'full map' : 'map card')
  : x.visual?.type ? x.visual.type : (x.overlays || []).some(o => o.type === 'suspects') ? 'suspect cards' : x._inkShots || (Array.isArray(x.ink) && x.ink.length) ? 'ink story'
  : (x.actors || []).length ? ((x.actors || []).some(a => a.act) ? 'actors in action' : 'actors') + (x._world || x.world || reel.world ? '' : ' on paper') : x.theme === 'photo' ? 'photo' : x.headline ? 'headline card' : 'other';
const TIMELINE = { total: TOTAL, look: reel.world && reel.world !== 'none' ? 'world' : reel.look || ANIM.look || 'case-file', captions: SUBS.burn ? (SUBS.style || 'word') : null,
  hook: (scenes.find(x => x.vo) || {}).vo || '', format: `${W}x${H}`,
  scenes: scenes.map(x => ({ id: x.id, start: x.start, end: x.end, visual: x.visual?.type || null, kind: sceneKind(x), beat: !!x._beatOf, theme: x.theme,
    headline: [].concat(x.headline || []).join(' ').slice(0, 60) || undefined, vo: x._beatOf ? undefined : String(x.vo || '').slice(0, 140) || undefined })) };
fs.writeFileSync(path.join(build, 'timeline.json'), JSON.stringify(TIMELINE, null, 1));
const data = {
  size: { w: W, h: H }, layout: reel.layout || null, world: reel.world || null, geo: GEO ? { countries: GEO.countries } : null, mascot: reel.mascot || null, ai_label: reel.ai_label ?? SETTINGS.images?.ai_label ?? false, mouth: MOUTH,
  brand: Object.assign({ name: 'YOUR BRAND', accent: '#C8302A' }, reel.brand || {}),
  scenes, total: TOTAL,
  transition: ANIM.transition || 'auto', camera: ANIM.camera || 'push', camera_amount: ANIM.camera_amount ?? 1, film_fx: ANIM.film_fx !== false,
  art_enter: ANIM.sketch_art ? 'sketch' : (ANIM.art_enter || 'fadeUp'), headline_fx: ANIM.headline_fx || null,
  entrance_sfx: (reel.audio?.entrance_sfx ?? SETTINGS.audio?.entrance_sfx ?? true) !== false && reel.audio?.sfx !== false,
  // collage look (from paper cut-out explainers): cut-out finish, stop-motion on twos, scribble wipes
  look: reel.look || (ANIM.look !== 'auto' ? ANIM.look : null) || null,              // case-file (default) · collage · chalkboard · blueprint · comic · vhs · newsprint
  finish: ANIM.finish || ((reel.look || ANIM.look) === 'collage' ? 'collage' : null),
  stop_motion: ANIM.stop_motion != null ? ANIM.stop_motion : ((reel.look || ANIM.look) === 'collage' ? 2 : null),
  backing: ANIM.backing || null, backing_color: ANIM.backing_color || null, transition_color: ANIM.transition_color || null,
  subtitles: SUBS.burn ? SUBS : null, subs: SUBS.burn ? subtitleChunks() : [],
};
const css = fs.readFileSync(path.join(HERE, 'engine', 'engine.css'), 'utf8');
const js = fs.readFileSync(path.join(HERE, 'engine', 'engine.js'), 'utf8');
// fonts from the skill's cache, embedded (fonts.mjs); the online link only until a first download has worked
const { localFontsCss, fontFamilies, DEFAULT_FONTS_URL } = await import('./fonts.mjs');
const fontsUrl = reel.fonts_url || DEFAULT_FONTS_URL;
const fontCss = await localFontsCss(fontsUrl, path.join(HERE, '..', 'sfx-cache'), { allowNetwork: !flag('offline') });
const pageHtml = d => `<!doctype html><html><head><meta charset="utf-8">
${fontCss ? `<style>${fontCss}</style>` : `<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link rel="stylesheet" href="${fontsUrl}">`}
<style>${css}html,body,#stage{width:${W}px;height:${H}px}.ovsvg{width:${W}px;height:${H}px}.cmp-vs{left:${W / 2}px}${reel.css || ''}</style></head><body><div id="stage"></div>
<script>window.REEL=${JSON.stringify(d).replace(/</g, '\\u003c')};</script><script>${js}</script></body></html>`;
const html = pageHtml(data);
const htmlPath = path.join(build, 'index.html');
fs.writeFileSync(htmlPath, html);

// ---------- GPU first (see gpu.mjs): dedicated GPU → integrated graphics → CPU ----------
const GPU = gpuPref(SETTINGS);
const GPU_ARGS = browserGpuArgs(GPU);
const pickEncoder = prev => pickEncoderFor(prev, GPU);

// ---------- browser ----------
const { chromium } = await import('playwright-core');
async function launch() {
  const tries = [];
  if (process.env.CHROME_PATH) tries.push({ executablePath: process.env.CHROME_PATH });
  tries.push({}, { channel: 'chrome' }, { channel: 'msedge' }, { channel: 'chromium' });
  for (const o of tries) {
    try { return await chromium.launch({ ...o, args: ['--disable-gpu-vsync', '--force-color-profile=srgb', '--hide-scrollbars', ...GPU_ARGS] }); } catch (e) { /* try next */ }
  }
  throw new Error('No Chromium found. Install Google Chrome or set CHROME_PATH.');
}
const preview = flag('preview');
const scale = preview ? 0.5 : parseFloat(opt('scale', '1'));
const fps = parseInt(opt('fps', preview ? '15' : String(reel.format?.fps || 30)), 10);
const browser = await launch();
const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: scale });
// parallel capture: frames are independent (window.__seek is stateless), so N tabs render them at once
// --cool (or settings render.profile "cool"): 3 tabs; slower, but the laptop stays quieter and cooler
const COOL = flag('cool') || SETTINGS.render?.profile === 'cool';
const WORKERS = Math.max(1, Math.min(12, parseInt(opt('workers', COOL ? 3 : SETTINGS.render?.workers || 0), 10) || Math.max(2, Math.min(8, Math.floor((await import('node:os')).cpus().length / 3)))));
const gpuName = await page.evaluate(() => { try { const g = document.createElement('canvas').getContext('webgl'), e = g && g.getExtension('WEBGL_debug_renderer_info');
  return g ? String(e ? g.getParameter(e.UNMASKED_RENDERER_WEBGL) : 'webgl').replace(/^ANGLE \([^,]*,\s*/, '').replace(/\s*\(0x[0-9A-F]+\).*$/i, '') : 'software'; } catch { return 'unknown'; } });
if (GPU !== 'off' && /intel|swiftshader|software|microsoft basic/i.test(gpuName) && GPU !== 'intel') console.warn(`! browser is drawing on ${gpuName}, not a discrete GPU`);
page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') console.log('[page]', m.text()); });
page.on('pageerror', e => console.log('[page error]', e.message));
// a page that doesn't open in time (the GPU busy with SDXL or another render, a network blip) is tried again; only the
// third failure stops the render
async function openPage(pg, file, what) {
  for (let k = 0; ; k++) {
    try { await pg.goto(pathToFileURL(file).href, { waitUntil: 'load', timeout: 90000 }); await pg.evaluate(() => window.__ready); return; }
    catch (e) { if (k >= 2) throw e; console.warn(`! ${what} didn't open (${String(e.message).split('\n')[0].slice(0, 90)}); trying again`); await new Promise(r => setTimeout(r, 2000 * (k + 1))); }
  }
}
await openPage(page, htmlPath, 'the render page');
// every font family must really load (document.fonts.check() says yes when a font has no face at all, so it can't tell)
const missingFonts = await page.evaluate(async fams => { const out = [];
  for (const f of fams) { const faces = await Promise.race([document.fonts.load(`16px "${f}"`).catch(() => []), new Promise(r => setTimeout(() => r([]), 8000))]); if (!faces.length) out.push(f); }
  return out; }, fontFamilies(fontsUrl));
if (missingFonts.length) console.warn(`\n! FONTS MISSING: ${missingFonts.join(', ')}. Titles, labels and captions will show in a thin system font.\n  The font download failed (network?) and there's no cached copy yet: render again when online (fonts are then kept in sfx-cache/fonts/).\n`);
const events = await page.evaluate(() => window.__events);
try {      // every sound cue and its time, so what will play can be checked before a render
  fs.writeFileSync(path.join(build, 'sfx.json'), JSON.stringify(events.map(e => ({ t: +(+e.t).toFixed(2), type: e.type, vol: e.vol, ...(e.find ? { find: e.find } : {}), ...(e.prompt ? { prompt: e.prompt } : {}) })), null, 1));
} catch { /* not needed to render */ }
const fellBack = await page.evaluate(() => window.__fallbacks || 0);
// an actor with nothing to draw is an empty hole in the scene: say so by name (a layout hint about it would mislead)
{
  const holes = await page.evaluate(() => (window.__emptyActors ? window.__emptyActors() : [])).catch(() => []);
  if (holes.length) { console.warn(`! ✘ ${holes.length} actor(s) have no picture, clip or drawing, so nothing shows there:`);
    for (const x of holes.slice(0, 12)) console.warn(`   - ${x.scene}/${x.id}: ${x.clip ? 'its 3D clip is not linked (render it, then set "video")' : x.prompt ? 'its picture is not made yet (node scripts/imagegen.mjs)' : 'give it "image", "video" or "svg_file"'}`);
    if (holes.length > 12) console.warn(`   … and ${holes.length - 12} more`); }
}
const WORLDCHK = await page.evaluate(() => (window.__worldCheck ? window.__worldCheck() : [])).catch(() => []);
if (fellBack) console.warn(`! ${fellBack} image(s) failed to load in the browser; their hand-drawn fallback was used.`);
const cdp = await page.context().newCDPSession(page);
async function grabOn(pg, session, time, type = 'jpeg', quality = parseInt(opt('quality', '90'), 10)) {
  const late = await pg.evaluate(async tt => { await window.__seek(tt); return window.__late.shift(); }, time);
  if (late) throw new Error(`the clip ${late.clip} did not reach ${time.toFixed(2)} s in time, so this frame would show an old picture. Close other heavy programs and render again with fewer tabs (--workers 2), or check that the clip plays`);
  const r = await session.send('Page.captureScreenshot', { format: type, quality: type === 'jpeg' ? quality : undefined, optimizeForSpeed: true });
  return Buffer.from(r.data, 'base64');
}
const grab = (time, type, quality) => grabOn(page, cdp, time, type, quality);
const extraBrowsers = [];
async function openWorkers(n) {
  const out = [{ pg: page, cdp }];
  const PROCS = Math.max(1, parseInt(process.env.CLIFFHANGER_BROWSERS || SETTINGS.render?.browsers || '1', 10));
  const extra = await Promise.all(Array.from({ length: Math.min(PROCS, n) - 1 }, () => launch()));
  extraBrowsers.push(...extra);
  await Promise.all(Array.from({ length: n - 1 }, async (_, i) => {
    const host = [browser, ...extra][(i + 1) % Math.min(PROCS, n)];
    let pg;
    try {                        // a capture tab that won't open is left out: the render carries on with fewer tabs
      pg = await host.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: scale });
      pg.on('pageerror', e => console.log('[page error]', e.message));
      await openPage(pg, htmlPath, `capture tab ${i + 2}`);
      out.push({ pg, cdp: await pg.context().newCDPSession(pg) });
    } catch (e) { console.warn(`! capture tab ${i + 2} left out (${String(e.message).split('\n')[0].slice(0, 80)}); rendering with fewer tabs`); try { await pg?.close(); } catch { /* gone */ } }
  }));
  // every extra tab must draw burned captions exactly like the main tab (a tab that doesn't is reloaded, then dropped)
  const subs = data.subs || [];
  if (subs.length && out.length > 1) {
    const c = subs[Math.floor(subs.length / 2)], probeT = c.words[0].s + 0.05;
    const want = await page.evaluate(tt => window.__subsProbe(tt), probeT);
    for (let i = out.length - 1; i >= 1; i--) {
      let got = await out[i].pg.evaluate(tt => window.__subsProbe(tt), probeT);
      if (got !== want) {
        console.warn(`! capture tab ${i + 1}: captions differ from the main tab (${got} vs ${want}); reloading it`);
        await out[i].pg.reload({ waitUntil: 'load' }); await out[i].pg.evaluate(() => window.__ready);
        got = await out[i].pg.evaluate(tt => window.__subsProbe(tt), probeT);
        if (got !== want) { console.warn(`! capture tab ${i + 1}: still different, not using it`); await out[i].pg.close(); out.splice(i, 1); }
      }
    }
  }
  return out;
}

// ---------- engagement check (rules + sources: references/engagement.md) ----------
// Measurable things that move retention. It can't promise virality; it catches what reliably loses viewers.
// overlays that pop in mid-shot (a lens, a stamp, a chip…) are a new thing to look at: a cut-in. A shot is only as
// long as its longest stretch without a beat, a cut or a cut-in.
const CUT_IN = new Set(['lens', 'stamp', 'chip', 'callout', 'art', 'labfile', 'terminal', 'counter', 'tag', 'pill', 'line', 'facts', 'checklist', 'rings', 'reticle', 'spotlight', 'radar', 'meter', 'ruler']);
function changeTimes(x, end = x.end) {          // when something new happens on screen inside one scene (cut-ins, list items, actors moving)
  const lineAt = x.visual?.type === 'notepad' ? (x.visual.lines || []).filter(l => l && typeof l === 'object' && l.at != null).map(l => ({ at: l.at })) : [];
  const items = (x.overlays || []).filter(o => ['facts', 'checklist'].includes(o.type)).flatMap(o => [].concat(o.items || []).filter(it => it && typeof it === 'object' && it.at != null));
  const blips = (x.overlays || []).filter(o => o.type === 'radar').flatMap(o => (o.blips || []).filter(b => b && b.at != null));
  const acts = (x.actors || []).flatMap(a => [a.at != null ? { at: a.at } : null, ...[].concat(a.path || []).filter(p => p && p.at != null), a.exit_at != null ? { at: a.exit_at } : null]).filter(Boolean);
  return [...(x.overlays || []).filter(o => CUT_IN.has(o.type) && o.at != null), ...lineAt, ...items, ...blips, ...acts].map(o => atTime(x, o.at))
    .filter(t => t > x.start + 0.5 && t < end - 0.5).sort((a, b) => a - b);
}
function longestStretch(x, end = x.end) {
  const ts = changeTimes(x, end);
  let prev = x.start, m = 0;
  for (const t of [...ts, end]) { m = Math.max(m, t - prev); prev = t; }
  return m;
}
const main0 = () => scenes.filter(x => !x._beatOf);
function engagementCheck() {
  const out = [], add = (ok, rule, detail, fix) => out.push({ ok, rule, detail, fix: ok ? undefined : fix });
  const main = scenes.filter(x => !x._beatOf), first = main[0] || {};
  const words = main.flatMap(x => (x.words || []).map(w => ({ ...w, abs: x.start + w.s })));
  const firstWord = words.length ? words[0].abs : (first.vo ? first.vo_at : null);
  // 1. hook: narration starts at once
  if (firstWord != null) add(firstWord <= 0.6, 'Hook starts immediately', `first word at ${firstWord.toFixed(2)} s`, 'start the voice by 0.5 s: no intro, logo or silence at the start (lead: 0)');
  // 2. hook line: short curiosity line (best ~9 words in informational niches)
  const hookWords = String(first.vo || '').trim().split(/\s+/).filter(Boolean).length;
  // measured in seconds of speech, so it works in every language (Urdu needs more words than English for the same line)
  const hookSec = timings.scenes[first.id]?.duration;
  if (hookWords && hookSec) add(hookSec <= 5.2, 'Short hook line', `${hookSec.toFixed(1)} s to say the first line (${hookWords} words)`, 'cut the first line to a short question or surprising claim, said in under ~5 s');
  else if (hookWords) add(hookWords <= 14, 'Short hook line', `${hookWords} words in the first line`, 'cut the first line to a 6–12 word question or surprising claim');
  // 3. headline on screen within 1 s
  const hl = first.headline && (Array.isArray(first.headline) ? first.headline.length : 1);
  const picOpen = !!first._inkShots || !!first._coldOf || ((first.actors || []).length > 0 && (first.overlays || []).some(o => ['pill', 'line', 'facts', 'stamp', 'chip', 'tag', 'big'].includes(o.type)));
  add(!!hl || picOpen, 'Headline on screen at once', hl ? 'first scene has a headline' : first._coldOf ? 'cold open: a flash of the climax carries it' : first._inkShots ? 'ink story opening: the picture and captions carry it' : picOpen ? 'world opening: the moving picture and a label carry it' : 'first scene has no headline', 'give scene 1 a headline that states the question (works on mute)');
  // 4. pacing: a new visual every 2.5–4 s, nothing held longer than 5 s (8 s on 16:9 long-form)
  const ordered = [...scenes].sort((a, b) => a.start - b.start);
  const isHold = x => x.hold === true || (x.overlays || []).some(o => o.type === 'countdown');        // play-along stills and "think" pauses are held on purpose
  const shotsAll = ordered.flatMap((x, i, arr) => { const end = i + 1 < arr.length ? arr[i + 1].start : TOTAL;
    if (x._inkShots) return x._inkShots.map((a, k) => { const b = k + 1 < x._inkShots.length ? x._inkShots[k + 1] : end; return { d: b - a, run: b - a, id: x.id, hold: false }; });   // each ink shot is a visual
    if ((x.actors || []).length) {      // world scenes: each new label, list item or actor move is a new visual (no cut needed)
      const ts = [x.start, ...changeTimes(x, end).filter((t, k, a) => t - (k ? a[k - 1] : x.start) >= 1.2), end];
      return ts.slice(1).map((b, k) => ({ d: b - ts[k], run: b - ts[k], id: x.id, hold: false, last: i === arr.length - 1 && k === ts.length - 2 }));
    }
    return [{ d: end - x.start, run: longestStretch(x, end), id: x.id, hold: isHold(x), last: i === arr.length - 1, endcard: x.visual?.type === 'endcard' }]; })
    .filter(o => o.d > 0.05 && !(o.last && (WIDE || o.endcard)));   // end card holds on purpose
  const shots = shotsAll.map(o => o.d), free = shotsAll.filter(o => !o.hold), longestShot = free.reduce((a, b) => (b.run > a.run ? b : a), { run: 0, id: '' });
  const cap = WIDE ? 8 : 5, nHold = shotsAll.filter(o => o.hold && o.d > cap + 0.5).length;
  const avg = shots.reduce((a, b) => a + b, 0) / Math.max(1, shots.length), longest = longestShot.run;
  add(avg >= 2 && avg <= (WIDE ? 6 : 4.5), 'Visual changes every 2.5–4 s', `average ${avg.toFixed(1)} s per visual`, avg < 2 ? 'slow down: under 2 s per shot lowers retention (too fast to follow)' : 'add "beats" (a new visual mid-line) so something changes every 2.5–4 s');
  add(longest <= cap + 0.5, `No visual held over ${cap} s`, `longest ${longest.toFixed(1)} s: ${longestShot.id}${nHold ? ` (${nHold} intentional hold${nHold > 1 ? 's' : ''} not counted)` : ''}`, 'split the longest scene with beats, or a cut-in (lens, chip, stamp) that appears mid-line ("at": "word:…")');
  // 4b. long videos: the picture itself must change. A label popping up over the same picture is not a new picture
  let variety = null;
  if (WIDE) {
    const pp = picturePace(scenes, TOTAL, atTime);
    if (pp) add(pp.avg <= 7 && pp.longest.d <= 12.5, 'The picture itself changes', `a new picture every ${pp.avg.toFixed(1)} s on average, longest ${pp.longest.d.toFixed(1)} s (${pp.longest.id}); labels don't count`,
      `aim for ≤ 7 s on average and nothing over 12 s: "beats" with another picture, a close-up, footage, or an actor that moves: ${pp.long.filter(x => x.d > 10).slice(0, 8).map(x => `${x.id} ${x.d.toFixed(0)} s`).join(', ') || pp.long.slice(0, 5).map(x => x.id).join(', ')}`);
    const sp = TOTAL > 120 ? samePicture(scenes, TOTAL) : null;
    if (sp) variety = { ok: sp.share <= 0.4, detail: `the most used picture (${sp.name}) fills ${Math.round(sp.share * 100)}% of the video`, fix: 'keep one picture under about 40%: swap some of its scenes for a place, a person, an object close-up, footage or a comparison' };
  }
  // 5. length
  if (!WIDE) add(TOTAL >= 30 && TOTAL <= 90, 'Length 30–90 s (best 45–60)', `${TOTAL.toFixed(0)} s`, TOTAL > 180 ? 'over 3:00 is not shown to non-followers on Reels and is the Shorts maximum: cut it down' : TOTAL < 30 ? 'very short: data favour 30–60 s for reach' : 'aim for 45–60 s; trim weaker beats');
  // 6. narration pace
  const speech = main.reduce((a, x) => a + (x.vo_dur || 0), 0), nWords = main.reduce((a, x) => a + String(x.vo || '').trim().split(/\s+/).filter(Boolean).length, 0);
  if (speech > 5 && nWords) { const wpm = nWords / speech * 60; add(wpm >= 140 && wpm <= 215, 'Narration 160–190 words/min', `${wpm.toFixed(0)} wpm`, wpm < 140 ? 'too slow: run tighten.py (e.g. 1.14 0.24) or cut words' : 'too fast to follow: add pauses or split lines'); }
  // 7. headlines are keywords, not the transcript (redundant on-screen text hurts learning)
  const norm = x => String(x).toLowerCase().replace(/[^a-z0-9\u0600-\u06ff\u0900-\u097f ]/g, ' ').split(/\s+/).filter(Boolean);
  const copied = main.filter(x => x.headline && x.vo && (() => { const h = norm([].concat(x.headline).join(' ')), v = norm(x.vo); return h.length >= 6 && h.filter(w => v.includes(w)).length / h.length > 0.9 && h.length >= v.length * 0.7; })());
  add(!copied.length, 'Headlines are keywords, not the transcript', copied.length ? `${copied.length} scene(s) repeat the narration word for word` : 'short keyword headlines', `shorten: ${copied.slice(0, 3).map(x => x.id).join(', ')}`);
  // 8. ending opens a new question (Part 2) or loops back
  const last = [...main].reverse().find(x => x.vo) || {};
  const opens = /[?\u061F\uFF1F]/.test(String(last.vo || '')) || !!reel.series?.next || /part\s*2|next|tomorrow|follow|فالو|फॉलो|اگلی قسط|अगला भाग/i.test(String(last.vo || ''));
  if (!WIDE) add(opens, 'Ending opens the next question', opens ? 'ends on a question / Part 2 tease' : 'ending closes everything', 'end on the new, related question Part 2 will answer (last 5 s)');
  // question chain (advice, not scored): keep closing one question and opening the next, so there's rarely a long
  // stretch with nothing left to wonder about. Uses the scenes' "opens" labels, else a rough English guess.
  let loops = null;
  if (HOOKS && HOOKS.questionChain) {
    const qc = HOOKS.questionChain(main.map(x => ({ id: x.id, vo: x.vo, opens: x.opens, visual: x.visual, start: x.start, dur: x.vo_dur || x.dur })));
    const capQ = WIDE ? 30 : 12, labelled = main.filter(x => x.vo && x.opens !== undefined).length >= main.filter(x => x.vo).length * 0.6;
    if (qc.judged) {
      const ok = qc.flat.secs <= capQ + 0.5, detail = `${Math.round(qc.share * 100)}% of lines leave a question · longest stretch with nothing to wonder about ${qc.flat.secs.toFixed(0)} s${qc.flat.ids.length ? ` (${qc.flat.ids.slice(0, 6).join(', ')})` : ''}`;
      const fix = `long stretch with no open question: give one of those lines a detail that makes viewers ask "wait, why?" (node scripts/hooks.mjs loops ${path.basename(proj)})`;
      loops = { ok, detail: detail + (labelled ? '' : ' (a rough guess from cue words)'), fix };
    }
  }
  // re-hooks (advice, 16:9): about every 90 s, a line that pulls the viewer on ("but that's not the strangest part"),
  // a new open question, a chapter, or a scene marked "rehook". Long gaps are where long videos lose viewers.
  let rehooks = null;
  if (WIDE && TOTAL > 180) {
    const RH = /\b(but that'?s not|that'?s not (even )?the (strangest|weirdest|worst|best|craziest)|it gets (worse|stranger|weirder)|here'?s where it gets|and that'?s when|but there'?s a (problem|catch)|the real (story|question|answer)|what happened next|nobody expected|wait)\b|کہانی یہیں ختم نہیں|اصل کہانی|یہ تو (صرف )?شروعات|اس سے بھی (عجیب|بڑا|خطرناک)|لیکن اصل سوال|مگر یہاں سے|कहानी यहीं खत्म नहीं|असली कहानी|ये तो (बस )?शुरुआत|इससे भी (अजीब|बड़ा|खतरनाक)|लेकिन असली सवाल/i;
    const marks = main.filter(x => x.start > 20 && x.visual?.type !== 'endcard' && (x.rehook || x.chapter || RH.test(String(x.vo || '')) || /[?\u061F]\s*$/.test(String(x.vo || '').trim()))).map(x => x.start);
    const pts = [0, ...marks, Math.max(0, TOTAL - 20)];
    let gap = { secs: 0, from: 0 };
    for (let i = 1; i < pts.length; i++) if (pts[i] - pts[i - 1] > gap.secs) gap = { secs: pts[i] - pts[i - 1], from: pts[i - 1] };
    const mm = x => `${Math.floor(x / 60)}:${String(Math.floor(x % 60)).padStart(2, '0')}`;
    rehooks = { ok: gap.secs <= 120, detail: `${marks.length} re-hook(s) · longest gap ${mm(gap.secs)} (from ${mm(gap.from)})`,
      fix: `add a re-hook around ${mm(gap.from + Math.min(90, gap.secs / 2))}: a line that pulls the viewer on ("but that's not the strangest part", a new question), and "rehook": "…" on that scene for a stamp (references/story-engine.md)` };
  }
  // 9. world scenes: the subject fills the frame, and the scene shows where it is (WORLDCHK is measured in the page)
  const WC = (WORLDCHK || []).filter(c => main.some(x => x.id === c.id));
  if (WC.length >= 2) {
    const minFill = WIDE ? 0.05 : 0.07, small = WC.filter(c => Math.max(c.fill, c.group) < minFill);
    add(small.length <= Math.max(1, Math.floor(WC.length * 0.2)), 'Subjects fill the frame',
      small.length && small.every(c => !Math.max(c.fill, c.group)) ? `nothing is drawn in ${small.slice(0, 8).map(c => c.id).join(', ')}: a missing picture, or a 3D clip that isn't rendered or linked ("video")` : small.length ? `${small.length}/${WC.length} world scenes have a subject under ${Math.round(minFill * 100)}% of the frame (${small.slice(0, 5).map(c => `${c.id} ${(Math.max(c.fill, c.group) * 100).toFixed(1)}%`).join(', ')})` : `every world scene's subject fills at least ${Math.round(minFill * 100)}% of the frame`,
      `make the subject bigger ("w" or "m"), crop it by the frame edge, add a "group" (a pod, a school, a herd), or a camera zoom "to" it: ${small.slice(0, 4).map(c => c.id).join(', ')}`);
    const SEA = /\b(ship|boat|icebreak\w*|vessel|yacht|ferry|tanker|trawler|sailboat|canoe|raft|kayak|buoy|oil rig)\b/i, SUNK = /\b(wreck|sunk|sunken|submarine|sub)\b/i;
    const LAND = /\b(tree|trees|forest|fern|ferns|palm|conifer|beech|pine|oak|bush|plant|dinosaur|dino|frog|tent|explorer|scientist|person|man|woman|boy|girl|child|people|house|hut|car|truck|horse|deer|elephant|lion|tiger|camel|cow|dog|cat|bear|wolf|fox|mountain|building|tower|castle|drill tower|rover|soldier|farmer)\b/i;
    const nowhere = WC.filter(c => {
      if (c.ground) return false;
      const txt = c.actors.join(' ').replace(/[-_/.]/g, ' ');
      if (SEA.test(txt) && !SUNK.test(txt)) return true;                // a ship never belongs in an empty field: it floats on the sea
      return LAND.test(txt) && !['deep', 'shallow', 'abyss'].includes(c.preset);   // void / space / sky presets: a tree or a frog in nowhere (exhibits like fossils and bones are fine in void)
    });
    const hint = c => { const txt = c.actors.join(' ').replace(/[-_/.]/g, ' ') + ' ' + c.vo;
      return /\b(beach|shore|coast|seaside)\b/i.test(txt) ? `${c.id}: "ground": "beach" + "stand": true` : SEA.test(txt) && /\b(seafloor|seabed|sea floor|ocean floor|drill)\b/i.test(txt) ? `${c.id}: "ground": ["sea", "seabed"], the ship "stand": "surface"` : SEA.test(txt) ? `${c.id}: "ground": "sea" + "stand": "surface"` : /\b(tree|trees|forest|rainforest|fern|ferns|palm|conifer|beech|frog|dinosaur|dino)\b/i.test(txt) ? `${c.id}: "ground": "forest"` : /\b(ice|antarctic|antarctica|arctic|polar|snow|tent|explorer)\b/i.test(txt) ? `${c.id}: "ground": "ice"` : `${c.id}: "ground": "grass" or "desert"`; };
    add(!nowhere.length, 'Scenes show a setting', nowhere.length ? `${nowhere.length} world scene(s) put a ship, tree, animal or person in an empty field (${nowhere.slice(0, 5).map(c => `${c.id} in "${c.preset}"`).join(', ')})` : 'every subject is somewhere: sea, seabed, land, ice or open water',
      `draw where they are and stand them on it: ${nowhere.slice(0, 4).map(hint).join('; ')} (references/world-look.md, Ground)`);
  }
  // a centred chapter card on a light world: the red second line almost disappears
  const pale = scenes.filter(s => s.chapter && s.headline && s.headline_style === 'center' && isLightWorld(s.world, reel.world));
  if (scenes.some(s => s.chapter && s.headline && s.headline_style === 'center')) add(!pale.length, 'Chapter cards are readable', pale.length ? `${pale.length} chapter card(s) on a light world (${pale.slice(0, 5).map(s => s.id).join(', ')}): the red line is hard to read` : 'every chapter card sits on a dark world',
    `"world": "void" on those scenes (localize.mjs does this for a language version unless its lines file sets "world")`);
  // 10. the opening follows the recipe of the long-form hits: put the viewer there, state a rule, break it, knock down
  // the usual answer, ask the one question. Scenes can label their beat ("beat": "you" | "rule" | "break" | "myth" | "question").
  {
    const span = WIDE ? 50 : 15, early = main.filter(x => x.vo && x.start < span);
    if (early.length >= 2) {
      const CUE = {
        you: /\b(you|you're|you'd|you'll|your|imagine|picture this)\b|آپ|تم |تصور|سوچیں|आप|तुम|कल्पना/i,
        rule: /\b(nothing|no one|nobody|never|always|every|the rule|almost nothing|no animal|none)\b|کبھی نہیں|کوئی نہیں|کچھ نہیں|ہمیشہ|कभी नहीं|कोई नहीं|कुछ नहीं|हमेशा/i,
        brk: /\b(except|but|until|then one|and yet|yet)\b|لیکن|مگر|سوائے|پھر|लेकिन|मगर|सिवाय|फिर/i,
        myth: /\b(most people|you'd think|you would think|you might think|you probably think|everyone (thinks|knows|assumes)|the usual answer|textbooks? say|we were told|you were told)\b|زیادہ تر لوگ|اکثر لوگ|سمجھتے ہیں|ज़्यादातर लोग|ज्यादातर लोग|सोचते हैं/i,
        question: /[?\u061F\uFF1F]/,
      };
      const lab = x => [].concat(x.beat || []).map(b => (b === 'break' ? 'brk' : b));
      const got = {};
      early.forEach((x, k) => { const v = String(x.vo);
        for (const b of lab(x)) got[b] = true;
        for (const b of Object.keys(CUE)) if (CUE[b].test(v) && (b !== 'brk' || got.rule || k > 0)) got[b] = true;
        if (x.opens) got.question = true; });
      const names = { you: 'puts the viewer there', rule: 'states a rule', brk: 'breaks it', myth: 'knocks down the usual answer', question: 'asks the question' };
      const have = Object.keys(names).filter(b => got[b]), miss = Object.keys(names).filter(b => !got[b]), need = WIDE ? 4 : 3;
      const labelled = early.some(x => x.beat);
      add(have.length >= need, 'Opening follows the story recipe', `${have.length}/5 in the first ${span} s: ${have.map(b => names[b]).join(', ') || 'none'}${labelled ? '' : ' (a rough guess from cue words; label scenes with "beat")'}`,
        `add: ${miss.map(b => names[b]).join(', ')} (references/story-engine.md, "The opening recipe")`);
    }
  }
  // story shape (advice, not scored): a list ("4 lies your brain tells", "LIE 1 OF 4") spreads the viewer's interest over
  // items they can skip; one question with the items as evidence holds them to the end
  let story = null;
  {
    const LIST = /\b(\d+|three|four|five|six|seven|eight|nine|ten)\s+(lies|reasons|things|ways|facts|signs|secrets|mistakes|myths|strangest|weirdest|biggest|deadliest|craziest|scariest|times|animals|places|tricks)\b|\b(lie|reason|fact|number|myth|sign|secret|mistake)\s*#?\s*\d+\s*(of|\/)\s*\d+\b/i;
    const hits = [reel.title, ...main.flatMap(x => [].concat(x.headline || [], x.vo || [], (x.overlays || []).map(o => o && o.text).filter(Boolean)))].filter(Boolean).map(String).filter(v => LIST.test(v));
    if (hits.length >= 2 || (reel.title && LIST.test(String(reel.title))))
      story = { detail: `built as a list (${hits.slice(0, 3).map(v => '"' + v.slice(0, 40) + '"').join(', ')})`, fix: 'find the one question behind the list ("why does your brain lie about time at all?") and make each item evidence for its answer; see story-engine.md, "The opening recipe"' };
  }
  // 11. 16:9: end card long enough for YouTube end screens (5–20 s)
  if (WIDE) { const endDur = (main[main.length - 1] || {}).dur || 0; add(endDur >= 8, 'End card covers the end screen', `last scene ${endDur.toFixed(1)} s`, 'give the end card "min": 18 so YouTube end-screen elements fit'); }
  const score = out.filter(x => x.ok).length;
  // hook panel (hooks.mjs): advice only, not part of the score; English, Urdu and Hindi hooks
  const hookLine = String(first.vo || '').trim(), hp = HOOKS && (HOOKS.langOf ? HOOKS.langOf(hookLine) : HOOKS.isEnglish(hookLine)) ? (() => { try { return HOOKS.scoreHook(hookLine, { long: WIDE }); } catch { return null; } })() : null;
  // your own numbers (analytics.mjs report → learnings.json in the workspace): the scene kinds your viewers leave
  // fastest at, and how many this video has. Advice from your data, not a rule; shown once 3+ videos are in.
  let numbers = null;
  for (const ws of [path.dirname(proj), SETTINGS.output?.projects_dir].filter(Boolean)) {
    let L = null; try { L = JSON.parse(fs.readFileSync(path.join(path.resolve(ws), 'learnings.json'), 'utf8')); } catch { continue; }
    if (!L || (L.videos || 0) < 3) break;
    const bad = (L.scene_types_worst || []).filter(x => x.n >= 3).slice(0, 2), good = (L.scene_types_best || [])[0];
    const hits = bad.map(b => ({ ...b, ids: main.filter(x => sceneKind(x) === b.k).map(x => x.id) })).filter(b => b.ids.length);
    if (hits.length) numbers = { detail: hits.map(b => `viewers leave fastest at "${b.k}" scenes (${b.avg.toFixed(2)}%/s over ${L.videos} videos); this video has ${b.ids.length} (${b.ids.slice(0, 5).join(', ')})`).join('; '),
      fix: `shorten those scenes, or give them a question or a move${good ? `; "${good.k}" scenes hold best` : ''} (learnings.md)` };
    break;
  }
  return { score: `${score}/${out.length}`, checks: out, ...(loops ? { loops } : {}), ...(rehooks ? { rehooks } : {}), ...(variety ? { variety } : {}), ...(numbers ? { numbers } : {}), ...(story ? { story } : {}), ...(hp ? { hook: { line: hookLine, verdict: hp.verdict, band: hp.band, formula: hp.formula, weakest: hp.weakest, fix: hp.fix } } : {}) };
}
function printEngagement(e) {
  console.log(`\nEngagement check: ${e.score}  (rules and sources: references/engagement.md)`);
  for (const c of e.checks) console.log(`  ${c.ok ? '✔' : '✘'} ${c.rule}: ${c.detail}${c.ok ? '' : '\n      → ' + c.fix}`);
  if (e.story) console.log(`  · story shape: ${e.story.detail}\n      → ${e.story.fix}`);
  if (e.numbers) console.log(`  · your numbers: ${e.numbers.detail}\n      → ${e.numbers.fix}`);
  if (e.rehooks) console.log(`  · re-hooks: ${e.rehooks.detail}${e.rehooks.ok ? '' : '\n      → ' + e.rehooks.fix}`);
  if (e.variety) console.log(`  · variety: ${e.variety.detail}${e.variety.ok ? '' : '\n      → ' + e.variety.fix}`);
  if (e.loops) console.log(`  · question chain: ${e.loops.detail}${e.loops.ok ? '' : '\n      → ' + e.loops.fix}`);
  if (e.hook) console.log(`  · hook panel: ${e.hook.verdict} ${e.hook.band} · ${e.hook.formula}${e.hook.band === 'STRONG' ? '' : ` · weakest ${e.hook.weakest}: ${e.hook.fix}`}  (node scripts/hooks.mjs score "…" tries rewrites)`);
}

function chaptersText() {
  const ch = scenes.filter(s => s.chapter && !s._beatOf).map(s => ({ t: s.start, title: String(s.chapter) }));
  if (!ch.length) return null;
  if (COLD && ch[0].t <= COLD.dur + 0.6) ch[0].t = 0;
  if (ch[0].t > 0.5) ch.unshift({ t: 0, title: reel.chapter_intro || 'Intro' });
  ch[0].t = 0;
  const fmt = t => { t = Math.floor(t); const h = Math.floor(t / 3600), m = Math.floor(t % 3600 / 60), sec = String(t % 60).padStart(2, '0'); return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`; };
  const warn = [];
  if (ch.length < 3) warn.push('YouTube needs at least 3 chapters');
  ch.forEach((c, i) => { const end = i + 1 < ch.length ? ch[i + 1].t : TOTAL; if (end - c.t < 10) warn.push(`"${c.title}" is shorter than 10 s (YouTube minimum)`); });
  return { text: ch.map(c => `${fmt(c.t)} ${c.title}`).join('\n') + '\n', warn };
}
const slug = (reel.slug || reel.title || path.basename(proj)).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'reel';
const ff = (a, quiet = true) => {
  const r = spawnSync('ffmpeg', ['-nostdin', '-hide_banner', '-loglevel', quiet ? 'error' : 'info', '-y', ...a], { encoding: 'utf8', maxBuffer: 1 << 26, stdio: ['ignore', 'pipe', 'pipe'] });
  if (r.status !== 0) { console.error('ffmpeg failed:', a.join(' ').slice(0, 300), '\n', r.stderr); throw new Error('ffmpeg failed'); }
  return r;
};

// ---------- designed cover: big headline + hero visual + series tag (out/cover.png, out/cover-grid.jpg) ----------
let coverMade = false;
// over: a variant (cover.variants[i]) laid over the cover settings; suffix names its files (cover-2.png, thumbnail-2.jpg)
async function makeCover(over = {}, suffix = '') {
  const cv = { ...(reel.cover || {}), ...over }, extra = [];
  const cs = scenes.find(x => x.id === cv.scene) || scenes.find(x => x.visual && x.visual.type !== 'endcard') || scenes[0];
  const sc = JSON.parse(JSON.stringify(cs));
  const cAt = Number.isFinite(+cv.at) && cv.at != null ? Math.max(0, +cv.at) : null, cDur = Math.max(3, (cAt ?? 0) + 0.1);      // "at": the moment of the scene's clip to show
  Object.assign(sc, { id: 'cover', start: 0, end: cDur, dur: cDur, vo_at: 0, vo_dur: 0, words: [], transition: 'cut', camera: 'none',
    headline_static: true, headline_fx: null, sfx: [], ambience: null, film_fx: false, beats: undefined, chrome: true });
  sc.theme = cv.theme || cs.theme;
  { const own = cs.theme || reel.theme || 'paper';     // art drawn for paper blends by multiply: on a dark cover it washes out
    if (cv.theme && cv.theme !== own && (own === 'paper' || own === 'light')) console.warn(`! cover: scene "${cs.id}" is a ${own} scene but the cover uses theme "${cv.theme}": its pictures are made for ${own} and come out faded. Pick a ${cv.theme} scene for the cover ("cover": {"scene": …}), or drop "theme".`); }
  sc.headline = cv.text || cs.headline || [reel.title.toUpperCase()];
  sc.headline_size = cv.size || 150; sc.headline_y = cv.y || 250; sc.headline_style = cv.headline_style || (sc.theme === 'photo' ? 'label' : (sc.world || reel.world) && sc.world !== false ? 'poster' : '');
  if (reel.series?.name) { sc.section = reel.series.name; sc.fig = reel.series.part; }
  if (sc.visual) Object.assign(sc.visual, { at: 0, enter: 'none', motion: 'none', reveal_at: 0, mystery: cv.keep_mystery ? sc.visual.mystery : false }, cv.visual || {});
  if (Array.isArray(sc.actors)) sc.actors = sc.actors.map(a => {          // world actors hold still where they end up
    const last = [].concat(a.path || []).filter(p => p && typeof p === 'object').pop() || {};
    const b = { ...a, at: 0, from: undefined, exit: undefined, path: undefined, until: undefined, drift: 0, sfx: undefined, x: last.x ?? a.x, y: last.y ?? a.y };
    return Object.assign(b, a.cover || {});
  });
  // poster thumbnail: the biggest cut-out huge and cut off by the right edge, facing the words; the smallest one tiny
  // for scale with a red arrow to it; the world sunk to near-black. Matches the look of top whale/animal channels.
  const poster = cv.style === 'poster' && Array.isArray(sc.actors) && sc.actors.length;
  if (poster) {
    const size = a => a.m != null ? +a.m * 1e4 : /%$/.test(String(a.w)) ? parseFloat(a.w) / 100 * W : +a.w || 0;
    const byId = id => sc.actors.find(a => a.id === id);
    const subj = byId(cv.subject) || [...sc.actors].sort((p, q) => size(q) - size(p))[0];
    const rest = sc.actors.filter(a => a !== subj), small = cv.small === false ? null : byId(cv.small) || rest.sort((p, q) => size(p) - size(q))[0] || null;
    const S0 = { m: undefined, far: 0, silhouette: false, blur: 0, glow: undefined, opacity: 1, drift: 0, shadow: false };
    // placed by its head: the front edge at subject_left (share of the width), the rest runs off the right side
    const sw = cv.subject_w || Math.round(W * (WIDE ? 1.3 : 1.6)), sx = cv.subject_x ?? Math.round(W * (cv.subject_left ?? (WIDE ? 0.34 : 0.12)) + sw / 2), sy = cv.subject_y ?? Math.round(H * (WIDE ? 0.6 : 0.58));
    sc.actors = [{ ...subj, ...S0, w: sw, x: sx, y: sy, z: 1, flip: cv.flip ?? (subj.faces !== 'left') }];
    if (small) {
      const mw = cv.small_w || Math.round(W * (WIDE ? 0.055 : 0.09)), mx = cv.small_x ?? Math.round(W * (WIDE ? 0.2 : 0.3)), my = cv.small_y ?? Math.round(H * (WIDE ? 0.72 : 0.36));
      sc.actors.push({ ...small, ...S0, w: mw, x: mx, y: my, z: 2, flip: small.faces === 'left' });
      // the arrow leaves from under the words (Anton is ~0.45 em a letter) and lands just above the small one
      const tl = [].concat(cv.text || cs.headline || []).map(String), tsz = cv.size || (WIDE ? 160 : 170), ty = cv.y || Math.round(H * (WIDE ? 0.09 : 0.1));
      const tw = Math.max(0, ...tl.map(l => l.length)) * tsz * 0.45, ax = Math.round(84 + Math.min(tw, W * 0.45) * 0.7), ay = Math.round(ty + tl.length * tsz * 0.98 + 24);
      if (cv.arrow !== false) extra.push({ type: 'arrow', x1: ax, y1: ay, x2: mx + Math.round(mw * 0.35), y2: my - Math.round(mw * 0.7), color: '#E8453A', stroke: WIDE ? 10 : 12 });
    }
    if (cv.keep_actors) sc.actors.push(...rest.filter(a => a !== small).map(a => ({ ...a, far: 0.6 })));
    sc.poster = true; sc.headline_style = cv.headline_style || 'thumb';
    sc.headline_y = cv.y || Math.round(H * (WIDE ? 0.09 : 0.1)); sc.headline_size = cv.size || (WIDE ? 160 : 170);
  }
  const keep = (sc.overlays || []).filter(o => !poster && (cv.keep_overlays || o.type === 'art' || (o.type === 'spotlight' && !o.on)))       // illustrations are part of the picture
    .map(o => ({ ...o, at: 0, enter: 'none', reveal_at: 0, mystery: false, sfx: undefined }));
  if (reel.series?.part) keep.push({ type: 'tag', kicker: String(reel.series.name || '').toUpperCase(), text: `PART ${reel.series.part}`, x: cv.tag_x || 270, y: cv.tag_y || (WIDE ? H - 170 : 1560), rot: -4, at: 0, enter: 'none' });
  sc.overlays = keep.concat([...(cv.overlays || []), ...extra].map(o => ({ ...o, at: 0, enter: o.enter || 'none' })));      // e.g. an arrow to the small diver
  const d = { ...data, scenes: [sc], total: cDur, subs: [], subtitles: null, transition: 'cut', camera: 'none' };
  const cp = path.join(build, 'cover.html'); fs.writeFileSync(cp, pageHtml(d));
  const pg = await browser.newPage({ viewport: { width: W, height: H } });
  await openPage(pg, cp, 'the cover page');
  await pg.evaluate(t => window.__seek(t), cAt ?? 2.95);
  const png = path.join(outDir, `cover${suffix}.png`); await pg.screenshot({ path: png });
  // words on words: a 3D clip can carry its own text (an altitude counter), and the cover's headline lands on it. Lettering
  // under the headline shows as many very sharp edges (measured: 2-3.5% of the pixels; mountains, cells, a DNA helix under 0.8%).
  try {
    const box = await pg.evaluate(() => { const els = [...document.querySelectorAll('.hl')].filter(e => e.offsetWidth); if (!els.length || !document.querySelector('video,.actor img')) return null;
      const r = els.map(e => { const g = document.createRange(); g.selectNodeContents(e); return g.getBoundingClientRect(); }); els.forEach(e => { e.style.visibility = 'hidden'; e.querySelectorAll('*').forEach(c => { c.style.visibility = 'hidden'; }); });
      const x = Math.max(0, Math.min(...r.map(q => q.left))), y = Math.max(0, Math.min(...r.map(q => q.top))); return { x, y, width: Math.min(innerWidth, Math.max(...r.map(q => q.right))) - x, height: Math.min(innerHeight, Math.max(...r.map(q => q.bottom))) - y }; });
    if (box && box.width > 40 && box.height > 40) {
      const w = Math.round(box.width / 2), h = Math.round(box.height / 2);
      const g = spawnSync('ffmpeg', ['-nostdin', '-v', 'error', '-f', 'png_pipe', '-i', '-', '-vf', `scale=${w}:${h},format=gray`, '-f', 'rawvideo', '-'], { input: await pg.screenshot({ clip: box }), maxBuffer: 1 << 26 }).stdout;
      let sharp = 0; for (let y = 0; y < h - 1; y++) for (let x = 0; x < w - 1; x++) { const i = y * w + x; if (Math.max(Math.abs(g[i] - g[i + 1]), Math.abs(g[i] - g[i + w])) > 120) sharp++; }
      if (sharp / (w * h) > 0.014) console.warn(`! cover${suffix}: the words sit on top of lettering or very busy detail in scene "${cs.id}", so neither reads: move them ("cover": {"y": …}), pick another moment ("at") or another scene`);
    }
  } catch { /* a hint only */ }
  await pg.close();
  if (WIDE) ff(['-i', png, '-vf', 'scale=1280:720', '-frames:v', '1', '-update', '1', '-q:v', '2', path.join(outDir, `thumbnail${suffix}.jpg`)]);   // YouTube thumbnail (1280x720)
  else ff(['-i', png, '-vf', 'crop=1080:1440:0:240', '-frames:v', '1', '-update', '1', '-q:v', '3', path.join(outDir, `cover-grid${suffix}.jpg`)]);   // what the profile grid shows
  return png;
}
// cover.variants: up to 2 more thumbnails for YouTube's Test & Compare (same video, different words or subject)
async function makeVariants() { const out = []; for (const [i, v] of [].concat(reel.cover?.variants || []).slice(0, 2).entries()) out.push(await makeCover(v && typeof v === 'object' && !Array.isArray(v) ? v : { text: [].concat(v) }, '-' + (i + 2))); return out; }
if (flag('cover')) { const c = await makeCover(); const variants = await makeVariants(); await browser.close(); FINISHED = true; console.log(JSON.stringify({ cover: c, ...(variants.length ? { variants } : {}), grid: path.join(outDir, WIDE ? 'thumbnail.jpg' : 'cover-grid.jpg') }, null, 1)); process.exit(0); }

// the mood's track for this reel: skips tracks the last few reels in this workspace used, and genres in music_avoid
// the reel's list, plus settings audio.music_avoid, plus the workspace's style.json (shared by language copies and channels)
const musicAvoidTags = cfg => [...new Set([].concat(cfg.music_avoid || [], SETTINGS.audio?.music_avoid || [], WS_MUSIC_AVOID).map(String).filter(Boolean))];
const musicDirs = cfg => [].concat(cfg.music_dir || []).filter(Boolean).map(d => path.resolve(proj, d));
for (const d of musicDirs(reel.audio || {})) if (!fs.existsSync(d)) console.warn(`! audio.music_dir not found: ${d}`);
async function chooseMusic(cfg, allowNetwork) {
  const { findMusic } = await import('./sfx.mjs');
  const recentN = cfg.music_avoid_recent ?? 5, avoid = [];           // tracks used by the last N reels rendered in this workspace
  if (recentN > 0) try {
    const ws = path.dirname(proj);
    const sib = fs.readdirSync(ws, { withFileTypes: true }).filter(d => d.isDirectory() && path.join(ws, d.name) !== proj)
      .map(d => path.join(ws, d.name, 'credits.json')).filter(f => fs.existsSync(f)).map(f => ({ f, m: fs.statSync(f).mtimeMs })).sort((a, b) => b.m - a.m).slice(0, recentN);
    for (const x of sib) for (const c of JSON.parse(fs.readFileSync(x.f, 'utf8'))) if (c.kind === 'music') avoid.push({ file: String(c.file).replace(/^music: /, ''), reel: path.basename(path.dirname(x.f)) });
  } catch { /* no siblings */ }
  const r = await findMusic(cfg.music_mood, { key: slug, allowNetwork, avoidTags: musicAvoidTags(cfg), defaultAvoid: cfg.music_avoid_default !== false, avoid: avoid.map(a => a.file),
    musicDir: musicDirs(cfg), ownOnly: !!cfg.music_own_only,
    prefer: (() => { try { return String(JSON.parse(fs.readFileSync(path.join(proj, 'credits.json'), 'utf8')).find(c => c.kind === 'music')?.file || '').replace(/^music: /, ''); } catch { return ''; } })() });   // a re-render keeps its track
  return { r, avoid };
}
const LOUD_GENRES = /rock|metal|punk|grunge|guitar|hard ?core/i;      // inside compound tags too ("psychedelicrock")
// "bed": "composed": music written here from scratch (composer.py: keys, bass, pads, drums), so no one can claim it.
// The same reel gets the same take on every render (the seed comes from the reel); "bed_seed" picks another take.
const COMPOSED_MOODS = ['curious', 'tense', 'warm', 'mysterious', 'upbeat', 'hopeful', 'dark'];
async function composedBed(cfg, D, dir) {
  const mood = COMPOSED_MOODS.includes(cfg.bed_mood) ? cfg.bed_mood : 'curious';
  if (cfg.bed_mood && cfg.bed_mood !== mood) console.warn(`! bed_mood "${cfg.bed_mood}" is not a composed mood (${COMPOSED_MOODS.join(', ')}); using "curious"`);
  const crypto = await import('node:crypto');
  const seed = cfg.bed_seed != null && cfg.bed_seed !== '' && Number.isInteger(+cfg.bed_seed) ? +cfg.bed_seed
    : parseInt(crypto.createHash('sha1').update(String(reel.id || reel.title || path.basename(proj))).digest('hex').slice(0, 7), 16);
  const f = path.join(dir, `composed-${mood}-${seed}-${Math.ceil(D)}.wav`);
  if (!fs.existsSync(f)) {
    const { sdxlPaths } = await import('./imagegen.mjs');
    const py = (SETTINGS.images || {}).layers_python || sdxlPaths(SETTINGS.images || {}).python;
    const args = [path.join(HERE, 'composer.py'), f, '--dur', String(Math.ceil(D) + 1), '--mood', mood, '--seed', String(seed)];
    if (cfg.bed_bpm) args.push('--bpm', String(cfg.bed_bpm));
    const r = spawnSync(py, args, { encoding: 'utf8', maxBuffer: 16 << 20, timeout: 300000 });
    if (r.status !== 0 || !fs.existsSync(f)) { console.warn(`! composed music failed (${String(r.stderr || r.error || '').trim().split(/\r?\n/).pop() || 'no output'}); using the drone bed. It needs Python with numpy + scipy.`); return null; }
  }
  console.log(`music: composed here, mood "${mood}", seed ${seed} (claim-free; "bed_seed" picks another take)`);
  return f;
}
const CLAIM_NOTE = '! music: this is an online track. Its free licence does not stop the artist from claiming the video (YouTube Content ID, Facebook Rights Manager). For claim-free music put your own tracks in "audio.music_dir" (suspense-1.mp3, calm-1.mp3 …) with "music_own_only": true, or use the generated "bed"; --remux swaps the music without rendering again';
function musicLine(r, cfg) {           // title, creator, genres; a warning when a loud genre lands under an explainer
  if (r.own) return { text: `${path.basename(r.file)} (your own music folder${r.mood && r.mood !== cfg.music_mood ? `; no ${cfg.music_mood} track there, using ${r.mood}` : ''})`, warn: null };
  // well-known library composers who write instrumentals: an untagged track of theirs needs no listening note
  const INSTR = /kevin macleod|rafael krux|scott buckley|alexander nakarada|kai engel|chris zabriskie|lee rosevere|komiku|john bartmann|keys of moon|purrple cat|myuu|serge pavkin|savfk|audionautix|bensound/i;
  const g = r.genres ? ` · ${r.genres.replace(/,/g, ', ')}` : INSTR.test(`${r.credit?.creator || ''} ${r.credit?.title || ''}`) ? ' · no genre tags (an instrumental composer)' : ' · no genre tags: listen to it';
  const hit = (`${r.genres || ''} ${r.credit?.title || ''}`.match(LOUD_GENRES) || [''])[0].toLowerCase();
  const loud = !!hit && !musicAvoidTags(cfg).some(t => hit.includes(String(t).toLowerCase()));
  return { text: `"${r.credit?.title}" by ${r.credit?.creator || 'unknown'} (${r.credit?.licence}${g}) · ${path.basename(r.file)} ("music_avoid": ["${path.basename(r.file)}"] skips it)`,
    warn: loud ? `! music "${r.credit?.title}" looks like ${hit} (tags: ${r.genres || 'none'}; tags are often vague, so listen if unsure): for a suspense or curiosity reel set "music_avoid": ["rock", "guitar"] (or another music_mood)\n${CLAIM_NOTE}` : CLAIM_NOTE };
}

// ---------- QA modes ----------
if (flag('stills') || opt('at')) {
  const dir = path.join(build, 'stills'); fs.mkdirSync(dir, { recursive: true });
  // --at frames are named by time (at-3.2s.png) and don't replace the --stills set (01.png …), or the other way round
  for (const f of fs.readdirSync(dir)) if (f.endsWith('.png') && (opt('at') ? /^at-/.test(f) : !/^at-/.test(f))) fs.rmSync(path.join(dir, f), { force: true });
  const shots = opt('at')
    ? opt('at').split(',').map(Number).filter(Number.isFinite).map(tt => ({ tt, name: `at-${+tt.toFixed(2)}s`, id: tt + 's' }))
    : scenes.map((s, i) => {
        let tt = Math.min(s.end - 0.05, s.start + Math.max(s.dur * 0.82, s.dur - 0.35));
        if (data.subs?.length) {      // burned captions: pick a moment inside the scene's last caption, so stills show them
          const c = [...data.subs].reverse().find(c => c.t0 >= s.start - 0.05 && c.t0 < s.end - 0.2);
          if (c) tt = Math.min(s.end - 0.05, c.words[c.words.length - 1].e + 0.02);
        }
        return { tt, name: `${String(i + 1).padStart(2, '0')}`, id: s.id };
      });
  for (const sh of shots) fs.writeFileSync(path.join(dir, sh.name + '.png'), await grab(sh.tt, 'png'));
  const frame0 = opt('at') ? 1 : await page.evaluate(() => { window.__seek(0);    // what a preview built from the first frame shows
    return [...document.querySelectorAll('.hl .w, .hs-strip .w, .obj, .ov, .news, .term, .labfile, .stat, .map, .chart, .actor')]
      .filter(e => e.offsetWidth && +getComputedStyle(e).opacity > 0.5).length; });
  const safe = opt('at') ? [] : await page.evaluate(() => window.__safeCheck());
  const artWarn = [];
  if (!opt('at')) for (const [name, raw] of ART_FILES) {
    artWarn.push(...lintSvg(raw, name).filter(w => !(FLAT_OK.has(name) && /flat clip-art/.test(w))));
    const m = overflowMessage(name, await page.evaluate(overflowProbe, raw).catch(() => null)); if (m) artWarn.push(m);
  }
  await browser.close();
  if (artWarn.length) { console.warn(`! ${artWarn.length} drawing warning(s):`); for (const w of artWarn) console.warn('   - ' + w); }
  // motion: still drawings everywhere, or the same entrance over and over, make a static reel that passes every other check
  {
    const art = [...scenes].sort((a, b) => a.start - b.start).filter(x => x.visual?.type === 'art' && x.visual.svg && !x.visual.image && !x.visual.video && x.hold !== true);   // drawings: photos and clips may hold still
    const still = art.filter(x => x.visual.motion === 'none').length;
    const ent = art.map(x => x.visual.enter || data.art_enter || 'fadeUp');
    let run = 1, worst = 1, which = ent[0];
    for (let k = 1; k < ent.length; k++) { run = ent[k] === ent[k - 1] ? run + 1 : 1; if (run > worst) { worst = run; which = ent[k]; } }
    const msgs = [];
    if (art.length >= 4 && still / art.length >= 0.5) msgs.push(`${still}/${art.length} drawings are still ("motion": "none"): give most of them float, drift, pulse, shiver or kenburns`);
    if (worst >= 4 && which !== 'sketch') msgs.push(`the same entrance ("${which}") in ${worst} scenes in a row: vary "enter" (slideL / slideR, spring, drop, zoom, sketch)`);
    if (msgs.length) { console.warn('! motion:'); for (const m of msgs) console.warn('   - ' + m); }
  }
  if (!opt('at') && !reel.audio?.music && reel.audio?.music_mood && reel.audio.music_mood !== 'none') {
    const cfg = Object.assign({ music_volume: 0.18 }, reel.audio);
    // the same choice the render makes (it may download the mood's tracks), kept in credits.json, which the render reuses
    try {
      const { r } = await chooseMusic(cfg, !flag('offline'));
      if (r) {
        const { addCredit, pruneCredits } = await import('./library.mjs'), name = 'music: ' + path.basename(r.file);
        pruneCredits(proj, 'music', [name]); if (r.credit) addCredit(proj, 'music', name, r.credit);
        const ml = musicLine(r, cfg); console.log('music (this reel): ' + ml.text); if (ml.warn) console.warn(ml.warn);
      }
    } catch { /* offline: picked at render */ }
  }
  if (!frame0 && (reel.first_frame ?? SETTINGS.video?.first_frame) !== 'cover')
    console.warn('! frame 0 is the empty page (headline and art are still entering): WhatsApp, X and LinkedIn previews show it. "first_frame": "cover" in reel.json (or settings video.first_frame) puts the cover there');
  if (SIZE_TIPS.length) console.log(`tip: sizes said in ${SIZE_TIPS.slice(0, 4).join(', ')}${SIZE_TIPS.length > 4 ? ` and ${SIZE_TIPS.length - 4} more` : ''}: a size line-up shows them next to things viewers know ({"type": "lineup", "subject": {"text": "…", "shape": "shark"}} takes the size from the narration)`);
  const maxScene = reel.max_scene_seconds || (WIDE ? Math.max(8, SETTINGS.content?.max_scene_seconds || 0) : SETTINGS.content?.max_scene_seconds || 5);
  const long = scenes.filter(x => !x._beatOf && x.visual?.type !== 'endcard' && x.hold !== true && !(x.overlays || []).some(o => o.type === 'countdown') && longestStretch(x) > maxScene && !scenes.some(y => y._beatOf === x.id));
  if (safe.length) { console.warn(`! ${safe.length} layout warning(s): platform UI zones (covered by buttons/captions on Instagram/TikTok), cut-off, overlapping or low-contrast elements:`); for (const w of safe) console.warn(`   - ${w.scene}: "${w.what}" → ${w.zone}`); }
  // headline punch line that lands late: line 1 sits alone on screen until its first word is spoken
  const latePunch = [];
  for (const s of scenes) {
    const L = Array.isArray(s.headline) ? s.headline : null; if (!L || L.length < 2 || s.headline_static) continue;
    const ai = s.accent_line != null ? s.accent_line : 1; if (!L[ai]) continue;
    let t = null;
    if (s.punch_at != null) t = atTime(s, s.punch_at) - s.start;
    else {
      let k = 0; const find = w => { const n = nzw(w); for (let j = k; j < s.words.length && n; j++) { const m = nzw(s.words[j].w); if (m === n || (m.startsWith(n) && n.length >= 3) || (n.startsWith(m) && m.length >= 3)) { k = j + 1; return s.words[j].s; } } return null; };
      for (let i = 0; i < ai; i++) String(L[i]).split(/\s+/).forEach(find);
      t = find(String(L[ai]).split(/\s+/)[0]);
    }
    if (t != null && t > (WIDE ? 5.5 : 3)) latePunch.push(`${s.id}: "${L[ai]}" appears ${t.toFixed(1)} s in, line 1 waits alone until then (fine for a deliberate reveal; otherwise set "punch_at", e.g. 0.6)`);
  }
  // effects cued in the last ~0.9 s of a scene (a strike or a replacement needs about a second to be read) (a strike on the line's last word) are cut off before anyone sees them
  const atEnd = [];
  for (const x of scenes) {
    if (scenes.some(y => y._beatOf === x.id)) continue;         // its words run on into the beats
    const v = x.visual || {}, bits = [];
    (x.overlays || []).forEach(o => {     // overlays you read; carried ones stay on screen into the next scene
      if (o.carry || ['path', 'flash', 'arrow', 'circle', 'scribble'].includes(o.type)) return;
      for (const k of ['at', 'reveal_at', 'fill_at']) if (typeof o[k] === 'string') bits.push([`${o.type}${o.text ? ' "' + String(o.text).slice(0, 18) + '"' : ''} ${k}`, o[k], 0.6]);
    });
    for (const k of ['highlight_at', 'winner_at']) if (typeof v[k] === 'string') bits.push([`${v.type} ${k}`, v[k], 0.6]);
    (v.lines || []).forEach((ln, i) => { if (ln && typeof ln === 'object') for (const k of ['strike_at', 'replace_at', 'mark_at', 'circle_at']) if (typeof ln[k] === 'string') bits.push([`${v.type} line ${i + 1} ${k}`, ln[k], 0.9]); });
    // numbers that count up (meter, counter): the cut must come after the count ends, or it shows a number short of the value
    (x.overlays || []).forEach(o => {
      if (o.carry || o.at == null || !['meter', 'counter'].includes(o.type)) return;
      const run = o.type === 'meter' ? 0.3 + (+o.fill_dur || 1.4) : (+o.count_dur || 1), t = atTime(x, o.at), left = x.end - t;
      if (left >= 0 && left < run + 0.3) atEnd.push(`${x.id}: ${o.type} ${o.value ?? ''}${o.unit ? ' ' + o.unit : ''} at "${o.at}" is still counting at the cut (it needs ${run.toFixed(1)} s, the scene has ${left.toFixed(2)} s left), so the last frame shows a smaller number: cue an earlier word, add "pad" to the scene, or shorten ${o.type === 'meter' ? '"fill_dur"' : '"count_dur"'}`);
    });
    for (const [what, spec, need] of bits) {
      const t = atTime(x, spec), left = x.end - t;
      if (left >= 0 && left < need) atEnd.push(`${x.id}: ${what} "${spec}" fires ${left.toFixed(2)} s before the cut, so it's barely seen: cue an earlier word, or add "pad": 0.8 to the scene`);
    }
  }
  if (atEnd.length) { console.warn(`! ${atEnd.length} effect(s) at the very end of a scene:`); for (const w of atEnd) console.warn('   - ' + w); }
  // the picture against the voice: ticks on denied things, clip moves nobody sees, people on open water
  const said = main0().flatMap(x => [
    ...wrongTicks(x).map(q => `${q.scene}: a tick (✓) on "${q.text}", but the line says it is NOT that: "mark": "cross" on that item`),
    ...lateCues(x, atTime).map(q => `${q.scene}: in ${q.clip}, "${q.key}" starts at "${q.cue}", ${q.left.toFixed(1)} s before the cut, so viewers barely see it: cue an earlier word, or add "pad"`),
    ...onWater(x).map(id => `${x.id}: "${id}" stands on open water: draw them in a boat (one picture: "a fisherman in a wooden boat"), or stand them on land`)]);
  if (said.length) { console.warn(`! ${said.length} place(s) where the picture doesn't match the voice or the world:`); for (const w of said) console.warn('   - ' + w); }
  if (latePunch.length) { console.warn(`! ${latePunch.length} headline punch line(s) land late:`); for (const w of latePunch) console.warn('   - ' + w); }
  if (long.length) {
    console.warn(`! ${long.length} scene(s) longer than ${maxScene}s on one visual (add "beats" for a new visual mid-line; the voice doesn't change):`);
    const block = {};
    for (const x of long) {
      const mid = x.dur / 2, w = [...(x.words || [])].filter(q => q.s > 1.2 && q.s < x.dur - 1.2 && nzw(q.w).length >= 3).sort((p, q) => Math.abs(p.s - mid) - Math.abs(q.s - mid))[0];
      const uniq = w && x.words.filter(q => { const m = nzw(q.w), n = nzw(w.w); return m === n || (m.startsWith(n) && n.length >= 3); })[0] === w;
      const at = w && uniq ? `word:${String(w.w).replace(/[^\p{L}\p{N}'-]/gu, '')}` : '50%';
      block[x.id] = { beats: [...(x.beats || []).map(() => ({})), { at, visual: {} }] };
      console.warn(`   - ${x.id}: ${x.dur.toFixed(1)}s → e.g. "beats": [{ "at": "${at}", "visual": {…} }]${w && uniq ? `  (${w.s.toFixed(1)} s in)` : ''}`);
    }
    // a localized project (localize.mjs copies lines.<lang>.json in): the same beats, ready for the lines file
    const linesFile = fs.readdirSync(proj).find(f => /^lines\.[a-z-]+\.json$/i.test(f));
    if (linesFile) {
      const bf = path.join(build, linesFile.replace(/^lines\./, 'beats.'));
      fs.writeFileSync(bf, JSON.stringify(block, null, 1) + '\n');
      console.warn(`   → as a ${linesFile} block: ${bf}\n     fill in each "visual", merge it into the source's ${linesFile} and run localize.mjs again (beats added to reel.json directly are lost when localize runs again)`);
    }
  }
  const cols = Math.min(6, shots.length), rows = Math.ceil(shots.length / cols);
  const contact = path.join(build, 'contact.jpg');
  const list = path.join(build, 'contact.txt');     // the frames of this run, in order (01.png … or at-<t>s.png)
  fs.writeFileSync(list, shots.map(s => `file '${path.join(dir, s.name + '.png').replace(/\\/g, '/').replace(/'/g, "'\\''")}'\nduration 1`).join('\n') + '\n');
  ff(['-f', 'concat', '-safe', '0', '-i', list, '-vf', `scale=300:-1,tile=${cols}x${rows}:padding=6:color=white`, '-frames:v', '1', '-update', '1', contact]);
  const chs = chaptersText(), eng = opt('at') ? null : engagementCheck();
  // burned captions: the caption on screen in each still, so wrong caption text shows up without opening images
  const capAt = tt => { const c = (data.subs || []).find(x => tt >= x.t0 && tt < x.t1 + 0.12); return c ? ` | caption: "${c.words.map(w => w.w).join(' ')}"` : ''; };
  console.log(JSON.stringify({ mode: 'stills', dir, contact, total: TOTAL, frames: shots.map(s => `${s.name}.png = ${s.id} @${s.tt.toFixed(2)}s${capAt(s.tt)}`),
    scene_starts: scenes.map(s => `${s.id} ${s.start.toFixed(2)}${s.transition ? ' ' + s.transition : ''}`),
    ...(chs ? { chapters: chs.text.trim().split('\n'), chapter_warnings: chs.warn } : {}),
    ...(AI_MISSING.length ? { ai_images_missing: AI_MISSING } : {}), ...(eng ? { engagement: eng.score } : {}) }, null, 1));
  if (eng) printEngagement(eng);
  aiMissingNote();
  FINISHED = true; process.exit(0);
}

// ---------- full render: video ----------
const nFrames = Math.ceil(TOTAL * fps);
const silent = path.join(build, preview ? 'video_preview.mp4' : 'video.mp4');
if (flag('remux') && fs.existsSync(silent)) { console.log('--remux: reusing ' + silent); await browser.close(); }
else {
const encoder = pickEncoder(preview);
console.log(`gpu: draw = ${gpuName} · encode = ${encoder.name}`);
{ gpuClaim('render', path.basename(proj)); const sd = gpuOthers('sdxl'), rr = gpuOthers('render');
  if (sd.length) console.warn('! local SDXL is making images on the GPU right now: this render will run at about a third of its speed, and the images slow down too. For full speed, let the images finish first.');
  if (rr.length) console.warn(`! ${rr.length} other render${rr.length > 1 ? 's are' : ' is'} using the GPU (${rr.map(x => x.what).join(', ')}): one after another usually finishes sooner than side by side.`); }
for (const w of encoder.why) console.warn(`! GPU encoder skipped → ${w}`);
const t0 = Date.now();
// load sampling: CPU from the OS, GPU/encoder/temperature from nvidia-smi when present (one line at the end)
const LOAD = { cpu: [], gpu: [], enc: [], temp: [] };
const osm = await import('node:os'), cpuT = () => osm.cpus().reduce((a, c) => { const t = c.times; a.idle += t.idle; a.all += t.user + t.nice + t.sys + t.idle + t.irq; return a; }, { idle: 0, all: 0 });
let cpuPrev = cpuT();
const hasSmi = spawnSync('nvidia-smi', ['-L'], { encoding: 'utf8' }).status === 0;
const loadTimer = setInterval(() => {
  const c = cpuT(), d = c.all - cpuPrev.all; if (d > 0) LOAD.cpu.push(100 * (1 - (c.idle - cpuPrev.idle) / d)); cpuPrev = c;
  if (hasSmi) { const r = spawnSync('nvidia-smi', ['--query-gpu=utilization.gpu,utilization.encoder,temperature.gpu', '--format=csv,noheader,nounits'], { encoding: 'utf8' });
    const [g, e, tp] = (r.stdout || '').trim().split('\n')[0].split(',').map(Number); if (isFinite(g)) { LOAD.gpu.push(g); LOAD.enc.push(e); LOAD.temp.push(tp); } }
}, 3000);
const FIRST = reel.first_frame ?? SETTINGS.video?.first_frame;
let coverFrame = null;
if (FIRST === 'cover' && !preview) {
  try {
    const c = await makeCover(); coverMade = true;
    const r = spawnSync('ffmpeg', ['-nostdin', '-v', 'error', '-i', c, '-vf', `scale=${Math.round(W * scale)}:${Math.round(H * scale)}`, '-f', 'image2pipe', '-c:v', 'mjpeg', '-q:v', '2', '-'], { maxBuffer: 64 << 20 });
    if (r.status === 0 && r.stdout?.length) coverFrame = r.stdout;
  } catch (e) { console.warn('! first frame: cover failed (' + e.message + '), keeping the rendered frame'); }
}
const workers = await openWorkers(Math.min(WORKERS, Math.max(1, Math.ceil(nFrames / 30))));
// finished 2-second pieces of the last render are reused where nothing on screen changed (pieces.mjs); --fresh draws everything
const { planPieces, PieceStore, canReuse, MAX_RUN } = await import('./pieces.mjs');
const REUSE = SETTINGS.render?.reuse !== false && canReuse(encoder);
let pieces = null, store = null;
if (REUSE) {
  try {
    store = new PieceStore(path.join(build, 'pieces'), flag('fresh'));
    pieces = await planPieces({ pages: workers.map(w => w.pg), nFrames, fps, firstFrame: coverFrame,
      common: { css, own: reel.css || '', fonts: fontCss || fontsUrl, missingFonts, W, H, scale, fps, quality: opt('quality', '90'), browser: browser.version(), gpu: gpuName, encoder: encoder.args } });
  } catch (e) { console.warn(`! could not compare with the last render (${String(e.message).split('\n')[0].slice(0, 90)}): drawing every frame`); pieces = null; }
}
const redraw = pieces ? pieces.filter(p => !store.has(p)) : null;
const todo = pieces ? redraw.flatMap(p => Array.from({ length: p.n }, (_, k) => p.f0 + k)) : Array.from({ length: nFrames }, (_, f) => f);
const nTodo = todo.length;
if (pieces && nTodo < nFrames) console.log(`reuse: ${nFrames - nTodo} of ${nFrames} frames are unchanged since the last render; drawing ${nTodo ? `the other ${nTodo}` : 'none'} (--fresh draws everything again)`);
// neighbouring pieces share one encoder; runs[k] covers todo frames [from, to)
const runs = [];
if (pieces) { let at = 0; for (const p of redraw) { const r = runs[runs.length - 1];
  if (r && r.list[r.list.length - 1].i === p.i - 1 && r.list.length < MAX_RUN) { r.list.push(p); r.to += p.n; } else runs.push({ list: [p], from: at, to: at + p.n }); at += p.n; } }
else runs.push({ from: 0, to: nFrames });
const openEnc = r => { if (r.list) return store.openRun(r.list, fps, encoder);
  const c = spawn('ffmpeg', ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-f', 'image2pipe', '-c:v', 'mjpeg', '-framerate', String(fps), '-i', '-',
    ...encoder.args, '-movflags', '+faststart', silent], { stdio: ['pipe', 'inherit', 'inherit'] });
  return { stdin: c.stdin, file() {}, close: async () => { const over = once(c, 'close'); c.stdin.end(); await over; } }; };
console.log(`capture: ${workers.length} parallel tab(s)`);
// workers grab frames in any order; the writer feeds ffmpeg strictly in order, with a bounded buffer
const ready = new Map(); let next = 0, written = 0, wake = null, lastTick = 0, slowWarned = false;
const RUN = 4;                                    // each tab renders short runs of consecutive frames
const LIMIT = workers.length * RUN * 2;
const waitFor = () => new Promise(r => { wake = r; });
const poke = () => { if (wake) { const w = wake; wake = null; w(); } };
const writer = (async () => {
  let run = null, left = runs.slice();
  while (written < nTodo) {
    if (!ready.has(written)) { await waitFor(); continue; }
    if (!run) { run = left.shift(); run.enc = openEnc(run); }
    const buf = ready.get(written); ready.delete(written); written++; poke();
    if (!run.enc.stdin.write(buf)) await once(run.enc.stdin, 'drain');
    if (written === run.to) { await run.enc.close(); run = null; }
    if (written % (fps * 5) === 0) {
      run?.enc.file();
      const now = Date.now(), el = (now - t0) / 1000, rate = written / Math.max(el, 0.001);
      const recent = (fps * 5) / Math.max((now - (lastTick || t0)) / 1000, 0.001); lastTick = now;
      if (written > fps * 15 && recent < rate * 0.25 && !slowWarned) { slowWarned = true; console.warn(`\n! rendering slowed to ${recent.toFixed(1)} fps (was ${rate.toFixed(1)}): ${gpuOthers('render').length ? 'another render started on the GPU: one after another finishes sooner than side by side.' : 'is the computer going to sleep or overheating? Keep it awake and plugged in.'}`); }
      const eta = (nTodo - written) / Math.max(rate, 0.001);
      process.stdout.write(`\rframe ${written}/${nTodo}  ${el.toFixed(0)}s  ${rate.toFixed(1)} fps  ETA ${eta >= 60 ? Math.floor(eta / 60) + 'm ' : ''}${Math.round(eta % 60)}s   `);
    }
  }
})();
await Promise.all(workers.map(async w => {
  while (true) {
    while (next - written > LIMIT) await new Promise(r => setTimeout(r, 4));
    const f0 = next; next += RUN;
    if (f0 >= nTodo) return;
    for (let k = f0; k < Math.min(f0 + RUN, nTodo); k++) { const f = todo[k]; ready.set(k, f === 0 && coverFrame ? coverFrame : await grabOn(w.pg, w.cdp, f / fps)); poke(); }
  }
}));
await writer;
for (const w of workers.slice(1)) await w.pg.close();
for (const b of extraBrowsers) await b.close();
if (pieces) {
  const wrong = store.join(pieces, silent, fps, nFrames);
  if (wrong) { store.drop(pieces); throw new Error(`${wrong}. The saved pieces were deleted: run the same command again to draw every frame`); }
  store.prune(preview ? 'preview' : 'full', pieces);
}
if (!preview) { try { if (!coverMade) await makeCover(); await makeVariants(); } catch (e) { console.warn('! cover failed: ' + e.message); } }
await browser.close();
clearInterval(loadTimer);
const secs = (Date.now() - t0) / 1000;
{ const avg = a => a.length ? Math.round(a.reduce((x, y) => x + y, 0) / a.length) : null;
  if (LOAD.cpu.length) console.log(`load: CPU ${avg(LOAD.cpu)}% avg${LOAD.gpu.length ? ` · GPU ${avg(LOAD.gpu)}% · encoder ${avg(LOAD.enc)}% · GPU up to ${Math.round(Math.max(...LOAD.temp))} °C` : ''}  (the CPU share is the capture tabs; --cool uses fewer)`); }
console.log(`\rvideo frames done: ${nFrames} in ${secs.toFixed(0)}s (${nTodo < nFrames ? `${nTodo} drawn, ${nFrames - nTodo} reused` : (nFrames / secs).toFixed(1) + ' fps'}, ${workers.length} tab(s), ${encoder.name})`);
}

// ---------- audio ----------
const finalPath = path.join(outDir, `${slug}${preview ? '_preview' : ''}.mp4`);
const audioCfg = Object.assign({ bed: 'drone', bed_volume: 0.07, music: null, music_volume: 0.18, sfx: true, sfx_volume: 1, lufs: -14 }, reel.audio || {});
const voScenes = scenes.filter(s => timings.scenes[s.id] && fs.existsSync(path.resolve(proj, timings.scenes[s.id].file)));
if (flag('no-audio') || !voScenes.length) {
  if (!voScenes.length) console.warn('! No voiceover found — rendering silent video.');
  fs.copyFileSync(silent, finalPath);
} else {
  const sfxDir = path.join(build, 'sfx'); fs.mkdirSync(sfxDir, { recursive: true });
  const { PRESETS, presetFile, aiSfx, findSound, REAL, REAL_DUR, isPlayable } = await import('./sfx.mjs');
  for (const e of events) if (!PRESETS[e.type] && SFX_ALIAS[e.type]) e.type = SFX_ALIAS[e.type];   // "tick" → clock, …
  const { addCredit, pruneCredits } = await import('./library.mjs');
  const realOn = audioCfg.real_sfx !== false, netOk = !flag('offline');
  let realUsed = 0; const usedSounds = [], findMissed = [], lostFiles = new Map();
  const inputs = []; const chains = []; const voLabels = []; const fxLabels = []; let nIn = 0;
  const add = (f, loop) => { if (loop) inputs.push('-stream_loop', '-1'); inputs.push('-i', f); return nIn++; };
  const ms = x => Math.max(0, Math.round(x * 1000));
  for (const s of voScenes) {
    const k = add(path.resolve(proj, timings.scenes[s.id].file));
    const tm = timings.scenes[s.id].trim, cut = tm ? `atrim=start=${tm[0].toFixed(3)}:end=${tm[1].toFixed(3)},asetpts=PTS-STARTPTS,afade=t=out:st=${Math.max(0, tm[1] - tm[0] - 0.08).toFixed(3)}:d=0.08,` : '';
    chains.push(`[${k}:a]aformat=sample_rates=48000:channel_layouts=stereo,${cut}adelay=${ms(s.vo_at)}:all=1[v${k}]`); voLabels.push(`[v${k}]`);
    s._voice = { file: path.resolve(proj, timings.scenes[s.id].file), at: +Math.max(0, s.vo_at).toFixed(3), ...(tm ? { cut: [tm[0], tm[1]] } : {}) };
  }
  if (audioCfg.sfx !== false) {
    let aiOk = audioCfg.ai_sfx === true, aiUsed = 0, aiFell = 0;
    for (const [ei, e] of events.entries()) {
      if (e.t >= TOTAL) continue;
      let file = null, natural = null;
      const lib = async (q, sure) => {                               // local packs + free CC0 recordings (cached for every project)
        const r = await findSound(q, { proj, allowNetwork: netOk, variant: ei, quiet: !!sure });
        if (!r) return null;
        if (r.weak && sure) {                                         // only something else was found (a laser for a starting pistol)
          const fb = e.fallback && e.fallback !== 'none' && PRESETS[e.fallback];
          if (fb || r.foreign) { findSound.lastWhy = `the closest was "${String(r.credit?.title || '').slice(0, 50)}"`; return null; }
          console.warn(`! no sound clearly about "${q}": using "${String(r.credit?.title || '').slice(0, 50)}". Listen to it, or give the cue a "fallback" preset`);
        }
        const rel = path.relative(proj, r.file).replace(/\\/g, '/');
        if (r.credit) addCredit(proj, 'sound', rel, r.credit);
        usedSounds.push(rel); realUsed++; return r.file;
      };
      if (e.file) { const p = path.resolve(proj, e.file); if (fs.existsSync(p)) file = p; else lostFiles.set(e.file, (lostFiles.get(e.file) || 0) + 1); }
      if (!file && e.find) {
        file = await lib(e.find, true); if (file) natural = 2.5;
        else {                     // say so; an unrelated stand-in (a hiss turning into a buzz) is worse than nothing
          const fb = e.fallback && e.fallback !== 'none' && PRESETS[e.fallback] ? e.fallback : null;
          if (!e.auto) findMissed.push(`"${e.find}" at ${e.t.toFixed(1)} s → ${fb ? fb + ' (its fallback)' : 'skipped'}: ${findSound.lastWhy || 'not found'}`);
          if (!fb) continue;
        }
      }
      if (!file && e.prompt) {
        const r = await aiSfx(e, { allowNetwork: aiOk });            // cached sounds are reused even when ai_sfx is off
        if (r === 'DENIED') { aiOk = false; } else if (r) { file = r; aiUsed++; } else aiFell++;
      }
      if (!file && realOn && REAL[e.type]) { file = await lib(REAL[e.type]); if (file) natural = REAL_DUR[e.type] || 1.5; }
      if (file && !isPlayable(file)) { console.warn(`! sound at ${e.t.toFixed(1)} s won't play (empty or broken file): ${path.basename(file)}; using a preset instead`); file = null; }
      if (!file) { const ty = PRESETS[e.type] ? e.type : SFX_ALIAS[e.type]; file = presetFile(e.fallback && PRESETS[e.fallback] ? e.fallback : (ty || 'swish'), sfxDir); }
      if (!file) continue;
      const k = add(file, e.loop);
      const d = e.dur || (e.loop ? 4 : natural);
      const trim = d ? `atrim=0:${Math.max(0.1, Math.min(d, TOTAL - e.t)).toFixed(3)},afade=t=out:st=${Math.max(0, Math.min(d, TOTAL - e.t) - 0.12).toFixed(3)}:d=0.12,` : '';
      const fadeIn = e.loop ? 'afade=t=in:d=0.3,' : '';
      chains.push(`[${k}:a]aformat=sample_rates=48000:channel_layouts=stereo,${trim}${fadeIn}volume=${(e.vol * (audioCfg.sfx_volume ?? 1)).toFixed(3)},adelay=${ms(e.t)}:all=1[x${k}]`); fxLabels.push(`[x${k}]`);
    }
    if (lostFiles.size) { console.warn(`! ✘ ${lostFiles.size} sound file(s) missing from the project, so they are not in this video:`); for (const [f, n] of lostFiles) console.warn(`   - ${f} (${n} cue${n > 1 ? 's' : ''})`); }
    if (findMissed.length) { console.warn(`! ${findMissed.length} "find" sound(s) not found (try again, or other words: node scripts/sfx.mjs find "…"):`); for (const m of findMissed) console.warn('   - ' + m); }
    pruneCredits(proj, 'sound', usedSounds);
    if (aiUsed || aiFell || realUsed) console.log(`sfx: ${realUsed} real recordings, ${aiUsed} AI sounds${aiFell ? `, ${aiFell} AI cues fell back${audioCfg.ai_sfx ? '' : ' (AI sound effects are off in settings)'}` : ''}`);
  }
  let bedLabel = null;
  if (!audioCfg.music && audioCfg.music_mood && audioCfg.music_mood !== 'none') {     // free real music by mood (CC0 / CC BY)
    const { r, avoid } = await chooseMusic(audioCfg, !flag('offline'));
    if (r?.skipped?.length) console.log(`music: skipped ${r.skipped.map(f => `${f} (used in ${avoid.find(a => a.file === f)?.reel})`).join(', ')}`);
    if (r) {
      audioCfg.music = r.file; audioCfg.music_volume = audioCfg.music_volume ?? 0.18;
      const { addCredit, pruneCredits } = await import('./library.mjs'); pruneCredits(proj, 'music', ['music: ' + path.basename(r.file)]);
      if (r.credit) addCredit(proj, 'music', 'music: ' + path.basename(r.file), r.credit);
      const ml = musicLine(r, audioCfg); console.log('music: ' + ml.text); if (ml.warn) console.warn(ml.warn);
    } else console.warn(`! no "${audioCfg.music_mood}" music ${audioCfg.music_own_only ? 'in your own music folder (audio.music_dir), and music_own_only is on' : 'found'}; using the ${audioCfg.bed || 'drone'} bed`);
  }
  { const { pruneCredits } = await import('./library.mjs');      // a bed or your own file: no stale track in the credits
    pruneCredits(proj, 'music', audioCfg.music ? ['music: ' + path.basename(audioCfg.music)] : []); }
  if (audioCfg.music && !isPlayable(path.resolve(proj, audioCfg.music))) { console.warn(`! music won't play (missing, empty or broken): ${audioCfg.music}; using the ${audioCfg.bed && audioCfg.bed !== 'none' ? audioCfg.bed : 'drone'} bed`); audioCfg.music = null; if (!audioCfg.bed || audioCfg.bed === 'none') audioCfg.bed = 'drone'; }
  if (audioCfg.music) {
    const k = add(path.resolve(proj, audioCfg.music));
    // start where the music starts: "music_start" seconds into the track, else after its silent intro (if any)
    const mStart = parseFloat(audioCfg.music_start) || 0;
    const lead = mStart > 0 ? `atrim=start=${mStart},asetpts=PTS-STARTPTS,` : audioCfg.music_trim_silence === false ? '' : 'silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.05,';
    chains.push(`[${k}:a]aformat=sample_rates=48000:channel_layouts=stereo,${lead}aloop=loop=-1:size=2e9,atrim=0:${TOTAL},volume=${audioCfg.music_volume},afade=t=in:d=1.2,afade=t=out:st=${Math.max(0, TOTAL - 1.5)}:d=1.5[bedraw]`);
    bedLabel = '[bedraw]';
  } else if (audioCfg.bed && audioCfg.bed !== 'none') {
    const { bedFile, aiMusic } = await import('./sfx.mjs');
    let f = null;
    if (audioCfg.music_prompt && audioCfg.ai_music) f = await aiMusic(audioCfg.music_prompt, TOTAL);
    if (!f && audioCfg.bed === 'composed') f = await composedBed(audioCfg, TOTAL, sfxDir);
    const k = f ? add(f) : add(bedFile(audioCfg.bed, TOTAL, sfxDir) || bedFile('drone', TOTAL, sfxDir));
    const v = f ? (audioCfg.music_volume ?? 0.18) : audioCfg.bed_volume * 4;
    chains.push(`[${k}:a]aformat=sample_rates=48000:channel_layouts=stereo,atrim=0:${TOTAL},volume=${v}[bedraw]`); bedLabel = '[bedraw]';
  }
  // music that follows the story: before each reveal it swells for ~6 s, cuts to silence for the last 0.75 s, and
  // comes back under the hit. Reveals: scenes with "reveal", "climax" or "rehook", and audio.drops (seconds or scene
  // ids). audio.story: false keeps one flat level. Reveals closer than 12 s keep the first; none in the first 4 s.
  const DROPS = (() => {
    if (!bedLabel || audioCfg.story === false) return [];
    const at = x => { const r = x.reveal_at; if (typeof r === 'number') return x.start + r;
      const m = /^word:(.+)$/.exec(String(r || '')); if (m) { const nw = v => String(v).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ''); const w = (x.words || []).find(q => nw(q.w) === nw(m[1])); if (w) return w.s; } return x.start + (x.reveal ? +(x.lead || 0) : 0); };
    const ts = [];
    for (const x of scenes) if (!x._coldOf && !x._beatOf && (x.reveal || x.climax || x.rehook)) ts.push(at(x));
    for (const d of [].concat(audioCfg.drops || [])) { const x = scenes.find(q => q.id === d); ts.push(x ? at(x) : +d); }
    const out = [];
    for (const r of ts.filter(isFinite).sort((p, q) => p - q)) if (r > 4 && r < TOTAL - 2 && (!out.length || r - out[out.length - 1] >= 12)) out.push(+r.toFixed(2));
    return out;
  })();
  if (DROPS.length) {
    const up = +(audioCfg.story_swell ?? 1.7);
    const f = r => { const a = r - 6, b = r - 0.75;
      return `if(lt(t,${a}),1,if(lt(t,${b}),1+${(up - 1).toFixed(2)}*(t-${a})/${(b - a).toFixed(2)},if(lt(t,${(b + 0.03).toFixed(2)}),${up}-${(up - 0.02).toFixed(2)}*(t-${b})/0.03,if(lt(t,${r}),0.02,if(lt(t,${(r + 1.6).toFixed(2)}),0.35+0.65*(t-${r})/1.6,1)))))`; };
    chains.push(`${bedLabel}volume='${DROPS.map(f).join('*')}':eval=frame[bedstory]`); bedLabel = '[bedstory]';
    console.log(`music: swells and drops before ${DROPS.length} reveal(s) at ${DROPS.map(r => `${Math.floor(r / 60)}:${String(Math.floor(r % 60)).padStart(2, '0')}`).join(', ')}`);
  }
  const g = [...chains];
  g.push(`${voLabels.join('')}amix=inputs=${voLabels.length}:normalize=0:dropout_transition=0,apad,atrim=0:${TOTAL}[vo]`);
  const mixIn = [];
  if (bedLabel) { g.push(`[vo]asplit=2[vo1][vo2]`, `${bedLabel}[vo2]sidechaincompress=threshold=0.02:ratio=9:attack=15:release=380[bed]`); mixIn.push('[vo1]', '[bed]'); }
  else mixIn.push('[vo]');
  if (fxLabels.length) { g.push(`${fxLabels.join('')}amix=inputs=${fxLabels.length}:normalize=0:dropout_transition=0,apad,atrim=0:${TOTAL}[fx]`); mixIn.push('[fx]'); }
  g.push(`${mixIn.join('')}amix=inputs=${mixIn.length}:normalize=0:dropout_transition=0,atrim=0:${TOTAL},aresample=48000[out]`);
  const script = path.join(build, 'mix.filter'); fs.writeFileSync(script, g.join(';\n'));
  const mix = path.join(build, 'mix-raw.wav'), mastered = path.join(build, 'mix.wav');      // raw: 32-bit float, so nothing clips before the level is set
  // ffmpeg >= 7.1 reads the graph with "-/filter_complex"; older builds only know "-filter_complex_script" (newer ones
  // dropped it). Retry with the old option only when the new one is what failed, so a real error isn't hidden behind it.
  // '-t' ends the output at the reel's length: a looped input (ambience, -stream_loop -1) never reaches its end, and
  // without a hard stop ffmpeg sometimes kept running after mix.wav was complete. A time limit backs it up: if ffmpeg
  // is still alive long after, the finished file is used.
  const mixArgs = opt => ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', ...inputs, ...opt, script, '-map', '[out]', '-ac', '2', '-c:a', 'pcm_f32le', '-t', TOTAL.toFixed(3), mix];
  const mixOpts = { encoding: 'utf8', maxBuffer: 1 << 26, stdio: ['ignore', 'pipe', 'pipe'], timeout: Math.round(Math.max(180, TOTAL * 3) * 1000), killSignal: 'SIGKILL' };
  let mr = spawnSync('ffmpeg', mixArgs(['-/filter_complex']), mixOpts);
  if (mr.status !== 0 && /Unrecognized option '\/filter_complex'|Unrecognized option '-\/filter_complex'|Option \/filter_complex not found/i.test(mr.stderr || ''))
    mr = spawnSync('ffmpeg', mixArgs(['-filter_complex_script']), mixOpts);
  if (mr.error && mr.error.code === 'ETIMEDOUT') {
    const got = +spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', mix], { encoding: 'utf8' }).stdout || 0;
    if (got >= TOTAL - 0.25) { console.warn(`! audio mix: ffmpeg did not exit after writing the full mix (${got.toFixed(1)} s); stopped it and kept the file`); mr = { status: 0, stderr: '' }; }
    else { console.error(`ffmpeg audio mix timed out with ${got.toFixed(1)} of ${TOTAL.toFixed(1)} s written`); throw new Error('ffmpeg failed'); }
  }
  if (mr.status !== 0) { console.error('ffmpeg audio mix failed:\n' + (mr.stderr || String(mr.error || '')).slice(-1500)); throw new Error('ffmpeg failed'); }
  // one volume change for the whole video: planned quiet moments stay quiet (loudness.mjs)
  const lv = master(mix, mastered, { lufs: +audioCfg.lufs }); fs.rmSync(mix, { force: true });
  console.log(`sound level: ${lv.got.i.toFixed(1)} LUFS, peak ${lv.got.tp.toFixed(1)} dB, one steady gain of ${lv.gain.toFixed(1)} dB`);
  if (lv.got.i > -69 && +audioCfg.lufs - lv.got.i > 1.5) console.warn(`! the sound is ${(+audioCfg.lufs - lv.got.i).toFixed(1)} LU under its target: a few very loud hits hold it down. Lower the loudest sound effects ("vol")`);
  ff(['-i', silent, '-i', mastered, '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-shortest', '-movflags', '+faststart', finalPath]);
}

// ---------- is every word still heard? (heard.mjs, full renders, when settings.audio.transcriber is set) ----------
if (!preview && !flag('no-voice-check')) {
  const clips = voScenes.map(s => s._voice).filter(Boolean);
  if (clips.length) {
    const lang = String(reel.lang || (/[\u0600-\u06FF]/.test(scenes.map(s => s.vo || '').join('')) ? 'ur' : 'en')).slice(0, 2), plan = { video: finalPath, clips, lang, total: TOTAL };
    fs.writeFileSync(path.join(build, 'heard.json'), JSON.stringify({ ...plan, video: path.relative(proj, finalPath).replace(/\\/g, '/'), clips: clips.map(c => ({ ...c, file: path.relative(proj, c.file).replace(/\\/g, '/') })) }, null, 1));
    if (SETTINGS.audio?.transcriber) try { const h = await import('./heard.mjs'); for (const l of h.report(h.check({ ...plan, cmd: SETTINGS.audio.transcriber }))) (l.startsWith('!') ? console.warn : console.log)(l); } catch (e) { console.warn(`! voice check skipped: ${String(e.message).slice(0, 160)}`); }
  }
}

// ---------- SRT ----------
const fmtT = x => { const h = Math.floor(x / 3600), m = Math.floor(x / 60) % 60, s = Math.floor(x) % 60, ms = Math.round((x % 1) * 1000) % 1000; return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(ms).padStart(3, '0')}`; };
const cues = [];
for (const s of scenes) {
  if (!s.vo) continue;
  if (s.words.length) {
    // restore punctuation/casing from the script: TTS word events often drop it
    const toks = String(s.vo).split(/\s+/).filter(Boolean);
    const nz = x => String(x).toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, '');
    let k = 0;
    s.words = s.words.map(w => {
      for (let j = k; j < Math.min(toks.length, k + 4); j++) {
        const a = nz(toks[j]), b = nz(w.w);
        if (a && b && (a === b || a.startsWith(b) || b.startsWith(a))) { k = j + 1; return { ...w, w: toks[j] }; }
      }
      return w;
    });
    let chunk = [];
    const flush = () => { if (chunk.length) cues.push([s.start + chunk[0].s, s.start + chunk[chunk.length - 1].e, chunk.map(w => w.w).join(' ')]); chunk = []; };
    for (const w of s.words) { chunk.push(w); if (chunk.length >= 6 || /[.,!?;:।]$/.test(w.w)) flush(); }
    flush();
  } else cues.push([s.vo_at, s.vo_at + s.vo_dur, s.vo]);
}
const srtPath = path.join(outDir, `${slug}.srt`);
fs.writeFileSync(srtPath, cues.map((c, i) => `${i + 1}\n${fmtT(c[0])} --> ${fmtT(Math.max(c[1], c[0] + 0.3))}\n${c[2]}\n`).join('\n'));
// Roman subtitles for non-Latin voiceovers (scene.vo_roman): each Roman sentence takes its native sentence's timing
const romanCues = romanCuesFor(scenes);
if (romanCues.length) fs.writeFileSync(path.join(outDir, `${slug}-roman.srt`), romanCues.map((c, i) => `${i + 1}\n${fmtT(c[0])} --> ${fmtT(Math.max(c[1], c[0] + 0.4))}\n${c[2]}\n`).join('\n'));
function romanCuesFor(list) {
  const END = /(\.\.\.|[.?!۔؟।])$/;
  const sentences = t => { const o = []; let c = []; for (const w of String(t).split(/\s+/).filter(Boolean)) { c.push(w); if (END.test(w)) { o.push(c); c = []; } } if (c.length) o.push(c); return o; };
  const out = [];
  for (const s of list) {
    if (!s.vo_roman || !s.vo) continue;
    const rs = sentences(s.vo_roman), us = sentences(s.vo), W = s.words || [];
    if (W.length && rs.length === us.length && W.length === us.reduce((n, u) => n + u.length, 0)) {
      let i = 0; for (let k = 0; k < rs.length; k++) { out.push([s.start + W[i].s, s.start + W[i + us[k].length - 1].e, rs[k].join(' ')]); i += us[k].length; }
    } else out.push([s.vo_at, s.vo_at + s.vo_dur, s.vo_roman]);
  }
  return out;
}

// ---------- pictures out of order? (only scenes that play clips can have them) ----------
{
  const { ranges, meant } = jumpRanges(scenes);
  if (meant.length) console.log(`not checked for jumping pictures ("jumps_ok"): ${meant.join(', ')}`);
  if (ranges.length) {
    const j = await scanJumps(finalPath, { fps, ranges }).catch(() => null);
    if (j?.jumps && j.jumps < 3) console.log(`pictures in order: ${j.frames} frames checked; ${j.jumps} lone frame(s) differ from both neighbours (usually a fast counter or a flash): ${Object.entries(j.where).map(([id, t]) => `${id} at ${t.join(', ')} s`).join('; ')}`);
    else if (j?.jumps) { console.warn(`! ${j.jumps} frame(s) look out of order (the picture jumps back and forth). Watch these before posting; a shake or a glitch effect can also cause it (then set "jumps_ok": true on the scene):`);
      for (const [id, t] of Object.entries(j.where)) console.warn(`   - ${id}: ${t.length} at ${t.slice(0, 5).join(', ')} s`); }
    else if (j) console.log(`pictures in order: ${j.frames} frames checked, ${ranges.length} scene(s) with clips`);
  }
}

// ---------- contact sheet of the final file ----------
const sheet = path.join(outDir, 'contact.jpg');
ff(['-i', finalPath, '-vf', `fps=${Math.max(0.2, 24 / TOTAL).toFixed(3)},scale=270:-1,tile=6x4:padding=6:color=white`, '-frames:v', '1', sheet]);
if (reel.series?.name && !preview) {        // keep the workspace's series memory current
  try { const { syncSeries } = await import('./series.mjs'); syncSeries(path.dirname(proj)); } catch (e) { console.warn('! series sync skipped: ' + e.message); }
}
const { readCredits, creditLine, addCredit: addCredit2 } = await import('./library.mjs');
{ // an "image" fetched by photos.mjs (maybe for another reel) carries its licence in a .json beside it: credit it here too
  const have = new Set(readCredits(proj).map(c => c.file)), seen = new Set();
  const walk = o => { if (!o || typeof o !== 'object') return; for (const [k, v] of Object.entries(o)) {
    if ((k === 'image' || k === 'bg_image' || k === 'fallback_image') && typeof v === 'string' && !/^(https?|data):/.test(v) && !seen.has(v)) { seen.add(v);
      const f = v.startsWith('file:') ? fileURLToPath(v) : path.resolve(proj, v), side = f.replace(/\.[a-z0-9]+$/i, '.json'), rel = path.relative(proj, f).replace(/\\/g, '/');
      if (!have.has(rel) && fs.existsSync(side)) { try { const c = JSON.parse(fs.readFileSync(side, 'utf8')); if (c.licence && (c.page || c.url)) addCredit2(proj, 'photo', rel, { ...c, page: c.page || c.url }); } catch { /* not a photo sidecar */ } } }
    else walk(v); } };
  walk(scenes);
}
const credits = readCredits(proj).filter(c => !c.own);      // your own music needs no credit line
let creditsPath = null;
if (!credits.length && !preview) fs.rmSync(path.join(outDir, 'credits.txt'), { force: true });   // nothing to credit any more (e.g. the music was swapped)
if (credits.length && !preview) {
  creditsPath = path.join(outDir, 'credits.txt');
  fs.writeFileSync(creditsPath, 'Credits (paste into the description; CC BY items require it):\n' + credits.map(c => '- ' + creditLine(c)).join('\n') + '\n');
}
if (!preview) {
  fs.writeFileSync(path.join(outDir, 'timeline.json'), JSON.stringify(TIMELINE, null, 1));
  fs.writeFileSync(path.join(outDir, 'engagement.json'), JSON.stringify(engagementCheck(), null, 1));   // read by batch.mjs review page
}
const chs = preview ? null : chaptersText();
let chaptersPath = null;
if (chs) { chaptersPath = path.join(outDir, 'chapters.txt'); fs.writeFileSync(chaptersPath, chs.text); for (const w of chs.warn) console.warn('! chapters: ' + w); }
console.log(JSON.stringify({ video: finalPath, srt: srtPath, contact: sheet, duration: TOTAL, fps, frames: nFrames, ...(chaptersPath ? { chapters: chaptersPath } : {}), ...(creditsPath ? { credits: creditsPath } : {}), ...(AI_MISSING.length ? { ai_images_missing: AI_MISSING } : {}) }, null, 1));
aiMissingNote();
FINISHED = true;
