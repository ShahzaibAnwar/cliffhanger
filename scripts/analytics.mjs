#!/usr/bin/env node
/* Learn from your own numbers. Lines each video's audience retention up with its scenes, then finds what works
   for YOUR audience across all videos, and writes learnings Claude reads before planning the next ones.

     node analytics.mjs import <download.zip|.csv|folder> [workspace]
                                                            YouTube Studio downloads as they come: each video is matched
                                                            to its project by title, then learnings.md is rebuilt. The
                                                            content table (Advanced mode → Export) works too: every
                                                            posted video goes into posts.json
     node analytics.mjs retention <project> <file.csv>     import a retention curve (YouTube Studio export, or any
                                                            CSV with a time/position column and a retention % column)
     node analytics.mjs add <project> --views 12000 --avg 23.5 --likes 800 --shares 140 --saves 90 --comments 35 --follows 60
                                                            numbers from Instagram / TikTok / YouTube insights (any subset)
     node analytics.mjs point <project> 3=78 10=55 30=41    retention read off a screenshot: seconds=percent pairs
     node analytics.mjs show <project>                      where viewers left, scene by scene
     node analytics.mjs post "<title>" --on youtube --days 14 --views 8 --impressions 120 --ctr 2.1 --avg 12 --length 56
                                   --viewed 38 --shares 0 --hours 2.2 [--workspace DIR]
                                                            any posted video, also one made elsewhere: the numbers from its
                                                            insights screen (any subset; avg and length in seconds, ctr and
                                                            viewed in %: "viewed" is the share that didn't swipe away)
     node analytics.mjs posts [workspace]                   where your posts get stuck: not shown, not picked, left early or
                                                            not shared, and the one thing to change first
     node analytics.mjs report [workspace]                  patterns across all videos → <workspace>/learnings.md (+ .json)

   Needs the video's timeline: render.mjs writes out/timeline.json on every render.
   No account connections: you export or read the numbers; nothing is sent anywhere. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadSettings } from './settings-lib.mjs';
import { classify, langOf } from './hooks.mjs';

const readJson = p => { try { return JSON.parse(fs.readFileSync(p, 'utf8').replace(/^﻿/, '')); } catch { return null; } };
const A = proj => path.join(proj, 'analytics.json');
const load = proj => readJson(A(proj)) || { retention: [], metrics: {} };
const save = (proj, d) => { d.updated = new Date().toISOString(); fs.writeFileSync(A(proj), JSON.stringify(d, null, 1)); };
const timeline = proj => readJson(path.join(proj, 'out', 'timeline.json')) || readJson(path.join(proj, 'build', 'timeline.json'));

// CSV: find a position column (seconds, mm:ss or % of the video) and a retention column (%)
export function parseRetention(text, total) {
  const rows = text.trim().split(/\r?\n/).map(l => l.split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/).map(c => c.replace(/^"|"$/g, '').trim()));
  const head = rows.shift().map(h => h.toLowerCase());
  let ti = head.findIndex(h => /position|time|second|moment|elapsed/.test(h)); if (ti < 0) ti = 0;
  let ri = head.findIndex((h, i) => i !== ti && /retention|audience|watching|viewers|%/.test(h)); if (ri < 0) ri = ti === 0 ? 1 : 0;
  const isPct = /%|percent/.test(head[ti]) && !/sec/.test(head[ti]);
  const toS = v => { if (/:/.test(v)) { const p = v.split(':').map(Number); return p.reduce((a, b) => a * 60 + b, 0); } const n = parseFloat(v); return isPct ? n / 100 * total : n; };
  const pts = rows.map(r => ({ t: toS(r[ti]), r: parseFloat(String(r[ri]).replace('%', '')) })).filter(p => isFinite(p.t) && isFinite(p.r));
  const scale = Math.max(...pts.map(p => p.r)) <= 1.5 ? 100 : 1;               // 0..1 fractions → %
  return pts.map(p => ({ t: +p.t.toFixed(2), r: +(p.r * scale).toFixed(1) })).sort((a, b) => a.t - b.t);
}
const at = (curve, t) => {                     // retention % at time t (linear between points)
  if (!curve.length) return null;
  if (t <= curve[0].t) return curve[0].r;
  for (let i = 1; i < curve.length; i++) if (t <= curve[i].t) { const a = curve[i - 1], b = curve[i]; return a.r + (b.r - a.r) * (t - a.t) / Math.max(1e-6, b.t - a.t); }
  return curve[curve.length - 1].r;
};

// per scene: % of viewers lost while it was on screen, per second (so long and short scenes compare fairly)
export function perScene(proj) {
  const tl = timeline(proj), d = load(proj);
  if (!tl || !d.retention.length) return null;
  const rows = tl.scenes.map(s => {
    const r0 = at(d.retention, s.start), r1 = at(d.retention, s.end);
    return { ...s, r0, r1, lost: +(r0 - r1).toFixed(1), lost_per_s: +((r0 - r1) / Math.max(0.5, s.end - s.start)).toFixed(2) };
  });
  return { total: tl.total, hook3: at(d.retention, 3), end: at(d.retention, tl.total - 0.5), rows, ...leaks(d.retention, tl) };
}

// three different problems, three different fixes: the hook leak (the opening), cliffs (single moments people left
// at) and the slide (the steady bleed through the middle). Cliff = the steepest drops between curve points, each
// named by the scene on screen and the line being said, so the report can be acted on without scrubbing the video.
export function leaks(curve, tl) {
  if (!curve?.length || !tl) return {};
  const [fw, fh] = String(tl.format || '').split('x').map(Number), wide = fw > fh;
  const hookT = wide ? 30 : 3, start = at(curve, 0) ?? 100;
  const hook_leak = +(start - at(curve, Math.min(hookT, tl.total))).toFixed(1);
  const sceneAt = t => (tl.scenes || []).filter(x => !x.beat && x.start <= t + 0.01).pop() || (tl.scenes || [])[0] || {};
  const pts = curve.filter(q => q.t > 0.5 && q.t < tl.total - 0.5);
  const drops = [];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], lost = a.r - b.r, span = Math.max(0.5, b.t - a.t);
    if (lost > 0) drops.push({ from: a.t, to: b.t, lost: +lost.toFixed(1), rate: lost / span });
  }
  const after = drops.filter(x => x.from >= hookT), rates = after.map(x => x.rate).sort((x, y) => x - y);
  const typical = rates.length ? rates[rates.length >> 1] : 0;
  const cliffs = after.filter(x => x.lost >= 0.8 && x.rate >= Math.max(0.05, typical * 2.5)).sort((x, y) => y.rate - x.rate).slice(0, 4)
    .map(x => { const sc = sceneAt((x.from + x.to) / 2); return { ...x, rate: +x.rate.toFixed(2), scene: sc.id, said: sc.vo || sc.headline || '' }; });
  const midLost = at(curve, Math.min(hookT, tl.total)) - at(curve, tl.total - 0.5), midDur = Math.max(1, tl.total - 0.5 - hookT);
  return { hook_t: hookT, hook_leak, cliffs, slide_per_s: +(midLost / midDur).toFixed(2) };
}

function show(proj) {
  const p = perScene(proj), d = load(proj);
  if (!p) { console.log('Need both out/timeline.json (render once) and retention data (analytics.mjs retention/point).'); return; }
  console.log(`${path.basename(proj)}: still watching at 3 s ${p.hook3?.toFixed(0)}% · at the end ${p.end?.toFixed(0)}%${d.metrics.avg ? ` · average watch ${d.metrics.avg}s of ${p.total.toFixed(0)}s` : ''}`);
  const worst = [...p.rows].sort((a, b) => b.lost_per_s - a.lost_per_s).slice(0, 3).map(r => r.id);
  for (const r of p.rows) console.log(`  ${worst.includes(r.id) ? '✘' : ' '} ${r.start.toFixed(1).padStart(5)}s ${r.id.padEnd(12)} ${String(r.r0?.toFixed(0)).padStart(3)}% → ${String(r.r1?.toFixed(0)).padStart(3)}%  (-${r.lost_per_s}/s)  ${r.visual || ''} ${r.headline ? '· ' + r.headline : ''}`);
  console.log(`biggest drops: ${worst.join(', ')} → look at what those scenes show and say`);
  if (p.hook_leak == null) return;
  const wide = p.hook_t > 3, verdict = wide ? (p.hook_leak < 25 ? 'healthy' : p.hook_leak < 40 ? 'leaking' : 'severe') : (p.hook_leak < 30 ? 'healthy' : p.hook_leak < 45 ? 'leaking' : 'severe');
  console.log(`\nHOOK LEAK  ${p.hook_leak}% lost in the first ${p.hook_t} s  [${verdict}]${verdict === 'healthy' ? '' : ': fix the first line and the first frame before anything else'}`);
  console.log('CLIFFS     single moments people left at' + (p.cliffs.length ? '' : ': none, the loss after the hook is all slide'));
  for (const c of p.cliffs) console.log(`  -${c.lost}% at ${c.from.toFixed(0)}–${c.to.toFixed(0)} s  ${c.scene || ''}${c.said ? `  "${String(c.said).slice(0, 90)}"` : ''}`);
  console.log(`SLIDE      ${p.slide_per_s}% per second through the middle (a steady slide is pacing: cut, don't rewrite)`);
  const fix = verdict !== 'healthy' ? 'the hook (first line + first frame)' : p.cliffs[0] ? `the cliff at ${p.cliffs[0].from.toFixed(0)} s (${p.cliffs[0].scene}): a topic jump with no signpost, a long setup, or a held visual` : 'the packaging (title + cover): the video holds people, so more need to start it (package.mjs)';
  console.log(`\nONE FIX    ${fix}`);

}

// ---------- YouTube Studio downloads, as they come ----------
// Studio's export is a .zip of CSVs (or one CSV). Columns differ a little by report and language setting, so they're
// found by meaning: a title column (one file can hold several videos), a position column (% of the video, seconds or
// mm:ss) and a retention column (absolute retention preferred over relative). Totals rows are skipped.
const cells = l => l.split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/).map(c => c.replace(/^"|"$/g, '').trim());
export function parseStudio(text) {
  const rows = String(text).replace(/^\uFEFF/, '').trim().split(/\r?\n/).map(cells).filter(r => r.some(Boolean));
  if (rows.length < 3) return [];
  const head = rows.shift().map(h => h.toLowerCase());
  const titleI = head.findIndex(h => /video title|^title$|^content$|^video$/.test(h));
  const posI = head.findIndex(h => /position|^time|second|moment|elapsed/.test(h));
  const cand = head.map((h, i) => i).filter(i => i !== posI && i !== titleI && /retention|audience|watching|viewers/.test(head[i]));
  const retI = cand.find(i => /absolute/.test(head[i])) ?? cand.find(i => !/relative/.test(head[i])) ?? cand[0];
  if (posI < 0 || retI == null) return [];
  const pct = /%|percent/.test(head[posI]) && !/sec/.test(head[posI]);
  const byTitle = new Map();
  for (const r of rows) {
    const title = titleI >= 0 ? r[titleI] || '' : '';
    if (/^total/i.test(title) || /^total/i.test(r[0] || '')) continue;
    const pv = r[posI], rv = parseFloat(String(r[retI]).replace('%', ''));
    const pos = /:/.test(pv) ? pv.split(':').map(Number).reduce((a, b) => a * 60 + b, 0) : parseFloat(pv);
    if (!isFinite(pos) || !isFinite(rv)) continue;
    if (!byTitle.has(title)) byTitle.set(title, []);
    byTitle.get(title).push({ pos, r: rv });
  }
  return [...byTitle].map(([title, pts]) => {
    const scale = Math.max(...pts.map(p => p.r)) <= 1.5 ? 100 : 1;                // 0..1 fractions → %
    const ppos = pct && Math.max(...pts.map(p => p.pos)) <= 1.5 ? 100 : 1;          // positions given as 0..1
    return { title: title || null, pct, points: pts.map(p => ({ pos: p.pos * (pct ? ppos : 1), r: +(p.r * scale).toFixed(1) })).sort((a, b) => a.pos - b.pos) };
  }).filter(x => x.points.length >= 3);
}
const normT = s => String(s || '').toLowerCase().normalize('NFKC').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const wordsT = s => new Set(normT(s).split(' ').filter(w => w.length > 1));
// the projects in a workspace and the titles they went out under (reel title, YouTube title, folder name)
function projectTitles(ws) {
  const out = [];
  for (const d of fs.readdirSync(ws, { withFileTypes: true })) {
    if (!d.isDirectory()) continue;
    const proj = path.join(ws, d.name), reel = readJson(path.join(proj, 'reel.json'));
    if (!reel || !timeline(proj)) continue;
    const titles = [reel.title, reel.youtube_title, reel.youtube?.title, ...[].concat(reel.titles || []), d.name.replace(/[-_]+/g, ' ')].filter(Boolean).map(String);
    try { const yt = fs.readFileSync(path.join(proj, 'out', 'youtube.txt'), 'utf8').split(/\r?\n/).find(Boolean); if (yt) titles.push(yt.replace(/^title:\s*/i, '')); } catch { /* none */ }
    out.push({ proj, name: d.name, titles });
  }
  return out;
}
export function matchProject(title, projects) {
  const a = wordsT(title); if (!a.size) return null;
  let best = null;
  for (const p of projects) for (const t of p.titles) {
    const b = wordsT(t); if (!b.size) continue;
    const inter = [...a].filter(w => b.has(w)).length, score = inter / Math.min(a.size, b.size) * (inter / Math.max(a.size, b.size)) ** 0.25;
    if (!best || score > best.score) best = { ...p, score, via: t };
  }
  return best && best.score >= 0.55 ? best : null;
}
// Windows' own tar (bsdtar) opens zips; Git Bash's GNU tar can't, so it is asked for by path. Elsewhere: tar, then unzip.
function unzipTo(f, dir) {
  const sys = process.platform === 'win32' ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe') : null;
  const tries = [...(sys && fs.existsSync(sys) ? [[sys, ['-xf', f, '-C', dir]]] : []), ['tar', ['-xf', f, '-C', dir]], ['unzip', ['-o', '-q', f, '-d', dir]]];
  let last = null;
  for (const [cmd, args] of tries) { last = spawnSync(cmd, args, { encoding: 'utf8' }); if (last.status === 0 && fs.readdirSync(dir).length) return last; }
  return last || { status: 1, stderr: 'no unzip tool' };
}
function csvFiles(input) {
  const st = fs.statSync(input), files = [];
  const take = f => {
    if (/\.csv$/i.test(f)) files.push(f);
    else if (/\.zip$/i.test(f)) {                     // a fresh folder per download
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-'));
      const r = unzipTo(f, dir);
      if (r.status !== 0) console.warn(`! could not open ${path.basename(f)}: ${(r.stderr || '').trim().split('\n').pop()}`);
      else for (const g of fs.readdirSync(dir, { recursive: true })) if (/\.csv$/i.test(g)) files.push(path.join(dir, g));
    }
  };
  if (st.isDirectory()) for (const f of fs.readdirSync(input)) take(path.join(input, f)); else take(input);
  return files;
}
function importStudio(input, ws, only) {
  const projects = only ? [] : projectTitles(ws);
  let n = 0, table = 0;
  for (const f of csvFiles(input)) {
    const text = fs.readFileSync(f, 'utf8'), day = path.basename(input).match(/_(\d{4}-\d\d-\d\d)/), rows = only ? [] : parseTable(text, day ? new Date(day[1]) : new Date()).filter(r => !/^total$/i.test(r.id || ''));
    if (rows.length) { savePosts(ws, rows); table += rows.length; continue; }
    const vids = parseStudio(text);
    if (!vids.length) continue;                       // a totals or summary sheet, not a retention curve
    for (const v of vids) {
      const m = only ? { proj: only, name: path.basename(only), score: 1 } : matchProject(v.title || path.basename(f, '.csv').replace(/^(chart|table) data\s*/i, ''), projects);
      const label = v.title || path.basename(f);
      if (!m) { console.log(`  ? "${label}": no project matches that title → node analytics.mjs retention <project> "${f}"`); continue; }
      const tl = timeline(m.proj), total = tl.total;
      const curve = v.points.map(p => ({ t: +(v.pct ? p.pos / 100 * total : p.pos).toFixed(2), r: p.r }));
      const d = load(m.proj); d.retention = curve; d.source = 'youtube-studio'; save(m.proj, d); n++;
      const p = perScene(m.proj);
      console.log(`  ✔ "${label}" → ${m.name}: ${curve.length} points · still watching at ${p.hook_t} s ${(100 - p.hook_leak).toFixed(0)}% of the start · at the end ${p.end?.toFixed(0)}%${p.cliffs[0] ? ` · biggest cliff ${p.cliffs[0].from.toFixed(0)} s (${p.cliffs[0].scene})` : ''}`);
    }
  }
  if (table) { console.log(`${table} posted video(s) saved in ${postsFile(ws)}\n`); posts(ws); }
  if (!n && !table) { console.log('No retention curve found. In YouTube Studio: Analytics → Advanced mode → Audience retention → Export (CSV), or a video\'s Analytics → Engagement.'); return 0; }
  return n;
}

