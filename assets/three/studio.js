// studio.js: realistic light for a three.js page: soft shadows, darker contact edges, reflections, smooth outlines.
//
//   import { studio } from 'studio';                 // importmap: "studio": "__STUDIO__"  (three-render.mjs fills it in)
//   const draw = studio({ renderer, scene, camera, W, H, on: q.get('light') === 'studio', bg: q.get('bg') });
//   window.renderAt = t => { …move things…; draw(); };      // instead of renderer.render(scene, camera)
//
// With on: false, draw() is a plain render, so one page can offer both (--set light=studio).
//
// How: every frame is drawn many times and averaged. Each time the main light stands a little elsewhere on a large lamp
// (soft shadows that are sharp at the contact and wide further off), a sky light shines from another direction (corners
// and the ground under things get darker) and the camera moves by less than a pixel (smooth outlines). The positions are
// fixed, so the same t always gives the same frame, without noise or flicker.
//
// Options:  samples 32 (16 for a quick look, 64 for a large still) · softness 0.14 (size of the lamp) · key 2.5 (lamp) · sky 0.75
//   (fill light; less = more relief) · env 0.3 (reflections; 0.6 for metal and glass) · floor: y (an invisible ground that only shows shadows) · floorDark 0.5 · tone: false (keep the page's own)
// Per object:  userData.shadow = false (casts none) · userData.ground = true (a big floor or wall: receives, never casts)
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

const halton = (i, b) => { let f = 1, r = 0; for (; i > 0; i = Math.floor(i / b)) { f /= b; r += f * (i % b); } return r; };
const QUAD = 'varying vec2 u; void main(){ u = uv; gl_Position = vec4(position.xy, 0., 1.); }';

