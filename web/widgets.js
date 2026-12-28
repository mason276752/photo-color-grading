// The panel's building blocks, drawn as LightCraft draws them
// (`lightcraft/crates/ui-egui/src/widgets.rs`): slider rows with a hollow ring thumb on a thin
// coloured track, section headers with a chevron and a show/hide eye, inset "flyout" rows,
// segmented buttons, underlined group tabs and small bordered text buttons.

import { svg } from './icons.js';
import { t } from './i18n.js';

export function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

export function iconEl(name, size = 18) {
  const s = el('span', 'ico');
  s.innerHTML = svg(name, size);
  return s;
}

// ------------------------------------------------------------------ track colours

const BAND_COLORS = ['#aa0000', '#bb6600', '#aaaa00', '#009900', '#00aaaa', '#0044cc', '#7722aa', '#aa0077'];
const CHROME = [0x2d, 0x2d, 0x2d];
const rgb = (h) => {
  const v = parseInt(String(h).replace('#', ''), 16) || 0x808080;
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
};
const css = (c) => `rgb(${c.map((x) => Math.round(x)).join(' ')})`;
const lerp = (a, b, k) => a.map((x, i) => x + (b[i] - x) * k);
// egui's `gamma_multiply(k)` on an opaque colour, seen over the panel
const fade = (c, k) => c.map((x, i) => x * k + CHROME[i] * (1 - k));

export function trackStops(track) {
  const band = track?.band ?? 0;
  const me = rgb(BAND_COLORS[band]);
  switch (track?.kind) {
    case 'temp': return ['#193961', '#47566a', '#60666d', '#70705b', '#737339', '#75742a'];
    case 'tint': return ['#246123', '#2c552c', '#394739', '#4a3d4c', '#6b336b', '#872c87'];
    case 'gradient': return [track.from, track.to];
    case 'hue': {
      const prev = rgb(BAND_COLORS[(band + 7) % 8]);
      const next = rgb(BAND_COLORS[(band + 1) % 8]);
      return [prev, lerp(prev, me, 0.5), me, lerp(me, next, 0.5), next].map((c) => css(fade(c, 0.7)));
    }
    case 'sat': return [css(rgb('#454343')), css(lerp(rgb('#454343'), me, 0.6)), css(me)];
    case 'lum': return [css(fade(me, 0.2)), css(fade(me, 0.55)), css(lerp(me, [255, 255, 255], 0.35)), css(lerp(me, [255, 255, 255], 0.6))];
    case 'rainbow': return ['#aa0000', '#aaaa00', '#009900', '#00aaaa', '#0044cc', '#aa0077', '#aa0000'];
    default: return null;
  }
}
export const bandColor = (i) => BAND_COLORS[i];

// ------------------------------------------------------------------ values

// A value as the slider shows it (`shown_value` / `ControlSpec::format` upstream).
export function formatValue(spec, v) {
  if (!Number.isFinite(v)) return '';
  if (spec.id === 'wb.temp' && !spec.relative) return v.toFixed(0);
  const s = v.toFixed(spec.decimals ?? 0);
  if (!/[1-9]/.test(s)) return s.replace(/^-/, '');
  return v > 0 && spec.min < 0 ? `+${s}` : s;
}

export function snap(spec, v) {
  const step = spec.step || 1e-9;
  return Math.min(spec.max, Math.max(spec.min, Math.round(v / step) * step));
}

// ------------------------------------------------------------------ slider

// Shift-drag = fine adjustment, as LightCraft's sliders (`pointer_edit` / `fine_drag_value` in
// widgets.rs): the thumb moves a tenth of the pointer's travel along the track, from where it is
// (pressing Shift mid-drag doesn't make it jump, releasing it lets the thumb follow the pointer
// again), and the unrounded position is kept, so a slow drag adds up instead of rounding back to
// the same step on every move.
const FINE = 0.1;
// the travel under which a press counts as a click
const CLICK_SLOP = 3;
// the thumb's diameter (style.css): the track the thumb's centre travels is the input less that
const THUMB = 14;

