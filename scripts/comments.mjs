#!/usr/bin/env node
/* Next-video ideas from your comments: the questions viewers ask under your videos, grouped and ranked.

     node comments.mjs <video URL or ID> [more…] [--max 400] [--out ideas-from-comments.md]
     node comments.mjs --file comments.txt [--file more.json]

   Reads the public comments with a YouTube Data API key (settings page → YouTube comments, or YOUTUBE_API_KEY in
   .env; free). Without a key, paste comments into a text file (one per line, or blank lines between them) or give a
   JSON array of {text, likes}.
   Out: questions grouped by what they ask, ranked by how many people asked and how many liked them; "make a video
   about…" requests; Part 2 requests; and remarks about the channel itself (voice, music, editing), kept apart.
   English, Urdu and Hindi. Writes the list as markdown (--out, default ideas-from-comments.md in the current folder). */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readEnv } from './settings-lib.mjs';
import { scoreHook, langOf } from './hooks.mjs';

const Q_WORDS = /^(why|how|what|when|where|who|which|whose|is|are|was|were|can|could|do|does|did|will|would|should|has|have|if|کیا|کیوں|کیسے|کون|کب|کہاں|کتنا|کتنی|کتنے|क्या|क्यों|कैसे|कौन|कब|कहाँ|कहां|कितना|कितनी|कितने)(?![\p{L}\p{M}])/iu;
const ABOUT_CHANNEL = /\b(voice|narrat|music|song|soundtrack|background|edit(ing|or|ed)?|software|app\b|animat|thumbnail|channel|subscrib|upload|ai\b|font|mic|which tool|what tool)|آواز|میوزک|ایڈٹ|چینل|आवाज़|आवाज|म्यूज़िक|एडिट|चैनल/iu;
const REQUEST = /\b(?:make|do|cover|need|want)\s+(?:a\s+|an\s+|another\s+)?(?:video|one|episode|part)\s+(?:on|about|of)\s+(.{3,80}?)(?:[.!?]|$)|\b(?:video|episode)\s+(?:on|about)\s+(.{3,80}?)\s*(?:please|pls|next|plz)\b/iu;
const PART2 = /\b(part\s*(2|two|ii)|next part|sequel)\b|پارٹ\s*2|اگلا حصہ|भाग\s*2|पार्ट\s*2|अगला भाग/iu;
const STOP = new Set(('the a an of to in on at for and or but is are was were be been it its this that these those there their they them he she his her ' +
  'you your we our i me my do does did can could would should will how why what when where who which whose if so not no yes just really very ' +
  'about with from by as than then too also all any some more most much many like get got make made video please pls plz know think ' +
  'کیا کیوں کیسے کون کب کہاں ہے ہیں تھا تھی تھے کا کی کے کو میں سے پر اور یہ وہ بھی تو نے ایک آپ ہم ' +
  'क्या क्यों कैसे कौन कब कहाँ है हैं था थी थे का की के को में से पर और यह वह भी तो ने एक आप हम').split(/\s+/));

const words = t => String(t).toLowerCase().normalize('NFC').split(/[^\p{L}\p{M}\p{N}]+/u).filter(w => w.length > 2 && !STOP.has(w)).map(w => w.replace(/(ies)$/, 'y').replace(/(?<=[a-z]{3})s$/, ''));
const sentences = t => String(t).replace(/\s+/g, ' ').split(/(?<=[.!?؟۔।])\s+/u).map(s => s.trim()).filter(Boolean);
const isQuestion = s => /[?؟]\s*$/u.test(s) || (Q_WORDS.test(s) && s.split(/\s+/).length >= 4);

