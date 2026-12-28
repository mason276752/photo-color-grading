// Presets (LightCraft's `panels/presets.rs`): the Favorites (starred presets) on top, then the
// groups of built-in and the library's own presets. Resting the mouse on one shows the photo with
// it, nothing committed; a click applies it (`preset.apply`, one undo step), and the Amount slider
// then sets how much of it (0–200 %, the step replaced, as LightCraft's does). The star favours a
// preset; the library's own can be renamed or deleted; + creates one from the photo's settings.
// Show Thumbnails puts a thumbnail of the photo with each preset in its row. Groups: New Group…
// makes one that stays while empty; a group's menu stars it (starred groups come first) and, for
// the user's own, renames or deletes it with its presets (`preset.*Group`).

import { svg } from '../icons.js';
import { Slider, divider, el, iconButton, openMenu } from '../widgets.js';
import { panelHeader } from './common.js';
import { canHover } from './profiles.js';

// (the history too: the Amount slider comes and goes with the preset's undo step)
export function structure(state, ui) {
  const h = state.history || {};
  return JSON.stringify([state.photo?.id, (state.presets || []).map((p) => [p.id, p.name, p.group, p.favorite]), state.presetGroups, ui.presetThumbs, ui.presetGroupsClosed, (h.history || []).length, h.cursor]);
}

// The preset a click just applied, while its undo step is the last one (the Amount slider replaces it).
function lastApplied(app) {
  const l = app.lastPreset;
  const h = app.state?.history;
  if (!l || !h || l.photo !== app.state.photo?.id) return null;
  const steps = h.history || [];
  const cursor = h.cursor ?? steps.length - 1;
  return cursor === steps.length - 1 && steps[cursor] === l.label ? l : null;
}

