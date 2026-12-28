// The Edit panel, in the order and shape of LightCraft's (`lightcraft/crates/ui-egui/src/panels/
// edit.rs` and `edit/{sliders,curve,mixer,grading}.rs`): the camera, Edit with Auto / B&W / Reset,
// the profile, then the Light (with its Curve), Color (white balance, Color Mixer / Point Color,
// Color Grading), Effects, Detail, Optics (with Defringe) and Calibration sections. AI Denoise, AI
// Defringe, Lens Blur and HDR editing are left out (AI models, or an HDR display).

import { svg } from '../icons.js';
import { MAC } from '../keys.js';
import {
  bandColor, checkbox, divider, dropdown, el, flyout, groupTabs, iconButton, padded, row, section, segmented, subTitle, textButton,
} from '../widgets.js';
import { controlSlider, oklch } from './common.js';
import { pointColorBlock } from './point-color.js';
import * as Profiles from './profiles.js';

const BANDS = ['red', 'orange', 'yellow', 'green', 'aqua', 'blue', 'purple', 'magenta'];
const BAND_NAMES = ['Red', 'Orange', 'Yellow', 'Green', 'Aqua', 'Blue', 'Purple', 'Magenta'];

// Re-render the panel when one of these changes; anything else only updates values.
export function structure(state) {
  const d = state.settings || {};
  return JSON.stringify([
    state.photo?.id, state.photo?.kelvin, state.photo?.lens, state.photo?.raw, d.treatment, d.profile?.id === 'lc.color',
    d.disabled_sections, d.optics?.lens_profile, (d.point_colors || []).length,
  ]);
}

// The sections, in LightCraft's order: id, title, the icon of its category on phones.
const SECTIONS = [
  ['light', 'Light', 'sun'],
  ['color', 'Color', 'thermo'],
  ['effects', 'Effects', 'effects'],
  ['detail', 'Detail', 'detail'],
  ['optics', 'Optics', 'optics'],
  ['calibration', 'Calibration', 'calibration'],
];

