#!/usr/bin/env node
/* Shorts from a long video: the best 30–55 s stretches, recut to 9:16, each ending on a card that sends viewers to the
   full video. Built from the finished render, so nothing is re-voiced or re-animated.

     node shorts.mjs <project> [--n 3] [--min 30] [--max 55] [--crop 1:1|4:3] [--plan]

   Picks: each candidate starts where a scene starts and ends where a sentence ends. It scores the opening line as a
   hook (hooks.mjs), prefers ending on a question or just before a reveal (the cliff the full video answers), avoids
   openings that lean on what came before ("And…", "This…", "He…"), and, when retention was imported
   (analytics.mjs), prefers stretches viewers stayed through. Overlapping picks are skipped.
   Your own picks in reel.json win: "shorts": [ { "from": "b3", "to": "b7", "title": ["THE SOIL", "HAD ROOTS"] } ]
   (from / to: scene ids or seconds; to = the end of that scene).

   Each short: the video in the middle (the square centre of the 16:9 frame, --crop 4:3 for more of the sides; its
   burned-in captions come with it), a blurred
   copy filling the frame, a 2-line title on top (white + red), and a 2 s end card: "FULL STORY / ON THE CHANNEL" over
   the thumbnail. Writes <project>/out/shorts/short-N.mp4 and shorts.md (titles and descriptions to paste). Decodes and
   encodes on the NVIDIA GPU (CPU x264 when NVENC is missing). */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { scoreHook, langOf } from './hooks.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const readJson = p => { try { return JSON.parse(fs.readFileSync(p, 'utf8').replace(/^﻿/, '')); } catch { return null; } };