export function render(app, root) {
  const { t, state, ui } = app;
  const presets = state.presets || [];
  const head = panelHeader(app, 'Presets');
  head.classList.add('lc-presets-head');
  const create = iconButton('plus', t('Create Preset…'), () => createDialog(app));
  const more = iconButton('more', t('More preset options'), () => openMenu(more, [['thumbs', t('Show Thumbnails')], { divider: true }, ['newGroup', t('New Group…')]], ui.presetThumbs ? ['thumbs'] : [], (v) => {
    if (v === 'thumbs') app.setUi({ presetThumbs: !ui.presetThumbs });
    else if (v === 'newGroup') {
      const name = prompt(t('New Preset Group'), '');
      if (name && name.trim()) app.run('preset.createGroup', { name: name.trim() });
    }
  }));
  head.append(el('span', 'grow'), create, more);
  root.append(head, divider());

  // the amount of the preset just applied
  const last = lastApplied(app);
  if (last) {
    const spec = { id: 'presetAmount', label: 'Amount', min: 0, max: 200, default: 100, step: 1, decimals: 0 };
    const amount = new Slider(spec, {
      label: t('Amount'),
      value: last.amount,
      on: (phase, v) => {
        if (phase !== 'end' && phase !== 'set' && phase !== 'reset') return;
        if (Math.abs(v - last.amount) < 1e-9 || !lastApplied(app)) return;
        app.lastPreset = { ...last, amount: v };
        app.run('edit.undo');
        app.run('preset.apply', { id: last.id, amount: v });
      },
    });
    root.append(amount.el, divider());
  }

  // Favorites first, then the starred groups, then the others in LightCraft's order; the groups
  // made by name are listed while they hold no preset
  const pg = state.presetGroups || {};
  const starred = new Set(pg.favorite || []);
  const byName = [];
  for (const p of presets) {
    let g = byName.find((x) => x.key === p.group);
    if (!g) byName.push((g = { key: p.group, title: t(p.group), items: [], builtin: false }));
    g.items.push(p);
    g.builtin ||= !!p.builtin;
  }
  for (const name of pg.created || []) if (!byName.some((g) => g.key === name)) byName.push({ key: name, title: name, items: [], builtin: false });
  for (const g of byName) g.pinned = starred.has(g.key);
  const groups = [];
  const favs = presets.filter((p) => p.favorite);
  if (favs.length) groups.push({ key: 'lc:favorites', title: t('Favorites'), items: favs, favorites: true });
  groups.push(...byName.filter((g) => g.pinned), ...byName.filter((g) => !g.pinned));
  const closed = ui.presetGroupsClosed || [];
  const thumbs = !!ui.presetThumbs;
  const dpr = window.devicePixelRatio || 1;
  const cells = [];
  const list = el('div', 'lc-presets');
  for (const g of groups) {
    const open = !closed.includes(g.key);
    const gh = el('button', 'lc-profiles-group');
    gh.type = 'button';
    gh.dataset.group = g.key;
    gh.setAttribute('aria-expanded', String(open));
    gh.innerHTML = svg(open ? 'chevronDown' : 'chevronRight', 16);
    gh.append(el('span', 'lc-profiles-group-title', g.title));
    if (g.pinned) gh.append(svg('starFilled', 12));
    gh.append(el('span', 'lc-profiles-group-count', String(g.items.length)));
    gh.addEventListener('click', () => app.setUi({ presetGroupsClosed: open ? [...closed, g.key] : closed.filter((k) => k !== g.key) }));
    if (g.favorites) list.append(gh);
    else {
      // a group's menu, on its ⋯ button and a right click on its header
      const head = el('div', 'lc-preset-group');
      const menu = iconButton('more', t('Group options'), () => groupMenu(app, menu, g), { size: 16, cls: 'lc-preset-own' });
      menu.dataset.action = 'presetGroupMenu';
      gh.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        groupMenu(app, menu, g);
      });
      head.append(gh, menu);
      list.append(head);
    }
    if (!open) continue;
    for (const p of g.items) {
      const name = t(p.name);
      const row = el('div', `lc-preset${thumbs ? ' thumbs' : ''}`);
      row.dataset.preset = p.id;
      const pick = el('button', 'lc-preset-pick');
      pick.type = 'button';
      pick.title = `${name} (${t(p.group)})`;
      if (thumbs) {
        const c = el('canvas', 'lc-preset-thumb');
        c.width = Math.round(64 * dpr);
        c.height = Math.round(48 * dpr);
        pick.append(c);
        cells.push([p.id, c]);
      }
      pick.append(el('span', 'lc-preset-name', name));
      pick.addEventListener('pointerenter', (e) => {
        if (e.pointerType === 'mouse' && canHover()) app.hoverLook({ preset: p.id }, `${t('Preset:')}${name}`);
      });
      pick.addEventListener('click', () => {
        app.hoverLook(null);
        app.lastPreset = { id: p.id, amount: 100, photo: app.state.photo?.id, label: `Preset: ${p.name}` };
        app.run('preset.apply', { id: p.id, amount: 100 }).then(() => app.toast(`${t('Preset:')}${name}`.replace(/:(?=\S)/, ': ')));
      });
      const star = iconButton(p.favorite ? 'starFilled' : 'star', t(p.favorite ? 'Remove from Favorites' : 'Add to Favorites'), () => app.run('preset.favorite', { id: p.id }), { active: p.favorite, size: 16, cls: 'lc-preset-star' });
      row.append(pick, star);
      if (!p.builtin) {
        const own = iconButton('more', t('More'), () => openMenu(own, [['rename', t('Rename…')], ['delete', t('Delete Preset')]], [], (v) => {
          if (v === 'rename') {
            const to = prompt(t('Rename Preset'), p.name);
            if (to && to.trim() && to.trim() !== p.name) app.run('preset.rename', { id: p.id, name: to.trim() });
          } else if (v === 'delete' && confirm(`${t('Delete Preset')}: ${p.name}?`)) app.run('preset.delete', { id: p.id });
        }), { size: 16, cls: 'lc-preset-own' });
        row.append(own);
      }
      list.append(row);
    }
  }
  // (the last preset rested on stays on show while the mouse is among them)
  list.addEventListener('pointerleave', () => app.hoverLook(null));
  root.append(list);
  if (thumbs) app.presetThumbs.show(cells, 64 * dpr / 0.75);
  app.bind(() => {
    if (thumbs) app.presetThumbs.refresh();
  });
}