export function render(app, root, { foot } = {}) {
  const { t, state, ui } = app;
  const d = state.settings;
  const sl = (id, opts) => controlSlider(app, id, opts);
  const add = (box, ...ids) => ids.forEach((id) => box.append(sl(id) || ''));
  const bw = d.treatment === 'bw';
  const fly = (box, id, title, icon, body) =>
    box.append(flyout({ id, title, icon, body, open: app.flyoutOpen(id), onToggle: () => app.toggleFlyout(id) }));
  const merge = (settings, label) => app.run('develop.merge', { settings, label });

  // the profile: LightCraft's profiles under their group headings (Basic, Film, …), each group once
  const profile = (box) => {
    const groups = [];
    for (const p of app.catalog.profiles) {
      let g = groups.find((x) => x.key === p.group);
      if (!g) groups.push((g = { key: p.group, group: t(p.group), items: [] }));
      g.items.push([p.id, t(p.name)]);
    }
    // and beside the menu, the grid button that opens the profile browser
    const line = row(
      dropdown(groups, d.profile?.id || 'lc.color', (id) => app.run('develop.profile', { id }), { label: t('Profile'), title: t('Profile') }),
      el('span', 'grow'),
      iconButton('profileGrid', t('Browse Profiles'), () => app.setUi({ profileBrowser: true })),
    );
    line.classList.add('lc-pad');
    box.append(line);
    if (d.profile?.id !== 'lc.color') box.append(sl('profile.amount') || '');
  };

  // The panel's pieces: a desktop puts them together into LightCraft's sections, a phone into
  // categories with tabs and sub-views (`renderCompact`).
  const parts = {
    light: (b) => add(b, 'light.exposure', 'light.contrast', 'light.highlights', 'light.shadows', 'light.whites', 'light.blacks'),
    curve: (b) => curveEditor(app, b),
    wb: (b) => {
      const modes = app.catalog.wbModes.map((m) => [m.id, t(m.label)]).concat([['custom', t('Custom'), true]]);
      const wb = row(
        dropdown(modes, d.wb?.mode || 'asShot', (mode) => app.run('develop.wb', { mode }), { label: t('White Balance'), title: t('White Balance') }),
        el('span', 'grow'),
        iconButton('picker', app.tip('White Balance Selector', 'wbPicker'), () => app.setUi({ tool: ui.tool === 'wbPicker' ? '' : 'wbPicker' }), { active: ui.tool === 'wbPicker' }),
      );
      wb.classList.add('lc-pad');
      b.append(wb);
      app.bind((s) => wb.querySelector('.lc-dropdown').setValue(s.settings.wb?.mode || 'asShot'));
      // the selector's options, under its row while it is armed (`wb_options`)
      if (ui.tool === 'wbPicker') {
        const sizes = [5, 11, 25, 51, 101].map((n) => [n, `${n} × ${n}`]);
        const size = sizes.some(([n]) => n === ui.wbSampleSize) ? ui.wbSampleSize : 25;
        const opts = el('div', 'lc-wb-options lc-pad');
        opts.append(
          checkbox(t('Show loupe'), ui.wbLoupe !== false, (on) => app.setUi({ wbLoupe: on })),
          dropdown(sizes, size, (n) => app.setUi({ wbSampleSize: n }), { label: t('Sample size'), title: t('Sample size') }),
          checkbox(t('Close after a pick'), ui.wbCloseAfterPick !== false, (on) => app.setUi({ wbCloseAfterPick: on })),
        );
        b.append(opts);
      }
    },
    color: (b) => add(b, 'wb.temp', 'wb.tint', 'color.vibrance', 'color.saturation'),
    mixer: (b) => mixer(app, b),
    grading: (b) => grading(app, b),
    effects: (b) => add(b, 'effects.texture', 'effects.clarity', 'effects.dehaze'),
    vignette: (b) => {
      const styles = [['highlightPriority', t('Highlight')], ['colorPriority', t('Color')], ['paintOverlay', t('Paint')]];
      const seg = segmented(styles, d.vignette?.style, (style) => merge({ vignette: { style } }, 'Vignette'));
      b.append(padded(seg));
      app.bind((s) => seg.querySelectorAll('button').forEach((x, i) => x.setAttribute('aria-pressed', String(styles[i][0] === s.settings.vignette?.style))));
      const vig = (s) => (s.values['vignette.amount'] || 0) !== 0;
      b.append(sl('vignette.amount') || '');
      for (const id of ['vignette.midpoint', 'vignette.feather', 'vignette.roundness', 'vignette.highlights']) b.append(sl(id, { enabled: vig }) || '');
    },
    grain: (b) => {
      const grain = (s) => (s.values['grain.amount'] || 0) !== 0;
      b.append(sl('grain.amount') || '', sl('grain.size', { enabled: grain }) || '', sl('grain.roughness', { enabled: grain }) || '');
    },
    sharpen: (b) => {
      const sharp = (s) => (s.values['detail.sharpenAmount'] || 0) > 0;
      b.append(sl('detail.sharpenAmount') || '');
      for (const id of ['detail.sharpenRadius', 'detail.sharpenDetail', 'detail.sharpenMasking']) b.append(sl(id, { enabled: sharp }) || '');
    },
    noise: (b) => add(b, 'detail.nrLuminance', 'detail.nrDetail', 'detail.nrContrast'),
    colorNoise: (b) => add(b, 'detail.nrColor', 'detail.nrColorDetail', 'detail.nrColorSmoothness'),
    hotPixels: (b) => {
      if (state.photo.raw) b.append(padded(checkbox(t('Remove Hot Pixels'), d.detail?.nr_outliers, (on) => merge({ detail: { nr_outliers: on } }, 'Remove Hot Pixels'))));
    },
    lens: (b, toggle = checkbox) => {
      b.append(padded(
        toggle(t('Remove Chromatic Aberration'), d.optics?.remove_ca, (on) => merge({ optics: { remove_ca: on } }, 'Remove CA')),
        toggle(t('Enable Lens Corrections'), d.optics?.lens_profile, (on) => merge({ optics: { lens_profile: on } }, 'Lens Corrections')),
      ));
      if (d.optics?.lens_profile) {
        const has = () => !!state.photo.lens;
        b.append(sl('optics.profileDistortion', { enabled: has }) || '', sl('optics.profileVignetting', { enabled: has }) || '');
      }
    },
    manual: (b) => {
      add(b, 'optics.distortion', 'optics.vignetting');
      b.append(sl('optics.vignettingMidpoint', { enabled: (s) => (s.values['optics.vignetting'] || 0) !== 0 }) || '');
    },
    defringe: (f) => {
      f.append(subTitle(t('Manual')));
      const purple = (s) => (s.values['optics.defringePurple'] || 0) > 0;
      const green = (s) => (s.values['optics.defringeGreen'] || 0) > 0;
      f.append(sl('optics.defringePurple') || '', sl('optics.defringePurpleHueLo', { enabled: purple }) || '', sl('optics.defringePurpleHueHi', { enabled: purple }) || '');
      f.append(sl('optics.defringeGreen') || '', sl('optics.defringeGreenHueLo', { enabled: green }) || '', sl('optics.defringeGreenHueHi', { enabled: green }) || '');
      f.append(subTitle(t('Lateral Chromatic Aberration')));
      add(f, 'optics.caRed', 'optics.caBlue');
    },
    calShadows: (b) => add(b, 'calibration.shadowsTint'),
    calRed: (b) => add(b, 'calibration.redHue', 'calibration.redSat'),
    calGreen: (b) => add(b, 'calibration.greenHue', 'calibration.greenSat'),
    calBlue: (b) => add(b, 'calibration.blueHue', 'calibration.blueSat'),
  };

  const bodies = {
    light: (b) => {
      parts.light(b);
      fly(b, 'curve', 'Curve', 'curve', parts.curve);
    },
    color: (b) => {
      parts.wb(b);
      parts.color(b);
      fly(b, 'mixer', bw ? 'B&W Mixer' : 'Color Mixer', 'radial', parts.mixer);
      fly(b, 'grading', 'Color Grading', 'gradeAll', parts.grading);
    },
    effects: (b) => {
      parts.effects(b);
      b.append(subTitle(t('Vignette')));
      parts.vignette(b);
      b.append(subTitle(t('Grain')));
      parts.grain(b);
    },
    detail: (b) => {
      parts.sharpen(b);
      b.append(subTitle(t('Noise Reduction')));
      parts.noise(b);
      parts.colorNoise(b);
      parts.hotPixels(b);
    },
    optics: (b) => {
      parts.lens(b);
      b.append(subTitle(t('Manual')));
      parts.manual(b);
      fly(b, 'defringe', 'Defringe', 'picker', parts.defringe);
    },
    calibration: (b) => {
      b.append(subTitle(t('Shadows')));
      parts.calShadows(b);
      for (const [title, k] of [['Red Primary', 'calRed'], ['Green Primary', 'calGreen'], ['Blue Primary', 'calBlue']]) {
        b.append(subTitle(t(title)));
        parts[k](b);
      }
    },
  };
  const sections = [...SECTIONS];
  // controls LightCraft adds to these sections later appear here, under More, until the panel names them
  const known = new Set(KNOWN);
  const extra = app.catalog.controls.filter((c) => ['light', 'color', 'effects', 'vignette', 'grading', 'grain', 'detail', 'optics', 'calibration', 'curve', 'mixer'].includes(c.section) && !known.has(c.id) && !/^(hdr\.|enhance\.|optics\.ai|lensBlur\.)/.test(c.id));
  if (extra.length) {
    sections.push(['more', 'More', 'more']);
    bodies.more = (b) => extra.forEach((c) => b.append(sl(c.id) || ''));
  }

  if (app.compact && foot) return renderCompact(app, root, foot, { sections, bodies, parts, bw });
  // the profile browser, in the panel's place until Back (or Esc)
  if (ui.profileBrowser) return Profiles.render(app, root, { columns: 2, back: () => app.setUi({ profileBrowser: false }) });

  // camera and Edit header
  root.append(el('div', 'lc-camera', state.photo.camera || state.photo.name || ''));
  const head = el('div', 'lc-edit-head');
  head.append(el('div', 'lc-edit-title', t('Edit')));
  const buttons = row(
    textButton(t('Auto'), () => app.autoSettings(), { title: app.tip('Auto Settings', 'auto') }),
    textButton(t('B&W'), () => app.run('develop.treatment', {}), { active: bw, title: app.tip('Black & White', 'bw') }),
    el('span', 'grow'),
    textButton(t('Reset'), () => app.run('develop.reset', {}), { title: app.tip('Reset Edits', 'reset') }),
  );
  head.append(buttons);
  root.append(head, divider());
  profile(root);
  root.append(divider());
  for (const [id, title] of sections) {
    root.append(section({
      id, title, body: bodies[id],
      open: app.sectionOpen(id),
      enabled: !(d.disabled_sections || []).includes(id),
      onToggle: () => app.toggleSection(id),
      onEye: id === 'more' ? null : (on) => app.run('develop.sectionEnabled', { section: id, enabled: on }),
    }));
  }
}

