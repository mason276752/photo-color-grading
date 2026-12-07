// Several photos at once, as LightCraft's Detail view has them (`lightcraft/crates/ui-egui/src/
// panels/detail/filmstrip.rs` and `panels/bottombar.rs`): the filmstrip under the photo (shown or
// hidden with its button or `/`), where a click shows a photo, Cmd/Ctrl-click adds or removes one
// from the selection and Shift-click selects a range (a long press on a touch screen adds or
// removes); and Copy / Paste Edit Settings, which pastes to every selected photo, with
// Copy Settings… to choose what is copied.

import { svg } from './icons.js';
import { el } from './widgets.js';

const THUMB = 192;

// A cell's name as the filmstrip shows it: past 14 characters, 13 and an ellipsis (`film_label`).
const filmLabel = (name) => ([...name].length > 14 ? `${[...name].slice(0, 13).join('')}…` : name);

export class Film {
  constructor(app) {
    this.app = app;
    this.root = document.getElementById('filmstrip');
    this.cells = new Map(); // id → {cell, canvas}
    this.order = [];
    this.wanted = []; // ids whose thumbnail should be (re)rendered
    this.shownKey = new Map(); // id → the history position its thumbnail shows
    this.staleTimer = 0;
  }

  // ------------------------------------------------------------ thumbnails

  // The thumbnails to render with the next batch: two at a time, never during a drag.
  views() {
    if (this.app.engine.interacting > 0 || !this.wanted.length) return [];
    const edge = Math.min(384, Math.round(THUMB * Math.min(window.devicePixelRatio || 1, 2)));
    return this.wanted.splice(0, 2).map((id) => ({ key: `thumb:${id}`, thumb: id, edge }));
  }

  more() {
    return this.wanted.length > 0 && this.app.engine.interacting === 0;
  }

  want(ids) {
    for (const id of ids) if (!this.wanted.includes(id)) this.wanted.push(id);
    this.app.engine.invalidate();
  }

  // Thumbnails of photos whose edit changed, a moment after it settles.
  wantSoon(ids) {
    clearTimeout(this.staleTimer);
    this.staleTimer = setTimeout(() => this.want(ids), 700);
  }

  onFrame(f) {
    const id = Number(f.key.slice(6));
    const c = this.cells.get(id)?.canvas;
    if (!c) return;
    c.width = f.width;
    c.height = f.height;
    c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(f.pixels.buffer, f.pixels.byteOffset, f.pixels.length), f.width, f.height), 0, 0);
    // (shown at the stylesheet's max-width / max-height, whichever holds it first: the phone's
    // smaller cells keep the photo's proportions too)
  }

  // ------------------------------------------------------------ cells

  render(state) {
    const film = state?.film || [];
    // (on a phone, either way up, a filmstrip of one photo would only take the photo's room)
    this.root.hidden = !this.app.ui.filmstrip || film.length < (this.app.phoneChrome ? 2 : 1);
    const ids = film.map((c) => c.id);
    if (ids.join() !== this.order.join()) {
      for (const [id, c] of this.cells) if (!ids.includes(id)) c.item.remove(), this.cells.delete(id);
      for (const cellInfo of film) {
        if (!this.cells.has(cellInfo.id)) this.cells.set(cellInfo.id, this.cell(cellInfo));
        this.root.append(this.cells.get(cellInfo.id).item);
      }
      this.want(ids.filter((id) => !this.order.includes(id)));
      this.order = ids;
    }
    const active = state?.photo?.id;
    const selected = new Set(state?.tools?.selected || []);
    for (const info of film) {
      const c = this.cells.get(info.id);
      c.cell.classList.toggle('active', info.id === active);
      c.cell.classList.toggle('selected', selected.has(info.id));
      c.cell.setAttribute('aria-selected', String(selected.has(info.id) || info.id === active));
      c.badge.hidden = !info.edited;
    }
    // the photo shown: its thumbnail follows its edit
    if (active != null) {
      const h = state.history || {};
      const key = `${(h.history || []).length}:${h.cursor}`;
      if (this.shownKey.has(active) && this.shownKey.get(active) !== key) this.wantSoon([active]);
      this.shownKey.set(active, key);
      if (this.app.ui.filmstrip) this.cells.get(active)?.cell.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }

  cell(info) {
    const cell = el('button', 'film-cell');
    cell.type = 'button';
    cell.dataset.id = info.id;
    cell.setAttribute('role', 'option');
    cell.title = info.name;
    const frame = el('span', 'film-thumb');
    const canvas = el('canvas');
    frame.append(canvas);
    const badge = el('span', 'film-badge');
    badge.title = this.app.t('Edited');
    cell.append(frame, el('span', 'film-name', filmLabel(info.name)), badge);
    // × closes the photo (the selection, when this one is in a selection of several)
    const item = el('div', 'film-item');
    const close = el('button', 'film-close');
    close.type = 'button';
    close.setAttribute('aria-label', `${this.app.t('Close')} ${info.name}`);
    close.title = this.app.t('Close');
    close.innerHTML = svg('close', 12);
    close.addEventListener('click', () => {
      const sel = this.app.state?.tools?.selected || [];
      this.app.closePhotos(sel.length > 1 && sel.includes(info.id) ? sel : [info.id]);
    });
    item.append(cell, close);
    let pressTimer = 0;
    let longPressed = false;
    cell.addEventListener('pointerdown', (e) => {
      longPressed = false;
      if (e.pointerType !== 'mouse') {
        pressTimer = setTimeout(() => {
          longPressed = true;
          this.select(info.id, 'toggle');
        }, 500);
      }
    });
    for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) cell.addEventListener(ev, () => clearTimeout(pressTimer));
    cell.addEventListener('contextmenu', (e) => e.pointerType !== 'mouse' && e.preventDefault());
    cell.addEventListener('click', (e) => {
      if (longPressed) return;
      if (e.metaKey || e.ctrlKey) this.select(info.id, 'toggle');
      else if (e.shiftKey) this.select(info.id, 'range');
      else this.select(info.id, 'replace');
    });
    return { item, cell, canvas, badge };
  }

  select(id, mode) {
    const app = this.app;
    const params = { ids: [id], mode };
    if (mode === 'replace') params.active = id;
    app.run('host.select', params).then(() => {
      if (mode === 'replace') {
        app.stage.resetZoom();
        app.stage.relayout();
      }
    });
  }

  selectAll() {
    if (this.order.length) this.app.run('host.select', { ids: this.order, mode: 'replace', active: this.app.state?.photo?.id });
  }
}

