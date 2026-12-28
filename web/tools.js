// The tools that work on the photo itself, as LightCraft's loupe has them
// (`lightcraft/crates/ui-egui/src/panels/detail.rs` and `detail/{crop,retouch,masks}.rs`):
// crop handles and rotation, the Remove brush and its spots, mask pins, handles and the mask
// brush, red eye ellipses, the white balance / point colour / colour range pickers, and the
// targeted adjustment (drag up or down on the photo). Every change is a LightCraft command; a
// drag is one undo step (`develop.beginInteraction` … `develop.endInteraction`).

import { colorRangeComponent, drawHint } from './panels/masking.js';

const WHITE = 'rgba(255,255,255,.95)';
const DIM = 'rgba(255,255,255,.55)';
const SHADOW = 'rgba(0,0,0,.45)';
// how near (px) a handle or pin grabs: LightCraft's 10–12 with a mouse, more under a finger
const GRAB = { mouse: 11, touch: 22 };
// how far (px) the pointer moves before a press on a pin or handle is a drag, not a click
const DRAG_SLOP = 3;
// how often (ms) a stroke on a mask with settings goes to the photo while painting (`LIVE_STROKE_EVERY`)
const LIVE_EVERY = 120;

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const pt = (p) => ({ x: p.x ?? p[0], y: p.y ?? p[1] });
const finite = (q) => Number.isFinite(q?.x) && Number.isFinite(q?.y);
// The brush's Density, 1–100 (`brush_tool` in detail/masks.rs: a stroke at 0 would paint nothing;
// settings saved before Density have none, and get full)
const brushDensity = (b) => (Number.isFinite(b.density) ? Math.min(100, Math.max(1, b.density)) : 100);

export class Tools {
  constructor(app) {
    this.app = app;
    this.pointerType = 'mouse';
  }

  // The tool the pointer drives now, by panel and the picked tool (`app.ui.tool`).
  kind() {
    const { panel, tool, fullscreen } = this.app.ui;
    if (fullscreen) return null;
    if (tool.startsWith('tat:')) return 'tat';
    if (tool === 'wbPicker' || tool === 'pointColor' || ((tool === 'colorRange' || tool === 'maskPointColor') && panel === 'masking')) return 'pick';
    if ((tool === 'negBase' || tool === 'negGray') && panel === 'negative') return 'pick';
    // Linear / Radial Gradient picked and not drawn yet: a drag on the photo draws it (#2311)
    if (tool.startsWith('draw:') && panel === 'masking') return 'draw';
    if (panel === 'crop') return 'crop';
    if (panel === 'remove') return 'remove';
    if (panel === 'masking') return 'masking';
    if (panel === 'redeye') return 'redeye';
    return null;
  }

  grab() {
    return this.pointerType === 'mouse' ? GRAB.mouse : GRAB.touch;
  }

  settings() {
    return this.app.state?.settings || {};
  }

  // The White Balance Selector's square, odd, 5–101 pixels of a 2560 px source.
  wbSize() {
    const n = this.app.ui.wbSampleSize;
    return Number.isInteger(n) && n % 2 === 1 && n >= 5 && n <= 101 ? n : 25;
  }

  // The loupe's reading at the pointer (`develop.wbSample`: the mean the pick would sample, with
  // the white balance applied, in sRGB percent), asked for at most every 80 ms.
  wbReading(stage, p) {
    const app = this.app;
    if (app.ui.tool !== 'wbPicker' || app.ui.wbLoupe === false || !p || !stage.onAfter(p)) return;
    const n = stage.toNorm(p);
    if (!n) return;
    this.wbWant = n;
    if (this.wbTimer) return;
    this.wbTimer = setTimeout(() => {
      this.wbTimer = 0;
      const at = this.wbWant;
      app.run('develop.wbSample', { x: at.x, y: at.y, size: this.wbSize() }, { slot: 'wbSample', query: true, quiet: true }).then((r) => {
        this.wbRead = { at, rgb: r?.rgb };
        stage.draw();
      }).catch(() => {});
    }, 80);
  }

  // The loupe: the pixels round the point a pick would sample, magnified, with the square it reads
  // and the reading, beside the point and never over it (`detail/wb_loupe.rs`).
  drawWbLoupe(g, stage) {
    const app = this.app;
    const p = stage.hover;
    if (app.ui.tool !== 'wbPicker' || app.ui.wbLoupe === false || !p || stage.gesture || !stage.onAfter(p)) return;
    const r = stage.imageRect('after');
    const f = stage.frame('after');
    const src = stage.panes?.after?.canvas;
    if (!r || !f || !src) return;
    const fx = ((p.x - r.x) / r.w) * f.width, fy = ((p.y - r.y) / r.h) * f.height;
    const cells = 15, side = 168, pad = 8, gap = 24;
    const box = side + 2 * pad, below = 22;
    // right of the point and above it, else wherever there is room
    const W = stage.root.clientWidth, H = stage.root.clientHeight;
    let x = p.x + gap, y = p.y - gap - box - below;
    if (x + box > W) x = p.x - gap - box;
    if (y < 0) y = p.y + gap;
    g.save();
    g.fillStyle = 'rgba(28,28,28,.92)';
    g.strokeStyle = 'rgba(255,255,255,.18)';
    g.lineWidth = 1;
    g.beginPath();
    g.roundRect(x, y, box, box + below, 6);
    g.fill();
    g.stroke();
    g.imageSmoothingEnabled = false;
    g.drawImage(src, Math.round(fx) - (cells - 1) / 2, Math.round(fy) - (cells - 1) / 2, cells, cells, x + pad, y + pad, side, side);
    // the square the pick reads, in the loupe's cells
    const perFrame = (stage.longUnits().L * (f.width / r.w) * this.wbSize()) / 2560;
    const sq = Math.max(side / cells, Math.min(side, (perFrame * side) / cells));
    const cx = x + pad + side / 2, cy = y + pad + side / 2;
    g.strokeStyle = 'rgba(0,0,0,.6)';
    g.lineWidth = 3;
    g.strokeRect(cx - sq / 2, cy - sq / 2, sq, sq);
    g.strokeStyle = '#fff';
    g.lineWidth = 1.5;
    g.strokeRect(cx - sq / 2, cy - sq / 2, sq, sq);
    const rgb = this.wbRead?.rgb;
    g.fillStyle = 'rgba(236,236,236,.9)';
    g.font = '12px system-ui, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    const text = rgb ? `R ${rgb[0].toFixed(1)}   G ${rgb[1].toFixed(1)}   B ${rgb[2].toFixed(1)}` : '…';
    g.fillText(text, x + box / 2, y + box + below / 2 - 2);
    g.restore();
  }

