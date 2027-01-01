// pieces.mjs: keeps a finished render in 2-second pieces, so the next render draws only the pieces that changed.
//
// Before drawing, every frame is laid out (not painted, under a millisecond each) and what is on screen is fingerprinted:
// the page's visible content, the contents of each picture and clip it shows, and each clip's position (engine.js
// __look). A piece is named by the fingerprint of its frames plus everything else that decides the pixels: styles, fonts,
// size, frame rate, browser, GPU and encoder settings. Same name = same picture, so the piece is reused; anything else is
// drawn again. A piece whose content can't be read for certain (a picture from the web, a missing file) has no name and
// is always drawn. Finished pieces are kept as they are written, so a render that was stopped carries on where it was.
import { createHash } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import path from 'node:path';

const VERSION = 1;                     // raise it when capture itself changes the picture
const SECONDS = 2, MAX_RUN = 600;      // pieces per encoder process
const sha = (...x) => { const h = createHash('sha256'); for (const s of x) h.update(s).update('\0'); return h.digest('hex').slice(0, 32); };
const IDR = { h264_nvenc: ['-forced-idr', '1'], libx264: [] };     // encoders known to start a piece on a clean frame

export const canReuse = encoder => Object.keys(IDR).some(k => encoder.args.includes(k));

const seenFiles = new Map();           // file URL → hash of its contents (null: unreadable)
function fileHash(url) {
  if (!seenFiles.has(url)) {
    let v = null;
    try { const h = createHash('sha256'), fd = fs.openSync(fileURLToPath(url.replace(/&amp;/g, '&').replace(/[?#].*$/, '')), 'r'), b = Buffer.alloc(1 << 20);
      try { for (let n; (n = fs.readSync(fd, b, 0, b.length, null)) > 0;) h.update(b.subarray(0, n)); } finally { fs.closeSync(fd); }
      v = h.digest('hex'); } catch { /* unreadable: the piece is drawn every time */ }
    seenFiles.set(url, v);
  }
  return seenFiles.get(url);
}

// → [{ i, f0, n, key }]; key null = always draw
export async function planPieces({ pages, nFrames, fps, common, firstFrame }) {
  const size = Math.round(fps * SECONDS), out = [];
  for (let f = 0, i = 0; f < nFrames; f += size, i++) out.push({ i, f0: f, n: Math.min(size, nFrames - f), key: null });
  const base = sha(String(VERSION), JSON.stringify(common));
  let next = 0;
  await Promise.all(pages.map(async pg => {
    while (next < out.length) {
      const batch = out.slice(next, next += 8);
      const looks = await pg.evaluate(([list, rate]) => window.__look(list, rate), [batch.map(p => [p.f0, p.n]), fps]);
      batch.forEach((p, k) => {
        const l = looks[k], files = l.files.map(u => [u, fileHash(u)]);
        if (l.unsure || files.some(x => !x[1])) return;
        p.key = sha(base, l.hash, ...files.flatMap(x => x[1]), p.f0 === 0 && firstFrame ? sha(firstFrame) : '');
      });
    }
  }));
  return out;
}

export class PieceStore {
  constructor(dir, fresh) { this.dir = dir; fs.mkdirSync(dir, { recursive: true });
    const busy = f => { try { process.kill(+f.split('-')[1], 0); return true; } catch (e) { return e.code === 'EPERM'; } };      // another render of this project, still going
    for (const f of fs.readdirSync(dir)) if (f.startsWith('run-') ? !busy(f) : fresh) try { fs.rmSync(path.join(dir, f), { recursive: true, force: true }); } catch { /* in use: left for the next render */ } }
  file(key) { return path.join(this.dir, key + '.mp4'); }
  has(p) { if (!p.key) return false; try { return fs.statSync(this.file(p.key)).size > 200; } catch { return false; } }

  // one encoder process for a run of neighbouring pieces; each piece is filed under its name as soon as it is complete
  openRun(pieces, fps, encoder) {
    const size = pieces[0].n, tmp = fs.mkdtempSync(path.join(this.dir, `run-${process.pid}-`)), list = path.join(tmp, 'list.txt');
    const cuts = pieces.slice(1).map((_, k) => (k + 1) * size).join(',') || String(size * 2);
    const idr = IDR[Object.keys(IDR).find(k => encoder.args.includes(k))];
    const proc = spawn('ffmpeg', ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-f', 'image2pipe', '-c:v', 'mjpeg', '-framerate', String(fps), '-i', '-',
      ...encoder.args, ...idr, '-force_key_frames', `expr:eq(mod(n,${size}),0)`, '-f', 'segment', '-segment_frames', cuts, '-reset_timestamps', '1',
      '-segment_list', list, '-segment_list_type', 'flat', path.join(tmp, '%05d.mp4')], { stdio: ['pipe', 'inherit', 'inherit'] });
    let filed = 0;
    const file = () => { let done = []; try { done = fs.readFileSync(list, 'utf8').split('\n').filter(l => /\.mp4$/.test(l.trim())); } catch { /* none yet */ }
      for (; filed < done.length && filed < pieces.length; filed++) { const p = pieces[filed]; p.path = p.key ? this.file(p.key) : path.join(this.dir, `once-${p.i}.mp4`);
        fs.renameSync(path.join(tmp, path.basename(done[filed].trim())), p.path); } };
    return { stdin: proc.stdin, file, close: async () => {
      const over = once(proc, 'close'); proc.stdin.end(); const [code] = await over; file();
      if (code !== 0 || filed !== pieces.length) throw new Error(`the video encoder stopped early (exit ${code}, ${filed} of ${pieces.length} pieces written)`);
      fs.rmSync(tmp, { recursive: true, force: true });
    } };
  }

  // joins the pieces without re-encoding, then checks that every frame is there and evenly spaced
  join(pieces, out, fps, nFrames) {
    const list = path.join(this.dir, 'join.txt');
    fs.writeFileSync(list, pieces.map(p => `file '${path.resolve(p.path || this.file(p.key)).replace(/\\/g, '/').replace(/'/g, "'\\''")}'\nduration ${(p.n / fps).toFixed(6)}`).join('\n') + '\n');
    const r = spawnSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', '-video_track_timescale', String(fps * 512), '-movflags', '+faststart', out], { encoding: 'utf8' });
    if (r.status !== 0) return 'joining failed: ' + (r.stderr || '').trim().split('\n')[0];
    const q = spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'v', '-show_entries', 'packet=pts_time', '-of', 'csv=p=0', out], { encoding: 'utf8', maxBuffer: 256 << 20 });
    const ts = (q.stdout || '').split(/\s+/).map(parseFloat).filter(Number.isFinite).sort((a, b) => a - b);
    if (ts.length !== nFrames) return `the joined video has ${ts.length} frames instead of ${nFrames}`;
    const bad = ts.findIndex((t, k) => Math.abs(t - ts[0] - k / fps) > 0.3 / fps);
    return bad < 0 ? null : `frame ${bad} is out of place in the joined video`;
  }

  // keeps what this render and the one before it used (going back to the last version is then quick too)
  prune(kind, pieces) {
    const mf = path.join(this.dir, 'used.json'); let used = {}; try { used = JSON.parse(fs.readFileSync(mf, 'utf8')); } catch { /* first render */ }
    const now = pieces.map(p => p.key).filter(Boolean);
    let free = Infinity; try { const s = fs.statfsSync(this.dir); free = s.bavail * s.bsize; } catch { /* unknown */ }
    used[kind] = [now, ...(used[kind] || []).filter(g => g.join() !== now.join())].slice(0, free < 10 * 2 ** 30 ? 1 : 2);
    fs.writeFileSync(mf, JSON.stringify(used));
    const keep = new Set(Object.values(used).flat(2));
    for (const f of fs.readdirSync(this.dir)) if (f.endsWith('.mp4') && !keep.has(f.slice(0, -4))) fs.rmSync(path.join(this.dir, f), { force: true });
  }
  drop(pieces) { for (const p of pieces) try { fs.rmSync(p.path || this.file(p.key), { force: true }); } catch { /* gone */ } }
}
export { MAX_RUN };