// Phones, as the phone photo editors have it: one category at a time, picked in the row along the
// panel's bottom (Auto first and Reset last, both actions); the chosen one again folds the panel
// away, the row staying, so the photo has the room. A category starts with its switches and the
// buttons that open its larger tools (Curve; Color Grading, Color Mixer), each in a view of its
// own with the way back, or splits its controls into tabs (Effects | Vignette | Grain…), so the
// panel stays low and the photo keeps the width of the screen. The panel is as tall as what it
// holds (up to a limit, then it scrolls): a category of two sliders leaves the photo the rest.
function renderCompact(app, root, foot, { sections, bodies, parts, bw }) {
  const { t, state, ui } = app;
  const d = state.settings;
  const tabs = [...sections, ['profile', 'Profile', 'profileGrid']];
  const current = tabs.some(([id]) => id === ui.editTab) ? ui.editTab : 'light';
  const folded = !!ui.editFolded;
  root.classList.add('lc-compact');
  root.dataset.tab = current;

  // a category split into tabs, as the phone editors split theirs (they lie over the photo's foot:
  // app.js renderPanel). Calibration's seven sliders stay on one page, under their headings.
  const TABS = {
    effects: [['effects', 'Effects'], ['vignette', 'Vignette'], ['grain', 'Grain']],
    detail: [['sharpen', 'Sharpening'], ['noise', 'Noise Reduction'], ['colorNoise', 'Color Noise Reduction']],
    optics: [['lens', 'Lens Corrections'], ['manual', 'Manual'], ['defringe', 'Defringe']],
  };
  // the larger tools a category opens in a view of their own
  const VIEWS = {
    curve: ['light', 'Curve', parts.curve],
    grading: ['color', 'Color Grading', parts.grading],
    mixer: ['color', bw ? 'B&W Mixer' : 'Color Mixer', parts.mixer],
  };
  const view = VIEWS[ui.editView]?.[0] === current ? ui.editView : '';
  const opener = (id, icon) => {
    const b = el('button', 'lc-open-btn');
    b.type = 'button';
    b.dataset.view = id;
    b.innerHTML = svg(icon, 18);
    b.append(el('span', null, t(VIEWS[id][1])));
    b.addEventListener('click', () => app.setUi({ editView: id, tool: '' }));
    return b;
  };

  if (folded) {
    // (nothing above the row while folded)
  } else if (current === 'profile') {
    Profiles.strip(app, root);
  } else if (view) {
    const head = el('div', 'lc-view-head');
    head.append(iconButton('chevronLeft', t('Back'), () => app.setUi({ editView: '', tool: '' })), el('span', 'lc-view-title', t(VIEWS[view][1])));
    root.append(head);
    VIEWS[view][2](root);
  } else {
    // a section whose effect is off says so, with the eye to turn it on again
    if (current !== 'more' && (d.disabled_sections || []).includes(current)) {
      const off = row(iconButton('eyeOff', t('Show / hide'), () => app.run('develop.sectionEnabled', { section: current, enabled: true })), el('span', 'lc-hint', t('Show / hide')));
      off.classList.add('lc-pad');
      root.append(off);
    }
    if (current === 'light') {
      // the histogram's clipping warnings, which a phone has no room to show: both at once, as J
      const clipping = () => !!(app.ui.clipShadows || app.ui.clipHighlights);
      const clip = switchToggle(t('Clipping'), clipping(), (on) => app.setUi({ clipShadows: on, clipHighlights: on }));
      clip.dataset.action = 'clipping';
      app.bind(() => (clip.querySelector('input').checked = clipping()));
      const top = row(clip, el('span', 'grow'), opener('curve', 'curve'));
      top.classList.add('lc-pad', 'lc-top-row');
      root.append(top);
      parts.light(root);
    } else if (current === 'color') {
      const top = row(switchToggle(t('B&W'), bw, () => app.run('develop.treatment', {})), el('span', 'grow'), opener('grading', 'gradeAll'), opener('mixer', 'radial'));
      top.classList.add('lc-pad', 'lc-top-row');
      root.append(top);
      parts.wb(root);
      parts.color(root);
    } else if (TABS[current]) {
      const list = TABS[current];
      const sub = list.some(([k]) => k === ui.editSub?.[current]) ? ui.editSub[current] : list[0][0];
      const bar = el('div', 'lc-subtabs');
      bar.setAttribute('role', 'tablist');
      for (const [k, label] of list) {
        const b = el('button', 'lc-subtab', t(label));
        b.type = 'button';
        b.dataset.sub = k;
        b.setAttribute('role', 'tab');
        b.setAttribute('aria-selected', String(k === sub));
        b.addEventListener('click', () => app.setUi({ editSub: { ...(ui.editSub || {}), [current]: k }, tool: '' }));
        bar.append(b);
      }
      root.append(bar);
      if (sub === 'lens') parts.lens(root, switchToggle);
      else parts[sub](root);
      if (sub === 'noise') parts.hotPixels(root);
    } else {
      bodies[current](root);
    }
  }

  const bar = el('div', 'lc-cats');
  bar.setAttribute('role', 'tablist');
  const item = (id, label, icon, onClick, { selected = false, action = false } = {}) => {
    const b = el('button', `lc-cat${action ? ' action' : ''}`);
    b.type = 'button';
    if (id) b.dataset.tab = id;
    if (!action) {
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-selected', String(selected));
      b.setAttribute('aria-expanded', String(selected && !folded));
    }
    b.innerHTML = svg(icon, 20);
    b.append(el('span', 'lc-cat-label', t(label)));
    b.addEventListener('click', onClick);
    return b;
  };
  bar.append(item(null, 'Auto', 'wand', () => app.autoSettings(), { action: true }), el('span', 'lc-cat-sep'));
  for (const [id, title, icon] of tabs) {
    // the chosen category again folds the panel away (and opens it again)
    const pick = () => app.setUi(id === current ? { editFolded: !folded, tool: '' } : { editTab: id, editFolded: false, editView: '', tool: '' });
    bar.append(item(id, title, icon, pick, { selected: id === current }));
  }
  bar.append(el('span', 'lc-cat-sep'), item(null, 'Reset', 'reset', () => app.run('develop.reset', {}), { action: true }));
  foot.append(bar);
  // the chosen category in view
  requestAnimationFrame(() => {
    const sel = bar.querySelector('[aria-selected=true]');
    if (sel) bar.scrollLeft = Math.max(0, sel.offsetLeft - (bar.clientWidth - sel.offsetWidth) / 2);
  });
}

