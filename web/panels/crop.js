// Crop & Rotate (`lightcraft/crates/ui-egui/src/panels/right/crop.rs`): aspect ratio and lock,
// rotate and flip, straighten, the crop overlay, and Geometry (perspective correction, the
// Transform sliders). The box itself is dragged on the photo (tools.js).
//
// The aspect menu lists the built-in ratios the user didn't hide, then the ratios saved under a
// name, Custom… (a ratio typed in, applied or saved) and Edit List… (`cmd/crop_aspects.rs`). The
// list lives in the session, and the page keeps it in the browser (app.js `saveCropAspects`).

import { svg } from '../icons.js';
import { checkbox, divider, dropdown, el, iconButton, openMenu, padded, row, segmented, subTitle, textButton } from '../widgets.js';
import { controlSlider, panelHeader } from './common.js';

const ASPECTS = [
  ['free', 'Free'], ['original', 'Original'], ['1x1', '1 × 1'], ['4x5', '4 × 5 / 8 × 10'], ['8.5x11', '8.5 × 11'], ['5x7', '5 × 7'],
  ['2x3', '2 × 3 / 4 × 6'], ['4x3', '4 × 3'], ['16x9', '16 × 9'], ['16x10', '16 × 10'],
];
export const OVERLAYS = [['thirds', 'Thirds'], ['grid', 'Grid'], ['golden', 'Golden Ratio'], ['diagonal', 'Diagonal'], ['none', 'None']];
const UPRIGHT = [['off', 'Off'], ['auto', 'Auto'], ['level', 'Level'], ['vertical', 'Vertical'], ['full', 'Full']];

// Phones: the ratios and Instagram's sizes, as phone editors offer them. A ratio takes the crop's
// present orientation; Instagram's are as given (a Story is tall).
const RATIOS = [['1x1', '1 × 1'], ['2x1', '2 × 1'], ['3x2', '3 × 2'], ['4x3', '4 × 3'], ['5x4', '5 × 4'], ['7x5', '7 × 5'], ['11x8.5', '11 × 8.5'], ['16x9', '16 × 9'], ['16x10', '16 × 10']];
const INSTAGRAM = [['1,1', 'Square'], ['9,16', 'Story'], ['4,5', 'Portrait'], ['191,100', 'Landscape'], ['1,1p', 'Profile Photo']];

export function structure(state, ui) {
  const c = state.settings.crop || {};
  const g = state.settings.geometry || {};
  return JSON.stringify([state.photo?.id, c.aspect, state.settings.geometry?.upright, (g.scale ?? 100) < 100, ui?.cropTab, state.cropAspects]);
}

// The ratio a saved aspect holds, matched either way up (as a built-in one is).
const sameRatio = (a, w, h) => Math.abs(a[0] / a[1] - w / h) < 0.005 || Math.abs(a[0] / a[1] - h / w) < 0.005;

// The aspect menu's items: [value, label]; a saved ratio's value is `saved:<name>`.
function aspectItems(app, key) {
  const { t, state } = app;
  const own = state.cropAspects || {};
  const hidden = new Set(own.hidden || []);
  const items = ASPECTS.filter(([k]) => !hidden.has(k) || k === key).map(([k, l]) => [k, t(l)]);
  const saved = own.custom || [];
  if (saved.length) {
    items.push({ divider: true });
    for (const a of saved) items.push([`saved:${a.name}`, a.name]);
  }
  if (key === 'custom') items.push(['custom', t('Custom'), true]);
  items.push({ divider: true }, ['custom…', t('Custom…')], ['edit…', t('Edit List…')]);
  return items;
}

// The menu's pick: a ratio, a saved one, or one of the dialogs.
function pickAspect(app, v) {
  if (v === 'custom…') return customAspect(app);
  if (v === 'edit…') return editAspects(app);
  if (v.startsWith('saved:')) {
    const a = (app.state.cropAspects?.custom || []).find((x) => x.name === v.slice(6));
    if (a) return app.run('crop.aspect', { aspect: a.aspect });
    return;
  }
  return app.run('crop.aspect', { aspect: v });
}

