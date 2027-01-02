#!/usr/bin/env node
/* Does the picture say what the voice says, and does it really change?  Used by render.mjs (--stills and after a render).

     node picturecheck.mjs jumps <video.mp4>      list frames that are out of order (a picture that jumps back and forth)

   wrongTicks     a green tick on the thing the line denies ("it wasn't lava" + ✓ LAVA)
   lateCues       a move inside a clip that is cued too late to be seen before the cut (a bar that only starts to rise)
   picturePace    how long each PICTURE stays: labels, pills and lists popping up over the same picture don't count
   samePicture    the share of the video spent on one and the same picture
   onWater        people standing on open water
   scanJumps      frames that match neither neighbour while the neighbours match each other */
import { spawn } from 'node:child_process';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const NEG_EN = new Set(['not', 'no', 'never', 'isnt', 'wasnt', 'arent', 'werent', 'dont', 'doesnt', 'didnt', 'cant', 'without', 'nor']);
const NEG_UR = new Set(['nahin', 'nahi', 'nahien', 'nai', 'baghair', 'bina', 'نہیں', 'نہ', 'بغیر', 'بنا', 'नहीं', 'नही', 'बिना']);
// "Laava" = "lava", "keechar" = "kichar": doubled vowels and accents don't matter
const plain = w => String(w).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f\u064b-\u0652'’]/g, '').replace(/ee/g, 'i').replace(/oo/g, 'u').replace(/([a-z])\1+/g, '$1').replace(/[^\p{L}\p{N}]+/gu, '');
const same = (a, b) => a === b || (a.length >= 4 && b.length >= 4 && (a.startsWith(b) || b.startsWith(a)));
const clauses = t => String(t || '').split(/[.!?,;:،؛۔؟।…]+|\s[-–—]\s/).map(c => c.split(/\s+/).map(plain).filter(Boolean)).filter(c => c.length);

export function wrongTicks(scene) {
  const texts = [scene.vo, scene.vo_roman].filter(Boolean), out = [];
  const items = (scene.overlays || []).flatMap(o => o.type === 'checklist' ? (o.items || []).map(i => (typeof i === 'string' ? { text: i } : i)) : o.type === 'pill' && o.mark === 'check' ? [o] : []);
  for (const it of items) {
    if (!it || !it.text || /cross|x|no|\?/.test(String(it.mark || ''))) continue;
    const own = String(it.text).split(/\s+/).map(plain).filter(Boolean);
    if (own.some(w => NEG_EN.has(w) || NEG_UR.has(w))) continue;                              // "NO LAVA ✓" is right
    const words = own.filter(w => w.length >= 3);
    if (!words.length) continue;
    let denied = 0, said = 0;
    for (const t of texts) for (const c of clauses(t)) {
      if (!words.every(w => c.some(x => same(x, w)))) continue;
      const at = c.findIndex(x => same(x, words[0]));
      // the "no" right by the word: before it in English ("it was not lava"), after it in Urdu and Hindi ("laava nahin tha")
      const deny = c.some((x, i) => (NEG_EN.has(x) && i >= at - 3 && i < at) || (NEG_UR.has(x) && i > at && i <= at + words.length + 1));
      deny ? denied++ : said++;
    }
    if (denied && !said) out.push({ scene: scene.id, text: String(it.text) });
  }
  return out;
}

export function lateCues(scene, atTime, need = 1.6) {      // cues inside a clip's own settings ("step": "word:quarter")
  const out = [];
  const walk = (o, name) => { if (!o || typeof o !== 'object') return;
    for (const [k, v] of Object.entries(o)) {
      if (typeof v === 'string' && /^word:/.test(v)) { const left = scene.end - atTime(scene, v); if (left < need) out.push({ scene: scene.id, clip: name, key: k, cue: v, left: Math.max(0, left) }); }
      else if (v && typeof v === 'object') walk(v, name);
    } };
  const clips = [...(scene.actors || []), scene.visual].filter(Boolean);
  for (const c of clips) for (const key of ['k3d', 'set']) if (c[key]) walk(c[key].set || c[key], c.id || 'the clip');
  return out;
}

// a new picture: a cut, a beat, an actor coming, moving or leaving, a cut-in with its own picture. Labels are not.
const PICTURE = new Set(['lens', 'art', 'labfile', 'terminal', 'radar', 'ruler', 'reticle']);
export function picturePace(scenes, total, atTime) {
  const list = [...scenes].sort((a, b) => a.start - b.start), shots = [];
  list.forEach((x, i) => {
    const end = i + 1 < list.length ? list[i + 1].start : total;
    if (x.visual?.type === 'endcard' || i === list.length - 1) return;       // an end card holds on purpose
    if (x._inkShots) { x._inkShots.forEach((a, k) => shots.push({ id: x.id, d: (x._inkShots[k + 1] ?? end) - a })); return; }
    const hold = x.hold === true || (x.overlays || []).some(o => o.type === 'countdown');
    const cues = [...(x.overlays || []).filter(o => PICTURE.has(o.type)), ...(x.footage ? [x.footage] : []),
      ...(x.actors || []).flatMap(a => [a, ...[].concat(a.path || [])].concat([a.exit_at, a.until].filter(v => v != null).map(at => ({ at }))))]
      .filter(o => o && o.at != null).map(o => atTime(x, o.at)).filter(t => t > x.start + 1.2 && t < end - 0.5).sort((a, b) => a - b);
    let from = x.start;
    for (const t of [...cues, end]) { if (t !== end && t - from < 1.2) continue; shots.push({ id: x.id, d: t - from, hold }); from = t; }
  });
  const free = shots.filter(s => !s.hold && s.d > 0.05);
  if (!free.length) return null;
  const worst = [...free].sort((a, b) => b.d - a.d);
  return { avg: free.reduce((a, s) => a + s.d, 0) / free.length, longest: worst[0], long: worst };
}