  cursor(stage, p) {
    this.wbReading(stage, p);
    const k = this.kind();
    if (k === 'tat') return 'ns-resize';
    if (k === 'pick' || k === 'redeye' || k === 'draw') return 'crosshair';
    if (k === 'remove') return this.spotAt(stage, p) ? 'grab' : this.app.ui.removeMode ? 'none' : null;
    if (k === 'masking') {
      this.hoverPin(stage, p);
      if (this.app.ui.tool === 'brush') return 'none';
      const g = this.gripAt(stage, p);
      if (g) return g.handle === 0 ? 'grab' : 'pointer';
      return this.bodyAt(stage, p) ? 'move' : null;
    }
    if (k === 'crop') {
      const h = this.cropHandle(stage, p);
      if (h != null) return ['nwse-resize', 'nesw-resize', 'nwse-resize', 'nesw-resize', 'ns-resize', 'ew-resize', 'ns-resize', 'ew-resize', 'move'][h];
      return 'alias';
    }
    return null;
  }

  // ------------------------------------------------------------------ gestures

  down(stage, p, e) {
    const app = this.app;
    this.pointerType = e.pointerType || 'mouse';
    const n = stage.toNorm(p);
    if (!n) return null;
    // the tools work on the edit (the After pane), as LightCraft's do: a press on Before only pans
    if (!stage.onAfter(p, this.kind() === 'crop' ? this.grab() : 0)) return null;
    switch (this.kind()) {
      case 'tat': {
        app.begin('Targeted Adjustment');
        return { kind: 'tat', at: n, acc: 0, last: p };
      }
      case 'draw': {
        // `draw:<kind>[:<op>]`: a new mask, or with `op` a component of the selected one
        const [, kind, op] = app.ui.tool.split(':');
        const onPhoto = !op || this.onPhoto(this.activeMask());
        return { kind: 'draw', shape: kind, op, onPhoto, start: p, a: stage.maskNorm(p, onPhoto), made: null };
      }
      case 'pick':
        // (the Color Range eyedropper also draws a rectangle: its colours are sampled)
        return { kind: 'pick', start: p, n, at: p, area: app.ui.tool === 'colorRange' };
      case 'crop':
        return this.cropDown(stage, p, n, e);
      case 'remove':
        return this.removeDown(stage, p, n);
      case 'masking':
        return this.maskDown(stage, p, e);
      case 'redeye':
        return { kind: 'eye', a: p };
    }
    return null;
  }

  move(g, stage, p, e) {
    const app = this.app;
    const n = stage.toNorm(p);
    switch (g.kind) {
      case 'tat': {
        g.acc -= (p.y - g.last.y) * 0.5;
        g.last = p;
        const step = Math.trunc(g.acc);
        if (step) {
          g.acc -= step;
          const target = app.ui.tool.slice(4);
          const params = { target, x: g.at.x, y: g.at.y, delta: step };
          if (target === 'curve' && app.ui.curveChannel !== 'parametric') params.channel = app.ui.curveChannel;
          app.run('develop.targeted', params, { slot: 'tat', merge: (a, b) => ({ ...b, delta: a.delta + b.delta }) });
        }
        return;
      }
      case 'crop-handle': {
        const f = stage.frame();
        const from = straight(g.from, g.angle, f), to = straight(n, g.angle, f);
        app.run('crop.drag', { handle: g.handle, from: [from.x, from.y], to: [to.x, to.y], start: g.start, keepRatio: !!e.shiftKey }, { slot: 'crop.drag' });
        return;
      }
      case 'crop-rotate': {
        const c = stage.toScreen({ x: 0.5, y: 0.5 });
        const a = Math.atan2(p.y - c.y, p.x - c.x);
        const angle = Math.max(-45, Math.min(45, g.angle + ((a - g.a0) * 180) / Math.PI));
        g.shown = Math.round(angle * 100) / 100;
        g.at = p;
        app.run('crop.straighten', { angle: g.shown }, { slot: 'crop.straighten' });
        return;
      }
      case 'stroke':
        if (g.mask) this.brushMove(g, stage, p, e);
        else {
          // a point every r/4 of movement (`spot_outline::adds_point`)
          const last = stage.toScreen(g.points[g.points.length - 1]);
          if (dist(last, p) >= Math.max(2, g.r / 4)) g.points.push(n);
        }
        return;
      case 'spot-move': {
        if (!g.began) {
          if (dist(g.start, p) < DRAG_SLOP) return;
          g.began = true;
          app.begin('Edit Spot');
        }
        const d = [n.x - g.last.x, n.y - g.last.y];
        g.last = n;
        const key = g.source ? 'moveSource' : 'move';
        app.run('spot.update', { index: g.index, [key]: d }, { slot: 'spot.move', merge: (a, b) => ({ ...b, [key]: [a[key][0] + b[key][0], a[key][1] + b[key][1]] }) });
        return;
      }
      case 'mask-grip':
        this.gripMove(g, stage, p, e);
        return;
      case 'draw':
        this.drawMove(g, stage, p, e);
        return;
      case 'pick':
        if (g.area) {
          // the rectangle stays on the photo's pane
          const r = stage.imageRect('after');
          g.at = r ? { x: Math.min(r.x + r.w, Math.max(r.x, p.x)), y: Math.min(r.y + r.h, Math.max(r.y, p.y)) } : p;
          stage.draw();
        }
        return;
    }
  }

