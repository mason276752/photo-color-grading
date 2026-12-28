// Convert Negative (`lightcraft/crates/ui-egui/src/panels/negative.rs`, Photo ▸ Convert Negative):
// a scanned film negative as a positive. Simple shows the film preset and six sliders. Advanced
// adds the film base and a gray point picked from the scan with the selector (the `negBase` /
// `negGray` tools, which run `develop.negativePick`), how the measurement balances colour, the
// measurement's border, the tone profile, white balance, colour look, the tone sliders and the
// toning controls. The sliders are develop controls (`negative.*`); everything else goes through
// `develop.negative`. Crop to Frame (`crop.toFilmFrame`) finds the exposed frame of the scan.

import { checkbox, divider, dropdown, el, hint, iconButton, padded, row, subTitle, textButton } from '../widgets.js';
import { controlSlider, panelHeader, plainSlider } from './common.js';

// The Simple panel's sliders, then the tone sliders Advanced adds, then its toning controls under
// their small headings.
const SIMPLE = ['negative.exposure', 'negative.brightness', 'negative.contrast', 'negative.temp', 'negative.tint', 'negative.saturation'];
const ADVANCED = ['negative.highlights', 'negative.shadows', 'negative.whites', 'negative.blacks', 'negative.fade', 'negative.glow', 'negative.range'];
const TONING = [
  [null, ['negative.separation']],
  ['Highlight Tint', ['negative.highlightHue', 'negative.highlightAmount', 'negative.highlightReach']],
  ['Shadow Tint', ['negative.shadowHue', 'negative.shadowAmount', 'negative.shadowReach']],
  ['Mid-tone Tint', ['negative.midHue', 'negative.midAmount']],
  [null, ['negative.highlightRolloff', 'negative.shadowRolloff']],
];
// Menu labels of the film model's tone profiles, colour looks and white balance presets.
const TONES = [
  ['lab_standard', 'Lab Standard'], ['lab_soft', 'Lab Soft'], ['lab_hard', 'Lab Hard'], ['lab_highlight_soft', 'Lab Highlight Soft'],
  ['lab_highlight_hard', 'Lab Highlight Hard'], ['lab_shadow_soft', 'Lab Shadow Soft'], ['lab_shadow_hard', 'Lab Shadow Hard'],
  ['linear', 'Linear'], ['linear_deep', 'Linear Deep'], ['linear_flat', 'Linear Flat'],
  ['cinematic', 'Cinematic'], ['cinematic_flat', 'Cinematic Flat'], ['cinematic_rich', 'Cinematic Rich'],
];
const LOOKS = [['neutral', 'Neutral'], ['lab_warm', 'Lab Warm'], ['lab_cool', 'Lab Cool'], ['print', 'Print'], ['clean', 'Clean']];
const WBS = [['as_is', 'As Shot'], ['warm', 'Warm'], ['cool', 'Cool'], ['tungsten_film', 'Tungsten Film']];
const BALANCES = [['neutral', 'Neutral'], ['scene', 'Scene Color']];
// Crop to Frame's choices (`crop.toFilmFrame`'s `format` and `method`), kept between visits.
export const FORMATS = [['auto', 'Auto'], ['35mm', '35 mm'], ['half', 'Half frame'], ['pano', 'Panoramic'], ['6x4.5', '6×4.5'], ['6x6', '6×6'], ['6x7', '6×7'], ['6x8', '6×8'], ['6x9', '6×9']];
export const METHODS = [['auto', 'Auto'], ['holder', 'Film holder'], ['picture', 'Picture']];
// The share of each edge the measurement leaves out (`DEFAULT_MEASURE_BORDER`), in percent.
const BORDER = { id: 'negative.border', label: 'Border', min: 0, max: 45, default: 8, step: 0.5, decimals: 1 };

export function structure(state) {
  const n = state.settings.negative || {};
  const d = state.settings;
  return JSON.stringify([
    state.photo?.id, n.enabled, n.advanced, (d.disabled_sections || []).includes('negative'), n.preset, n.tone, n.look, n.wb,
    n.measure_neutral, n.base, n.gray, !!n.measured, (state.tools.selected || []).length > 1,
  ]);
}

// Whether the photo converts and shows its Film Base and Gray Point rows: on, in Advanced, its
// section shown (`selectors_available`). The selectors need all of it.
export function selectorsAvailable(state) {
  const d = state?.settings;
  const n = d?.negative;
  return !!(n?.enabled && n.advanced && !(d.disabled_sections || []).includes('negative'));
}

