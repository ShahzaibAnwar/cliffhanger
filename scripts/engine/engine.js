/* Cliffhanger render engine.
   Builds every scene from window.REEL, then exposes window.__seek(t) which puts the
   page in the exact state for time t (seconds). Deterministic: no timers, no rAF —
   render.mjs calls __seek for every frame and screenshots. */
(function () {
  'use strict';
  const D = window.REEL;
  // canvas size: vertical 1080x1920 unless the reel sets format.width/height (e.g. 1920x1080 for long-form)
  const W = (D.size && D.size.w) || 1080, H = (D.size && D.size.h) || 1920, WIDE = W > H;
  // 16:9 default "split" layout: headline in the left column, art on the right, text overlays on the left.
  // reel.layout "center" keeps everything centred. Explicit x/y always win.
  const SPLIT = WIDE && D.layout !== 'center';
  const ART_X = SPLIT ? Math.round(W * 0.72) : W / 2, ART_Y = SPLIT ? Math.round(H * 0.52) : Math.round(H * 0.615);
  const TXT_X = SPLIT ? Math.round(W * 0.25) : W / 2;
  const stage = document.getElementById('stage');
  if (SPLIT) stage.classList.add('wide-split');
  if (WIDE) stage.classList.add('wide');
  const scenes = D.scenes;
  const events = [];             // sound-effect cues, read by render.mjs
  window.__events = events;
  let S = null;                  // scene currently being built

  // ---------- helpers ----------
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const E = {
    out: p => 1 - Math.pow(1 - p, 3),
    inq: p => p * p,
    io: p => (p < .5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2),
    back: p => { const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(p - 1, 3) + c1 * Math.pow(p - 1, 2); },
    bounce: p => { const n = 7.5625, d = 2.75; if (p < 1 / d) return n * p * p; if (p < 2 / d) return n * (p -= 1.5 / d) * p + .75; if (p < 2.5 / d) return n * (p -= 2.25 / d) * p + .9375; return n * (p -= 2.625 / d) * p + .984375; },
  };
  // side-view shapes for size line-ups: vw x vh is the drawing's box; size (m) is its length (dim 'l') or height ('h')
  // unit-grid icons (unitgrid overlay): each in its own small box, drawn upright and filled with one colour
  const UNIT_SHAPES = {
    person: { vw: 20, vh: 40, d: 'M10 0a5 5 0 1 1 0 10a5 5 0 1 1 0-10zM4 12h12a3 3 0 0 1 3 3v11h-3.5v14h-4.5v-12h-2v12h-4.5v-14h-3.5v-11a3 3 0 0 1 3-3z' },
    dot: { vw: 20, vh: 20, d: 'M10 1a9 9 0 1 1 0 18a9 9 0 1 1 0-18z' },
    bottle: { vw: 16, vh: 40, d: 'M6 0h4v6l3 4v28a2 2 0 0 1-2 2h-6a2 2 0 0 1-2-2v-28l3-4z' },
    virus: { vw: 24, vh: 24, d: 'M12 5a7 7 0 1 1 0 14a7 7 0 1 1 0-14zM11 0h2v5h-2zM11 19h2v5h-2zM0 11h5v2h-5zM19 11h5v2h-5zM3.5 4.9l1.4-1.4 3.5 3.5-1.4 1.4zM15.6 17l1.4-1.4 3.5 3.5-1.4 1.4zM3.5 19.1l3.5-3.5 1.4 1.4-3.5 3.5zM15.6 7l3.5-3.5 1.4 1.4-3.5 3.5z' },
    house: { vw: 24, vh: 22, d: 'M12 0l12 10h-3v12h-6v-7h-6v7h-6v-12h-3z' },
  };
  const LINEUP_SHAPES = {
    person: { dim: 'h', size: 1.75, vw: 50, vh: 175, d: 'M25 2a12 12 0 1 1 0 24a12 12 0 1 1 0-24Z M14 28H36Q42 28 42 34V88H36V44H35V175H27V112H23V175H15V44H14V88H8V34Q8 28 14 28Z' },
    car: { dim: 'l', size: 4.5, vw: 450, vh: 145, d: 'M10 115V82Q10 70 24 68L96 60L150 18Q160 10 176 10H300Q316 10 326 22L366 62L426 70Q440 72 440 86V115Z M160 24L122 58H238V24Z M252 24V58H352L320 26Q314 24 302 24Z M70 115a30 30 0 1 0 60 0a30 30 0 1 0 -60 0Z M320 115a30 30 0 1 0 60 0a30 30 0 1 0 -60 0Z' },
    bus: { dim: 'l', size: 12, vw: 1200, vh: 330, d: 'M20 280V44Q20 12 52 12H1148Q1180 12 1180 44V280Z' + Array.from({ length: 8 }, (_, i) => `M${80 + i * 132} 52H${192 + i * 132}V150H${80 + i * 132}Z`).join(' ') + ' M170 282a45 45 0 1 0 90 0a45 45 0 1 0 -90 0Z M940 282a45 45 0 1 0 90 0a45 45 0 1 0 -90 0Z' },
    whale: { dim: 'l', size: 30, vw: 300, vh: 54, d: 'M0 30Q10 8 60 6Q150 2 220 16Q250 22 262 28L290 8Q297 5 296 13L281 30L296 47Q297 55 290 52L262 34Q240 44 200 46Q140 52 108 50L98 62Q94 66 92 58L90 50Q30 50 0 30Z M28 22a3 3 0 1 0 6 0a3 3 0 1 0 -6 0Z' },
    shark: { dim: 'l', size: 6, vw: 300, vh: 108, d: 'M0 62Q30 40 110 38L140 4Q146 0 150 6L165 38Q230 42 262 52L296 20Q300 18 298 26L282 62L298 98Q300 104 294 102L262 72Q230 82 170 84L150 106L140 84Q60 86 0 62Z M40 54a3 3 0 1 0 6 0a3 3 0 1 0 -6 0Z' },
    house: { dim: 'h', size: 8, vw: 100, vh: 80, d: 'M5 80V38L50 4L95 38V80Z M44 80V58H56V80Z M18 46H32V58H18Z M68 46H82V58H68Z' },
    tower: { dim: 'h', size: 100, vw: 30, vh: 100, d: 'M2 100V6H28V100Z' + Array.from({ length: 12 }, (_, i) => `M7 ${12 + i * 7}H13V${16 + i * 7}H7Z M17 ${12 + i * 7}H23V${16 + i * 7}H17Z`).join(' ') },
    tree: { dim: 'h', size: 20, vw: 60, vh: 100, d: 'M30 2a28 30 0 1 1 0 60a28 30 0 1 1 0-60Z M26 58H34V100H26Z' },
    dino: { dim: 'l', size: 12, vw: 300, vh: 150, d: 'M0 70Q60 60 110 62Q150 40 200 38L232 20Q250 10 270 16L296 26Q300 30 294 34L262 40L250 50Q236 64 224 74L222 110L232 146H214L204 112Q180 118 160 116L156 146H138L134 112Q110 98 96 84Q50 82 0 70Z' },
    plane: { dim: 'l', size: 70, vw: 700, vh: 180, d: 'M10 110Q10 90 40 88H560L640 20H680L662 92Q690 96 690 110Q690 124 660 126H40Q10 126 10 110Z M300 114L232 172H300L408 114Z M60 100a5 5 0 1 0 10 0a5 5 0 1 0 -10 0Z' + Array.from({ length: 14 }, (_, i) => `M${110 + i * 30} 98H${122 + i * 30}V104H${110 + i * 30}Z`).join(' ') },
    box: { dim: 'l', size: 1, vw: 100, vh: 100, d: 'M0 100V8Q0 0 8 0H92Q100 0 100 8V100Z' },
  };
  LINEUP_SHAPES.diver = LINEUP_SHAPES.human = LINEUP_SHAPES.you = LINEUP_SHAPES.man = LINEUP_SHAPES.woman = LINEUP_SHAPES.person;
  LINEUP_SHAPES['blue whale'] = LINEUP_SHAPES.whale; LINEUP_SHAPES.jet = LINEUP_SHAPES['jumbo jet'] = LINEUP_SHAPES.airliner = LINEUP_SHAPES.plane; LINEUP_SHAPES['school bus'] = LINEUP_SHAPES.bus; LINEUP_SHAPES.building = LINEUP_SHAPES.tower;
  LINEUP_SHAPES.megalodon = LINEUP_SHAPES.shark; LINEUP_SHAPES['great white'] = LINEUP_SHAPES.shark; LINEUP_SHAPES['t. rex'] = LINEUP_SHAPES['t-rex'] = LINEUP_SHAPES.dinosaur = LINEUP_SHAPES.dino;

  function h(tag, cls, parent, html) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (html != null) e.innerHTML = html;
    if (parent) parent.appendChild(e);
    return e;
  }
  const NS = 'http://www.w3.org/2000/svg';
  function sv(tag, attrs, parent) {
    const e = document.createElementNS(NS, tag);
    for (const k in attrs) e.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(e);
    return e;
  }
  const esc = s => String(s == null ? '' : s).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
  const norm = s => String(s).toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, '');

  // ---------- timing ----------
  // A time spec is relative to the scene: 1.2 | "40%" | "word:breath" | "word:breath+0.2" | "end-0.5"
  function wordTime(s, target) {
    const occ = String(target).match(/#(\d+)\s*$/), nth = occ ? Math.max(1, +occ[1]) : 1;   // "word:قریب#2": the 2nd time it's said
    if (occ) target = String(target).slice(0, occ.index);
    const tgt = norm(String(target).split(/\s+/)[0]);
    if (!tgt) return null;
    const ws = s.words || [];
    let seen = 0, last = null;
    for (const w of ws) {
      const n = norm(w.w);
      if (n && (n === tgt || (n.startsWith(tgt) && tgt.length >= 3) || (tgt.startsWith(n) && n.length >= 4))) { last = w.s; if (++seen === nth) return w.s; }
    }
    if (last != null) return last;                    // fewer occurrences than asked: the last one
    const vo = String(s.vo || '').toLowerCase();
    const i = vo.indexOf(String(target).toLowerCase());
    if (i >= 0 && vo.length) return (i / vo.length) * (s.vo_dur || s.dur);
    return null;
  }
  function T(spec, def) {
    const s = S;
    if (spec === undefined || spec === null || spec === '') spec = def;
    if (spec === undefined || spec === null) spec = 0;
    let r;
    if (typeof spec === 'number') r = spec;
    else {
      spec = String(spec).trim();
      let off = 0;
      const mo = spec.match(/^(.+?)([+-]\d*\.?\d+)$/);
      if (mo && !/^[+-]?\d*\.?\d+$/.test(spec)) { spec = mo[1]; off = parseFloat(mo[2]); }
      if (/^\d*\.?\d+$/.test(spec)) r = parseFloat(spec);
      else if (spec.endsWith('%') && !spec.startsWith('word:') && !spec.startsWith('vo:')) r = parseFloat(spec) / 100 * s.dur;   // "word:40%" is a word, not 40% of the scene
      else if (spec === 'end') r = s.dur;
      else if (spec === 'start') r = 0;
      else if (spec.startsWith('vo:')) r = ((s.vo_at || s.start) - s.start) + parseFloat(spec.slice(3)) * (s.vo_dur || s.dur);   // relative spot in the spoken line
      else if (spec.startsWith('word:')) { const w = wordTime(s, spec.slice(5)); r = w == null ? 0.4 * s.dur : w; }
      else r = 0;
      r += off;
    }
    if (!isFinite(r)) r = 0.4 * s.dur;           // never a NaN time (it would print NaN in counters and hide things)
    return s.start + clamp(r, 0, Math.max(0, s.dur - 0.04));
  }

  // ---------- animation registry ----------
  let CARRY = false;                    // building a carried overlay: it is already in place when the scene starts, and makes no sound
  function A(el, type, t0, dur, p) { const a = { el, type, t0: CARRY ? S.start - 5 : t0, dur: dur == null ? 0.45 : dur, p: p || {} }; S._anims.push(a); return a; }
  function C(el, type, p) { S._conts.push({ el, type, p: p || {} }); }
  // A cue is a preset name ("impact") or {prompt:"glass shattering", dur, fallback:"impact", vol} (AI sound, cached)
  function sfx(type, t, vol, dur, extra) {
    if (CARRY) return;
    const x = extra || {};
    events.push({ type, t, vol: vol == null ? 0.5 : vol, dur: dur != null ? dur : x.dur, prompt: x.prompt, fallback: x.fallback, loop: !!x.loop, influence: x.influence, find: x.find, file: x.file, ...(x.auto ? { auto: true } : {}) });
  }
  function cue(c, t, defVol) {
    if (!c) return;
    if (typeof c === 'string') return sfx(c, t, defVol);
    sfx(c.type || (c.prompt ? 'ai' : c.find ? 'find' : c.file ? 'file' : 'pop'), t, c.vol != null ? c.vol : defVol, c.dur, c);
  }
  function enter(el, spec, defStyle, defAt, defDur, pre, rot) {
    const style = spec.enter || defStyle;
    const t0 = T(spec.at, defAt);
    const a = A(el, 'in', t0, spec.dur != null ? spec.dur : defDur, { style, pre: pre || '', rot: rot || 0 });
    el.style.transform = `${pre || ''} rotate(${rot || 0}deg)`;
    if (spec.until != null) A(el, 'out', T(spec.until), 0.22);
    if (spec.sfx) cue(spec.sfx, t0, spec.sfx_vol != null ? spec.sfx_vol : 0.5);
    return a;
  }

  function apply(a, t, s) {
    const el = a.el, P = a.p;
    const p = a.dur > 0 ? clamp((t - a.t0) / a.dur, 0, 1) : (t >= a.t0 ? 1 : 0);
    switch (a.type) {
      case 'show': el.style.opacity = t < a.t0 ? 0 : p; break;          // opacity only: keeps the element's own CSS transform
      case 'window': el.style.opacity = t >= a.t0 && t < a.t0 + a.dur ? 1 : 0; break;   // on screen only inside [t0, t0 + dur)
      case 'strip': {                                                     // slide to each stop's x at its time (eased)
        const st = P.stops || []; if (!st.length) break;
        let k = -1; for (let i = 0; i < st.length; i++) if (t >= st[i].t) k = i;
        const x = k <= 0 ? st[0].x : st[k - 1].x + (st[k].x - st[k - 1].x) * E.io(clamp((t - st[k].t) / (P.dur || 0.35), 0, 1));
        el.style.transform = `translateX(${x.toFixed(1)}px)`; break;
      }
      case 'in': {
        if (t < a.t0) { el.style.opacity = 0; if (P.style === 'wipe') el.style.clipPath = 'inset(-30% 100% -30% -5%)'; return; }
        const e = E.out(p); let o = 1, tr = '';
        switch (P.style) {
          case 'fade': o = e; break;
          case 'fadeUp': o = e; tr = `translateY(${(1 - e) * 60}px)`; break;
          case 'fadeDown': o = e; tr = `translateY(${-(1 - e) * 60}px)`; break;
          case 'pop': o = clamp(p * 3, 0, 1); tr = `scale(${0.35 + 0.65 * E.back(p)})`; break;
          case 'slam': o = clamp(p * 3, 0, 1); tr = `scale(${2.5 - 1.5 * E.inq(p)})`; break;
          case 'slideL': tr = `translateX(${-(1 - e) * 1150}px)`; el.style.filter = p < 1 ? `blur(${Math.sin(p * Math.PI) * 7}px)` : ''; break;
          case 'slideR': tr = `translateX(${(1 - e) * 1150}px)`; el.style.filter = p < 1 ? `blur(${Math.sin(p * Math.PI) * 7}px)` : ''; break;
          case 'slideUp': tr = `translateY(${(1 - e) * 1400}px)`; el.style.filter = p < 1 ? `blur(${Math.sin(p * Math.PI) * 7}px)` : ''; break;
          case 'spring': o = clamp(p * 4, 0, 1); tr = `scale(${1 - Math.exp(-6 * p) * Math.cos(14 * p) * 0.6})`; break;
          case 'swing': o = clamp(p * 3, 0, 1); tr = `rotate(${Math.exp(-5 * p) * Math.cos(12 * p) * -14}deg) translateY(${(1 - e) * 40}px)`; break;
          case 'drop': o = clamp(p * 4, 0, 1); tr = `translateY(${-(1 - E.bounce(p)) * 900}px)`; break;
          case 'zoom': o = e; tr = `scale(${1.4 - 0.4 * e})`; break;
          case 'stick': tr = `scale(${1.25 - 0.25 * clamp(p * 1.0, 0, 1)})`; break;
          case 'blur': o = e; el.style.filter = p < 1 ? `blur(${(1 - e) * 26}px)` : ''; break;
          case 'wipe': el.style.clipPath = p < 1 ? `inset(-30% ${(1 - E.io(p)) * 105}% -30% -5%)` : 'none'; break;
          case 'wipeDown': el.style.clipPath = p < 1 ? `inset(-5% -5% ${(1 - E.io(p)) * 105}% -5%)` : 'none'; break;
          default: break;
        }
        el.style.opacity = o;
        el.style.transform = `${P.pre} ${tr} rotate(${P.rot}deg)`;
        break;
      }
      case 'out': if (t >= a.t0) el.style.opacity = (parseFloat(el.style.opacity) || 0) * (1 - p); break;
      case 'opacity': el.style.opacity = t < a.t0 ? P.a : P.a + (P.b - P.a) * E.io(p); break;
      case 'type': {
        const n = t < a.t0 ? 0 : Math.round(P.text.length * p);
        el.textContent = P.text.slice(0, n);
        break;
      }
      case 'count': {
        // a start time that didn't resolve (cue word missing, e.g. after translation) gives NaN: show the final number, never "NaN"
        let v = P.from + (P.to - P.from) * E.out(t < a.t0 ? 0 : p); if (!isFinite(v)) v = P.to;
        el.textContent = P.prefix + P.fmt.format(P.dec ? v : Math.round(v)) + P.suffix;
        break;
      }
      case 'draw': el.style.strokeDashoffset = el._rev ? P.len * (t < a.t0 ? 0 : p) : P.len * (1 - (t < a.t0 ? 0 : E.io(p))); break;
      case 'fillo': el.style.fillOpacity = t < a.t0 ? 0 : P.base * E.io(p); break;
      case 'width': { const f = P.from || 0; el.style.width = (t < a.t0 ? f : f + (P.to - f) * E.out(p)) + (P.unit || '%'); break; }
      case 'fill': if (el._f0 == null) el._f0 = el.getAttribute('fill'); el.setAttribute('fill', t >= a.t0 + a.dur * 0.5 ? P.to : el._f0); break;
      case 'clipX': { const v = t < a.t0 ? P.from : P.from + (P.to - P.from) * E.io(p); el.style.clipPath = `inset(-20% ${(100 - v).toFixed(1)}% -20% -5%)`; break; }
      case 'needle': el.setAttribute('transform', `rotate(${(P.from + (P.to - P.from) * (t < a.t0 ? 0 : E.back ? Math.min(1.04, E.back(p)) : E.out(p))).toFixed(2)} ${P.cx} ${P.cy})`); break;
      case 'blink': el.style.opacity = t < a.t0 ? 0 : (Math.floor((t - a.t0) * 2.6) % 2 ? 0 : 1); break;
      case 'shake': if (t >= a.t0 && t <= a.t0 + a.dur) { const k = P.amp * (1 - p); s._shk.x += Math.sin(t * 95) * k; s._shk.y += Math.cos(t * 77) * k; } break;
      case 'flash': el.style.opacity = (t >= a.t0 && p < 1) ? (1 - p) * (P.max || 0.8) : 0; break;
      case 'growy': el.style.transform = `scaleY(${t < a.t0 ? 0 : E.out(p)})`; break;
      case 'fn': P.fn(p, t); break;                                      // any per-frame drawing (flip tiles, clock hands)
      case 'countdown': el.textContent = t < a.t0 ? String(P.n) : t >= a.t0 + P.n ? P.end : String(P.n - Math.floor(t - a.t0)); break;
    }
  }
  function applyC(c, t, s) {
    const P = c.p, el = c.el, q = (t - s.start) / s.dur;
    switch (c.type) {
      case 'float': el.style.transform = `translateY(${Math.sin(t * 1.5 + P.ph) * 9}px) rotate(${Math.sin(t * 1.05 + P.ph) * 0.7}deg)`; break;
      case 'hover': el.style.transform = `translate(${Math.sin(t * 1.3 + P.ph) * 16 + Math.sin(t * 17) * 2.5}px,${Math.sin(t * .9 + P.ph) * 12 + Math.cos(t * 13) * 2.5}px)`; break;
      case 'kenburns': el.style.transform = `scale(${1 + (P.amt || 0.08) * q})`; break;
      case 'kenout': el.style.transform = `scale(${1 + (P.amt || 0.08) * (1 - q)})`; break;
      case 'drift': el.style.transform = `translate(${(P.dx || 0) * q}px,${(P.dy || 0) * q}px)`; break;
      case 'pulse': el.style.transform = `scale(${1 + (P.amp || 0.04) * Math.sin(t * (P.sp || 6))})`; break;
      case 'spin': el.style.transform = `rotate(${(t - s.start) * (P.deg || 20)}deg)`; break;
      case 'shiver': el.style.transform = `translate(${Math.sin(t * 61) * 2}px,${Math.cos(t * 53) * 2}px)`; break;
      case 'flutter': el.style.transform = `perspective(1400px) translateY(${Math.sin(t * 1.2 + P.ph) * 7}px) rotateX(${Math.sin(t * 0.9 + P.ph) * 3}deg) rotateY(${Math.sin(t * 0.7 + P.ph * 2) * 5}deg) rotate(${Math.sin(t * 0.8 + P.ph) * 0.8}deg)`; break;
      default: break;
    }
  }

  // ---------- paper shapes ----------
  function roughShape(kind, seed) {
    const pts = [], r = k => rnd(seed * 13.7 + k);
    if (kind === 'disc') {
      for (let i = 0; i < 48; i++) { const a = i / 48 * Math.PI * 2, rr = 47 + (r(i) - 0.5) * 3.2; pts.push([50 + Math.cos(a) * rr, 50 + Math.sin(a) * rr]); }
    } else {                                  // block / torn / rip: a rectangle with brushy or torn edges
      const n = kind === 'rip' ? 26 : 14, amp = kind === 'rip' ? 3.4 : kind === 'torn' ? 2.6 : 1.4;
      for (let i = 0; i <= n; i++) pts.push([i / n * 100, 1.5 + (r(i) - 0.5) * amp]);
      for (let i = 0; i <= n; i++) pts.push([98.5 + (r(i + 40) - 0.5) * amp, i / n * 100]);
      for (let i = n; i >= 0; i--) pts.push([i / n * 100, 98.5 + (r(i + 80) - 0.5) * amp]);
      for (let i = n; i >= 0; i--) pts.push([1.5 + (r(i + 120) - 0.5) * amp, i / n * 100]);
    }
    return 'polygon(' + pts.map(([x, y]) => `${x.toFixed(2)}% ${y.toFixed(2)}%`).join(',') + ')';
  }

  // relative luminance of a computed colour ("rgb(…)" / "rgba(…)"); null when (nearly) transparent
  const lumOf = c => { const m = String(c).match(/rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?/); if (!m || (m[4] != null && +m[4] < 0.3)) return null;
    const f = x => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(+m[1]) + 0.7152 * f(+m[2]) + 0.0722 * f(+m[3]); };
  let _probe = null;
  const lumCss = c => { if (!c) return null; if (!_probe) { _probe = h('i', '', stage); _probe.style.display = 'none'; } _probe.style.color = ''; _probe.style.color = c; return lumOf(getComputedStyle(_probe).color); };
  const contrast = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  // inside one drawing: the luminance of the topmost filled shape painted underneath el and around it (eyes on a white
  // ghost, a letter on a grey square), or null when el sits straight on the page. Shapes in defs / clip paths aren't painted.
  const SHAPES = 'path,circle,ellipse,rect,polygon,polyline,line,text';
  const NOPAINT = 'defs,clipPath,mask,pattern,marker,symbol';
  const paintLum = f => {                            // a colour, or a gradient (kit-skin, kit-metal…) as the average of its stops
    const L = lumOf(f); if (L != null) return L;
    const m = /url\(["']?#([^"')]+)/.exec(String(f || '')), g = m && document.getElementById(m[1]);
    if (!g || !/gradient/i.test(g.tagName)) return null;   // patterns (hatching) are mostly see-through
    const ls = [...g.querySelectorAll('stop')].map(st => lumOf(getComputedStyle(st).stopColor)).filter(v => v != null);
    return ls.length ? ls.reduce((x, y) => x + y, 0) / ls.length : null;
  };
  const underLum = (el, svgEl, pageL) => {          // semi-transparent shapes (soft shadows) are blended with what's below
    const r = el.getBoundingClientRect(), a = r.width * r.height; let L0 = null;
    for (const b of svgEl.querySelectorAll(SHAPES)) {
      if (b === el) break;                                        // only shapes painted before (underneath) it
      if (b.closest(NOPAINT)) continue;
      const cs = getComputedStyle(b), L = paintLum(cs.fill); if (L == null) continue;
      const q = b.getBoundingClientRect();
      if (!(q.width * q.height > Math.max(a, 1) * 1.1 && r.left >= q.left - 1 && r.right <= q.right + 1 && r.top >= q.top - 1 && r.bottom <= q.bottom + 1)) continue;
      const op = Math.max(0, Math.min(1, parseFloat(cs.opacity || 1) * parseFloat(cs.fillOpacity || 1)));
      L0 = op >= 0.98 ? L : (L0 != null ? L0 : pageL) * (1 - op) + L * op;
    }
    return L0;
  };
  // chips on a coloured background: dark text on light accents (violet, cyan…), light text on dark ones
  const inkChip = el => S._layout.push(() => { const L = lumOf(getComputedStyle(el).backgroundColor); if (L != null && L > 0.3) { el.style.color = '#16141A'; el.style.borderColor = 'rgba(0,0,0,.35)'; } });

  // shrink a big number/word so its final text fits the frame (measured with the final text, before animation)
  const fitWidth = (el, finalText) => S._layout.unshift(() => {
    const keep = el.textContent; el.textContent = finalText;
    const w = el.offsetWidth, max = W - 120;
    if (w > max) el.style.fontSize = Math.floor(parseFloat(getComputedStyle(el).fontSize) * max / w) + 'px';
    el.textContent = keep;
  });

  // ---------- objects (art) ----------
  function obj(spec, parent, defs) {
    const o = Object.assign({ x: ART_X, y: ART_Y, w: WIDE ? 760 : 820, rot: 0, motion: 'float', enter: D.art_enter || 'fadeUp', at: 0.05, dur: 0.6, shadow: true }, defs || {}, spec);
    const wrap = h('div', 'obj', parent);
    if (o._src) wrap.dataset.src = o._src;
    wrap.style.left = o.x + 'px'; wrap.style.top = o.y + 'px'; wrap.style.width = o.w + 'px';
    if (o.z) wrap.style.zIndex = o.z;
    if (o.feather && (o.image || o.video)) wrap.classList.add('feather');
    const aiL = o.ai_label != null ? o.ai_label : D.ai_label;                 // "ai_label": true | "text" (reel, or one object; false hides it)
    if (o.ai && o.image && aiL && S._shaker && !S._aiMark) S._aiMark = h('div', 'ai-label', S._shaker, esc(aiL === true ? 'AI illustration' : aiL));   // one mark per scene, same spot every time
    if (o.adapt && o.image) wrap.classList.add('adapt-' + o.adapt);     // shared image shown on the opposite theme
    if (o.fallback_svg) wrap._fallback = o.fallback_svg;
    // collage look (paper cut-out): grayscale + halftone dots + paper sticker edge, on a torn paint block
    const finish = o.finish || S.finish || D.finish;
    const backing = o.backing || (finish === 'collage' && o.backing !== false && o.backing !== 'none' ? (S.backing || D.backing || 'block') : null);
    if (backing && backing !== 'none') {
      const bk = h('div', 'backing ' + backing, wrap);
      bk.style.background = o.backing_color || S.backing_color || D.backing_color || 'var(--paint)';
      bk.style.clipPath = roughShape(backing, (o.x * 7 + o.y * 3) % 997);
      bk.style.transform = `translate(-50%,-50%) rotate(${o.backing_rot != null ? o.backing_rot : -2.5}deg) scale(${o.backing_scale || 1})`;
      enter(bk, { at: o.at, enter: 'slam', dur: 0.28 }, 'slam', o.at, 0.28, 'translate(-50%,-50%)', o.backing_rot != null ? o.backing_rot : -2.5);
      cue('paper', T(o.at, 0.05), 0.25);
    }
    if (finish === 'collage') wrap.classList.add('finish-collage');
    if (o.blend && finish !== 'collage') wrap.style.mixBlendMode = o.blend;    // collage cut-outs are opaque paper
    const inner = h('div', 'inner', wrap);
    // "view": "x y w h" crops a drawing to part of itself (e.g. the forearm of @lib/arm.svg for a close-up)
    const svgIn = o.svg && o.view ? o.svg.replace(/(<svg\b[^>]*?\bviewBox=")[^"]*"/i, `$1${String(o.view).replace(/[^\d\s.,-]/g, '')}"`) : o.svg;
    const content = svgIn || (o.video ? `<video data-src="${o.video}" muted playsinline></video>` : o.image ? `<img src="${o.image}" alt="">` : (o.html || ''));
    const clean = h('div', 'clean', inner, content);
    if (o.video) {             // moving art: seeked to the exact frame time by __seek (deterministic, parallel-safe)
      const v = clean.querySelector('video');
      S._videos.push({ el: v, at: T(o.at, 0.05), rate: o.rate || 1, from: o.from || 0, loop: o.loop !== false });
      v.addEventListener('error', () => { clean.innerHTML = wrap._fallback || ''; window.__fallbacks = (window.__fallbacks || 0) + 1; });
    }
    if (finish === 'print') {  // photo print: paper border + two strips of tape
      wrap.classList.add('finish-print');
      h('i', 'tape t1', inner); h('i', 'tape t2', inner);
      if (o.tone === 'bw') wrap.classList.add('tone-bw');
    }
    if (finish === 'torn') { wrap.classList.add('finish-torn'); clean.style.clipPath = roughShape('rip', (o.x * 5 + o.y * 11) % 991); }
    if (finish === 'collage' && o.halftone === false) wrap.classList.add('no-ht');
    if (o.shadow && S.theme !== 'photo' && finish !== 'collage') wrap.insertBefore(h('div', 'gshadow'), inner);
    if (o.ink === 'auto' && o.svg) S._layout.push(() => {       // black-ink drawings on a dark page: near-black lines and fills take the page's ink colour
      const cs = getComputedStyle(S._el), ink = cs.getPropertyValue(S.theme === 'dark' ? '--dark-ink' : '--ink').trim(), iL = lumCss(ink);
      if (iL == null || iL < 0.5) return;                        // the page's ink is dark, so the page is light: nothing to swap
      wrap.querySelectorAll('.clean svg').forEach(svgEl => {
        const swap = [], sv = svgEl.getBoundingClientRect(), svA = sv.width * sv.height, svM = Math.min(sv.width, sv.height);
        svgEl.querySelectorAll(SHAPES).forEach(el => {           // decide first, then recolour (later checks read the original colours)
          if (el.closest(NOPAINT)) return;
          const st = getComputedStyle(el); let ks = ['fill', 'stroke'].filter(k => { const L = lumOf(st[k]); return L != null && L < 0.03; });
          const r = el.getBoundingClientRect(), area = r.width * r.height;
          if (ks.includes('fill') && el.tagName.toLowerCase() !== 'text') {      // a large, wide filled area (dark hair, a black coat) is colour, not ink: keep it
            if (svA && area > 0.04 * svA && Math.min(r.width, r.height) > 0.06 * svM) ks = ks.filter(k => k !== 'fill');
          }
          // small details (eyes, labels) drawn on a light shape stay dark; big outlines run along the page, so they swap
          const u = ks.length && (!svA || area < 0.25 * svA) ? underLum(el, svgEl, S.theme === 'dark' ? 0.02 : 0.8) : null;
          if (ks.length && !(u != null && u >= 0.35)) swap.push([el, ks]);   // eyes on a white ghost stay dark
        });
        for (const [el, ks] of swap) for (const k of ks) el.style[k] = ink;
      });
    });
    const sketch = o.enter === 'sketch' && !!o.svg;
    enter(wrap, o, sketch ? 'fade' : o.enter, o.at, sketch ? 0.12 : o.dur, 'translate(-50%,-50%)', o.rot);
    // a sound for the movement (audio.entrance_sfx): whooshes for slides, a thud when it lands, a pop for springy ones.
    // A whoosh right on the cut is left to the cut's own swish.
    const ES = { slideL: ['whoosh', 0.22, 0], slideR: ['whoosh', 0.22, 0], slideUp: ['whoosh', 0.22, 0], zoom: ['whoosh_low', 0.25, 0],
      drop: ['thud', 0.32, 0.55], slam: ['thud', 0.34, 0.85], stick: ['thud', 0.2, 0.6], spring: ['pop', 0.24, 0.1], swing: ['pop', 0.2, 0.1], pop: ['pop', 0.24, 0.1] };
    const es = !sketch && !o.sfx && D.entrance_sfx && ES[o.enter];
    if (es) {
      const ta = T(o.at, 0.05), dur = o.dur != null ? o.dur : 0.6;
      if (!(/whoosh/.test(es[0]) && ta - S.start < 0.15 && S.start > 0.05 && S.cut_sfx !== false)) sfx(es[0], ta + dur * es[2], es[1]);
    }
    if (sketch) {        // whiteboard effect: every outline draws itself, then colour and hatching fade in
      const ts = T(o.at, 0.05), total = o.sketch_dur || 1.4;
      sfx('scribble', ts, 0.2, total * 0.75);
      S._layout.push(() => sketchify(clean, ts, total));
    }
    if (o.mystery) {
      const pix = h('div', 'pix', inner, content);
      pix.style.filter = 'url(#cf-pixelate)';
      if (o.reveal_at != null) {
        const tr = T(o.reveal_at);
        A(clean, 'opacity', tr, 0.5, { a: 0, b: 1 });
        A(pix, 'opacity', tr, 0.5, { a: 1, b: 0 });
        sfx('pop', tr, 0.35);
      } else clean.style.opacity = 0;
    }
    const motion = spec.motion || (finish === 'print' || finish === 'torn' ? 'flutter' : o.motion);
    if (motion && motion !== 'none') C(inner, motion, { ph: (o.x + o.y) % 7, dx: o.dx, dy: o.dy, amt: o.amt, deg: o.deg });
    // stroke draw-on for elements marked class="draw" inside the SVG
    const t0 = o.draw_at != null ? T(o.draw_at) - 0.15 : T(o.at, 0.05);
    if (!sketch) S._layout.push(() => {
      const lines = clean.querySelectorAll('.draw');
      const stag = Math.min(o.draw_stagger || 0.06, 1.2 / Math.max(1, lines.length));   // any count finishes in ~1.2 s
      lines.forEach((p, i) => {
        if (!p.getTotalLength) return;
        const len = p.getTotalLength();
        p.style.strokeDasharray = len; p.style.strokeDashoffset = len;
        A(p, 'draw', t0 + 0.15 + i * stag, o.draw_dur || 0.9, { len });
      });
    });
    return wrap;
  }

  function sketchify(root, t0, total) {
    const els = [...root.querySelectorAll('path,circle,ellipse,rect,line,polyline,polygon,text,use,image')]
      .filter(el => !el.closest('defs,pattern,clipPath,mask,marker,symbol'));
    const strokes = [], fills = [], fades = [];
    els.forEach(el => {
      if (/^(text|use|image)$/i.test(el.tagName)) { fades.push(el); return; }
      const cs = getComputedStyle(el);
      const dashed = cs.strokeDasharray && cs.strokeDasharray !== 'none';
      const hasStroke = cs.stroke && cs.stroke !== 'none' && parseFloat(cs.strokeWidth) > 0 && !dashed;
      if (hasStroke) strokes.push(el);
      if ((cs.fill && cs.fill !== 'none') || !hasStroke) fills.push(el);
    });
    strokes.forEach((el, i) => {
      let len = 0; try { len = el.getTotalLength(); } catch (e) { /* not measurable */ }
      if (!len) { fades.push(el); return; }
      el.style.strokeDasharray = len; el.style.strokeDashoffset = len;
      A(el, 'draw', t0 + (i / Math.max(1, strokes.length)) * total * 0.65, Math.min(0.7, total * 0.45), { len });
    });
    fills.forEach(el => {
      const base = parseFloat(getComputedStyle(el).fillOpacity); el.style.fillOpacity = 0;
      A(el, 'fillo', t0 + total * 0.5, total * 0.4, { base: isNaN(base) ? 1 : base });
    });
    fades.forEach(el => { el.style.opacity = 0; A(el, 'opacity', t0 + total * 0.55, total * 0.35, { a: 0, b: 1 }); });
  }

  // ---------- headline ----------
  function slideHeadline(s, sc, lines) {
    const accentLine = s.accent_line != null ? s.accent_line : 1, ws = s.words || [];
    const box = h('div', 'hl-slide', sc); box.style.top = (s.headline_y != null ? s.headline_y : Math.round(H * (WIDE ? 0.42 : 0.38))) + 'px';
    const strip = h('div', 'hs-strip', box); strip.style.fontSize = (s.headline_size || (WIDE ? 190 : 230)) + 'px';
    const items = []; let cursor = 0, j = 0;
    lines.forEach((ln, i) => String(ln).split(/\s+/).filter(Boolean).forEach((w, wi) => {
      const sp = h('span', 'w' + (i === accentLine ? ' l2' : ''), strip, esc(w));
      let t = null;
      if (s.headline_static) t = s.start - 1;
      else if (i === accentLine && s.punch_at != null) t = T(s.punch_at) + wi * 0.3;
      else {
        const n = norm(w);
        for (let k = cursor; k < ws.length && n; k++) {
          const wn = norm(ws[k].w);
          if (wn && (wn === n || (wn.startsWith(n) && n.length >= 3) || (n.startsWith(wn) && wn.length >= 3))) { t = s.start + Math.max(0, ws[k].s - 0.06); cursor = k + 1; break; }
        }
      }
      if (t == null) t = s.start + 0.05 + j * 0.4;
      if (items.length) t = Math.max(t, items[items.length - 1].t + 0.14);      // one word after another
      A(sp, 'in', t, 0.28, { style: 'pop', pre: '', rot: 0 });
      items.push({ sp, t }); j++;
    }));
    const a = A(strip, 'strip', s.start, 0, { stops: [], dur: 0.32 });
    S._layout.push(() => { a.p.stops = items.map(({ sp, t }) => ({ t, x: W / 2 - (sp.offsetLeft + sp.offsetWidth / 2) })); });
    items.slice(1).forEach(({ t }) => sfx('whoosh', t, 0.12));
  }
  function headline(s, sc) {
    const lines = Array.isArray(s.headline) ? s.headline : (s.headline ? [s.headline] : []);
    if (!lines.length) return;
    if (s.headline_style === 'slide') return slideHeadline(s, sc, lines);
    const hl = h('div', 'hl ' + (s.headline_style || (s.theme === 'photo' ? 'label' : s._world ? 'poster' : '')), sc);
    if (s.headline_y != null) hl.style.top = s.headline_y + 'px';
    const maxChars = Math.max(...lines.map(l => String(l).length));
    const glow = hl.classList.contains('glow');
    if (glow && s.headline_color) hl.style.setProperty('--gc', s.headline_color);
    let size = s.headline_size || (glow ? Math.min(WIDE ? 104 : 124, Math.floor((WIDE ? 1500 : 960) / (Math.max(...lines.map((l, i) => String(l).length * (i === (s.accent_line ?? (lines.length === 1 ? 0 : 1)) ? 1 : 0.62))) * 0.47))) : Math.min(s.theme === 'photo' ? 96 : 128, Math.floor(910 / (maxChars * 0.47))));
    hl.style.fontSize = size + 'px';
    if (hl.classList.contains('label')) enter(hl, { at: 0 }, 'wipe', 0, 0.35, '', -1.1);
    const accentLine = s.accent_line != null ? s.accent_line : (glow && lines.length === 1 ? 0 : 1);   // glow: a one-line headline is the big coloured line
    const punchDef = s.punch_at != null ? s.punch_at : null;
    let cursor = 0;                       // search VO words in order
    const ws = s.words || [];
    let punchT = null, firstT = null;
    lines.forEach((ln, i) => {
      const L0 = h('span', 'ln' + (i === accentLine ? ' l2' : ''), hl);
      const L = h('span', 'lt', L0);
      if (i === accentLine) S._punchLine = L;
      String(ln).split(/\s+/).filter(Boolean).forEach((w, j) => {
        const sp = h('span', 'w', L, esc(w));
        L.appendChild(document.createTextNode(' '));
        let t = null;
        if (s.headline_static) t = s.start - 1;                         // continuing beat: already on screen
        else if (i === accentLine && punchDef != null) t = T(punchDef) + j * 0.08;
        else if (i === 0 && s.headline_at != null) t = T(s.headline_at) + j * 0.07;
        else {
          const n = norm(w);
          for (let k = cursor; k < ws.length && n; k++) {
            const wn = norm(ws[k].w);
            if (wn && (wn === n || (wn.startsWith(n) && n.length >= 3) || (n.startsWith(wn) && wn.length >= 3))) { t = s.start + Math.max(0, ws[k].s - 0.08); cursor = k + 1; break; }
          }
          if (t == null) t = i === 0 ? s.start + j * 0.07 : (glow ? Math.min(T('40%'), s.start + 1.1) : T('40%')) + j * 0.08;   // glow: keywords over speech in another language land soon after the setup line
        }
        if (i !== accentLine && !s.headline_static) t = Math.min(t, s.start + 0.9 + j * 0.07);   // setup line is never late
        A(sp, 'in', t, 0.3, { style: i === accentLine ? 'pop' : 'fadeUp', pre: '', rot: 0 });
        if (i === accentLine && punchT == null) punchT = t;
        if (firstT == null || t < firstT) firstT = t;
      });
    });
    if (!hl.classList.contains('label') && !s.headline_static && firstT != null && firstT > s.start + 0.15) A(hl, 'show', firstT - 0.04, 0.12);
    // punch emphasis: "underline" (hand-drawn red stroke) | "marker" (highlighter swipe) | "shake"
    const fx = s.headline_fx || D.headline_fx;
    const PL = S._punchLine; S._punchLine = null;
    if (fx && PL && punchT != null) {
      if (fx === 'underline') {
        const u = sv('svg', { class: 'hl-ul', viewBox: '0 0 100 12', preserveAspectRatio: 'none' }, PL);
        sv('path', { d: 'M1 8 C 20 3, 45 10, 62 6 S 88 3, 99 7', fill: 'none', stroke: 'currentColor', 'stroke-width': 9, 'stroke-linecap': 'round', 'vector-effect': 'non-scaling-stroke' }, u);
        A(u, 'in', punchT + 0.25, 0.35, { style: 'wipe', pre: '', rot: 0 });     // wipe, not dash: the svg is stretched
        sfx('scratch', punchT + 0.25, 0.25);
      } else if (fx === 'marker' && s.theme === 'paper') {
        const m = h('i', 'hl-mk', PL); A(m, 'width', punchT + 0.2, 0.4, { to: 104 });
      } else if (fx === 'shake') {
        A(S._shaker, 'shake', punchT + 0.05, 0.25, { amp: 10 });
      }
    }
    S._layout.push(() => {                // shrink to fit
      const avail = hl.clientWidth - (hl.classList.contains('label') ? 72 : 0);
      let guard = 40;
      while (guard-- > 0 && [...hl.querySelectorAll('.ln')].some(l => l.scrollWidth > avail + 2)) { size -= 4; hl.style.fontSize = size + 'px'; }
    });
  }

  // ---------- visuals ----------
  const V = {
    art(v, sc) {
      const el = obj(v, sc); S._mainArt = { el, spec: v };
      // 16:9 split: tall art (a globe, a door) sized by width ran into the subtitle band. Fit it to the art slot by height
      // too: below the top bar, above the subtitles. "fit": false keeps the given size.
      if (SPLIT && v.fit !== false) { const s = S; s._layout.push(() => {
        const top = 150, bot = (SUB && (D.subs || []).length ? SUBY : H - 90) - 24, room = bot - top, hh = el.offsetHeight;
        if (!hh || room < 200) return;
        let w = el.offsetWidth, y = parseFloat(el.style.top);
        if (hh > room) { w = Math.floor(w * room / hh); el.style.width = w + 'px'; }
        const nh = Math.min(hh, room), ny = Math.min(Math.max(y, top + nh / 2), bot - nh / 2);
        if (Math.abs(ny - y) > 0.5) el.style.top = Math.round(ny) + 'px';
      }); }
    },
    // newspaper clipping: masthead, date line, headline, columns of text with highlighted lines
    newspaper(v, sc) {
      const c = h('div', 'news', sc); c.style.left = (v.x || W / 2) + 'px'; c.style.top = (v.y || Math.round(H * 0.6)) + 'px'; if (v.w) c.style.width = v.w + 'px';
      h('div', 'news-mast', c, esc(v.masthead || 'The Daily Record'));
      h('div', 'news-meta', c, `<span>${esc(v.date || '')}</span><span>${esc(v.issue || '')}</span>`);
      h('div', 'news-head', c, esc(v.headline || ''));
      const body = h('div', 'news-body', c), hl = new Set(v.highlight || [1, 2]);
      let n = 0; const marks = [];
      for (let col = 0; col < 3; col++) {
        const C2 = h('div', 'news-col', body);
        for (let i = 0; i < (v.lines || 9); i++, n++) {
          const l = h('i', hl.has(n) ? 'hot' : '', C2); l.style.width = (62 + rnd(n * 3.1) * 36) + '%';
          if (hl.has(n)) marks.push(l);
        }
      }
      enter(c, v, 'drop', 0.1, 0.6, 'translate(-50%,-50%)', v.rot != null ? v.rot : -2);
      const th = T(v.highlight_at, '45%');
      marks.forEach((m, i) => { const w = parseFloat(m.style.width); m.style.width = '0'; A(m, 'width', th + i * 0.12, 0.4, { to: w }); });
      sfx('paper', T(v.at, 0.1), 0.35);
    },
    // match-cut montage: many papers ran it. Pages cut fast (each a little longer than the last) while the key word stays
    // on the same spot inside a red box. pages: ["headline", …] or [{ headline, masthead, date, issue }, …]
    matchcut(v, sc) {
      const pages = (v.pages || []).map(p => (typeof p === 'string' ? { headline: p } : p)).filter(p => p && p.headline);
      if (!pages.length) return;
      const key = String(v.word || '').trim(), kn = norm(key), n = pages.length;
      const ax = v.x || W / 2, ay = v.y || Math.round(H * (WIDE ? 0.56 : 0.55));
      const t0 = T(v.at, 0.1), d0 = v.first != null ? v.first : 0.15, d1 = v.last != null ? v.last : 0.45;
      let durs = pages.map((_, i) => (n > 1 ? d0 + (d1 - d0) * i / (n - 1) : d1));
      const room = Math.max(0.3, S.end - t0 - 0.8), sum = durs.slice(0, -1).reduce((x, y) => x + y, 0);   // the last page stays
      if (sum > room) durs = durs.map(d => d * room / sum);
      const MAST = ['The Daily Record', 'Evening Herald', 'The Morning Post', 'City Gazette', 'The Courier', 'Weekly Chronicle', 'The Observer', 'Daily Bulletin'];
      const els = []; let t = t0;
      pages.forEach((p, i) => {
        const c = h('div', 'news mc-page', sc); if (v.w) c.style.width = v.w + 'px';
        h('div', 'news-mast', c, esc(p.masthead || MAST[i % MAST.length]));
        h('div', 'news-meta', c, `<span>${esc(p.date || '')}</span><span>${esc(p.issue || '')}</span>`);
        const head = h('div', 'news-head', c); let found = false;
        head.innerHTML = String(p.headline).split(/(\s+)/).map(w => {
          const wn = norm(w);
          if (!found && kn && wn && (wn === kn || (wn.startsWith(kn) && kn.length >= 3))) { found = true; return `<span class="mc-key">${esc(w)}</span>`; }
          return esc(w);
        }).join('');
        if (!found && key) head.innerHTML += ` <span class="mc-key">${esc(key)}</span>`;
        const body = h('div', 'news-body', c);
        for (let col = 0; col < 3; col++) { const C2 = h('div', 'news-col', body); for (let j = 0; j < 6; j++) h('i', '', C2).style.width = (62 + rnd(i * 31 + col * 7 + j) * 36) + '%'; }
        A(c, 'window', t, i === n - 1 ? 1e4 : durs[i]);
        if (i) sfx('shutter', t, 0.2);
        els.push({ c, rot: v.rot != null ? v.rot : (rnd(i * 5.3 + 1) - 0.5) * 5 });
        t += durs[i];
      });
      sfx('paper', t0, 0.35);
      const box = h('div', 'mc-box', sc); A(box, 'show', t0, 0.01);
      if (v.box_until != null) A(box, 'out', T(v.box_until), 0.2);
      S._layout.push(() => {                 // move each page so its key word's centre lands on (ax, ay); rotate around it
        let bw = 0, bh = 0;
        for (const { c, rot } of els) {
          const k = c.querySelector('.mc-key'); if (!k) continue;
          let x = 0, y = 0; for (let e = k; e && e !== c; e = e.offsetParent) { x += e.offsetLeft; y += e.offsetTop; }
          const kx = x + k.offsetWidth / 2, ky = y + k.offsetHeight / 2;
          c.style.left = (ax - kx) + 'px'; c.style.top = (ay - ky) + 'px';
          c.style.transformOrigin = `${kx}px ${ky}px`; c.style.transform = `rotate(${rot.toFixed(2)}deg)`;
          bw = Math.max(bw, k.offsetWidth); bh = Math.max(bh, k.offsetHeight);
        }
        Object.assign(box.style, { left: (ax - bw / 2 - 16) + 'px', top: (ay - bh / 2 - 8) + 'px', width: (bw + 32) + 'px', height: (bh + 16) + 'px' });
      });
    },
    // side-by-side comparison: two objects, labels, values, "VS"
    compare(v, sc) {
      const y = v.y || 1100;
      [['left', 280, 'slideL'], ['right', 800, 'slideR']].forEach(([k, x, en], i) => {
        const o = v[k]; if (!o) return;
        let ob = null;
        if (o.svg || o.image) { ob = obj(Object.assign({ x, y, w: o.w || (v.cards ? 330 : 400), motion: 'float', enter: en, at: (o.at != null ? o.at : 0.1 + i * 0.35) }, o), sc); if (v.cards) ob.classList.add('cmp-card'); }
        const lab = h('div', 'cmp-lab', sc, `<b>${esc(o.label || '')}</b><span>${esc(o.value || '')}</span>`);
        lab.style.left = x + 'px'; lab.style.top = (y + (o.label_dy || 300)) + 'px';
        if (ob && o.label_dy == null) S._layout.push(() => {     // tall art (a finger, a bottle): fit its height, label below it
          const maxH = o.max_h || 560, hgt = ob.offsetHeight;
          if (hgt > maxH) ob.style.width = Math.round(ob.offsetWidth * maxH / hgt) + 'px';
          lab.style.top = Math.max(y + 300, y + ob.offsetHeight / 2 + 26) + 'px';
        });
        enter(lab, { at: o.at != null ? o.at : 0.3 + i * 0.35 }, 'fadeUp', 0, 0.4, 'translate(-50%,0)', 0);
        if (v.winner === k) { const u = h('i', 'cmp-win', lab); A(u, 'width', T(v.winner_at, '70%'), 0.4, { to: 100 }); sfx('scratch', T(v.winner_at, '70%'), 0.3); }
      });
      const vs = h('div', 'cmp-vs', sc, esc(v.vs || 'VS')); vs.style.top = (y - 60) + 'px';
      enter(vs, { at: v.vs_at != null ? v.vs_at : 0.6 }, 'slam', 0, 0.22, 'translate(-50%,0)', -4);
      sfx('impact', T(v.vs_at, 0.6) + 0.2, 0.4);
    },
    // vertical timeline: dated points appear one by one along a line that draws itself
    timeline(v, sc) {
      const x = v.x || 190, y0 = v.y || 620, items = v.items || [], gap = v.gap || Math.min(240, (H * 0.833 - y0) / Math.max(1, items.length));
      const svg = sv('svg', { class: 'ovsvg', viewBox: `0 0 ${W} ${H}` }, sc);
      const len = gap * Math.max(0, items.length - 1) + 40;
      const ln = sv('line', { x1: x, y1: y0, x2: x, y2: y0 + len, stroke: 'currentColor', 'stroke-width': 6, class: 'tl-line' }, svg);
      const t0 = T(v.at, 0.1);
      S._layout.push(() => { ln.style.strokeDasharray = len; ln.style.strokeDashoffset = len; A(ln, 'draw', t0, Math.max(0.8, items.length * 0.5), { len }); });
      items.forEach((it, i) => {
        const row = h('div', 'tl-row', sc); row.style.left = (x - 22) + 'px'; row.style.top = (y0 + i * gap - 22) + 'px';
        row.innerHTML = `<i class="tl-dot"></i><div><b>${esc(it.year || it.label || '')}</b><span>${esc(it.text || '')}</span></div>`;
        const ti = it.at != null ? T(it.at) : t0 + 0.2 + i * (v.stagger || 0.6);
        A(row, 'in', ti, 0.4, { style: 'fadeUp', pre: '', rot: 0 }); sfx('pop', ti, 0.2);
      });
    },
    stat(v, sc) {
      const box = h('div', 'stat', sc); box.style.top = (v.y || 640) + 'px';
      const num = h('div', 'num', box), lab = h('div', 'lab', box, esc(v.label || ''));
      if (v.color) num.style.color = v.color;
      enter(box, v, 'fadeUp', 0.05, 0.45);
      const m = String(v.value).match(/^([^\d]*)([\d,.]+)(.*)$/);
      if (m && v.count !== false && isFinite(parseFloat(m[2].replace(/,/g, '')))) {
        const digits = m[2].replace(/,/g, '');
        const indian = /\d,\d\d,\d{3}/.test(m[2]);
        const fmt = new Intl.NumberFormat(indian ? 'en-IN' : 'en-US', { maximumFractionDigits: 0 });
        A(num, 'count', T(v.at, 0.05), v.count_dur || 1.2, { from: 0, to: parseFloat(digits), prefix: m[1], suffix: m[3], fmt });
        sfx('tick_roll', T(v.at, 0.05), 0.12, v.count_dur || 1.2);
      } else num.textContent = v.value;
      if (v.art) obj(Object.assign({ y: 1300, w: 640, mystery: true }, v.art), sc);
    },
    bars(v, sc) {
      // 16:9 split layout: a compact chart in the art column, centred on it, clear of the captions at the bottom
      const box = h('div', 'bars', sc); box.style.top = (v.y || (SPLIT ? ART_Y : 640)) + 'px'; if (SPLIT && !v.y) box.style.transform = 'translateY(-50%)';
      const max = v.max || Math.max(...v.rows.map(r => r.value));
      v.rows.forEach((r, i) => {
        const row = h('div', 'bar-row' + (r.mystery ? ' mystery' : ''), box);
        const ico = h('div', 'bar-ico', row, r.svg || (r.image ? `<img src="${r.image}">` : ''));
        if (r.mystery) ico.style.filter = 'url(#cf-pixelate)';
        const col = h('div', 'bar-col', row);
        h('div', 'bar-lab', col, esc(r.label));
        h('div', 'bar-val', col, esc(r.display || r.value));
        const fill = h('div', 'bar-fill', h('div', 'bar-track', col));
        const t0 = r.at != null ? T(r.at) : T(v.at, 0.1) + i * (v.stagger || 0.55);
        A(row, 'in', t0, 0.4, { style: 'fadeUp', pre: '', rot: 0 });
        A(fill, 'width', t0 + 0.2, 0.8, { to: Math.max(1.5, r.value / max * 100) });
        if (r.mystery) sfx('thud', t0 + 0.2, 0.35);
      });
    },
    // world / region map: highlighted countries, a route that draws itself with a travelling dot, labelled pins
    map(v, sc) {
      // "full": the whole frame (ocean, sand-coloured land, a faint grid); "zoom_from": "world" or [w,s,e,n] starts wide and
      // zooms in to the place; "projection": "flat" keeps the poles in shape (automatic on full maps near them)
      const G = D.geo || { countries: [] }, full = !!v.full, mw = full ? W : v.w || (WIDE ? 1000 : 960), mh = full ? H : v.h || (WIDE ? 640 : 760);
      const box = h('div', 'mapbox' + (full ? ' full' : ''), sc); box.style.left = (full ? W / 2 : v.x != null ? v.x : ART_X) + 'px'; box.style.top = (full ? H / 2 : v.y != null ? v.y : ART_Y) + 'px';
      box.style.width = mw + 'px'; box.style.height = mh + 'px';
      enter(box, v, 'fade', 0.05, 0.5, 'translate(-50%,-50%)', 0);
      const want = new Set([].concat(v.highlight || []).map(x => String(x).toLowerCase()));
      const isHi = c => want.has(String(c.iso).toLowerCase()) || want.has(String(c.n).toLowerCase());
      const pts = [...(v.route || []), ...(v.points || []).map(p => [p.lon, p.lat])];
      const polar = [...pts.map(p => p[1]), ...(v.bounds ? [v.bounds[1], v.bounds[3]] : [])].some(l => Math.abs(l) > 68 && Math.abs(l) <= 90) || G.countries.filter(isHi).some(c => c.polar || c.r.some(r => r.some(q => Math.abs(q[1]) > 68)));
      const flat = v.projection === 'flat' || (v.projection !== 'mercator' && full && polar);
      const WORLD = flat ? [-180, -85, 180, 85] : [-170, -58, 180, 80];
      // fit: given bounds, else highlighted countries + points, else the world
      let b = v.bounds;                              // [west, south, east, north]
      if (!b) {
        const xs = [], ys = [];
        G.countries.filter(isHi).forEach(c => c.r.forEach(r => r.forEach(([x, y]) => { if (!(c.polar && y < -88)) { xs.push(x); ys.push(y); } })));
        pts.forEach(([x, y]) => { xs.push(x); ys.push(y); });
        b = xs.length ? [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] : WORLD;
        const padX = Math.max(8, (b[2] - b[0]) * 0.25), padY = Math.max(6, (b[3] - b[1]) * 0.25); b = [b[0] - padX, b[1] - padY, b[2] + padX, b[3] + padY];
      }
      const my = flat ? lat => lat * Math.PI / 180 : lat => Math.log(Math.tan(Math.PI / 4 + Math.max(-80, Math.min(80, lat)) * Math.PI / 360));   // flat (equirectangular) or Mercator
      const [x0, x1, y0, y1] = [b[0], b[2], my(b[3]), my(b[1])];
      const k = Math.min(mw / (x1 - x0), mh / ((y0 - y1) * 180 / Math.PI));
      const ox = (mw - (x1 - x0) * k) / 2, oy = (mh - (y0 - y1) * 180 / Math.PI * k) / 2;
      const P = ([lon, lat]) => [ox + (lon - x0) * k, oy + (y0 - my(lat)) * 180 / Math.PI * k];
      const svg = sv('svg', { class: 'map' + (full ? ' full' : ''), viewBox: `0 0 ${mw} ${mh}`, width: mw, height: mh }, box);
      if (full) {
        sv('rect', { x: -6 * mw, y: -6 * mh, width: 13 * mw, height: 13 * mh, class: 'ocean' }, svg);
        const gr = sv('g', { class: 'grat' }, svg);
        for (let lon = -180; lon <= 180; lon += 30) { const a = P([lon, -85]), c = P([lon, 85]); sv('line', { x1: a[0], y1: a[1], x2: c[0], y2: c[1] }, gr); }
        for (let lat = -60; lat <= 60; lat += 30) { const a = P([-180, lat]), c = P([180, lat]); sv('line', { x1: a[0], y1: a[1], x2: c[0], y2: c[1] }, gr); }
      }
      const land = sv('g', { class: 'land' }, svg), hiG = sv('g', { class: 'land-hi' }, svg);
      // zoom: the view starts on the wide box and closes in on the place; pins and the route wait until it lands
      let zEnd = null;
      if (v.zoom_from) {
        const bf = v.zoom_from === 'world' || v.zoom_from === true ? WORLD : v.zoom_from, a = P([bf[0], bf[3]]), c = P([bf[2], bf[1]]);
        let rw = Math.max(1, c[0] - a[0]), rh = Math.max(1, c[1] - a[1]); const cx = (a[0] + c[0]) / 2, cy = (a[1] + c[1]) / 2;
        if (rw / rh > mw / mh) rh = rw * mh / mw; else rw = rh * mw / mh;
        const zt0 = T(v.zoom_at != null ? v.zoom_at : v.at, 0.3), zd = +v.zoom_dur || 2.6; zEnd = zt0 + zd - S.start;
        S._ticks.push(t => { const q = E.io(clamp((t - zt0) / zd, 0, 1)), w_ = Math.exp(Math.log(rw) + (Math.log(mw) - Math.log(rw)) * q), h_ = w_ * mh / mw;
          const x_ = cx + (mw / 2 - cx) * q - w_ / 2, y_ = cy + (mh / 2 - cy) * q - h_ / 2;
          svg.setAttribute('viewBox', `${x_.toFixed(2)} ${y_.toFixed(2)} ${w_.toFixed(2)} ${h_.toFixed(2)}`); });
        sfx('whoosh_low', zt0, 0.3);
      }
      G.countries.forEach(c => {
        if (c.polar && !flat) return;                    // Antarctica: flat maps only (Mercator would stretch it across the frame)
        const d = c.r.map(r => 'M' + r.map(P).map(([x, y]) => x.toFixed(1) + ',' + y.toFixed(1)).join('L') + 'Z').join('');
        if (!isHi(c) || full) { const lp = sv('path', { d }, land); if (c.polar) lp.classList.add('ice'); if (!isHi(c)) return; }   // full maps: land under the highlight too
        const p = sv('path', { d }, hiG); p.style.fillOpacity = 0;
        const xy = c.r.flat().map(P), bw = Math.max(...xy.map(q => q[0])) - Math.min(...xy.map(q => q[0])), bh = Math.max(...xy.map(q => q[1])) - Math.min(...xy.map(q => q[1]));
        const soft = v.highlight_style === 'soft' || (v.highlight_style !== 'solid' && bw * bh > mw * mh * 1.5);   // zoomed inside it
        if (soft) p.classList.add('soft');
        A(p, 'fillo', T(v.highlight_at != null ? v.highlight_at : v.at, 0.4), 0.6, { base: soft ? 0.22 : 1 });
      });
      if (v.route && v.route.length > 1) {
        const q = v.route.map(P);
        let d = `M${q[0][0].toFixed(1)},${q[0][1].toFixed(1)}`;
        for (let i = 1; i < q.length; i++) {                       // gentle arcs between stops
          const [ax, ay] = q[i - 1], [bx, by] = q[i], mx = (ax + bx) / 2, mY = (ay + by) / 2, dx = bx - ax, dy = by - ay, bend = v.curve === false ? 0 : 0.18;
          d += ` Q${(mx - dy * bend).toFixed(1)},${(mY + dx * bend).toFixed(1)} ${bx.toFixed(1)},${by.toFixed(1)}`;
        }
        const path = sv('path', { d, class: 'route' + (v.dashed ? ' dashed' : '') }, svg), dot = sv('circle', { r: 11, class: 'route-dot' }, svg);
        const t0 = v.route_at != null ? T(v.route_at) : zEnd != null ? T(zEnd + 0.1) : T(v.at, 0.6), dur = v.route_dur || 2.2;
        S._layout.push(() => {
          const len = path.getTotalLength(); path.style.strokeDasharray = v.dashed ? '' : len; if (!v.dashed) path.style.strokeDashoffset = len;
          if (!v.dashed) A(path, 'draw', t0, dur, { len });
          S._pencils.push({ el: dot, path, len, t0, dur, map: true });
        });
        sfx('whoosh_low', t0, 0.25);
      }
      (v.points || []).forEach((p, i) => {
        const [x, y] = P([p.lon, p.lat]), g = sv('g', { class: 'mpin', transform: `translate(${x.toFixed(1)},${y.toFixed(1)})` }, svg);
        sv('circle', { r: 13 }, g); sv('circle', { r: 26, class: 'ring' }, g);
        if (p.label) { const tx = sv('text', { x: 22, y: -18 }, g); tx.textContent = p.label; }
        const t = p.at != null ? T(p.at) : (zEnd != null ? T(zEnd + 0.1) : T(v.at, 0.6)) + i * 0.4;
        g.style.opacity = 0; A(g, 'opacity', t, 0.25, { a: 0, b: 1 }); sfx('pop', t, 0.25);
      });
    },
    // line or bar chart from numbers (inline "data" or a CSV the renderer has read into it)
    chart(v, sc) {
      const data = v.data || [], cw = v.w || (WIDE ? 980 : 900), ch = v.h || (WIDE ? 560 : 640);
      const box = h('div', 'chartbox', sc); box.style.left = (v.x != null ? v.x : ART_X) + 'px'; box.style.top = (v.y != null ? v.y : ART_Y) + 'px';
      enter(box, v, 'fadeUp', 0.05, 0.45, 'translate(-50%,-50%)', 0);
      if (v.title) h('div', 'chart-title', box, esc(v.title));
      if (!data.length) return;
      const vals = data.map(d => +d.y), lo = v.zero === false ? Math.min(...vals) : Math.min(0, ...vals), hi = Math.max(...vals), pad = { l: 60, r: 60, t: 110, b: 70 };
      const X = i => pad.l + (data.length === 1 ? 0.5 : i / (data.length - 1)) * (cw - pad.l - pad.r), Y = y => ch - pad.b - (y - lo) / Math.max(1e-9, hi - lo) * (ch - pad.t - pad.b);
      const svg = sv('svg', { class: 'chart', viewBox: `0 0 ${cw} ${ch}`, width: cw, height: ch }, box);
      sv('line', { x1: pad.l, y1: ch - pad.b, x2: cw - pad.r, y2: ch - pad.b, class: 'axis' }, svg);
      const t0 = T(v.at, 0.3), dur = v.draw_dur || 1.8, every = Math.max(1, Math.ceil(data.length / 7));
      data.forEach((d, i) => { if (i % every && i !== data.length - 1) return; const tx = sv('text', { x: X(i), y: ch - pad.b + 44, class: 'xl' }, svg); tx.textContent = d.x; });
      if ((v.kind || 'line') === 'bar') {
        const bw = (cw - pad.l - pad.r) / data.length * 0.7;
        data.forEach((d, i) => {
          const x = pad.l + (i + 0.15) * (cw - pad.l - pad.r) / data.length, r = sv('rect', { x, y: Y(+d.y), width: bw, height: Y(lo) - Y(+d.y), class: 'bar' + (v.highlight_last && i === data.length - 1 ? ' hi' : '') }, svg);
          r.style.transformOrigin = `${x}px ${Y(lo)}px`; r.style.transform = 'scaleY(0)';
          A(r, 'growy', t0 + i / data.length * dur, 0.4, {});
        });
      } else {
        const d = data.map((pt, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)},${Y(+pt.y).toFixed(1)}`).join('');
        const path = sv('path', { d, class: 'line' }, svg);
        S._layout.push(() => { const len = path.getTotalLength(); path.style.strokeDasharray = len; path.style.strokeDashoffset = len; A(path, 'draw', t0, dur, { len }); });
      }
      const last = data[data.length - 1], lx = (v.kind || 'line') === 'bar' ? pad.l + (data.length - 0.5) * (cw - pad.l - pad.r) / data.length : X(data.length - 1);
      const end = sv('g', { class: 'chart-end' }, svg);
      if ((v.kind || 'line') !== 'bar') sv('circle', { cx: lx, cy: Y(+last.y), r: 12 }, end);
      const lab = sv('text', { x: Math.min(lx, cw - pad.r), y: Y(+last.y) - 26, class: 'endv' }, end);
      lab.textContent = (v.prefix || '') + (v.format === 'raw' ? last.y : new Intl.NumberFormat(D.number_locale || 'en-US').format(+last.y)) + (v.unit || '');
      end.style.opacity = 0; A(end, 'opacity', t0 + dur - 0.1, 0.3, { a: 0, b: 1 }); sfx('pop', t0 + dur, 0.3);
    },
    notepad(v, sc) { notepad(v, sc); },
    terminal(v, sc) { terminal(v, sc, v); },
    labfile(v, sc) { labfile(v, sc); },
    question(v, sc) {
      const q = h('div', 'qmark', sc, esc(v.mark || '?')); q.style.top = (v.y || 560) + 'px';
      enter(q, v, 'zoom', 0.05, 0.5);
      C(q, 'pulse', { amp: 0.015, sp: 3 });
      if (v.art) obj(Object.assign({ y: 1150, w: 360, z: 3 }, v.art), sc);
    },
    endcard(v, sc) {
      const e = h('div', 'end', sc); if (v.y) e.style.top = v.y + 'px';
      else if (H < 1500) { e.style.top = Math.round(H * 0.2) + 'px'; e.style.transform = `scale(${(H / 1750).toFixed(3)})`; e.style.transformOrigin = '50% 0'; }   // 16:9: fit the shorter frame
      const parts = [];
      if (v.kicker) parts.push(h('div', 'k', e, esc(v.kicker)));
      if (v.title) {
        const tt = h('div', 't', e, esc(v.title)); parts.push(tt);
        S._layout.push(() => {           // long titles ("GOOSEBUMPS") shrink to fit the frame (the 16:9 card is scaled down as a whole)
          const k = parseFloat((e.style.transform.match(/scale\(([\d.]+)\)/) || [])[1]) || 1, max = (W - 120) / k;
          tt.style.display = 'inline-block'; const w = tt.offsetWidth; tt.style.display = '';
          if (w > max) tt.style.fontSize = Math.floor(parseFloat(getComputedStyle(tt).fontSize) * max / w) + 'px';
        });
      }
      if (v.sub) parts.push(h('div', 's', e, esc(v.sub)));
      if (v.brand !== false) parts.push(h('div', 'b', e, esc(v.brand || D.brand.name)));
      if (v.next) { const n = h('div', 'next', h('div', '', e)); h('small', '', n, esc(v.next_label || 'NEXT PART')); h('span', '', n, esc(v.next)); parts.push(n); }
      if (v.cta !== false) { const f = h('div', 'follow', h('div', '', e), esc(v.cta || 'Follow')); parts.push(f); C(f, 'pulse', { amp: 0.035, sp: 5 }); }
      const t0 = T(v.at, 0.05);
      parts.forEach((p, i) => {
        const isT = p.classList.contains('t'), isF = p.classList.contains('follow');
        A(p, 'in', t0 + i * 0.32, 0.45, { style: isT ? 'blur' : isF ? 'pop' : 'fadeUp', pre: '', rot: p.classList.contains('next') ? -1 : 0 });
        if (isT) sfx('thud', t0 + i * 0.32, 0.45);
        if (isF) sfx('pop', t0 + i * 0.32, 0.4);
      });
    },
    none() {},
  };

  function terminal(v, sc, pos) {
    const box = h('div', 'term', sc);
    box.style.left = (pos.x || W / 2) + 'px'; box.style.top = (pos.y || Math.round(H * 0.78)) + 'px';
    if (pos.w) box.style.width = pos.w + 'px';
    const line = h('div', '', box);
    h('span', '', line, '&gt; ' + esc(v.prompt ? v.prompt + ': ' : ''));
    const typed = h('span', '', line), cur = h('span', 'cur', line, '_');
    const a = enter(box, v, 'fadeUp', 0.1, 0.35, 'translate(-50%,-50%)', pos.rot || 0);
    const tt = a.t0 + 0.3, td = v.type_dur || Math.max(0.5, (v.text || '').length * 0.07);
    A(typed, 'type', tt, td, { text: v.text || '' });
    A(cur, 'blink', a.t0);
    sfx('typing', tt, 0.22, td);
    if (v.progress != null) { const pr = h('i', '', h('div', 'prog', box)); A(pr, 'width', tt + td, v.progress_dur || 1.4, { to: v.progress * 100 }); }
    return box;
  }
  function labfile(v, sc) {
    const c = h('div', 'labfile', sc);
    c.style.left = (v.x || 760) + 'px'; c.style.top = (v.y || 1150) + 'px'; if (v.w) c.style.width = v.w + 'px';
    if (v.style) c.classList.add(String(v.style).replace(/[^a-z-]/g, ''));       // "document": letterhead, serif text, signature line
    if (v.kicker) h('div', 'k', c, esc(v.kicker));
    h('div', 't', c, esc(v.title || ''));
    (v.rows || []).forEach(r => h('div', 'r', c, esc(r[0]) + ': ' + (r[2] ? '<b>' + esc(r[1]) + '</b>' : esc(r[1]))));
    // the card is always pale: a light look accent (blueprint/chalkboard yellow, a pale brand colour) would vanish on it
    S._layout.push(() => { const card = lumOf(getComputedStyle(c).backgroundColor); c.querySelectorAll('.r b').forEach(b => {
      const L = lumOf(getComputedStyle(b).color); if (card != null && L != null && contrast(L, card) < 3) b.style.color = '#B3261E'; }); });
    if (v.signature) h('div', 'sig', c, `<span>${esc(v.signature)}</span>` + (v.signed_by ? `<small>${esc(v.signed_by)}</small>` : ''));
    enter(c, v, 'slideR', 0.1, 0.55, 'translate(-50%,-50%)', v.rot != null ? v.rot : 1.5);
    sfx('swish', T(v.at, 0.1), 0.3);
  }

  // ---------- notepad with a pencil that actually writes ----------
  function notepad(v, sc) {
    const pad = h('div', 'notepad', sc);
    pad.style.top = (v.y || (SPLIT ? 210 : 640)) + 'px';
    const pw = v.w || 912, px = v.x != null ? v.x : (SPLIT ? ART_X : null);     // x = centre, like other elements
    if (v.w) pad.style.width = (pw - 190) + 'px';                                // css width excludes padding
    if (px != null) pad.style.left = Math.round(Math.min(W - pw - 16, Math.max(16, px - pw / 2))) + 'px';
    const rows = Math.max(v.min_rows || 4, (v.lines || []).length);
    pad.style.minHeight = (110 + rows * 100 + 70) + 'px';
    if (v.title) h('div', 'np-title', pad, esc(v.title));
    const a0 = enter(pad, v, 'fadeUp', 0.05, 0.45, '', v.rot != null ? v.rot : -1.2);
    let tcur = a0.t0 + 0.4;
    const segs = [];   // pencil path segments (filled in layout pass)
    const todo = [];
    (v.lines || []).map(l => typeof l === "string" ? { text: l } : l).forEach((ln) => {   // plain strings work too
      const row = h('div', 'np-row', pad);
      let box = null;
      if (ln.box || ln.mark) box = h('span', 'np-box', row);
      const tx = h('span', 'np-text', row);
      const t = h('span', 't', tx, esc(ln.text));
      const tw = ln.at != null ? T(ln.at) : tcur;
      const wd = ln.write_dur || Math.max(0.35, String(ln.text).length * 0.055);
      A(t, 'in', tw, wd, { style: 'wipe', pre: '', rot: 0 });
      todo.push({ kind: 'write', el: t, t0: tw, dur: wd });
      sfx('scribble', tw, 0.25, wd);
      tcur = tw + wd + 0.15;
      if (ln.highlight) { const hl = h('i', 'np-hl', tx); const th = T(ln.highlight_at, ln.highlight_at == null ? null : 0) ; const t0 = ln.highlight_at != null ? th : tcur; A(hl, 'width', t0, 0.45, { to: 104 }); tcur = t0 + 0.5; }
      if (ln.strike) {
        const st = h('i', 'np-strike', tx);
        const t0 = ln.strike_at != null ? T(ln.strike_at) : tcur;
        A(st, 'width', t0, 0.35, { to: 106 });
        todo.push({ kind: 'strike', el: tx, t0, dur: 0.35 }); sfx('scratch', t0, 0.35); tcur = t0 + 0.45;
      }
      if (ln.circle) {
        const s2 = sv('svg', { class: 'np-circ', viewBox: '0 0 100 40', preserveAspectRatio: 'none' }, tx);
        const el = sv('ellipse', { cx: 50, cy: 20, rx: 48, ry: 18, fill: 'none', stroke: 'var(--accent)', 'stroke-width': 2.2, 'vector-effect': 'non-scaling-stroke', class: 'draw' }, s2);
        el.style.strokeWidth = '6px';
        const t0 = ln.circle_at != null ? T(ln.circle_at) : tcur;
        S._layout.push(() => { const len = el.getTotalLength() * 1.02; el.style.strokeDasharray = len; el.style.strokeDashoffset = len; A(el, 'draw', t0, 0.5, { len }); });
        tcur = t0 + 0.55;
      }
      if (ln.replace) {
        const nw = h('span', 'np-new', tx, esc(ln.replace));
        const t0 = ln.replace_at != null ? T(ln.replace_at) : tcur;
        A(nw, 'in', t0, 0.5, { style: 'wipe', pre: '', rot: -3 });
        todo.push({ kind: 'write', el: nw, t0, dur: 0.5 }); tcur = t0 + 0.6;
      }
      if (ln.mark && box) {
        const s2 = sv('svg', { viewBox: '0 0 78 78' }, box);
        const d = ln.mark === 'check' ? 'M14 40 L32 60 L66 12' : 'M14 14 L64 64 M64 14 L14 64';
        const pth = sv('path', { d, fill: 'none', stroke: 'var(--accent)', 'stroke-width': 9, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, s2);
        const t0 = ln.mark_at != null ? T(ln.mark_at) : tcur;
        S._layout.push(() => { const len = pth.getTotalLength(); pth.style.strokeDasharray = len; pth.style.strokeDashoffset = len; A(pth, 'draw', t0, 0.3, { len }); });
        todo.push({ kind: 'mark', el: box, t0, dur: 0.3 }); sfx('scratch', t0, 0.3); tcur = t0 + 0.4;
      }
    });
    if (v.pencil === false) return;
    const pencil = h('div', 'pencil', sc, PENCIL);
    S._layout.push(() => {
      const sr = stage.getBoundingClientRect();
      todo.sort((a, b) => a.t0 - b.t0).forEach(td => {
        const r = td.el.getBoundingClientRect();
        const y = r.top - sr.top + r.height * 0.62, x0 = r.left - sr.left, x1 = r.right - sr.left;
        if (td.kind === 'mark') segs.push({ t0: td.t0, dur: td.dur, x0: x0 + 6, y0: r.top - sr.top + 8, x1: x1 - 6, y1: r.bottom - sr.top - 8 });
        else segs.push({ t0: td.t0, dur: td.dur, x0, y0: y, x1, y1: y - (td.kind === 'strike' ? 10 : 0) });
      });
    });
    S._pencils.push({ el: pencil, segs });
  }
  function applyPencil(pc, t) {
    if (arguments[0].map) { const p = arguments[0], q = clamp((arguments[1] - p.t0) / p.dur, 0, 1), pt = p.path.getPointAtLength(E.io(q) * p.len);
      p.el.setAttribute('cx', pt.x); p.el.setAttribute('cy', pt.y); p.el.style.opacity = arguments[1] < p.t0 ? 0 : 1; return; }
    const g = pc.segs; if (!g.length) return;
    const first = g[0], last = g[g.length - 1], end = last.t0 + last.dur;
    let x, y, o = 1;
    if (t < first.t0 - 0.35 || t > end + 0.6) { pc.el.style.opacity = 0; return; }
    if (t < first.t0) { const q = E.out((t - (first.t0 - 0.35)) / 0.35); x = first.x0 + 400 * (1 - q); y = first.y0 + 300 * (1 - q); }
    else if (t > end) { const q = E.inq((t - end) / 0.6); x = last.x1 + 500 * q; y = last.y1 + 350 * q; }
    else {
      let i = g.findIndex(s => t >= s.t0 && t <= s.t0 + s.dur);
      if (i >= 0) { const s = g[i], q = (t - s.t0) / s.dur; x = s.x0 + (s.x1 - s.x0) * q; y = s.y0 + (s.y1 - s.y0) * q + Math.sin(t * 40) * 4; }
      else { // gliding between segments
        i = g.findIndex(s => s.t0 > t); const a = g[i - 1], b = g[i];
        const q = E.io(clamp((t - (a.t0 + a.dur)) / Math.max(0.01, b.t0 - (a.t0 + a.dur)), 0, 1));
        x = a.x1 + (b.x0 - a.x1) * q; y = a.y1 + (b.y0 - a.y1) * q - Math.sin(q * Math.PI) * 30;
      }
    }
    pc.el.style.opacity = o;
    pc.el.style.transform = `translate(${x}px,${y - 22}px) rotate(-38deg)`;
  }
  // solid fills only: a gradient defined inside another (hidden) scene would not paint
  const PENCIL = `<svg viewBox="0 0 300 44" width="300" height="44">
    <path d="M0 22 L14 18 L14 26 Z" fill="#2a2a2a"/><path d="M14 18 L54 4 L54 40 L14 26 Z" fill="#E9C9A0"/>
    <path d="M54 4 H272 V16 H54 Z" fill="#E0473C"/><path d="M54 16 H272 V30 H54 Z" fill="#C2271F"/><path d="M54 30 H272 V40 H54 Z" fill="#8E1A14"/>
    <path d="M54 16 H272" stroke="rgba(255,255,255,.25)" stroke-width="3"/><rect x="272" y="4" width="28" height="36" rx="3" fill="#BDBDBD"/><path d="M276 4 v36 M284 4 v36 M292 4 v36" stroke="#999" stroke-width="2"/></svg>`;

  // ---------- art kit: shared defs any SVG can use via url(#kit-…) ----------
  const hatch = (id, ang, gap, col, op, w) => `<pattern id="${id}" width="${gap}" height="${gap}" patternUnits="userSpaceOnUse" patternTransform="rotate(${ang})"><line x1="0" y1="0" x2="0" y2="${gap}" stroke="${col}" stroke-width="${w}" opacity="${op}"/></pattern>`;
  const lin = (id, a, b, op1 = 1, op2 = 1) => `<linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${a}" stop-opacity="${op1}"/><stop offset="1" stop-color="${b}" stop-opacity="${op2}"/></linearGradient>`;
  const rad = (id, a, b, op1 = 1, op2 = 1, cx = .4, cy = .35, r = .75) => `<radialGradient id="${id}" cx="${cx}" cy="${cy}" r="${r}"><stop offset="0" stop-color="${a}" stop-opacity="${op1}"/><stop offset="1" stop-color="${b}" stop-opacity="${op2}"/></radialGradient>`;
  const ART_KIT = `<svg width="0" height="0" style="position:absolute" aria-hidden="true"><defs>
    ${hatch('kit-hatch', 45, 9, '#2b2420', .35, 1.6)}${hatch('kit-hatch-r', -45, 9, '#2b2420', .35, 1.6)}
    ${hatch('kit-hatch-fine', 40, 6, '#2b2420', .25, 1.1)}${hatch('kit-hatch-dense', 45, 5, '#2b2420', .5, 1.4)}
    ${hatch('kit-hatch-light', 45, 9, '#EFEAE0', .3, 1.5)}${hatch('kit-hatch-red', 45, 8, '#8E1A14', .45, 1.5)}
    <pattern id="kit-cross" width="9" height="9" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><path d="M0 0V9M0 0H9" stroke="#2b2420" stroke-width="1.3" opacity=".35"/></pattern>
    <pattern id="kit-stipple" width="10" height="10" patternUnits="userSpaceOnUse"><circle cx="2" cy="3" r="1.1" fill="#2b2420" opacity=".4"/><circle cx="7" cy="8" r=".9" fill="#2b2420" opacity=".35"/><circle cx="8" cy="2" r=".7" fill="#2b2420" opacity=".3"/></pattern>
    ${lin('kit-skin', '#F2D4B8', '#D4A27C')}${rad('kit-skin-r', '#F4DAC0', '#CF9C74')}
    ${rad('kit-flesh', '#F6D6CC', '#D3918A')}${rad('kit-organ', '#EE7D6E', '#A3312A')}
    ${lin('kit-blood', '#DA3A30', '#861812')}${rad('kit-bone', '#FBF5E8', '#D6C6A6')}
    ${lin('kit-xray', '#9FD0FF', '#4E86C8', .45, .15)}${lin('kit-metal', '#F6F7F8', '#8E959C')}
    ${lin('kit-glass', '#FFFFFF', '#DDE8EE', .6, .15)}${lin('kit-water', '#CFE8F6', '#79B0D6', .85, .9)}
    ${lin('kit-wood', '#A06A47', '#6B4A33')}${lin('kit-leaf', '#97B27B', '#5D784B')}${lin('kit-cloth', '#AFC2D4', '#6E879F')}
    ${rad('kit-glow-red', '#FF4A3A', '#FF4A3A', .7, 0, .5, .5, .5)}${rad('kit-glow-blue', '#9FD0FF', '#9FD0FF', .7, 0, .5, .5, .5)}
    ${rad('kit-glow-warm', '#FFF2C0', '#FF9A3D', 1, 0, .5, .5, .5)}${rad('kit-shade', '#000', '#000', 0, .32, .35, .3)}
    <filter id="kit-rough" x="-5%" y="-5%" width="110%" height="110%"><feTurbulence type="fractalNoise" baseFrequency=".04" numOctaves="2" seed="3"/><feDisplacementMap in="SourceGraphic" scale="3.2"/></filter>
    <filter id="kit-shadow" x="-20%" y="-20%" width="140%" height="160%"><feDropShadow dx="0" dy="12" stdDeviation="10" flood-opacity=".22"/></filter>
    <filter id="kit-glow" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="8" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
  </defs></svg>`;

  // ---------- overlays ----------
  function overlay(o, sc, svgLayer) {
    const DEFPOS = { unitgrid: [W / 2, WIDE ? Math.round(H * 0.56) : Math.round(H * 0.55)], gauge: [W / 2, WIDE ? Math.round(H * 0.56) : Math.round(H * 0.55)], strike: [W / 2, WIDE ? Math.round(H * 0.56) : Math.round(H * 0.52)], lineup: [W / 2, WIDE ? Math.round(H * 0.56) : Math.round(H * 0.5)], pill: [WIDE ? 80 : 64, WIDE ? Math.round(H * 0.7) : Math.round(H * 0.74), 'left'], facts: [WIDE ? Math.round(W * 0.6) : 70, WIDE ? Math.round(H * 0.3) : Math.round(H * 0.6), 'left'],
      suspects: [W / 2, WIDE ? Math.round(H * 0.46) : Math.round(H * 0.5)],
      checklist: [WIDE ? Math.round(W * 0.56) : 90, WIDE ? Math.round(H * 0.42) : Math.round(H * 0.62), 'left'], line: [W / 2, WIDE ? Math.round(H * 0.68) : Math.round(H * 0.68)],
      radar: [W / 2, WIDE ? H / 2 : Math.round(H * 0.47)], meter: [W / 2, WIDE ? Math.round(H * 0.6) : Math.round(H * 0.62)], flip: [W / 2, WIDE ? Math.round(H * 0.52) : Math.round(H * 0.5)], clock: [W / 2, WIDE ? Math.round(H * 0.54) : Math.round(H * 0.52)], paper: [W / 2, WIDE ? Math.round(H * 0.55) : Math.round(H * 0.52)], ruler: [W / 2, WIDE ? Math.round(H * 0.78) : Math.round(H * 0.62)],
      rings: [W / 2, H / 2], reticle: [W / 2, H / 2], spotlight: [W / 2, H / 2] };
    const dp = DEFPOS[o.type]; if (dp) { if (o.x == null) o.x = dp[0]; if (o.y == null) o.y = dp[1]; if (dp[2] && !o.anchor) o.anchor = dp[2]; }
    if (DEFPOS[o.type] && typeof o.x === 'string') o.x = PX(o.x, W, W / 2);
    if (DEFPOS[o.type] && typeof o.y === 'string') o.y = PX(o.y, H, H / 2);
    const x = o.x != null ? o.x : TXT_X, y = o.y != null ? o.y : Math.round(H * (SPLIT ? 0.72 : 0.78)), rot = o.rot || 0;
    const place = (el, defEnter, defDur) => {
      o._el = el;                              // for the overlap rule below (a later chip on top of this one ends it)
      el.style.left = x + 'px'; el.style.top = y + 'px';
      S._layout.push(() => {                 // keep it on the canvas: long captions near an edge used to lose letters
        const w = el.offsetWidth, left = o.anchor === 'left';
        if (!w) return;
        // only fix what would really be cut off: keep 4 px inside the frame at this scene's largest camera zoom
        const k = camZoom(S);
        const cx = W / 2, L = cx - (cx - 4) / k, R = cx + (W - 4 - cx) / k;
        if (w > R - L) return;
        const nx = left ? Math.min(Math.max(x, L), R - w) : Math.min(Math.max(x, L + w / 2), R - w / 2);
        if (Math.abs(nx - x) > 0.5) el.style.left = Math.round(nx) + 'px';
      });
      return enter(el, o, defEnter, 0.2, defDur || 0.4, o.anchor === 'left' ? 'translate(0,-50%)' : 'translate(-50%,-50%)', rot);
    };
    switch (o.type) {
      case 'art': obj(o, sc, { w: 400, motion: 'none', shadow: false }); break;
      // ----- world-look labels and graphics (light, small, on top of the picture) -----
      case 'pill': {          // "ICE: SAFE ✓": a small dark label, bottom-left unless placed or pinned to an actor ("on")
        const e = h('div', 'ov pill' + (o.style ? ' ' + o.style : ''), sc);
        h('span', '', e, esc(o.text));
        const mk = String(o.mark || '').toLowerCase();
        if (mk && mk !== 'none') h('b', 'mk ' + (/^(x|cross|no)$/.test(mk) ? 'no' : /^(\?|q)$/.test(mk) ? 'q' : 'ok'), e, /^(x|cross|no)$/.test(mk) ? '✕' : /^(\?|q)$/.test(mk) ? '?' : '✓');
        if (follow(o, e, 0, 0, { above: true, keep: true })) { e.style.transform = 'translate(-50%,-50%)'; enter(e, o, 'pop', 0.2, 0.35, 'translate(-50%,-50%)', rot); }
        else place(e, 'fadeUp', 0.35);
        sfx('pop', T(o.at, 0.2), 0.14);
        break;
      }
      case 'line': {          // a keyword line with a hand-drawn underline ("IT NEVER STOPPED GROWING")
        const e = h('div', 'ov kline' + (o.style ? ' ' + o.style : ''), sc);
        h('span', '', e, esc(o.text));
        if (o.size) e.style.fontSize = o.size + 'px';
        const u = h('i', 'kl-u', e);                              // a marker stroke wiped in left to right
        if (o.color) u.style.background = o.color;
        const a = place(e, 'fade', 0.3);
        A(u, 'in', a.t0 + 0.2, 0.45, { style: 'wipe', pre: '', rot: -0.8 });
        sfx('scribble', a.t0 + 0.2, 0.18);
        break;
      }
      case 'facts': {         // a stack of short facts that land one by one; the last one is red (the punch)
        const box = h('div', 'ov facts', sc);
        const items = [].concat(o.items || []).map(it => (typeof it === 'string' ? { text: it } : it || {}));
        const a = place(box, 'show', 0.01);
        items.forEach((it, i) => {
          const red = it.red != null ? it.red : (o.red_last !== false && i === items.length - 1 && items.length > 1);
          const r = h('div', 'fact' + (red ? ' red' : ''), box, esc(it.text));
          const t = it.at != null ? T(it.at) : a.t0 + i * (+o.gap || 1.1);
          A(r, 'in', t, 0.4, { style: 'wipe', pre: '', rot: 0 });
          sfx(red ? 'impact' : 'swish', t, red ? 0.3 : 0.12);
        });
        break;
      }
      case 'lineup': {        // "18 metres long": the subject next to a person, a bus, a blue whale... all to one scale
        const box = h('div', 'ov lineup', sc);
        const bw = +o.w || Math.round(W * (WIDE ? 0.8 : 0.88)), bh = +o.h || Math.round(H * (WIDE ? 0.46 : 0.3));
        box.style.width = bw + 'px';
        if (o.title) h('div', 'lu-t', box, esc(o.title));
        const stage_ = h('div', 'lu-stage', box); stage_.style.height = (bh + 96) + 'px';
        const items = (o._items || [].concat(o.items || [])).map(it => (typeof it === 'string' ? { text: it } : it || {}));
        const shapeOf = it => LINEUP_SHAPES[it.shape] || LINEUP_SHAPES[String(it.text || '').toLowerCase()] || LINEUP_SHAPES.box;
        // real size of each item in metres: "size" is its length (things lying down) or height (things standing up)
        const dims = items.map(it => {
          const sh = shapeOf(it), z = Math.max(0.01, +it.size || sh.size);
          return sh.dim === 'h' ? { w: z * sh.vw / sh.vh, h: z, sh } : { w: z, h: z * sh.vh / sh.vw, sh };
        });
        const gap = 34, sumW = dims.reduce((a, d) => a + d.w, 0), maxH = Math.max(...dims.map(d => d.h));
        const k = Math.min((bw - gap * (items.length - 1)) / Math.max(1e-6, sumW), bh / Math.max(1e-6, maxH));
        const svg = sv('svg', { class: 'lu-svg', width: bw, height: bh + 6, viewBox: `0 0 ${bw} ${bh + 6}` }, stage_);
        const ground = bh + 2, used = sumW * k + gap * (items.length - 1);
        sv('path', { class: 'lu-ground', d: `M0 ${ground} H${bw}` }, svg);
        const a0 = place(box, 'show', 0.01);
        let x0 = (bw - used) / 2;
        const rows = [];                       // label rows: a label that would overlap the one before drops a row
        const fmt = (v, it) => { const u = it.unit || o.unit || 'm', f = u === 'ft' ? v * 3.28084 : v;
          return (f >= 100 ? Math.round(f).toLocaleString('en') : f >= 10 ? Math.round(f) : (Math.round(f * 10) / 10)) + ' ' + u; };
        items.forEach((it, i) => {
          const d = dims[i], pw = Math.max(3, d.w * k), ph = Math.max(3, d.h * k), cx = x0 + pw / 2, xi = x0;
          const subj = !!(it.subject || (o.subject && it.text === o.subject));
          const g = sv('g', { class: 'lu-item' + (subj ? ' is-subject' : '') }, svg);
          const p = sv('path', { d: d.sh.d, 'fill-rule': 'evenodd' }, g);
          const lab = h('div', 'lu-l' + (subj ? ' is-subject' : ''), stage_);
          lab.innerHTML = `<b>${esc(it.text || '')}</b><span>${fmt(+it.size || d.sh.size, it)}</span>`;
          const lw = Math.max(String(it.text || '').length, 6) * (subj ? 20 : 16.5) + 16;
          let row = rows.findIndex(r => r < cx - lw / 2); if (row < 0) { row = rows.length; rows.push(0); }
          rows[row] = cx + lw / 2;
          lab.style.left = cx.toFixed(0) + 'px'; lab.style.top = (ground + 12 + row * 76) + 'px';
          let ptr = null;
          if (ph < 22) { ptr = h('div', 'lu-ptr', stage_, '▼'); ptr.style.left = cx.toFixed(0) + 'px'; ptr.style.top = (ground - ph - 40) + 'px'; }
          const tIn = it.in != null ? T(it.in) : a0.t0 + i * (+o.gap || 0.75);
          const sx = pw / d.sh.vw, sy = ph / d.sh.vh;
          sfx(subj ? 'impact' : 'pop', tIn, subj ? 0.32 : 0.14);
          S._ticks.push(t => {
            const q = clamp((t - tIn) / 0.5, 0, 1), e = E.out ? E.out(q) : q;
            g.setAttribute('transform', `translate(${xi.toFixed(1)} ${ground}) scale(${sx.toFixed(4)} ${(sy * Math.max(0.001, e)).toFixed(4)}) translate(0 ${-d.sh.vh})`);
            g.style.opacity = q > 0 ? 1 : 0;
            const ql = clamp((t - tIn - 0.25) / 0.3, 0, 1); lab.style.opacity = ql; if (ptr) ptr.style.opacity = ql;
            if (subj) { const c = clamp((t - tIn) / 0.9, 0, 1); lab.querySelector('span').textContent = fmt((+it.size || d.sh.size) * (E.out ? E.out(c) : c), it); }
          });
          x0 += pw + gap;
        });
        break;
      }
      case 'suspects': {      // "what scares an orca?": the usual answers as cards, crossed out one by one, then the real one revealed
        const box = h('div', 'ov suspects', sc);
        if (o.title) h('div', 'sus-t', box, esc(o.title));
        const row = h('div', 'sus-row', box);
        const items = [].concat(o.items || []).map(it => (typeof it === 'string' ? { text: it } : it || {}));
        const picOf = it => {                     // a file, or the picture of an actor (this scene's, or any scene's with that image_key)
          if (it.image) return { src: it.image }; if (it.svg) return { svg: it.svg };
          const all = scenes.flatMap(z => z.actors || []);
          const a = it.actor ? (S.actors || []).find(q => q && q.id === it.actor) || all.find(q => q && q.id === it.actor) : it.image_key ? all.find(q => q && q.image_key === it.image_key && q.image) : null;
          return a ? (a.image ? { src: a.image } : a.svg ? { svg: a.svg } : null) : null;
        };
        const a0 = place(box, 'show', 0.01);
        const cw = +o.card_w || (WIDE ? Math.min(460, (W * 0.88) / Math.max(1, items.length) - 24) : Math.min(320, (W * 0.94) / Math.max(1, items.length) - 18));
        items.forEach((it, i) => {
          const card = h('div', 'sus-card', row); card.style.width = cw.toFixed(0) + 'px';
          const pic = h('div', 'sus-pic', card), src = picOf(it);
          const qm = h('b', 'sus-q', pic, '?');
          let img = null; if (src && src.src) { img = h('img', '', pic); img.src = src.src; img.alt = ''; } else if (src && src.svg) img = h('div', 'sus-svg', pic, src.svg);
          const lab = h('div', 'sus-l', card, esc(it.text || '?'));
          const x = sv('svg', { class: 'sus-x' }, card), x1 = sv('path', {}, x), x2 = sv('path', {}, x);
          const lens = [0, 0];
          S._layout.push(() => {                 // drawn at the card's real size, so the strokes keep their width and draw in cleanly
            const cw_ = card.offsetWidth, ch = card.offsetHeight, m = Math.min(cw_, ch) * 0.12;
            x.setAttribute('viewBox', `0 0 ${cw_} ${ch}`);
            x1.setAttribute('d', `M${m} ${m} L${cw_ - m} ${ch - m}`); x2.setAttribute('d', `M${cw_ - m} ${m} L${m} ${ch - m}`);
            [x1, x2].forEach((p, j) => { lens[j] = p.getTotalLength(); p.style.strokeDasharray = lens[j]; p.style.strokeDashoffset = lens[j]; });
          });
          const tIn = it.in != null ? T(it.in) : a0.t0 + i * (+o.gap || 0.7);
          A(card, 'in', tIn, 0.4, { style: 'fadeUp', pre: '', rot: 0 });
          sfx('pop', tIn, 0.14);
          const tOut = it.out != null ? T(it.out) : null, tRev = it.reveal != null ? T(it.reveal) : null;
          if (tOut != null) sfx('scribble', tOut, 0.2);
          if (tRev != null) { sfx('impact', tRev, 0.3); if (it.answer) lab.dataset.answer = it.answer; }
          // a crossed-out card fades to grey; a hidden card shows "?" until its reveal, then its picture and name
          const hidden = tRev != null;
          S._ticks.push(t => {
            const out = tOut != null && t >= tOut, rev = hidden && t >= tRev;
            const k = out ? clamp((t - tOut - 0.2) / 0.4, 0, 1) : 0;
            const f = k ? `grayscale(${k}) brightness(${(1 - 0.5 * k).toFixed(2)})` : ''; pic.style.filter = f; lab.style.filter = f;
            [x1, x2].forEach((p, j) => { const d = tOut == null ? 0 : clamp((t - tOut - j * 0.16) / 0.22, 0, 1); p.style.strokeDashoffset = (lens[j] * (1 - E.io(d))).toFixed(1); p.style.opacity = d > 0 ? 1 : 0; });
            if (img) img.style.opacity = hidden && !rev ? 0 : 1;
            qm.style.opacity = img && (!hidden || rev) ? 0 : 1;
            if (hidden) { card.classList.toggle('is-answer', rev); lab.textContent = rev && it.answer ? it.answer : (it.text || '?');
              const q = rev ? clamp((t - tRev) / 0.35, 0, 1) : 0; card.style.transform = q && q < 1 ? `scale(${(1 + 0.12 * Math.sin(q * Math.PI)).toFixed(3)})` : ''; }
          });
        });
        break;
      }
      case 'checklist': {     // ticks (or red crosses) drawn in one by one
        const box = h('div', 'ov checklist', sc);
        const items = [].concat(o.items || []).map(it => (typeof it === 'string' ? { text: it } : it || {}));
        const a = place(box, 'show', 0.01);
        items.forEach((it, i) => {
          const no = /^(x|cross|no)$/i.test(String(it.mark || o.mark || ''));
          const r = h('div', 'ck' + (no ? ' no' : ''), box);
          const cb = sv('svg', { class: 'cb', viewBox: '0 0 24 24' }, r);
          sv('rect', { x: 1.5, y: 1.5, width: 21, height: 21, rx: 3 }, cb);
          const m = sv('path', { d: no ? 'M6 6 L18 18 M18 6 L6 18' : 'M5 12.5 L10 17.5 L19.5 6', pathLength: 1, class: 'mk' }, cb);
          m.style.strokeDasharray = 1;
          h('span', '', r, esc(it.text));
          const t = it.at != null ? T(it.at) : a.t0 + i * (+o.gap || 1.0);
          A(r, 'in', t, 0.35, { style: 'fadeUp', pre: '', rot: 0 });
          A(m, 'draw', t + 0.25, 0.3, { len: 1 });
          sfx('scribble', t + 0.25, 0.16);
        });
        break;
      }
      case 'rings': {         // sonar / sound rings spreading from a point or an actor; "dir" turns them into arcs (")))")
        const R = PX(o.r, W, o.on ? Math.max(180, onSize(o) * 0.6) : 260), n = +o.n || 3, per = +o.period || 1.6, col = o.color || 'rgba(190,240,255,.85)';
        const g = h('div', 'ov-free rings', sc); g.style.width = g.style.height = (2 * R) + 'px';
        if (!follow(o, g, 0, 0)) { g.style.left = x + 'px'; g.style.top = y + 'px'; }
        const svg = sv('svg', { viewBox: `0 0 ${2 * R} ${2 * R}` }, g);
        const DIR = { right: 0, down: 90, left: 180, up: 270 }, dir = o.dir == null ? null : (DIR[o.dir] != null ? DIR[o.dir] : +o.dir), spread = (+o.spread || 70) * Math.PI / 180;
        const els = Array.from({ length: n }, () => sv('path', { fill: 'none', stroke: col, 'stroke-width': o.width || 4, 'stroke-linecap': 'round' }, svg));
        const ta = T(o.at, 0.2), tb = o.until != null ? T(o.until) : Infinity;
        A(g, 'show', ta, 0.01);
        for (let k = 0; k < Math.min(n, 3); k++) if (o.sfx !== false) cue(o.sfx || { find: 'sonar ping', fallback: 'ding', vol: 0.18 }, ta + k * per, 0.18);
        S._ticks.push(t => {
          els.forEach((el, k) => {
            if (t < ta || t > tb + per) { el.style.opacity = 0; return; }
            const ph = (((t - ta) / per + k / n) % 1 + 1) % 1, r = 10 + ph * (R - 14);
            if (t - ta < (k ? per * (1 - k / n) : 0)) { el.style.opacity = 0; return; }       // each ring is born at the centre, not mid-way
            let d;
            if (dir == null) d = `M ${R - r} ${R} a ${r} ${r} 0 1 0 ${2 * r} 0 a ${r} ${r} 0 1 0 ${-2 * r} 0`;
            else { const a0 = dir * Math.PI / 180 - spread / 2, a1 = a0 + spread; d = `M ${R + r * Math.cos(a0)} ${R + r * Math.sin(a0)} A ${r} ${r} 0 0 1 ${R + r * Math.cos(a1)} ${R + r * Math.sin(a1)}`; }
            el.setAttribute('d', d); el.style.opacity = ((1 - ph) * (o.max || 0.9) * (t > tb ? 0 : 1)).toFixed(3);
          });
        });
        break;
      }
      case 'reticle': {       // target brackets that close in on something (an actor with "on", or x/y), with a small label
        const wv = PX(o.w, W, o.on ? Math.max(130, onSize(o) * 0.75) : 240), hv = PX(o.h, H, o.on ? Math.max(110, onSize(o) * 0.45) : wv), col = o.color || '#E0412F';
        const g = h('div', 'ov-free reticle', sc); g.style.width = wv + 'px'; g.style.height = hv + 'px';
        if (!follow(o, g, 0, 0)) { g.style.left = x + 'px'; g.style.top = y + 'px'; }
        const svg = sv('svg', { viewBox: `0 0 ${wv} ${hv}`, overflow: 'visible' }, g), L = Math.min(wv, hv) * 0.22;
        sv('path', { d: `M0 ${L} V0 H${L} M${wv - L} 0 H${wv} V${L} M${wv} ${hv - L} V${hv} H${wv - L} M${L} ${hv} H0 V${hv - L}`, fill: 'none', stroke: col, 'stroke-width': o.width || 5 }, svg);
        if (o.text) { const lb = h('div', 'rt-label', g, esc(o.text)); lb.style.color = col; }
        enter(g, o, 'zoom', 0.2, 0.35, 'translate(-50%,-50%)', 0);
        if (o.blink !== false) { const t1 = T(o.at, 0.2) + 0.45; S._ticks.push(t => { if (t > t1 && t < t1 + 0.5 && Math.floor((t - t1) * 8) % 2 === 0) g.style.opacity = 0.25; }); }
        sfx('tick_roll', T(o.at, 0.2), 0.14);
        break;
      }
      case 'spotlight': {     // everything goes dark except a circle of light (on an actor, or at x/y)
        const e = h('div', 'ov-free spot', sc), r = PX(o.r, W, o.on ? Math.max(200, onSize(o) * 0.42) : 300);
        e.style.setProperty('--r', r + 'px'); e.style.setProperty('--a', o.dark != null ? o.dark : 0.9);
        const ac = o.on && S._actors && S._actors[o.on];
        if (ac) S._ticks.push(t => { const p = ac.pos(t); e.style.setProperty('--x', p[0].toFixed(0) + 'px'); e.style.setProperty('--y', p[1].toFixed(0) + 'px'); });
        else { e.style.setProperty('--x', x + 'px'); e.style.setProperty('--y', y + 'px'); }
        A(e, 'show', T(o.at, 0.2), +o.dur || 0.7);
        if (o.until != null) A(e, 'out', T(o.until), 0.5);
        break;
      }
      case 'echo': {          // echolocation: a ping spreads from one actor, reaches another (it glows), and a fainter echo comes back
        const src = S._actors && S._actors[o.on], dst = S._actors && S._actors[o.to];
        if (!src || !dst) { console.warn(`echo: needs "on" and "to" actor ids in this scene (${o.on} → ${o.to})`); break; }
        const col = o.color || 'rgba(190,240,255,.9)', fly = +o.travel || 0.9;
        const svg = sv('svg', { class: 'ov-echo', viewBox: `0 0 ${W} ${H}`, width: W, height: H }, sc);
        const times = (o.pings ? [].concat(o.pings) : [o.at != null ? o.at : 0.2]).map(p => T(p));
        const glow = h('div', 'echo-glow', sc); glow.style.opacity = 0;
        const shots = times.map(tp => {
          const out = sv('circle', { fill: 'none', stroke: col, 'stroke-width': o.width || 5 }, svg), back = sv('circle', { fill: 'none', stroke: col, 'stroke-width': (o.width || 5) * 0.6, 'stroke-dasharray': '14 10' }, svg);
          if (o.sfx !== false) { cue(o.sfx || { find: 'sonar ping', fallback: 'ding', vol: 0.2 }, tp, 0.2); cue(o.echo_sfx || { find: 'sonar ping', fallback: 'ding', vol: 0.08 }, tp + 2 * fly, 0.08); }
          return { tp, out, back };
        });
        S._ticks.push(t => {
          const a = src.pos(t), b = dst.pos(t), dist = Math.hypot(b[0] - a[0], b[1] - a[1]) + dst.w * 0.15;
          let lit = 0;
          for (const s_ of shots) {
            const u = (t - s_.tp) / fly, v = (t - s_.tp - fly) / fly;
            if (u >= 0 && u <= 1.15) { s_.out.setAttribute('cx', a[0].toFixed(1)); s_.out.setAttribute('cy', a[1].toFixed(1)); s_.out.setAttribute('r', (8 + u * dist).toFixed(1)); s_.out.style.opacity = (0.95 * (1 - 0.6 * u) * (u > 1 ? (1.15 - u) / 0.15 : 1)).toFixed(3); }
            else s_.out.style.opacity = 0;
            if (v >= 0 && v <= 1) { s_.back.setAttribute('cx', b[0].toFixed(1)); s_.back.setAttribute('cy', b[1].toFixed(1)); s_.back.setAttribute('r', (8 + v * dist).toFixed(1)); s_.back.style.opacity = (0.7 * (1 - v)).toFixed(3); }
            else s_.back.style.opacity = 0;
            if (v >= -0.05 && v < 0.7) lit = Math.max(lit, 1 - Math.max(0, v) / 0.7);
          }
          const gw = Math.max(dst.w, 120) * 1.3;
          glow.style.width = glow.style.height = gw.toFixed(0) + 'px'; glow.style.left = b[0].toFixed(1) + 'px'; glow.style.top = b[1].toFixed(1) + 'px';
          glow.style.opacity = lit.toFixed(3);
        });
        break;
      }
      case 'radar': {         // a radar screen: rings, a turning sweep, blips that light up on cue
        const size = PX(o.size, W, WIDE ? 560 : 760), col = o.color || '#3CFF8F';
        const g = h('div', 'ov radar', sc); g.style.width = g.style.height = size + 'px'; g.style.setProperty('--c', col);
        const svg = sv('svg', { viewBox: '-100 -100 200 200' }, g);
        [96, 64, 32].forEach(r => sv('circle', { r, fill: 'none', stroke: col, 'stroke-opacity': 0.35, 'stroke-width': 0.8 }, svg));
        sv('path', { d: 'M-96 0 H96 M0 -96 V96', stroke: col, 'stroke-opacity': 0.25, 'stroke-width': 0.6 }, svg);
        const sweep = h('div', 'sweep', g);
        const a = place(g, 'fade', 0.5);
        (o.blips || []).forEach((b, i) => {
          const bx = (+b.x || 0) * size / 2 * 0.96 + size / 2, by = (+b.y || 0) * size / 2 * 0.96 + size / 2;
          const d = h('div', 'blip' + (b.red || b.color === 'red' ? ' red' : ''), g); d.style.left = bx + 'px'; d.style.top = by + 'px';
          if (b.color && b.color !== 'red') d.style.setProperty('--c', b.color);
          if (b.label) h('span', '', d, esc(b.label));
          const t = b.at != null ? T(b.at) : a.t0 + 0.6 + i * 0.7;
          A(d, 'in', t, 0.3, { style: 'pop', pre: 'translate(-50%,-50%)', rot: 0 });
          sfx('tick_roll', t, 0.12);
        });
        const sp = +o.speed || 120;                              // degrees per second
        S._ticks.push(t => { sweep.style.transform = `rotate(${((t - a.t0) * sp) % 360}deg)`; });
        break;
      }
      case 'ruler': {         // a scale bar: "m" metres at the scene's scale (same scale as actors with "m"), or "w" px
        const len = o.m != null && S._pxm ? +o.m * S._pxm : PX(o.w, W, 400), col = o.color || '#F2F0E6';
        const e = h('div', 'ov ruler', sc); e.style.width = len + 'px'; e.style.setProperty('--c', col);
        const n = Math.min(40, Math.max(1, Math.round(+o.m || 4)));
        const svg = sv('svg', { viewBox: `0 0 ${len} 30`, preserveAspectRatio: 'none' }, e);
        let d = `M1 4 V26 M1 15 H${len - 1} M${len - 1} 4 V26`;
        if (n <= 30) for (let k = 1; k < n; k++) d += ` M${(len * k / n).toFixed(1)} 10 V20`;
        sv('path', { d, stroke: col, 'stroke-width': 3, fill: 'none' }, svg);
        h('span', '', e, esc(o.text || (o.m != null ? `${o.m} m` : '')));
        place(e, 'wipe', 0.6);
        break;
      }
      case 'unitgrid': {      // "40 to 75 of every 100": n icons in a grid, the counted ones fill red one after another
        const n = clamp(Math.round(+o.n || 100), 1, 400), shape0 = UNIT_SHAPES[o.shape] ? o.shape : 'person', tall = UNIT_SHAPES[shape0].vh / UNIT_SHAPES[shape0].vw > 1.5;
        const cols = +o.cols || (n >= 100 ? (tall ? 20 : 10) : n >= 40 ? (tall ? 10 : 8) : Math.ceil(Math.sqrt(n)));
        const rng = Array.isArray(o.hl) ? o.hl.map(Number) : [0, +o.hl || 0], [h0, h1] = rng.length > 1 && rng[1] > rng[0] && Array.isArray(o.hl) ? [rng[0], rng[1]] : [rng[1], rng[1]];
        const shape = UNIT_SHAPES[o.shape] ? o.shape : 'person', S0 = UNIT_SHAPES[shape];
        const rows = Math.ceil(n / cols), maxH = H * (WIDE ? 0.5 : 0.42), cw = Math.min(PX(o.w, W, WIDE ? 760 : 860) / cols, maxH / rows * S0.vw / S0.vh), wv = cw * cols, ch = cw * S0.vh / S0.vw;
        const e = h('div', 'ov unitgrid', sc); e.style.width = wv + 'px';
        if (o.label) h('div', 'ug-l', e, esc(o.label));
        const grid = sv('svg', { class: 'ug-svg', viewBox: `0 0 ${wv.toFixed(0)} ${(rows * ch).toFixed(0)}`, width: wv.toFixed(0), height: (rows * ch).toFixed(0) }, e);
        const base = o.color || '#EDE6D6', hot = o.hl_color || '#E0412F', warm = o.range_color || '#F08A5D';
        const a = place(e, 'fade', 0.3), tin = a.t0 + 0.1, step = Math.min(0.9 / rows, 0.08), thl = o.hl_at != null ? T(o.hl_at) : tin + rows * step + 0.35;
        const each = Math.min(0.03, 1.6 / Math.max(1, h1));
        for (let k = 0; k < n; k++) {
          const r = Math.floor(k / cols), c = k % cols;
          const g = sv('g', { transform: `translate(${(c * cw + cw * 0.12).toFixed(1)} ${(r * ch + ch * 0.08).toFixed(1)}) scale(${(cw * 0.76 / S0.vw).toFixed(4)})` }, grid);
          const p = sv('path', { d: S0.d, fill: base }, g);
          A(g, 'show', tin + r * step, 0.25);
          if (k < h1) A(p, 'fill', thl + k * each, 0.12, { to: k < h0 ? hot : (h0 ? warm : hot) });
        }
        if (h1) { sfx(o.sfx || 'tick', thl, 0.12); if (o.count !== false) { const num = h('b', 'ug-n', e); A(num, 'count', thl, h1 * each + 0.12, { from: 0, to: h1, prefix: h0 && h0 !== h1 ? h0 + '–' : '', suffix: ' / ' + n, dec: 0, fmt: new Intl.NumberFormat('en-US') }); } }
        break;
      }
      case 'gauge': {         // a dial whose needle swings to the value: risk, chances, how bad (labels at both ends)
        const wv = PX(o.w, W, WIDE ? 620 : 700), val = clamp((+o.value || 0) / (+o.max || 1), 0, 1);
        const e = h('div', 'ov gauge', sc); e.style.width = wv + 'px';
        if (o.label) h('div', 'ga-l', e, esc(o.label));
        const svg = sv('svg', { viewBox: '0 0 200 120', class: 'ga-svg' }, e);
        const cols = o.colors || ['#3FB66B', '#A8C94A', '#F2C230', '#F08A2E', '#E0412F'];
        const arc = (a0, a1, r) => { const p = a => [100 + r * Math.cos(Math.PI * (1 - a)), 104 - r * Math.sin(Math.PI * (1 - a))]; const [x0, y0] = p(a0), [x1, y1] = p(a1); return `M ${x0.toFixed(2)} ${y0.toFixed(2)} A ${r} ${r} 0 0 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`; };
        sv('path', { d: 'M 4 106 A 96 96 0 0 1 196 106 Z', fill: '#F7F2E6', stroke: '#B88A2E', 'stroke-width': 4, 'stroke-linejoin': 'round' }, svg);
        cols.forEach((c, k) => sv('path', { d: arc(k / cols.length + 0.004, (k + 1) / cols.length - 0.004, 78), stroke: c, 'stroke-width': 16, fill: 'none' }, svg));
        const nd = sv('g', {}, svg); sv('path', { d: 'M 100 104 L 100 36', stroke: '#1B1A18', 'stroke-width': 4, 'stroke-linecap': 'round' }, nd); sv('circle', { cx: 100, cy: 104, r: 8, fill: '#1B1A18' }, svg);
        if (o.low || o.high) { const lab = h('div', 'ga-ends', e); h('span', '', lab, esc(o.low || '')); h('span', '', lab, esc(o.high || '')); }
        const a = place(e, 'pop', 0.35);
        A(nd, 'needle', a.t0 + 0.35, +o.swing_dur || 1.3, { from: -90, to: -90 + 180 * val, cx: 100, cy: 104 });
        sfx('riser', a.t0 + 0.35, 0.14);
        break;
      }
      case 'strike': {        // a printed claim with one word struck out in red and the truth written over it ("DEADLIER THAN COVID?" → YES)
        const e = h('div', 'ov strike ' + (o.style || 'paper'), sc); e.style.width = PX(o.w, W, WIDE ? 760 : 820) + 'px';
        if (o.kicker) h('small', '', e, esc(o.kicker));
        const head = h('div', 'st-h', e); const target = norm(o.strike || '');
        let hit = null;
        String(o.text || '').split(/\s+/).filter(Boolean).forEach(w => { const sp = h('span', 'w', head, esc(w)); head.appendChild(document.createTextNode(' ')); if (!hit && target && norm(w) === target) hit = sp; });
        if (o.lines !== false) { const body = h('div', 'st-cols', e); for (let k = 0; k < 9; k++) h('i', '', body); }
        const a = place(e, 'drop', 0.4), ts = o.strike_at != null ? T(o.strike_at) : a.t0 + 0.9;
        if (hit) {
          const ln = h('i', 'st-line', hit); A(ln, 'width', ts, 0.3, { from: 0, to: 112, unit: '%' }); sfx('swish', ts, 0.2);
          if (o.write) { const wr = h('em', 'st-w', hit, esc(o.write)); A(wr, 'clipX', ts + 0.35, 0.5, { from: 0, to: 100 }); sfx('pop', ts + 0.4, 0.1); }
        }
        break;
      }
      case 'meter': {         // a level bar that fills to a value, with reference marks ("oldest human 122")
        const wv = PX(o.w, W, WIDE ? 900 : 860), max = +o.max || 100, val = +o.value || 0, col = o.color || '#E0412F';
        const e = h('div', 'ov meter', sc); e.style.width = wv + 'px';
        if (o.label) h('small', '', e, esc(o.label));
        const track = h('div', 'track', e), fill = h('div', 'fill', track); fill.style.background = col;
        (o.marks || []).forEach((mk, mi) => { const m = h('i', mi % 2 ? 'up' : '', track); m.style.left = clamp((+mk.v || 0) / max * 100, 0, 100) + '%'; if (mk.label) h('em', '', m, esc(mk.label)); });
        const num = h('b', 'num', e);
        const a = place(e, 'fade', 0.4);
        A(fill, 'width', a.t0 + 0.3, +o.fill_dur || 1.4, { from: 0, to: clamp(val / max * 100, 0, 100), unit: '%' });
        const dec = (String(o.value).split('.')[1] || '').length;
        A(num, 'count', a.t0 + 0.3, +o.fill_dur || 1.4, { from: 0, to: val, prefix: o.prefix || '', suffix: o.unit ? ' ' + o.unit : '', dec, fmt: new Intl.NumberFormat('en-US', { maximumFractionDigits: dec, minimumFractionDigits: dec }) });
        sfx('riser', a.t0 + 0.3, 0.16);
        break;
      }
      case 'flip': {          // split-flap number tiles rolling from one value to another ("1977" → "2018", "0" → "42%")
        const to = String(o.to ?? o.value ?? ''), fr = String(o.from ?? ''), n = to.length;
        const from = fr.length >= n ? fr.slice(-n) : fr.padStart(n, '0');
        const e = h('div', 'ov flip', sc); if (o.size) e.style.setProperty('--fs', o.size + 'px');
        if (o.label) h('small', '', e, esc(o.label));
        const row = h('div', 'fl-row', e);
        const a = place(e, 'pop', 0.35), t1 = a.t0 + 0.3, per = +o.step || 0.11;
        let end = t1;
        [...to].forEach((c, k) => {
          const dig = /\d/.test(c), tile = h('div', 'fl-t' + (dig ? '' : ' sym'), row), face = h('span', '', tile, esc(dig ? (/\d/.test(from[k]) ? from[k] : '0') : c));
          if (!dig) return;
          h('i', '', tile);
          const d0 = /\d/.test(from[k]) ? +from[k] : 0, steps = (+c - d0 + 10) % 10;
          if (!steps) return;
          const st = t1 + k * 0.1, d = per * steps; end = Math.max(end, st + d);
          A(face, 'fn', st, d, { fn: p => { const q = p * steps, j = Math.min(steps, Math.round(q));
            face.textContent = String((d0 + j) % 10);
            face.style.transform = p > 0 && p < 1 ? `scaleY(${Math.max(0.08, Math.abs(Math.cos(Math.PI * q))).toFixed(3)})` : ''; } });
        });
        if (end > t1) sfx('tick_roll', t1, 0.16, end - t1 + 0.1);
        break;
      }
      case 'clock': {         // a wall clock: the hands sweep forward and a red wedge fills the time that passed ("10 MINUTE BAAD")
        const sz = 2 * PX(o.r, W, WIDE ? 190 : 230), mins = +o.minutes || 10, dur = +o.sweep_dur || 1.6;
        const [h0, m0] = String(o.start || '10:00').split(':').map(v => +v || 0);
        const e = h('div', 'ov clock', sc);
        const svg = sv('svg', { viewBox: '-110 -110 220 220', width: sz, height: sz }, e);
        sv('circle', { r: 104, fill: '#1B1A18' }, svg); sv('circle', { r: 97, fill: '#F7F2E6' }, svg);
        const wedge = sv('path', { d: '', fill: o.color || '#E0412F', opacity: 0.55 }, svg);
        for (let k = 0; k < 60; k++) { const big = k % 5 === 0, an = k * Math.PI / 30, r1 = big ? 78 : 86;
          sv('line', { x1: (Math.sin(an) * r1).toFixed(2), y1: (-Math.cos(an) * r1).toFixed(2), x2: (Math.sin(an) * 92).toFixed(2), y2: (-Math.cos(an) * 92).toFixed(2), stroke: '#1B1A18', 'stroke-width': big ? 5 : 2, 'stroke-linecap': 'round' }, svg); }
        const hh = sv('path', { d: 'M 0 10 L 0 -48', stroke: '#1B1A18', 'stroke-width': 9, 'stroke-linecap': 'round' }, svg);
        const mh = sv('path', { d: 'M 0 14 L 0 -76', stroke: '#1B1A18', 'stroke-width': 6, 'stroke-linecap': 'round' }, svg);
        sv('circle', { r: 7, fill: o.color || '#E0412F' }, svg);
        if (o.label) h('small', '', e, esc(o.label));
        const pt = (deg, r) => `${(Math.sin(deg * Math.PI / 180) * r).toFixed(2)} ${(-Math.cos(deg * Math.PI / 180) * r).toFixed(2)}`;
        const draw = q => { const m = m0 + mins * q, am = m * 6, ah = (h0 % 12) * 30 + m * 0.5, a0 = m0 * 6, sw = Math.min(359.9, am - a0);
          mh.setAttribute('transform', `rotate(${am.toFixed(2)})`); hh.setAttribute('transform', `rotate(${ah.toFixed(2)})`);
          wedge.setAttribute('d', sw > 0.05 ? `M 0 0 L ${pt(a0, 97)} A 97 97 0 ${sw > 180 ? 1 : 0} 1 ${pt(a0 + sw, 97)} Z` : ''); };
        draw(0);
        const a = place(e, 'pop', 0.35);
        A(mh, 'fn', a.t0 + 0.35, dur, { fn: p => draw(E.io(p)) });
        sfx('clock', a.t0 + 0.35, 0.3, dur);
        break;
      }
      case 'paper': {         // a research paper printout: journal line, title, abstract lines, a highlighter swiped over the key words
        const e = h('div', 'ov paper', sc); e.style.width = PX(o.w, W, WIDE ? 760 : 820) + 'px';
        if (o.source) h('small', '', e, esc(o.source));
        const tt = h('div', 'pa-t', e), want = o.highlight === true ? null : new Set(String(o.highlight || '').split(/\s+/).map(norm).filter(Boolean));
        const marks = [];
        String(o.title || '').split(/\s+/).filter(Boolean).forEach(w => { const sp = h('span', 'w', tt, esc(w)); tt.appendChild(document.createTextNode(' '));
          if (o.highlight === true || (want && want.has(norm(w)))) marks.push(h('i', '', sp)); });
        if (o.authors) h('div', 'pa-a', e, esc(o.authors));
        if (o.lines !== 0 && o.lines !== false) { h('div', 'pa-k', e, esc(o.kicker || 'Abstract')); const b = h('div', 'pa-b', e);
          for (let k = 0, nl = +o.lines || 5; k < nl; k++) h('i', '', b).style.width = (k === nl - 1 ? 58 : 88 + ((k * 37) % 12)) + '%'; }
        const a = place(e, 'fadeUp', 0.45), ts = o.highlight_at != null ? T(o.highlight_at) : a.t0 + 0.7;
        sfx('paper', a.t0, 0.3);
        marks.forEach((m, k) => A(m, 'clipX', ts + k * 0.09, 0.2, { from: 0, to: 100 }));
        if (marks.length) sfx('scribble', ts, 0.16);
        break;
      }
      case 'chip': { const e = h('div', 'ov chip ' + (o.style || ''), sc, esc(o.text)); if (o.color) { e.style.background = o.color; e.style.outlineColor = o.color; } inkChip(e); place(e, 'pop', 0.35); sfx('pop', T(o.at, 0.2), 0.18); break; }
      case 'stamp': {
        const e = h('div', 'ov stamp ' + (o.size || ''), sc, esc(o.text));
        // a long stamp ("big" + two words) ran off both edges on 9:16: shrink it to fit, counting the tilt
        S._layout.unshift(() => { const w = e.offsetWidth, hh = e.offsetHeight, t = Math.abs(rot) * Math.PI / 180;
          const max = (W - 80 - hh * Math.sin(t)) / Math.max(0.5, Math.cos(t));
          if (w > max) { const k = max / w; e.style.fontSize = Math.floor(parseFloat(getComputedStyle(e).fontSize) * k) + 'px';
            e.style.borderWidth = Math.max(4, Math.round(parseFloat(getComputedStyle(e).borderTopWidth) * k)) + 'px'; } });
        const a = place(e, 'slam', 0.22);
        if (!o.sfx) sfx('impact', a.t0 + 0.2, 0.6);
        A(S._shaker, 'shake', a.t0 + 0.2, 0.28, { amp: 14 });
        break;
      }
      case 'tag': { const e = h('div', 'ov tag ' + (o.style || ''), sc); if (o.kicker) h('small', '', e, esc(o.kicker)); h('span', '', e, esc(o.text)); place(e, 'slideL', 0.45); sfx('swish', T(o.at, 0.2), 0.25); break; }
      case 'caption': { const e = h('div', 'ov cap', sc, esc(o.text)); e.style.maxWidth = (W - 120) + 'px'; place(e, 'fade', 0.5); break; }
      case 'big': { const e = h('div', 'ov big ' + (o.style || ''), sc, esc(o.text)); if (o.size) e.style.fontSize = o.size + 'px'; else fitWidth(e, o.text); place(e, 'pop', 0.35); break; }
      case 'counter': {
        const e = h('div', 'ov big ' + (o.style || 'red'), sc); if (o.size) e.style.fontSize = o.size + 'px';
        const a = place(e, 'pop', 0.3);
        const m = String(o.value).match(/^([^\d]*)([\d,.]+)(.*)$/);
        if (!m || !isFinite(parseFloat(m[2].replace(/,/g, '')))) { e.textContent = String(o.value ?? ''); break; }        // no number in it ("DAY TEN"): shown as text, never NaN
        const indian = /\d,\d\d,\d{3}/.test(m[2]), dec = (m[2].split('.')[1] || '').length;
        A(e, 'count', a.t0, o.count_dur || 1, { from: 0, to: parseFloat(m[2].replace(/,/g, '')), prefix: m[1], suffix: m[3], dec, fmt: new Intl.NumberFormat(indian ? 'en-IN' : 'en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec }) });
        if (!o.size) fitWidth(e, String(o.value));     // long values ("2,688 KM") shrink to fit the frame
        break;
      }
      case 'terminal': terminal(o, sc, o); break;
      case 'labfile': labfile(o, sc); break;
      case 'progress': {
        const e = h('div', 'ov prog-ov', sc, esc(o.text || '')); const fill = h('i', '', h('div', 'tr', e));
        if (o.color) fill.style.background = o.color;
        const a = place(e, 'fadeUp', 0.35);
        A(fill, 'width', o.fill_at != null ? T(o.fill_at) : a.t0 + 0.3, o.fill_dur || 1.6, { from: (o.from || 0) * 100, to: (o.value != null ? o.value : 0.7) * 100 });
        break;
      }
      case 'callout': case 'circle': {
        const r = o.r || 90;
        const c = sv('circle', { cx: x, cy: y, r, fill: 'none', stroke: o.color || 'var(--accent)', 'stroke-width': o.stroke || 8 }, svgLayer);
        S._layout.push(() => { const len = 2 * Math.PI * r; c.style.strokeDasharray = len; c.style.strokeDashoffset = len; A(c, 'draw', T(o.at, 0.3), 0.5, { len }); });
        if (!o.sfx) sfx('ding', T(o.at, 0.3) + 0.35, 0.16);
        if (o.text) {
          const lx = o.tx != null ? o.tx : x, ly = o.ty != null ? o.ty : y + r + 50;
          const e = h('div', 'ov chip red', sc, esc(o.text)); e.style.left = lx + 'px'; e.style.top = ly + 'px';
          if (o.color) { e.style.background = o.color; e.style.outlineColor = o.color; } inkChip(e);
          const la = o.label_at != null ? o.label_at : o.at;
          enter(e, { at: la, enter: 'pop' }, 'pop', 0.5, 0.3, 'translate(-50%,-50%)', 0);
          const dx = lx - x, dy = ly - y, dist = Math.hypot(dx, dy);
          if (o.leader !== false && dist > r + 70) {          // label away from its ring: a line joins them (it runs under the label)
            const sx = x + dx / dist * (r + 6), sy = y + dy / dist * (r + 6);
            const ln = sv('line', { x1: sx, y1: sy, x2: lx, y2: ly, stroke: o.color || 'var(--accent)', 'stroke-width': Math.max(4, (o.stroke || 8) * 0.6), 'stroke-linecap': 'round' }, svgLayer);
            S._layout.push(() => { const len = Math.hypot(lx - sx, ly - sy); ln.style.strokeDasharray = len; ln.style.strokeDashoffset = len; A(ln, 'draw', Math.max(T(o.at, 0.3) + 0.35, T(la, 0.5) - 0.1), 0.3, { len }); });
          }
        }
        break;
      }
      case 'arrow': {
        const x1 = o.x1, y1 = o.y1, x2 = o.x2, y2 = o.y2;
        const mx = (x1 + x2) / 2 + (y2 - y1) * 0.18, my = (y1 + y2) / 2 - (x2 - x1) * 0.18;
        const ang = Math.atan2(y2 - my, x2 - mx), L = 34;
        const d = `M${x1} ${y1} Q${mx} ${my} ${x2} ${y2} M${x2 - L * Math.cos(ang - 0.45)} ${y2 - L * Math.sin(ang - 0.45)} L${x2} ${y2} L${x2 - L * Math.cos(ang + 0.45)} ${y2 - L * Math.sin(ang + 0.45)}`;
        const p = sv('path', { d, fill: 'none', stroke: o.color || 'var(--accent)', 'stroke-width': o.stroke || 8, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'stroke-dasharray': o.dashed ? '18 14' : '' }, svgLayer);
        S._layout.push(() => { if (o.dashed) { A(p, 'in', T(o.at, 0.3), 0.6, { style: 'fade', pre: '', rot: 0 }); return; } const len = p.getTotalLength(); p.style.strokeDasharray = len; p.style.strokeDashoffset = len; A(p, 'draw', T(o.at, 0.3), o.dur || 0.6, { len }); });
        break;
      }
      case 'ecg': {
        const w = o.w || 820, x0 = x - w / 2; let d = `M${x0} ${y}`;
        const beats = o.beats || 3;
        for (let b = 0; b < beats; b++) { const bx = x0 + (b + 0.5) * w / beats; d += ` L${bx - 60} ${y} L${bx - 40} ${y - 20} L${bx - 25} ${y + 10} L${bx - 8} ${y - 110} L${bx + 10} ${y + 70} L${bx + 26} ${y} `; }
        d += ` L${x0 + w} ${y}`;
        const p = sv('path', { d, fill: 'none', stroke: o.color || 'var(--accent)', 'stroke-width': 6, 'stroke-linejoin': 'round' }, svgLayer);
        S._layout.push(() => { const len = p.getTotalLength(); p.style.strokeDasharray = len; p.style.strokeDashoffset = len; A(p, 'draw', T(o.at, 0.2), o.dur || 1.6, { len }); });
        break;
      }
      case 'path': {   // free-form drawn path in canvas coordinates
        const p = sv('path', { d: o.d, fill: 'none', stroke: o.color || 'var(--accent)', 'stroke-width': o.stroke || 6, 'stroke-linecap': 'round', 'stroke-dasharray': o.dashed ? '16 14' : '' }, svgLayer);
        S._layout.push(() => { if (o.dashed) { A(p, 'in', T(o.at, 0.2), 0.8, { style: 'wipe', pre: '', rot: 0 }); return; } const len = p.getTotalLength(); p.style.strokeDasharray = len; p.style.strokeDashoffset = len; A(p, 'draw', T(o.at, 0.2), o.dur || 0.9, { len }); });
        break;
      }
      case 'lens': {   // magnifier callout: a circle showing a zoomed part of the main illustration
        const M = S._mainArt; if (!M) break;
        const r = o.r || 170, zoom = o.zoom || 2.6, fx = o.fx != null ? o.fx : 0.5, fy = o.fy != null ? o.fy : 0.5, sr0 = o.src_r || 46;
        const lens = h('div', 'lens', sc); lens.style.width = lens.style.height = 2 * r + 'px'; lens.style.left = x + 'px'; lens.style.top = y + 'px';
        const src = M.el.querySelector('.clean').innerHTML
          .replace(/id="([^"]+)"/g, 'id="lz_$1"').replace(/#([A-Za-z0-9_-]+)\)/g, (m, id) => (/^(kit-|cf-)/.test(id) ? m : '#lz_' + id + ')'));
        const inner = h('div', 'lens-in', lens, src);
        const ring = sv('circle', { r: sr0, fill: 'none', stroke: 'var(--accent)', 'stroke-width': 7 }, svgLayer);
        const link = sv('line', { stroke: 'var(--accent)', 'stroke-width': 4, 'stroke-dasharray': '10 8' }, svgLayer);
        const ta = T(o.at, 0.6);
        S._layout.push(() => {
          const sr = stage.getBoundingClientRect(), ar = M.el.querySelector('.clean').getBoundingClientRect();
          const w = ar.width * zoom, hh = ar.height * zoom;
          inner.style.width = w + 'px'; inner.style.left = (r - fx * w) + 'px'; inner.style.top = (r - fy * hh) + 'px';
          const sx = ar.left - sr.left + fx * ar.width, sy = ar.top - sr.top + fy * ar.height;
          ring.setAttribute('cx', sx); ring.setAttribute('cy', sy);
          const ang = Math.atan2(y - sy, x - sx);
          link.setAttribute('x1', sx + Math.cos(ang) * sr0); link.setAttribute('y1', sy + Math.sin(ang) * sr0);
          link.setAttribute('x2', x - Math.cos(ang) * r); link.setAttribute('y2', y - Math.sin(ang) * r);
          const L = 2 * Math.PI * sr0; ring.style.strokeDasharray = L; ring.style.strokeDashoffset = L; A(ring, 'draw', ta, 0.4, { len: L });
        });
        A(link, 'in', ta + 0.3, 0.3, { style: 'fade', pre: '', rot: 0 });
        A(lens, 'in', ta + 0.35, 0.45, { style: 'pop', pre: 'translate(-50%,-50%)', rot: 0 });
        sfx('ding', ta + 0.4, 0.2);
        if (o.text) { const e = h('div', 'ov chip red', sc, esc(o.text)); e.style.left = x + 'px'; e.style.top = (y + r + 40) + 'px'; A(e, 'in', ta + 0.7, 0.3, { style: 'pop', pre: 'translate(-50%,-50%)', rot: 0 }); }
        break;
      }
      case 'pins': {   // map / diagram pins that drop in with labels
        (o.items || []).forEach((p, i) => {
          const pin = h('div', 'pin', sc, '<svg viewBox="0 0 40 56"><path d="M20 54 C 8 34, 2 26, 2 19 A 18 18 0 1 1 38 19 C 38 26, 32 34, 20 54 Z" fill="var(--accent)" stroke="#2b2420" stroke-width="2.5"/><circle cx="20" cy="19" r="7" fill="#fff"/></svg>' + (p.label ? '<span>' + esc(p.label) + '</span>' : ''));
          pin.style.left = p.x + 'px'; pin.style.top = p.y + 'px';
          const ti = p.at != null ? T(p.at) : T(o.at, 0.3) + i * (o.stagger || 0.45);
          A(pin, 'in', ti, 0.5, { style: 'drop', pre: 'translate(-50%,-100%)', rot: 0 }); sfx('pop', ti + 0.35, 0.22);
        });
        break;
      }
      case 'countdown': {   // "think" pause for quizzes: a ring that empties + the seconds counting down, a tick each second
        const n = Math.max(1, Math.round(o.from || o.seconds || 3)), size = o.size || 260, t0 = T(o.at, 0.1);
        const box = h('div', 'ov countdown', sc); box.style.left = (o.x != null ? o.x : TXT_X) + 'px'; box.style.top = (o.y != null ? o.y : Math.round(H * (SPLIT ? 0.55 : 0.62))) + 'px';
        box.style.width = box.style.height = size + 'px'; box.style.marginLeft = box.style.marginTop = -size / 2 + 'px';
        const svg = sv('svg', { viewBox: '0 0 100 100' }, box); sv('circle', { cx: 50, cy: 50, r: 44, class: 'cd-track' }, svg);
        const ring = sv('circle', { cx: 50, cy: 50, r: 44, class: 'cd-ring', transform: 'rotate(-90 50 50)' }, svg);
        const num = h('div', 'cd-num', box, String(n)); if (o.label) h('div', 'cd-lab', box, esc(o.label));
        const L = 2 * Math.PI * 44; ring.style.strokeDasharray = L;
        A(box, 'in', t0, 0.35, { style: 'pop', pre: '', rot: 0 });
        A(ring, 'draw', t0, n, { len: L }); ring._rev = true;
        A(num, 'countdown', t0, n, { n, end: o.end_text || '0' });
        if (o.tick !== false) for (let k = 0; k < n; k++) sfx(o.tick || 'clock', t0 + k, o.tick_vol != null ? o.tick_vol : 0.35, 0.3);   // "tick": false = silent count
        if (o.end_sfx !== false) sfx(o.end_sfx || 'ding', t0 + n, 0.45);
        break;
      }
      case 'ransom': {   // letters cut from different papers, stuck down one per frame
        const r = h('div', 'ov ransom', sc);
        r.style.left = (o.x != null ? o.x : TXT_X) + 'px'; r.style.top = (o.y != null ? o.y : Math.round(H * 0.5)) + 'px';
        if (o.align !== 'left') r.style.transform = 'translateX(-50%)';
        const size = o.size || 130, t0 = T(o.at, 0.1), every = o.every || 1 / 30;
        const looks = ['rn-a', 'rn-b', 'rn-c', 'rn-d', 'rn-e'];
        [...String(o.text || '')].forEach((ch, i) => {
          if (ch === ' ') { h('span', 'rn-sp', r).style.width = size * 0.35 + 'px'; return; }
          const L = h('span', 'rn ' + looks[(i * 3 + 1) % looks.length], r, esc(ch));
          L.style.fontSize = (size * (0.9 + rnd(i * 7.3 + size) * 0.22)).toFixed(0) + 'px';
          const rot = (rnd(i * 3.1 + 2) - 0.5) * 12, dy = (rnd(i * 5.7 + 4) - 0.5) * size * 0.18;
          A(L, 'in', t0 + i * every * 2, 0.1, { style: 'stick', pre: `translateY(${dy.toFixed(1)}px)`, rot });
          if (i % 2 === 0) sfx('pop', t0 + i * every * 2, 0.12);
        });
        break;
      }
      case 'flash': { const f = h('div', 'flash', sc); A(f, 'flash', T(o.at, 0), o.dur || 0.25, { max: o.max || 0.85 }); cue(o.sfx || 'boom', T(o.at, 0), o.sfx_vol != null ? o.sfx_vol : 0.45); break; }
      default: console.warn('unknown overlay', o.type);
    }
  }

  // ---------- build ----------
  document.documentElement.style.setProperty('--accent', D.brand.accent || '#C8302A');
  const defs = h('div', '', stage);
  defs.innerHTML = `<svg width="0" height="0" style="position:absolute"><filter id="cf-pixelate" x="0" y="0" width="100%" height="100%">
    <feFlood x="12" y="12" height="2" width="2"/><feComposite width="30" height="30"/><feTile result="a"/>
    <feComposite in="SourceGraphic" in2="a" operator="in"/><feMorphology operator="dilate" radius="15"/></filter>
    <filter id="cf-halftone" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB">
      <feColorMatrix in="SourceGraphic" type="saturate" values="0" result="g"/>
      <feComponentTransfer in="g" result="gc"><feFuncR type="linear" slope="1.28" intercept="-0.1"/><feFuncG type="linear" slope="1.28" intercept="-0.1"/><feFuncB type="linear" slope="1.28" intercept="-0.1"/></feComponentTransfer>
      <feImage href="data:image/svg+xml;utf8,%3Csvg xmlns='http://www.w3.org/2000/svg' width='6' height='6'%3E%3Ccircle cx='3' cy='3' r='1.45' fill='%23151412'/%3E%3C/svg%3E" x="0" y="0" width="6" height="6" result="dot"/>
      <feTile in="dot" result="dots"/>
      <feComposite in="dots" in2="SourceAlpha" operator="in" result="dm"/>
      <feColorMatrix in="dm" type="matrix" values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 0.4 0" result="dm2"/>
      <feBlend in="dm2" in2="gc" mode="multiply"/></filter></svg>` + ART_KIT;

  const TD = { cut: 0, whip: 0.3, slide: 0.42, zoom: 0.34, glitch: 0.24, flash: 0.22, page: 0.5, scribble: 0.62 };
  const TSFX = { whip: 'whoosh', slide: 'paper', zoom: 'whoosh_low', glitch: 'glitch', flash: 'boom', page: 'paper', scribble: 'scribble' };
  const rnd = n => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };

  // ---------- world look: one living backdrop, actors that move through it, light labels on top ----------
  // "world": "deep" (reel or scene) draws the whole frame in code: gradient, light rays, drifting motes, vignette.
  // The same seeds are used in every scene, so the world carries on across hard cuts.
  const PX = (v, tot, def) => v == null || v === '' ? def : (typeof v === 'string' && v.trim().endsWith('%') ? parseFloat(v) / 100 * tot : +v);
  const WORLDS = {
    deep: { c: ['#2a7f99', '#0e3a4e', '#05141c'], rays: 7, motes: 46, fall: 1, vig: 0.55 },
    shallow: { c: ['#63bccb', '#1f6f88', '#0b3346'], rays: 9, motes: 30, fall: 1, vig: 0.4, surface: true },
    abyss: { c: ['#0b2532', '#06151d', '#010507'], rays: 0, motes: 34, fall: 1, vig: 0.75 },
    space: { c: ['#0d1230', '#070a1c', '#020208'], stars: 140, vig: 0.5 },
    night: { c: ['#16264d', '#0f1a36', '#04060d'], stars: 80, vig: 0.5, glow: [0.78, 0.16, '#cfd8ff'] },
    dusk: { c: ['#f3a45c', '#9a4f6c', '#241b3d'], motes: 18, fall: -0.4, vig: 0.45, glow: [0.5, 0.74, '#ffd38a'] },
    desert: { c: ['#f0c27a', '#d0894a', '#6d3b22'], motes: 24, fall: 0.3, vig: 0.4 },
    void: { c: ['#20242a', '#15181c', '#0a0b0d'], vig: 0.6 },
  };
  const hex = c => { const rg = /^rgb\(([^)]+)\)/.exec(String(c)); if (rg) return rg[1].split(',').map(v => parseInt(v, 10) || 0);
    const m = String(c).replace('#', ''); const f = m.length === 3 ? m.split('').map(x => x + x).join('') : m; return [0, 2, 4].map(i => parseInt(f.slice(i, i + 2), 16) || 0); };
  const mixHex = (a, b, k) => { const A_ = hex(a), B = hex(b); return 'rgb(' + A_.map((v, i) => Math.round(v + (B[i] - v) * k)).join(',') + ')'; };
  function worldOf(s) {
    if (s.world === false || s.world === 'none') return null;
    if (!s.world && !D.world) return null;
    const o = w => (typeof w === 'string' ? { preset: w } : (w && typeof w === 'object' ? w : {}));
    const r = Object.assign({}, o(D.world), o(s.world));
    r.preset = WORLDS[r.preset] ? r.preset : 'deep';
    return r;
  }
  // ---------- ground: a drawn setting under the world (sea surface, seabed, ice, forest, desert, grass) ----------
  // A bare gradient with one small thing floating in it reads as an empty screen. "ground" draws where the scene is: flat
  // layers in the world's own colours that drift at different speeds (far ones slower), and a line actors can stand on
  // ("stand": true) or float at ("stand": "surface" on the sea).
  const GROUNDS = { sea: 0.44, seabed: 0.8, ice: 0.72, forest: 0.8, desert: 0.76, grass: 0.8, beach: 0.7 };
  const groundList = o => [].concat(o.ground || []).map(g => (typeof g === 'string' ? { kind: g } : g)).filter(g => g && GROUNDS[g.kind] != null);
  const UNDERWATER = { deep: 1, shallow: 1, abyss: 1 };
  function ridge(x0, x1, y, amp, n, seed, sharp) {           // a hill/dune/rock line from x0 to x1, closed to the bottom
    const pts = []; for (let j = 0; j <= n; j++) pts.push([x0 + (x1 - x0) * j / n, y + (rnd(seed + j * 1.37) - 0.5) * 2 * amp]);
    let d = `M ${x0} ${H + 10} L ${pts[0][0].toFixed(0)} ${pts[0][1].toFixed(0)}`;
    for (let j = 1; j < pts.length; j++) {
      const [px, py] = pts[j - 1], [qx, qy] = pts[j];
      d += sharp ? ` L ${((px + qx) / 2).toFixed(0)} ${(Math.min(py, qy) - amp * (0.6 + rnd(seed + j * 3.1))).toFixed(0)} L ${qx.toFixed(0)} ${qy.toFixed(0)}`
        : ` Q ${px.toFixed(0)} ${py.toFixed(0)} ${((px + qx) / 2).toFixed(0)} ${((py + qy) / 2).toFixed(0)}`;
    }
    return d + ` L ${x1} ${pts[pts.length - 1][1].toFixed(0)} L ${x1} ${H + 10} Z`;
  }
  // "ground": one kind or a list: ["sea", "seabed"] shows a ship on the surface and the floor far below it
  function buildGround(o, w, s, k) {
    const list = groundList(o); if (!list.length) return;
    s._ground = { kinds: list.map(g => g.kind) };
    const both = list.length > 1;
    list.forEach((g, n) => groundOne(Object.assign({}, g, both && g.kind === 'sea' && g.line == null ? { line: 0.3 } : {}, both && g.kind === 'seabed' && g.line == null ? { line: 0.86 } : {}), o, w, s, k, n));
  }
  function groundOne(g, o, w, s, k, n) {
    const kind = g.kind, Y = clamp(g.line != null ? +g.line : GROUNDS[kind], 0.15, 0.95) * H, seed = (+g.seed || 0) * 17 + 3 + n * 11;
    if (kind === 'sea') s._ground.sea = Y; else s._ground.y = Y;
    const C = c => mixHex(c, '#000000', k), C2 = (c, m, f) => mixHex(mixHex(c, m, f), '#000000', k);
    const X0 = -140, X1 = W + 140, layers = [];
    // each layer is named (data-part="kelp"), so a reel's css can reach one: .w-layer[data-part=kelp] { display: none }
    const layer = (speed, part) => { const d = h('div', 'w-layer', w); d.dataset.part = part; d.style.zIndex = 0;
      const svg = sv('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, overflow: 'visible' }, d); layers.push({ el: d, speed }); return svg; };
    const grad = (svg, id, stops) => { const defs = sv('defs', {}, svg), lg = sv('linearGradient', { id, x1: 0, y1: 0, x2: 0, y2: 1 }, defs);
      stops.forEach(([o_, c]) => sv('stop', { offset: o_, 'stop-color': c }, lg)); return `url(#${id})`; };
    const sid = s.id + '-' + kind + n;
    // a sky over land or sea when the preset is an underwater one (the gradient would look like water)
    if (kind !== 'seabed' && UNDERWATER[o.preset]) {
      const sky = layer(0, 'sky'); sv('rect', { x: X0, y: -10, width: X1 - X0, height: Y + 20, fill: grad(sky, sid + 'sky', [[0, C('#5f8fae')], [0.7, C('#a9c6d4')], [1, C('#d7e3e2')]]) }, sky);
    }
    const sway = [];
    if (kind === 'sea') {
      const far = layer(2, 'far'); if (g.land !== false) far.appendChild(sv('path', { d: ridge(X0, X1, Y - H * 0.018, H * 0.012, 9, seed, false), fill: C2('#4d6a6e', '#000', 0.25), opacity: 0.55 }));
      const sea = layer(0, 'water'); sv('rect', { x: X0, y: Y, width: X1 - X0, height: H - Y + 10, fill: grad(sea, sid + 'water', [[0, C('#3f8aa0')], [0.35, C('#1e5b70')], [1, C('#082633')]]) }, sea);
      const waves = layer(9, 'waves');
      for (let j = 0; j < 7; j++) { const yy = Y + (H - Y) * (0.04 + 0.13 * j * j / 6), len = W * (0.1 + 0.12 * rnd(seed + j * 5));
        const x = X0 + rnd(seed + j * 2.9) * (X1 - X0 - len);
        sv('path', { d: `M ${x.toFixed(0)} ${yy.toFixed(0)} q ${(len / 4).toFixed(0)} -5 ${(len / 2).toFixed(0)} 0 t ${(len / 2).toFixed(0)} 0`, fill: 'none', stroke: C('#cfeaf0'), 'stroke-width': 2.5 - j * 0.25, opacity: (0.42 - j * 0.04).toFixed(2), 'stroke-linecap': 'round' }, waves); }
      sv('rect', { x: X0, y: Y - 1.5, width: X1 - X0, height: 3, fill: C('#e6f4f6'), opacity: 0.55 }, waves);
      // the water in front of a floating actor: its lower part sits in the sea instead of on top of it
      if ((s.actors || []).some(a => a && a.stand === 'surface')) {
        const fr = h('div', 'w-front', s._shaker); fr.style.top = Y + 'px'; fr.style.height = (H * 0.11).toFixed(0) + 'px';
        fr.style.background = `linear-gradient(180deg,${C('#2f7d93')} 0%,${C('#1e5b70')} 55%,transparent 100%)`;
      }
    } else if (kind === 'seabed') {
      const far = layer(2, 'far'); far.appendChild(sv('path', { d: ridge(X0, X1, Y - H * 0.07, H * 0.05, 7, seed, false), fill: C2('#2f5a66', '#0e3a4e', 0.3), opacity: 0.75 }));
      // "weed": false: a bare floor (the deep sea floor grows no kelp; off by default in the "abyss" world)
      const kelp = layer(4, 'kelp'), weed = g.weed != null ? g.weed !== false : o.preset !== 'abyss';
      for (let j = 0; weed && j < 14; j++) { const x = X0 + 60 + rnd(seed + j * 4.3) * (X1 - X0 - 120), hh = H * (0.12 + 0.22 * rnd(seed + j * 7.1));
        if (Math.abs(x - W / 2) < W * 0.16) continue;                       // leave the middle for the actors
        const gr = sv('g', {}, kelp), col = C2('#4f8a5a', '#1d4a5a', 0.25);
        for (let b = 0; b < 4; b++) sv('path', { d: `M ${x + b * 9} ${Y + 4} q ${(rnd(seed + j + b) - 0.5) * 50} ${-hh / 2} ${(rnd(seed + j * 3 + b) - 0.5) * 36} ${-hh * (0.7 + 0.3 * rnd(seed + b))}`, fill: 'none', stroke: col, 'stroke-width': 11 - b * 2, 'stroke-linecap': 'round', opacity: 0.85 }, gr);
        gr.style.transformOrigin = `${x}px ${Y}px`; gr.style.transformBox = 'view-box'; sway.push({ el: gr, ph: rnd(seed + j) * 6, a: 2 + 3 * rnd(seed + j * 9) }); }
      const bed = layer(6, 'bed'); bed.appendChild(sv('path', { d: ridge(X0, X1, Y, H * 0.018, 10, seed + 5, false), fill: grad(bed, sid + 'sand', [[0, C2('#c4ae80', '#2a6a7a', 0.3)], [1, C2('#6d6249', '#0b2a35', 0.45)]]) }));
      for (let j = 0; j < 6; j++) { const x = X0 + rnd(seed + j * 6.7) * (X1 - X0), r = 18 + 40 * rnd(seed + j * 2.3);
        if (Math.abs(x - W / 2) < W * 0.12) continue;
        sv('ellipse', { cx: x.toFixed(0), cy: (Y + r * 0.25).toFixed(0), rx: r.toFixed(0), ry: (r * 0.55).toFixed(0), fill: C2('#59605e', '#1d4a5a', 0.35) }, bed); }
    } else if (kind === 'ice') {
      const far = layer(2, 'far'); far.appendChild(sv('path', { d: ridge(X0, X1, Y - H * 0.12, H * 0.05, 8, seed, true), fill: C('#c9dce6'), opacity: 0.75 }));
      const shelf = layer(6, 'shelf'); shelf.appendChild(sv('path', { d: ridge(X0, X1, Y, H * 0.006, 12, seed + 3, false), fill: grad(shelf, sid + 'ice', [[0, C('#f2f8fb')], [0.25, C('#cfe3ee')], [1, C('#7fa7bf')]]) }));
      for (let j = 0; j < 8; j++) { const x = X0 + rnd(seed + j * 3.3) * (X1 - X0);
        sv('path', { d: `M ${x.toFixed(0)} ${(Y + 8).toFixed(0)} l ${((rnd(seed + j) - 0.5) * 30).toFixed(0)} ${(H * (0.04 + 0.08 * rnd(seed + j * 2))).toFixed(0)}`, stroke: C('#9dbfd1'), 'stroke-width': 2, opacity: 0.7 }, shelf); }
    } else if (kind === 'forest') {
      const tree = (svg, x, base, hh, col) => { const wv = hh * (0.32 + 0.12 * rnd(x));
        sv('path', { d: `M ${(x - wv).toFixed(0)} ${base.toFixed(0)} L ${x.toFixed(0)} ${(base - hh).toFixed(0)} L ${(x + wv).toFixed(0)} ${base.toFixed(0)} Z`, fill: col }, svg);
        sv('rect', { x: (x - hh * 0.03).toFixed(0), y: base.toFixed(0), width: (hh * 0.06).toFixed(0), height: (hh * 0.12).toFixed(0), fill: col }, svg); };
      const far = layer(2, 'far'), farCol = C2('#3e5d4c', '#9fb7b0', 0.35);
      for (let x = X0; x < X1; x += 26 + 30 * rnd(seed + x)) tree(far, x, Y - H * 0.02, H * (0.1 + 0.08 * rnd(seed + x * 0.3)), farCol);
      const ground = layer(6, 'ground'); ground.appendChild(sv('path', { d: ridge(X0, X1, Y, H * 0.012, 9, seed + 2, false), fill: grad(ground, sid + 'soil', [[0, C('#3f5a37')], [1, C('#1c2617')]]) }));
      const near = layer(10, 'near'), nearCol = C('#16261b');
      for (const x of [X0 + 40, X0 + 150, W * 0.08, W * 0.9, X1 - 150, X1 - 40]) tree(near, x, Y + H * 0.06, H * (0.42 + 0.18 * rnd(seed + x)), nearCol);
    } else if (kind === 'beach') {
      const sea = layer(1, 'water'), top = Y - H * 0.13;
      sv('rect', { x: X0, y: top, width: X1 - X0, height: Y - top + 30, fill: grad(sea, sid + 'water', [[0, C('#4f93a6')], [1, C('#2d6f83')]]) }, sea);
      sv('rect', { x: X0, y: top - 1.5, width: X1 - X0, height: 3, fill: C('#e6f4f6'), opacity: 0.5 }, sea);
      const sand = layer(6, 'sand'); sand.appendChild(sv('path', { d: ridge(X0, X1, Y, H * 0.008, 10, seed, false), fill: grad(sand, sid + 'sand', [[0, C('#d9c7a0')], [1, C('#a98d62')]]) }));
      sand.appendChild(sv('path', { d: ridge(X0, X1, Y + 6, H * 0.006, 10, seed + 2, false).replace(/L [^L]*Z$/, ''), fill: 'none', stroke: C('#eef6f2'), 'stroke-width': 4, opacity: 0.55 }));
      for (let j = 0; j < 10; j++) { const x = X0 + rnd(seed + j * 3.7) * (X1 - X0), yy = Y + H * 0.04 + rnd(seed + j * 5.3) * (H - Y) * 0.8;
        sv('ellipse', { cx: x.toFixed(0), cy: yy.toFixed(0), rx: (6 + 10 * rnd(seed + j)).toFixed(0), ry: (3 + 4 * rnd(seed + j * 2)).toFixed(0), fill: C('#8f7a55'), opacity: 0.45 }, sand); }
    } else if (kind === 'desert' || kind === 'grass') {
      const pal = kind === 'desert' ? ['#d9b98a', '#c99a62', '#a8743f'] : ['#7f9c7a', '#5d7f52', '#3f5f35'];
      const a = layer(2, 'far'); a.appendChild(sv('path', { d: ridge(X0, X1, Y - H * 0.1, H * 0.04, 5, seed, false), fill: C2(pal[0], '#cfd8dc', 0.3) }));
      const b = layer(5, 'mid'); b.appendChild(sv('path', { d: ridge(X0, X1, Y - H * 0.04, H * 0.03, 6, seed + 4, false), fill: C(pal[1]) }));
      const c = layer(8, 'near'); c.appendChild(sv('path', { d: ridge(X0, X1, Y, H * 0.015, 8, seed + 8, false), fill: C(pal[2]) }));
      if (kind === 'grass') for (let j = 0; j < 40; j++) { const x = X0 + rnd(seed + j * 1.9) * (X1 - X0), yy = Y + H * 0.02 + rnd(seed + j * 4.4) * (H - Y) * 0.8;
        sv('path', { d: `M ${x.toFixed(0)} ${yy.toFixed(0)} l -4 -14 M ${x.toFixed(0)} ${yy.toFixed(0)} l 3 -17 M ${x.toFixed(0)} ${yy.toFixed(0)} l 8 -11`, stroke: C('#2f4a28'), 'stroke-width': 2.5, 'stroke-linecap': 'round', opacity: 0.6 }, c); }
    }
    s._ticks.push(t => {
      const dt = t - s.start;
      for (const L of layers) if (L.speed) L.el.style.transform = `translateX(${(-Math.min(130, dt * L.speed)).toFixed(1)}px)`;
      for (const q of sway) q.el.style.transform = `rotate(${(Math.sin(t * 0.8 + q.ph) * q.a).toFixed(2)}deg)`;
    });
  }
  // ---------- weather, light and depth over a world ----------
  // "weather": "snow" | "rain" | "bubbles" | "dust" (or { "kind", "amount" }); on by default: light snow on ice, a few
  // bubbles on the seabed. "caustics": rippling light (default on the seabed). "front": things passing in front of the
  // actors for depth ("kelp", "rocks", "trees", "ice", or true for the ground's own).
  function buildAtmos(o, w, s, k) {
    const gk = (groundList(o)[0] || {}).kind, sh = s._shaker, cols = (Array.isArray(o.colors) && o.colors.length === 3 ? o.colors : WORLDS[o.preset].c);
    // caustics: soft bright patches that drift and breathe, screen-blended over the water
    const cau = o.caustics != null ? o.caustics : gk === 'seabed' || (o.preset === 'shallow' && !gk);
    if (cau) {
      const L = h('div', 'w-caustics', w), blobs = [];
      L.style.opacity = (Math.max(0.15, 1 - k * 1.2) * (typeof cau === 'number' ? cau : 1)).toFixed(2);
      for (let j = 0; j < 14; j++) { const b = h('i', '', L), r = W * (0.05 + 0.07 * rnd(j * 3.3 + 1));
        b.style.width = (r * 2.2).toFixed(0) + 'px'; b.style.height = (r * 0.9).toFixed(0) + 'px';
        blobs.push({ el: b, x: rnd(j * 7.1 + 2) * W, y: H * (0.35 + 0.6 * rnd(j * 5.7 + 3)), ph: rnd(j) * 6, sp: 0.25 + 0.4 * rnd(j * 2.9) }); }
      s._ticks.push(t => { for (const b of blobs) { const a = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(t * b.sp * 2 + b.ph));
        b.el.style.transform = `translate(${(b.x + Math.sin(t * b.sp + b.ph) * 40).toFixed(1)}px,${(b.y + Math.cos(t * b.sp * 0.7 + b.ph) * 14).toFixed(1)}px) translate(-50%,-50%) scale(${(0.8 + 0.4 * a).toFixed(2)})`;
        b.el.style.opacity = a.toFixed(2); } });
    }
    // weather: particles in front of everything (snow, rain, bubbles, dust)
    const wo = o.weather === false || o.weather === 'none' ? null : o.weather != null ? (typeof o.weather === 'string' ? { kind: o.weather } : o.weather) : gk === 'ice' ? { kind: 'snow', amount: 0.6 } : gk === 'seabed' ? { kind: 'bubbles', amount: 0.5 } : null;
    if (wo && ['snow', 'rain', 'bubbles', 'dust'].includes(wo.kind)) {
      const L = h('div', 'w-weather w-' + wo.kind, sh), amt = wo.amount != null ? +wo.amount : 1, ps = [];
      const n = Math.round({ snow: 80, rain: 110, bubbles: 26, dust: 40 }[wo.kind] * amt);
      for (let j = 0; j < n; j++) {
        const e = h('i', '', L), sz = wo.kind === 'rain' ? 1 : wo.kind === 'bubbles' ? 5 + 14 * rnd(j * 4.1 + 2) : 2 + 5 * rnd(j * 4.1 + 2);
        if (wo.kind === 'rain') { e.style.width = '2px'; e.style.height = (18 + 16 * rnd(j)).toFixed(0) + 'px'; }
        else { e.style.width = e.style.height = sz.toFixed(1) + 'px'; }
        if (wo.kind === 'snow' && sz > 5) e.style.filter = 'blur(1.5px)';
        e.style.opacity = (wo.kind === 'rain' ? 0.3 : 0.35 + 0.55 * rnd(j * 6.3)).toFixed(2);
        ps.push({ el: e, x0: rnd(j * 1.7 + 5), y0: rnd(j * 8.9 + 1), sp: { snow: 40 + 60 * rnd(j * 2.3), rain: 900 + 400 * rnd(j * 2.3), bubbles: -(40 + 70 * rnd(j * 2.3)), dust: 12 + 20 * rnd(j * 2.3) }[wo.kind],
          wa: wo.kind === 'rain' ? 0 : 10 + 30 * rnd(j * 3.7), wf: 0.3 + 0.8 * rnd(j * 5.1), ph: rnd(j) * 6 });
      }
      const wind = wo.kind === 'rain' ? 0.18 : wo.kind === 'dust' ? 2.2 : 0.12;
      s._ticks.push(t => { const span = H + 60;
        for (const p of ps) { const y = (((p.y0 * span + t * p.sp) % span) + span) % span - 30;
          const x = (((p.x0 * W + (y + 30) * wind * (p.sp < 0 ? -1 : 1) + Math.sin(t * p.wf + p.ph) * p.wa) % (W + 40)) + W + 40) % (W + 40) - 20;
          p.el.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px)${wo.kind === 'rain' ? ' rotate(10deg)' : ''}`; } });
    }
    // front: big dark shapes close to the camera that slide past the actors (parallax depth)
    const g0 = groundList(o)[0] || {}, bare = gk === 'seabed' && (g0.weed === false || (g0.weed == null && o.preset === 'abyss'));
    const fk = o.front === true && bare ? 'rocks' : o.front === true ? ({ seabed: 'kelp', forest: 'trees', ice: 'ice', sea: null, beach: 'rocks', desert: 'rocks', grass: 'rocks' }[gk] || (UNDERWATER[o.preset] ? 'kelp' : 'rocks')) : o.front;
    if (fk && ['kelp', 'rocks', 'trees', 'ice'].includes(fk)) {
      const L = h('div', 'w-fore', sh), svg = sv('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, overflow: 'visible' }, L);
      const col = mixHex(mixHex(cols[2], '#000000', 0.55), '#000000', k * 0.5), seed = 41, shapes = [];
      const spots = [-0.04, 0.93, 1.35];                                   // a corner each side, one more coming in from the right
      spots.forEach((fx, j) => {
        const g = sv('g', {}, svg), x = fx * W, base = H + 10, hh = H * (0.38 + 0.2 * rnd(seed + j * 3));
        if (fk === 'kelp') { const kc = mixHex(mixHex('#2f6a42', cols[2], 0.35), '#000000', 0.3 + k * 0.4);
          for (let b = 0; b < 5; b++) { const bx = x + b * 34, top = -hh * (0.7 + 0.3 * rnd(seed + b)), sw = (rnd(seed + j + b) - 0.5) * 110;
            sv('path', { d: `M ${bx} ${base} q ${sw} ${top / 2} ${(rnd(seed + j * 3 + b) - 0.5) * 70} ${top}`, fill: 'none', stroke: kc, 'stroke-width': 44 - b * 6, 'stroke-linecap': 'round' }, g);
            for (let l = 1; l < 4; l++) sv('ellipse', { cx: bx + sw * 0.35 * (l / 2), cy: base + top * l / 4, rx: 34 - b * 3, ry: 12, fill: kc, transform: `rotate(${l % 2 ? -28 : 28} ${bx + sw * 0.35 * (l / 2)} ${base + top * l / 4})` }, g); } }
        else if (fk === 'rocks') sv('path', { d: `M ${x - W * 0.12} ${base} Q ${x - W * 0.1} ${base - hh * 0.55} ${x} ${base - hh * 0.6} Q ${x + W * 0.12} ${base - hh * 0.5} ${x + W * 0.14} ${base} Z`, fill: col }, g);
        else if (fk === 'ice') sv('path', { d: `M ${x - W * 0.1} ${base} L ${x - W * 0.07} ${base - hh * 0.4} L ${x - W * 0.02} ${base - hh * 0.62} L ${x + W * 0.04} ${base - hh * 0.45} L ${x + W * 0.11} ${base} Z`, fill: mixHex('#c8dce8', '#000000', k * 0.6), opacity: 0.92 }, g);
        else { sv('rect', { x: x - 26, y: base - hh, width: 52, height: hh, fill: col }, g); sv('ellipse', { cx: x, cy: base - hh, rx: W * 0.09, ry: H * 0.2, fill: col }, g); }
        shapes.push({ el: g, ph: rnd(seed + j) * 6 });
      });
      const sp = +o.front_speed || 34;
      s._ticks.push(t => { const dt = t - s.start; L.style.transform = `translateX(${(-dt * sp).toFixed(1)}px)`;
        if (fk === 'kelp') for (const q of shapes) { q.el.style.transformOrigin = 'bottom'; q.el.style.transformBox = 'fill-box'; q.el.style.transform = `rotate(${(Math.sin(t * 0.7 + q.ph) * 3).toFixed(2)}deg)`; } });
    }
  }
  // which sound a world scene gets by default: the ground's, else open water for underwater presets. "ambience": false
  // in the world turns it off; a string or a cue object there replaces it.
  const AMB = { sea: ['ocean waves', 'waves'], beach: ['waves on a beach', 'waves'], seabed: ['underwater ambience', 'underwater'], ice: ['arctic wind', 'wind'],
    desert: ['desert wind', 'wind'], forest: ['forest birds', 'birds'], grass: ['meadow birds', 'birds'] };
  function worldAmbience(o) {
    if (o.ambience === false || o.ambience === 'none' || D.world_ambience === false) return null;
    const vol = o.ambience_volume != null ? +o.ambience_volume : D.world_ambience_volume != null ? +D.world_ambience_volume : 0.16;
    if (o.ambience && typeof o.ambience === 'object') return { key: JSON.stringify(o.ambience), find: o.ambience.find, fallback: o.ambience.fallback || o.ambience.type || 'underwater', vol: o.ambience.vol != null ? +o.ambience.vol : vol };
    if (typeof o.ambience === 'string') return { key: o.ambience, find: o.ambience, fallback: AMB[o.ambience] ? AMB[o.ambience][1] : 'wind', vol };
    const g = groundList(o)[0], k = g ? g.kind : UNDERWATER[o.preset] ? 'seabed' : null;
    return k && AMB[k] ? { key: k, find: AMB[k][0], fallback: AMB[k][1], vol } : null;
  }
  function buildWorld(o, bg, s) {
    const P = Object.assign({}, WORLDS[o.preset], o);
    const k = clamp(+o.depth || 0, 0, 1) * 0.78;                    // "depth": 0..1, darker the deeper the story goes
    const cols = (Array.isArray(o.colors) && o.colors.length === 3 ? o.colors : WORLDS[o.preset].c).map(c => mixHex(c, '#000000', k));
    const w = h('div', 'world', bg);
    w.style.background = `linear-gradient(180deg,${cols[0]} 0%,${cols[1]} 48%,${cols[2]} 100%)`;
    if (P.glow) { const g = h('div', 'w-glow', w); g.style.background = `radial-gradient(circle at ${P.glow[0] * 100}% ${P.glow[1] * 100}%,${P.glow[2]}66 0,transparent 36%)`; }
    if (P.surface) h('div', 'w-surface', w);
    if (groundList(o).some(g => g.kind !== 'seabed')) { if (o.rays == null) o.rays = false; if (o.motes == null && UNDERWATER[o.preset]) o.motes = false; }   // no light shafts or plankton in the open air
    const beams = [], motes = [], stars = [];
    const nR = o.rays === false ? 0 : o.rays === true ? 7 : +(P.rays || 0);
    if (nR) {
      const R = h('div', 'w-rays', w); R.style.opacity = Math.max(0, 1 - k * 1.25).toFixed(2);
      for (let j = 0; j < nR; j++) {
        const b = h('i', '', R), x = 0.06 + 0.88 * rnd(j * 7.3 + 1), bw = W * (0.035 + 0.07 * rnd(j * 3.1 + 2));
        b.style.left = (x * W - bw / 2).toFixed(0) + 'px'; b.style.width = bw.toFixed(0) + 'px';
        beams.push({ el: b, base: (0.5 - x) * 34 + (rnd(j * 2.7) - 0.5) * 6, ph: rnd(j * 5.1) * 6, a: 0.07 + 0.11 * rnd(j * 9 + 4) });
      }
    }
    const nM = o.motes === false ? 0 : o.motes != null && o.motes !== true ? +o.motes : +(P.motes || 0);
    for (let j = 0; j < nM; j++) {
      const m = h('i', 'w-mote', w), sz = 2 + rnd(j * 4.7 + 3) * 4.5;
      m.style.width = m.style.height = sz.toFixed(1) + 'px'; m.style.opacity = (0.18 + 0.5 * rnd(j * 6.1)).toFixed(2);
      if (sz > 5) m.style.filter = 'blur(1.5px)';
      motes.push({ el: m, x0: rnd(j * 1.9 + 7), y0: rnd(j * 8.3 + 1), sp: (8 + 26 * rnd(j * 2.2 + 5)) * (P.fall || 1), wa: 6 + 22 * rnd(j * 3.9), wf: 0.2 + 0.5 * rnd(j * 5.5), ph: rnd(j) * 6 });
    }
    for (let j = 0; j < (+P.stars || 0); j++) {
      const st = h('i', 'w-star', w), sz = 1.2 + rnd(j * 3.3 + 9) * 2.8;
      st.style.width = st.style.height = sz.toFixed(1) + 'px';
      st.style.transform = `translate(${(rnd(j * 1.7 + 2) * W).toFixed(0)}px,${(rnd(j * 5.9 + 4) * H * 0.9).toFixed(0)}px)`;
      stars.push({ el: st, a: 0.35 + 0.6 * rnd(j * 2.1), f: 0.8 + 2.5 * rnd(j * 7.7), ph: rnd(j * 4.4) * 6 });
    }
    buildGround(o, w, s, k);
    buildAtmos(o, w, s, k);
    const vig = h('div', 'w-vig', w);
    vig.style.background = `radial-gradient(ellipse 75% 70% at 50% 45%,transparent 40%,rgba(0,0,0,${(+P.vig || 0.5).toFixed(2)}) 100%)`;
    s._ticks.push(t => {
      for (const b of beams) { b.el.style.transform = `rotate(${(b.base + Math.sin(t * 0.33 + b.ph) * 2.4).toFixed(2)}deg)`; b.el.style.opacity = (b.a * (0.7 + 0.3 * Math.sin(t * 0.55 + b.ph * 2))).toFixed(3); }
      for (const m of motes) {
        const span = H + 40, y = (((m.y0 * span + t * m.sp) % span) + span) % span - 20;
        m.el.style.transform = `translate(${(m.x0 * W + Math.sin(t * m.wf + m.ph) * m.wa).toFixed(1)}px,${y.toFixed(1)}px)`;
      }
      for (const st of stars) st.el.style.opacity = (st.a * (0.65 + 0.35 * Math.sin(t * st.f + st.ph))).toFixed(2);
    });
  }

  // actors: cut-out pictures or drawings that live in the world. They glide, swim, cross the frame and face the way they move.
  // "m": real length in metres → true-to-scale sizes in the scene (the largest one fills ~60–80 % of the width).
  function actorPx(a) { return a.m != null && S._pxm ? +a.m * S._pxm : PX(a.w, W, WIDE ? 520 : 600); }
  function actor(a, sc, idx) {
    const id = a.id || 'actor' + idx;
    const wpx = actorPx(a);
    const el = h('div', 'actor', sc); el.style.width = wpx.toFixed(0) + 'px'; el.dataset.id = id; if (a.guide) el.dataset.guide = '1';
    // z: layer among actors, 0 by default, higher = in front ("z": 2 puts a tumour on the heart, -1 behind it). Kept
    // between the world backdrop and the spotlight / labels (actors sit at 12, the spotlight at 22).
    if (a.z != null && isFinite(+a.z)) el.style.zIndex = clamp(12 + Math.round(+a.z), 1, 21);
    const inner = h('div', 'actor-in', el, a.svg || (a.video ? `<video data-src="${a.video}" muted playsinline></video>` : a.image ? `<img src="${a.image}" alt="">` : (a.html || '')));
    if (a.video) S._videos.push({ el: inner.querySelector('video'), at: T(a.at, 0), rate: a.rate || 1, from: a.from_s || 0, loop: a.loop !== false });
    const f = [];
    if (a.silhouette) f.push('brightness(0)');
    if (a.far) { const z = clamp(+a.far, 0, 1); f.push(`blur(${(z * 4).toFixed(1)}px)`, `brightness(${(1 - z * 0.45).toFixed(2)})`, `saturate(${(1 - z * 0.6).toFixed(2)})`); }
    if (a.blur) f.push(`blur(${+a.blur}px)`);
    if (a.rim) f.push(`drop-shadow(0 0 1.5px ${a.rim === true ? 'rgba(225,245,255,.95)' : a.rim}) drop-shadow(0 0 9px rgba(150,220,255,.35))`);   // a pale outline: a dark figure stays readable in dark water
    if (a.glow) f.push(`drop-shadow(0 0 ${a.glow_r || 26}px ${a.glow === true ? 'rgba(160,230,255,.6)' : a.glow})`);
    else if (!a.silhouette && a.shadow !== false) f.push('drop-shadow(0 22px 26px rgba(0,0,0,.35))');
    inner.style.filter = f.join(' ');
    inner.style.opacity = a.opacity != null ? a.opacity : a.silhouette ? (typeof a.silhouette === 'number' ? a.silhouette : 0.88) : 1;
    // keyframes: start where it is (or off-screen with "from"), then each path step glides to its spot from its cue
    const x0 = PX(a.x, W, W / 2), y0 = PX(a.y, H, H * 0.5), t0 = T(a.at, 0); el.dataset.t0 = t0;
    const off = side => ({ left: [-wpx * 0.75, null], right: [W + wpx * 0.75, null], top: [null, -wpx * 0.6], bottom: [null, H + wpx * 0.6] }[side]);
    let start = [x0, y0]; const segs = [];
    if (a.from && off(a.from)) { const o = off(a.from); start = [o[0] ?? x0, o[1] ?? y0]; segs.push({ t: t0, d: +a.dur || 2.6, to: [x0, y0], ease: E.out }); }
    for (const p of [].concat(a.path || [])) {
      if (!p || typeof p !== 'object') continue;
      const prev = segs.length ? segs[segs.length - 1].to : start;
      segs.push({ t: T(p.at, 0.5), d: p.dur != null ? +p.dur : 1.8, to: [PX(p.x, W, prev[0]), PX(p.y, H, prev[1])], ease: p.ease === 'linear' ? (q => q) : E.io });
    }
    if (a.exit && off(a.exit)) {
      const prev = segs.length ? segs[segs.length - 1].to : start, o = off(a.exit);
      segs.push({ t: T(a.exit_at, 'end-1.8'), d: +a.exit_dur || 1.8, to: [o[0] ?? prev[0], o[1] ?? prev[1]], ease: E.inq });
    }
    segs.sort((p, q) => p.t - q.t);
    const cruise = a.drift != null ? +a.drift : (segs.length ? 0 : 9);       // px/s in the facing direction: nothing stands dead still
    const base = t => {
      let cur = start;
      for (const g of segs) {
        if (t <= g.t) break;
        const q = clamp((t - g.t) / g.d, 0, 1), e = g.ease(q);
        cur = [cur[0] + (g.to[0] - cur[0]) * e, cur[1] + (g.to[1] - cur[1]) * e];
        if (q < 1) break;
      }
      return cur;
    };
    const artLeft = a.faces === 'left';
    let face = a.flip != null ? (a.flip ? -1 : 1) * (artLeft ? -1 : 1) : (a.from === 'right' ? -1 : 1);
    const dirOf = () => (a.flip != null ? (artLeft ? -1 : 1) * (a.flip ? -1 : 1) : face);
    const pos = t => { const p = base(t), d = dirOf(); return [p[0] + cruise * d * Math.max(0, t - S0), p[1]]; };
    const S0 = S.start, ph = rnd(idx * 3.7 + 1) * 6, move = a.move || 'swim';
    // "stand": on the ground line (true) or floating at the sea surface ("surface", lower part in the water); "sink" = how much is below the line
    const G = a.stand && S._ground, gy = G && (a.stand === 'surface' ? (G.sea ?? G.y) : (G.y ?? G.sea)), sink = a.sink != null ? +a.sink : a.stand === 'surface' ? 0.3 : 0.04; let hh = 0;
    if (a.group_of) el.dataset.group = a.group_of;
    const foam = gy != null && a.stand === 'surface' && a.foam !== false ? h('div', 'w-foam', sc) : null;   // white water along the hull at the waterline
    // actors acting on each other, from a cue: "chase" (follow behind it), "approach" (swim up and stop beside it),
    // "circle" (orbit it, passing in front and behind), "flee" (bolt away from it). A string is the other actor's id;
    // an object adds "at", "dur" (how long the turn takes), "gap", "lag" (chase), "r" and "period" (circle), "speed" (flee).
    const ACT = ['chase', 'approach', 'circle', 'flee'].map(k => (a[k] != null && a[k] !== false ? Object.assign({ k }, typeof a[k] === 'string' ? { who: a[k] } : a[k]) : null)).filter(o => o && o.who)[0];
    const SA = S._actors || (S._actors = {});
    let P = pos;
    if (ACT) {
      el.dataset.act = ACT.k;
      const tA = T(ACT.at, t0 - S.start + 0.6), dA = ACT.dur != null ? +ACT.dur : ACT.k === 'flee' ? 0.4 : 1.4, off = a._off || [0, 0];
      let depth = 0, side = null, from = null;
      P = t => {
        const p0 = pos(t), tg = SA[ACT.who];
        if (!tg || tg.el === el || t <= tA || depth > 3) return p0;
        depth++;
        try {
          const k = E.io(clamp((t - tA) / dA, 0, 1)), tw = tg.w;
          let g;
          if (ACT.k === 'chase') {
            const lag = ACT.lag != null ? +ACT.lag : 0.5, q = tg.pos(t - lag), q2 = tg.pos(t - lag - 0.3);
            let hx = q[0] - q2[0], hy = q[1] - q2[1]; const n = Math.hypot(hx, hy);
            if (n < 1) { if (side == null) side = Math.sign(pos(tA)[0] - tg.pos(tA)[0]) || -1; hx = -side; hy = 0; } else { hx /= n; hy /= n; }
            const gap = ACT.gap != null ? PX(ACT.gap, W, 0) : tw * 0.5 + wpx * 0.55;
            g = [q[0] - hx * gap + off[0], q[1] - hy * gap + off[1]];
          } else if (ACT.k === 'approach') {
            if (side == null) side = Math.sign(pos(tA)[0] - tg.pos(tA)[0]) || -1;
            const q = tg.pos(t), gap = ACT.gap != null ? PX(ACT.gap, W, 0) : 24;
            g = [q[0] + side * (tw * 0.5 + wpx * 0.5 + gap) + off[0], q[1] + off[1]];
          } else if (ACT.k === 'circle') {
            const q = tg.pos(t), rx = ACT.r != null ? PX(ACT.r, W, 0) : tw * 0.62 + wpx * 0.45, per = +ACT.period || 7;
            const ang = (t - tA) * 2 * Math.PI / per + Math.atan2(off[1], off[0] || 1) + (a.group_of ? 0 : -Math.PI / 2);
            g = [q[0] + Math.cos(ang) * rx, q[1] + Math.sin(ang) * rx * 0.34];
            el.style.zIndex = Math.sin(ang) > 0 ? (+tg.el.style.zIndex || 12) + 1 : Math.max(1, (+tg.el.style.zIndex || 12) - 1);
          } else {                                                                  // flee
            if (side == null) { side = Math.sign(pos(tA)[0] - tg.pos(tA)[0]) || 1; from = pos(tA); }
            const u = t - tA, sp = ACT.speed != null ? +ACT.speed : 1;
            g = [from[0] + side * sp * (160 * u + 220 * u * u), from[1] - 18 * u];
          }
          return [p0[0] + (g[0] - p0[0]) * k, p0[1] + (g[1] - p0[1]) * k];
        } finally { depth--; }
      };
    }
    SA[id] = { pos: P, w: wpx, el };
    A(el, 'show', t0, a.from ? 0 : (a.fade != null ? +a.fade : (a.at == null ? 0 : 0.5)));
    if (a.until != null) A(el, 'out', T(a.until), 0.4);
    if (a.sfx) cue(a.sfx, t0, 0.35);
    if (a.strokes && move === 'swim') {      // a soft swish on each flex of the swim, in step with the picture (body wave: sin(2.3 t + ph))
      const snd = a.strokes === true ? { find: 'underwater swim stroke swish', fallback: 'whoosh', vol: 0.06 } : a.strokes;
      const per = 2 * Math.PI / 2.3, end = a.until != null ? T(a.until) : S.end;
      let tk = (Math.ceil(((t0 + 0.2) * 2.3 + ph) / (2 * Math.PI)) * 2 * Math.PI - ph) / 2.3;
      for (let n = 0; tk < end - 0.3 && n < 40; n++, tk += per) cue(snd, tk, 0.06);
    }
    S._ticks.push(t => {
      const p = P(t), q = ACT ? P(t + 0.06) : base(t + 0.06), r = ACT ? P(t - 0.06) : base(t - 0.06), vx = q[0] - r[0], vy = q[1] - r[1];
      if (a.flip == null && Math.abs(vx) > 0.6) face = vx > 0 ? 1 : -1;
      const d = dirOf(), mirror = (artLeft ? -d : d) < 0;
      const tilt = Math.abs(vx) + Math.abs(vy) > 0.6 ? clamp(Math.atan2(vy, Math.abs(vx)) * 180 / Math.PI * 0.55, -24, 24) * d : 0;
      let bob = 0, rot = 0, sk = 0;
      if (move === 'swim') { bob = Math.sin(t * 1.35 + ph) * 7; rot = Math.sin(t * 1.05 + ph) * 1.8; sk = Math.sin(t * 2.3 + ph) * 1.3; }
      else if (move === 'hover') { bob = Math.sin(t * 1.5 + ph) * 9; }
      else if (move === 'sway') { rot = Math.sin(t * 0.9 + ph) * 3; }
      if (gy != null) { if (!hh) hh = el.offsetHeight; if (hh) p[1] = gy - hh * (0.5 - sink); }
      if (foam) { const fw = el.offsetWidth * (1.02 + 0.04 * Math.sin(t * 1.7 + ph)); foam.style.left = p[0].toFixed(1) + 'px'; foam.style.top = (gy + 2).toFixed(1) + 'px'; foam.style.width = fw.toFixed(0) + 'px';
        const ao = parseFloat(el.style.opacity); foam.style.opacity = ((isNaN(ao) ? 1 : ao) * (0.65 + 0.25 * Math.sin(t * 2.3 + ph))).toFixed(2); }
      el.style.left = p[0].toFixed(1) + 'px'; el.style.top = p[1].toFixed(1) + 'px';
      inner.style.transform = `translateY(${bob.toFixed(1)}px) rotate(${(rot + tilt).toFixed(2)}deg) scaleX(${mirror ? -1 : 1}) skewY(${sk.toFixed(2)}deg)`;
    });
  }
  // "group": N turns one actor into a pod, school or herd: N copies around it, a little smaller and hazier further back,
  // each with its own timing so they don't move in lockstep. "spread" (px or % of the width) sets how far apart.
  function groupsOf(list) {
    const out = [];
    list.forEach((a, k) => {
      out.push(a); const n = Math.min(40, Math.round(+(a && a.group) || 0)); if (n < 2) return;
      const id = a.id || 'actor' + k, w0 = actorPx(a), sp = a.spread != null ? PX(a.spread, W, w0) : w0 * 0.9;
      const x0 = PX(a.x, W, W / 2), y0 = PX(a.y, H, H * 0.5);
      for (let j = 1; j < n; j++) {
        const ang = j * 2.39996, r = sp * Math.sqrt(j / n), sc = 0.72 + 0.32 * rnd(k * 31 + j * 7.7), dx = Math.cos(ang) * r * 1.5, dy = Math.sin(ang) * r * 0.55;
        const c = Object.assign({}, a, { id: id + '-' + (j + 1), group: 0, group_of: id, x: x0 + dx, y: y0 + dy, sfx: undefined, _off: [dx, dy],
          at: a.at != null ? a.at : undefined, far: Math.min(1, (+a.far || 0) + (sc < 0.85 ? 0.25 : 0)), z: (+a.z || 0) - (sc < 0.9 ? 1 : 0),
          path: a.path && [].concat(a.path).map(p => p && Object.assign({}, p, p.x != null ? { x: PX(p.x, W, x0) + dx } : {}, p.y != null ? { y: PX(p.y, H, y0) + dy } : {})) });
        if (a.m != null) c.m = +a.m * sc; else c.w = w0 * sc;
        out.push(c);
      }
    });
    return out;
  }
  // an overlay with "on": "<actor id>" rides along with that actor ("dx"/"dy" offset it)
  // "above": sit just over the actor's top edge; "keep": stay fully inside the frame (labels), even while the actor swims in
  function follow(o, el, dx, dy, opt) {
    const ac = o.on && S._actors && S._actors[o.on];
    if (!ac) return false;
    const P_ = opt || {}, ox = PX(o.dx, W, dx || 0);
    S._ticks.push(t => {
      const p = ac.pos(t);
      let x_ = p[0] + ox, y_ = p[1] + (o.dy != null ? PX(o.dy, H, 0) : P_.above ? -(ac.el.offsetHeight / 2 + 34) : (dy || 0));
      if (P_.keep) { const w = el.offsetWidth, hh = el.offsetHeight, m = 24; x_ = clamp(x_, w / 2 + m, W - w / 2 - m); y_ = clamp(y_, hh / 2 + m, H - hh / 2 - m); }
      el.style.left = x_.toFixed(1) + 'px'; el.style.top = y_.toFixed(1) + 'px';
      const ao = parseFloat(ac.el.style.opacity);                       // gone with its actor
      if (!isNaN(ao) && ao < 1) el.style.opacity = Math.min(isNaN(parseFloat(el.style.opacity)) ? 1 : parseFloat(el.style.opacity), ao);
    });
    return true;
  }
  function onSize(o) { const ac = o.on && S._actors && S._actors[o.on]; return ac ? ac.w : 0; }

  scenes.forEach((s, i) => {
    S = s; s._anims = []; s._conts = []; s._layout = []; s._pencils = []; s._shk = { x: 0, y: 0 }; s._boil = []; s._videos = []; s._ticks = []; s._actors = {};
    const look = s.look || D.look;
    const sc = h('div', 'scene theme-' + s.theme + (look && look !== 'case-file' ? ' look-' + look : '') + (s.id === 'cover' ? ' is-cover' : '') + (s.poster ? ' poster' : ''), stage);
    s._el = sc;
    const shaker = h('div', 'shaker', sc); s._shaker = shaker;
    const bg = h('div', 'bg', shaker); s._bg = bg;
    if (s.stage) { sc.classList.add('has-stage'); const st = h('div', 'stagebg', bg), C = { gold: ['#F0BE45', '#8A5A12'], blue: ['#3F7FD8', '#0E2350'], red: ['#E2574A', '#5A1210'], teal: ['#3CB8B0', '#0D3D3A'] }[s.stage] || [s.stage, '#151310'];
      st.style.background = `radial-gradient(ellipse 85% 70% at 50% 46%, ${C[0]} 0%, color-mix(in srgb, ${C[0]} 55%, ${C[1]}) 55%, ${C[1]} 100%)`; }
    s._world = worldOf(s);
    if (s._world) { sc.classList.add('has-world'); buildWorld(s._world, bg, s); }
    // transition into this scene
    const prev = scenes[i - 1];
    let tr = s.transition || D.transition || 'auto';
    if (tr === 'auto') tr = !prev ? 'cut' : prev.theme !== s.theme ? (D.finish === 'collage' ? 'scribble' : s.theme === 'dark' ? 'glitch' : 'whip') : 'cut';
    s._tr = TD[tr] != null ? tr : 'cut'; s._td = prev && !prev._coldOf ? TD[s._tr] : 0;
    if (s._tr === 'scribble' && prev) {      // marker scribble that covers the old scene, then wipes off
      const rows = 7, bh = H / rows; let d = `M ${-80} ${bh * 0.4}`;
      for (let k = 0; k < rows; k++) {
        const y = bh * (k + 0.5), x0 = k % 2 ? W + 80 : -80, x1 = k % 2 ? -80 : W + 80, teeth = 5;
        for (let j = 1; j <= teeth; j++) { const x = x0 + (x1 - x0) * j / teeth; d += ` L ${x.toFixed(0)} ${(y + (j % 2 ? -bh * 0.35 : bh * 0.35) + (rnd(i * 9 + k * 5 + j) - 0.5) * 40).toFixed(0)}`; }
      }
      const svg = sv('svg', { class: 'scrib', viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'none' }, sc);
      const pth = sv('path', { d, fill: 'none', stroke: s.transition_color || D.transition_color || 'var(--paint)', 'stroke-width': bh * 1.55, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, svg);
      sc._scrib = { svg, pth, len: 0 };
      s._layout.push(() => { sc._scrib.len = pth.getTotalLength(); pth.style.strokeDasharray = sc._scrib.len; pth.style.strokeDashoffset = sc._scrib.len; });
    }
    if (prev && s.cut_sfx !== false) {
      if (TSFX[s._tr]) sfx(TSFX[s._tr], s.start - (s._tr === 'whip' ? 0.08 : 0), 0.4);
      else sfx('swish', s.start, 0.16);
      if (s.theme === 'dark' && prev.theme !== 'dark') sfx('braam', s.start, 0.22);
    }
    // talking mascot (paper puppet): the image is split at the mouth line; the lower jaw drops with the voice
    const M = D.mascot;
    if (M && s.mascot !== false && (M.scenes === 'all' || M.scenes == null || [].concat(M.scenes).includes(s.id) || s.mascot === true)) {
      const mw = M.w || (WIDE ? 300 : 330), mx = M.x != null ? M.x : (WIDE ? 220 : 200), my = M.y != null ? M.y : (WIDE ? H - 230 : 1430);
      const [fx, fy] = M.mouth || [0.5, 0.62];
      const pup = h('div', 'mascot', sc); pup.style.left = mx + 'px'; pup.style.top = my + 'px'; pup.style.width = mw + 'px';
      const content = M.svg || (M.image ? `<img src="${M.image}" alt="">` : '');
      const inner = h('div', 'pup-in', pup);
      const hole = h('div', 'pup-mouth', inner);           // dark mouth interior, seen only through the gap when the jaw drops
      const up = h('div', 'pup-up', inner, content), jaw = h('div', 'pup-jaw', inner, content);
      // jaw = the band from the mouth line to the chin, face-wide; the body keeps still (a hole is cut where the jaw was)
      const chin = M.chin != null ? M.chin : Math.min(1, fy + 0.07), jw = (M.jaw_w != null ? M.jaw_w : 0.22) / 2;
      S._layout.push(() => {
        const W2 = inner.offsetWidth, H2 = inner.offsetHeight; if (!W2 || !H2) return;
        const x0 = Math.max(0, fx - jw) * W2, x1 = Math.min(1, fx + jw) * W2, y0 = fy * H2, y1 = chin * H2, xc = (x0 + x1) / 2, ym = y0 + (y1 - y0) * 0.35;
        const U = `M${x0.toFixed(1)} ${y0.toFixed(1)} H${x1.toFixed(1)} V${ym.toFixed(1)} Q${xc.toFixed(1)} ${(y1 + (y1 - ym) * 0.6).toFixed(1)} ${x0.toFixed(1)} ${ym.toFixed(1)} Z`;   // rounded chin
        if (s._mascot.gap) up.style.clipPath = `path(evenodd, 'M0 0 H${W2} V${H2} H0 Z ${U}')`;   // "gap": cut-out jaw with a dark mouth
        else hole.style.display = 'none';                                                           // "stretch": no seam, the lower face stretches
        jaw.style.clipPath = `path('${U}')`; hole.style.clipPath = `path('${U}')`;
        jaw.style.transformOrigin = `${xc.toFixed(1)}px ${y0.toFixed(1)}px`;
        s._mascot.band = y1 - y0;
      });
      if (M.finish === 'collage' || (D.finish === 'collage' && M.finish !== 'none')) pup.classList.add('finish-collage');
      enter(pup, { at: M.at != null ? M.at : 0.1, enter: M.enter || 'spring', dur: 0.5 }, 'spring', 0.1, 0.5, 'translate(-50%,-50%)', M.rot || 0);
      s._mascot = { inner, jaw, hole, gap: M.mouth_style === 'gap', open: M.jaw || (M.mouth_style === 'gap' ? 0.42 : 0.35), ph: (i * 1.7) % 6, band: 30 };
    }
    // film life on dark scenes: dust specks, a scratch, light flicker
    s._specks = [];
    if (s.theme === 'dark' && D.film_fx !== false && s.film_fx !== false && !s._world) {
      for (let k = 0; k < 22; k++) { const d = h('i', 'speck', sc); const sz = 2 + rnd(i * 50 + k) * 4; d.style.width = d.style.height = sz + 'px'; s._specks.push({ el: d, a: rnd(i * 91 + k), b: rnd(i * 37 + k * 3), c: rnd(i * 13 + k * 7) }); }
      s._scratch = h('i', 'scratch', sc);
    }
    // scene-level sound cues and ambience
    (s.sfx || []).forEach(c => cue(c, T(c.at, 0), 0.5));
    if (s.ambience) cue(Object.assign({ loop: true, dur: s.dur, vol: 0.22 }, typeof s.ambience === 'string' ? { type: s.ambience } : s.ambience), s.start, 0.22);
    else if (s.ambience !== false && s._world && !CARRY && !(s.visual && s.visual.full)) {       // the place's own sound under world scenes, one take across scenes in the same place
      const amb = worldAmbience(s._world);
      if (amb) {
        const prev = scenes[i - 1];
        if (prev && prev._ambKey === amb.key && prev._ambEv && Math.abs(prev.start + prev.dur - s.start) < 0.6) { prev._ambEv.dur = s.start + s.dur - prev._ambEv.t; s._ambEv = prev._ambEv; }
        else { sfx(amb.fallback, s.start, amb.vol, s.dur, { loop: true, find: amb.find, fallback: amb.fallback, auto: true }); s._ambEv = events[events.length - 1]; }
        s._ambKey = amb.key;
      }
    }
    if (s.bg_ai && s.bg_image && (s.ai_label != null ? s.ai_label : D.ai_label)) { const al = s.ai_label != null ? s.ai_label : D.ai_label; if (!s._aiMark) s._aiMark = h('div', 'ai-label', shaker, esc(al === true ? 'AI illustration' : al)); }
    if (s.footage && s.footage.video) {     // real footage cut in full-frame at its cue, then back to the drawn scene
      const f = s.footage, box = h('div', 'footage', sc), v = h('video', '', box); v.muted = true; v.playsInline = true; v.dataset.src = f.video;
      if (f.label) h('div', 'f-label', box, esc(f.label));
      if (f._credit) h('div', 'f-credit', box, esc(f._credit));
      const t0 = T(f.at, 0.3), d = Math.min(+f.dur || 3, s.end - t0);
      S._videos.push({ el: v, at: t0, rate: +f.rate || 1, from: 0, loop: false });
      box.style.display = 'none'; S._ticks.push(t => { box.style.display = t >= t0 && t < t0 + d ? 'block' : 'none'; });
      if (f.sound !== false) { sfx('whoosh', Math.max(s.start, t0 - 0.12), 0.22); }
    }
    if (s.theme === 'photo' && s.bg_video) {   // a full-frame clip (an ink story scene): seeked to the exact frame like moving art
      const v = h('video', 'photo bgclip', bg); v.muted = true; v.playsInline = true; v.dataset.src = s.bg_video;
      S._videos.push({ el: v, at: s.start, rate: 1, from: 0, loop: false });
      if (s.photo_shade !== false) h('div', 'photo-shade', bg);
    } else if (s.theme === 'photo' && s.bg_image) {
      const im = h('img', 'photo', bg); im.src = s.bg_image;
      C(im, s.bg_motion || 'kenburns', { amt: 0.09 });
      if (s.photo_shade !== false) h('div', 'photo-shade', bg);
    }
    if (s.theme !== 'photo' && !s._world) {
      const holes = h('div', 'holes', bg);
      [0.17, 0.33, 0.49, 0.65, 0.81].forEach(f => { const d = h('i', '', holes); d.style.top = (f * H) + 'px'; });
      if (s.theme === 'dark') h('div', 'sprocket', bg);
    }
    if (s.chrome !== false && s.theme !== 'photo' && !s._world) {
      const m = h('div', 'meta', shaker);
      h('span', '', m, esc(s.section || ''));
      h('span', '', m, s.fig ? 'FIG. ' + s.fig : '');
      h('div', 'brand', shaker, esc(D.brand.name || ''));
    }
    { const ms = (s.actors || []).map(a => +(a && a.m)).filter(m => m > 0);   // true scale: px per metre for actors and rulers with "m"
      s._pxm = +s.scale || +(s._world && s._world.scale) || (ms.length ? (WIDE ? W * 0.58 : W * 0.8) / Math.max(...ms) : 0); }
    groupsOf(s.actors || []).forEach((a, k) => { if (a && typeof a === 'object') actor(a, shaker, k); });
    headline(s, shaker);
    const v = s.visual || { type: 'none' };
    (V[v.type] || V.none)(v, shaker);
    const svgLayer = sv('svg', { class: 'ovsvg', viewBox: `0 0 ${W} ${H}` }, shaker);
    (s.overlays || []).forEach(o => {
      if (!o._carried) return overlay(o, shaker, svgLayer);
      const before = new Set(s._layout); CARRY = true; try { overlay(o, shaker, svgLayer); } finally { CARRY = false; }
      s._layout = s._layout.map(f => (before.has(f) ? f : () => { CARRY = true; try { f(); } finally { CARRY = false; } }));   // its layout steps too
    });
    // a chip, tag or caption ends when a later one lands on top of it (measured, so stacks and lists stay);
    // "until" decides it yourself, "keep": true opts out
    {
      const fam = ['chip', 'tag', 'caption', 'pill', 'line'], ovs = (s.overlays || []).filter(o => fam.includes(o.type) && o._el);
      ovs.forEach(o => { o._t = T(o.at, 0); });         // times now: layout steps may run while another scene is current
      if (ovs.length > 1) s._layout.push(() => {
        const box = e => { const r = e.getBoundingClientRect(); return { l: r.left + 4, r: r.right - 4, t: r.top + 4, b: r.bottom - 4 }; };
        ovs.forEach((o, i) => {
          if (o.until != null || o.keep || o.carry || o._carried) return;
          const a = box(o._el);
          const nx = ovs.slice(i + 1).find(b => { const q = box(b._el); return b._t > o._t && q.l < a.r && q.r > a.l && q.t < a.b && q.b > a.t; });
          if (nx) s._anims.push({ el: o._el, type: 'out', t0: nx._t, dur: 0.2, p: {} });
        });
      });
    }
    s._grain = h('div', 'grain', sc);
  });
  S = null;

  // ---------- ready: fonts, images, layout pass ----------
  // Clips are loaded only while their scene is on screen. A long video can hold 40 of them; with every clip loaded in every
  // capture tab the browser starves them all, seeks never finish and the frames come out frozen or jump back and forth.
  let QUIET = 0;                                  // > 0: layout checks step through the scenes without loading clips
  window.__late = [];                             // seeks that never finished: render.mjs stops on these
  const clipLimit = window.__clipLimit || 20000;
  const until = (el, names, ms) => new Promise(res => {
    const done = e => { clearTimeout(k); names.forEach(n => el.removeEventListener(n, done)); res(e ? e.type : 'timeout'); };
    const k = setTimeout(done, ms); names.forEach(n => el.addEventListener(n, done));
  });
  const shape = (v, off) => { v.el.style.aspectRatio = off && v.ratio ? v.ratio : ''; };      // holds the clip's place while it is not loaded
  function clipOff(v) { if (!v.on) return; v.on = null; v.el.pause(); v.el.removeAttribute('src'); v.el.load(); shape(v, true); }
  function clipOn(v) {
    return v.on || (v.fresh = true, v.on = (async () => { v.el.preload = 'auto'; v.el.src = v.el.dataset.src; if (v.el.readyState < 2) await until(v.el, ['loadeddata', 'error'], clipLimit); shape(v, false); })());
  }
  async function clipInfo(v) {                    // length and shape once, so layout and loops work while the clip is not loaded
    v.el.preload = 'metadata'; v.el.src = v.el.dataset.src;
    if (v.el.readyState < 1) await until(v.el, ['loadedmetadata', 'error'], 8000);
    if (v.el.readyState >= 1) { v.dur = v.el.duration; if (v.el.videoWidth) v.ratio = `${v.el.videoWidth} / ${v.el.videoHeight}`; }
    v.el.removeAttribute('src'); v.el.load(); shape(v, true);
  }
  // "seeked" comes ~12 ms before the new picture is on the page, and the first paint after loading can still be the clip's
  // opening frame: wait until the painted frame's own time is the wanted one. v.step = the clip's frame length, learned as it plays.
  const seen = el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.right > 0 && r.bottom > 0 && r.left < innerWidth && r.top < innerHeight
    && (!el.checkVisibility || el.checkVisibility({ opacityProperty: true, visibilityProperty: true })); };
  const painted = (v, ct) => !v.el.requestVideoFrameCallback || !seen(v.el) ? Promise.resolve()
    : new Promise(res => {
      let open = true; const end = late => { if (open) { open = false; v.slow = !!late; clearTimeout(k); requestAnimationFrame(() => requestAnimationFrame(res)); } }, k = setTimeout(end, v.slow ? 250 : 4000, true);   // a busy PC paints late; a clip that never reports is waited for once
      const see = (_, m) => { if (!open) return;
        const d = Math.abs(m.mediaTime - (v.seen ?? m.mediaTime)); v.seen = m.mediaTime;
        if (d > 0.002 && d < 1 / 23 && d > (v.step || 0) && !v.fixed) { v.step = d; v.fixed = true; }
        const off = ct - m.mediaTime;
        if (off > -0.002 && off < (v.step || 1 / 30) + 0.002) end(); else v.el.requestVideoFrameCallback(see); };
      v.el.requestVideoFrameCallback(see);
    });
  async function clipSeek(v, ct, t) {
    ct += 1 / 120;                                // inside the frame, not on its edge: edges round unevenly (0 1 1 3 4 4 6 …)
    for (let k = 0; k < 2; k++) {
      await clipOn(v);
      if (v.el.error) return;                     // a broken file: its fallback drawing is used
      if (v.el.readyState >= 2 && !v.el.seeking && Math.abs(v.el.currentTime - ct) <= 0.002) return;
      const w = until(v.el, ['seeked', 'error'], clipLimit), shown = painted(v, ct); v.el.currentTime = ct;
      if (await w !== 'timeout') {
        await shown;
        if (!v.fresh || v.el.error) return;
        v.fresh = false; ct += 0.0015;            // the first seek after loading: once more, or the opening frame can still be on the page
        const again = painted(v, ct), w2 = until(v.el, ['seeked', 'error'], clipLimit); v.el.currentTime = ct;
        if (await w2 !== 'timeout') return again;
      }
      clipOff(v);                                 // stuck: load it afresh once
    }
    window.__late.push({ t, clip: decodeURIComponent(String(v.el.dataset.src).split('/').pop()) });
  }
  const quietly = fn => function (...a) { QUIET++; try { return fn.apply(this, a); } finally { QUIET--; } };
  window.__ready = (async () => {
    try {
      await Promise.all(['400 100px Anton', '500 30px "JetBrains Mono"', '600 30px "JetBrains Mono"', '700 60px Caveat', '600 40px Caveat',
        '400 100px Bangers', '700 100px "Cabin Sketch"', '400 40px "Special Elite"', '900 100px "Playfair Display"', 'italic 700 100px "Playfair Display"']
        .map(f => document.fonts.load(f).catch(() => null)));
      await document.fonts.ready;
    } catch (e) { /* fall back to system fonts */ }
    await Promise.all([...document.images].map(im => im.decode ? im.decode().catch(() => null) : null));
    { const todo = scenes.flatMap(x => x._videos || []);
      await Promise.all(Array.from({ length: 3 }, async () => { while (todo.length) await clipInfo(todo.shift()); })); }
    // any image that failed to load → swap in its hand-drawn fallback (or hide it cleanly)
    document.querySelectorAll('.obj').forEach(w => {
      const im = w.querySelector('.clean img'); if (!im || (im.complete && im.naturalWidth > 0)) return;
      const fb = w._fallback;
      w.querySelectorAll('.clean,.pix').forEach(c => { c.innerHTML = fb || ''; });
      w.classList.remove('feather'); w.style.mixBlendMode = '';
      window.__fallbacks = (window.__fallbacks || 0) + 1;
    });
    for (const s of scenes) {
      S = s; s._el.style.display = 'block';
      if (s.stop_motion != null ? s.stop_motion : D.stop_motion) s._boil = [...s._el.querySelectorAll('.obj,.ov,.hl,.backing')];
      for (const f of s._layout) f();
      s._el.style.display = 'none';
    }
    S = null;
    if (subsEl) {
      const base = SUBY, hgt = (SUB.size || 60) * 2.5;
      const cands = [base, base - 150, base - 300, base + 120, Math.round(H * 0.615)].filter(y => y >= 140 && y + hgt <= H - 8);   // never off the canvas
      if (!cands.length) cands.push(Math.max(140, H - hgt - 20));
      for (const s of scenes) {
        quietly(window.__seek)(Math.max(s.start, s.end - 0.06));
        const rects = [...s._el.querySelectorAll('.ov,.term,.labfile,.np-row,.stat .num,.stat .lab,.bar-row,.end > *,.mascot')]
          .map(e => e.getBoundingClientRect()).filter(r => r.width && r.height);
        const art = [...s._el.querySelectorAll('.obj .clean > *, .mapbox, .chartbox, .notepad')].map(e => e.getBoundingClientRect()).filter(r => r.width && r.height);
        const clear = list => y => !list.some(r => r.bottom > y - 6 && r.top < y + hgt);
        // a free spot away from overlays AND art; if none, stay in the usual band (the stills check names the overlay to move)
        s._subY = cands.find(y => clear(rects)(y) && clear(art)(y)) ?? base;
      }
      for (const s of scenes) s._el.style.display = 'none';
    }
    const CO = scenes[0] && scenes[0]._coldOf ? scenes[0] : null, CX = CO && scenes.find(x => x.id === CO._coldOf);
    if (CO && CX) {
      const a = CX.start + CO._coldFrom, b = a + CO.dur;
      for (const e of events.slice()) {           // the climax's own sounds, on the cold open's clock (loops trimmed to the window)
        const len = e.loop ? (e.dur || 0) : (e.dur || 0.6);
        if (e.t >= b || e.t + len <= a || (!e.loop && e.t < a)) continue;
        const t0 = Math.max(e.t, a); events.push({ ...e, t: CO.start + (t0 - a), dur: e.loop ? Math.min(e.t + len, b) - t0 : e.dur });
      }
      events.push({ type: 'whoosh', t: Math.max(0, CO.end - 0.3), vol: 0.45 });
      CO._subY = CX._subY; CO._fx = h('div', 'coldfx', stage); CO._flash = h('div', 'cold-flash', CO._fx);
      if (CO._coldLabel) h('div', 'cold-label', CO._fx, esc(CO._coldLabel));
    }
    events.sort((a, b) => a.t - b.t);
    return true;
  })();

  // ---------- per-frame ----------
  // camera: a named move ("push"), or { move, amount, to, zoom, at, dur, back }: "amount" makes the move stronger (2 = twice as
  // far), "to" zooms in on an actor from "at" over "dur" seconds and keeps it framed while it moves, "back" zooms out again.
  // "arrive": "word:x" makes the move (or the zoom) land on that word. The camera never stops: a steady glide runs through the
  // whole scene and the main move is added on top. A plain ease has no speed at either end, so every cut landed on a frozen picture.
  const camOf = s => { const c = s.camera || D.camera || 'push'; return typeof c === 'object' && c ? c : { move: c }; };
  const camAmt = c => Math.max(0, Math.min(4, +(c.amount ?? D.camera_amount ?? (c.arrive != null ? 2 : 1)) || 0));
  const camMove = c => c.move || (c.to ? 'glide' : 'push');
  function camZoom(s) {             // the largest zoom this scene's camera reaches (keeps captions inside the frame)
    const c = camOf(s), a = camAmt(c), m = camMove(c);
    const base = { push: 1 + 0.035 * a, pull: 1 + 0.04 * a, pan: 1 + 0.05 * a, tilt: 1 + 0.05 * a, drift: 1 + 0.03 * a, crash: 1 + 0.04 * a, glide: 1.025, none: 1 }[m] || 1.05;
    return base * (c.to ? Math.max(1, +c.zoom || 1.3) : 1);
  }
  function camera(s, t) {
    const c = camOf(s), a = camAmt(c), q = clamp((t - s.start) / s.dur, 0, 1);
    let out = '';
    const len = Math.max(0.1, +c.dur || 1.2);
    if (c.arrive != null && s._camHit === undefined) { const keep = S; S = s; s._camHit = T(c.arrive); S = keep; }
    const hit = c.arrive != null && !c.to ? s._camHit : null;
    const g = 0.3 * q + 0.7 * E.io(hit != null ? clamp((t - (hit - len)) / len, 0, 1) : q);      // glide + the main move
    const line = hit != null ? g : q;                                                         // pan and tilt already run at a steady speed
    switch (camMove(c)) {
      case 'push': out = `scale(${1 + 0.035 * a * g})`; break;
      case 'pull': out = `scale(${1 + 0.04 * a - 0.035 * a * g})`; break;
      case 'glide': out = `scale(${1 + 0.025 * q})`; break;                                       // under a zoom "to" an actor
      case 'pan': out = `scale(${1 + 0.05 * a}) translateX(${(0.5 - line) * 30 * a}px)`; break;
      case 'tilt': out = `scale(${1 + 0.05 * a}) translateY(${(0.5 - line) * 40 * a}px)`; break;
      case 'drift': out = `scale(${1 + 0.03 * a}) translate(${Math.sin(t * 0.5) * 8 * a}px,${Math.cos(t * 0.4) * 6 * a}px)`; break;
      case 'crash': out = `scale(${1 + 0.12 * a * Math.exp(-6 * q) + 0.03 * a * (1 - q)})`; break;
    }
    if (!c.to) return out;
    if (s._camActor === undefined) s._camActor = s._shaker.querySelector(`.actor[data-id="${CSS.escape(String(c.to))}"]`) || null;
    const el = s._camActor; if (!el) return out;
    if (!s._camT) { const keep = S; S = s; s._camT = [c.arrive != null ? T(c.arrive) - len : T(c.at, 0), c.back != null ? T(c.back) : null]; S = keep; }   // cues are words of this scene
    const [at, back] = s._camT, dur = len;
    const p = E.io(clamp((t - at) / dur, 0, 1)) * (back != null ? 1 - E.io(clamp((t - back) / dur, 0, 1)) : 1);
    if (p <= 0) return out;
    const z = 1 + (Math.max(1, +c.zoom || 1.3) - 1) * p;
    // where the actor is now, in the scene's own pixels (read with the camera switched off for a moment)
    const prev = s._shaker.style.transform; s._shaker.style.transform = 'none';
    const sr = s._shaker.getBoundingClientRect(), ar = el.getBoundingClientRect(), k = sr.width / W || 1;
    s._shaker.style.transform = prev;
    const px = (ar.left + ar.width / 2 - sr.left) / k, py = (ar.top + ar.height / 2 - sr.top) / k;
    // bring it toward the centre, but never so far that the frame shows past the edge of the scene
    const lx = W / 2 * (1 - 1 / z), ly = H / 2 * (1 - 1 / z);
    const tx = clamp(W / 2 - px, -lx, lx), ty = clamp(H / 2 - py, -ly, ly);
    return `${out} scale(${z.toFixed(4)}) translate(${tx.toFixed(1)}px,${ty.toFixed(1)}px)`;
  }
  function frame(s, t) {
    s._shk.x = 0; s._shk.y = 0;
    // stop-motion: hold every pose for N frames (2 = "on twos"), like paper animated by hand.
    // Texture (grain, dust) keeps moving every frame, so it still feels alive.
    const sm = s.stop_motion != null ? s.stop_motion : D.stop_motion;
    const ts = sm ? s.start + Math.floor((t - s.start) * 30 / sm + 1e-6) * sm / 30 : t;
    for (const a of s._anims) apply(a, ts, s);
    for (const c of s._conts) applyC(c, ts, s);
    for (const p of s._pencils) applyPencil(p, ts);
    for (const f of s._ticks) f(ts);
    if (sm && s._boil.length) {               // boil: hand-placed pieces shift a hair every 0.2 s
      const st = Math.floor((t - s.start) * 5);
      s._boil.forEach((el, k) => { el.style.translate = `${((rnd(st * 31 + k * 7) - 0.5) * 3).toFixed(2)}px ${((rnd(st * 17 + k * 11) - 0.5) * 3).toFixed(2)}px`; el.style.rotate = `${((rnd(st * 13 + k * 5) - 0.5) * 0.6).toFixed(2)}deg`; });
    }
    s._shaker.style.transform = `translate(${s._shk.x}px,${s._shk.y}px) ${camera(s, ts)}`;
    if (s._mascot) {                    // jaw follows the voice (smoothed over 2 frames); idle breathing + sway
      const m = s._mascot, f = Math.round(ts * 30), env = D.mouth || [], a = Math.max(env[f] || 0, (env[f - 1] || 0) * 0.7);
      m.jaw.style.transform = m.gap ? `translateY(${(a * m.open * m.band).toFixed(1)}px)` : `scaleY(${(1 + a * m.open).toFixed(3)})`;
      m.inner.style.transform = `translateY(${(Math.sin(ts * 2.1 + m.ph) * 4 - a * 6).toFixed(1)}px) rotate(${(Math.sin(ts * 1.3 + m.ph) * 1.6).toFixed(2)}deg) scale(${(1 + a * 0.025).toFixed(3)})`;
    }
    const f = Math.floor(t * 24);                       // living grain: re-seed texture every frame
    s._grain.style.backgroundPosition = `${Math.floor(rnd(f) * 260)}px ${Math.floor(rnd(f + 7) * 260)}px`;
    if (s._specks.length) {
      for (const k of s._specks) {
        const y = ((k.b * H - (t - s.start) * (25 + k.c * 60)) % H + H) % H;
        const x = k.a * W + Math.sin(t * 0.7 + k.b * 9) * 25;
        k.el.style.transform = `translate(${x}px,${y}px)`;
        k.el.style.opacity = rnd(f * 3 + k.a * 999) < 0.55 ? 0 : 0.15 + 0.4 * k.c;
      }
      const sx = rnd(Math.floor(t * 6) + s.start * 10);
      s._scratch.style.left = (sx * W) + 'px'; s._scratch.style.opacity = sx < 0.35 ? 1 : 0;
      s._bg.style.filter = `brightness(${1 + 0.05 * (rnd(f + 3) - 0.5)})`;
    }
  }
  function transition(type, A_, B, p, t) {
    const e = E.io(p);
    switch (type) {
      case 'whip': { const b = Math.sin(p * Math.PI) * 22;
        A_.style.transform = `translateX(${-e * W}px)`; B.style.transform = `translateX(${(1 - e) * W}px)`;
        A_.style.filter = B.style.filter = `blur(${b}px)`; break; }
      case 'slide': case 'page':
        B.style.transform = `translateY(${(1 - E.out(p)) * H}px) rotate(${(1 - E.out(p)) * (type === 'page' ? 6 : 0)}deg)`;
        B.style.boxShadow = '0 -30px 60px rgba(0,0,0,.35)'; A_.style.filter = `brightness(${1 - 0.4 * p})`; break;
      case 'zoom':
        A_.style.transform = `scale(${1 + e * 0.6})`; A_.style.opacity = 1 - e; A_.style.filter = `blur(${e * 12}px)`;
        B.style.transform = `scale(${0.82 + 0.18 * e})`; B.style.opacity = e; break;
      case 'glitch': {
        const f = Math.floor(t * 30), j = (rnd(f) - 0.5) * 60;
        const showB = p > 0.55 || f % 2 === 0;
        const rgb = `drop-shadow(${8 + j / 6}px 0 0 rgba(255,0,60,.75)) drop-shadow(${-8 - j / 6}px 0 0 rgba(0,220,255,.75))`;
        B.style.opacity = showB ? 1 : 0; B.style.transform = `translateX(${(1 - p) * j}px)`; B.style.filter = p < 0.9 ? rgb : '';
        A_.style.transform = `translateX(${-j}px)`; A_.style.filter = rgb;
        if (p < 0.6 && f % 3 === 1) { const a = rnd(f + 1) * 70; B.style.clipPath = `inset(${a}% 0 ${Math.max(0, 85 - a - rnd(f + 2) * 25)}% 0)`; B.style.opacity = 1; }
        break; }
      case 'flash': A_.style.opacity = 0; B.style.filter = `brightness(${1 + (1 - E.out(p)) * 3})`; break;
      case 'scribble': {
        const sc_ = B._scrib, cover = 0.55, step = Math.floor(p * 20) / 20;     // drawn on twos
        if (!sc_) break;
        const sh = B.querySelector('.shaker');
        if (step < cover) {
          sh.style.visibility = 'hidden';
          sc_.pth.style.strokeDashoffset = sc_.len * (1 - E.io(step / cover));
          sc_.svg.style.clipPath = 'none';
        } else {
          A_.style.opacity = 0; sh.style.visibility = '';
          sc_.svg.style.clipPath = 'none';           // the marker retracts along its own stroke, revealing the scene
          sc_.pth.style.strokeDashoffset = -sc_.len * E.io((step - cover) / (1 - cover));
        }
        break; }
    }
  }
  // ---------- burned-in subtitles (one layer over all scenes) ----------
  const SUB = D.subtitles && D.subtitles.burn ? D.subtitles : null;
  // default: 1500 on 9:16, just above the player bar on 16:9; a y that doesn't fit this canvas (e.g. 1500 on 1080 high) is ignored
  const SUBY = SUB ? (SUB.y != null && SUB.y + (SUB.size || 60) * 2.5 <= H ? SUB.y : (WIDE ? H - 200 : 1500)) : 0;
  let subsEl = null, subCur = null;
  if (SUB && (D.subs || []).length) {
    subsEl = h('div', 'subs ' + (SUB.style || 'word') + (SUB.backing === true ? ' backed' : ''), stage);
    subsEl.style.top = (SUBY) + 'px';
    if (SUB.size) subsEl.style.fontSize = SUB.size + 'px';
  }
  const SUBSTYLE = SUB ? (SUB.style || 'word') : null;
  const sc0 = c => scenes.find(x => c.t0 + 0.06 >= x.start && c.t0 + 0.06 < x.end) || scenes[0];
  // key words: in the scene's headline, or long content words (shown bigger / in the accent colour by "pop")
  const STOPK = new Set('the and that this with from they them their there these those what when where which while about would could should because people really'.split(' '));
  const keysOf = c => {           // at most 1 key word per caption (2 with 6+ words): headline words first, then the longest 8+ letter word
    if (c._keys) return c._keys;
    const s = sc0(c), hl = [].concat(s.headline || []).join(' ').split(/\s+/).map(norm);
    const cand = c.words.map((w, i) => { const n = norm(w.w); return { i, sc: n.length < 3 || STOPK.has(n) ? 0 : hl.includes(n) ? 100 + n.length : n.length >= 8 ? n.length : 0 }; }).filter(x => x.sc > 0).sort((a, b) => b.sc - a.sc);
    return (c._keys = new Set(cand.slice(0, c.words.length >= 6 ? 2 : 1).map(x => x.i)));
  };
  function drawSubs(t) {
    if (!subsEl) return;
    const c = D.subs.find(x => t >= x.t0 && t < x.t1 + 0.12) || null;
    if (c !== subCur) {
      subCur = c;
      if (c) {
        let sc = scenes.find(x => c.t0 + 0.06 >= x.start && c.t0 + 0.06 < x.end) || scenes[0]; if (sc._coldOf) sc = scenes.find(x => x.id === sc._coldOf) || sc; subsEl.style.top = (sc._subY || SUBY) + 'px';
        if (!sc._subVars) {              // the caption box sits outside the scene, so the look's colours are copied onto it
          const cs = getComputedStyle(sc._el); let acc = cs.getPropertyValue('--accent').trim();
          const aL = lumCss(acc), tL = lumCss(cs.getPropertyValue('--tape').trim()) ?? 0.88;
          if (SUBSTYLE === 'tape' && aL != null && contrast(aL, tL) < 3) acc = tL > 0.4 ? '#B3261E' : '#FFD84A';
          sc._subVars = { acc, on: aL != null && aL > 0.3 ? '#16141A' : '#fff' };
        }
        if (sc._subVars.acc) subsEl.style.setProperty('--accent', sc._subVars.acc);
        subsEl.style.setProperty('--sub-on', sc._subVars.on);
      }
      subsEl.innerHTML = c ? '<span class="sl">' + c.words.map((w, i) => `<i${keysOf(c).has(i) ? ' data-k="1"' : ''}>` + esc(w.w) + '</i>').join(' ') + '</span>' : '';
    }
    if (!c) return;
    const ws = subsEl.querySelectorAll('i');
    c.words.forEach((w, i) => {
      const el = ws[i], on = t >= w.s, now = on && t < w.e + 0.05;
      el.className = (on ? (now ? 'on now' : 'on') : '') + (el.dataset.k ? ' key' : '');
      if (SUBSTYLE === 'karaoke') el.style.setProperty('--fill', (clamp((t - w.s) / Math.max(0.08, w.e - w.s), 0, 1) * 100).toFixed(1) + '%');
      if (SUBSTYLE === 'pop') { const q = clamp((t - w.s) / 0.16, 0, 1); el.style.transform = on ? `scale(${0.6 + 0.4 * E.back(q)})` : 'scale(.6)'; }
    });
    const p = clamp((t - c.t0) / 0.14, 0, 1);
    subsEl.firstChild.style.transform = `scale(${0.92 + 0.08 * E.back(p)})`; subsEl.firstChild.style.opacity = p;
  }

  // ---------- safe-zone check (platform UI covers these areas) ----------
  // world scenes: how much of the frame the subject fills (largest actor, or a whole group) and which setting it is in.
  // Read by the render's engagement check: one small thing floating in an empty field reads as a blank screen.
  // actors with nothing inside them: no picture, no clip, no drawing, no words
  const hollow = el => { const x = el.querySelector('.actor-in'); return !!x && !x.querySelector('svg,img,video,canvas,div,span,b,i') && !x.textContent.trim(); };
  window.__emptyActors = quietly(function () {
    return scenes.flatMap(s => !s._el ? [] : [...s._el.querySelectorAll('.actor')].filter(hollow).map(el => {
      const a = (s.actors || []).find((x, i) => (x.id || 'actor' + i) === el.dataset.id) || {};
      return { scene: s.id, id: el.dataset.id, clip: !!(a.k3d || a.three), prompt: !!a.image_prompt }; }));
  });
  window.__worldCheck = quietly(function () {
    const out = [];
    for (const s of scenes) {
      if (!s._world || !(s.actors || []).length || s._beatOf || s.bg_video || s._inkShots) continue;      // an ink shot or a clip behind the actors is the picture
      window.__seek(Math.max(s.start, s.start + (s.end - s.start) * 0.6));
      const groups = {}; let best = 0;
      s._el.querySelectorAll('.actor').forEach(el => {
        if (+getComputedStyle(el).opacity < 0.5 || el.dataset.guide) return;     // the channel guide is a stand-in, never the subject
        const r = el.getBoundingClientRect(), w = Math.max(0, Math.min(r.right, W) - Math.max(r.left, 0)), hh = Math.max(0, Math.min(r.bottom, H) - Math.max(r.top, 0));
        const a = w * hh / (W * H), g = el.dataset.group || el.dataset.id;
        groups[g] = (groups[g] || 0) + a; best = Math.max(best, a);
      });
      const grp = Math.max(0, ...Object.values(groups));
      out.push({ id: s.id, preset: s._world.preset, ground: s._ground ? s._ground.kinds.join('+') : null, vo: String(s.vo || '').slice(0, 300), fill: +best.toFixed(4), group: +grp.toFixed(4),
        actors: (s.actors || []).filter(a => !a.guide).map(a => [a.id, a.image, a.prompt, a.alt, a.stand ? 'stand' : ''].filter(Boolean).join(' ')) });
    }
    window.__seek(0);
    return out;
  });
  window.__safeCheck = quietly(function () {
    const Z = WIDE
      ? [{ n: 'player controls / progress bar', x0: 0, y0: H - 110, x1: W, y1: H }, { n: 'channel watermark corner', x0: W - 200, y0: H - 230, x1: W, y1: H - 110 }]
      : [{ n: 'top bar', x0: 0, y0: 0, x1: 1080, y1: 120 }, { n: 'caption / username area', x0: 0, y0: 1660, x1: 1080, y1: 1920 },
         { n: 'like / comment / share buttons', x0: 970, y0: 1040, x1: 1080, y1: 1660 }];
    const out = [];
    const hit = (r, z) => Math.max(0, Math.min(r.right, z.x1) - Math.max(r.left, z.x0)) * Math.max(0, Math.min(r.bottom, z.y1) - Math.max(r.top, z.y0));
    for (const s of scenes) {
      if (s.camera && typeof s.camera === 'object') for (const k of [0.4, 0.7]) {       // a zoom also scales the labels: look before the end too
        window.__seek(s.start + (s.end - s.start) * k);
        s._el.querySelectorAll('.ov').forEach(el => { const r = el.getBoundingClientRect(); if (!r.width || +getComputedStyle(el).opacity < 0.5 || !el.innerText.trim()) return;
          if (r.left < -2 || r.right > W + 2 || r.top < -2 || r.bottom > H + 2) { const what = el.innerText.replace(/\s+/g, ' ').trim().slice(0, 40); if (!out.some(o => o.scene === s.id && o.what === what)) out.push({ scene: s.id, zone: 'off canvas during the camera move (use a smaller zoom, or move the label in)', what }); } });
      }
      window.__seek(Math.max(s.start, s.end - 0.06));
      const tight = el => { if (!el.children.length && el.textContent.trim()) { const rg = document.createRange(); rg.selectNodeContents(el); const rr = rg.getBoundingClientRect(); if (rr.width) return rr; } return el.getBoundingClientRect(); };
      s._el.querySelectorAll('.hl,.ov,.term,.labfile,.stat .num,.notepad,.bars,.end .t,.end .follow,.end .next,.obj .clean > *').forEach(el => {
        const r = tight(el); if (!r.width || getComputedStyle(el).opacity === '0') return;
        const isArt = el.closest('.obj'); const area = r.width * r.height;
        if (!isArt && (r.left < -2 || r.right > W + 2 || r.top < -2 || r.bottom > H + 2)) out.push({ scene: s.id, zone: 'off canvas (cut off)', what: (el.innerText || el.className).replace(/\s+/g, ' ').trim().slice(0, 40) });
        for (const z of Z) { const a = hit(r, z); if (a > (isArt ? area * 0.2 : area * (z.x0 > 900 ? 0.08 : 0.03))) out.push({ scene: s.id, zone: z.n, what: (isArt ? 'illustration' : (el.innerText || el.className).replace(/\s+/g, ' ').trim().slice(0, 40)) }); }
      });
      // illustration vs page: mostly dark ink on a dark scene (or pale on paper) disappears
      // flagged only when both the filled area and the outlines blend into the page: dark outlines on pale fills read fine
      // on paper, and art drawn on its own light cards reads fine on a dark page
      const bgL = lumOf(getComputedStyle(s._bg).backgroundColor) ?? (s.theme === 'dark' ? 0.02 : 0.8);
      const near = L => (Math.max(L, bgL) + 0.05) / (Math.min(L, bgL) + 0.05) < 1.6;
      s._el.querySelectorAll('.obj .clean svg').forEach(svgEl => {
        let tot = 0, closeA = 0, n = 0, sn = 0, sc = 0;
        const hex = c => { const m = String(c).match(/[\d.]+/g); return m && !/url/.test(c) ? '#' + m.slice(0, 3).map(x => (+x | 0).toString(16).padStart(2, '0')).join('').toUpperCase() : String(c).replace(/^url\(["']?#(?:a\d+_)?([^"')]+).*$/, '$1'); };
        const nearFill = new Map(), nearStroke = new Map();        // colour → area / count, to say what to change
        [...svgEl.querySelectorAll('path,circle,ellipse,rect,polygon,polyline,line')].slice(0, 4000).forEach(el => {
          if (el.closest(NOPAINT)) return;
          const cs = getComputedStyle(el), L = paintLum(cs.fill), Ls = lumOf(cs.stroke);
          if (Ls != null && parseFloat(cs.strokeWidth) > 0) {
            sn++;
            if (near(Ls)) { sc++; const k = hex(cs.stroke) + (el.classList.contains('draw') ? ' (class "draw")' : ''); nearStroke.set(k, (nearStroke.get(k) || 0) + 1); }
          }
          if (L == null) return;
          const r = el.getBoundingClientRect(), a = r.width * r.height; if (!a) return;
          n++; tot += a; if (near(L)) { closeA += a; const k = hex(cs.fill); nearFill.set(k, (nearFill.get(k) || 0) + a); }
        });
        // text labels drawn straight on the page (not on a shape of the drawing) disappear even when the big fills read fine
        const lost = [...svgEl.querySelectorAll('text')].filter(el => {     // compared with what's under it: a shape of the drawing, or the page
          const L = lumOf(getComputedStyle(el).fill); if (L == null || !el.textContent.trim() || el.closest(NOPAINT)) return false;
          const u = underLum(el, svgEl, bgL), ref = u != null ? u : bgL;
          return (Math.max(L, ref) + 0.05) / (Math.min(L, ref) + 0.05) < 1.6;
        });
        if (lost.length) out.push({ scene: s.id, zone: `${lost.length} label(s) in the drawing blend into the page ("${lost.slice(0, 3).map(e => e.textContent.trim().slice(0, 16)).join('", "')}"): add "ink": "auto", or recolour them`, what: 'illustration' });
        if (n + sn < 4 || !tot) return;
        if (closeA / tot > 0.6 && (!sn || sc / sn > 0.6)) {
          const fills = [...nearFill].sort((a, b) => b[1] - a[1]).slice(0, 2).map(([c, a]) => `${c} fills (${Math.round(100 * a / tot)}% of the area)`);
          const strokes = [...nearStroke].sort((a, b) => b[1] - a[1]).slice(0, 2).map(([c, k]) => `${k} ${c} stroke${k > 1 ? 's' : ''}`);
          const fix = s.theme === 'dark' ? 'add "ink": "auto", use the paper theme, or lighter colours' : 'make the outline (or these strokes) darker, or the fills deeper';
          out.push({ scene: s.id, zone: `low contrast with the page (art may vanish): ${[...fills, ...strokes].join(', ')} are close to the page colour: ${fix}`, what: 'illustration' });
        }
      });
      {   // a label over someone's face
        const who = /\b(man|woman|person|boy|girl|child|fisherm[ae]n|sailor|farmer|soldier|doctor|scientist|explorer|grandmother|grandfather|mother|father)\b/i;
        s._el.querySelectorAll('.actor').forEach(el => {
          const a = (s.actors || []).find(q => String(q.id) === el.dataset.id);
          if (!a || a.guide || !who.test([a.prompt, a.image_prompt, a.alt, a.id].filter(Boolean).join(' ')) || +getComputedStyle(el).opacity < 0.4) return;
          const r = el.getBoundingClientRect(); if (r.height < r.width * 1.2) return;                  // standing figures: the head is the top of the picture
          const head = { x0: r.left + r.width * 0.25, x1: r.right - r.width * 0.25, y0: r.top, y1: r.top + r.height * 0.2 }, area = (head.x1 - head.x0) * (head.y1 - head.y0);
          s._el.querySelectorAll('.ov').forEach(o => { if (!o.innerText || !o.innerText.trim() || +getComputedStyle(o).opacity < 0.3) return;
            if (hit(o.getBoundingClientRect(), head) > area * 0.12) out.push({ scene: s.id, zone: `covers the face of "${a.id}": move the label (x/y)`, what: o.innerText.replace(/\s+/g, ' ').trim().slice(0, 40) }); });
        });
      }
      // text overlays on top of each other (two chips on one line, a label over a stamp…)
      const txt = [...s._el.querySelectorAll('.ov')].filter(el => !el.closest('.obj') && el.innerText && el.innerText.trim() && getComputedStyle(el).opacity !== '0').map(el => ({ el, r: el.getBoundingClientRect() })).filter(o => o.r.width);
      for (let i = 0; i < txt.length; i++) for (let j = i + 1; j < txt.length; j++) {
        const a = txt[i].r, b = txt[j].r, ov = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left) + 10) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) + 10);   // touching (< 10 px apart) counts
        if (ov > 0) out.push({ scene: s.id, zone: `overlaps or touches "${txt[j].el.innerText.replace(/\s+/g, ' ').trim().slice(0, 30)}" (move one: x/y)`, what: txt[i].el.innerText.replace(/\s+/g, ' ').trim().slice(0, 30) });
      }
      {   // a chip, tag or caption sitting on the drawing hides part of it (stamps, callouts and lenses are meant to)
        const vis = e => +getComputedStyle(e).opacity > 0.3;
        const arts = [...s._el.querySelectorAll('.obj')].filter(w => !w.closest('.ov') && vis(w))
          .map(w => w.querySelector('.clean > svg, .clean > img')).filter(Boolean).map(e => e.getBoundingClientRect()).filter(r => r.width > 60);   // a clip is a background
        s._el.querySelectorAll('.ov.chip, .ov.tag, .ov.cap, .cmp-lab').forEach(el => {
          if (!vis(el)) return;
          const r = el.getBoundingClientRect(), a = r.width * r.height; if (!a) return;
          for (const q of arts) {
            const ov = hit(r, { x0: q.left, y0: q.top, x1: q.right, y1: q.bottom });
            if (ov / a > 0.12) {
              const up = Math.ceil((r.bottom - q.top + 16) / 10) * 10, down = Math.ceil((q.bottom - r.top + 16) / 10) * 10;
              out.push({ scene: s.id, zone: `covers part of the drawing (fine if it labels it on purpose): move it up ${up} px (y − ${up}) or down ${down} px, or shrink the art (w)`, what: (el.innerText || el.className).replace(/\s+/g, ' ').trim().slice(0, 40) });
              break;
            }
          }
        });
      }
      if (subsEl && D.subs.some(c => c.t0 + 0.06 >= s.start && c.t0 + 0.06 < s.end)) {      // overlays fighting with subtitles (scenes without narration show none)
        const sy = s._subY || SUBY, band = { x0: 60, x1: W - 60, y0: sy - 4, y1: sy + (SUB.size || 60) * 2.4 };
        const boxes = [...s._el.querySelectorAll('.hl,.ov,.term,.labfile,.stat .num')].filter(e => getComputedStyle(e).opacity !== '0').map(e => ({ e, r: e.getBoundingClientRect() })).filter(o => o.r.width);
        const art = [...s._el.querySelectorAll('.obj')].filter(w => !w.closest('.ov') && getComputedStyle(w).opacity !== '0' && s.theme !== 'photo')
          .map(w => w.querySelector('.clean > svg, .clean > img, .clean > video')).filter(Boolean);
        [...s._el.querySelectorAll('.ov,.term,.labfile,.cmp-lab'), ...art].forEach(el => {
          const r = el.getBoundingClientRect(); if (!r.width || hit(r, band) <= 0) return;
          const isArt = !!el.closest('.obj') && !el.closest('.ov');
          if (isArt && Math.min(r.bottom, band.y1) - Math.max(r.top, band.y0) < 14) return;   // a shadow or outline edge is fine
          let tip = '';                                       // nearest free spot above the captions (clear of headline and other labels)
          for (let d = Math.ceil((r.bottom - band.y0 + 16) / 10) * 10; d <= 1100; d += 10) {
            const m = { left: r.left, right: r.right, top: r.top - d, bottom: r.bottom - d };
            if (m.top < (WIDE ? 40 : 130)) break;
            if (!boxes.some(o => o.e !== el && !el.contains(o.e) && !o.e.contains(el) && hit(m, { x0: o.r.left - 8, y0: o.r.top - 8, x1: o.r.right + 8, y1: o.r.bottom + 8 }) > 0)) { tip = `: move it up ${d} px (y − ${d})`; break; }
          }
          out.push({ scene: s.id, zone: 'subtitle band' + (isArt && !tip ? ': move it up (y) or make it smaller (w)' : tip),
            what: isArt ? 'art' + (el.closest('.obj').dataset.src ? ' ' + el.closest('.obj').dataset.src : '') : (el.innerText || el.className).replace(/\s+/g, ' ').trim().slice(0, 40) });
        });
      }
      // an actor drawn behind a bigger one that covers it (a tumour behind the heart it sits on) is invisible: checked in
      // the middle of the scene and at its end. One that arrives later and covers an earlier one (the next full-frame
      // clip on its word) is a replacement, not a mistake.
      if (s.actors && s.actors.length > 1) for (const when of [(s.start + s.end) / 2, Math.max(s.start, s.end - 0.06)]) {
        window.__seek(when);
        const els = [...s._el.querySelectorAll('.actor')].filter(e => e.offsetWidth && !hollow(e) && parseFloat(getComputedStyle(e).opacity) > 0.05);
        els.forEach((a, i) => { const ra = a.getBoundingClientRect(), za = +getComputedStyle(a).zIndex || 0;
          els.forEach((b, j) => { if (a === b || a.dataset.group || b.dataset.group || a.dataset.act || b.dataset.act) return; const rb = b.getBoundingClientRect(), zb = +getComputedStyle(b).zIndex || 0;
            const inter = Math.max(0, Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left)) * Math.max(0, Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top));
            if ((zb > za || (zb === za && j > i)) && !(+b.dataset.t0 > +a.dataset.t0 + 0.3) && inter >= ra.width * ra.height * 0.9 && !out.some(o => o.scene === s.id && o.what === a.dataset.id + ' behind ' + b.dataset.id))
              out.push({ scene: s.id, zone: `probably hidden: give "${a.dataset.id}" a higher "z" (e.g. "z": 1) to put it in front`, what: a.dataset.id + ' behind ' + b.dataset.id });
          }); });
      }
    }
    return out;
  });

  // caption state at time t (used by render.mjs to check every parallel tab draws captions like the main tab)
  window.__subsProbe = quietly(function (t) { window.__seek(t); return subsEl ? `${subsEl.style.top}|${subsEl.textContent.trim()}|${getComputedStyle(subsEl).display}` : 'none'; });
  window.__seek = function (t) {
    let idx = scenes.findIndex(x => t >= x.start && t < x.end);
    if (idx < 0) idx = t < 0 ? 0 : scenes.length - 1;
    const CO = scenes[0]._coldOf ? scenes[0] : null, inCold = !!CO && idx === 0, CX = inCold && scenes.find(x => x.id === CO._coldOf);
    const s = CX || scenes[idx], prev = CX ? null : scenes[idx - 1], tt = CX ? CX.start + CO._coldFrom + (t - CO.start) : t;
    const inTr = !!(prev && s._td > 0 && t < s.start + s._td);
    for (const x of scenes) {
      const vis = x === s || (inTr && x === prev);
      x._el.style.display = vis ? 'block' : 'none';
      if (vis) { const st = x._el.style; st.transform = st.filter = st.opacity = st.clipPath = st.boxShadow = ''; st.zIndex = x === s ? 2 : 1; }
      if (x._el._scrib) { x._el._scrib.svg.style.clipPath = 'inset(0 0 0 101%)'; const sh = x._el.querySelector('.shaker'); if (sh) sh.style.visibility = ''; }
    }
    frame(s, tt);
    if (inTr) { frame(prev, t); transition(s._tr, prev._el, s._el, (t - s.start) / s._td, t); }
    if (CO && CO._fx) {                  // white flash in, a punchier grade, a flash back to the start of the story
      const u = t - CO.start, after = t - CO.end;
      const fl = inCold ? Math.max(u < 0.2 ? 1 - u / 0.2 : 0, CO.end - t < 0.15 ? 1 - (CO.end - t) / 0.15 : 0) : after >= 0 && after < 0.35 ? 1 - after / 0.35 : 0;
      CO._flash.style.opacity = fl.toFixed(3); CO._fx.style.display = fl > 0.001 || inCold ? 'block' : 'none';
      CO._fx.classList.toggle('on', inCold);
      if (inCold) s._el.style.filter = 'saturate(1.2) contrast(1.08)';
    }
    drawSubs(t);
    const on = inTr ? [s, prev] : [s], want = [];          // clips on screen and the position each one must show
    for (const x of on) for (const v of x._videos || []) {
      const d = v.dur;
      if (!d || !isFinite(d)) continue;
      let ct = Math.max(0, ((x === s ? tt : t) - v.at) * v.rate) + v.from;
      ct = v.loop ? ct % d : Math.min(ct, d - 0.04);
      want.push([v, ct]);
    }
    if (QUIET) { clipsWanted = want; return s.id; }
    const live = new Set(on.flatMap(x => x._videos || []));
    for (const x of scenes) for (const v of x._videos || []) if (!live.has(v)) clipOff(v);
    return want.length ? Promise.all(want.map(([v, ct]) => clipSeek(v, ct, t))).then(() => s.id) : s.id;
  };
  // ---------- what a frame shows, as a fingerprint (pieces.mjs reuses finished pieces whose fingerprint is unchanged) ----------
  // Everything on screen is in the page's markup: styles are set inline per frame, there are no CSS animations and no
  // canvases. Hidden scenes are left out, ids are renumbered (adding a drawing early on shifts the ids of all later ones),
  // and a gradient or filter that lives in a hidden scene is pulled in where it is used.
  let clipsWanted = [];
  const ID_RE = /\bid="([^"]+)"|url\((?:&quot;|"|')?#([^)"'&]+)|href="#([^"]+)"/g;
  function lookAt(t, files) {
    QUIET++; try { window.__seek(t); } finally { QUIET--; }
    const kids = [...stage.children].filter(e => e.style.display !== 'none' && !(e === subsEl && !subCur));
    let html = kids.map(e => e.outerHTML).join('\n'); const have = new Set(), asked = [], num = new Map();
    for (const m of html.matchAll(ID_RE)) if (m[1]) have.add(m[1]); else asked.push(m[2] || m[3]);
    while (asked.length) { const id = asked.pop(); if (have.has(id)) continue; have.add(id);
      const e = document.getElementById(id), x = e ? e.outerHTML : ''; html += '\n' + id + '=' + x;
      for (const m of x.matchAll(ID_RE)) if (m[1]) have.add(m[1]); else asked.push(m[2] || m[3]); }
    html = html.replace(ID_RE, (m, a, b, c) => { const id = a || b || c; if (!num.has(id)) num.set(id, num.size); return m.slice(0, m.lastIndexOf(id)) + '~' + num.get(id); });
    // a fully transparent element shows nothing wherever it stands: its leftover position depends on which frame was drawn before
    html = html.replace(/style="((?:[^"]*; )?opacity: 0;[^"]*)"/g, (m, st) => 'style="' + st.replace(/(?:^|(?<=; ))(?:transform|filter): [^;]*;/g, '') + '"');
    for (const m of html.matchAll(/file:\/\/\/.*?(?=&quot;|["'<>\s]|\)(?:[;,"'\s]|$))/g)) files.add(m[0]);
    return html + clipsWanted.map(([v, ct]) => `|${v.el.dataset.src}@${ct.toFixed(4)}`).join('');
  }
  window.__look = async function (list, fps) {
    const te = new TextEncoder(), hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
    const root = document.documentElement.style.cssText + '|' + document.body.className + '|' + stage.className + '|' + stage.style.cssText;
    const out = [];
    for (const [f0, n] of list) {
      const files = new Set(); let h = root, unsure = !(globalThis.crypto && crypto.subtle) || !!document.querySelector('canvas');
      for (let f = f0; f < f0 + n && !unsure; f++) { const x = lookAt(f / fps, files); if (/(?:src="|url\((?:&quot;)?)https?:/.test(x)) unsure = true;
        h = hex(await crypto.subtle.digest('SHA-256', te.encode(h + x))); }
      out.push({ hash: h, files: [...files].sort(), unsure });
    }
    return out;
  };
})();
