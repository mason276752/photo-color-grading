// The tools that work on the photo itself, as LightCraft's loupe has them
// (`lightcraft/crates/ui-egui/src/panels/detail.rs` and `detail/{crop,retouch,masks}.rs`):
// crop handles and rotation, the Remove brush and its spots, mask handles and the mask brush, red
// eye ellipses, the white balance / point colour / colour range pickers, and the targeted
// adjustment (drag up or down on the photo). Every change is a LightCraft command; a drag is one
// undo step (`develop.beginInteraction` … `develop.endInteraction`).

const WHITE = 'rgba(255,255,255,.95)';
const DIM = 'rgba(255,255,255,.55)';
const SHADOW = 'rgba(0,0,0,.45)';
const HANDLE = 12;

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const pt = (p) => ({ x: p.x ?? p[0], y: p.y ?? p[1] });

export class Tools {
  constructor(app) {
    this.app = app;
  }

  // The tool the pointer drives now, by panel and the picked tool (`app.ui.tool`).
  kind() {
    const { panel, tool } = this.app.ui;
    if (tool.startsWith('tat:')) return 'tat';
    if (tool === 'wbPicker' || tool === 'pointColor' || tool === 'colorRange') return 'pick';
    if (panel === 'crop') return 'crop';
    if (panel === 'remove') return 'remove';
    if (panel === 'masking') return 'masking';
    if (panel === 'redeye') return 'redeye';
    return null;
  }

  wantsDoubleClick() {
    return this.kind() === 'crop';
  }

  settings() {
    return this.app.state?.settings || {};
  }

  cursor(stage, p) {
    const k = this.kind();
    if (k === 'tat') return 'ns-resize';
    if (k === 'pick' || k === 'redeye') return 'crosshair';
    if (k === 'remove' && this.app.ui.removeMode) return 'none';
    if (k === 'masking' && this.app.ui.tool === 'brush') return 'none';
    if (k === 'masking' && (this.app.ui.tool === 'linear' || this.app.ui.tool === 'radial')) return 'crosshair';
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
    const n = stage.toNorm(p);
    if (!n) return null;
    switch (this.kind()) {
      case 'tat': {
        app.begin('Targeted Adjustment');
        return { kind: 'tat', at: n, acc: 0, last: p };
      }
      case 'pick':
        return { kind: 'pick', start: p, n };
      case 'crop':
        return this.cropDown(stage, p, n, e);
      case 'remove':
        return this.removeDown(stage, p, n);
      case 'masking':
        return this.maskDown(stage, p, n, e);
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
        const angle = this.settings().crop?.geometry?.angle || 0;
        const f = stage.frame();
        const from = straight(g.from, angle, f), to = straight(n, angle, f);
        app.run('crop.drag', { handle: g.handle, from: [from.x, from.y], to: [to.x, to.y], start: g.start, keepRatio: !!e.shiftKey }, { slot: 'crop.drag' });
        return;
      }
      case 'crop-rotate': {
        const c = stage.toScreen({ x: 0.5, y: 0.5 });
        const a = Math.atan2(p.y - c.y, p.x - c.x);
        const angle = Math.max(-45, Math.min(45, g.angle + ((a - g.a0) * 180) / Math.PI));
        g.shown = Math.round(angle * 100) / 100;
        app.run('crop.straighten', { angle: g.shown }, { slot: 'crop.straighten' });
        return;
      }
      case 'stroke': {
        const last = stage.toScreen(g.points[g.points.length - 1]);
        if (dist(last, p) >= Math.max(2, g.r / 4)) g.points.push(n);
        return;
      }
      case 'spot-move': {
        const d = [n.x - g.last.x, n.y - g.last.y];
        g.last = n;
        const key = g.source ? 'moveSource' : 'move';
        app.run('spot.update', { index: g.index, [key]: d }, { slot: 'spot.move', merge: (a, b) => ({ ...b, [key]: [a[key][0] + b[key][0], a[key][1] + b[key][1]] }) });
        return;
      }
      case 'mask-handle':
        this.maskHandleMove(g, stage, n, e);
        return;
      case 'mask-new':
        this.maskNewMove(g, stage, n);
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
      case 'pick': {
        if (dist(g.start, p) > 6 || !n) return;
        const tool = app.ui.tool;
        if (tool === 'wbPicker') {
          app.run('develop.wbPick', { x: n.x, y: n.y });
          app.setUi({ tool: '' });
        } else if (tool === 'pointColor') {
          app.run('pointColor.pick', { x: n.x, y: n.y }).then((r) => app.setUi({ pointColor: r?.index ?? 0 }));
          app.setUi({ tool: '' });
        } else if (tool === 'colorRange') {
          app.run('mask.sampleColor', { x: n.x, y: n.y, add: !!e.shiftKey });
        }
        return;
      }
      case 'crop-handle':
      case 'crop-rotate':
      case 'spot-move':
      case 'mask-handle':
        app.end();
        return;
      case 'mask-new':
        app.end();
        app.setUi({ tool: '' });
        return;
      case 'stroke': {
        const pts = g.points.map((q) => [q.x, q.y]);
        if (g.mask) {
          const b = app.ui.brush;
          app.run('mask.brushStroke', { points: pts, size: b.size, feather: b.feather, flow: b.flow, erase: b.erase !== !!e.altKey });
        } else {
          const u = app.ui;
          app.run('spot.add', { mode: u.removeMode, points: pts, size: u.removeSize, feather: u.removeFeather, opacity: u.removeOpacity });
        }
        return;
      }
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

  cancel(g) {
    if (['tat', 'crop-handle', 'crop-rotate', 'spot-move', 'mask-handle', 'mask-new'].includes(g.kind)) this.app.end();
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
    const i = cp.handles.findIndex((h) => dist(h, p) < HANDLE + 2);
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
      return { kind: 'crop-handle', handle, from: n, start: [r.x0, r.y0, r.x1, r.y1] };
    }
    const ctr = stage.toScreen({ x: 0.5, y: 0.5 });
    return { kind: 'crop-rotate', angle: c.angle || 0, a0: Math.atan2(p.y - ctr.y, p.x - ctr.x) };
  }

