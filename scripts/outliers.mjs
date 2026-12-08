#!/usr/bin/env node
/* What is working in a niche right now: videos ranked by how far each one beat ITS OWN channel's median views,
   not by raw views (raw views mostly rank channel size). Then the hook formula each title uses.

     node outliers.mjs search "why do we yawn"            find the channels that make this kind of video, read each
                                                           one's recent Shorts, rank the outliers
     node outliers.mjs channels @kurzgesagt @AsapSCIENCE  read these channels' recent Shorts
     node outliers.mjs file collected.json                 your own list: [{"channel","title","views","url"}, ...]
       --long          read long videos (the channel's Videos tab) instead of Shorts
       --per 30        videos read per channel (default 30)      --channels 6   channels taken from a search (default 6)
       --min 2         show videos at 2x their channel's median or better (default 1.5)
       --out <file>    also write the table as markdown (e.g. <workspace>/outliers.md for the idea slate)
       --json

   Needs yt-dlp (doctor.mjs checks it). Reads public listings only: no sign-in, no cookies, no account, nothing is
   posted. A channel needs at least 4 videos read or its median means nothing, so it is skipped and named.
   The formula is a judgement about the words of the title, not a claim about why the video got its views.
   Idea adapted from youtube-agent-skill by Jake Schincariol (MIT). */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { classify } from './hooks.mjs';

const median = a => { const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length ? (s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2) : 0; };

