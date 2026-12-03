// LightCraft runs here, off the page's main thread: decoding, editing commands and rendering never
// freeze scrolling or the sliders. Messages are handled one at a time, in order.
//
// In:  init | open {files: [{name, bytes}], browser?} | clearStorage | batch {seq, commands: [{id, params}], views: [request]} | export {options}
// Out: ready {catalog, storage} | opened {state, decodedBy, failed, added, opened: [{index, id}], storage} | cleared | batch {seq, results, state, frames} | exported {bytes, fileName, mime}
//      | error {where, message} | crashed {message}

// The module and its glue code are fetched with this script's version query, so a deploy never
// pairs new glue with a cached old module.
const version = self.location.search;
let editor = null;
let doing = ''; // what was running, for the crash report

function frameOf(view) {
  const f = editor.render(JSON.stringify(view));
  const pixels = f.takePixels();
  const out = { key: view.key, width: f.width, height: f.height, pixels, map: JSON.parse(f.map) };
  f.free();
  return out;
}

const TYPES = { avif: 'image/avif', heic: 'image/heic', heif: 'image/heif', jxl: 'image/jxl', webp: 'image/webp', gif: 'image/gif', bmp: 'image/bmp', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', tif: 'image/tiff', tiff: 'image/tiff' };

// The browser's image decoder → PNG bytes (8 bits per channel, sRGB): what LightCraft then opens.
async function browserDecode(name, bytes) {
  const type = TYPES[String(name).split('.').pop().toLowerCase()] || '';
  const bmp = await createImageBitmap(new Blob([bytes], { type }), { imageOrientation: 'from-image', premultiplyAlpha: 'none' });
  const c = new OffscreenCanvas(bmp.width, bmp.height);
  c.getContext('2d').drawImage(bmp, 0, 0);
  bmp.close();
  return new Uint8Array(await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer());
}

async function handle(m) {
  switch (m.type) {
    case 'open': {
      // one or several files: each joins the filmstrip, the first that opens is shown
      doing = 'open';
      const added = [];
      const opened = []; // which file became which photo
      const failed = [];
      const decodedBy = {};
      for (const [index, f] of m.files.entries()) {
        const bytes = new Uint8Array(f.bytes);
        let id = null;
        let refused = null;
        if (!m.browser) {
          try {
            id = editor.add(f.name, bytes);
            decodedBy[f.name] = 'lightcraft';
          } catch (e) {
            if (e instanceof WebAssembly.RuntimeError) throw e;
            refused = e;
          }
        }
        if (id == null) {
          // a format LightCraft can't decode in the browser (AVIF: its decoder is native-only), or a
          // file that took the decoder down: the browser's own decoder, handed over losslessly
          try {
            id = editor.add(f.name, await browserDecode(f.name, bytes));
            decodedBy[f.name] = 'browser';
          } catch {
            failed.push({ name: f.name, message: String(refused?.message ?? refused ?? 'this file couldn\'t be opened') });
            continue;
          }
        }
        added.push(id);
        opened.push({ index, id });
      }
      if (!added.length) throw new Error(failed.map((f) => `${f.name}: ${f.message}`).join('; '));
      editor.run('host.show', JSON.stringify({ id: added[0] }));
      saveChanges();
      self.postMessage({ type: 'opened', state: JSON.parse(editor.state()), decodedBy, failed, added, opened, storage: storage() });
      return;
    }
    case 'clearStorage': {
      await saving;
      if (db) {
        const tx = db.transaction('library', 'readwrite');
        tx.objectStore('library').clear();
        await new Promise((ok, fail) => ((tx.oncomplete = ok), (tx.onerror = () => fail(tx.error))));
        db = null;
      }
      self.postMessage({ type: 'cleared' });
      return;
    }
    case 'batch': {
      doing = `${(m.commands || []).map((c) => c.id).join(', ')} + render`;
      const results = m.commands?.length ? JSON.parse(editor.batch(JSON.stringify(m.commands))) : [];
      const state = JSON.parse(editor.state());
      if (m.commands?.length) saveChanges();
      const frames = [];
      const failed = [];
      for (const v of m.views || []) {
        try {
          frames.push(frameOf(v));
        } catch (e) {
          if (e instanceof WebAssembly.RuntimeError) throw e;
          failed.push(String(e?.message ?? e));
        }
      }
      self.postMessage({ type: 'batch', seq: m.seq, results, state, frames, failed, storage: storage() }, frames.map((f) => f.pixels.buffer));
      return;
    }
    case 'export': {
      const out = editor.export(JSON.stringify(m.options));
      const bytes = out.takeBytes();
      const msg = { type: 'exported', bytes, fileName: out.fileName, mime: out.mime };
      out.free();
      self.postMessage(msg, [bytes.buffer]);
      return;
    }
  }
}

// ---- the library in IndexedDB: LightCraft's journal files, losslessly compressed (grade-core storage.rs)
let db = null;
let saving = Promise.resolve();
let storageNote = '';

const idb = (req) => new Promise((ok, fail) => ((req.onsuccess = () => ok(req.result)), (req.onerror = () => fail(req.error))));

async function openStorage() {
  if (!self.indexedDB) throw new Error('no IndexedDB');
  // one tab at a time writes the library (two would overwrite each other)
  if (self.navigator?.locks) {
    const held = await new Promise((ok) => navigator.locks.request('photo-grading-library', { ifAvailable: true }, (lock) => {
      ok(!!lock);
      return lock ? new Promise(() => {}) : undefined;
    }));
    if (!held) throw new Error('open in another tab');
  }
  const open = indexedDB.open('photo-grading', 1);
  open.onupgradeneeded = () => open.result.createObjectStore('library');
  const d = await idb(open);
  const tx = d.transaction('library', 'readonly').objectStore('library');
  const [keys, values] = await Promise.all([idb(tx.getAllKeys()), idb(tx.getAll())]);
  return { d, files: keys.map((k, i) => [String(k), new Uint8Array(values[i])]) };
}

const storage = () => ({ ...JSON.parse(editor.storage()), note: storageNote });

function saveChanges() {
  if (!db) return;
  const bundle = editor.takeChanges();
  if (!bundle.length) return;
  const v = new DataView(bundle.buffer, bundle.byteOffset, bundle.byteLength);
  const ops = [];
  for (let at = 0; at < bundle.length; ) {
    const n = v.getUint16(at, true);
    const name = new TextDecoder().decode(bundle.subarray(at + 2, at + 2 + n));
    const removed = bundle[at + 2 + n] === 1;
    const len = v.getUint32(at + 3 + n, true);
    ops.push([name, removed ? null : bundle.slice(at + 7 + n, at + 7 + n + len)]);
    at += 7 + n + len;
  }
  saving = saving.then(async () => {
    const tx = db.transaction('library', 'readwrite');
    const st = tx.objectStore('library');
    for (const [name, bytes] of ops) bytes ? st.put(bytes, name) : st.delete(name);
    await new Promise((ok, fail) => ((tx.oncomplete = ok), (tx.onerror = () => fail(tx.error)), (tx.onabort = () => fail(tx.error))));
  }).catch((e) => self.postMessage({ type: 'error', where: 'storage', message: `The edits couldn't be saved in this browser: ${e?.message ?? e}` }));
}

const ready = import(`./pkg/grade_wasm.js${version}`).then(async (wasm) => {
  await wasm.default({ module_or_path: new URL(`./pkg/grade_wasm_bg.wasm${version}`, self.location.href) });
  editor = new wasm.Editor();
  try {
    const { d, files } = await openStorage();
    for (const [name, bytes] of files) editor.stage(name, bytes);
    editor.openLibrary();
    db = d;
  } catch (e) {
    // not stored this visit (another tab, no storage, or a stored library that doesn't read back: left alone)
    storageNote = String(e?.message ?? e);
    editor = new wasm.Editor();
  }
  self.postMessage({ type: 'ready', catalog: JSON.parse(wasm.catalog()), storage: storage() });
});

// one message at a time, in order (opening a photo may wait for the browser's decoder)
let queue = Promise.resolve();
self.onmessage = (e) => {
  queue = queue.then(() => run(e.data));
};

async function run(m) {
  try {
    await ready;
    await handle(m);
  } catch (err) {
    const message = String(err?.message ?? err);
    // a trap (a panic: the build aborts on panic) leaves the module unusable
    if (err instanceof WebAssembly.RuntimeError) {
      self.postMessage({ type: 'crashed', message: `${message} (during ${m.type}${doing ? `: ${doing}` : ''})` });
      self.close();
      return;
    }
    self.postMessage({ type: 'error', where: m.type, seq: m.seq, message });
  }
}

ready.catch((err) => self.postMessage({ type: 'error', where: 'init', message: String(err?.message ?? err) }));
