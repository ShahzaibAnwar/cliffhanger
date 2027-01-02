// night.js: a film look for a three.js page: worn materials, real lamps, and the weather. time: 'night' (default: rain, a wet
// road that mirrors the lights, steam, teal-and-amber colour) · 'day' (sun, blue sky, natural colour) · 'room' (indoors: sun
// through a window, light bouncing off the walls). Everything is made in code (no downloads) and depends only on t.
//
//   import { night } from 'night';                     // importmap: "night": "__ASSETS__three/night.js"
//   const n = night({ W, H, q });                       // q = new URLSearchParams(location.search)
//   n.road(); n.bulb(0, 1.9, 0.5); n.add(n.box(1, .1, .5, n.mat('timber')));   // build the scene (metres, y up)
//   day: n.sun([4, 7, 3]);   room: n.sun(…); n.ambient(0, 1.3, 0) last, when everything is placed
//   wet things and drops come by themselves where rain reaches (wetness: .8); n.mist() low fog; n.pane(w, h) glass that
//   mirrors live; n.rainyWindow() looks out through a wet window
//   n.start(t => { n.camera.position.z = 6 - t * 0.05; });                      // move things; sets renderAt and sceneReady
//
// Quality and time:  samples 4 (moments averaged per frame: smooth edges, real motion blur; 1 = quick look, 8 = hero shot).
//   three-render.mjs picks it from the time you allow (--max-minutes).   tex 2048 (4096 only for a close-up of a surface)
// Leave parts out with  off=rain,bloom,…  (surfaces, mirror, rain, drops, mist, steam, haze, rays, bloom, grade, dof, ao)
// Shiny things near lamps sparkle: keep roughness ≥ 0.15 on metal.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { Reflector } from 'three/addons/objects/Reflector.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z), C = c => new THREE.Color(c);
const halton = (i, b) => { let f = 1, r = 0; for (; i > 0; i = Math.floor(i / b)) { f /= b; r += f * (i % b); } return r; };
export const rnd = (i, k = 0) => { const x = Math.sin(i * 127.1 + k * 311.7 + 1.37) * 43758.5453; return x - Math.floor(x); };
const QUAD = 'out vec2 u; void main(){ u = uv; gl_Position = vec4(position.xy, 0., 1.); }';
const NOISE = `
  float h1(vec2 p){ vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
  vec2 h2(vec2 p){ return vec2(h1(p), h1(p + 71.7)); }
  float vn(vec2 p, vec2 per){ vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
    return mix(mix(h1(mod(i, per)), h1(mod(i + vec2(1, 0), per)), f.x), mix(h1(mod(i + vec2(0, 1), per)), h1(mod(i + 1., per)), f.x), f.y); }
  float fbm(vec2 p, vec2 per){ float s = 0., a = .5; for (int i = 0; i < 6; i++) { s += a * vn(p * per, per); per *= 2.; p += .137; a *= .5; } return s; }
  vec3 cells(vec2 p, vec2 per){ p *= per; vec2 i = floor(p), f = fract(p); float d = 9., e = 9., id = 0.;
    for (int y = -1; y < 2; y++) for (int x = -1; x < 2; x++) { vec2 g = vec2(x, y), c = mod(i + g, per), r = g + h2(c) - f; float l = dot(r, r); if (l < d) { e = d; d = l; id = h1(c + 9.); } else e = min(e, l); }
    return vec3(sqrt(d), sqrt(e), id); }`;

// ---------- worn surfaces: colour, bumps, roughness and metalness, painted once on the GPU ----------
const KINDS = ['asphalt', 'timber', 'rust', 'steel', 'brass', 'plaster', 'brick', 'rubber', 'cloth', 'tile', 'terrazzo', 'paint'];
const DEFAULTS = { asphalt: ['#3a3c40', 0.5, 0.005], timber: ['#6b4426', 0.5, 0.004], rust: ['#2f6f78', 0.5, 0.0035], steel: ['#b9bdc0', 0.3, 0.001], brass: ['#c98d3c', 0.45, 0.0022], plaster: ['#8d8472', 0.5, 0.004], brick: ['#7a3d2a', 0.5, 0.012], rubber: ['#0d0d0e', 0.3, 0.002], cloth: ['#7d2a24', 0.4, 0.003], tile: ['#dfe6df', 0.3, 0.004], terrazzo: ['#c9c2b2', 0.3, 0.0006], paint: ['#d8d2c0', 0.3, 0.0012] };
// how well drops bead up on it (0: it soaks in)
const BEAD = { asphalt: 0, timber: .25, rust: .9, steel: 1, brass: 1, plaster: 0, brick: 0, rubber: .9, cloth: 0, tile: 1, terrazzo: .6, paint: .7 };
const SURF = `precision highp float; in vec2 u; uniform int kind; uniform float seed, wear, px, depth; uniform vec3 tint;
  layout(location = 0) out vec4 oC; layout(location = 1) out vec4 oN; layout(location = 2) out vec4 oR; ${NOISE}
  float surf(vec2 p, out vec3 c, out float r, out float m){ float h = 0.; m = 0.; vec2 s = p + seed * .173;
    if (kind == 0) { vec3 k = cells(s, vec2(90)), g = cells(s, vec2(260)); float big = fbm(s, vec2(5)); h = (1. - smoothstep(.1, .75, k.x)) * (.35 + .65 * k.z) * .7 + g.z * .2 + big * .5;
      float crack = (1. - smoothstep(0., .035, abs(fbm(s, vec2(4)) - .5))) * step(.52, fbm(s + .3, vec2(3))); h -= crack * .8 * wear; c = tint * (.45 + .9 * k.z * k.z + .25 * big) * (1. - .6 * crack); r = .72 + .2 * g.z; }
    else if (kind == 1) { float w = fbm(s, vec2(3, 2)); float gr = fbm(s + vec2(w * .05, 0.), vec2(46, 3)), fine = vn(s * vec2(420, 14), vec2(420, 14)); float rings = .5 + .5 * sin((p.x + w * .22) * 120.); h = gr * .6 + fine * .25 + rings * .15;
      float damp = smoothstep(.42, .62, fbm(s + .5, vec2(3, 4))); c = tint * (.35 + .95 * gr) * mix(.75, 1.1, rings) * mix(1., .42, damp); r = mix(.82, .34, damp) - .1 * fine;
      float split = (1. - smoothstep(0., .02, abs(vn(s * vec2(24, 2), vec2(24, 2)) - .5))) * step(.55, vn(s * vec2(9, 3) + 4., vec2(9, 3))); h -= split * wear; c *= 1. - .7 * split * wear; }
    else if (kind == 2) { float a = fbm(s, vec2(5)), b = fbm(s + .4, vec2(18)); float ru = smoothstep(.62 - wear * .22, .7 - wear * .2, a * .65 + b * .42); float pit = cells(s, vec2(120)).x; float edge = ru * (1. - ru) * 4.;
      h = mix(.55 + .05 * b, .25 + .5 * b + .3 * pit, ru) + edge * .15; vec3 rust = mix(vec3(.16, .05, .018), vec3(.30, .125, .05), b * 1.3) * (.6 + .6 * pit); float drip = smoothstep(.5, .75, fbm(s, vec2(38, 3))) * .5 * wear;
      c = mix(tint * (.75 + .4 * b), rust, max(ru, drip * .7)); r = mix(.38 + .2 * b, .9, max(ru, drip)); m = 0.; }
    else if (kind == 3) { float a = fbm(s, vec2(6)), br = vn(s * vec2(6, 700), vec2(6, 700)); float ru = smoothstep(.66, .74, a + .3 * (fbm(s, vec2(40)) - .5)) * wear; h = .5 + br * .15 + ru * .4; c = mix(tint * (.8 + .25 * a), vec3(.2, .08, .03), ru); r = mix(.2 + .28 * a + .06 * br, .9, ru); m = 1. - ru; }
    else if (kind == 4) { vec3 k = cells(s, vec2(22)); float a = fbm(s, vec2(5)), ta = smoothstep(.4, .75, a) * wear; h = smoothstep(.0, .75, k.x) + .1 * fbm(s, vec2(60)); c = tint * (.85 + .25 * k.z) * mix(vec3(1), vec3(.32, .24, .2), ta); r = .2 + .16 * a + .3 * ta; m = 1.; }
    else if (kind == 5) { float a = fbm(s, vec2(4)), b = fbm(s, vec2(30)); float st = smoothstep(.45, .8, fbm(s, vec2(26, 2))) * wear; float pl = max(0., .5 - wear) * .45, off = smoothstep(.6 + pl, .63 + pl, fbm(s + .2, vec2(5)) + .1 * b); h = .7 - off * .45 + b * .18;
      c = mix(tint * (.7 + .5 * a), vec3(.2, .1, .07) * (.6 + b), off) * mix(vec3(1), vec3(.38, .42, .38), st); r = .88 - .3 * st; }
    else if (kind == 6) { vec2 q = p * vec2(8, 20); float row = floor(q.y); q.x += mod(row, 2.) * .5; vec2 f = fract(q), id = vec2(mod(floor(q.x), 8.), row); float b = fbm(s, vec2(40)); vec2 e = min(f, 1. - f) * vec2(1., .42); float mo = smoothstep(.02, .055, min(e.x, e.y) + (b - .5) * .03);
      float v = h1(id + seed); h = mo * (.7 + .2 * v) + b * .25; c = mix(vec3(.13, .125, .115), tint * (.55 + .8 * v), mo) * (.65 + .6 * b); float wet = smoothstep(.45, .7, fbm(s, vec2(3))); c *= mix(1., .5, wet); r = mix(.9, .5, wet); }
    else if (kind == 7) { float a = fbm(s, vec2(9)); h = .5 + .2 * fbm(s, vec2(80)); c = tint * (.7 + a) + vec3(.03, .026, .02) * smoothstep(.5, .7, a) * wear; r = .55 + .3 * a; }
    else if (kind == 9) { vec2 q = p * 6., f = fract(q), id = floor(q); float b = fbm(s, vec2(30)), e = min(min(f.x, 1. - f.x), min(f.y, 1. - f.y)), g = smoothstep(.012, .03, e); h = g * (.8 + .06 * vn(s * 24., vec2(24))) + .1 * b * (1. - g); c = mix(vec3(.34, .33, .3) * (.7 + .5 * b), tint * (.94 + .1 * h1(mod(id, 6.) + seed)), g); c *= 1. - .25 * wear * smoothstep(.5, .75, fbm(s, vec2(4))); r = mix(.85, .13 + .1 * b, g); }
    else if (kind == 10) { vec3 k = cells(s, vec2(46)), g = cells(s + .37, vec2(120)); float a = fbm(s, vec2(4)); float chip = smoothstep(.1, .2, k.y - k.x) * step(.25, k.z), sm = smoothstep(.1, .25, g.y - g.x) * step(.6, g.z); c = tint * (.75 + .2 * a); vec3 cc = k.z > .82 ? vec3(.13, .11, .1) : k.z > .6 ? vec3(.42, .2, .13) : vec3(.72, .68, .6); c = mix(c, vec3(.5, .47, .42) * (.5 + g.z * .8), sm * .7); c = mix(c, cc, chip * .85); h = .5 + .02 * chip; r = .2 + .16 * a + .1 * wear * fbm(s, vec2(20)); }
    else if (kind == 11) { float a = fbm(s, vec2(4)), b = fbm(s, vec2(90)); h = .5 + .35 * b; float st = smoothstep(.55, .85, fbm(s, vec2(14, 2))) * wear; c = tint * (.93 + .12 * a) * (1. - .22 * st); r = .62 + .15 * b; }
    else { vec2 w = sin(p * 6.2832 * 160.); float a = fbm(s, vec2(5)); h = .5 + .25 * w.x * sign(w.y) + .4 * a; c = tint * (.6 + .7 * a); r = .8; }
    return h; }
  void main(){ vec3 c, d; float r, m, x, y; float h = surf(u, c, r, m), e = 1. / px; float hx = surf(u + vec2(e, 0), d, x, y), hy = surf(u + vec2(0, e), d, x, y);
    oC = vec4(clamp(c, 0., 1.), 1.); oN = vec4(normalize(vec3((h - hx) / e * depth, (h - hy) / e * depth, 1.)) * .5 + .5, 1.); oR = vec4(1., clamp(r, .05, 1.), m, 1.); }`;

