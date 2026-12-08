#!/usr/bin/env node
/* What is working in a niche right now: videos ranked by how far each one beat ITS OWN channel's median views,
   not by raw views (raw views mostly rank channel size). Then the hook formula each title uses.

     node outliers.mjs search "why do we yawn"            find the channels that make this kind of video, read each
                                                           one's recent Shorts, rank the outliers
     node outliers.mjs channels @kurzgesagt @AsapSCIENCE  read these channels' recent Shorts
     node outliers.mjs self @YourChannel                   your own channel: every video against your median, best and
                                                           worst, and which formulas do best for you
     node outliers.mjs file collected.json                 your own list: [{"channel","title","views","url"}, ...]
       --long            read long videos (the Videos tab) instead of Shorts; a channel with no tab of the kind asked
                         for falls back to the other one, and says so
       --per 30          videos read per channel (default 30; self: 60)   --channels 6   channels taken from a search
       --min 2           show videos at 2x their channel's median or better (default 1.5)
       --min-median 1000 hide outliers from channels whose median is under this many views (default 1000: a channel
                         at 40 views makes any 2,000-view video a "50x"); 0 shows everything
       --exclude "BBC,UCLA Health"   leave out channels whose name or handle contains any of these (repeatable)
       --on-topic        search: drop channels whose titles rarely share a word with the query (default: mark them ?)
       --out <file>      also write the table as markdown (e.g. <workspace>/outliers.md for the idea slate)
       --json

   Needs yt-dlp (doctor.mjs checks it). Reads public listings only: no sign-in, no cookies, no account, nothing is
   posted. A channel needs at least 4 videos read or its median means nothing, so it is skipped and named with what
   was read. The formula is a judgement about the words of the title, not a claim about why the video got its views.
   Idea adapted from youtube-agent-skill by Jake Schincariol (MIT). */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { classify } from './hooks.mjs';

