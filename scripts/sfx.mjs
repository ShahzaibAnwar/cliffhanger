#!/usr/bin/env node
/* Cliffhanger sound effects.
   Presets are synthesized with ffmpeg (free, offline, deterministic).
   AI cues ({prompt: "..."}) use the ElevenLabs Sound Effects API and are cached in <skill>/sfx-cache/
   so each unique sound is paid for once and reused by every reel.

     node sfx.mjs list                         preset names + descriptions
     node sfx.mjs preview [out.wav]            all presets back-to-back (listen to pick)
     node sfx.mjs gen "glass shattering" [--dur 1.5] [--influence 0.5] [--loop]   test an AI cue (uses credits) */
import fs from 'node:fs';
import dns from 'node:dns';
dns.setDefaultResultOrder('ipv4first');   // some networks time out on the IPv6 route to Cloudflare/ElevenLabs
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readKey, SKILL_DIR } from './settings-lib.mjs';

export const CACHE_DIR = path.join(SKILL_DIR, 'sfx-cache');

// name: [description, lavfi graph]. Multi-source graphs end in [out0].
export const PRESETS = {
  swish: ['soft air swish (default cut)', `anoisesrc=d=0.45:c=pink:a=0.6:r=48000,highpass=f=700,lowpass=f=6500,afade=t=in:d=0.18,afade=t=out:st=0.18:d=0.27`],
  whoosh: ['fast whoosh (whip transition)', `anoisesrc=d=0.6:c=pink:a=0.9:r=48000,bandpass=f=1400:t=h:w=2200,afade=t=in:d=0.3:curve=exp,afade=t=out:st=0.3:d=0.3`],
  whoosh_low: ['deep whoosh (zoom transition)', `anoisesrc=d=0.9:c=brown:a=0.9:r=48000,lowpass=f=900,afade=t=in:d=0.5:curve=exp,afade=t=out:st=0.5:d=0.4`],
  paper: ['paper slide / page turn', `anoisesrc=d=0.5:c=white:a=0.45:r=48000,highpass=f=2200,lowpass=f=9000,volume='0.4+0.6*abs(sin(2*PI*14*t))':eval=frame,afade=t=in:d=0.08,afade=t=out:st=0.25:d=0.25`],
  pop: ['bubbly pop (chips, tags)', `aevalsrc=exprs='0.7*sin(2*PI*(1300*exp(-t*25)+320)*t)*exp(-t*26)':s=48000:d=0.2`],
  ding: ['soft bell ding (callouts)', `aevalsrc=exprs='0.45*sin(2*PI*1760*t)*exp(-t*5)+0.2*sin(2*PI*2637*t)*exp(-t*8)+0.1*sin(2*PI*3520*t)*exp(-t*12)':s=48000:d=1.3`],
  thud: ['low thud', `aevalsrc=exprs='0.95*sin(2*PI*(40+120*exp(-t*16))*t)*exp(-t*6.5)':s=48000:d=0.9`],
  impact: ['punchy hit: sub + crack (stamps)', `aevalsrc=exprs='0.9*sin(2*PI*(38+140*exp(-t*20))*t)*exp(-t*5.5)':s=48000:d=1.1[a];anoisesrc=d=0.25:c=white:a=0.7:r=48000,lowpass=f=4000,afade=t=out:st=0.01:d=0.22[b];[a][b]amix=inputs=2:normalize=0[out0]`],
  boom: ['cinematic boom (flashes, reveals)', `aevalsrc=exprs='0.9*sin(2*PI*(32+60*exp(-t*8))*t)*exp(-t*2.2)':s=48000:d=2.4[a];anoisesrc=d=1.2:c=brown:a=0.6:r=48000,lowpass=f=600,afade=t=out:st=0.05:d=1.1[b];[a][b]amix=inputs=2:normalize=0[out0]`],
  braam: ['dark horror "braam" (entering dark scenes)', `aevalsrc=exprs='(0.5*sin(2*PI*49*t)+0.35*sin(2*PI*98.3*t+2*sin(2*PI*3*t))+0.22*sin(2*PI*147*t)+0.12*sin(2*PI*196.5*t))*min(1,t*14)*exp(-t*1.2)':s=48000:d=3,lowpass=f=1100,acompressor=threshold=0.2:ratio=4`],
  riser: ['tension riser (before a reveal)', `anoisesrc=d=2.2:c=pink:a=0.5:r=48000,highpass=f=500,afade=t=in:d=2.1:curve=exp[a];aevalsrc=exprs='0.25*sin(2*PI*(180+500*t*t)*t)*t/2.2':s=48000:d=2.2[b];[a][b]amix=inputs=2:normalize=0[out0]`],
  heartbeat: ['heartbeat lub-dub (loop it)', `aevalsrc=exprs='sin(2*PI*52*t)*exp(-t*16)+0.75*sin(2*PI*46*(t-0.24))*exp(-(t-0.24)*16)*gte(t,0.24)':s=48000:d=0.95,lowpass=f=180,volume=1.3`],
  clock: ['clock ticking (loop it)', `aevalsrc=exprs='(random(0)*2-1)*exp(-mod(t,0.5)*380)':s=48000:d=4,highpass=f=1800`],
  buzz: ['insect buzz (mosquitoes, flies)', `aevalsrc=exprs='0.3*sin(2*PI*560*t+3*sin(2*PI*7*t))*(0.65+0.35*sin(2*PI*11*t))+0.12*sin(2*PI*1120*t+3*sin(2*PI*7*t))':s=48000:d=4,bandpass=f=700:t=h:w=900`],
  glitch: ['digital glitch (glitch transition)', `aevalsrc=exprs='0.5*(random(0)*2-1)*gt(sin(2*PI*23*t),0.2)+0.35*sin(2*PI*880*t)*gt(sin(2*PI*31*t),0)+0.3*sin(2*PI*120*t)*gt(sin(2*PI*17*t),0.5)':s=48000:d=0.4`],
  shutter: ['camera shutter', `aevalsrc=exprs='(random(0)*2-1)*(exp(-t*220)+0.7*exp(-abs(t-0.07)*260)*gte(t,0.07))':s=48000:d=0.25,highpass=f=1200`],
  tick_roll: ['counter ticks (count-ups)', `aevalsrc=exprs='0.5*(random(0)*2-1)*exp(-mod(t,0.055)*600)':s=48000:d=4,highpass=f=1200`],
  typing: ['keyboard typing (terminals)', `aevalsrc=exprs='0.6*(random(0)*2-1)*exp(-mod(t,0.085)*420)':s=48000:d=6,highpass=f=1500`],
  scribble: ['pencil scribble (notepad, sketch art)', `anoisesrc=d=6:c=brown:a=0.5:r=48000,highpass=f=1800,lowpass=f=7000,volume='0.55+0.45*sin(2*PI*8*t)':eval=frame`],
  scratch: ['pencil strike-through', `anoisesrc=d=0.45:c=white:a=0.5:r=48000,bandpass=f=3200:t=h:w=2600,afade=t=out:st=0.12:d=0.33`],
  // place sounds for world scenes (8 s, seamless when looped: every swell divides 8 s); a real recording is tried first
  waves: ['sea waves rolling in (loop it)', `anoisesrc=d=8:c=brown:a=0.9:r=48000,lowpass=f=900,volume='0.25+0.75*pow(0.5+0.5*sin(2*PI*0.125*t),2)':eval=frame[a];anoisesrc=d=8:c=pink:a=0.25:r=48000,highpass=f=1500,lowpass=f=6000,volume='pow(0.5+0.5*sin(2*PI*0.125*t-0.6),4)':eval=frame[b];[a][b]amix=inputs=2:normalize=0[out0]`],
  underwater: ['deep underwater hum with bubbles (loop it)', `anoisesrc=d=8:c=brown:a=0.9:r=48000,lowpass=f=320,volume='0.7+0.3*sin(2*PI*0.25*t)':eval=frame[a];aevalsrc=exprs='0.22*sin(2*PI*(500+900*exp(-mod(t,2.667)*40))*t)*exp(-mod(t,2.667)*30)':s=48000:d=8[b];[a][b]amix=inputs=2:normalize=0[out0]`],
  wind: ['cold wind (ice, desert; loop it)', `anoisesrc=d=8:c=pink:a=0.8:r=48000,bandpass=f=500:t=h:w=700,volume='0.3+0.7*pow(0.5+0.5*sin(2*PI*0.125*t)*sin(2*PI*0.25*t+1),2)':eval=frame,volume=3`],
  birds: ['forest air with bird calls (loop it)', `anoisesrc=d=8:c=pink:a=0.12:r=48000,lowpass=f=3000[a];aevalsrc=exprs='0.18*sin(2*PI*(3200+900*sin(2*PI*28*t))*t)*exp(-mod(t,1.6)*9)*lt(mod(t,1.6),0.35)+0.12*sin(2*PI*(4300+600*sin(2*PI*40*t))*t)*exp(-mod(t+0.7,2)*12)*lt(mod(t+0.7,2),0.25)':s=48000:d=8[b];[a][b]amix=inputs=2:normalize=0,volume=3[out0]`],
  water: ['water drip / plip', `aevalsrc=exprs='0.6*sin(2*PI*(700+900*exp(-t*30))*t)*exp(-t*18)':s=48000:d=0.35`],
};