  up(g, stage, p, e) {
    const app = this.app;
    const n = stage.toNorm(p);
    switch (g.kind) {
      case 'tat':
        app.end();
        return;
      case 'draw':
        if (g.made === 'pending') {
          // (let go before the gradient came back: it takes the last place, then the step ends)
          g.next = { p, e: { altKey: e.altKey, shiftKey: e.shiftKey } };
          g.ending = true;
        } else if (g.made) {
          this.drawMove(g, stage, p, e);
          app.end();
        } else if (dist(g.start, p) < 2) drawHint(app);
        return;
      case 'pick': {
        const tool = app.ui.tool;
        if (g.area && dist(g.start, g.at) > 6) {
          const a = stage.toNorm(g.start), b = stage.toNorm(g.at);
          if (a && b) this.sampleArea(a, b, !!e.shiftKey);
          stage.draw();
          return;
        }
        if (dist(g.start, p) > 6 || !n) return;
        if (tool === 'wbPicker') {
          app.run('develop.wbPick', { x: n.x, y: n.y, size: this.wbSize() });
          if (app.ui.wbCloseAfterPick !== false) app.setUi({ tool: '' });
        } else if (tool === 'pointColor') {
          app.run('pointColor.pick', { x: n.x, y: n.y }).then((r) => app.setUi({ pointColor: r?.index ?? 0 }));
          app.setUi({ tool: '' });
        } else if (tool === 'colorRange') {
          // (the colour under the pointer on the edit: the frame's own coordinates, as upstream)
          const component = colorRangeComponent(app);
          app.run('mask.sampleColor', { x: n.x, y: n.y, add: !!e.shiftKey, ...(component != null ? { component } : {}) });
        } else if (tool === 'maskPointColor') {
          // into the selected mask's samples; a refusal (8 samples) says why
          app.run('mask.pointColor.pick', { x: n.x, y: n.y }).then((r) => app.setUi({ maskPointColor: r?.index ?? 0 })).catch(() => {});
          app.setUi({ tool: '' });
        } else if (tool === 'negBase' || tool === 'negGray') {
          // (a point of the scan itself, before a lens or perspective warp moved it)
          const at = stage.maskNorm(p, true) || n;
          app.run('develop.negativePick', { x: at.x, y: at.y, target: tool === 'negBase' ? 'base' : 'gray' }).catch(() => {});
          app.setUi({ tool: '' });
        }
        return;
      }
      case 'crop-handle':
      case 'crop-rotate':
        app.end();
        return;
      case 'spot-move':
        if (g.began) app.end();
        else if (app.state.tools.activeSpot !== g.index) app.run('spot.select', { index: g.index });
        return;
      case 'mask-grip':
        if (g.began) {
          app.maskGesture = false;
          app.end();
        } else if (g.mask !== app.state.tools.activeMask) app.run('mask.select', { id: g.mask });
        return;
      case 'stroke':
        if (g.mask) this.brushUp(g, e);
        else {
          const u = app.ui;
          app.run('spot.add', { mode: u.removeMode, points: g.points.map((q) => [q.x, q.y]), size: u.removeSize, feather: u.removeFeather, opacity: u.removeOpacity });
        }
        return;
      case 'eye': {
        const { L } = stage.longUnits();
        const hx = Math.abs(p.x - g.a.x) / 2 / L, hy = Math.abs(p.y - g.a.y) / 2 / L;
        if (hx > 0.002 && hy > 0.002) {
          const c = stage.toNorm(mid(g.a, p));
          app.run('redeye.add', { center: [c.x, c.y], rx: hx, ry: hy, pet: app.ui.eyePet }).then((r) => app.setUi({ eye: r?.index ?? 0 }));
        } else {
          const i = this.eyeAt(stage, p);
          if (i >= 0) app.setUi({ eye: i });
        }
        return;
      }
    }
  }

  // A gesture cut short (a second finger, the pointer lost): what it changed stays, as one step.
  cancel(g) {
    if (!g) return;
    const app = this.app;
    if (['tat', 'crop-handle', 'crop-rotate'].includes(g.kind) || (g.kind === 'draw' && g.made && g.made !== 'pending')) app.end();
    else if (g.kind === 'draw' && g.made === 'pending') g.ending = true;
    else if ((g.kind === 'spot-move' || g.kind === 'mask-grip') && g.began) app.end();
    else if (g.kind === 'stroke' && g.mask && g.live) app.end();
    if (g.kind === 'mask-grip' || g.kind === 'stroke') app.maskGesture = false;
  }

  // Double-click: inside the crop box applies the crop (`tool.done`), as Return does.
  doubleClick(stage, p) {
    if (this.kind() !== 'crop') return false;
    if (this.insideCrop(stage, stage.toNorm(p))) this.app.leaveTool();
    return true;
  }

  // ------------------------------------------------------------------ crop

  cropPoints(stage) {
    const quad = stage.frame()?.map?.crop?.quad;
    if (!quad) return null;
    const pts = quad.map((q) => stage.toScreen(pt(q)));
    const handles = [0, 1, 2, 3].map((i) => pts[i]).concat([0, 1, 2, 3].map((i) => mid(pts[i], pts[(i + 1) % 4])));
    return { pts, handles };
  }

  insideCrop(stage, n) {
    const c = this.settings().crop?.geometry;
    if (!c || !n) return false;
    const s = straight(n, c.angle || 0, stage.frame());
    const r = c.rect;
    return s.x >= r.x0 && s.x <= r.x1 && s.y >= r.y0 && s.y <= r.y1;
  }

  cropHandle(stage, p) {
    const cp = this.cropPoints(stage);
    if (!cp) return null;
    const i = cp.handles.findIndex((h) => dist(h, p) < this.grab() + 1);
    if (i >= 0) return i;
    return this.insideCrop(stage, stage.toNorm(p)) ? 8 : null;
  }

  cropDown(stage, p, n) {
    const app = this.app;
    const c = this.settings().crop?.geometry;
    if (!c) return null;
    app.begin('Crop');
    const handle = this.cropHandle(stage, p);
    if (handle != null) {
      const r = c.rect;
      return { kind: 'crop-handle', handle, from: n, angle: c.angle || 0, start: [r.x0, r.y0, r.x1, r.y1] };
    }
    const ctr = stage.toScreen({ x: 0.5, y: 0.5 });
    return { kind: 'crop-rotate', angle: c.angle || 0, shown: c.angle || 0, a0: Math.atan2(p.y - ctr.y, p.x - ctr.x), at: p };
  }

  drawCrop(g, stage, gesture) {
    const cp = this.cropPoints(stage);
    if (!cp) return;
    const { pts, handles } = cp;
    // darken outside the box
    g.save();
    g.fillStyle = 'rgba(0,0,0,.58)';
    g.beginPath();
    g.rect(0, 0, stage.overlay.width, stage.overlay.height);
    g.moveTo(pts[0].x, pts[0].y);
    for (const q of pts.slice(1)) g.lineTo(q.x, q.y);
    g.closePath();
    g.fill('evenodd');
    g.restore();
    g.strokeStyle = WHITE;
    g.lineWidth = 1;
    g.beginPath();
    pts.forEach((q, i) => (i ? g.lineTo(q.x, q.y) : g.moveTo(q.x, q.y)));
    g.closePath();
    g.stroke();
    // guides across the (turned) box
    const at = (u, v) => ({ x: pts[0].x + (pts[1].x - pts[0].x) * u + (pts[3].x - pts[0].x) * v, y: pts[0].y + (pts[1].y - pts[0].y) * u + (pts[3].y - pts[0].y) * v });
    g.strokeStyle = 'rgba(255,255,255,.55)';
    g.lineWidth = 0.8;
    const lines = cropGuides(gesture?.kind === 'crop-rotate' ? 'grid' : this.app.ui.cropOverlay);
    for (const [[u0, v0], [u1, v1]] of lines) {
      const a = at(u0, v0), b = at(u1, v1);
      g.beginPath();
      g.moveTo(a.x, a.y);
      g.lineTo(b.x, b.y);
      g.stroke();
    }
    // handles: corners and edges as white bars
    g.fillStyle = WHITE;
    handles.forEach((h, i) => {
      const s = i < 4 ? 12 : 9;
      g.fillRect(h.x - s / 2, h.y - 1.5, s, 3);
      g.fillRect(h.x - 1.5, h.y - s / 2, 3, s);
    });
    // the angle next to the pointer while rotating (`angle_readout`)
    if (gesture?.kind === 'crop-rotate' && gesture.at) label(g, gesture.at, `${gesture.shown.toFixed(2)}°`);
  }

