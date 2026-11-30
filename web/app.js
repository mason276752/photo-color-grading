// The page: LightCraft's Edit view in the browser. The engine runs in a worker (engine.js,
// worker.js); this file holds the page's state, the tool strip, the panels, the Before / After
// controls, opening and exporting photos.

import { loadLanguage, lang, t, tf } from './i18n.js';
import { svg } from './icons.js';
import { Engine } from './engine.js';
import { Stage } from './view.js';
import { Tools } from './tools.js';
import { el } from './widgets.js';
import * as Edit from './panels/edit.js';
import * as Crop from './panels/crop.js';
import * as Remove from './panels/remove.js';
import * as Masking from './panels/masking.js';
import * as RedEye from './panels/redeye.js';
import * as History from './panels/history.js';

const $ = (id) => document.getElementById(id);
const BUILD = new URL(import.meta.url).searchParams.get('v') || '';

// The tool strip, as LightCraft's (`panels/strip.rs`): Edit, then the tools that take the panel's
// place while used, then Versions and History.
const PANELS = {
  edit: { icon: 'sliders', tip: 'Edit (E)', key: 'e', module: Edit, render: Edit.render },
  crop: { icon: 'crop', tip: 'Crop & Rotate (C)', key: 'c', module: Crop, render: Crop.render },
  remove: { icon: 'eraser', tip: 'Remove (H)', key: 'h', module: Remove, render: Remove.render },
  masking: { icon: 'mask', tip: 'Masking (M)', key: 'm', module: Masking, render: Masking.render },
  redeye: { icon: 'eye', tip: 'Red Eye', module: RedEye, render: RedEye.render },
  versions: { icon: 'versions', tip: 'Versions (Shift+V)', module: History, render: History.renderVersions },
  history: { icon: 'clock', tip: 'History & Activity (Y)', module: History, render: History.renderHistory },
};
const STRIP = [['edit'], ['crop', 'remove', 'masking', 'redeye'], ['versions', 'history']];

const UI_DEFAULTS = {
  panel: 'edit',
  tool: '',
  sections: { light: true, color: true },
  flyouts: [],
  curveChannel: 'parametric',
  mixerTab: 'mixer',
  mixerAdjust: 'hsl',
  mixerGroup: 'hue',
  mixerBand: 'red',
  gradingMode: '3way',
  pointColor: 0,
  pcVisualize: false,
  eye: 0,
  eyePet: false,
  removeMode: 'heal',
  removeSize: 0.02,
  removeFeather: 50,
  removeOpacity: 100,
  visualizeSpots: false,
  spotsThreshold: 50,
  toolOverlay: 'auto',
  brush: { size: 0.05, feather: 50, flow: 100, erase: false },
  maskOverlay: true,
  maskView: 'color',
  cropOverlay: 'thirds',
  beforeAfter: 'single',
  showOriginal: false,
};

function loadUi() {
  try {
    const saved = JSON.parse(localStorage.getItem('pcg:ui') || '{}');
    return { ...UI_DEFAULTS, ...saved, panel: 'edit', tool: '', showOriginal: false, brush: { ...UI_DEFAULTS.brush, ...(saved.brush || {}) } };
  } catch {
    return { ...UI_DEFAULTS };
  }
}

