// Point Color's block (`lightcraft/crates/ui-egui/src/panels/edit/mixer.rs` `point_color_block`),
// for the photo (Color Mixer ▸ Point Color) and for a mask (its Point Color group): the eyedropper
// and the sample swatches, then the selected sample's field (`edit/point_color_field.rs`): hue shift
// across and saturation shift up, painted with the colour the render makes of the sample at each
// pair; a luminance strip beside it, and the Sampled and Shifted colours under it. Then the
// sliders, Range, (the photo's) Visualize range, and Delete. The colours come from LightCraft's
// own maths (`host.pointColorField`), so the field shows what the render does.

import { checkbox, el, iconButton, row, subTitle, textButton } from '../widgets.js';
import { controlSlider, oklch, plainSlider } from './common.js';

const MAX = 8;
const FIELD = { n: 24, bands: 48 };

// What the block edits: the photo's samples (`develop.set` on `pointColor.i.*`) or a mask's
// (`mask.pointColor.*`).
function target(app, mask) {
  if (mask == null) {
    return {
      tool: 'pointColor',
      prefix: 'pointColor',
      samples: (s) => s.settings.point_colors || [],
      sel: () => app.ui.pointColor,
      select: (i) => app.setUi({ pointColor: i }),
      set: (i, values, opts) => app.run('develop.set', { values: Object.fromEntries(Object.entries(values).map(([k, v]) => [`pointColor.${i}.${k}`, v])) }, opts),
      del: (i) => app.run('pointColor.delete', { index: i }),
    };
  }
  return {
    tool: 'maskPointColor',
    prefix: 'maskPointColor',
    samples: (s) => (s.settings.masks || []).find((m) => m.id === mask)?.point_colors || [],
    sel: () => app.ui.maskPointColor ?? 0,
    select: (i) => app.setUi({ maskPointColor: i }),
    set: (i, values, opts) => app.run('mask.pointColor.set', { id: mask, index: i, ...values }, opts),
    del: (i) => app.run('mask.pointColor.delete', { id: mask, index: i }),
  };
}

// The sample's fields as the sliders name them, and their settings JSON keys.
const KEYS = { hueShift: 'hue_shift', satShift: 'sat_shift', lumShift: 'lum_shift', variance: 'variance', range: 'range', hueRange: 'hue_range', satRange: 'sat_range', lumRange: 'lum_range' };

export function pointColorBlock(app, root, { mask = null } = {}) {
  const { t, ui, state } = app;
  const tg = target(app, mask);
  const pcs = tg.samples(state);
  const sel = Math.min(tg.sel(), Math.max(0, pcs.length - 1));
  const bar = el('div', 'lc-swatches lc-pad');
  const picker = iconButton('picker', t('Sample a colour on the photo'), () => app.setUi({ tool: ui.tool === tg.tool ? '' : tg.tool }), { active: ui.tool === tg.tool, disabled: pcs.length >= MAX });
  picker.dataset.tool = tg.tool;
  bar.append(picker);
  pcs.forEach((p, i) => {
    const s = el('button', 'lc-swatch square');
    s.type = 'button';
    s.style.setProperty('--c', oklch(p.lum, p.chroma, p.hue));
    s.setAttribute('aria-pressed', String(i === sel));
    s.setAttribute('aria-label', `${t('Point Color')} ${i + 1}`);
    s.addEventListener('click', () => tg.select(i));
    bar.append(s);
  });
  root.append(bar);
  if (!pcs.length) {
    root.append(el('p', 'lc-hint lc-pad', t('Pick a colour on the photo with the eyedropper.')));
    return;
  }
  root.append(field(app, tg, sel));
  const slider = (k) => {
    if (mask == null) return controlSlider(app, `pointColor.${sel}.${k}`) || '';
    // (a mask's samples: the same specs as the photo's, on `mask.pointColor.set`)
    const spec = app.specFor(`pointColor.${sel}.${k}`) || app.specFor(`pointColor.0.${k}`);
    if (!spec) return '';
    return plainSlider(app, { ...spec, id: `maskPointColor.${k}` }, {
      get: (s) => tg.samples(s)[sel]?.[KEYS[k]] ?? spec.default,
      on: (phase, v) => {
        if (phase === 'begin') return app.begin(spec.label);
        tg.set(sel, { [k]: phase === 'reset' ? spec.default : v }, { slot: `mpc:${k}` });
        if (phase === 'end') app.end();
      },
    });
  };
  for (const k of ['hueShift', 'satShift', 'lumShift', 'variance']) root.append(slider(k));
  root.append(subTitle(t('Range')));
  for (const k of ['range', 'hueRange', 'satRange', 'lumRange']) root.append(slider(k));
  const del = textButton(t('Delete'), () => tg.del(sel));
  del.dataset.action = `${tg.prefix}Delete`;
  const foot = mask == null
    ? row(checkbox(t('Visualize range'), ui.pcVisualize, (on) => app.setUi({ pcVisualize: on }, { render: true })), el('span', 'grow'), del)
    : row(el('span', 'grow'), del);
  foot.classList.add('lc-pad');
  root.append(foot);
}