  // ------------------------------------------------------------------ remove (spots)

  spotRadius(stage, size) {
    return size * stage.longUnits().L;
  }

  // Where a spot blends (`feather_band` in detail/retouch.rs): Fill outside its radius, Heal and
  // Clone inside it.
  spotBand(r, feather, fill) {
    const f = Math.min(1, Math.max(0, feather / 100));
    return fill ? [r, r * (1 + 0.3 * f)] : [r * (1 - 0.8 * f), r];
  }

  // The spot (target, or the selected spot's source) under `p`: anywhere along its stroke within
  // its outline, the selected spot's first, then the nearest (`spot_under`).
  spotAt(stage, p) {
    const spots = this.settings().spots || [];
    const active = this.app.state?.tools?.activeSpot;
    let best = null;
    spots.forEach((s, i) => {
      const r = Math.max(8, this.spotBand(this.spotRadius(stage, s.size), s.feather, s.mode === 'fill')[1] + 3);
      const off = s.source_offset;
      const bodies = [[false, s.points || []]];
      if (off && i === active) bodies.push([true, (s.points || []).map((q) => ({ x: q.x + off.x, y: q.y + off.y }))]);
      for (const [source, pts] of bodies) {
        for (const q of pts) {
          const d = dist(stage.toScreen(q), p);
          if (d > r) continue;
          const rank = [i === active ? 0 : 1, d];
          if (!best || rank[0] < best.rank[0] || (rank[0] === best.rank[0] && rank[1] < best.rank[1])) best = { index: i, source, rank };
        }
      }
    });
    return best;
  }

  removeDown(stage, p, n) {
    const app = this.app;
    const hit = this.spotAt(stage, p);
    // a press on a spot selects it on release, or moves it if dragged
    if (hit) return { kind: 'spot-move', index: hit.index, source: hit.source, last: n, start: p, began: false };
    if (!app.ui.removeMode) {
      if (app.state.tools.activeSpot != null) app.run('spot.select', { index: null });
      return null;
    }
    return { kind: 'stroke', points: [n], r: this.spotRadius(stage, app.ui.removeSize) };
  }

  drawSpots(g, stage, gesture) {
    const spots = this.settings().spots || [];
    const active = this.app.state.tools.activeSpot;
    const painting = gesture?.kind === 'stroke';
    spots.forEach((s, i) => {
      const r = this.spotRadius(stage, s.size);
      const [, outer] = this.spotBand(r, s.feather, s.mode === 'fill');
      const sel = i === active;
      // the Tool Overlay: Auto shows spots while the pointer is on the photo and hides them while painting
      const mode = this.app.ui.toolOverlay;
      const show = sel || mode === 'always' || (mode !== 'never' && stage.hover && !painting);
      if (!show) return;
      const tgt = (s.points || []).map((q) => stage.toScreen(q));
      if (!tgt.length) return;
      if (!(gesture?.kind === 'spot-move' && gesture.index === i && gesture.began)) ring(g, tgt, outer + 3, sel ? WHITE : DIM, false);
      const off = s.source_offset;
      if (sel && off) {
        const src = (s.points || []).map((q) => stage.toScreen({ x: q.x + off.x, y: q.y + off.y }));
        ring(g, src, outer + 3, WHITE, true);
        const a = tgt[0], b = src[0];
        const d = dist(a, b) || 1;
        g.strokeStyle = WHITE;
        g.lineWidth = 1;
        g.beginPath();
        g.moveTo(b.x + ((a.x - b.x) / d) * outer, b.y + ((a.y - b.y) / d) * outer);
        g.lineTo(a.x - ((a.x - b.x) / d) * outer, a.y - ((a.y - b.y) / d) * outer);
        g.stroke();
      }
    });
    if (painting) {
      const [, outer] = this.spotBand(gesture.r, this.app.ui.removeFeather, this.app.ui.removeMode === 'fill');
      ring(g, gesture.points.map((q) => stage.toScreen(q)), outer + 3, WHITE, false);
    }
    if (this.app.ui.removeMode && stage.hover && !gesture && !this.spotAt(stage, stage.hover)) {
      const [inner, outer] = this.spotBand(this.spotRadius(stage, this.app.ui.removeSize), this.app.ui.removeFeather, this.app.ui.removeMode === 'fill');
      brushCircles(g, stage.hover, inner, outer + 3);
    }
  }

  // ------------------------------------------------------------------ red eye

  eyeAt(stage, p) {
    const { L } = stage.longUnits();
    const eyes = this.settings().red_eye || [];
    return eyes.findIndex((e) => {
      const c = stage.toScreen(e.center);
      const dx = (p.x - c.x) / Math.max(4, e.rx * L), dy = (p.y - c.y) / Math.max(4, e.ry * L);
      return dx * dx + dy * dy <= 1;
    });
  }

  drawEyes(g, stage, gesture) {
    const { L } = stage.longUnits();
    (this.settings().red_eye || []).forEach((e, i) => {
      const c = stage.toScreen(e.center);
      const sel = i === this.app.ui.eye;
      g.strokeStyle = sel ? WHITE : DIM;
      g.lineWidth = sel ? 1.5 : 1;
      g.beginPath();
      g.ellipse(c.x, c.y, e.rx * L, e.ry * L, 0, 0, Math.PI * 2);
      g.stroke();
      g.beginPath();
      g.moveTo(c.x - 4, c.y);
      g.lineTo(c.x + 4, c.y);
      g.moveTo(c.x, c.y - 4);
      g.lineTo(c.x, c.y + 4);
      g.stroke();
    });
    if (gesture?.kind === 'eye' && stage.hover) {
      const a = gesture.a, b = stage.hover;
      g.strokeStyle = WHITE;
      g.beginPath();
      g.ellipse((a.x + b.x) / 2, (a.y + b.y) / 2, Math.abs(b.x - a.x) / 2, Math.abs(b.y - a.y) / 2, 0, 0, Math.PI * 2);
      g.stroke();
    }
  }

  // ------------------------------------------------------------------ masks
  //
  // As LightCraft's `mask_overlay` (detail/masks.rs): every component of every mask has a pin
  // (click: select its mask; drag: move the component), the selected mask's gradients have
  // handles, a drag inside one of its radial gradients moves that, and a drag anywhere else moves
  // its linear gradient. The brush paints into the selected mask, or a new one. A mask's
  // coordinates are its own: on the photo before lens and perspective corrections (`on_photo`,
  // every mask made now), else on the corrected frame.