const app = {
  t,
  tf,
  ui: loadUi(),
  state: null,
  catalog: null,
  specs: new Map(),
  binders: [],
  keys: { space: false },
  dragging: null,
  histogramBins: null,

  // ---------------------------------------------------------------- commands
  run(id, params = {}, opts) {
    return this.engine.run(id, params, opts);
  },
  begin(label) {
    return this.engine.begin(label);
  },
  end() {
    return this.engine.end();
  },

  // ---------------------------------------------------------------- registry
  specFor(id) {
    if (this.specs.has(id)) return this.specs.get(id);
    const m = id.match(/^([a-zA-Z]+)\.(\d+)\.(\w+)$/);
    if (!m) return null;
    const tpl = this.specs.get(`${m[1]}.${m[3]}`);
    return tpl ? { ...tpl, id } : null;
  },

  // ---------------------------------------------------------------- panel
  bind(fn) {
    this.binders.push(fn);
  },
  sectionOpen(id) {
    return this.ui.sections[id] ?? false;
  },
  toggleSection(id) {
    this.setUi({ sections: { ...this.ui.sections, [id]: !this.sectionOpen(id) } });
  },
  flyoutOpen(id) {
    return this.ui.flyouts.includes(id);
  },
  toggleFlyout(id) {
    const f = this.ui.flyouts.includes(id) ? this.ui.flyouts.filter((x) => x !== id) : [...this.ui.flyouts, id];
    this.setUi({ flyouts: f, tool: this.ui.tool.startsWith('tat:') || this.ui.tool === 'pointColor' ? '' : this.ui.tool });
  },
  // Change page state: re-draw the panel and the overlay; `render: true` also renders the photo
  // again (the overlay drawn into it, the crop view).
  setUi(patch, { render = false } = {}) {
    const before = this.ui;
    this.ui = { ...this.ui, ...patch };
    saveUi();
    const relayout = ['panel', 'beforeAfter', 'showOriginal'].some((k) => k in patch && patch[k] !== before[k]);
    const overlay = ['maskOverlay', 'maskView', 'visualizeSpots', 'spotsThreshold', 'pcVisualize', 'mixerTab'].some((k) => k in patch);
    renderPanel(true);
    renderStrip();
    renderBars();
    if (relayout) this.stage.relayout();
    else if (render || overlay) this.engine.invalidate();
    this.stage.draw();
  },

  // The diagnostic overlay drawn into the photo (`view_overlay` in panels/detail.rs).
  overlayFor() {
    const ui = this.ui;
    const s = this.state;
    if (!s?.photo) return null;
    const adjusting = this.dragging && !String(this.dragging).startsWith('mask.');
    if (ui.panel === 'masking' && ui.maskOverlay && !adjusting) {
      const m = (s.settings.masks || []).find((x) => x.id === s.tools.activeMask);
      if (m?.components?.length) return { kind: 'mask', id: m.id, view: ui.maskView, color: [224, 32, 48], opacity: 43 };
    }
    if (ui.panel === 'remove' && ui.visualizeSpots) return { kind: 'spots', threshold: ui.spotsThreshold };
    if (ui.panel === 'edit' && ui.pcVisualize && this.flyoutOpen('mixer') && ui.mixerTab === 'point' && s.settings.treatment !== 'bw' && (s.settings.point_colors || []).length) {
      return { kind: 'pointColor', index: Math.min(ui.pointColor, s.settings.point_colors.length - 1) };
    }
    return null;
  },

  toast(msg, ms = 3200) {
    const n = $('toast');
    n.textContent = msg;
    n.classList.add('show');
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => n.classList.remove('show'), ms);
  },

  histogram(img) {
    const d = img.data;
    const bins = [0, 1, 2, 3].map(() => new Float32Array(256));
    const step = Math.max(1, Math.floor(d.length / 4 / 200000)) * 4;
    for (let i = 0; i < d.length; i += step) {
      bins[0][d[i]]++;
      bins[1][d[i + 1]]++;
      bins[2][d[i + 2]]++;
      bins[3][Math.round(0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2])]++;
    }
    this.histogramBins = bins;
    drawHistogram(bins);
    this.onHistogram?.();
  },
};

function saveUi() {
  try {
    const { panel, tool, showOriginal, ...keep } = app.ui;
    localStorage.setItem('pcg:ui', JSON.stringify(keep));
  } catch {
    // storage blocked: the page still works, it just forgets
  }
}

// ------------------------------------------------------------------ panels

let shownKey = null;
function renderPanel(force = false) {
  const body = $('panelBody');
  const s = app.state;
  if (!s?.photo) {
    body.replaceChildren(emptyPanel());
    shownKey = null;
    return;
  }
  const p = PANELS[app.ui.panel] || PANELS.edit;
  const key = `${app.ui.panel}|${p.module.structure(s, app.ui)}`;
  if (!force && key === shownKey) {
    for (const b of app.binders) b(s);
    return;
  }
  // the same panel keeps its scroll position; another one starts at its top
  const scroll = shownKey?.split('|')[0] === app.ui.panel ? body.scrollTop : 0;
  shownKey = key;
  app.binders = [];
  app.onHistogram = null;
  const root = el('div', `panel-${app.ui.panel}`);
  p.render(app, root);
  body.replaceChildren(root);
  body.scrollTop = scroll;
}

