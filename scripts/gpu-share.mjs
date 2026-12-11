// Who is using the NVIDIA GPU right now: renders and local SDXL slow each other down a lot when they run together
// (an image takes ~2 min instead of ~10 s, and a render drops to about a third of its speed). Each one leaves a small
// note in the temp folder while it runs; the other side reads them and warns. Notes from dead processes are ignored.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const DIR = path.join(os.tmpdir(), 'cliffhanger-gpu');
const alive = pid => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };

export function gpuClaim(kind, what = '') {
  try {
    fs.mkdirSync(DIR, { recursive: true });
    const f = path.join(DIR, `${kind}-${process.pid}.json`);
    fs.writeFileSync(f, JSON.stringify({ kind, pid: process.pid, what: String(what).slice(0, 80), started: new Date().toISOString() }));
    const release = () => { try { fs.rmSync(f, { force: true }); } catch { /* gone */ } };
    process.once('exit', release);
    return release;
  } catch { return () => {}; }
}

// other GPU users (not this process), optionally only of one kind
export function gpuOthers(kind) {
  let files = []; try { files = fs.readdirSync(DIR).filter(f => f.endsWith('.json')); } catch { return []; }
  const out = [];
  for (const f of files) {
    let n; try { n = JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8')); } catch { continue; }
    if (!n.pid || n.pid === process.pid) continue;
    if (!alive(n.pid)) { try { fs.rmSync(path.join(DIR, f), { force: true }); } catch { /* */ } continue; }
    if (!kind || n.kind === kind) out.push(n);
  }
  return out;
}