  masks() {
    return this.settings().masks || [];
  }

  activeMask() {
    const id = this.app.state?.tools?.activeMask;
    return this.masks().find((m) => m.id === id) || null;
  }

  // (no mask: a new one, which is on the photo)
  onPhoto(m) {
    return !m || !!m.on_photo;
  }

  mScreen(stage, n, m) {
    return stage.maskScreen(n, this.onPhoto(m));
  }

  // A shape's handles on screen, in `moved_shape`'s numbering: radial 1..4 = right, bottom, left,
  // top edge, 5 = rotation; linear 1 = start, 2 = end. (0 is the component's pin.)
  shapeGrips(stage, m, shape) {
    const { lx, ly } = stage.longUnits();
    if (shape.kind === 'radial') {
      const at = this.radialPoint(shape, lx, ly);
      const s = (x, y) => this.mScreen(stage, at(x, y), m);
      return [[1, s(shape.rx, 0)], [2, s(0, shape.ry)], [3, s(-shape.rx, 0)], [4, s(0, -shape.ry)], [5, s(shape.rx + 0.08, 0)]];
    }
    if (shape.kind === 'linear') return [[1, this.mScreen(stage, pt(shape.start), m)], [2, this.mScreen(stage, pt(shape.end), m)]];
    return [];
  }

  // A point of a radial gradient: (x, y) in long-edge units along its own (turned) axes.
  radialPoint(shape, lx, ly) {
    const a = ((shape.angle || 0) * Math.PI) / 180;
    const [sn, co] = [Math.sin(a), Math.cos(a)];
    const c = pt(shape.center);
    return (x, y) => ({ x: c.x + (x * co - y * sn) * lx, y: c.y + (x * sn + y * co) * ly });
  }

  // Everything that can be grabbed: {mask, comp, handle, q}.
  grips(stage) {
    const active = this.app.state?.tools?.activeMask;
    const out = [];
    for (const m of this.masks()) {
      const sel = m.id === active;
      (m.components || []).forEach((c, comp) => {
        if (sel) for (const [handle, q] of this.shapeGrips(stage, m, c.shape)) if (finite(q)) out.push({ mask: m.id, comp, handle, q });
        const at = componentPin(c.shape);
        if (at && this.pinsShown()) {
          const q = this.mScreen(stage, at, m);
          if (finite(q)) out.push({ mask: m.id, comp, handle: 0, q, sel });
        }
      });
    }
    return out;
  }

  pinsShown() {
    // the Tool Overlay: hidden while brushing (Auto), or always (Never)
    const mode = this.app.ui.toolOverlay;
    return mode !== 'never' && !(mode === 'auto' && this.app.stage?.gesture?.tool?.kind === 'stroke');
  }

  // The grip under `p`: the selected mask's first, then the nearest (`grip_gestures`).
  gripAt(stage, p) {
    const active = this.app.state?.tools?.activeMask;
    const r = this.grab();
    let best = null;
    for (const g of this.grips(stage)) {
      const d = dist(g.q, p);
      if (d >= r) continue;
      const rank = [g.mask === active ? 0 : 1, d];
      if (!best || rank[0] < best.rank[0] || (rank[0] === best.rank[0] && rank[1] < best.rank[1])) best = { ...g, rank };
    }
    return best;
  }

  // A press on the selected mask's body: inside one of its radial gradients (that one), else
  // anywhere when its first component is a linear gradient.
  bodyAt(stage, p) {
    const m = this.activeMask();
    if (!m) return null;
    const at = stage.maskNorm(p, this.onPhoto(m));
    if (!at) return null;
    const { lx, ly } = stage.longUnits();
    const comp = (m.components || []).findIndex((c) => radialContains(c.shape, at, lx, ly));
    if (comp >= 0) return { mask: m.id, comp, handle: 0 };
    if (m.components?.[0]?.shape?.kind === 'linear') return { mask: m.id, comp: 0, handle: 0 };
    return null;
  }

  // The pointer on a pin shows that mask's overlay (as LightCraft does).
  hoverPin(stage, p) {
    let id = null;
    if (p && this.kind() === 'masking') {
      const near = this.grips(stage).filter((g) => g.handle === 0 && dist(g.q, p) < 9);
      const active = this.app.state?.tools?.activeMask;
      near.sort((a, b) => (a.mask === active ? 0 : 1) - (b.mask === active ? 0 : 1) || dist(a.q, p) - dist(b.q, p));
      id = near[0]?.mask ?? null;
    }
    if (id !== this.app.maskHover) {
      this.app.maskHover = id;
      this.app.engine.invalidate();
    }
  }

  maskDown(stage, p, e) {
    const app = this.app;
    const m = this.activeMask();
    if (app.ui.tool === 'brush') {
      const n = stage.maskNorm(p, this.onPhoto(m));
      if (!n) return null;
      const g = {
        kind: 'stroke', mask: true, id: m?.id ?? null, onPhoto: this.onPhoto(m), points: [n], pressure: [],
        r: app.ui.brush.size * stage.longUnits().L, shift: !!e.shiftKey, erase: this.erase(e), live: false, sentAt: 0,
        // a mask whose adjustments change the photo shows them while painted; one without (or with
        // the overlay on) shows the stroke tinted (`brush_tool`)
        tinted: !m || app.maskOverlayShown(m),
      };
      this.pressure(g, e);
      app.maskGesture = true;
      return g;
    }
    const grip = this.gripAt(stage, p) || this.bodyAt(stage, p);
    if (!grip) return null;
    const mask = this.masks().find((x) => x.id === grip.mask);
    const shape = mask?.components?.[grip.comp]?.shape;
    if (!shape) return null;
    const onPhoto = this.onPhoto(mask);
    return { kind: 'mask-grip', ...grip, shape, onPhoto, from: stage.maskNorm(p, onPhoto), start: p, began: false };
  }

  gripMove(g, stage, p, e) {
    const app = this.app;
    if (!g.began) {
      if (dist(g.start, p) < DRAG_SLOP) return;
      g.began = true;
      app.maskGesture = true;
      if (g.mask !== app.state.tools.activeMask) app.run('mask.select', { id: g.mask });
      app.begin('Edit Mask');
    }
    const n = stage.maskNorm(p, g.onPhoto);
    if (!n || !g.from) return;
    const shape = movedShape(g.shape, g.handle, { x: n.x - g.from.x, y: n.y - g.from.y }, n, stage.longUnits(), !!e.altKey);
    app.run('mask.update', { id: g.mask, component: g.comp, shape }, { slot: 'mask.update' });
  }