function emptyPanel() {
  const d = el('div', 'lc-empty-panel');
  d.append(el('p', 'lc-hint', t('Select a photo to edit')));
  return d;
}

function renderStrip() {
  const strip = $('strip');
  strip.replaceChildren();
  const has = !!app.state?.photo;
  STRIP.forEach((group, gi) => {
    if (gi) strip.append(el('span', 'strip-sep'));
    for (const id of group) {
      const p = PANELS[id];
      const b = el('button', 'strip-btn');
      b.type = 'button';
      b.title = t(p.tip);
      b.setAttribute('aria-label', t(p.tip));
      b.setAttribute('aria-pressed', String(app.ui.panel === id));
      b.dataset.panel = id;
      b.disabled = !has;
      b.innerHTML = svg(p.icon, 22);
      b.addEventListener('click', () => app.setUi({ panel: app.ui.panel === id && id !== 'edit' ? 'edit' : id, tool: '' }));
      strip.append(b);
    }
  });
}

// ------------------------------------------------------------------ bars

const LAYOUTS = [['single', 'Off'], ['sideBySide', 'Side by Side'], ['topBottom', 'Top / Bottom'], ['split', 'Split'], ['splitTopBottom', 'Split Top / Bottom']];

function renderBars() {
  const s = app.state;
  const has = !!s?.photo;
  $('fileName').textContent = has ? s.photo.name : '';
  $('undoBtn').disabled = !has || !s.tools?.canUndo;
  $('redoBtn').disabled = !has || !s.tools?.canRedo;
  $('exportBtn').disabled = !has;
  $('originalBtn').disabled = !has;
  $('originalBtn').setAttribute('aria-pressed', String(app.ui.showOriginal));
  const sel = $('layoutSel');
  sel.disabled = !has;
  sel.value = app.ui.beforeAfter;
  $('zoomBtn').disabled = !has;
  $('zoomBtn').textContent = app.stage?.zoom > 1.001 ? `${Math.round(app.stage.zoom * 100)}%` : t('Fit');
}

function buildBars() {
  $('openBtn').innerHTML = `${svg('folder', 18)}<span>${t('Open')}</span>`;
  $('undoBtn').innerHTML = svg('undo', 20);
  $('redoBtn').innerHTML = svg('redo', 20);
  $('exportBtn').innerHTML = `${svg('export', 18)}<span>${t('Export')}</span>`;
  $('originalBtn').innerHTML = `${svg('original', 18)}<span>${t('Show Original')}</span>`;
  for (const [id, label] of [['undoBtn', 'Undo'], ['redoBtn', 'Redo']]) {
    $(id).title = t(label);
    $(id).setAttribute('aria-label', t(label));
  }
  $('originalBtn').title = `${t('Show Original')} (\\)`;
  const sel = $('layoutSel');
  for (const [k, l] of LAYOUTS) sel.append(new Option(`${t('Before/After')}: ${t(l)}`, k));
  sel.title = `${t('Before/After')} (Y)`;
  sel.addEventListener('change', () => app.setUi({ beforeAfter: sel.value }));
  $('zoomBtn').addEventListener('click', () => {
    if (app.stage.zoom > 1.001) app.stage.setZoom(1);
    else app.stage.setZoom(app.stage.zoom * 2);
    renderBars();
  });

  $('openBtn').addEventListener('click', pickFile);
  $('emptyOpenBtn').addEventListener('click', pickFile);
  $('fileInput').addEventListener('change', (e) => openFile(e.target.files?.[0]));
  $('undoBtn').addEventListener('click', () => app.run('edit.undo'));
  $('redoBtn').addEventListener('click', () => app.run('edit.redo'));
  const orig = $('originalBtn');
  orig.addEventListener('pointerdown', (e) => {
    orig.setPointerCapture(e.pointerId);
    app.setUi({ showOriginal: true });
  });
  orig.addEventListener('pointerup', () => app.setUi({ showOriginal: false }));
  orig.addEventListener('pointercancel', () => app.setUi({ showOriginal: false }));
  orig.addEventListener('contextmenu', (e) => e.preventDefault());
  $('exportBtn').addEventListener('click', openExport);
}