export function rankOutliers(rows, { min = 1.5 } = {}) {
  const by = new Map();
  for (const r of rows) { const k = r.channel || '?'; if (!by.has(k)) by.set(k, []); by.get(k).push(r); }
  const out = [], thin = [];
  for (const [ch, vids] of by) {
    const views = vids.map(v => +v.views || 0).filter(v => v > 0);
    if (views.length < 4) { thin.push({ channel: ch, n: views.length }); continue; }
    const med = median(views);
    for (const v of vids) {
      const m = med ? (+v.views || 0) / med : 0;
      if (m >= min) out.push({ channel: ch, title: String(v.title || ''), views: +v.views || 0, median: Math.round(med), multiple: +m.toFixed(2), formula: classify(String(v.title || '').replace(/#[^s#]+/g, '').replace(/s*[|·-]s*$/, '').trim()).formula, url: v.url || '' });
    }
  }
  out.sort((a, b) => b.multiple - a.multiple);
  const formulas = {};
  for (const r of out) formulas[r.formula] = (formulas[r.formula] || 0) + 1;
  return { outliers: out, thin, formulas: Object.entries(formulas).sort((a, b) => b[1] - a[1]), channels: by.size, videos: rows.length };
}

function ytdlp(url, n) {
  const r = spawnSync('yt-dlp', ['--flat-playlist', '-J', '--playlist-end', String(n), '--no-warnings', '--ignore-config', url], { encoding: 'utf8', maxBuffer: 1 << 28, timeout: 180000 });
  if (r.error?.code === 'ENOENT') { console.error('yt-dlp is not installed: pip install -U yt-dlp (or winget install yt-dlp)'); process.exit(1); }
  if (r.status !== 0) { console.warn(`! could not read ${url}: ${(r.stderr || '').trim().split('\n').pop()}`); return null; }
  try { return JSON.parse(r.stdout); } catch { return null; }
}
const channelUrl = c => /^@[\w.-]+$/.test(c) ? `https://www.youtube.com/${c}` : /^https:\/\/(www\.|m\.)?youtube\.com\/(@[\w.-]+|channel\/[\w-]+|c\/[\w.-]+|user\/[\w.-]+)/.test(c) ? c.replace(/\/(shorts|videos|featured|streams)\/?$/, '') : null;
function readChannel(c, { per, long }) {
  const base = channelUrl(c); if (!base) { console.warn(`! not a YouTube channel (use @handle or a channel URL): ${c}`); return []; }
  const d = ytdlp(`${base}/${long ? 'videos' : 'shorts'}`, per); if (!d) return [];
  const name = d.channel || d.uploader || d.title || c;
  if (!(d.entries || []).length) console.warn(`! ${name}: no ${long ? 'long videos' : 'Shorts'} listed${long ? '' : ' (try --long)'}`);
  return (d.entries || []).filter(e => e && e.view_count != null).map(e => ({ channel: name, title: e.title, views: e.view_count, url: e.url || (e.id ? `https://www.youtube.com/watch?v=${e.id}` : '') }));
}

function toMarkdown(res, label) {
  const L = [`# What's working: ${label}`, '', `${res.videos} videos from ${res.channels} channels, ranked by views ÷ their own channel's median (read ${new Date().toISOString().slice(0, 10)}).`,
    'The formula is about the title\'s words, not why the video worked.', '', '| × own median | views | channel | title | formula |', '|---|---|---|---|---|'];
  for (const r of res.outliers.slice(0, 25)) L.push(`| ${r.multiple}× | ${r.views.toLocaleString('en')} | ${r.channel.replace(/\|/g, '/')} | [${r.title.replace(/[|[\]]/g, ' ')}](${r.url}) | ${r.formula} |`);
  if (res.formulas.length) L.push('', '**Formulas among the outliers:** ' + res.formulas.map(([f, n]) => `${f} (${n})`).join(', '));
  if (res.thin.length) L.push('', `Skipped (under 4 videos read): ${res.thin.map(t => t.channel).join(', ')}`);
  return L.join('\n') + '\n';
}

function isMain() { try { return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } }
if (process.argv[1] && isMain()) {
  const a = process.argv.slice(2), json = a.includes('--json'), long = a.includes('--long');
  const val = (k, d) => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : d; };
  const per = Math.max(4, parseInt(val('--per', 30), 10)), nCh = Math.max(1, parseInt(val('--channels', 6), 10)), min = parseFloat(val('--min', 1.5));
  const VALUED = ['--per', '--channels', '--min', '--out'];
  const args = a.slice(1).filter((x, i, arr) => !x.startsWith('--') && !VALUED.includes(arr[i - 1]));
  const cmd = a[0];
  let rows = [], label = '';
  if (cmd === 'file') { const d = JSON.parse(fs.readFileSync(path.resolve(args[0]), 'utf8')); rows = Array.isArray(d) ? d : d.videos || []; label = path.basename(args[0]); }
  else if (cmd === 'channels') { for (const c of args) { const v = readChannel(c, { per, long }); console.error(`  ${c}: ${v.length} videos`); rows.push(...v); } label = args.join(', '); }
  else if (cmd === 'search') {
    const q = args.join(' ').trim(); if (!q) { console.error('Give a topic: node outliers.mjs search "why do we yawn"'); process.exit(1); }
    const s = ytdlp(`ytsearch40:${q}`, 40) || { entries: [] };
    const count = new Map();
    for (const e of s.entries || []) if (e?.channel_url) count.set(e.channel_url, (count.get(e.channel_url) || 0) + 1);
    const chans = [...count.entries()].sort((x, y) => y[1] - x[1]).slice(0, nCh).map(([u]) => u);
    if (!chans.length) { console.error('The search found no channels.'); process.exit(1); }
    for (const c of chans) { const v = readChannel(c, { per, long }); console.error(`  ${v[0]?.channel || c}: ${v.length} videos`); rows.push(...v); }
    label = `"${q}"${long ? ' (long videos)' : ' (Shorts)'}`;
  } else { console.log(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('*/')[0].replace('/*', '').trim()); process.exit(cmd ? 1 : 0); }
  const res = rankOutliers(rows, { min });
  if (val('--out')) { fs.writeFileSync(path.resolve(val('--out')), toMarkdown(res, label)); console.error(`→ ${path.resolve(val('--out'))}`); }
  if (json) { console.log(JSON.stringify(res, null, 1)); process.exit(0); }
  console.log(`\n  ${res.videos} videos across ${res.channels} channels · outliers at ${min}× their channel's median or better\n`);
  for (const r of res.outliers.slice(0, 25)) console.log(`  ${r.multiple.toFixed(2).padStart(6)}×  ${r.views.toLocaleString('en').padStart(11)} vs ${r.median.toLocaleString('en').padStart(10)}  ${r.channel.slice(0, 20).padEnd(20)}  ${r.title.slice(0, 60)}\n           ${r.formula}`);
  if (!res.outliers.length) console.log('  nothing cleared the bar: read more per channel (--per) or lower --min');
  if (res.formulas.length) console.log('\n  formulas among the outliers: ' + res.formulas.map(([f, n]) => `${f} ${n}`).join(' · '));
  if (res.thin.length) console.log(`\n  skipped (under 4 videos read, a median of 1–3 isn't one): ${res.thin.map(t => `${t.channel} (${t.n})`).join(', ')}`);
  console.log('');
}
