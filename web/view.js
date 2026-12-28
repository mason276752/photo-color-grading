// The photo on screen: one pane, or two for Before / After (side by side, top / bottom, or one
// picture split by a line), zoom and pan, and the overlay canvas the tools draw on and take the
// pointer from. Renders come from the worker sized to their pane (× zoom × device pixels), each
// with the affine that maps its pixels to LightCraft's normalized photo coordinates.

import { el } from './widgets.js';

const MAX_SIDE = 4096;
// (touch) how long a finger rests on the photo before the original shows
const HOLD_MS = 380;

export class Stage {
  constructor(app, root) {
    this.app = app;
    this.root = root;
    this.frames = {};
    this.zoom = 1;
    this.pan = { x: 0, y: 0 };
    this.split = 0.5;
    this.panes = {};
    for (const key of ['before', 'after']) {
      const pane = el('div', `pane pane-${key}`);
      const canvas = el('canvas');
      const label = el('span', 'pane-label');
      pane.append(canvas, label);
      this.panes[key] = { pane, canvas, label };
      root.append(pane);
    }
    this.overlay = el('canvas', 'overlay');
    root.append(this.overlay);
    this.pointers = new Map();
    this.insets = { top: 0, bottom: 0 };
    this.bind();
    new ResizeObserver(() => this.resized()).observe(root);
  }

  dpr() {
    return Math.min(window.devicePixelRatio || 1, 3);
  }

  // ---------------------------------------------------------------- layout

  // What is on screen: `single` (the edit), `original` (Show Original, `\`), or a Before / After layout.
  mode() {
    const ui = this.app.ui;
    if (ui.showOriginal) return 'original';
    if (ui.panel === 'crop') return 'single';
    return ui.beforeAfter || 'single';
  }

  // Pane boxes in stage pixels: {after, before?}.
  boxes() {
    const r = this.root.getBoundingClientRect();
    const W = r.width, H = r.height, gap = 4;
    const full = { x: 0, y: 0, w: W, h: H };
    switch (this.mode()) {
      case 'sideBySide': return { before: { x: 0, y: 0, w: (W - gap) / 2, h: H }, after: { x: (W + gap) / 2, y: 0, w: (W - gap) / 2, h: H } };
      case 'topBottom': return { before: { x: 0, y: 0, w: W, h: (H - gap) / 2 }, after: { x: 0, y: (H + gap) / 2, w: W, h: (H - gap) / 2 } };
      case 'split':
      case 'splitTopBottom': return { before: full, after: full };
      case 'original': return { before: full };
      default: return { after: full };
    }
  }

  // The render requests for the panes on screen.
  views() {
    if (!this.app.state?.photo) return [];
    const dpr = this.dpr();
    const boxes = this.boxes();
    const applyCrop = this.app.ui.panel !== 'crop';
    return Object.entries(boxes).map(([key, b]) => {
      const k = Math.min(this.zoom, 8);
      const w = Math.max(16, Math.min(MAX_SIDE, Math.round(b.w * dpr * k)));
      const h = Math.max(16, Math.min(MAX_SIDE, Math.round(b.h * dpr * k)));
      const v = { key, w, h, before: key === 'before', applyCrop };
      if (key === 'after' && this.app.hoveredLook) {
        // a profile or preset the mouse rests on: the photo with it, nothing committed
        Object.assign(v, this.app.hoveredLook);
      } else if (key === 'after') {
        const o = this.app.overlayFor();
        if (o) v.overlay = o;
        // Blending dragged with Alt: the grading at full saturation (`with_saturated_grading`)
        if (this.app.previewBlending()) v.saturatedGrading = true;
        // masks live on the photo before lens / perspective corrections: the tools need that warp
        if (this.app.ui.panel === 'masking') v.warpGrid = true;
      }
      return v;
    });
  }