function drawHistogram(bins) {
  const c = $('histogram');
  if (!c || c.offsetParent === null) return;
  const dpr = window.devicePixelRatio || 1;
  const W = Math.round(c.clientWidth * dpr), H = Math.round(c.clientHeight * dpr);
  if (!W || !H) return;
  c.width = W;
  c.height = H;
  let peak = 1;
  for (const b of bins.slice(0, 3)) for (let i = 2; i < 254; i++) peak = Math.max(peak, b[i]);
  const g = c.getContext('2d');
  g.clearRect(0, 0, W, H);
  const y = (v) => H - Math.min(1, Math.sqrt(v / peak)) * (H - 6 * dpr);
  const curve = (b, style, fill) => {
    g.beginPath();
    if (fill) {
      g.moveTo(0, H);
      for (let i = 0; i < 256; i++) g.lineTo((i / 255) * W, y(b[i]));
      g.lineTo(W, H);
      g.fillStyle = style;
      g.fill();
      return;
    }
    // a channel's line, left off where it is empty (no line along the bottom edge)
    let pen = false;
    for (let i = 0; i < 256; i++) {
      const on = b[i] > 0 || (i > 0 && b[i - 1] > 0) || (i < 255 && b[i + 1] > 0);
      if (on && pen) g.lineTo((i / 255) * W, y(b[i]));
      else if (on) g.moveTo((i / 255) * W, y(b[i]));
      pen = on;
    }
    g.strokeStyle = style;
    g.lineWidth = 1.5 * dpr;
    g.stroke();
  };
  curve(bins[3], 'rgba(160,160,160,.35)', true);
  curve(bins[0], '#e8483f', false);
  curve(bins[1], '#3fbf6a', false);
  curve(bins[2], '#3f7bef', false);
}

// ------------------------------------------------------------------ opening photos

function pickFile() {
  $('fileInput').value = '';
  $('fileInput').click();
}

function busy(text) {
  $('busy').hidden = !text;
  $('busyText').textContent = text || '';
}

let openFileRef = null;
const crashedOn = new WeakSet();
async function openFile(file, { browser = false } = {}) {
  if (!file || !app.catalog) return;
  openFileRef = file;
  busy(t('Opening the photo…'));
  try {
    const bytes = await file.arrayBuffer();
    const { state, decodedBy } = await app.engine.open(file.name, bytes, { browser });
    app.stage.resetZoom();
    applyState(state);
    $('empty').hidden = true;
    app.decodedBy = decodedBy;
    if (decodedBy === 'browser') app.toast(t('Decoded by the browser (8 bits per channel): LightCraft can’t read this format in the browser.'), 6000);
    // a photo opened before comes back from the stored library as it was left
    if ((state.history?.history || []).length || (state.history?.versions || []).length) app.toast(t('Restored your last edit of this photo.'));
    app.setUi({ panel: app.ui.panel, tool: '' });
    app.stage.relayout();
  } catch (e) {
    app.toast(`${t('Could not open this file')}: ${e.message || e}`, 6000);
    if (!app.state?.photo) $('empty').hidden = false;
  } finally {
    busy('');
  }
}

const editKey = (f) => `pcg:edit:${f.name}:${f.size}:${f.lastModified}`;
function loadEdit(file) {
  try {
    return JSON.parse(localStorage.getItem(editKey(file)) || 'null');
  } catch {
    return null;
  }
}
let saveTimer = 0;
function saveEdit() {
  if (!openFileRef || !app.state?.settings) return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      const key = editKey(openFileRef);
      const index = JSON.parse(localStorage.getItem('pcg:edits') || '[]').filter((k) => k !== key);
      index.push(key);
      while (index.length > 30) localStorage.removeItem(index.shift());
      localStorage.setItem(key, JSON.stringify(app.state.settings));
      localStorage.setItem('pcg:edits', JSON.stringify(index));
    } catch {
      // storage full or blocked: edits just aren't remembered
    }
  }, 800);
}

