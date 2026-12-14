// Size line-ups (the "lineup" overlay): read a size from the narration and pick comparisons that bracket it.
// Used by render.mjs; the drawing itself is in engine/engine.js (LINEUP_SHAPES).
const NUMW = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14,
  fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90, hundred: 100 };
export function sizeFromText(t) {          // "eighteen metres long" / "60 feet" / "2.5 km" → metres (null when none)
  const s = String(t || '').toLowerCase().replace(/(\d),(\d{3})/g, '$1$2');
  const re = /(\d+(?:\.\d+)?|(?:(?:twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)[- ]?)?(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred))\s*(?:-\s*)?(kilomet(?:re|er)s?|km|met(?:re|er)s?|m|feet|foot|ft|centimet(?:re|er)s?|cm)\b/;
  const m = re.exec(s); if (!m) return null;
  let n = parseFloat(m[1]);
  if (isNaN(n)) n = m[1].split(/[- ]/).reduce((a, w) => a + (NUMW[w] || 0), 0);
  const u = m[2], k = /^k/.test(u) ? 1000 : /^c/.test(u) ? 0.01 : /^(f|ft)/.test(u) ? 0.3048 : 1;
  return n ? { m: +(n * k).toFixed(3), unit: /^(f|ft)/.test(u) ? 'ft' : 'm', said: m[0] } : null;
}
// dim: measured along the ground (l) or upward (h); comparisons are picked with the subject's own dim
const LINEUP_REFS = [
  { text: 'Person', shape: 'person', size: 1.75, dim: 'h' }, { text: 'Car', shape: 'car', size: 4.5, dim: 'l' }, { text: 'House', shape: 'house', size: 8, dim: 'h' },
  { text: 'Bus', shape: 'bus', size: 12, dim: 'l' }, { text: 'Tree', shape: 'tree', size: 20, dim: 'h' }, { text: 'Blue whale', shape: 'whale', size: 30, dim: 'l' },
  { text: 'Jumbo jet', shape: 'plane', size: 70, dim: 'l' }, { text: 'Big Ben', shape: 'tower', size: 96, dim: 'h' },
  { text: 'Eiffel Tower', shape: 'tower', size: 330, dim: 'h' }, { text: 'Burj Khalifa', shape: 'tower', size: 828, dim: 'h' }];
const TALL = new Set(['person', 'diver', 'human', 'you', 'man', 'woman', 'house', 'tower', 'building', 'tree']);
export function lineupItems(o, vo) {
  const subj = typeof o.subject === 'string' ? { text: o.subject } : o.subject ? { ...o.subject } : null;
  let items = Array.isArray(o.items) ? o.items.map(x => (typeof x === 'string' ? { text: x } : { ...x })) : null;
  const said = sizeFromText(vo);
  const fill = it => { if (it && !(+it.size) && said) { it.size = said.m; if (!it.unit && said.unit === 'ft') it.unit = 'ft'; } return it; };
  if (items) { items.forEach(it => { if (subj && it.text === subj.text) Object.assign(it, { ...subj, ...it, subject: true }); if (it.subject) fill(it); }); return items; }
  if (!subj) return [];
  fill(subj); subj.subject = true;
  const z = +subj.size || 1;
  // a person always (the viewer), then the nearest reference below and above the subject
  const dim = subj.dim || (TALL.has(String(subj.shape || '').toLowerCase()) ? 'h' : 'l'), same = LINEUP_REFS.filter(r => r.dim === dim && r.shape !== 'person');
  const below = same.filter(r => r.size < z * 0.8).pop(), above = same.find(r => r.size > z * 1.25 && r.size < z * 6);
  return [LINEUP_REFS[0], below, subj, above].filter(Boolean).map(r => (r === subj ? r : (({ dim: _d, ...x }) => ({ ...x, ...(subj.unit ? { unit: subj.unit } : {}) }))(r)))
    .sort((a, b) => (+a.size || 0) - (+b.size || 0));
}
