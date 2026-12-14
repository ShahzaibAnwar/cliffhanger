#!/usr/bin/env node
/* Footage: a few seconds of real video cut into a scene at its peak moment (a whale breaching, a glacier calving).

     node footage.mjs search "humpback whale breaching" [--licence safe|sa|cc0] [--json]
     node footage.mjs get "humpback whale breaching" <project> [--from 12] [--dur 3] [--pick 2]

   In reel.json, on a scene:
     "footage": { "find": "humpback whale breaching", "at": "word:breach", "dur": 3, "from": 12, "pick": 1 }
     "footage": { "file": "clips/my-own.mp4", "at": 1.2, "dur": 2.5, "credit": "Filmed by me" }

   Clips come from Wikimedia Commons with a free licence only: CC0, public domain and CC BY by default ("safe");
   "licence": "sa" also allows CC BY-SA (share-alike: read its terms before using it in a monetised video).
   NC (non-commercial) and ND (no-derivatives) clips are never used, nor uploads still waiting for a licence review.
   Only the seconds the scene needs are fetched (from the 1080p-or-smaller copy Commons keeps), cut and saved as
   <project>/footage/<name>.webm with a .json beside it holding the credit; later renders reuse it, offline too.
   Credits go to credits.json → out/credits.txt, and CC BY clips show the author on screen while they play.
   Encoding: AV1 on the NVIDIA GPU (av1_nvenc) first; VP9 on the CPU when there is no AV1 encoder. */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { getJson, hash, slugify } from './library.mjs';

