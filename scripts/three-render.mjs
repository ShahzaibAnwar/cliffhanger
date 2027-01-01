#!/usr/bin/env node
/* 3D for reels: renders a three.js page to a PNG still (transparent unless --bg) or, with --video, to an MP4 clip,
   frame-exact on the NVIDIA GPU. For surfaces, depth, glow and macro views that 2D drawings do badly.

     node three-render.mjs <page.html | @three/<template>> <out.png|out.mp4> [--video <seconds>] [--fps 30]
                           [--w 1080] [--h 1080] [--bg 0D1230] [--set k=v,k=v]

   Templates (assets/three/; each lists its options at the top):
     skin   goosebump skin close-up        (--set raised=0; in a clip the bumps rise and the hairs stand up)
     cells  red blood cells                (--set n=20,color=7FB3D5; in a clip they drift and turn)
     nerve  a signal racing along a nerve  (--set color=FFD27A,pulses=2; glowing, for dark scenes)
   In reel.json a clip is just art: { "type": "art", "three": "@three/nerve", "set": { "pulses": 3 }, "svg_file": "@lib/neuron.svg" }
   (render.mjs renders it once at the scene's length and caches it in <project>/art/three/; the drawing is the fallback).

   --bg     background colour (hex, no #). Stills are transparent without it; on dark scenes render on the paper colour
            (F1EBDF) with "feather": true, since dark details vanish on a transparent PNG over a dark page.
   --set    query parameters for the page. light=studio on cells and skin: realistic light (soft shadows, reflections).

   three.js is not a dependency of the skill: it is looked up in scripts/node_modules, the global npm folder and
   ~/node_modules. If none has it, installing it is a download (the user's call):  cd scripts && npm install three

   A page of your own: an importmap {"three": "__THREE__", "three/addons/": "__THREE_ADDONS__"} (filled in here);
   read w, h, bg (and t for a still) from the query string; WebGLRenderer({ preserveDrawingBuffer: true,
   powerPreference: 'high-performance' }); define window.renderAt(t) that draws the frame at t seconds and nothing
   else (no clocks, seeded randomness: the same t gives the same frame, so re-renders match); set window.sceneReady =
   true when loaded. Light from the upper left like the drawings. Bloom (UnrealBloomPass) suits dark scenes only. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { pathToFileURL, fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf('--' + n); return i >= 0 ? args[i + 1] : d; };
const valued = ['--w', '--h', '--bg', '--set', '--video', '--fps'];
const skip = new Set(valued.flatMap(o => { const i = args.indexOf(o); return i >= 0 ? [args[i + 1]] : []; }));
const [src, out] = args.filter(a => !a.startsWith('--') && !skip.has(a));
if (!src || !out) { console.error('usage: node three-render.mjs <page.html|@three/skin> <out.png|out.mp4> [--video 5] [--fps 30] [--w 1080] [--h 1080] [--bg F1EBDF] [--set k=v,...]'); process.exit(1); }

function findThree() {
  const tries = [];
  try { tries.push(path.dirname(createRequire(path.join(HERE, 'x.js')).resolve('three/package.json'))); } catch { /* not local */ }
  const g = spawnSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['root', '-g'], { encoding: 'utf8', shell: process.platform === 'win32' });
  if (g.status === 0 && g.stdout.trim()) tries.push(path.join(g.stdout.trim(), 'three'));
  tries.push(path.join(os.homedir(), 'node_modules', 'three'));
  for (const t of tries) { const m = path.join(t, 'build', 'three.module.js'); if (fs.existsSync(m)) return { dir: t, module: m, addons: path.join(t, 'examples', 'jsm') }; }
  return null;
}
const three = findThree();
if (!three) {
  console.error('three.js is not installed (looked in scripts/node_modules, the global npm folder and ~/node_modules).\n' +
    'Installing it is a download, so ask the user first; then:  cd "' + HERE + '" && npm install three');
  process.exit(2);
}

const page = src.startsWith('@three/') ? path.join(path.dirname(HERE), 'assets', 'three', src.slice(7).replace(/\.html$/, '') + '.html') : path.resolve(src);
if (!fs.existsSync(page)) { console.error('no such page: ' + page); process.exit(1); }
const video = opt('video') != null ? parseFloat(opt('video')) : null, fps = parseInt(opt('fps', '30'), 10);
const W = parseInt(opt('w', video ? '1080' : '1200'), 10), H = parseInt(opt('h', video ? '1080' : '800'), 10);
const tmpDir = path.join(path.dirname(HERE), 'sfx-cache', 'three'); fs.mkdirSync(tmpDir, { recursive: true });
const tmp = path.join(tmpDir, path.basename(page));      // next to nothing else: the page's own relative files stay beside the original
const addonsUrl = pathToFileURL(three.addons).href.replace(/\/?$/, '/');
fs.writeFileSync(tmp, fs.readFileSync(page, 'utf8').split('__THREE_ADDONS__').join(addonsUrl).split('__STUDIO__').join(pathToFileURL(path.join(path.dirname(HERE), 'assets', 'three', 'studio.js')).href).split('__THREE__').join(pathToFileURL(three.module).href));

