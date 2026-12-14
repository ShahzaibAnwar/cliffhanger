// Fonts for the render page, kept on disk. The page used to link fonts.googleapis.com: a network blip either held the
// page past its load timeout or let it load with a thin system font and no warning. Now the font files are fetched
// once into sfx-cache/fonts/ and embedded in the page (data: URLs, since a page opened from disk may not load font
// files from disk), so later renders don't need the network for fonts. Only the latin and latin-ext sets are kept.
// The Google fonts used here are under the SIL Open Font License.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

// the families every render page loads (render.mjs, shorts.mjs); a reel's own fonts_url replaces it
export const DEFAULT_FONTS_URL = 'https://fonts.googleapis.com/css2?family=Anton&family=Caveat:wght@600;700&family=JetBrains+Mono:wght@500;600;700&family=Playfair+Display:ital,wght@0,900;1,700&family=Bangers&family=Cabin+Sketch:wght@700&family=Special+Elite&display=block';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';   // asks Google for woff2
const KEEP = /\/\*\s*(latin|latin-ext)\s*\*\//;

async function get(url, ms, as = 'text') {
  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(url, { headers: { 'User-Agent': UA }, signal: ctl.signal });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return as === 'text' ? await r.text() : Buffer.from(await r.arrayBuffer());
  } finally { clearTimeout(timer); }
}

// the families a fonts URL asks for: "Anton", "Playfair Display", …
export function fontFamilies(url) {
  return [...String(url).matchAll(/family=([^:&]+)/g)].map(m => decodeURIComponent(m[1]).replace(/\+/g, ' '));
}

// CSS with the fonts embedded, or null (then the page links the URL as before). allowNetwork false: cache only.
export async function localFontsCss(url, cacheDir, { allowNetwork = true } = {}) {
  if (!/^https:\/\/fonts\.googleapis\.com\//.test(url)) return null;
  const dir = path.join(cacheDir, 'fonts', crypto.createHash('sha1').update(url).digest('hex').slice(0, 12));
  const cssFile = path.join(dir, 'fonts.css');
  const embed = css => css.replace(/url\(([^)]+\.woff2)\)/g, (m, f) => `url(data:font/woff2;base64,${fs.readFileSync(path.join(dir, f)).toString('base64')})`);
  if (fs.existsSync(cssFile)) {
    const css = fs.readFileSync(cssFile, 'utf8');
    if ([...css.matchAll(/url\(([^)]+\.woff2)\)/g)].every(m => fs.existsSync(path.join(dir, m[1])))) return embed(css);
  }
  if (!allowNetwork) return null;
  try {
    const src = await get(url, 10000);
    // keep the latin and latin-ext @font-face blocks (the comment before each block names its set)
    const blocks = src.split(/(?=\/\*[^*]*\*\/\s*@font-face)/).filter(b => /@font-face/.test(b) && (!/\/\*/.test(b) || KEEP.test(b)));
    if (!blocks.length) return null;
    fs.mkdirSync(dir, { recursive: true });
    let css = blocks.join('\n'), n = 0;
    for (const m of [...new Set([...css.matchAll(/url\((https:\/\/fonts\.gstatic\.com\/[^)]+\.woff2)\)/g)].map(x => x[1]))]) {
      const f = `f${n++}.woff2`;
      fs.writeFileSync(path.join(dir, f), await get(m, 20000, 'buffer'));
      css = css.split(m).join(f);
    }
    if (/https:\/\//.test(css.replace(/\/\*[^]*?\*\//g, ''))) return null;   // something not downloaded: keep the link
    fs.writeFileSync(cssFile, css);
    return embed(css);
  } catch { return null; }
}
