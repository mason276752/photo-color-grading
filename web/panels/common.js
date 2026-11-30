// What every panel uses: sliders bound to LightCraft controls, and the panel title row.

import { Slider, el } from '../widgets.js';

// The relative white balance a photo without a Kelvin scale shows (JPEGs, raws without colour
// matrices): −100…100 around as shot. `k_to_rel` / `rel_to_k` in
// lightcraft/crates/ui-egui/src/panels/edit/sliders.rs.
export const kToRel = (k) => Math.min(100, Math.max(-100, (1e6 / 6500 - 1e6 / k) / 0.8));
export const relToK = (r) => 1e6 / (1e6 / 6500 - r * 0.8);

// A slider for LightCraft control `id` (`light.exposure`, `pointColor.0.hueShift`…): its range,
// default and track from the registry, its value from the photo, `develop.set` when moved (a drag
// is one undo step), `develop.resetControl` on double-click. `enabled` may be a function of the
// state; `command(value)` replaces `develop.set` (Straighten uses `crop.straighten`). Returns the
// row, or nothing for a control this LightCraft doesn't have.
export function controlSlider(app, id, { label, enabled = true, command } = {}) {
  let spec = app.specFor(id);
  if (!spec) return null;
  const relative = (id === 'wb.temp' || id === 'wb.tint') && app.state?.photo && !app.state.photo.kelvin;
  if (relative) spec = { ...spec, min: -100, max: 100, default: 0, step: 1, decimals: 0, positions: null, relative: true };
  const toShown = (v) => (relative ? (id === 'wb.temp' ? kToRel(v) : Math.min(100, Math.max(-100, v))) : v);
  const fromShown = (v) => (relative && id === 'wb.temp' ? relToK(v) : v);
  const isOn = () => (typeof enabled === 'function' ? !!enabled(app.state) : enabled);
  const set = command || ((v) => app.run('develop.set', { control: id, value: fromShown(v) }, { slot: `set:${id}` }));
  const s = new Slider(spec, {
    label: label ? app.t(label) : undefined,
    enabled: isOn(),
    value: toShown(app.state?.values?.[id] ?? spec.default),
    on: (phase, v) => {
      if (phase === 'begin') {
        app.begin(spec.label);
        app.dragging = id;
      } else if (phase === 'drag') set(v);
      else if (phase === 'end') {
        set(v);
        app.end();
        app.dragging = null;
      } else if (phase === 'set') set(v);
      else if (phase === 'reset') (command ? command(spec.default) : app.run('develop.resetControl', { control: id }));
    },
  });
  app.bind(() => {
    s.set(toShown(app.state?.values?.[id] ?? spec.default));
    s.setEnabled(isOn());
  });
  return s.el;
}

// A slider for something that isn't a registry control (a mask's adjustment, the Remove brush):
// `get(state)` reads it, `on(phase, value)` gets the slider's events.
export function plainSlider(app, spec, { get, on, enabled = true }) {
  const isOn = () => (typeof enabled === 'function' ? !!enabled(app.state) : enabled);
  const s = new Slider(spec, { label: app.t(spec.label), enabled: isOn(), value: get(app.state) ?? spec.default, on });
  app.bind(() => {
    s.set(get(app.state) ?? spec.default);
    s.setEnabled(isOn());
  });
  return s.el;
}

export function panelHeader(app, title) {
  return el('div', 'lc-panel-header', app.t(title));
}

// OKLCh (as Point Color stores its samples) → CSS colour.
export function oklch(l, c, h) {
  const a = c * Math.cos((h * Math.PI) / 180), b = c * Math.sin((h * Math.PI) / 180);
  const l_ = l + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = l - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = l - 0.0894841775 * a - 1.291485548 * b;
  const [L, M, S] = [l_ ** 3, m_ ** 3, s_ ** 3];
  const lin = [4.0767416621 * L - 3.3077115913 * M + 0.2309699292 * S, -1.2684380046 * L + 2.6097574011 * M - 0.3413193965 * S, -0.0041960863 * L - 0.7034186147 * M + 1.707614701 * S];
  const enc = (x) => Math.round(255 * Math.min(1, Math.max(0, x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055)));
  return `rgb(${lin.map(enc).join(' ')})`;
}
