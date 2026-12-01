// Open every file in the given folders with the built WebAssembly module (dist/pkg), exactly as
// the page's worker does, render a preview and report what LightCraft made of each: size, time,
// or why it couldn't open. Without arguments it runs over the sample formats in
// crates/grade-core/tests/fixtures. Point it at your own photos, or at LightCraft's raw corpus
// (`cargo xtask corpus --download` in a LightCraft checkout), to check those in the browser build.
//
//   npm run test:formats -- ~/Pictures/raws
//
// The browser's own decoder (the page's fallback for AVIF) isn't available here: an AVIF is
// reported as needing it.

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const pkg = new URL('../../dist/pkg/', import.meta.url);
const dirs = process.argv.slice(2);
if (!dirs.length) dirs.push('crates/grade-core/tests/fixtures/formats', 'crates/grade-core/tests/fixtures');

const files = dirs.flatMap((d) => readdirSync(d).map((n) => join(d, n)).filter((p) => statSync(p).isFile() && !p.endsWith('.md')));
const wasmBytes = readFileSync(new URL('grade_wasm_bg.wasm', pkg));
let failed = 0;
for (const path of files.sort()) {
  const name = path.split('/').pop();
  // a fresh instance per file: a decoder that aborts takes only its own instance down
  const wasm = await import(`${new URL('grade_wasm.js', pkg)}?${encodeURIComponent(path)}`);
  wasm.initSync({ module: wasmBytes });
  const ed = new wasm.Editor();
  const t0 = performance.now();
  try {
    const s = JSON.parse(ed.open(name, readFileSync(path)));
    const t1 = performance.now();
    const f = ed.render(JSON.stringify({ w: 1024, h: 1024 }));
    const px = f.takePixels();
    let sum = 0;
    for (let i = 0; i < px.length; i += 4) sum += px[i] + px[i + 1] + px[i + 2];
    const mean = sum / (px.length / 4) / 3;
    const t2 = performance.now();
    const ok = f.width > 0 && mean > 2 && mean < 253;
    if (!ok) failed++;
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${name.padEnd(36)} ${String(s.photo.width).padStart(5)}×${String(s.photo.height).padEnd(5)} ${s.photo.raw ? 'raw ' : '    '}${s.photo.kelvin ? 'K' : ' '} open ${((t1 - t0) / 1000).toFixed(1)}s render ${((t2 - t1) / 1000).toFixed(1)}s mean ${mean.toFixed(0)}`);
    f.free();
  } catch (e) {
    const msg = String(e?.message ?? e).replace(/\s+/g, ' ');
    const browser = /avif/i.test(name) && /not included in this build/.test(msg);
    if (!browser) failed++;
    console.log(`${browser ? 'ok  ' : 'FAIL'} ${name.padEnd(36)} ${browser ? 'opened by the browser’s decoder in the page' : msg.slice(0, 160)}`);
  }
}
console.log(failed ? `\n${failed} of ${files.length} failed` : `\nall ${files.length} opened`);
process.exit(failed ? 1 : 0);