function applyState(state) {
  app.state = state;
  document.title = state?.photo ? `${state.photo.name} — Photo Grading` : 'Photo Grading';
  renderPanel();
  renderStrip();
  renderBars();
  app.stage.draw();
}

// ------------------------------------------------------------------ export

let exported = null;
function openExport() {
  if (!app.state?.photo) return;
  $('exActions').hidden = false;
  $('exDone').hidden = true;
  exported = null;
  $('exportDialog').showModal();
}

function wireExport() {
  const q = () => ($('exQualityOut').value = $('exQuality').value);
  $('exQuality').addEventListener('input', q);
  $('exFormat').addEventListener('change', () => ($('exQualityField').hidden = $('exFormat').value === 'png'));
  $('exportForm').addEventListener('submit', async (e) => {
    if (e.submitter?.value !== 'go') return;
    e.preventDefault();
    const options = { format: $('exFormat').value, quality: Number($('exQuality').value) };
    const size = Number($('exSize').value);
    if (size) options.resize = { mode: 'longEdge', value: size, dontEnlarge: true };
    $('exActions').hidden = true;
    busy(t('Exporting…'));
    try {
      const m = await app.engine.export(options);
      const stem = (app.state.photo.name || 'photo').replace(/\.[^.]+$/, '');
      const ext = (m.fileName.match(/\.[^.]+$/) || ['.jpg'])[0];
      const name = `${stem}-edit${ext}`;
      const blob = new Blob([m.bytes], { type: m.mime });
      exported = { blob, name, file: new File([blob], name, { type: m.mime }) };
      $('exShare').hidden = !navigator.canShare?.({ files: [exported.file] });
      $('exDone').hidden = false;
    } catch (err) {
      $('exActions').hidden = false;
      app.toast(`${t('Export failed')}: ${err.message || err}`, 6000);
    } finally {
      busy('');
    }
  });
  $('exDownload').addEventListener('click', () => {
    if (!exported) return;
    const url = URL.createObjectURL(exported.blob);
    const a = el('a');
    a.href = url;
    a.download = exported.name;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
    $('exportDialog').close();
  });
  $('exShare').addEventListener('click', async () => {
    try {
      await navigator.share({ files: [exported.file] });
      $('exportDialog').close();
    } catch (e) {
      if (e?.name !== 'AbortError') $('exDownload').click();
    }
  });
}

// ------------------------------------------------------------------ keyboard, drop, paste

function wireInput() {
  document.addEventListener('keydown', (e) => {
    const typing = e.target.closest?.('input:not([type=range]):not([type=checkbox]), select, textarea, dialog');
    const mod = e.metaKey || e.ctrlKey;
    if (mod && e.key.toLowerCase() === 'o') {
      e.preventDefault();
      pickFile();
      return;
    }
    if (typing || !app.state?.photo) return;
    const k = e.key.toLowerCase();
    if (mod && k === 'z') {
      e.preventDefault();
      app.run(e.shiftKey ? 'edit.redo' : 'edit.undo');
    } else if (mod && k === 'y') {
      e.preventDefault();
      app.run('edit.redo');
    } else if (e.key === '\\' && !e.repeat) app.setUi({ showOriginal: true });
    else if (e.key === ' ') app.keys.space = true;
    else if (e.key === 'Escape') {
      // Esc puts the picked tool down, then closes a tool panel
      if (app.ui.tool) app.setUi({ tool: '' });
      else if (app.ui.panel !== 'edit') app.setUi({ panel: 'edit' });
    }
    else if (!mod && k === 'y' && !e.shiftKey) app.setUi({ beforeAfter: app.ui.beforeAfter === 'single' ? 'sideBySide' : 'single' });
    else if (!mod && k === 'y' && e.shiftKey) app.setUi({ beforeAfter: app.ui.beforeAfter === 'split' ? 'single' : 'split' });
    else if (!mod && k === 'v' && e.shiftKey) app.setUi({ panel: 'versions', tool: '' });
    else if (!mod && k === 'w' && app.ui.panel === 'edit') app.setUi({ tool: app.ui.tool === 'wbPicker' ? '' : 'wbPicker' });
    else if (!mod && !e.shiftKey && !e.altKey) {
      const id = Object.keys(PANELS).find((p) => PANELS[p].key === k);
      if (id) app.setUi({ panel: app.ui.panel === id && id !== 'edit' ? 'edit' : id, tool: '' });
    }
  });
  document.addEventListener('keyup', (e) => {
    if (e.key === '\\') app.setUi({ showOriginal: false });
    if (e.key === ' ') app.keys.space = false;
  });
  let depth = 0;
  const stage = $('stage');
  document.addEventListener('dragenter', (e) => {
    if (e.dataTransfer?.types?.includes('Files')) {
      depth++;
      stage.classList.add('dragging');
    }
  });
  document.addEventListener('dragleave', () => {
    if (--depth <= 0) {
      depth = 0;
      stage.classList.remove('dragging');
    }
  });
  document.addEventListener('dragover', (e) => e.preventDefault());
  document.addEventListener('drop', (e) => {
    e.preventDefault();
    depth = 0;
    stage.classList.remove('dragging');
    openFile(e.dataTransfer?.files?.[0]);
  });
  document.addEventListener('paste', (e) => {
    const f = [...(e.clipboardData?.files ?? [])].find((x) => x.type.startsWith('image/'));
    if (f) openFile(f);
  });
}

