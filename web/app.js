// The page: LightCraft's Edit view in the browser. The engine runs in a worker (engine.js,
// worker.js); this file holds the page's state, the tool strip, the panels, the Before / After
// controls, opening and exporting photos.

import { loadLanguage, lang, t, tf } from './i18n.js';
import { svg } from './icons.js';
import { Engine } from './engine.js';
import { Stage } from './view.js';
import { Tools } from './tools.js';
import { Film, renderCopyPaste, wireCopyPaste } from './film.js';
import { dropdown, el, openMenu } from './widgets.js';
import { MAC, keyText, matches, setTip, touchOnly, wireTooltips, withKeys } from './keys.js';
import * as Edit from './panels/edit.js';
import * as Crop from './panels/crop.js';
import * as Remove from './panels/remove.js';
import * as Masking from './panels/masking.js';
import * as RedEye from './panels/redeye.js';
import * as History from './panels/history.js';
import * as Presets from './panels/presets.js';
import * as Keywords from './panels/keywords.js';
import * as Info from './panels/info.js';
import { ProfileThumbs } from './panels/profiles.js';

const $ = (id) => document.getElementById(id);
const BUILD = new URL(import.meta.url).searchParams.get('v') || '';

// The tool strip, as LightCraft's (`panels/strip.rs`): Edit, then the tools that take the panel's
// place while used, then Versions and History.
const PANELS = {
  edit: { icon: 'sliders', tip: 'Edit', shortcut: 'edit', module: Edit, render: Edit.render },
  crop: { icon: 'crop', tip: 'Crop & Rotate', shortcut: 'crop', module: Crop, render: Crop.render },
  remove: { icon: 'eraser', tip: 'Remove', shortcut: 'remove', module: Remove, render: Remove.render },
  masking: { icon: 'mask', tip: 'Masking', shortcut: 'masking', module: Masking, render: Masking.render },
  redeye: { icon: 'eye', tip: 'Red Eye', module: RedEye, render: RedEye.render },
  versions: { icon: 'versions', tip: 'Versions', shortcut: 'versions', module: History, render: History.renderVersions },
  history: { icon: 'clock', tip: 'History', module: History, render: History.renderHistory },
  presets: { icon: 'presets', tip: 'Presets', shortcut: 'presets', module: Presets, render: Presets.render },
  keywords: { icon: 'tag', tip: 'Keywords', shortcut: 'keywords', module: Keywords, render: Keywords.render },
  info: { icon: 'info', tip: 'Info', shortcut: 'info', module: Info, render: Info.render },
};
// (as LightCraft's strip: Presets and Edit, the tools, Versions and History; Keywords and Info at its foot)
const STRIP = [['presets', 'edit'], ['crop', 'remove', 'masking', 'redeye'], ['versions', 'history'], ['keywords', 'info']];
// The panels that are tools, taking the panel's place while in use (`RightPanel::is_tool`).
const TOOLS = ['crop', 'remove', 'masking', 'redeye'];
// Expand's Transform Scale: the photo at half its frame, so the crop can take in as much again.
const EXPAND_SCALE = 50;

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
  brush: { size: 0.04, feather: 50, flow: 60, density: 100, erase: false, autoMask: false, pressure: true },
  maskOverlayOn: false,
  maskView: 'color',
  cropOverlay: 'thirds',
  cropTab: 'aspect',
  beforeAfter: 'single',
  showOriginal: false,
  fullscreen: false,
  filmstrip: true,
  // phones: the Edit category on show, and the panel's height (0: the default) as its grab handle left it
  editTab: 'light',
  sheetH: 0,
  // phones: the Edit panel folded away (its category again), the tool view open in it (Curve…),
  // each category's tab (Effects | Vignette | Grain…), and the profile group on show
  editFolded: false,
  editView: '',
  editSub: {},
  profileGroup: '',
  // the profile browser in the Edit panel's place (desktops), and its groups folded shut
  profileBrowser: false,
  profileGroupsClosed: [],
};