// ------------------------------------------------------------ copy / paste

// The photos Paste applies to: the selection, else the photo shown.
export function pasteTargets(state) {
  const sel = state?.tools?.selected || [];
  return sel.length ? sel : state?.photo ? [state.photo.id] : [];
}

export function wireCopyPaste(app) {
  const btn = document.getElementById('copyBtn');
  const gear = document.getElementById('copyGearBtn');
  const dialog = document.getElementById('copyDialog');
  const box = document.getElementById('copyGroups');
  const t = app.t;

  const copy = (groups) =>
    app.run('develop.copy', groups ? { groups } : {}).then(() => app.toast(t('Edit settings copied')));
  const paste = () => {
    const ids = pasteTargets(app.state);
    app.run('develop.paste', { ids }).then(() => {
      app.toast(ids.length > 1 ? `${t('Settings pasted')} (${ids.length})` : t('Settings pasted'));
      app.film.want(ids);
    });
  };
  app.copySettings = () => openDialog();
  app.copyAll = () => app.state?.photo && copy();
  app.pasteSettings = paste;

  // as LightCraft's bottom bar: Copy until something is copied, then Paste
  btn.addEventListener('click', () => {
    if (!app.state?.photo) return;
    if (app.state.tools?.clipboard) paste();
    else copy();
  });
  gear.addEventListener('click', () => openDialog());

  function openDialog() {
    if (!app.state?.photo) return;
    box.replaceChildren();
    for (const g of app.catalog.settingsGroups) {
      const l = el('label', 'lc-check');
      const c = el('input');
      c.type = 'checkbox';
      c.value = g.id;
      c.checked = g.copy;
      l.append(c, el('span', null, t(g.label)));
      box.append(l);
    }
    dialog.showModal();
  }
  const all = (on) => box.querySelectorAll('input').forEach((c) => (c.checked = on));
  document.getElementById('copyAll').addEventListener('click', () => all(true));
  document.getElementById('copyNone').addEventListener('click', () => all(false));
  document.getElementById('copyForm').addEventListener('submit', (e) => {
    if (e.submitter?.value !== 'copy') return;
    const groups = [...box.querySelectorAll('input:checked')].map((c) => c.value);
    if (groups.length) copy(groups);
  });
}

export function renderCopyPaste(app) {
  const has = !!app.state?.photo;
  const clip = !!app.state?.tools?.clipboard;
  const btn = document.getElementById('copyBtn');
  btn.disabled = !has;
  btn.textContent = app.t(clip ? 'Paste Edit Settings' : 'Copy Edit Settings');
  document.getElementById('copyGearBtn').disabled = !has;
  const film = document.getElementById('filmBtn');
  film.disabled = !has || (app.compact && (app.state?.film || []).length < 2);
  film.setAttribute('aria-pressed', String(!!app.ui.filmstrip));
}