// A LightCraft slider row. Double-click the label (or the track) to reset; click the value to
// type one; Shift-drag to fine-adjust. `on` gets ('begin' | 'drag' | 'end' | 'set' | 'reset', value).
export class Slider {
  constructor(spec, { label, enabled = true, value, on }) {
    this.spec = spec;
    this.on = on;
    this.dragging = false;
    this.value = value ?? spec.default;
    this.el = el('div', 'lc-slider');
    this.el.dataset.control = spec.id;
    const top = el('div', 'lc-slider-top');
    this.label = el('span', 'lc-slider-label', label ?? t(spec.label));
    this.text = el('input', 'lc-slider-value');
    this.text.inputMode = 'decimal';
    this.text.spellcheck = false;
    this.range = el('input', 'lc-range');
    this.range.type = 'range';
    const name = this.label.textContent;
    this.range.setAttribute('aria-label', name);
    this.text.setAttribute('aria-label', `${name} value`);
    this.label.title = `${name} — ${t('double-click to reset it')}`;
    top.append(this.label, this.text);
    this.el.append(top, this.range);
    this.setSpec(spec);
    this.setEnabled(enabled);

    // The browser's own slider drags without Shift. With Shift held, the moves below set the value
    // and whatever the browser's slider does meanwhile (jumping to the pointer) is undone.
    this.range.addEventListener('pointerdown', (e) => {
      // (a second finger on the slider being dragged: its preview, app.js wireInput; not a drag of its own)
      if (this.disabled || this.dragging) return;
      this.dragging = true;
      this.drag = { id: e.pointerId, x: e.clientX, travel: 0, shift: e.shiftKey, fine: null, jump: null };
      // (anywhere on the page: the pointer needn't stay on the thin track)
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', release);
      window.addEventListener('pointercancel', release);
      this.on('begin', this.value);
    });
    // after the browser slider's own `change`, which comes with the release
    const release = (e) => {
      if (e.pointerId === this.drag?.id) setTimeout(finish, 0);
    };
    const move = (e) => {
      const d = this.drag;
      if (!this.dragging || !d || e.pointerId !== d.id) return;
      const dx = e.clientX - d.x;
      d.x = e.clientX;
      d.travel += Math.abs(dx);
      d.shift = e.shiftKey;
      if (!e.shiftKey) {
        d.fine = null;
        return;
      }
      // the kept position, unless the value has moved off it meanwhile
      const step = this.spec.step || 1e-9;
      const kept = d.fine != null && Math.abs(snap(this.spec, this.valueAt(d.fine)) - this.value) < step / 2;
      const width = Math.max(1, this.range.getBoundingClientRect().width - THUMB);
      d.fine = Math.min(1, Math.max(0, (kept ? d.fine : this.position(this.value)) + (dx / width) * FINE));
      const v = snap(this.spec, this.valueAt(d.fine));
      const changed = Math.abs(v - this.value) > 1e-9;
      this.value = v;
      this.show();
      if (changed) this.on('drag', v);
    };
    const finish = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', release);
      window.removeEventListener('pointercancel', release);
      if (!this.dragging) return;
      const d = this.drag;
      // a Shift-click on the track still moves the thumb there, as a click does
      if (d?.shift && d.travel < CLICK_SLOP && d.jump != null && Math.abs(d.jump - this.value) > 1e-9) {
        this.value = d.jump;
        this.show();
      }
      this.dragging = false;
      this.drag = null;
      this.on('end', this.value);
    };
    const fine = () => this.dragging && this.drag?.shift;
    this.range.addEventListener('input', () => {
      if (fine()) {
        this.drag.jump ??= this.fromRange();
        this.show();
        return;
      }
      this.value = this.fromRange();
      this.show();
      if (this.dragging) this.on('drag', this.value);
    });
    this.range.addEventListener('change', () => {
      // (a fine value can lie between the browser slider's own steps: keep it)
      if (!fine()) this.value = this.fromRange();
      this.show();
      if (this.dragging) finish();
      else this.on('set', this.value);
    });
    for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) this.range.addEventListener(ev, () => setTimeout(finish, 0));
    const reset = () => {
      if (this.disabled) return;
      this.value = spec.default;
      this.show();
      this.on('reset', spec.default);
    };
    this.label.addEventListener('dblclick', reset);
    this.range.addEventListener('dblclick', reset);
    this.text.addEventListener('focus', () => this.text.select());
    this.text.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') this.text.blur();
      if (e.key === 'Escape') {
        this.show();
        this.text.blur();
      }
    });
    this.text.addEventListener('change', () => {
      const v = parseFloat(this.text.value.trim().replace(',', '.').replace(/[%Kk°\s]+$/, ''));
      if (!Number.isFinite(v) || this.disabled) return this.show();
      this.value = snap(this.spec, v);
      this.show();
      this.on('set', this.value);
    });
  }

  setSpec(spec) {
    this.spec = spec;
    const table = spec.positions;
    if (Array.isArray(table) && table.length > 1) {
      Object.assign(this.range, { min: 0, max: table.length - 1, step: 1 });
    } else {
      Object.assign(this.range, { min: spec.min, max: spec.max, step: spec.step || 'any' });
    }
    const stops = trackStops(spec.track);
    if (stops) this.range.style.setProperty('--track-bg', `linear-gradient(90deg, ${stops.join(', ')})`);
    else this.range.style.removeProperty('--track-bg');
    this.show();
  }

  setEnabled(on) {
    this.disabled = !on;
    this.el.classList.toggle('disabled', !on);
    this.range.disabled = !on;
    this.text.disabled = !on;
  }

  fromRange() {
    const table = this.spec.positions;
    const raw = Number(this.range.value);
    const v = Array.isArray(table) && table.length > 1 ? table[Math.round(raw)] : raw;
    return snap(this.spec, v);
  }

  // Where on the track (0…1) value `v` sits, and the value at track position `p`, not yet on the
  // steps (`ControlSpec::position` / `value_at`; a non-linear track has its `positions` table,
  // the value at every thousandth of the track, read between its entries).
  position(v) {
    const { min, max, positions: table } = this.spec;
    if (!(Array.isArray(table) && table.length > 1)) return Math.min(1, Math.max(0, (v - min) / (max - min || 1)));
    const n = table.length - 1;
    if (v <= table[0]) return 0;
    if (v >= table[n]) return 1;
    const i = Math.max(0, this.toRange(v) - 1);
    const a = table[i], b = table[i + 1];
    return (i + (b > a ? (v - a) / (b - a) : 0)) / n;
  }

  valueAt(p) {
    const { min, max, positions: table } = this.spec;
    if (!(Array.isArray(table) && table.length > 1)) return min + p * (max - min);
    const x = p * (table.length - 1);
    const i = Math.min(table.length - 2, Math.floor(x));
    return table[i] + (table[i + 1] - table[i]) * (x - i);
  }

  toRange(v) {
    const table = this.spec.positions;
    if (!(Array.isArray(table) && table.length > 1)) return v;
    let lo = 0, hi = table.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (table[mid] < v) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  set(v) {
    if (this.dragging || document.activeElement === this.text || !Number.isFinite(v)) return;
    this.value = v;
    this.show();
  }

  show() {
    this.range.value = this.toRange(this.value);
    if (document.activeElement !== this.text) this.text.value = formatValue(this.spec, this.value);
    this.el.classList.toggle('changed', Math.abs(this.value - this.spec.default) > 1e-9);
  }
}

