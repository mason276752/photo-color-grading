// The profile browser (LightCraft's `panels/profiles.rs`): every profile as a live thumbnail of the
// photo (its edit with that profile), under its group; resting the mouse on one shows the photo
// with it, nothing committed, and a click applies it (at 100 %). On a desktop it opens from the
// grid button beside the Profile menu, in the Edit panel's place; on a phone it is the Profile
// category, three to a row.

import { svg } from '../icons.js';
import { divider, dropdown, el, iconButton } from '../widgets.js';
import { controlSlider } from './common.js';

// Long edge of a thumbnail, at most (`THUMB_EDGE`).
const THUMB_EDGE = 256;
// A mouse that can rest on a cell (no hover on a touch screen: a tap applies).
export const canHover = () => matchMedia('(hover: hover) and (pointer: fine)').matches;

// The thumbnails of a browser of looks (`kind`: profiles, or the Presets panel's presets):
// rendered a few per batch by the editor, again when the edit they start from changes; kept per
// look with the edit they show.
export class ProfileThumbs {
  constructor(app, kind = 'profile') {
    this.app = app;
    this.kind = kind;
    this.cache = new Map(); // profile → {stamp, width, height, pixels}
    this.canvases = new Map(); // profile → the canvas showing it
    this.wanted = [];
    this.asked = new Map(); // profile → the stamp it was asked for
    this.timer = 0;
  }

  // What the thumbnails depend on: the photo and its edit (a profile's, all but the profile itself).
  stamp() {
    const s = this.app.state;
    if (!s?.photo) return '';
    if (this.kind !== 'profile') return JSON.stringify([s.photo.id, s.settings]);
    const { profile, ...rest } = s.settings || {};
    return JSON.stringify([s.photo.id, rest]);
  }

  // Cells now on show: draw what is known, ask for what is missing or stale.
  show(cells, edge) {
    this.canvases = new Map(cells);
    this.edge = Math.max(64, Math.min(THUMB_EDGE, Math.round(edge)));
    for (const [id, canvas] of this.canvases) this.draw(id, canvas);
    this.refresh(0);
  }

  // The edit changed: stale thumbnails are asked for again, once it settles.
  refresh(delay = 400) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      const stamp = this.stamp();
      this.wanted = [...this.canvases.keys()].filter((id) => this.cache.get(id)?.stamp !== stamp && this.asked.get(id) !== stamp);
      if (this.wanted.length) this.app.engine.invalidate();
    }, delay);
  }

  views() {
    if (this.app.engine.interacting > 0 || !this.wanted.length || !this.app.state?.photo) return [];
    const stamp = this.stamp();
    return this.wanted.splice(0, 3).map((id) => {
      this.asked.set(id, stamp);
      return { key: `variant:${this.kind}:${id}`, variant: { [this.kind]: id }, edge: this.edge };
    });
  }

  more() {
    return this.wanted.length > 0 && this.app.engine.interacting === 0;
  }

  onFrame(f) {
    const id = f.key.slice(`variant:${this.kind}:`.length);
    this.cache.set(id, { stamp: this.asked.get(id), width: f.width, height: f.height, pixels: f.pixels });
    this.asked.delete(id);
    const c = this.canvases.get(id);
    if (c?.isConnected) this.draw(id, c);
  }

  // A thumbnail fills its cell, cut to the cell's shape (`cover_uv`).
  draw(id, canvas) {
    const t = this.cache.get(id);
    if (!t) return;
    const w = canvas.width, h = canvas.height;
    const src = new OffscreenCanvas(t.width, t.height);
    src.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(t.pixels), t.width, t.height), 0, 0);
    const k = Math.max(w / t.width, h / t.height);
    const sw = w / k, sh = h / k;
    canvas.getContext('2d').drawImage(src, (t.width - sw) / 2, (t.height - sh) / 2, sw, sh, 0, 0, w, h);
  }
}

