#!/usr/bin/env node
/* Smoke test: no API keys, no network calls to paid services.
     node scripts/test.mjs      (or: cd scripts && npm test)
     node scripts/test.mjs --only "clip|jump"     only the tests whose name matches (a pattern)
   1. every script parses   2. settings and reel examples are valid JSON   3. character references resolve
   4. the component gallery renders one still per scene with no page errors */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { pythonCmd } from './doctor.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
let failed = 0;
const only = process.argv.indexOf('--only'), ONLY = only > 0 && process.argv[only + 1] ? new RegExp(process.argv[only + 1], 'i') : null;
const t = (name, fn) => {
  if (ONLY && !ONLY.test(name)) return;
  const good = r => console.log(`  ✔ ${name}${r ? '  ' + r : ''}`), bad = e => { failed++; console.log(`  ✘ ${name}\n      ${String(e.message || e).split('\n').slice(0, 6).join('\n      ')}`); };
  try { const r = fn(); if (r?.then) return r.then(good, bad); good(r); } catch (e) { bad(e); }      // async tests: await t(…)
};
const sh = (cmd, args, opts = {}) => {
  const r = spawnSync(cmd, args, { encoding: 'utf8', cwd: ROOT, maxBuffer: 64 << 20, ...opts });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')} → exit ${r.status}\n${(r.stderr || r.stdout || '').slice(-800)}`);
  return r.stdout;
};

console.log('Cliffhanger smoke test');

t('scripts parse', () => {
  const files = fs.readdirSync(HERE).filter(f => f.endsWith('.mjs'));
  for (const f of files) sh(process.execPath, ['--check', path.join(HERE, f)]);
  sh(process.execPath, ['--check', path.join(HERE, 'engine', 'engine.js')]);
  const py = pythonCmd();
  if (py) for (const f of ['voiceover.py', 'sdxl.py', 'emphasis.py']) sh(py, ['-c', `import ast,sys; ast.parse(open(sys.argv[1], encoding='utf-8').read())`, path.join(HERE, f)]);
  return `${files.length} node scripts + engine${py ? ' + voiceover.py, sdxl.py' : ''}`;
});

t('JSON files are valid', () => {
  const list = ['settings.example.json', 'examples/hypnic-jerk/reel.json', 'examples/component-gallery/reel.json'];
  for (const f of list) JSON.parse(fs.readFileSync(path.join(ROOT, f), 'utf8'));
  return list.length + ' files';
});

t('art library SVGs are well-formed', () => {
  const dir = path.join(ROOT, 'assets', 'art'), svgs = fs.readdirSync(dir).filter(f => f.endsWith('.svg'));
  for (const f of svgs) { const s = fs.readFileSync(path.join(dir, f), 'utf8'); if (!/^\s*<svg[\s>]/.test(s) || !/<\/svg>\s*$/.test(s)) throw new Error(f + ' is not a complete <svg>'); }
  return svgs.length + ' drawings';
});

t('scripts run through a linked install (~/.claude/skills is usually a link)', () => {
  const link = path.join(os.tmpdir(), `cliff-link-${process.pid}`);
  try { fs.unlinkSync(link); } catch { /* none left over */ }       // unlink only: never delete through a link
  fs.symlinkSync(ROOT, link, process.platform === 'win32' ? 'junction' : 'dir');
  try {
    const out = sh(process.execPath, [path.join(link, 'scripts', 'imagegen.mjs'), '--styles']);
    if (!/engraving/.test(out)) throw new Error('imagegen.mjs printed nothing when run through a link');
    const sf = sh(process.execPath, [path.join(link, 'scripts', 'sfx.mjs')]);
    if (!/whoosh/.test(sf)) throw new Error('sfx.mjs printed nothing when run through a link');
    return 'imagegen, sfx respond';
  } finally { try { fs.unlinkSync(link); } catch { /* gone */ } }
});

const { makeCharacterResolver, resolveGenerated } = await import('./imagegen.mjs');
t('character references (offline)', () => {
  const proj = fs.mkdtempSync(path.join(os.tmpdir(), 'cliff-test-'));
  try {
    const chars = { hero: { look: 'man with a grey beard, blue coat' } };
    const who = makeCharacterResolver(chars, proj, {});
    const a = who({ spec: { image_prompt: 'standing', character: 'hero' }, theme: 'paper' });
    if (!a.image_prompt.includes('grey beard')) throw new Error('look was not added to the prompt');
    if (a.image_ref) throw new Error('the first image must not have a reference');
    const scenes = [{ id: 'x', theme: 'paper', visual: { type: 'art', image_prompt: 'nothing generated yet', svg_file: '@lib/heart.svg' } }];
    const missing = resolveGenerated(scenes, proj, { provider: 'off' }, chars);
    if (missing.length !== 1) throw new Error('missing image was not reported');
    return 'look added, first image is the anchor, fallback kept';
  } finally { fs.rmSync(proj, { recursive: true, force: true }); }
});