// A switch, as the phone editors show an on / off setting (a checkbox underneath).
function switchToggle(label, checked, onChange) {
  const l = el('label', 'lc-switch');
  const c = el('input');
  c.type = 'checkbox';
  c.setAttribute('role', 'switch');
  c.checked = !!checked;
  c.addEventListener('change', () => onChange(c.checked));
  l.append(c, el('span', 'lc-switch-track'), el('span', 'lc-switch-label', label));
  return l;
}

// ------------------------------------------------------------------------------- tone curve

const CHANNELS = [
  ['parametric', '#c8c8c8'],
  ['master', '#ffffff'],
  ['red', '#dd3333'],
  ['green', '#33bb55'],
  ['blue', '#3377ee'],
];
const CHANNEL_NAMES = { parametric: 'Parametric curve', master: 'Point curve', red: 'Red channel', green: 'Green channel', blue: 'Blue channel' };

function curveEditor(app, root) {
  const { t, ui } = app;
  const ch = ui.curveChannel;
  const bar = el('div', 'lc-row lc-pad lc-curve-bar');
  for (const [key, color] of CHANNELS) {
    const b = el('button', 'lc-curve-ch');
    b.type = 'button';
    b.title = `${t(CHANNEL_NAMES[key])} — ${t('double-click to reset it')}`;
    b.setAttribute('aria-pressed', String(ch === key));
    b.setAttribute('aria-label', t(CHANNEL_NAMES[key]));
    b.innerHTML = key === 'parametric' ? svg('curve', 16) : `<span class="dot" style="--c:${color}"></span>`;
    b.addEventListener('click', () => app.setUi({ curveChannel: key }));
    b.addEventListener('dblclick', () => app.run('curve.reset', { channel: key }));
    bar.append(b);
  }
  bar.append(el('span', 'grow'));
  bar.append(tatButton(app, 'curve'));
  root.append(bar);

  const wrap = el('div', 'lc-curve');
  const c = el('canvas');
  c.setAttribute('role', 'img');
  c.setAttribute('aria-label', t('Tone Curve'));
  wrap.append(c);
  root.append(wrap);
  let drag = null;
  let points = null;
  const pointsOf = (s) => {
    const raw = (s.settings.curve?.[ch] || []).filter((q) => Number.isFinite(q.x) && Number.isFinite(q.y)).sort((a, b) => a.x - b.x);
    return raw.length >= 2 ? raw.map((q) => ({ x: q.x, y: q.y })) : [{ x: 0, y: 0 }, { x: 1, y: 1 }];
  };
  const color = CHANNELS.find((x) => x[0] === ch)[1];
  const draw = () => {
    const dpr = window.devicePixelRatio || 1;
    const size = Math.round(c.clientWidth * dpr);
    if (!size) return;
    if (c.width !== size) c.width = c.height = size;
    const g = c.getContext('2d');
    g.fillStyle = '#1c1c1c';
    g.fillRect(0, 0, size, size);
    // the photo's histogram behind the curve
    const h = app.histogramBins;
    if (h) {
      const bins = ch === 'red' ? [h[0]] : ch === 'green' ? [h[1]] : ch === 'blue' ? [h[2]] : [h[3]];
      const peak = Math.max(1, ...bins[0].slice(2, 254));
      g.fillStyle = 'rgba(255,255,255,.09)';
      g.beginPath();
      g.moveTo(0, size);
      for (let i = 0; i < 256; i++) g.lineTo((i / 255) * size, size - Math.min(1, Math.sqrt(bins[0][i] / peak)) * size * 0.9);
      g.lineTo(size, size);
      g.fill();
    }
    g.strokeStyle = 'rgba(255,255,255,.08)';
    g.lineWidth = 1;
    for (let k = 1; k < 4; k++) {
      const v = Math.round((k * size) / 4) + 0.5;
      g.beginPath();
      g.moveTo(v, 0);
      g.lineTo(v, size);
      g.moveTo(0, v);
      g.lineTo(size, v);
      g.stroke();
    }
    g.strokeStyle = 'rgba(255,255,255,.16)';
    g.beginPath();
    g.moveTo(0, size);
    g.lineTo(size, 0);
    g.stroke();
    g.lineWidth = 2 * dpr;
    g.strokeStyle = color;
    g.beginPath();
    if (ch === 'parametric') {
      const ys = app.state.parametricCurve || [];
      ys.forEach((y, i) => {
        const x = (i / (ys.length - 1)) * size, yy = (1 - y) * size;
        if (i) g.lineTo(x, yy);
        else g.moveTo(x, yy);
      });
      g.stroke();
      // the region splits
      const cv = app.state.settings.curve || {};
      g.strokeStyle = 'rgba(255,255,255,.25)';
      g.lineWidth = 1;
      for (const s of [cv.split_shadows ?? 25, cv.split_mid ?? 50, cv.split_highlights ?? 75]) {
        const x = (s / 100) * size;
        g.beginPath();
        g.moveTo(x, size - 6 * dpr);
        g.lineTo(x, size);
        g.stroke();
      }
    } else {
      const pts = points || pointsOf(app.state);
      for (let k = 0; k <= 96; k++) {
        const x = k / 96, y = Math.min(1, Math.max(0, monotone(pts, x)));
        if (k) g.lineTo(x * size, (1 - y) * size);
        else g.moveTo(x * size, (1 - y) * size);
      }
      g.stroke();
      g.fillStyle = color;
      for (const [i, q] of pts.entries()) {
        g.beginPath();
        g.arc(q.x * size, (1 - q.y) * size, (drag?.i === i ? 5.5 : 4) * dpr, 0, Math.PI * 2);
        g.fill();
      }
    }
  };
  new ResizeObserver(draw).observe(c);
  app.bind(() => {
    if (!drag) points = null;
    draw();
  });
  app.onHistogram = draw;

  const pos = (e) => {
    const r = c.getBoundingClientRect();
    return { x: (e.clientX - r.left) / r.width, y: 1 - (e.clientY - r.top) / r.height, w: r.width };
  };
  const send = () => {
    const pts = points.filter((_, i) => !(drag?.removing && i === drag.i));
    app.run('develop.curve', { channel: ch, points: pts.map((q) => [round4(q.x), round4(q.y)]) }, { slot: `curve:${ch}` });
  };
  c.addEventListener('pointerdown', (e) => {
    const p = pos(e);
    c.setPointerCapture(e.pointerId);
    if (ch === 'parametric') {
      // drag up or down in a region to move it (the region the point is in)
      const cv = app.state.settings.curve || {};
      const x = p.x * 100;
      const region = x < (cv.split_shadows ?? 25) ? 'shadows' : x < (cv.split_mid ?? 50) ? 'darks' : x < (cv.split_highlights ?? 75) ? 'lights' : 'highlights';
      drag = { region, v: app.state.values[`curve.${region}`] || 0, travel: 0, lx: e.clientX, ly: e.clientY };
      app.begin('Tone Curve');
      return;
    }
    points = pointsOf(app.state);
    const reach = 12 / p.w;
    let i = points.findIndex((q) => Math.hypot(q.x - p.x, q.y - p.y) < reach);
    if (i < 0) {
      const x = Math.min(0.999, Math.max(0.001, p.x));
      const at = points.findIndex((q) => q.x > x);
      i = at < 0 ? points.length : at;
      points.splice(i, 0, { x, y: Math.min(1, Math.max(0, monotone(points, x))) });
    }
    drag = { i, lx: e.clientX, ly: e.clientY };
    app.begin('Point Curve');
    send();
    draw();
  });
  c.addEventListener('pointermove', (e) => {
    if (!drag) return;
    // ⌥-drag = fine adjustment, as in LightCraft (and Lightroom): a tenth of the pointer's motion,
    // from where the curve is, so pressing ⌥ mid-drag makes nothing jump
    const fine = e.altKey ? 0.1 : 1;
    const dx = e.clientX - drag.lx, dy = e.clientY - drag.ly;
    drag.lx = e.clientX;
    drag.ly = e.clientY;
    if (drag.region) {
      drag.travel += dy * fine;
      const v = Math.max(-100, Math.min(100, Math.round(drag.v - drag.travel * 0.5)));
      app.run('develop.set', { control: `curve.${drag.region}`, value: v }, { slot: `set:curve.${drag.region}` });
      return;
    }
    let p = pos(e);
    const i = drag.i;
    const end = i === 0 || i === points.length - 1;
    if (e.altKey) {
      const r = c.getBoundingClientRect();
      p = { x: points[i].x + (dx / r.width) * fine, y: points[i].y - (dy / r.height) * fine };
    }
    drag.removing = !end && !e.altKey && (p.y < -0.12 || p.y > 1.12 || p.x < -0.12 || p.x > 1.12);
    const lo = i === 0 ? 0 : points[i - 1].x + 0.01;
    const hi = i === points.length - 1 ? 1 : points[i + 1].x - 0.01;
    points[i] = { x: end ? points[i].x : Math.min(hi, Math.max(lo, p.x)), y: Math.min(1, Math.max(0, p.y)) };
    send();
    draw();
  });
  const up = () => {
    if (!drag) return;
    if (drag.removing) {
      points.splice(drag.i, 1);
      drag = null;
      send();
    }
    drag = null;
    app.end();
  };
  c.addEventListener('pointerup', up);
  c.addEventListener('pointercancel', up);
  c.addEventListener('dblclick', (e) => {
    if (ch === 'parametric') return;
    const p = pos(e);
    const pts = pointsOf(app.state);
    const i = pts.findIndex((q) => Math.hypot(q.x - p.x, q.y - p.y) < 12 / p.w);
    if (i > 0 && i < pts.length - 1) {
      pts.splice(i, 1);
      app.run('develop.curve', { channel: ch, points: pts.map((q) => [q.x, q.y]) });
    }
  });

  if (ch === 'parametric') {
    for (const id of ['curve.highlights', 'curve.lights', 'curve.darks', 'curve.shadows']) root.append(controlSlider(app, id) || '');
    const splits = el('details', 'lc-details');
    splits.append(el('summary', 'lc-subtitle', t('Splits')));
    for (const id of ['curve.splitShadows', 'curve.splitMid', 'curve.splitHighlights']) splits.append(controlSlider(app, id) || '');
    root.append(splits);
  }
  root.append(controlSlider(app, 'curve.refineSaturation') || '');
}