// ---------- patterns across every video in a workspace ----------
function report(ws) {
  const vids = [];
  for (const dname of fs.readdirSync(ws, { withFileTypes: true })) {
    if (!dname.isDirectory()) continue;
    const proj = path.join(ws, dname.name), d = readJson(A(proj)), tl = timeline(proj);
    if (!d || !tl) continue;
    const p = perScene(proj);
    vids.push({ name: dname.name, tl, d, p });
  }
  if (!vids.length) { console.log('No videos with analytics yet. Import some with: node analytics.mjs retention|add|point <project> ...'); return; }
  const mean = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : null, fmt = x => x == null ? '–' : x.toFixed(1);
  const group = (keyFn, valFn) => { const g = {}; for (const v of vids) { const k = keyFn(v), val = valFn(v); if (k == null || val == null) continue; (g[k] ||= []).push(val); } return Object.entries(g).map(([k, a]) => ({ k, n: a.length, avg: mean(a) })).sort((a, b) => b.avg - a.avg); };
  // hook formula (hooks.mjs) for English hooks; a rough shape for other languages
  const hookKind = v => { const l = String(v.tl.hook || ''); if (langOf(l)) { const f = classify(l); if (f.hits) return f.formula; }
    return /[?؟？]\s*$/.test(l) ? 'question' : /\d/.test(l) ? 'number/stat' : /\b(you|your|aap|tum)\b/i.test(l) ? 'talks to "you"' : 'statement'; };
  const lenBand = v => v.tl.total < 40 ? 'under 40 s' : v.tl.total <= 60 ? '40–60 s' : v.tl.total <= 90 ? '60–90 s' : 'over 90 s';
  const hook = vids.map(v => v.p?.hook3).filter(x => x != null), endR = vids.map(v => v.p?.end).filter(x => x != null);
  const shareRate = v => v.d.metrics.views && v.d.metrics.shares != null ? v.d.metrics.shares / v.d.metrics.views * 1000 : null;
  const sceneTypes = {};
  for (const v of vids) for (const r of v.p?.rows || []) if (!r.beat) (sceneTypes[r.kind || r.visual || 'other'] ||= []).push(r.lost_per_s);
  const types = Object.entries(sceneTypes).map(([k, a]) => ({ k, n: a.length, avg: mean(a) })).filter(x => x.n >= 2).sort((a, b) => a.avg - b.avg);
  const L = {
    videos: vids.length, hook3_avg: mean(hook), end_avg: mean(endR),
    by_hook: group(hookKind, v => v.p?.hook3), by_look: group(v => v.tl.look || 'case-file', v => v.p?.end), by_length: group(lenBand, v => v.p?.end),
    by_captions: group(v => v.tl.captions || 'none', v => v.p?.end), shares_per_1k: group(v => v.tl.look || 'case-file', shareRate),
    scene_types_best: types.slice(0, 4), scene_types_worst: types.slice(-4).reverse(),
  };
  const lines = [`# What works for this audience (${vids.length} video${vids.length > 1 ? 's' : ''})`, '',
    `Updated ${new Date().toISOString().slice(0, 10)} by analytics.mjs. Read this before planning new ideas and scripts.`,
    vids.length < 5 ? `\n> Only ${vids.length} video(s): treat these as hints, not rules. Patterns get reliable from about 10 videos.` : '', '',
    `- Still watching at 3 s: **${fmt(L.hook3_avg)}%** on average · at the end: **${fmt(L.end_avg)}%**`, ''];
  const tbl = (title, rows, unit, noun = 'video') => { if (!rows.length) return; lines.push(`## ${title}`, '', ...rows.map(r => `- ${r.k}: ${fmt(r.avg)}${unit} (${r.n} ${noun}${r.n > 1 ? 's' : ''})`), ''); };
  tbl('Hook type → still watching at 3 s', L.by_hook, '%'); tbl('Look → still watching at the end', L.by_look, '%');
  tbl('Length → still watching at the end', L.by_length, '%'); tbl('Captions → still watching at the end', L.by_captions, '%');
  tbl('Shares per 1,000 views, by look', L.shares_per_1k, '');
  tbl('Scene types that hold viewers (lowest loss per second)', L.scene_types_best, '%/s', 'scene'); tbl('Scene types that lose viewers', L.scene_types_worst, '%/s', 'scene');
  const best = L.by_hook[0], worstType = L.scene_types_worst[0];
  lines.push('## Do more / do less', '');
  if (best && L.by_hook.length > 1) lines.push(`- Do more **${best.k}** hooks (best 3-second hold so far).`);
  if (L.by_look[0] && L.by_look.length > 1) lines.push(`- The **${L.by_look[0].k}** look keeps the most viewers to the end.`);
  if (worstType) lines.push(`- **${worstType.k}** scenes lose the most viewers per second: shorten them or add a beat.`);
  if (L.by_length[0] && L.by_length.length > 1) lines.push(`- **${L.by_length[0].k}** videos finish best.`);
  fs.writeFileSync(path.join(ws, 'learnings.md'), lines.filter(x => x !== undefined).join('\n') + '\n');
  fs.writeFileSync(path.join(ws, 'learnings.json'), JSON.stringify(L, null, 1));
  console.log(lines.join('\n')); console.log(`\n→ ${path.join(ws, 'learnings.md')}`);
}

