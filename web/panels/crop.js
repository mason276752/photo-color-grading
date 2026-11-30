// Crop & Rotate (`lightcraft/crates/ui-egui/src/panels/right/crop.rs`): aspect ratio and lock,
// rotate and flip, straighten, the crop overlay, and Geometry (perspective correction, the
// Transform sliders). The box itself is dragged on the photo (tools.js).

import { checkbox, divider, dropdown, el, padded, row, textButton } from '../widgets.js';
import { controlSlider, panelHeader } from './common.js';

const ASPECTS = [
  ['free', 'Free'], ['original', 'Original'], ['1x1', '1 × 1'], ['4x5', '4 × 5 / 8 × 10'], ['8.5x11', '8.5 × 11'], ['5x7', '5 × 7'],
  ['2x3', '2 × 3 / 4 × 6'], ['4x3', '4 × 3'], ['16x9', '16 × 9'], ['16x10', '16 × 10'],
];
export const OVERLAYS = [['thirds', 'Thirds'], ['grid', 'Grid'], ['golden', 'Golden Ratio'], ['diagonal', 'Diagonal'], ['none', 'None']];
const UPRIGHT = [['off', 'Off'], ['auto', 'Auto'], ['level', 'Level'], ['vertical', 'Vertical'], ['full', 'Full']];

export function structure(state) {
  const c = state.settings.crop || {};
  return JSON.stringify([state.photo?.id, c.aspect != null, state.settings.geometry?.upright]);
}

// The ratio the lock holds, as the dropdown shows it (`aspect_label` in right/crop.rs).
function aspectKey(state) {
  const a = state.settings.crop?.aspect;
  if (!a) return 'free';
  const [w, h] = a;
  const r = w / h;
  for (const [k] of ASPECTS) {
    const m = k.match(/^([\d.]+)x([\d.]+)$/);
    if (m && (Math.abs(r - m[1] / m[2]) < 0.005 || Math.abs(r - m[2] / m[1]) < 0.005)) return k;
  }
  const p = state.photo;
  if (p && Math.abs(r - p.width / p.height) < 0.005) return 'original';
  return 'custom';
}

export function render(app, root) {
  const { t, state, ui } = app;
  const d = state.settings;
  root.append(panelHeader(app, 'Crop'));
  const key = aspectKey(state);
  const items = ASPECTS.map(([k, l]) => [k, t(l)]);
  if (key === 'custom') items.push(['custom', t('Custom'), true]);
  const locked = d.crop?.aspect != null;
  root.append(padded(row(
    dropdown(items, key, (aspect) => app.run('crop.aspect', { aspect }), { label: t('Aspect Ratio'), title: t('Aspect Ratio') }),
    el('span', 'grow'),
    textButton(t(locked ? 'Locked' : 'Lock'), () => app.run('crop.aspect', { aspect: 'toggle' }), { active: locked, title: app.tip(locked ? 'Locked' : 'Lock', 'lockAspect') }),
  )));
  root.append(padded(row(
    textButton(t('Rotate Left'), () => app.run('photo.rotateLeft')),
    textButton(t('Rotate Right'), () => app.run('photo.rotateRight')),
  )));
  root.append(padded(row(
    textButton(t('Flip H'), () => app.run('photo.flipHorizontal'), { active: !!d.crop?.flip_h }),
    textButton(t('Flip V'), () => app.run('photo.flipVertical'), { active: !!d.crop?.flip_v }),
    textButton(t('Swap Aspect (X)'), () => app.run('crop.rotateAspect')),
    textButton(t('Reset'), () => app.run('crop.reset'), { title: app.tip('Reset Crop', 'resetCrop') }),
  )));
  // Straighten: the crop angle, the box kept inside the turned photo (`crop.straighten`)
  const straighten = (v) => app.run('crop.straighten', { angle: Math.round(Math.max(-45, Math.min(45, v)) * 100) / 100 }, { slot: 'crop.straighten' });
  root.append(controlSlider(app, 'crop.angle', { label: 'Straighten', command: straighten }) || '');
  root.append(padded(row(
    textButton(t('Auto'), () => app.run('crop.autoStraighten')),
    el('span', 'grow'),
    dropdown(OVERLAYS.map(([k, l]) => [k, t(l)]), ui.cropOverlay, (o) => app.setUi({ cropOverlay: o }), { label: t('Overlay'), title: app.tip('Cycle Crop Overlay', 'cropOverlay') }),
  )));
  root.append(padded(textButton(t('Done'), () => app.setUi({ panel: 'edit', tool: '' }), { active: true, title: app.tip('Done', 'done') })));
  root.append(divider(), panelHeader(app, 'Geometry'));
  root.append(padded(dropdown(UPRIGHT.map(([k, l]) => [k, t(l)]), d.geometry?.upright || 'off', (mode) => app.run('geometry.upright', { mode }).then((r) => r?.note && app.toast(r.note)), { label: t('Perspective Correction'), title: t('Perspective Correction') })));
  if (d.geometry?.upright && d.geometry.upright !== 'off') {
    root.append(padded(textButton(t('Update'), () => app.run('geometry.upright', { mode: d.geometry.upright }))));
  }
  root.append(padded(checkbox(t('Constrain Crop'), d.geometry?.constrain_crop, (c) => app.run('develop.merge', { settings: { geometry: { constrain_crop: c } }, label: 'Constrain Crop' }))));
  for (const c of app.catalog.controls.filter((c) => c.section === 'geometry' && c.id !== 'crop.angle')) root.append(controlSlider(app, c.id) || '');
}