// ------------------------------------------------------------------ structure

export function divider() {
  return el('div', 'lc-divider');
}

export function subTitle(text) {
  return el('div', 'lc-subtitle', text);
}

export function hint(text) {
  return el('p', 'lc-hint', text);
}

export function padded(...children) {
  const d = el('div', 'lc-pad');
  d.append(...children.filter(Boolean));
  return d;
}

export function row(...children) {
  const d = el('div', 'lc-row');
  d.append(...children.filter(Boolean));
  return d;
}

// A section: chevron + title, the eye that turns the section's effect off and on (shown while
// the pointer is on the header, or while it is off), and its body.
// `changed`: a folded section whose values are set shows a small dot (`changed_mark`).
export function section({ id, title, open, enabled, onToggle, onEye, body, changed = false }) {
  const s = el('section', 'lc-section');
  s.dataset.section = id;
  const head = el('div', 'lc-section-head');
  const btn = el('button', 'lc-section-btn');
  btn.type = 'button';
  btn.setAttribute('aria-expanded', String(open));
  btn.append(iconEl(open ? 'chevronDown' : 'chevronRight', 16), el('span', 'lc-section-title', t(title)));
  btn.addEventListener('click', onToggle);
  head.append(btn);
  if (changed && !open) {
    const dot = el('span', 'lc-changed-dot');
    dot.setAttribute('role', 'img');
    dot.setAttribute('aria-label', t('Changed'));
    dot.title = t('Changed');
    head.append(dot);
  }
  if (onEye) {
    const eye = el('button', `lc-eye${enabled ? '' : ' off'}`);
    eye.type = 'button';
    eye.title = t('Show / hide');
    eye.setAttribute('aria-pressed', String(enabled));
    eye.setAttribute('aria-label', `${t(title)} ${t('Show / hide')}`);
    eye.innerHTML = svg(enabled ? 'eye' : 'eyeOff', 18);
    eye.addEventListener('click', (e) => {
      e.stopPropagation();
      onEye(!enabled);
    });
    head.append(eye);
  }
  s.append(head);
  if (open) {
    const b = el('div', 'lc-section-body');
    body(b);
    s.append(b);
  }
  return s;
}