// Background beds, synthesized for any length (free, no licensing). name: [description, (D) => lavfi graph]
const NOTE = (semis, root = 261.63) => `${root}*pow(2,(${semis})/12)`;
const seq = (arr, rate) => { // pick arr[floor(t*rate) mod n] inside an ffmpeg expression
  const n = arr.length; let e = String(arr[n - 1]);
  for (let i = n - 2; i >= 0; i--) e = `if(eq(mod(floor(t*${rate}),${n}),${i}),${arr[i]},${e})`;
  return e;
};
export const BEDS = {
  drone: ['low suspense drone (default)', D => `aevalsrc=exprs='0.34*sin(2*PI*55*t)*(0.65+0.35*sin(2*PI*0.11*t))+0.2*sin(2*PI*82.41*t)*(0.6+0.4*sin(2*PI*0.07*t+1))+0.1*sin(2*PI*110.6*t)+0.05*sin(2*PI*164.8*t)*sin(2*PI*0.23*t)':s=48000:d=${D},lowpass=f=520`],
  tension: ['slow heartbeat pulse + thin high string (horror, fear beats)', D => `aevalsrc=exprs='0.55*sin(2*PI*48*t)*exp(-mod(t,1.05)*9)+0.4*sin(2*PI*44*t)*exp(-mod(t-0.26,1.05)*9)*gte(mod(t,1.05),0.26)+0.05*sin(2*PI*392*t)*(0.5+0.5*sin(2*PI*0.09*t))+0.035*sin(2*PI*415.3*t)*(0.5+0.5*sin(2*PI*0.06*t+2))':s=48000:d=${D},lowpass=f=2200`],
  mystery: ['music-box arpeggio over a soft pad (curious, eerie)', D => `aevalsrc=exprs='0.22*sin(2*PI*${NOTE(seq([0, 3, 7, 10, 12, 10, 7, 3], 2.5), 523.25)}*t)*exp(-mod(t*2.5,1)*3.2)+0.06*sin(2*PI*130.81*t)*(0.6+0.4*sin(2*PI*0.08*t))+0.045*sin(2*PI*155.56*t)*(0.6+0.4*sin(2*PI*0.05*t+1))':s=48000:d=${D},aecho=0.8:0.6:260|430:0.3|0.2,lowpass=f=4000`],
  pulse: ['ticking electronic pulse (investigation, countdown)', D => `aevalsrc=exprs='0.35*sin(2*PI*55*t)*exp(-mod(t,0.5)*10)+0.25*(random(0)*2-1)*exp(-mod(t+0.25,0.5)*120)+0.05*sin(2*PI*110*t)*(0.5+0.5*sin(2*PI*0.25*t))':s=48000:d=${D},highpass=f=35,lowpass=f=6000`],
  calm: ['gentle documentary arpeggio (wonder, explainer)', D => `aevalsrc=exprs='0.16*sin(2*PI*${NOTE(seq([0, 4, 7, 11, 14, 11, 7, 4, -3, 0, 4, 9, 12, 9, 4, 0], 2), 261.63)}*t)*exp(-mod(t*2,1)*2.2)+0.05*sin(2*PI*130.81*t)+0.04*sin(2*PI*196*t)*(0.5+0.5*sin(2*PI*0.07*t))':s=48000:d=${D},aecho=0.8:0.7:320|520:0.3|0.22,lowpass=f=3500`],
};
export function bedFile(name, D, dir) {
  const b = BEDS[name]; if (!b) return null;
  fs.mkdirSync(dir, { recursive: true });
  const f = path.join(dir, `bed-${name}-${Math.ceil(D)}.wav`);
  const gain = { drone: 0, tension: 4, mystery: 14, pulse: 8, calm: 12 }[name] || 0;      // even out loudness between moods
  if (!fs.existsSync(f)) ff(['-f', 'lavfi', '-i', b[1](Math.ceil(D)), '-af', `volume=${gain}dB,afade=t=in:d=1.5,afade=t=out:st=${Math.max(0, Math.ceil(D) - 1.8)}:d=1.8`, '-ac', '2', '-ar', '48000', f]);
  return f;
}
// Optional AI music (ElevenLabs Music, paid plans). Cached by prompt+length. Returns a file or null.
export async function aiMusic(prompt, seconds) {
  const out = path.join(CACHE_DIR, 'music-' + crypto.createHash('sha1').update(prompt + '|' + Math.ceil(seconds)).digest('hex').slice(0, 14) + '.mp3');
  if (fs.existsSync(out)) return out;
  const key = readKey(); if (!key) return null;
  try {
    const r = await fetch('https://api.elevenlabs.io/v1/music?output_format=mp3_44100_128', { method: 'POST', headers: { 'xi-api-key': key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: prompt + '. Instrumental only, no vocals, suitable as a quiet background bed under narration.', music_length_ms: Math.min(300000, Math.ceil(seconds + 2) * 1000) }) });
    if (!r.ok) { console.warn(`! AI music failed (${r.status}): ${(await r.text()).slice(0, 160)} (using a built-in bed)`); return null; }
    fs.mkdirSync(CACHE_DIR, { recursive: true }); fs.writeFileSync(out, Buffer.from(await r.arrayBuffer()));
    console.log('  + AI music: ' + prompt); return out;
  } catch (e) { console.warn('! AI music failed: ' + e.message); return null; }
}

