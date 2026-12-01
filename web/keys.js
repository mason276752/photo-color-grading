// Keyboard shortcuts as LightCraft writes them (`menus/ui_commands.rs`, the engine's command
// specs): "Cmd+Shift+C" is ⌘⇧C on a Mac and Ctrl+Shift+C elsewhere. One table says which keys do
// what; the same table gives each control's tooltip its key hint ("Copy Edit Settings (⌘C)"), so a
// hint never names a key that does nothing. The tooltips themselves are drawn as LightCraft's
// are: a dark box near the control, the key hint after the label.

export const MAC = /Mac|iPhone|iPad|iPod/.test(navigator.platform || '') || /Mac OS X/.test(navigator.userAgent);

// A device whose main pointer is a finger, with no mouse: no keyboard to name keys for.
export const touchOnly = () => matchMedia('(pointer: coarse)').matches && !matchMedia('(pointer: fine)').matches;

const GLYPH = { Cmd: '⌘', Shift: '⇧', Alt: '⌥', Ctrl: '⌃' };
const WORD = { Cmd: 'Ctrl', Shift: 'Shift', Alt: 'Alt', Ctrl: 'Ctrl' };
const KEY_NAMES = { Enter: MAC ? '↩' : 'Enter', Esc: 'Esc', Left: '←', Right: '→', Delete: MAC ? '⌫' : 'Delete', Space: MAC ? 'Space' : 'Space', Tab: MAC ? '⇥' : 'Tab' };

function parse(spec) {
  const parts = spec.split('+');
  // ("Cmd++" would be the plus key; LightCraft writes Cmd+= instead)
  const key = parts.pop();
  return { key, cmd: parts.includes('Cmd'), shift: parts.includes('Shift'), alt: parts.includes('Alt'), ctrl: parts.includes('Ctrl'), mods: parts };
}

// One shortcut as this platform shows it.
export function keyText(spec) {
  const { key, mods } = parse(spec);
  const name = KEY_NAMES[key] ?? key;
  return MAC ? mods.map((m) => GLYPH[m]).join('') + name : [...mods.map((m) => WORD[m]), name].join('+');
}

// The physical key of punctuation and digits (the character changes with Shift); letters by the
// character, so they follow the keyboard layout as LightCraft's do.
const CODES = { '[': 'BracketLeft', ']': 'BracketRight', '\\': 'Backslash', '/': 'Slash', '=': 'Equal', '-': 'Minus', '0': 'Digit0' };
for (let i = 1; i <= 9; i++) CODES[String(i)] = `Digit${i}`;
const KEYS = { Enter: ['Enter'], Esc: ['Escape'], Left: ['ArrowLeft'], Right: ['ArrowRight'], Delete: ['Backspace', 'Delete'], Space: [' '], Tab: ['Tab'] };

// Whether keydown `e` is `spec`, modifiers exactly.
export function matches(e, spec) {
  const s = parse(spec);
  const cmd = MAC ? e.metaKey : e.ctrlKey;
  const ctrl = MAC ? e.ctrlKey : false;
  if (cmd !== s.cmd || e.shiftKey !== s.shift || e.altKey !== s.alt || ctrl !== s.ctrl) return false;
  if (!MAC && e.metaKey) return false;
  if (CODES[s.key]) return e.code === CODES[s.key];
  if (KEYS[s.key]) return KEYS[s.key].includes(e.key);
  // a letter: by the character (⌥ changes it on a Mac, so then by the key's position too)
  return e.key.toLowerCase() === s.key.toLowerCase() || (e.altKey && e.code === `Key${s.key.toUpperCase()}`);
}

// `label` with its key hint: "Label (⌘C)", or as LightCraft's Chinese and Japanese catalogs
// write it, "標籤（⌘C）". No hint where there is no keyboard.
export function withKeys(label, specs) {
  const list = [].concat(specs || []).filter(Boolean);
  if (!list.length || touchOnly()) return label;
  const hint = list.map(keyText).join(' / ');
  return /^(zh|ja)/.test(document.documentElement.lang) ? `${label}（${hint}）` : `${label} (${hint})`;
}