// An inset row that opens a sub-panel (Curve, Color Mixer, Color Grading, Defringe).
export function flyout({ id, title, icon, open, onToggle, body }) {
  const wrap = el('div', 'lc-flyout');
  wrap.dataset.flyout = id;
  const b = el('button', 'lc-flyout-row');
  b.type = 'button';
  b.setAttribute('aria-expanded', String(open));
  const tile = el('span', 'lc-flyout-tile');
  tile.innerHTML = svg(icon, 18);
  b.append(tile, el('span', 'lc-flyout-title', t(title)), iconEl(open ? 'chevronDown' : 'chevronLeft', 16));
  b.addEventListener('click', onToggle);
  wrap.append(b);
  if (open) {
    const body_ = el('div', 'lc-flyout-body');
    body(body_);
    wrap.append(body_);
  }
  return wrap;
}

export function segmented(items, current, onPick, cls = '') {
  const box = el('div', `lc-seg ${cls}`);
  for (const [value, label] of items) {
    const b = el('button', null, label);
    b.type = 'button';
    b.setAttribute('aria-pressed', String(value === current));
    b.addEventListener('click', () => onPick(value));
    box.append(b);
  }
  return box;
}

export function groupTabs(items, current, onPick) {
  const box = el('div', 'lc-tabs');
  for (const [value, label] of items) {
    const b = el('button', 'lc-tab', label);
    b.type = 'button';
    b.setAttribute('aria-selected', String(value === current));
    b.addEventListener('click', () => onPick(value));
    box.append(b);
  }
  return box;
}

export function textButton(label, onClick, { active = false, title, disabled = false } = {}) {
  const b = el('button', 'lc-btn', label);
  b.type = 'button';
  if (active) b.setAttribute('aria-pressed', 'true');
  if (title) b.title = title;
  b.disabled = disabled;
  b.addEventListener('click', onClick);
  return b;
}

export function iconButton(name, title, onClick, { active = false, size = 18, disabled = false, cls = '' } = {}) {
  const b = el('button', `lc-icon-btn ${cls}`);
  b.type = 'button';
  b.title = title;
  // the accessible name is the label alone, without a key hint (as `accessible_label` upstream)
  b.setAttribute('aria-label', title.replace(/\s?[(（][^()（）]+[)）]$/, ''));
  b.setAttribute('aria-pressed', String(!!active));
  b.disabled = disabled;
  b.innerHTML = svg(name, size);
  b.addEventListener('click', onClick);
  return b;
}

// A label + dropdown, LightCraft's "Profile  Color ▾" row: the value with its chevron right after
// it, opening a popup menu (`widgets::dropdown` + `egui::Popup::menu` upstream) with group
// headings, a check by the current item, the arrow keys and Esc. `items`: [value, label,
// disabled?] or {group, items}; `placeholder`: what an action menu (no current value) shows.
// `.setValue(v)` shows another value.
export function dropdown(items, current, onPick, { label, title, placeholder, icon } = {}) {
  const wrap = el('div', 'lc-dropdown');
  if (label) wrap.append(el('span', 'lc-dropdown-label', label));
  const btn = el('button', 'lc-dropdown-btn');
  btn.type = 'button';
  btn.setAttribute('aria-haspopup', 'listbox');
  btn.setAttribute('aria-expanded', 'false');
  if (title) {
    btn.setAttribute('aria-label', title);
    btn.title = title;
  }
  const text = el('span', 'lc-dropdown-text');
  if (icon) btn.append(iconEl(icon, 16));
  btn.append(text, iconEl('chevronDown', 14));
  const flat = items.flatMap((it) => (it.group ? it.items : [it]));
  let value = current;
  const show = () => (text.textContent = flat.find((i) => i[0] === value && !(placeholder && i[2]))?.[1] ?? placeholder ?? '');
  show();
  btn.addEventListener('click', () => openMenu(btn, items, placeholder ? null : value, (v) => {
    if (!placeholder) {
      value = v;
      show();
    }
    onPick(v);
  }));
  wrap.append(btn);
  wrap.setValue = (v) => {
    value = v;
    show();
  };
  return wrap;
}