const round4 = (v) => Math.round(v * 10000) / 10000;

// Monotone cubic through the points, for drawing (LightCraft renders from the points themselves).
function monotone(pts, x) {
  const n = pts.length;
  if (n < 2 || x <= pts[0].x) return pts[0]?.y ?? x;
  if (x >= pts[n - 1].x) return pts[n - 1].y;
  const d = [];
  for (let i = 0; i < n - 1; i++) d.push((pts[i + 1].y - pts[i].y) / Math.max(1e-9, pts[i + 1].x - pts[i].x));
  const m = [d[0]];
  for (let i = 1; i < n - 1; i++) m.push(d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2);
  m.push(d[n - 2]);
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) {
      m[i] = m[i + 1] = 0;
      continue;
    }
    const a = m[i] / d[i], b = m[i + 1] / d[i], s = a * a + b * b;
    if (s > 9) {
      const k = 3 / Math.sqrt(s);
      m[i] = k * a * d[i];
      m[i + 1] = k * b * d[i];
    }
  }
  let i = 0;
  while (i < n - 2 && x > pts[i + 1].x) i++;
  const h = pts[i + 1].x - pts[i].x, s = (x - pts[i].x) / h;
  return (2 * s ** 3 - 3 * s ** 2 + 1) * pts[i].y + (s ** 3 - 2 * s ** 2 + s) * h * m[i] + (-2 * s ** 3 + 3 * s ** 2) * pts[i + 1].y + (s ** 3 - s ** 2) * h * m[i + 1];
}

