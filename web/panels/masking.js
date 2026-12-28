// Masking (`lightcraft/crates/ui-egui/src/panels/masking.rs`): create a mask (Brush, Linear,
// Radial, Luminance, Color — the AI kinds are left out), the mask list with visibility and its
// right-click menu (`mask_menu`: duplicate, invert, hide, move, rename, delete, Delete All Masks),
// the selected mask's components (add, subtract, intersect, delete), its range settings, the
// overlay, the brush, Refine Edges, and its local adjustments (`mask.adjust`) in the foldable
// groups of `panels/mask_layout.rs` (Light, Color, Effects, Detail, then its own Point Color), each
// with the mask's eye for that part (`mask.sectionEnabled`). Shapes are drawn and moved on the
// photo (tools.js).

import { svg } from '../icons.js';
import { checkbox, divider, dropdown, el, hint, iconButton, openMenu, padded, row, section, segmented, subTitle, textButton } from '../widgets.js';
import { panelHeader, plainSlider } from './common.js';
import { pointColorBlock } from './point-color.js';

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
  // only adds grain: 0..100 (Size and Roughness stay the Effects panel's)
  ['grain', 'Grain', 0, 100, 1, 0, { kind: 'plain' }],
];

// The foldable groups of a mask's sliders (`GROUPS` in mask_layout.rs): id, title, the mask's
// section its eye switches (`Mask::SECTIONS`), the sliders. Light is open at first.
const GROUPS = [
  ['maskLight', 'Light', 'tone', ['exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks']],
  ['maskColor', 'Color', 'color', ['temp', 'tint', 'hue', 'saturation']],
  ['maskEffectsGroup', 'Effects', 'effects', ['texture', 'clarity', 'dehaze', 'grain']],
  ['maskDetail', 'Detail', 'detail', ['sharpness', 'noise', 'moire', 'defringe']],
];
const POINT_COLOR_GROUP = 'maskPointColor';

export function structure(state, ui) {
  const masks = state.settings.masks || [];
  return JSON.stringify([
    state.photo?.id, state.tools.activeMask,
    masks.map((m) => [m.id, m.name, m.visible, m.invert, (m.components || []).map((c) => [c.op, c.shape.kind, c.invert]), m.disabled_sections, (m.point_colors || []).length]),
    ui.tool, ui.maskGroups, ui.maskPointColor,
  ]);
}