// A small modal form: `fill(form)` adds its fields; resolves with the button's value.
function dialog(app, title, fill, buttons) {
  return new Promise((resolve) => {
    const d = el('dialog', 'dialog lc-aspect-dialog');
    const form = el('form');
    form.method = 'dialog';
    form.append(el('h2', null, title));
    fill(form);
    const actions = el('div', 'dialog-actions');
    for (const [value, label, primary] of buttons) {
      const b = el('button', `tb-btn${primary ? ' primary' : ''}`, label);
      b.value = value;
      actions.append(b);
    }
    form.append(actions);
    d.append(form);
    d.addEventListener('close', () => {
      resolve(d.returnValue);
      d.remove();
      // (the menu shows the crop's ratio again, not the dialog's entry)
      app.setUi({});
    });
    document.body.append(d);
    d.showModal();
  });
}

// Custom…: a ratio typed in (pixel sizes like 1080 × 1350 too), applied, or saved under a name and
// applied (`crop.customAspect.save`).
function customAspect(app) {
  const { t } = app;
  const a = app.state.settings.crop?.aspect;
  let w, h, name;
  const num = (v) => {
    const i = el('input', 'lc-field lc-num');
    i.type = 'number';
    i.min = '0';
    i.step = 'any';
    i.value = v ?? '';
    return i;
  };
  dialog(app, t('Custom Aspect Ratio'), (form) => {
    w = num(a?.[0]);
    h = num(a?.[1]);
    w.setAttribute('aria-label', t('Width'));
    h.setAttribute('aria-label', t('Height'));
    const r = el('div', 'lc-row');
    r.append(w, el('span', null, '×'), h);
    name = el('input', 'lc-field');
    name.maxLength = 64;
    name.placeholder = t('Name (to save it)');
    name.setAttribute('aria-label', t('Name'));
    form.append(r, name);
  }, [['cancel', t('Cancel')], ['save', t('Save')], ['apply', t('Apply'), true]]).then((v) => {
    if (v !== 'apply' && v !== 'save') return;
    const x = Number(w.value), y = Number(h.value);
    const ok = Number.isFinite(x) && Number.isFinite(y) && x > 0 && y > 0 && x / y <= 20 && y / x <= 20;
    if (!ok) return app.toast(t('The aspect needs two positive numbers with a ratio between 1:20 and 20:1'));
    const label = name.value.trim();
    if (v === 'save') {
      if (!label) return app.toast(t('Name the ratio to save it'));
      app.run('crop.customAspect.save', { name: label, aspect: [x, y] }).then(() => app.saveCropAspects()).then(() => app.run('crop.aspect', { aspect: [x, y] }));
    } else app.run('crop.aspect', { aspect: [x, y] });
  });
}

// Edit List…: which built-in ratios the menu shows (Free and Original always), and the saved ones
// moved up or down or deleted. Each change is made at once and kept.
function editAspects(app) {
  const { t } = app;
  const kept = (p) => p.then(() => app.saveCropAspects()).then(draw).catch(() => {});
  let box;
  const draw = () => {
    if (!box) return;
    box.replaceChildren();
    const own = app.state.cropAspects || {};
    const hidden = new Set(own.hidden || []);
    box.append(el('div', 'lc-label-small', t('Built-in')));
    for (const [k, l] of ASPECTS) {
      if (k === 'free' || k === 'original') continue;
      const c = checkbox(t(l), !hidden.has(k), (on) => kept(app.run('crop.builtinAspect.hide', { aspect: k, hidden: !on })));
      c.dataset.aspect = k;
      box.append(c);
    }
    const saved = own.custom || [];
    if (saved.length) box.append(el('div', 'lc-label-small', t('Saved')));
    saved.forEach((a, i) => {
      const r = el('div', 'lc-row lc-aspect-row');
      r.dataset.saved = a.name;
      r.append(el('span', 'grow', `${a.name}  (${aspectText(a.aspect)})`));
      r.append(iconButton('chevronUp', t('Move Up'), () => kept(app.run('crop.customAspect.move', { name: a.name, to: i - 1 })), { disabled: i === 0, size: 16 }));
      r.append(iconButton('chevronDown', t('Move Down'), () => kept(app.run('crop.customAspect.move', { name: a.name, to: i + 1 })), { disabled: i + 1 >= saved.length, size: 16 }));
      r.append(iconButton('trash', t('Delete'), () => kept(app.run('crop.customAspect.delete', { name: a.name })), { size: 16 }));
      box.append(r);
    });
  };
  dialog(app, t('Edit List'), (form) => {
    box = el('div', 'lc-aspect-list');
    form.append(box);
    draw();
  }, [['done', t('Done'), true]]);
}