// A linear channel as 0–255 sRGB, as a colour picker reports it.
const enc = (v) => {
  const x = Math.min(1, Math.max(0, v));
  return Math.round(255 * (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055));
};

export function render(app, root) {
  const { t, state, ui } = app;
  const d = state.settings;
  const n = d.negative || {};
  const set = (p) => app.run('develop.negative', p).then((r) => notMeasured(app, r));
  // (the renderer converts only while the section's eye is on too: the panel shows that as on)
  const hidden = !!n.enabled && (d.disabled_sections || []).includes('negative');
  const shown = !!n.enabled && !hidden;
  if ((!shown || !n.advanced) && ['negBase', 'negGray'].includes(ui.tool)) queueMicrotask(() => app.setUi({ tool: '' }));
  root.append(panelHeader(app, 'Convert Negative'));
  root.append(padded(checkbox(t('Film negative'), shown, (on) => {
    if (!on && ['negBase', 'negGray'].includes(app.ui.tool)) app.setUi({ tool: '' });
    set({ on });
  })));
  const modes = row(...[['Simple', false], ['Advanced', true]].map(([label, advanced]) => {
    const b = textButton(t(label), () => {
      if (!!n.advanced === advanced) return;
      if (!advanced && ['negBase', 'negGray'].includes(app.ui.tool)) app.setUi({ tool: '' });
      // (the mode alone: a conversion that is off stays off)
      set({ advanced, on: !!n.enabled });
    }, { active: !!n.advanced === advanced });
    b.dataset.mode = advanced ? 'advanced' : 'simple';
    b.disabled = hidden;
    return b;
  }));
  root.append(padded(modes));

  if (!shown) {
    root.append(padded(hint(t('Switch on to render this scan of a film negative as a positive.'))));
    root.append(padded(row(cropToFrameButton(app), doneButton(app))));
    frameOptions(app, root);
    return;
  }

  // the film preset, and what it brings (named by the Tone and Color menus' "From Preset" entries)
  const presets = app.catalog.filmPresets || [];
  const preset = presets.find((p) => p.name === n.preset) || presets[0] || { name: 'Standard' };
  root.append(padded(dropdown(presets.map((p) => [p.name, t(p.name)]), preset.name, (name) => set({ preset: name }), { label: t('Film'), title: t('Film') })));
  if (n.advanced) {
    pickerRow(app, root, 'negBase', 'Film Base', n.base, n.measured ? 'Measured' : 'From Preset', set);
    pickerRow(app, root, 'negGray', 'Gray Point', n.gray, 'None', set);
    root.append(padded(dropdown(BALANCES.map(([k, l]) => [k, t(l)]), n.measure_neutral === false ? 'scene' : 'neutral', (balance) => set({ balance }), { label: t('Measure'), title: t('Measure') })));
    // Border: shown as it moves, the scan measured again once, when the drag ends (one step)
    root.append(plainSlider(app, BORDER, {
      get: (s) => Math.round((s.settings.negative?.measure_border ?? 0.08) * 1e8) / 1e6,
      on: (phase, v) => {
        if (phase === 'end' || phase === 'set' || phase === 'reset') set({ border: v });
      },
    }));
  }
  for (const id of SIMPLE) root.append(controlSlider(app, id) || '');
  if (n.advanced) {
    root.append(divider());
    const choice = (key, label, current, options, from) => {
      const items = [];
      if (from) items.push(['', `${t('From Preset')} (${t(options.find(([k]) => k === from)?.[1] || from)})`]);
      items.push(...options.map(([k, l]) => [k, t(l)]));
      root.append(padded(dropdown(items, current || '', (v) => set({ [key]: v }), { label: t(label), title: t(label) })));
    };
    choice('tone', 'Tone', n.tone, TONES, preset.tone);
    choice('look', 'Color', n.look, LOOKS, preset.look);
    choice('wb', 'White Balance', n.wb || 'as_is', WBS, null);
    for (const id of ADVANCED) root.append(controlSlider(app, id) || '');
    for (const [title, ids] of TONING) {
      if (title) root.append(subTitle(t(title)));
      for (const id of ids) root.append(controlSlider(app, id) || '');
    }
  }
  root.append(divider());
  frameOptions(app, root);
  const actions = row(
    cropToFrameButton(app),
    textButton(t('Measure Again'), () => set({ measure: true })),
    doneButton(app),
  );
  actions.classList.add('lc-wrap');
  root.append(padded(actions));
  // (several frames selected: the roll's frames measured together, one measurement for them all)
  if ((state.tools.selected || []).length > 1) {
    root.append(padded(textButton(t('Measure Selection as a Roll'), () => app.run('develop.negativeRoll', {}).then((r) => notMeasured(app, r)))));
  }
  const border = Math.round((n.measure_border ?? 0.08) * 1e8) / 1e6;
  root.append(padded(hint(app.tf('The film base and levels are measured inside the crop, {} % in from each edge. Crop to Frame finds the picture and measures it again. Measure Again alone re-reads the current crop.', {}, border))));
}