// Where does a post get stuck? Four gates, in order; the first one it fails is the one to fix (the later numbers mean little
// before that). The limits are rules of thumb for small accounts, not platform figures.
export const GATES = {
  shown: { what: 'hardly shown to anyone', fix: 'The platform is not testing it. Choose a topic people already search for or watch (outliers.mjs), put its plain words in the title and the first line, post in one language and one niche for a few weeks, and check that the post is public and not limited.' },
  picked: { what: 'shown, but not picked', fix: 'The title, cover or first frame does not stop people. Redo those first (package.mjs); the video itself is not the problem yet.' },
  held: { what: 'picked, but left early', fix: 'Cut the opening to the strongest fact or picture, and remove what comes before it. Import the retention curve to see the second they leave.' },
  shared: { what: 'watched, but not passed on', fix: 'Give a reason to send it: a habit everyone has, a myth a relative believes, a surprising number. End on a question people answer.' },
  fine: { what: 'no weak spot in these numbers', fix: 'Make more like this one.' },
};
export function stuckAt(p) {
  const n = k => (isFinite(+p[k]) && p[k] !== '' && p[k] != null ? +p[k] : null), seen = n('impressions') ?? n('reach') ?? n('views'), views = n('views'), age = n('days') ?? 7;
  if (seen == null) return null; if (seen < (age < 2 ? 100 : 300)) return 'shown';
  if ((n('viewed') != null && n('viewed') < 60) || (n('ctr') != null && n('ctr') < 2.5)) return 'picked';
  const part = n('avg') != null && n('length') ? n('avg') / n('length') * 100 : n('watched'), want = (n('length') ?? 45) > 180 ? 35 : 65; if (part != null && part < want) return 'held';
  if (n('shares') != null && views >= 300 && n('shares') / views < 0.005) return 'shared'; return 'fine';
}
const postsFile = ws => path.join(ws, 'posts.json');
// a "view" can be a home-page autoplay nobody chose. Two ways to estimate the people who really watched: clicks on the
// thumbnail, and watch time divided by the average (YouTube's average leaves the very short plays out)
export function realViewers(p) {
  const v = +p.views || 0, a = [p.impressions && p.ctr != null ? p.impressions * p.ctr / 100 : null, p.hours && p.avg ? p.hours * 3600 / p.avg : null].filter(x => x != null && isFinite(x)).map(x => Math.round(Math.min(x, v)));
  if (v < 30 || !a.length) return null; const lo = Math.min(...a), hi = Math.max(...a); return hi < v * 0.7 ? { lo, hi } : null;
}
// Studio's content table (Analytics → Advanced mode → Export): one row per video
export function parseTable(text, asOf = new Date()) {
  const rows = String(text).replace(/^\uFEFF/, '').trim().split(/\r?\n/).map(cells), head = (rows.shift() || []).map(h => h.toLowerCase()), at = re => head.findIndex(h => re.test(h));
  const I = { id: at(/^content$/), title: at(/video title/), date: at(/publish time/), length: at(/^duration/), impressions: at(/impressions$/), ctr: at(/click-through/), views: at(/^views$/), avg: at(/average view duration/), hours: at(/watch time/) };
  if (I.title < 0 || I.views < 0 || I.impressions < 0) return [];
  const num = x => (x === '' || x == null || !isFinite(+x) ? undefined : +x), sec = x => (/:/.test(x || '') ? x.split(':').reduce((a, b) => a * 60 + +b, 0) : num(x));
  return rows.filter(r => r[I.title]).map(r => { const d = I.date >= 0 ? Date.parse(r[I.date]) : NaN, g = k => (I[k] >= 0 ? r[I[k]] : undefined);
    return { title: r[I.title].split(' | ')[0].trim(), on: 'youtube', id: g('id'), views: num(g('views')) ?? 0, impressions: num(g('impressions')) ?? 0, ctr: num(g('ctr')), avg: sec(g('avg')), length: sec(g('length')), hours: num(g('hours')), ...(isFinite(d) ? { days: Math.max(0, Math.round((asOf - d) / 864e5)) } : {}) }; });
}
function savePosts(ws, add) {
  const list = readJson(postsFile(ws)) || [], noted = new Date().toISOString().slice(0, 10);
  for (const e of add) { const clean = Object.fromEntries(Object.entries(e).filter(([, v]) => v !== undefined));
    let k = e.id ? list.findIndex(p => p.id === e.id) : -1; if (k < 0) k = list.findIndex(p => p.title === e.title && (p.on || '') === (e.on || '') && (!p.id || !e.id));
    const x = { ...(k >= 0 ? list[k] : {}), ...clean, noted }; if (k >= 0) list[k] = x; else list.push(x); }
  fs.writeFileSync(postsFile(ws), JSON.stringify(list, null, 1)); return list;
}
function posts(ws) {
  const list = readJson(postsFile(ws)) || []; if (!list.length) { console.log(`no posts yet in ${postsFile(ws)} (analytics.mjs post "<title>" --views …)`); return; }
  const c = {}, quiet = []; for (const p of [...list].sort((a, b) => (b.views || 0) - (a.views || 0))) { const g = stuckAt(p), real = realViewers(p); p.g = g; if (g) c[g] = (c[g] || 0) + 1;
    if (g === 'shown' && list.length > 8) { quiet.push(p); continue; }
    console.log(`- ${p.title} (${p.on || '?'}): ${p.views ?? '?'} views · ${g ? GATES[g].what : 'not enough numbers'}${real ? ` · about ${real.lo === real.hi ? real.lo : `${real.lo}–${real.hi}`} people chose to watch, the rest is probably autoplay` : ''}`); }
  if (quiet.length) console.log(`- ${quiet.length} more were ${GATES.shown.what}: ${quiet.slice(0, 6).map(p => p.title.slice(0, 40)).join(' · ')}${quiet.length > 6 ? ' · …' : ''}`);
  const all = list.reduce((a, p) => a + (+p.views || 0), 0), best = [...list].sort((a, b) => (b.views || 0) - (a.views || 0))[0];
  if (list.length >= 5 && all >= 50 && best.views > all / 2) console.log(`\nOne video has ${Math.round(best.views / all * 100)}% of all views: "${best.title}". Make the next one in that format before anything else, to see if it was luck.`);
  const seen = {}; for (const p of list) (seen[p.title] ||= new Set()).add(p.id || ''); const twice = Object.entries(seen).filter(([, v]) => v.size > 1).map(([k]) => k); if (twice.length) console.log(`Posted twice: ${twice.join(' · ')}`);
  const top = Object.entries(c).filter(([k]) => k !== 'fine').sort((a, b) => b[1] - a[1] || Object.keys(GATES).indexOf(a[0]) - Object.keys(GATES).indexOf(b[0]))[0];
  if (top) console.log(`\nMost often: ${GATES[top[0]].what} (${top[1]} of ${list.length}).\nChange first: ${GATES[top[0]].fix}`); if (list.length < 5) console.log(`Only ${list.length} post(s): a hint, not a rule.`);
}

