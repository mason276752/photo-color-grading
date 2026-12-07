// Masking (`lightcraft/crates/ui-egui/src/panels/masking.rs`): create a mask (Brush, Linear,
// Radial, Luminance, Color — the AI kinds are left out), the mask list with visibility, the
// selected mask's components (add, subtract, delete), its range settings, the overlay, the brush,
// and its local adjustments (`mask.adjust`). Shapes are drawn and moved on the photo (tools.js).

import { svg } from '../icons.js';
import { checkbox, divider, dropdown, el, hint, padded, row, segmented, subTitle, textButton } from '../widgets.js';
import { panelHeader, plainSlider } from './common.js';

const KINDS = [
  ['brush', 'Brush', 'brush'],
  ['linear', 'Linear', 'linear'],
  ['radial', 'Radial', 'radial'],
  ['luminanceRange', 'Luminance', 'luminance'],
  ['colorRange', 'Color', 'picker'],
];
const KIND_LABELS = { brush: 'Brush', linear: 'Linear Gradient', radial: 'Radial Gradient', colorRange: 'Color Range', luminanceRange: 'Luminance Range' };
const VIEW_LABELS = { color: 'Color Overlay', colorOnBw: 'Color Overlay on B&W', imageOnBlack: 'Image on Black', imageOnWhite: 'Image on White', whiteOnBlack: 'White on Black' };

// The local adjustment sliders (`LOCAL` in masking.rs; ids are `LocalAdjustments` fields). Lens
// Blur is left out (it needs depth from an AI model).
const LOCAL = [
  ['temp', 'Temp', -100, 100, 1, 0, { kind: 'temp' }],
  ['tint', 'Tint', -100, 100, 1, 0, { kind: 'tint' }],
  ['exposure', 'Exposure', -4, 4, 0.01, 2, { kind: 'centered' }],
  ['contrast', 'Contrast', -100, 100, 1, 0, { kind: 'centered' }],
  ['highlights', 'Highlights', -100, 100, 1, 0, { kind: 'centered' }],
  ['shadows', 'Shadows', -100, 100, 1, 0, { kind: 'centered' }],
  ['whites', 'Whites', -100, 100, 1, 0, { kind: 'centered' }],
  ['blacks', 'Blacks', -100, 100, 1, 0, { kind: 'centered' }],
  ['texture', 'Texture', -100, 100, 1, 0, { kind: 'centered' }],
  ['clarity', 'Clarity', -100, 100, 1, 0, { kind: 'centered' }],
  ['dehaze', 'Dehaze', -100, 100, 1, 0, { kind: 'centered' }],
  ['hue', 'Hue', -100, 100, 1, 0, { kind: 'rainbow' }],
  ['saturation', 'Saturation', -100, 100, 1, 0, { kind: 'gradient', from: '#7a7a7a', to: '#e04a3a' }],
  ['sharpness', 'Sharpness', -100, 100, 1, 0, { kind: 'centered' }],
  ['noise', 'Noise', -100, 100, 1, 0, { kind: 'centered' }],
  ['moire', 'Moiré', -100, 100, 1, 0, { kind: 'centered' }],
  ['defringe', 'Defringe', -100, 100, 1, 0, { kind: 'centered' }],
];

export function structure(state, ui) {
  const masks = state.settings.masks || [];
  return JSON.stringify([
    state.photo?.id, state.tools.activeMask,
    masks.map((m) => [m.id, m.name, m.visible, m.invert, (m.components || []).map((c) => [c.op, c.shape.kind, c.invert])]),
    ui.tool,
  ]);
}