export function studio({ renderer, scene, camera, W, H, on = true, bg = null, samples = 32, softness = 0.14, key = 2.5, sky = 0.75, env = 0.3, floor = null, floorDark = 0.5, tone = true }) {
  if (!on) return () => renderer.render(scene, camera);
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap;
  if (tone) { renderer.toneMapping = THREE.NeutralToneMapping; renderer.toneMappingExposure = 1; }   // keeps brand colours true
  if (!scene.environment) {
    const pm = new THREE.PMREMGenerator(renderer); scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture; scene.environmentIntensity = env; pm.dispose();
  }
  // the page's brightest directional light is the lamp; its flat ambient light gives way to the sky, which casts shadows
  const lights = []; scene.traverse(o => { if (o.isDirectionalLight) lights.push(o); if (o.isAmbientLight || o.isHemisphereLight) o.intensity *= 0.15; });
  let lamp = lights.sort((a, b) => b.intensity - a.intensity)[0];
  if (!lamp) { lamp = new THREE.DirectionalLight('#fff', 2.4); lamp.position.set(-5, 7, 5); scene.add(lamp); }
  for (const l of lights) if (l !== lamp) l.intensity *= 0.5 * key / lamp.intensity;      // rim and fill lights keep their share
  lamp.intensity = key;
  const dir = lamp.position.clone().sub(lamp.target.position).normalize();
  const dome = new THREE.DirectionalLight('#fff', sky); scene.add(dome, dome.target, lamp.target);
  for (const [l, px] of [[lamp, 2048], [dome, 1024]]) { l.castShadow = true; l.shadow.mapSize.set(px, px); l.shadow.radius = 1.5; l.shadow.bias = -0.0004; }
  if (floor != null) {
    const g = new THREE.Mesh(new THREE.PlaneGeometry(200, 200), new THREE.ShadowMaterial({ opacity: floorDark }));
    g.rotation.x = -Math.PI / 2; g.position.y = floor; g.userData.ground = true; scene.add(g);
  }

  const rt = (type, depthBuffer) => new THREE.WebGLRenderTarget(W, H, { type, depthBuffer, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
  const one = rt(THREE.HalfFloatType, true), sum = rt(THREE.FloatType, false);     // no MSAA: the shifted passes smooth the edges
  const addMat = new THREE.ShaderMaterial({ uniforms: { a: { value: one.texture }, k: { value: 1 / samples } }, vertexShader: QUAD,
    fragmentShader: 'uniform sampler2D a; uniform float k; varying vec2 u; void main(){ gl_FragColor = min(texture2D(a, u), vec4(20.)) * k; }',
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneFactor, depthTest: false, depthWrite: false, transparent: true });
  // the page colour is laid under the finished picture untouched, so a clip on the paper colour has no visible edge
  const under = new THREE.Color(); if (bg) under.setStyle('#' + String(bg).replace(/^#/, ''), THREE.LinearSRGBColorSpace);
  const outMat = new THREE.ShaderMaterial({ uniforms: { a: { value: sum.texture }, bg: { value: under }, solid: { value: bg ? 1 : 0 } }, vertexShader: QUAD,
    fragmentShader: `uniform sampler2D a; uniform vec3 bg; uniform float solid; varying vec2 u;
      float grain(vec2 p){ return fract(52.9829189 * fract(dot(p, vec2(.06711056, .00583715)))) - .5; }
      void main(){ vec4 c = texture2D(a, u); float al = clamp(c.a, 0., 1.);
        gl_FragColor = vec4(al > 0. ? c.rgb / al : vec3(0.), 1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        vec3 col = gl_FragColor.rgb + (al > 0. ? grain(gl_FragCoord.xy) / 255. : 0.);
        gl_FragColor = solid > .5 ? vec4(mix(bg, col, al), 1.) : vec4(col * al, al); }`,
    blending: THREE.NoBlending, depthTest: false, depthWrite: false });
  const addQ = new FullScreenQuad(addMat), outQ = new FullScreenQuad(outMat);

  const up = new THREE.Vector3(0, 1, 0), X = new THREE.Vector3(), Y = new THREE.Vector3(), c = new THREE.Vector3(), box = new THREE.Box3(), b1 = new THREE.Box3(), d = new THREE.Vector3(), ball = new THREE.Sphere();
  X.crossVectors(Math.abs(dir.y) > 0.99 ? new THREE.Vector3(1, 0, 0) : up, dir).normalize(); Y.crossVectors(dir, X);
  const aim = (l, v) => { l.target.position.copy(c); l.position.copy(c).addScaledVector(v, ball.radius * 2.5); l.target.updateMatrixWorld(); l.updateMatrixWorld(); };
  return () => {
    scene.updateMatrixWorld(); box.makeEmpty();
    scene.traverseVisible(o => {
      if (!o.isMesh) return; const m = Array.isArray(o.material) ? o.material[0] : o.material;
      const plain = m.isMeshBasicMaterial || m.side === THREE.BackSide || (m.transparent && m.opacity < 0.6);
      o.receiveShadow = !plain || !!m.isShadowMaterial; o.castShadow = !plain && !o.userData.ground && o.userData.shadow !== false;
      if (!o.castShadow) return; if (m.shadowSide == null) m.shadowSide = THREE.DoubleSide;     // or light leaks in where things touch
      if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
      box.union(b1.copy(o.geometry.boundingBox).applyMatrix4(o.matrixWorld));
    });
    if (box.isEmpty()) box.set(new THREE.Vector3(-1, -1, -1), new THREE.Vector3(1, 1, 1));
    box.getBoundingSphere(ball); c.copy(ball.center); const r = ball.radius * 1.05;
    for (const l of [lamp, dome]) { const s = l.shadow.camera; s.left = s.bottom = -r; s.right = s.top = r; s.near = ball.radius * 0.4; s.far = ball.radius * 5; s.updateProjectionMatrix(); l.shadow.normalBias = r * 0.0015; }
    const clear = renderer.getClearAlpha(); renderer.setClearAlpha(0);
    renderer.setRenderTarget(sum); renderer.clear();
    for (let i = 0; i < samples; i++) {
      const a = 2 * Math.PI * halton(i + 1, 3), q = Math.sqrt((i + 0.5) / samples) * softness;          // a spot on the lamp
      aim(lamp, d.copy(dir).addScaledVector(X, Math.cos(a) * q).addScaledVector(Y, Math.sin(a) * q).normalize());
      const z = Math.sqrt(1 - halton(i + 1, 2) * 0.96), h = 2 * Math.PI * halton(i + 1, 5), s = Math.sqrt(1 - z * z);   // a spot in the sky
      aim(dome, d.set(Math.cos(h) * s, z, Math.sin(h) * s));
      camera.setViewOffset(W, H, halton(i + 1, 2) - 0.5, halton(i + 1, 3) - 0.5, W, H);
      renderer.setRenderTarget(one); renderer.clear(); renderer.render(scene, camera);
      const auto = renderer.autoClear; renderer.autoClear = false; renderer.setRenderTarget(sum); addQ.render(renderer); renderer.autoClear = auto;
    }
    camera.clearViewOffset(); renderer.setRenderTarget(null); outQ.render(renderer);
    renderer.setClearAlpha(clear);
  };
}