function isMainModule(url) { try { return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(url)); } catch { return false; } }
if (process.argv[1] && isMainModule(import.meta.url)) {
  const [cmd, projArg, ...rest] = process.argv.slice(2);
  const proj = projArg ? path.resolve(projArg) : null;
  if (cmd === 'import') {
    const ws = path.resolve(rest[0] && !rest[0].startsWith('--') ? rest[0] : loadSettings().output?.projects_dir || '.');
    const n = importStudio(path.resolve(projArg), ws, null);
    if (n) { console.log(''); report(ws); }
  } else if (cmd === 'retention') {
    const tl = timeline(proj); if (!tl) { console.error('Render the video first (out/timeline.json is missing).'); process.exit(1); }
    const curve = parseRetention(fs.readFileSync(path.resolve(rest[0]), 'utf8'), tl.total);
    const d = load(proj); d.retention = curve; save(proj, d); console.log(`${curve.length} retention points imported.`); show(proj);
  } else if (cmd === 'point') {
    const d = load(proj);
    for (const kv of rest) { const [t, r] = kv.split('=').map(parseFloat); if (isFinite(t) && isFinite(r)) d.retention.push({ t, r }); }
    d.retention.sort((a, b) => a.t - b.t); if (!d.retention.some(p => p.t === 0)) d.retention.unshift({ t: 0, r: 100 });
    save(proj, d); show(proj);
  } else if (cmd === 'add') {
    const d = load(proj);
    for (let i = 0; i < rest.length; i += 2) if (rest[i].startsWith('--')) d.metrics[rest[i].slice(2)] = isNaN(+rest[i + 1]) ? rest[i + 1] : +rest[i + 1];
    save(proj, d); console.log('metrics: ' + JSON.stringify(d.metrics));
  } else if (cmd === 'post') {
    const o = {}; for (let i = 0; i < rest.length; i += 2) if (rest[i].startsWith('--')) o[rest[i].slice(2)] = isNaN(+rest[i + 1]) ? rest[i + 1] : +rest[i + 1];
    const ws = path.resolve(o.workspace || loadSettings().output?.projects_dir || '.'); delete o.workspace;
    if (!projArg) { console.error('usage: analytics.mjs post "<title>" --on youtube --views 8 …'); process.exit(1); }
    const e = savePosts(ws, [{ title: projArg, ...o }]).find(p => p.title === projArg && (p.on || '') === (o.on || '')); const g = stuckAt(e); console.log(g ? `${GATES[g].what}. ${GATES[g].fix}` : 'saved; add --impressions or --views to see where it gets stuck');
  } else if (cmd === 'posts') posts(path.resolve(projArg || loadSettings().output?.projects_dir || '.'));
  else if (cmd === 'show') show(proj);
  else if (cmd === 'report') report(path.resolve(projArg || loadSettings().output?.projects_dir || '.'));
  else console.log(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('*/')[0].replace('/*', '').trim());
}
