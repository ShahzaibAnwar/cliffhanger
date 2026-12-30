#!/usr/bin/env node
/* Cliffhanger AI illustrations — free tiers of Cloudflare Workers AI (FLUX schnell), local SDXL on the NVIDIA GPU,
   and Google Gemini.

   In reel.json, any art object can ask for an image instead of (or as well as) an SVG:
     { "type": "art", "image_prompt": "human brain, side view", "image_style": "engraving", "svg_file": "@lib/brain.svg" }
   and a photo scene can ask for a background:  { "theme": "photo", "bg_prompt": "mosquito on a bedroom wall at night" }
   svg_file stays as the fallback when the image hasn't been generated.

     node imagegen.mjs <project>                    generate every missing image (cached in <project>/art/gen/)
     node imagegen.mjs <project> --force            regenerate all
     node imagegen.mjs --test "a glass of water" [--style engraving] [--provider cloudflare|gemini] [--out f.png]
     node imagegen.mjs --styles                     list styles

   Same person in every scene: define reel.characters = { "sleeper": { "look": "..." } } and put
   "character": "sleeper" on each object. The first image of that character becomes the reference for the
   rest (Cloudflare FLUX.2 [klein], free; or Gemini).

   Provider "auto": Cloudflare if configured (FLUX schnell, or FLUX.2 when there is a reference image), then local
   SDXL if installed (GPU only, no key, no daily limit), then Gemini. "sdxl" uses only the local GPU. Keys: settings
   page (node settings.mjs) → Images, or env vars CLOUDFLARE_ACCOUNT_ID + CLOUDFLARE_API_TOKEN, GEMINI_API_KEY.
   SDXL: a diffusers SDXL folder (default ~/models/sdxl/base-1.0, or images.sdxl_model / SDXL_MODEL) and a Python
   with CUDA PyTorch + diffusers (default ~/tools/gpu/.venv, or images.sdxl_python / CLIFF_GPU_PYTHON). */
import fs from 'node:fs';
import dns from 'node:dns';
dns.setDefaultResultOrder('ipv4first');   // some networks time out on the IPv6 route to Cloudflare/ElevenLabs
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { readEnv, loadSettings } from './settings-lib.mjs';
import { gpuClaim, gpuOthers } from './gpu-share.mjs';

// network blips ("fetch failed", resets, timeouts) are retried twice before a provider counts as failed
async function netFetch(url, opts) {
  for (let k = 0; ; k++) {
    try { return await fetch(url, opts); }
    catch (e) { if (k >= 2) throw e; await new Promise(r => setTimeout(r, 800 * (k + 1))); }
  }
}

const NO_TEXT = 'Absolutely no text, letters, numbers, captions, labels, signatures or watermark. No border, no frame, no plate lines, no box around the subject.';
// bg: what the image background will be → how it blends into the reel (multiply on paper, screen on dark)
const RENDER_NEG = 'cartoon, anime, flat illustration, vector, sketch, ink outlines, comic, painting, text, letters, watermark, logo, lowres, blurry, deformed hands, extra fingers, cluttered';
const RENDER_P = s => `Hyper-detailed photorealistic 3D render, cinematic still: ${s}. Warm saturated colours, soft directional light, rich real textures, shallow depth of field, one clear subject in the lower two thirds, calm uncluttered space in the top third. Full bleed. ${NO_TEXT}`;
const MACRO_P = s => `Hyper-detailed 3D medical illustration, microscopic close-up inside the human body: ${s}. Glossy organic textures, vivid orange and red tissue against deep blue, soft volumetric light, shallow depth of field, calm space in the top third. Full bleed. ${NO_TEXT}`;
const WIDE_OF = { ink: 'ink-wide', render: 'render-wide', macro: 'macro-wide' };
// a 16:9 reel draws its pictures wide: ink → ink-wide, render → render-wide, macro → macro-wide
export const wideOf = (st, reel) => ((+reel?.format?.width || 1080) > (+reel?.format?.height || 1920) && WIDE_OF[st]) || st;
export const STYLES = {
  archival: { bg: 'light', cut: 'flood', d: 'black-and-white 1950s documentary photo, plain grey backdrop (collage cut-outs)',
    p: s => `Authentic 1950s black-and-white documentary photograph of ${s}. Plain light grey studio backdrop, even soft studio light, silver gelatin print, strong film grain, slightly faded contrast. One subject, centred, the whole subject inside the frame with space around it. ${NO_TEXT}` },
  engraving: { bg: 'light', d: 'vintage medical engraving, cross-hatching (paper scenes)',
    p: s => `Vintage scientific engraving illustration of ${s}. Detailed cross-hatching and fine ink line work, muted natural colours with deep red accents, in the style of 19th-century scientific engraving. One isolated subject, centred, on a plain flat off-white paper background with a generous empty margin. ${NO_TEXT}` },
  'engraving-dark': { bg: 'dark', d: 'same engraving look on black (dark scenes)',
    p: s => `Vintage scientific engraving illustration of ${s}. Detailed cross-hatching and fine line work in warm cream and deep red tones. One isolated subject, centred, on a pure solid black background with a generous empty margin. ${NO_TEXT}` },
  diagram: { bg: 'light', d: 'anatomical cutaway, ink + watercolour (paper)',
    p: s => `Hand-drawn anatomical cutaway diagram of ${s}, vintage textbook illustration, confident ink outlines with soft watercolour shading in flesh pinks and deep reds. Isolated and centred on a plain off-white paper background with a generous empty margin. ${NO_TEXT}` },
  xray: { bg: 'dark', d: 'glowing blue x-ray (dark scenes)',
    p: s => `Glowing translucent blue x-ray radiograph of ${s}, fine medical detail, soft cyan glow. Isolated and centred on a pure solid black background with a generous empty margin. ${NO_TEXT}` },
  photo: { bg: 'light', d: 'photoreal studio cutout (paper)',
    p: s => `Photorealistic studio photograph of ${s}. Isolated and centred on a plain pure white background, soft even lighting, sharp focus, generous empty margin. ${NO_TEXT}` },
  'photo-dark': { bg: 'dark', d: 'photoreal with rim light on black (dark scenes)',
    p: s => `Photorealistic photograph of ${s}, dramatic rim light, isolated and centred on a pure solid black background, generous empty margin. ${NO_TEXT}` },
  'editorial-photo': { bg: 'full', d: 'photorealistic editorial photo with calm space for text (covers, photo scenes)',
    p: s => `Photorealistic editorial photograph: ${s}. Natural, believable lighting, realistic detail, subtle film grain. The main subject in the upper two thirds; darker, calm, uncluttered space in the lower third for text. Absolutely no text, letters, numbers, captions, logos, signatures or watermark. No border or frame.` },
  // ink story scenes ("ink": [...] in reel.json): a hand-drawn comic / animated-film frame, filmed later by the 3D camera.
  // SDXL reads ~77 tokens, so the subject comes first and the look is short; 'neg' is added to SDXL's negative prompt.
  ink: { bg: 'full', aspect: '9:16', prefer: ['sdxl', 'cloudflare', 'gemini'], d: 'hand-drawn ink comic frame, tall (ink story scenes)', neg: 'anime, manga screentone, 3d render, cgi, photograph, photorealistic, glossy, plastic skin, speech bubble, panel borders, comic page',
    p: s => `Graphic novel ink illustration, adult animated film still: ${s}. Bold uneven black ink outlines, scratchy hatching, flat cel colours, painted cinematic background, warm orange light, deep blue shadows. Full bleed. ${NO_TEXT}` },
  'ink-wide': { bg: 'full', aspect: '16:9', prefer: ['sdxl', 'cloudflare', 'gemini'], d: 'the ink comic frame, wide (16:9 videos)', neg: 'anime, manga screentone, 3d render, cgi, photograph, photorealistic, glossy, plastic skin, speech bubble, panel borders, comic page',
    p: s => `Graphic novel ink illustration, adult animated film still: ${s}. Bold uneven black ink outlines, scratchy hatching, flat cel colours, painted cinematic background, warm orange light, deep blue shadows. Full bleed. ${NO_TEXT}` },
  // 3D explainer look ("look": "render"): glossy photoreal 3D renders of everyday places and things, and medical close-ups
  // inside the body. The top third stays calm for the glowing headline; the 3D camera films them like ink shots.
  render: { bg: 'full', aspect: '9:16', prefer: ['cloudflare', 'sdxl', 'gemini'], d: 'photoreal 3D render of an everyday scene, tall (3D explainer look)', neg: RENDER_NEG, p: RENDER_P },
  'render-wide': { bg: 'full', aspect: '16:9', prefer: ['cloudflare', 'sdxl', 'gemini'], d: 'the 3D render, wide (16:9 videos)', neg: RENDER_NEG, p: RENDER_P },
  macro: { bg: 'full', aspect: '9:16', prefer: ['cloudflare', 'sdxl', 'gemini'], d: '3D medical close-up inside the body: cells, DNA, vessels, germs (3D explainer look)', neg: RENDER_NEG, p: MACRO_P },
  'macro-wide': { bg: 'full', aspect: '16:9', prefer: ['cloudflare', 'sdxl', 'gemini'], d: 'the 3D medical close-up, wide (16:9 videos)', neg: RENDER_NEG, p: MACRO_P },
  // world actors: flat side-view cut-outs (animals, people, machines) that move across a code-drawn world
  flat: { bg: 'light', cut: 'flood', single: true, noShadow: true, prefer: ['sdxl', 'cloudflare', 'gemini'], d: 'flat vector side-view cut-out (world actors)',
    neg: 'grey background, gradient background, coloured background, scenery, landscape, ground, floor, floor shadow, cast shadow, drop shadow, shadow under it, water, multiple, duplicate, group, two, three, photograph, photorealistic, 3d render, sketch, hatching, text',
    p: s => `${s}, flat vector clipart, side view profile, simple clean shapes, smooth soft shading, muted natural colours. One isolated subject, centred, on a solid pure white background with an empty white margin. ${NO_TEXT}` },
  cinematic: { bg: 'full', aspect: '9:16', d: 'full-bleed moody photo (photo-theme backgrounds)',
    p: s => `Cinematic moody photograph: ${s}. Shallow depth of field, warm practical lamp light, subtle film grain, vertical 9:16 composition with empty space in the top third for a headline. ${NO_TEXT}` },
};