  drawCrop(g, stage) {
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
    const lines = cropGuides(this.app.ui.cropOverlay);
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
  }

  // ------------------------------------------------------------------ remove (spots)

  spotRadius(stage, size) {
    return size * stage.longUnits().L;
  }

  spotAt(stage, p) {
    const spots = this.settings().spots || [];
    for (let i = spots.length - 1; i >= 0; i--) {
      const s = spots[i];
      const r = Math.max(6, this.spotRadius(stage, s.size));
      const off = s.source_offset || { x: 0, y: 0 };
      for (const q of s.points || []) {
        if (dist(stage.toScreen(q), p) <= r) return { index: i, source: false };
        if (dist(stage.toScreen({ x: q.x + off.x, y: q.y + off.y }), p) <= r) return { index: i, source: true };
      }
    }
    return null;
  }

  removeDown(stage, p, n) {
    const app = this.app;
    const hit = this.spotAt(stage, p);
    if (hit) {
      if (app.state.tools.activeSpot !== hit.index) app.run('spot.select', { index: hit.index });
      app.begin('Edit Spot');
      return { kind: 'spot-move', index: hit.index, source: hit.source, last: n };
    }
    if (!app.ui.removeMode) {
      if (app.state.tools.activeSpot != null) app.run('spot.select', { index: null });
      return null;
    }
    return { kind: 'stroke', points: [n], r: this.spotRadius(stage, app.ui.removeSize) };
  }