let openedMenu = null;
function closeMenu() {
  if (!openedMenu) return;
  openedMenu.menu.remove();
  openedMenu.btn.setAttribute('aria-expanded', 'false');
  document.removeEventListener('pointerdown', openedMenu.outside, true);
  window.removeEventListener('resize', closeMenu);
  openedMenu = null;
}

// The popup menu of a dropdown (or any button): `items` as `dropdown` takes them; `current` the
// value checked, or a list of them (a menu of switches and actions).
export function openMenu(btn, items, current, onPick) {
  const again = openedMenu?.btn === btn;
  closeMenu();
  if (again) return;
  const menu = el('div', 'lc-menu');
  menu.setAttribute('role', 'listbox');
  const buttons = [];
  const add = ([value, label, disabled, hint]) => {
    const b = el('button', 'lc-menu-item');
    b.type = 'button';
    b.dataset.value = value;
    b.setAttribute('role', 'option');
    const on = Array.isArray(current) ? current.includes(value) : value === current;
    b.setAttribute('aria-selected', String(on));
    b.disabled = !!disabled;
    b.append(el('span', 'lc-menu-check', on ? '✓' : ''), el('span', 'grow', label));
    if (hint) b.append(el('kbd', 'lc-menu-key', hint));
    b.addEventListener('click', () => {
      closeMenu();
      // (the button has the focus back first: what the pick opens, a menu or a dialog, takes it on)
      btn.focus();
      onPick(value);
    });
    menu.append(b);
    if (!disabled) buttons.push(b);
  };
  for (const it of items) {
    if (it.divider) menu.append(el('div', 'lc-menu-sep'));
    else if (it.group) {
      menu.append(el('div', 'lc-menu-group', it.group));
      it.items.forEach(add);
    } else if (!(current === null && it[2])) add(it);
  }
  document.body.append(menu);
  // below the button, or above it when there's more room there; never past the window
  const r = btn.getBoundingClientRect();
  const below = window.innerHeight - r.bottom - 8, above = r.top - 8;
  const down = below >= Math.min(menu.scrollHeight, 320) || below >= above;
  menu.style.maxHeight = `${Math.max(120, Math.min(down ? below : above, window.innerHeight * 0.7))}px`;
  const w = menu.offsetWidth;
  menu.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - w - 8))}px`;
  if (down) menu.style.top = `${r.bottom + 4}px`;
  else menu.style.bottom = `${window.innerHeight - r.top + 4}px`;
  btn.setAttribute('aria-expanded', 'true');
  const focusAt = (i) => buttons[(i + buttons.length) % buttons.length]?.focus();
  const at = buttons.findIndex((b) => b.dataset.value === String(current));
  focusAt(at < 0 ? 0 : at);
  buttons[at]?.scrollIntoView({ block: 'nearest' });
  menu.addEventListener('keydown', (e) => {
    const i = buttons.indexOf(document.activeElement);
    if (e.key === 'ArrowDown') focusAt(i + 1);
    else if (e.key === 'ArrowUp') focusAt(i - 1);
    else if (e.key === 'Home') focusAt(0);
    else if (e.key === 'End') focusAt(buttons.length - 1);
    else if (e.key === 'Escape' || e.key === 'Tab') {
      closeMenu();
      btn.focus();
    } else return;
    e.preventDefault();
    e.stopPropagation();
  });
  const outside = (e) => {
    if (!menu.contains(e.target) && !btn.contains(e.target)) closeMenu();
  };
  document.addEventListener('pointerdown', outside, true);
  window.addEventListener('resize', closeMenu);
  openedMenu = { menu, btn, outside };
}

export function checkbox(label, checked, onChange, { title } = {}) {
  const l = el('label', 'lc-check');
  if (title) l.title = title;
  const c = el('input');
  c.type = 'checkbox';
  c.checked = !!checked;
  c.addEventListener('change', () => onChange(c.checked));
  l.append(c, el('span', null, label));
  return l;
}