// Scenes that fill the frame (a cloud deck, the deep ocean, a skyline) can't be cut out: keying them failed QA and re-rolled.
// "cutout": false forces a full-frame image in any style; "cutout": true keeps the cut-out even when the prompt reads like a scene.
const SCENE_RE = /\b(landscape|seascape|cityscape|skyline|panorama|panoramic|scenery|vista|horizon|cloud ?(deck|layer|tops|bank)|sea of clouds|deep (ocean|sea)|ocean floor|seabed|sea ?floor|underwater (scene|view)|night sky|starfield|star field|aerial (view|shot|photo)|wide (shot|view|angle view)|full[- ]frame|full[- ]bleed|edge to edge|surface of (venus|mars|the moon|a planet|jupiter|titan|io|europa)|inside (a|an|the) (cave|room|cathedral|forest|jungle|tunnel))\b/i;
const bgOf = (spec, st) => st.bg !== 'full' && isScene(spec) ? 'full' : st.bg;
// the scene word has to lead the prompt ("the deep ocean, …"); "a bird flying across the night sky" stays a cut-out
export const isScene = spec => { if (spec.cutout === false) return true; if (spec.cutout === true || spec._bg) return false;
  const t = String(spec.image_prompt || ''), m = t.match(SCENE_RE); return !!m && t.slice(0, m.index).trim().split(/\s+/).filter(Boolean).length < 4; };
// a cut-out style's prompt asks for an isolated subject on a plain background: turn that into a frame-filling scene
const FILL = 'The scene fills the whole frame edge to edge, no plain background, no empty margin.';
const asScene = p => p.replace(/Plain light grey studio backdrop, even soft studio light, /i, 'Natural light, ')
  .replace(/One (isolated )?subject, centred,[^.]*\./i, FILL)
  .replace(/(,\s*|\.\s*)[Ii]solated and centred on a [^.]*\./, '. ' + FILL + ' ')
  .replace(/,? ?generous empty margin/i, '').replace(/ No border, no frame, no plate lines, no box around the subject\./, ' No border, no frame.')
  .replace(/\s+/g, ' ').replace(/\s+\./g, '.').trim();
const slug = s => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
function styleFor(spec, theme, cfg) {
  if (spec.image_style) return spec.image_style;
  if (spec._bg) return 'cinematic';
  const base = cfg.style && cfg.style !== 'auto' ? cfg.style : 'engraving';
  if (theme === 'dark') return STYLES[base + '-dark'] ? base + '-dark' : (STYLES[base].bg === 'dark' ? base : 'engraving-dark');
  return STYLES[base].bg === 'dark' && STYLES[base.replace(/-dark$/, '')] ? base.replace(/-dark$/, '') : base;
}
function fileHash(p) { return crypto.createHash('sha1').update(fs.readFileSync(p)).digest('hex').slice(0, 10); }

// Deterministic identity of an image request (provider-independent, so renders find it later).
export function genKey(spec, theme, cfg, proj) {
  const style = styleFor(spec, theme, cfg);
  if (!STYLES[style]) throw new Error(`unknown image_style "${style}" (see: node imagegen.mjs --styles)`);
  const ref = spec.image_ref ? path.resolve(proj, spec.image_ref) : null;
  const key = [spec.image_prompt, style, spec.image_seed ?? 0, ref && fs.existsSync(ref) ? fileHash(ref) : null];
  if (STYLES[style].bg !== 'full' && isScene(spec)) key.push('scene');    // a new picture when it switches to full-frame (older cut-outs keep their names)
  const h = crypto.createHash('sha1').update(JSON.stringify(key)).digest('hex').slice(0, 10);
  return { style, ref, hash: h, base: path.join(proj, 'art', 'gen', `${slug(spec.image_prompt)}-${h}`) };
}
export function findGenerated(base) {
  for (const ext of ['.png', '.jpg', '.webp']) if (fs.existsSync(base + ext)) return base + ext;
  return null;
}

// Walk a reel: every object with image_prompt (and scene bg_prompt) → {spec, theme, setImage(rel)}
// "image_key" shares ONE generated picture across scenes (paper and dark alike): the first object with that
// key and an image_prompt defines it; later objects can carry just the key.
export function collect(reel) {
  const out = [], canon = {};
  for (const s of reel.scenes) {
    const theme = s.theme || 'paper';
    if (s.bg_prompt) out.push({ spec: { image_prompt: s.bg_prompt, image_style: s.bg_style || 'cinematic', image_seed: s.bg_seed, _bg: true }, theme, useTheme: theme, target: s, key: 'bg_image', scene: s.id });
    const visit = o => {
      if (Array.isArray(o)) return o.forEach(visit);
      if (!o || typeof o !== 'object') return;
      if (o.image_prompt || o.image_key) {
        let spec = o, th = theme;
        if (o.image_key) {
          if (!canon[o.image_key] && o.image_prompt) canon[o.image_key] = { spec: o, theme };
          if (canon[o.image_key]) ({ spec, theme: th } = canon[o.image_key]);
        }
        if (spec.image_prompt) out.push({ spec, theme: th, useTheme: theme, target: o, key: 'image', scene: s.id });
      }
      for (const k of Object.keys(o)) if (k !== 'svg') visit(o[k]);
    };
    // suspect cards in a world scene sit among the actors: same picture style (a reel's older pictures are still found)
    const wld = s.world !== undefined ? s.world : reel.world;
    if ((wld && wld !== 'none') || (Array.isArray(s.actors) && s.actors.length))
      for (const ov of [s.overlays, ...(Array.isArray(s.beats) ? s.beats.map(b => b && b.overlays) : [])]) for (const o of [].concat(ov || []))
        if (o && o.type === 'suspects') for (const it of [].concat(o.items || [])) if (it && typeof it === 'object' && it.image_prompt && !it.image_style) { it.image_style = s.actor_style || reel.actor_style || 'flat'; it._style_auto = true; }
    visit(s.visual); visit(s.overlays); visit(s.beats);
    if (Array.isArray(s.actors)) {       // world actors: flat cut-outs unless a style is given
      for (const a of s.actors) if (a && typeof a === 'object' && a.image_prompt && !a.image_style) a.image_style = s.actor_style || reel.actor_style || 'flat';
      visit(s.actors);
    }
    if (Array.isArray(s.ink)) {          // ink story shots: their pictures default to the ink style; no hand-drawn fallback
      const n = out.length;
      for (const sh of s.ink) if (sh && typeof sh === 'object' && sh.image_prompt) sh.image_style = wideOf(sh.image_style || s.ink_style || reel.ink_style || (reel.look === 'render' ? 'render' : 'ink'), reel);
      visit(s.ink);
      for (let i = n; i < out.length; i++) out[i].ink = true;
    }
  }
  return out;
}

// Hand-drawn library fallback chosen by keyword when an AI object has no svg_file of its own.
const LIB_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'assets', 'art');
const LIB_WORDS = [['heart', /\bheart|cardi/], ['brain', /\bbrain|cerebr|neuro(?!n)/], ['neuron', /\bneuron|nerve cell|axon|synap/],
  ['eye', /\beye|retina|pupil|iris/], ['skull', /\bskull|skeleton|bone|death/], ['dna', /\bdna|gene|helix|chromosom/],
  ['virus', /\bvirus|viral|germ|bacteri|pathogen|infect|microb/], ['syringe', /\bsyringe|needle|inject|vaccin/],
  ['glass', /\bglass|water|drink|thirst/], ['magnifier', /\bmagnif|lens|investigat|clue/],
  ['cat-puffed', /\b(scared|angry|puffed|hiss\w*|frightened|startled)\b.{0,24}\bcats?\b|\bcats?\b.{0,24}\b(scared|puffed|hiss\w*|arch\w*|fur on end)/],
  ['cat', /\bcats?\b|kitten|feline/], ['mouse', /\bmouse|\bmice\b|\brats?\b|rodent/],
  ['arm-goosebumps', /goose ?bump|goose ?flesh|shiver|hairs? (stand|rais)/], ['arm', /\barm\b|hand|wrist|skin|reach/]];