function loadUi() {
  try {
    const saved = JSON.parse(localStorage.getItem('pcg:ui') || '{}');
    // (the panel shut stays shut, as LightCraft keeps it; a tool doesn't come back)
    const panel = saved.panelShut ? 'none' : 'edit';
    return { ...UI_DEFAULTS, ...saved, panel, tool: '', profileBrowser: false, showOriginal: false, fullscreen: false, brush: { ...UI_DEFAULTS.brush, ...(saved.brush || {}) } };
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
    // (where the history stood when the crop opened: Cancel goes back there)
    if (patch.panel === 'crop' && before.panel !== 'crop') {
      const h = this.state?.history;
      this.cropEntry = h?.cursor ?? (h?.history?.length ?? 0) - 1;
    }
    this.ui = { ...this.ui, ...patch };
    saveUi();
    const relayout = ['panel', 'beforeAfter', 'showOriginal', 'filmstrip', 'fullscreen'].some((k) => k in patch && patch[k] !== before[k]);
    if ('filmstrip' in patch) this.film.render(this.state);
    const overlay = ['maskOverlayOn', 'maskView', 'visualizeSpots', 'spotsThreshold', 'pcVisualize', 'mixerTab'].some((k) => k in patch);
    renderPanel(true);
    renderStrip();
    renderBars();
    if (relayout) this.stage.relayout();
    else if (render || overlay) this.engine.invalidate();
    this.stage.draw();
    // the histogram is in the panel: drawn again when the panel comes back
    if ('panel' in patch && before.panel === 'none' && this.ui.panel !== 'none' && this.histogramBins) drawHistogram(this.histogramBins);
  },

  // The diagnostic overlay drawn into the photo (`view_overlay` in panels/detail.rs).
  overlayFor() {
    const ui = this.ui;
    const s = this.state;
    if (!s?.photo || ui.fullscreen) return null;
    // a slider at work: the effect shows, not the overlay (it returns afterwards)
    const adjusting = !!this.dragging;
    if (ui.panel === 'masking' && !adjusting) {
      // the mask under the pointer's pin, else the selected one when its overlay shows
      // (`overlay_mask` in panels/detail.rs)
      const masks = s.settings.masks || [];
      const hover = this.maskGesture ? null : masks.find((x) => x.id === this.maskHover);
      const active = masks.find((x) => x.id === s.tools.activeMask);
      const m = hover || (active && this.maskOverlayShown(active) ? active : null);
      if (m?.components?.length) return { kind: 'mask', id: m.id, view: ui.maskView, color: [230, 30, 40], opacity: 50 };
    }
    if (ui.panel === 'remove' && ui.visualizeSpots) return { kind: 'spots', threshold: ui.spotsThreshold };
    if (ui.panel === 'edit' && ui.pcVisualize && this.flyoutOpen('mixer') && ui.mixerTab === 'point' && s.settings.treatment !== 'bw' && (s.settings.point_colors || []).length) {
      return { kind: 'pointColor', index: Math.min(ui.pointColor, s.settings.point_colors.length - 1) };
    }
    return null;
  },

  // Full Screen Preview (F, `view.fullScreenPreview`): the photo alone on black, fitted, no tool;
  // Show Original and Before / After still work. The browser's own full screen where it has one
  // (not on iPhone: the page fills the window there).
  setFullscreen(on) {
    on = !!on;
    if (on === !!this.ui.fullscreen || (on && !this.state?.photo)) return;
    this.stage.resetZoom();
    document.body.classList.toggle('fullview', on);
    $('fullBar').hidden = !on;
    this.setUi({ fullscreen: on, tool: on ? '' : this.ui.tool, showOriginal: false });
    const de = document.documentElement;
    try {
      if (on && de.requestFullscreen && !document.fullscreenElement) de.requestFullscreen({ navigationUI: 'hide' }).catch(() => {});
      else if (!on && document.fullscreenElement) document.exitFullscreen().catch(() => {});
    } catch {
      // (no full screen here: the page fills the window)
    }
    if (on) this.wakeFullBar();
  },

  // The full-screen controls show while the pointer moves, and fade when it rests.
  wakeFullBar() {
    const bar = $('fullBar');
    bar.classList.remove('idle');
    clearTimeout(this.fullBarTimer);
    this.fullBarTimer = setTimeout(() => {
      if (!bar.matches(':hover') && !document.querySelector('.lc-menu')) bar.classList.add('idle');
    }, 2600);
  },

  // Auto (Shift+A): LightCraft's automatic settings for the photo.
  autoSettings() {
    this.run('develop.auto');
    this.toast(t('Auto settings applied'));
  },

  // A new linear or radial gradient mask (L, R), as its Masking tile makes one.
  newMask(kind) {
    if (this.ui.panel !== 'masking') this.showPanel('masking');
    Masking.createMask(this, kind);
  },

  // The right panel. The active panel's button (or its key) shuts the panel at once, however many
  // panels were opened before it, and the photo takes its room; any other button opens its panel.
  // (LightCraft's toggles put back what each one replaced, so after switching around it took a
  // press per panel to shut it: here one press does.) F8 brings the shut panel back. A tool (Crop,
  // Remove, Masking, Red Eye) closed by Done, Return or Esc goes back to the panel it was opened
  // from, shut included (`leave_tool`).
  togglePanel(id) {
    if (this.ui.panel === id) this.shutPanel();
    else this.showPanel(id);
  },
  showPanel(id, patch = {}) {
    if (TOOLS.includes(id) && !TOOLS.includes(this.ui.panel)) this.toolReturn = this.ui.panel;
    this.setUi({ tool: '', ...patch, panel: id });
  },
  leaveTool() {
    const to = this.toolReturn ?? 'edit';
    this.toolReturn = null;
    this.setUi({ panel: to, tool: '' });
  },
  // The look the mouse rests on in the profile browser or the Presets panel (`{profile}` or
  // `{preset}`): the photo shows with it, nothing committed, `label` over the photo (LightCraft's
  // hover preview); `null`: the photo as it is.
  hoveredLook: null,
  hoverLook(look, label = '') {
    if (JSON.stringify(look) === JSON.stringify(this.hoveredLook)) return;
    this.hoveredLook = look;
    const badge = $('hoverBadge');
    badge.textContent = look ? label.replace(/:(?=\S)/, ': ') : '';
    badge.hidden = !look;
    this.engine.invalidate();
  },
  // Expand (the crop tool's): the photo shown smaller in its frame, with LightCraft's Transform
  // Scale, so the crop can reach past it; the room around it is transparent (upstream.rs
  // `clear_outside`). Switched on, the crop keeps the same part of the photo; off, it comes back
  // inside the photo. One undo step.
  expanded() {
    return (this.state?.settings?.geometry?.scale ?? 100) < 100 - 1e-6;
  },
  setExpand(on) {
    const d = this.state?.settings;
    if (!d || on === this.expanded()) return;
    const from = d.geometry?.scale ?? 100;
    const k = (on ? EXPAND_SCALE : 100) / from;
    const r = d.crop?.geometry?.rect || { x0: 0, y0: 0, x1: 1, y1: 1 };
    const map = (v) => {
      const m = 0.5 + (v - 0.5) * k;
      return on ? m : Math.min(1, Math.max(0, m));
    };
    this.begin('Expand');
    this.run('develop.set', { control: 'geometry.scale', value: on ? EXPAND_SCALE : 100 });
    this.run('crop.set', { rect: [r.x0, r.y0, r.x1, r.y1].map(map) });
    this.end();
  },
  // Close photos (`ids`, else the one shown): they leave the filmstrip and memory; their edits stay
  // in the library, so opening the file again brings the photo back as it was left. With none
  // left, the start screen.
  closePhotos(ids) {
    const list = ids?.length ? ids : this.state?.photo ? [this.state.photo.id] : [];
    if (!list.length) return;
    visitFiles = visitFiles.filter((v) => !list.includes(v.id));
    this.run('host.close', { ids: list }).then(() => {
      this.stage.resetZoom();
      this.stage.relayout();
      if (!this.state?.photo) $('empty').hidden = false;
    });
  },
  // Cancel (phones' crop): the steps made since the crop opened are undone, and it closes.
  cancelCrop() {
    const cursor = this.state?.history?.cursor ?? (this.state?.history?.history?.length ?? 0) - 1;
    for (let i = cursor; i > (this.cropEntry ?? cursor); i--) this.run('edit.undo');
    this.leaveTool();
  },
  // Shut the panel, remembering it for F8. A tool in use ends, as closing its panel does.
  shutPanel() {
    if (this.ui.panel === 'none') return;
    this.panelHidden = this.ui.panel;
    this.setUi({ panel: 'none', tool: this.ui.tool === 'wbPicker' ? 'wbPicker' : '' });
  },
  // F8 (`view.rightPanel`): shut the panel, and bring the same one back next time (Edit when
  // none was shut). A tool in use ends, as closing its panel does.
  toggleRightPanel() {
    if (this.ui.panel !== 'none') this.shutPanel();
    else {
      this.setUi({ panel: this.panelHidden || 'edit', tool: '' });
      this.panelHidden = null;
    }
  },
  // Shift+Tab (`view.allPanels`): shut the panel and the filmstrip, remembering which were shown;
  // again, bring back exactly those (the usual ones when nothing was).
  toggleAllPanels() {
    if (this.ui.panel !== 'none' || this.ui.filmstrip) {
      this.allHidden = { panel: this.ui.panel, filmstrip: this.ui.filmstrip };
      if (this.ui.panel !== 'none') this.panelHidden = this.ui.panel;
      this.setUi({ panel: 'none', filmstrip: false, tool: '' });
    } else {
      const was = this.allHidden || { panel: 'edit', filmstrip: true };
      this.allHidden = null;
      this.panelHidden = null;
      this.setUi({ panel: was.panel, filmstrip: was.filmstrip, tool: '' });
    }
  },

  // The keys of shortcut `id` (SHORTCUTS), and `label` (translated) with them, for a tooltip.
  keysOf(id) {
    return SHORTCUTS[id]?.[0];
  },
  tip(label, id) {
    return withKeys(t(label), this.keysOf(id));
  },

  // Show Original as a switch (a tap on a touch screen, or the button from the keyboard): on until
  // the next tap, or until the photo is edited meanwhile (then the edit shows again).
  toggleOriginal() {
    const on = !this.ui.showOriginal;
    this.originalOf = on ? editKey(this.state) : null;
    this.setUi({ showOriginal: on });
  },

  // Whether mask `m`'s overlay shows: always while Show Overlay (O) is on, else while the mask
  // changes nothing yet (`overlay_shown` in panels/detail.rs).
  maskOverlayShown(m) {
    return this.ui.maskOverlayOn || !(this.state?.tools?.maskSettings || []).includes(m.id);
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
    localStorage.setItem('pcg:ui', JSON.stringify({ ...keep, panelShut: panel === 'none' }));
  } catch {
    // storage blocked: the page still works, it just forgets
  }
}