const { prepare } = await import('./photos.mjs');
const { findSound } = await import('./sfx.mjs');
const tmpProj = fs.mkdtempSync(path.join(os.tmpdir(), 'cliff-media-'));
const { alignWords } = await import('./align.mjs');
t('captions keep the script words when vo_tts differs', () => {
  const mk = s => s.split(' ').map((w, i) => ({ w, s: i, e: i + 0.9 }));
  const cases = [['In 2007, they flew.', 'IN TWO THOUSAND SEVEN they flew.', 'In|2007,|they|flew.', [1, 3.9]],
    ['This is WonderByte.', 'This is Wonder Byte.', 'This|is|WonderByte.', [2, 3.9]],
    ['NASA flew it on Foton-M3.', 'Nasa flew it on Foton M three.', 'NASA|flew|it|on|Foton-M3.', [4, 6.9]]];
  for (const [vo, said, want, span] of cases) {
    const r = alignWords(vo, mk(said)), got = r.map(w => w.w).join('|');
    if (got !== want) throw new Error(`"${said}" → ${got}, expected ${want}`);
    const w = r.find(x => /\d|Byte/.test(x.w)); if (Math.abs(w.s - span[0]) > 0.01 || Math.abs(w.e - span[1]) > 0.01) throw new Error(`${w.w} timed ${w.s}-${w.e}, expected ${span}`);
  }
  return 'numbers, joined words and re-spellings take the spoken timing';
});
const { relevance, creditLine } = await import('./library.mjs');
t('credit lines name the licence version once', () => {
  const l = creditLine({ title: 'Tardigrade', creator: 'X', licence: 'cc0', licence_version: '1.0', source: 'Flickr', page: 'https://example.org' });
  if (/1\.0.*1\.0/.test(l)) throw new Error(l);
  return l.split(' · ')[1];
});
t('photo search keeps on-topic results only', () => {
  const cases = [['naked mole rat', { title: 'Naked Mole Rats' }, 1], ['greenland shark', { title: 'Bowl Depicting Shark', tags: 'ceramics' }, 0.5],
    ['axolotl', { title: 'Self-Portrait', tags: 'painting portrait' }, 0], ['axolotl', { title: 'IMG_2231', tags: 'axolotl amphibian' }, 1]];
  for (const [q, c, want] of cases) { const r = relevance(q, c); if (Math.abs(r - want) > 0.01) throw new Error(`relevance("${q}", "${c.title}") = ${r}, expected ${want}`); }
  return 'title and tags matched; off-topic museum hits rejected';
});
t('photo prep: plain background → cut-out, busy → print', () => {
  const plain = path.join(tmpProj, 'plain.png'), busy = path.join(tmpProj, 'busy.png');
  sh('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=0xEDEDED:s=600x600', '-vf', 'drawbox=x=180:y=150:w=240:h=300:color=0x553311:t=fill', '-frames:v', '1', plain]);
  sh('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=600x600', '-frames:v', '1', busy]);
  const a = prepare(plain, path.join(tmpProj, 'a')), b = prepare(busy, path.join(tmpProj, 'b'));
  if (a.kind !== 'cutout') throw new Error('plain background was not cut out: ' + JSON.stringify(a));
  if (b.kind !== 'print') throw new Error('busy photo was cut out: ' + JSON.stringify(b));
  return 'cut-out + print';
});
await (async () => {
  const sdir = path.join(tmpProj, 'sfx'); fs.mkdirSync(sdir, { recursive: true });
  sh('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'sine=f=300:d=0.5', path.join(sdir, 'creaky-door-01.wav')]);
  const r = await findSound('creaky door', { proj: tmpProj, allowNetwork: false });
  t('own sounds are found by their file names', () => { if (!r || !/creaky-door-01/.test(r.file)) throw new Error('project sfx/ file not matched'); return 'sfx/creaky-door-01.wav'; });
})();
t('video clips play frame-exact', () => {
  const proj = path.join(tmpProj, 'clip'); fs.mkdirSync(path.join(proj, 'art'), { recursive: true });
  sh('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=360x360:r=30:d=3', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', path.join(proj, 'art', 'c.mp4')]);
  fs.writeFileSync(path.join(proj, 'reel.json'), JSON.stringify({ title: 'clip', scenes: [{ id: 'c', duration: 3, headline: ['CLIP'], visual: { type: 'art', video: 'art/c.mp4', finish: 'print', motion: 'none' } }] }));
  const out = sh(process.execPath, [path.join(HERE, 'render.mjs'), proj, '--at', '0.5,2.0']);
  if (/\[page error\]/.test(out)) throw new Error('page errors');
  const [f1, f2] = ['at-0.5s.png', 'at-2s.png'].map(f => fs.readFileSync(path.join(proj, 'build', 'stills', f)));
  if (f1.equals(f2)) throw new Error('the clip did not move between 0.5 s and 2.0 s');
  return 'moves between frames';
});
t('many clips: every frame shows its own moment, only the clip on screen is loaded', () => {
  // 12 scenes with a clip each: with all clips loaded in all tabs the seeks starved and frames came out old or in the wrong order
  const proj = path.join(tmpProj, 'clips12'); fs.mkdirSync(path.join(proj, 'art'), { recursive: true });
  const ids = Array.from({ length: 12 }, (_, i) => 'c' + i);
  // a white bar crossing a 1 s clip: its place is the time
  sh('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0x202020:s=1280x720:r=30:d=1', '-f', 'lavfi', '-i', 'color=c=white:s=40x720:r=30:d=1', '-filter_complex', "[0][1]overlay=x='n*41':y=0", '-c:v', 'libx264', '-pix_fmt', 'yuv420p', path.join(proj, 'art', 'c0.mp4')]);
  for (const id of ids.slice(1)) fs.copyFileSync(path.join(proj, 'art', 'c0.mp4'), path.join(proj, 'art', id + '.mp4'));
  fs.writeFileSync(path.join(proj, 'reel.json'), JSON.stringify({ title: 'clips', slug: 'clips', format: { width: 1280, height: 720, fps: 30 }, world: { preset: 'void', motes: 0, rays: false }, transition: 'cut', chrome: false, camera: 'none', audio: { bed: 'none', sfx: false },
    scenes: ids.map(id => ({ id, duration: 1, camera: 'none', actors: [{ id, video: `art/${id}.mp4`, w: 1280, x: '50%', y: '50%', move: 'still', drift: 0, shadow: false, loop: false }] })) }));
  const out = sh(process.execPath, [path.join(HERE, 'render.mjs'), proj, '--no-audio', '--offline', '--workers', '4']);
  if (!/pictures in order/.test(out)) throw new Error('no order check, or frames out of order:\n' + out.slice(-600));
  const px = spawnSync('ffmpeg', ['-v', 'error', '-i', path.join(proj, 'out', 'clips.mp4'), '-vf', 'crop=1280:4:0:300,scale=1280:1,format=gray', '-f', 'rawvideo', '-'], { maxBuffer: 1 << 26 }).stdout;
  const n = Math.min(360, Math.floor(px.length / 1280)); let bad = 0;          // the last frames hold the end
  for (let f = 0; f < n; f++) { const row = px.subarray(f * 1280, f * 1280 + 1280); let sum = 0, k = 0; for (let x = 0; x < 1280; x++) if (row[x] > 140) { sum += x; k++; }
    if (!k || Math.abs(sum / k - ((f % 30 + 1) * 41 + 20)) > 21) bad++; }        // exactly this frame (ffmpeg's n starts at 1 here)
  if (n < 350 || bad > 0) throw new Error(`${bad} of ${n} frames show the wrong moment`);
  return `${n} frames from 12 clips, all at their own time`;
});
const PIC = await import('./picturecheck.mjs');
t('the picture agrees with the voice: denied ticks, late moves, people on water', () => {
  const tick = (vo, items, vo_roman) => PIC.wrongTicks({ id: 's', vo, vo_roman, overlays: [{ type: 'checklist', items }] }).map(x => x.text).join();
  const cases = [
    ['یہ لاوا نہیں تھا۔ یہ کیچڑ، پتھر اور گیس تھی۔', ['LAAVA', 'KEECHAR · PATTHAR · GAS'], 'Yeh laava nahin tha. Yeh keechar, patthar aur gas thi.', 'LAAVA'],
    ["It wasn't lava. It was mud, rock and gas.", ['LAVA', 'MUD'], undefined, 'LAVA'],
    ["It wasn't lava. It was mud.", [{ text: 'LAVA', mark: 'cross' }, 'MUD'], undefined, ''],
    ['No oxygen reaches this mud, so worms cannot live here.', ['NO OXYGEN', 'MUD'], undefined, ''],
    ['Water does not fall to the knee. Water goes to the blood.', ['WATER'], undefined, ''],
  ];
  for (const [vo, it, ro, want] of cases) { const got = tick(vo, it, ro); if (got !== want) throw new Error(`"${vo.slice(0, 40)}" → "${got}", expected "${want}"`); }
  const at = (s, spec) => ({ 'word:quarter': 8.7, 'word:fan': 2 }[spec]);
  const late = PIC.lateCues({ id: 'i3', start: 0, end: 10.2, actors: [{ id: 'bars', k3d: { set: { step: 'word:quarter', a: 'word:fan' } } }] }, at);
  if (late.length !== 1 || late[0].key !== 'step') throw new Error('late clip cue: ' + JSON.stringify(late));
  const on = a => PIC.onWater({ actors: [{ stand: 'surface', ...a }] }).length;
  if (on({ id: 'f', image_prompt: 'a fisherman holding binoculars' }) !== 1 || on({ id: 'f', image_prompt: 'a fisherman in a wooden boat' }) || on({ id: 'boat', image_prompt: 'a wooden boat' })) throw new Error('people on water');
  return 'denied tick, late bar and a man on the sea are caught; right ones pass';
});
t('picture pace: labels over one picture are not new pictures', () => {
  const at = (s, v) => s.start + (+v || 0);
  const sc = [{ id: 'a', start: 0, end: 14, overlays: [{ type: 'pill', at: 3 }, { type: 'line', at: 7 }] }, { id: 'b', start: 14, end: 24, overlays: [{ type: 'lens', at: 5 }] }, { id: 'end', start: 24, end: 42, visual: { type: 'endcard' } }];
  const p = PIC.picturePace(sc, 42, at);
  if (p.longest.id !== 'a' || p.longest.d !== 14 || Math.abs(p.avg - 8) > 0.01) throw new Error(JSON.stringify(p));
  const s = PIC.samePicture([{ id: 'a', start: 0, end: 60, actors: [{ k3d: { page: 'x/bathy.html', set: { data: 'coastw' } } }] }, { id: 'b', start: 60, end: 100, visual: { image: 'q.png' } }], 100);
  if (Math.round(s.share * 100) !== 60) throw new Error(JSON.stringify(s));
  return '14 s with two pills counts as one 14 s picture';
});
t('a jump in a finished video is found; --at without times says so', () => {
  const p = path.join(tmpProj, 'jump'); fs.mkdirSync(p, { recursive: true });
  const raw = Buffer.alloc(320 * 180 * 60); for (let f = 0; f < 60; f++) raw.fill(f === 30 ? 200 : 60 + f, f * 57600, (f + 1) * 57600);
  sh('ffmpeg', ['-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'gray', '-s', '320x180', '-r', '30', '-i', '-', '-c:v', 'libx264', '-crf', '10', '-pix_fmt', 'yuv420p', path.join(p, 'j.mp4')], { input: raw });
  const j = JSON.parse(sh(process.execPath, [path.join(HERE, 'picturecheck.mjs'), 'jumps', path.join(p, 'j.mp4')]));
  if (j.frames !== 60 || j.jumps !== 1 || j.at[0] !== 1) throw new Error(JSON.stringify(j));
  const r = spawnSync(process.execPath, [path.join(HERE, 'render.mjs'), p, '--at'], { encoding: 'utf8', timeout: 20000 });
  if (r.status !== 1 || !/--at needs times/.test(r.stderr)) throw new Error('--at: ' + r.status + r.stderr);
  return 'frame 30 reported at 1 s';
});
process.on('exit', () => { try { fs.rmSync(tmpProj, { recursive: true, force: true }); } catch { /* temp */ } });

const { parseRetention } = await import('./analytics.mjs');
t('retention import (CSV with % positions or seconds)', () => {
  const a = parseRetention('Video position (%),Absolute audience retention (%)\n0,100\n50,60\n100,35', 60);
  const b = parseRetention('time,retention\n0:00,1\n0:30,0.55\n1:00,0.3', 60);
  if (a[1].t !== 30 || a[1].r !== 60 || b[1].t !== 30 || b[1].r !== 55) throw new Error(JSON.stringify({ a, b }));
  return 'YouTube export + generic CSV';
});
const { leaks } = await import('./analytics.mjs');
t('retention: hook leak, cliffs with the line said, slide', () => {
  const tl = { total: 40, format: '1080x1920', scenes: [{ id: 'a', start: 0, vo: 'Why?' }, { id: 'b', start: 4, vo: 'Myth.' }, { id: 'jump', start: 22, vo: 'Now 1890.' }, { id: 'e', start: 30 }] };
  const curve = [[0, 100], [3, 74], [6, 70], [10, 67], [14, 65], [18, 63], [22, 61], [24, 50], [30, 46], [40, 42]].map(([t, r]) => ({ t, r }));
  const L = leaks(curve, tl);
  if (L.hook_leak !== 26 || L.cliffs[0]?.scene !== 'jump' || L.cliffs[0].said !== 'Now 1890.' || !(L.slide_per_s > 0)) throw new Error(JSON.stringify(L));
  return `leak ${L.hook_leak}%, cliff at ${L.cliffs[0].from} s (${L.cliffs[0].scene}), slide ${L.slide_per_s}%/s`;
});
const { scoreHook, classify, hooksFromText } = await import('./hooks.mjs');
t('hook scorer: formulas and weakest-link verdict', () => {
  const good = scoreHook('Why do you jerk awake right as you fall asleep?'), flat = scoreHook('This is an amazing video about sleep, basically.');
  if (!(good.verdict >= 55 && flat.verdict < 45)) throw new Error(`good ${good.verdict}, flat ${flat.verdict}`);
  const want = { 'Scientists still can\'t explain why you yawn.': 'The Mystery', "Don't scratch a mosquito bite.": 'The Warning', '7 lakh people die every year.': 'The Statistic', 'Everyone says goldfish forget in 3 seconds.': 'The Myth Flip' };
  for (const [l, f] of Object.entries(want)) if (classify(l).formula !== f) throw new Error(`"${l}" → ${classify(l).formula}, expected ${f}`);
  const h = hooksFromText('| # | title | hook line | score |\n|---|---|---|---|\n| 1 | Sleep | Why do you jerk awake? | 20 |\n| 2 | Bites | "Don\'t scratch it." | 18 |');
  if (h.join('|') !== "Why do you jerk awake?|Don't scratch it.") throw new Error('table parse: ' + JSON.stringify(h));
  const plain = hooksFromText('4,500 years ago, a city had drains.\n1. Why do you yawn?\n- Nobody knows.');
  if (plain.join('|') !== '4,500 years ago, a city had drains.|Why do you yawn?|Nobody knows.') throw new Error('leading number eaten: ' + JSON.stringify(plain));
  for (const l of ["If Earth's History Were One Day, Humans Arrive at 11:59:54 PM", 'Astronauts come home up to 5 cm taller than when they left.', "A light-year is so big your brain can't hold it",
    'You live closer to T. rex than T. rex lived to Stegosaurus. How is that possible?', 'Cleopatra lived closer to you than to the pyramids.',
    'Cleopatra lived closer in time to the Moon landing than to the building of the pyramids.'])
    if (classify(l).formula !== 'The Scale Shock') throw new Error(`"${l}" → ${classify(l).formula}, expected The Scale Shock`);
  const myst = scoreHook('Nobody alive can read the writing of the people who built Mohenjo-daro');
  if (myst.formula !== 'The Mystery' || myst.verdict < 55) throw new Error(`mystery hook: ${myst.formula} ${myst.verdict}`);
  const cleo = scoreHook('Cleopatra lived closer to you than to the pyramids.');
  if (cleo.props.SPECIFICITY < 55) throw new Error(`named eras should count as specific: ${cleo.props.SPECIFICITY}`);
  return `${good.verdict} vs ${flat.verdict}, 7 formulas named, leading numbers kept, a mystery pulls without "you" (${myst.verdict}), time overlaps are Scale Shock`;
});
const { checkPair, fromCaptions } = await import('./package.mjs');
t('title + cover pair check', () => {
  const bad = checkPair('The INSANE Secret Behind Sleep Starts That NOBODY Talks ABOUT', ['SLEEP STARTS', 'EXPLAINED NOW TODAY'], { queries: ['why do i jerk awake'] });
  const kinds = bad.issues.map(i => i[0]);
  for (const k of ['length', 'shouting', 'vague', 'duplicate', 'cover-length', 'search']) if (!kinds.includes(k)) throw new Error(`missed ${k}: ${kinds}`);
  const ok = checkPair('Why your body jerks awake', ['NOT A JOLT', 'A GUNSHOT'], { queries: ['why do i jerk awake'], description: 'Why do I jerk awake when I fall asleep?' });
  if (ok.issues.length) throw new Error('clean pair flagged: ' + JSON.stringify(ok.issues));
  const c = fromCaptions('## TikTok\nx\n## YouTube Shorts\n**Title:** Why you jerk awake\n**Description:** Line one.\nLine two.\nLine three.\n## X\ny');
  if (c.title !== 'Why you jerk awake' || c.description !== 'Line one. Line two.') throw new Error(JSON.stringify(c));
  return `${bad.issues.length} issues on the bad pair, clean pair passes, captions.md read`;
});
const { rankOutliers, selfReport } = await import('./outliers.mjs');
t('outliers: views over own channel median, thin channels skipped', () => {
  const rows = [...[1, 2, 3, 4, 5].map(i => ({ channel: 'Big', title: 'b' + i, views: 1e6 })), { channel: 'Big', title: 'Big normal', views: 1.2e6 },
    ...[1, 2, 3, 4].map(i => ({ channel: 'Small', title: 's' + i, views: 2000 })), { channel: 'Small', title: 'Why do cats purr? #shorts', views: 20000 }, { channel: 'Thin', title: 'x', views: 5e6 }];
  const r = rankOutliers(rows, { min: 2 });
  if (r.outliers.length !== 1 || r.outliers[0].channel !== 'Small' || r.outliers[0].multiple !== 10 || r.outliers[0].formula !== 'The Question' || r.thin[0]?.channel !== 'Thin') throw new Error(JSON.stringify(r));
  const noisy = rankOutliers(rows, { min: 2, minMedian: 5000, offNiche: new Set(['Small']) });
  if (noisy.outliers.length || noisy.small !== 1) throw new Error('tiny-median channel not hidden: ' + JSON.stringify(noisy));
  const marked = rankOutliers(rows, { min: 2, offNiche: new Set(['Small']) });
  if (!marked.outliers[0].off_niche) throw new Error('off-niche not marked');
  const self = selfReport([1, 2, 3, 4, 5, 6, 7].map(i => ({ title: 't' + i, views: i * 10 })));
  if (self.best.some(b => self.worst.includes(b)) || self.best[0].title !== 't7' || self.worst[0].title !== 't1') throw new Error('self best/worst: ' + JSON.stringify(self));
  return 'small channel 10× its median beats a big channel\'s 1.2×; tiny medians hidden, off-niche marked, self mode splits best/worst';
});
t('flip tiles, wall clock and research paper overlays; composed music bed', () => {
  const proj = path.join(tmpProj, 'hxw'); fs.mkdirSync(path.join(proj, 'build'), { recursive: true }); fs.mkdirSync(path.join(proj, 'audio'), { recursive: true });
  sh('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=f=220:d=2.5:sample_rate=48000', path.join(proj, 'audio', 'v.wav')]);
  const sc = [
    { id: 'f', theme: 'dark', headline: ['YEAR'], visual: { type: 'none' }, overlays: [{ type: 'flip', from: '1977', to: '2018', label: 'first report', at: 0.1 }] },
    { id: 'c', theme: 'dark', headline: ['LATER'], visual: { type: 'none' }, overlays: [{ type: 'clock', minutes: 25, label: '25 minutes later', at: 0.1 }] },
    { id: 'p', theme: 'paper', headline: ['STUDY'], visual: { type: 'none' }, overlays: [{ type: 'paper', title: 'When sneezing leads to crackling in the neck', source: 'Case Reports · 2018', highlight: 'sneezing crackling', at: 0.1, highlight_at: 0.8 }] }];
  const tm = {}; for (const x of sc) { x.vo = 'One two three.'; tm[x.id] = { file: 'audio/v.wav', duration: 2.5, words: ['One', 'two', 'three.'].map((w, i) => ({ w, s: i * 0.5, e: i * 0.5 + 0.4 })) }; }
  fs.writeFileSync(path.join(proj, 'build', 'timings.json'), JSON.stringify({ scenes: tm }));
  fs.writeFileSync(path.join(proj, 'reel.json'), JSON.stringify({ title: 'hxw', audio: { bed: 'composed', bed_mood: 'upbeat', bed_seed: 11 }, scenes: sc }));
  const st = spawnSync(process.execPath, [path.join(HERE, 'render.mjs'), proj, '--at', '0.25,2.4,4.6,7.2', '--offline'], { encoding: 'utf8', cwd: ROOT, maxBuffer: 64 << 20 });
  const so = (st.stdout || '') + (st.stderr || '');
  if (st.status !== 0 || /\[page error\]/.test(so)) throw new Error('stills failed: ' + so.slice(-400));
  // the flip tiles start on the old year and end on the new one; the clock's red wedge grows; the highlighter is drawn
  const probe = spawnSync(process.execPath, ['-e', `
    const { chromium } = require('playwright-core');
    (async () => { let b; for (const o of [{}, { channel: 'chrome' }, { channel: 'msedge' }]) { try { b = await chromium.launch(o); break; } catch (e) {} } const p = await b.newPage({ viewport: { width: 1080, height: 1920 } });
      await p.goto(require('url').pathToFileURL(process.argv[1]).href); await p.waitForFunction(() => window.__seek);
      const at = async t => { await p.evaluate(t => window.__seek(t), t); return p.evaluate(() => ({
        flip: [...document.querySelectorAll('.ov.flip .fl-t span')].map(e => e.textContent).join(''),
        wedge: (document.querySelector('.ov.clock path[opacity]') || {}).getAttribute?.('d') || '',
        hl: [...document.querySelectorAll('.ov.paper .pa-t .w i')].map(e => e.style.clipPath) })); };
      const r = { a: await at(0.05), b: await at(2.4), c: await at(2.6), d: await at(4.9), e: await at(5.05), f: await at(7.4) };
      console.log(JSON.stringify(r)); await b.close(); })();`, path.join(proj, 'build', 'index.html')], { encoding: 'utf8', cwd: HERE });
  const pr = JSON.parse((probe.stdout || '').trim().split(/\r?\n/).pop() || '{}');
  if (pr.a?.flip !== '1977' || pr.b?.flip !== '2018') throw new Error('flip tiles: ' + JSON.stringify(pr) + (probe.stderr || '').slice(-300));
  if (!pr.d?.wedge || pr.c?.wedge) throw new Error('clock wedge should grow from nothing: ' + JSON.stringify([pr.c?.wedge, pr.d?.wedge]));
  if (pr.f?.hl?.length !== 2 || !pr.f.hl.every(c => /inset\(-20% 0(\.0)?% /.test(c))) throw new Error('highlighter not drawn on 2 words: ' + JSON.stringify(pr.f?.hl));
  const r = spawnSync(process.execPath, [path.join(HERE, 'render.mjs'), proj, '--offline'], { encoding: 'utf8', cwd: ROOT, maxBuffer: 64 << 20 });
  const all = (r.stdout || '') + (r.stderr || '');
  if (r.status !== 0) throw new Error('render failed: ' + all.slice(-400));
  if (!/music: composed here, mood "upbeat", seed 11/.test(all)) throw new Error('composed bed not used:\n' + all.slice(-500));
  if (!fs.readdirSync(path.join(proj, 'build', 'sfx')).some(f => /^composed-upbeat-11-\d+\.wav$/.test(f))) throw new Error('composed wav not cached');
  return 'flip 1977 → 2018, clock wedge grows, 2 words highlighted; composed "upbeat" bed mixed and cached';
});
t('looks, map and chart render', () => {
  const proj = path.join(tmpProj, 'vis'); fs.mkdirSync(path.join(proj, 'data'), { recursive: true });
  fs.writeFileSync(path.join(proj, 'data', 'u.csv'), 'year,n\n2020,1\n2021,3\n2022,6\n');
  fs.writeFileSync(path.join(proj, 'reel.json'), JSON.stringify({ title: 'vis', look: 'comic', scenes: [
    { id: 'm', duration: 2, headline: ['MAP'], visual: { type: 'map', highlight: ['PAK'], route: [[67, 24.9], [116.4, 39.9]], points: [{ lon: 67, lat: 24.9, label: 'Karachi' }] } },
    { id: 'c', theme: 'dark', look: 'blueprint', duration: 2, headline: ['CHART'], visual: { type: 'chart', csv: 'data/u.csv', x_col: 'year', y_col: 'n', unit: 'M' },
      overlays: [{ type: 'countdown', from: 2, at: 0.1 }] }] }));
  const out = sh(process.execPath, [path.join(HERE, 'render.mjs'), proj, '--at', '1.8,3.8']);
  if (/\[page error\]/.test(out)) throw new Error('page errors');
  return 'comic + blueprint, map + CSV chart + countdown';
});
t('stills check: contrast, touching labels, map names, late punch lines', () => {
  const proj = path.join(tmpProj, 'lowc'); fs.mkdirSync(path.join(proj, 'art'), { recursive: true });
  fs.writeFileSync(path.join(proj, 'art', 'dark.svg'), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400"><rect x="40" y="40" width="320" height="320" fill="#141826" stroke="#10131F" stroke-width="6"/><circle cx="200" cy="200" r="90" fill="#1A1F33" stroke="#0E1120" stroke-width="6"/><circle cx="200" cy="200" r="30" fill="#161A2A"/><path d="M60 300 L340 300" stroke="#121624" stroke-width="8"/></svg>');
  fs.writeFileSync(path.join(proj, 'art', 'outlined.svg'), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400"><rect x="40" y="40" width="320" height="320" fill="#EFE8D6" stroke="#111" stroke-width="8"/><circle cx="200" cy="200" r="90" fill="#E8E0CC" stroke="#111" stroke-width="8"/><circle cx="200" cy="200" r="30" fill="#F2EEE6" stroke="#111" stroke-width="6"/></svg>');
  fs.writeFileSync(path.join(proj, 'reel.json'), JSON.stringify({ scenes: [
    { id: 'a', theme: 'dark', duration: 2, headline: ['DARK', 'ART'], visual: { type: 'art', svg_file: 'art/dark.svg', w: 700 } },
    { id: 'b', theme: 'paper', duration: 2, headline: ['OUTLINED'], visual: { type: 'art', svg_file: 'art/outlined.svg', w: 700 },
      overlays: [{ type: 'chip', text: 'LEFT CHIP', x: 400, y: 900 }, { type: 'chip', text: 'RIGHT CHIP', x: 560, y: 905, style: 'red' }] },
    { id: 'm', theme: 'dark', look: 'blueprint', duration: 4, headline: ['POINT', 'NEMO'], punch_at: 3.5, visual: { type: 'map', bounds: [-180, -70, -65, 5], highlight: ['Chille'] } }] }));
  const r = spawnSync(process.execPath, [path.join(HERE, 'render.mjs'), proj, '--stills'], { encoding: 'utf8', cwd: ROOT, maxBuffer: 64 << 20 });
  const all = (r.stdout || '') + (r.stderr || '');
  if (!/- a: "illustration" → low contrast/.test(all)) throw new Error('dark art on a dark page not flagged');
  if (/- b: "illustration" → low contrast/.test(all)) throw new Error('outlined pale art on paper flagged');
  if (!/overlaps or touches "RIGHT CHIP"/.test(all)) throw new Error('touching chips not flagged');
  if (!/highlight "Chille".*did you mean "Chile"/.test(all)) throw new Error('unknown map highlight not flagged');
  if (!/m: "NEMO" appears 3\.5 s in/.test(all)) throw new Error('late punch line not flagged');
  return 'dark-on-dark flagged, outlined art passes, touching chips, unknown map name, late punch line flagged';
});
t('hold scenes and carried overlays', () => {
  const proj = path.join(tmpProj, 'hold'); fs.mkdirSync(path.join(proj, 'art'), { recursive: true });
  fs.writeFileSync(path.join(proj, 'art', 'card.svg'), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 200"><rect width="400" height="200" fill="#fff" stroke="#111" stroke-width="6"/><circle cx="320" cy="100" r="18" fill="#111"/></svg>');
  const vis = { type: 'art', svg_file: 'art/card.svg', w: 800, y: 1000, shadow: false };
  fs.writeFileSync(path.join(proj, 'reel.json'), JSON.stringify({ scenes: [
    { id: 'intro', duration: 3, headline: ['LOOK'], visual: { type: 'art', svg_file: 'art/card.svg', w: 300 } },
    { id: 'a', hold: true, duration: 3, headline: ['STARE'], visual: vis, overlays: [{ type: 'chip', text: 'KEEP STARING', x: 540, y: 1400, carry: true }] },
    { id: 'b', hold: true, duration: 7, headline: ['STARE'], visual: vis, overlays: [{ type: 'chip', text: 'OWN CHIP', x: 560, y: 1405 }, { type: 'countdown', from: 3, at: 0.2, tick: false, y: 600 }] },
    { id: 'c', duration: 3, headline: ['DONE'], visual: { type: 'art', svg_file: 'art/card.svg', w: 300 }, overlays: [{ type: 'chip', text: 'LAST', x: 560, y: 1405 }] },
    { id: 'end', duration: 3, visual: { type: 'endcard', kicker: 'TOMORROW', title: 'GOOSEBUMPSXX', next: 'Why?' } }] }));
  const r = spawnSync(process.execPath, [path.join(HERE, 'render.mjs'), proj, '--stills'], { encoding: 'utf8', cwd: ROOT, maxBuffer: 64 << 20 });
  const all = (r.stdout || '') + (r.stderr || '');
  if (/\[page error\]/.test(all) || r.status !== 0) throw new Error('render failed: ' + all.slice(-400));
  if (!/b: "KEEP STARING" → overlaps or touches "OWN CHIP"/.test(all)) throw new Error('the carried chip is not in the next hold scene');
  if (/c: "KEEP STARING"/.test(all)) throw new Error('the chip was carried past a change of visual');
  if (!/1 intentional hold not counted/.test(all)) throw new Error('a 7 s hold scene still counts as held too long');
  if (/b: 7\.0s/.test(all)) throw new Error('hold scene listed as too long');
  if (/end: "GOOSEBUMPSXX[^"]*" → off canvas/.test(all)) throw new Error('long end-card title runs off the frame');
  return 'chip carried while the visual stays, hold not counted as too long, long end-card title fits';
});
t('ink auto keeps dark details on light shapes; page labels are checked', () => {
  const proj = path.join(tmpProj, 'ink'); fs.mkdirSync(path.join(proj, 'art'), { recursive: true });
  // a white "ghost" with a big dark eye in its middle, and a dark label on the page under it
  fs.writeFileSync(path.join(proj, 'art', 'ghost.svg'), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 260"><rect x="20" y="20" width="160" height="160" fill="#FFFFFF"/><rect x="60" y="60" width="80" height="80" fill="#111111"/><text x="100" y="240" text-anchor="middle" font-size="36" fill="#111111">FEAR</text></svg>');
  const sc = ink => ({ id: ink ? 'inked' : 'plain', theme: 'dark', duration: 2, camera: 'none', headline: ['GHOST'], visual: { type: 'art', svg_file: 'art/ghost.svg', w: 400, x: 540, y: 960, enter: 'none', at: 0, motion: 'none', shadow: false, ...(ink ? { ink: 'auto' } : {}) } });
  fs.writeFileSync(path.join(proj, 'reel.json'), JSON.stringify({ film_fx: false, scenes: [sc(true), sc(false)] }));
  const r = spawnSync(process.execPath, [path.join(HERE, 'render.mjs'), proj, '--stills'], { encoding: 'utf8', cwd: ROOT, maxBuffer: 64 << 20 });
  const all = (r.stdout || '') + (r.stderr || '');
  if (r.status !== 0) throw new Error('render failed: ' + all.slice(-300));
  if (!/plain: "illustration" → 1 label\(s\) in the drawing blend into the page \("FEAR"\)/.test(all)) throw new Error('dark label on a dark page not flagged');
  if (/inked: "illustration" → .*label/.test(all)) throw new Error('ink auto did not lighten the page label');
  // the eye sits at the centre of the art: it must still be dark after ink auto (the ghost keeps its face)
  const px = spawnSync('ffmpeg', ['-v', 'error', '-i', path.join(proj, 'build', 'stills', '01.png'), '-vf', 'crop=4:4:538:' + (960 - 2 - 0) + ',scale=1:1', '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], { maxBuffer: 1 << 20 });
  const v = px.stdout?.[0];
  if (v == null) throw new Error('could not read the still');
  if (v > 90) throw new Error(`the eye on the white shape was recoloured (brightness ${v})`);
  return `eye stays dark (brightness ${v}), page label lightened, label check fires without ink`;
});
t('caption styles: own class names, a gap between words', () => {
  const css = fs.readFileSync(path.join(HERE, 'engine', 'engine.css'), 'utf8');
  // the caption box carries the style name as a class ("subs tape"): a bare .tape{…} rule elsewhere would restyle it
  const names = ['word', 'karaoke', 'pop', 'box', 'tape', 'line'];
  for (const m of css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{/g)) for (const sel of m[1].split(',').map(x => x.trim())) {
    const n = names.find(n => sel === '.' + n);
    if (n) throw new Error(`a bare ".${n}" rule also styles the "${n}" caption box`);
  }
  if (!/\.subs i\{[^}]*display:inline-block[^}]*margin:0 \.1/.test(css)) throw new Error('caption words lost their margin (the outline paints over a plain space)');
  return 'no clashes; words keep a margin';
});
t('Urdu aerab: missing marks found, marked text checked against vo', () => {
  // voiceover.py: which lines would be voiced without aerab (no audio is made here)
  const py = process.platform === 'win32' ? 'python' : 'python3';
  const scenes = [{ id: 'bare', vo: 'یہ جلد ہے' }, { id: 'marked', vo: 'یہ جلد ہے', vo_tts: 'یہ جِلْد ہے' }, { id: 'en', vo: 'Skin' }];
  const r = spawnSync(py, ['-c', `import json,sys; sys.path.insert(0, ${JSON.stringify(HERE)}); import voiceover; print(json.dumps(voiceover.lines_without_aerab(json.loads(sys.stdin.read()))))`], { input: JSON.stringify(scenes), encoding: 'utf8', env: { ...process.env, PYTHONIOENCODING: 'utf-8' } });
  if (r.status !== 0) throw new Error(r.stderr.slice(-300));
  if (JSON.parse(r.stdout).join() !== 'bare') throw new Error('expected only "bare", got ' + r.stdout);
  // localize --tts: the marked line must strip back to vo
  const ws = path.join(tmpProj, 'aerab'), srcP = path.join(ws, 'ep'); fs.mkdirSync(srcP, { recursive: true });
  fs.writeFileSync(path.join(srcP, 'reel.json'), JSON.stringify({ title: 'Skin', scenes: [{ id: 'a', vo: 'This is skin.' }, { id: 'b', vo: 'Soon.' }, { id: 'c', vo: 'Plain.' }] }));
  const lp = path.join(ws, 'lines.ur.json'), tp = path.join(ws, 'tts.ur.json');
  fs.writeFileSync(lp, JSON.stringify({ a: { vo: 'یہ جلد ہے۔' }, b: { vo: 'جلد آئے گا۔' }, c: { vo: 'سادہ۔' } }));
  fs.writeFileSync(tp, JSON.stringify({ a: 'یہ جِلْد ہے۔', b: 'جَلْد آئیں گے۔' }));
  const L = spawnSync(process.execPath, [path.join(HERE, 'localize.mjs'), srcP, '--lang', 'ur', '--lines', lp, '--tts', tp, '--voice', 'test-voice', '--out', path.join(ws, 'ep-ur')], { encoding: 'utf8', cwd: ROOT });
  const all = (L.stdout || '') + (L.stderr || '');
  if (L.status !== 0) throw new Error(all.slice(-300));
  const o = JSON.parse(fs.readFileSync(path.join(ws, 'ep-ur', 'reel.json'), 'utf8'));
  if (o.scenes[0].vo_tts !== 'یہ جِلْد ہے۔' || o.scenes[0].vo !== 'یہ جلد ہے۔') throw new Error('vo_tts / vo not set as expected');
  if (/a: vo_tts doesn't match/.test(all)) throw new Error('a matching marked line was reported');
  if (!/b: vo_tts doesn't match vo at word 2: "آئے" in vo, "آئیں" in vo_tts/.test(all)) throw new Error('a mismatched marked line was not reported\n' + all);
  if (!/1 line\(s\) have no aerab \(c\)/.test(all)) throw new Error('the line without aerab was not listed');
  return 'bare line found; --tts applied; mismatch at word 2 reported';
});
t('localize: channel block, text overrides, cue warnings, destination voice', () => {
  const ws1 = path.join(tmpProj, 'loc-a'), ws2 = path.join(tmpProj, 'loc-b'), srcP = path.join(ws1, 'ep1');
  fs.mkdirSync(srcP, { recursive: true }); fs.mkdirSync(ws2, { recursive: true });
  fs.writeFileSync(path.join(srcP, 'reel.json'), JSON.stringify({ title: 'Onions', brand: { name: 'A' }, series: { name: 'S1' }, scenes: [
    { id: 'hook', vo: 'Why do onions make you cry?', headline: ['WHY', 'ONIONS'], overlays: [{ type: 'tag', kicker: 'SERIES A', text: 'EP 01', at: 'word:cry' }, { type: 'big', text: '?' }] },
    { id: 'list', vo: 'It was not lava. It was mud.', overlays: [{ type: 'checklist', items: [{ text: 'LAVA', mark: 'cross', at: 'word:lava' }, { text: 'MUD', at: 'word:mud' }, 'GAS'] }] },
    { id: 'mid', vo: 'Yawns spread.', headline: ['YAWNS'], beats: [{ at: '50%', overlays: [{ type: 'chip', text: 'DID YOU YAWN?' }] }] },
    { id: 'end', vo: 'Follow.', visual: { type: 'endcard', kicker: 'TOMORROW', title: 'YAWNS', next: 'Why yawn?' } }] }));
  fs.writeFileSync(path.join(ws2, 'series.json'), JSON.stringify({ series: { 'S2': { voices: { ur: { voice_id: 'dest-voice-ur' } } } } }));
  const lp = path.join(tmpProj, 'lines.ur.json');
  fs.writeFileSync(lp, JSON.stringify({ reel: { brand: { name: 'B' }, series: { name: 'S2' }, title: 'Pyaz' },
    hook: { vo: 'دو بار دو آنسو کیوں آتے ہیں؟', cues: { cry: 'دو' }, headline: ['KYUN', 'PYAZ'], overlays: [{ kicker: 'SILSILA B' }, false] },
    list: { vo: 'یہ لاوا نہیں تھا۔ یہ کیچڑ تھا۔', cues: { lava: 'لاوا' }, overlays: [{ items: [{ text: 'LAAVA' }, 'KEECHAR'] }] },
    mid: { vo: 'جمائی پھیلتی ہے۔', beats: [{ overlays: [{ text: 'JAMAAI AAYI?' }] }] },
    end: { vo: 'فالو کریں۔', visual: { title: 'JAMAAI' } } }));
  const r = spawnSync(process.execPath, [path.join(HERE, 'localize.mjs'), srcP, '--lang', 'ur', '--lines', lp, '--out', path.join(ws2, 'ep1-ur')], { encoding: 'utf8', cwd: ROOT });
  const all = (r.stdout || '') + (r.stderr || '');
  if (r.status !== 0) throw new Error(all.slice(-400));
  const o = JSON.parse(fs.readFileSync(path.join(ws2, 'ep1-ur', 'reel.json'), 'utf8')), [h, li, m, e] = o.scenes;
  const it = li.overlays[0].items;
  if (it.length !== 2 || it[0].text !== 'LAAVA' || it[0].mark !== 'cross' || it[0].at !== 'word:لاوا' || it[1].text !== 'KEECHAR' || !/^vo:/.test(it[1].at)) throw new Error('checklist lost its cross or cues: ' + JSON.stringify(it));
  if (m.beats[0].overlays[0].text !== 'JAMAAI AAYI?') throw new Error('beat overlay override not applied');
  if (!/mid headline/.test(all) || /mid beat 0 chip/.test(all)) throw new Error('leftover list wrong for beats');
  if (o.brand.name !== 'B' || o.series.name !== 'S2' || o.title !== 'Pyaz') throw new Error('reel block not applied: ' + JSON.stringify([o.brand, o.series, o.title]));
  if (h.headline[0] !== 'KYUN' || h.overlays.length !== 1 || h.overlays[0].kicker !== 'SILSILA B' || h.overlays[0].text !== 'EP 01') throw new Error('overlay overrides wrong: ' + JSON.stringify(h.overlays));
  if (e.visual.title !== 'JAMAAI' || e.visual.kicker !== 'TOMORROW') throw new Error('end card merge wrong');
  if (o.voice.elevenlabs.voice_id !== 'dest-voice-ur') throw new Error('voice not taken from the destination series.json');
  if (!/cue "cry" → "دو" matches .*write "دو#2"/.test(all)) throw new Error('repeated cue word not warned');
  return 'brand/series/title, overlays (merge + drop), checklist marks and cues, beats, end card, destination voice, cue warning';
});
t('drawing checks: flat clip-art, text in art, cut-off ink; artkit, view crop, --at names', () => {
  const proj = path.join(tmpProj, 'artchk'); fs.mkdirSync(path.join(proj, 'art'), { recursive: true });
  const run = a => { const r = spawnSync(a[0], a.slice(1), { encoding: 'utf8', cwd: ROOT, maxBuffer: 64 << 20 }); if (r.status !== 0) throw new Error(a.join(' ') + ' failed: ' + (r.stderr || r.stdout).slice(-400)); return (r.stdout || '') + (r.stderr || ''); };
  // v1-style clip-art: flat fills, a label inside, a label that runs off the right edge
  fs.writeFileSync(path.join(proj, 'art', 'flat.svg'), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 300"><ellipse cx="200" cy="170" rx="150" ry="90" fill="#C4C9D2" stroke="#2b2420" stroke-width="5"/><circle cx="90" cy="120" r="40" fill="#E9A3B8"/><circle cx="80" cy="160" r="8" fill="#111"/><text x="300" y="60" font-size="40" fill="#2b2420">NEW HAIR</text></svg>');
  run(['python', path.join(HERE, 'artkit.py'), '--demo', path.join(proj, 'art', 'kit.svg')]);
  const out = run([process.execPath, path.join(HERE, 'art-preview.mjs'), path.join(proj, 'art'), '--out', path.join(proj, 'sheet.png')]);
  if (!/flat\.svg: flat clip-art/.test(out)) throw new Error('flat clip-art not flagged');
  if (!/flat\.svg: text inside the drawing \("NEW HAIR"\)/.test(out)) throw new Error('text in art not flagged');
  if (!/flat\.svg: the drawing runs past its viewBox \(right \d+/.test(out)) throw new Error('cut-off label not flagged:\n' + out);
  if (/kit\.svg:/.test(out)) throw new Error('the artkit demo drawing got warnings:\n' + out);
  // library drawings stay clean
  const lib = run([process.execPath, path.join(HERE, 'art-preview.mjs'), path.join(ROOT, 'assets', 'art'), '--out', path.join(proj, 'lib.png')]);
  if (/drawing warning/.test(lib)) throw new Error('library drawings have warnings:\n' + lib);
  // --stills repeats the checks; --at frames are named by time and keep the stills set
  fs.writeFileSync(path.join(proj, 'reel.json'), JSON.stringify({ scenes: [
    { id: 'a', duration: 2, headline: ['FLAT'], visual: { type: 'art', svg_file: 'art/flat.svg', w: 700 } },
    { id: 'b', duration: 2, headline: ['CLOSE', 'UP'], visual: { type: 'art', svg_file: '@lib/arm.svg', view: '130 84 765 150', w: 1000 } }] }));
  const st = run([process.execPath, path.join(HERE, 'render.mjs'), proj, '--stills']);
  if (!/drawing warning\(s\)/.test(st) || !/art\/flat\.svg: flat clip-art/.test(st)) throw new Error('--stills did not check the drawing');
  if (/@lib\/arm\.svg:/.test(st)) throw new Error('library arm flagged in --stills');
  run([process.execPath, path.join(HERE, 'render.mjs'), proj, '--at', '0.5,3']);
  const dir = path.join(proj, 'build', 'stills');
  for (const f of ['01.png', '02.png', 'at-0.5s.png', 'at-3s.png']) if (!fs.existsSync(path.join(dir, f))) throw new Error('missing still ' + f + ' (have ' + fs.readdirSync(dir).join(', ') + ')');
  // "view" crops the drawing: the same scene without it must look different
  const p2 = path.join(tmpProj, 'artchk2'); fs.mkdirSync(p2, { recursive: true });
  fs.writeFileSync(path.join(p2, 'reel.json'), JSON.stringify({ scenes: [{ id: 'a', duration: 2, headline: ['FLAT'], visual: { type: 'art', svg_file: '@lib/arm.svg', w: 700 } },
    { id: 'b', duration: 2, headline: ['CLOSE', 'UP'], visual: { type: 'art', svg_file: '@lib/arm.svg', w: 1000 } }] }));
  run([process.execPath, path.join(HERE, 'render.mjs'), p2, '--at', '3']);
  if (fs.readFileSync(path.join(dir, 'at-3s.png')).equals(fs.readFileSync(path.join(p2, 'build', 'stills', 'at-3s.png')))) throw new Error('"view" made no difference');
  return 'v1-style art flagged 3 ways, artkit demo + library clean, --stills checks, view crop, at-<t>s.png kept beside 01.png';
});
t('3D close-ups render (three.js, when installed)', () => {
  const o = path.join(tmpProj, 'three', 'cells.png');
  const r = spawnSync(process.execPath, [path.join(HERE, 'three-render.mjs'), '@three/cells', o, '--w', '400', '--h', '300'], { encoding: 'utf8', cwd: ROOT, maxBuffer: 16 << 20 });
  if (r.status === 2 && /not installed/.test(r.stderr)) return 'skipped: three.js not installed (that is a download, the user\'s call)';
  if (r.status !== 0) throw new Error((r.stderr || r.stdout).slice(-400));
  const a = spawnSync('ffmpeg', ['-v', 'error', '-i', o, '-vf', 'alphaextract,scale=1:1', '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], { maxBuffer: 1 << 20 }).stdout?.[0];
  if (!(a > 10 && a < 245)) throw new Error('expected a transparent PNG with cells on it (mean alpha ' + a + ')');
  const s2 = spawnSync(process.execPath, [path.join(HERE, 'three-render.mjs'), '@three/skin', path.join(tmpProj, 'three', 'skin.png'), '--w', '400', '--h', '300', '--bg', 'F1EBDF'], { encoding: 'utf8', cwd: ROOT });
  if (s2.status !== 0) throw new Error('skin template failed: ' + (s2.stderr || '').slice(-300));
  const s3 = spawnSync(process.execPath, [path.join(HERE, 'three-render.mjs'), '@three/throat', path.join(tmpProj, 'three', 'throat.png'), '--w', '400', '--h', '400', '--set', 'shot=5,t=2'], { encoding: 'utf8', cwd: ROOT });
  if (s3.status !== 0) throw new Error('throat template failed: ' + (s3.stderr || '').slice(-300));
  return 'cells (transparent) + skin (paper background) + throat (shot 5)';
});
const { jumpRanges } = await import('./picturecheck.mjs');
t('jump check: only scenes with clips, and not those marked "jumps_ok"', () => {
  const r = jumpRanges([{ id: 'still', start: 0, end: 2, visual: { type: 'art', image: 'a.png' } }, { id: 'clip', start: 2, end: 4, visual: { type: 'art', video: 'a.mp4' } },
    { id: 'lamp', start: 4, end: 6, jumps_ok: true, actors: [{ video: 'b.mp4' }] }, { id: 'bg', start: 6, end: 8, bg_video: 'c.mp4' }]);
  if (r.ranges.map(x => x.id).join() !== 'clip,bg' || r.meant.join() !== 'lamp') throw new Error(JSON.stringify(r));
  return 'clip and background clip scanned, the lamp scene left out by name';
});
t('realistic 3D light: soft shadows, the page colour untouched, the same frame every time (three.js, when installed)', () => {
  const dir = path.join(tmpProj, 'three'), go = (name, ...x) => { const o = path.join(dir, name + '.png'); const r = spawnSync(process.execPath, [path.join(HERE, 'three-render.mjs'), ...x.slice(0, 1), o, '--w', '320', '--h', '240', '--bg', 'F1EBDF', ...x.slice(1)], { encoding: 'utf8', cwd: ROOT });
    if (r.status === 2) return null; if (r.status !== 0 || /page messages/.test(r.stderr)) throw new Error(name + ': ' + (r.stderr || r.stdout).slice(-300)); return spawnSync('ffmpeg', ['-v', 'error', '-i', o, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 1 << 24 }).stdout; };
  const a = go('lit-a', '@three/cells', '--set', 'light=studio'); if (!a) return 'skipped: three.js not installed';
  const b = go('lit-b', '@three/cells', '--set', 'light=studio'), plain = go('lit-c', '@three/cells');
  if (!a.equals(b)) throw new Error('the same moment came out different the second time');
  if (a.equals(plain)) throw new Error('light=studio changed nothing');
  if (a.subarray(0, 3).toString('hex') !== 'f1ebdf') throw new Error('the page colour changed to ' + a.subarray(0, 3).toString('hex'));
  // a ball on a floor: the ground beside it, away from the lamp, is darker than on the lamp's side
  const pg = path.join(dir, 'ball.html'); fs.writeFileSync(pg, `<!doctype html><script type="importmap">{"imports":{"three":"__THREE__","three/addons/":"__THREE_ADDONS__","studio":"__STUDIO__"}}</script><body style="margin:0"><script type="module">
    import * as THREE from 'three'; import { studio } from 'studio'; const r = new THREE.WebGLRenderer({ alpha: true, preserveDrawingBuffer: true }); r.setSize(320, 240); document.body.append(r.domElement);
    const s = new THREE.Scene(), c = new THREE.PerspectiveCamera(35, 320 / 240, .1, 50); c.position.set(0, 3, 7); c.lookAt(0, .4, 0); const m = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 32), new THREE.MeshStandardMaterial({ color: '#c33' })); m.position.y = 1; s.add(m);
    const draw = studio({ renderer: r, scene: s, camera: c, W: 320, H: 240, bg: 'F1EBDF', floor: 0 }); window.renderAt = () => draw(); draw(); window.sceneReady = true;</script>`);
  const g = go('lit-ball', pg), at = (x, y) => g[(y * 320 + x) * 3], shade = Math.min(...Array.from({ length: 60 }, (_, k) => at(205 + k, 165))), lit = at(20, 200);
  if (!(lit - shade > 12)) throw new Error(`no shadow on the floor (lit ${lit}, shade ${shade})`);
  return `same bytes twice, paper stays F1EBDF, floor shadow ${lit} → ${shade}`;
});
t('rainy night 3D: the same frame every time, every effect can be left out, and a time limit picks the quality (three.js, when installed)', () => {
  const dir = path.join(tmpProj, 'three'), R = (out, ...x) => spawnSync(process.execPath, [path.join(HERE, 'three-render.mjs'), '@three/chai-night', path.join(dir, out), '--w', '180', '--h', '320', ...x], { encoding: 'utf8' });
  const px = (name, set) => { const r = R(name, '--bg', '000000', '--set', 'tex=256,samples=2,t=1' + set); if (r.status === 2) return null; if (r.status !== 0 || /page messages/.test(r.stderr)) throw new Error(name + ': ' + (r.stderr || r.stdout).slice(-400));
    return spawnSync('ffmpeg', ['-v', 'error', '-i', path.join(dir, name), '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], { maxBuffer: 1 << 24 }).stdout; };
  const a = px('n-a.png', ''); if (!a) return 'skipped: three.js not installed';
  if (!a.equals(px('n-b.png', ''))) throw new Error('the same moment came out different the second time');
  const mean = a.reduce((s, v) => s + v, 0) / a.length, white = a.filter(v => v > 250).length / a.length; if (mean < 12 || mean > 120 || white > .05) throw new Error(`too dark or washed out (mean ${mean.toFixed(0)}, white ${(white * 100).toFixed(0)}%)`);
  if (a.equals(px('n-c.png', ',off=rain+steam'))) throw new Error('off= changed nothing');
  const c = R('n.mp4', '--video', '0.5', '--max-minutes', '1', '--set', 'tex=256'); if (c.status !== 0 || !/sample\(s\) for a 1 min limit/.test(c.stdout)) throw new Error('clip: ' + (c.stderr || c.stdout).slice(-300));
  const d = spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'v', '-show_entries', 'stream=nb_frames,duration,color_range', '-of', 'csv=p=0', path.join(dir, 'n.mp4')], { encoding: 'utf8' }).stdout.trim(); if (!/15$/.test(d) || !/0\.5/.test(d)) throw new Error('clip length: ' + d);
  return `same bytes twice, mean light ${mean.toFixed(0)}, 15 frames`;
});
t('real places (kitchen, clinic, day street) and the wet window: lit, the same every time, right colours in the clip (three.js, when installed)', () => {
  const dir = path.join(tmpProj, 'places'); fs.mkdirSync(dir, { recursive: true }); const R = (page, out, ...x) => spawnSync(process.execPath, [path.join(HERE, 'three-render.mjs'), '@three/' + page, path.join(dir, out), '--w', '180', '--h', '320', ...x], { encoding: 'utf8' });
  const px = (page, name, set) => { const r = R(page, name, '--bg', '000000', '--set', 'tex=256,samples=2,t=1' + set); if (r.status === 2) return null; if (r.status !== 0 || /page messages/.test(r.stderr)) throw new Error(page + ': ' + (r.stderr || r.stdout).slice(-400)); return spawnSync('ffmpeg', ['-v', 'error', '-i', path.join(dir, name), '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], { maxBuffer: 1 << 24 }).stdout; };
  const said = []; for (const [page, set] of [['kitchen', ',shot=stove'], ['clinic', ',shot=bp'], ['day-street', ''], ['chai-night', ',shot=window']]) { const a = px(page, 'a.png', set); if (!a) return 'skipped: three.js not installed'; if (!a.equals(px(page, 'b.png', set))) throw new Error(page + ': the same moment came out different the second time');
    const mean = a.reduce((s, v) => s + v, 0) / a.length, white = a.filter(v => v > 250).length / a.length; if (mean < 20 || mean > 215 || white > .2) throw new Error(`${page}: too dark or washed out (mean ${mean.toFixed(0)}, white ${(white * 100).toFixed(0)}%)`); said.push(`${page} ${mean.toFixed(0)}`); }
  if (px('chai-night', 'c.png', ',shot=bike').equals(px('chai-night', 'd.png', ',shot=bike,off=drops'))) throw new Error('the drops changed nothing');
  const c = R('kitchen', 'k.mp4', '--video', '0.3', '--set', 'tex=256,samples=1'); if (c.status !== 0) throw new Error('clip: ' + (c.stderr || c.stdout).slice(-300)); const o = R('throat', 'o.mp4', '--video', '0.3', '--png'); if (o.status !== 0) throw new Error('old way: ' + (o.stderr || o.stdout).slice(-300));
  for (const f of ['k.mp4', 'o.mp4']) { const s = spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'v', '-show_entries', 'stream=color_space,color_range', '-of', 'csv=p=0', path.join(dir, f)], { encoding: 'utf8' }).stdout; if (!/tv,bt709/.test(s)) throw new Error(f + ' is not labelled bt709: ' + s); } return said.join(', ');
});
await t('finished videos keep their colours: converted to bt709 and labelled, so players show what was drawn', async () => {
  const { pickEncoder } = await import('./gpu.mjs'), f = path.join(tmpProj, 'col.mp4'), j = path.join(tmpProj, 'col.jpg'); const bad = [];
  for (const c of ['C0392B', '1E6FB8', 'F1EBDF']) { spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `color=0x${c}:s=320x320:d=0.04`, '-frames:v', '1', '-q:v', '2', '-pix_fmt', 'yuvj444p', j]); const r = spawnSync('ffmpeg', ['-v', 'error', '-y', '-loop', '1', '-t', '0.2', '-i', j, ...pickEncoder(false).args, f], { encoding: 'utf8' }); if (r.status !== 0) throw new Error(r.stderr.slice(-300));
    const p = spawnSync('ffmpeg', ['-v', 'error', '-i', f, '-vf', 'scale=in_color_matrix=bt709:in_range=tv:flags=accurate_rnd+full_chroma_int+full_chroma_inp,format=rgb24,crop=2:2:160:160', '-frames:v', '1', '-f', 'rawvideo', '-']).stdout, w = [0, 2, 4].map(i => parseInt(c.slice(i, i + 2), 16)); if (w.some((v, i) => Math.abs(v - p[i]) > 3)) bad.push(`${c} → ${[...p.subarray(0, 3)].map(v => v.toString(16)).join('')}`); }
  if (bad.length) throw new Error('colours shifted: ' + bad.join(', ')); return '3 colours within 3 levels';
});
t('word list: new spellings reach the voice, marked words and captions stay, unsure ones are never learned', () => {
  const py = process.platform === 'win32' ? 'python' : 'python3', mine = path.join(tmpProj, 'pronunciation.json'); fs.rmSync(mine, { force: true }); const run = (...a) => { const r = spawnSync(py, [path.join(HERE, 'words.py'), ...a], { encoding: 'utf8', env: { ...process.env, CLIFFHANGER_WORDS: mine, PYTHONIOENCODING: 'utf-8' } }); if (r.status !== 0) throw new Error(r.stderr || r.stdout); return r.stdout.trim(); };
  if (run('try', 'قبض، ہضم قَبض') !== 'قَبْض، ہَضْم قَبض') throw new Error('got ' + run('try', 'قبض، ہضم قَبض')); run('add', 'HIV', 'H I V', '--lang', 'all'); if (run('try', 'HIV.') !== 'H I V.') throw new Error('added word not used'); run('remove', 'قبض'); if (run('try', 'قبض') !== 'قبض') throw new Error('removed word still changed');
  const d = path.join(tmpProj, 'learn', 'x'); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, 'reel.json'), JSON.stringify({ scenes: [{ vo: 'خون دل', vo_tts: 'خُون دِل' }, { vo: 'دل', vo_tts: 'دَل' }, { vo: 'کیا', vo_tts: 'کِیا' }] })); const l = run('learn', path.join(tmpProj, 'learn'), '--save'); if (!/خون → خُون/.test(l) || !/\? دل/.test(l)) throw new Error(l); if (run('try', 'خون دل کیا') !== 'خُون دل کیا') throw new Error('learned words: ' + run('try', 'خون دل')); return 'shipped, added, removed, learned';
});
await t('voice check: words covered in the finished video are found with their time; spelling differences are not', async () => {
  const h = await import('./heard.mjs'), w = (s, t0 = 0) => s.split(' ').map((x, i) => ({ w: x, s: t0 + i * .4, e: t0 + i * .4 + .35 })); const m = h.missing(w('your heart stops before you wake'), w('your hart before you wake').map((x, i) => (i > 1 ? { ...x, s: x.s + .4, e: x.e + .4 } : x))); if (m.map(x => x.w).join() !== 'stops') throw new Error('found ' + JSON.stringify(m));
  const d = path.join(tmpProj, 'heard'); fs.mkdirSync(d, { recursive: true }); const fake = path.join(d, 'fake.mjs'), v = path.join(d, 'v.wav'), f = path.join(d, 'final.wav'); for (const o of [v, f]) spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=300:d=2', o]);
  fs.writeFileSync(fake, `import fs from 'node:fs'; import path from 'node:path'; const [f, out] = process.argv.slice(2), n = path.basename(f).replace(/\\.\\w+$/, ''); fs.writeFileSync(path.join(out, n + '.json'), JSON.stringify({ segments: [{ words: (n === 'voice' ? ['one', 'two', 'three'] : ['one', 'three']).map(x => ({ word: ' ' + x, start: { one: 0, two: 3, three: 6 }[x], end: { one: 1, two: 4, three: 7 }[x] })) }] }));`);
  const r = h.check({ video: f, clips: [{ file: v, at: 1, cut: [0, 1] }], lang: 'en', cmd: `"${process.execPath}" "${fake}" {file} {out}`, total: 4 }); if (r.voice !== 3 || r.covered.map(x => x.w).join() !== 'two') throw new Error(JSON.stringify(r)); const mark = path.join(d, 'ran.txt'); let no = false; try { h.transcribe(f, `en & echo x > "${mark}"`, `"${process.execPath}" "${fake}" {file} {out} {lang}`); } catch { no = true; } if (!no || fs.existsSync(mark)) throw new Error('a language code ran as a command'); return h.report(r)[0].slice(0, 70);
});
await t('openings: a list of what is coming is flagged (English, Urdu with zer/zabar), one tease and a moving story are not', async () => {
  const { checkOpening, looksAhead, weak } = await import('./opening.mjs'), L = (...v) => v.map((vo, i) => ({ id: 's' + i, vo, start: i * 7, dur: 6.5 }));
  const good = ["You're standing on the beach, and the sea is leaving.", 'Nothing should be able to do this. But it does.', "Most people think you'd just find sand. So what is down there?"];
  const list = "We'll go all the way down. Past a canyon deeper than a tower. Past a pile of mud bigger than a country.", ur = 'ہَم اِسے بِالکُل تَہ تَک خالی کَریں گے۔ ایک کھائی سے آگے۔ ایک ڈھیر سے آگے۔';
  const c = (...v) => checkOpening(L(...v), { wide: true });
  if (weak(c(...good))) throw new Error('a strong opening was called weak: ' + JSON.stringify(c(...good)));
  if (!weak(c(...good, list)) || c(...good, list).clear) throw new Error('the list was not flagged'); if (c(...good, ur).clear) throw new Error('the Urdu list was not flagged');
  if (!c(...good, "And the last thing we find isn't on the sea floor.").clear) throw new Error('one short tease was flagged');
  for (const v of ['Into the mouth. Into the throat. Into the stomach.', 'You walk past the last buoy. Past the reef.', 'In 1997 the ocean made a sound.']) if (looksAhead(v)) throw new Error('story line called a look ahead: ' + v);
  if (!weak(c('The sea has a floor.', 'It is made of mud.'))) throw new Error('an opening with no recipe passed'); return 'list EN + UR flagged, tease and story lines pass';
});
t('a weak opening stops a long 16:9 video before drawing; asked for, reels and videos rendered before go on', () => {
  const proj = path.join(tmpProj, 'weakopen'); fs.rmSync(proj, { recursive: true, force: true }); fs.mkdirSync(path.join(proj, 'out'), { recursive: true });
  const write = (extra = {}) => fs.writeFileSync(path.join(proj, 'reel.json'), JSON.stringify({ title: 'weakopen', fps: 2, format: { width: 320, height: 180 }, scenes: [{ id: 'a', duration: 5, vo: 'The sea has a floor.', headline: ['SEA'] }, { id: 'b', duration: 5, vo: 'It is made of mud.', headline: ['MUD'] }, { id: 'c', duration: 176, hold: true, headline: ['END'] }], ...extra }));
  const run = (...x) => { const r = spawnSync(process.execPath, [path.join(HERE, 'render.mjs'), proj, '--offline', '--no-audio', ...x], { encoding: 'utf8', cwd: ROOT, maxBuffer: 64 << 20 }); return { code: r.status, o: (r.stdout || '') + (r.stderr || '') }; }, mp4 = path.join(proj, 'out', 'weakopen.mp4');
  write(); let r = run(); if (r.code !== 3 || !/STOPPED before drawing/.test(r.o) || fs.existsSync(mp4)) throw new Error(`not stopped (exit ${r.code}):\n` + r.o.slice(-900));
  const gate = () => spawnSync(process.execPath, [path.join(HERE, 'opening.mjs'), proj, '--gate'], { encoding: 'utf8' }).status; if (gate() !== 1) throw new Error('a batch run would pay for voice and art first');
  const b = spawnSync(process.execPath, [path.join(HERE, 'batch.mjs'), 'run', tmpProj, '--only', 'weakopen', '--force'], { encoding: 'utf8', timeout: 60000 }); if (!/opening\s+… FAILED/.test(b.stdout) || /\bvo\s+…/.test(b.stdout)) throw new Error('batch went on to the voice:\n' + (b.stdout + b.stderr).slice(-700));
  write({ opening_ok: 'a test' }); if (gate() !== 0) throw new Error('opening_ok ignored by the batch gate'); r = run(); if (r.code !== 0 || !/rendering anyway \(asked for\)/.test(r.o) || !fs.existsSync(mp4)) throw new Error(`opening_ok did not let it through (exit ${r.code}):\n` + r.o.slice(-900));
  write(); r = run(); if (r.code !== 0 || !/rendered before/.test(r.o)) throw new Error(`a video rendered before was stopped (exit ${r.code}):\n` + r.o.slice(-900)); return 'stopped with exit 3, opening_ok and an earlier render go on';
});
await t('posted videos: a Studio table export is read, autoplay views are told apart, no doubles on a second import', async () => {
  const A = await import('./analytics.mjs'), ws = path.join(tmpProj, 'table-ws'); fs.rmSync(ws, { recursive: true, force: true }); fs.mkdirSync(ws, { recursive: true });
  const H = 'Content,Video title,Video publish time,Duration,Thumbnail impressions,Thumbnail click-through rate (%),Views,Average view duration,Watch time (hours)', f = path.join(ws, 'Table data_2027-01-01.csv');
  fs.writeFileSync(f, '\uFEFF' + [H, 'Total,,,,2000,3,370,0:01:10,2.5', 'aaa,"The Sea, Drained | سمندر","Dec 28, 2026",557,1374,5.82,361,0:01:18,2.0595', 'bbb,Old Topic,"Dec 20, 2026",300,12,0,1,,0.0001', 'ccc,Old Topic,"Dec 10, 2026",300,9,0,0,,'].join('\n'));
  const rows = A.parseTable(fs.readFileSync(f, 'utf8'), new Date('2027-01-01')).filter(r => r.id); if (rows[0].title !== 'The Sea, Drained' || rows[0].avg !== 78 || rows[0].days !== 4) throw new Error(JSON.stringify(rows[0]));
  const real = A.realViewers(rows[0]); if (real?.lo !== 80 || real?.hi !== 95) throw new Error('real viewers: ' + JSON.stringify(real)); if (A.realViewers({ views: 100, impressions: 2000, ctr: 4.8 })) throw new Error('normal views called autoplay');
  const imp = () => sh(process.execPath, [path.join(HERE, 'analytics.mjs'), 'import', f, ws]); imp(); const o = imp(), n = JSON.parse(fs.readFileSync(path.join(ws, 'posts.json'), 'utf8')).length;
  if (n !== 3 || !/80–95 people chose to watch/.test(o) || !/Posted twice: Old Topic/.test(o)) throw new Error(n + ' posts\n' + o); return '3 videos, 80–95 of 361 views chosen, double post named';
});
await t('posted videos: the first gate a post fails is named', async () => {
  const { stuckAt } = await import('./analytics.mjs'); const q = [[{ views: 8, days: 14 }, 'shown'], [{ impressions: 4000, ctr: 1.1, views: 44 }, 'picked'], [{ views: 900, viewed: 72, avg: 12, length: 50 }, 'held'], [{ views: 2000, viewed: 72, avg: 40, length: 50, shares: 1 }, 'shared'], [{ views: 2000, viewed: 75, avg: 42, length: 50, shares: 30 }, 'fine'], [{ ctr: 3 }, null]]; for (const [p, g] of q) if (stuckAt(p) !== g) throw new Error(`${JSON.stringify(p)} → ${stuckAt(p)}, not ${g}`); return q.length + ' cases';
});
t('a second render draws only what changed: text, a picture swapped under the same name, a lost piece; --fresh draws all', () => {
  const proj = path.join(tmpProj, 'reuse'); fs.rmSync(proj, { recursive: true, force: true }); fs.mkdirSync(path.join(proj, 'art'), { recursive: true });
  const pic = c => { const r = spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `color=${c}:s=300x300`, '-frames:v', '1', path.join(proj, 'art', 'p.png')]); if (r.status !== 0) throw new Error(String(r.stderr)); };
  const write = (b, extra = []) => fs.writeFileSync(path.join(proj, 'reel.json'), JSON.stringify({ title: 'reuse', format: { width: 540, height: 960 }, scenes: [...extra,
    { id: 'a', duration: 4, transition: 'cut', headline: ['ONE'], visual: { type: 'art', svg_file: '@lib/brain.svg', w: 400 } }, { id: 'b', duration: 4, transition: 'cut', headline: [b] }, { id: 'c', duration: 4, transition: 'cut', headline: ['THREE'], visual: { type: 'art', image: 'art/p.png', w: 300 } }] }));
  const run = (...x) => { const r = spawnSync(process.execPath, [path.join(HERE, 'render.mjs'), proj, '--preview', '--offline', '--no-audio', '--workers', '2', ...x], { encoding: 'utf8', cwd: ROOT, maxBuffer: 64 << 20 }), o = (r.stdout || '') + (r.stderr || '');
    if (r.status !== 0) throw new Error('render failed:\n' + o.slice(-900)); const m = o.match(/reuse: (\d+) of (\d+) frames/); return m ? +m[1] : 0; };
  const vid = path.join(proj, 'build', 'video_preview.mp4'), frames = f => { const r = spawnSync('ffmpeg', ['-v', 'error', '-i', f, '-vf', 'scale=54:96', '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], { maxBuffer: 1 << 26 }).stdout; return Array.from({ length: r.length / 5184 }, (_, i) => r.subarray(i * 5184, (i + 1) * 5184)); };
  const far = (p, q) => p.map((x, i) => { let d = 0; for (let k = 0; k < x.length; k++) d += Math.abs(x[k] - q[i][k]); return d / x.length; }).map((d, i) => [d, i]).filter(x => x[0] > 1).map(x => x[1]);
  pic('red'); write('TWO');
  if (run() !== 0) throw new Error('reused frames on a first render');
  const v1 = frames(vid); if (!fs.readdirSync(path.join(proj, 'build', 'pieces')).some(f => f.endsWith('.mp4'))) return 'skipped: this encoder draws every frame each time';
  const N = v1.length;       // 12 s and the short hold at the end
  if (run() !== N) throw new Error('an unchanged reel was drawn again');
  write('TWELVE'); const r2 = run(), v2 = frames(vid), d2 = far(v1, v2);
  if (r2 !== N - 60 || !d2.length || d2.some(f => f < 60 || f >= 120)) throw new Error(`a changed word: reused ${r2} of ${N}, frames that changed: ${d2[0]}–${d2.at(-1)}`);
  pic('blue'); const r3 = run(), v3 = frames(vid), d3 = far(v2, v3);
  if (r3 !== 120 || !d3.length || d3.some(f => f < 120)) throw new Error(`a swapped picture: reused ${r3} of ${N}, frames that changed: ${d3[0]}–${d3.at(-1)}`);
  const ps = path.join(proj, 'build', 'pieces'), used = JSON.parse(fs.readFileSync(path.join(ps, 'used.json'), 'utf8')).preview[0]; fs.rmSync(path.join(ps, used[1] + '.mp4'));
  if (run() !== N - 30) throw new Error('one lost piece should cost 30 frames');
  if (run('--fresh') !== 0) throw new Error('--fresh reused frames');
  const bad = far(v3, frames(vid)); if (bad.length) throw new Error('reused and fully drawn videos differ at frames ' + bad.slice(0, 8).join(', '));
  return `unchanged: all ${N} frames reused; a word and a picture cost only their own 4 s; the result equals a full render`;
});
t('16:9 split fits tall art above the subtitles; big stamps, "+" counters and blueprint file flags', () => {
  const proj = path.join(tmpProj, 'wide-fit'); fs.mkdirSync(path.join(proj, 'art'), { recursive: true });
  fs.writeFileSync(path.join(proj, 'art', 'door.svg'), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 800"><rect x="20" y="20" width="260" height="760" fill="#5A3A1B" stroke="#111" stroke-width="10"/></svg>');
  fs.writeFileSync(path.join(proj, 'reel.json'), JSON.stringify({ format: { width: 1920, height: 1080 }, scenes: [
    { id: 'door', duration: 2, headline: ['DOOR'], visual: { type: 'art', svg_file: 'art/door.svg', w: 600, shadow: false } },
    { id: 'raw', duration: 2, headline: ['RAW'], visual: { type: 'art', svg_file: 'art/door.svg', w: 600, shadow: false, fit: false } }] }));
  const r = spawnSync(process.execPath, [path.join(HERE, 'render.mjs'), proj, '--stills'], { encoding: 'utf8', cwd: ROOT, maxBuffer: 64 << 20 });
  if (r.status !== 0) throw new Error((r.stderr || r.stdout).slice(-400));
  const row = f => spawnSync('ffmpeg', ['-v', 'error', '-i', path.join(proj, 'build', 'stills', f), '-vf', 'crop=120:4:1322:1000,scale=1:1', '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], { maxBuffer: 1 << 20 }).stdout?.[0];
  const [fit, raw] = [row('01.png'), row('02.png')];
  if (!(fit > 150 && raw < 110)) throw new Error(`door at y 1000: fitted ${fit} (want paper), fit:false ${raw} (want the door)`);
  const p2 = path.join(tmpProj, 'stamp-fit'); fs.mkdirSync(p2, { recursive: true });
  fs.writeFileSync(path.join(p2, 'reel.json'), JSON.stringify({ scenes: [
    { id: 'st', duration: 2, headline: ['SAME'], overlays: [{ type: 'stamp', size: 'big', text: 'SAME MOMENT AGAIN', rot: -5, x: 540, y: 1100, at: 0.2 }, { type: 'counter', value: '+10%', y: 1400, at: 0.2 }] },
    { id: 'lab', theme: 'dark', look: 'blueprint', duration: 2, headline: ['FILE'], overlays: [{ type: 'labfile', title: 'VENUS', x: 540, y: 1100, rows: [['#1', 'CLASSIFIED', true]] }] }] }));
  const r2 = spawnSync(process.execPath, [path.join(HERE, 'render.mjs'), p2, '--stills'], { encoding: 'utf8', cwd: ROOT, maxBuffer: 64 << 20 });
  const all = (r2.stdout || '') + (r2.stderr || '');
  if (r2.status !== 0 || /off canvas|page error/i.test(all)) throw new Error('stamp/counter scene: ' + all.slice(-400));
  // the stamp's ink stays inside the frame: the outer 30 px columns hold no stamp red
  const edge = spawnSync('ffmpeg', ['-v', 'error', '-i', path.join(p2, 'build', 'stills', '01.png'), '-vf', 'crop=30:200:0:1000,format=rgb24,scale=1:1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 1 << 20 }).stdout;
  if (edge && edge[0] - edge[2] > 40) throw new Error('the big stamp runs off the left edge');
  return `tall art fitted (row ${fit} vs ${raw} with fit:false); long big stamp kept in frame`;
});
const IMGGEN = await import('./imagegen.mjs');
t('imagegen: scene prompts fill the frame instead of being cut out', () => {
  const m = IMGGEN;
  if (!m.isScene({ image_prompt: 'a sea of clouds seen from a plane' }) || !m.isScene({ image_prompt: 'the deep ocean, a faint light' })) throw new Error('scene prompt not detected');
  if (m.isScene({ image_prompt: 'a bird flying across the night sky' }) || m.isScene({ image_prompt: 'a human heart' })) throw new Error('a subject read as a scene');
  if (!m.isScene({ image_prompt: 'a cat', cutout: false }) || m.isScene({ image_prompt: 'a skyline', cutout: true })) throw new Error('cutout hint ignored');
  for (const st of Object.keys(m.STYLES)) { const p = m.fullPrompt({ image_prompt: 'the deep ocean' }, st);
    if (/isolated|generous empty margin|centred with empty space|on a plain (pure )?white background|solid black background/i.test(p)) throw new Error(`${st} still asks for a cut-out: ${p}`); }
  return 'scene words lead the prompt → full frame in every style; cutout true/false wins';
});
t('ink auto keeps dark hair, caption band covers art and compare labels, cut-ins split long shots', () => {
  const proj = path.join(tmpProj, 'why04'); fs.mkdirSync(path.join(proj, 'art'), { recursive: true }); fs.mkdirSync(path.join(proj, 'build'), { recursive: true });
  fs.writeFileSync(path.join(proj, 'art', 'mic.svg'), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 600"><clipPath id="c"><rect x="40" y="10" width="120" height="580" rx="40"/></clipPath><g clip-path="url(#c)"><rect width="200" height="600" fill="url(#kit-metal)"/></g><rect x="40" y="10" width="120" height="580" rx="40" fill="none" stroke="#2b2420" stroke-width="6"/></svg>');
  fs.writeFileSync(path.join(proj, 'art', 'head.svg'), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400"><clipPath id="h"><circle cx="200" cy="220" r="150"/></clipPath><g clip-path="url(#h)"><rect width="400" height="400" fill="url(#kit-skin)"/></g><path d="M60 200 C 60 60, 340 60, 340 200 L 300 150 L 100 150 Z" fill="#3B2A22"/><circle cx="150" cy="240" r="12" fill="#111"/><circle cx="250" cy="240" r="12" fill="#111"/><circle cx="200" cy="220" r="150" fill="none" stroke="#111" stroke-width="6"/></svg>');
  const LONG = 'This is a long line that keeps going on and on so the scene lasts well over five seconds on screen today friends';
  const reel = { title: 'w4', subtitles: { burn: true }, scenes: [
    { id: 'mic', vo: 'The studio mic sits here and it is tall.', headline: ['THE', 'MIC'], visual: { type: 'art', svg_file: 'art/mic.svg', w: 420, y: 1020 } },
    { id: 'cmp', vo: 'What the mic hears versus what you hear.', headline: ['TWO', 'VOICES'], visual: { type: 'compare', left: { svg_file: 'art/mic.svg', label: 'WHAT THE MIC HEARS', w: 120 }, right: { svg_file: 'art/mic.svg', label: 'WHAT YOU HEAR', w: 120 } } },
    { id: 'hair', theme: 'dark', vo: 'Your head bone carries it.', headline: ['HEAD', 'BONE'], visual: { type: 'art', svg_file: 'art/head.svg', ink: 'auto', w: 700 } },
    { id: 'stamped', vo: LONG, headline: ['STAMP'], overlays: [{ type: 'stamp', text: 'TRUE', at: '50%' }] },
    { id: 'plain', vo: LONG, headline: ['PLAIN'] }] };
  fs.writeFileSync(path.join(proj, 'reel.json'), JSON.stringify(reel));
  const tm = {}; for (const x of reel.scenes) { const w = x.vo.split(/\s+/); tm[x.id] = { file: 'build/none.mp3', duration: w.length * 0.37 + 0.3, words: w.map((q, i) => ({ w: q, s: i * 0.37, e: i * 0.37 + 0.32 })) }; }
  fs.writeFileSync(path.join(proj, 'build', 'timings.json'), JSON.stringify({ scenes: tm }));
  const r = spawnSync(process.execPath, [path.join(HERE, 'render.mjs'), proj, '--stills'], { encoding: 'utf8', cwd: ROOT, maxBuffer: 64 << 20 });
  const all = (r.stdout || '') + (r.stderr || '');
  if (r.status !== 0) throw new Error('render failed: ' + all.slice(-300));
  if (!/mic: "art art\/mic\.svg" → subtitle band/.test(all)) throw new Error('art in the caption band not flagged');
  if (!/cmp: "WHAT THE MIC HEARS" → subtitle band/.test(all)) throw new Error('compare label in the caption band not flagged');
  if (/hair:.*low contrast/.test(all)) throw new Error('dark hair with a light outline flagged as low contrast');
  if (/- stamped:/.test(all) || !/- plain:/.test(all)) throw new Error('a mid-line stamp should split the shot (and only that scene)');
  // pixels: hair stays brown, eyes stay dark, the outline turns light (still 03, art centred at x 540)
  const px = (x, y) => spawnSync('ffmpeg', ['-v', 'error', '-i', path.join(proj, 'build', 'stills', '03.png'), '-vf', `crop=4:4:${x - 2}:${y - 2},scale=1:1`, '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], { maxBuffer: 1 << 20 }).stdout?.[0];
  const hair = px(540, 1020), eye = px(453, 1247), line = Math.max(...[946, 950, 954].map(y => px(540, y)));
  if (!(hair < 90)) throw new Error('dark hair turned light (' + hair + ')');
  if (!(eye < 70)) throw new Error('eye on the skin turned light (' + eye + ')');
  if (!(line > 150)) throw new Error('outline on the dark page stayed dark (' + line + ')');
  return 'mic + compare label in the band, hair not flagged, stamp splits the shot';
});
t('localize: late punch words get punch_at, new beats from the lines file, beats block for long scenes', () => {
  const srcP = path.join(tmpProj, 'loc-src'), out = path.join(tmpProj, 'loc-src-ur'); fs.mkdirSync(srcP, { recursive: true });
  fs.writeFileSync(path.join(srcP, 'reel.json'), JSON.stringify({ title: 'Voice', scenes: [
    { id: 'hook', vo: 'Why does your voice sound weird on a mic?', headline: ['WHY', 'MIC'] },
    { id: 'long', vo: 'Because inside your head the bones carry the low notes to your ears and nobody else ever hears that part at all', headline: ['BONES'] }] }));
  const lp = path.join(tmpProj, 'lines.ur.json');
  fs.writeFileSync(lp, JSON.stringify({
    hook: { vo: 'آپ کی آواز عجیب کیوں لگتی ہے جب سنیں MIC', headline: ['KYUN', 'MIC'] },
    long: { vo: 'کیونکہ آپ کے سر کے اندر ہڈیاں نیچے سر کانوں تک لے جاتی ہیں اور یہ حصہ کوئی اور کبھی نہیں سنتا بالکل بھی نہیں', beats: [{ at: 'word:ہڈیاں', visual: { type: 'art', svg_file: '@lib/skull.svg' } }] } }));
  const r = spawnSync(process.execPath, [path.join(HERE, 'localize.mjs'), srcP, '--lang', 'ur', '--lines', lp, '--out', out], { encoding: 'utf8', cwd: ROOT });
  const log = (r.stdout || '') + (r.stderr || '');
  if (r.status !== 0) throw new Error('localize failed: ' + log.slice(-300));
  const o = JSON.parse(fs.readFileSync(path.join(out, 'reel.json'), 'utf8')), hook = o.scenes.find(x => x.id === 'hook'), lg = o.scenes.find(x => x.id === 'long');
  if (hook.punch_at !== 0.6 || !/punch line said late in 1 line/.test(log)) throw new Error('late punch word not given punch_at: ' + hook.punch_at);
  if (!lg.beats || lg.beats.length !== 1 || lg.beats[0].visual.svg_file !== '@lib/skull.svg') throw new Error('new beat from the lines file not added');
  // the beats block: the long scene without its beat, voiced slowly, gets a ready lines.ur.json block
  delete lg.beats; fs.writeFileSync(path.join(out, 'reel.json'), JSON.stringify(o));
  fs.mkdirSync(path.join(out, 'build'), { recursive: true });
  const tm = {}; for (const x of o.scenes) { const w = x.vo.split(/\s+/); tm[x.id] = { file: 'build/none.mp3', duration: w.length * 0.45 + 0.3, words: w.map((q, i) => ({ w: q, s: i * 0.45, e: i * 0.45 + 0.4 })) }; }
  fs.writeFileSync(path.join(out, 'build', 'timings.json'), JSON.stringify({ scenes: tm }));
  const st = spawnSync(process.execPath, [path.join(HERE, 'render.mjs'), out, '--stills'], { encoding: 'utf8', cwd: ROOT, maxBuffer: 64 << 20 });
  if (st.status !== 0) throw new Error('render failed: ' + (st.stderr || '').slice(-300));
  const bf = path.join(out, 'build', 'beats.ur.json');
  if (!fs.existsSync(bf)) throw new Error('no beats.ur.json block written');
  const b = JSON.parse(fs.readFileSync(bf, 'utf8'));
  if (!b.long?.beats?.[0]?.at) throw new Error('beats block has no "at" for the long scene: ' + JSON.stringify(b));
  return `punch_at 0.6 on a verb-final line, beat added, block → ${b.long.beats[0].at}`;
});
t('one render per project: a live lock stops a second render, a stale one is taken over', () => {
  const p = path.join(tmpProj, 'lock'); fs.mkdirSync(path.join(p, 'build'), { recursive: true });
  fs.writeFileSync(path.join(p, 'reel.json'), JSON.stringify({ scenes: [{ id: 'a', duration: 1.5, headline: ['LOCK'] }] }));
  const lock = path.join(p, 'build', '.render.lock');
  fs.writeFileSync(lock, JSON.stringify({ pid: process.pid, started: new Date().toISOString(), args: ['--stills'] }));   // this test process: alive
  const busy = spawnSync(process.execPath, [path.join(HERE, 'render.mjs'), p, '--stills'], { encoding: 'utf8', cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
  if (busy.status !== 3 || !/another render of this project is running/.test(busy.stderr)) throw new Error('a live lock did not stop the render: ' + busy.status + ' ' + busy.stderr.slice(-200));
  fs.writeFileSync(lock, JSON.stringify({ pid: 4194000, started: new Date().toISOString() }));                         // no such process
  const ok = spawnSync(process.execPath, [path.join(HERE, 'render.mjs'), p, '--stills'], { encoding: 'utf8', cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 << 20 });
  if (ok.status !== 0) throw new Error('a stale lock blocked the render: ' + ok.stderr.slice(-300));
  if (fs.existsSync(lock)) throw new Error('the lock was left behind after the render');
  return 'live lock → exit 3 with a message; stale lock taken over and removed at the end';
});
t('localize: visual lists merge by position, cues in them are mapped, "#2" picks an occurrence, length estimated', () => {
  const srcP = path.join(tmpProj, 'loc2'), out = path.join(tmpProj, 'loc2-ur'); fs.mkdirSync(path.join(srcP, 'build'), { recursive: true });
  const vo = 'Four billion years ago the first cells appeared and then four more things happened';
  fs.writeFileSync(path.join(srcP, 'reel.json'), JSON.stringify({ title: 'Time', scenes: [
    { id: 'n', vo, headline: ['TIME'], visual: { type: 'notepad', lines: [{ text: 'FOUR BILLION', at: 'word:four' }, { text: 'FIRST CELLS', at: 'word:cells' }] },
      overlays: [{ type: 'chip', text: 'MORE', at: 'word:more' }] }] }));
  const w = vo.split(' '); fs.writeFileSync(path.join(srcP, 'build', 'timings.json'), JSON.stringify({ scenes: { n: { duration: w.length * 0.4, words: w.map((q, i) => ({ w: q, s: i * 0.4, e: i * 0.4 + 0.35 })) } } }));
  const lp = path.join(tmpProj, 'lines2.ur.json');
  fs.writeFileSync(lp, JSON.stringify({ n: { vo: 'چار ارب سال پہلے پہلے خلیے بنے اور پھر چار اور باتیں ہوئیں',
    cues: { cells: 'خلیے', more: 'چار#2' }, visual: { lines: [{ text: 'چار ارب' }, { text: 'پہلے خلیے', at: 'word:cells' }] } } }));
  const r = spawnSync(process.execPath, [path.join(HERE, 'localize.mjs'), srcP, '--lang', 'ur', '--lines', lp, '--out', out], { encoding: 'utf8', cwd: ROOT });
  const log = (r.stdout || '') + (r.stderr || '');
  if (r.status !== 0) throw new Error('localize failed: ' + log.slice(-300));
  const s = JSON.parse(fs.readFileSync(path.join(out, 'reel.json'), 'utf8')).scenes[0], L = s.visual.lines;
  if (L.length !== 2 || L[0].text !== 'چار ارب' || !L[0].at || L[0].at === 'word:four') throw new Error('first notepad line lost its cue or kept the English word: ' + JSON.stringify(L[0]));
  if (L[1].at !== 'word:خلیے') throw new Error('an English cue in the lines file was not mapped: ' + L[1].at);
  if (s.overlays[0].at !== 'word:چار#2') throw new Error('"#2" cue not kept: ' + s.overlays[0].at);
  if (/cue "more"/.test(log)) throw new Error('"#2" cue still warned');
  if (!/estimated voice length: ~\d+ s \(source \d+ s/.test(log)) throw new Error('no length estimate:\n' + log);
  return `list merged (${L.length} items, cues kept), word:cells → خلیے, چار#2 kept, estimate printed`;
});
t('match-cut montage, sliding headline, first-frame cover, music skips a silent intro', () => {
  const proj = path.join(tmpProj, 'ideas'); fs.mkdirSync(path.join(proj, 'build'), { recursive: true }); fs.mkdirSync(path.join(proj, 'audio'), { recursive: true });
  const reel = { title: 'ideas', audio: { music: 'audio/track.wav', bed: 'none' }, scenes: [
    { id: 'hook', lead: 1, vo: 'A whole town could not stop dancing.', headline: ['WHOLE TOWN', 'DANCING'], headline_style: 'slide' },
    { id: 'papers', vo: 'Every paper called it the dancing plague.', headline: ['EVERY', 'PAPER'],
      visual: { type: 'matchcut', word: 'plague', pages: ['Dancing plague grips Strasbourg', 'Strange plague spreads', 'Doctors baffled by plague', 'Plague of dancers reaches 400'] } }] };
  fs.writeFileSync(path.join(proj, 'reel.json'), JSON.stringify(reel));
  // voice: a tone per scene; music: 2.5 s of silence, then a tone
  sh('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=f=220:d=2.6:sample_rate=48000', path.join(proj, 'audio', 'v.wav')]);
  sh('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo:d=2.5', '-f', 'lavfi', '-i', 'sine=f=660:d=6:sample_rate=48000', '-filter_complex', '[1]aformat=channel_layouts=stereo[t];[0][t]concat=n=2:v=0:a=1', path.join(proj, 'audio', 'track.wav')]);
  const tm = {}; for (const x of reel.scenes) { const w = x.vo.split(/\s+/); tm[x.id] = { file: 'audio/v.wav', duration: 2.6, words: w.map((q, i) => ({ w: q, s: i * 0.33, e: i * 0.33 + 0.3 })) }; }
  fs.writeFileSync(path.join(proj, 'build', 'timings.json'), JSON.stringify({ scenes: tm }));
  const run = a => { const r = spawnSync(process.execPath, [path.join(HERE, 'render.mjs'), proj, ...a], { encoding: 'utf8', cwd: ROOT, maxBuffer: 64 << 20 }); const all = (r.stdout || '') + (r.stderr || ''); if (r.status !== 0 || /\[page error\]/.test(all)) throw new Error('render ' + a.join(' ') + ' failed: ' + all.slice(-400)); return all; };
  if (!/frame 0 is the empty page/.test(run(['--stills']))) throw new Error('empty first frame not mentioned');
  // the sliding strip moves between two words; the montage cuts between pages
  run(['--at', '1.4,2.1,3.75,4.05']);
  const st = f => fs.readFileSync(path.join(proj, 'build', 'stills', f));
  if (st('at-1.4s.png').equals(st('at-2.1s.png'))) throw new Error('sliding headline did not move');
  if (st('at-3.75s.png').equals(st('at-4.05s.png'))) throw new Error('match-cut pages did not change');
  // full render with "first_frame": "cover": frame 0 is the cover; the music is audible before the voice starts (lead 1 s)
  reel.first_frame = 'cover'; fs.writeFileSync(path.join(proj, 'reel.json'), JSON.stringify(reel));
  run([]);
  const mp4 = path.join(proj, 'out', fs.readdirSync(path.join(proj, 'out')).find(f => f.endsWith('.mp4')));
  const g = (a, f) => spawnSync('ffmpeg', ['-v', 'error', '-i', a, ...f, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 1 << 24 }).stdout;      // colours, not raw brightness: video and PNG weigh red, green and blue differently
  const f0 = g(mp4, ['-vf', 'select=eq(n\\,0),scale=54:96:in_color_matrix=bt709:in_range=tv', '-frames:v', '1']), cv = g(path.join(proj, 'out', 'cover.png'), ['-vf', 'scale=54:96']);
  let d = 0; for (let i = 0; i < f0.length; i++) d += Math.abs(f0[i] - cv[i]); d /= f0.length;
  if (!(d < 4)) throw new Error('frame 0 is not the cover (mean difference ' + d.toFixed(1) + ')'); console.log('      cover difference ' + d.toFixed(2));
  const vol = spawnSync('ffmpeg', ['-hide_banner', '-i', mp4, '-af', 'atrim=0.4:0.9,volumedetect', '-f', 'null', '-'], { encoding: 'utf8' }).stderr.match(/mean_volume: (-?[\d.]+) dB/);
  if (!vol || +vol[1] < -60) throw new Error('music still silent before the voice (' + (vol && vol[1]) + ' dB): its silent intro was not skipped');
  return `first-frame note, strip slides, pages cut, frame 0 = cover (Δ ${d.toFixed(1)}), music at ${vol[1]} dB before the voice`;
});
t('busy drawings read whole, still reels warned, entrance sounds, music genres shown', () => {
  const proj = path.join(tmpProj, 'motion'); fs.mkdirSync(path.join(proj, 'art'), { recursive: true });
  // 340 pale bumps drawn before the dark outline: the contrast check must reach the outline (it stopped at 300 shapes)
  let bumps = ''; for (let i = 0; i < 340; i++) bumps += `<circle cx="${60 + (i % 34) * 15}" cy="${80 + Math.floor(i / 34) * 14}" r="5" fill="#EFE6D6"/>`;
  fs.writeFileSync(path.join(proj, 'art', 'bumpy.svg'), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 260"><rect x="40" y="60" width="520" height="160" rx="60" fill="#EDE3D2"/>${bumps}<rect x="40" y="60" width="520" height="160" rx="60" fill="none" stroke="#2b2420" stroke-width="6"/></svg>`);
  const sc = [{ id: 'bumpy', duration: 2.5, headline: ['BUMPY'], visual: { type: 'art', svg_file: 'art/bumpy.svg', w: 800 } }];
  for (let i = 0; i < 4; i++) sc.push({ id: 'still' + i, duration: 2.5, headline: ['STILL ' + i], visual: { type: 'art', svg_file: '@lib/brain.svg', motion: 'none', enter: 'fadeUp' } });
  sc.push({ id: 'slide', duration: 2.5, headline: ['SLIDE'], visual: { type: 'art', svg_file: '@lib/arm.svg', enter: 'slideL', at: 0.5 } });
  sc.push({ id: 'drop', duration: 2.5, headline: ['DROP'], visual: { type: 'art', svg_file: '@lib/glass.svg', enter: 'drop', at: 0.3 } });
  sc.push({ id: 'own', duration: 2.5, headline: ['OWN'], visual: { type: 'art', svg_file: '@lib/eye.svg', enter: 'spring', sfx: { find: 'cat hiss', fallback: 'pop' } } });
  fs.writeFileSync(path.join(proj, 'reel.json'), JSON.stringify({ title: 'motion', audio: { music_mood: 'suspense' }, scenes: sc }));
  const r = spawnSync(process.execPath, [path.join(HERE, 'render.mjs'), proj, '--stills'], { encoding: 'utf8', cwd: ROOT, maxBuffer: 64 << 20 });
  const all = (r.stdout || '') + (r.stderr || '');
  if (r.status !== 0) throw new Error('render failed: ' + all.slice(-300));
  if (/bumpy: "illustration" → low contrast/.test(all)) throw new Error('a pale drawing with a dark outline flagged as low contrast');
  if (!/4\/8 drawings are still/.test(all)) throw new Error('still drawings not warned:\n' + all.slice(-600));
  if (!/the same entrance \("fadeUp"\) in \d+ scenes in a row/.test(all)) throw new Error('repeated entrance not warned');
  const ev = JSON.parse(fs.readFileSync(path.join(proj, 'build', 'sfx.json'), 'utf8'));
  const near = (type, t) => ev.some(e => e.type === type && Math.abs(e.t - t) < 0.5);
  const s5 = 2.5 * 5, s6 = 2.5 * 6, s7 = 2.5 * 7;   // fixed 2.5 s scenes
  if (!near('whoosh', s5 + 0.5)) throw new Error('slideL made no whoosh: ' + JSON.stringify(ev.filter(e => e.t > s5 - 0.2 && e.t < s6)));
  if (!near('thud', s6 + 0.3 + 0.33)) throw new Error('drop made no thud as it landed');
  if (ev.some(e => e.type === 'pop' && Math.abs(e.t - (s7 + 0.11)) < 0.2) || !ev.some(e => e.find === 'cat hiss')) throw new Error('an object with its own sfx should use it instead');
  if (fs.existsSync(path.join(ROOT, 'sfx-library', 'music', 'index.json')) && !/music \(this reel\): ".+" by .+ · .+\.mp3/.test(all)) throw new Error('the chosen music track is not shown');
  return 'outline past 300 shapes counts, 4/8 still + repeated entrance warned, whoosh/thud/own find cue';
});
t('find sounds that fail are reported (skipped, or their fallback); credits list only what this render mixes', () => {
  const proj = path.join(tmpProj, 'credits'); fs.mkdirSync(path.join(proj, 'build'), { recursive: true }); fs.mkdirSync(path.join(proj, 'audio'), { recursive: true });
  sh('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=f=220:d=2:sample_rate=48000', path.join(proj, 'audio', 'v.wav')]);
  sh('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=f=330:d=4:sample_rate=48000', path.join(proj, 'audio', 'bed.wav')]);
  fs.writeFileSync(path.join(proj, 'reel.json'), JSON.stringify({ title: 'credits', audio: { music: 'audio/bed.wav' }, scenes: [
    { id: 'a', vo: 'One two three.', headline: ['ONE'], sfx: [{ find: 'zzqx unicorn burp', at: 0.3 }, { find: 'qqzx glass dragon', fallback: 'pop', at: 0.8 }] }] }));
  fs.writeFileSync(path.join(proj, 'build', 'timings.json'), JSON.stringify({ scenes: { a: { file: 'audio/v.wav', duration: 2, words: ['One', 'two', 'three.'].map((w, i) => ({ w, s: i * 0.5, e: i * 0.5 + 0.4 })) } } }));
  fs.writeFileSync(path.join(proj, 'credits.json'), JSON.stringify([{ kind: 'music', file: 'music: playful-old.mp3', title: 'Old track' }, { kind: 'sound', file: 'sfx/old-hiss.mp3', title: 'old hiss' }, { kind: 'photo', file: 'art/p.jpg', title: 'kept photo', licence: 'cc0', source: 'test', page: 'https://example.org' }]));
  const r = spawnSync(process.execPath, [path.join(HERE, 'render.mjs'), proj, '--offline'], { encoding: 'utf8', cwd: ROOT, maxBuffer: 64 << 20 });
  const all = (r.stdout || '') + (r.stderr || '');
  if (r.status !== 0) throw new Error('render failed: ' + all.slice(-400));
  if (!/"zzqx unicorn burp" at 0\.3 s → skipped: not in the library and offline/.test(all)) throw new Error('missing find sound not reported as skipped:\n' + all.slice(-500));
  if (!/"qqzx glass dragon" at 0\.8 s → pop \(its fallback\)/.test(all)) throw new Error('find fallback not reported');
  const cr = JSON.parse(fs.readFileSync(path.join(proj, 'credits.json'), 'utf8'));
  if (cr.some(c => c.kind === 'music' || c.kind === 'sound')) throw new Error('stale music/sound credits kept: ' + JSON.stringify(cr));
  if (!cr.some(c => c.kind === 'photo')) throw new Error('a photo credit was removed');
  return 'skipped + fallback reported with the reason; old music and sound credits dropped, photo kept';
});
t('broken sounds never stop a render: a bad cached take is removed, a bad own file falls back to a preset', () => {
  const lib = path.join(tmpProj, 'lib-bad'), proj = path.join(tmpProj, 'badsfx');
  for (const d of [lib, path.join(proj, 'build'), path.join(proj, 'audio'), path.join(proj, 'sfx')]) fs.mkdirSync(d, { recursive: true });
  // the real failure: a 236-byte "mp3" (an ID3 header and one empty frame), still listed in index.json
  const bad = Buffer.concat([Buffer.from('ID3\x03\x00\x00\x00\x00\x00\x00', 'latin1'), Buffer.from([0xFF, 0xFB, 0x90, 0x64]), Buffer.alloc(222)]);
  fs.writeFileSync(path.join(lib, 'steam-hiss-12a4ac64a2.mp3'), bad); fs.writeFileSync(path.join(proj, 'sfx', 'broken.mp3'), bad);
  fs.writeFileSync(path.join(lib, 'index.json'), JSON.stringify({ 'steam-hiss-12a4ac64a2.mp3': { query: 'steam hiss', id: 'freesound:1', title: 'Hiss', creator: 'x', licence: 'cc0', source: 'test', page: 'https://example.org' } }));
  sh('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'anoisesrc=d=1.2:a=0.2', path.join(lib, 'steam-hiss-good.wav')]);
  sh('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=f=220:d=2.4:sample_rate=48000', path.join(proj, 'audio', 'v.wav')]);
  const vo = 'The pressure builds until the valve gives way.', w = vo.split(' ');
  fs.writeFileSync(path.join(proj, 'reel.json'), JSON.stringify({ title: 'hiss', audio: { bed: 'none' }, scenes: [{ id: 'a', vo, headline: ['HISS'],
    sfx: [{ at: 0.4, file: 'sfx/broken.mp3' }, { at: 1.0, find: 'steam hiss' }] }] }));
  fs.writeFileSync(path.join(proj, 'build', 'timings.json'), JSON.stringify({ scenes: { a: { file: 'audio/v.wav', duration: 2.4, words: w.map((q, i) => ({ w: q, s: i * 0.28, e: i * 0.28 + 0.25 })) } } }));
  const r = spawnSync(process.execPath, [path.join(HERE, 'render.mjs'), proj, '--offline'], { encoding: 'utf8', cwd: ROOT, env: { ...process.env, CLIFF_SFX_LIBRARY: lib }, maxBuffer: 64 << 20, stdio: ['ignore', 'pipe', 'pipe'] });
  const all = (r.stdout || '') + (r.stderr || '');
  if (r.status !== 0 || !fs.readdirSync(path.join(proj, 'out')).some(f => f.endsWith('.mp4'))) throw new Error('render failed: ' + all.slice(-500));
  if (!/won't play \(empty or broken file\): broken\.mp3/.test(all)) throw new Error('bad own sound not reported');
  if (!/removed a broken cached sound: steam-hiss-12a4ac64a2\.mp3/.test(all)) throw new Error('bad cached take not removed:\n' + all.slice(-400));
  if (fs.existsSync(path.join(lib, 'steam-hiss-12a4ac64a2.mp3')) || JSON.parse(fs.readFileSync(path.join(lib, 'index.json'), 'utf8'))['steam-hiss-12a4ac64a2.mp3']) throw new Error('the broken take is still in the library');
  return 'video made; broken cached take removed from disk and index, the good take used; own broken file → preset';
});
t('quiet music moods skip rock-tagged tracks; loud tags warn inside compound tags', () => {
  const lib = path.join(tmpProj, 'lib'), md = path.join(lib, 'music'); fs.mkdirSync(md, { recursive: true });
  const tracks = { 'suspense-a.mp3': 'ambient,filmscore,rock', 'suspense-b.mp3': 'psychedelicrock', 'suspense-c.mp3': 'ambient,downtempo' };
  const idx = {}; for (const [f, g] of Object.entries(tracks)) { sh('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=f=200:d=1', path.join(md, f)]); idx[f] = { mood: 'suspense', id: 'x-' + f, title: 'T ' + f, creator: 'c', licence: 'cc0', source: 'test', page: 'https://example.org', genres: g }; }
  fs.writeFileSync(path.join(md, 'index.json'), JSON.stringify(idx));
  const env = { ...process.env, CLIFF_SFX_LIBRARY: lib };
  const pick = (opts) => spawnSync(process.execPath, ['--input-type=module', '-e', `const m = await import(${JSON.stringify(pathToFileURL(path.join(HERE, 'sfx.mjs')).href)}); const out = []; for (const key of 'abcdefghij') { const r = await m.findMusic('suspense', { key, allowNetwork: false, ...${JSON.stringify(opts)} }); out.push(r && r.genres); } console.log(JSON.stringify(out));`], { encoding: 'utf8', env });
  const on = JSON.parse(pick({}).stdout || '[]'), off = JSON.parse(pick({ defaultAvoid: false }).stdout || '[]');
  if (!on.length || on.some(g => /rock/.test(g))) throw new Error('suspense picked a rock-tagged track: ' + JSON.stringify(on));
  if (!off.some(g => /rock/.test(g))) throw new Error('music_avoid_default false should allow them again: ' + JSON.stringify(off));
  // the warning: a compound tag ("psychedelicrock") still warns, even with an unrelated music_avoid entry
  const proj = path.join(tmpProj, 'loud'); fs.mkdirSync(proj, { recursive: true });
  for (const key of ['k1', 'k2', 'k3', 'k4', 'k5', 'k6']) {
    fs.writeFileSync(path.join(proj, 'reel.json'), JSON.stringify({ title: key, audio: { music_mood: 'suspense', music_avoid_default: false, music_avoid: ['suspense-a.mp3', 'suspense-c.mp3'] }, scenes: [{ id: 'a', duration: 1, headline: ['A'] }] }));
    const r = spawnSync(process.execPath, [path.join(HERE, 'render.mjs'), proj, '--stills', '--offline'], { encoding: 'utf8', cwd: ROOT, env, maxBuffer: 64 << 20 });
    const all = (r.stdout || '') + (r.stderr || '');
    const shown = (all.match(/music \(this reel\): .* · (suspense-\w\.mp3)/) || [])[1];
    const kept = JSON.parse(fs.readFileSync(path.join(proj, 'credits.json'), 'utf8')).find(c => c.kind === 'music')?.file;
    if (!shown || kept !== 'music: ' + shown) throw new Error(`--stills showed ${shown} but kept ${kept} for the render`);
    fs.rmSync(path.join(proj, 'credits.json'));      // each key picks afresh
    if (/music \(this reel\): "T suspense-b\.mp3"/.test(all)) {
      if (!/looks like rock \(tags: psychedelicrock/.test(all)) throw new Error('psychedelicrock did not warn:\n' + all.slice(-400));
      return 'rock-tagged skipped by default (10 keys), allowed with music_avoid_default false, "psychedelicrock" warns';
    }
  }
  throw new Error('the psychedelicrock track was never picked');
});
t('Urdu question ending counts, effects on a line\'s last word warned, localize names a split line', () => {
  const proj = path.join(tmpProj, 'kfc'); fs.mkdirSync(path.join(proj, 'build'), { recursive: true });
  const reel = { title: 'kfc', scenes: [
    { id: 'pad', vo: 'They asked for chicken that was fried', headline: ['THE', 'ORDER'], visual: { type: 'notepad', lines: [{ text: 'grilled chicken', strike_at: 'word:fried', replace: 'fried', replace_at: 'word:fried' }] } },
    { id: 'end', vo: 'سچ یا ڈرامہ؟ کمنٹ میں بتائیں۔', headline: ['SACH?'] }] };
  fs.writeFileSync(path.join(proj, 'reel.json'), JSON.stringify(reel));
  const tm = {}; for (const x of reel.scenes) { const w = x.vo.split(/\s+/); tm[x.id] = { file: 'build/none.mp3', duration: w.length * 0.35 + 0.2, words: w.map((q, i) => ({ w: q, s: i * 0.35, e: i * 0.35 + 0.3 })) }; }
  fs.writeFileSync(path.join(proj, 'build', 'timings.json'), JSON.stringify({ scenes: tm }));
  const r = spawnSync(process.execPath, [path.join(HERE, 'render.mjs'), proj, '--stills'], { encoding: 'utf8', cwd: ROOT, maxBuffer: 64 << 20 });
  const all = (r.stdout || '') + (r.stderr || '');
  if (r.status !== 0) throw new Error('render failed: ' + all.slice(-300));
  if (/ending closes everything/.test(all)) throw new Error('an Urdu question (؟) at the end was not counted');
  if (!/pad: notepad line 1 strike_at "word:fried" fires 0\.\d+ s before the cut/.test(all)) throw new Error('strike on the last word not warned:\n' + all.slice(-500));
  // localize: the source split a line into two scenes; the lines file still has both sentences in the first
  const src = path.join(tmpProj, 'split-src'); fs.mkdirSync(src, { recursive: true });
  fs.writeFileSync(path.join(src, 'reel.json'), JSON.stringify({ title: 'split', scenes: [{ id: 'hook', vo: 'He asked a robot for chicken.' }, { id: 'count', vo: 'About fifteen times.' }] }));
  const lp = path.join(tmpProj, 'lines.split.json');
  fs.writeFileSync(lp, JSON.stringify({ hook: { vo: 'اس نے روبوٹ سے چکن مانگا۔ تقریباً پندرہ بار۔' } }));
  const l = spawnSync(process.execPath, [path.join(HERE, 'localize.mjs'), src, '--lang', 'ur', '--lines', lp, '--out', path.join(tmpProj, 'split-ur')], { encoding: 'utf8', cwd: ROOT });
  const lo = (l.stdout || '') + (l.stderr || '');
  if (l.status === 0 || !/- count: "About fifteen times\."/.test(lo) || !/"hook" in the lines file has 2 sentences where the source has 1/.test(lo)) throw new Error('missing split line not explained:\n' + lo.slice(-500));
  return '؟ ending passes, last-word strike warned, split line named with a hint';
});
t('compare cards fit tall art under its label, chips on a drawing warned, workspace music_avoid', () => {
  const ws = path.join(tmpProj, 'ws6'), proj = path.join(ws, 'why05'); fs.mkdirSync(path.join(proj, 'art'), { recursive: true });
  fs.writeFileSync(path.join(proj, 'art', 'finger.svg'), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 520"><clipPath id="f"><rect x="60" y="10" width="120" height="500" rx="60"/></clipPath><g clip-path="url(#f)"><rect width="240" height="520" fill="url(#kit-skin)"/></g><rect x="60" y="10" width="120" height="500" rx="60" fill="none" stroke="#2b2420" stroke-width="6"/></svg>');
  fs.writeFileSync(path.join(proj, 'reel.json'), JSON.stringify({ title: 'why05', audio: { music_mood: 'suspense' }, scenes: [
    { id: 'cmp', duration: 2.5, headline: ['SOAK'], visual: { type: 'compare', cards: true, left: { svg_file: 'art/finger.svg', label: 'SOAK 1', w: 380 }, right: { svg_file: 'art/finger.svg', label: 'TYRE', w: 380 } } },
    { id: 'chip', duration: 2.5, headline: ['BODY'], visual: { type: 'art', svg_file: 'art/finger.svg', w: 420 }, overlays: [{ type: 'chip', text: 'WHY? 05', x: 540, y: 1100, at: 0 }] }] }));
  // the workspace avoids one track: no reel in the folder may get it
  const lib = path.join(tmpProj, 'lib6'), md = path.join(lib, 'music'); fs.mkdirSync(md, { recursive: true });
  const idx = {}; for (const f of ['suspense-x.mp3', 'suspense-y.mp3']) { sh('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=f=200:d=1', path.join(md, f)]); idx[f] = { mood: 'suspense', id: f, title: 'T ' + f, creator: f === 'suspense-x.mp3' ? 'Shopping Zombies' : 'Someone', licence: 'cc0', source: 'test', page: 'https://example.org', genres: 'ambient' }; }
  fs.writeFileSync(path.join(md, 'index.json'), JSON.stringify(idx));
  fs.writeFileSync(path.join(ws, 'style.json'), JSON.stringify({ music_avoid: ['shopping zombies'] }));
  const r = spawnSync(process.execPath, [path.join(HERE, 'render.mjs'), proj, '--stills', '--offline'], { encoding: 'utf8', cwd: ROOT, env: { ...process.env, CLIFF_SFX_LIBRARY: lib }, maxBuffer: 64 << 20 });
  const all = (r.stdout || '') + (r.stderr || '');
  if (r.status !== 0) throw new Error('render failed: ' + all.slice(-300));
  if (!/chip: "WHY\? 05" → covers part of the drawing/.test(all)) throw new Error('chip on the drawing not warned:\n' + all.slice(-500));
  if (/cmp: "(SOAK 1|TYRE)" →/.test(all)) throw new Error('compare label still flagged: ' + all.match(/cmp: .*/)?.[0]);
  if (!/music \(this reel\): "T suspense-y\.mp3"/.test(all)) throw new Error('the workspace music_avoid (an artist) was not applied: ' + (all.match(/music \(this reel\).*/) || ['none'])[0]);
  // with "label_dy" forcing the old spot, the label lands on the tall finger: that is warned
  const rj = JSON.parse(fs.readFileSync(path.join(proj, 'reel.json'), 'utf8')); rj.scenes[0].visual.left.label_dy = 300; fs.writeFileSync(path.join(proj, 'reel.json'), JSON.stringify(rj));
  const r2 = spawnSync(process.execPath, [path.join(HERE, 'render.mjs'), proj, '--stills', '--offline'], { encoding: 'utf8', cwd: ROOT, env: { ...process.env, CLIFF_SFX_LIBRARY: lib }, maxBuffer: 64 << 20 });
  if (!/cmp: "SOAK 1" → covers part of the drawing/.test((r2.stdout || '') + (r2.stderr || ''))) throw new Error('a label on its own tall drawing was not warned');
  return 'tall card art fitted (label below), label on art warned with label_dy, chip on art warned, workspace avoid by artist';
});
t('low-contrast warning names the culprits; a chip ends when the next takes its spot', () => {
  const proj = path.join(tmpProj, 'why06'); fs.mkdirSync(path.join(proj, 'art'), { recursive: true });
  fs.writeFileSync(path.join(proj, 'art', 'cup.svg'), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400"><rect x="100" y="160" width="200" height="200" rx="20" fill="#EEF2F6"/><circle cx="320" cy="250" r="40" fill="none" stroke="#E2E8F0" stroke-width="14"/><path class="draw" d="M160 140 q 20 -30 0 -60 M200 140 q 20 -30 0 -60 M240 140 q 20 -30 0 -60" fill="none" stroke="#E2E8F0" stroke-width="8"/><rect x="100" y="160" width="200" height="200" rx="20" fill="none" stroke="#E5E7EB" stroke-width="4"/></svg>');
  fs.writeFileSync(path.join(proj, 'reel.json'), JSON.stringify({ title: 'why06', scenes: [
    { id: 'cup', duration: 3, headline: ['COLD'], visual: { type: 'art', svg_file: 'art/cup.svg', w: 700 } },
    { id: 'chips', duration: 3, headline: ['TWO', 'CHIPS'], overlays: [{ type: 'chip', text: 'FIRST CHIP', x: 540, y: 900, at: 0.2 }, { type: 'chip', text: 'SECOND CHIP', x: 560, y: 920, at: 1.5 }] },
    { id: 'stack', duration: 3, headline: ['A', 'STACK'], overlays: [600, 690, 780, 870, 960].map((y, i) => ({ type: 'chip', text: 'LETTER ' + 'SUNNY'[i], x: 540, y, at: 0.2 + i * 0.3 })) },
    { id: 'pad', duration: 6.5, headline: ['NOTES'], visual: { type: 'notepad', lines: [{ text: 'one', at: 0.3 }, { text: 'two', at: 1.8 }, { text: 'three', at: 3.3 }, { text: 'four', at: 4.8 }] } }] }));
  const r = spawnSync(process.execPath, [path.join(HERE, 'render.mjs'), proj, '--stills', '--offline'], { encoding: 'utf8', cwd: ROOT, maxBuffer: 64 << 20 });
  const all = (r.stdout || '') + (r.stderr || '');
  if (r.status !== 0) throw new Error('render failed: ' + all.slice(-300));
  if (!/cup: "illustration" → low contrast with the page .*#EEF2F6 fills .*stroke.*#E2E8F0|cup: "illustration" → low contrast with the page .*#E2E8F0/.test(all)) throw new Error('low-contrast warning does not name the colours:\n' + (all.match(/cup: .*/) || [all.slice(-400)])[0]);
  if (/chips: "(FIRST|SECOND) CHIP" → overlaps/.test(all)) throw new Error('the first chip should have left when the second came:\n' + all.match(/chips: .*/)[0]);
  if (/- pad: 6\.\d+s/.test(all)) throw new Error('a notepad writing a line every 1.5 s counted as one long shot');
  // all five stacked chips are still on screen at the end of their scene (a stack is not "the same spot")
  const st = path.join(proj, 'build', 'stills', '03.png'), px = y => spawnSync('ffmpeg', ['-v', 'error', '-i', st, '-vf', `crop=40:6:520:${y - 3},scale=1:1`, '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], { maxBuffer: 1 << 20 }).stdout?.[0];
  const page = px(1300), gone = [600, 690, 780, 870, 960].filter(y => Math.abs(px(y) - page) < 25);
  if (gone.length) throw new Error('stacked chips disappeared at y ' + gone.join(', ') + ' (page ' + page + ')');
  return (all.match(/low contrast with the page \(art may vanish\): ([^:]+):/) || ['', ''])[1].slice(0, 90);
});
t('3D clips: "three" art renders once on the GPU, moves, is cached, falls back to its drawing', () => {
  const probe = spawnSync(process.execPath, [path.join(HERE, 'three-render.mjs'), '@three/nerve', path.join(tmpProj, 'probe.png'), '--w', '64', '--h', '64'], { encoding: 'utf8', cwd: ROOT });
  if (probe.status === 2) return 'skipped: three.js not installed (that is a download, the user\'s call)';
  const proj = path.join(tmpProj, 'clip3d'); fs.mkdirSync(proj, { recursive: true });
  fs.writeFileSync(path.join(proj, 'reel.json'), JSON.stringify({ title: 'clip3d', scenes: [
    { id: 'nerve', theme: 'dark', duration: 2.5, headline: ['SIGNAL'], visual: { type: 'art', three: '@three/nerve', set: { pulses: 2 }, svg_file: '@lib/neuron.svg', clip_w: 360, clip_h: 360, w: 800 } },
    { id: 'miss', duration: 1.5, headline: ['BACKUP'], visual: { type: 'art', three: 'art/three/none.html', svg_file: '@lib/brain.svg' } }] }));
  const run = () => { const r = spawnSync(process.execPath, [path.join(HERE, 'render.mjs'), proj, '--stills', '--offline'], { encoding: 'utf8', cwd: ROOT, maxBuffer: 64 << 20 }); const a = (r.stdout || '') + (r.stderr || ''); if (r.status !== 0 || /\[page error\]/.test(a)) throw new Error('render failed: ' + a.slice(-400)); return a; };
  const first = run();
  if (!/3d: nerve ← @three\/nerve \(2\.\d+s\) → art\/three\/nerve-\w+\.mp4/.test(first)) throw new Error('clip not rendered:\n' + first.slice(-500));
  if (!/miss: 3D page not found: art\/three\/none\.html \(using its svg_file\)/.test(first)) throw new Error('missing page did not fall back');
  if (/3d: nerve/.test(run())) throw new Error('the clip was rendered again instead of reused');
  const clip = path.join(proj, 'art', 'three', fs.readdirSync(path.join(proj, 'art', 'three')).find(f => f.endsWith('.mp4')));
  const fr = n => spawnSync('ffmpeg', ['-v', 'error', '-i', clip, '-vf', `select=eq(n\\,${n}),scale=36:36`, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], { maxBuffer: 1 << 20 }).stdout;
  const a = fr(5), b = fr(40); let d = 0; for (let i = 0; i < a.length; i++) d += Math.abs(a[i] - b[i]);
  if (!(d / a.length > 0.5)) throw new Error('the clip does not move (frame difference ' + (d / a.length).toFixed(2) + ')');
  const gpu = (first.match(/3d: nerve .* · (.+)$/m) || ['', 'unknown'])[1];
  return `clip moves (Δ ${(d / a.length).toFixed(1)}), cached, fallback works · ${gpu.slice(0, 40)}`;
});
const IG0 = await import('./imagegen.mjs');
t('ink stories: picture → layers → 3D shots on their cues, ink style picked, SDXL first', () => {
  const IGs = JSON.parse(spawnSync(process.execPath, ['-e', `import('./scripts/imagegen.mjs').then(m => { const a = m.collect({ scenes: [{ id: 's', ink: [{ image_prompt: 'a cowboy' }, { image_key: 'k', image_prompt: 'a horse' }, { image_key: 'k' }] }] }); const b = m.collect({ format: { width: 1920, height: 1080 }, scenes: [{ id: 's', ink: [{ image_prompt: 'a cowboy' }] }] }); console.log(JSON.stringify({ a: a.map(x => [x.spec.image_style, !!x.ink]), b: b[0].spec.image_style, pref: m.STYLES.ink.prefer })); })`], { encoding: 'utf8', cwd: ROOT }).stdout);
  if (JSON.stringify(IGs.a) !== '[["ink",true],["ink",true],["ink",true]]' || IGs.b !== 'ink-wide' || IGs.pref[0] !== 'sdxl') throw new Error('collect: ' + JSON.stringify(IGs));
  const probe = spawnSync(process.execPath, [path.join(HERE, 'three-render.mjs'), '@three/nerve', path.join(tmpProj, 'probe-ink.png'), '--w', '64', '--h', '64'], { encoding: 'utf8', cwd: ROOT });
  if (probe.status === 2) return 'collect ok; render skipped: three.js not installed';
  const py = IG0.sdxlPaths({}).python;
  if (spawnSync(py, ['-c', 'import cv2, numpy'], { encoding: 'utf8' }).status !== 0) return 'collect ok; render skipped: no Python with OpenCV (the GPU venv)';
  const proj = path.join(tmpProj, 'ink'); fs.mkdirSync(path.join(proj, 'art'), { recursive: true });
  sh('ffmpeg', ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=540x960', '-frames:v', '1', path.join(proj, 'art', 'f.png')]);
  fs.writeFileSync(path.join(proj, 'reel.json'), JSON.stringify({ title: 'ink', format: { width: 360, height: 640 }, scenes: [{ id: 'story', duration: 3,
    ink: [{ image: 'art/f.png', move: 'push', nochar: true }, { image: 'art/f.png', move: 'facein', at: 1.5, nochar: true, aim_at: [0.3, 0.3], flash: [0.1] }] }] }));
  const run = () => { const r = spawnSync(process.execPath, [path.join(HERE, 'render.mjs'), proj, '--at', '0.5,1.45,2.6', '--offline'], { encoding: 'utf8', cwd: ROOT, maxBuffer: 64 << 20 }); const a = (r.stdout || '') + (r.stderr || ''); if (r.status !== 0 || /\[page error\]/.test(a)) throw new Error('render failed: ' + a.slice(-500)); return a; };
  const first = run();
  if (!/ink: story · 2 shots \(push facein\) · 3\.\d+s → art\/ink\/story-\w+\.mp4/.test(first)) throw new Error('scene not filmed:\n' + first.slice(-600));
  if (!fs.existsSync(path.join(proj, 'art', 'ink', 'layers')) || /ink: story ·/.test(run())) throw new Error('layers missing, or the scene was filmed again instead of reused');
  const px = f => spawnSync('ffmpeg', ['-v', 'error', '-i', path.join(proj, 'build', 'stills', f), '-vf', 'scale=36:64', '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], { maxBuffer: 1 << 20 }).stdout;
  const [a, b, c] = ['at-0.5s.png', 'at-1.45s.png', 'at-2.6s.png'].map(px), diff = (x, y) => { let d = 0; for (let i = 0; i < x.length; i++) d += Math.abs(x[i] - y[i]); return d / x.length; };
  if (!(diff(b, c) > 3 * Math.max(0.5, diff(a, b)))) throw new Error(`no cut at 1.5 s (Δ before ${diff(a, b).toFixed(1)}, across ${diff(b, c).toFixed(1)})`);
  return `2 shots, cut at 1.5 s (Δ ${diff(b, c).toFixed(0)}), layers + clip cached`;
});
t('world look: drawn backdrop, actors glide in at true scale, labels, pacing counts in-scene changes, one-subject cut-outs', () => {
  const IGw = JSON.parse(spawnSync(process.execPath, ['-e', `import('./scripts/imagegen.mjs').then(m => { const a = m.collect({ scenes: [{ id: 's', actors: [{ image_prompt: 'a whale' }] }] }); console.log(JSON.stringify({ st: a.map(x => x.spec.image_style), single: !!m.STYLES.flat.single, pref: m.STYLES.flat.prefer })); })`], { encoding: 'utf8', cwd: ROOT }).stdout || '{}');
  if (JSON.stringify(IGw.st) !== '["flat"]' || !IGw.single || IGw.pref[0] !== 'sdxl') throw new Error('actor art style: ' + JSON.stringify(IGw));
  // keepMain: two copies of a subject → the bigger one stays
  const two = path.join(tmpProj, 'two.png');
  { const px = Buffer.alloc(200 * 100 * 4); const box = (x0, w) => { for (let y = 30; y < 70; y++) for (let x = x0; x < x0 + w; x++) px.set([208, 32, 32, 255], (y * 200 + x) * 4); }; box(10, 70); box(120, 50);
    sh('ffmpeg', ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', '200x100', '-i', '-', '-frames:v', '1', two], { input: px }); }
  const km = spawnSync(process.execPath, ['-e', `import('./scripts/imagegen.mjs').then(m => console.log(m.keepMain(process.argv[1])))`, two], { encoding: 'utf8', cwd: ROOT });
  if (+km.stdout.trim() !== 2000) throw new Error('keepMain removed ' + km.stdout.trim() + ' px (expected the 50x40 copy = 2000) ' + km.stderr);
  const proj = path.join(tmpProj, 'world'); fs.mkdirSync(path.join(proj, 'art'), { recursive: true });
  fs.writeFileSync(path.join(proj, 'art', 'bar.svg'), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 100"><rect width="400" height="100" fill="#D02020"/></svg>');
  fs.writeFileSync(path.join(proj, 'art', 'dot.svg'), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" fill="#20D020"/></svg>');
  fs.writeFileSync(path.join(proj, 'reel.json'), JSON.stringify({ title: 'world', format: { width: 640, height: 360 }, world: { preset: 'deep', scale: 60 },
    scenes: [
      { id: 'a', duration: 5, camera: 'none', actors: [{ id: 'big', svg_file: 'art/bar.svg', m: 4, from: 'left', x: '50%', y: '50%', at: 0.5, dur: 1.5, move: 'still', shadow: false },
                                     { id: 'small', svg_file: 'art/dot.svg', m: 0.5, x: '85%', y: '25%', move: 'still', shadow: false, drift: 0 }],
        overlays: [{ type: 'pill', text: 'Ice: safe', mark: 'check', at: 1.2 }, { type: 'rings', on: 'big', at: 2.5, sfx: false }, { type: 'line', text: 'Older than you think', at: 3.2 },
                   { type: 'facts', items: [{ text: 'one', at: 3.8 }, { text: 'two', at: 4.3 }], x: 20, y: 80 }] },
      { id: 'b', duration: 3, world: 'void', overlays: [{ type: 'meter', value: 392, max: 500, unit: 'yrs', at: 0.3 }, { type: 'reticle', x: 320, y: 120, at: 0.5 }] }] }));
  const r = spawnSync(process.execPath, [path.join(HERE, 'render.mjs'), proj, '--at', '0.3,2.2,6.5', '--offline'], { encoding: 'utf8', cwd: ROOT, maxBuffer: 64 << 20 });
  if (r.status !== 0 || /\[page error\]/.test(r.stdout + r.stderr)) throw new Error('render failed: ' + (r.stderr || r.stdout).slice(-600));
  const st = f => path.join(proj, 'build', 'stills', f);
  const rgb = (f, x, y) => [...spawnSync('ffmpeg', ['-v', 'error', '-i', st(f), '-vf', `crop=1:1:${x}:${y},format=rgb24`, '-f', 'rawvideo', '-'], { maxBuffer: 1 << 16 }).stdout];
  const red = p => p[0] > 150 && p[1] < 90 && p[2] < 90;
  const top = rgb('at-0.3s.png', 320, 4);
  if (!(top[2] > top[0] + 20)) throw new Error('no ocean backdrop at the top: ' + top);
  if (red(rgb('at-0.3s.png', 320, 180))) throw new Error('actor already in place before its cue');
  if (!red(rgb('at-2.2s.png', 320, 180))) throw new Error('actor did not glide to the middle: ' + rgb('at-2.2s.png', 320, 180));
  // true scale: 4 m at 60 px/m = 240 px wide → edges at x 200 and 440
  if (!red(rgb('at-2.2s.png', 432, 180)) || red(rgb('at-2.2s.png', 452, 180))) throw new Error('actor not 240 px wide (4 m × 60 px/m)');
  const sm = rgb('at-2.2s.png', 544, 90);
  if (!(sm[1] > 150 && sm[0] < 90)) throw new Error('small actor (0.5 m = 30 px) missing at 85%/25%: ' + sm);
  const vd = rgb('at-6.5s.png', 320, 4);
  if (!(Math.abs(vd[0] - vd[2]) < 16 && vd[0] < 60)) throw new Error('void world not used in scene b: ' + vd);
  const s2 = spawnSync(process.execPath, [path.join(HERE, 'render.mjs'), proj, '--stills', '--offline'], { encoding: 'utf8', cwd: ROOT, maxBuffer: 64 << 20 });
  const out = s2.stdout + s2.stderr;
  if (/longer than \d+s on one visual[\s\S]*- a:/.test(out)) throw new Error('world scene with 5 in-scene changes flagged as one long visual');
  if (/drawing warning/.test(out) && /bar\.svg: flat clip-art/.test(out)) throw new Error('flat world actor flagged as flat clip-art');
  return 'backdrop, glide-in on cue, 4 m = 240 px, void preset, labels render, pacing counts changes, flat actors not flagged, keepMain';
});
t('loops, callbacks, localize holds + pad, cue "word:40%", planets, GPU notes, mix length cap', () => {
  const r = spawnSync(process.execPath, ['-e', `Promise.all([import('./scripts/hooks.mjs'), import('./scripts/gpu-share.mjs')]).then(([h, g]) => {
    const qc = h.questionChain([{ id: 'a', vo: 'Why is this river brown?', dur: 3 }, { id: 'b', vo: 'It carries silt from the mountains.', dur: 3 }, { id: 'c', vo: 'The silt settles in the delta.', dur: 3 },
      { id: 'd', vo: 'The delta grows every year.', dur: 3 }, { id: 'e', vo: 'But one dam changed that.', dur: 3 }, { id: 'f', vo: 'The end.', dur: 2 }]);
    const lab = h.questionChain([{ id: 'a', vo: 'x y z', opens: 'what is x?', dur: 2 }, { id: 'b', vo: 'q r s', opens: false, dur: 2 }, { id: 'c', vo: 'end', dur: 1 }]);
    const cb = h.classify("Last time, a blind dolphin was trapped in a drying canal. Here's who got it out."), cbs = h.scoreHook("Last time, a blind dolphin was trapped in a drying canal. Here's who got it out.", { long: true });
    const before = g.gpuOthers('render').length, rel = g.gpuClaim('render', 'test'); const self = g.gpuOthers('render').length - before; rel();   // a real render running meanwhile is fine
    console.log(JSON.stringify({ flat: qc.flat.secs, ids: qc.flat.ids, judged: qc.judged, lab: lab.rows.map(x => x.open), cb: cb.id, cbBand: cbs.band, self }));
  })`], { encoding: 'utf8', cwd: ROOT });
  const o = JSON.parse(r.stdout || '{}');
  if (o.flat !== 9 || o.ids.join() !== 'b,c,d' || !o.judged) throw new Error('question chain: ' + JSON.stringify(o) + r.stderr);
  if (JSON.stringify(o.lab) !== '[true,false,null]' && JSON.stringify(o.lab) !== '[true,false,false]') throw new Error('opens labels not used: ' + JSON.stringify(o.lab));
  if (o.cb !== 'callback' || o.cbBand === 'WEAK') throw new Error('callback hook not recognised: ' + JSON.stringify(o));
  if (o.self !== 0) throw new Error('gpuOthers counted this process');
  // localize: a silent hold takes translated text, and "pad" can be set per language
  const L = path.join(tmpProj, 'loc'); fs.mkdirSync(path.join(L, 'src'), { recursive: true });
  fs.writeFileSync(path.join(L, 'src', 'reel.json'), JSON.stringify({ title: 't', scenes: [{ id: 'a', vo: 'Four words are coming.' }, { id: 'h', hold: true, duration: 5, headline: ['REMEMBER'], visual: { type: 'notepad', lines: [{ text: 'bed' }] } }] }));
  fs.writeFileSync(path.join(L, 'lines.json'), JSON.stringify({ a: { vo: 'Cuatro palabras vienen.', pad: 1.2 }, h: { headline: ['RECUERDA'], visual: { lines: [{ text: 'cama' }] } } }));
  const lr = spawnSync(process.execPath, [path.join(HERE, 'localize.mjs'), path.join(L, 'src'), '--lang', 'es', '--lines', path.join(L, 'lines.json'), '--out', path.join(L, 'es'), '--voice', 'x'], { encoding: 'utf8', cwd: ROOT });
  const out = JSON.parse(fs.readFileSync(path.join(L, 'es', 'reel.json'), 'utf8'));
  if (out.scenes[0].pad !== 1.2 || out.scenes[1].headline[0] !== 'RECUERDA' || out.scenes[1].visual.lines[0].text !== 'cama' || out.scenes[1].vo) throw new Error('localize: ' + JSON.stringify(out.scenes) + lr.stderr);
  // "word:40%" is a word cue, not 40% of the scene (it used to give NaN → "NaN%" in counters)
  const eng = fs.readFileSync(path.join(HERE, 'engine', 'engine.js'), 'utf8'), rnd = fs.readFileSync(path.join(HERE, 'render.mjs'), 'utf8');
  if (!/endsWith\('%'\) && !spec\.startsWith\('word:'\)/.test(eng) || !/endsWith\('%'\) && !str\.startsWith\('word:'\)/.test(rnd)) throw new Error('"word:40%" still read as a percentage');
  if (!/'-t', TOTAL\.toFixed\(3\)/.test(rnd)) throw new Error('audio mix has no output length cap');
  for (const p of ['sun', 'mercury', 'venus', 'earth', 'moon', 'mars', 'jupiter', 'saturn', 'uranus', 'neptune'])
    if (!fs.existsSync(path.join(ROOT, 'assets', 'art', p + '.svg'))) throw new Error('library planet missing: ' + p);
  if (/ring|ellipse cx="210"/.test(fs.readFileSync(path.join(ROOT, 'assets', 'art', 'venus.svg'), 'utf8'))) throw new Error('Venus has rings');
  return 'flat stretch b–d found, opens labels used, callback hook, localize holds + pad, word:40% cue, mix capped, 10 planets';
});
t('actor z layers, hidden-actor and late-meter warnings, floor shadows stripped but grey subjects kept', () => {
  // synthetic cut-outs: a red ball standing on a grey floor disc, and a plain grey "mouse" with no shadow
  const mk = (file, paint) => { const W = 300, H = 300, px = Buffer.alloc(W * H * 4); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const c = paint(x, y); if (c) px.set(c, (y * W + x) * 4); }
    sh('ffmpeg', ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', '300x300', '-i', '-', '-frames:v', '1', file], { input: px }); };
  const ball = path.join(tmpProj, 'ball.png'), mouse = path.join(tmpProj, 'mouse.png');
  mk(ball, (x, y) => ((x - 150) ** 2 + (y - 120) ** 2 < 80 ** 2 ? [200, 40, 40, 255] : ((x - 150) / 110) ** 2 + ((y - 208) / 10) ** 2 < 1 ? [185, 185, 185, 255] : null));
  mk(mouse, (x, y) => (((x - 150) / 110) ** 2 + ((y - 150) / 60) ** 2 < 1 ? [160, 160, 160, 255] : null));
  const st = JSON.parse(spawnSync(process.execPath, ['-e', `import('./scripts/imagegen.mjs').then(m => console.log(JSON.stringify([m.stripFloorShadow(process.argv[1]), m.stripFloorShadow(process.argv[2])])))`, ball, mouse], { encoding: 'utf8', cwd: ROOT }).stdout || '[]');
  if (!(st[0] > 1500) || st[1] !== 0) throw new Error('floor shadow strip: removed ' + JSON.stringify(st) + ' (want the disc from the ball, nothing from the grey mouse)');
  const red = [...spawnSync('ffmpeg', ['-v', 'error', '-i', ball, '-vf', 'crop=1:1:150:197,format=rgba', '-f', 'rawvideo', '-'], { maxBuffer: 1 << 16 }).stdout];
  if (red[3] < 200) throw new Error('shadow strip ate the subject');
  // layering: a small actor on a big one is hidden by default order, shown with "z": 1; a meter cued near the cut is flagged
  const proj = path.join(tmpProj, 'layers'); fs.mkdirSync(path.join(proj, 'art'), { recursive: true });
  fs.writeFileSync(path.join(proj, 'art', 'big.svg'), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400"><rect width="400" height="400" fill="#D02020"/></svg>');
  fs.writeFileSync(path.join(proj, 'art', 'dot.svg'), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" fill="#20D020"/></svg>');
  const reel = z => ({ title: 'layers', format: { width: 640, height: 360 }, world: 'void', scenes: [{ id: 'a', duration: 3, camera: 'none',
    actors: [{ id: 'dot', svg_file: 'art/dot.svg', w: 60, x: 320, y: 180, move: 'still', shadow: false, drift: 0, ...(z != null ? { z } : {}) }, { id: 'heart', svg_file: 'art/big.svg', w: 240, x: 320, y: 180, move: 'still', shadow: false, drift: 0 }],
    overlays: [{ type: 'meter', value: 45, max: 100, at: 2.6 }] }] });
  const run = z => { fs.writeFileSync(path.join(proj, 'reel.json'), JSON.stringify(reel(z))); const r = spawnSync(process.execPath, [path.join(HERE, 'render.mjs'), proj, '--stills', '--offline'], { encoding: 'utf8', cwd: ROOT, maxBuffer: 64 << 20 }); if (r.status !== 0) throw new Error((r.stderr || r.stdout).slice(-500)); return r.stdout + r.stderr; };
  const o1 = run(null);
  if (!/dot behind heart/.test(o1)) throw new Error('hidden actor not flagged:\n' + o1.slice(-800));
  if (!/meter 45 at "2\.6" is still counting at the cut/.test(o1)) throw new Error('late meter not flagged:\n' + o1.slice(-800));
  const o2 = run(1);
  if (/dot behind heart/.test(o2)) throw new Error('"z": 1 did not bring the actor in front');
  const px = [...spawnSync('ffmpeg', ['-v', 'error', '-i', path.join(proj, 'build', 'stills', '01.png'), '-vf', 'crop=1:1:320:180,format=rgb24', '-f', 'rawvideo', '-'], { maxBuffer: 1 << 16 }).stdout];
  if (!(px[1] > 150 && px[0] < 90)) throw new Error('with "z": 1 the small actor is not in front: ' + px);
  return `disc stripped (${st[0]} px), grey mouse kept, hidden actor flagged, z: 1 in front, late meter flagged`;
});
t('the camera never stops, lands on its word, and keeps its cue in a translation', () => {
  const proj = path.join(tmpProj, 'camgo'); fs.mkdirSync(path.join(proj, 'art'), { recursive: true });
  fs.writeFileSync(path.join(proj, 'art', 'dot.svg'), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" fill="#20D020"/></svg>');
  const dot = [{ id: 'dot', svg_file: 'art/dot.svg', w: 60, x: 320, y: 180, move: 'still', shadow: false, drift: 0 }];
  const cams = ['push', 'pull', 'crash', { move: 'push', arrive: 2, dur: 1 }, { to: 'dot', zoom: 1.5, arrive: 1.5, dur: 1 }, 'none'];
  fs.writeFileSync(path.join(proj, 'reel.json'), JSON.stringify({ title: 'cam', format: { width: 640, height: 360 }, world: { preset: 'void', rays: false, motes: false }, transition: 'cut',
    scenes: [...cams.map((camera, i) => ({ id: 's' + i, duration: 3, camera, transition: 'cut', actors: dot })),
      { id: 'said', vo: 'It weighs ten tonnes.', camera: { move: 'push', arrive: 'word:tonnes' }, actors: dot }, { id: 'wrong', vo: 'And it is alive.', camera: { move: 'push', arrive: 'word:shark' }, actors: dot }] }));
  const rr = spawnSync(process.execPath, [path.join(HERE, 'render.mjs'), proj, '--stills', '--offline'], { encoding: 'utf8', cwd: ROOT, maxBuffer: 64 << 20 }), o = rr.stdout + rr.stderr;
  if (rr.status !== 0) throw new Error(o.slice(-600));
  if (!/scene "wrong": camera "arrive": "word:shark" is not in this scene's line/.test(o) || /scene "said": camera/.test(o)) throw new Error('wrong cue word not reported: ' + o.slice(0, 1500));
  const r = spawnSync(process.execPath, ['-e', `const { chromium } = require('playwright-core');
    (async () => { let b; for (const o of [{}, { channel: 'chrome' }, { channel: 'msedge' }]) { try { b = await chromium.launch(o); break; } catch (e) {} } const p = await b.newPage({ viewport: { width: 640, height: 360 } });
      await p.goto(require('url').pathToFileURL(process.argv[1]).href); await p.waitForFunction(() => window.__seek);
      console.log(JSON.stringify(await p.evaluate(() => [0, 1, 2, 3, 4, 5].map(i => Array.from({ length: 31 }, (_, k) => { window.__seek(i * 3 + 0.02 + k * 0.095);
        return [...document.querySelectorAll('.shaker')[i].style.transform.matchAll(/scale\\(([\\d.]+)\\)/g)].reduce((z, m) => z * +m[1], 1); }))))); await b.close(); })();`, path.join(proj, 'build', 'index.html')], { encoding: 'utf8', cwd: HERE });
  if (r.status !== 0) throw new Error(r.stderr.slice(-500));
  const Z = JSON.parse(r.stdout), step = z => z.slice(1).map((v, i) => Math.abs(v - z[i]));
  for (const i of [0, 1, 2, 3, 4]) { const m = Math.min(...step(Z[i])); if (m < 0.0002) throw new Error(`camera ${JSON.stringify(cams[i])} stands still somewhere (smallest step ${m})`); }
  if (Math.max(...step(Z[5])) > 0) throw new Error('camera "none" moved');
  // arrive 2 s: fastest in the second before it, and only the glide after it
  const st = step(Z[3]), at = s => st[Math.round(s / 0.095)]; if (!(at(1.5) > 4 * at(2.3) && at(1.5) > 4 * at(0.4))) throw new Error('the push does not land on its cue: ' + [at(0.4), at(1.5), at(2.3)]);
  if (!(Z[4][16] > 1.49)) throw new Error('the zoom is not there when its word is said: ' + Z[4][16]);
  const lp = path.join(tmpProj, 'camgo-ur.json'); fs.writeFileSync(lp, JSON.stringify({ said: { vo: 'اس کا وزن دس ٹن ہے۔', cues: { tonnes: 'ٹن' } }, wrong: { vo: 'اور یہ زندہ ہے۔' } }));
  const l = spawnSync(process.execPath, [path.join(HERE, 'localize.mjs'), proj, '--lang', 'ur', '--lines', lp, '--out', path.join(tmpProj, 'camgo-ur')], { encoding: 'utf8', cwd: ROOT });
  if (l.status !== 0) throw new Error((l.stderr || l.stdout).slice(-500));
  const u = JSON.parse(fs.readFileSync(path.join(tmpProj, 'camgo-ur', 'reel.json'), 'utf8')).scenes.find(s => s.id === 'said').camera;
  if (u.arrive !== 'word:ٹن') throw new Error('camera cue not carried into the translation: ' + JSON.stringify(u));
  return 'push, pull, crash and zoom keep gliding, "none" stands still, lands on the cue, wrong word reported, cue translated';
});
t('camera zoom to an actor, trapped backdrop under a ground disc, pale subjects on teal, safer retry prompt', () => {
  // a red "table" (top + two legs) standing on a beige disc on white: the white between the legs is closed off by the disc
  const W = 400, H = 400, rgb = Buffer.alloc(W * H * 3, 255), red = [200, 40, 40], beige = [232, 212, 199];
  const put = (x, y, c) => rgb.set(c, (y * W + x) * 3);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (((x - 200) / 130) ** 2 + ((y - 318) / 14) ** 2 < 1) put(x, y, beige);
    if ((y >= 100 && y < 170 && x >= 110 && x < 290) || (y >= 170 && y < 316 && ((x >= 110 && x < 160) || (x >= 240 && x < 290)))) put(x, y, red);
  }
  const orig = path.join(tmpProj, 'table.orig.png'), out = path.join(tmpProj, 'table.png');
  sh('ffmpeg', ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${W}x${H}`, '-i', '-', '-frames:v', '1', orig], { input: rgb });
  const mod = `import('./scripts/imagegen.mjs').then(m => { m.postProcess(process.argv[1], process.argv[2], 'light', 'flood', true, true); console.log(JSON.stringify({ pale: m.fullPrompt({ image_prompt: 'a man in a white shalwar' }, 'flat'), brown: m.fullPrompt({ image_prompt: 'a brown goat' }, 'flat'), safer: m.saferPrompt('one ripe yellow banana') })); })`;
  const r = JSON.parse(spawnSync(process.execPath, ['-e', mod, orig, out], { encoding: 'utf8', cwd: ROOT }).stdout || '{}');
  const [cw, ch] = sh('ffprobe', ['-v', 'error', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', out]).trim().split(',').map(Number);
  const A = [...spawnSync('ffmpeg', ['-v', 'error', '-i', out, '-vf', 'alphaextract,format=gray', '-f', 'rawvideo', '-'], { maxBuffer: 1 << 22 }).stdout];
  // after trimming the table fills the picture: legs at the sides, the pocket between them in the lower part
  const a = (fx, fy) => A[Math.round(fy * (ch - 1)) * cw + Math.round(fx * (cw - 1))];
  if (a(0.5, 0.75) > 40) throw new Error('the white trapped between the legs was not removed (alpha ' + a(0.5, 0.75) + ')');
  if (a(0.05, 0.75) < 200 || a(0.5, 0.1) < 200) throw new Error('the table itself lost pixels');
  if (!/teal background/.test(r.pale) || /teal/.test(r.brown)) throw new Error('pale subject backdrop: ' + r.pale + ' / ' + r.brown);
  if (!/bunch of ripe yellow bananas, fruit/.test(r.safer)) throw new Error('safer prompt: ' + r.safer);
  // camera: { to, zoom 2, at 0 } brings the small actor in close; a missing actor id is reported
  const proj = path.join(tmpProj, 'cam'); fs.mkdirSync(path.join(proj, 'art'), { recursive: true });
  fs.writeFileSync(path.join(proj, 'art', 'dot.svg'), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" fill="#20D020"/></svg>');
  fs.writeFileSync(path.join(proj, 'reel.json'), JSON.stringify({ title: 'cam', format: { width: 640, height: 360 }, world: 'void', scenes: [
    { id: 'a', duration: 3, camera: { to: 'dot', zoom: 2, at: 0, dur: 0.5 }, actors: [{ id: 'dot', svg_file: 'art/dot.svg', w: 60, x: 100, y: 100, move: 'still', shadow: false, drift: 0 }] },
    { id: 'b', duration: 2, camera: { to: 'ghost' }, actors: [{ id: 'dot', svg_file: 'art/dot.svg', w: 60, x: 320, y: 180, move: 'still', shadow: false, drift: 0 }] }] }));
  const rr = spawnSync(process.execPath, [path.join(HERE, 'render.mjs'), proj, '--stills', '--offline'], { encoding: 'utf8', cwd: ROOT, maxBuffer: 64 << 20 });
  if (rr.status !== 0) throw new Error((rr.stderr || rr.stdout).slice(-500));
  if (!/camera "to": "ghost" is not an actor/.test(rr.stdout + rr.stderr)) throw new Error('missing camera actor not reported');
  const st = fs.readdirSync(path.join(proj, 'build', 'stills')).filter(f => f.endsWith('.png')).sort()[0];
  const px = (x, y) => [...spawnSync('ffmpeg', ['-v', 'error', '-i', path.join(proj, 'build', 'stills', st), '-vf', `crop=1:1:${x}:${y},format=rgb24`, '-f', 'rawvideo', '-'], { maxBuffer: 1 << 16 }).stdout];
  // zoom 2 with the frame kept inside the scene: the dot (100,100, 60 px) lands around (200,180) and is 120 px wide
  const g = p => p[1] > 150 && p[0] < 90;
  if (!g(px(200, 180)) || !g(px(250, 225)) || g(px(100, 100))) throw new Error('camera did not zoom in on the actor: ' + [px(200, 180), px(250, 225), px(100, 100)].join(' | '));
  return 'pocket under the legs removed, table kept, pale prompt on teal, banana reworded, camera zoomed onto the actor, missing actor reported';
});
t('ground layers, actors standing at the waterline, groups, and the setting / frame-fill / opening-recipe checks', () => {
  const proj = path.join(tmpProj, 'ground'); fs.mkdirSync(path.join(proj, 'art'), { recursive: true });
  fs.writeFileSync(path.join(proj, 'art', 'ship.svg'), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 100"><rect width="300" height="100" fill="#D02020"/></svg>');
  fs.writeFileSync(path.join(proj, 'art', 'fish.svg'), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 40"><ellipse cx="60" cy="20" rx="60" ry="20" fill="#E0C020"/></svg>');
  const still = { move: 'still', shadow: false, drift: 0 };
  const reel = { title: 'ground', format: { width: 640, height: 360 }, world: 'deep', scenes: [
    { id: 'a', vo: "Picture this. You're on a ship in open water.", camera: 'none', actors: [{ id: 'ship', svg_file: 'art/ship.svg', w: 80, x: 320, y: 180, ...still }] },
    { id: 'b', vo: 'Nothing out here can hurt you. But then the water moves.', camera: 'none', world: { preset: 'deep', ground: 'sea' }, actors: [{ id: 'ship', svg_file: 'art/ship.svg', w: 300, x: 320, stand: 'surface', ...still }] },
    { id: 'c', vo: "Most people think it's a whale. So what is it?", camera: 'none', world: { preset: 'deep', ground: ['sea', 'seabed'] }, actors: [{ id: 'fish', svg_file: 'art/fish.svg', w: 120, x: 320, y: 230, group: 5, spread: 120, ...still }] }] };
  fs.writeFileSync(path.join(proj, 'reel.json'), JSON.stringify(reel));
  const r = spawnSync(process.execPath, [path.join(HERE, 'render.mjs'), proj, '--stills', '--offline'], { encoding: 'utf8', cwd: ROOT, maxBuffer: 64 << 20 });
  const o = (r.stdout || '') + (r.stderr || '');
  if (r.status !== 0) throw new Error('render failed:\n' + o.slice(-1200));
  if (!/✘ Scenes show a setting: 1 world scene\(s\).*a in "deep"/.test(o)) throw new Error('ship in empty water not flagged:\n' + o.slice(-1500));
  if (!/"ground": "sea" \+ "stand": "surface"/.test(o)) throw new Error('no sea hint for the ship:\n' + o.slice(-1500));
  if (!/✔ Subjects fill the frame: 1\/3 world scenes have a subject under 5% of the frame \(a 0\.9%\)/.test(o)) throw new Error('frame fill not measured right (the group should count as one subject):\n' + o.slice(-1500));
  if (!/✔ Opening follows the story recipe: 5\/5/.test(o)) throw new Error('opening recipe not recognised:\n' + o.slice(-1500));
  if (/fish.*behind|behind fish/.test(o)) throw new Error('group copies flagged as hidden actors:\n' + o.slice(-1500));
  const px = (f, x, y) => [...spawnSync('ffmpeg', ['-v', 'error', '-i', path.join(proj, 'build', 'stills', f), '-vf', `crop=1:1:${x}:${y},format=rgb24`, '-f', 'rawvideo', '-'], { maxBuffer: 1 << 16 }).stdout];
  // sea line 0.44 × 360 = 158; the 300×100 hull sinks 30 %: red above the line, tinted water over its lower part
  const top = px('02.png', 320, 110), low = px('02.png', 320, 178), sky = px('02.png', 320, 40);
  if (!(top[0] > 150 && top[1] < 90)) throw new Error('ship hull not above the waterline: ' + top);
  if (!(low[0] < top[0] - 40)) throw new Error('no water in front of the hull below the line: ' + low + ' vs ' + top);
  if (!(sky[2] > 110 && sky[2] > sky[0] + 15)) throw new Error('no sky over the sea: ' + sky);
  const yellow = [140, 200, 260, 320, 380, 440, 500].map(x => px('03.png', x, 230)).filter(p => p[0] > 150 && p[1] > 120 && p[2] < 110).length;
  if (yellow < 3) throw new Error('group did not spread copies across the frame (' + yellow + ' yellow samples)');
  return 'ship flagged in empty water with a sea hint, hull floats at the waterline under a sky, group spread and counted as one subject, recipe 5/5';
});
t('named ground layers, bare abyss floor, light worlds (chapter cards, caption box), localize unit / label checks, suspect card style', () => {
  // 28 + 29: kelp painted magenta through its layer name: on a deep seabed only, not in the abyss or with "weed": false
  const proj = path.join(tmpProj, 'tone'); fs.mkdirSync(proj, { recursive: true });
  const sea = extra => ({ duration: 1.5, camera: 'none', world: { rays: false, motes: false, weather: false, caustics: false, ...extra } });
  fs.writeFileSync(path.join(proj, 'reel.json'), JSON.stringify({ title: 'tone', format: { width: 640, height: 360 }, world: 'deep',
    css: '.w-layer[data-part=kelp] path{stroke:#FF00FF!important;opacity:1!important}', scenes: [
      { id: 'a', ...sea({ preset: 'deep', ground: 'seabed' }) }, { id: 'b', ...sea({ preset: 'abyss', ground: 'seabed' }) },
      { id: 'c', ...sea({ preset: 'deep', ground: { kind: 'seabed', weed: false } }) },
      { id: 'd', duration: 1.5, camera: 'none', chapter: 'Part 2', headline: ['PART TWO', 'THE TRAP'], headline_style: 'center', world: 'shallow' }] }));
  const r = spawnSync(process.execPath, [path.join(HERE, 'render.mjs'), proj, '--stills', '--offline'], { encoding: 'utf8', cwd: ROOT, maxBuffer: 64 << 20 });
  const o = (r.stdout || '') + (r.stderr || '');
  if (r.status !== 0) throw new Error('render failed:\n' + o.slice(-1200));
  const pink = f => { const b = spawnSync('ffmpeg', ['-v', 'error', '-i', path.join(proj, 'build', 'stills', f), '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 1 << 22 }).stdout;
    let n = 0; for (let i = 0; i < b.length; i += 3) if (b[i] > 200 && b[i + 1] < 80 && b[i + 2] > 200) n++; return n; };
  const kelp = ['01.png', '02.png', '03.png'].map(pink);
  if (!(kelp[0] > 300 && kelp[1] === 0 && kelp[2] === 0)) throw new Error('kelp by layer name (deep, abyss, weed false): ' + kelp);
  if (!/✘ Chapter cards are readable: 1 chapter card\(s\) on a light world \(d\)/.test(o)) throw new Error('light chapter card not flagged:\n' + o.slice(-1500));
  // light worlds, and the caption box that goes with them
  const lw = spawnSync(process.execPath, ['--input-type=module', '-e', `import { isLightWorld as L } from './scripts/world-tone.mjs';
    console.log(JSON.stringify([L('shallow'), L(undefined, 'deep'), L(undefined, { preset: 'deep', ground: 'ice' }, { ground: true }), L(undefined, { preset: 'deep', ground: 'ice' }),
      L({ colors: ['#f4efe6', '#ddd', '#999'] }, 'deep'), L(false, 'desert'), L({ depth: 1 }, 'desert'), L(undefined, 'none')]))`], { encoding: 'utf8', cwd: ROOT });
  if (lw.stdout.trim() !== '[true,false,true,false,true,false,false,false]') throw new Error('isLightWorld: ' + lw.stdout + lw.stderr);
  // 31-33: localize warns about a unit that lost its digits and a long bar label; moves a light chapter card to void
  const srcP = path.join(tmpProj, 'tone-en'), lp = path.join(tmpProj, 'tone.ur.json'); fs.mkdirSync(srcP, { recursive: true });
  fs.writeFileSync(path.join(srcP, 'reel.json'), JSON.stringify({ title: 'Salt', world: { preset: 'desert', ground: 'desert' }, scenes: [
    { id: 'm', vo: 'Five hundred thousand years.', overlays: [{ type: 'meter', value: 500, unit: ',000+ YEARS', max: 600 }],
      visual: { type: 'clip', set: { labels: 'ANCESTORS|ALIVE' } } },
    { id: 'ch', chapter: 'Part 2', headline: ['PART TWO', 'SALT'], headline_style: 'center' },
    { id: 'ch2', chapter: 'Part 3', headline: ['PART THREE', 'SEA'], headline_style: 'center' }] }));
  fs.writeFileSync(lp, JSON.stringify({ m: { vo: 'پانچ لاکھ سال۔', overlays: [{ unit: ' SAAL' }], visual: { set: { labels: 'JITNE AJDAAD CHAHIYEIN|ZINDA' } } },
    ch: { headline: ['HISSA DO', 'NAMAK'] }, ch2: { headline: ['HISSA TEEN', 'SAMANDAR'], world: 'shallow' } }));
  const l = spawnSync(process.execPath, [path.join(HERE, 'localize.mjs'), srcP, '--lang', 'ur', '--lines', lp, '--voice', 'v', '--out', path.join(tmpProj, 'tone-ur')], { encoding: 'utf8', cwd: ROOT });
  const lo = (l.stdout || '') + (l.stderr || '');
  if (l.status !== 0) throw new Error('localize failed: ' + lo.slice(-600));
  if (!/m: unit ",000\+ YEARS" became " SAAL".*loses "000\+"/.test(lo)) throw new Error('unit that lost its digits not warned:\n' + lo);
  if (!/m: label "JITNE AJDAAD CHAHIYEIN" over 12 letters/.test(lo) || /"ZINDA"/.test(lo)) throw new Error('long label not warned (or a short one was):\n' + lo);
  const S = JSON.parse(fs.readFileSync(path.join(tmpProj, 'tone-ur', 'reel.json'), 'utf8')).scenes;
  if (S[1].world?.preset !== 'void' || S[2].world !== 'shallow' || !/1 chapter card\(s\) moved to the dark "void" world \(ch\)/.test(lo)) throw new Error('chapter card worlds: ' + JSON.stringify([S[1].world, S[2].world]) + '\n' + lo);
  // 30: suspect pictures in a world scene take the actors' style; one drawn before that is still found
  const sp = path.join(tmpProj, 'sus'); fs.mkdirSync(path.join(sp, 'art', 'gen'), { recursive: true });
  const g = spawnSync(process.execPath, ['--input-type=module', '-e', `import { collect, genKey, resolveGenerated } from './scripts/imagegen.mjs'; import fs from 'node:fs';
    const mk = () => [{ id: 'a', theme: 'dark', overlays: [{ type: 'suspects', items: [{ text: 'Shark', image_prompt: 'a shark' }] }] }];
    const w = collect({ world: 'deep', scenes: mk() })[0].spec.image_style, none = collect({ scenes: mk() })[0].spec.image_style ?? 'none';
    const old = genKey({ image_prompt: 'a shark' }, 'dark', {}, ${JSON.stringify(sp)}); fs.copyFileSync(${JSON.stringify(path.join(ROOT, 'assets', 'ai-images-test.png'))}, old.base + '.png');
    const sc = mk(); resolveGenerated(sc, ${JSON.stringify(sp)}, {}, null, null, { world: 'deep' });
    console.log(JSON.stringify({ w, none, img: sc[0].overlays[0].items[0].image || '' }));`], { encoding: 'utf8', cwd: ROOT });
  const G = JSON.parse((g.stdout || '{}').trim().split('\n').pop() || '{}');
  if (G.w !== 'flat' || G.none !== 'none' || !/^art\/gen\/a-shark-/.test(G.img || '')) throw new Error('suspect card style: ' + JSON.stringify(G) + g.stderr);
  return `kelp ${kelp.join('/')} px (deep/abyss/weed false), light chapter card flagged and moved to void, unit + label warned, suspects ${G.w} (older picture found)`;
});
t('suspect cards crossed out and revealed, actors chase and flee each other, list-shaped stories get advice', () => {
  const proj = path.join(tmpProj, 'acts'); fs.mkdirSync(path.join(proj, 'art'), { recursive: true });
  fs.writeFileSync(path.join(proj, 'art', 'red.svg'), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 90 30"><rect width="90" height="30" fill="#E02020"/></svg>');
  fs.writeFileSync(path.join(proj, 'art', 'grn.svg'), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 60 20"><rect width="60" height="20" fill="#20E020"/></svg>');
  const still = { move: 'still', shadow: false, drift: 0 };
  const cards = out => [{ type: 'suspects', title: 'Who?', items: [{ text: 'Shark', ...(out ? { out: 0.4 } : {}) }, { text: 'Seal', ...(out ? { out: 0.6 } : {}) }, { text: '?', reveal: 0.8, answer: 'Whale' }] }];
  const reel = { title: '4 lies about sharks', format: { width: 640, height: 360 }, world: 'deep', scenes: [
    { id: 'a', duration: 2, camera: 'none', vo: 'Lie 1 of 4.', world: { preset: 'deep', rays: false, motes: false }, overlays: cards(true) },
    { id: 'b', duration: 2, camera: 'none', vo: 'Lie 2 of 4.', world: { preset: 'deep', rays: false, motes: false }, overlays: cards(false) },
    { id: 'c', duration: 2.4, camera: 'none', world: { preset: 'deep', rays: false, motes: false }, actors: [
      { id: 'prey', svg_file: 'art/red.svg', w: 90, x: 120, y: 180, path: [{ at: 0.1, x: 480, y: 180, dur: 2, ease: 'linear' }], ...still },
      { id: 'hunter', svg_file: 'art/grn.svg', w: 60, x: 60, y: 260, chase: { who: 'prey', at: 0.1, dur: 0.6, lag: 0.3 }, ...still }] },
    { id: 'd', duration: 2.4, camera: 'none', world: { preset: 'deep', rays: false, motes: false }, actors: [
      { id: 'big', svg_file: 'art/red.svg', w: 120, x: 200, y: 180, ...still },
      { id: 'small', svg_file: 'art/grn.svg', w: 60, x: 320, y: 180, flee: { who: 'big', at: 0.3 }, ...still }] }] };
  fs.writeFileSync(path.join(proj, 'reel.json'), JSON.stringify(reel));
  const r = spawnSync(process.execPath, [path.join(HERE, 'render.mjs'), proj, '--stills', '--offline'], { encoding: 'utf8', cwd: ROOT, maxBuffer: 64 << 20 });
  const o = (r.stdout || '') + (r.stderr || '');
  if (r.status !== 0) throw new Error('render failed:\n' + o.slice(-1200));
  if (!/· story shape: built as a list/.test(o)) throw new Error('list shape not flagged:\n' + o.slice(-1200));
  const frame = f => spawnSync('ffmpeg', ['-v', 'error', '-i', path.join(proj, 'build', 'stills', f), '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 1 << 22 }).stdout;
  const scan = (f, test) => { const b = frame(f); let n = 0, sx = 0; for (let i = 0; i < b.length; i += 3) if (test(b[i], b[i + 1], b[i + 2])) { n++; sx += (i / 3) % 640; } return { n, x: n ? sx / n : -1 }; };
  const red = (r_, g, b) => r_ > 170 && g < 100 && b < 90, grn = (r_, g, b) => g > 170 && r_ < 100 && b < 100;
  const crossed = scan('01.png', red).n, plain = scan('02.png', red).n;
  if (!(crossed > plain + 400)) throw new Error(`cards not crossed out: ${crossed} red px vs ${plain} without "out"`);
  const pr = scan('03.png', red), hu = scan('03.png', grn);
  if (!(hu.n > 200 && pr.n > 200 && hu.x < pr.x && pr.x - hu.x < 200)) throw new Error(`chaser not right behind its prey: hunter x ${hu.x.toFixed(0)}, prey x ${pr.x.toFixed(0)}`);
  const fl = scan('04.png', grn);
  if (!(fl.n < 50 || fl.x > 520)) throw new Error(`fleeing actor did not bolt away: x ${fl.x.toFixed(0)} (${fl.n} px)`);
  return `cards crossed (${crossed} vs ${plain} red px), hunter ${(pr.x - hu.x).toFixed(0)} px behind its prey, the small one fled, list flagged`;
});
t('place sounds under world scenes (one take across cuts), weather and depth layers, a full map zooming in to Antarctica', () => {
  const proj = path.join(tmpProj, 'places'); fs.mkdirSync(proj, { recursive: true });
  const reel = { title: 'places', format: { width: 640, height: 360 }, world: 'deep', scenes: [
    { id: 'a', duration: 2, camera: 'none', world: { preset: 'deep', ground: 'ice', front: true } },
    { id: 'b', duration: 2, camera: 'none', world: { preset: 'deep', ground: 'ice' } },
    { id: 'c', duration: 2, camera: 'none', world: { preset: 'deep', ground: 'seabed' } },
    { id: 'd', duration: 2, camera: 'none', world: { preset: 'deep', ground: 'sea', ambience: false, weather: 'rain' } },
    { id: 'e', duration: 3, camera: 'none', visual: { type: 'map', full: true, zoom_from: 'world', zoom_at: 0.1, zoom_dur: 1.4, highlight: ['Antarctica'], points: [{ lon: -100, lat: -75.2, label: 'Pine Island' }], bounds: [-140, -82, -60, -62] } }] };
  fs.writeFileSync(path.join(proj, 'reel.json'), JSON.stringify(reel));
  const r = spawnSync(process.execPath, [path.join(HERE, 'render.mjs'), proj, '--stills', '--offline'], { encoding: 'utf8', cwd: ROOT, maxBuffer: 64 << 20 });
  const o = (r.stdout || '') + (r.stderr || '');
  if (r.status !== 0) throw new Error('render failed:\n' + o.slice(-1200));
  if (/Antarctica/.test(o) && /isn't in the bundled map|flat maps only/.test(o)) throw new Error('Antarctica wrongly warned about on a full map:\n' + o.slice(-800));
  const ev = JSON.parse(fs.readFileSync(path.join(proj, 'build', 'sfx.json'), 'utf8')).filter(e => e.find);
  const n = q => ev.filter(e => e.find === q).length;
  if (n('arctic wind') !== 1 || n('underwater ambience') !== 1 || n('ocean waves') !== 0 || ev.length !== 2)
    throw new Error('place sounds wrong (want one wind take for both ice scenes, one underwater, none for the sea with ambience: false, none for the map): ' + JSON.stringify(ev));
  const frame = f => spawnSync('ffmpeg', ['-v', 'error', '-i', path.join(proj, 'build', 'stills', f), '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 1 << 22 }).stdout;
  const share = (f, test, y0 = 0) => { const b = frame(f); let k = 0, tot = 0; for (let i = y0 * 640 * 3; i < b.length; i += 3) { tot++; if (test(b[i], b[i + 1], b[i + 2])) k++; } return k / tot; };
  const ice = share('05.png', (r_, g, b) => r_ > 200 && g > 160 && b > 160, 200);         // the zoomed map: pale ice (tinted red) fills the bottom
  if (!(ice > 0.5)) throw new Error('map did not zoom in on Antarctica (pale share of the bottom ' + ice.toFixed(2) + ')');
  const front = share('01.png', (r_, g, b) => r_ > 150 && b > 170, 250);                    // ice chunks in front, bottom of the frame
  if (!(front > 0.1)) throw new Error('no front ice layer: ' + front.toFixed(2));
  const lv = JSON.parse(spawnSync(process.execPath, ['-e', `import('./scripts/sfx.mjs').then(m => { const out = {}; for (const k of ['waves', 'underwater', 'wind', 'birds']) out[k] = m.presetFile(k, process.argv[1]); console.log(JSON.stringify(out)); })`, path.join(tmpProj, 'amb')], { encoding: 'utf8', cwd: ROOT }).stdout);
  for (const [k, f] of Object.entries(lv)) {
    const m = /mean_volume: (-?[\d.]+) dB/.exec(spawnSync('ffmpeg', ['-hide_banner', '-nostdin', '-i', f, '-af', 'volumedetect', '-f', 'null', '-'], { encoding: 'utf8' }).stderr);
    if (!m || +m[1] < -28 || +m[1] > -16) throw new Error(`built-in "${k}" loop level off: ${m ? m[1] : '?'} dB`);
  }
  return `one wind take across two ice scenes, underwater on the seabed, none when off or on a map; map zoomed to Antarctica (${Math.round(ice * 100)}% ice); front ice layer; 4 loops at even levels`;
});
// footage search runs before the (synchronous) test: a recorded-shape Commons answer, no network
const ftPage = (id, title, license, cats = '') => ({ pageid: id, index: id, title: 'File:' + title + '.webm', videoinfo: [{ duration: 40, width: 1920, height: 1080, mime: 'video/webm', url: 'https://upload.wikimedia.org/x.webm', descriptionurl: 'https://commons.wikimedia.org/wiki/File:' + id,
  extmetadata: { ObjectName: { value: title }, Artist: { value: '<a href="#">Jo Diver</a>' }, License: { value: license }, Categories: { value: cats } },
  derivatives: [{ src: 'https://upload.wikimedia.org/t/' + id + '.720p.vp9.webm', type: 'video/webm; codecs="vp9"', height: 720, width: 1280 }, { src: 'https://upload.wikimedia.org/t/' + id + '.2160p.vp9.webm', type: 'video/webm', height: 2160, width: 3840 }] }] });
const ftFake = async () => ({ query: { pages: { 1: ftPage(1, 'Humpback whale breaching', 'cc-by-nc-4.0'), 2: ftPage(2, 'Humpback whale breaching off Maui', 'cc-by-4.0', 'License review needed (video)'),
  3: ftPage(3, 'Traffic in Lahore', 'cc0'), 4: ftPage(4, 'Humpback whale breaching near Tonga', 'cc-by-4.0'), 5: ftPage(5, 'Whale breaching', 'cc-by-sa-4.0') } } });
const HK456 = await import('./hooks.mjs'), FT456 = await import('./footage.mjs');
const ftGot = await FT456.searchFootage('humpback whale breaching', { fetchJson: ftFake }).catch(e => e), ftSa = await FT456.searchFootage('humpback whale breaching', { fetchJson: ftFake, licence: 'sa' }).catch(e => e);
t('Urdu and Hindi hooks are scored with their own words; footage keeps to free licences', () => {
  const H = HK456;
  const weak = H.scoreHook('السلام علیکم دوستو، آج ہم بات کریں گے دل کے بارے میں۔'), strong = H.scoreHook('آپ زہرہ پر اترتے ہیں۔ چار سو پینسٹھ ڈگری۔ سب سے پہلے کیا مارے گا؟');
  const hi = H.scoreHook('आप रोज़ लगभग छह सौ बार निगलते हैं। हर बार सांस रुक जाती है। क्यों?'), fut = H.scoreHook('آج کی ویڈیو میں ہم ایک چیز دیکھیں گے۔');
  if (weak.lang !== 'ur' || weak.band !== 'WEAK') throw new Error('flat Urdu greeting not WEAK: ' + JSON.stringify(weak));
  if (strong.band !== 'STRONG' || hi.band !== 'STRONG' || hi.lang !== 'hi') throw new Error(`strong Urdu/Hindi hooks scored ${strong.verdict}/${hi.verdict}`);
  if (fut.props.ADDRESS > 30) throw new Error('"دیکھیں گے" (we will see) counted as talking to the viewer');
  if (H.classify('چار ہزار تحریریں۔ کوئی زندہ انسان انہیں نہیں پڑھ سکتا۔').id !== 'mystery') throw new Error('Urdu mystery not classified');
  const q = H.questionChain([{ id: 'a', vo: 'یہ انٹارکٹکا ہے۔', dur: 3 }, { id: 'b', vo: 'لیکن یہاں کبھی جنگل تھا۔', dur: 3 }, { id: 'c', vo: 'آخر میں جواب۔', dur: 3 }]);
  if (!q.judged || q.rows[1].open !== true) throw new Error('Urdu question chain not read');
  const F = FT456, got = ftGot, sa = ftSa; if (got instanceof Error || sa instanceof Error) throw got instanceof Error ? got : sa;
  const lic = ['cc0', 'pd-usgov-nasa', 'cc-by-3.0', 'cc-by-sa-4.0', 'cc-by-nc-4.0', 'cc-by-nd-4.0', 'gfdl'].map(l => (F.licenceOf({ License: { value: l } }) || { licence: null }).licence);
  if (lic.join() !== 'cc0,public-domain,by,by-sa,,,') throw new Error('licences read as ' + lic.join());
  if (got.map(c => c.id).join() !== 'wc-4' || got[0].creator !== 'Jo Diver' || !/720p/.test(got[0].src)) throw new Error('footage search kept ' + JSON.stringify(got.map(c => [c.id, c.creator, c.src])));
  if (sa.map(c => c.id).join() !== 'wc-4,wc-5') throw new Error('"sa" licence kept ' + sa.map(c => c.id).join());
  if (!/Jo Diver · CC BY 4\.0/.test(F.creditText({ creator: 'Jo Diver', licence: 'by', licence_version: '4.0', source: 'Wikimedia Commons' })) || F.creditText({ licence: 'cc0' }) !== null) throw new Error('on-screen credit wrong');
  return `Urdu ${weak.verdict} → ${strong.verdict}, Hindi ${hi.verdict}; NC, ND, unreviewed and off-topic clips refused; 720p copy picked; BY-SA only on request`;
});
t('cold open plays the climax (picture, words, voice) first; footage cuts in on cue; a re-hook stamps', () => {
  const proj = path.join(tmpProj, 'coldopen'); fs.mkdirSync(path.join(proj, 'build', 'vo'), { recursive: true }); fs.mkdirSync(path.join(proj, 'clips'), { recursive: true });
  const ff = a => { const r = spawnSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', ...a]); if (r.status !== 0) throw new Error('ffmpeg: ' + String(r.stderr)); };
  ff(['-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=25', '-t', '6', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', path.join(proj, 'clips', 'bars.mp4')]);
  ff(['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=mono', '-t', '1.6', path.join(proj, 'build', 'vo', 'a.wav')]);
  ff(['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=mono', '-t', '1.6', path.join(proj, 'build', 'vo', 'b.wav')]);
  ff(['-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000', '-t', '2.4', path.join(proj, 'build', 'vo', 'c.wav')]);
  const W = (txt, t0, step) => txt.split(' ').map((w, i) => ({ w, s: +(t0 + i * step).toFixed(2), e: +(t0 + i * step + step * 0.8).toFixed(2) }));
  fs.writeFileSync(path.join(proj, 'build', 'timings.json'), JSON.stringify({ scenes: {
    a: { file: 'build/vo/a.wav', duration: 1.6, words: W('Here is the start.', 0.1, 0.35) }, b: { file: 'build/vo/b.wav', duration: 1.6, words: W('But wait, look.', 0.1, 0.4) },
    c: { file: 'build/vo/c.wav', duration: 2.4, words: W('The core turned dark.', 0.2, 0.5) } } }));
  fs.writeFileSync(path.join(proj, 'reel.json'), JSON.stringify({ title: 'cold', format: { width: 640, height: 360 }, cold_open: { scene: 'c', label: '2017' }, scenes: [
    { id: 'a', vo: 'Here is the start.', camera: 'none', headline: ['START'], footage: { file: 'clips/bars.mp4', from: 2, at: 0.3, dur: 1.0, credit: 'Test bars' } },
    { id: 'b', vo: 'But wait, look.', camera: 'none', headline: ['WAIT'], rehook: 'BUT…' },
    { id: 'c', vo: 'The core turned dark.', camera: 'none', theme: 'dark', headline: ['DARK CORE'], climax: true }] }));
  const r = spawnSync(process.execPath, [path.join(HERE, 'render.mjs'), proj, '--offline'], { encoding: 'utf8', cwd: ROOT, maxBuffer: 64 << 20 });
  const o = (r.stdout || '') + (r.stderr || '');
  if (r.status !== 0) throw new Error('render failed:\n' + o.slice(-1500));
  const tl = JSON.parse(fs.readFileSync(path.join(proj, 'out', 'timeline.json'), 'utf8')), sc = tl.scenes || tl;
  if (sc[0].id !== '_cold' || !/core turned dark/i.test(sc[0].vo || '')) throw new Error('cold open missing or without the climax words: ' + JSON.stringify(sc[0]));
  const srt = fs.readFileSync(fs.readdirSync(path.join(proj, 'out')).filter(f => f.endsWith('.srt')).map(f => path.join(proj, 'out', f))[0], 'utf8');
  if (!/^1\r?\n00:00:00,[0-9]{3} --> [^\n]+\r?\nThe core/m.test(srt)) throw new Error('captions do not open on the climax words:\n' + srt.slice(0, 200));
  const vid = path.join(proj, 'out', 'cold.mp4');
  const vol = (ss, d) => +((/mean_volume: (-?[\d.]+) dB/.exec(spawnSync('ffmpeg', ['-hide_banner', '-nostdin', '-ss', String(ss), '-t', String(d), '-i', vid, '-af', 'bandpass=f=440:width_type=h:w=40,bandpass=f=440:width_type=h:w=40,volumedetect', '-vn', '-f', 'null', '-'], { encoding: 'utf8' }).stderr) || [])[1] ?? -99);   // the climax voice is a 440 Hz tone
  const coldDur = sc[1].start, aStart = coldDur, cStart = sc.find(x => x.id === 'c').start;
  const vCold = vol(0.4, 0.8), vMid = vol(aStart + 0.8, 0.6), vC = vol(cStart + 0.4, 1.0);
  if (!(vCold > -30 && vC > -30)) throw new Error(`climax voice missing (cold open ${vCold} dB, its own scene ${vC} dB)`);
  if (!(vMid < -45)) throw new Error('the climax voice also plays outside its slice: ' + vMid + ' dB in scene a');
  const px = ss => spawnSync('ffmpeg', ['-v', 'error', '-ss', String(ss), '-i', vid, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 1 << 23 }).stdout;
  const share = (b, f) => { let k = 0; for (let i = 0; i < b.length; i += 3) if (f(b[i], b[i + 1], b[i + 2])) k++; return k / (b.length / 3); };
  const bars = share(px(aStart + 0.8), (R, G, B) => R > 190 && G > 190 && B < 70), before = share(px(aStart + 0.1), (R, G, B) => R > 190 && G > 190 && B < 70);
  if (!(bars > 0.05 && before < 0.02)) throw new Error(`footage not cut in on cue (yellow bar share ${before.toFixed(3)} before, ${bars.toFixed(3)} during)`);
  const ev = JSON.parse(fs.readFileSync(path.join(proj, 'build', 'sfx.json'), 'utf8')), bStart = sc.find(x => x.id === 'b').start;
  if (!ev.some(e => e.t >= bStart && e.t <= bStart + 0.8 && !/whoosh/.test(e.type))) throw new Error('no re-hook hit in scene b: ' + JSON.stringify(ev.filter(e => e.t >= bStart - 0.5 && e.t < bStart + 1)));
  return `cold open ${coldDur.toFixed(2)} s with the climax words and voice; bars from ${(aStart + 0.3).toFixed(1)} s; re-hook stamp sounded`;
});
t('a YouTube Studio download is matched to its videos; your numbers flag risky scenes; poster thumbnails with variants', () => {
  // three posted videos with timelines; viewers leave fast during "actors" scenes and slowly elsewhere
  const ws = path.join(tmpProj, 'studio-ws'); fs.rmSync(ws, { recursive: true, force: true }); fs.mkdirSync(ws, { recursive: true });
  const K = [['headline card', 'actors', 'full map', 'actors', 'actors in action', 'headline card'], ['actors', 'full map', 'actors', 'headline card', 'actors', 'actors in action'], ['headline card', 'actors', 'actors in action', 'actors', 'full map', 'actors']];
  const titles = ['Why Antarctica Was A Rainforest', 'The Loudest Sound Ever Heard', 'Why Is Nature Rarely Blue'];
  titles.forEach((title, v) => {
    const p = path.join(ws, 'vid' + v); fs.mkdirSync(path.join(p, 'out'), { recursive: true });
    fs.writeFileSync(path.join(p, 'reel.json'), JSON.stringify({ title, scenes: [] }));
    fs.writeFileSync(path.join(p, 'out', 'timeline.json'), JSON.stringify({ total: 120, look: 'world', captions: 'word', hook: 'Why is this?', format: '1920x1080',
      scenes: K[v].map((k, i) => ({ id: 's' + i, start: i * 20, end: i * 20 + 20, kind: k, visual: null, beat: false, vo: 'line ' + i })) }));
  });
  // Studio's shape: one CSV for all three, titles a little different from ours, position in %, relative AND absolute columns
  let csv = 'Video title,Video position (%),Relative audience retention,Absolute audience retention (%)\n';
  const studioTitles = ['Why Antarctica Was Once a Rainforest', 'The LOUDEST sound ever heard!', 'Why is nature rarely blue?'];
  studioTitles.forEach((st, v) => { let r = 100; for (let pc = 0; pc <= 100; pc += 2) { const k = K[v][Math.min(5, Math.floor(pc / 100 * 120 / 20))]; if (pc) r -= (k === 'actors' ? 1.3 : 0.25) + (pc <= 4 ? 5 : 0); csv += `"${st}",${pc},0.5,${r.toFixed(1)}\n`; } });
  csv += 'Total,,,\n';
  const dl = path.join(ws, 'dl'); fs.mkdirSync(dl); fs.writeFileSync(path.join(dl, 'Chart data.csv'), csv); fs.writeFileSync(path.join(dl, 'Totals.csv'), 'Date,Views\nTotal,1234\n');
  const sysTar = process.platform === 'win32' ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe') : 'zip';
  const z = process.platform === 'win32' ? spawnSync(sysTar, ['-a', '-cf', path.join(ws, 'studio.zip'), 'Chart data.csv', 'Totals.csv'], { cwd: dl }) : spawnSync('zip', ['-q', path.join(ws, 'studio.zip'), 'Chart data.csv', 'Totals.csv'], { cwd: dl });
  const src = z.status === 0 && fs.existsSync(path.join(ws, 'studio.zip')) ? path.join(ws, 'studio.zip') : path.join(dl, 'Chart data.csv');
  const im = spawnSync(process.execPath, [path.join(HERE, 'analytics.mjs'), 'import', src, ws], { encoding: 'utf8', cwd: ROOT });
  const io = (im.stdout || '') + (im.stderr || '');
  if (im.status !== 0) throw new Error('import failed:\n' + io.slice(-800));
  for (let v = 0; v < 3; v++) {
    const d = JSON.parse(fs.readFileSync(path.join(ws, 'vid' + v, 'analytics.json'), 'utf8'));
    if (d.retention.length < 40 || Math.abs(d.retention.at(-1).t - 120) > 0.5) throw new Error(`vid${v}: curve not imported on the video's clock: ` + JSON.stringify(d.retention.slice(-2)));
    if (d.retention[1].r < 80) throw new Error(`vid${v}: took the relative column, not the absolute one`);
  }
  const L = JSON.parse(fs.readFileSync(path.join(ws, 'learnings.json'), 'utf8'));
  if (L.videos !== 3 || L.scene_types_worst?.[0]?.k !== 'actors') throw new Error('learnings did not find "actors" scenes as the leak: ' + JSON.stringify(L.scene_types_worst));
  // a new world video in the same workspace: the report names its "actors" scenes; a poster cover with one variant
  const proj = path.join(ws, 'newvid'); fs.mkdirSync(proj);
  const fish = (id, color, m) => ({ id, m, faces: 'right', html: `<svg viewBox="0 0 300 100" width="100%"><ellipse cx="150" cy="50" rx="140" ry="45" fill="${color}"/></svg>`, x: 320, y: 200 });
  fs.writeFileSync(path.join(proj, 'reel.json'), JSON.stringify({ title: 'new one', format: { width: 640, height: 360 }, world: 'deep', scenes: [
    { id: 'a', duration: 2, camera: 'none', headline: ['WHY?'] },
    { id: 'b', duration: 2, camera: 'none', actors: [fish('whale', '#3A8FD0', 12), fish('diver', '#F2C230', 1.8)] },
    { id: 'c', duration: 2, camera: 'none', actors: [fish('whale', '#3A8FD0', 12)] }],
    cover: { scene: 'b', style: 'poster', text: ['IT HEARS', 'YOU..'], variants: [{ text: ['DON\'T', 'MOVE.'], small: false }] } }));
  const r = spawnSync(process.execPath, [path.join(HERE, 'render.mjs'), proj, '--stills', '--offline'], { encoding: 'utf8', cwd: ROOT, maxBuffer: 64 << 20 });
  const o = (r.stdout || '') + (r.stderr || '');
  if (r.status !== 0) throw new Error('render failed:\n' + o.slice(-1200));
  const yn = /your numbers: ([^\n]+)/.exec(o);
  if (!yn || !/"actors" scenes/.test(yn[1]) || !/\(b, c\)/.test(yn[1])) throw new Error('report did not name the new video\'s actors scenes: ' + (yn ? yn[1] : o.slice(-600)));
  const c = spawnSync(process.execPath, [path.join(HERE, 'render.mjs'), proj, '--cover', '--offline'], { encoding: 'utf8', cwd: ROOT, maxBuffer: 64 << 20 });
  if (c.status !== 0) throw new Error('cover failed:\n' + ((c.stdout || '') + (c.stderr || '')).slice(-1000));
  const px = f => spawnSync('ffmpeg', ['-v', 'error', '-i', path.join(proj, 'out', f), '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 1 << 23 }).stdout;
  const share = (b, w, x0, x1, y0, y1, test) => { let k = 0, n = 0; for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const i = (y * w + x) * 3; n++; if (test(b[i], b[i + 1], b[i + 2])) k++; } return k / n; };
  const blue = (r_, g, b) => b > 150 && r_ < 110, yellow = (r_, g, b) => r_ > 200 && g > 160 && b < 110, white = (r_, g, b) => r_ > 215 && g > 215 && b > 205;
  for (const f of ['thumbnail.jpg', 'thumbnail-2.jpg']) if (!fs.existsSync(path.join(proj, 'out', f))) throw new Error('missing ' + f);
  const a = px('cover.png'), b2 = px('cover-2.png');
  const edge = share(a, 640, 630, 640, 120, 260, blue), dark = share(a, 640, 0, 640, 300, 360, (r_, g, b) => r_ + g + b < 150);
  const words = share(a, 640, 20, 220, 25, 80, white), dot = share(a, 640, 0, 300, 150, 340, yellow), dot2 = share(b2, 640, 0, 640, 0, 360, yellow);
  if (!(edge > 0.5)) throw new Error('the big subject is not cut off by the right edge: ' + edge.toFixed(2));
  if (!(dark > 0.7)) throw new Error('the world did not sink to near-black: ' + dark.toFixed(2));
  if (!(words > 0.08)) throw new Error('no white words top left: ' + words.toFixed(2));
  if (!(dot > 0.0005) || dot2 > 0.00005) throw new Error(`the small one for scale: ${dot.toFixed(4)} on the cover, ${dot2.toFixed(5)} on the variant without it`);
  return `3 videos matched by title from one Studio zip (absolute column); "actors" found as the leak; new video's b, c named; poster: subject off the edge, dark world, words, scale dot; variant without it`;
});
t('a translation keeps up: actor cues follow the new words and the project\'s own sounds come along', () => {
  const src = path.join(tmpProj, 'locact'), out = path.join(tmpProj, 'locact-ur'); fs.rmSync(src, { recursive: true, force: true }); fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(path.join(src, 'sfx'), { recursive: true }); fs.writeFileSync(path.join(src, 'sfx', 'wind.wav'), 'x');
  fs.writeFileSync(path.join(src, 'reel.json'), JSON.stringify({ title: 't', scenes: [{ id: 'a', vo: 'The heart beats but the lungs wait', ambience: { file: 'sfx/wind.wav' },
    actors: [{ id: 'h', svg_file: '@lib/heart.svg', until: 'word:lungs' }, { id: 'l', svg_file: '@lib/heart.svg', at: 'word:lungs', path: [{ at: 'word:wait', x: '20%' }] }] }] }));
  fs.writeFileSync(path.join(src, 'lines.ur.json'), JSON.stringify({ a: { vo: 'دل دھڑکتا ہے مگر پھیپھڑے رکتے ہیں', cues: { lungs: 'پھیپھڑے' } } }));
  const r = spawnSync(process.execPath, [path.join(HERE, 'localize.mjs'), src, '--lang', 'ur', '--lines', path.join(src, 'lines.ur.json'), '--out', out], { encoding: 'utf8' }); if (r.status !== 0) throw new Error(r.stderr);
  const A = JSON.parse(fs.readFileSync(path.join(out, 'reel.json'), 'utf8')).scenes[0].actors;
  if (A[0].until !== 'word:پھیپھڑے' || A[1].at !== 'word:پھیپھڑے' || !/^vo:0\./.test(A[1].path[0].at)) throw new Error('actor cues still in English: ' + JSON.stringify(A));
  if (!fs.existsSync(path.join(out, 'sfx', 'wind.wav'))) throw new Error('the ambience file was not copied');
  return 'cues mapped, sfx/wind.wav copied';
});
t('broken leftovers are caught: a cut-short clip is made again, an empty actor and a lost sound are named', () => {
  const src = fs.readFileSync(path.join(HERE, 'render.mjs'), 'utf8'), fn = /function clipReady[\s\S]*?\n}\n/.exec(src)[0], bad = path.join(tmpProj, 'cut.mp4'), good = path.join(tmpProj, 'whole.mp4');
  spawnSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=red:s=320x180:d=1', '-pix_fmt', 'yuv420p', good]); fs.writeFileSync(bad, fs.readFileSync(good).subarray(0, 900));
  const ready = new Function('fs', 'path', 'spawnSync', 'console', fn + 'return clipReady')(fs, path, spawnSync, { warn() {} });
  if (!ready(good, 'a') || ready(bad, 'a') || fs.existsSync(bad)) throw new Error('a cut-short clip was trusted');
  const proj = path.join(tmpProj, 'holes'); fs.mkdirSync(proj, { recursive: true });
  fs.writeFileSync(path.join(proj, 'reel.json'), JSON.stringify({ title: 'h', format: { width: 640, height: 360 }, world: 'space', scenes: [{ id: 'a', duration: 2, ambience: { file: 'sfx/gone.wav' },
    actors: [{ id: 'peak', k3d: { page: 'x.html' }, w: '100%' }, { id: 'sun', svg_file: '@lib/sun.svg', w: 200 }] }] }));
  const r = spawnSync(process.execPath, [path.join(HERE, 'render.mjs'), proj, '--stills', '--offline'], { encoding: 'utf8', cwd: ROOT, maxBuffer: 64 << 20 }), o = r.stdout + r.stderr;
  if (!/a\/peak: its 3D clip is not linked/.test(o) || /a\/sun:/.test(o)) throw new Error('the empty actor was not named: ' + o.slice(-900));
  if (!/sound file missing: sfx\/gone\.wav/.test(o)) throw new Error('the lost sound was not named');
  if (/peak behind/.test(o)) throw new Error('an empty actor still gives a z-order hint');
  return 'clip, actor and sound';
});
t('final loudness is one steady gain: a quiet part stays quiet, on target, silence stays silence', () => {
  const src = path.join(tmpProj, 'lev.wav'), out = path.join(tmpProj, 'lev-out.wav'), sil = path.join(tmpProj, 'lev-sil.wav');
  // 10 s louder, 10 s 8 dB softer, 10 s louder, with a sharp click every second (the peaks that made loudnorm ride the volume)
  let r = spawnSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', '-f', 'lavfi', '-i', "aevalsrc='(0.05*sin(2*PI*220*t)+0.05*sin(2*PI*1330*t))*if(between(t,10,20),0.4,1)+0.75*lt(mod(t,1),0.002)':s=48000:d=30", src], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(r.stderr);
  r = spawnSync(process.execPath, [path.join(HERE, 'loudness.mjs'), src, out], { encoding: 'utf8' }); if (r.status !== 0) throw new Error(r.stderr);
  const m = /→ (-?[\d.]+) LUFS.*peak (-?[\d.]+) dBTP/.exec(r.stdout); if (!m || Math.abs(+m[1] + 14) > 0.6 || +m[2] > -1) throw new Error('level off target: ' + r.stdout);
  const vol = (f, ss) => +/mean_volume: (-?[\d.]+) dB/.exec(spawnSync('ffmpeg', ['-hide_banner', '-nostdin', '-ss', String(ss), '-t', '8', '-i', f, '-af', 'volumedetect', '-f', 'null', '-'], { encoding: 'utf8' }).stderr)[1];
  const want = 20 * Math.log10(1 / 0.4), got = vol(out, 1) - vol(out, 11);         // the tone's own difference: 8.0 dB (loudnorm left about 3)
  if (Math.abs(want - got) > 1.5) throw new Error(`the quiet part was ${want.toFixed(1)} dB softer, now ${got.toFixed(1)} dB`);
  spawnSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-t', '3', sil]);
  const z = spawnSync(process.execPath, [path.join(HERE, 'loudness.mjs'), sil, out], { encoding: 'utf8' }); if (z.status !== 0 || !/gain of 0\.0 dB/.test(z.stdout)) throw new Error('silence was boosted: ' + z.stdout + z.stderr);
  return `quiet part ${want.toFixed(1)} dB softer before, ${got.toFixed(1)} dB after, ${m[1]} LUFS`;
});
t('music swells, drops to near-silence just before a reveal, and comes back', () => {
  const proj = path.join(tmpProj, 'musicdrop'); fs.rmSync(proj, { recursive: true, force: true }); fs.mkdirSync(path.join(proj, 'build', 'vo'), { recursive: true });
  for (const [id, d] of [['a', 8], ['b', 8], ['c', 6]]) { const r = spawnSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=mono', '-t', String(d), path.join(proj, 'build', 'vo', id + '.wav')]); if (r.status !== 0) throw new Error(String(r.stderr)); }
  const W = w => [{ w, s: 0.1, e: 0.5 }];
  fs.writeFileSync(path.join(proj, 'build', 'timings.json'), JSON.stringify({ scenes: { a: { file: 'build/vo/a.wav', duration: 8, words: W('one') }, b: { file: 'build/vo/b.wav', duration: 8, words: W('two') }, c: { file: 'build/vo/c.wav', duration: 6, words: W('three') } } }));
  fs.writeFileSync(path.join(proj, 'reel.json'), JSON.stringify({ title: 'music', format: { width: 640, height: 360 }, reveal_pause: 0.5, audio: { bed: 'tension', bed_volume: 0.1 }, scenes: [
    { id: 'a', vo: 'one', camera: 'none', headline: ['A'] }, { id: 'b', vo: 'two', camera: 'none', headline: ['B'], reveal: true, reveal_sfx: false }, { id: 'c', vo: 'three', camera: 'none', headline: ['C'] }] }));
  const r = spawnSync(process.execPath, [path.join(HERE, 'render.mjs'), proj, '--offline'], { encoding: 'utf8', cwd: ROOT, maxBuffer: 64 << 20 });
  const o = (r.stdout || '') + (r.stderr || '');
  if (r.status !== 0) throw new Error('render failed:\n' + o.slice(-1500));
  if (!/swells and drops before 1 reveal/.test(o)) throw new Error('no music-drop line in the render output');
  const vid = path.join(proj, 'out', fs.readdirSync(path.join(proj, 'out')).find(f => f.endsWith('.mp4')));
  const rev = JSON.parse(fs.readFileSync(path.join(proj, 'out', 'timeline.json'), 'utf8')).scenes.find(x => x.id === 'b').start + 0.5;   // after the reveal's half-second pause
  const vol = (ss, d) => +((/mean_volume: (-?[\d.]+) dB/.exec(spawnSync('ffmpeg', ['-hide_banner', '-nostdin', '-ss', String(ss), '-t', String(d), '-i', vid, '-vn', '-af', 'volumedetect', '-f', 'null', '-'], { encoding: 'utf8' }).stderr) || [])[1] ?? -99);
  const before = vol(rev - 3.5, 1), drop = vol(rev - 0.38, 0.3), after = vol(rev + 3, 1.5);   // the drop window starts after the scene-change whoosh
  if (!(before - drop >= 25)) throw new Error(`no drop before the reveal: ${before} dB, then ${drop} dB just before it`);
  if (!(after - drop >= 20)) throw new Error(`music did not come back: ${after} dB after vs ${drop} dB in the drop`);
  return `music ${before} dB → ${drop} dB just before the reveal at ${rev.toFixed(1)} s → ${after} dB after`;
});
const { checkScript } = await import('./scriptcheck.mjs');
t('script check: weak hook, fact pile, no "you", answered question, stock phrase; Urdu too', () => {
  const en = checkScript({ format: { width: 1920, height: 1080 }, scenes: [
    { id: 'a', vo: 'This is a place.' },
    { id: 'b', vo: 'It is 4,000 metres high. The peak is 3,200 years old. It gets 12 metres of snow. The base is 40 kilometres wide.' },
    { id: 'c', vo: 'Why did it grow? Because the plates pushed it up. ' + 'The rock moved slowly over a very long time and the ice came later in the north. '.repeat(14) },
    { id: 'd', vo: "Interestingly, it's worth noting that the story ends here." }] });
  const kinds = new Set(en.notes.map(n => n.kind));
  for (const k of ['hook', 'fact pile', 'no "you"', 'answered', 'stock phrase']) if (!kinds.has(k)) throw new Error(`no "${k}" note: ${[...kinds].join(', ')}`);
  if (en.notes[0].kind !== 'hook') throw new Error('weak hook should come first: ' + en.notes[0].kind);
  const good = checkScript({ scenes: [{ id: 'a', vo: 'You have a bone in your ear smaller than a grain of rice. Why would a body need it?' }, { id: 'b', vo: 'You hear with it right now.' }] });
  if (good.notes.some(n => n.kind === 'fact pile' || n.kind === 'no "you"' || n.kind === 'stock phrase')) throw new Error('false notes on a good script: ' + good.notes.map(n => n.kind));
  const ur = checkScript({ scenes: [{ id: 'a', vo: 'یہ انٹارکٹکا ہے۔ کیسے؟ جواب ہوا میں تھا۔' }] });
  if (ur.lang !== 'ur' || !ur.notes.some(n => n.kind === 'answered')) throw new Error('Urdu not read: ' + JSON.stringify(ur).slice(0, 300));
  return `${en.notes.length} notes on the bad script (hook first), none of those on the good one; Urdu read`;
});
t('shorts: picks stretches that start on a scene and end on a sentence, renders 9:16 with an end card', () => {
  const proj = path.join(tmpProj, 'shorts'); fs.rmSync(proj, { recursive: true, force: true }); fs.mkdirSync(path.join(proj, 'out'), { recursive: true });
  const r0 = spawnSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=25', '-f', 'lavfi', '-i', 'sine=frequency=330:sample_rate=48000', '-t', '40',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', path.join(proj, 'out', 'long.mp4')]);
  if (r0.status !== 0) throw new Error(String(r0.stderr));
  const lines = ['Your ear hides a bone smaller than a grain of rice.', 'It moves every time you hear a word.', 'Doctors found it in 1546.', 'Nobody knew what it did.',
    'Then a surgeon tried something strange.', 'He listened through a dead man.', 'Why would that work?', 'The bone still carried sound.'];
  const srt = lines.map((l, i) => `${i + 1}\n00:00:${String(i * 5).padStart(2, '0')},000 --> 00:00:${String(i * 5 + 4).padStart(2, '0')},500\n${l}\n`).join('\n');
  fs.writeFileSync(path.join(proj, 'out', 'long.srt'), srt);
  fs.writeFileSync(path.join(proj, 'out', 'timeline.json'), JSON.stringify({ total: 40, format: '640x360', scenes: lines.map((l, i) => ({ id: 's' + i, start: i * 5, end: i * 5 + 5, vo: l })) }));
  fs.writeFileSync(path.join(proj, 'reel.json'), JSON.stringify({ title: 'The Ear Bone', scenes: lines.map((l, i) => ({ id: 's' + i, vo: l, ...(i === 7 ? { reveal: true } : {}) })) }));
  const r = spawnSync(process.execPath, [path.join(HERE, 'shorts.mjs'), proj, '--n', '2', '--min', '12', '--max', '18'], { encoding: 'utf8', cwd: ROOT, maxBuffer: 64 << 20 });
  const o = (r.stdout || '') + (r.stderr || '');
  if (r.status !== 0) throw new Error('shorts failed:\n' + o.slice(-1200));
  const sd = path.join(proj, 'out', 'shorts'), made = fs.readdirSync(sd).filter(f => f.endsWith('.mp4'));
  if (made.length !== 2) throw new Error('expected 2 shorts, got ' + made.join(', ') + '\n' + o);
  for (const f of made) {
    const p = JSON.parse(spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,width,height:format=duration', '-of', 'json', path.join(sd, f)], { encoding: 'utf8' }).stdout);
    const v = p.streams.find(s => s.codec_type === 'video'), d = +p.format.duration;
    if (v.width !== 1080 || v.height !== 1920 || !p.streams.some(s => s.codec_type === 'audio')) throw new Error(`${f}: ${v.width}x${v.height}, audio ${p.streams.map(s => s.codec_type)}`);
    if (!(d >= 13.5 && d <= 21)) throw new Error(`${f}: ${d} s, outside the 12–18 s window plus the 2 s card`);
  }
  const sec = x => { const [m, z] = x.split(':'); return +m * 60 + +z; };
  const picks = [...o.matchAll(/^\s+\d\. (\d+:\d\d)–(\d+:\d\d)/gm)].map(m => [sec(m[1]), sec(m[2])]);
  if (picks.some(([p]) => p % 5) || picks.some((p, i) => i && p[0] < picks[i - 1][1])) throw new Error('picks do not start on scenes or overlap:\n' + o);
  const md = fs.readFileSync(path.join(sd, 'shorts.md'), 'utf8');
  if (!/#shorts/.test(md) || !/The Ear Bone/.test(md)) throw new Error('shorts.md missing titles or the full-video name:\n' + md);
  return `2 shorts at 1080x1920 with end cards; picks: ${o.split('\n').filter(l => /^\s+\d\./.test(l)).map(l => l.trim().slice(3, 13)).join(', ')}`;
});
const LU = await import('./lineup.mjs'), CM = await import('./comments.mjs');
t('size line-up: sizes read from narration, comparisons bracket the subject the same way it is measured', () => {
  const cases = [['It grew eighteen metres long.', 18], ['about 60 feet from nose to tail', 18.288], ['a wave 2.5 km tall', 2500], ['twenty-five metres', 25], ['no size', null]];
  for (const [txt, m] of cases) { const z = LU.sizeFromText(txt); if ((z ? z.m : null) !== m) throw new Error(`"${txt}" → ${JSON.stringify(z)}, expected ${m}`); }
  const shark = LU.lineupItems({ subject: { text: 'Megalodon', shape: 'shark' } }, 'It grew eighteen metres long.').map(x => x.text).join(',');
  if (shark !== 'Person,Bus,Megalodon,Blue whale') throw new Error('megalodon line-up: ' + shark);
  const wave = LU.lineupItems({ subject: { text: 'Wave', shape: 'tower', size: 524 } }, '').map(x => x.text).join(',');
  if (wave !== 'Person,Eiffel Tower,Wave,Burj Khalifa') throw new Error('tall subject compared with long things: ' + wave);
  const ft = LU.lineupItems({ subject: { text: 'Whale', shape: 'whale' } }, 'nearly 100 feet long');
  if (!ft.every(x => x.unit === 'ft')) throw new Error('feet not carried to the comparisons: ' + JSON.stringify(ft));
  return `${shark} · ${wave}`;
});
t('world render: line-up drawn to scale, echo pings and glows, the guide joins a "you" scene, swim strokes sound', () => {
  const proj = path.join(tmpProj, 'worldbits'); fs.rmSync(proj, { recursive: true, force: true }); fs.mkdirSync(path.join(proj, 'build', 'vo'), { recursive: true });
  for (const id of ['a', 'b']) { const r = spawnSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=mono', '-t', '4', path.join(proj, 'build', 'vo', id + '.wav')]); if (r.status !== 0) throw new Error(String(r.stderr)); }
  fs.writeFileSync(path.join(proj, 'build', 'timings.json'), JSON.stringify({ scenes: { a: { file: 'build/vo/a.wav', duration: 4, words: [{ w: 'you', s: 0.1, e: 0.4 }] }, b: { file: 'build/vo/b.wav', duration: 4, words: [{ w: 'big', s: 0.1, e: 0.4 }] } } }));
  fs.writeFileSync(path.join(proj, 'reel.json'), JSON.stringify({ title: 'bits', format: { width: 960, height: 540 }, world: 'deep', audio: { bed: 'none' }, scenes: [
    { id: 'a', vo: 'Could you hear it coming?', camera: 'none', actors: [{ id: 'orca', svg_file: '@lib/guide-diver.svg', m: 6, x: '30%', y: '60%', strokes: true }],
      overlays: [{ type: 'echo', on: 'orca', to: 'guide', pings: [0.5] }] },
    { id: 'b', vo: 'The megalodon grew eighteen metres long.', camera: 'none', overlays: [{ type: 'lineup', subject: { text: 'Megalodon', shape: 'shark' } }] }] }));
  const r = spawnSync(process.execPath, [path.join(HERE, 'render.mjs'), proj, '--offline'], { encoding: 'utf8', cwd: ROOT, maxBuffer: 64 << 20 });
  const o = (r.stdout || '') + (r.stderr || '');
  if (r.status !== 0) throw new Error('render failed:\n' + o.slice(-1500));
  if (!/guide: the channel's stand-in joins 1 scene/.test(o)) throw new Error('guide not added to the "you" scene:\n' + o.slice(-800));
  if (/echo: needs/.test(o)) throw new Error('echo could not find its actors (the guide should be one of them)');
  const ev = JSON.parse(fs.readFileSync(path.join(proj, 'build', 'sfx.json'), 'utf8'));
  const near = (t0, re) => ev.some(e => Math.abs(e.t - t0) < 0.12 && re.test(JSON.stringify(e)));
  if (!near(0.5, /sonar|ding/) || !near(0.5 + 1.8, /sonar|ding/)) throw new Error('no ping and echo sounds at 0.5 s and 2.3 s: ' + JSON.stringify(ev.filter(e => e.t < 4)).slice(0, 600));
  const strokes = ev.filter(e => e.t < 4 && /swim|whoosh/.test(JSON.stringify(e)));
  if (strokes.length < 1) throw new Error('no swim-stroke sounds in scene a');
  const tl = JSON.parse(fs.readFileSync(path.join(proj, 'out', 'timeline.json'), 'utf8')), bs = tl.scenes.find(x => x.id === 'b').start;
  const vid = path.join(proj, 'out', fs.readdirSync(path.join(proj, 'out')).find(f => f.endsWith('.mp4')));
  const px = spawnSync('ffmpeg', ['-v', 'error', '-ss', String(bs + 3.5), '-i', vid, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 1 << 23 }).stdout;
  let red = 0; for (let i = 0; i < px.length; i += 3) if (px[i] > 190 && px[i + 1] < 90 && px[i + 2] < 80) red++;
  if (red / (px.length / 3) < 0.004) throw new Error('the red subject of the line-up is not on screen (' + (red / (px.length / 3)).toFixed(4) + ' red share)');
  return `guide joined; ping + echo sounded; ${strokes.length} stroke sound(s); line-up subject on screen`;
});
t('emphasis: a breath before the hook number, said slower; re-running changes nothing', () => {
  const py = pythonCmd(); if (!py) return 'skipped (no Python)';
  const proj = path.join(tmpProj, 'emph'); fs.rmSync(proj, { recursive: true, force: true }); fs.mkdirSync(path.join(proj, 'build', 'vo'), { recursive: true });
  const mp3 = path.join(proj, 'build', 'vo', 'a.mp3');
  const r0 = spawnSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', '-f', 'lavfi', '-i', "aevalsrc='if(lt(mod(t,0.5),0.35),0.3*sin(2*PI*440*t),0)':s=44100:d=2.2", '-c:a', 'libmp3lame', mp3]);
  if (r0.status !== 0) throw new Error(String(r0.stderr));
  const W = ['In', '1875', 'she', 'won'].map((w, i) => ({ w, s: i * 0.5, e: i * 0.5 + 0.35 }));
  fs.writeFileSync(path.join(proj, 'build', 'timings.json'), JSON.stringify({ scenes: { a: { file: 'build/vo/a.mp3', duration: 2.2, words: W } } }));
  fs.writeFileSync(path.join(proj, 'reel.json'), JSON.stringify({ scenes: [{ id: 'a', vo: 'In 1875 she won.' }] }));
  const run = () => sh(py, ['-I', path.join(HERE, 'emphasis.py'), proj]);
  const o1 = run(); if (!/stressed 1875/.test(o1)) throw new Error('1875 not stressed:\n' + o1);
  const T1 = JSON.parse(fs.readFileSync(path.join(proj, 'build', 'timings.json'), 'utf8')).scenes.a;
  const she = T1.words.find(w => w.w === 'she'), n = T1.words.find(w => w.w === '1875');
  if (!(she.s - 1.0 > 0.2 && she.s - 1.0 < 0.4)) throw new Error(`"she" should move ~0.26 s later, moved ${(she.s - 1).toFixed(3)} s`);
  if (!(n.s >= 0.65 && n.e - n.s > 0.38)) throw new Error('the number did not get its breath or its slower delivery: ' + JSON.stringify(n));
  if (!(T1.duration > 2.35)) throw new Error('clip did not get longer: ' + T1.duration);
  const o2 = run(); if (!/0 clip\(s\) changed/.test(o2)) throw new Error('second run changed the clip again:\n' + o2);
  return `"she" ${(she.s - 1).toFixed(2)} s later, number ${(n.e - n.s).toFixed(2)} s long; second run left it alone`;
});
t('comments: questions grouped and ranked, requests and Part 2 counted, channel remarks kept apart', () => {
  const r = CM.ideasFromComments([
    { text: 'Wait, why did Antarctica freeze so fast?', likes: 52 }, { text: 'Why did Antarctica freeze in the first place?', likes: 12 },
    { text: 'How did the trees survive months of darkness? Crazy video.', likes: 31 }, { text: 'What voice do you use for these videos?', likes: 40 },
    { text: 'Please make a video about the Mariana Trench next!', likes: 25 }, { text: 'Part 2 please!!!', likes: 18 }, { text: 'Great video', likes: 3 },
    { text: 'انٹارکٹکا کیوں جم گیا؟', likes: 7 }]);
  if (r.questions[0].asked !== 2 || !/Antarctica freeze/.test(r.questions[0].question)) throw new Error('top question wrong: ' + JSON.stringify(r.questions[0]));
  if (r.questions.some(q => /voice/i.test(q.question))) throw new Error('a channel remark was listed as a topic');
  if (!r.channel.length || r.part2.n !== 1 || r.requests[0]?.topic !== 'the Mariana Trench') throw new Error('requests / part 2 / channel: ' + JSON.stringify({ req: r.requests, p2: r.part2, ch: r.channel.length }));
  if (!r.questions.some(q => /انٹارکٹکا/.test(q.question))) throw new Error('Urdu question missed');
  if (CM.videoIdOf('https://youtu.be/dQw4w9WgXcQ?t=3') !== 'dQw4w9WgXcQ' || CM.videoIdOf('https://www.youtube.com/shorts/abcdefghijk') !== 'abcdefghijk') throw new Error('video id parsing');
  return `${r.questions.length} question groups, top asked twice; request "${r.requests[0].topic}"; Part 2 ×${r.part2.n}`;
});
t('3D explainer look: glow headline, lit stage, icon grid, gauge and struck-out claim render in frame', () => {
  const proj = path.join(tmpProj, 'renderlook'); fs.rmSync(proj, { recursive: true, force: true }); fs.mkdirSync(path.join(proj, 'build', 'vo'), { recursive: true });
  const T = { scenes: {} };
  for (const id of ['a', 'b', 'c']) {
    const r = spawnSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=mono', '-t', '3', path.join(proj, 'build', 'vo', id + '.wav')]); if (r.status !== 0) throw new Error(String(r.stderr));
    T.scenes[id] = { file: `build/vo/${id}.wav`, duration: 3, words: [{ w: 'x', s: 0.1, e: 0.3 }] };
  }
  fs.writeFileSync(path.join(proj, 'build', 'timings.json'), JSON.stringify(T));
  fs.writeFileSync(path.join(proj, 'reel.json'), JSON.stringify({ title: 'render look', look: 'render', audio: { bed: 'none' }, scenes: [
    { id: 'a', vo: 'For every hundred patients, forty to seventy five die.', headline: ['FOR EVERY', '100 PATIENTS'], overlays: [{ type: 'unitgrid', n: 100, hl: [40, 75], at: 0.1, hl_at: 0.3 }] },
    { id: 'b', vo: 'How strong is the evidence?', stage: 'blue', headline: ['THE', 'EVIDENCE'], headline_color: '#7FD3FF', overlays: [{ type: 'gauge', value: 0.3, low: 'weak', high: 'strong', at: 0.1 }] },
    { id: 'c', vo: 'Is it deadlier than covid? Yes.', headline: ['REMEMBER'], headline_color: '#FF5A4E', overlays: [{ type: 'strike', text: 'DEADLIER THAN COVID?', strike: 'covid?', write: 'YES', at: 0.1, strike_at: 0.4 }] }] }));
  const r = spawnSync(process.execPath, [path.join(HERE, 'render.mjs'), proj, '--stills', '--offline'], { encoding: 'utf8', cwd: ROOT, maxBuffer: 64 << 20 });
  const o = (r.stdout || '') + (r.stderr || '');
  if (r.status !== 0) throw new Error('render failed:\n' + o.slice(-1500));
  if (/off canvas|Unknown look|unknown look/i.test(o)) throw new Error('layout or look warning:\n' + o.slice(-1200));
  const px = f => { const b = spawnSync('ffmpeg', ['-v', 'error', '-i', path.join(proj, 'build', 'stills', f), '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 1 << 24 }).stdout; return b; };
  const share = (b, test, y0 = 0, y1 = 1920) => { let n = 0, all = 0; for (let y = y0; y < y1; y += 2) for (let x = 0; x < 1080; x += 2) { const i = (y * 1080 + x) * 3; all++; if (test(b[i], b[i + 1], b[i + 2])) n++; } return n / all; };
  const A = px('01.png'), B = px('02.png'), C = px('03.png');
  const red = (r, g, b) => r > 190 && g < 90 && b < 80, gold = (r, g, b) => r > 220 && g > 170 && b < 140;
  if (share(A, red, 700, 1500) < 0.004) throw new Error('icon grid: no red icons counted');
  if (share(A, gold, 120, 330) < 0.01) throw new Error('glow headline: the big gold line is not at the top');
  if (share(B, (r, g, b) => b > 150 && r < 110, 0, 1920) < 0.3) throw new Error('blue stage backdrop missing');
  if (share(C, red, 120, 330) < 0.01) throw new Error('one-line headline should be the big coloured line');
  if (share(C, (r, g, b) => r > 225 && g > 215 && b > 190, 600, 1300) < 0.05) throw new Error('struck-out claim card missing');
  return 'grid counted in red, gold glow headline on top, blue stage, red one-line headline, claim card';
});
t('Hindi and Urdu: numbers like पैंतीस / اڑسٹھ found by hooks and emphasis, imperatives count as speaking to the viewer', () => {
  const H0 = spawnSync(process.execPath, ['-e', `import('./scripts/hooks.mjs').then(m => console.log(JSON.stringify([m.numbersIn('पैंतीस मिलीसेकंड', 'hi').n, m.numbersIn('\u0905\u095C\u0938\u0920 साल', 'hi').n, m.talksToYou('देखो, हमारे फेफड़ों के नीचे', 'hi'), m.talksToYou('سوچو، یہ کیسے ہوا', 'ur'), m.talksToYou('हमारे फेफड़ों के नीचे', 'hi')])))`], { encoding: 'utf8', cwd: ROOT });
  const h = JSON.parse(H0.stdout); if (h.join() !== '1,1,true,true,false') throw new Error('hooks: ' + H0.stdout + H0.stderr);
  const py = pythonCmd(); if (!py) return 'hooks ok; emphasis skipped (no Python)';
  const r = spawnSync(py, ['-I', '-c', `import sys, json; sys.path.insert(0, ${JSON.stringify(HERE)}); import emphasis as e; ws = [{"w": w} for w in sys.argv[1:]]; print(json.dumps(e.spans_for({"reveal": True}, ws, False)))`, 'सिर्फ़', 'पैंतीस', 'मिलीसेकंड', 'बाद', 'एक', 'बात'], { encoding: 'utf8', env: { ...process.env, PYTHONIOENCODING: 'utf-8' } });
  if (r.status !== 0) throw new Error(r.stderr.slice(-400));
  if (r.stdout.trim() !== '[[1, 1]]') throw new Error('emphasis spans: ' + r.stdout + ' (expected पैंतीस alone; a lone एक is not a number)');
  return 'पैंतीस and अड़सठ counted; देखो / سوچو speak to the viewer; emphasis stresses पैंतीस, not a lone एक';
});
t('own music folder: picked before online tracks, own-only never uses a downloaded one, online tracks warn about claims', () => {
  const root = path.join(tmpProj, 'ownmus'), lib = path.join(root, 'lib'), md = path.join(lib, 'music'), mine = path.join(root, 'ws', 'mymusic'), proj = path.join(root, 'ws', 'reel1');
  for (const d of [md, mine, path.join(mine, 'calm'), proj]) fs.mkdirSync(d, { recursive: true });
  const tone = (f, hz) => sh('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `sine=f=${hz}:d=2`, f]);
  tone(path.join(md, 'suspense-online.mp3'), 200); tone(path.join(md, 'epic-online.mp3'), 210);
  tone(path.join(mine, 'suspense-1.mp3'), 300); tone(path.join(mine, 'suspense-2.mp3'), 320); tone(path.join(mine, 'calm', 'river.mp3'), 340);
  const m = mood => ({ mood, id: 'x' + mood, title: 'Online ' + mood, creator: 'Someone', licence: 'by', source: 'wikimedia_audio', page: 'https://example.org', genres: 'ambient' });
  fs.writeFileSync(path.join(md, 'index.json'), JSON.stringify({ 'suspense-online.mp3': m('suspense'), 'epic-online.mp3': m('epic') }));
  const env = { ...process.env, CLIFF_SFX_LIBRARY: lib };
  const go = audio => { fs.writeFileSync(path.join(proj, 'reel.json'), JSON.stringify({ title: 'own', audio, scenes: [{ id: 'a', duration: 1, headline: ['A'] }] }));
    const r = spawnSync(process.execPath, [path.join(HERE, 'render.mjs'), proj, '--stills', '--offline'], { encoding: 'utf8', cwd: ROOT, env, maxBuffer: 64 << 20 });
    if (r.status !== 0) throw new Error((r.stderr || r.stdout).slice(-800));
    let c = []; try { c = JSON.parse(fs.readFileSync(path.join(proj, 'credits.json'), 'utf8')).filter(x => x.kind === 'music'); } catch { /* none */ }
    return { o: r.stdout + r.stderr, c }; };
  const online = go({ music_mood: 'suspense', music_dir: '', music_own_only: false });
  if (!/suspense-online\.mp3/.test(online.c[0]?.file || '') || !/Content ID/.test(online.o)) throw new Error('an online track should warn about claims:\n' + online.o.slice(-600));
  // the channel's style.json applies to every reel in the folder; a relative path is relative to that folder
  fs.writeFileSync(path.join(root, 'ws', 'style.json'), JSON.stringify({ music_dir: 'mymusic' }));
  const own = go({ music_mood: 'suspense', music_own_only: false });
  if (!/^music: suspense-[12]\.mp3$/.test(own.c[0]?.file || '') || own.c.length !== 1 || !own.c[0].own || /Content ID/.test(own.o)) throw new Error('own track not picked, or still warned: ' + JSON.stringify(own.c));
  if (go({ music_mood: 'suspense', music_own_only: false }).c[0].file !== own.c[0].file) throw new Error('a re-render should keep its own track');
  if (!/epic-online/.test(go({ music_mood: 'epic', music_own_only: false }).c[0]?.file || '')) throw new Error('without own-only, a mood you have no track for may go online');
  const near = go({ music_mood: 'epic', music_own_only: true });        // no epic track of your own: suspense is the nearest
  if (!/^music: suspense-[12]/.test(near.c[0]?.file || '') || /Content ID/.test(near.o) || !/no epic track there, using suspense/.test(near.o)) throw new Error('own-only used the wrong track: ' + JSON.stringify(near.c));
  if (!/river\.mp3/.test(go({ music_mood: 'calm', music_own_only: true }).c[0]?.file || '')) throw new Error('a <mood>/ folder should work');
  // working files: raw/ and _folders skipped, the same name twice is one track (the copy nearest the top folder)
  const two = path.join(root, 'copies'); for (const d of ['raw', '_old', 'masters', 'epic', 'calm']) fs.mkdirSync(path.join(two, d), { recursive: true });
  for (const f of ['suspense-1.mp3', 'raw/suspense-1.wav', 'raw/suspense-9.wav', '_old/suspense-3.mp3', 'masters/suspense-1.wav', 'masters/suspense-2.wav', 'epic/01.mp3', 'calm/01.mp3', 'holiday.mp3']) fs.copyFileSync(path.join(mine, 'suspense-1.mp3'), path.join(two, f));
  const ls = spawnSync(process.execPath, [path.join(HERE, 'sfx.mjs'), 'own', two], { encoding: 'utf8', cwd: ROOT, env }).stdout;
  for (const re of [/suspense +suspense-1\.mp3, suspense-2\.wav\n|suspense +suspense-2\.wav, suspense-1\.mp3\n/, /epic +01\.mp3\n/, /calm +01\.mp3\n/, /4 file\(s\) left out/, /1 file\(s\) without a mood in the name, never picked: holiday\.mp3/]) if (!re.test(ls)) throw new Error('own-track listing: no ' + re + '\n' + ls);
  fs.rmSync(path.join(proj, 'credits.json'), { force: true });
  if (go({ music_mood: 'suspense', music_dir: path.join(root, 'nothere'), music_own_only: true }).c.length) throw new Error('own-only with an empty folder must not fall back to an online track');
  // a full render after the swap: the old online credit is gone from credits.txt, the own track is not listed
  fs.mkdirSync(path.join(proj, 'out'), { recursive: true }); fs.writeFileSync(path.join(proj, 'out', 'credits.txt'), 'Credits:\n- "Online suspense" by Someone\n');
  fs.writeFileSync(path.join(proj, 'reel.json'), JSON.stringify({ title: 'own', audio: { music_mood: 'suspense', music_own_only: true }, scenes: [{ id: 'a', duration: 1, headline: ['A'] }] }));
  const r = spawnSync(process.execPath, [path.join(HERE, 'render.mjs'), proj, '--offline'], { encoding: 'utf8', cwd: ROOT, env, maxBuffer: 64 << 20 });
  if (r.status !== 0) throw new Error('render: ' + (r.stderr || r.stdout).slice(-800));
  if (fs.existsSync(path.join(proj, 'out', 'credits.txt'))) throw new Error('credits.txt still lists: ' + fs.readFileSync(path.join(proj, 'out', 'credits.txt'), 'utf8'));
  return 'own first (per channel), kept on re-render, nearest mood, <mood>/ folders, raw/ and second copies skipped; own-only never online; claim warning; stale credit removed';
});
t('sound takes: off-topic titles left out, --drop removes a take, closest take instead of silence', () => {
  const cases = [['underwater bubbles', 'Retro, Laser Shot 01.wav', false], ['underwater bubbles', 'Bubbling', true], ['whale song', 'Nemean Roar.wav', false],
    ['whale song', 'LowWhalesong.wav', true], ['underwater ambience', 'motorboat passes underwater sound', false], ['waves on pebble beach', 'footsteps on beach.wav', false],
    ['waves on pebble beach', 'QuietBeachDistantDogs', false], ['deep boom', 'Deep metal clang', false], ['deep boom', 'Cinematic Boom 3', true],
    ['paper rustle', 'Paper Rustling 3', true], ['clock ticking', 'Clock Tick (Tik Tak)', true], ['whoosh swoosh', 'Sharp Swosh 18', true], ['night crickets', 'jungle night crickets from boat', true]];
  // a small library: one take that fits "whale song", one that doesn't
  const lib = path.join(tmpProj, 'sfxlib-takes'); fs.mkdirSync(lib, { recursive: true });
  for (const n of ['whale-song-aaaa.mp3', 'whale-song-bbbb.mp3', 'cat-hiss-cccc.mp3']) sh('ffmpeg', ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'sine=f=300:d=0.6', '-c:a', 'libmp3lame', path.join(lib, n)]);
  fs.writeFileSync(path.join(lib, 'index.json'), JSON.stringify({ 'whale-song-aaaa.mp3': { query: 'whale song', id: 'ov-a', title: 'LowWhalesong.wav' }, 'whale-song-bbbb.mp3': { query: 'whale song', id: 'ov-b', title: 'Nemean Roar.wav' }, 'cat-hiss-cccc.mp3': { query: 'cat hiss', id: 'ov-c', title: 'Retro Laser Shot' } }));
  const env = { ...process.env, CLIFF_SFX_LIBRARY: lib };
  const r = spawnSync(process.execPath, ['-e', `import('./scripts/sfx.mjs').then(async m => { const fits = ${JSON.stringify(cases)}.filter(([q, t, want]) => m.takeFits(q, t).ok !== want).map(x => x[0] + ' / ' + x[1]);
    const picks = []; for (let v = 0; v < 4; v++) picks.push(require('path').basename((await m.findSound('whale song', { allowNetwork: false, variant: v })).file));
    const hiss = await m.findSound('cat hiss', { allowNetwork: false }); console.log(JSON.stringify({ fits, picks: [...new Set(picks)], hiss: hiss && require('path').basename(hiss.file) })); })`], { encoding: 'utf8', cwd: ROOT, env });
  const o = JSON.parse(r.stdout.trim().split('\n').pop() || '{}');
  if (!o.fits || o.fits.length) throw new Error('take check wrong for: ' + JSON.stringify(o.fits) + r.stderr);
  if (o.picks.join() !== 'whale-song-aaaa.mp3') throw new Error('off-topic take still rotates in: ' + o.picks);
  if (o.hiss !== 'cat-hiss-cccc.mp3' || !/no sound clearly about "cat hiss"/.test(r.stderr)) throw new Error('no closest-take fallback with a warning: ' + o.hiss + r.stderr);
  const d = spawnSync(process.execPath, [path.join(HERE, 'sfx.mjs'), 'find', '--drop', 'whale-song-aaaa.mp3'], { encoding: 'utf8', cwd: ROOT, env });
  const idx = JSON.parse(fs.readFileSync(path.join(lib, 'index.json'), 'utf8'));
  if (d.status !== 0 || fs.existsSync(path.join(lib, 'whale-song-aaaa.mp3')) || !idx['whale-song-aaaa.mp3'].dropped) throw new Error('--drop did not remove the take: ' + d.stdout + d.stderr);
  return `${cases.length} titles judged right, off-topic take skipped, closest take used with a warning, --drop removed a take`;
});
t('fonts embedded from the cache, a later actor covering an earlier one is not "hidden"', () => {
  // a fake cache for a fonts URL: used offline when complete, ignored when a file is missing
  const url = 'https://fonts.googleapis.com/css2?family=Anton&family=Playfair+Display:ital,wght@0,900&display=block';
  const cache = path.join(tmpProj, 'fontcache'), dir = path.join(cache, 'fonts', crypto.createHash('sha1').update(url).digest('hex').slice(0, 12));
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'fonts.css'), "/* latin */\n@font-face { font-family: 'Anton'; src: url(f0.woff2) format('woff2'); }");
  fs.writeFileSync(path.join(dir, 'f0.woff2'), Buffer.from('wOF2fake'));
  const run = () => JSON.parse(spawnSync(process.execPath, ['-e', `import('./scripts/fonts.mjs').then(async m => console.log(JSON.stringify({ fam: m.fontFamilies(process.argv[1]), css: await m.localFontsCss(process.argv[1], process.argv[2], { allowNetwork: false }) })))`, url, cache], { encoding: 'utf8', cwd: ROOT }).stdout || '{}');
  const a = run();
  if (a.fam.join('|') !== 'Anton|Playfair Display') throw new Error('font families: ' + a.fam);
  if (!a.css || !a.css.includes('data:font/woff2;base64,' + Buffer.from('wOF2fake').toString('base64'))) throw new Error('cached font not embedded: ' + a.css);
  fs.rmSync(path.join(dir, 'f0.woff2'));
  if (run().css !== null) throw new Error('an incomplete font cache was used');
  // a full-frame actor arriving on a later word covers the first one on purpose: no "probably hidden" warning
  const proj = path.join(tmpProj, 'cover-later'); fs.mkdirSync(path.join(proj, 'art'), { recursive: true });
  fs.writeFileSync(path.join(proj, 'art', 'a.svg'), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 90"><rect width="160" height="90" fill="#D02020"/></svg>');
  fs.writeFileSync(path.join(proj, 'art', 'b.svg'), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 90"><rect width="160" height="90" fill="#2020D0"/></svg>');
  fs.writeFileSync(path.join(proj, 'reel.json'), JSON.stringify({ title: 'later', format: { width: 640, height: 360 }, world: 'void', scenes: [{ id: 'a', duration: 3, camera: 'none',
    actors: [{ id: 'first', svg_file: 'art/a.svg', w: 640, x: 320, y: 180, move: 'still', shadow: false, drift: 0 }, { id: 'second', svg_file: 'art/b.svg', w: 640, x: 320, y: 180, move: 'still', shadow: false, drift: 0, at: 1.2 }] }] }));
  const r = spawnSync(process.execPath, [path.join(HERE, 'render.mjs'), proj, '--stills', '--offline'], { encoding: 'utf8', cwd: ROOT, maxBuffer: 64 << 20 });
  if (r.status !== 0) throw new Error((r.stderr || r.stdout).slice(-500));
  if (/first behind second/.test(r.stdout + r.stderr)) throw new Error('a later replacement was flagged as hidden');
  return 'cached fonts embedded offline, incomplete cache ignored, later full-frame actor not flagged';
});
const IG = await import('./imagegen.mjs');
t('local SDXL: GPU only, never the CPU; short prompt + negative', () => {
  const pr = IG.sdxlPrompt({ image_prompt: 'a human heart' }, 'engraving');
  if (/Absolutely no/i.test(pr) || !/^Vintage scientific engraving illustration of a human heart/.test(pr) || !/text/.test(IG.SDXL_NEGATIVE)) throw new Error('prompt: ' + pr);
  if (IG.sdxlPaths({ sdxl_model: path.join(os.tmpdir(), 'no-such-sdxl') }).ok) throw new Error('missing model counted as ready');
  const sp = IG.sdxlPaths({});
  if (!sp.ok) return 'prompt/paths checked (SDXL not installed here: GPU run skipped)';
  const worker = path.join(HERE, 'sdxl.py'), job = JSON.stringify({ prompt: 'a red apple on a white background', seed: 1, width: 512, height: 512, steps: 4, out: path.join(tmpProj, 'sdxl.png') });
  // with the GPU hidden from PyTorch it must refuse, not fall back to the CPU
  const off = spawnSync(sp.python, [worker, '--model', sp.model], { input: job + '\n', encoding: 'utf8', env: { ...process.env, CUDA_VISIBLE_DEVICES: '' }, timeout: 120000 });
  const first = JSON.parse((off.stdout || '{}').split('\n')[0] || '{}');
  if (first.ready !== false || !/GPU only/.test(first.error || '')) throw new Error('no-GPU run did not refuse: ' + (off.stdout || off.stderr).slice(0, 300));
  const on = spawnSync(sp.python, [worker, '--model', sp.model], { input: job + '\n' + JSON.stringify({ quit: true }) + '\n', encoding: 'utf8', timeout: 300000 });
  const lines = (on.stdout || '').trim().split('\n').map(l => { try { return JSON.parse(l); } catch { return {}; } });
  if (!lines[0]?.ready || !lines[1]?.ok || !fs.existsSync(path.join(tmpProj, 'sdxl.png'))) throw new Error('GPU run failed: ' + (on.stdout + on.stderr).slice(-400));
  return `refuses without CUDA; ${lines[0].gpu} made a 512 px image in ${lines[1].seconds}s (${lines[0].memory})`;
});
const { pickStyle } = await import('./style.mjs');
t('auto style picks a look from the topic', () => {
  const cases = [['the dancing plague, a real epidemic', 'newsprint'], ['unsolved signal from space? no: the unsolved wow signal', null], ['fun facts about axolotl animals', 'comic'], ['quantum gravity', 'case-file']];
  for (const [q, want] of cases) { const r = pickStyle(q); if (want && r.look !== want) throw new Error(`"${q}" → ${r.look}, expected ${want}`); }
  if (!pickStyle('the unsolved wow signal').look) throw new Error('no look');
  return 'topic → look, default when nothing matches';
});
t('component gallery renders (stills)', () => {
  const out = sh(process.execPath, [path.join(HERE, 'render.mjs'), path.join(ROOT, 'examples', 'component-gallery'), '--stills']);
  if (/\[page error\]/.test(out)) throw new Error('page errors:\n' + out.split('\n').filter(l => l.includes('[page error]')).join('\n'));
  const a0 = out.indexOf('{'), j = JSON.parse(out.slice(a0, out.indexOf('\n}', a0) + 2));   // JSON summary, before the engagement report
  for (const f of j.frames) { const p = path.join(j.dir, f.split(' ')[0]); if (!fs.existsSync(p) || fs.statSync(p).size < 20000) throw new Error('blank or missing still ' + f); }
  if (!fs.existsSync(j.contact)) throw new Error('no contact sheet');
  return `${j.frames.length} scenes → ${path.relative(ROOT, j.contact)}`;
});

console.log(failed ? `\n${failed} test(s) failed` : '\nall tests passed');
process.exit(failed ? 1 : 0);