// Give control `node` its tooltip: `label` and the keys of `specs`. Its accessible name stays the
// bare label (as `accessible_label` upstream): a screen reader reads it every time; the keys go
// in `aria-keyshortcuts`.
export function setTip(node, label, specs, { name = false } = {}) {
  node.title = withKeys(label, specs);
  if (name) node.setAttribute('aria-label', label);
  const list = [].concat(specs || []).filter(Boolean);
  if (list.length) node.setAttribute('aria-keyshortcuts', list.map(ariaKeys).join(' '));
  else node.removeAttribute('aria-keyshortcuts');
  return node;
}

function ariaKeys(spec) {
  const { key, mods } = parse(spec);
  const m = mods.map((x) => (x === 'Cmd' ? (MAC ? 'Meta' : 'Control') : x === 'Ctrl' ? 'Control' : x));
  const k = { Enter: 'Enter', Esc: 'Escape', Left: 'ArrowLeft', Right: 'ArrowRight', Delete: 'Delete', Space: 'Space' }[key] ?? key;
  return [...m, k].join('+');
}

// ---------------------------------------------------------------- tooltips

// The tooltip of whatever has a `title` under the mouse, after a moment: the label, and the key
// hint dimmed. The native one is held back meanwhile (the title comes back when the pointer
// leaves), so only one shows.
export function wireTooltips() {
  const tip = document.createElement('div');
  tip.className = 'tip';
  tip.setAttribute('role', 'tooltip');
  tip.hidden = true;
  document.body.append(tip);
  let target = null;
  let timer = 0;
  let shownAt = 0;

  const restore = () => {
    if (target?.dataset.tip != null) {
      // (unless the page gave it a new title meanwhile)
      if (!target.title) target.title = target.dataset.tip;
      delete target.dataset.tip;
    }
  };
  const hide = () => {
    clearTimeout(timer);
    if (!tip.hidden) shownAt = performance.now();
    tip.hidden = true;
    restore();
    target = null;
  };
  const show = () => {
    if (!target?.isConnected) return hide();
    const text = target.dataset.tip;
    if (!text) return;
    const m = text.match(/^(.*?)\s?[(（]([^()（）]+)[)）]$/);
    tip.replaceChildren();
    const label = document.createElement('span');
    label.textContent = m ? m[1] : text;
    tip.append(label);
    if (m) {
      const k = document.createElement('kbd');
      k.textContent = m[2];
      tip.append(k);
    }
    tip.hidden = false;
    const r = target.getBoundingClientRect();
    const w = tip.offsetWidth, h = tip.offsetHeight;
    let top = r.bottom + 6;
    if (top + h > innerHeight - 4) top = r.top - h - 6;
    tip.style.top = `${Math.max(4, top)}px`;
    tip.style.left = `${Math.max(4, Math.min(innerWidth - w - 4, r.left + r.width / 2 - w / 2))}px`;
  };

  document.addEventListener('pointerover', (e) => {
    if (e.pointerType !== 'mouse' || e.buttons) return;
    const node = e.target.closest?.('[title], [data-tip]');
    if (node === target) return;
    hide();
    if (!node || !node.title) return;
    target = node;
    node.dataset.tip = node.title;
    node.removeAttribute('title');
    // straight away when moving along a row of controls, as tooltips do
    timer = setTimeout(show, performance.now() - shownAt < 400 ? 60 : 550);
  });
  document.addEventListener('pointerout', (e) => {
    if (target && !target.contains(e.relatedTarget)) hide();
  });
  for (const type of ['pointerdown', 'keydown', 'wheel', 'scroll']) document.addEventListener(type, hide, { capture: true, passive: true });
}