export function render(app, root) {
  const { t, state, ui } = app;
  const masks = state.settings.masks || [];
  const active = masks.find((m) => m.id === state.tools.activeMask) || null;
  root.append(panelHeader(app, 'Masking'));

  // Create New Mask
  root.append(el('div', 'lc-label-small lc-pad', t('Create New Mask')));
  const tiles = el('div', 'lc-tiles lc-pad');
  for (const [kind, label, icon] of KINDS) {
    const b = el('button', 'lc-tile');
    b.type = 'button';
    b.dataset.kind = kind;
    b.innerHTML = svg(icon, 20);
    b.append(el('span', null, t(label)));
    b.addEventListener('click', () => createMask(app, kind));
    const sc = { brush: 'brush', linear: 'linear', radial: 'radial' }[kind];
    if (sc) b.title = app.tip(label, sc);
    tiles.append(b);
  }
  root.append(tiles);

  // the mask list
  if (masks.length) {
    const list = el('div', 'lc-masks lc-pad');
    for (const m of masks) {
      const r = el('div', `lc-mask${m.id === active?.id ? ' selected' : ''}`);
      const name = el('button', 'lc-mask-name', m.name);
      name.type = 'button';
      name.addEventListener('click', () => app.run('mask.select', { id: m.id }));
      const eye = el('button', 'lc-icon-btn');
      eye.type = 'button';
      eye.title = t('Show / hide');
      eye.setAttribute('aria-label', `${m.name} ${t('Show / hide')}`);
      eye.innerHTML = svg(m.visible ? 'eye' : 'eyeOff', 16);
      eye.addEventListener('click', () => app.run('mask.visible', { id: m.id, visible: !m.visible }));
      r.append(name, eye);
      list.append(r);
      if (m.id !== active?.id) continue;
      (m.components || []).forEach((c, i) => {
        const cr = el('div', 'lc-component');
        const op = c.op === 'subtract' ? '−' : c.op === 'intersect' ? '∩' : '+';
        cr.append(el('span', 'lc-op', op), el('span', 'grow', t(KIND_LABELS[c.shape.kind] || c.shape.kind)));
        const del = el('button', 'lc-icon-btn');
        del.type = 'button';
        del.title = t('Delete');
        del.innerHTML = svg('trash', 14);
        del.addEventListener('click', () => app.run('mask.component', { id: m.id, component: i, action: 'delete' }));
        cr.append(del);
        list.append(cr);
      });
    }
    root.append(list);
  } else {
    root.append(padded(hint(t('Create a mask to adjust part of the photo.'))));
  }

  if (!active) return;
  // the selected mask's actions
  const kinds = KINDS.map(([k, l]) => [k, t(l)]);
  root.append(padded(row(
    dropdown(kinds, null, (kind) => addComponent(app, active.id, 'add', kind), { title: t('Add'), placeholder: `${t('Add')} …` }),
    dropdown(kinds, null, (kind) => addComponent(app, active.id, 'subtract', kind), { title: t('Subtract'), placeholder: `${t('Subtract')} …` }),
  )));
  root.append(padded(row(
    textButton(t('Invert'), () => app.run('mask.invert', { id: active.id }), { active: !!active.invert }),
    textButton(t('Duplicate'), () => app.run('mask.duplicate', { id: active.id })),
    el('span', 'grow'),
    textButton(t('Delete'), () => app.run('mask.delete', { id: active.id }), { title: app.tip('Delete', 'deleteMask') }),
  )));
  root.append(padded(row(
    checkbox(t('Show Overlay'), ui.maskOverlayOn, (on) => app.setUi({ maskOverlayOn: on }, { render: true }), { title: app.tip('Show Overlay', 'maskOverlay') }),
    el('span', 'grow'),
    dropdown(app.catalog.maskViews.map((v) => [v, t(VIEW_LABELS[v] || v)]), ui.maskView, (v) => app.setUi({ maskView: v, maskOverlayOn: true }, { render: true }), { title: t('Overlay') }),
  )));

  // per-component settings
  (active.components || []).forEach((c, i) => {
    const s = c.shape;
    const update = (patch, phase) => {
      const shape = { ...currentShape(app, active.id, i), ...patch };
      if (phase === 'begin') return app.begin('Edit Mask');
      app.run('mask.update', { id: active.id, component: i, shape }, { slot: `mask.shape:${i}` });
      if (phase === 'end') app.end();
    };
    if (s.kind === 'brush') {
      root.append(divider(), subTitle(t('Brush')));
      root.append(padded(row(
        textButton(t(ui.tool === 'brush' ? 'Painting' : 'Paint'), () => app.setUi({ tool: ui.tool === 'brush' ? '' : 'brush' }), { active: ui.tool === 'brush' }),
        segmented([['add', t('Add')], ['erase', t('Erase')]], ui.brush.erase ? 'erase' : 'add', (k) => app.setUi({ brush: { ...ui.brush, erase: k === 'erase' }, tool: 'brush' })),
      )));
      root.append(padded(row(
        checkbox(t('Auto Mask'), !!ui.brush.autoMask, (on) => app.setUi({ brush: { ...app.ui.brush, autoMask: on } }), { title: t('Paint only areas like the one under the brush') }),
        checkbox(t('Pen Pressure'), ui.brush.pressure !== false, (on) => app.setUi({ brush: { ...app.ui.brush, pressure: on } }), { title: t("A pen's pressure sets the size and flow of the brush") }),
      )));
      // (`brush_settings` in masking.rs: the size shows as 400 × its fraction of the long edge;
      // Density, the most a stroke covers however much flow builds up, resets to full)
      const b = [
        [{ id: 'ui.brushSize', label: 'Size', min: 1, max: 100, default: 16, step: 1, decimals: 0 }, 'size', 400],
        [{ id: 'ui.brushFeather', label: 'Feather', min: 0, max: 100, default: 50, step: 1, decimals: 0 }, 'feather', 1],
        [{ id: 'ui.brushFlow', label: 'Flow', min: 1, max: 100, default: 60, step: 1, decimals: 0 }, 'flow', 1],
        [{ id: 'ui.brushDensity', label: 'Density', min: 1, max: 100, default: 100, step: 1, decimals: 0 }, 'density', 1],
      ];
      for (const [spec, key, scale] of b) {
        root.append(plainSlider(app, spec, { get: () => app.ui.brush[key] * scale, on: (_, v) => (app.ui.brush[key] = v / scale) }));
      }
    } else if (s.kind === 'luminanceRange') {
      root.append(divider(), subTitle(t('Luminance Range')));
      for (const [key, label] of [['lo', 'Low'], ['hi', 'High'], ['lo_feather', 'Low Feather'], ['hi_feather', 'High Feather']]) {
        root.append(plainSlider(app, { id: `mask.${key}`, label, min: 0, max: 100, default: key === 'hi' ? 100 : key === 'lo' ? 60 : 10, step: 1, decimals: 0 }, {
          get: () => (currentShape(app, active.id, i)[key] ?? 0) * 100,
          on: (phase, v) => update({ [key]: v / 100 }, phase),
        }));
      }
    } else if (s.kind === 'colorRange') {
      root.append(divider(), subTitle(t('Color Range')));
      root.append(padded(row(
        textButton(t('Sample a colour on the photo'), () => app.setUi({ tool: ui.tool === 'colorRange' ? '' : 'colorRange' }), { active: ui.tool === 'colorRange' }),
      )));
      root.append(plainSlider(app, { id: 'mask.refine', label: 'Refine', min: 0, max: 100, default: 50, step: 1, decimals: 0 }, {
        get: () => currentShape(app, active.id, i).refine ?? 50,
        on: (phase, v) => update({ refine: v }, phase),
      }));
    } else if (s.kind === 'radial') {
      root.append(divider(), subTitle(t('Radial Gradient')));
      root.append(plainSlider(app, { id: 'mask.feather', label: 'Feather', min: 0, max: 100, default: 50, step: 1, decimals: 0 }, {
        get: () => currentShape(app, active.id, i).feather ?? 50,
        on: (phase, v) => update({ feather: v }, phase),
      }));
      root.append(padded(checkbox(t('Invert'), !!s.invert, (on) => update({ invert: on }))));
    }
  });

  // the mask's adjustments
  root.append(divider(), subTitle(t('Adjustments')));
  const values = (st) => (st.settings.masks || []).find((m) => m.id === active.id)?.adjust || {};
  root.append(plainSlider(app, { id: 'mask.amount', label: 'Amount', min: 0, max: 100, default: 100, step: 1, decimals: 0 }, {
    get: (st) => values(st).amount ?? 100,
    on: (phase, v) => adjust(app, active.id, 'amount', v, phase),
  }));
  for (const [key, label, min, max, step, decimals, track] of LOCAL) {
    root.append(plainSlider(app, { id: `mask.${key}`, label, min, max, default: 0, step, decimals, track }, {
      get: (st) => values(st)[key] ?? 0,
      on: (phase, v) => adjust(app, active.id, key, v, phase),
    }));
  }
}