  drawSpots(g, stage, gesture) {
    const spots = this.settings().spots || [];
    const active = this.app.state.tools.activeSpot;
    spots.forEach((s, i) => {
      const r = this.spotRadius(stage, s.size);
      const sel = i === active;
      const off = s.source_offset || { x: 0, y: 0 };
      const tgt = (s.points || []).map((q) => stage.toScreen(q));
      const src = (s.points || []).map((q) => stage.toScreen({ x: q.x + off.x, y: q.y + off.y }));
      if (!tgt.length) return;
      const show = sel || this.app.ui.toolOverlay === 'always' || stage.hover;
      if (!show) return;
      ring(g, tgt, r, sel ? WHITE : DIM, false);
      if (s.mode !== 'remove' && s.mode !== 'fill') {
        ring(g, src, r, sel ? WHITE : DIM, true);
        if (sel) {
          const a = tgt[0], b = src[0];
          const d = dist(a, b) || 1;
          g.strokeStyle = WHITE;
          g.beginPath();
          g.moveTo(a.x + ((b.x - a.x) / d) * r, a.y + ((b.y - a.y) / d) * r);
          g.lineTo(b.x - ((b.x - a.x) / d) * r, b.y - ((b.y - a.y) / d) * r);
          g.stroke();
        }
      }
    });
    if (gesture?.kind === 'stroke' && !gesture.mask) ring(g, gesture.points.map((q) => stage.toScreen(q)), gesture.r, WHITE, false);
    if (this.app.ui.removeMode && stage.hover && !gesture) brushCircle(g, stage.hover, this.spotRadius(stage, this.app.ui.removeSize), this.app.ui.removeFeather);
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

  activeMask() {
    const id = this.app.state?.tools?.activeMask;
    return (this.settings().masks || []).find((m) => m.id === id) || null;
  }

  // A shape's handles on screen: radial 0 = centre, 1..4 = right, bottom, left, top, 5 = rotation;
  // linear 0 = middle, 1 = start, 2 = end (the numbering of `moved_shape` in detail/masks.rs).
  shapeHandles(stage, shape) {
    const { lx, ly } = stage.longUnits();
    if (shape.kind === 'radial') {
      const a = ((shape.angle || 0) * Math.PI) / 180;
      const [s, co] = [Math.sin(a), Math.cos(a)];
      const at = (x, y) => stage.toScreen({ x: shape.center.x + (x * co - y * s) * lx, y: shape.center.y + (x * s + y * co) * ly });
      const hs = [stage.toScreen(shape.center), at(shape.rx, 0), at(0, shape.ry), at(-shape.rx, 0), at(0, -shape.ry), at(shape.rx + 0.08, 0)];
      const outline = Array.from({ length: 65 }, (_, i) => {
        const t = (i / 64) * Math.PI * 2;
        return at(shape.rx * Math.cos(t), shape.ry * Math.sin(t));
      });
      return { handles: hs, outline };
    }
    if (shape.kind === 'linear') {
      const a = stage.toScreen(shape.start), b = stage.toScreen(shape.end);
      return { handles: [mid(a, b), a, b], a, b };
    }
    return null;
  }

  maskDown(stage, p, n) {
    const app = this.app;
    const m = this.activeMask();
    const tool = app.ui.tool;
    if (m && tool === 'brush') {
      return { kind: 'stroke', mask: true, points: [n], r: app.ui.brush.size * stage.longUnits().L };
    }
    if (m && (tool === 'linear' || tool === 'radial')) {
      const shape = m.components?.[0]?.shape || {};
      app.begin(tool === 'linear' ? 'Linear Gradient' : 'Radial Gradient');
      return { kind: 'mask-new', id: m.id, tool, from: n, shape };
    }
    if (m) {
      for (const [ci, comp] of (m.components || []).entries()) {
        const h = this.shapeHandles(stage, comp.shape);
        if (!h) continue;
        let i = h.handles.findIndex((q, k) => k > 0 && dist(q, p) < HANDLE);
        if (i < 0 && dist(h.handles[0], p) < HANDLE + 4) i = 0;
        if (i >= 0) {
          app.begin('Edit Mask');
          return { kind: 'mask-handle', id: m.id, component: ci, handle: i, shape: comp.shape, from: n };
        }
      }
    }
    // a pin selects its mask
    const pin = this.maskPinAt(stage, p);
    if (pin != null && pin !== m?.id) app.run('mask.select', { id: pin });
    return null;
  }

  maskPins(stage) {
    return (this.settings().masks || []).map((m) => {
      const s = m.components?.[0]?.shape;
      let at = null;
      if (s?.kind === 'radial') at = s.center;
      else if (s?.kind === 'linear') at = mid(s.start, s.end);
      else if (s?.kind === 'brush') at = s.strokes?.[0]?.points?.[0];
      return at ? { id: m.id, q: stage.toScreen(at) } : null;
    }).filter(Boolean);
  }

  maskPinAt(stage, p) {
    return this.maskPins(stage).find((pin) => dist(pin.q, p) < HANDLE)?.id ?? null;
  }

  maskNewMove(g, stage, n) {
    const { lx, ly } = stage.longUnits();
    let shape;
    if (g.tool === 'linear') shape = { kind: 'linear', start: g.from, end: n };
    else {
      const r = Math.max(0.01, Math.hypot((n.x - g.from.x) / lx, (n.y - g.from.y) / ly));
      shape = { kind: 'radial', center: g.from, rx: r, ry: r, angle: 0, feather: g.shape.feather ?? 50, invert: g.shape.invert ?? false };
    }
    this.app.run('mask.update', { id: g.id, component: 0, shape }, { slot: 'mask.update' });
  }

  // `moved_shape` (crates/ui-egui/src/panels/detail/masks.rs): a handle moved to `n`.
  maskHandleMove(g, stage, n, e) {
    const s = g.shape;
    const d = { x: n.x - g.from.x, y: n.y - g.from.y };
    const mv = (q) => ({ x: q.x + d.x, y: q.y + d.y });
    let shape = s;
    if (s.kind === 'radial') {
      const { lx, ly } = stage.longUnits();
      const dx = (n.x - s.center.x) / lx, dy = (n.y - s.center.y) / ly;
      const a = ((s.angle || 0) * Math.PI) / 180;
      const [sn, co] = [Math.sin(a), Math.cos(a)];
      if (g.handle === 1 || g.handle === 3) {
        const rx = Math.max(0.01, Math.abs(dx * co + dy * sn));
        let ry = e.altKey ? s.ry * (rx / Math.max(0.01, s.rx)) : s.ry;
        if (Math.abs(rx - ry) / Math.max(rx, ry) < 0.05) ry = rx;
        shape = { ...s, rx, ry };
      } else if (g.handle === 2 || g.handle === 4) {
        const ry = Math.max(0.01, Math.abs(-dx * sn + dy * co));
        let rx = e.altKey ? s.rx * (ry / Math.max(0.01, s.ry)) : s.rx;
        if (Math.abs(rx - ry) / Math.max(rx, ry) < 0.05) rx = ry;
        shape = { ...s, rx, ry };
      } else if (g.handle === 5) {
        shape = { ...s, angle: (Math.atan2(dy, dx) * 180) / Math.PI };
      } else shape = { ...s, center: mv(s.center) };
    } else if (s.kind === 'linear') {
      if (g.handle === 1) shape = { ...s, start: n };
      else if (g.handle === 2) shape = { ...s, end: n };
      else shape = { ...s, start: mv(s.start), end: mv(s.end) };
    }
    this.app.run('mask.update', { id: g.id, component: g.component, shape }, { slot: 'mask.update' });
  }

  drawMasks(g, stage, gesture) {
    const app = this.app;
    const m = this.activeMask();
    const adjusting = app.dragging && !String(app.dragging).startsWith('mask.shape');
    if (!adjusting) {
      for (const pin of this.maskPins(stage)) {
        g.fillStyle = pin.id === m?.id ? 'rgba(1,101,221,1)' : 'rgba(40,40,40,.8)';
        g.strokeStyle = WHITE;
        g.lineWidth = 1.5;
        g.beginPath();
        g.arc(pin.q.x, pin.q.y, 6, 0, Math.PI * 2);
        g.fill();
        g.stroke();
      }
      for (const comp of m?.components || []) {
        const h = this.shapeHandles(stage, comp.shape);
        if (!h) continue;
        g.strokeStyle = WHITE;
        g.lineWidth = 1.5;
        if (comp.shape.kind === 'radial') {
          g.beginPath();
          h.outline.forEach((q, i) => (i ? g.lineTo(q.x, q.y) : g.moveTo(q.x, q.y)));
          g.stroke();
          g.lineWidth = 1;
          g.beginPath();
          g.moveTo(h.handles[1].x, h.handles[1].y);
          g.lineTo(h.handles[5].x, h.handles[5].y);
          g.stroke();
          h.handles.slice(1).forEach((q) => circle(g, q, 5));
        } else {
          // the guides at right angles through start and end
          const { a, b } = h;
          const len = dist(a, b) || 1;
          const px = (-(b.y - a.y) / len) * 3000, py = ((b.x - a.x) / len) * 3000;
          for (const [q, alpha] of [[a, 0.9], [b, 0.45]]) {
            g.strokeStyle = `rgba(255,255,255,${alpha})`;
            g.lineWidth = 1;
            g.beginPath();
            g.moveTo(q.x - px, q.y - py);
            g.lineTo(q.x + px, q.y + py);
            g.stroke();
          }
          circle(g, a, 5);
          circle(g, b, 5);
        }
      }
    }
    if (gesture?.kind === 'stroke' && gesture.mask) {
      g.strokeStyle = 'rgba(224,32,48,.7)';
      g.lineWidth = gesture.r * 2;
      g.lineCap = 'round';
      g.lineJoin = 'round';
      g.beginPath();
      gesture.points.map((q) => stage.toScreen(q)).forEach((q, i) => (i ? g.lineTo(q.x, q.y) : g.moveTo(q.x, q.y)));
      if (gesture.points.length === 1) {
        const q = stage.toScreen(gesture.points[0]);
        g.lineTo(q.x + 0.1, q.y);
      }
      g.stroke();
      g.lineCap = 'butt';
    }
    if (app.ui.tool === 'brush' && m && stage.hover && !gesture) brushCircle(g, stage.hover, app.ui.brush.size * stage.longUnits().L, app.ui.brush.feather);
  }

  // ------------------------------------------------------------------ drawing

  draw(g, stage) {
    const gesture = stage.gesture?.tool;
    switch (this.app.ui.panel) {
      case 'crop':
        this.drawCrop(g, stage);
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

function circle(g, q, r) {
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

// The brush cursor: the outer edge, and faintly where the feather starts.
function brushCircle(g, at, r, feather) {
  const inner = r * (1 - 0.8 * Math.min(1, Math.max(0, feather / 100)));
  for (const [rr, col] of [[r, WHITE], [Math.max(1, inner), 'rgba(255,255,255,.5)']]) {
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