export function samePicture(scenes, total) {
  const use = new Map();
  for (const x of scenes) {
    const big = (x.actors || []).filter(a => a.k3d || a.video), v = x.visual || {};
    const keys = new Set(big.map(a => a.k3d?.page ? a.k3d.page + (a.k3d.set?.data ? '#' + String(a.k3d.set.data).replace(/w(ide)?$/, '') : '') : a.video));
    if (!keys.size) { const k = v.video || v.image || v.svg_file || (x.actors || []).filter(a => !a.guide).map(a => a.image_key || a.image || a.svg_file).filter(Boolean)[0]; if (k) keys.add(k); }
    for (const k of keys) use.set(k, (use.get(k) || 0) + Math.max(0, x.end - x.start));
  }
  const [k, secs] = [...use].sort((a, b) => b[1] - a[1])[0] || [];
  return k ? { name: path.basename(String(k)).replace(/\.\w+(#|$)/, '$1').replace('#', ' '), secs, share: secs / total } : null;
}

const PERSON = /\b(man|men|woman|women|person|people|boy|girl|child|fisherm[ae]n|sailor|farmer|soldier|doctor|scientist|explorer|grandmother|grandfather|mother|father)\b/i;
const AFLOAT = /\b(boat|ship|raft|canoe|kayak|dinghy|swim\w*|diving|diver|float\w*|surf\w*|paddl\w*|wading|ice|dock|pier|jetty)\b/i;
export const isPerson = a => PERSON.test([a.prompt, a.image_prompt, a.alt, a.id].filter(Boolean).join(' '));
export function onWater(scene) {
  return (scene.actors || []).filter(a => a.stand === 'surface' && isPerson(a) && !AFLOAT.test([a.prompt, a.image_prompt, a.alt, a.id].filter(Boolean).join(' '))).map(a => a.id || 'person');
}

// the scenes worth scanning: only those that play clips can have frames out of order. "jumps_ok": true on a scene says its
// flicker is meant (a failing lamp, a heartbeat, a shaking camera), so it isn't reported again on every render
export function jumpRanges(scenes) {
  const clip = x => /"(video|bg_video)":"[^"]/.test(JSON.stringify([x.actors, x.visual, x.overlays, x.footage, x.bg_video ? { bg_video: x.bg_video } : null]));
  const all = scenes.filter(clip);
  return { ranges: all.filter(x => x.jumps_ok !== true).map(x => ({ id: x.id, from: x.start, to: x.end })), meant: all.filter(x => x.jumps_ok === true).map(x => x.id) };
}

// one pass over the finished file at 160 px: a frame that differs from both neighbours while they match each other is out
// of order. The first and last 0.2 s of a scene are skipped (a glitch or flash cut looks the same). A clip played out of
// order jumps again and again; one or two lone frames are usually a fast counter or a flash. ranges: [{ id, from, to }] seconds to report (default: everything).
export function scanJumps(file, { fps = 30, ranges = null, gpu = true } = {}) {
  const run = hw => new Promise((resolve, reject) => {
    const w = 160, h = 90, n = w * h, hits = [];
    const p = spawn('ffmpeg', ['-nostdin', '-v', 'error', ...(hw ? ['-hwaccel', 'cuda', '-hwaccel_output_format', 'cuda'] : []), '-i', file, '-an', '-vf', hw ? `scale_cuda=${w}:${h},hwdownload,format=nv12,format=gray` : `scale=${w}:${h},format=gray`, '-f', 'rawvideo', '-'], { stdio: ['ignore', 'pipe', 'ignore'] });
    let rest = Buffer.alloc(0), a = null, b = null, f = 0;
    const diff = (x, y) => { let s = 0; for (let i = 0; i < n; i += 2) s += Math.abs(x[i] - y[i]); return s / (n / 2); };
    p.stdout.on('data', d => { rest = rest.length ? Buffer.concat([rest, d]) : d; let o = 0;
      for (; rest.length - o >= n; o += n) { const c = Buffer.from(rest.subarray(o, o + n));
        if (a) { const p1 = diff(a, b), p2 = diff(b, c); if (p1 > 2.5 && p2 > 2.5 && diff(a, c) < 0.45 * Math.min(p1, p2)) hits.push((f - 1) / fps); }
        a = b; b = c; f++; }
      rest = rest.subarray(o); });
    p.on('error', reject); p.on('close', () => resolve({ frames: f, hits }));
  });
  return (async () => {
    let r = await run(gpu); if (!r.frames && gpu) r = await run(false);
    const where = {};
    for (const t of r.hits) { const g = ranges ? ranges.find(x => t > x.from + 0.2 && t < x.to - 0.2) : { id: 'video' }; if (g) (where[g.id] ??= []).push(+t.toFixed(2)); }
    return { frames: r.frames, jumps: Object.values(where).flat().length, where };
  })();
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [cmd, file] = process.argv.slice(2);
  if (cmd !== 'jumps' || !file) { console.error('usage: node picturecheck.mjs jumps <video.mp4>'); process.exit(1); }
  const r = await scanJumps(file);
  if (!r.frames) { console.error('could not read ' + file); process.exit(1); }
  console.log(JSON.stringify({ frames: r.frames, jumps: r.jumps, at: (r.where.video || []).slice(0, 60) }));
}