  pressure(g, e) {
    if (this.app.ui.brush.pressure && e.pointerType === 'pen') g.pressure.push(Math.min(1, Math.max(0, e.pressure || 0)));
  }

  brushParams(g, erase) {
    const b = this.app.ui.brush;
    const p = { points: g.points.map((q) => [q.x, q.y]), size: b.size, feather: b.feather, flow: b.flow, density: brushDensity(b), erase, autoMask: !!b.autoMask };
    if (g.pressure.length === g.points.length) p.pressure = g.pressure;
    if (g.id != null) p.id = g.id;
    return p;
  }

  brushMove(g, stage, p, e) {
    const n = stage.maskNorm(p, g.onPhoto);
    const last = g.points[g.points.length - 1];
    // a held pointer records nothing: coverage builds by passes, not time
    if (!n || (last && dist(stage.maskScreen(last, g.onPhoto), p) < 1)) return;
    g.points.push(n);
    this.pressure(g, e);
    if (g.tinted) return;
    // the stroke goes to the photo as it grows, so its effect shows while painting (one undo step)
    const now = performance.now();
    if (g.points.length < 2 || (g.live && now - g.sentAt < LIVE_EVERY)) return;
    const app = this.app;
    if (!g.live) app.begin('Brush');
    const params = { ...this.brushParams(g, this.erase(e)), continue: g.live };
    app.run('mask.brushStroke', params, { slot: 'brush.live', merge: (a, b) => ({ ...b, continue: a.continue && b.continue }) });
    g.live = true;
    g.sentAt = now;
  }

  erase(e) {
    // holding ⌥ (Alt) paints with the other mode
    return !!this.app.ui.brush.erase !== !!e.altKey;
  }

  brushUp(g, e) {
    const app = this.app;
    app.maskGesture = false;
    const params = this.brushParams(g, this.erase(e));
    if (g.live) {
      app.run('mask.brushStroke', { ...params, continue: true }, { slot: 'brush.live', merge: (a, b) => ({ ...b, continue: a.continue && b.continue }) });
      app.end();
      return;
    }
    // a ⇧-click draws a straight line from where the last stroke ended
    params.connect = g.shift && g.points.length === 1;
    app.run('mask.brushStroke', params);
  }

  drawMasks(g, stage, gesture) {
    const app = this.app;
    const m = this.activeMask();
    // a slider at work: no lines, handles or pins over the effect
    const adjusting = app.dragging && !String(app.dragging).startsWith('mask.shape');
    if (!adjusting) {
      const { lx, ly } = stage.longUnits();
      for (const comp of m?.components || []) {
        const s = comp.shape;
        if (s.kind === 'radial') {
          const at = this.radialPoint(s, lx, ly);
          const outline = Array.from({ length: 65 }, (_, i) => {
            const t = (i / 64) * Math.PI * 2;
            return this.mScreen(stage, at(s.rx * Math.cos(t), s.ry * Math.sin(t)), m);
          });
          polyline(g, outline, 'rgba(255,255,255,.9)', 1.5);
          const grips = this.shapeGrips(stage, m, s);
          polyline(g, [grips[0][1], grips[4][1]], 'rgba(255,255,255,.8)', 1);
          grips.forEach(([h, q]) => finite(q) && handle(g, q, h === 5 ? 4 : 5));
        } else if (s.kind === 'linear') {
          const start = pt(s.start), end = pt(s.end);
          for (const [through, alpha] of [[start, 0.9], [end, 0.45]]) {
            for (const run of this.linearGuide(stage, m, start, end, through)) polyline(g, run, `rgba(255,255,255,${alpha})`, 1);
          }
          for (const [, q] of this.shapeGrips(stage, m, s)) if (finite(q)) handle(g, q, 5);
        }
      }
      if (this.pinsShown()) {
        for (const grip of this.grips(stage).filter((x) => x.handle === 0)) {
          g.fillStyle = grip.sel ? 'rgba(1,101,221,1)' : 'rgba(40,40,40,.85)';
          g.strokeStyle = WHITE;
          g.lineWidth = 1.5;
          g.beginPath();
          g.arc(grip.q.x, grip.q.y, 6, 0, Math.PI * 2);
          g.fill();
          g.stroke();
        }
      }
    }
    if (gesture?.kind === 'stroke' && gesture.mask && gesture.tinted) {
      const b = app.ui.brush;
      g.save();
      // (Density caps what the stroke covers, however much flow builds up)
      g.globalAlpha = 0.5 * Math.min(1, Math.max(0.15, Math.min(b.flow, brushDensity(b)) / 100));
      g.strokeStyle = gesture.erase ? 'rgba(255,255,255,1)' : 'rgb(230,30,40)';
      g.lineWidth = gesture.r * 2 * (1 - 0.5 * (b.feather / 100));
      g.lineCap = 'round';
      g.lineJoin = 'round';
      g.beginPath();
      const pts = gesture.points.map((q) => stage.maskScreen(q, gesture.onPhoto)).filter(finite);
      pts.forEach((q, i) => (i ? g.lineTo(q.x, q.y) : g.moveTo(q.x, q.y)));
      if (pts.length === 1) g.lineTo(pts[0].x + 0.1, pts[0].y);
      g.stroke();
      g.restore();
    }
    if (app.ui.tool === 'brush' && stage.hover && stage.onAfter(stage.hover)) {
      const r = app.ui.brush.size * stage.longUnits().L;
      brushCircles(g, stage.hover, r * Math.max(0.05, 1 - app.ui.brush.feather / 100), r);
    }
  }