export function libraryFallback(prompt) {
  const t = String(prompt || '').toLowerCase();
  for (const [name, re] of LIB_WORDS) if (re.test(t) && fs.existsSync(path.join(LIB_DIR, name + '.svg'))) return '@lib/' + name + '.svg';
  return null;
}

// ---------- characters: same person across scenes ----------
// reel.characters = { "sleeper": { "look": "young woman, wavy brown hair, cream long-sleeved pyjamas", "ref": "auto" | "none" | "art/x.png" } }
// An object with "character": "sleeper" gets the look added to its prompt; with ref "auto" (default) the FIRST
// generated image of that character becomes the reference image for every later one (FLUX.2 on Cloudflare, or Gemini).
export function makeCharacterResolver(characters, proj, cfg) {
  const anchors = {};
  return (it) => {
    const name = it.spec.character, c = name && characters ? characters[name] : null;
    if (!c) return it.spec;
    const s = { ...it.spec, image_prompt: it.spec.image_prompt + (c.look ? `. The person: ${c.look}` : '') };
    if (!s.image_ref && c.ref && c.ref !== 'auto' && c.ref !== 'none') s.image_ref = c.ref;
    else if (!s.image_ref && c.ref !== 'none') {
      const a = anchors[name];
      if (!a) anchors[name] = { spec: s, theme: it.theme };
      else if (a.spec !== s) {
        const ak = genKey(a.spec, a.theme, cfg, proj);
        const src = ['.orig.jpg', '.orig.png', '.orig.webp'].map(e => ak.base + e).find(f => fs.existsSync(f)) || findGenerated(ak.base);
        if (src && !(it.spec.image_key && it.spec.image_key === a.spec.image_key)) s.image_ref = path.relative(proj, src).replace(/\\/g, '/');
      }
    }
    return s;
  };
}

// Used by render.mjs: point objects at their generated files; returns the list still missing.
// Fallback chain, always: generated image → the object's svg_file → a matching library drawing → nothing (warned).
export function resolveGenerated(scenes, proj, cfg = {}, characters = null, format = null, reelOpts = {}) {
  const missing = [], who = makeCharacterResolver(characters, proj, cfg);
  // reelOpts: the reel's look, ink_style, actor_style and world, so pictures get the same style here as when imagegen drew them
  for (const it of collect({ scenes, format, ...reelOpts })) {
    it.spec = who(it);
    let k = genKey(it.spec, it.theme, cfg, proj), f = findGenerated(k.base);
    if (!f && it.target._style_auto) {               // drawn before suspect cards took the actors' style
      const k0 = genKey({ ...it.spec, image_style: undefined }, it.theme, cfg, proj), f0 = findGenerated(k0.base); if (f0) { k = k0; f = f0; } }
    const o = it.target;
    if (it.ink) { if (f) o.image = path.relative(proj, f).replace(/\\/g, '/'); else missing.push(`${it.scene}: ${it.spec.image_prompt} → ink shot (left out until it is generated)`); continue; }
    if (it.key !== 'bg_image' && !o.svg_file && !o.svg) { const lib = libraryFallback(it.spec.image_prompt); if (lib) o.svg_file = lib; }
    if (!f) { missing.push(`${it.scene}: ${it.spec.image_prompt} → ${it.key === 'bg_image' ? 'dark background' : (o.svg_file ? 'hand-drawn ' + o.svg_file : 'NO FALLBACK (add svg_file)')}`); continue; }
    const rel = path.relative(proj, f).replace(/\\/g, '/');
    if (it.key === 'bg_image') { it.target.bg_image = rel; it.target.bg_ai = true; continue; }
    const bg = bgOf(it.spec, STYLES[k.style]);
    o.image = rel; o.ai = true;                                               // generated: gets the "ai_label" mark when that is on
    if (o.svg_file) o.fallback_svg_file = o.svg_file;                         // swapped in if the image fails to load
    delete o.svg_file; delete o.svg;
    const onDark = it.useTheme === 'dark';
    if (o.blend == null) o.blend = bg === 'dark' && onDark ? 'screen' : bg !== 'dark' && !onDark ? 'multiply' : 'normal';
    if (bg !== 'full' && (bg === 'dark') !== onDark) o.adapt = onDark ? 'dark' : 'paper';   // shared image on the "other" theme
    if (o.feather == null) o.feather = cfg.feather === true;                  // optional extra: soft oval edge
    if (o.enter === 'sketch') o.enter = 'blur';                                // sketch needs SVG strokes; "develop" instead
  }
  return missing;
}

// ---------- providers ----------
// Cloudflare's free tier is 10,000 neurons a day. When it runs out (HTTP 429) say so plainly, remember it until the
// quota resets at 00:00 UTC, and let later images go straight to the next provider instead of failing one by one.
function cfQuotaUntil() { const st = providerStatus().cloudflare; return st && st.quota_until && Date.parse(st.quota_until) > Date.now() ? st.quota_until : null; }
async function cfError(r, model) {
  const t = await r.text();
  if (r.status === 429 || /neurons|daily free allocation/i.test(t)) {
    const d = new Date(); d.setUTCHours(24, 0, 0, 0);
    noteStatus('cloudflare', { quota_until: d.toISOString() });
    const e = new Error(`Cloudflare: the daily free quota (10,000 neurons) is used up; it resets at 00:00 UTC (${d.toISOString().slice(11, 16)} UTC). Skipping Cloudflare until then.`); e.quota = true; return e;
  }
  return new Error(`Cloudflare${model ? ' ' + model : ''} ${r.status}: ${t.slice(0, 300)}`);
}
// FLUX.2 [klein]/[dev] on Workers AI: multipart form, up to 4 reference images (each under 512x512).
// FLUX on Cloudflare sometimes flags harmless prompts as NSFW (code 8007), the same way every time: "one ripe yellow
// banana" is refused twice while "a small bunch of ripe yellow bananas, fruit" works. The last retry rewords it.
const SAFER = [[/\b(?:one|a|an|single) ((?:\w+ ){0,3})(banana|cucumber|eggplant|aubergine|zucchini|courgette|carrot|sausage|hot dog|peach)\b(?!s)/i, (m, adj, w) => `a small bunch of ${adj}${w === 'peach' ? 'peaches' : w + 's'}`],
  [/\b(banana|peach)(es|s)?\b/i, m => `${m}, fruit`], [/\b(cucumber|eggplant|aubergine|zucchini|courgette|carrot)s?\b/i, m => `${m}, vegetable`],
  [/\bnaked\b/gi, 'hairless'], [/\bnude\b/gi, 'plain'], [/\b(bare|shirtless)\b/gi, 'clothed'], [/\bbreast(s)?\b/gi, 'chest'], [/\b(sexy|seductive)\b/gi, '']];