const aspectText = ([w, h]) => `${Math.round(w * 100) / 100} × ${Math.round(h * 100) / 100}`;

// What the crop holds to, for the badge over the photo: "Original (3 × 4)", "16 × 10", "Free".
export function aspectLabel(app) {
  const { t, state } = app;
  const a = state.settings.crop?.aspect;
  const p = state.photo;
  const ratio = (w, h) => {
    const gcd = (x, y) => (y ? gcd(y, x % y) : x);
    const g = gcd(Math.round(w), Math.round(h));
    const [x, y] = [Math.round(w) / g, Math.round(h) / g];
    if (x <= 30 && y <= 30) return `${x} × ${y}`;
    return w >= h ? `${Math.round((w / h) * 100) / 100} × 1` : `1 × ${Math.round((h / w) * 100) / 100}`;
  };
  if (!a) return t('Free');
  if (p && Math.abs(a[0] / a[1] - p.width / p.height) < 0.005) return `${t('Original')} (${ratio(p.width, p.height)})`;
  if (p && Math.abs(a[0] / a[1] - p.height / p.width) < 0.005) return `${t('Original')} (${ratio(p.height, p.width)})`;
  return ratio(a[0], a[1]);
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

export function render(app, root, { foot } = {}) {
  const { t, state, ui } = app;
  const d = state.settings;
  if (app.compact && foot) return renderCompact(app, root, foot);
  root.append(panelHeader(app, 'Crop'));
  let key = aspectKey(state);
  // (a ratio saved under a name shows by its name)
  const a = d.crop?.aspect;
  const saved = key === 'custom' && a ? (state.cropAspects?.custom || []).find((x) => sameRatio(a, x.aspect[0], x.aspect[1])) : null;
  if (saved) key = `saved:${saved.name}`;
  const items = aspectItems(app, key);
  const locked = d.crop?.aspect != null;
  root.append(padded(row(
    dropdown(items, key, (v) => pickAspect(app, v), { label: t('Aspect Ratio'), title: t('Aspect Ratio') }),
    el('span', 'grow'),
    textButton(t(locked ? 'Locked' : 'Lock'), () => app.run('crop.aspect', { aspect: 'toggle' }), { active: locked, title: app.tip(locked ? 'Locked' : 'Lock', 'lockAspect') }),
  )));
  root.append(padded(row(
    textButton(t('Rotate Left'), () => app.run('photo.rotateLeft')),
    textButton(t('Rotate Right'), () => app.run('photo.rotateRight')),
  )));
  // Expand: the crop can reach past the photo, the room around it transparent
  root.append(padded(checkbox(t('Expand'), app.expanded(), (on) => app.setExpand(on))));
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
  root.append(padded(textButton(t('Done'), () => app.leaveTool(), { active: true, title: app.tip('Done', 'done') })));
  root.append(divider(), panelHeader(app, 'Geometry'));
  root.append(padded(dropdown(UPRIGHT.map(([k, l]) => [k, t(l)]), d.geometry?.upright || 'off', (mode) => app.run('geometry.upright', { mode }).then((r) => r?.note && app.toast(r.note)), { label: t('Perspective Correction'), title: t('Perspective Correction') })));
  if (d.geometry?.upright && d.geometry.upright !== 'off') {
    root.append(padded(textButton(t('Update'), () => app.run('geometry.upright', { mode: d.geometry.upright }))));
  }
  root.append(padded(checkbox(t('Constrain Crop'), d.geometry?.constrain_crop, (c) => app.run('develop.merge', { settings: { geometry: { constrain_crop: c } }, label: 'Constrain Crop' }))));
  for (const c of app.catalog.controls.filter((c) => c.section === 'geometry' && c.id !== 'crop.angle')) root.append(controlSlider(app, c.id) || '');
}

// Phones, as phone photo editors lay the crop out: round buttons (swap the ratio, the lock; turn
// 90°, more) around a dial that straightens; Aspect Ratio | Geometry tabs; in Aspect Ratio a row
// of Expand, Original, the ratios and Instagram's sizes (each a menu), Free; and Cancel and Done
// along the bottom in the tools' place.
function renderCompact(app, root, foot) {
  const { t, state, ui } = app;
  const d = state.settings;
  root.classList.add('lc-compact', 'lc-crop');
  const locked = d.crop?.aspect != null;
  const round = (icon, label, onClick, { active = false, cls = '' } = {}) => {
    const b = iconButton(icon, label, onClick, { active, size: 20, cls: `lc-round ${cls}` });
    return b;
  };
  // the round buttons, and the dial between them
  const more = round('more', t('More'), () => {
    const items = [
      ['rotateLeft', t('Rotate Left')],
      ['flipH', t('Flip Horizontal')],
      ['flipV', t('Flip Vertical')],
      ['auto', `${t('Straighten')}: ${t('Auto')}`],
      { group: t('Overlay'), items: OVERLAYS.map(([k, l]) => [`overlay:${k}`, t(l)]) },
      { divider: true },
      ['reset', t('Reset Crop')],
    ];
    const on = [`overlay:${ui.cropOverlay}`, ...(d.crop?.flip_h ? ['flipH'] : []), ...(d.crop?.flip_v ? ['flipV'] : [])];
    openMenu(more, items, on, (v) => {
      if (v === 'rotateLeft') app.run('photo.rotateLeft');
      else if (v === 'flipH') app.run('photo.flipHorizontal');
      else if (v === 'flipV') app.run('photo.flipVertical');
      else if (v === 'auto') app.run('crop.autoStraighten');
      else if (v === 'reset') app.run('crop.reset');
      else if (v.startsWith('overlay:')) app.setUi({ cropOverlay: v.slice(8) });
    });
  });
  more.dataset.crop = 'more';
  const swap = round('rotateAspect', t('Swap Aspect (X)'), () => app.run('crop.rotateAspect'));
  swap.dataset.crop = 'swap';
  const lock = round(locked ? 'lock' : 'unlock', t(locked ? 'Locked' : 'Lock'), () => app.run('crop.aspect', { aspect: 'toggle' }), { active: locked });
  lock.dataset.crop = 'lock';
  const turn = round('rotateRight', t('Rotate Right'), () => app.run('photo.rotateRight'));
  turn.dataset.crop = 'rotate';
  const top = el('div', 'lc-crop-tools');
  top.append(swap, lock, dial(app), turn, more);
  root.append(top);

  // Aspect Ratio | Geometry
  const tab = ui.cropTab === 'geometry' ? 'geometry' : 'aspect';
  const tabs = el('div', 'lc-subtabs');
  tabs.setAttribute('role', 'tablist');
  for (const [k, label] of [['aspect', 'Aspect Ratio'], ['geometry', 'Geometry']]) {
    const b = el('button', 'lc-subtab', t(label));
    b.type = 'button';
    b.dataset.sub = k;
    b.setAttribute('role', 'tab');
    b.setAttribute('aria-selected', String(k === tab));
    b.addEventListener('click', () => app.setUi({ cropTab: k }));
    tabs.append(b);
  }
  root.append(tabs);

  if (tab === 'aspect') {
    const a = d.crop?.aspect;
    const p = state.photo;
    const is = (w, h) => a && (Math.abs(a[0] / a[1] - w / h) < 0.005 || Math.abs(a[0] / a[1] - h / w) < 0.005);
    const original = a && p && is(p.width, p.height);
    const ratio = !original && RATIOS.find(([k]) => is(...k.split('x').map(Number)));
    // the ratios saved under a name (Custom…), after the phone's own; Custom… and Edit List… last
    const own = state.cropAspects?.custom || [];
    const savedHit = !original && !ratio && a ? own.find((x) => sameRatio(a, x.aspect[0], x.aspect[1])) : null;
    const insta = !original && !ratio && !savedHit && INSTAGRAM.find(([k]) => a && Math.abs(a[0] / a[1] - parseFloat(k.split(',')[0]) / parseFloat(k.split(',')[1])) < 0.005);
    const ratioItems = [
      ...RATIOS.map(([k, l]) => [k, l]),
      ...(own.length ? [{ divider: true }, ...own.map((x) => [`saved:${x.name}`, x.name])] : []),
      { divider: true }, ['custom…', t('Custom…')], ['edit…', t('Edit List…')],
    ];
    const pickRatio = (k) => (RATIOS.some(([r]) => r === k) ? app.run('crop.aspect', { aspect: k }) : pickAspect(app, k));
    const bar = el('div', 'lc-cats lc-crop-aspects');
    const item = (id, label, icon, onClick, selected) => {
      const b = el('button', 'lc-cat');
      b.type = 'button';
      b.dataset.aspect = id;
      b.setAttribute('aria-pressed', String(!!selected));
      b.innerHTML = svg(icon, 20);
      b.append(el('span', 'lc-cat-label', label));
      b.addEventListener('click', () => onClick(b));
      return b;
    };
    // Expand: a switch
    const expand = el('label', 'lc-cat lc-expand');
    const c = el('input');
    c.type = 'checkbox';
    c.setAttribute('role', 'switch');
    c.checked = app.expanded();
    c.addEventListener('change', () => app.setExpand(c.checked));
    expand.append(c, el('span', 'lc-switch-track'), el('span', 'lc-cat-label', t('Expand')));
    bar.append(expand);
    bar.append(item('original', t('Original'), 'original', () => app.run('crop.aspect', { aspect: 'original' }), original), el('span', 'lc-cat-sep'));
    bar.append(item('ratios', ratio ? ratio[1] : savedHit ? savedHit.name : t('Ratios'), 'ratios', (b) => openMenu(b, ratioItems, ratio?.[0] ?? (savedHit ? `saved:${savedHit.name}` : null), pickRatio), ratio || savedHit));
    bar.append(item('instagram', insta ? t(insta[1]) : 'Instagram', 'instagram', (b) => openMenu(b, INSTAGRAM.map(([k, l]) => [k, t(l)]), insta?.[0] ?? null, (k) => app.run('crop.aspect', { aspect: k.replace('p', '').split(',').map(Number) })), insta));
    bar.append(item('free', t('Free'), 'free', () => app.run('crop.aspect', { aspect: 'free' }), !a));
    root.append(bar);
  } else {
    const upright = segmented(UPRIGHT.map(([k, l]) => [k, t(l)]), d.geometry?.upright || 'off', (mode) => app.run('geometry.upright', { mode }).then((r) => r?.note && app.toast(r.note)));
    root.append(subTitle(t('Perspective Correction')), padded(upright));
    root.append(padded(checkbox(t('Constrain Crop'), d.geometry?.constrain_crop, (on) => app.run('develop.merge', { settings: { geometry: { constrain_crop: on } }, label: 'Constrain Crop' }))));
    for (const c of app.catalog.controls.filter((c) => c.section === 'geometry' && c.id !== 'crop.angle')) root.append(controlSlider(app, c.id) || '');
  }

  // Cancel and Done, in the tools' place
  const bottom = el('div', 'lc-crop-foot');
  const cancel = iconButton('close', t('Cancel'), () => app.cancelCrop(), { size: 22 });
  cancel.dataset.crop = 'cancel';
  const done = iconButton('check', t('Done'), () => app.leaveTool(), { size: 22 });
  done.dataset.crop = 'done';
  bottom.append(cancel, el('span', 'lc-crop-title', t('Crop & Rotate')), done);
  foot.append(bottom);
}

// The straighten dial: a ruler of degrees dragged sideways, the angle over its middle; a
// double tap puts it level (`crop.straighten`, the crop kept inside the turned photo).
function dial(app) {
  const angle = () => app.state.settings.crop?.geometry?.angle || 0;
  const box = el('div', 'lc-dial');
  box.setAttribute('role', 'slider');
  box.setAttribute('aria-label', app.t('Straighten'));
  box.setAttribute('aria-valuemin', '-45');
  box.setAttribute('aria-valuemax', '45');
  box.tabIndex = 0;
  const c = el('canvas');
  const value = el('span', 'lc-dial-value');
  box.append(c, value);
  const PX = 6; // pixels per degree
  let shown = null; // the angle while dragging
  const draw = () => {
    const a = shown ?? angle();
    const r = Math.round(a * 100) / 100;
    value.textContent = `${Number.isInteger(r) ? r : r.toFixed(2)}°`;
    box.setAttribute('aria-valuenow', String(Math.round(a * 100) / 100));
    const dpr = window.devicePixelRatio || 1;
    const w = box.clientWidth || 160, h = box.clientHeight || 44;
    c.width = Math.round(w * dpr);
    c.height = Math.round(h * dpr);
    const g = c.getContext('2d');
    g.scale(dpr, dpr);
    g.clearRect(0, 0, w, h);
    const mid = w / 2;
    for (let deg = -45; deg <= 45; deg++) {
      const x = mid + (deg - a) * PX;
      if (x < -2 || x > w + 2) continue;
      const major = deg % 5 === 0;
      g.fillStyle = deg === 0 ? '#e2e2e2' : major ? '#9a9a9a' : '#5c5c5c';
      const th = deg === 0 ? 14 : major ? 10 : 6;
      g.fillRect(Math.round(x) - (deg === 0 ? 1 : 0.5), h - th - 4, deg === 0 ? 2 : 1, th);
    }
    // the fade at both ends
    const fade = g.createLinearGradient(0, 0, w, 0);
    fade.addColorStop(0, 'rgba(45,45,45,1)');
    fade.addColorStop(0.18, 'rgba(45,45,45,0)');
    fade.addColorStop(0.82, 'rgba(45,45,45,0)');
    fade.addColorStop(1, 'rgba(45,45,45,1)');
    g.fillStyle = fade;
    g.fillRect(0, 0, w, h);
    // the marker in the middle
    g.fillStyle = '#f0f0f0';
    g.beginPath();
    g.moveTo(mid - 4, h - 1);
    g.lineTo(mid + 4, h - 1);
    g.lineTo(mid, h - 5);
    g.fill();
  };
  const send = (a) => app.run('crop.straighten', { angle: Math.round(Math.max(-45, Math.min(45, a)) * 100) / 100 }, { slot: 'crop.straighten' });
  let drag = null;
  box.addEventListener('pointerdown', (e) => {
    box.setPointerCapture(e.pointerId);
    drag = { x: e.clientX, a: angle() };
    shown = drag.a;
    app.begin('Straighten');
  });
  box.addEventListener('pointermove', (e) => {
    if (!drag) return;
    // a tenth as far with Shift, as the sliders
    const k = e.shiftKey ? 0.1 : 1;
    shown = Math.max(-45, Math.min(45, drag.a - ((e.clientX - drag.x) / PX) * k));
    draw();
    send(shown);
  });
  const up = () => {
    if (!drag) return;
    drag = null;
    app.end();
    shown = null;
  };
  box.addEventListener('pointerup', up);
  box.addEventListener('pointercancel', up);
  box.addEventListener('dblclick', () => send(0));
  box.addEventListener('keydown', (e) => {
    const step = e.shiftKey ? 1 : 0.1;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') send(angle() - step);
    else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') send(angle() + step);
    else return;
    e.preventDefault();
  });
  requestAnimationFrame(draw);
  new ResizeObserver(draw).observe(box);
  app.bind(() => {
    if (!drag) draw();
  });
  return box;
}