// ------------------------------------------------------------------------------- targeted adjustment

function tatButton(app, target) {
  const tool = `tat:${target}`;
  const on = app.ui.tool === tool;
  return iconButton('target', app.t('Targeted adjustment: drag up/down on the photo to adjust the colours there'), () => {
    app.setUi({ tool: on ? '' : tool });
    if (!on) app.toast(app.t('Targeted adjustment on: drag up or down on the photo · Esc to stop'));
  }, { active: on, size: 18 });
}

// ------------------------------------------------------------------------------- colour mixer

function mixer(app, root) {
  const { t, ui, state } = app;
  const d = state.settings;
  if (d.treatment === 'bw') {
    root.append(row(el('span', 'grow'), tatButton(app, 'lum')));
    BANDS.forEach((b, i) => root.append(controlSlider(app, `bw.${b}`, { label: BAND_NAMES[i] }) || ''));
    return;
  }
  root.append(padded(segmented([['mixer', t('Mixer')], ['point', t('Point Color')]], ui.mixerTab, (k) => app.setUi({ mixerTab: k, tool: '' }))));
  if (ui.mixerTab === 'point') return pointColor(app, root);
  root.append(el('div', 'lc-label-small lc-pad', t('Adjust')));
  root.append(padded(segmented([['hsl', 'HSL'], ['color', t('Color')]], ui.mixerAdjust, (k) => app.setUi({ mixerAdjust: k }))));
  if (ui.mixerAdjust === 'color') {
    const sel = BANDS.includes(ui.mixerBand) ? ui.mixerBand : 'red';
    const sw = el('div', 'lc-swatches lc-pad');
    BANDS.forEach((b, i) => {
      const s = el('button', 'lc-swatch');
      s.type = 'button';
      s.style.setProperty('--c', bandColor(i));
      s.setAttribute('aria-pressed', String(b === sel));
      s.setAttribute('aria-label', t(BAND_NAMES[i]));
      s.addEventListener('click', () => app.setUi({ mixerBand: b }));
      sw.append(s);
    });
    root.append(sw);
    const tat = row(el('span', 'lc-ico-dim', ''), ...[['hue', 'Hue'], ['sat', 'Saturation'], ['lum', 'Luminance']].map(([k, l]) =>
      textButton(t(l), () => app.setUi({ tool: ui.tool === `tat:${k}` ? '' : `tat:${k}` }), { active: ui.tool === `tat:${k}` })));
    tat.firstChild.innerHTML = svg('target', 18);
    tat.classList.add('lc-pad');
    root.append(tat);
    for (const [k, l] of [['hue', 'Hue'], ['sat', 'Saturation'], ['lum', 'Luminance']]) root.append(controlSlider(app, `mixer.${sel}.${k}`, { label: l }) || '');
    return;
  }
  const groups = [['hue', t('Hue')], ['sat', t('Saturation')], ['lum', t('Luminance')], ['all', t('All')]];
  root.append(padded(groupTabs(groups, ui.mixerGroup, (k) => app.setUi({ mixerGroup: k }))));
  const shown = ui.mixerGroup === 'all' ? groups.slice(0, 3) : groups.filter((g) => g[0] === ui.mixerGroup);
  for (const [key, label] of shown) {
    const head = row(tatButton(app, key));
    if (shown.length > 1) head.append(el('strong', 'lc-group-head', label));
    head.classList.add('lc-pad');
    root.append(head);
    BANDS.forEach((b, i) => root.append(controlSlider(app, `mixer.${b}.${key}`, { label: BAND_NAMES[i] }) || ''));
  }
}

// Point Color: the samples, the selected one's field and sliders (point-color.js, shared with a
// mask's Point Color group).
function pointColor(app, root) {
  pointColorBlock(app, root);
}

// ------------------------------------------------------------------------------- colour grading

// (edit/grading.rs: Global is the whole picture's tint, not a tonal range, and stands a little apart)
const GRADING_TABS = [['3way', '3-Way', 'gradeAll'], ['shadows', 'Shadows', 'gradeShadows'], ['midtones', 'Midtones', 'gradeMidtones'], ['highlights', 'Highlights', 'gradeHighlights'], ['global', 'Global', 'gradeGlobal']];

