// Red Eye (`lightcraft/crates/ui-egui/src/panels/right/crop.rs`, `red_eye`): red or pet eyes,
// dragged over on the photo (tools.js); the selected correction's pupil size and darkening, a pet
// eye's catchlight, delete.

import { checkbox, divider, el, hint, padded, row, subTitle, textButton } from '../widgets.js';
import { controlSlider, panelHeader } from './common.js';

export function structure(state, ui) {
  return JSON.stringify([state.photo?.id, (state.settings.red_eye || []).map((e) => [e.pet, e.catchlight != null]), ui.eye]);
}

export function render(app, root) {
  const { t, tf, state, ui } = app;
  const eyes = state.settings.red_eye || [];
  root.append(panelHeader(app, 'Red Eye'));
  root.append(padded(row(
    textButton(t('Red Eye'), () => app.setUi({ eyePet: false }), { active: !ui.eyePet }),
    textButton(t('Pet Eye'), () => app.setUi({ eyePet: true }), { active: ui.eyePet }),
  )));
  root.append(padded(hint(t('Drag over an eye on the photo; the pupil inside is found automatically.'))));
  if (!eyes.length) return;
  const i = Math.min(ui.eye, eyes.length - 1);
  const eye = eyes[i];
  root.append(divider(), subTitle(tf('{label} {index} of {n}', { label: t(eye.pet ? 'Pet Eye' : 'Red Eye'), index: i + 1, n: eyes.length })));
  for (const k of ['pupilSize', 'darken']) root.append(controlSlider(app, `redEye.${i}.${k}`) || '');
  if (eye.pet) root.append(padded(checkbox(t('Add Catchlight'), eye.catchlight != null, (on) => app.run('redeye.catchlight', { index: i, on }))));
  const buttons = row(textButton(t('Delete'), () => app.run('redeye.delete', { index: i })));
  if (eyes.length > 1) {
    buttons.append(textButton(t('Delete all'), () => {
      for (let k = eyes.length - 1; k >= 0; k--) app.run('redeye.delete', { index: k });
    }));
  }
  root.append(padded(buttons));
  root.append(el('div', 'lc-space'));
}