// ---------- how lamps light what floats in the air (rain, steam, splashes): bright when the lamp is behind it ----------
const AIR = `uniform vec3 lp[8], lc[8], amb; uniform vec3 eye;
  vec3 airLight(vec3 P, float fwd){ vec3 v = normalize(P - eye), s = amb; for (int i = 0; i < 8; i++) { vec3 d = lp[i] - P; float q = dot(d, d) + .03; float c = max(dot(v, d / sqrt(q)), 0.); s += lc[i] / q * (.12 + fwd * pow(c, 7.)); } return s; }`;

const DROPS = `
  // drops standing on a surface: slope (xy), how much of a drop this is (z). p in metres, run: 1 on upright faces
  vec3 beads(vec2 p, float n, float few, float sz){ p *= n; vec2 i = floor(p); vec3 s = vec3(0.); for (int y = -1; y < 2; y++) for (int x = -1; x < 2; x++) { vec2 c = i + vec2(x, y); float k = h1(c + 3.1); if (k < few) continue; vec2 o = .2 + .6 * h2(c + 5.7); float r = sz * (.35 + .65 * h1(c + 8.3)); vec2 d = (p - c - o) / r; d.y *= .88; float l = dot(d, d); if (l < 1.) { float b = 1. - l; s = vec3(d * (.35 + .65 * l), smoothstep(0., .25, b)); } } return s; }
  vec3 runs(vec2 p, float n, float t){ p.x *= n; float i = floor(p.x), k = h1(vec2(i, 2.)); if (k < .55) return vec3(0.); float x = fract(p.x) - .5 - .12 * sin(p.y * 31. + i * 7.) * .6, T = 2.5 + 4. * h1(vec2(i, 4.)), a = t / T + h1(vec2(i, 6.)), m = floor(a); a -= m; a = a + .05 * sin(a * 25.); float L = 1.6, y = mod(p.y + h1(vec2(i, m)) * L, L) / L, hd = 1. - a, d = y - hd;
    vec2 q = vec2(x / .2, d * L * n / (d > 0. ? .42 : .2)); float l = dot(q, q); if (l < 1.) return vec3(q * .9, 1.); if (d > 0. && d < .35 && abs(x) < .1) return vec3(x * 7., 0., .5 * (1. - d / .35)); return vec3(0.); }`;