// ------------------------------------------------------------------ start

async function start() {
  await loadLanguage(BUILD);
  document.documentElement.lang = lang;
  for (const n of document.querySelectorAll('[data-t]')) n.textContent = t(n.dataset.t);
  buildBars();
  wireExport();
  wireInput();
  app.tools = new Tools(app);
  app.stage = new Stage(app, $('stage'));
  app.engine = new Engine({
    build: BUILD,
    views: () => app.stage.views(),
    onState: (s) => applyState(s),
    onFrames: (frames) => {
      app.stage.onFrames(frames);
      renderBars();
    },
    onError: (msg) => app.toast(String(msg), 5000),
    onCrash: async (msg) => {
      console.error(msg);
      app.toast(t('The editor stopped unexpectedly and was restarted.'), 6000);
      await app.engine.start();
      // reopen the photo once (a decoder that took the editor down: with the browser's decoder);
      // a photo that takes it down again stays closed
      const again = openFileRef && !crashedOn.has(openFileRef);
      if (openFileRef) crashedOn.add(openFileRef);
      if (again) openFile(openFileRef, { browser: /during open/.test(String(msg)) });
      else {
        app.state = null;
        $('empty').hidden = false;
        applyState(null);
      }
    },
  });
  renderStrip();
  renderBars();
  renderPanel();
  busy(t('Loading the editor…'));
  try {
    app.catalog = await app.engine.start();
    for (const c of [...app.catalog.controls, ...app.catalog.indexed]) app.specs.set(c.id, c);
    // everything LightCraft imports (its own list), AVIF through the browser's decoder, and image/*
    // so phones offer their photo library
    $('fileInput').accept = ['image/*', 'image/heic', 'image/heif', 'image/avif', app.catalog.accept, '.avif', '.AVIF'].filter(Boolean).join(',');
    $('openBtn').disabled = false;
    $('emptyOpenBtn').disabled = false;
    credit();
  } catch (e) {
    app.toast(`${t('This browser cannot run WebAssembly modules in workers.')} ${e.message || ''}`, 10000);
  } finally {
    busy('');
  }
}

async function credit() {
  let rev = '';
  try {
    const b = await (await fetch(`build.json${BUILD ? `?v=${BUILD}` : ''}`)).json();
    rev = b.lightcraftRev ? ` (${b.lightcraftRev})` : '';
  } catch {
    // a local build without a stamp
  }
  const a = el('a', null, `LightCraft ${app.catalog.lightcraft}${rev}`);
  a.href = 'https://github.com/storytold/lightcraft';
  a.target = '_blank';
  a.rel = 'noopener';
  $('credit').replaceChildren(document.createTextNode(`${t('Edits made with')} `), a);
}

window.photoGrading = app; // for the browser tests and the console
start();