  // Where frame `key` is drawn, in stage pixels. (Phones) a photo with height to spare sits clear
  // of what floats over the stage, the top bar and an Edit category's tabs, as far as the spare
  // allows; one that needs the whole height keeps it, under them (`measureInsets`).
  imageRect(key) {
    const f = this.frames[key];
    const b = this.boxes()[key];
    if (!f || !b) return null;
    const aspect = f.width / f.height;
    let w = b.w, h = b.w / aspect;
    if (h > b.h) {
      h = b.h;
      w = b.h * aspect;
    }
    w *= this.zoom;
    h *= this.zoom;
    const free = b.h - h;
    let y = b.y + free / 2;
    const H = this.root.clientHeight;
    const top = Math.max(0, this.insets.top - b.y), bottom = Math.max(0, b.y + b.h - (H - this.insets.bottom));
    // (as the photo is zoomed in, its spare and with it the shift go to nothing: no jump)
    if (free > 0 && top + bottom > 0) y = b.y + (free >= top + bottom ? top + (free - top - bottom) / 2 : (free * top) / (top + bottom));
    return { x: b.x + (b.w - w) / 2 + this.pan.x, y: y + this.pan.y, w, h };
  }

  // The finger is still down where it was put, on no tool: the original, while it stays.
  holdOriginal() {
    const g = this.gesture, app = this.app;
    if (!g?.pan || this.pointers.size !== 1 || app.dragging || app.ui.showOriginal || !app.state?.photo) return;
    g.holding = true;
    app.originalOf = null;
    app.setUi({ showOriginal: true });
  }

  // (phones) How far the top bar reaches down over the stage, and an Edit category's tabs up it.
  measureInsets() {
    const app = this.app;
    this.insets = { top: 0, bottom: 0 };
    if (!app.phoneChrome || app.ui.fullscreen || document.body.classList.contains('cropping')) return;
    const r = this.root.getBoundingClientRect();
    const bar = document.querySelector('.top-actions')?.getBoundingClientRect();
    const tabs = document.getElementById('stageTabs');
    const band = tabs?.childElementCount ? tabs.getBoundingClientRect() : null;
    if (bar?.height) this.insets.top = Math.max(0, bar.bottom + 6 - r.top);
    if (band?.height) this.insets.bottom = Math.max(0, r.bottom - band.top);
  }

  resized() {
    const r = this.root.getBoundingClientRect();
    const dpr = this.dpr();
    this.overlay.width = Math.round(r.width * dpr);
    this.overlay.height = Math.round(r.height * dpr);
    this.place();
    clearTimeout(this.resizeTimer);
    this.resizeTimer = setTimeout(() => this.app.engine.invalidate(), 120);
  }

  relayout() {
    this.place();
    this.app.engine.invalidate();
  }

  // ---------------------------------------------------------------- frames

  onFrames(frames) {
    for (const f of frames) {
      const img = new ImageData(new Uint8ClampedArray(f.pixels.buffer, f.pixels.byteOffset, f.pixels.length), f.width, f.height);
      this.frames[f.key] = { width: f.width, height: f.height, map: f.map, inv: invert(f.map.outToNorm) };
      const c = this.panes[f.key].canvas;
      if (c.width !== f.width || c.height !== f.height) {
        c.width = f.width;
        c.height = f.height;
      }
      c.getContext('2d').putImageData(img, 0, 0);
      if (f.key === 'after') this.app.histogram(img);
    }
    this.place();
  }

  place() {
    const mode = this.mode();
    this.measureInsets();
    const boxes = this.boxes();
    for (const [key, p] of Object.entries(this.panes)) {
      const b = boxes[key];
      const r = this.imageRect(key);
      p.pane.hidden = !b;
      if (!b) continue;
      Object.assign(p.pane.style, { left: `${b.x}px`, top: `${b.y}px`, width: `${b.w}px`, height: `${b.h}px` });
      p.canvas.hidden = !r;
      if (r) Object.assign(p.canvas.style, { left: `${r.x - b.x}px`, top: `${r.y - b.y}px`, width: `${r.w}px`, height: `${r.h}px` });
      p.pane.style.clipPath = '';
      if (key === 'before' && mode === 'split') p.pane.style.clipPath = `inset(0 ${(1 - this.split) * 100}% 0 0)`;
      if (key === 'before' && mode === 'splitTopBottom') p.pane.style.clipPath = `inset(0 0 ${(1 - this.split) * 100}% 0)`;
      const twoViews = mode !== 'single' && mode !== 'original';
      p.label.hidden = !(twoViews || mode === 'original');
      p.label.textContent = this.app.t(key === 'before' ? 'Before' : 'After');
    }
    this.root.classList.toggle('zoomed', this.zoom > 1);
    this.draw();
  }

  // ---------------------------------------------------------------- coordinates

