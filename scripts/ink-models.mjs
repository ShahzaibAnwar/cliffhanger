#!/usr/bin/env node
/* The free models that make ink story pictures move in 3D (scripts/layers.py). Without them an ink scene still renders,
   only flatter: no cut-out character in front of the set, a guessed depth, a soft fill.

     node ink-models.mjs              what is installed, what is missing, and the sizes
     node ink-models.mjs --install    download the missing ones (about 480 MB; a download, so the user's call)
     node ink-models.mjs --install --birefnet   also the sharper cut-out for small figures (973 MB more)

   They go to CLIFF_LAYER_MODELS or ~/models/<kind>/ and are downloaded once, never again. All run offline on the
   NVIDIA GPU through onnxruntime (CUDA), the CPU only when CUDA is missing. Sources are the models' own publishers. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = process.env.CLIFF_LAYER_MODELS || path.join(os.homedir(), 'models');
const MODELS = [
  { file: 'cutout/isnet-anime.onnx', mb: 176, what: 'cuts a drawn character out of the picture', url: 'https://github.com/danielgatis/rembg/releases/download/v0.0.0/isnet-anime.onnx' },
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
for (const m of missing) {
  const dst = path.join(ROOT, m.file), part = dst + '.part';
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  process.stdout.write(`downloading ${m.file} (${m.mb} MB) from ${new URL(m.url).host} `);
  const r = await fetch(m.url, { redirect: 'follow' });
  if (!r.ok || !r.body) { console.log(`\n! failed: HTTP ${r.status}`); process.exitCode = 1; continue; }
  const out = fs.createWriteStream(part); let n = 0, dots = 0;
  for await (const chunk of r.body) { out.write(chunk); n += chunk.length; while (n > (dots + 1) * 25e6) { dots++; process.stdout.write('.'); } }
  await new Promise(res => out.end(res));
  if (n < 100000) { fs.rmSync(part, { force: true }); console.log(`\n! ${m.file}: only ${n} bytes arrived`); process.exitCode = 1; continue; }
  fs.renameSync(part, dst); console.log(` ${(n / 1e6).toFixed(0)} MB`);
}