// The field, the luminance strip beside it, and the Sampled / Shifted patches. Kept up to date
// through `app.bind`, so a drag doesn't rebuild the panel.
function field(app, tg, sel) {
  const { t } = app;
  const box = el('div', 'lc-pc-field lc-pad');
  const area = el('div', 'lc-pc-area');
  const plot = el('canvas', 'lc-pc-plot');
  plot.tabIndex = 0;
  plot.setAttribute('role', 'slider');
  plot.setAttribute('aria-label', t('Hue and Saturation'));
  plot.dataset.field = `${tg.prefix}Field`;
  const strip = el('canvas', 'lc-pc-strip');
  strip.tabIndex = 0;
  strip.setAttribute('role', 'slider');
  strip.setAttribute('aria-label', t('Luminance'));
  strip.setAttribute('aria-orientation', 'vertical');
  strip.dataset.field = `${tg.prefix}LumStrip`;
  area.append(plot, strip);
  const patches = el('div', 'lc-pc-patches');
  const sampled = el('span', 'lc-pc-patch');
  const shifted = el('span', 'lc-pc-patch');
  patches.append(sampled, shifted);
  const names = el('div', 'lc-pc-names');
  names.append(el('span', null, t('Sampled')), el('span', null, t('Shifted')));
  box.append(area, patches, names);

  let data = null; // the colours LightCraft gave for `key`
  let key = '';
  let live = null; // [hue, sat] or lum while dragging, ahead of the state
  const sample = () => tg.samples(app.state)[sel];
  // (the field depends on everything but its own two shifts; the strip on everything but the
  // luminance shift: one query gives all three for the sample as it is)
  const refresh = () => {
    const p = sample();
    if (!p) return;
    const k = JSON.stringify(p);
    if (k === key) return paint();
    key = k;
    app.engine.run('host.pointColorField', { sample: p, ...FIELD }, { slot: `pcField:${tg.prefix}`, quiet: true, query: true }).then((r) => {
      if (key === k) {
        data = r;
        paint();
      }
    }).catch(() => {});
    paint();
  };
  const css = ([l, c, h]) => oklch(l, c, h);
  let img = null;
  const paint = () => {
    const p = sample();
    if (!p || !box.isConnected) return;
    const dpr = window.devicePixelRatio || 1;
    const w = Math.max(1, plot.clientWidth), h = Math.max(1, plot.clientHeight);
    plot.width = Math.round(w * dpr);
    plot.height = Math.round(h * dpr);
    const g = plot.getContext('2d');
    if (data) {
      // the mesh's vertices at the field's edges, colours in between (as egui's mesh blends them)
      if (!img || img.key !== key) {
        const n = data.n;
        const c = document.createElement('canvas');
        c.width = c.height = n;
        const cg = c.getContext('2d');
        data.field.forEach((v, i) => {
          cg.fillStyle = css(v);
          cg.fillRect(i % n, Math.floor(i / n), 1, 1);
        });
        img = { key, c, n };
      }
      g.imageSmoothingEnabled = true;
      g.drawImage(img.c, 0.5, 0.5, img.n - 1, img.n - 1, 0, 0, plot.width, plot.height);
    } else {
      g.fillStyle = '#333';
      g.fillRect(0, 0, plot.width, plot.height);
    }
    // the sample itself (no shift): a light cross on a dark casing
    const cx = plot.width / 2, cy = plot.height / 2, arm = 9 * dpr;
    for (const [len, lw, col] of [[arm + dpr, 4 * dpr, 'rgba(0,0,0,.55)'], [arm, 2 * dpr, 'rgba(255,255,255,.9)']]) {
      g.strokeStyle = col;
      g.lineWidth = lw;
      g.beginPath();
      g.moveTo(cx - len, cy);
      g.lineTo(cx + len, cy);
      g.moveTo(cx, cy - len);
      g.lineTo(cx, cy + len);
      g.stroke();
    }
    // the ring at the shifts
    const [hs, ss] = Array.isArray(live) ? live : [p.hue_shift, p.sat_shift];
    const x = ((hs + 100) / 200) * plot.width, y = ((100 - ss) / 200) * plot.height;
    g.lineWidth = 3 * dpr;
    g.strokeStyle = 'rgba(0,0,0,.6)';
    g.beginPath();
    g.arc(x, y, 6 * dpr, 0, Math.PI * 2);
    g.stroke();
    g.lineWidth = 1.5 * dpr;
    g.strokeStyle = '#fff';
    g.stroke();
    plot.setAttribute('aria-valuetext', `${t('Hue')} ${Math.round(hs)}, ${t('Saturation')} ${Math.round(ss)}`);

    // the strip: flat bands from the bottom up, the marker at the luminance shift
    const sw = Math.max(1, strip.clientWidth), sh = Math.max(1, strip.clientHeight);
    strip.width = Math.round(sw * dpr);
    strip.height = Math.round(sh * dpr);
    const s = strip.getContext('2d');
    if (data) {
      const bands = data.strip.length;
      data.strip.forEach((v, i) => {
        s.fillStyle = css(v);
        const y0 = Math.round(strip.height - (strip.height * (i + 1)) / bands);
        const y1 = Math.round(strip.height - (strip.height * i) / bands);
        s.fillRect(0, y0, strip.width, y1 - y0);
      });
    } else {
      s.fillStyle = '#333';
      s.fillRect(0, 0, strip.width, strip.height);
    }
    // the zero tick and the value's line
    s.fillStyle = 'rgba(0,0,0,.5)';
    s.fillRect(0, strip.height / 2 - dpr / 2, 4 * dpr, dpr);
    s.fillRect(strip.width - 4 * dpr, strip.height / 2 - dpr / 2, 4 * dpr, dpr);
    const lum = typeof live === 'number' ? live : p.lum_shift;
    const ly = ((100 - lum) / 200) * strip.height;
    s.fillStyle = 'rgba(0,0,0,.6)';
    s.fillRect(0, ly - 2.5 * dpr, strip.width, 5 * dpr);
    s.fillStyle = '#fff';
    s.fillRect(0, ly - 1 * dpr, strip.width, 2 * dpr);
    strip.setAttribute('aria-valuenow', String(Math.round(lum)));
    strip.setAttribute('aria-valuemin', '-100');
    strip.setAttribute('aria-valuemax', '100');

    sampled.style.background = oklch(p.lum, p.chroma, p.hue);
    shifted.style.background = data ? css(data.shifted) : 'transparent';
  };

  // the field: a press puts the ring there, a drag moves it (Shift: a tenth as far), all one step
  const clamp = (v) => Math.max(-100, Math.min(100, Math.round(v)));
  const fieldAt = (e) => {
    const r = plot.getBoundingClientRect();
    return [clamp(((e.clientX - r.left) / r.width) * 200 - 100), clamp(100 - ((e.clientY - r.top) / r.height) * 200)];
  };
  const drag = (canvas, at, write, label) => {
    let d = null;
    canvas.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      canvas.setPointerCapture(e.pointerId);
      canvas.focus();
      app.begin(label);
      d = { id: e.pointerId, start: at(e), from: { x: e.clientX, y: e.clientY }, base: null };
      d.base = d.start;
      live = d.start;
      write(live);
      paint();
      e.preventDefault();
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!d || e.pointerId !== d.id) return;
      let v = at(e);
      if (e.shiftKey) {
        // (fine: a tenth of the pointer's way from where Shift took over)
        const r = canvas.getBoundingClientRect();
        const dx = ((e.clientX - d.from.x) / r.width) * 20, dy = ((e.clientY - d.from.y) / r.height) * 20;
        v = Array.isArray(d.base) ? [clamp(d.base[0] + dx), clamp(d.base[1] - dy)] : clamp(d.base - dy);
      } else {
        d.from = { x: e.clientX, y: e.clientY };
        d.base = v;
      }
      if (JSON.stringify(v) === JSON.stringify(live)) return;
      live = v;
      write(v);
      paint();
    });
    const end = (e) => {
      if (!d || e.pointerId !== d.id) return;
      d = null;
      app.end();
      live = null;
    };
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', end);
  };
  const setHueSat = ([hueShift, satShift]) => tg.set(sel, { hueShift, satShift }, { slot: `pcField:${tg.prefix}:set` });
  const setLum = (lumShift) => tg.set(sel, { lumShift }, { slot: `pcStrip:${tg.prefix}:set` });
  drag(plot, fieldAt, setHueSat, 'Point Color');
  drag(strip, (e) => {
    const r = strip.getBoundingClientRect();
    return clamp(100 - ((e.clientY - r.top) / r.height) * 200);
  }, setLum, 'Luminance');
  // double-click: back to no shift
  plot.addEventListener('dblclick', () => setHueSat([0, 0]));
  strip.addEventListener('dblclick', () => setLum(0));
  // the keys: the arrows step 1 (Shift: 10)
  // (key repeats step from the value just sent, not from a state that hasn't caught up yet)
  let keyed = null;
  const recent = (k) => (keyed && keyed.k === k && performance.now() - keyed.at < 1000 ? keyed.v : null);
  plot.addEventListener('keydown', (e) => {
    const p = sample();
    if (!p) return;
    const k = e.shiftKey ? 10 : 1;
    const d = { ArrowLeft: [-k, 0], ArrowRight: [k, 0], ArrowUp: [0, k], ArrowDown: [0, -k] }[e.key];
    if (!d) return;
    e.preventDefault();
    e.stopPropagation();
    const [h, s] = recent('field') || [p.hue_shift, p.sat_shift];
    const v = [clamp(h + d[0]), clamp(s + d[1])];
    keyed = { k: 'field', v, at: performance.now() };
    setHueSat(v);
  });
  strip.addEventListener('keydown', (e) => {
    const p = sample();
    if (!p) return;
    const k = e.shiftKey ? 10 : 1;
    const d = { ArrowUp: k, ArrowDown: -k }[e.key];
    if (!d) return;
    e.preventDefault();
    e.stopPropagation();
    const v = clamp((recent('strip') ?? p.lum_shift) + d);
    keyed = { k: 'strip', v, at: performance.now() };
    setLum(v);
  });
  plot.addEventListener('pointerdown', () => (keyed = null));
  strip.addEventListener('pointerdown', () => (keyed = null));
  app.bind(refresh);
  new ResizeObserver(() => paint()).observe(area);
  queueMicrotask(refresh);
  return box;
}