  // Stage pixels → normalized photo coordinates (through the edit's frame).
  toNorm(p, key = 'after') {
    const f = this.frames[key];
    const r = this.imageRect(key);
    if (!f || !r) return null;
    const fx = ((p.x - r.x) / r.w) * f.width;
    const fy = ((p.y - r.y) / r.h) * f.height;
    const [a, b, c, d, e, g] = f.map.outToNorm;
    return { x: a * fx + c * fy + e, y: b * fx + d * fy + g };
  }

  // Normalized photo coordinates → stage pixels.
  toScreen(n, key = 'after') {
    const f = this.frames[key];
    const r = this.imageRect(key);
    if (!f || !r || !f.inv) return { x: NaN, y: NaN };
    const [a, b, c, d, e, g] = f.inv;
    const fx = a * n.x + c * n.y + e;
    const fy = b * n.x + d * n.y + g;
    return { x: r.x + (fx / f.width) * r.w, y: r.y + (fy / f.height) * r.h };
  }

  // Whether `p` is on the edit's pane (within `margin` px of its picture): the tools work there.
  onAfter(p, margin = 0) {
    const b = this.boxes().after;
    const r = this.imageRect('after');
    if (!b || !r) return false;
    const inBox = p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h;
    return inBox && p.x >= r.x - margin && p.x <= r.x + r.w + margin && p.y >= r.y - margin && p.y <= r.y + r.h + margin;
  }

  // A mask's coordinates: on the photo before the lens / perspective warp (`onPhoto`, every mask
  // made now) or on the corrected frame (`CanvasMap::for_mask` upstream). The warp comes sampled
  // with the frame (`warpGrid`), and is interpolated here.
  warped(onPhoto) {
    return !!(onPhoto && this.frames.after?.map?.warpGrid);
  }

  maskNorm(p, onPhoto) {
    const n = this.toNorm(p);
    if (!n || !this.warped(onPhoto)) return n;
    const g = this.frames.after.map.warpGrid;
    return sampleGrid(g, g.toSource, n);
  }

  maskScreen(n, onPhoto) {
    if (!this.warped(onPhoto)) return this.toScreen(n);
    const g = this.frames.after.map.warpGrid;
    const t = sampleGrid(g, g.fromSource, n);
    return t ? this.toScreen(t) : { x: NaN, y: NaN };
  }

  // A long-edge unit on screen: LightCraft sizes brushes, spots, red eyes and radial masks in
  // fractions of the photo's long side (`frame_long_norm` in panels/detail/masks.rs).
  longUnits() {
    const o = this.toScreen({ x: 0, y: 0 });
    const xu = Math.hypot(this.toScreen({ x: 1, y: 0 }).x - o.x, this.toScreen({ x: 1, y: 0 }).y - o.y);
    const yu = Math.hypot(this.toScreen({ x: 0, y: 1 }).x - o.x, this.toScreen({ x: 0, y: 1 }).y - o.y);
    const L = Math.max(xu, yu) || 1;
    return { L, lx: L / (xu || 1), ly: L / (yu || 1) };
  }

  frame(key = 'after') {
    return this.frames[key];
  }

  // ---------------------------------------------------------------- overlay

