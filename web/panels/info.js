// Info (LightCraft's `panels/right/info.rs`): the camera card (camera, lens, size, file, the
// capture settings), the rating and colour label, the IPTC fields (title, caption, copyright,
// creator, location, ISO country code, GPS…), the film it was shot on (stock, camera, lens) and
// All Metadata…, the file's every EXIF tag and XMP property. Edits go
// through `photo.setMeta`, `photo.rate` and `photo.label`: they stay in the library and go into
// exports (as LightCraft's metadata policy lets them).

import { svg } from '../icons.js';
import { divider, dropdown, el, padded } from '../widgets.js';
import { panelHeader } from './common.js';

const LABELS = [['red', 'Red', '#d64545'], ['yellow', 'Yellow', '#d8b62a'], ['green', 'Green', '#3fa34d'], ['blue', 'Blue', '#3f7fd8'], ['purple', 'Purple', '#9b59c9']];
const STATUS = [['unknown', 'Unknown'], ['copyrighted', 'Copyrighted'], ['publicDomain', 'Public Domain']];

export function structure(state) {
  return JSON.stringify([state.photo?.id, state.meta]);
}

const size = (b) => (b >= 1e6 ? `${(b / 1e6).toFixed(1)} MB` : b >= 1e3 ? `${Math.round(b / 1e3)} KB` : `${b} B`);

