#!/usr/bin/env node
/* Setup check. Tells you what is installed, what is missing and how to fix it.
     node scripts/doctor.mjs
   Never prints key values: only whether each key is set. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readEnv, loadSettings } from './settings-lib.mjs';
import { gpuPref, pickEncoder } from './gpu.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const WIN = process.platform === 'win32';
const OS = WIN ? 'windows' : process.platform === 'darwin' ? 'mac' : 'linux';
let bad = 0, warn = 0;
const ok = (name, info = '') => console.log(`  ✔ ${name}${info ? '  ' + info : ''}`);
const fail = (name, fix) => { bad++; console.log(`  ✘ ${name}\n      fix: ${fix}`); };
const soft = (name, note) => { warn++; console.log(`  • ${name}  ${note}`); };
const run = (cmd, args) => { const r = spawnSync(cmd, args, { encoding: 'utf8', shell: false }); return r.status === 0 ? (r.stdout || r.stderr || '').trim() : null; };
const INSTALL = {
  ffmpeg: { windows: 'winget install Gyan.FFmpeg', mac: 'brew install ffmpeg', linux: 'sudo apt install ffmpeg' },
  python: { windows: 'winget install Python.Python.3.12', mac: 'brew install python', linux: 'sudo apt install python3 python3-pip' },
};

function listGpus() {
  try {
    if (WIN) return (run('powershell', ['-NoProfile', '-Command', '(Get-CimInstance Win32_VideoController).Name']) || '').split(/\r?\n/).map(x => x.trim()).filter(Boolean);
    if (OS === 'mac') return [...(run('system_profiler', ['SPDisplaysDataType']) || '').matchAll(/Chipset Model:\s*(.+)/g)].map(m => m[1].trim());
    return (run('sh', ['-c', 'lspci | grep -iE "vga|3d|display"']) || '').split('\n').map(l => l.replace(/^.*?:\s*/, '').trim()).filter(Boolean);
  } catch { return []; }
}

export function pythonCmd() {
  if (process.env.PYTHON) return process.env.PYTHON;
  for (const c of WIN ? ['python', 'py', 'python3'] : ['python3', 'python']) if (run(c, ['--version'])?.startsWith('Python 3')) return c;
  return null;
}