  draw() {
    const g = this.overlay.getContext('2d');
    const dpr = this.dpr();
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, this.overlay.width, this.overlay.height);
    const mode = this.mode();
    if (mode === 'split' || mode === 'splitTopBottom') {
      const b = this.boxes().after;
      g.strokeStyle = 'rgba(255,255,255,.9)';
      g.lineWidth = 1.5;
      g.beginPath();
      if (mode === 'split') {
        const x = b.x + b.w * this.split;
        g.moveTo(x, b.y);
        g.lineTo(x, b.y + b.h);
      } else {
        const y = b.y + b.h * this.split;
        g.moveTo(b.x, y);
        g.lineTo(b.x + b.w, y);
      }
      g.stroke();
    }
    if (mode !== 'original' && this.frames.after) this.app.tools.draw(g, this);
  }

  // ---------------------------------------------------------------- input

  pos(e) {
    const r = this.root.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  nearSplit(p) {
    const mode = this.mode();
    if (mode !== 'split' && mode !== 'splitTopBottom') return false;
    const b = this.boxes().after;
    return mode === 'split' ? Math.abs(p.x - (b.x + b.w * this.split)) < 10 : Math.abs(p.y - (b.y + b.h * this.split)) < 10;
  }

  bind() {
    const o = this.overlay;
    o.addEventListener('pointerdown', (e) => {
      if (!this.app.state?.photo || e.button === 2) return;
      const p = this.pos(e);
      this.pointers.set(e.pointerId, p);
      o.setPointerCapture(e.pointerId);
      // (phones) the bars floating over the photo step aside while it is touched
      document.body.classList.add('touching');
      if (this.pointers.size === 2) {
        // a second finger: the tool's gesture gives way to a pinch
        clearTimeout(this.holdTimer);
        if (this.gesture?.holding) this.app.setUi({ showOriginal: false });
        if (this.gesture?.tool) this.app.tools.cancel(this.gesture.tool);
        const [a, b] = [...this.pointers.values()];
        this.gesture = { pinch: true, d: Math.hypot(a.x - b.x, a.y - b.y), zoom: this.zoom, mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
        return;
      }
      if (this.nearSplit(p)) {
        this.gesture = { split: true };
        return;
      }
      const panKey = e.button === 1 || this.app.keys.space;
      const tool = !panKey && this.mode() !== 'original' ? this.app.tools.down(this, p, e) : null;
      this.gesture = tool ? { tool } : { pan: true, last: p, start: p, moved: false };
      // (touch) a finger held still on the photo shows the original until it lifts, as the phone
      // editors have it; not while a slider is dragged (a second finger there is for its preview)
      clearTimeout(this.holdTimer);
      if (!tool && e.pointerType === 'touch') this.holdTimer = setTimeout(() => this.holdOriginal(), HOLD_MS);
      e.preventDefault();
    });
    o.addEventListener('pointermove', (e) => {
      const p = this.pos(e);
      if (this.pointers.has(e.pointerId)) this.pointers.set(e.pointerId, p);
      const gst = this.gesture;
      if (!gst) {
        this.hover = p;
        o.style.cursor = this.nearSplit(p) ? (this.mode() === 'split' ? 'ew-resize' : 'ns-resize') : this.app.tools.cursor(this, p) || (this.zoom > 1 ? 'grab' : 'default');
        this.draw();
        return;
      }
      if (gst.pinch && this.pointers.size === 2) {
        const [a, b] = [...this.pointers.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        this.zoomAt(gst.mid, (gst.zoom * d) / gst.d / this.zoom);
      } else if (gst.split) {
        const b = this.boxes().after;
        this.split = this.mode() === 'split' ? Math.min(1, Math.max(0, (p.x - b.x) / b.w)) : Math.min(1, Math.max(0, (p.y - b.y) / b.h));
        this.place();
      } else if (gst.pan) {
        const d = Math.hypot(p.x - gst.start.x, p.y - gst.start.y);
        if (d > 3) gst.moved = true;
        // (a resting finger wavers a little: only a move puts the original off)
        if (d > 8) clearTimeout(this.holdTimer);
        if (this.zoom > 1) {
          this.pan.x += p.x - gst.last.x;
          this.pan.y += p.y - gst.last.y;
          gst.last = p;
          this.place();
        }
      } else if (gst.tool) {
        this.hover = p;
        this.app.tools.move(gst.tool, this, p, e);
        this.draw();
      }
    });
    const up = (e) => {
      this.pointers.delete(e.pointerId);
      if (!this.pointers.size) document.body.classList.remove('touching');
      clearTimeout(this.holdTimer);
      const gst = this.gesture;
      if (!gst) return;
      if (gst.holding) {
        this.gesture = null;
        this.app.setUi({ showOriginal: false });
        return;
      }
      if (gst.pinch) {
        if (this.pointers.size === 0) {
          this.gesture = null;
          this.settleZoom();
        }
        return;
      }
      this.gesture = null;
      if (gst.tool) this.app.tools.up(gst.tool, this, this.pos(e), e);
      else if (gst.pan && gst.moved && this.zoom > 1) this.settleZoom();
      this.draw();
    };
    o.addEventListener('pointerup', up);
    o.addEventListener('pointercancel', (e) => {
      const gst = this.gesture;
      clearTimeout(this.holdTimer);
      if (gst?.holding) this.app.setUi({ showOriginal: false });
      if (gst?.tool) this.app.tools.cancel(gst.tool);
      this.pointers.delete(e.pointerId);
      if (!this.pointers.size) document.body.classList.remove('touching');
      this.gesture = null;
      this.draw();
    });
    o.addEventListener('pointerleave', () => {
      this.hover = null;
      this.app.tools.hoverPin(this, null);
      this.draw();
    });
    o.addEventListener('dblclick', (e) => {
      if (!this.app.state?.photo || this.app.tools.doubleClick(this, this.pos(e))) return;
      if (this.zoom > 1) {
        this.zoom = 1;
        this.pan = { x: 0, y: 0 };
        this.place();
        this.settleZoom();
      } else this.zoomAt(this.pos(e), 3);
    });
    o.addEventListener('wheel', (e) => {
      if (!this.app.state?.photo) return;
      e.preventDefault();
      // as in LightCraft: a pinch (ctrl + wheel) or modifier-scroll zooms, a mouse wheel's notches
      // zoom, a trackpad's two-finger scroll pans
      const notch = e.deltaMode === 1 || (e.deltaX === 0 && Number.isInteger(e.deltaY) && Math.abs(e.deltaY) >= 50);
      if (e.ctrlKey || e.metaKey || notch) {
        this.zoomAt(this.pos(e), Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0025)));
      } else if (this.zoom > 1) {
        this.pan.x -= e.deltaX;
        this.pan.y -= e.deltaY;
        this.clampPan();
        this.place();
        this.settleZoom();
      }
    }, { passive: false });
  }

  zoomAt(p, factor) {
    const before = this.zoom;
    const z = Math.min(8, Math.max(1, before * factor));
    const k = z / before;
    const b = this.boxes().after || this.boxes().before;
    const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
    this.pan.x = (this.pan.x - (p.x - cx)) * k + (p.x - cx);
    this.pan.y = (this.pan.y - (p.y - cy)) * k + (p.y - cy);
    this.zoom = z;
    if (z === 1) this.pan = { x: 0, y: 0 };
    this.clampPan();
    this.place();
    this.settleZoom();
  }

  setZoom(z) {
    const b = this.boxes().after || this.boxes().before;
    this.zoomAt({ x: b.x + b.w / 2, y: b.y + b.h / 2 }, z / this.zoom);
  }

  clampPan() {
    const b = this.boxes().after || this.boxes().before;
    const r = this.imageRect(this.frames.after ? 'after' : 'before');
    if (!b || !r) return;
    const mx = Math.max(0, (r.w - b.w) / 2), my = Math.max(0, (r.h - b.h) / 2);
    this.pan.x = Math.min(mx, Math.max(-mx, this.pan.x));
    this.pan.y = Math.min(my, Math.max(-my, this.pan.y));
  }

  // Render again at the new size once zooming stops.
  settleZoom() {
    clearTimeout(this.zoomTimer);
    this.zoomTimer = setTimeout(() => this.app.engine.invalidate(), 180);
  }

  resetZoom() {
    this.zoom = 1;
    this.pan = { x: 0, y: 0 };
  }
}