const q = new URLSearchParams({ w: String(W), h: String(H) });
if (opt('bg')) q.set('bg', opt('bg').replace(/^#/, ''));
if (video != null) q.set('clip', '1');          // pages can animate only in a clip (a still shows the end state)
for (const kv of String(opt('set', '')).split(',').filter(Boolean)) { const [k, ...v] = kv.split('='); q.set(k.trim(), v.join('=').trim()); }

const { chromium } = await import('playwright-core');
// --force_high_performance_gpu: without it ANGLE may pick the integrated GPU on a laptop (twice as slow)
const launchArgs = ['--allow-file-access-from-files', '--ignore-gpu-blocklist', '--force_high_performance_gpu', '--enable-gpu-rasterization', '--enable-unsafe-swiftshader', ...(process.platform === 'win32' ? ['--use-angle=d3d11'] : [])];
let browser; for (const o of [{}, { channel: 'chrome' }, { channel: 'msedge' }]) { try { browser = await chromium.launch({ ...o, args: launchArgs }); break; } catch { /* next */ } }
if (!browser) { console.error('could not start a browser (run: node scripts/doctor.mjs)'); process.exit(1); }
const p = await browser.newPage({ viewport: { width: W, height: H } });
const errors = [];
p.on('pageerror', e => errors.push(e.message));
p.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
await p.goto(pathToFileURL(tmp).href + '?' + q.toString());
try { await p.waitForFunction(() => window.sceneReady === true || document.title === 'done' || document.title.startsWith('error'), null, { timeout: 30000 }); }
catch { errors.push('the page never set window.sceneReady = true (or document.title = "done")'); }
const title = await p.title();
const ready = await p.evaluate(() => window.sceneReady === true || document.title === 'done');
if (!ready || title.startsWith('error')) { await browser.close(); console.error('three.js page failed: ' + [title, ...errors].filter(Boolean).join(' | ')); process.exit(1); }
const gpu = await p.evaluate(() => {        // which GPU drew it (a laptop may fall back to the integrated one)
  const gl = document.createElement('canvas').getContext('webgl'); const d = gl && gl.getExtension('WEBGL_debug_renderer_info');
  return d ? String(gl.getParameter(d.UNMASKED_RENDERER_WEBGL)).replace(/^ANGLE \((.*)\)$/, '$1').replace(/\s*Direct3D.*$/, '').replace(/,\s*$/, '') : '';
});
if (/intel|swiftshader|basic render/i.test(gpu) && /nvidia|geforce|rtx/i.test(spawnSync('nvidia-smi', ['-L'], { encoding: 'utf8' }).stdout || '')) console.warn(`! three.js drew on "${gpu}", not the NVIDIA GPU`);
fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });

if (video == null) {                                          // ---- a still ----
  const tt = parseFloat(q.get('t') || '0');
  await p.evaluate(t => { if (typeof window.renderAt === 'function') window.renderAt(t); }, tt);
  await p.screenshot({ path: path.resolve(out), omitBackground: !opt('bg') });
  await browser.close();
  if (errors.length) console.warn('! page messages: ' + errors.join(' | '));
  console.log(path.resolve(out) + (gpu ? '  · ' + gpu : ''));
  process.exit(0);
}

// ---- a clip: renderAt(t) per frame, PNGs streamed to the encoder (NVENC when it works here, else x264) ----
if (!(await p.evaluate(() => typeof window.renderAt === 'function'))) { await browser.close(); console.error('--video needs window.renderAt(t) in the page'); process.exit(1); }
const nv = spawnSync('ffmpeg', ['-nostdin', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=256x256:d=0.1', '-c:v', 'h264_nvenc', '-f', 'null', '-'], { encoding: 'utf8' }).status === 0;
const codec = nv ? 'h264_nvenc' : 'libx264 (NVENC unavailable)';
// written beside the clip and renamed when it is whole: a render stopped half-way must not leave a broken clip in the cache
const part = path.resolve(out).replace(/(\.\w+)$/, '.part$1');
const ff = spawn('ffmpeg', ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-f', 'image2pipe', '-c:v', 'png', '-framerate', String(fps), '-i', '-',
  ...(nv ? ['-c:v', 'h264_nvenc', '-preset', 'p6', '-tune', 'hq', '-rc', 'vbr', '-cq', '18', '-b:v', '0'] : ['-c:v', 'libx264', '-crf', '18', '-preset', 'medium']),
  '-pix_fmt', 'yuv420p', '-movflags', '+faststart', part], { stdio: ['pipe', 'ignore', 'pipe'] });
let ffErr = ''; ff.stderr.on('data', d => { ffErr += d; });
ff.stdin.on('error', () => { /* encoder quit: reported below */ });
let ffClosed = false; ff.once('close', () => { ffClosed = true; });
const drained = () => new Promise(r => {           // wait for the pipe, or for the encoder to quit (no listener build-up)
  if (ffClosed) return r();
  const done = () => { ff.stdin.off('drain', done); ff.off('close', done); r(); };
  ff.stdin.once('drain', done); ff.once('close', done);
});
const n = Math.max(1, Math.round(video * fps)), t0 = Date.now();
for (let i = 0; i < n; i++) {
  const url = await p.evaluate(t => { window.renderAt(t); return document.querySelector('canvas').toDataURL('image/png'); }, i / fps);
  if (ffClosed) break;
  if (!ff.stdin.write(Buffer.from(url.slice(url.indexOf(',') + 1), 'base64'))) await drained();
}
const capture = (Date.now() - t0) / 1000;
await browser.close();
ff.stdin.end(); const code = ffClosed ? ff.exitCode : (await once(ff, 'close'))[0];
if (code !== 0) { fs.rmSync(part, { force: true }); console.error('encode failed: ' + ffErr.slice(-300)); process.exit(1); }
fs.renameSync(part, path.resolve(out));
if (errors.length) console.warn('! page messages: ' + errors.join(' | '));
console.log(`${path.resolve(out)}  · ${n} frames, ${video}s @ ${fps}fps, ${W}x${H} · ${codec} · capture ${capture.toFixed(1)}s${gpu ? ' · ' + gpu : ''}`);