const median = a => { const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length ? (s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2) : 0; };
const cleanTitle = t => String(t || '').replace(/#[^\s#]+/g, '').replace(/\s*[|·-]\s*$/, '').trim();   // hashtags hide a "?" ending
const formulaOf = t => classify(cleanTitle(t)).formula;
const STOP = new Set('the a an of for to in on and or is are was were with your you my i this that it how what why when where who do does did can be at by from about facts fact video shorts short explained science'.split(' '));
const stem = w => w.replace(/'s$/, '').replace(/ies$/, 'y').replace(/(es|s)$/, '');
const topicWords = q => (String(q).toLowerCase().match(/[\p{L}\p{N}']+/gu) || []).filter(w => w.length > 2 && !STOP.has(w)).map(stem);

export function rankOutliers(rows, { min = 1.5, minMedian = 0, offNiche = new Set() } = {}) {
  const by = new Map();
  for (const r of rows) { const k = r.channel || '?'; if (!by.has(k)) by.set(k, []); by.get(k).push(r); }
  const out = [], thin = [], small = [];
  for (const [ch, vids] of by) {
    const views = vids.map(v => +v.views || 0).filter(v => v > 0);
    if (views.length < 4) { thin.push({ channel: ch, n: views.length }); continue; }
    const med = median(views);
    for (const v of vids) {
      const m = med ? (+v.views || 0) / med : 0;
      if (m < min) continue;
      const row = { channel: ch, title: String(v.title || ''), views: +v.views || 0, median: Math.round(med), multiple: +m.toFixed(2), formula: formulaOf(v.title), url: v.url || '', ...(offNiche.has(ch) ? { off_niche: true } : {}) };
      (med < minMedian ? small : out).push(row);
    }
  }
  out.sort((a, b) => b.multiple - a.multiple);
  const formulas = {};
  for (const r of out) formulas[r.formula] = (formulas[r.formula] || 0) + 1;
  return { outliers: out, thin, small: small.length, small_channels: [...new Set(small.map(r => r.channel))], formulas: Object.entries(formulas).sort((a, b) => b[1] - a[1]), channels: by.size, videos: rows.length };
}

// one channel against itself: every video as a multiple of its median, and the average multiple per formula
export function selfReport(rows) {
  const views = rows.map(v => +v.views || 0), med = median(views.filter(v => v > 0)) || 0;
  const all = rows.map(v => ({ title: String(v.title || ''), views: +v.views || 0, multiple: med ? +((+v.views || 0) / med).toFixed(2) : 0, formula: formulaOf(v.title), url: v.url || '' }))
    .sort((a, b) => b.multiple - a.multiple);
  const g = {};
  for (const r of all) (g[r.formula] ||= []).push(r.multiple);
  const byFormula = Object.entries(g).map(([f, a]) => ({ formula: f, n: a.length, avg: +(a.reduce((x, y) => x + y, 0) / a.length).toFixed(2) })).sort((a, b) => b.avg - a.avg);
  const k = Math.min(5, Math.ceil(all.length / 2));             // best and worst never share a video
  return { videos: all.length, median: med, best: all.slice(0, k), worst: all.slice(k).slice(-5).reverse(), by_formula: byFormula, all };
}

function ytdlp(url, n) {
  const r = spawnSync('yt-dlp', ['--flat-playlist', '-J', '--playlist-end', String(n), '--no-warnings', '--ignore-config', url], { encoding: 'utf8', maxBuffer: 1 << 28, timeout: 180000 });
  if (r.error?.code === 'ENOENT') { console.error('yt-dlp is not installed: pip install -U yt-dlp (or winget install yt-dlp)'); process.exit(1); }
  if (r.status !== 0) {
    const err = (r.stderr || '').trim().split('\n').pop() || `exit ${r.status}`;
    return { error: /404|not found|does not exist/i.test(err) ? 'not found' : /does not have a (shorts|videos)|no (shorts|videos)|tab/i.test(err) ? 'no tab' : err };
  }
  try { return JSON.parse(r.stdout); } catch { return { error: 'unreadable listing' }; }
}
const normHandle = c => String(c || '').trim().replace(/^＠/, '@').replace(/^(?:https?:\/\/)?(?:www\.|m\.)?youtube\.com\//i, 'https://www.youtube.com/');
const channelUrl = c => { c = normHandle(c);
  if (/^@[\w.-]+$/.test(c)) return `https://www.youtube.com/${c}`;
  if (/^https:\/\/www\.youtube\.com\/(@[\w.-]+|channel\/[\w-]+|c\/[\w.-]+|user\/[\w.-]+)/.test(c)) return c.replace(/\/(shorts|videos|featured|streams)\/?$/, '');
  return null; };

// read one channel's tab; if it has no tab of that kind (or no view counts), try the other tab and say so
export function readChannel(c, { per, long, fallback = true, quiet = false }) {
  const say = m => { if (!quiet) console.error(m); };
  const base = channelUrl(c); if (!base) { say(`  ! ${c}: not a YouTube channel (use @handle or a channel URL)`); return { rows: [], note: 'not a channel' }; }
  const tabs = long ? ['videos', 'shorts'] : ['shorts', 'videos'], tried = [];
  for (const tab of fallback ? tabs : tabs.slice(0, 1)) {
    const d = ytdlp(`${base}/${tab}`, per);
    if (d.error === 'not found') { say(`  ! ${c}: channel not found (404): check the handle spelling, or paste the channel URL`); return { rows: [], note: 'not found' }; }
    if (d.error) { tried.push(`${tab}: ${d.error}`); continue; }
    const name = d.channel || d.uploader || d.title || c, entries = (d.entries || []).filter(Boolean);
    const rows = entries.filter(e => e.view_count != null).map(e => ({ channel: name, title: e.title, views: e.view_count, url: e.url || (e.id ? `https://www.youtube.com/watch?v=${e.id}` : '') }));
    if (!rows.length) { tried.push(`${tab}: ${entries.length ? `${entries.length} listed but no view counts` : 'nothing listed'}`); continue; }
    const label = tab === 'shorts' ? 'Shorts' : 'long videos', fell = tab !== tabs[0];
    const note = `${rows.length} ${label}${entries.length > rows.length ? ` (of ${entries.length} listed; the rest had no view count)` : ''}${fell ? `: no ${tabs[0] === 'shorts' ? 'Shorts' : 'long videos'} to read, so this is the ${label} tab` : ''}`;
    const wrong = rows.length < 4 && /^@/.test(normHandle(c)) ? ': only a few uploads, so this handle may belong to a different channel (paste the URL from your browser to be sure)' : '';
    say(`  ${c}${name !== c ? ` → ${name}` : ''}: ${note}${wrong}`);
    return { rows, name, note, tab };
  }
  const empty = tried.length > 1 && tried.every(x => /no tab|nothing listed/.test(x));
  say(`  ! ${c}: nothing readable (${tried.join('; ')})${empty ? ': this handle has no uploads, so the channel you mean probably uses another handle (paste the URL from your browser)' : fallback ? '' : `: try ${long ? 'without' : 'with'} --long`}`);
  return { rows: [], note: tried.join('; ') };
}

function toMarkdown(res, label) {
  const L = [`# What's working: ${label}`, '', `${res.videos} videos from ${res.channels} channels, ranked by views ÷ their own channel's median (read ${new Date().toISOString().slice(0, 10)}).`,
    'The formula is about the title\'s words, not why the video worked. ? = the channel\'s titles rarely share the query\'s words (probably off-niche).', '',
    '| × own median | views | channel | title | formula |', '|---|---|---|---|---|'];
  for (const r of res.outliers.slice(0, 25)) L.push(`| ${r.multiple}× | ${r.views.toLocaleString('en')} | ${r.off_niche ? '? ' : ''}${r.channel.replace(/\|/g, '/')} | [${r.title.replace(/[|[\]]/g, ' ')}](${r.url}) | ${r.formula} |`);
  if (res.formulas.length) L.push('', '**Formulas among the outliers:** ' + res.formulas.map(([f, n]) => `${f} (${n})`).join(', '));
  if (res.small) L.push('', `Hidden as noise (channel median under the --min-median bar): ${res.small} from ${res.small_channels.join(', ')}`);
  if (res.thin.length) L.push('', `Skipped (under 4 videos read): ${res.thin.map(t => `${t.channel} (${t.n})`).join(', ')}`);
  return L.join('\n') + '\n';
}
function selfMarkdown(r, label) {
  const row = x => `| ${x.multiple}× | ${x.views.toLocaleString('en')} | [${x.title.replace(/[|[\]]/g, ' ')}](${x.url}) | ${x.formula} |`;
  return [`# Your channel: ${label}`, '', `${r.videos} videos, median ${Math.round(r.median).toLocaleString('en')} views (read ${new Date().toISOString().slice(0, 10)}).`, '',
    '## Best', '', '| × median | views | title | formula |', '|---|---|---|---|', ...r.best.map(row), '', '## Worst', '', '| × median | views | title | formula |', '|---|---|---|---|', ...r.worst.map(row), '',
    '## Formulas, by average multiple', '', ...r.by_formula.map(f => `- ${f.formula}: ${f.avg}× (${f.n} video${f.n > 1 ? 's' : ''})`), ''].join('\n');
}

function isMain() { try { return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } }
if (process.argv[1] && isMain()) {
  const a = process.argv.slice(2), json = a.includes('--json'), long = a.includes('--long'), onTopic = a.includes('--on-topic');
  const val = (k, d) => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : d; };
  const cmd = a[0];
  const per = Math.max(4, parseInt(val('--per', cmd === 'self' ? 60 : 30), 10)), nCh = Math.max(1, parseInt(val('--channels', 6), 10)), min = parseFloat(val('--min', 1.5));
  const minMedian = Math.max(0, parseFloat(val('--min-median', 1000)));
  const VALUED = ['--per', '--channels', '--min', '--out', '--min-median', '--exclude'];
  const excl = a.flatMap((x, i) => (x === '--exclude' && a[i + 1] ? a[i + 1].split(',') : [])).map(s => s.trim().toLowerCase()).filter(Boolean);
  const excluded = (...names) => excl.length && names.some(n => n && excl.some(e => String(n).toLowerCase().includes(e)));
  const args = a.slice(1).filter((x, i, arr) => !x.startsWith('--') && !VALUED.includes(arr[i - 1]));
  let rows = [], label = '';
  const offNiche = new Set();
  if (cmd === 'self') {
    if (args.length !== 1) { console.error('Give your channel: node outliers.mjs self @YourChannel'); process.exit(1); }
    const r = readChannel(args[0], { per, long });
    if (r.rows.length < 4) { console.error(`Need at least 4 videos with view counts; read ${r.rows.length} (${r.note}).`); process.exit(1); }
    const rep = selfReport(r.rows); label = `${r.name || args[0]} (${r.tab === 'videos' ? 'long videos' : 'Shorts'})`;
    if (val('--out')) { fs.writeFileSync(path.resolve(val('--out')), selfMarkdown(rep, label)); console.error(`→ ${path.resolve(val('--out'))}`); }
    if (json) { console.log(JSON.stringify(rep, null, 1)); process.exit(0); }
    const line = x => `  ${x.multiple.toFixed(2).padStart(6)}×  ${x.views.toLocaleString('en').padStart(9)}  ${x.title.slice(0, 62)}\n           ${x.formula}`;
    console.log(`\n  ${label}: ${rep.videos} videos, median ${Math.round(rep.median).toLocaleString('en')} views\n\n  BEST`); rep.best.forEach(x => console.log(line(x)));
    console.log('\n  WORST'); rep.worst.forEach(x => console.log(line(x)));
    console.log('\n  formulas by average multiple: ' + rep.by_formula.map(f => `${f.formula} ${f.avg}× (${f.n})`).join(' · ') + '\n');
    process.exit(0);
  }
  if (cmd === 'file') { const d = JSON.parse(fs.readFileSync(path.resolve(args[0]), 'utf8')); rows = (Array.isArray(d) ? d : d.videos || []).filter(r => !excluded(r.channel)); label = path.basename(args[0]); }
  else if (cmd === 'channels') { for (const c of args) { if (excluded(c)) continue; rows.push(...readChannel(c, { per, long }).rows.filter(r => !excluded(r.channel))); } label = args.join(', '); }
  else if (cmd === 'search') {
    const q = args.join(' ').trim(); if (!q) { console.error('Give a topic: node outliers.mjs search "why do we yawn"'); process.exit(1); }
    const s = ytdlp(`ytsearch40:${q}`, 40);
    const count = new Map(), names = new Map();
    for (const e of s.entries || []) if (e?.channel_url && !excluded(e.channel, e.channel_url, e.uploader_id)) { count.set(e.channel_url, (count.get(e.channel_url) || 0) + 1); names.set(e.channel_url, e.channel); }
    const chans = [...count.entries()].sort((x, y) => y[1] - x[1]).slice(0, nCh).map(([u]) => u);
    if (!chans.length) { console.error('The search found no channels' + (excl.length ? ' (after --exclude).' : '.')); process.exit(1); }
    // the topic's vocabulary: the query's words plus words that recur across the search results' own titles
    // ("human body facts" → body, brain, heart, muscle...), so on-niche channels aren't flagged for not saying "human"
    const df = new Map();
    for (const e of s.entries || []) for (const w of new Set(topicWords(e?.title))) df.set(w, (df.get(w) || 0) + 1);
    const vocab = new Set([...topicWords(q), ...[...df].filter(([, n]) => n >= 3).map(([w]) => w)]);
    for (const c of chans) {
      const r = readChannel(c, { per, long, quiet: true });
      console.error(`  ${r.name || names.get(c) || c}: ${r.note}`);
      if (!r.rows.length) continue;
      // off-niche: almost none of the channel's recent titles use the topic's words
      if (vocab.size) { const share = r.rows.filter(v => topicWords(v.title).some(w => vocab.has(w))).length / r.rows.length; if (share < 0.1) offNiche.add(r.name); }
      if (onTopic && offNiche.has(r.name)) { console.error(`    dropped (--on-topic): its recent titles almost never use the topic's words`); continue; }
      rows.push(...r.rows);
    }
    label = `"${q}"${long ? ' (long videos)' : ' (Shorts)'}`;
  } else { console.log(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('*/')[0].replace('/*', '').trim()); process.exit(cmd ? 1 : 0); }
  const res = rankOutliers(rows, { min, minMedian: cmd === 'file' ? parseFloat(val('--min-median', 0)) : minMedian, offNiche });   // your own list: no bar unless asked
  if (val('--out')) { fs.writeFileSync(path.resolve(val('--out')), toMarkdown(res, label)); console.error(`→ ${path.resolve(val('--out'))}`); }
  if (json) { console.log(JSON.stringify(res, null, 1)); process.exit(0); }
  console.log(`\n  ${res.videos} videos across ${res.channels} channels · outliers at ${min}× their channel's median or better\n`);
  for (const r of res.outliers.slice(0, 25)) console.log(`  ${r.multiple.toFixed(2).padStart(6)}×  ${r.views.toLocaleString('en').padStart(11)} vs ${r.median.toLocaleString('en').padStart(10)}  ${(r.off_niche ? '? ' : '') + r.channel.slice(0, 20).padEnd(20)}  ${r.title.slice(0, 60)}\n           ${r.formula}`);
  if (!res.outliers.length) console.log('  nothing cleared the bar: read more per channel (--per) or lower --min');
  if (res.formulas.length) console.log('\n  formulas among the outliers: ' + res.formulas.map(([f, n]) => `${f} ${n}`).join(' · '));
  if (res.outliers.some(r => r.multiple >= 50 && r.median >= 10000)) console.log('\n  50×+ on a big channel is often paid promotion (look for "Sponsored", "#ad", a brand tag): check before learning from it');
  if (offNiche.size) console.log(`\n  ? probably off-niche (titles rarely share the query's words): ${[...offNiche].join(', ')}. Drop them with --on-topic or --exclude "<name>"`);
  if (res.small) console.log(`\n  hidden as noise: ${res.small} outlier(s) from channels with a median under ${minMedian.toLocaleString('en')} views (${res.small_channels.join(', ')}); --min-median 0 shows them`);
  if (res.thin.length) console.log(`\n  skipped (under 4 videos with view counts, a median of 1–3 isn't one): ${res.thin.map(t => `${t.channel} (${t.n})`).join(', ')}`);
  console.log('');
}