// ------------------------------------------------------------------ panels

let shownKey = null;
function renderPanel(force = false) {
  if (force && app.hoveredLook) app.hoverLook(null);
  const body = $('panelBody');
  const foot = $('panelFoot');
  const s = app.state;
  const shut = app.ui.panel === 'none';
  document.body.classList.toggle('panel-shut', shut);
  document.body.classList.toggle('compact', app.compact);
  document.body.classList.toggle('sheet-folded', !!(app.compact && app.ui.panel === 'edit' && app.ui.editFolded && s?.photo));
  // (phones) the crop takes the tools' place until Cancel or Done
  document.body.classList.toggle('crop-mode', !!(app.compact && app.ui.panel === 'crop' && s?.photo));
  // the ratio the crop holds, over the photo while cropping
  const badge = $('cropBadge');
  badge.hidden = !(s?.photo && app.ui.panel === 'crop' && !app.ui.fullscreen);
  if (!badge.hidden) badge.textContent = Crop.aspectLabel(app);
  applySheet();
  if (shut && s?.photo) {
    body.replaceChildren();
    foot.replaceChildren();
    shownKey = null;
    app.binders = [];
    app.onHistogram = null;
    return;
  }
  if (!s?.photo) {
    body.replaceChildren(emptyPanel());
    foot.replaceChildren();
    shownKey = null;
    return;
  }
  const p = PANELS[app.ui.panel] || PANELS.edit;
  const key = `${app.ui.panel}|${app.compact}|${p.module.structure(s, app.ui)}`;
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
  foot.replaceChildren();
  p.render(app, root, { foot });
  body.replaceChildren(root);
  // (another Edit category starts at its top too)
  body.scrollTop = app.compact && app.ui.panel === 'edit' && shownTab !== app.ui.editTab ? 0 : scroll;
  shownTab = app.ui.editTab;
}
let shownTab = null;

// Phones: the panel's height, as its grab handle left it (else the stylesheet's).
function applySheet() {
  const h = app.ui.sheetH;
  if (h > 0) document.body.style.setProperty('--sheet-h', `${Math.min(h, Math.round(innerHeight * 0.7))}px`);
  else document.body.style.removeProperty('--sheet-h');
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
    // (Keywords and Info at the strip's foot on a desktop, as LightCraft has them)
    if (gi === STRIP.length - 1) strip.append(el('span', 'strip-foot'));
    else if (gi) strip.append(el('span', 'strip-sep'));
    for (const id of group) {
      const p = PANELS[id];
      const b = el('button', 'strip-btn');
      b.type = 'button';
      setTip(b, t(p.tip), app.keysOf(p.shortcut), { name: true });
      b.setAttribute('aria-pressed', String(app.ui.panel === id));
      b.dataset.panel = id;
      b.disabled = !has;
      b.innerHTML = svg(p.icon, 22);
      b.addEventListener('click', () => app.togglePanel(id));
      strip.append(b);
    }
  });
}

// ------------------------------------------------------------------ bars

const LAYOUTS = [['single', 'Off'], ['sideBySide', 'Side by Side', 'sideBySide'], ['topBottom', 'Top / Bottom', 'topBottom'], ['split', 'Split', 'split'], ['splitTopBottom', 'Split Top / Bottom', 'splitTopBottom']];