const mmss = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const END = /[.!?؟۔।]["'”’)]*\s*$/u;
// lines that only make sense after the previous one: a Short can't open on them
const LEANS = /^(and|but|so|then|this|that|these|those|it|its|it's|they|their|he|his|she|her|which|because|also|اور|لیکن|مگر|تو|یہ|وہ|اس|ان|کیونکہ|और|लेकिन|मगर|तो|यह|वह|इस|उस|क्योंकि)(?![\p{L}\p{M}])/iu;

export function parseSrt(text) {
  const t = s => { const m = /(\d+):(\d+):(\d+)[,.](\d+)/.exec(s); return m ? +m[1] * 3600 + +m[2] * 60 + +m[3] + +m[4] / 1000 : NaN; };
  return String(text).replace(/\r/g, '').split(/\n\s*\n/).map(b => {
    const l = b.trim().split('\n'), i = l.findIndex(x => x.includes('-->')); if (i < 0) return null;
    const [a, z] = l[i].split('-->'); return { s: t(a), e: t(z), text: l.slice(i + 1).join(' ').trim() };
  }).filter(c => c && isFinite(c.s) && isFinite(c.e) && c.text);
}

// candidate windows, scored; tl = out/timeline.json, cues = the video's .srt, retention = analytics.json curve (optional)
export function pickShorts(tl, cues, { n = 3, min = 30, max = 55, retention = null, reveals = new Set() } = {}) {
  const scenes = (tl.scenes || []).filter(s => !s.beat && !String(s.id).startsWith('_'));
  const ends = cues.map((c, i) => ({ t: c.e, q: /[?؟]\s*$/u.test(c.text), i, sentence: END.test(c.text) || (cues[i + 1] && cues[i + 1].s - c.e >= 0.5) })).filter(x => x.sentence);
  const rAt = t => { if (!retention?.length) return null; let p = retention[0]; for (const q of retention) { if (q.t > t) return p.r + (q.r - p.r) * (t - p.t) / Math.max(1e-6, q.t - p.t); p = q; } return p.r; };
  const lossRate = (a, b) => { const r0 = rAt(a), r1 = rAt(b); return r0 == null ? null : (r0 - r1) / Math.max(1, b - a); };
  const total = tl.total || (cues.at(-1)?.e ?? 0), all = lossRate(Math.min(30, total / 4), total - 1);
  const cands = [];
  for (const sc of scenes) {
    const a = sc.start; if (a > total - min) break;
    const first = cues.filter(c => c.s >= a - 0.05 && c.s < a + 12); if (!first.length) continue;
    let opening = ''; for (const c of first) { opening += (opening ? ' ' : '') + c.text; if (opening.split(/\s+/).length >= 8 && END.test(opening)) break; }
    const choices = ends.filter(x => x.t >= a + min && x.t <= a + max); if (!choices.length) continue;
    const lang = langOf(opening) || 'en';
    const hook = scoreHook(opening, { long: false, lang }).verdict;
    for (const e of choices) {
      const next = scenes.find(s => s.start >= e.t - 0.3 && s.start <= e.t + 1.6);
      const cliff = e.q || (next && reveals.has(next.id));
      const lr = lossRate(a, e.t);
      const score = hook + (cliff ? 14 : 0) - (LEANS.test(opening.trim()) ? 18 : 0) - Math.abs((e.t - a) - 45) * 0.15
        + (lr != null && all != null ? Math.max(-10, Math.min(10, (all - lr) * 40)) : 0);
      cands.push({ from: +a.toFixed(2), to: +(e.t + 0.15).toFixed(2), scene: sc.id, opening, text: cues.filter(c => c.s >= a - 0.05 && c.s < a + 15).map(c => c.text).join(' '), hook, cliff: !!cliff, score: +score.toFixed(1) });
    }
  }
  cands.sort((p, q) => q.score - p.score);
  const out = [];
  for (const c of cands) { if (out.every(o => c.to <= o.from + 0.5 || c.from >= o.to - 0.5)) out.push(c); if (out.length >= n) break; }
  return out.sort((p, q) => p.from - q.from);
}

const titleOf = (pick, tl, reel) => {
  if (pick.title) return [].concat(pick.title).map(String);
  const split = t => { const w = t.split(/\s+/); return w.length > 3 ? [w.slice(0, Math.ceil(w.length / 2)).join(' '), w.slice(Math.ceil(w.length / 2)).join(' ')] : [t]; };
  // a headline near the start (not a chapter card), else a short question or line from the opening, else the video title
  const sc = (tl.scenes || []).filter(s => s.start >= pick.from - 0.1 && s.start < pick.from + 8).find(s => s.headline && !/^(part|chapter|ch\.?)\s*\d/i.test(s.headline) && s.headline.split(/\s+/).length <= 7);
  if (sc) return split(sc.headline.toUpperCase());
  const sents = (pick.text || pick.opening).split(/(?<=[.!?؟۔।])\s+/u).map(x => x.trim()), nw = x => x.split(/\s+/).length;
  const line = sents.find(x => /[?؟]\s*$/u.test(x) && nw(x) >= 3 && nw(x) <= 9) || sents.find(x => nw(x) >= 3 && nw(x) <= 7);
  return split((line || reel.title || '').replace(/[.!]+$/, '').toUpperCase());
};

const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
async function overlays(dir, items, fontCss) {
  const { chromium } = await import('playwright-core');
  let browser = null; for (const o of [{}, { channel: 'chrome' }, { channel: 'msedge' }]) { try { browser = await chromium.launch(o); break; } catch { /* next */ } }
  if (!browser) throw new Error('no browser for the title cards (playwright-core: Chromium, Chrome or Edge)');
  const pg = await browser.newPage({ viewport: { width: 1080, height: 1920 } });
  const css = `${fontCss || ''} *{margin:0;box-sizing:border-box} body{width:1080px;height:1920px;background:transparent;font-family:Anton,Impact,'Arial Black',sans-serif;color:#F6F4EE;text-transform:uppercase}
    .t{position:absolute;left:60px;right:60px;top:170px;text-align:center;line-height:1.02;text-shadow:0 6px 28px rgba(0,0,0,.85),0 2px 0 rgba(0,0,0,.5)}
    .t div{white-space:nowrap} .r{color:#E8453A}
    .card{position:absolute;inset:0;background:rgba(8,8,10,.82);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:34px}
    .card img{width:900px;border-radius:18px;box-shadow:0 20px 60px rgba(0,0,0,.6)} .card .k{font-size:150px;line-height:.95;text-align:center}
    .card .s{font-family:'JetBrains Mono',monospace;font-size:38px;color:#cfcac0;text-transform:none;max-width:900px;text-align:center}`;
  const out = [];
  for (const it of items) {
    const fit = l => Math.min(132, Math.floor(1900 / Math.max(6, l.length)));
    const size = Math.min(...it.title.map(fit));
    const lines = it.title.map((l, i) => `<div class="${i === it.title.length - 1 && it.title.length > 1 ? 'r' : ''}">${esc(l)}</div>`).join('');
    await pg.setContent(`<html><head><style>${css}</style></head><body><div class="t" style="font-size:${size}px">${lines}</div></body></html>`);
    await pg.evaluate(() => document.fonts.ready);
    const title = path.join(dir, `${it.name}-title.png`); await pg.screenshot({ path: title, omitBackground: true });
    const img = it.thumb ? `<img src="data:image/jpeg;base64,${fs.readFileSync(it.thumb).toString('base64')}">` : '';
    await pg.setContent(`<html><head><style>${css}</style></head><body><div class="card"><div class="k">FULL STORY<br><span class="r">ON THE CHANNEL</span></div>${img}<div class="s">${esc(it.full)}</div></div></body></html>`);
    await pg.evaluate(() => document.fonts.ready);
    const card = path.join(dir, `${it.name}-card.png`); await pg.screenshot({ path: card, omitBackground: true });
    out.push({ title, card });
  }
  await browser.close();
  return out;
}

const hasNvenc = () => /h264_nvenc/.test(spawnSync('ffmpeg', ['-hide_banner', '-encoders'], { encoding: 'utf8' }).stdout || '');
function cut(src, pick, ov, out, { card = 2, w = 1920, h = 1080, crop = '1:1' } = {}) {
  const dur = +(pick.to - pick.from).toFixed(3), total = +(dur + card).toFixed(3);
  // the centre of the wide frame: square by default (captions and faces big on a phone), 4:3 keeps more of the sides
  const ratio = crop === '4:3' ? 4 / 3 : 1, fgH = Math.round(1080 / ratio), cropW = Math.min(w, Math.round(h * ratio));
  const fg = w / h > 1.4 ? `crop=${cropW}:${h},scale=1080:${fgH}` : `scale=1080:-2`;
  const vf = [
    `[0:v]fps=30,split=2[a][b]`,
    // the blurred fill comes from above the captions, so they aren't smeared across the frame
    `[a]crop=iw:ih*0.78:0:0,scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,boxblur=26:2,eq=brightness=-0.15:saturation=0.75[bg]`,
    `[b]${fg}[fg]`, `[bg][fg]overlay=0:(H-h)/2+40[v0]`,
    `[v0]tpad=stop_mode=clone:stop_duration=${card}[v1]`, `[v1][1:v]overlay=0:0:enable='lt(t,${dur})'[v2]`, `[v2][2:v]overlay=0:0:enable='gte(t,${dur})'[v]`,
    `[0:a]aformat=sample_rates=48000:channel_layouts=stereo,afade=t=in:d=0.08,afade=t=out:st=${Math.max(0, dur - 0.12)}:d=0.5,apad,atrim=0:${total}[aout]`,
  ].join(';');
  const nv = hasNvenc();
  const venc = nv ? ['-c:v', 'h264_nvenc', '-preset', 'p6', '-tune', 'hq', '-rc', 'vbr', '-cq', '20', '-b:v', '0'] : ['-c:v', 'libx264', '-preset', 'medium', '-crf', '20'];
  const args = ['-nostdin', '-v', 'error', '-y', ...(nv ? ['-hwaccel', 'cuda'] : []), '-ss', String(pick.from), '-t', String(dur), '-i', src,
    '-loop', '1', '-t', String(total), '-i', ov.title, '-loop', '1', '-t', String(total), '-i', ov.card,
    '-filter_complex', vf, '-map', '[v]', '-map', '[aout]', ...venc, '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k', '-t', String(total), '-movflags', '+faststart', out];
  const r = spawnSync('ffmpeg', args, { encoding: 'utf8' });
  if (r.status !== 0) throw new Error('ffmpeg: ' + (r.stderr || '').trim().split('\n').slice(-3).join(' | '));
  return { dur, total, gpu: nv };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const a = process.argv.slice(2), opt = k => { const i = a.indexOf('--' + k); return i >= 0 ? a[i + 1] : null; };
  const projArg = a.find((x, i) => !x.startsWith('--') && !(i > 0 && a[i - 1].startsWith('--') && a[i - 1] !== '--plan'));
  if (!projArg) { console.log(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('*/')[0].replace('/*', '').trim()); process.exit(0); }
  const proj = path.resolve(projArg), outDir = path.join(proj, 'out');
  const reel = readJson(path.join(proj, 'reel.json')) || {}, tl = readJson(path.join(outDir, 'timeline.json'));
  if (!tl) { console.error('No out/timeline.json: render the long video first.'); process.exit(1); }
  const [w, h] = String(tl.format || '1920x1080').split('x').map(Number);
  if (!(w > h)) { console.error(`This video is already vertical (${tl.format}): it is a Short already.`); process.exit(1); }
  const files = fs.readdirSync(outDir);
  const mp4 = files.filter(f => /\.mp4$/i.test(f)).map(f => path.join(outDir, f)).sort((p, q) => fs.statSync(q).size - fs.statSync(p).size)[0];
  const srt = files.find(f => /\.srt$/i.test(f));
  if (!mp4 || !srt) { console.error('Need the rendered video and its .srt in out/.'); process.exit(1); }
  const cues = parseSrt(fs.readFileSync(path.join(outDir, srt), 'utf8'));
  const scenesIn = reel.scenes || [], reveals = new Set(scenesIn.filter(s => s.reveal || s.climax || s.rehook).map(s => s.id));
  const retention = readJson(path.join(proj, 'analytics.json'))?.retention || null;
  const at = (v, end) => { const s = (tl.scenes || []).find(x => x.id === v); return s ? (end ? s.end : s.start) : +v; };
  let picks = Array.isArray(reel.shorts) && reel.shorts.length
    ? reel.shorts.map(s => { const from = at(s.from, false), to = at(s.to, true); return { from, to, title: s.title, opening: cues.filter(c => c.s >= from && c.s < from + 6).map(c => c.text).join(' '), own: true }; })
    : pickShorts(tl, cues, { n: +(opt('n') || 3), min: +(opt('min') || 30), max: +(opt('max') || 55), retention, reveals });
  if (!picks.length) { console.error('No stretch of 30–55 s that starts on a scene and ends on a sentence. Try --min 20 --max 60, or set "shorts" in reel.json.'); process.exit(1); }
  console.log(`Shorts from ${path.basename(mp4)} (${mmss(tl.total)})${retention ? ' · using your retention data' : ''}:`);
  picks.forEach((p, i) => { p.titleLines = titleOf(p, tl, reel); console.log(`  ${i + 1}. ${mmss(p.from)}–${mmss(p.to)} (${Math.round(p.to - p.from)} s)${p.own ? ' · your pick' : ` · hook ${p.hook}${p.cliff ? ' · ends on a cliff' : ''}`}  "${p.opening.slice(0, 70)}"  → ${p.titleLines.join(' / ')}`); });
  if (a.includes('--plan')) process.exit(0);
  const sd = path.join(outDir, 'shorts'); fs.mkdirSync(sd, { recursive: true });
  const { localFontsCss, DEFAULT_FONTS_URL } = await import('./fonts.mjs');
  const fontCss = await localFontsCss(reel.fonts_url || DEFAULT_FONTS_URL, path.join(HERE, '..', 'sfx-cache'), { allowNetwork: false }).catch(() => null);
  const thumb = ['thumbnail.jpg', 'youtube-thumbnail.jpg'].map(f => path.join(outDir, f)).find(f => fs.existsSync(f)) || null;
  const full = reel.youtube_title || reel.title || path.basename(proj);
  const ovs = await overlays(sd, picks.map((p, i) => ({ name: `short-${i + 1}`, title: p.titleLines, thumb, full })), fontCss);
  const md = [`# Shorts from "${full}"`, '', 'Pin the full video as the related video on each Short (YouTube Studio → Shorts → Related video).', ''];
  picks.forEach((p, i) => {
    const out = path.join(sd, `short-${i + 1}.mp4`), r = cut(mp4, p, ovs[i], out, { w, h, crop: opt('crop') || reel.shorts_crop || '1:1' });
    for (const f of [ovs[i].title, ovs[i].card]) fs.rmSync(f, { force: true });
    console.log(`  ✔ ${path.relative(proj, out)}  ${r.total.toFixed(1)} s${r.gpu ? '' : ' (CPU encode: NVENC not found)'}`);
    md.push(`## Short ${i + 1} (${mmss(p.from)}–${mmss(p.to)} of the full video)`, '', `Title: ${p.titleLines.join(' ').replace(/\s+/g, ' ')} #shorts`, '',
      `Description: ${p.opening.split(/(?<=[.!?؟۔।])\s+/u)[0]} Full story: "${full}" on the channel.`, '');
  });
  fs.writeFileSync(path.join(sd, 'shorts.md'), md.join('\n'));
  console.log(`→ ${path.join(sd, 'shorts.md')}`);
}
