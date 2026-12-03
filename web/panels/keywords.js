// Keywords (LightCraft's `panels/right/keywords.rs`, `keywording.rs` and `keyword_list.rs`): the
// photo's keywords (typed in, comma separated, or taken off), the suggestions, the Keyword Set
// (nine keywords a click puts on or takes off) and the Keyword List of the library's keywords with
// how many photos have each. Through `photo.setMeta`, so they are in the library and in exports.

import { divider, dropdown, el, iconButton, padded } from '../widgets.js';
import { panelHeader } from './common.js';

export function structure(state) {
  return JSON.stringify([state.photo?.id, state.meta?.keywords]);
}

export function render(app, root) {
  const { t, state } = app;
  const id = state.photo.id;
  const have = state.meta?.keywords || [];
  const set = (params) => app.run('photo.setMeta', { ids: [id], ...params });
  root.append(panelHeader(app, 'Keywords'));

  // typed in, as many as wanted, comma separated
  const field = el('input', 'lc-field lc-keyword-field');
  field.placeholder = t('Keywords, separated by commas');
  field.setAttribute('aria-label', t('Enter Keywords'));
  field.enterKeyHint = 'done';
  const add = () => {
    const words = field.value.split(/[,，、]/).map((w) => w.trim()).filter(Boolean);
    if (!words.length) return;
    field.value = '';
    set({ addKeywords: words });
  };
  field.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.isComposing) {
      e.preventDefault();
      add();
    }
  });
  root.append(padded(field));

  // the photo's keywords; × takes one off
  const chips = el('div', 'lc-chips');
  if (!have.length) chips.append(el('span', 'lc-hint', t('No keywords')));
  for (const k of have) {
    const c = el('span', 'lc-chip');
    c.dataset.keyword = k;
    c.append(el('span', null, k.split('|').pop()), iconButton('close', `${t('Remove')} ${k}`, () => set({ removeKeywords: [k] }), { size: 12, cls: 'lc-chip-x' }));
    chips.append(c);
  }
  root.append(padded(chips));

  // suggestions: what goes with these keywords, else the most used
  const suggest = el('div', 'lc-chips lc-suggest');
  const suggestBox = el('div', 'lc-pad');
  suggestBox.append(el('div', 'lc-subtitle', t('Suggestions')), suggest);
  root.append(suggestBox);
  app.run('keyword.suggest', { ids: [id], limit: 12 }).then((r) => {
    const list = (Array.isArray(r) ? r : []).map((k) => (typeof k === 'string' ? k : k?.keyword || k?.name)).filter((k) => k && !have.includes(k));
    suggestBox.hidden = !list.length;
    for (const k of list) {
      const b = el('button', 'lc-chip suggest', k.split('|').pop());
      b.type = 'button';
      b.dataset.keyword = k;
      b.addEventListener('click', () => set({ addKeywords: [k] }));
      suggest.append(b);
    }
  });

  // the Keyword Set: nine keywords, each a click on or off
  root.append(divider());
  const setBox = el('div', 'lc-pad lc-keyword-set');
  root.append(setBox);
  app.run('keyword.sets', {}).then((r) => {
    if (!r) return;
    const names = (r.sets || []).map((x) => [x.name, t(x.name)]);
    setBox.append(dropdown(names, r.current, (name) => app.run('keyword.useSet', { name }).then(() => app.setUi({})), { label: t('Keyword Set'), title: t('Keyword Set') }));
    const grid = el('div', 'lc-set-grid');
    (r.keywords || []).slice(0, 9).forEach((k, i) => {
      const b = el('button', 'lc-set-key', k ? k.split('|').pop() : '');
      b.type = 'button';
      b.disabled = !k;
      b.dataset.index = String(i + 1);
      b.setAttribute('aria-pressed', String(!!k && have.includes(k)));
      b.addEventListener('click', () => app.run('keyword.toggleFromSet', { index: i + 1, ids: [id] }));
      grid.append(b);
    });
    setBox.append(grid);
  });

  // the Keyword List: every keyword in the library, with how many photos have it
  root.append(divider(), el('div', 'lc-subtitle lc-pad', t('Keyword List')));
  const listBox = el('div', 'lc-keyword-list');
  root.append(listBox);
  app.run('keyword.list', {}).then((tree) => {
    const rows = [];
    const walk = (nodes, depth) => {
      for (const n of nodes || []) {
        rows.push([n, depth]);
        walk(n.children, depth + 1);
      }
    };
    walk(Array.isArray(tree) ? tree : [], 0);
    if (!rows.length) listBox.append(el('div', 'lc-hint lc-pad', t('No keywords')));
    for (const [n, depth] of rows) {
      const key = n.path || n.name;
      const l = el('label', 'lc-keyword-row');
      l.style.paddingLeft = `${24 + depth * 14}px`;
      const c = el('input');
      c.type = 'checkbox';
      c.checked = have.includes(key);
      c.addEventListener('change', () => set(c.checked ? { addKeywords: [key] } : { removeKeywords: [key] }));
      l.dataset.keyword = key;
      l.append(c, el('span', 'grow', n.name), el('span', 'lc-keyword-count', String(n.count ?? '')));
      listBox.append(l);
    }
  });
}
