#!/usr/bin/env node
/* The free models that make ink story pictures move in 3D (scripts/layers.py). Without them an ink scene still renders,
   only flatter: no cut-out character in front of the set, a guessed depth, a soft fill.

     node ink-models.mjs              what is installed, what is missing, and the sizes
     node ink-models.mjs --install    download the missing ones (about 480 MB; a download, so the user's call)
     node ink-models.mjs --install --birefnet   also the sharper cut-out for small figures (973 MB more)

   They go to CLIFF_LAYER_MODELS or ~/models/<kind>/ and are downloaded once, never again. All run offline on the
   NVIDIA GPU through onnxruntime (CUDA), the CPU only when CUDA is missing. Sources are the models' own publishers. */
import fs from 'node:fs';
import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';

const ROOT = process.env.CLIFF_LAYER_MODELS || path.join(os.homedir(), 'models');
const MODELS = [
  // the same model (skytnt's anime-seg ISNet, Apache-2.0) on Hugging Face and in rembg's GitHub release; the checksum is Hugging Face's
  { file: 'cutout/isnet-anime.onnx', mb: 176, what: 'cuts a drawn character out of the picture', url: 'https://huggingface.co/skytnt/anime-seg/resolve/main/isnetis.onnx',
    mirrors: ['https://github.com/danielgatis/rembg/releases/download/v0.0.0/isnet-anime.onnx'], sha256: 'f15622d853e8260172812b657053460e20806f04b9e05147d49af7bed31a6e99' },
  { file: 'depth/depth-anything-v2-small.onnx', mb: 99, what: 'how far away every pixel is (the 3D set)', url: 'https://huggingface.co/onnx-community/depth-anything-v2-small/resolve/main/onnx/model.onnx' },
  { file: 'inpaint/lama.onnx', mb: 208, what: 'paints the set back in behind the character', url: 'https://huggingface.co/Carve/LaMa-ONNX/resolve/main/lama_fp32.onnx' },
  { file: 'face/yunet.onnx', mb: 0.2, what: 'finds faces, so close-ups land on them', url: 'https://github.com/opencv/opencv_zoo/raw/main/models/face_detection_yunet/face_detection_yunet_2023mar.onnx' },
  { file: 'cutout/birefnet.onnx', mb: 973, what: 'optional: a sharper cut-out for small figures', url: 'https://github.com/danielgatis/rembg/releases/download/v0.0.0/BiRefNet-general-epoch_244.onnx', optional: true },
];
const a = process.argv.slice(2);
const want = MODELS.filter(m => !m.optional || a.includes('--birefnet'));
const have = m => { try { return fs.statSync(path.join(ROOT, m.file)).size > 100000; } catch { return false; } };
for (const m of MODELS) console.log(`${have(m) ? 'OK     ' : 'MISSING'}  ${m.file.padEnd(36)} ${String(m.mb).padStart(5)} MB  ${m.what}`);
const missing = want.filter(m => !have(m));
if (!a.includes('--install')) {
  if (missing.length) console.log(`\n${missing.length} missing (${missing.reduce((n, m) => n + m.mb, 0).toFixed(0)} MB). Downloading them is the user's call: node scripts/ink-models.mjs --install`);
  process.exit(0);
}
// a flaky DNS lookup or a dropped connection is common on home networks: each source is tried up to 3 times, a source
// that crawls (under 60 KB/s after 25 s) hands over to the next one, a cut-short download counts as a failure, a known
// checksum is verified, and one file failing doesn't stop the others. A .lock file (with the process id) stops two
// installers writing the same file.
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function fetchTo(url, part, canSwitch) {
  const ac = new AbortController();
  const r = await fetch(url, { redirect: 'follow', signal: ac.signal });
  if (!r.ok || !r.body) { const e = new Error('HTTP ' + r.status); e.retry = r.status >= 500 || r.status === 429; throw e; }
  const want = +r.headers.get('content-length') || 0;
  const out = fs.createWriteStream(part, { flags: 'wx' });
  await new Promise((res, rej) => { out.once('open', res); out.once('error', rej); });
  const hash = crypto.createHash('sha256'), t0 = Date.now();
  let n = 0, dots = 0, slow = false;
  const watch = canSwitch ? setInterval(() => { const s = (Date.now() - t0) / 1000; if (s > 25 && n / s < 60e3 && (!want || n < want * 0.8)) { slow = true; ac.abort(); } }, 2000) : null;
  try {
    for await (const chunk of r.body) {
      hash.update(chunk);
      if (!out.write(chunk)) await new Promise(res => out.once('drain', res));
      n += chunk.length; while (n > (dots + 1) * 25e6) { dots++; process.stdout.write('.'); }
    }
  } catch (e) { if (slow) { const s = new Error(`too slow (${(n / 1e3 / ((Date.now() - t0) / 1000)).toFixed(0)} KB/s)`); s.next = true; throw s; } throw e; }
  finally { if (watch) clearInterval(watch); await new Promise(res => out.end(res)); }
  if (want && n !== want) { const e = new Error(`cut short: ${(n / 1e6).toFixed(1)} of ${(want / 1e6).toFixed(1)} MB`); e.retry = true; throw e; }
  return { n, sha: hash.digest('hex') };
}
const alive = pid => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
const failed = [];
for (const m of missing) {
  const dst = path.join(ROOT, m.file), part = dst + '.part', lock = dst + '.lock';
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  let pid = 0; try { pid = +fs.readFileSync(lock, 'utf8'); } catch { /* none */ }
  let recent = false; try { recent = Date.now() - fs.statSync(part).mtimeMs < 30000; } catch { /* none */ }
  if ((pid && pid !== process.pid && alive(pid)) || (!pid && recent)) { console.log(`! ${m.file}: another download of it is running in another window (let it finish, or close it and run this again)`); failed.push(m.file); process.exitCode = 1; continue; }
  fs.writeFileSync(lock, String(process.pid));
  const urls = [m.url, ...(m.mirrors || [])];
  let got = null, err = null;
  try {
    for (const [ui, url] of urls.entries()) {
      process.stdout.write(`${ui ? '\n  trying ' : 'downloading '}${m.file} (${m.mb} MB) from ${new URL(url).host} `);
      for (let tryN = 1; tryN <= 3; tryN++) {
        try { fs.rmSync(part, { force: true }); got = await fetchTo(url, part, ui < urls.length - 1); err = null; break; }
        catch (e) {
          err = e; got = null;
          if (e.next || e.retry === false || tryN === 3) break;
          process.stdout.write(`\n  ${e.cause?.code || e.message}; trying again in ${tryN * 5} s `); await sleep(tryN * 5000);
        }
      }
      if (got && m.sha256 && ui === 0 && got.sha !== m.sha256) { err = new Error('checksum does not match (damaged or a different file)'); got = null; }
      // the checksum belongs to the first source only (a mirror's copy may differ byte for byte)
      if (got) { got.checked = !!m.sha256 && ui === 0; break; }
      if (err) process.stdout.write(`\n  ${err.cause?.code || err.message}`);
    }
  } finally { fs.rmSync(lock, { force: true }); }
  if (!got || got.n < 100000) { fs.rmSync(part, { force: true }); console.log(`\n! ${m.file}: ${err ? (err.cause?.code ? err.cause.code + ' (' + (err.cause.hostname || '') + ')' : err.message) : 'only ' + (got?.n || 0) + ' bytes arrived'}`); failed.push(m.file); process.exitCode = 1; continue; }
  fs.renameSync(part, dst); console.log(` ${(got.n / 1e6).toFixed(0)} MB${m.sha256 && got.checked ? ', checksum OK' : ''}`);
}
if (failed.length) console.log(`\n${failed.length} not downloaded (${failed.join(', ')}). The others are in. Run the same command again later to fetch just these; ENOTFOUND or a timeout means the network or DNS dropped, not a bad link.`);
else console.log('\nAll ink models are in.');