const API = 'https://commons.wikimedia.org/w/api.php';
const UA = 'cliffhanger-skill/1.0';                      // generic: no personal details in requests
const ALLOW = { safe: ['cc0', 'public-domain', 'by'], sa: ['cc0', 'public-domain', 'by', 'by-sa'], cc0: ['cc0', 'public-domain'] };
const LIC_NAME = { cc0: 'CC0', 'public-domain': 'Public domain', by: 'CC BY', 'by-sa': 'CC BY-SA' };
const strip = s => String(s || '').replace(/<[^>]*>/g, ' ').replace(/&amp;/g, '&').replace(/&#0?39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();

// Commons licence templates → our codes; anything non-commercial, no-derivatives or unknown is refused
export function licenceOf(meta = {}) {
  const l = String(meta.License?.value || '').toLowerCase(), sn = String(meta.LicenseShortName?.value || '').toLowerCase();
  if (/(^|-)n[cd](-|$)/.test(l) || /\bn[cd]\b|non-?commercial|no ?deriv/.test(sn)) return null;
  if (l === 'cc0' || l.startsWith('cc-zero') || sn === 'cc0') return { licence: 'cc0', v: '1.0' };
  if (l.startsWith('pd') || /public domain/.test(sn)) return { licence: 'public-domain', v: '' };
  let m = l.match(/^cc-by-sa-(\d\.\d)/) || sn.match(/^cc by-sa (\d\.\d)/); if (m) return { licence: 'by-sa', v: m[1] };
  m = l.match(/^cc-by-(\d\.\d)/) || sn.match(/^cc by (\d\.\d)/); if (m) return { licence: 'by', v: m[1] };
  return null;
}
export function creditText(c) {               // on screen while the clip plays: needed for CC BY / BY-SA, not for CC0 or public domain
  if (!c || c.licence === 'cc0' || c.licence === 'public-domain') return null;
  if (c.licence === 'own') return c.creator ? `Video: ${c.creator}` : null;
  return `Video: ${c.creator || c.title} · ${LIC_NAME[c.licence] || c.licence}${c.licence_version ? ' ' + c.licence_version : ''} · ${c.source || 'Wikimedia Commons'}`;
}

const STOP = new Set('the a an of in on at to and or with for from by is are was this that its into over under video clip footage'.split(' '));
function relevanceOf(q, c) {
  const words = String(q).toLowerCase().split(/[^a-z0-9]+/).filter(w => w.length > 2 && !STOP.has(w));
  const title = c.title.toLowerCase(), cats = c.cats.toLowerCase(), desc = c.desc.toLowerCase();
  let s = 0, hit = 0;
  for (const w of words) { const t = (title.includes(w) ? 3 : 0) + (cats.includes(w) ? 2 : 0) + (desc.includes(w) ? 1 : 0); s += t; if (t) hit++; }
  return { score: s + (words.length && hit === words.length ? 3 : 0), hit, of: words.length };
}

export async function searchFootage(q, { licence = 'safe', n = 8, maxSec = 1800, fetchJson = getJson } = {}) {
  const allow = ALLOW[licence] || ALLOW.safe;
  const url = `${API}?action=query&format=json&generator=search&gsrnamespace=6&gsrsearch=${encodeURIComponent('filetype:video ' + q)}&gsrlimit=30&prop=videoinfo&viprop=url|size|mime|extmetadata|derivatives`;
  const j = await fetchJson(url);
  const out = [];
  for (const p of Object.values(j.query?.pages || {}).sort((a, b) => (a.index || 0) - (b.index || 0))) {
    const v = (p.videoinfo || [])[0]; if (!v) continue;
    const m = v.extmetadata || {};
    if (/license review needed|copyright violation|deletion request|fair use/i.test(m.Categories?.value || '')) continue;
    const lic = licenceOf(m); if (!lic || !allow.includes(lic.licence)) continue;
    if (!(v.duration > 1) || v.duration > maxSec) continue;
    const derivs = (v.derivatives || []).filter(d => /webm/.test(d.type || '') && d.height).sort((a, b) => a.height - b.height);
    const d = derivs.filter(x => x.height <= 1080).pop();
    const src = d ? d.src : /webm/.test(v.mime || '') && v.height <= 1080 ? v.url : null;
    if (!src || !/^https:\/\/upload\.wikimedia\.org\//.test(src)) continue;     // only Commons' own file server
    const c = { id: 'wc-' + p.pageid, title: strip(m.ObjectName?.value || p.title.replace(/^File:/, '').replace(/\.\w+$/, '')),
      creator: strip(m.Artist?.value || m.Attribution?.value || '').slice(0, 120), licence: lic.licence, licence_version: lic.v,
      source: 'Wikimedia Commons', page: v.descriptionurl, duration: +v.duration.toFixed(1), w: d?.width || v.width, h: d?.height || v.height, src,
      desc: strip(m.ImageDescription?.value).slice(0, 400), cats: String(m.Categories?.value || '') };
    const r = relevanceOf(q, c); if (r.hit === 0) continue;
    out.push({ ...c, score: r.score, matched: `${r.hit}/${r.of}` });
  }
  out.sort((a, b) => b.score - a.score);          // stable: ties keep Commons' own order
  return out.slice(0, n);
}

// cut [from, from+dur] of a clip (a URL or a local file) into a small, seekable WebM: AV1 on the GPU, else VP9 on the CPU
let ENC = null;
function encoders() {
  if (ENC) return ENC;
  const e = spawnSync('ffmpeg', ['-hide_banner', '-encoders'], { encoding: 'utf8' }).stdout || '';
  return (ENC = [/\bav1_nvenc\b/.test(e) && ['-c:v', 'av1_nvenc', '-preset', 'p5', '-cq', '30', '-g', '12'], /\blibvpx-vp9\b/.test(e) && ['-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-cpu-used', '8', '-b:v', '0', '-crf', '34', '-row-mt', '1', '-g', '12']].filter(Boolean));
}
export function cutClip(src, out, from, dur) {
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const tmp = out.replace(/\.webm$/, '.part.webm'), net = /^https:/.test(src);
  let err = '';
  for (const enc of encoders()) {
    const a = ['-nostdin', '-v', 'error', '-y', ...(net ? ['-user_agent', UA, '-rw_timeout', '20000000'] : []), '-ss', String(from), '-i', src, '-t', String(dur),
      '-an', '-vf', "scale=-2:'min(1080,ih)',fps=30,format=yuv420p", ...enc, tmp];
    const r = spawnSync('ffmpeg', a, { encoding: 'utf8', timeout: 180000 });
    if (r.status === 0 && fs.existsSync(tmp) && fs.statSync(tmp).size > 2000) { fs.renameSync(tmp, out); return out; }
    err = (r.stderr || r.error?.message || '').trim().split('\n').pop();
    try { fs.unlinkSync(tmp); } catch { /* none */ }
  }
  throw new Error('could not cut the clip' + (err ? ': ' + err : ''));
}

// a scene's "footage" spec → { file, credit } (cached in <project>/footage), or { why } when it can't be had
export async function fetchFootage(spec, { proj, allowNetwork = true, licence = 'safe' } = {}) {
  const from = Math.max(0, +spec.from || 0), dur = Math.min(10, Math.max(0.8, +spec.dur || 3)) + 0.4;
  if (spec.file) {                                                // your own clip: re-cut so the page can seek it
    const p = path.resolve(proj, spec.file); if (!fs.existsSync(p)) return { why: `file not found: ${spec.file}` };
    const st = fs.statSync(p), out = path.join(proj, 'footage', `${slugify(path.basename(p, path.extname(p)))}-${hash([p, st.size, st.mtimeMs, from, dur].join('|'))}.webm`);
    if (!fs.existsSync(out)) cutClip(p, out, from, dur);
    return { file: out, credit: spec.credit ? { title: path.basename(p), creator: String(spec.credit), licence: 'own', licence_version: '', source: 'own footage', page: '' } : null };
  }
  const q = String(spec.find || '').trim(); if (!q) return { why: 'no "find" or "file"' };
  const key = hash(JSON.stringify([q.toLowerCase(), +spec.pick || 1, from, dur, licence]));
  const out = path.join(proj, 'footage', `${slugify(q)}-${key}.webm`), meta = out.replace(/\.webm$/, '.json');
  if (fs.existsSync(out) && fs.existsSync(meta)) return { file: out, credit: JSON.parse(fs.readFileSync(meta, 'utf8')) };
  if (!allowNetwork) return { why: 'not fetched yet, and the render is offline' };
  const list = await searchFootage(q, { licence, n: 10 });
  if (!list.length) return { why: `no ${licence === 'safe' ? 'CC0 / public-domain / CC BY' : 'free-licence'} clip on Wikimedia Commons matches (node scripts/footage.mjs search "${q}")` };
  const c = list[Math.min(list.length, Math.max(1, +spec.pick || 1)) - 1];
  const f = Math.min(from, Math.max(0, c.duration - 1)), d = Math.min(dur, c.duration - f);
  cutClip(c.src, out, f, d);
  const credit = { title: c.title, creator: c.creator, licence: c.licence, licence_version: c.licence_version, source: c.source, page: c.page, clip: [f, +(f + d).toFixed(2)] };
  fs.writeFileSync(meta, JSON.stringify(credit, null, 1));
  return { file: out, credit };
}

function isMain() { try { return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } }
if (process.argv[1] && isMain()) {
  const a = process.argv.slice(2), opt = k => { const i = a.indexOf('--' + k); return i >= 0 ? a[i + 1] : undefined; }, json = a.includes('--json');
  const pos = []; for (let i = 0; i < a.length; i++) { if (a[i].startsWith('--')) { if (['licence', 'from', 'dur', 'pick'].includes(a[i].slice(2))) i++; continue; } pos.push(a[i]); }
  const [cmd, q, projArg] = pos;
  try {
    if (cmd === 'search' && q) {
      const r = await searchFootage(q, { licence: opt('licence') || 'safe', n: 10 });
      if (json) console.log(JSON.stringify(r, null, 1));
      else if (!r.length) console.log(`No free-licence clip on Wikimedia Commons for "${q}". Try fewer or plainer words, or --licence sa.`);
      else r.forEach((c, i) => console.log(`\n ${i + 1}. ${c.title}  (${c.duration} s, ${c.w}x${c.h})\n    ${LIC_NAME[c.licence]}${c.licence_version ? ' ' + c.licence_version : ''} · ${c.creator || 'unknown author'} · matched ${c.matched}\n    ${c.page}`));
      console.log(r.length && !json ? `\n  use one: "footage": { "find": "${q}", "pick": N, "from": <second in the clip>, "dur": 3, "at": "word:…" }\n` : '');
    } else if (cmd === 'get' && q && projArg) {
      const r = await fetchFootage({ find: q, from: opt('from'), dur: opt('dur'), pick: opt('pick') }, { proj: path.resolve(projArg), licence: opt('licence') || 'safe' });
      console.log(r.file ? `saved ${path.relative(process.cwd(), r.file)}\n${creditText(r.credit) || 'no on-screen credit needed (' + (r.credit?.licence || 'own clip') + ')'}` : `not saved: ${r.why}`);
    } else console.log(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('*/')[0].replace('/*', '').trim());
  } catch (e) { console.error('footage: ' + String(e.message || e).split('\n')[0]); process.exit(1); }
}