// Bilinear interpolation in a sampled warp (`warp_grid` in grade-core's upstream.rs); past the
// grid it carries on from the edge cell. `null` where a sample is missing.
function sampleGrid(grid, list, p) {
  const { n, lo, hi } = grid;
  const step = (hi - lo) / n;
  const u = (p.x - lo) / step, v = (p.y - lo) / step;
  const i = Math.min(n - 1, Math.max(0, Math.floor(u))), j = Math.min(n - 1, Math.max(0, Math.floor(v)));
  const fu = u - i, fv = v - j;
  const at = (ii, jj) => {
    const k = (jj * (n + 1) + ii) * 2;
    return [list[k], list[k + 1]];
  };
  const q = [at(i, j), at(i + 1, j), at(i, j + 1), at(i + 1, j + 1)];
  if (q.some(([x, y]) => x == null || y == null)) return null;
  const w = [(1 - fu) * (1 - fv), fu * (1 - fv), (1 - fu) * fv, fu * fv];
  return { x: q.reduce((s, c, k) => s + c[0] * w[k], 0), y: q.reduce((s, c, k) => s + c[1] * w[k], 0) };
}

function invert(m) {
  if (!m) return null;
  const [a, b, c, d, e, f] = m;
  const det = a * d - b * c;
  if (!det) return null;
  return [d / det, -b / det, -c / det, a / det, (c * f - d * e) / det, (b * e - a * f) / det];
}