  // A linear gradient's guide through `through` (its start or end), at right angles to it: a
  // straight line, or through a lens / perspective warp, sampled (`linear_guide`).
  linearGuide(stage, m, start, end, through) {
    const { lx, ly } = stage.longUnits();
    const d = [(end.x - start.x) / lx, (end.y - start.y) / ly];
    const len = Math.hypot(d[0], d[1]);
    if (!(len > 1e-12)) return [];
    const perp = [(-d[1] / len) * lx, (d[0] / len) * ly];
    if (!stage.warped(this.onPhoto(m))) {
      const a = stage.toScreen(through), b = stage.toScreen({ x: through.x + perp[0], y: through.y + perp[1] });
      const l = dist(a, b) || 1;
      const k = 4000 / l;
      return [[{ x: a.x - (b.x - a.x) * k, y: a.y - (b.y - a.y) * k }, { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k }]];
    }
    const pp = perp[0] * perp[0] + perp[1] * perp[1];
    const ts = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([x, y]) => ((x - through.x) * perp[0] + (y - through.y) * perp[1]) / pp);
    let lo = Math.min(...ts), hi = Math.max(...ts);
    const pad = 0.1 * (hi - lo);
    lo -= pad;
    hi += pad;
    const steps = Math.max(48, Math.min(256, Math.ceil((hi - lo) * 16)));
    const runs = [];
    let cur = [];
    for (let i = 0; i <= steps; i++) {
      const t = lo + ((hi - lo) * i) / steps;
      const q = this.mScreen(stage, { x: through.x + perp[0] * t, y: through.y + perp[1] * t }, m);
      if (finite(q)) cur.push(q);
      else if (cur.length) {
        if (cur.length > 1) runs.push(cur);
        cur = [];
      }
    }
    if (cur.length > 1) runs.push(cur);
    return runs;
  }

  // A gradient being drawn (`draw_gradient` in detail/masks.rs): once the pointer has moved, the
  // gradient is made where `drawn_linear` / `drawn_radial` put it, the tool is put down, and the
  // rest of the drag goes on drawing it, all one undo step. ⇧ and ⌥ as in Lightroom Classic.
  drawMove(g, stage, p, e) {
    const app = this.app;
    const b = stage.maskNorm(p, g.onPhoto);
    if (!b || !g.a) return;
    if (!g.made) {
      if (dist(g.start, p) < 2) return;
      g.made = 'pending';
      app.setUi({ tool: '' });
      app.begin(g.op ? 'Edit Mask' : 'Add Mask');
      const params = { kind: g.shape, ...this.drawnShape(g, stage, b, e) };
      if (g.op) params.op = g.op;
      app.run(g.op ? 'mask.addComponent' : 'mask.add', params).then(() => {
        const m = this.activeMask();
        g.made = m ? { id: m.id, comp: (m.components?.length ?? 1) - 1 } : null;
        if (g.made && g.next) this.drawMove(g, stage, g.next.p, g.next.e);
        if (g.ending || !g.made) app.end();
      }).catch(() => {
        g.made = null;
        app.end();
      });
      return;
    }
    if (g.made === 'pending') {
      g.next = { p, e: { altKey: e.altKey, shiftKey: e.shiftKey } };
      return;
    }
    const shape = { ...currentMaskShape(app, g.made.id, g.made.comp) };
    const d = this.drawnShape(g, stage, b, e);
    if (g.shape === 'linear') Object.assign(shape, { start: { x: d.start[0], y: d.start[1] }, end: { x: d.end[0], y: d.end[1] } });
    else Object.assign(shape, { center: { x: d.center[0], y: d.center[1] }, rx: d.rx, ry: d.ry });
    app.run('mask.update', { id: g.made.id, component: g.made.comp, shape }, { slot: 'mask.draw' });
  }

  // `drawn_linear` / `drawn_radial`: from where the drag began (`g.a`) to `b`, in the mask's
  // coordinates. Linear: from a (full effect) to b; ⇧ keeps it level or upright, ⌥ draws it out
  // both ways. Radial: an upright ellipse centred on a with a corner at b; ⌥ puts them at opposite
  // corners, ⇧ makes it a circle.
  drawnShape(g, stage, b, e) {
    const a = g.a;
    const { lx, ly } = stage.longUnits();
    if (g.shape === 'linear') {
      const end = { ...b };
      if (e.shiftKey) {
        if (Math.abs((b.x - a.x) / lx) >= Math.abs((b.y - a.y) / ly)) end.y = a.y;
        else end.x = a.x;
      }
      const start = e.altKey ? { x: 2 * a.x - end.x, y: 2 * a.y - end.y } : a;
      return { start: [start.x, start.y], end: [end.x, end.y] };
    }
    let dx = (b.x - a.x) / lx, dy = (b.y - a.y) / ly;
    if (e.shiftKey) {
      const side = Math.max(Math.abs(dx), Math.abs(dy));
      dx = Math.sign(dx || 1) * side;
      dy = Math.sign(dy || 1) * side;
    }
    if (e.altKey) return { center: [a.x + (dx / 2) * lx, a.y + (dy / 2) * ly], rx: Math.max(0.01, Math.abs(dx / 2)), ry: Math.max(0.01, Math.abs(dy / 2)) };
    return { center: [a.x, a.y], rx: Math.max(0.01, Math.abs(dx)), ry: Math.max(0.01, Math.abs(dy)) };
  }

  // The colours of the rectangle between normalized points `a` and `b` (`sample_color_area`).
  sampleArea(a, b, add) {
    const app = this.app;
    const component = colorRangeComponent(app);
    app.run('mask.sampleColor', { x: a.x, y: a.y, x2: b.x, y2: b.y, add, ...(component != null ? { component } : {}) }).then((v) => {
      if (v?.added === 0) app.toast(app.t(v.leftOut ? 'The new colours are too small here: click them or drag a tighter area' : 'These colours are already sampled'));
      else if (v?.full) app.toast(app.t('The colour range is now full (64 samples): some colours were left out'));
    }).catch(() => {});
  }

  // ------------------------------------------------------------------ drawing

  draw(g, stage) {
    if (this.app.ui.fullscreen) return;
    this.drawWbLoupe(g, stage);
    const gesture = stage.gesture?.tool;
    if (gesture?.kind === 'pick' && gesture.area && dist(gesture.start, gesture.at) > 2) {
      // the rectangle being drawn: a light line on a dark casing
      const x = Math.min(gesture.start.x, gesture.at.x), y = Math.min(gesture.start.y, gesture.at.y);
      const w = Math.abs(gesture.at.x - gesture.start.x), h = Math.abs(gesture.at.y - gesture.start.y);
      g.save();
      g.lineWidth = 3;
      g.strokeStyle = 'rgba(0,0,0,.55)';
      g.strokeRect(x, y, w, h);
      g.lineWidth = 1.5;
      g.strokeStyle = '#fff';
      g.strokeRect(x, y, w, h);
      g.restore();
    }
    switch (this.app.ui.panel) {
      case 'crop':
        this.drawCrop(g, stage, gesture);
        break;
      case 'remove':
        this.drawSpots(g, stage, gesture);
        break;
      case 'masking':
        this.drawMasks(g, stage, gesture);
        break;
      case 'redeye':
        this.drawEyes(g, stage, gesture);
        break;
    }
  }
}

// A mask component's shape as the state has it.
function currentMaskShape(app, id, comp) {
  return (app.state.settings.masks || []).find((m) => m.id === id)?.components?.[comp]?.shape || {};
}

// Where a mask component's pin sits (`component_pin`): a radial gradient's centre, a linear
// one's middle, a brush's first painted point.
function componentPin(shape) {
  if (shape?.kind === 'radial') return pt(shape.center);
  if (shape?.kind === 'linear') return mid(pt(shape.start), pt(shape.end));
  if (shape?.kind === 'brush') {
    const s = (shape.strokes || []).find((x) => !x.erase && x.points?.length);
    return s ? pt(s.points[0]) : null;
  }
  return null;
}