export function render(app, root) {
  const { t, state, ui } = app;
  const masks = state.settings.masks || [];
  const active = masks.find((m) => m.id === state.tools.activeMask) || null;
  root.append(panelHeader(app, 'Masking'));

  // Create New Mask. (Phones, once there is a mask: a row of icons, so the mask's own settings
  // are in reach under it, the photo keeping the screen.)
  const small = app.compact && masks.length > 0;
  if (!small) root.append(el('div', 'lc-label-small lc-pad', t('Create New Mask')));
  const tiles = el('div', `lc-tiles lc-pad${small ? ' small' : ''}`);
  for (const [kind, label, icon] of KINDS) {
    const b = el('button', 'lc-tile');
    b.type = 'button';
    b.dataset.kind = kind;
    b.innerHTML = svg(icon, 20);
    if (small) b.setAttribute('aria-label', `${t('Create New Mask')}: ${t(label)}`);
    else b.append(el('span', null, t(label)));
    // (picked with the pointer, a gradient is drawn by a drag on the photo; from the keyboard it is
    // placed at once and its handles move: `create` in masking.rs). Picked again: put down.
    const drawing = ui.tool === `draw:${kind}`;
    if (kind === 'linear' || kind === 'radial') b.setAttribute('aria-pressed', String(drawing));
    b.addEventListener('click', (e) => (drawing ? app.setUi({ tool: '' }) : createMask(app, kind, { draw: e.detail > 0 })));
    const sc = { brush: 'brush', linear: 'linear', radial: 'radial' }[kind];
    b.title = sc ? app.tip(label, sc) : t(label);
    tiles.append(b);
  }
  root.append(tiles);

  // the mask list
  if (masks.length) {
    const list = el('div', 'lc-masks lc-pad');
    masks.forEach((m, index) => {
      const r = el('div', `lc-mask${m.id === active?.id ? ' selected' : ''}`);
      r.dataset.mask = String(m.id);
      let name;
      if (app.renamingMask === m.id) {
        // Rename…: typed in place, Return or leaving the field saves it, Esc keeps the name
        name = el('input', 'lc-field lc-mask-rename');
        name.value = m.name;
        name.setAttribute('aria-label', t('Rename…').replace(/…$/, ''));
        const done = (save) => {
          if (app.renamingMask !== m.id) return;
          app.renamingMask = null;
          const v = name.value.trim();
          if (save && v && v !== m.name) app.run('mask.rename', { id: m.id, name: v });
          else app.setUi({});
        };
        name.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' && !e.isComposing) done(true);
          else if (e.key === 'Escape') done(false);
          else return;
          e.preventDefault();
          e.stopPropagation();
        });
        name.addEventListener('blur', () => done(true));
        queueMicrotask(() => {
          name.focus();
          name.select();
        });
      } else {
        name = el('button', 'lc-mask-name', m.name);
        name.type = 'button';
        name.addEventListener('click', () => app.run('mask.select', { id: m.id }));
        name.addEventListener('dblclick', () => {
          app.renamingMask = m.id;
          app.setUi({});
        });
      }
      const eye = el('button', 'lc-icon-btn');
      eye.type = 'button';
      eye.title = t('Show / hide');
      eye.setAttribute('aria-label', `${m.name} ${t('Show / hide')}`);
      eye.innerHTML = svg(m.visible ? 'eye' : 'eyeOff', 16);
      eye.addEventListener('click', () => app.run('mask.visible', { id: m.id, visible: !m.visible }));
      const more = iconButton('more', t('Mask options'), () => maskMenu(app, more, m, index, masks.length), { size: 16, cls: 'lc-mask-more' });
      more.dataset.action = 'maskMenu';
      r.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        maskMenu(app, more, m, index, masks.length);
      });
      r.append(name, more, eye);
      list.append(r);
      if (m.id !== active?.id) return;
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
    });
    root.append(list);
  } else {
    root.append(padded(hint(t('Create a mask to adjust part of the photo.'))));
  }

  if (!active) return;
  // the selected mask's actions
  const kinds = KINDS.map(([k, l]) => [k, t(l)]);
  const ops = row(
    dropdown(kinds, null, (kind) => addComponent(app, active.id, 'add', kind), { title: t('Add'), placeholder: `${t('Add')} …` }),
    dropdown(kinds, null, (kind) => addComponent(app, active.id, 'subtract', kind), { title: t('Subtract'), placeholder: `${t('Subtract')} …` }),
    dropdown(kinds, null, (kind) => addComponent(app, active.id, 'intersect', kind), { title: t('Intersect'), placeholder: `${t('Intersect')} …` }),
  );
  ops.classList.add('lc-wrap');
  root.append(padded(ops));
  // (phones: these are in the mask's ⋯ menu, which is always on show there)
  if (!app.compact) root.append(padded(row(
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
        textButton(t('Sample a colour on the photo'), () => {
          const on = ui.tool === 'colorRange' && colorRangeComponent(app) === i;
          app.colorRangeTarget = { photo: state.photo.id, mask: active.id, component: i };
          app.setUi({ tool: on ? '' : 'colorRange' });
          if (!on) app.toast(t('Click or drag on the photo to sample colours · ⇧ adds more'));
        }, { active: ui.tool === 'colorRange' && colorRangeComponent(app) === i }),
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

  // Refine Edges: the mask's edges snap to the photo's
  const maskOf = (st) => (st.settings.masks || []).find((m) => m.id === active.id);
  root.append(plainSlider(app, { id: 'mask.refineEdges', label: 'Refine Edges', min: 0, max: 100, default: 0, step: 1, decimals: 0 }, {
    get: (st) => maskOf(st)?.refine ?? 0,
    on: (phase, v) => {
      if (phase === 'begin') return app.begin('Refine Edges');
      app.run('mask.refine', { id: active.id, value: phase === 'reset' ? 0 : v }, { slot: 'mask.refine' });
      if (phase === 'end') app.end();
    },
  }));

  // the mask's adjustments: Amount, then the groups
  root.append(divider());
  const values = (st) => maskOf(st)?.adjust || {};
  root.append(plainSlider(app, { id: 'mask.amount', label: 'Amount', min: 0, max: 200, default: 100, step: 1, decimals: 0 }, {
    get: (st) => values(st).amount ?? 100,
    on: (phase, v) => adjust(app, active.id, 'amount', phase === 'reset' ? 100 : v, phase),
  }));
  const open = (id) => (ui.maskGroups || ['maskLight']).includes(id);
  const toggle = (id) => {
    const now = app.ui.maskGroups || ['maskLight'];
    app.setUi({ maskGroups: now.includes(id) ? now.filter((x) => x !== id) : [...now, id] });
  };
  const sectionOn = (sec) => !(active.disabled_sections || []).includes(sec);
  const eye = (sec) => (on) => app.run('mask.sectionEnabled', { id: active.id, section: sec, enabled: on });
  for (const [gid, title, sec, ids] of GROUPS) {
    const changed = ids.some((k) => Math.abs(active.adjust?.[k] ?? 0) > 1e-9);
    root.append(section({
      id: gid, title, open: open(gid), enabled: sectionOn(sec), changed, onToggle: () => toggle(gid), onEye: eye(sec),
      body: (b) => {
        for (const key of ids) {
          const [, label, min, max, step, decimals, track] = LOCAL.find((x) => x[0] === key);
          b.append(plainSlider(app, { id: `mask.${key}`, label, min, max, default: 0, step, decimals, track }, {
            get: (st) => values(st)[key] ?? 0,
            on: (phase, v) => adjust(app, active.id, key, phase === 'reset' ? 0 : v, phase),
          }));
        }
      },
    }));
  }
  // the mask's own Point Color (closed at first): its eyedropper lives only while it is shown
  const pcOpen = open(POINT_COLOR_GROUP);
  if (!pcOpen && ui.tool === 'maskPointColor') queueMicrotask(() => app.setUi({ tool: '' }));
  root.append(section({
    id: POINT_COLOR_GROUP, title: 'Point Color', open: pcOpen, enabled: sectionOn('pointColor'), changed: !!(active.point_colors || []).length,
    onToggle: () => toggle(POINT_COLOR_GROUP), onEye: eye('pointColor'),
    body: (b) => pointColorBlock(app, b, { mask: active.id }),
  }));
}

// The right-click menu of a mask in the list (`mask_menu` in masking.rs), also on its ⋯ button.
function maskMenu(app, btn, m, index, count) {
  const { t } = app;
  const items = [
    ['duplicate', t('Duplicate Mask')],
    ['duplicateInvert', t('Duplicate and Invert Mask')],
    ['invert', t('Invert Mask')],
    ['visible', t(m.visible ? 'Hide Mask' : 'Show Mask')],
    { divider: true },
    ['moveUp', t('Move Up'), index === 0],
    ['moveDown', t('Move Down'), index + 1 >= count],
    { divider: true },
    ['rename', t('Rename…')],
    ['delete', t('Delete Mask')],
    ['deleteAll', t('Delete All Masks')],
  ];
  openMenu(btn, items, [], (v) => {
    if (v === 'duplicate') app.run('mask.duplicate', { id: m.id });
    else if (v === 'duplicateInvert') app.run('mask.duplicate', { id: m.id, invert: true });
    else if (v === 'invert') app.run('mask.invert', { id: m.id });
    else if (v === 'visible') app.run('mask.visible', { id: m.id, visible: !m.visible });
    else if (v === 'moveUp') app.run('mask.move', { id: m.id, delta: -1 });
    else if (v === 'moveDown') app.run('mask.move', { id: m.id, delta: 1 });
    else if (v === 'rename') {
      app.renamingMask = m.id;
      app.setUi({});
    } else if (v === 'delete') app.run('mask.delete', { id: m.id });
    // (one Undo brings every mask back)
    else if (v === 'deleteAll') app.run('mask.deleteAll', {});
  });
}

// The Color Range component the eyedropper samples into (`color_range_component`): the one its
// Sample button armed, while it is still a Color Range of the selected mask, else the first.
export function colorRangeComponent(app) {
  const s = app.state;
  const m = (s?.settings?.masks || []).find((x) => x.id === s.tools.activeMask);
  if (!m) return null;
  const isRange = (k) => m.components?.[k]?.shape?.kind === 'colorRange';
  const tg = app.colorRangeTarget;
  if (tg && tg.photo === s.photo?.id && tg.mask === m.id && isRange(tg.component)) return tg.component;
  const first = (m.components || []).findIndex((c) => c.shape?.kind === 'colorRange');
  return first >= 0 ? first : null;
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
// How to draw the gradient just picked (a touch screen has no Esc: the tile again puts it down).
export function drawHint(app) {
  const touch = matchMedia('(pointer: coarse)').matches && !matchMedia('(pointer: fine)').matches;
  app.toast(app.t(touch ? 'Drag on the photo to draw the gradient · tap the tile again to cancel' : 'Drag on the photo to draw the gradient · Esc cancels'));
}

export function createMask(app, kind, { draw = false } = {}) {
  if (draw && (kind === 'linear' || kind === 'radial')) {
    app.setUi({ tool: `draw:${kind}` });
    drawHint(app);
    return;
  }
  app.run('mask.add', { kind }).then(() => {
    if (kind === 'brush') app.setUi({ tool: 'brush', brush: { ...app.ui.brush, erase: false } });
    else if (kind === 'linear' || kind === 'radial') app.setUi({ tool: kind });
    else if (kind === 'colorRange') {
      app.colorRangeTarget = null;
      app.setUi({ tool: 'colorRange' });
      app.toast(app.t('Click or drag on the photo to sample colours · ⇧ adds more'));
    } else app.setUi({ tool: '' });
  });
}

function addComponent(app, id, op, kind) {
  // a gradient: drawn by a drag on the photo, into the selected mask
  if (kind === 'linear' || kind === 'radial') {
    if (app.state.tools.activeMask !== id) app.run('mask.select', { id });
    app.setUi({ tool: `draw:${kind}:${op}` });
    drawHint(app);
    return;
  }
  app.run('mask.addComponent', { id, op, kind }).then(() => {
    // painting into the new component adds to it (its op does the subtracting)
    if (kind === 'brush') app.setUi({ tool: 'brush', brush: { ...app.ui.brush, erase: false } });
    else if (kind === 'colorRange') {
      // the eyedropper moves to the Color Range just added
      const m = (app.state.settings.masks || []).find((x) => x.id === id);
      app.colorRangeTarget = { photo: app.state.photo.id, mask: id, component: (m?.components?.length ?? 1) - 1 };
      app.setUi({ tool: 'colorRange' });
    }
  });
}
