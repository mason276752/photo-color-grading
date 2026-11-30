// Remove (`lightcraft/crates/ui-egui/src/panels/right/crop.rs`, `remove`): the brush mode
// (Remove, Content-Aware, Heal, Clone; None only selects and moves spots), Find Dust Spots, the
// brush settings (which edit the selected spot too) and Visualize Spots. Spots are painted on the
// photo (tools.js).

import { checkbox, divider, dropdown, el, hint, padded, row, subTitle, textButton } from '../widgets.js';
import { panelHeader, plainSlider } from './common.js';

const MODES = [['', 'None'], ['remove', 'Remove'], ['fill', 'Content-Aware'], ['heal', 'Heal'], ['clone', 'Clone']];
const MODE_NAMES = { heal: 'Heal', clone: 'Clone', remove: 'Remove', fill: 'Content-Aware' };

export function structure(state) {
  return JSON.stringify([state.photo?.id, (state.settings.spots || []).length, state.tools.activeSpot]);
}

export function render(app, root) {
  const { t, tf, state, ui } = app;
  const spots = state.settings.spots || [];
  root.append(panelHeader(app, 'Remove'));
  root.append(padded(dropdown(MODES.map(([k, l]) => [k, t(l)]), ui.removeMode, (m) => app.setUi({ removeMode: m }), { label: t('Mode'), title: t('Mode') })));
  root.append(padded(el('div', 'lc-text', tf('{} spot(s) on this photo', {}, spots.length))));
  root.append(padded(textButton(t('Find Dust Spots'), () =>
    app.run('spot.findDust').then((r) => {
      const n = r?.added ?? 0;
      app.toast(n === 0 ? t('No dust spots found') : tf('Healed {n} dust spot{}', { n }, n === 1 ? '' : 's'));
    }), { title: t('Heal the small, soft dark spots sensor dust leaves on smooth areas') })));
  root.append(padded(hint(t('Paint over a distraction on the photo to remove it.'))));

  const sel = state.tools.activeSpot;
  const spot = sel != null ? spots[sel] : null;
  if (spot) {
    root.append(divider(), subTitle(tf('{mode} spot {} of {}', { mode: t(MODE_NAMES[spot.mode] || spot.mode) }, sel + 1, spots.length)));
  }
  const brush = [
    [{ id: 'ui.removeSize', label: 'Size', min: 1, max: 250, default: 20, step: 1, decimals: 0 }, 'size', 'removeSize', 1000],
    [{ id: 'ui.removeFeather', label: 'Feather', min: 0, max: 100, default: 50, step: 1, decimals: 0 }, 'feather', 'removeFeather', 1],
    [{ id: 'ui.removeOpacity', label: 'Opacity', min: 0, max: 100, default: 100, step: 1, decimals: 0 }, 'opacity', 'removeOpacity', 1],
  ];
  for (const [spec, key, uiKey, scale] of brush) {
    root.append(plainSlider(app, spec, {
      get: (s) => {
        const sp = s.tools.activeSpot != null ? (s.settings.spots || [])[s.tools.activeSpot] : null;
        return (sp ? sp[key] : app.ui[uiKey]) * scale;
      },
      on: (phase, v) => {
        app.ui[uiKey] = v / scale;
        if (state.tools.activeSpot == null) return;
        if (phase === 'begin') return app.begin('Edit Spot');
        const run = () => app.run('spot.update', { [key]: v / scale }, { slot: `spot.${key}` });
        if (phase === 'end') {
          run();
          app.end();
        } else run();
      },
    }));
  }
  if (spot) {
    root.append(padded(row(
      textButton(t('Refresh Source (/)'), () => app.run('spot.refreshSource')),
      textButton(t('Delete (⌫)'), () => app.run('spot.delete')),
    )));
  }
  root.append(padded(checkbox(t('Visualize Spots (A)'), ui.visualizeSpots, (on) => app.setUi({ visualizeSpots: on }, { render: true }))));
  root.append(plainSlider(app, { id: 'ui.spotsThreshold', label: 'Threshold', min: 0, max: 100, default: 50, step: 1, decimals: 0 }, {
    get: () => app.ui.spotsThreshold,
    enabled: () => app.ui.visualizeSpots,
    on: (phase, v) => {
      app.ui.spotsThreshold = v;
      app.engine.invalidate();
    },
  }));
  root.append(padded(dropdown(
    [['auto', t('Auto')], ['always', t('Always')], ['selected', t('Selected')], ['never', t('Never')]],
    ui.toolOverlay, (m) => app.setUi({ toolOverlay: m }), { label: t('Tool Overlay'), title: app.tip('Tool Overlay', 'toolOverlay') },
  )));
}