export function saferPrompt(p) { let o = p; for (const [re, to] of SAFER) o = o.replace(re, to); return o === p ? 'a family-friendly illustration of ' + p : o; }
async function cloudflareFlux2(prompt, cfg, refPath, aspect) {
  const acct = readEnv('CLOUDFLARE_ACCOUNT_ID'), tok = readEnv('CLOUDFLARE_API_TOKEN');
  const model = /flux-2/.test(cfg.cloudflare_model || '') ? cfg.cloudflare_model : (cfg.cloudflare_ref_model || '@cf/black-forest-labs/flux-2-klein-4b');
  const form = new FormData();
  const lead = refPath ? 'Keep the exact same person as in image 0: same face, same hair, same clothing and body. ' : '';
  form.append('prompt', lead + prompt);
  const [fw, fh] = aspect === '9:16' ? [768, 1344] : aspect === '16:9' ? [1344, 768] : [1024, 1024];
  form.append('width', String(fw)); form.append('height', String(fh));
  if (refPath) {
    const tmp = path.join(os.tmpdir(), `cf-ref-${process.pid}-${Date.now()}.png`);
    const r0 = spawnSync('ffmpeg', ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-i', refPath, '-vf', 'scale=500:500:force_original_aspect_ratio=decrease', '-frames:v', '1', tmp]);
    if (r0.status !== 0) throw new Error('could not prepare the reference image');
    form.append('input_image_0', new Blob([fs.readFileSync(tmp)], { type: 'image/png' }), 'ref.png'); fs.rmSync(tmp, { force: true });
  }
  let r;
  for (let k = 0; k < 3; k++) {
    r = await netFetch(`https://api.cloudflare.com/client/v4/accounts/${acct}/ai/run/${model}`, { method: 'POST', headers: { Authorization: `Bearer ${tok}` }, body: form });
    if (r.ok || !/NSFW|flagged|8007/i.test(await r.clone().text())) break;
    if (k === 1) { form.set('prompt', lead + saferPrompt(prompt)); console.warn('  ! Cloudflare flagged the prompt as unsafe twice: trying once more, reworded'); }
  }
  const ct = r.headers.get('content-type') || '';
  if (!r.ok) throw await cfError(r, model);
  if (ct.startsWith('image/')) return { buf: Buffer.from(await r.arrayBuffer()), ext: ct.includes('png') ? '.png' : '.jpg' };
  const j = await r.json(); const img = j.result?.image || j.result?.images?.[0];
  if (!img) throw new Error('Cloudflare: ' + JSON.stringify(j.errors || j).slice(0, 300));
  return { buf: Buffer.from(img, 'base64'), ext: '.png' };
}
// a dropped connection is not a refusal: a picture that has to follow a character reference tries Cloudflare twice more
// (only Cloudflare and Gemini follow a reference; falling through to SDXL gives a different face)
async function cfSteady(fn, hasRef) {
  for (let k = 0; ; k++) {
    try { return await fn(); }
    catch (e) {
      if (!hasRef || k >= 2 || !/fetch failed|ECONNRESET|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|socket|timed? ?out|aborted/i.test(String(e.message || e) + String(e.cause?.code || ''))) throw e;
      console.warn(`  ! Cloudflare connection dropped (${e.cause?.code || e.message}); trying again in ${5 * (k + 1)} s so the face stays the same`);
      await new Promise(r => setTimeout(r, 5000 * (k + 1)));
    }
  }
}
async function cloudflare(prompt, cfg, seed, refPath, aspect) {
  const acct = readEnv('CLOUDFLARE_ACCOUNT_ID'), tok = readEnv('CLOUDFLARE_API_TOKEN');
  if (!acct || !tok) throw new Error('Cloudflare account ID / API token not set');
  // FLUX.2 takes a size; schnell only makes squares, so a style that needs a tall or wide frame (ink) goes to FLUX.2
  if (refPath || aspect || /flux-2/.test(cfg.cloudflare_model || '')) return cloudflareFlux2(prompt, cfg, refPath, aspect);
  const model = cfg.cloudflare_model || '@cf/black-forest-labs/flux-1-schnell';
  // seed isn't accepted by every model; a new image_seed still re-rolls because it changes the cache key
  const call = body => netFetch(`https://api.cloudflare.com/client/v4/accounts/${acct}/ai/run/${model}`, {
    method: 'POST', headers: { Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  let r = await call({ prompt, steps: Math.min(8, cfg.cloudflare_steps || 6) });
  for (let k = 0; k < 2 && r.status === 400; k++) {                      // false "NSFW" flags: retry, then reword; else drop options
    const t = await r.clone().text();
    const flagged = /NSFW|flagged|8007/i.test(t);
    if (flagged && k === 1) console.warn('  ! Cloudflare flagged the prompt as unsafe twice: trying once more, reworded');
    r = flagged ? await call({ prompt: k === 1 ? saferPrompt(prompt) : prompt, steps: Math.min(8, cfg.cloudflare_steps || 6) }) : await call({ prompt });
  }
  const ct = r.headers.get('content-type') || '';
  if (!r.ok) throw await cfError(r);
  if (ct.startsWith('image/')) return { buf: Buffer.from(await r.arrayBuffer()), ext: ct.includes('png') ? '.png' : '.jpg' };
  const j = await r.json();
  if (!j.success || !j.result?.image) throw new Error('Cloudflare: ' + JSON.stringify(j.errors || j).slice(0, 300));
  return { buf: Buffer.from(j.result.image, 'base64'), ext: '.jpg' };
}
async function gemini(prompt, cfg, aspect, refPath) {
  const key = readEnv('GEMINI_API_KEY');
  if (!key) throw new Error('Gemini API key not set');
  const model = cfg.gemini_model || 'gemini-2.5-flash-image';
  const parts = [];
  if (refPath) {
    const ext = path.extname(refPath).toLowerCase();
    parts.push({ inlineData: { mimeType: ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg', data: fs.readFileSync(refPath).toString('base64') } });
    prompt = `Using the attached image as the reference for the subject's exact look and drawing style: ${prompt}`;
  }
  parts.push({ text: prompt });
  const call = gen => netFetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: 'POST', headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ contents: [{ role: 'user', parts }], generationConfig: gen }) });
  let r = await call({ responseModalities: ['IMAGE'], imageConfig: { aspectRatio: aspect || '1:1' } });
  if (r.status === 400) r = await call({ responseModalities: ['TEXT', 'IMAGE'] });     // older models: no imageConfig
  if (!r.ok) {
    const t = await r.text();
    if (r.status === 429 && /FreeTier/.test(t)) { noteStatus('gemini', { no_free_quota: true, model }); throw new Error(`Gemini: this key has no free quota for ${model}. Google's image models need billing turned on (aistudio.google.com → Billing). Cloudflare Workers AI is the free option.`); }
    throw new Error(`Gemini ${r.status}: ${t.slice(0, 300)}`);
  }
  const j = await r.json();
  const p = (j.candidates?.[0]?.content?.parts || []).find(x => x.inlineData || x.inline_data);
  if (!p) throw new Error('Gemini returned no image: ' + JSON.stringify(j.promptFeedback || j.candidates?.[0]?.finishReason || j).slice(0, 300));
  noteStatus('gemini', null);
  const d = p.inlineData || p.inline_data, mt = d.mimeType || d.mime_type || 'image/png';
  return { buf: Buffer.from(d.data, 'base64'), ext: mt.includes('jpeg') ? '.jpg' : mt.includes('webp') ? '.webp' : '.png' };
}

// ---------- local SDXL on the NVIDIA GPU (sdxl.py) ----------
// No key, no daily limit, nothing leaves the computer. GPU only: if PyTorch can't see CUDA the worker refuses and
// the next provider is used; it never falls back to the CPU. One worker per run loads the model once (~10 s) and
// makes each 1024 px image in ~25 s on an 8 GB card. SDXL reads only the first ~77 tokens of a prompt, so "no
// text / no border" goes into the negative prompt instead of the end of the prompt.
const HOME = os.homedir();
export function sdxlPaths(cfg = {}) {
  const model = cfg.sdxl_model || readEnv('SDXL_MODEL') || path.join(HOME, 'models', 'sdxl', 'base-1.0');
  const venv = path.join(HOME, 'tools', 'gpu', '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
  const python = cfg.sdxl_python || readEnv('CLIFF_GPU_PYTHON') || (fs.existsSync(venv) ? venv : (process.platform === 'win32' ? 'python' : 'python3'));
  return { model, python, ok: fs.existsSync(path.join(model, 'model_index.json')) && (!path.isAbsolute(python) || fs.existsSync(python)) };
}
export const SDXL_NEGATIVE = 'text, letters, numbers, words, writing, handwriting, signature, watermark, logo, label, caption, border, frame, ornate border, decorative frame, corner ornaments, vignette, book page, plate, grid, graph paper, ruled lines, multiple views, collage, blurry, lowres, jpeg artifacts, deformed, extra fingers, extra limbs';
export function sdxlPrompt(spec, style) {
  const keep = fullPrompt(spec, style).split(/(?<=\.)\s+/).filter(s => !/^(Absolutely no|No border|No text|No border, no frame)/i.test(s.trim()));
  return keep.join(' ').replace(/\s+/g, ' ').trim();
}
let SDXL = null;
function sdxlWorker(cfg) {
  if (!sdxlWorker._claimed) { sdxlWorker._claimed = gpuClaim('sdxl', 'SDXL images');
    const r = gpuOthers('render'); if (r.length) console.warn(`  ! a video render is using the GPU right now (${r.map(x => x.what || 'pid ' + x.pid).join(', ')}): SDXL images will take minutes each instead of seconds, and the render slows down too. Make the images first, then render.`); }
  if (SDXL) return SDXL;
  const { model, python } = sdxlPaths(cfg);
  const child = spawn(python, ['-u', path.join(path.dirname(fileURLToPath(import.meta.url)), 'sdxl.py'), '--model', model],
    { stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, SDXL_MEMORY: cfg.sdxl_memory || process.env.SDXL_MEMORY || 'auto' } });
  const waiting = [];
  let buf = '', errTail = '';
  const idle = () => { child.unref(); child.stdin.unref?.(); child.stdout.unref?.(); child.stderr.unref?.(); };   // never keeps a finished run alive
  const busy = () => { child.ref(); child.stdin.ref?.(); child.stdout.ref?.(); child.stderr.ref?.(); };
  child.stdout.on('data', d => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const line = buf.slice(0, i); buf = buf.slice(i + 1); let m; try { m = JSON.parse(line); } catch { continue; } const w = waiting.shift(); if (w) w(m); if (!waiting.length) idle(); } });
  child.stderr.on('data', d => { errTail = (errTail + d).slice(-600); });
  const fail = msg => { while (waiting.length) waiting.shift()({ ok: false, ready: false, error: msg }); SDXL = null; };
  child.on('error', e => fail(`could not start ${python}: ${e.message}`));
  child.on('exit', code => fail(`the SDXL worker stopped (exit ${code}): ${errTail.trim().split('\n').pop() || ''}`));
  const ask = obj => new Promise(res => { busy(); waiting.push(res); if (obj) child.stdin.write(JSON.stringify(obj) + '\n'); });
  const ready = ask(null);                      // first line: {"ready": ...}
  SDXL = { child, ready, ask };
  return SDXL;
}
export function closeSdxl() { if (SDXL) { try { SDXL.child.stdin.end(JSON.stringify({ quit: true }) + '\n'); } catch { /* gone */ } SDXL = null; } }
async function sdxl(prompt, cfg, seed, aspect, negative) {
  if (!sdxlPaths(cfg).ok) throw new Error('SDXL model or GPU Python not found (settings images.sdxl_model / sdxl_python)');
  const w = sdxlWorker(cfg), r = await w.ready;
  if (!r.ready) { SDXL = null; noteStatus('sdxl', { error: r.error }); throw new Error('SDXL (GPU only, not run on the CPU): ' + r.error); }
  if (!w.announced) { w.announced = true; console.log(`  sdxl: ${r.gpu} · ${r.memory === 'offload' ? 'GPU compute, idle weights in system memory' : 'all on the GPU'} · loaded in ${r.load_seconds}s`); }
  const [W, H] = aspect === '9:16' ? [768, 1344] : aspect === '16:9' ? [1344, 768] : [1024, 1024];
  const out = path.join(os.tmpdir(), `cliff-sdxl-${process.pid}-${seed}-${Date.now()}.png`);
  const res = await w.ask({ prompt, negative, seed, width: W, height: H, steps: cfg.sdxl_steps || 25, guidance: cfg.sdxl_guidance || 6.5, out });
  if (!res.ok) throw new Error('SDXL: ' + res.error);
  noteStatus('sdxl', null);
  const buf = fs.readFileSync(out); fs.rmSync(out, { force: true });
  return { buf, ext: '.png' };
}
// Light-background images: sample the corner colour and key it out → transparent PNG (no halo on paper).
import { spawnSync, spawn } from 'node:child_process';
export function knockOutBackground(src, dst, similarity = 0.14) {
  const px = spawnSync('ffmpeg', ['-nostdin', '-hide_banner', '-loglevel', 'error', '-i', src, '-vf', 'crop=24:24:4:4,scale=1:1:flags=area', '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 1 << 20 });
  if (px.status !== 0 || !px.stdout || px.stdout.length < 3) return false;
  const hex = [...px.stdout.subarray(0, 3)].map(b => b.toString(16).padStart(2, '0')).join('');
  const r = spawnSync('ffmpeg', ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-i', src, '-vf', `format=rgba,colorkey=0x${hex}:${similarity}:0.12`, '-frames:v', '1', dst], { encoding: 'utf8' });
  return r.status === 0;
}
// Photo-safe background removal: only background CONNECTED TO THE IMAGE EDGE is removed (flood fill from the
// border), so a white shirt or a pale face inside the subject stays opaque. A 6 px edge margin is always removed,
// which also clears the thin frame lines generators sometimes leave at the edges.
export function floodKnockout(src, dst) {
  const [W, H] = spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', src], { encoding: 'utf8' }).stdout.trim().split(',').map(Number);
  if (!W || !H) return false;
  const raw = spawnSync('ffmpeg', ['-nostdin', '-hide_banner', '-loglevel', 'error', '-i', src, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: W * H * 3 + 1024 });
  if (raw.status !== 0 || !raw.stdout || raw.stdout.length < W * H * 3) return false;
  const P = raw.stdout, N = W * H, M = 6;
  // background colour = median of an 8 px border band (sampled)
  const sam = [[], [], []];
  for (let y = 0; y < H; y += 3) for (let x = 0; x < W; x += 3) {
    if (x > 8 && x < W - 9 && y > 8 && y < H - 9) continue;
    const i = (y * W + x) * 3; sam[0].push(P[i]); sam[1].push(P[i + 1]); sam[2].push(P[i + 2]);
  }
  const med = sam.map(a => a.sort((p, q) => p - q)[a.length >> 1]);
  const dist = i => Math.hypot(P[i * 3] - med[0], P[i * 3 + 1] - med[1], P[i * 3 + 2] - med[2]);
  const bd = []; for (let k = 0; k < sam[0].length; k++) bd.push(Math.hypot(sam[0][k] - med[0], sam[1][k] - med[1], sam[2][k] - med[2]));
  bd.sort((p, q) => p - q);
  const thr = Math.max(16, bd[Math.floor(bd.length * 0.8)] * 1.6 + 8);
  const LOCAL = 9;
  const bg = new Uint8Array(N), q = new Int32Array(N); let qh = 0, qt = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (x < M || y < M || x >= W - M || y >= H - M) { const i = y * W + x; bg[i] = 1; q[qt++] = i; }
  }
  while (qh < qt) {
    const i = q[qh++], x = i % W, y = (i - x) / W;
    const nb = [x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1, y > 0 ? i - W : -1, y < H - 1 ? i + W : -1];
    // grow only across smooth areas (neighbour nearly identical) and only through background-like colour:
    // the subject's outline is a wall even where a white shirt meets a pale grey backdrop
    for (const j of nb) if (j >= 0 && !bg[j] && dist(j) < thr && Math.abs(P[j * 3] - P[i * 3]) + Math.abs(P[j * 3 + 1] - P[i * 3 + 1]) + Math.abs(P[j * 3 + 2] - P[i * 3 + 2]) < LOCAL) { bg[j] = 1; q[qt++] = j; }
  }
  // RGBA out, with a 1 px soft edge
  const out = Buffer.alloc(N * 4);
  for (let i = 0; i < N; i++) {
    out[i * 4] = P[i * 3]; out[i * 4 + 1] = P[i * 3 + 1]; out[i * 4 + 2] = P[i * 3 + 2];
    if (bg[i]) { out[i * 4 + 3] = 0; continue; }
    const x = i % W; let edge = 0;
    if (x > 0 && bg[i - 1]) edge++; if (x < W - 1 && bg[i + 1]) edge++; if (i >= W && bg[i - W]) edge++; if (i < N - W && bg[i + W]) edge++;
    out[i * 4 + 3] = edge ? 150 : 255;
  }
  const r = spawnSync('ffmpeg', ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${W}x${H}`, '-i', '-', '-frames:v', '1', dst], { input: out, maxBuffer: 1 << 20 });
  return r.status === 0 ? med : false;   // the backdrop colour (truthy) on success
}
// Crop empty (transparent) margins so the subject fills the slot it's given; keeps a small border.
export function autoTrim(file, marginPct = 0.04) {
  const [W, H] = spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', file], { encoding: 'utf8' }).stdout.trim().split(',').map(Number);
  if (!W || !H) return false;
  // exact bounding box of pixels with real opacity (thin legs, antennae and hairs count)
  const raw = spawnSync('ffmpeg', ['-nostdin', '-hide_banner', '-loglevel', 'error', '-i', file, '-vf', 'alphaextract,format=gray', '-f', 'rawvideo', '-'], { maxBuffer: W * H + 1024 });
  if (raw.status !== 0 || !raw.stdout || raw.stdout.length < W * H) return false;
  const A = raw.stdout; let x0 = W, y0 = H, x1 = -1, y1 = -1;
  for (let yy = 0; yy < H; yy++) { const row = yy * W; for (let xx = 0; xx < W; xx++) if (A[row + xx] > 60) { if (xx < x0) x0 = xx; if (xx > x1) x1 = xx; if (yy < y0) y0 = yy; y1 = yy; } }
  if (x1 < 0) return false;
  let x = x0, y = y0, w = x1 - x0 + 1, h = y1 - y0 + 1;
  if (w >= W * 0.97 && h >= H * 0.97) return false;
  const mx = Math.round(Math.max(w, h) * marginPct);
  x = Math.max(0, x - mx); y = Math.max(0, y - mx); w = Math.min(W - x, w + 2 * mx); h = Math.min(H - y, h + 2 * mx);
  const tmp = file.replace(/\.png$/, '.trim.png');
  const r = spawnSync('ffmpeg', ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-i', file, '-vf', `crop=${w}:${h}:${x}:${y}`, '-frames:v', '1', tmp], { encoding: 'utf8' });
  if (r.status !== 0) return false;
  fs.renameSync(tmp, file); return true;
}
// Remove small disconnected specks (stray caption letters, page numbers, signatures) from a cut-out PNG.
// Keeps every connected piece bigger than minFrac of the largest piece, so legs, tails and steam survive.
export function cleanSpecks(file, minFrac = 0.004) {
  const [W, H] = spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', file], { encoding: 'utf8' }).stdout.trim().split(',').map(Number);
  if (!W || !H) return 0;
  const raw = spawnSync('ffmpeg', ['-nostdin', '-hide_banner', '-loglevel', 'error', '-i', file, '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'], { maxBuffer: W * H * 4 + 1024 });
  if (raw.status !== 0 || raw.stdout.length < W * H * 4) return 0;
  const px = Buffer.from(raw.stdout), N = W * H, lab = new Int32Array(N), sizes = [0];
  const solid = i => px[i * 4 + 3] > 40;
  let n = 0;
  for (let i = 0; i < N; i++) {                     // label 8-connected components (iterative flood fill)
    if (lab[i] || !solid(i)) continue;
    n++; let size = 0; const st = [i]; lab[i] = n;
    while (st.length) {
      const p = st.pop(); size++; const x = p % W, y = (p / W) | 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue;
        const q = yy * W + xx; if (!lab[q] && solid(q)) { lab[q] = n; st.push(q); }
      }
    }
    sizes.push(size);
  }
  const keepMin = Math.max(30, Math.max(...sizes) * minFrac);
  let removed = 0;
  for (let i = 0; i < N; i++) { const l = lab[i]; if (l && sizes[l] < keepMin) { px[i * 4 + 3] = 0; removed++; } else if (!l && px[i * 4 + 3]) px[i * 4 + 3] = 0; }
  if (!removed) return 0;
  const tmp = file.replace(/\.png$/, '.clean.png');
  const w = spawnSync('ffmpeg', ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${W}x${H}`, '-i', '-', '-frames:v', '1', tmp], { input: px, maxBuffer: 1 << 24 });
  if (w.status !== 0) return 0;
  fs.renameSync(tmp, file); return removed;
}
// One subject only (world actors): generators often draw 2–3 copies side by side. Keep the biggest piece and
// anything inside its own box (a detached fin or antler); copies elsewhere in the picture are removed.
export function keepMain(file) {
  const [W, H] = spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', file], { encoding: 'utf8' }).stdout.trim().split(',').map(Number);
  if (!W || !H) return 0;
  const raw = spawnSync('ffmpeg', ['-nostdin', '-hide_banner', '-loglevel', 'error', '-i', file, '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'], { maxBuffer: W * H * 4 + 1024 });
  if (raw.status !== 0 || raw.stdout.length < W * H * 4) return 0;
  const px = Buffer.from(raw.stdout), N = W * H, lab = new Int32Array(N), info = [null];
  let n = 0;
  for (let i = 0; i < N; i++) {
    if (lab[i] || px[i * 4 + 3] <= 40) continue;
    n++; const st = [i]; lab[i] = n; const c = { size: 0, x0: W, y0: H, x1: 0, y1: 0, sx: 0, sy: 0 };
    while (st.length) {
      const p = st.pop(), x = p % W, y = (p / W) | 0; c.size++; c.sx += x; c.sy += y;
      if (x < c.x0) c.x0 = x; if (x > c.x1) c.x1 = x; if (y < c.y0) c.y0 = y; if (y > c.y1) c.y1 = y;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue;
        const q = yy * W + xx; if (!lab[q] && px[q * 4 + 3] > 40) { lab[q] = n; st.push(q); }
      }
    }
    info.push(c);
  }
  if (n < 2) return 0;
  let big = 1; for (let k = 2; k <= n; k++) if (info[k].size > info[big].size) big = k;
  const B = info[big], mx = (B.x1 - B.x0) * 0.06, my = (B.y1 - B.y0) * 0.06;
  const keep = info.map((c, k) => k && (k === big || ((c.sx / c.size) >= B.x0 - mx && (c.sx / c.size) <= B.x1 + mx && (c.sy / c.size) >= B.y0 - my && (c.sy / c.size) <= B.y1 + my)));
  let removed = 0;
  for (let i = 0; i < N; i++) { const l = lab[i]; if (l && !keep[l]) { px[i * 4 + 3] = 0; removed++; } }
  if (!removed) return 0;
  const tmp = file.replace(/\.png$/, '.main.png');
  const w = spawnSync('ffmpeg', ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${W}x${H}`, '-i', '-', '-frames:v', '1', tmp], { input: px, maxBuffer: 1 << 24 });
  if (w.status !== 0) return 0;
  fs.renameSync(tmp, file); return removed;
}
// orig → transparent, cleaned, trimmed PNG used by reels (light and dark styles alike; full-bleed backgrounds untouched)
// Judge a cut-out PNG before trimming: catches frames/boxes the AI drew, backgrounds that didn't key out,
// and missing subjects. Returns {ok, reason}.
export function assessCutout(file) {
  const [W, H] = spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', file], { encoding: 'utf8' }).stdout.trim().split(',').map(Number);
  const raw = spawnSync('ffmpeg', ['-nostdin', '-hide_banner', '-loglevel', 'error', '-i', file, '-vf', 'alphaextract,format=gray', '-f', 'rawvideo', '-'], { maxBuffer: W * H + 1024 });
  if (!W || raw.status !== 0) return { ok: true };
  const A = raw.stdout, on = (x, y) => A[y * W + x] > 60;
  let total = 0, border = 0, borderN = 0, x0 = W, y0 = H, x1 = -1, y1 = -1;
  const band = Math.round(Math.min(W, H) * 0.012);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const o = on(x, y), edge = x < band || y < band || x >= W - band || y >= H - band;
    if (edge) { borderN++; if (o) border++; }
    if (o) { total++; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; y1 = y; }
  }
  if (total / (W * H) < 0.015) return { ok: false, reason: 'subject missing or tiny' };
  if (border / borderN > 0.18) return { ok: false, reason: 'background not removed at the edges' };
  const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
  if (total / (bw * bh) > 0.93 && bw > W * 0.3 && bh > H * 0.3) return { ok: false, reason: 'solid box behind the subject' };
  // boxes and frames: a natural subject rarely fills straight across 3+ edges of its own bounding box
  const rowF = y => { let c = 0; for (let x = x0; x <= x1; x++) if (on(x, y)) c++; return c / bw; };
  const colF = x => { let c = 0; for (let y = y0; y <= y1; y++) if (on(x, y)) c++; return c / bh; };
  const edge = fs => Math.max(...fs) > 0.7 ? 1 : 0;
  const lines = edge([0, 1, 2, 3].map(i => rowF(y0 + i))) + edge([0, 1, 2, 3].map(i => rowF(y1 - i)))
    + edge([0, 1, 2, 3].map(i => colF(x0 + i))) + edge([0, 1, 2, 3].map(i => colF(x1 - i)));
  if (lines >= 3) return { ok: false, reason: 'box or frame around the subject' };
  return { ok: true };
}
// Floor shadows: generators often put a grey disc or cast shadow under a cut-out, which looks like a sticker in a
// world scene. Only a band at the very bottom is removed, and only when it looks like a shadow and not like the subject:
// neutral grey or a pale tint (a beige ground disc), no dark outline, at least half as wide as the subject, and small (under 25 % of its height and 20 % of
// its area). A grey subject without a shadow (a mouse) fails those tests and is left alone. Above the band, grey runs
// that stick out sideways past the subject's feet are trimmed too. With the backdrop colour (bgRGB), backdrop that was
// trapped between the legs by the shadow (the flood cut-out couldn't reach it) is removed as well.
export function stripFloorShadow(file, bgRGB = null) {
  const [W, H] = spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', file], { encoding: 'utf8' }).stdout.trim().split(',').map(Number);
  if (!W || !H) return 0;
  const raw = spawnSync('ffmpeg', ['-nostdin', '-hide_banner', '-loglevel', 'error', '-i', file, '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'], { maxBuffer: W * H * 4 + 1024 });
  if (raw.status !== 0 || raw.stdout.length < W * H * 4) return 0;
  const px = Buffer.from(raw.stdout), op = i => px[i * 4 + 3] > 40;
  const shadowish = i => { const r = px[i * 4], g = px[i * 4 + 1], b = px[i * 4 + 2], mx = Math.max(r, g, b), mn = Math.min(r, g, b), L = (r + g + b) / 3; return L >= 100 && L <= 252 && (mx - mn <= 18 || (L >= 170 && (mx - mn) / mx <= 0.2)); };
  const dark = i => (px[i * 4] + px[i * 4 + 1] + px[i * 4 + 2]) / 3 < 95;
  let y0 = H, y1 = -1, opaque = 0, maxW = 0; const rows = [];
  for (let y = 0; y < H; y++) { let n = 0, sh = 0, dk = 0, a = -1, z = -1;
    for (let x = 0; x < W; x++) { const i = y * W + x; if (!op(i)) continue; n++; if (a < 0) a = x; z = x; if (shadowish(i)) sh++; if (dark(i)) dk++; }
    rows.push({ n, sh, dk, w: n ? z - a + 1 : 0 }); if (n) { opaque += n; if (y < y0) y0 = y; y1 = y; } }
  if (y1 < 0) return 0;
  const hS = y1 - y0 + 1;
  let top = y1 + 1;                     // the pure-shadow band: rows from the bottom that are nearly all grey, with no outline
  while (top - 1 >= y0 && rows[top - 1].n && rows[top - 1].sh / rows[top - 1].n >= 0.85 && rows[top - 1].dk / rows[top - 1].n < 0.02) top--;
  for (let y = y0; y < top; y++) maxW = Math.max(maxW, rows[y].w);
  let bandW = 0, bandN = 0; for (let y = top; y <= y1; y++) { bandW = Math.max(bandW, rows[y].w); bandN += rows[y].n; }
  const bandH = y1 - top + 1;
  if (!bandH || bandH > hS * 0.25 || bandN > opaque * 0.2 || bandW < maxW * 0.5) return 0;
  let removed = 0;
  const cleared = [], clear = i => { if (px[i * 4 + 3]) { px[i * 4 + 3] = 0; removed++; cleared.push(i); } };
  for (let y = top; y <= y1; y++) for (let x = 0; x < W; x++) { const i = y * W + x; if (op(i) && shadowish(i)) clear(i); }   // the subject's own tip stays
  // shadow that reaches up between the feet or legs: grey pixels connected to the removed band, in the bottom 30 % of the
  // subject. Skipped as a whole if it would take more than 12 % of the picture (then it's probably the subject itself).
  { const lim = y1 - Math.round(hS * 0.3), seen = new Uint8Array(W * H), q = [];
    for (let x = 0; x < W; x++) { const i = (top - 1) * W + x; if (top - 1 >= y0 && op(i) && shadowish(i)) { seen[i] = 1; q.push(i); } }
    for (let k = 0; k < q.length && q.length <= opaque * 0.12; k++) { const i = q[k], x = i % W, y = (i - x) / W;
      for (const j of [x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1, y > lim ? i - W : -1, y < top - 1 ? i + W : -1]) if (j >= 0 && !seen[j] && op(j) && shadowish(j)) { seen[j] = 1; q.push(j); } }
    if (q.length <= opaque * 0.12) for (const i of q) clear(i); }
  // transition rows: grey runs left and right of the subject (its feet stand in the shadow)
  for (let y = top - 1; y >= Math.max(y0, top - Math.round(hS * 0.12)); y--) {
    let a = -1, z = -1; for (let x = 0; x < W; x++) { const i = y * W + x; if (op(i) && !shadowish(i)) { if (a < 0) a = x; z = x; } }
    if (a < 0) break; let cut = 0;
    for (let x = 0; x < a; x++) { const i = y * W + x; if (op(i) && shadowish(i)) { clear(i); cut++; } }
    for (let x = z + 1; x < W; x++) { const i = y * W + x; if (op(i) && shadowish(i)) { clear(i); cut++; } }
    if (!cut) break;
  }
  // backdrop trapped between the legs by the shadow: backdrop-coloured pixels next to what was just cleared (across a soft
  // edge up to 3 px wide), in the bottom 60 % of the subject; skipped if it is bigger than 60 % of the rest of the subject (pale subjects get a teal backdrop, see fullPrompt)
  if (bgRGB && cleared.length) { const lim = y1 - Math.round(hS * 0.6), seen = new Uint8Array(W * H), q = [];
    const isBg = i => op(i) && Math.hypot(px[i * 4] - bgRGB[0], px[i * 4 + 1] - bgRGB[1], px[i * 4 + 2] - bgRGB[2]) < 24;
    for (const i of cleared) seen[i] = 1;
    for (const i of cleared) { const x = i % W, y = (i - x) / W;
      for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) { const xx = x + dx, yy = y + dy;
        if (xx < 0 || yy < lim || xx >= W || yy >= H) continue; const j = yy * W + xx; if (!seen[j] && isBg(j)) { seen[j] = 1; q.push(j); } } }
    const big = () => q.length > (opaque - q.length) * 0.6;
    for (let k = 0; k < q.length && !big(); k++) { const i = q[k], x = i % W, y = (i - x) / W;
      for (const j of [x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1, y > lim ? i - W : -1, y < H - 1 ? i + W : -1]) if (j >= 0 && !seen[j] && isBg(j)) { seen[j] = 1; q.push(j); } }
    if (!big()) for (const i of q) clear(i); }
  if (!removed) return 0;
  const r = spawnSync('ffmpeg', ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${W}x${H}`, '-i', '-', '-frames:v', '1', file], { input: px, maxBuffer: 1 << 20 });
  return r.status === 0 ? removed : 0;
}
export function postProcess(orig, out, bg, cut, single = false, noShadow = false) {
  if (bg === 'full') { fs.copyFileSync(orig, out); return { ok: true }; }
  const keyed = cut === 'flood' ? floodKnockout(orig, out) : knockOutBackground(orig, out, bg === 'dark' ? 0.1 : 0.14);
  if (!keyed) { fs.copyFileSync(orig, out); return { ok: true }; }
  cleanSpecks(out);
  if (single) keepMain(out);
  if (noShadow) stripFloorShadow(out, Array.isArray(keyed) ? keyed : null);
  const q = assessCutout(out);
  autoTrim(out);
  return q;
}
// Remember provider problems (e.g. Gemini key with no free image quota) so --check can be honest.
const STATUS_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'sfx-cache', 'provider-status.json');
export function noteStatus(provider, info) {
  let all = {}; try { all = JSON.parse(fs.readFileSync(STATUS_FILE, 'utf8')); } catch { /* none yet */ }
  if (info) all[provider] = { ...info, at: new Date().toISOString() }; else delete all[provider];
  fs.mkdirSync(path.dirname(STATUS_FILE), { recursive: true }); fs.writeFileSync(STATUS_FILE, JSON.stringify(all, null, 1));
}
export function providerStatus() { try { return JSON.parse(fs.readFileSync(STATUS_FILE, 'utf8')); } catch { return {}; } }
export function availableProviders() {
  return { cloudflare: !!(readEnv('CLOUDFLARE_ACCOUNT_ID') && readEnv('CLOUDFLARE_API_TOKEN')), sdxl: sdxlPaths(loadSettings().images || {}).ok, gemini: !!readEnv('GEMINI_API_KEY') };
}