export function night({ W, H, q = new URLSearchParams(), time: when = q.get('time') || 'night', wetness = when === 'night' ? .8 : 0, ao = when === 'night' ? 0 : .9, samples = +q.get('samples') || 4, tex = +q.get('tex') || 2048, exposure = 1, haze = { night: .022, day: .004, room: .012 }[when], wind = [-0.9, -9, 0.35], shutter = 1 / 55, focus = null, aperture = 1, blur = .009, warm = '#ffc07a', cold = when === 'night' ? '#3fa3b5' : '#a9c6de', bloom = when === 'night' ? .24 : .12, rays = when === 'night' ? .13 : .05 } = {}) {
  const off = new Set(String(q.get('off') || '').split(/[ ,+|]/).filter(Boolean)), has = k => !off.has(k) && !off.has('all');
  const renderer = new THREE.WebGLRenderer({ antialias: false, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(1); renderer.setSize(W, H); document.body.style.margin = '0'; document.body.append(renderer.domElement);
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap; renderer.toneMapping = THREE.NoToneMapping;
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(50, W / H, 0.1, 120); camera.setFocalLength(35);      // a 35 mm lens
  const look = V(0, 1.2, 0), lamps = [], floaters = [], dry = [], time = { value: 0 };
  const aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());

  const air = { lp: { value: Array.from({ length: 8 }, () => V(0, -99, 0)) }, lc: { value: Array.from({ length: 8 }, () => V(0, 0, 0)) }, amb: { value: V(0, 0, 0) }, eye: { value: V(0, 0, 0) }, uT: time, dry: { value: Array.from({ length: 4 }, () => new THREE.Vector4(0, 0, 0, 0)) }, dryY: { value: [0, 0, 0, 0] }, px: { value: 1 } };
  const DRY = 'uniform vec4 dry[4]; uniform float dryY[4]; float cover(vec3 p){ float y = -1.; for (int i = 0; i < 4; i++) if (p.x > dry[i].x && p.x < dry[i].y && p.z > dry[i].z && p.z < dry[i].w) y = max(y, dryY[i]); return y; }';

  // ---- surfaces ----
  const cache = {}, surfMat = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: QUAD, fragmentShader: SURF, uniforms: { kind: { value: 0 }, seed: { value: 0 }, wear: { value: 0.5 }, px: { value: tex }, depth: { value: 0.004 }, tint: { value: C('#fff') } }, depthTest: false, depthWrite: false });
  function maps(kind, { color, wear, seed = 1, size = tex } = {}) {
    const d = DEFAULTS[kind]; if (!d) throw new Error(`no surface "${kind}" (${KINDS.join(', ')})`); color ??= d[0]; wear ??= d[1];
    const key = [kind, color, wear, seed, size].join(); if (cache[key]) return cache[key];
    const rt = new THREE.WebGLRenderTarget(size, size, { count: 3, depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, anisotropy: aniso });
    rt.textures[0].colorSpace = THREE.SRGBColorSpace; const un = surfMat.uniforms; un.kind.value = KINDS.indexOf(kind); un.seed.value = seed; un.wear.value = wear; un.px.value = size; un.depth.value = d[2]; un.tint.value = C(color);
    const fq = new FullScreenQuad(surfMat); renderer.setRenderTarget(rt); fq.render(renderer); renderer.setRenderTarget(null);
    return cache[key] = { map: rt.textures[0], normalMap: rt.textures[1], roughnessMap: rt.textures[2], metalnessMap: rt.textures[2] };
  }
  function mat(kind, { color, wear, seed, size, wet = wetness, ...more } = {}) {
    if (!has('surfaces')) { const m = kind === 'steel' || kind === 'brass'; return new THREE.MeshStandardMaterial({ color: color || DEFAULTS[kind][0], roughness: m ? 0.3 : 0.75, metalness: m ? 1 : 0, ...(more.side ? { side: more.side } : {}) }); }
    const m = new THREE.MeshPhysicalMaterial({ ...maps(kind, { color, wear, seed, size }), roughness: 1, metalness: 1, userData: { kind }, ...more }); return wet > 0 && has('drops') ? soak(m, wet, BEAD[kind]) : m;
  }
  // rain on a surface: darker and shinier where it soaks in, standing and running drops where it doesn't. It stays dry under
  // a roof() and on faces that look down. (The drops belong to places in the world: don't use it on something that moves.)
  function soak(m, wet = 1, bead = 1) {
    const un = { wetK: { value: wet }, beadK: { value: bead }, uT: time, pxW: air.px, dry: air.dry, dryY: air.dryY };
    m.onBeforeCompile = s => { Object.assign(s.uniforms, un);
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vW, vWn;').replace('#include <begin_vertex>', `#include <begin_vertex>
        { vec4 wp = vec4(transformed, 1.); vec3 wn = objectNormal;\n#ifdef USE_INSTANCING\nwp = instanceMatrix * wp; wn = mat3(instanceMatrix) * wn;\n#endif\nvW = (modelMatrix * wp).xyz; vWn = mat3(modelMatrix) * wn; }`);
      s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec3 vW, vWn; uniform float wetK, beadK, uT, pxW; ${NOISE} ${DRY} ${DROPS}`)
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
        vec3 wN = normalize(vWn) * (gl_FrontFacing ? 1. : -1.), dT, dB, bd = vec3(0.); float wK = cover(vW) > vW.y + .05 ? 0. : 1.; wK = max(wK * smoothstep(-.35, .1, wN.y), .6 * (1. - smoothstep(.05, .4, vW.y))) * wetK; wK *= .7 + .3 * smoothstep(.35, .6, fbm(vW.xz * .1 + vW.y * .13, vec2(64)));
        if (wK > .01) { vec2 dp; float up = step(.6, abs(wN.y)); if (up > .5) { dp = vW.xz; dT = vec3(1., 0., 0.); dB = vec3(0., 0., 1.); } else if (abs(wN.x) > abs(wN.z)) { dp = vW.zy; dT = vec3(0., 0., 1.); dB = vec3(0., 1., 0.); } else { dp = vW.xy; dT = vec3(1., 0., 0.); dB = vec3(0., 1., 0.); }
          float one = pxW * length(vW - cameraPosition), f1 = 1. - smoothstep(.0012, .004, one), f2 = 1. - smoothstep(.003, .009, one); if (beadK > 0. && f2 > 0.) { vec3 a = beads(dp + 3., 95., .35, .42) * f1, b = beads(dp + 9., 38., .5, .40) * f2, c = up > .5 ? vec3(0.) : runs(dp, 26., uT) * f2; bd = c.z > .05 ? c : b.z > .05 ? b : a; bd.z *= beadK * step(.25, wK); }
          float soft = 1. - metalnessFactor; diffuseColor.rgb *= mix(1., mix(.5, .8, beadK), wK * soft); roughnessFactor = mix(roughnessFactor, max(.16, roughnessFactor * mix(.35, .6, beadK)), wK); roughnessFactor = mix(roughnessFactor, .09, bd.z); }`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        if (bd.z > .01) { vec3 bn = normalize((viewMatrix * vec4(wN + (dT * bd.x + dB * bd.y) * 1.5, 0.)).xyz); normal = normalize(mix(normal, bn, bd.z)); }`); };
    m.userData.shiny = bead > .5 || m.userData.shiny; return m;
  }
  const glow = (color, k = 4) => new THREE.MeshBasicMaterial({ color: C(color).multiplyScalar(k) });
  const glass = (o = {}) => new THREE.MeshPhysicalMaterial({ color: '#6f817a', roughness: 0.06, metalness: 0, transparent: true, opacity: 0.22, envMapIntensity: 2.2, side: THREE.DoubleSide, depthWrite: false, userData: { shiny: true }, ...o });

  // ---- shapes: box with real-size texture, tube through points, turned shape, cut-out with soft edges ----
  const mesh = (g, m) => { const o = new THREE.Mesh(g, m); o.castShadow = o.receiveShadow = !(m.isMeshBasicMaterial || m.transparent); return o; };
  function box(w, h, d, m, { r = 0.006, tile = 1, seed = 0 } = {}) {
    const g = new RoundedBoxGeometry(w, h, d, 3, Math.min(r, w / 2.01, h / 2.01, d / 2.01)), p = g.attributes.position, nn = g.attributes.normal, uv = g.attributes.uv, long = w >= h && w >= d ? 0 : h >= d ? 1 : 2, a = [0, 0, 0];
    for (let i = 0; i < p.count; i++) {       // wood grain runs along the longest side; everything else stands upright
      a[0] = p.getX(i); a[1] = p.getY(i); a[2] = p.getZ(i); const N = [Math.abs(nn.getX(i)), Math.abs(nn.getY(i)), Math.abs(nn.getZ(i))], ax = N.indexOf(Math.max(...N)), rest = [0, 1, 2].filter(k => k !== ax), v = m.userData.kind !== 'timber' && rest.includes(1) ? 1 : rest.includes(long) ? long : rest[1], uu = rest.find(k => k !== v);
      uv.setXY(i, a[uu] / tile + rnd(seed, 3), a[v] / tile + rnd(seed, 5));
    }
    return mesh(g, m);
  }
  const tube = (pts, r, m, seg = 48, closed = false) => mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map(p => V(...p)), closed, 'centripetal'), seg, r, 12, closed), m);
  const bar = (a, b, r, m) => { const A = V(...a), B = V(...b), o = mesh(new THREE.CylinderGeometry(r, r, A.distanceTo(B), 16), m); o.position.copy(A).lerp(B, 0.5); o.quaternion.setFromUnitVectors(V(0, 1, 0), B.sub(A).normalize()); return o; };
  const lathe = (pts, m, seg = 96) => mesh(new THREE.LatheGeometry(new THREE.SplineCurve(pts.map(p => new THREE.Vector2(...p))).getPoints(pts.length * 10), seg), m);
  const turned = (pts, m, seg = 96) => mesh(new THREE.LatheGeometry(pts.map(p => new THREE.Vector2(...p)), seg), m);
  function cut(pts, depth, m, { bevel = 0.03, smooth = true } = {}) {
    const s = new THREE.Shape(); if (smooth) s.setFromPoints(new THREE.SplineCurve([...pts, pts[0]].map(p => new THREE.Vector2(...p))).getPoints(90)); else s.setFromPoints(pts.map(p => new THREE.Vector2(...p)));
    const g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 10, curveSegments: 24 }); g.translate(0, 0, -depth / 2); return mesh(g, m);
  }
  const group = (...c) => { const g = new THREE.Group(); for (const o of c) if (o) g.add(o); return g; }, at = (o, x, y, z, ry = 0) => { o.position.set(x, y, z); o.rotation.y = ry; return o; };

  // ---- a spoked wheel (axis z), crossed spokes like a real one ----
  function wheel({ r = 0.34, tyre = 0.028, spokes = 36, hub = 0.03, width = 0.07, rim = mat('steel', { wear: 0.5 }), rubber = mat('rubber') } = {}) {
    const R = r - tyre * 1.7, g = group(), ty = mesh(new THREE.TorusGeometry(r - tyre, tyre, 28, 160), rubber); g.add(ty);
    const ri = mesh(new THREE.LatheGeometry([[R, -tyre * .8], [R - .012, -tyre * .75], [R - .016, 0], [R - .012, tyre * .75], [R, tyre * .8], [R + .006, 0], [R, -tyre * .8]].map(p => new THREE.Vector2(...p)), 160), rim); ri.rotation.x = Math.PI / 2; g.add(ri);
    const knobs = new THREE.InstancedMesh(new THREE.BoxGeometry(.008, .006, tyre * .9), rubber, 180), sp = new THREE.InstancedMesh(new THREE.CylinderGeometry(.0017, .0017, 1, 6), rim, spokes), M = new THREE.Matrix4(), Q = new THREE.Quaternion();
    for (let i = 0; i < 180; i++) { const a = Math.floor(i / 2) / 90 * 2 * Math.PI + (i % 2) * .03, z = (i % 2 ? 1 : -1) * tyre * .5; knobs.setMatrixAt(i, M.compose(V(Math.cos(a) * (r - .002), Math.sin(a) * (r - .002), z), Q.setFromAxisAngle(V(0, 0, 1), a + Math.PI / 2), V(1, 1, 1))); }
    for (let i = 0; i < spokes; i++) { const a = i / spokes * 2 * Math.PI, side = i % 2 ? 1 : -1, b = a + (i % 4 < 2 ? 1 : -1) * 1.15, A = V(Math.cos(b) * hub, Math.sin(b) * hub, side * width / 2), B = V(Math.cos(a) * (R - .014), Math.sin(a) * (R - .014), 0); sp.setMatrixAt(i, M.compose(A.clone().lerp(B, .5), Q.setFromUnitVectors(V(0, 1, 0), B.clone().sub(A).normalize()), V(1, A.distanceTo(B), 1))); }
    const hb = turned([[0, -width * .7], [.012, -width * .7], [.012, -width * .5], [hub + .004, -width * .5], [hub + .004, -width * .42], [hub * .55, -width * .36], [hub * .55, width * .36], [hub + .004, width * .42], [hub + .004, width * .5], [.012, width * .5], [.012, width * .7], [0, width * .7]], rim, 40); hb.rotation.x = Math.PI / 2;
    sp.castShadow = knobs.castShadow = true; g.add(knobs, sp, hb); return g;
  }

  // ---- lamps. Every lamp also lights the rain, the steam and the haze (at most 8 do) ----
  const lamp = (pos, color, k) => { const l = { pos: pos.clone(), color: C(color).multiplyScalar(k), k0: k }; lamps.push(l); return l; };
  function bulb(x, y, z, { power = 5, cord = 0.3, light = true, color = warm, size = 1 } = {}) {       // an Edison bulb with a glowing filament
    const s = size, g = group(lathe([[.0, -.105 * s], [.022 * s, -.098 * s], [.034 * s, -.072 * s], [.033 * s, -.045 * s], [.02 * s, -.015 * s], [.014 * s, 0]], glass({ color: '#ffd9a0', opacity: .22, emissive: C(color), emissiveIntensity: .5 }), 48),
      turned([[0, .045 * s], [.01 * s, .045 * s], [.015 * s, .035 * s], [.016 * s, 0], [.013 * s, -.006 * s]], mat('brass', { wear: .8 }), 32), cord ? bar([0, .04 * s, 0], [0, cord, 0], .003, mat('rubber')) : null);
    const pts = []; for (let i = 0; i <= 10; i++) { const a = i / 10 * Math.PI * 2; pts.push([Math.cos(a) * .013 * s, (i % 2 ? -.085 : -.03) * s, Math.sin(a) * .013 * s]); } g.add(tube(pts, .0016 * s, glow(color, 26), 160)); at(g, x, y, z); scene.add(g);
    const l = lamp(V(x, y - .06 * s, z), color, power); if (light) { l.light = new THREE.PointLight(color, power, 14, 2); l.light.position.copy(l.pos); scene.add(l.light); } g.userData.lamp = l; return g;
  }
  function spot(pos, to, { color = warm, power = 20, angle = 0.5, soft = 0.5, shadow = true, size = 0.05, air = true } = {}) {
    const l = new THREE.SpotLight(color, power, 40, angle, soft, 2); l.position.set(...pos); l.target.position.set(...to); scene.add(l, l.target); l.userData.size = size;
    if (shadow) { l.castShadow = true; l.shadow.mapSize.set(2048, 2048); l.shadow.bias = -0.0006; l.shadow.normalBias = 0.006; l.shadow.camera.near = 0.05; l.shadow.camera.far = 14; l.shadow.radius = 2; }
    if (air) lamp(l.position, color, power * 0.25).light = l; return l;
  }
  // a lit shop sign: any script; drawn with fonts the computer has (Urdu: "Jameel Noori Nastaleeq", "Urdu Typesetting", Noto)
  function sign(text, { w = 1.2, h = 0.5, color = '#ffb347', ink = '#5a1206', power = 3, font = '"Jameel Noori Nastaleeq","Urdu Typesetting","Noto Nastaliq Urdu","Noto Naskh Arabic","Nirmala UI",sans-serif', frame = mat('rust', { color: '#7a2018', wear: .7 }) } = {}) {
    const c = document.createElement('canvas'), cw = c.width = 2048, ch = c.height = Math.round(2048 * h / w), x = c.getContext('2d'), gr = x.createRadialGradient(cw / 2, ch / 2, 40, cw / 2, ch / 2, cw * .56);
    gr.addColorStop(0, '#fff2cf'); gr.addColorStop(.55, color); gr.addColorStop(1, '#a8551a'); x.fillStyle = gr; x.fillRect(0, 0, cw, ch); x.strokeStyle = ink; x.lineWidth = ch * .025; x.strokeRect(ch * .06, ch * .06, cw - ch * .12, ch * .88);
    let px = ch * .7; x.textAlign = 'center'; x.textBaseline = 'alphabetic'; x.fillStyle = ink; let b; do { x.font = `bold ${px}px ${font}`; b = x.measureText(text); px *= .95; } while (b.width > cw * .84 || b.actualBoundingBoxAscent + b.actualBoundingBoxDescent > ch * .76);
    x.fillText(text, cw / 2, ch / 2 + (b.actualBoundingBoxAscent - b.actualBoundingBoxDescent) / 2);
    for (let i = 0; i < 260; i++) { x.fillStyle = `rgba(50,20,5,${.1 * rnd(i, 9)})`; x.beginPath(); x.arc(rnd(i, 1) * cw, ch * rnd(i, 2) ** .5, 2 + 26 * rnd(i, 3) ** 3, 0, 7); x.fill(); }
    const tx = new THREE.CanvasTexture(c); tx.colorSpace = THREE.SRGBColorSpace; tx.anisotropy = aniso; const face = new THREE.Mesh(new THREE.PlaneGeometry(w - .03, h - .03), new THREE.MeshBasicMaterial({ map: tx, color: C('#fff').multiplyScalar(1.5) })); face.position.z = .066;
    const g = group(box(w, h, .12, frame, { r: .01 }), face, ...[[0, h / 2, w, .03], [0, -h / 2, w, .03]].map(([a, b2, e, f]) => at(box(e + .03, f, .16, frame), a, b2, 0)), ...[-1, 1].map(s => at(box(.03, h, .16, frame), s * w / 2, 0, 0)));
    g.userData.attach = () => { g.updateWorldMatrix(true, false); const p = V(0, 0, .25).applyMatrix4(g.matrixWorld), l = lamp(p, color, power); l.light = new THREE.PointLight(color, power, 9, 2); l.light.position.copy(p); scene.add(l.light); }; return g;
  }

  // ---- the stormy night sky: what you see, and the teal light it gives ----
  const skyRT = new THREE.WebGLRenderTarget(2048, 1024, { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.LinearFilter });
  {
    const m = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: QUAD, depthTest: false, uniforms: { cold: { value: C(cold) }, day: { value: when === 'night' ? 0 : 1 } }, fragmentShader: `precision highp float; in vec2 u; out vec4 o; uniform vec3 cold; uniform float day; ${NOISE}
      void main(){ float e = (u.y - .5) * 3.1416, y = sin(e); if (day > .5) { vec2 p = vec2(u.x, .16 / max(y + .12, .05)); float c = fbm(p, vec2(7, 3)), d = fbm(p + c * .12, vec2(19, 9)), cl = smoothstep(.5, .74, c * .68 + d * .36) * smoothstep(.02, .2, y); vec3 k = mix(vec3(.78, .83, .86), vec3(.13, .33, .68), pow(clamp(y, 0., 1.), .55)); k = mix(k, vec3(1.15, 1.1, 1.04) * (.72 + .4 * d), cl * .85);
          if (y < 0.) k = mix(vec3(.72, .74, .74), vec3(.3, .27, .23), smoothstep(0., -.12, y)); o = vec4(k, 1.); return; }
         vec2 p = vec2(u.x, .1 / max(y + .12, .05)); float c = fbm(p, vec2(10, 4)), d = fbm(p + c * .1, vec2(22, 9)); float cl = smoothstep(.36, .74, c * .6 + d * .42);
        float a = (u.x - .33) * 6.2832; float moon = exp(-(a * a * 1.6 + pow(e - .55, 2.) * 5.)); vec3 k = cold * (.010 + .055 * cl * cl + moon * (.03 + .34 * cl * cl)); k += vec3(.16, .085, .04) * exp(-max(y, 0.) * 9.) * .45; if (y < 0.) k = mix(k, cold * .012, 1. - smoothstep(-.1, 0., y)); o = vec4(k, 1.); }` });
    const fq = new FullScreenQuad(m); renderer.setRenderTarget(skyRT); fq.render(renderer); renderer.setRenderTarget(null); skyRT.texture.mapping = THREE.EquirectangularReflectionMapping;
    scene.background = skyRT.texture; const pm = new THREE.PMREMGenerator(renderer); scene.environment = pm.fromEquirectangular(skyRT.texture).texture; scene.environmentIntensity = when === 'night' ? 4 : 1; pm.dispose();
  }

  // ---- wet road: dark asphalt, puddles that mirror, long streaks where it is only damp, rings where drops land ----
  const mir = has('mirror') ? new THREE.WebGLRenderTarget(W >> 1, H >> 1, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter }) : null, mCam = new THREE.PerspectiveCamera(), mM = new THREE.Matrix4();
  let roadMesh = null;
  function road({ size = 60, tile = 2.2, puddles = 0.5, tint, texture = tex } = {}) {
    const m = mat('asphalt', { color: tint, size: texture, envMapIntensity: mir ? 0.12 : 1 }), un = { mir: { value: mir?.texture }, mM: { value: mM }, uT: time, pud: { value: puddles }, rip: { value: has('rain') ? 1 : 0 } };
    if (has('mirror')) m.onBeforeCompile = s => {
      Object.assign(s.uniforms, un); s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vW;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvW = (modelMatrix * vec4(transformed, 1.)).xyz;');
      s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
        varying vec3 vW; uniform sampler2D mir; uniform mat4 mM; uniform float uT, pud, rip; ${NOISE}
        vec2 rings(vec2 p, float sc, float sh){ vec2 s = vec2(0); p = p * sc + sh; vec2 i = floor(p); for (int y = -1; y < 2; y++) for (int x = -1; x < 2; x++) { vec2 c = i + vec2(x, y); float ph = h1(c + sh), k = uT * 1.5 + ph, n = floor(k), a = k - n; vec2 d = p - c - .15 - .7 * h2(c + n * 7.3); float l = length(d), w = l - a * 1.1; s += d / max(l, .01) * sin(w * 34.) * exp(-w * w * 90.) * (1. - a) * (1. - a); } return s; }`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        float far = length(vW.xz - cameraPosition.xz), pn = fbm(vW.xz * .9 / 64., vec2(64)) + .12 * (vn(vW.xz * 9., vec2(512)) - .5); float pd = smoothstep(.60 - pud * .26, .655 - pud * .26, pn); roughnessFactor = mix(roughnessFactor * .5, .05, pd); diffuseColor.rgb *= mix(.5, .22, pd);`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        vec3 upV = normalize((viewMatrix * vec4(0., 1., 0., 0.)).xyz); normal = normalize(mix(normal, upV, .25 + .75 * pd)); vec2 rg = (rings(vW.xz, 4.2, 0.) + rings(vW.xz, 6.1, 3.7) + .7 * rings(vW.xz, 9.3, 8.1)) * rip * mix(.05, .1, pd) * exp(-far * .1); normal = normalize(normal + (viewMatrix * vec4(rg.x, 0., rg.y, 0.)).xyz);`)
      .replace('#include <opaque_fragment>', `{ vec3 N = inverseTransformDirection(normal, viewMatrix), E = normalize(cameraPosition - vW); float F = .02 + .98 * pow(1. - clamp(dot(N, E), 0., 1.), 5.); vec4 r4 = mM * vec4(vW, 1.); vec2 uv0 = r4.xy / r4.w + N.xz * mix(vec2(.05, .1), vec2(.07, .16), pd); float sp = mix(.13, .002, pd), lo = mix(3.2, .0, pd); vec3 sum = vec3(0); float ws = 0.;
          for (int i = 0; i < 14; i++) { float k = (float(i) + .5) / 7. - 1., w = exp(-k * k * 2.2); sum += min(textureLod(mir, uv0 + vec2(0., k * sp), lo).rgb, vec3(30.)) * w; ws += w; }
          outgoingLight += sum / ws * mix(.16 + .9 * F, .32 + 1.3 * F, pd); }
        #include <opaque_fragment>`);
    };
    roadMesh = new THREE.Mesh(new THREE.PlaneGeometry(size, size), m); const uv = roadMesh.geometry.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * size / tile, uv.getY(i) * size / tile);
    roadMesh.rotation.x = -Math.PI / 2; roadMesh.receiveShadow = true; scene.add(roadMesh); return roadMesh;
  }

  // ---- rain, drips, splashes, steam: placed by number and t only ----
  const floater = (count, vs, fs, un = {}, blending = THREE.AdditiveBlending) => {
    const g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3)); g.setIndex([0, 1, 2, 0, 2, 3]); g.setAttribute('id', new THREE.InstancedBufferAttribute(Float32Array.from({ length: count }, (_, i) => i), 1)); g.instanceCount = count;
    const o = new THREE.Mesh(g, new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, transparent: true, depthWrite: false, blending, side: THREE.DoubleSide, uniforms: { ...air, ...un }, vertexShader: `in float id; out vec2 q; out vec3 L; out float A; flat out float I; uniform float uT, px; ${NOISE} ${AIR} ${DRY}\n${vs}`, fragmentShader: `precision highp float; in vec2 q; in vec3 L; in float A; flat in float I; out vec4 o; uniform float uT; ${NOISE}\n${fs}` }));
    o.frustumCulled = false; scene.add(o); floaters.push(o); return o;
  };
  function rain({ amount = 1, area = [9, 6, 11], drops = true } = {}) {
    if (!has('rain')) return; const [ax, ay, az] = area, vel = { value: V(...wind) }, ar = { value: V(ax, ay, az) }, sh = { value: shutter };
    const r = floater(Math.round(9000 * amount), `uniform vec3 vel, ar; uniform float sh; void main(){ vec3 s = vec3(h1(vec2(id, 1.)), h1(vec2(id, 2.)), h1(vec2(id, 3.))), v = vel * (.85 + .3 * h1(vec2(id, 4.))); float life = ar.y / -v.y, k = uT / life + s.y, n = floor(k), a = k - n; vec3 P = vec3((h1(vec2(id, n + 11.)) - .5) * ar.x, ar.y * (1. - a), (h1(vec2(id, n + 23.)) - .5) * ar.z); P.xz += v.xz * life * (a - 1.); P += vec3(eye.x, 0., eye.z - ar.z * .5 + .3);
        vec3 D = v * sh * (.7 + .6 * s.z); vec3 w = P - eye; float dist = length(w); vec3 side = normalize(cross(D, w)); float wd = max(.0011 + .0009 * s.x, px * dist * .55); q = position.xy; I = id; float ok = P.y > cover(P) ? 1. : 0.; A = ok * clamp(.0016 / wd, .15, 1.) * smoothstep(.25, 1.1, dist); L = airLight(P, 5.); gl_Position = projectionMatrix * viewMatrix * vec4(P + D * position.y * .5 + side * wd * position.x, 1.); }`,
      'void main(){ float e = (1. - q.x * q.x) * (1. - q.y * q.y * q.y * q.y); o = vec4(L * e * A * .12, 1.); }', { vel, ar, sh }); r.userData.noMirror = true;
    if (drops) { const s = floater(Math.round(1300 * amount), `void main(){ float T = .28 + .1 * h1(vec2(id, 5.)), k = uT / T + h1(vec2(id, 6.)), n = floor(k), a = k - n; vec3 P = vec3((h1(vec2(id, n + 31.)) - .5) * 8., 0., eye.z - .8 - 8. * pow(h1(vec2(id, n + 47.)), 1.5)); P.x += eye.x; float y = cover(P); P.y = max(y, 0.) + .002; float sz = .022 + .03 * h1(vec2(id, n + 3.)); vec3 R = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]); q = vec2(position.x, position.y * .5 + .5); I = h1(vec2(id, n)); A = a; L = airLight(P + vec3(0., .03, 0.), 3.); gl_Position = projectionMatrix * viewMatrix * vec4(P + R * position.x * sz * 1.5 + vec3(0., 1., 0.) * q.y * sz * 1.7, 1.); }`,
      // a little crown: drops thrown up and out, falling back, and a flat ring
      `void main(){ float s = 0.; for (int i = 0; i < 7; i++) { float h = h1(vec2(I * 91., float(i))), v = (float(i) - 3.) / 3.6 + (h - .5) * .2; vec2 c = vec2(v * A * (1.1 + .4 * h), (1.5 + 1.1 * h) * A * (1.15 - A) * (1. - .45 * v * v)); float d = length((q - c) * vec2(1., 1.1)); s += 1. - smoothstep(0., .085 * (1.15 - A), d); } float ring = abs(length(vec2(q.x, q.y * 5.)) - A * .95); s += (1. - smoothstep(0., .1, ring)) * .5 * (1. - A); o = vec4(L * s * (1. - A) * .5, 1.); }`); s.userData.noMirror = true; }
  }
  // water running off a roof edge, from a to b
  const drip = (a, b, count = 46) => has('rain') && (floater(count, `uniform vec3 pa, pb; void main(){ float f = h1(vec2(id, 1.)), hold = .15 + .8 * h1(vec2(id, 2.)), fall = sqrt(2. * pa.y / 9.81), T = fall + hold, k = uT / T + h1(vec2(id, 3.)), n = floor(k), t = (k - n) * T - hold; vec3 P = mix(pa, pb, floor(f * 40.) / 40. + .004 * h1(vec2(id, n))); float s = max(t, 0.); P.y -= 4.905 * s * s; float len = max(.006, 9.81 * s * ${(shutter * .6).toFixed(5)}); vec3 w = P - eye, D = vec3(0., 1., 0.), side = normalize(cross(D, w)); float wd = max(.0028, px * length(w) * .7); q = position.xy; I = id; A = 1.; L = airLight(P, 6.); gl_Position = projectionMatrix * viewMatrix * vec4(P + D * len * position.y + side * wd * position.x, 1.); }`,
    'void main(){ float e = (1. - q.x * q.x) * (1. - q.y * q.y); o = vec4(L * e * .55, 1.); }', { pa: { value: V(...a) }, pb: { value: V(...b) } }).userData.noMirror = true);
  const steam = ([x, y, z], { height = 1, size = 0.16, count = 26, life = 3.2, amount = 1, spread = 0.03, drift = [0.12, 0.03] } = {}) => has('steam') && floater(count, `uniform vec3 src; uniform vec4 sp; uniform vec2 dr; uniform float spread; void main(){ float k = uT / sp.z + id / sp.w, n = floor(k), a = k - n, r1 = h1(vec2(id, n + 1.)), r2 = h1(vec2(id, n + 2.)); float up = pow(a, .78); vec3 P = src + vec3((r1 - .5) * spread * 2., up * sp.x, (r2 - .5) * spread * 2.); P.xz += dr * a * a * sp.x * 1.6 + vec2(sin(uT * .9 + a * 5. + r1 * 2.), cos(uT * .7 + a * 4.)) * .07 * a * sp.x; float sz = sp.y * (.3 + 1.5 * a), ro = (r1 - .5) * 5. + uT * (r2 - .5) * .5;
      vec3 R = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]), U = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]); vec2 p = mat2(cos(ro), sin(ro), -sin(ro), cos(ro)) * position.xy; q = position.xy; I = id + n * 7.; A = smoothstep(0., .1, a) * pow(1. - a, 1.5); L = airLight(P, 2.2); gl_Position = projectionMatrix * viewMatrix * vec4(P + (R * p.x + U * p.y) * sz, 1.); }`,
    `uniform float am; void main(){ float r = dot(q, q); if (r > 1.) discard; vec2 p = q * .6 + h2(vec2(I, 3.)) * 9. + vec2(0., -uT * .12); float f = fbm(p * .035, vec2(64)); f = smoothstep(.3, .78, fbm(p * .035 + f * .022, vec2(64)) + .12 * (1. - r)); float a = f * (1. - r) * (1. - r) * A * am; o = vec4(L * a * .5, a * .35); }`,
    { src: { value: V(x, y, z) }, sp: { value: new THREE.Vector4(height, size, life, count) }, dr: { value: new THREE.Vector2(...drift) }, spread: { value: spread }, am: { value: amount } }, THREE.CustomBlending);

  // fog lying low over the ground, lit by the lamps and drifting with the wind: height = where it has thinned out (metres)
  const fogLow = { value: new THREE.Vector4(0, .5, .18, .05) }; const mist = ({ amount = 1, height = .5, drift = [.18, .05] } = {}) => { if (has('mist')) fogLow.value.set(amount, height, ...drift); };
  // a pane of glass that mirrors what is in front of it, live (one or two a scene: each draws the scene again at half size)
  function pane(w, h, { tint = '#0c1413', see = .75, drops = wetness > 0 ? 1 : 0, strength = 1 } = {}) {
    const g = new THREE.PlaneGeometry(w, h); if (!has('mirror')) return new THREE.Mesh(g, glass());
    const o = new Reflector(g, { textureWidth: W >> 1, textureHeight: H >> 1, multisample: 0, clipBias: .003, shader: { name: 'pane', uniforms: { color: { value: null }, tDiffuse: { value: null }, textureMatrix: { value: null } },
      vertexShader: 'uniform mat4 textureMatrix; varying vec4 vR; varying vec3 vP, vE; varying vec2 vS; void main(){ vR = textureMatrix * vec4(position, 1.); vS = position.xy; vE = (inverse(modelMatrix) * vec4(cameraPosition, 1.)).xyz; vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
      fragmentShader: `varying vec4 vR; varying vec3 vP, vE; varying vec2 vS; uniform sampler2D tDiffuse; uniform vec3 tint; uniform float see, dropK, k, uT; ${NOISE} ${DROPS}
        void main(){ vec3 e = normalize(vE - vP); float F = .05 + .95 * pow(1. - clamp(e.z, 0., 1.), 5.); vec3 b = vec3(0.); if (dropK > .5) { b = runs(vS + 7., 24., uT); if (b.z < .05) b = beads(vS + 4., 60., .45, .42); } vec2 uv = vR.xy / vR.w + b.xy * b.z * .05; vec3 r = texture2D(tDiffuse, uv).rgb; float smear = .012 * fbm(vS * .7, vec2(16)); float a = mix(1. - see, .25, b.z * .3); gl_FragColor = vec4(min(r, vec3(20.)) * (F * 1.6 + .03 + b.z * .12) * k + tint * a + smear, clamp(a + F * .6, 0., 1.)); }` } });
    Object.assign(o.material.uniforms, { tint: { value: C(tint) }, see: { value: see }, dropK: { value: drops }, k: { value: strength }, uT: time }); Object.assign(o.material, { transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor });
    const look2 = o.onBeforeRender; let busy = false; o.onBeforeRender = (...a) => { if (busy || a[2] === mCam) return; busy = true; const hid = floaters.filter(f => f.visible && f.userData.noMirror); for (const f of hid) f.visible = false; look2.apply(o, a); for (const f of hid) f.visible = true; busy = false; }; o.userData.pane = true; return o;
  }
  // the sun, from a direction; range: half the width of the area that gets sharp shadows (metres around `to`)
  let sunL = null; function sun(dir = [4, 7, 3], { to = [0, 0, 0], color = '#fff0d8', power = 4.2, range = 9, soft = .035 } = {}) {
    const d = V(...dir).normalize(), l = sunL = new THREE.DirectionalLight(color, power); l.target.position.set(...to); l.position.copy(l.target.position).addScaledVector(d, 40); l.castShadow = true; l.shadow.mapSize.set(4096, 4096); Object.assign(l.shadow.camera, { left: -range, right: range, top: range, bottom: -range, near: 1, far: 80 }); l.shadow.bias = -.0004; l.shadow.normalBias = .012; l.userData = { d, soft }; scene.add(l, l.target); return l;
  }
  // indoors: light that has bounced off the walls. Call it last; it photographs the room from (x, y, z), twice
  function ambient(x, y, z, k = 1) { const hide = [...floaters]; scene.traverse(o => { if (o.userData.pane) hide.push(o); }); for (const f of hide) f.visible = false; scene.environmentIntensity = .35 * k; for (let i = 0; i < 2; i++) { const pm = new THREE.PMREMGenerator(renderer), e = pm.fromScene(scene, .04, .05, 60, { position: V(x, y, z), size: 256 }).texture; scene.environment = e; scene.environmentIntensity = k; pm.dispose(); } for (const f of hide) f.visible = true; }
  const winK = { value: 0 }; const rainyWindow = (amount = 1) => { winK.value = has('drops') ? amount : 0; };

  // ---------- drawing a frame ----------
  let N = samples, rayLamp = null; const rt = (w, h, o = {}) => new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, depthBuffer: false, ...o });
  const one = rt(W, H, { depthBuffer: true, depthTexture: new THREE.DepthTexture(W, H, THREE.FloatType) }), sum = rt(W, H), lens = rt(W, H), sh = rt(W >> 2, H >> 2);
  const pass = (fs, un, more = {}) => new FullScreenQuad(new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: QUAD, fragmentShader: 'precision highp float; in vec2 u; out vec4 o;\n' + fs, uniforms: un, depthTest: false, depthWrite: false, ...more }));
  const inv = new THREE.Matrix4(), cones = { value: [0, 1].map(() => new THREE.Vector4(0, 0, 0, 0)) }, coneP = { value: [V(0, -99, 0), V(0, -99, 0)] }, coneC = { value: [V(0, 0, 0), V(0, 0, 0)] };
  // haze: light caught by the humid air between the lens and the surface; round lamps have an exact formula, beams are stepped through
  const addQ = pass(`uniform sampler2D a, z; uniform mat4 inv; uniform vec3 eye, lp[8], lc[8], fog, cp[2], cc[2]; uniform vec4 cn[2], ml; uniform vec3 ma; uniform float k, dens, j, ao, tt; ${NOISE}
    vec3 at(vec2 v){ vec4 q = inv * vec4(vec3(v, texture(z, v).r) * 2. - 1., 1.); return q.xyz / q.w; }
    void main(){ vec3 c = min(texture(a, u).rgb, vec3(40.)); float d = texture(z, u).r; vec4 p = inv * vec4(vec3(u, d) * 2. - 1., 1.); vec3 P = p.xyz / p.w, r = P - eye; float T = min(length(r), 45.); r = normalize(r); float ign = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715))) + j);
      if (ao > 0. && d < 1.) { vec2 e = 1. / vec2(textureSize(z, 0)); vec3 dx = at(u + vec2(e.x, 0.)) - P, dx2 = P - at(u - vec2(e.x, 0.)), dy = at(u + vec2(0., e.y)) - P, dy2 = P - at(u - vec2(0., e.y)); vec3 n = normalize(cross(dot(dx, dx) < dot(dx2, dx2) ? dx : dx2, dot(dy, dy) < dot(dy2, dy2) ? dy : dy2)); float s = 0., R = .24 / max(T, .3); for (int i = 0; i < 12; i++) { float f = (float(i) + ign) / 12., g = (float(i) + ign) * 2.39996 + j * 6.283; vec3 v = at(clamp(u + vec2(cos(g), sin(g) * e.y / e.x) * f * f * R, 0., 1.)) - P; float q = dot(v, v); s += max(dot(v, n) - .012 * T * .4, 0.) / (q + .004) * max(0., 1. - q / .05) * .05; } c *= mix(1., max(.25, 1. - s), ao); }
      if (dens > 0.) { vec3 s = vec3(0); for (int i = 0; i < 8; i++) { vec3 w = eye - lp[i]; float b = dot(r, w), h = 1. / sqrt(max(dot(w, w) - b * b, .004)); s += lc[i] * h * (atan((T + b) * h) - atan(b * h)); }
        float st = min(T, 9.) / 14., n = ign;
        for (int i = 0; i < 2; i++) if (cn[i].w > 0.) for (int m = 0; m < 14; m++) { vec3 w = eye + r * st * (float(m) + n) - cp[i]; float q = dot(w, w) + .02, ca = dot(w / sqrt(q), cn[i].xyz); s += cc[i] / q * smoothstep(cn[i].w, mix(cn[i].w, 1., .6), ca) * st * 2.2; }
        if (ml.x > 0.) { float a = (ml.y * 1.6 - eye.y) / r.y, t0 = 0., t1 = min(T, 22.); if (r.y < 0.) t0 = max(t0, a); else if (eye.y < ml.y * 1.6) t1 = min(t1, a); else t1 = 0.; if (t1 > t0) { float dt = (t1 - t0) / 12., tr = 1.; vec3 m = vec3(0.); for (int i = 0; i < 12; i++) { vec3 w = eye + r * (t0 + dt * (float(i) + ign)); vec2 h = (w.xz - ml.zw * tt) * .45 + w.y * .3; float n = vn(h + 50., vec2(256)) * .6 + vn(h * 2.3 + 9. + tt * .05, vec2(256)) * .4; float de = ml.x * exp(-max(w.y, 0.) / ml.y * 2.2) * smoothstep(.3, .7, n) * .9; vec3 L = ma; for (int q = 0; q < 8; q++) { vec3 y = lp[q] - w; L += lc[q] / (dot(y, y) + .15) * .05; } float al = 1. - exp(-de * dt); m += tr * al * L; tr *= 1. - al; } c = c * tr + m; } }
        float f = exp(-dens * T); c = c * f + fog * (1. - f) + s * dens * .045; }
      o = vec4(c * k, k); }`, { a: { value: one.texture }, z: { value: one.depthTexture }, inv: { value: inv }, eye: air.eye, lp: air.lp, lc: air.lc, fog: { value: when === 'night' ? C(cold).multiplyScalar(0.05) : when === 'day' ? C('#c9d3da') : C('#3a352c') }, ml: fogLow, ma: { value: C(cold).multiplyScalar(when === 'night' ? .16 : .8) }, ao: { value: has('ao') ? ao : 0 }, tt: time, cp: coneP, cc: coneC, cn: cones, k: { value: 1 }, dens: { value: has('haze') ? haze : 0 }, j: { value: 0 } },
    { transparent: true, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneFactor });
  const dofQ = pass(`uniform sampler2D a, z; uniform float fo, ap, nr, fr, sy, bR; float dist(vec2 p){ float d = texture(z, p).r * 2. - 1.; return 2. * nr * fr / (fr + nr - d * (fr - nr)); } float coc(float d){ return clamp(ap * abs(d - fo) / d, 0., 1.); }
    void main(){ float d0 = dist(u), c0 = coc(d0), R = bR; vec3 s = texture(a, u).rgb; float w = 1.; for (int i = 1; i < 44; i++) { float f = sqrt(float(i) / 44.), g = float(i) * 2.39996; vec2 p = u + vec2(cos(g), sin(g)) * f * R * vec2(1., sy); float d = dist(p), c = d > d0 ? min(coc(d), c0) : coc(d); float k = smoothstep(f - .12, f + .12, c); s += texture(a, p).rgb * k; w += k; } o = vec4(s / w, 1.); }`,
    { a: { value: sum.texture }, z: { value: one.depthTexture }, fo: { value: 5 }, ap: { value: aperture }, nr: { value: 0.1 }, fr: { value: 120 }, sy: { value: W / H }, bR: { value: blur } });
  const rayQ = pass(`uniform sampler2D a; uniform vec2 s; uniform float j; void main(){ vec3 c = vec3(0); vec2 d = (s - u) / 52.; vec2 p = u + d * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715)))); float w = 1.; for (int i = 0; i < 52; i++) { vec3 k = texture(a, clamp(p, 0., 1.)).rgb; c += max(min(k, vec3(6.)) - .7, 0.) * w; w *= .962; p += d; } o = vec4(c / 52., 1.); }`, { a: { value: sum.texture }, s: { value: new THREE.Vector2(.5, .7) }, j: { value: 0 } });
  const outQ = pass(`uniform sampler2D a, b, r; uniform float ex, gr, ry, t, win, asp; ${NOISE} ${DROPS} vec3 aces(vec3 x){ x = mat3(.59719, .076, .0284, .35458, .90834, .13383, .04823, .01566, .83777) * x; x = (x * (x + .0245786) - .000090537) / (x * (.983729 * x + .432951) + .238081); return clamp(mat3(1.60475, -.10208, -.00327, -.53108, 1.10813, -.07276, -.07367, -.00605, 1.07602) * x, 0., 1.); }
    void main(){ vec2 c = u - .5; vec3 k = texture(a, u).rgb; if (gr > .5) { k.r = texture(a, u + c * dot(c, c) * .006).r; k.b = texture(a, u - c * dot(c, c) * .006).b; } if (win > 0.) { vec2 p = vec2(u.x, u.y * asp); vec3 d = runs(p * .55 + 2., 13., t); d.xy *= .8; if (d.z < .6) { vec3 e = beads(p + 5., 17., 1. - .5 * win, .36); if (e.z < .05) e = beads(p + 2., 46., 1. - .6 * win, .4); if (e.z > d.z) d = e; } vec3 f = texture(b, clamp(u - d.xy * vec2(.085, .07), 0., 1.)).rgb; float rim = smoothstep(.55, 1.05, length(d.xy)); k = mix(k * .96 + .004, f * (1.12 - .75 * rim) + vec3(.9, 1., 1.) * .035 * max(0., d.y), smoothstep(.3, .8, d.z)); } k += texture(r, u).rgb * ry; k *= ex;
      if (gr > .5) { k *= 1. - dot(c, c) * (gr > 1.5 ? .4 : .75); k = aces(k * (gr > 1.5 ? 1.15 : 1.4)); float l = dot(k, vec3(.2126, .7152, .0722)); k = mix(vec3(l), k, 1.12); k += (gr > 1.5 ? vec3(-.004, .001, .006) : vec3(-.016, .012, .026)) * (1. - smoothstep(0., .35, l)); k *= mix(vec3(1.), gr > 1.5 ? vec3(1.02, 1., .965) : vec3(1.05, 1., .9), smoothstep(.3, .85, l)); k = max(k, 0.); } else k = clamp(k, 0., 1.);
      k = mix(k * 12.92, 1.055 * pow(max(k, .0031308), vec3(1. / 2.4)) - .055, step(.0031308, k)); k += (fract(52.9829189 * fract(dot(gl_FragCoord.xy + fract(t * 7.13) * 91., vec2(.06711056, .00583715)))) - .5) * (gr > .5 ? .014 : .004); o = vec4(k, 1.); }`,
    { a: { value: sum.texture }, r: { value: sh.texture }, ex: { value: exposure }, b: { value: sum.texture }, win: winK, asp: { value: H / W }, gr: { value: has('grade') ? (when === 'night' ? 1 : 2) : 0 }, ry: { value: has('rays') ? rays : 0 }, t: time });
  const bl = has('bloom') ? new UnrealBloomPass(new THREE.Vector2(W / 2, H / 2), bloom, 0.75, 1.1) : null;

  let move = () => {}, first = true; const keep = [], tmp = V(0, 0, 0), ndc = V(0, 0, 0);
  function mirror() {
    const p = tmp.setFromMatrixPosition(camera.matrixWorld), e = camera.matrixWorld.elements; mCam.position.set(p.x, -p.y, p.z); mCam.up.set(e[4], -e[5], e[6]); mCam.lookAt(p.x - e[8], -(p.y - e[9]), p.z - e[10]); mCam.projectionMatrix.copy(camera.projectionMatrix); mCam.projectionMatrixInverse.copy(camera.projectionMatrixInverse); mCam.updateMatrixWorld();
    mM.set(.5, 0, 0, .5, 0, .5, 0, .5, 0, 0, .5, .5, 0, 0, 0, 1).multiply(mCam.projectionMatrix).multiply(mCam.matrixWorldInverse);
    keep.length = 0; for (const o of [roadMesh, ...floaters.filter(f => f.userData.noMirror)]) if (o && o.visible) { keep.push(o); o.visible = false; } const eye = air.eye.value.clone(); air.eye.value.copy(mCam.position); renderer.setRenderTarget(mir); renderer.clear(); renderer.render(scene, mCam); air.eye.value.copy(eye); for (const o of keep) o.visible = true;
  }
  function draw(t) {
    time.value = t; renderer.setRenderTarget(sum); renderer.setClearColor(0, 0); renderer.clear(); const spots = lamps.filter(l => l.light?.isSpotLight), base = spots.map(l => l.light.position.clone());
    const sb = sunL?.position.clone();
    for (let i = 0; i < N; i++) {
      if (sunL && N > 1) { const a = halton(i + 1, 5) * 6.283, r = Math.sqrt((i + .5) / N) * sunL.userData.soft * 40; sunL.position.set(sb.x + Math.cos(a) * r, sb.y, sb.z + Math.sin(a) * r); }
      move(t + (N > 1 ? (i / N) * shutter : 0)); camera.lookAt(look); if (N > 1) camera.setViewOffset(W, H, halton(i + 1, 2) - .5, halton(i + 1, 3) - .5, W, H); camera.updateProjectionMatrix(); scene.updateMatrixWorld(); camera.updateMatrixWorld(); air.eye.value.setFromMatrixPosition(camera.matrixWorld); air.px.value = 2 * Math.tan(camera.fov * Math.PI / 360) / H;
      const top = [...lamps].sort((a, b) => b.color.r + b.color.b - a.color.r - a.color.b).slice(0, 8); top.forEach((l, k) => { const f = l.light ? l.light.intensity / (l.light.userData.i0 ??= l.light.intensity) : 1; air.lp.value[k].copy(l.pos); air.lc.value[k].set(l.color.r, l.color.g, l.color.b).multiplyScalar(f); });
      let c = 0; for (const l of spots) if (c < 2 && l.light.userData.beam) { const d = l.light.target.position.clone().sub(l.light.position).normalize(); cones.value[c].set(d.x, d.y, d.z, Math.cos(l.light.angle)); coneP.value[c].copy(l.light.position); const s = l.light.color, w = l.light.userData.beam; coneC.value[c].set(s.r, s.g, s.b).multiplyScalar(w * l.light.intensity); c++; }
      spots.forEach((l, k) => { const a = halton(i + 1, 5) * 6.283, r = Math.sqrt((i + .5) / N) * l.light.userData.size; if (N > 1) l.light.position.set(base[k].x + Math.cos(a) * r, base[k].y, base[k].z + Math.sin(a) * r); l.light.updateMatrixWorld(); });
      renderer.shadowMap.autoUpdate = true; if (mir && roadMesh) { mirror(); renderer.shadowMap.autoUpdate = false; } renderer.setRenderTarget(one); renderer.clear(); renderer.render(scene, camera); renderer.shadowMap.autoUpdate = true; spots.forEach((l, k) => l.light.position.copy(base[k]));
      const un = addQ.material.uniforms; un.k.value = 1 / N; un.j.value = halton(i + 1, 2); inv.copy(camera.matrixWorld).multiply(camera.projectionMatrixInverse); renderer.autoClear = false; renderer.setRenderTarget(sum); addQ.render(renderer); renderer.autoClear = true;
    }
    if (sunL) sunL.position.copy(sb); camera.clearViewOffset(); let src = sum;
    if (has('dof') && aperture > 0) { const un = dofQ.material.uniforms; un.fo.value = focus ?? camera.position.distanceTo(look); un.fr.value = camera.far; un.nr.value = camera.near; renderer.setRenderTarget(lens); dofQ.render(renderer); src = lens; }
    if (has('rays') && rayLamp) { ndc.copy(rayLamp).project(camera); rayQ.material.uniforms.a.value = src.texture; rayQ.material.uniforms.s.value.set(ndc.x * .5 + .5, ndc.y * .5 + .5); renderer.setRenderTarget(sh); rayQ.render(renderer); }
    if (bl) { bl.render(renderer, null, src, 0, false); } outQ.material.uniforms.a.value = src.texture; renderer.setRenderTarget(null); outQ.render(renderer);
  }
  // what shiny things see: the finished scene around them, photographed once
  function surroundings(x, y, z) { const pm = new THREE.PMREMGenerator(renderer), hide = floaters.filter(f => f.visible); for (const f of hide) f.visible = false; if (roadMesh) roadMesh.visible = false; scene.updateMatrixWorld(); const e = pm.fromScene(scene, 0, 0.05, 60, { position: V(x, y, z), size: 512 }).texture; for (const f of hide) f.visible = true; if (roadMesh) roadMesh.visible = true; pm.dispose();
    scene.traverse(o => { const m = o.material; if (m && m.isMeshStandardMaterial && (m.userData.shiny || m.metalness === 1 && m.metalnessMap || m.clearcoat)) { m.envMap = e; m.envMapIntensity = Math.max(m.envMapIntensity, 1.2); } }); }
  const api = { THREE, renderer, scene, camera, look, has, mat, glow, glass, mesh, box, tube, bar, lathe, turned, cut, group, at, wheel, bulb, spot, sign, road, rain, drip, steam, lamp, surroundings, soak, mist, pane, sun, ambient, rainyWindow,
    add: (...o) => { scene.add(...o); scene.updateMatrixWorld(); for (const x of o) x.traverse(c => c.userData.attach?.()); return o[0]; },
    roof: (x0, x1, z0, z1, y) => { const i = dry.length; if (i < 4) { dry.push(1); air.dry.value[i].set(x0, x1, z0, z1); air.dryY.value[i] = y; } },       // no rain under here; drops splash on top
    shafts: (x, y, z) => { rayLamp = V(x, y, z); },                                      // rays of light spread from this lamp
    start(fn) {
      if (fn) move = fn; { const c = C(cold); air.amb.value.set(c.r, c.g, c.b).multiplyScalar(0.05); } for (const f of floaters) if (f.material.blending === THREE.CustomBlending) { f.material.blendSrc = THREE.OneFactor; f.material.blendDst = THREE.OneMinusSrcAlphaFactor; }
      window.renderAt = draw; window.setSamples = k => { N = k; }; window.capture = 'video'; draw(+q.get('t') || 0); first = false; window.sceneReady = true; } };
  return api;
}
