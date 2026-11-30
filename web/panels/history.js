// History and Versions (`lightcraft/crates/ui-egui/src/panels/right/history.rs`): every edit step
// of the photo (click one to go back to it), and named versions of its look.

import { el, padded, row, textButton } from '../widgets.js';
import { svg } from '../icons.js';
import { panelHeader } from './common.js';

export function structure(state) {
  return JSON.stringify([state.photo?.id, state.history]);
}

export function renderHistory(app, root) {
  const { t, state } = app;
  const h = state.history || {};
  const steps = h.history || [];
  const cursor = h.cursor ?? steps.length - 1;
  root.append(panelHeader(app, 'History'));
  const list = el('div', 'lc-list lc-pad');
  if (!steps.length) list.append(el('p', 'lc-hint', t('No edits yet.')));
  for (let i = steps.length - 1; i >= 0; i--) {
    const b = el('button', 'lc-list-row');
    b.type = 'button';
    if (i === cursor) b.classList.add('current');
    if (i > cursor) b.classList.add('undone');
    b.innerHTML = svg('clock', 16);
    b.append(el('span', null, t(steps[i])));
    b.addEventListener('click', () => app.run('history.restore', { index: i }));
    list.append(b);
  }
  root.append(list);
  if (steps.length) root.append(padded(row(textButton(t('Clear History'), () => app.run('history.clear')))));
}

export function renderVersions(app, root) {
  const { t, state } = app;
  const versions = state.history?.versions || [];
  root.append(panelHeader(app, 'Versions'));
  root.append(padded(textButton(t('Create Version'), () => {
    const name = prompt(t('Version name'), `${t('Version')} ${versions.length + 1}`);
    if (name !== null) app.run('version.create', name.trim() ? { name: name.trim() } : {});
  })));
  const list = el('div', 'lc-list lc-pad');
  if (!versions.length) list.append(el('p', 'lc-hint', t('No versions yet. Create one to keep this look.')));
  versions.forEach((v, i) => {
    const r = el('div', 'lc-version');
    const b = el('button', 'lc-list-row');
    b.type = 'button';
    b.title = t('Click to restore · double-click to rename');
    b.append(el('strong', null, v.name), el('span', 'lc-dim', String(v.created || '').replace('T', ' ').slice(0, 16)));
    b.addEventListener('click', () => app.run('version.restore', { index: i }));
    b.addEventListener('dblclick', () => {
      const name = prompt(t('Version name'), v.name);
      if (name) app.run('version.rename', { index: i, name });
    });
    const del = el('button', 'lc-icon-btn');
    del.type = 'button';
    del.title = t('Delete');
    del.setAttribute('aria-label', `${t('Delete')} ${v.name}`);
    del.innerHTML = svg('trash', 16);
    del.addEventListener('click', () => app.run('version.delete', { index: i }));
    r.append(b, del);
    list.prepend(r);
  });
  root.append(list);
}
