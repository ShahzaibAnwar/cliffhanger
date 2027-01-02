#!/usr/bin/env node
/* Is every word still clear? Turns the speech of the finished video back into text and does the same with the voice alone.
   A word heard in the voice alone but not in the finished video is covered by music or an effect.

     node heard.mjs <project> [video.mp4]        render.mjs also does this after a full render, when a transcriber is set up

   The skill brings no transcriber. Set one you have:  node settings.mjs set audio.transcriber "<command>"
   {file} {lang} {out} are filled in; the command must write <name>.json into {out} with "segments" that have "words"
   (openai-whisper's format). Example:  whisper {file} --language {lang} --output_dir {out} --output_format json --word_timestamps True
   It says nothing about pronunciation: a transcriber writes the right word even when it is said oddly. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { loadSettings } from './settings-lib.mjs';

export const plain = w => String(w).toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, '').replace(/[يى]/g, 'ی').replace(/ك/g, 'ک').replace(/[ةۂۃ]/g, 'ہ').replace(/[أإآ]/g, 'ا');
export function alike(a, b) {                // spelled a little differently still counts as heard
  if (a === b) return true; const n = a.length, m = b.length; if (!n || !m || Math.abs(n - m) > 2) return false;
  let p = Array.from({ length: m + 1 }, (_, j) => j); for (let i = 1; i <= n; i++) { const c = [i]; for (let j = 1; j <= m; j++) c[j] = Math.min(p[j] + 1, c[j - 1] + 1, p[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); p = c; }
  return p[m] <= Math.max(1, Math.floor(Math.max(n, m) * 0.34));
}
// words of a (the voice alone) with no partner in b (the finished video), close in time; joined or split words count as heard
export function missing(a, b, near = 1.2) {
  const B = b.map(w => ({ ...w, p: plain(w.w) })).filter(w => w.p), out = [];
  for (const w of a) { const p = plain(w.w); if (p.length < 2) continue; const close = B.filter(x => x.e > w.s - near && x.s < w.e + near), all = close.map(x => x.p).join('');
    if (!close.some(x => alike(p, x.p)) && !all.includes(p)) out.push(w); }
  return out;
}
export function transcribe(file, lang, cmd) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'heard-'));
  try {
    // no shell: the command is split first, so nothing in a file name or language code can become a command of its own
    if (!/^[a-z]{2,3}$/i.test(lang)) throw new Error('not a language code: ' + String(lang).slice(0, 20));
    const argv = (cmd.match(/"[^"]*"|\S+/g) || []).map(a => a.replace(/^"|"$/g, '').replaceAll('{file}', () => file).replaceAll('{lang}', () => lang).replaceAll('{out}', () => dir)); if (!argv.length) throw new Error('the transcriber command is empty');
    const r = spawnSync(argv[0], argv.slice(1), { encoding: 'utf8', timeout: 15 * 60000, maxBuffer: 1 << 26 });
    const f = path.join(dir, path.basename(file).replace(/\.\w+$/, '.json')); if (r.status !== 0 || !fs.existsSync(f)) throw new Error(String(r.stderr || r.error || 'no result file').trim().split('\n').pop().slice(0, 160));
    return (JSON.parse(fs.readFileSync(f, 'utf8')).segments || []).flatMap(s => s.words || []).map(w => ({ w: String(w.word ?? w.w).trim(), s: +w.start, e: +w.end }));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
// clips: [{ file, at }] the voice clips and when they start
export function check({ video, clips, lang, cmd, total }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'voice-')), voice = path.join(dir, 'voice.wav');
  try {
    const g = clips.map((c, i) => `[${i}:a]${c.cut ? `atrim=start=${c.cut[0]}:end=${c.cut[1]},asetpts=PTS-STARTPTS,` : ''}aresample=16000,aformat=channel_layouts=mono,adelay=${Math.round(c.at * 1000)}[v${i}]`).join(';') + `;${clips.map((_, i) => `[v${i}]`).join('')}amix=inputs=${clips.length}:normalize=0:dropout_transition=0[o]`, script = path.join(dir, 'g.txt'); fs.writeFileSync(script, g);
    const go = o => spawnSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', ...clips.flatMap(c => ['-i', c.file]), o, script, '-map', '[o]', '-t', String(total), voice], { encoding: 'utf8' });
    let r = go('-/filter_complex'); if (r.status !== 0) r = go('-filter_complex_script'); if (r.status !== 0) throw new Error(String(r.stderr).slice(-200));
    const a = transcribe(voice, lang, cmd), b = transcribe(video, lang, cmd); return { voice: a.length, final: b.length, covered: missing(a, b) };
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
export function report(r) {
  if (!r.voice) return ['voice check: the transcriber heard no words, so nothing was compared'];
  if (!r.covered.length) return [`voice check: all ${r.voice} words are still heard in the finished video`];
  const t = x => `${Math.floor(x / 60)}:${(x % 60).toFixed(1).padStart(4, '0')}`, runs = []; for (const w of r.covered) { const l = runs[runs.length - 1]; if (l && w.s - l.e < 1.2) { l.w.push(w.w); l.e = w.e; } else runs.push({ s: w.s, e: w.e, w: [w.w] }); }
  const few = r.covered.length <= Math.max(1, r.voice * 0.01);
  return [`${few ? 'voice check:' : '! voice check:'} ${r.covered.length} of ${r.voice} words are not heard in the finished video${few ? ' (may just be the transcriber)' : ': music or an effect covers them. Lower it there:'}`, ...runs.slice(0, 12).map(x => `   - ${t(x.s)} "${x.w.join(' ')}"`)];
}
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const [proj, file] = process.argv.slice(2), cmd = loadSettings().audio?.transcriber;
  if (!proj) { console.error('usage: node heard.mjs <project> [video.mp4]'); process.exit(2); }
  if (!cmd) { console.error('no transcriber is set: node settings.mjs set audio.transcriber "<command with {file} {lang} {out}>"'); process.exit(2); }
  const P = path.resolve(proj), plan = path.join(P, 'build', 'heard.json'); if (!fs.existsSync(plan)) { console.error('render the video once first (build/heard.json is missing)'); process.exit(2); }
  const o = JSON.parse(fs.readFileSync(plan, 'utf8')); console.log(report(check({ ...o, clips: o.clips.map(c => ({ ...c, file: path.resolve(P, c.file) })), video: file ? path.resolve(file) : path.resolve(P, o.video), cmd })).join('\n'));
}