const ff = a => {
  const r = spawnSync('ffmpeg', ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', ...a], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error('ffmpeg: ' + r.stderr);
};

export function presetFile(name, dir) {
  const p = PRESETS[name]; if (!p) return null;
  fs.mkdirSync(dir, { recursive: true });
  const f = path.join(dir, name + '.wav');
  if (!fs.existsSync(f)) ff(['-f', 'lavfi', '-i', p[1], '-ac', '2', '-ar', '48000', f]);
  return f;
}

export function aiCachePath(c) {
  const h = crypto.createHash('sha1').update(JSON.stringify([c.prompt, c.dur ? +(+c.dur).toFixed(2) : null, c.influence ?? 0.45, !!c.loop])).digest('hex').slice(0, 16);
  return path.join(CACHE_DIR, h + '.mp3');
}

// Returns a file path, or null (caller falls back to a preset). Never throws.
export async function aiSfx(c, { allowNetwork = true } = {}) {
  const out = aiCachePath(c);
  if (fs.existsSync(out)) return out;
  if (!allowNetwork) return null;
  const key = readKey(); if (!key) return null;
  const body = { text: c.prompt, prompt_influence: c.influence ?? 0.45 };
  if (c.dur) body.duration_seconds = Math.min(30, Math.max(0.5, +c.dur));
  if (c.loop) body.loop = true;
  try {
    let r = await fetch('https://api.elevenlabs.io/v1/sound-generation?output_format=mp3_44100_128', {
      method: 'POST', headers: { 'xi-api-key': key, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (!r.ok && body.loop && (r.status === 400 || r.status === 422)) {          // older models: no loop flag
      delete body.loop;
      r = await fetch('https://api.elevenlabs.io/v1/sound-generation?output_format=mp3_44100_128', {
        method: 'POST', headers: { 'xi-api-key': key, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    }
    if (!r.ok) { const t = await r.text(); console.warn(`! AI sound "${c.prompt}" failed (${r.status}): ${t.slice(0, 160)}`); return r.status === 401 || r.status === 403 ? 'DENIED' : null; }
    fs.mkdirSync(CACHE_DIR, { recursive: true });
    fs.writeFileSync(out, Buffer.from(await r.arrayBuffer()));
    fs.writeFileSync(out.replace(/\.mp3$/, '.json'), JSON.stringify(c, null, 1));
    console.log(`  + AI sound: "${c.prompt}"`);
    return out;
  } catch (e) { console.warn(`! AI sound "${c.prompt}" failed: ${e.message}`); return null; }
}

// ---------- real recordings: local library + free CC0 sounds (Freesound via Openverse) ----------
// Resolution for a cue: { file } (your own) → <project>/sfx/ and sfx-library/ (matched by filename words)
// → a CC0 recording downloaded once into sfx-library/ (reused by every project) → AI sound → synthesized preset.
// Drop your own packs (wav/mp3/ogg/flac) into sfx-library/ (any subfolder): file names are the search words.
export const LIB_DIR = process.env.CLIFF_SFX_LIBRARY ? path.resolve(process.env.CLIFF_SFX_LIBRARY) : path.join(SKILL_DIR, 'sfx-library');   // env: tests use a small library
const AUDIO = /\.(wav|mp3|ogg|flac|m4a|aiff?)$/i;
// what each built-in effect sounds like in real life (used when audio.real_sfx is on)
// natural length of each effect when a real recording stands in for it (seconds)
export const REAL_DUR = { swish: 0.6, whoosh: 0.9, whoosh_low: 1.2, paper: 1, pop: 0.4, ding: 1.2, thud: 0.8, impact: 1.2, boom: 2.5, braam: 3,
  riser: 3, heartbeat: 1.3, clock: 2, buzz: 1.5, glitch: 0.8, shutter: 0.6, typing: 1.6, scribble: 1.2, scratch: 1.2, water: 1.5 };
export const REAL = {
  swish: 'swish', whoosh: 'whoosh swoosh', whoosh_low: 'deep whoosh', paper: 'paper rustle', pop: 'pop', ding: 'ding bell',
  thud: 'thud', impact: 'impact hit', boom: 'cinematic boom', braam: 'cinematic braam', riser: 'riser', heartbeat: 'heartbeat',
  clock: 'clock ticking', buzz: 'electric buzz', glitch: 'glitch', shutter: 'camera shutter', typing: 'keyboard typing',
  scribble: 'pencil scribble', scratch: 'pencil writing on paper', water: 'water splash',
};
const words = s => String(s).toLowerCase().replace(/\.[a-z0-9]+$/, '').split(/[^a-z0-9]+/).filter(w => w.length > 1);
function listAudio(dir) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...listAudio(p)); else if (AUDIO.test(e.name)) out.push(p);
  }
  return out;
}
function readIndex() { try { return JSON.parse(fs.readFileSync(path.join(LIB_DIR, 'index.json'), 'utf8')); } catch { return {}; } }
// A sound ffmpeg can actually play: parses and lasts at least 0.1 s. A 236-byte download (an ID3 header and one empty
// frame) once stopped a whole render's audio mix. Remembered per file (path + size + time).
const _play = new Map();
export function isPlayable(file) {
  let st; try { st = fs.statSync(file); } catch { return false; }
  const key = `${file}|${st.size}|${st.mtimeMs}`; if (_play.has(key)) return _play.get(key);
  let ok = st.size >= 1024 || /\.wav$/i.test(file) && st.size > 44;
  if (ok) { const r = spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', file], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    ok = r.status === 0 && parseFloat(r.stdout) >= 0.1 && !/two consecutive|Invalid data|could not find codec/i.test(r.stderr || ''); }
  _play.set(key, ok); return ok;
}
// broken takes: a download of ours (in index.json) is removed so it gets fetched again; your own files are only skipped
function dropBroken(files) {
  const idx = readIndex(); let changed = false;
  const good = files.filter(f => {
    if (isPlayable(f)) return true;
    const b = path.basename(f);
    if (idx[b] && path.dirname(f) === LIB_DIR) { fs.rmSync(f, { force: true }); delete idx[b]; changed = true; console.warn(`  ! removed a broken cached sound: ${b} (it will be fetched again)`); }
    else console.warn(`  ! skipped a sound that won't play: ${path.relative(SKILL_DIR, f).startsWith('..') ? f : path.relative(SKILL_DIR, f)}`);
    return false;
  });
  if (changed) fs.writeFileSync(path.join(LIB_DIR, 'index.json'), JSON.stringify(idx, null, 1));
  return good;
}
// Does a downloaded take fit its query? Search results are often about something else ("underwater bubbles" →
// "Retro Laser Shot", "whale song" → "Nemean Roar"). The title must name the query's main thing (its last real word:
// bubbles, song, beach, boom) or half of its words, and must not be about another common sound source
// (laser, dogs, footsteps, motorboat …) the query didn't ask for. Tags count half. Returns { ok, score }.
const GENERIC = new Set(['sound', 'sounds', 'sfx', 'fx', 'effect', 'effects', 'noise', 'ambience', 'ambient', 'atmosphere', 'atmos', 'background', 'loop', 'recording', 'audio', 'clip', 'short', 'long', 'soft', 'loud', 'big', 'small', 'the', 'and', 'with', 'on', 'in', 'of', 'at', 'from', 'into']);
const SOURCES = ['laser', 'gun', 'gunshot', 'shot', 'roar', 'dog', 'bark', 'footstep', 'step', 'walk', 'motor', 'motorboat', 'boat', 'engine', 'car', 'truck', 'traffic', 'train', 'plane', 'jet', 'helicopter', 'voice', 'speech', 'talk', 'vocal', 'music', 'melody', 'guitar', 'piano', 'drum', 'beat', 'scream', 'laugh', 'baby', 'crowd', 'door', 'phone', 'alarm', 'siren', 'bird', 'cat', 'horse', 'cow', 'spinner', 'keyboard', 'typing', 'clang', 'clank', 'metal', 'glass', 'game', 'retro', '8bit', 'chiptune', 'robot', 'synth', 'notification', 'click', 'button', 'coin'];
// rough stems, so "rustle" finds "Rustling", "ticking" finds "Tick", "humming" finds "hum"
const stem = w => { let s = w.replace(/ies$/, 'y'); if (!/ss$/.test(s)) s = s.replace(/(ing|ed|es|e|s|y)$/, '');
  if (/(ing|ed)$/.test(w)) s = s.replace(/([b-df-hj-np-tv-z])\1$/, '$1'); return s.length >= 3 ? s : w; };
const SAME = [['whoosh', 'woosh', 'whosh', 'swoosh', 'swosh', 'swish', 'swoop'], ['ding', 'bell', 'chime'], ['boom', 'explosion', 'blast'], ['creak', 'squeak'], ['heartbeat', 'heart beat', 'heart']];
const flat = s => String(s || '').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().replace(/\.(wav|mp3|flac|ogg|aiff?|m4a)\b/g, ' ');
export function takeFits(query, title, tags = []) {
  const qw = words(query), keys = qw.filter(w => !GENERIC.has(w));
  if (!keys.length) return { ok: true, score: 0 };
  const T = flat(title), G = flat([].concat(tags).join(' '));
  const one = (s, k) => { const st = stem(k); return st.length >= 4 ? s.replace(/[^a-z0-9]+/g, '').includes(st) : new RegExp('\\b' + st).test(s); };
  const has = (s, k) => one(s, k) || (SAME.find(g => g.includes(k)) || []).some(x => one(s, x));
  const inT = keys.filter(k => has(T, k)), inG = keys.filter(k => !inT.includes(k) && has(G, k));
  // another sound source named in the title ("laser", "dogs", "footsteps") that the query doesn't mention
  const foreign = words(T).map(stem).filter(w => SOURCES.some(x => stem(x) === w) && !qw.some(q => q.includes(w) || w.includes(stem(q))));
  const head = keys[keys.length - 1], cover = (inT.length + inG.length * 0.5) / keys.length;
  const all = keys.length >= 2 && inT.length === keys.length;      // "night crickets" fully named: a boat in the background is fine
  const ok = (!foreign.length || all) && cover >= 0.5 && (inT.includes(head) || inT.length / keys.length >= 0.5);
  return { ok, score: inT.length * 2 + inG.length - foreign.length * 3 - Math.max(0, words(T).length - keys.length) * 0.2, foreign };
}
function matches(query, dirs, strict = true) {
  const q = words(query); if (!q.length) return [];
  const idx = readIndex();
  return dirs.flatMap(listAudio).filter(f => { const m = idx[path.basename(f)];   // our downloads: only takes that fit (strict)
    return !m || m.dropped ? !m : !strict || words(m.query).join(' ') !== q.join(' ') || takeFits(m.query, m.title, m.tags).ok; }).map(f => {
    const meta = idx[path.basename(f)], w = new Set([...words(path.relative(LIB_DIR, f)), ...(meta ? words(meta.query + ' ' + meta.title) : [])]);
    return { f, hits: q.filter(x => w.has(x)).length };
  }).filter(m => m.hits === q.length).map(m => m.f).sort();
}
// Trim leading silence, keep at most `max` s, fade out, even loudness.
function processClip(src, out, max = 6) {
  const r = spawnSync('ffmpeg', ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-i', src, '-af',
    `silenceremove=start_periods=1:start_threshold=-45dB,atrim=0:${max},afade=t=out:st=${Math.max(0, max - 0.25)}:d=0.25,loudnorm=I=-20:TP=-2:LRA=11`,
    '-ar', '48000', '-ac', '2', '-c:a', 'libmp3lame', '-q:a', '3', out], { encoding: 'utf8' });
  return r.status === 0;
}
// Returns { file, credit } or null. variant picks among several takes (so repeated cues don't sound identical).
export async function findSound(query, { proj = null, allowNetwork = true, variant = 0, licence = 'cc0', takes = 3, quiet = false } = {}) {
  let weak = false;                                 // true: nothing clearly about it, this is only the closest
  findSound.lastWhy = '';                           // why nothing came back (read by render.mjs)
  const dirs = [proj && path.join(proj, 'sfx'), LIB_DIR].filter(Boolean);
  let have = dropBroken(matches(query, dirs));
  if (have.length < takes && allowNetwork) {
    try {
      const { searchSounds, download } = await import('./library.mjs');
      const idx = readIndex();
      const all = await searchSounds(query, { licence, n: 8, maxSeconds: 40 });
      const fit = all.map(c => ({ c, f: takeFits(query, c.title, c.tags) }));
      let cands = fit.filter(x => x.f.ok && !Object.values(idx).some(y => y.id === x.c.id)).sort((a, b) => b.f.score - a.f.score).map(x => x.c);
      // nothing on topic and no take at all yet: take the closest one rather than leave the cue silent (render warns)
      if (!cands.length && !have.length && !dropBroken(matches(query, dirs, false)).length) cands = fit.filter(x => !Object.values(idx).some(y => y.id === x.c.id)).sort((a, b) => b.f.score - a.f.score).slice(0, 1).map(x => x.c);
      if (!all.length) findSound.lastWhy = 'no match on Freesound/Openverse';
      else if (!fit.some(x => x.f.ok)) findSound.lastWhy = `${all.length} result(s) on Freesound, none about "${query}" (e.g. "${all[0].title.slice(0, 40)}"): try other words`;
      let got = 0, failed = 0;
      for (const c of cands) {                    // the next result when one fails (403s happen), until there are enough takes
        if (have.length + got >= takes) break;
        const slug = query.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 30);
        const raw = path.join(CACHE_DIR, 'dl-' + c.id.replace(/[^\w-]/g, '') + path.extname(new URL(c.url).pathname || '.mp3'));
        const out = path.join(LIB_DIR, `${slug}-${c.id.replace(/[^\w-]/g, '').slice(-10)}.mp3`);
        fs.mkdirSync(LIB_DIR, { recursive: true });
        let ok = false;
        for (let a = 0; a < 2 && !ok; a++) { try { await download(c.url, raw); ok = true; } catch (e) { if (a) { failed++; findSound.lastWhy = `download failed (${e.message.slice(0, 40)})`; } else await new Promise(r => setTimeout(r, 800)); } }
        if (!ok) continue;
        if (!processClip(raw, out)) { failed++; findSound.lastWhy = 'could not process the download'; continue; }
        if (!isPlayable(out)) { fs.rmSync(out, { force: true }); fs.rmSync(raw, { force: true }); failed++; findSound.lastWhy = 'the download was empty or broken'; continue; }
        got++;
        fs.rmSync(raw, { force: true });
        idx[path.basename(out)] = { query, id: c.id, title: c.title, tags: (c.tags || []).slice(0, 12), creator: c.creator, licence: c.licence, licence_version: c.licence_version, source: c.source, page: c.page };
        fs.mkdirSync(LIB_DIR, { recursive: true }); fs.writeFileSync(path.join(LIB_DIR, 'index.json'), JSON.stringify(idx, null, 1));
        console.log(`  + sound "${query}": ${c.title.slice(0, 50)} (${c.licence}, ${c.source})`);
      }
      have = dropBroken(matches(query, dirs));
      if (failed && !have.length) findSound.lastWhy = `${failed} download(s) failed (${findSound.lastWhy || ''})`;
    } catch (e) {
      const net = /ENOTFOUND|EAI_AGAIN|ETIMEDOUT|ECONNRESET|ECONNREFUSED|timed? ?out|fetch failed|network|socket/i.test(String(e.message || e) + ' ' + String(e.cause?.code || ''));
      findSound.lastWhy = net ? 'sound search unreachable (DNS/timeout): try again later; the local library and the project\'s sfx/ still work' : `search failed: ${String(e.message).slice(0, 80)}`;
    }
  } else if (!have.length && !allowNetwork) findSound.lastWhy = 'not in the library and offline';
  if (!have.length) {                // no take clearly about it: the closest one, with a warning (better than silence)
    const idx = readIndex(), loose = dropBroken(matches(query, dirs, false)).sort((a, b) => { const sc = f => { const m = idx[path.basename(f)]; return m ? takeFits(m.query, m.title, m.tags).score : 9; }; return sc(b) - sc(a); });
    if (loose.length) { have = loose.slice(0, 1); const m = idx[path.basename(have[0])]; weak = !!m;
      if (m && !quiet && !findSound._warned?.has(query)) { (findSound._warned ||= new Set()).add(query); console.warn(`  ! no sound clearly about "${query}": using "${m.title.slice(0, 50)}". Listen to it, or try other words (node scripts/sfx.mjs find "…")`); } }
  }
  if (!have.length) return null;
  const file = have[Math.abs(variant) % have.length], meta = readIndex()[path.basename(file)];
  return { file, ...(weak ? { weak: true, foreign: takeFits(meta.query, meta.title, meta.tags).foreign?.length > 0 } : {}), credit: meta ? { title: meta.title, creator: meta.creator, licence: meta.licence, licence_version: meta.licence_version, source: meta.source, page: meta.page } : null };
}

// ---------- music beds from free tracks (by mood) ----------
// One track per reel (chosen from the mood's list by the reel's name, so re-renders keep it); cached in sfx-library/music/.
// avoid: file names (basename) used by other recent reels in the same workspace: skipped while another track of this mood exists
// suspense, mystery and other quiet beds skip rock-tagged tracks unless music_avoid_default is false (tags are often
// vague: "metal" is left out because ambient stems get tagged "deathmetal")
export const QUIET_MOODS = ['suspense', 'mystery', 'calm', 'ambient', 'scifi', 'cinematic'];
export const LOUD_TAGS = ['rock', 'punk', 'grunge', 'guitar', 'techno', 'house', 'edm', 'dubstep', 'trance'];   // band or dance music
// Your own tracks come first: audio.music_dir holds <mood>-<n>.mp3 files (suspense-1.mp3, calm_2.wav …) or <mood>/ folders.
// A free licence (CC0 / CC BY) does not stop an artist from registering a track with YouTube Content ID, so only music you
// own is safe from claims; ownOnly never uses an online track, not even one already downloaded to the library.
const MOOD_NEAR = { suspense: ['mystery', 'cinematic', 'ambient'], mystery: ['suspense', 'ambient', 'cinematic'], cinematic: ['epic', 'suspense', 'mystery'], epic: ['cinematic', 'suspense'],
  calm: ['ambient', 'uplifting'], uplifting: ['playful', 'calm'], playful: ['uplifting', 'calm'], scifi: ['ambient', 'mystery', 'cinematic'], ambient: ['calm', 'mystery'] };
// Folders named raw/ or starting with "_" hold working files and are skipped; the same name twice for a mood (suspense-1.mp3
// and masters/suspense-1.wav) is one track: the copy nearest the top folder.
export function ownTracks(dirs, mood) {
  const name = new RegExp('^' + mood + '(?![a-z])', 'i'), found = new Map();
  for (const d of [].concat(dirs || []).filter(Boolean)) if (fs.existsSync(d)) for (const f of listAudio(d)) {
    const sub = path.dirname(path.relative(d, f)).split(path.sep).filter(p => p !== '.').map(p => p.toLowerCase());
    if (sub.some(p => p === 'raw' || p.startsWith('_')) || !(name.test(path.basename(f)) || sub.includes(mood))) continue;
    const id = path.parse(f).name.toLowerCase(), had = found.get(id);
    if (!had || sub.length < had.depth || (sub.length === had.depth && f < had.f)) found.set(id, { f, depth: sub.length });
  }
  return [...found.values()].map(x => x.f).sort();
}
function levelled(file) {                           // same loudness as the library's tracks, so music_volume means the same thing
  const st = fs.statSync(file), id = crypto.createHash('sha1').update(`${path.resolve(file)}|${st.size}|${st.mtimeMs}`).digest('hex').slice(0, 12);
  const dir = path.join(CACHE_DIR, 'own-music', id), out = path.join(dir, path.basename(file));
  if (fs.existsSync(out)) return out;
  fs.mkdirSync(dir, { recursive: true });
  const tmp = path.join(dir, 'tmp-' + path.basename(file));
  const r = spawnSync('ffmpeg', ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-i', file, '-map', '0:a:0', '-vn', '-af', 'loudnorm=I=-20:TP=-2:LRA=11', '-ar', '48000', '-ac', '2', ...(/\.mp3$/i.test(file) ? ['-c:a', 'libmp3lame', '-q:a', '3'] : []), tmp]);
  if (r.status !== 0) { fs.rmSync(dir, { recursive: true, force: true }); return file; }
  fs.renameSync(tmp, out); return out;
}
function pickTrack(files, { key, avoid, prefer }) { // one per reel by its name; skips tracks recent reels used; a re-render keeps its own
  const base = f => path.basename(f), fresh = files.filter(f => !avoid.includes(base(f)));
  const skipped = fresh.length && fresh.length < files.length ? files.filter(f => avoid.includes(base(f))).map(base) : [], have = fresh.length ? fresh : files;
  const h = [...String(key)].reduce((a, ch) => (a * 31 + ch.charCodeAt(0)) >>> 0, 7);
  return { file: files.find(f => base(f) === prefer) || have[h % have.length], skipped };
}
function findOwn(moods, dirs, o) {
  const tags = o.avoidTags.map(t => String(t).toLowerCase()).filter(Boolean);
  for (const mood of moods) {
    const files = ownTracks(dirs, mood).filter(f => !tags.some(t => path.basename(f).toLowerCase().includes(t)) && isPlayable(f));
    if (!files.length) continue;
    const { file, skipped } = pickTrack(files, o);
    return { file: levelled(file), skipped, genres: '', own: true, mood, credit: { title: path.basename(file), creator: '', licence: 'own', source: 'own music folder', own: true } };
  }
  return null;
}
export async function findMusic(mood, { key = '', allowNetwork = true, avoid = [], prefer = '', avoidTags = [], defaultAvoid = true, musicDir = null, ownOnly = false } = {}) {
  const o = { key, avoid, prefer, avoidTags }, near = MOOD_NEAR[mood] || [];
  const mine = findOwn(ownOnly ? [mood, ...near] : [mood], musicDir, o);
  if (mine || ownOnly) return mine;
  return await findOnline(mood, { key, allowNetwork, avoid, prefer, avoidTags, defaultAvoid }) || findOwn(near, musicDir, o);
}
async function findOnline(mood, { key, allowNetwork, avoid, prefer, avoidTags, defaultAvoid }) {
  const dir = path.join(LIB_DIR, 'music'), idxFile = path.join(dir, 'index.json');
  let idx = {}; try { idx = JSON.parse(fs.readFileSync(idxFile, 'utf8')); } catch { /* new */ }
  const tags = avoidTags.map(t => String(t).toLowerCase()).filter(Boolean);       // "music_avoid": ["rock", "guitar"]
  const loud = defaultAvoid && QUIET_MOODS.includes(mood) ? LOUD_TAGS : [];
  // tags that contradict each other ("classical, metal") mean nobody can tell what the track sounds like: skipped for
  // every mood except a loud one, as are plain metal tags under a quiet or playful mood ("deathmetal" stems stay: ambient)
  const CALM_G = /classical|piano|ambient|calm|lullaby|acoustic|orchestral/i, HEAVY = /(^|,)\s*(heavy ?)?metal\b|metalcore|rock\b/i;
  const clash = m => { const g = String(m.genres || ''); return !/rock|metal|epic|action/i.test(mood) && HEAVY.test(g) && (CALM_G.test(g) || QUIET_MOODS.includes(mood) || mood === 'playful' || mood === 'uplifting'); };
  const ok = (m, f = '') => !tags.some(t => `${m.genres || ''} ${m.title || ''} ${m.creator || ''} ${f}`.toLowerCase().includes(t))   // genre, title word, artist or file name
    && !loud.some(t => String(m.genres || '').toLowerCase().includes(t)) && !(defaultAvoid && clash(m));
  let have = Object.entries(idx).filter(([f, m]) => m.mood === mood && ok(m, f) && fs.existsSync(path.join(dir, f)));
  const want = Math.min(8, 4 + have.filter(([f]) => avoid.includes(f)).length);      // keep 4 fresh choices beside the recently used ones
  if (have.length < want && allowNetwork) {
    try {
      const { searchMusic, download } = await import('./library.mjs');
      const cands = (await searchMusic(mood)).filter(c => ok(c) && !Object.values(idx).some(m => m.id === c.id));
      fs.mkdirSync(dir, { recursive: true });
      for (const c of cands.slice(0, want - have.length)) {
        const raw = path.join(CACHE_DIR, 'dl-music-' + c.id.replace(/[^\w-]/g, '').slice(-12));
        const name = `${mood}-${c.id.replace(/[^\w-]/g, '').slice(-10)}.mp3`;
        try { await download(c.url, raw); } catch (e) { console.warn(`! music download failed (${c.title.slice(0, 40)}): ${e.message}`); continue; }
        const r = spawnSync('ffmpeg', ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-i', raw, '-af', 'loudnorm=I=-20:TP=-2:LRA=11', '-ar', '48000', '-ac', '2', '-c:a', 'libmp3lame', '-q:a', '3', path.join(dir, name)]);
        fs.rmSync(raw, { force: true });
        if (r.status !== 0) continue;
        idx[name] = { mood, ...c }; fs.writeFileSync(idxFile, JSON.stringify(idx, null, 1));
        console.log(`  + music (${mood}): "${c.title.slice(0, 50)}" by ${c.creator || 'unknown'} (${c.licence}, ${c.source})`);
      }
      have = Object.entries(idx).filter(([f, m]) => m.mood === mood && ok(m, f) && fs.existsSync(path.join(dir, f)));
    } catch (e) { console.warn(`! music search "${mood}" failed: ${e.message.slice(0, 120)}`); }
  }
  if (!have.length) return null;
  have.sort((a, b) => (a[0] < b[0] ? -1 : 1));
  const fresh = have.filter(([f]) => !avoid.includes(f)), skipped = fresh.length && fresh.length < have.length ? have.filter(([f]) => avoid.includes(f)).map(([f]) => f) : [];
  if (fresh.length) have = fresh;
  const h = [...String(key)].reduce((a, ch) => (a * 31 + ch.charCodeAt(0)) >>> 0, 7);
  const [f, m] = have.find(([x]) => x === prefer) || have[h % have.length];
  return { file: path.join(dir, f), skipped, genres: m.genres || '', credit: { title: m.title, creator: m.creator, licence: m.licence, licence_version: m.licence_version, source: m.source, page: m.page } };
}

// ---------- CLI ----------
// true when this file was run directly (also through a symlink/junction, e.g. ~/.claude/skills/cliffhanger)
function isMainModule(url) {
  try { return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(url)); } catch { return false; }
}
if (process.argv[1] && isMainModule(import.meta.url)) {
  const [cmd, ...rest] = process.argv.slice(2);
  const opt = (n, d) => { const i = rest.indexOf('--' + n); return i >= 0 ? rest[i + 1] : d; };
  if (cmd === 'find') {          // node sfx.mjs find "door creak" [--takes 3] [--licence cc0|safe] [--drop <file>]
    const drop = opt('drop');
    if (drop) {                    // a take that sounds wrong: removed, and never fetched again for any query
      const idx = readIndex(), b = path.basename(drop), m = idx[b];
      if (!m || m.dropped) { console.log(m ? `${b} was already dropped` : `${b} is not one of the library's downloads (your own files in sfx/ are yours to delete)`); process.exit(m ? 0 : 1); }
      fs.rmSync(path.join(LIB_DIR, b), { force: true }); idx[b] = { ...m, dropped: true };
      fs.writeFileSync(path.join(LIB_DIR, 'index.json'), JSON.stringify(idx, null, 1));
      console.log(`dropped ${b} ("${m.title}"); the next render or find fetches another take for "${m.query}"`); process.exit(0);
    }
    const q = rest.filter(x => !x.startsWith('--') && x !== opt('takes') && x !== opt('licence')).join(' ');
    const r = await findSound(q, { takes: +opt('takes', 3), licence: opt('licence', 'cc0') });
    if (r) { const idx = readIndex(), all = dropBroken(matches(q, [LIB_DIR]));   // the takes a cue rotates through
      console.log(`takes for "${q}" (cues rotate through them; drop a wrong one with --drop <file>):`);
      for (const f of all) { const m = idx[path.basename(f)]; console.log(`  ${path.basename(f)}  ${m ? '"' + m.title.slice(0, 60) + '"' : '(your own file)'}`); } }
    console.log(r ? `ready: use { "find": "${q}" } in a sfx cue  (${path.relative(SKILL_DIR, r.file)})`
      : /unreachable|search failed/.test(findSound.lastWhy || '') ? findSound.lastWhy
      : `nothing found (${findSound.lastWhy || 'no match'}); try simpler words, or drop your own file into sfx-library/`);
  } else if (cmd === 'music') {   // node sfx.mjs music suspense  → downloads a few tracks for that mood
    const { MOODS } = await import('./library.mjs');
    if (!rest[0]) { console.log('moods: ' + Object.keys(MOODS).join(', ')); }
    else { const r = await findMusic(rest[0], { key: rest[1] || '' }); console.log(r ? `ready: "audio": { "music_mood": "${rest[0]}" }  (${path.relative(SKILL_DIR, r.file)})` : 'no track found; try another mood'); }
  } else if (cmd === 'own') {      // node sfx.mjs own <folder>  → which of your own tracks each mood will use
    const { MOODS } = await import('./library.mjs'), { loadSettings } = await import('./settings-lib.mjs');
    const dirs = rest[0] ? [path.resolve(rest[0])] : [].concat(loadSettings().audio?.music_dir || []);
    if (!dirs.length) { console.log('usage: node scripts/sfx.mjs own <folder>   (or set audio.music_dir on the settings page)'); process.exit(1); }
    for (const m of Object.keys(MOODS)) { const f = ownTracks(dirs, m); console.log(`  ${m.padEnd(10)} ${f.length ? f.map(x => path.basename(x)).join(', ') : `none (uses ${(MOOD_NEAR[m] || []).find(n => ownTracks(dirs, n).length) || 'the generated background'} with music_own_only)`}`); }
    const used = new Set(Object.keys(MOODS).flatMap(m => ownTracks(dirs, m))), rest2 = dirs.filter(d => fs.existsSync(d)).flatMap(d => listAudio(d)).filter(f => !used.has(f));
    const show = l => l.slice(0, 6).map(f => path.relative(dirs.find(d => !path.relative(d, f).startsWith('..')) || '', f).replace(/\\/g, '/')).join(', ');
    const names = new Set([...used].map(f => path.parse(f).name.toLowerCase()));
    const left = rest2.filter(f => names.has(path.parse(f).name.toLowerCase()) || /(^|\/)(raw|_[^/]*)\//i.test(show([f]))), odd = rest2.filter(f => !left.includes(f));
    if (left.length) console.log(`  ${left.length} file(s) left out (a second copy, or in a raw/ or _ folder): ${show(left)}`);
    if (odd.length) console.log(`! ${odd.length} file(s) without a mood in the name, never picked: ${show(odd)} (rename to <mood>-<n>.mp3)`);
  } else if (cmd === 'library') {
    const files = listAudio(LIB_DIR); console.log(`${files.length} sounds in ${LIB_DIR}`);
    for (const f of files) console.log('  ' + path.relative(LIB_DIR, f));
  } else if (cmd === 'list' || !cmd) {
    for (const [k, [d]] of Object.entries(PRESETS)) console.log(`${k.padEnd(11)} ${d}`);
    console.log('\nmusic beds (audio.bed):'); for (const [k, [d]] of Object.entries(BEDS)) console.log(`${k.padEnd(11)} ${d}`);
  } else if (cmd === 'beds') {
    const dir = path.join(CACHE_DIR, 'presets'); const files = Object.keys(BEDS).map(k => bedFile(k, 12, dir));
    const out = path.resolve(rest[0] || 'beds-preview.wav'); const list = path.join(dir, 'beds.txt');
    fs.writeFileSync(list, files.map(f => `file '${f.replace(/\\/g, '/')}'`).join('\n'));
    ff(['-f', 'concat', '-safe', '0', '-i', list, '-c:a', 'pcm_s16le', out]); console.log(`${out}\norder (12 s each): ${Object.keys(BEDS).join(', ')}`);
  } else if (cmd === 'preview') {
    const dir = path.join(CACHE_DIR, 'presets');
    const files = Object.keys(PRESETS).map(k => presetFile(k, dir));
    const out = path.resolve(rest[0] || 'sfx-preview.wav');
    const list = path.join(dir, 'list.txt');
    const gap = path.join(dir, '_gap.wav'); ff(['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-t', '0.6', gap]);
    fs.writeFileSync(list, files.flatMap(f => [`file '${f.replace(/\\/g, '/')}'`, `file '${gap.replace(/\\/g, '/')}'`]).join('\n'));
    ff(['-f', 'concat', '-safe', '0', '-i', list, '-c:a', 'pcm_s16le', out]);
    console.log(`${out}\norder: ${Object.keys(PRESETS).join(', ')}`);
  } else if (cmd === 'gen') {
    const f = await aiSfx({ prompt: rest[0], dur: opt('dur') ? +opt('dur') : undefined, influence: opt('influence') ? +opt('influence') : undefined, loop: rest.includes('--loop') });
    console.log(f && f !== 'DENIED' ? f : 'failed (see warning above; is the key allowed to use Sound Effects?)');
  }
}
