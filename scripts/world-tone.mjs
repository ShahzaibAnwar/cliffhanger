// Is a world light? Red accent lines and white captions get hard to read on a light sea, a desert or a salt flat.
// The top colours here copy WORLDS in engine/engine.js (keep them in step when a preset changes).
const TOP = { deep: '#2a7f99', shallow: '#63bccb', abyss: '#0b2532', space: '#0d1230', night: '#16264d', dusk: '#f3a45c', desert: '#f0c27a', void: '#20242a' };
const LIGHT_GROUND = new Set(['ice', 'beach', 'desert']);     // a pale floor under the captions

const asObj = w => (typeof w === 'string' ? { preset: w } : w && typeof w === 'object' ? w : {});
const lum = c => { const m = String(c).replace('#', ''), f = m.length === 3 ? m.split('').map(x => x + x).join('') : m;
  const [r, g, b] = [0, 2, 4].map(i => parseInt(f.slice(i, i + 2), 16) || 0); return (0.299 * r + 0.587 * g + 0.114 * b) / 255; };

// sceneWorld: the scene's "world" (undefined = the reel's); reelWorld: the reel's. ground: also count a pale ground.
export function isLightWorld(sceneWorld, reelWorld, { ground = false } = {}) {
  if (sceneWorld === false || sceneWorld === 'none' || (sceneWorld == null && (!reelWorld || reelWorld === 'none'))) return false;
  const w = { ...asObj(reelWorld), ...asObj(sceneWorld) };
  const top = Array.isArray(w.colors) && w.colors.length === 3 ? w.colors[0] : TOP[w.preset] || TOP.deep;
  const dark = Math.min(1, Math.max(0, +w.depth || 0)) * 0.78;
  if (lum(top) * (1 - dark) > 0.55) return true;
  if (!ground) return false;
  const first = [].concat(w.ground || [])[0];
  return LIGHT_GROUND.has(typeof first === 'string' ? first : first && first.kind);
}