// A group header's menu (`group_menu` in presets.rs).
function groupMenu(app, btn, g) {
  const { t } = app;
  const items = [['favorite', t(g.pinned ? 'Remove from Favorites' : 'Add to Favorites')]];
  if (!g.builtin) items.push({ divider: true }, ['rename', t('Rename…')], ['delete', t('Delete Group…')]);
  openMenu(btn, items, [], (v) => {
    if (v === 'favorite') app.run('preset.favoriteGroup', { name: g.key, favorite: !g.pinned });
    else if (v === 'rename') {
      const to = prompt(t('Rename Preset Group'), g.key);
      if (to && to.trim() && to.trim() !== g.key) app.run('preset.renameGroup', { name: g.key, to: to.trim() });
    } else if (v === 'delete') {
      // (with its presets: they are named, and the command checks they are still the ones meant)
      const ids = g.items.map((p) => p.id);
      if (ids.length && !confirm(app.tf('Delete the group “{}” and its {} preset(s)?', {}, g.key, ids.length))) return;
      app.run('preset.deleteGroup', { name: g.key, expect: ids });
    }
  });
}

// Create Preset…: a name, a group (the library's own groups offered) and which settings it holds.
function createDialog(app) {
  const { t, state } = app;
  if (!state?.photo) return;
  const d = el('dialog', 'dialog lc-preset-dialog');
  const form = el('form');
  form.method = 'dialog';
  const name = el('input', 'lc-field');
  name.required = true;
  name.placeholder = t('Name');
  name.setAttribute('aria-label', t('Name'));
  const group = el('input', 'lc-field');
  group.value = 'User Presets';
  group.setAttribute('aria-label', t('Group'));
  const own = [...new Set([...(state.presets || []).filter((p) => !p.builtin).map((p) => p.group), ...(state.presetGroups?.created || [])])];
  if (own.length) {
    const list = el('datalist');
    list.id = 'presetGroups';
    for (const g of own) list.append(Object.assign(el('option'), { value: g }));
    group.setAttribute('list', 'presetGroups');
    form.append(list);
  }
  const box = el('div', 'copy-groups');
  for (const g of app.catalog.settingsGroups) {
    const l = el('label', 'lc-check');
    const c = el('input');
    c.type = 'checkbox';
    c.value = g.id;
    c.checked = g.copy;
    l.append(c, el('span', null, t(g.label)));
    box.append(l);
  }
  const actions = el('div', 'dialog-actions');
  const cancel = Object.assign(el('button', 'tb-btn', t('Cancel')), { value: 'cancel', formNoValidate: true });
  const ok = Object.assign(el('button', 'tb-btn primary', t('Create')), { value: 'create' });
  actions.append(cancel, ok);
  form.append(el('h2', null, t('Create Preset…').replace(/…$/, '')), labelled(t('Name'), name), labelled(t('Group'), group), el('div', 'lc-subtitle', t('Settings')), box, actions);
  d.append(form);
  form.addEventListener('submit', (e) => {
    if (e.submitter?.value !== 'create') return;
    const groups = [...box.querySelectorAll('input:checked')].map((c) => c.value);
    app.run('preset.create', { name: name.value.trim(), group: group.value.trim() || 'User Presets', groups }).then(() => app.toast(`${t('Preset:')}${name.value.trim()}`.replace(/:(?=\S)/, ': ')));
  });
  d.addEventListener('close', () => d.remove());
  document.body.append(d);
  d.showModal();
  name.focus();
}

function labelled(text, input) {
  const l = el('label', 'lc-labelled');
  l.append(el('span', null, text), input);
  return l;
}