// Whether `at` is inside a radial gradient's ellipse (feather and inversion aside).
function radialContains(shape, at, lx, ly) {
  if (shape?.kind !== 'radial' || !(shape.rx > 0) || !(shape.ry > 0)) return false;
  const c = pt(shape.center);
  const dx = (at.x - c.x) / lx, dy = (at.y - c.y) / ly;
  const a = ((shape.angle || 0) * Math.PI) / 180;
  const [s, co] = [Math.sin(a), Math.cos(a)];
  const x = (dx * co + dy * s) / shape.rx, y = (-dx * s + dy * co) / shape.ry;
  return x * x + y * y <= 1;
}

// `moved_shape` (detail/masks.rs): `shape` with grip `handle` dragged by `dn` to `at` (the mask's
// coordinates); 0 moves the whole component.
function movedShape(shape, handle, dn, at, { lx, ly }, alt) {
  const mv = (p) => ({ x: pt(p).x + dn.x, y: pt(p).y + dn.y });
  if (shape.kind === 'radial') {
    const c = pt(shape.center);
    const dx = (at.x - c.x) / lx, dy = (at.y - c.y) / ly;
    const a = ((shape.angle || 0) * Math.PI) / 180;
    const [s, co] = [Math.sin(a), Math.cos(a)];
    if (handle === 1 || handle === 3) {
      const rx = Math.max(0.01, Math.abs(dx * co + dy * s));
      let ry = alt ? shape.ry * (rx / Math.max(0.01, shape.rx)) : shape.ry;
      if (Math.abs(rx - ry) / Math.max(rx, ry) < 0.05) ry = rx;
      return { ...shape, rx, ry };
    }
    if (handle === 2 || handle === 4) {
      const ry = Math.max(0.01, Math.abs(-dx * s + dy * co));
      let rx = alt ? shape.rx * (ry / Math.max(0.01, shape.ry)) : shape.rx;
      if (Math.abs(rx - ry) / Math.max(rx, ry) < 0.05) rx = ry;
      return { ...shape, rx, ry };
    }
    if (handle === 5) return { ...shape, angle: (Math.atan2(dy, dx) * 180) / Math.PI };
    return { ...shape, center: mv(c) };
  }
  if (shape.kind === 'linear') {
    if (handle === 1) return { ...shape, start: at };
    if (handle === 2) return { ...shape, end: at };
    return { ...shape, start: mv(shape.start), end: mv(shape.end) };
  }
  if (shape.kind === 'brush') return { ...shape, strokes: (shape.strokes || []).map((st) => ({ ...st, points: (st.points || []).map(mv) })) };
  return shape;
}

// A point turned into the crop's straightened frame (`to_straight` in detail/crop.rs).
function straight(n, angleDeg, frame) {
  const w = frame?.map?.ow || 1, h = frame?.map?.oh || 1;
  const a = (angleDeg * Math.PI) / 180;
  const [s, c] = [Math.sin(a), Math.cos(a)];
  const x = n.x * w - w / 2, y = n.y * h - h / 2;
  return { x: (w / 2 + x * c - y * s) / w, y: (h / 2 + x * s + y * c) / h };
}

// The crop overlay's lines in the box's own (u, v) coordinates.
function cropGuides(kind) {
  const L = [];
  const v = (u) => L.push([[u, 0], [u, 1]]);
  const h = (w) => L.push([[0, w], [1, w]]);
  switch (kind) {
    case 'grid':
      for (let i = 1; i < 8; i++) {
        v(i / 8);
        h(i / 8);
      }
      break;
    case 'golden': {
      const g = 0.382;
      [g, 1 - g].forEach((x) => (v(x), h(x)));
      break;
    }
    case 'diagonal':
      L.push([[0, 0], [1, 1]], [[1, 0], [0, 1]]);
      break;
    case 'none':
      break;
    default:
      [1 / 3, 2 / 3].forEach((x) => (v(x), h(x)));
  }
  return L;
}

function polyline(g, pts, color, width) {
  g.strokeStyle = color;
  g.lineWidth = width;
  g.beginPath();
  let pen = false;
  for (const q of pts) {
    if (!finite(q)) {
      pen = false;
      continue;
    }
    if (pen) g.lineTo(q.x, q.y);
    else g.moveTo(q.x, q.y);
    pen = true;
  }
  g.stroke();
}

function handle(g, q, r) {
  g.fillStyle = 'rgba(0,0,0,.35)';
  g.strokeStyle = WHITE;
  g.lineWidth = 1.5;
  g.beginPath();
  g.arc(q.x, q.y, r, 0, Math.PI * 2);
  g.fill();
  g.stroke();
}

// Discs of radius `r` at `pts`, outlined (a spot's target or, dashed, its source).
function ring(g, pts, r, color, dashed) {
  g.save();
  g.setLineDash(dashed ? [6, 4] : []);
  for (const [c, w] of [[SHADOW, 2.5], [color, 1.25]]) {
    g.strokeStyle = c;
    g.lineWidth = w;
    if (pts.length === 1) {
      g.beginPath();
      g.arc(pts[0].x, pts[0].y, r, 0, Math.PI * 2);
      g.stroke();
    } else {
      g.lineCap = 'round';
      g.lineJoin = 'round';
      g.beginPath();
      pts.forEach((q, i) => (i ? g.lineTo(q.x, q.y) : g.moveTo(q.x, q.y)));
      g.lineWidth = r * 2 + w;
      g.globalAlpha = 0.25;
      g.stroke();
      g.globalAlpha = 1;
    }
  }
  g.restore();
}

// The brush cursor (`brush_circles`): solid at the outer edge, faint where the blend is full.
function brushCircles(g, at, inner, outer) {
  for (const [rr, col] of [[outer, WHITE], [Math.max(1, inner), 'rgba(255,255,255,.55)']]) {
    g.strokeStyle = SHADOW;
    g.lineWidth = 2;
    g.beginPath();
    g.arc(at.x, at.y, rr, 0, Math.PI * 2);
    g.stroke();
    g.strokeStyle = col;
    g.lineWidth = 1;
    g.stroke();
  }
}

// A small dark label next to the pointer (the crop angle).
function label(g, at, text) {
  g.save();
  g.font = '12px system-ui, sans-serif';
  const w = g.measureText(text).width + 14;
  const x = at.x + 16, y = at.y + 14;
  g.fillStyle = 'rgba(30,30,30,.85)';
  g.fillRect(x, y, w, 22);
  g.fillStyle = '#fff';
  g.textBaseline = 'middle';
  g.fillText(text, x + 7, y + 11);
  g.restore();
}