// The exact prompt sent to a provider (also used by inbox.mjs pack for manual Gemini/other apps).
// Cut-outs ask for the complete subject with room around it (cropped subjects can't be cut out cleanly);
// on black backgrounds a shadowed subject gets keyed out with the background, so ask for front light.
export function fullPrompt(spec, style) {
  const st = STYLES[style];
  if (st.bg !== 'full' && isScene(spec)) return asScene(st.p(spec.image_prompt));
  const subj = spec.image_prompt + (st.bg !== 'full' ? ', the whole subject, complete and uncropped, centred with empty space all around it' : '')
    + (st.bg === 'dark' ? ', brightly lit from the front, no deep shadows on the subject' : '');
  const p = st.p(subj);
  // white or pale parts (a white shalwar, a white goat) drawn without an outline melt into a white backdrop and get
  // cut away with it: the flood cut-out keys whatever flat colour the border has, so ask for a teal backdrop instead
  return st.cut === 'flood' && PALE.test(spec.image_prompt) && p.includes('pure white background')
    ? p.replace(/solid pure white background with an empty white margin|plain pure white background/, 'solid flat dark teal background with an empty margin') : p;
}
const PALE = /\b(white|whitish|off-white|ivory|cream|creamy|snow|snowy|silver|pale|albino|polar bear|swan|egret|dove|cotton|milk|salt|sugar|rice|ice|chalk|marble|pearl|paper|ghost|cloud)s?\b/i;