export function readCommentsFile(p) {
  const raw = fs.readFileSync(p, 'utf8').replace(/^﻿/, '');
  if (/^\s*[\[{]/.test(raw)) {
    const j = JSON.parse(raw), arr = Array.isArray(j) ? j : j.comments || j.items || [];
    return arr.map(c => typeof c === 'string' ? { text: c, likes: 0 } : { text: c.text || c.textOriginal || c.snippet?.topLevelComment?.snippet?.textOriginal || '', likes: +(c.likes ?? c.likeCount ?? c.snippet?.topLevelComment?.snippet?.likeCount ?? 0) || 0 }).filter(c => c.text);
  }
  const blocks = /\n\s*\n/.test(raw) ? raw.split(/\n\s*\n/) : raw.split(/\r?\n/);
  return blocks.map(b => b.trim()).filter(Boolean).map(b => { const m = /\s*[\[(](\d+)\s*likes?[\])]\s*$/i.exec(b); return { text: m ? b.slice(0, m.index) : b, likes: m ? +m[1] : 0 }; });
}

export function videoIdOf(s) {
  const m = /(?:v=|youtu\.be\/|shorts\/|embed\/|live\/)([A-Za-z0-9_-]{11})/.exec(String(s)) || /^([A-Za-z0-9_-]{11})$/.exec(String(s).trim());
  return m ? m[1] : null;
}

export async function fetchComments(id, key, max = 400) {
  const out = []; let page = '';
  while (out.length < max) {
    const u = new URL('https://www.googleapis.com/youtube/v3/commentThreads');
    for (const [k, v] of Object.entries({ part: 'snippet', videoId: id, maxResults: '100', order: 'relevance', textFormat: 'plainText', key, ...(page ? { pageToken: page } : {}) })) u.searchParams.set(k, v);
    const r = await fetch(u, { signal: AbortSignal.timeout(20000) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) {                               // the message only: the request URL carries the key, so it is never printed
      const why = j.error?.errors?.[0]?.reason || j.error?.status || r.status;
      throw new Error(why === 'commentsDisabled' ? 'comments are turned off on this video' : `YouTube said ${why}${j.error?.message ? ': ' + String(j.error.message).replace(/key=[^&\s]+/g, 'key=…').slice(0, 160) : ''}`);
    }
    for (const it of j.items || []) { const s = it.snippet?.topLevelComment?.snippet; if (s) out.push({ text: s.textOriginal || s.textDisplay || '', likes: +s.likeCount || 0, video: id }); }
    if (!j.nextPageToken) break; page = j.nextPageToken;
  }
  return out.slice(0, max);
}

export function ideasFromComments(comments) {
  const qs = [], requests = [], channel = []; let part2 = 0, part2Likes = 0;
  for (const c of comments) {
    const text = String(c.text || '').trim(); if (!text) continue;
    if (PART2.test(text)) { part2++; part2Likes += c.likes || 0; }
    const rq = REQUEST.exec(text);
    if (rq) requests.push({ topic: (rq[1] || rq[2]).trim().replace(/(?:\s+(?:next|please|pls|plz|too|as well|asap|soon))+[!.\s]*$/i, '').replace(/[!.]+$/, ''), likes: c.likes || 0, text });
    for (const s of sentences(text)) {
      if (!isQuestion(s) || REQUEST.test(s)) continue;        // a request is listed with the requests, not as a question
      if (ABOUT_CHANNEL.test(s)) { channel.push({ text: s, likes: c.likes || 0 }); continue; }
      const w = words(s); if (w.length < 2) continue;
      qs.push({ text: s, likes: c.likes || 0, w: new Set(w) });
    }
  }
  // group questions that share most of their content words; the biggest, most-liked groups first
  const groups = [];
  for (const q of qs.sort((a, b) => b.likes - a.likes)) {
    let best = null, bs = 0;
    for (const g of groups) { let n = 0; for (const x of q.w) if (g.w.has(x)) n++; const s = n / Math.min(q.w.size, g.core); if (s > bs) { bs = s; best = g; } }
    if (best && bs >= 0.5) { best.items.push(q); best.likes += q.likes; for (const x of q.w) best.w.add(x); }
    else groups.push({ items: [q], likes: q.likes, w: new Set(q.w), core: q.w.size });
  }
  const ranked = groups.map(g => {
    const lead = g.items.slice().sort((a, b) => b.likes - a.likes || a.text.length - b.text.length)[0];
    const lang = langOf(lead.text) || 'en';
    return { question: lead.text, asked: g.items.length, likes: g.likes, score: g.items.length * 3 + Math.log2(1 + g.likes) * 2, hook: scoreHook(lead.text, { lang }).verdict, examples: g.items.slice(0, 3).map(x => x.text) };
  }).sort((a, b) => b.score - a.score);
  const reqs = []; for (const r of requests.sort((a, b) => b.likes - a.likes)) { const k = words(r.topic).join(' '); const have = reqs.find(x => x.k === k); if (have) { have.n++; have.likes += r.likes; } else reqs.push({ k, topic: r.topic, n: 1, likes: r.likes }); }
  return { comments: comments.length, questions: ranked, requests: reqs.sort((a, b) => b.n - a.n || b.likes - a.likes), part2: { n: part2, likes: part2Likes }, channel: channel.sort((a, b) => b.likes - a.likes).slice(0, 8) };
}

function toMarkdown(r, src) {
  const L = [`# Next-video ideas from ${r.comments} comments`, '', `Source: ${src}`, ''];
  if (r.part2.n) L.push(`**${r.part2.n} comment(s) ask for a Part 2** (${r.part2.likes} likes): make one.`, '');
  L.push('## Questions viewers asked (most asked first)', '');
  if (!r.questions.length) L.push('No questions found.', '');
  r.questions.slice(0, 15).forEach((q, i) => L.push(`${i + 1}. **${q.question}** · ${q.asked} asked · ${q.likes} likes · as a hook ${q.hook}/100` + (q.examples.length > 1 ? `\n   also: ${q.examples.slice(1).map(x => `"${x}"`).join(' · ')}` : '')));
  if (r.requests.length) { L.push('', '## "Make a video about…"', ''); r.requests.slice(0, 10).forEach(x => L.push(`- ${x.topic} · ${x.n} asked · ${x.likes} likes`)); }
  if (r.channel.length) { L.push('', '## About the channel (feedback, not topics)', ''); r.channel.forEach(x => L.push(`- "${x.text}" · ${x.likes} likes`)); }
  L.push('', 'Next: pick one, research it, and write the hook (hooks.mjs score). A question many people asked is a proven hook.');
  return L.join('\n');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const a = process.argv.slice(2), opt = k => { const i = a.indexOf('--' + k); return i >= 0 ? a[i + 1] : null; };
  const files = a.flatMap((x, i) => (x === '--file' ? [a[i + 1]] : []));
  const vids = a.filter((x, i) => !x.startsWith('--') && !(i > 0 && a[i - 1].startsWith('--'))).map(videoIdOf);
  if (!files.length && !vids.length) { console.log(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('*/')[0].replace('/*', '').trim()); process.exit(0); }
  if (vids.includes(null)) { console.error('Not a YouTube video link or ID: ' + a.filter((x, i) => !x.startsWith('--') && !(i > 0 && a[i - 1].startsWith('--')))[vids.indexOf(null)]); process.exit(1); }
  const all = [];
  for (const f of files) { const c = readCommentsFile(f); console.log(`  ${path.basename(f)}: ${c.length} comments`); all.push(...c); }
  if (vids.length) {
    const key = readEnv('YOUTUBE_API_KEY');
    if (!key) { console.error('No YouTube Data API key: add one on the settings page (node scripts/settings.mjs → YouTube comments), or paste comments into a file and use --file.'); process.exit(1); }
    for (const v of vids) {
      try { const c = await fetchComments(v, key, +(opt('max') || 400)); console.log(`  ${v}: ${c.length} comments`); all.push(...c); }
      catch (e) { console.error(`  ! ${v}: ${e.message}`); }
    }
  }
  const r = ideasFromComments(all);
  const out = path.resolve(opt('out') || 'ideas-from-comments.md');
  fs.writeFileSync(out, toMarkdown(r, [...files.map(f => path.basename(f)), ...vids.map(v => 'youtu.be/' + v)].join(', ')));
  console.log(`\n${r.questions.length} question group(s), ${r.requests.length} request(s)${r.part2.n ? `, ${r.part2.n} asking for Part 2` : ''}:`);
  r.questions.slice(0, 8).forEach((q, i) => console.log(`  ${i + 1}. ${q.question}  (${q.asked} asked, ${q.likes} likes)`));
  r.requests.slice(0, 4).forEach(x => console.log(`  + video about: ${x.topic} (${x.n})`));
  console.log(`→ ${out}`);
}