function adjust(app, id, key, v, phase) {
  if (phase === 'begin') {
    app.dragging = `mask.${key}`;
    return app.begin('Mask Adjustment');
  }
  app.run('mask.adjust', { id, values: { [key]: v } }, { slot: `mask.adjust:${key}` });
  if (phase === 'end') {
    app.end();
    app.dragging = null;
  }
}

function currentShape(app, id, i) {
  return (app.state.settings.masks || []).find((m) => m.id === id)?.components?.[i]?.shape || {};
}

// The Create New Mask tiles (masking.rs): a gradient is added where LightCraft puts it, to drag
// into place by its handles; the brush and the colour picker start at once.
export function createMask(app, kind) {
  app.run('mask.add', { kind }).then(() => {
    if (kind === 'brush') app.setUi({ tool: 'brush', brush: { ...app.ui.brush, erase: false } });
    else if (kind === 'linear' || kind === 'radial') app.setUi({ tool: kind });
    else if (kind === 'colorRange') {
      app.setUi({ tool: 'colorRange' });
      app.toast(app.t('Click the photo to pick a colour · ⇧-click adds more'));
    } else app.setUi({ tool: '' });
  });
}

function addComponent(app, id, op, kind) {
  app.run('mask.addComponent', { id, op, kind }).then(() => {
    // painting into the new component adds to it (its op does the subtracting)
    if (kind === 'brush') app.setUi({ tool: 'brush', brush: { ...app.ui.brush, erase: false } });
    else if (kind === 'colorRange') app.setUi({ tool: 'colorRange' });
  });
}