function renderBars() {
  const s = app.state;
  const has = !!s?.photo;
  $('fileName').textContent = has ? s.photo.name : '';
  $('closeBtn').hidden = !has;
  $('undoBtn').disabled = !has || !s.tools?.canUndo;
  $('redoBtn').disabled = !has || !s.tools?.canRedo;
  $('exportBtn').disabled = !has;
  $('originalBtn').disabled = !has;
  $('originalBtn').setAttribute('aria-pressed', String(app.ui.showOriginal));
  $('moreBtn').disabled = !has;
  // (phones) the controls floating over the photo
  $('photoFloat').hidden = !has;
  $('floatOriginalBtn').setAttribute('aria-pressed', String(app.ui.showOriginal));
  $('floatLayoutBtn').setAttribute('aria-pressed', String(app.ui.beforeAfter !== 'single'));
  $('floatFilmBtn').hidden = (s?.film || []).length < 2;
  $('floatFilmBtn').setAttribute('aria-pressed', String(!!app.ui.filmstrip));
  for (const id of ['layoutDrop', 'fullLayoutDrop']) {
    const layout = $(id).querySelector('.lc-dropdown');
    layout.setValue(app.ui.beforeAfter);
    layout.querySelector('button').disabled = !has;
  }
  $('fullBtn').disabled = !has;
  $('fullOriginalBtn').setAttribute('aria-pressed', String(app.ui.showOriginal));
  $('zoomBtn').disabled = !has;
  renderCopyPaste(app);
  const clip = !!s?.tools?.clipboard;
  setTip($('copyBtn'), t(clip ? 'Paste Edit Settings' : 'Copy Edit Settings'), app.keysOf(clip ? 'paste' : 'copy'));
  $('zoomBtn').textContent = app.stage?.zoom > 1.001 ? `${Math.round(app.stage.zoom * 100)}%` : t('Fit');
}