// A conversion that couldn't be measured says why (the film preset's levels are used meanwhile).
function notMeasured(app, r) {
  const why = typeof r?.notMeasured === 'string' ? r.notMeasured : Array.isArray(r?.notMeasured) ? r.notMeasured.map((x) => x.reason).filter(Boolean)[0] : null;
  if (why) app.toast(`${app.t('The scan could not be measured, so the film preset’s levels are used')}: ${why}`, 6000);
  return r;
}

// The Film Base / Gray Point row: a swatch of the picked colour (none: what is used instead), the
// selector and Clear.
function pickerRow(app, root, tool, label, picked, fallback, set) {
  const { t, ui } = app;
  const line = row(el('span', 'lc-label-small', t(label)));
  const sw = el('span', 'lc-neg-swatch');
  sw.setAttribute('role', 'img');
  sw.setAttribute('aria-label', t(tool === 'negBase' ? 'Film Base color' : 'Gray Point color'));
  if (picked) {
    const [r, g, b] = picked.map(enc);
    sw.style.background = `rgb(${r} ${g} ${b})`;
    sw.title = `RGB ${r} ${g} ${b}`;
    line.append(sw);
  } else {
    line.append(sw, el('span', 'lc-hint', t(fallback)));
  }
  line.append(el('span', 'grow'));
  if (picked) {
    const clear = textButton(t('Clear'), () => set({ [tool === 'negBase' ? 'clearBase' : 'clearGray']: true }));
    clear.setAttribute('aria-label', t(tool === 'negBase' ? 'Clear Film Base' : 'Clear Gray Point'));
    line.append(clear);
  }
  const how = tool === 'negBase' ? 'Pick the film base from the unexposed border' : 'Pick something that should be gray';
  const active = ui.tool === tool;
  const pick = iconButton('picker', `${t(label)} (${t(how)})`, () => {
    app.setUi({ tool: active ? '' : tool });
    if (!active) app.toast(t(how));
  }, { active });
  pick.dataset.tool = tool;
  line.append(pick);
  line.classList.add('lc-pad');
  root.append(line);
}

// The Film format and Method Crop to Frame uses, kept in the page's settings.
function frameOptions(app, root) {
  const { t, ui } = app;
  const known = (v, list) => (list.some(([k]) => k === v) ? v : 'auto');
  root.append(padded(dropdown(FORMATS.map(([k, l]) => [k, t(l)]), known(ui.filmFormat, FORMATS), (v) => app.setUi({ filmFormat: v }), { label: t('Film format'), title: t('Film format') })));
  root.append(padded(dropdown(METHODS.map(([k, l]) => [k, t(l)]), known(ui.frameMethod, METHODS), (v) => app.setUi({ frameMethod: v }), { label: t('Method'), title: t('Method') })));
}

// Crop to Frame: `crop.toFilmFrame` with the kept Film format and Method, saying which method found
// the frame, or why none did.
function cropToFrameButton(app) {
  const { t, ui } = app;
  const b = textButton(t('Crop to Frame'), () => {
    const known = (v, list) => (list.some(([k]) => k === v) ? v : 'auto');
    app.run('crop.toFilmFrame', { format: known(ui.filmFormat, FORMATS), method: known(ui.frameMethod, METHODS) }).then((r) => {
      let message = t(r?.method === 'holder' ? 'Cropped to the frame found from the film holder' : 'Cropped to the frame found from the picture');
      if (r?.note) message = `${message}. ${t('The picked film base found no frame, so the base estimated from the scan was used')}`;
      if (r?.notMeasured) message = `${message}. ${t('The crop could not be measured, so the film preset’s levels are used')}: ${r.notMeasured}`;
      app.toast(message, r?.note || r?.notMeasured ? 6000 : 3200);
    }).catch(() => {});
  });
  b.dataset.action = 'cropToFrame';
  return b;
}

// Done (as Return): back to the panel the conversion was opened from.
function doneButton(app) {
  const b = textButton(app.t('Done'), () => app.leaveTool(), { active: true, title: app.tip('Done', 'done') });
  b.dataset.action = 'done';
  return b;
}