async function main() {
  console.log(`Cliffhanger setup check (${OS}, node ${process.versions.node})\n\nRequired`);
  const major = +process.versions.node.split('.')[0];
  major >= 18 ? ok('Node.js', process.versions.node) : fail(`Node.js ${process.versions.node} is too old`, 'install Node 18 or newer from https://nodejs.org');

  for (const b of ['ffmpeg', 'ffprobe']) {
    const v = run(b, ['-version']);
    v ? ok(b, v.split('\n')[0].split(' ').slice(0, 3).join(' ')) : fail(`${b} not found on PATH`, INSTALL.ffmpeg[OS]);
  }

  const py = pythonCmd();
  if (!py) fail('Python 3 not found', INSTALL.python[OS]);
  else {
    ok('Python', `${run(py, ['--version'])} (${py})`);
    run(py, ['-c', 'import edge_tts']) !== null ? ok('edge-tts (free voices)') : fail('edge-tts Python package missing', `${py} -m pip install edge-tts`);
  }

  let chromium = null;
  try { ({ chromium } = await import('playwright-core')); ok('playwright-core'); }
  catch { fail('playwright-core not installed', `cd "${HERE}" && npm install`); }

  if (chromium) {
    const tries = [];
    if (process.env.CHROME_PATH) tries.push(['CHROME_PATH', { executablePath: process.env.CHROME_PATH }]);
    tries.push(['bundled Chromium', {}], ['Google Chrome', { channel: 'chrome' }], ['Microsoft Edge', { channel: 'msedge' }], ['Chromium', { channel: 'chromium' }]);
    let found = null;
    for (const [name, o] of tries) {
      try { const b = await chromium.launch(o); await b.close(); found = name; break; } catch { /* next */ }
    }
    found ? ok('Browser for rendering', found) : fail('No browser Playwright can launch', 'install Google Chrome, or run: npx playwright-core install chromium   (or set CHROME_PATH)');
  }

  console.log('\nRendering (GPU first: dedicated GPU → integrated graphics → CPU)');
  const gpus = listGpus();
  if (gpus.length) gpus.forEach(g => ok('Graphics', g)); else soft('Graphics', 'could not list graphics hardware');
  if (run('ffmpeg', ['-version'])) {
    const pref = gpuPref(loadSettings()), enc = pickEncoder(false, pref);
    const tier = /nvenc|amf|videotoolbox/.test(enc.name) ? 'dedicated GPU' : /qsv|vaapi|_mf/.test(enc.name) ? 'integrated graphics' : 'CPU';
    (tier === 'CPU' && pref !== 'off' ? soft : ok)('Video encoder', `${enc.name} (${tier})`);
    for (const w of enc.why) {
      const fix = /minimum required nvidia driver/i.test(w) ? 'update the NVIDIA driver (nvidia.com/drivers), then run the doctor again' : 'update the graphics driver';
      soft('Skipped ' + w.split(':')[0], `${w.split(':').slice(1).join(':').trim()}  → ${fix}`);
    }
    const cpus = os.cpus().length;
    ok('Parallel capture', `${Math.max(2, Math.min(8, Math.floor(cpus / 3)))} tabs by default (${cpus} CPU threads; render.workers to change)`);
  }

  console.log('\nOptional');
  const k = n => !!readEnv(n);
  k('ELEVENLABS_API_KEY') ? ok('ElevenLabs key', 'set') : soft('ElevenLabs key', 'not set: free Edge voices will be used');
  k('CLOUDFLARE_ACCOUNT_ID') && k('CLOUDFLARE_API_TOKEN') ? ok('Cloudflare Workers AI', 'set (free AI illustrations)') : soft('Cloudflare Workers AI', 'not set: hand-drawn art only');
  k('GEMINI_API_KEY') ? ok('Gemini key', 'set (images need billing)') : soft('Gemini key', 'not set (optional)');
  {
    const { sdxlPaths } = await import('./imagegen.mjs');
    const sp = sdxlPaths(loadSettings().images || {});
    if (!sp.ok) soft('Local SDXL', 'not installed (optional: free, unlimited AI images on an NVIDIA GPU)');
    else {
      const cu = run(sp.python, ['-c', 'import glob,os,sys\nfor d in glob.glob(os.path.join(sys.prefix,"Lib","site-packages","nvidia","*","bin")):\n  os.add_dll_directory(d)\nimport torch,diffusers;print(torch.cuda.is_available(), diffusers.__version__)']);
      cu && /^True/.test(cu) ? ok('Local SDXL', `model found, CUDA ready (diffusers ${cu.split(' ')[1]}): GPU only`) : soft('Local SDXL', `model found, but ${cu ? 'PyTorch sees no CUDA GPU' : 'the GPU Python has no torch/diffusers'}: it won't run (never on the CPU)`);
    }
  }
  const ytv = run('yt-dlp', ['--version']);
  ytv ? ok('yt-dlp', `${ytv.trim()} (outliers.mjs: what's working in a niche)`) : soft('yt-dlp', 'not found: only outliers.mjs needs it (pip install -U yt-dlp)');

  const s = loadSettings();
  const voices = s.voice?.elevenlabs?.voices || [];
  fs.existsSync(path.join(ROOT, 'settings.json')) ? ok('settings.json', `${voices.length} saved voice(s)`) : soft('settings.json', 'not created yet: run node scripts/settings.mjs');

  const gitDir = fs.existsSync(path.join(ROOT, '.git'));
  if (gitDir) {
    const hooks = run('git', ['-C', ROOT, 'config', 'core.hooksPath']);
    hooks === '.githooks' ? ok('Secret guard (pre-commit hook)', 'on') : soft('Secret guard (pre-commit hook)', 'off: run  git config core.hooksPath .githooks');
  }

  console.log(`\n${bad ? `${bad} problem(s) to fix` : 'Ready to make reels'}${warn ? ` · ${warn} optional item(s)` : ''}`);
  process.exit(bad ? 1 : 0);
}

// true when this file was run directly (also through a symlink/junction, e.g. ~/.claude/skills/cliffhanger)
function isMainModule(url) {
  try { return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(url)); } catch { return false; }
}
if (process.argv[1] && isMainModule(import.meta.url)) main();