export function render(app, root) {
  const { t, state } = app;
  const m = state.meta || {};
  const id = state.photo.id;
  const set = (params) => app.run('photo.setMeta', { ids: [id], ...params });
  root.append(panelHeader(app, 'Info'));

  // the camera card
  const card = el('div', 'lc-camera-card');
  if (m.camera) card.append(el('div', null, m.camera));
  if (m.lens) card.append(el('div', 'lc-ellipsis', m.lens));
  const line = el('div', 'lc-card-line');
  line.append(el('span', 'grow', `${m.width} × ${m.height}  ·  ${size(m.fileSize || 0)}`), el('span', 'lc-format', String(m.format || '').toUpperCase()));
  card.append(line);
  const rows = [
    ['Focal length', m.focal != null ? `${Math.round(m.focal * 10) / 10} mm` : null],
    ['Shutter speed', m.shutter ? `${m.shutter} s` : null],
    ['Aperture', m.aperture != null ? `f / ${Math.round(m.aperture * 10) / 10}` : null],
    ['ISO', m.iso != null ? String(m.iso) : null],
  ];
  if (rows.some((r) => r[1])) {
    const grid = el('div', 'lc-card-grid');
    for (const [k, v] of rows) grid.append(el('span', null, t(k)), el('span', null, v ?? '—'));
    card.append(grid);
  }
  root.append(padded(card));

  // rating: a click on a star sets it, on the one set clears it; the colour label likewise
  const stars = el('div', 'lc-stars');
  stars.setAttribute('role', 'radiogroup');
  stars.setAttribute('aria-label', t('Rating'));
  for (let i = 1; i <= 5; i++) {
    const b = el('button', 'lc-star');
    b.type = 'button';
    b.dataset.rating = String(i);
    b.setAttribute('aria-label', `${i}`);
    b.setAttribute('aria-pressed', String(i <= (m.rating || 0)));
    b.innerHTML = svg(i <= (m.rating || 0) ? 'starFilled' : 'star', 18);
    b.addEventListener('click', () => app.run('photo.rate', { ids: [id], rating: m.rating === i ? 0 : i }));
    stars.append(b);
  }
  const labels = el('div', 'lc-labels');
  labels.setAttribute('aria-label', t('Color Label'));
  for (const [k, name, color] of LABELS) {
    const b = el('button', 'lc-label');
    b.type = 'button';
    b.dataset.label = k;
    b.title = t(name);
    b.setAttribute('aria-label', t(name));
    b.setAttribute('aria-pressed', String(m.label === k));
    b.style.setProperty('--c', color);
    b.addEventListener('click', () => app.run('photo.label', { ids: [id], label: m.label === k ? 'none' : k }));
    labels.append(b);
  }
  const marks = el('div', 'lc-row lc-marks');
  marks.append(stars, el('span', 'grow'), labels);
  root.append(padded(marks), divider());

  // the IPTC fields: saved on leaving the field (or Return in a one-line one)
  const fields = el('div', 'lc-fields');
  const field = (label, key, lines = 1) => {
    const input = el(lines > 1 ? 'textarea' : 'input', 'lc-field');
    if (lines > 1) input.rows = lines;
    input.value = m[key] ?? '';
    input.dataset.meta = key;
    input.setAttribute('aria-label', t(label));
    const start = input.value;
    const save = () => {
      if (input.value !== start) set({ [key]: input.value });
    };
    input.addEventListener('change', save);
    if (lines === 1) input.addEventListener('keydown', (e) => e.key === 'Enter' && !e.isComposing && input.blur());
    const l = el('label', 'lc-labelled');
    l.append(el('span', null, t(label)), input);
    fields.append(l);
  };
  field('Title', 'title');
  field('Caption', 'caption', 2);
  field('Alt Text', 'altText', 2);
  field('Extended Description', 'extendedDescription', 3);
  field('Copyright', 'copyright');
  const status = el('div', 'lc-labelled');
  status.append(el('span', null, t('Copyright Status')), dropdown(STATUS.map(([k, l]) => [k, t(l)]), m.copyrightStatus || 'unknown', (v) => set({ copyrightStatus: v }), { title: t('Copyright Status') }));
  fields.append(status);
  field('Rights Usage Terms', 'usageTerms', 2);
  field('Copyright Info URL', 'copyrightUrl');
  field('Creator', 'creator');
  // the file: its name, when it was taken
  const ro = (label, value) => {
    const l = el('div', 'lc-labelled');
    l.append(el('span', null, t(label)), el('span', 'lc-readonly', value || '—'));
    fields.append(l);
  };
  ro('File Name', m.fileName);
  ro('Captured', m.captured ? new Date(m.captured).toLocaleString() : '');
  field('Location', 'location');
  field('City', 'city');
  field('State / Province', 'state');
  field('Country', 'country');
  field('ISO Country Code', 'countryCode');
  // GPS: "latitude, longitude"; empty clears it
  const gps = el('input', 'lc-field');
  gps.value = m.gps ? `${m.gps[0].toFixed(6)}, ${m.gps[1].toFixed(6)}` : '';
  gps.placeholder = t('latitude, longitude');
  gps.dataset.meta = 'gps';
  gps.setAttribute('aria-label', 'GPS');
  const gpsStart = gps.value;
  gps.addEventListener('change', () => {
    // (a GPS that can't be read says so, as any command's error does)
    if (gps.value.trim() !== gpsStart) set({ gps: gps.value.trim() || null }).catch(() => {});
  });
  gps.addEventListener('keydown', (e) => e.key === 'Enter' && !e.isComposing && gps.blur());
  const gl = el('label', 'lc-labelled');
  gl.append(el('span', null, 'GPS'), gps);
  fields.append(gl);
  // what was shot on a film photo (the camera card above names the scanner or the camera that
  // copied it)
  fields.append(el('div', 'lc-label-small', t('Film')));
  field('Film stock', 'filmStock');
  field('Film camera', 'filmCamera');
  field('Film lens', 'filmLens');
  root.append(padded(fields));

  // All Metadata…: the file's every EXIF tag and XMP property
  const all = el('button', 'lc-btn', t('All Metadata…'));
  all.type = 'button';
  all.addEventListener('click', () => allMetadata(app));
  root.append(padded(all));
}

function allMetadata(app) {
  const { t } = app;
  app.run('photo.allMetadata', {}).then((r) => {
    const d = el('dialog', 'dialog lc-meta-dialog');
    const form = el('form');
    form.method = 'dialog';
    const table = el('div', 'lc-meta-table');
    const add = (group, name, value) => {
      const row = el('div', 'lc-meta-row');
      row.append(el('span', 'lc-meta-group', group), el('span', 'lc-meta-name', name), el('span', 'lc-meta-value', String(value ?? '')));
      table.append(row);
    };
    for (const x of r?.exif || []) add(x.group, x.name || x.tag, x.value);
    for (const x of r?.xmp || []) add('XMP', x.name, x.value);
    if (!table.childElementCount) table.append(el('p', 'lc-hint', r?.note || '—'));
    const actions = el('div', 'dialog-actions');
    actions.append(Object.assign(el('button', 'tb-btn primary', t('Done')), { value: 'done' }));
    form.append(el('h2', null, t('All Metadata…').replace(/…$/, '')), table, actions);
    d.append(form);
    d.addEventListener('close', () => d.remove());
    document.body.append(d);
    d.showModal();
  });
}