function grading(app, root) {
  const { t, ui } = app;
  const mode = GRADING_TABS.some(([k]) => k === ui.gradingMode) ? ui.gradingMode : '3way';
  const tabs = row(...GRADING_TABS.map(([k, label, icon]) => {
    const b = iconButton(icon, t(label), () => app.setUi({ gradingMode: k }), { active: k === mode });
    b.dataset.grading = k;
    if (k === 'global') {
      b.classList.add('lc-grade-global');
      // a dot while the Global wheel has saturation or luminance, so a tint that came with an
      // import is seen from the other tabs (`global_tab_marks`)
      const mark = () => {
        const v = app.state.values;
        const edited = (v['grading.global.sat'] ?? 0) !== 0 || (v['grading.global.lum'] ?? 0) !== 0;
        b.classList.toggle('edited', edited);
        b.setAttribute('aria-description', edited ? t('Changed') : '');
      };
      mark();
      app.bind(mark);
    }
    return b;
  }));
  tabs.classList.add('lc-pad');
  root.append(tabs);
  if (mode === '3way') {
    const box = el('div', 'lc-wheels3');
    for (const [k, label] of [['midtones', 'Midtones'], ['shadows', 'Shadows'], ['highlights', 'Highlights']]) box.append(wheel(app, k, t(label), 80));
    root.append(box);
    for (const id of ['grading.shadows.lum', 'grading.midtones.lum', 'grading.highlights.lum']) root.append(controlSlider(app, id) || '');
  } else {
    const box = el('div', 'lc-wheel1');
    box.append(wheel(app, mode, t(GRADING_TABS.find((g) => g[0] === mode)[1]), 160));
    root.append(box);
    for (const p of ['hue', 'sat', 'lum']) root.append(controlSlider(app, `grading.${mode}.${p}`) || '');
  }
  // Blending and Balance shape the tonal ranges; neither changes the Global wheel
  if (mode !== 'global') for (const id of ['grading.blending', 'grading.balance']) root.append(controlSlider(app, id) || '');
}

let DISC = new Map();