export async function generate(spec, theme, cfg, proj, { provider } = {}) {
  const k = genKey(spec, theme, cfg, proj), st = STYLES[k.style], bg = bgOf(spec, st);
  const av = availableProviders();
  let order = [];
  const want = provider || spec.image_provider || cfg.provider || 'auto';
  if (want === 'off') throw new Error('AI images are turned off in settings (Images → Provider).');
  if (want === 'cloudflare' || want === 'gemini' || want === 'sdxl') order = [want];
  // free cloud FLUX first (best prompt-following), then the local GPU (no limit, no key), then paid Gemini.
  // SDXL can't follow a reference image, so a character's later images try it last.
  else order = k.ref ? ['cloudflare', 'gemini', 'sdxl'] : ['cloudflare', 'sdxl', 'gemini'];
  // ink frames: local SDXL first: true 9:16 / 16:9 pictures (FLUX schnell here returns squares, which a tall video crops by half) and the closer ink look
  if (want === 'auto' && st.prefer && !k.ref) order = st.prefer;
  order = order.filter(p => av[p]);
  const cfOut = order.includes('cloudflare') && order.length > 1 && cfQuotaUntil();
  if (cfOut) { order = order.filter(p => p !== 'cloudflare'); if (!generate._cfWarned) { generate._cfWarned = true; console.warn(`  ! Cloudflare's daily free quota is used up until ${cfOut.slice(11, 16)} UTC: images use ${order[0] === 'sdxl' ? 'local SDXL on the GPU' : order[0]} instead`); } }
  if (!order.length) throw new Error('No image provider configured. Add a Cloudflare or Gemini key in the settings page (node scripts/settings.mjs → Images), or install SDXL locally (references/visual-style.md → Local SDXL).');
  const prompt = fullPrompt(spec, k.style);
  const seed = spec.image_seed ?? (parseInt(k.hash.slice(0, 6), 16) % 100000);
  let lastErr;
  const tries = 1 + Math.max(0, cfg.max_rerolls ?? 2);
  for (const p of order) {
    try {
      let file, q, attempt = 0;
      for (; attempt < tries; attempt++) {      // automatic re-roll when the quality check fails
        if (p === 'sdxl' && k.ref && attempt === 0) console.warn(`  ! sdxl can't follow the character reference: ${spec.image_prompt.slice(0, 50)} may not match the first image`);
        const res = p === 'cloudflare' ? await cfSteady(() => cloudflare(prompt, cfg, seed + attempt * 7919, k.ref, st.prefer ? st.aspect : undefined), !!k.ref || st.prefer?.[0] === 'cloudflare')   // retried when a reference must be followed, or the style needs Cloudflare's realism
          : p === 'sdxl' ? await sdxl(sdxlPrompt(spec, k.style), cfg, seed + attempt * 7919, st.aspect, SDXL_NEGATIVE + (st.neg ? ', ' + st.neg : ''))
          : await gemini(prompt, cfg, st.aspect, k.ref);
        fs.mkdirSync(path.dirname(k.base), { recursive: true });
        // keep the original; reels use a cut-out, trimmed PNG (backgrounds stay full-frame)
        const orig = k.base + '.orig' + res.ext;
        fs.writeFileSync(orig, res.buf);
        file = k.base + (bg === 'full' ? res.ext : '.png');
        q = postProcess(orig, file, bg, st.cut, !!st.single, !!st.noShadow);
        if (q.ok) break;
        console.warn(`  ↻ ${spec.image_prompt.slice(0, 50)}: ${q.reason}${attempt + 1 < tries ? ', re-rolling' : ', keeping the last try (review it)'}`);
      }
      fs.writeFileSync(k.base + '.json', JSON.stringify({ prompt: spec.image_prompt, style: k.style, bg, ...(bg !== st.bg ? { scene: true } : {}), provider: p, seed, ref: spec.image_ref || null, attempts: Math.min(attempt + 1, tries), qa: q.ok ? 'pass' : 'fail: ' + q.reason, full_prompt: p === 'sdxl' ? sdxlPrompt(spec, k.style) : prompt, ...(p === 'sdxl' ? { negative: SDXL_NEGATIVE + (st.neg ? ', ' + st.neg : '') } : {}) }, null, 1));
      return { file, provider: p, style: k.style, qa: q };
    } catch (e) {
      lastErr = e; const i = order.indexOf(p), next = order[i + 1];
      if (next) console.warn(e.quota ? `  ! ${e.message} Images now use ${next === 'sdxl' ? 'local SDXL on the GPU' : next}.` : `  ! ${p} failed (${e.message.slice(0, 240)}), trying ${next}`);
      if (e.quota) generate._cfWarned = true;
    }
  }
  throw lastErr;
}