// The browser into `root`. `columns`: cells per row; `back`: the header with the way back to Edit
// (a desktop's browser), else none (a phone's Profile category).
export function render(app, root, { columns = 2, back = null } = {}) {
  const { t, state } = app;
  const d = state.settings;
  const applied = d.profile?.id || 'lc.color';
  root.classList.add('lc-profiles');
  if (back) {
    const head = el('div', 'lc-profiles-head');
    head.append(iconButton('chevronLeft', t('Back to Edit'), back), el('span', 'lc-profiles-title', t('Profiles')));
    root.append(head, divider());
  }
  // the applied profile, and its amount
  const nameOf = (id) => t(app.catalog.profiles.find((p) => p.id === id)?.name || 'Color');
  const now = el('div', 'lc-profiles-now');
  now.append(el('span', 'lc-profiles-now-label', t('Profile')), el('span', 'lc-profiles-now-name', nameOf(applied)));
  root.append(now);
  if (applied !== 'lc.color') root.append(controlSlider(app, 'profile.amount') || '');
  root.append(divider());

  const cells = [];
  const closed = app.ui.profileGroupsClosed || [];
  const groups = [];
  for (const p of app.catalog.profiles) {
    let g = groups.find((x) => x.key === p.group);
    if (!g) groups.push((g = { key: p.group, items: [] }));
    g.items.push(p);
  }
  const width = root.isConnected ? root.clientWidth : 0;
  const panelW = width || document.getElementById('panelBody').clientWidth || 290;
  const cellW = (panelW - 44 - 8 * (columns - 1)) / columns;
  const dpr = window.devicePixelRatio || 1;
  for (const g of groups) {
    const open = !closed.includes(g.key);
    const head = el('button', 'lc-profiles-group');
    head.type = 'button';
    head.setAttribute('aria-expanded', String(open));
    head.innerHTML = svg(open ? 'chevronDown' : 'chevronRight', 16);
    head.append(el('span', 'lc-profiles-group-title', t(g.key)), el('span', 'lc-profiles-group-count', String(g.items.length)));
    head.addEventListener('click', () => app.setUi({ profileGroupsClosed: open ? [...closed, g.key] : closed.filter((k) => k !== g.key) }));
    root.append(head);
    if (!open) continue;
    const grid = el('div', 'lc-profiles-grid');
    grid.style.setProperty('--cols', columns);
    for (const p of g.items) {
      const cell = el('button', `lc-profile${p.id === applied ? ' applied' : ''}`);
      cell.type = 'button';
      cell.dataset.profile = p.id;
      cell.title = `${t(p.name)} (${t(p.group)})`;
      cell.setAttribute('aria-pressed', String(p.id === applied));
      const canvas = el('canvas', 'lc-profile-thumb');
      canvas.width = Math.round(cellW * dpr);
      canvas.height = Math.round(cellW * 0.75 * dpr);
      cell.append(canvas, el('span', 'lc-profile-name', t(p.name)));
      // resting on a profile shows the photo with it; on the applied one, the photo as it is
      cell.addEventListener('pointerenter', (e) => {
        if (e.pointerType === 'mouse' && canHover()) app.hoverLook(cell.dataset.profile === app.state.settings.profile?.id ? null : { profile: p.id }, `${t('Profile:')}${t(p.name)}`);
      });
      cell.addEventListener('click', () => {
        app.hoverLook(null);
        if (p.id !== (app.state.settings.profile?.id || 'lc.color')) app.run('develop.profile', { id: p.id, amount: 100 });
      });
      grid.append(cell);
      cells.push([p.id, canvas]);
    }
    // (the last profile rested on stays on show while the mouse is among them)
    grid.addEventListener('pointerleave', () => app.hoverLook(null));
    root.append(grid);
  }
  // (long enough that a portrait photo still covers a landscape cell)
  app.profiles.show(cells, (cellW * dpr) / 0.75);
  app.bind((s) => {
    const id = s.settings.profile?.id || 'lc.color';
    for (const c of root.querySelectorAll('.lc-profile')) {
      c.classList.toggle('applied', c.dataset.profile === id);
      c.setAttribute('aria-pressed', String(c.dataset.profile === id));
    }
    now.lastChild.textContent = nameOf(id);
    app.profiles.refresh();
  });
}

// Phones: the profiles of one group in a row that scrolls sideways, as the phone editors show
// them, the group picked in the menu above it (each with how many profiles it has); a tap applies
// one. The applied profile's amount above.
export function strip(app, root) {
  const { t, state, ui } = app;
  const applied = state.settings.profile?.id || 'lc.color';
  const groups = [];
  for (const p of app.catalog.profiles) {
    let g = groups.find((x) => x.key === p.group);
    if (!g) groups.push((g = { key: p.group, items: [] }));
    g.items.push(p);
  }
  const mine = app.catalog.profiles.find((p) => p.id === applied)?.group;
  const group = groups.find((g) => g.key === ui.profileGroup) || groups.find((g) => g.key === mine) || groups[0];
  root.classList.add('lc-profiles', 'lc-profiles-row');
  const menu = dropdown(groups.map((g) => [g.key, t(g.key), false, String(g.items.length)]), group.key, (key) => app.setUi({ profileGroup: key }), { title: t('Profiles') });
  menu.classList.add('lc-profiles-menu');
  root.append(menu);
  if (applied !== 'lc.color') root.append(controlSlider(app, 'profile.amount') || '');
  const row = el('div', 'lc-profile-strip');
  const size = 92;
  const dpr = window.devicePixelRatio || 1;
  const cells = [];
  for (const p of group.items) {
    const cell = el('button', `lc-profile tile${p.id === applied ? ' applied' : ''}`);
    cell.type = 'button';
    cell.dataset.profile = p.id;
    cell.setAttribute('aria-pressed', String(p.id === applied));
    const canvas = el('canvas', 'lc-profile-thumb');
    canvas.width = canvas.height = Math.round(size * dpr);
    cell.append(canvas, el('span', 'lc-profile-name', t(p.name)));
    cell.addEventListener('click', () => {
      if (p.id !== (app.state.settings.profile?.id || 'lc.color')) app.run('develop.profile', { id: p.id, amount: 100 });
    });
    row.append(cell);
    cells.push([p.id, canvas]);
  }
  root.append(row);
  app.profiles.show(cells, (size * dpr) / 0.75);
  app.bind((s) => {
    const id = s.settings.profile?.id || 'lc.color';
    for (const c of row.querySelectorAll('.lc-profile')) {
      c.classList.toggle('applied', c.dataset.profile === id);
      c.setAttribute('aria-pressed', String(c.dataset.profile === id));
    }
    app.profiles.refresh();
  });
  // the applied profile in view
  requestAnimationFrame(() => {
    const sel = row.querySelector('.applied');
    if (sel) row.scrollLeft = Math.max(0, sel.offsetLeft - (row.clientWidth - sel.offsetWidth) / 2);
  });
}
