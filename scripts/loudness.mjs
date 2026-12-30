// loudness.mjs: brings a finished mix to its loudness target with ONE volume change for the whole video, then a limiter that
// only touches peaks. ffmpeg's loudnorm rides the volume from moment to moment (its "linear" mode falls back to that
// whenever the peaks are too high for the gain, without saying so), and that lifts the silence planned before a reveal.
//     node scripts/loudness.mjs in.wav out.wav [-14]
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const run = (args, ms) => spawnSync('ffmpeg', ['-nostdin', '-hide_banner', '-y', ...args], { encoding: 'utf8', maxBuffer: 1 << 28, timeout: ms, killSignal: 'SIGKILL' });
const read = log => {                                   // the summary ebur128 prints at the end
  const s = String(log || ''), k = s.lastIndexOf('Summary:'), t = k < 0 ? '' : s.slice(k);
  const n = re => { const m = t.match(re); return m && m[1] !== '-inf' ? +m[1] : -Infinity; };
  return { i: n(/I:\s+(-?[\d.]+|-inf) LUFS/), lra: n(/LRA:\s+(-?[\d.]+|-inf) LU/), tp: n(/Peak:\s+(-?[\d.]+|-inf) dBFS/) };
};
export function measure(file, ms = 600000) {
  const r = run(['-i', file, '-map', '0:a:0', '-af', 'aformat=channel_layouts=stereo,ebur128=peak=true:framelog=quiet', '-f', 'null', '-'], ms);
  if (r.status !== 0) throw new Error('could not measure the loudness: ' + (r.stderr || String(r.error || '')).slice(-300));
  return read(r.stderr);
}
export function master(src, out, { lufs = -14, limit = 0.8, ms = 600000 } = {}) {
  const from = measure(src, ms);
  let gain = from.i > -69 ? Math.max(-30, Math.min(30, lufs - from.i)) : 0, got = null;      // silence stays silence
  for (let pass = 0; pass < 3; pass++) {
    // the limiter shaves peaks, which costs a little loudness: measure and add that back (at most twice, never more than 3 dB)
    const r = run(['-i', src, '-map', '0:a:0', '-af', `aformat=channel_layouts=stereo,volume=${gain.toFixed(2)}dB:precision=float,aresample=192000,alimiter=limit=${limit}:attack=5:release=50:level=false,aresample=48000,ebur128=peak=true:framelog=quiet`, '-ac', '2', '-c:a', 'pcm_s16le', out], ms);
    if (r.status !== 0) throw new Error('could not set the loudness: ' + (r.stderr || String(r.error || '')).slice(-300));
    got = read(r.stderr);
    const miss = lufs - got.i, room = lufs - from.i + 3 - gain;
    if (!(from.i > -69) || !(miss > 0.3) || room < 0.1) break;
    gain += Math.min(miss, room);
  }
  return { from, got, gain };
}
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const [a, b, t] = process.argv.slice(2);
  if (!a || !b) { console.error('usage: node scripts/loudness.mjs in.wav out.wav [-14]'); process.exit(2); }
  const r = master(a, b, { lufs: t ? +t : -14 });
  console.log(`${r.from.i} → ${r.got.i} LUFS, one gain of ${r.gain.toFixed(1)} dB · range ${r.from.lra} → ${r.got.lra} LU · peak ${r.got.tp} dBTP`);
}