// ---------- CLI ----------
// true when this file was run directly (also through a symlink/junction, e.g. ~/.claude/skills/cliffhanger)
function isMainModule(url) {
  try { return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(url)); } catch { return false; }
}
if (process.argv[1] && isMainModule(import.meta.url)) {
  const a = process.argv.slice(2), opt = (n, d) => { const i = a.indexOf('--' + n); return i >= 0 ? a[i + 1] : d; };
  const cfg = loadSettings().images || {};
  if (a.includes('--check')) {
    const av = availableProviders(), st = providerStatus();
    const gem = !av.gemini ? 'not set' : st.gemini?.no_free_quota ? `key set, but no free image quota (seen ${st.gemini.at.slice(0, 10)}); needs billing` : 'ready';
    const sd = !av.sdxl ? 'not installed' : st.sdxl?.error ? `installed, but the last start failed: ${st.sdxl.error.slice(0, 120)}` : 'ready (local NVIDIA GPU)';
    const usable = cfg.provider !== 'off' && (av.cloudflare || (av.sdxl && !st.sdxl?.error) || (av.gemini && !st.gemini?.no_free_quota));
    console.log(JSON.stringify({ ai_images: usable ? 'available' : 'unavailable', setting: cfg.provider || 'auto', cloudflare: av.cloudflare ? 'ready' : 'not set', sdxl: sd, gemini: gem }));
    process.exit(0);
  }
  if (a.includes('--styles')) { for (const [k, v] of Object.entries(STYLES)) console.log(`${k.padEnd(15)} ${v.d}`); process.exit(0); }
  if (a.includes('--test')) {
    const prompt = opt('test'); const tmp = path.resolve(opt('out') ? path.dirname(opt('out')) : path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'sfx-cache', 'image-test'));
    const spec = { image_prompt: prompt, image_style: opt('style', 'engraving'), image_seed: opt('seed') ? +opt('seed') : undefined };
    try {
      const r = await generate(spec, 'paper', cfg, tmp, { provider: opt('provider') });
      let f = r.file; if (opt('out')) { fs.copyFileSync(f, path.resolve(opt('out'))); f = path.resolve(opt('out')); }
      console.log(`${r.provider} · ${r.style} → ${f}`);
    } catch (e) { console.error('ERROR: ' + e.message); process.exit(1); }
    process.exit(0);
  }
  const proj = path.resolve(a.find((x, i) => !x.startsWith('--') && !['--provider', '--style', '--out', '--test'].includes(a[i - 1])) || '.');
  // --provider: this run only, over the settings and over each picture's own "image_provider"
  const force = opt('provider'); if (a.includes('--provider') && !['auto', 'cloudflare', 'gemini', 'sdxl'].includes(force)) { console.error('--provider takes auto, cloudflare, gemini or sdxl'); process.exit(1); }
  const reel = JSON.parse(fs.readFileSync(path.join(proj, 'reel.json'), 'utf8'));
  const items = collect(reel);
  if (!items.length) { console.log('No image_prompt / bg_prompt in this reel.'); process.exit(0); }
  console.log(`providers: ${Object.entries(availableProviders()).map(([k, v]) => `${k} ${v ? 'ready' : 'not set'}`).join(', ')}`);
  let made = 0, cached = 0, failed = 0;
  if (a.includes('--reprocess')) {        // redo cut-out + trim from the saved originals, no API calls
    const who0 = makeCharacterResolver(reel.characters, proj, cfg);
    for (const it of items) {
      it.spec = who0(it);
      const k = genKey(it.spec, it.theme, cfg, proj), st = STYLES[k.style];
      const orig = ['.orig.jpg', '.orig.png', '.orig.webp', '.jpg', '.webp'].map(e => k.base + e).find(f => fs.existsSync(f));
      if (!orig) continue;
      let src = orig;
      if (!/\.orig\./.test(orig)) { src = k.base + '.orig' + path.extname(orig); fs.renameSync(orig, src); }
      const bg = bgOf(it.spec, st); postProcess(src, k.base + (bg === 'full' ? path.extname(src) : '.png'), bg, st.cut, !!st.single, !!st.noShadow);
      console.log(`  ~ ${it.scene}: reprocessed`);
    }
    process.exit(0);
  }
  const who = makeCharacterResolver(reel.characters, proj, cfg);
  for (const it of items) {
    it.spec = who(it);
    const k = genKey(it.spec, it.theme, cfg, proj);
    const have = findGenerated(k.base);
    if (have && !a.includes('--force')) { cached++; console.log(`  = ${it.scene}: ${it.spec.image_prompt} (cached)`); continue; }
    try {
      const r = await generate(it.spec, it.theme, cfg, proj, { provider: force });
      made++; console.log(`  + ${it.scene}: ${it.spec.image_prompt.slice(0, 90)}  [${r.provider} · ${r.style}${it.spec.image_ref ? ' · ref ' + path.basename(it.spec.image_ref) : ''}] → ${path.relative(proj, r.file)}`);
    } catch (e) { failed++; console.warn(`  ! ${it.scene}: ${it.spec.image_prompt} — ${e.message.slice(0, 200)}`);
      if (e.quota && !force && it.spec.image_provider && availableProviders().sdxl && !generate._forceTip) { generate._forceTip = true; console.warn(`    these pictures ask for "${it.spec.image_provider}" only: "--provider sdxl" draws them on the GPU instead (it can't follow a character reference)`); } }
  }
  console.log(`images: ${made} new, ${cached} cached, ${failed} failed${failed ? ' (those scenes fall back to their svg_file)' : ''}`);
  console.log(`review: node scripts/art-preview.mjs "${path.join(proj, 'art', 'gen')}"`);
  process.exit(failed && !made && !cached ? 1 : 0);
}