// A colour wheel: the angle is the hue (0° to the right, counter-clockwise), the distance from
// the centre the saturation (`grading_wheel` in edit/grading.rs).
function wheel(app, range, label, size) {
  const box = el('div', 'lc-wheel');
  const c = el('canvas');
  c.style.width = c.style.height = `${size}px`;
  c.setAttribute('role', 'img');
  c.setAttribute('aria-label', `${app.t('Color wheel')} ${label}`);
  c.title = app.t('Drag to set hue and saturation. Hold Shift to keep the hue, Cmd/Ctrl to keep the saturation, Alt/Option to fine-adjust. Double-click to reset.');
  const read = el('span', 'lc-wheel-read');
  box.append(read, c, el('span', 'lc-wheel-label', label));
  const hueId = `grading.${range}.hue`, satId = `grading.${range}.sat`;
  let cur = null;
  const draw = () => {
    const dpr = window.devicePixelRatio || 1;
    const px = Math.round(size * dpr);
    c.width = c.height = px;
    const g = c.getContext('2d');
    if (!DISC.has(px)) DISC.set(px, disc(px));
    g.putImageData(DISC.get(px), 0, 0);
    const v = app.state.values;
    const hue = cur?.hue ?? v[hueId] ?? 0, sat = cur?.sat ?? v[satId] ?? 0;
    const R = px / 2 - 1, a = (hue * Math.PI) / 180;
    const x = px / 2 + Math.cos(a) * R * (sat / 100), y = px / 2 - Math.sin(a) * R * (sat / 100);
    g.fillStyle = '#fff';
    g.beginPath();
    g.arc(px / 2, px / 2, 2 * dpr, 0, Math.PI * 2);
    g.fill();
    g.beginPath();
    g.arc(x, y, 5 * dpr, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = '#000';
    g.lineWidth = dpr;
    g.stroke();
    read.textContent = `H ${Math.round(hue)}°  S ${Math.round(sat)}`;
  };
  draw();
  app.bind(() => {
    if (!cur) draw();
  });
  // Modifiers, as LightCraft's wheels (`WheelGrab` / `wheel_pick` in edit/grading.rs): Shift keeps
  // the hue (the saturation is the pointer along that hue's spoke), Cmd/Ctrl keeps the saturation
  // (Shift wins when both are down), Alt moves the puck a tenth as far as the pointer. Pressing or
  // releasing one mid-drag grabs the puck again as it is at that moment, so nothing jumps.
  const at = (e) => {
    const r = c.getBoundingClientRect();
    return { x: e.clientX - r.left - r.width / 2, y: r.height / 2 - (e.clientY - r.top), rad: Math.max(1, r.width / 2) };
  };
  const angle = (x, y) => ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
  // (Cmd on a Mac, where Ctrl-click is the context menu; Ctrl elsewhere)
  const modsOf = (e) => `${e.shiftKey ? 'h' : ''}${(MAC ? e.metaKey : e.ctrlKey) && !e.shiftKey ? 's' : ''}${e.altKey ? 'f' : ''}`;
  const grabAt = (e, hue, sat) => {
    const p = at(e);
    sat = Number.isFinite(sat) ? Math.min(100, Math.max(0, sat)) : 0;
    // a puck at the centre has no hue yet: the pointer's angle is it
    hue = Number.isFinite(hue) && sat >= 1 ? ((hue % 360) + 360) % 360 : angle(p.x, p.y);
    return { mods: modsOf(e), hue, sat, ox: p.x, oy: p.y };
  };
  const pick = (e, g) => {
    let { x, y, rad } = at(e);
    if (g.mods.includes('f')) {
      // the puck where it was, moved a tenth of the pointer's travel since the grab
      const a = (g.hue * Math.PI) / 180;
      x = Math.cos(a) * rad * (g.sat / 100) + (x - g.ox) * 0.1;
      y = Math.sin(a) * rad * (g.sat / 100) + (y - g.oy) * 0.1;
    }
    let hue, sat;
    if (g.mods.includes('h')) {
      const a = (g.hue * Math.PI) / 180;
      hue = g.hue;
      sat = Math.min(100, Math.max(0, ((x * Math.cos(a) + y * Math.sin(a)) / rad) * 100));
    } else {
      hue = angle(x, y);
      sat = g.mods.includes('s') ? g.sat : Math.min(100, (Math.hypot(x, y) / rad) * 100);
    }
    return { hue: Math.round(hue), sat: Math.round(sat) };
  };
  let grab = null;
  const apply = (e) => {
    cur = pick(e, grab);
    app.run('develop.set', { values: { [hueId]: cur.hue, [satId]: cur.sat } }, { slot: `wheel:${range}` });
    draw();
  };
  c.addEventListener('pointerdown', (e) => {
    c.setPointerCapture(e.pointerId);
    const v = app.state.values;
    grab = grabAt(e, v[hueId] ?? 0, v[satId] ?? 0);
    app.begin(`${label}`);
    apply(e);
  });
  c.addEventListener('pointermove', (e) => {
    if (!grab) return;
    if (modsOf(e) !== grab.mods) grab = grabAt(e, cur?.hue, cur?.sat);
    apply(e);
  });
  const up = () => {
    if (!grab) return;
    grab = null;
    app.end();
    setTimeout(() => (cur = null), 300);
  };
  c.addEventListener('pointerup', up);
  c.addEventListener('pointercancel', up);
  c.addEventListener('dblclick', () => app.run('develop.set', { values: { [hueId]: 0, [satId]: 0 } }));
  // focused, the arrows nudge it (`nudge_wheel`): Left / Right turn the hue by 1°, Up / Down the
  // saturation by 1; Shift: 5
  c.tabIndex = 0;
  // (key repeats come faster than the engine answers: each steps from the one before, not from the
  // state, until the state has caught up)
  let keyed = null;
  c.addEventListener('keydown', (e) => {
    const step = e.shiftKey ? 5 : 1;
    const v = app.state.values;
    const fresh = keyed && performance.now() - keyed.at < 1000;
    const hue = fresh ? keyed.hue : Number.isFinite(v[hueId]) ? v[hueId] : 0;
    const sat = fresh ? keyed.sat : Number.isFinite(v[satId]) ? v[satId] : 0;
    let next = null;
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') next = { hue: (((Math.round(hue + (e.key === 'ArrowRight' ? step : -step))) % 360) + 360) % 360, sat };
    else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') next = { hue, sat: Math.min(100, Math.max(0, Math.round(sat + (e.key === 'ArrowUp' ? step : -step)))) };
    if (!next) return;
    e.preventDefault();
    e.stopPropagation();
    keyed = { ...next, at: performance.now() };
    const values = {};
    if (next.hue !== hue) values[hueId] = next.hue;
    if (next.sat !== sat) values[satId] = next.sat;
    if (Object.keys(values).length) app.run('develop.set', { values }, { slot: `wheel:${range}`, merge: (a, b) => ({ values: { ...a.values, ...b.values } }) });
  });
  c.addEventListener('blur', () => (keyed = null));
  c.addEventListener('pointerdown', () => (keyed = null));
  return box;
}

function disc(px) {
  const img = new ImageData(px, px);
  const R = px / 2 - 1;
  for (let j = 0; j < px; j++) {
    for (let i = 0; i < px; i++) {
      const dx = i + 0.5 - px / 2, dy = px / 2 - (j + 0.5);
      const r = Math.hypot(dx, dy);
      if (r > R + 1) continue;
      let h = (Math.atan2(dy, dx) * 180) / Math.PI;
      if (h < 0) h += 360;
      const s = Math.min(1, r / R);
      const [cr, cg, cb] = hsv(h, s, 1);
      const k = (j * px + i) * 4;
      img.data[k] = cr * 255;
      img.data[k + 1] = cg * 255;
      img.data[k + 2] = cb * 255;
      img.data[k + 3] = r > R ? 255 * (R + 1 - r) : 255;
    }
  }
  return img;
}

function hsv(h, s, v) {
  const f = (n) => {
    const k = (n + h / 60) % 6;
    return v - v * s * Math.max(0, Math.min(k, 4 - k, 1));
  };
  return [f(5), f(3), f(1)];
}

// Every control the panel places itself (anything else in these sections shows under More).
const KNOWN = [
  'light.exposure', 'light.contrast', 'light.highlights', 'light.shadows', 'light.whites', 'light.blacks',
  'curve.highlights', 'curve.lights', 'curve.darks', 'curve.shadows', 'curve.splitShadows', 'curve.splitMid', 'curve.splitHighlights', 'curve.refineSaturation',
  'wb.temp', 'wb.tint', 'color.vibrance', 'color.saturation',
  ...BANDS.flatMap((b) => ['hue', 'sat', 'lum'].map((k) => `mixer.${b}.${k}`)),
  ...['shadows', 'midtones', 'highlights', 'global'].flatMap((r) => ['hue', 'sat', 'lum'].map((k) => `grading.${r}.${k}`)), 'grading.blending', 'grading.balance',
  'effects.texture', 'effects.clarity', 'effects.dehaze', 'vignette.amount', 'vignette.midpoint', 'vignette.feather', 'vignette.roundness', 'vignette.highlights',
  'grain.amount', 'grain.size', 'grain.roughness',
  'detail.sharpenAmount', 'detail.sharpenRadius', 'detail.sharpenDetail', 'detail.sharpenMasking', 'detail.nrLuminance', 'detail.nrDetail', 'detail.nrContrast', 'detail.nrColor', 'detail.nrColorDetail', 'detail.nrColorSmoothness',
  'optics.distortion', 'optics.vignetting', 'optics.vignettingMidpoint', 'optics.profileDistortion', 'optics.profileVignetting', 'optics.defringePurple', 'optics.defringePurpleHueLo', 'optics.defringePurpleHueHi', 'optics.defringeGreen', 'optics.defringeGreenHueLo', 'optics.defringeGreenHueHi', 'optics.caRed', 'optics.caBlue',
  'calibration.shadowsTint', 'calibration.redHue', 'calibration.redSat', 'calibration.greenHue', 'calibration.greenSat', 'calibration.blueHue', 'calibration.blueSat',
];