function buildBars() {
  $('openBtn').innerHTML = `${svg('folder', 18)}<span>${t('Open')}</span>`;
  $('undoBtn').innerHTML = svg('undo', 20);
  $('redoBtn').innerHTML = svg('redo', 20);
  $('exportBtn').innerHTML = `${svg('export', 18)}<span>${t('Export')}</span>`;
  if (touchFirst() || appleMobile()) $('exportBtn').title = t('Long press for export options');
  $('originalBtn').innerHTML = `${svg('original', 18)}<span>${t('Show Original')}</span>`;
  $('copyGearBtn').innerHTML = svg('gear', 16);
  setTip($('copyGearBtn'), t('Choose Edit Settings to Copy…'), app.keysOf('copyChoose'), { name: true });
  $('filmBtn').innerHTML = svg('filmstrip', 18);
  setTip($('filmBtn'), t('Filmstrip'), app.keysOf('filmstrip'), { name: true });
  $('filmBtn').addEventListener('click', () => app.setUi({ filmstrip: !app.ui.filmstrip }));
  // (phones) the panel's grab handle, as a bottom sheet's: dragged, it makes the panel taller or
  // lower (and the photo the other way); dragged nearly to the bottom, or tapped, it shuts the
  // panel. A tool's button brings the panel back.
  const grip = $('panelGrip');
  grip.setAttribute('aria-label', t('Close Panel'));
  let pull = null;
  const sheetMax = () => Math.round(innerHeight * 0.7);
  grip.addEventListener('pointerdown', (e) => {
    pull = { id: e.pointerId, y: e.clientY, h: $('panelBody').getBoundingClientRect().height, moved: false };
    grip.setPointerCapture(e.pointerId);
  });
  grip.addEventListener('pointermove', (e) => {
    if (!pull || e.pointerId !== pull.id) return;
    const dy = e.clientY - pull.y;
    if (!pull.moved && Math.abs(dy) < 6) return;
    pull.moved = true;
    document.body.style.setProperty('--sheet-h', `${Math.max(0, Math.min(sheetMax(), pull.h - dy))}px`);
  });
  grip.addEventListener('pointerup', (e) => {
    const p = pull;
    pull = null;
    if (!p || e.pointerId !== p.id) return;
    const h = p.h - (e.clientY - p.y);
    if (!p.moved) app.shutPanel();
    else if (h < 90) {
      applySheet();
      app.shutPanel();
    } else app.setUi({ sheetH: Math.round(Math.min(sheetMax(), Math.max(120, h))) });
  });
  grip.addEventListener('pointercancel', () => {
    pull = null;
    applySheet();
  });
  // (the keyboard's Enter or Space on it)
  grip.addEventListener('click', (e) => {
    if (e.detail === 0) app.shutPanel();
  });
  // (phones) what the desktop's bar under the photo holds floats over the photo's corners, as the
  // phone editors have it: Show Original and Before/After at the left, the filmstrip (with several
  // photos) and Full Screen Preview at the right; the bars keep no room for them. The rest, Copy /
  // Paste Edit Settings and Close, is in the top bar's More menu.
  $('floatOriginalBtn').innerHTML = svg('original', 20);
  setTip($('floatOriginalBtn'), t('Show Original'), app.keysOf('showOriginal'), { name: true });
  $('floatLayoutBtn').innerHTML = svg('compare', 20);
  setTip($('floatLayoutBtn'), t('Before/After'), null, { name: true });
  $('floatLayoutBtn').addEventListener('click', () => {
    const items = [{ group: t('Before/After'), items: LAYOUTS.map(([k, l]) => [k, t(l)]) }];
    openMenu($('floatLayoutBtn'), items, app.ui.beforeAfter, (v) => app.setUi({ beforeAfter: v }));
  });
  $('floatFilmBtn').innerHTML = svg('filmstrip', 20);
  setTip($('floatFilmBtn'), t('Filmstrip'), app.keysOf('filmstrip'), { name: true });
  $('floatFilmBtn').addEventListener('click', () => app.setUi({ filmstrip: !app.ui.filmstrip }));
  $('floatFullBtn').innerHTML = svg('fullscreen', 20);
  setTip($('floatFullBtn'), t('Full Screen Preview'), app.keysOf('fullscreen'), { name: true });
  $('floatFullBtn').addEventListener('click', () => app.setFullscreen(true));
  $('moreBtn').innerHTML = svg('more', 20);
  setTip($('moreBtn'), t('More'), null, { name: true });
  $('moreBtn').addEventListener('click', () => {
    const s = app.state;
    const items = [
      ['copy', t('Copy Edit Settings')],
      ['paste', t('Paste Edit Settings'), !s?.tools?.clipboard],
      ['copyChoose', t('Copy Settings…')],
      { divider: true },
      ['close', t('Close')],
    ];
    openMenu($('moreBtn'), items, [], (v) => {
      if (v === 'copy') app.copyAll();
      else if (v === 'paste') app.pasteSettings();
      else if (v === 'copyChoose') app.copySettings();
      else if (v === 'close') app.closePhotos(null);
    });
  });
  setTip($('openBtn'), t('Open'), app.keysOf('open'));
  // closing the photo (the selection, when several are selected)
  $('closeBtn').innerHTML = svg('close', 14);
  setTip($('closeBtn'), t('Close'), null, { name: true });
  $('closeBtn').addEventListener('click', () => {
    const sel = app.state?.tools?.selected || [];
    app.closePhotos(sel.length > 1 ? sel : null);
  });
  setTip($('undoBtn'), t('Undo'), app.keysOf('undo'), { name: true });
  setTip($('redoBtn'), t('Redo'), app.keysOf('redo'), { name: true });
  setTip($('originalBtn'), t('Show Original'), app.keysOf('showOriginal'));
  setTip($('zoomBtn'), t('Toggle Zoom'), app.keysOf('zoom'));
  for (const id of ['layoutDrop', 'fullLayoutDrop']) {
    const items = LAYOUTS.map(([k, l, sc]) => [k, `${t('Before/After')}: ${t(l)}`, false, sc && !touchOnly() ? keyText(app.keysOf(sc)) : '']);
    const layout = dropdown(items, app.ui.beforeAfter, (v) => app.setUi({ beforeAfter: v }), { title: t('Before/After'), icon: 'compare' });
    $(id).replaceChildren(layout);
  }
  $('fullBtn').innerHTML = svg('fullscreen', 18);
  setTip($('fullBtn'), t('Full Screen Preview'), app.keysOf('fullscreen'), { name: true });
  $('fullBtn').addEventListener('click', () => app.setFullscreen(true));
  $('fullOriginalBtn').innerHTML = `${svg('original', 18)}<span>${t('Show Original')}</span>`;
  setTip($('fullOriginalBtn'), t('Show Original'), app.keysOf('showOriginal'));
  $('fullExitBtn').innerHTML = svg('close', 18);
  setTip($('fullExitBtn'), t('Exit Full Screen'), ['Esc', ...[].concat(app.keysOf('fullscreen'))], { name: true });
  $('fullExitBtn').addEventListener('click', () => app.setFullscreen(false));
  document.addEventListener('fullscreenchange', () => {
    if (!document.fullscreenElement && app.ui.fullscreen) app.setFullscreen(false);
  });
  for (const type of ['pointermove', 'pointerdown']) $('stage').addEventListener(type, () => app.ui.fullscreen && app.wakeFullBar());
  $('zoomBtn').addEventListener('click', () => {
    if (app.stage.zoom > 1.001) app.stage.setZoom(1);
    else app.stage.setZoom(app.stage.zoom * 2);
    renderBars();
  });

  $('openBtn').addEventListener('click', pickFile);
  $('emptyOpenBtn').addEventListener('click', pickFile);
  $('fileInput').addEventListener('change', (e) => openFiles([...(e.target.files || [])]));
  $('undoBtn').addEventListener('click', () => app.run('edit.undo'));
  $('redoBtn').addEventListener('click', () => app.run('edit.redo'));
  // Show Original: while held with a mouse (or `\\`); on a touch screen a tap shows the original
  // and the next tap the edit again (as does an edit made meanwhile: `toggleOriginal`)
  for (const orig of [$('originalBtn'), $('fullOriginalBtn'), $('floatOriginalBtn')]) {
    let touch = false;
    orig.addEventListener('pointerdown', (e) => {
      touch = e.pointerType === 'touch';
      if (touch) return;
      orig.setPointerCapture(e.pointerId);
      app.originalOf = null;
      app.setUi({ showOriginal: true });
    });
    const release = () => !touch && app.originalOf == null && app.setUi({ showOriginal: false });
    orig.addEventListener('pointerup', release);
    orig.addEventListener('pointercancel', release);
    // a tap, or Return / Space on the focused button
    orig.addEventListener('click', (e) => {
      if (touch || e.detail === 0) app.toggleOriginal();
      touch = false;
    });
    orig.addEventListener('contextmenu', (e) => e.preventDefault());
  }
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

// The files opened this visit (their bytes go to the worker; kept here to reopen after a crash).
let visitFiles = [];
const crashedOn = new WeakSet();
async function openFiles(files, { browser = false } = {}) {
  files = files.filter(Boolean);
  if (!files.length || !app.catalog) return;
  busy(t('Opening the photo…'));
  try {
    const list = await Promise.all(files.map(async (f) => ({ name: f.name, bytes: await f.arrayBuffer() })));
    const r = await app.engine.open(list, { browser });
    // (each file with the photo it became: a closed photo isn't opened again after a crash)
    for (const { index, id } of r.opened || []) {
      visitFiles = visitFiles.filter((v) => v.id !== id);
      visitFiles.push({ file: files[index], id });
    }
    app.stage.resetZoom();
    applyState(r.state);
    $('empty').hidden = true;
    app.decodedBy = { ...app.decodedBy, ...r.decodedBy };
    if (Object.values(r.decodedBy || {}).includes('browser')) app.toast(t('Decoded by the browser (8 bits per channel): LightCraft can’t read this format in the browser.'), 6000);
    else if ((r.state.history?.history || []).length || (r.state.history?.versions || []).length) app.toast(t('Restored your last edit of this photo.'));
    for (const f of r.failed || []) app.toast(`${t('Could not open this file')}: ${f.name}: ${f.message}`, 6000);
    app.setUi({ panel: app.ui.panel, tool: '' });
    app.stage.relayout();
    // the library is kept in this browser: ask it not to clear the storage when space runs short
    if (app.engine.storage?.stored) navigator.storage?.persist?.().catch(() => {});
  } catch (e) {
    app.toast(`${t('Could not open this file')}: ${e.message || e}`, 6000);
    if (!app.state?.photo) $('empty').hidden = false;
  } finally {
    busy('');
  }
}

// Delete the library kept in this browser (every stored edit, history and version), then start over.
app.clearStorage = async () => {
  if (!confirm(t('Delete every edit, history step and version stored in this browser? The photo files are not affected.'))) return;
  await app.engine.clearStorage();
  location.reload();
};

// What the photo's edit is: Show Original switched on stays on until this changes.
function editKey(state) {
  return JSON.stringify([state?.photo?.id, state?.settings]);
}

function applyState(state) {
  app.state = state;
  if (app.ui.showOriginal && app.originalOf != null && editKey(state) !== app.originalOf) {
    app.originalOf = null;
    app.ui = { ...app.ui, showOriginal: false };
    app.stage.relayout();
  }
  document.title = state?.photo ? `${state.photo.name} — Photo Grading` : 'Photo Grading';
  renderPanel();
  renderStrip();
  renderBars();
  app.film.render(state);
  app.stage.draw();
}

// ------------------------------------------------------------------ export

// Phones and tablets export at once with the last settings (JPEG, full size, at first) and
// hand the file to the system: on iPhone and iPad the share sheet, whose Save Image puts it in
// Photos (a download there only reaches Files). A long press on Export opens the options.
const touchFirst = () => matchMedia('(pointer: coarse)').matches && !matchMedia('(pointer: fine)').matches;
// Phones either way up: a narrow window, or a short one on a touch screen (style.css's phone chrome).
const PHONE_CHROME = '(max-width: 699px), (max-height: 499px) and (pointer: coarse)';
const appleMobile = () => /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const EXPORT_DEFAULTS = { format: 'jpeg', quality: 90, size: 0 };

function exportPrefs() {
  try {
    return { ...EXPORT_DEFAULTS, ...JSON.parse(localStorage.getItem('pcg:export') || '{}') };
  } catch {
    return { ...EXPORT_DEFAULTS };
  }
}

function exportOptions(p) {
  const o = { format: p.format, quality: p.quality };
  if (p.size) o.resize = { mode: 'longEdge', value: p.size, dontEnlarge: true };
  return o;
}

let exported = null;
let longPressed = false;

function openExport() {
  if (!app.state?.photo) return;
  if (longPressed) {
    longPressed = false;
    return;
  }
  if (touchFirst() || appleMobile()) quickExport();
  else showExportOptions();
}

function showExportOptions() {
  const p = exportPrefs();
  $('exFormat').value = p.format;
  $('exQuality').value = p.quality;
  $('exQualityOut').value = p.quality;
  $('exSize').value = String(p.size);
  $('exQualityField').hidden = p.format === 'png';
  $('exFields').hidden = false;
  $('exFile').hidden = true;
  $('exActions').hidden = false;
  $('exDone').hidden = true;
  $('exTitle').textContent = t('Export');
  exported = null;
  if (!$('exportDialog').open) $('exportDialog').showModal();
}

// Render the file in the worker; `{blob, name, file}`.
async function makeExport(prefs) {
  busy(t('Exporting…'));
  try {
    const m = await app.engine.export(exportOptions(prefs));
    const stem = (app.state.photo.name || 'photo').replace(/\.[^.]+$/, '');
    const ext = (m.fileName.match(/\.[^.]+$/) || ['.jpg'])[0];
    const name = `${stem}-edit${ext}`;
    const blob = new Blob([m.bytes], { type: m.mime });
    return { blob, name, file: new File([blob], name, { type: m.mime }) };
  } finally {
    busy('');
  }
}

async function quickExport() {
  try {
    exported = await makeExport(exportPrefs());
  } catch (err) {
    app.toast(`${t('Export failed')}: ${err.message || err}`, 6000);
    return;
  }
  if (appleMobile() && canShare(exported)) {
    // the share sheet needs a tap close to it: when the export took too long, offer one
    const r = await share(exported);
    if (r === 'blocked') showExportDone();
  } else {
    download(exported);
    app.toast(t('Saved to Downloads'));
  }
}

function canShare(x) {
  try {
    return !!navigator.canShare?.({ files: [x.file] });
  } catch {
    return false;
  }
}

// 'shared', 'cancelled', 'blocked' (no tap to go with it) or 'failed'
async function share(x) {
  try {
    await navigator.share({ files: [x.file] });
    return 'shared';
  } catch (e) {
    if (e?.name === 'AbortError') return 'cancelled';
    if (e?.name === 'NotAllowedError') return 'blocked';
    return 'failed';
  }
}

function download(x) {
  const url = URL.createObjectURL(x.blob);
  const a = el('a');
  a.href = url;
  a.download = x.name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

// The file is ready: Save (share sheet) or Download.
function showExportDone() {
  $('exTitle').textContent = t('Export ready');
  $('exFields').hidden = true;
  $('exFile').hidden = false;
  const n = exported.blob.size;
  $('exFile').textContent = `${exported.name} · ${n < 1048576 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1048576).toFixed(1)} MB`}`;
  $('exActions').hidden = true;
  $('exDone').hidden = false;
  const shareable = canShare(exported);
  $('exShare').hidden = !shareable;
  $('exShare').textContent = appleMobile() ? t('Save to Photos…') : t('Share…');
  $('exShare').classList.toggle('primary', shareable);
  $('exDownload').classList.toggle('primary', !shareable);
  if (!$('exportDialog').open) $('exportDialog').showModal();
}

function wireExport() {
  const q = () => ($('exQualityOut').value = $('exQuality').value);
  $('exQuality').addEventListener('input', q);
  $('exFormat').addEventListener('change', () => ($('exQualityField').hidden = $('exFormat').value === 'png'));
  $('exportForm').addEventListener('submit', async (e) => {
    if (e.submitter?.value !== 'go') return;
    e.preventDefault();
    const prefs = { format: $('exFormat').value, quality: Number($('exQuality').value), size: Number($('exSize').value) };
    try {
      localStorage.setItem('pcg:export', JSON.stringify(prefs));
    } catch {
      // (remembered for this visit only)
    }
    $('exActions').hidden = true;
    try {
      exported = await makeExport(prefs);
      if (touchFirst() || appleMobile()) showExportDone();
      else {
        download(exported);
        $('exportDialog').close();
      }
    } catch (err) {
      $('exActions').hidden = false;
      app.toast(`${t('Export failed')}: ${err.message || err}`, 6000);
    }
  });
  $('exDownload').addEventListener('click', () => {
    if (!exported) return;
    download(exported);
    $('exportDialog').close();
  });
  $('exShare').addEventListener('click', async () => {
    if (!exported) return;
    const r = await share(exported);
    if (r === 'shared') $('exportDialog').close();
    else if (r === 'failed' || r === 'blocked') $('exDownload').click();
  });
  // a long press on Export: the export options (format, quality, size)
  const btn = $('exportBtn');
  let timer = 0;
  btn.addEventListener('pointerdown', () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      longPressed = true;
      showExportOptions();
    }, 550);
  });
  for (const type of ['pointerup', 'pointerleave', 'pointercancel']) btn.addEventListener(type, () => clearTimeout(timer));
  btn.addEventListener('contextmenu', (e) => e.preventDefault());
}

// ------------------------------------------------------------------ keyboard, drop, paste

// [ and ] resize the brush (the Masking brush, or the Remove brush), ⇧[ and ⇧] change its
// feather (`brush.smaller` … in menus/run.rs).
function resizeBrush(k, df) {
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  if (app.ui.panel === 'remove') {
    app.setUi({ removeSize: clamp(app.ui.removeSize * k, 0.001, 0.25), removeFeather: clamp(app.ui.removeFeather + df, 0, 100) });
  } else {
    const b = app.ui.brush;
    app.setUi({ brush: { ...b, size: clamp(b.size * k, 0.002, 0.5), feather: clamp(b.feather + df, 0, 100) } });
  }
}

// LightCraft's shortcuts for what this page does (`menus/ui_commands.rs` and the engine's command
// specs): id → [keys, when, run]. The tooltips name the same keys (`app.tip`, `app.keysOf`).
const has = () => !!app.state?.photo;
const editing = () => has() && !app.ui.fullscreen;
const inPanel = (...ids) => () => editing() && ids.includes(app.ui.panel);
const notOnSlider = () => !document.activeElement?.closest?.('input, [role=slider], .lc-slider');
const togglePanel = (id) => () => app.togglePanel(id);
// (Shift+Tab moves the keyboard focus back while a control has it)
const unfocused = () => has() && !app.ui.fullscreen && [document.body, null].includes(document.activeElement);
const layout = (k) => () => app.setUi({ beforeAfter: app.ui.beforeAfter === k ? 'single' : k });
const next = (list, cur) => list[(list.indexOf(cur) + 1) % list.length];
const step = (d) => {
  const ids = app.film.order;
  const i = ids.indexOf(app.state.photo.id) + d;
  if (i >= 0 && i < ids.length) app.film.select(ids[i], 'replace');
};
const zoomBy = (k) => app.stage.setZoom(app.stage.zoom * k);
const SHORTCUTS = {
  open: ['Cmd+O', () => true, () => pickFile()],
  undo: ['Cmd+Z', has, () => app.run('edit.undo')],
  redo: [MAC ? 'Cmd+Shift+Z' : ['Cmd+Shift+Z', 'Cmd+Y'], has, () => app.run('edit.redo')],
  // (⌘C copies text instead while some is selected; ⌘V opens an image on the clipboard instead: the paste event)
  copy: ['Cmd+C', () => has() && !String(getSelection?.() || ''), () => app.copyAll()],
  paste: ['Cmd+V', has, null],
  copyChoose: ['Cmd+Shift+C', has, () => app.copySettings()],
  pasteSelected: ['Cmd+Shift+V', () => has() && app.state.tools?.clipboard, () => app.pasteSettings()],
  selectAll: ['Cmd+A', has, () => app.film.selectAll()],
  filmstrip: ['/', has, () => app.setUi({ filmstrip: !app.ui.filmstrip })],
  previous: ['Left', () => has() && notOnSlider(), () => step(-1)],
  next: ['Right', () => has() && notOnSlider(), () => step(1)],
  showOriginal: ['\\', has, null],
  sideBySide: ['Y', has, layout('sideBySide')],
  split: ['Shift+Y', has, layout('split')],
  topBottom: ['Alt+Y', has, layout('topBottom')],
  splitTopBottom: ['Alt+Shift+Y', has, layout('splitTopBottom')],
  fullscreen: ['F', has, () => app.setFullscreen(!app.ui.fullscreen)],
  zoom: ['Z', has, () => $('zoomBtn').click()],
  zoomFit: ['Cmd+0', has, () => app.stage.setZoom(1)],
  zoomIn: ['Cmd+=', has, () => zoomBy(1.5)],
  zoomOut: ['Cmd+-', has, () => zoomBy(1 / 1.5)],
  edit: ['E', editing, togglePanel('edit')],
  crop: ['C', editing, togglePanel('crop')],
  remove: ['H', editing, togglePanel('remove')],
  masking: ['M', editing, togglePanel('masking')],
  versions: ['Shift+V', editing, togglePanel('versions')],
  presets: ['Shift+P', editing, togglePanel('presets')],
  keywords: ['K', editing, togglePanel('keywords')],
  info: ['I', editing, togglePanel('info')],
  auto: ['Shift+A', editing, () => app.autoSettings()],
  bw: ['V', editing, () => app.run('develop.treatment', {})],
  reset: ['Cmd+Shift+R', editing, () => app.run('develop.reset', {})],
  wbPicker: ['W', editing, () => app.showPanel('edit', { tool: app.ui.tool === 'wbPicker' ? '' : 'wbPicker' })],
  done: ['Enter', inPanel('crop'), () => app.leaveTool()],
  swapAspect: ['X', inPanel('crop'), () => app.run('crop.rotateAspect')],
  lockAspect: ['A', inPanel('crop'), () => app.run('crop.aspect', { aspect: 'toggle' })],
  cropOverlay: ['Shift+O', inPanel('crop'), () => app.setUi({ cropOverlay: next(Crop.OVERLAYS.map(([k]) => k), app.ui.cropOverlay) })],
  resetCrop: ['Cmd+Alt+R', inPanel('crop'), () => app.run('crop.reset')],
  visualizeSpots: ['A', inPanel('remove'), () => app.setUi({ visualizeSpots: !app.ui.visualizeSpots }, { render: true })],
  deleteSpot: ['Delete', () => inPanel('remove')() && app.state.tools.activeSpot != null, () => app.run('spot.delete')],
  deleteMask: ['Delete', () => inPanel('masking')() && app.state.tools.activeMask != null, () => app.run('mask.delete', { id: app.state.tools.activeMask })],
  toolOverlay: ['Shift+H', inPanel('remove', 'masking'), () => app.setUi({ toolOverlay: next(['auto', 'always', 'selected', 'never'], app.ui.toolOverlay) })],
  maskOverlay: ['O', inPanel('masking'), () => app.setUi({ maskOverlayOn: !app.ui.maskOverlayOn }, { render: true })],
  brush: ['B', editing, () => app.showPanel('masking', { tool: 'brush', brush: { ...app.ui.brush, erase: false } })],
  linear: ['L', editing, () => app.newMask('linear')],
  radial: ['R', editing, () => app.newMask('radial')],
  brushSmaller: ['[', inPanel('remove', 'masking'), () => resizeBrush(1 / 1.2, 0)],
  brushLarger: [']', inPanel('remove', 'masking'), () => resizeBrush(1.2, 0)],
  featherLess: ['Shift+[', inPanel('remove', 'masking'), () => resizeBrush(1, -10)],
  featherMore: ['Shift+]', inPanel('remove', 'masking'), () => resizeBrush(1, 10)],
  createVersion: ['Cmd+Shift+S', editing, () => History.createVersion(app)],
  rightPanel: ['F8', editing, () => app.toggleRightPanel()],
  allPanels: ['Shift+Tab', unfocused, () => app.toggleAllPanels()],
};

function wireInput() {
  let pendingPaste = 0;
  document.addEventListener('keydown', (e) => {
    const typing = e.target.closest?.('input:not([type=range]):not([type=checkbox]), select, textarea, dialog, .lc-menu');
    if (matches(e, 'Cmd+O')) {
      e.preventDefault();
      pickFile();
      return;
    }
    if (typing || !app.state?.photo) return;
    if (e.key === ' ') {
      app.keys.space = true;
      return;
    }
    if (e.key === 'Escape') {
      // Esc leaves full screen, puts the picked tool down, then closes a tool panel
      if (app.ui.fullscreen) app.setFullscreen(false);
      else if (app.ui.tool) app.setUi({ tool: '' });
      else if (TOOLS.includes(app.ui.panel)) app.leaveTool();
      else if (app.ui.panel === 'edit' && app.ui.profileBrowser) app.setUi({ profileBrowser: false });
      return;
    }
    // Show Original while \ is held
    if (matches(e, '\\')) {
      if (!e.repeat) {
        app.originalOf = null;
        app.setUi({ showOriginal: true });
      }
      return;
    }
    // ⌘V: the paste event comes first; an image on the clipboard opens, else the copied settings paste
    if (matches(e, 'Cmd+V')) {
      clearTimeout(pendingPaste);
      if (app.state.tools?.clipboard) pendingPaste = setTimeout(() => app.pasteSettings(), 80);
      return;
    }
    for (const [keys, when, run] of Object.values(SHORTCUTS)) {
      if (!run || ![].concat(keys).some((k) => matches(e, k)) || !when()) continue;
      e.preventDefault();
      run();
      return;
    }
  });
  document.addEventListener('keyup', (e) => {
    if (e.code === 'Backslash' && app.originalOf == null && app.ui.showOriginal) app.setUi({ showOriginal: false });
    if (e.key === ' ') app.keys.space = false;
  });
  document.addEventListener('paste', (e) => {
    const fs = [...(e.clipboardData?.files ?? [])].filter((x) => x.type.startsWith('image/'));
    if (!fs.length) return;
    clearTimeout(pendingPaste);
    e.preventDefault();
    openFiles(fs);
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
    openFiles([...(e.dataTransfer?.files || [])]);
  });
}

// ------------------------------------------------------------------ start

async function start() {
  // phones (a narrow window): the panel under the photo, one Edit category at a time
  const narrow = matchMedia('(max-width: 699px)');
  app.compact = narrow.matches;
  narrow.addEventListener('change', () => {
    app.compact = narrow.matches;
    if (!app.film) return;
    app.film.render(app.state);
    renderPanel(true);
    renderBars();
  });
  // phones either way up (a narrow window, or a short one on a touch screen: a phone held sideways):
  // the controls float over the photo, a filmstrip of one photo stays away (the same query as
  // style.css's phone chrome)
  const phone = matchMedia(PHONE_CHROME);
  app.phoneChrome = phone.matches;
  phone.addEventListener('change', () => {
    app.phoneChrome = phone.matches;
    if (!app.film) return;
    app.film.render(app.state);
    app.stage.relayout();
  });
  await loadLanguage(BUILD);
  document.documentElement.lang = lang;
  for (const n of document.querySelectorAll('[data-t]')) n.textContent = t(n.dataset.t);
  buildBars();
  wireExport();
  wireInput();
  wireTooltips();
  app.tools = new Tools(app);
  app.stage = new Stage(app, $('stage'));
  app.film = new Film(app);
  app.profiles = new ProfileThumbs(app, 'profile');
  app.presetThumbs = new ProfileThumbs(app, 'preset');
  wireCopyPaste(app);
  app.engine = new Engine({
    build: BUILD,
    views: () => [...app.stage.views(), ...app.film.views(), ...app.profiles.views(), ...app.presetThumbs.views()],
    onState: (s) => applyState(s),
    onFrames: (frames) => {
      const thumbs = frames.filter((f) => f.key.startsWith('thumb:'));
      thumbs.forEach((f) => app.film.onFrame(f));
      frames.filter((f) => f.key.startsWith('variant:profile:')).forEach((f) => app.profiles.onFrame(f));
      frames.filter((f) => f.key.startsWith('variant:preset:')).forEach((f) => app.presetThumbs.onFrame(f));
      const views = frames.filter((f) => !f.key.startsWith('thumb:') && !f.key.startsWith('variant:'));
      if (views.length) app.stage.onFrames(views);
      renderBars();
    },
    onError: (msg) => app.toast(String(msg), 5000),
    onCrash: async (msg) => {
      console.error(msg);
      app.toast(t('The editor stopped unexpectedly and was restarted.'), 6000);
      await app.engine.start();
      // reopen this visit's photos once (a decoder that took the editor down: with the browser's
      // decoder); photos that take it down again stay closed
      const again = visitFiles.map((v) => v.file).filter((f) => !crashedOn.has(f));
      visitFiles.forEach((v) => crashedOn.add(v.file));
      visitFiles = [];
      app.film.order = [];
      if (again.length) openFiles(again, { browser: /during open/.test(String(msg)) });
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
    app.engine.more = () => app.film.more() || app.profiles.more() || app.presetThumbs.more();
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
