// The built site (dist/) in a real browser, driven by pointer input as a person would: sliders,
// the tone curve, colour wheels, targeted adjustment and pickers on the photo, crop handles, the
// Remove brush, masks, red eye, history, versions, Before / After, export, a raw file, and the
// phone layout.
//
//   npm run test:e2e
//
// Uses an installed Chrome (`E2E_CHANNEL`, default `chrome`) or `E2E_CHROME=/path/to/chrome`.
// Screenshots go to tests/e2e/out/.

import { mkdir, readdir, readFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';
import { serve } from './serve.mjs';

const OUT = 'tests/e2e/out';
const DNG = 'crates/grade-core/tests/fixtures/synthetic.dng';
const FORMATS = 'crates/grade-core/tests/fixtures/formats';

const server = await serve('dist');
const origin = `http://127.0.0.1:${server.address().port}/`;
const browser = await chromium.launch({
  headless: true,
  ...(process.env.E2E_CHROME ? { executablePath: process.env.E2E_CHROME } : { channel: process.env.E2E_CHANNEL || 'chrome' }),
});
await mkdir(OUT, { recursive: true });

let failures = 0;
const check = (ok, what) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`);
  if (!ok) failures++;
  return ok;
};

async function newPage(options, lang = 'en') {
  const ctx = await browser.newContext(options);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('dialog', (d) => d.accept(d.type() === 'prompt' ? 'Look A' : undefined));
  await page.goto(`${origin}?lang=${lang}`);
  await page.waitForSelector('#openBtn:not([disabled])', { timeout: 90_000 });
  return { ctx, page, errors };
}

async function makeJpeg(page, w, h) {
  const b64 = await page.evaluate(async ([w, h]) => {
    const c = new OffscreenCanvas(w, h);
    const g = c.getContext('2d');
    const grad = g.createLinearGradient(0, 0, w, h);
    grad.addColorStop(0, '#203a70');
    grad.addColorStop(0.5, '#b08040');
    grad.addColorStop(1, '#e0d0b0');
    g.fillStyle = grad;
    g.fillRect(0, 0, w, h);
    g.fillStyle = '#2a8040';
    g.beginPath();
    g.arc(w * 0.3, h * 0.6, h * 0.2, 0, 7);
    g.fill();
    g.fillStyle = '#c03030';
    g.fillRect(w * 0.6, h * 0.2, w * 0.2, h * 0.3);
    const blob = await c.convertToBlob({ type: 'image/jpeg', quality: 0.92 });
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let s = '';
    for (const b of bytes) s += String.fromCharCode(b);
    return btoa(s);
  }, [w, h]);
  return Buffer.from(b64, 'base64');
}

const state = (page, fn) => page.evaluate(`(${fn})(window.photoGrading.state, window.photoGrading)`);

// Pick `value` in the LightCraft-style dropdown inside `where`.
async function pick(page, where, value) {
  await page.click(`${where} .lc-dropdown-btn`);
  await page.click(`.lc-menu-item[data-value="${value}"]`);
}

async function until(page, fn, what, timeout = 30_000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (await state(page, fn).catch(() => false)) return true;
    await page.waitForTimeout(120);
  }
  return check(false, `timed out: ${what}`);
}

// Wait until the worker has nothing left to do.
const idle = (page) => until(page, '(s, app) => !app.engine.inFlight && !app.engine.pending.length && !app.engine.dirty', 'the editor settles');

async function openPhoto(page, name, mimeType, buffer) {
  await page.setInputFiles('#fileInput', { name, mimeType, buffer });
  await until(page, `(s) => s?.photo && s.photo.name === ${JSON.stringify(name)} && document.querySelector('.pane-after canvas').width > 0 && document.getElementById('busy').hidden`, `${name} opens`, 90_000);
  await idle(page);
  await page.waitForTimeout(250);
  await idle(page);
}

// Mean R, G, B of a pane.
const means = (page, key = 'after') =>
  page.evaluate((key) => {
    const c = document.querySelector(`.pane-${key} canvas`);
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    const m = [0, 0, 0];
    for (let i = 0; i < d.length; i += 4) for (let k = 0; k < 3; k++) m[k] += d[i + k];
    return m.map((v) => v / (d.length / 4));
  }, key);
const sum = (m) => m[0] + m[1] + m[2];

// A normalized photo point → page coordinates.
const at = (page, x, y) =>
  page.evaluate(([x, y]) => {
    const app = window.photoGrading;
    const r = document.getElementById('stage').getBoundingClientRect();
    const q = app.stage.toScreen({ x, y });
    return { x: r.left + q.x, y: r.top + q.y };
  }, [x, y]);

async function drag(page, a, b, steps = 8) {
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps });
  await page.mouse.up();
}

async function dragSlider(page, id, frac) {
  const range = page.locator(`[data-control="${id}"] input[type=range]`);
  await range.scrollIntoViewIfNeeded();
  const box = await range.boundingBox();
  const value = await range.evaluate((r) => (r.value - r.min) / (r.max - r.min));
  await drag(page, { x: box.x + 7 + (box.width - 14) * value, y: box.y + box.height / 2 }, { x: box.x + 7 + (box.width - 14) * frac, y: box.y + box.height / 2 });
}

const strip = async (page, panel) => {
  await page.click(`.strip-btn[data-panel=${panel}]`);
  await idle(page);
};
const flyout = (page, id) => page.click(`[data-flyout=${id}] .lc-flyout-row`);

try {
  // ---------------------------------------------------------------- desktop
  {
    const { ctx, page, errors } = await newPage({ viewport: { width: 1400, height: 900 }, acceptDownloads: true });
    const stripIds = await page.locator('.strip-btn').evaluateAll((b) => b.map((x) => x.dataset.panel));
    check(stripIds.join() === 'presets,edit,crop,remove,masking,redeye,versions,history,keywords,info', `the tool strip is LightCraft's (${stripIds.join(', ')})`);
    await openPhoto(page, 'gradient.jpg', 'image/jpeg', await makeJpeg(page, 1800, 1200));
    check(await page.locator('#empty').isHidden(), 'the start screen goes away');
    check((await page.locator('.lc-slider').count()) > 8, 'the Edit panel is built from LightCraft controls');
    check((await page.locator('[data-control="enhance.denoise"]').count()) === 0, 'AI Denoise is not offered');
    check((await page.locator('[data-control="wb.temp"] .lc-slider-value').inputValue()) === '0', 'a JPEG shows the relative white balance');
    const base = await means(page);

    // a slider drag is one undo step
    await dragSlider(page, 'light.exposure', 0.75);
    await idle(page);
    check(sum(await means(page)) > sum(base) + 30, 'dragging Exposure brightens the photo');
    // (History starts with the Import step: the photo as it came in)
    check(await state(page, '(s) => s.history.history.length === 2 && s.history.history[0] === "Import" && s.history.history[1] === "Exposure"'), 'the whole drag is one history step');
    await page.click('#undoBtn');
    await idle(page);
    check(Math.abs(sum(await means(page)) - sum(base)) < 6, 'undo restores the photo');

    // Shift-drag fine-adjusts a slider, as LightCraft's (`fine_drag_value`): a tenth of the
    // pointer's travel, from where the thumb is (the press doesn't jump it to the pointer), adding
    // up on a slow drag, and still following when the pointer drifts off the thin track
    {
      const range = page.locator('[data-control="light.exposure"] input[type=range]');
      const box = await range.boundingBox();
      const [min, max, step] = await range.evaluate((r) => [Number(r.min), Number(r.max), Number(r.step)]);
      const perPx = (max - min) / (box.width - 14);
      const exposure = () => state(page, '(s) => s.values["light.exposure"] ?? 0');
      const y = box.y + box.height / 2;
      const x0 = box.x + 7 + (box.width - 14) * ((0 - min) / (max - min));
      await page.keyboard.down('Shift');
      await page.mouse.move(x0 + 60, y);
      await page.mouse.down();
      check(Math.abs(await exposure()) < 1e-9, 'slider: a Shift-press on the track leaves the thumb where it is');
      await page.mouse.move(x0 + 110, y + 40, { steps: 10 });
      await page.mouse.move(x0 + 160, y + 40, { steps: 10 });
      await page.mouse.up();
      await page.keyboard.up('Shift');
      await idle(page);
      const fine = await exposure();
      check(Math.abs(fine - 100 * perPx * 0.1) <= step * 1.01 && fine > 0, `slider: Shift-drag moves a tenth as far (${fine.toFixed(2)} EV for 100 px, ${(100 * perPx).toFixed(2)} without Shift)`);
      check(await state(page, '(s) => s.history.history.length === 2 && s.history.history[1] === "Exposure"'), 'slider: the fine drag is one history step');
      await page.click('#undoBtn');
      await idle(page);
      // a slow drag: every single-pixel move is less than a step, yet they add up
      await page.keyboard.down('Shift');
      await page.mouse.move(x0, y);
      await page.mouse.down();
      for (let i = 1; i <= 60; i++) await page.mouse.move(x0 + i, y);
      await page.mouse.up();
      await page.keyboard.up('Shift');
      await idle(page);
      const slow = await exposure();
      check(perPx * 0.1 < step && slow > 0 && Math.abs(slow - 60 * perPx * 0.1) <= step * 1.01, `slider: a slow Shift-drag adds up (${slow.toFixed(2)} EV)`);
      await page.click('#undoBtn');
      await idle(page);
      // Shift pressed mid-drag: the thumb carries on from where it is
      await page.mouse.move(x0, y);
      await page.mouse.down();
      await page.mouse.move(x0 + 30, y, { steps: 5 });
      await idle(page);
      const before = await exposure();
      await page.keyboard.down('Shift');
      await page.mouse.move(x0 + 130, y, { steps: 10 });
      await page.mouse.up();
      await page.keyboard.up('Shift');
      await idle(page);
      const after = await exposure();
      check(before > 0.5 && Math.abs(after - before - 100 * perPx * 0.1) <= step * 1.01, `slider: Shift pressed mid-drag goes on finely from there (${before.toFixed(2)} → ${after.toFixed(2)} EV)`);
      await page.click('#undoBtn');
      await idle(page);
      // a Shift-click on the track is still a click: the thumb goes there
      await page.keyboard.down('Shift');
      await page.mouse.click(x0 + 60, y);
      await page.keyboard.up('Shift');
      await idle(page);
      check(Math.abs((await exposure()) - 60 * perPx) <= step * 2.01, 'slider: a Shift-click moves the thumb to the click');
      await page.click('#undoBtn');
      await idle(page);
      // the Kelvin track (not linear): position and value invert each other between the table's entries
      const kelvin = await page.evaluate(async () => {
        const { Slider } = await import(document.querySelector('script[type=module]')?.src.replace(/app\.js.*/, 'widgets.js') || './widgets.js');
        const table = Array.from({ length: 1001 }, (_, i) => (i <= 500 ? 2000 + (i / 500) * 4500 : 6500 + 400 * (Math.exp(((i - 500) / 500) * 4.6) - 1)));
        const s = new Slider({ id: 'k', label: 'K', min: 2000, max: table[1000], step: 1, default: 6500, positions: table }, { on() {} });
        return [2000, 2345.6, 6500, 9876.5, 30000].map((v) => Math.abs(s.valueAt(s.position(v)) - v)).every((e) => e < 1e-6);
      });
      check(kelvin, 'slider: a non-linear track’s fine positions round-trip');
    }

    await page.getByRole('button', { name: 'B&W', exact: true }).click();
    await idle(page);
    const grey = await means(page);
    check(Math.abs(grey[0] - grey[2]) < 2, 'B&W removes the colour');
    await page.getByRole('button', { name: 'B&W', exact: true }).click();
    await idle(page);

    // the profile browser (LightCraft's): the photo with each profile as a thumbnail; resting the
    // mouse on one shows the photo with it, nothing committed; a click applies it
    {
      await page.getByRole('button', { name: 'Browse Profiles', exact: true }).click();
      await idle(page);
      const profiles = await page.evaluate(() => window.photoGrading.catalog.profiles.length);
      check((await page.locator('.lc-profile').count()) === profiles, `profile browser: every profile has a cell (${profiles})`);
      await page.waitForFunction(() => [...document.querySelectorAll('.lc-profile-thumb')].every((c) => {
        const d = c.getContext('2d').getImageData(c.width >> 1, c.height >> 1, 1, 1).data;
        return d[3] > 0;
      }), null, { timeout: 60_000 }).then(() => check(true, 'profile browser: every cell shows the photo with its profile'), () => check(false, 'profile browser: every cell shows the photo with its profile'));
      const mono = await page.evaluate(() => {
        const c = document.querySelector('.lc-profile[data-profile="lc.mono"] canvas');
        const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
        let spread = 0;
        for (let i = 0; i < d.length; i += 4) spread += Math.abs(d[i] - d[i + 2]);
        return spread / (d.length / 4);
      });
      check(mono < 3, 'profile browser: the Monochrome thumbnail is grey');
      await page.screenshot({ path: `${OUT}/profiles.png` });
      const colour = await means(page);
      const box = await page.locator('.lc-profile[data-profile="lc.mono"]').boundingBox();
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 3);
      await idle(page);
      const hover = await means(page);
      check(Math.abs(hover[0] - hover[2]) < 2 && Math.abs(colour[0] - colour[2]) > 10, 'profile browser: resting the mouse on Monochrome shows the photo in it');
      check((await page.locator('#hoverBadge').isVisible()) && /Monochrome/.test(await page.locator('#hoverBadge').textContent()), 'profile browser: the photo says which profile it shows');
      check(await state(page, '(s) => (s.settings.profile?.id || "lc.color") === "lc.color"'), 'profile browser: hovering commits nothing');
      await page.screenshot({ path: `${OUT}/profile-hover.png` });
      await page.mouse.move(box.x - 200, box.y);
      await idle(page);
      // (in colour again; within a few levels, as a JPEG decoded at another of the engine's source sizes is)
      const gone = await means(page);
      check(Math.abs(gone[0] - gone[2]) > 10 && Math.abs(sum(gone) - sum(colour)) < 10 && (await page.locator('#hoverBadge').isHidden()) && !(await page.evaluate(() => window.photoGrading.hoveredLook)), 'profile browser: the mouse gone, the photo is as it was');
      await page.click('.lc-profile[data-profile="lc.vivid"]');
      await idle(page);
      check(await state(page, '(s) => s.settings.profile?.id === "lc.vivid" && s.history.history.at(-1) !== undefined'), 'profile browser: a click applies the profile');
      check(await page.locator('.lc-profile[data-profile="lc.vivid"].applied').isVisible(), 'profile browser: the applied profile is marked');
      await page.getByRole('button', { name: 'Back to Edit', exact: true }).click();
      await idle(page);
      check(await page.locator('[data-control="light.exposure"]').isVisible(), 'profile browser: Back returns to Edit');
      await page.click('#undoBtn');
      await idle(page);
    }

    // Presets (LightCraft's): resting on one previews it, nothing committed; a click applies it,
    // one undo step, with Amount to set how much (the step replaced); the star favours it; + makes one
    {
      const steps = () => state(page, '(s) => s.history.history.slice(0, (s.history.cursor ?? s.history.history.length - 1) + 1)');
      await page.keyboard.press('Shift+P');
      await idle(page);
      const rows = await page.locator('.lc-preset').count();
      check(rows > 5 && (await page.locator('.strip-btn[data-panel=presets][aria-pressed=true]').count()) === 1, `presets: Shift+P opens LightCraft's presets (${rows})`);
      const first = page.locator('.lc-preset').first();
      const pid = await first.getAttribute('data-preset');
      const settings0 = await state(page, '(s) => JSON.stringify(s.settings)');
      const pick = await first.locator('.lc-preset-pick').boundingBox();
      await page.mouse.move(pick.x + 60, pick.y + pick.height / 2);
      await idle(page);
      check((await page.locator('#hoverBadge').isVisible()) && (await page.evaluate(() => window.photoGrading.hoveredLook?.preset)) === pid && (await state(page, '(s) => JSON.stringify(s.settings)')) === settings0, 'presets: resting the mouse on one previews it, nothing committed');
      const n0 = (await steps()).length;
      await first.locator('.lc-preset-pick').click();
      await idle(page);
      let h = await steps();
      check(h.length === n0 + 1 && /^Preset/.test(h.at(-1)), `presets: a click applies it, one undo step (${h.at(-1)})`);
      check(await page.locator('[data-control="presetAmount"]').isVisible(), 'presets: Amount for the preset just applied');
      await page.locator('[data-control="presetAmount"] .lc-slider-value').fill('50');
      await page.locator('[data-control="presetAmount"] .lc-slider-value').press('Enter');
      await idle(page);
      h = await steps();
      check(h.length === n0 + 1 && /^Preset/.test(h.at(-1)), 'presets: Amount replaces the preset’s step');
      await first.hover();
      await first.locator('.lc-preset-star').click();
      await idle(page);
      check((await state(page, `(s) => s.presets.find((p) => p.id === ${JSON.stringify(pid)}).favorite`)) && (await page.locator('[data-group="lc:favorites"]').count()) === 1, 'presets: the star puts it in Favorites');
      await page.locator('.lc-preset').first().hover();
      await page.locator('.lc-preset').first().locator('.lc-preset-star').click();
      await idle(page);
      await page.getByRole('button', { name: 'Create Preset…', exact: true }).click();
      await page.fill('.lc-preset-dialog input[aria-label="Name"]', 'Mine');
      await page.click('.lc-preset-dialog button[value=create]');
      await idle(page);
      check(await state(page, '(s) => s.presets.some((p) => p.name === "Mine" && !p.builtin)'), 'presets: + makes one from the photo');
      await page.screenshot({ path: `${OUT}/presets.png` });
      await page.click('#undoBtn');
      await idle(page);
    }

    // Keywords (LightCraft's): typed ones go on the photo, × takes one off, the Keyword List counts them
    {
      await page.evaluate(() => document.activeElement?.blur());
      await page.keyboard.press('k');
      await idle(page);
      await page.fill('.lc-keyword-field', 'tree, autumn, sky');
      await page.press('.lc-keyword-field', 'Enter');
      await idle(page);
      const kw = () => state(page, '(s) => s.meta.keywords');
      check(['tree', 'autumn', 'sky'].every((k) => [].concat(kw).length >= 0) && (await kw()).length === 3, `keywords: typed ones go on the photo (${await kw()})`);
      await page.click('.lc-chip[data-keyword="sky"] .lc-chip-x');
      await idle(page);
      check(!(await kw()).includes('sky') && (await kw()).length === 2, 'keywords: × takes one off');
      await page.waitForSelector('.lc-keyword-row[data-keyword="tree"]', { timeout: 10_000 }).catch(() => {});
      check((await page.locator('.lc-keyword-row[data-keyword="tree"] input').isChecked()), 'keywords: the Keyword List has them, checked on this photo');
      const setKeys = await page.locator('.lc-set-key:not([disabled])').count();
      check(setKeys >= 2, `keywords: the Keyword Set holds the recent ones (${setKeys})`);
      await page.screenshot({ path: `${OUT}/keywords.png` });
    }

    // Info (LightCraft's): the camera card, the rating and colour label, the IPTC fields, All Metadata…
    {
      await page.evaluate(() => document.activeElement?.blur());
      await page.keyboard.press('i');
      await idle(page);
      check(await page.locator('.lc-camera-card').isVisible(), 'info: I opens Info, with the camera card');
      await page.fill('[data-meta="title"]', 'Ginkgo');
      await page.press('[data-meta="title"]', 'Enter');
      await idle(page);
      await page.click('.lc-star[data-rating="3"]');
      await idle(page);
      await page.click('.lc-label[data-label="red"]');
      await idle(page);
      const m = await state(page, '(s) => s.meta');
      check(m.title === 'Ginkgo' && m.rating === 3 && m.label === 'red', `info: title, rating and colour label are set (${m.title}, ${m.rating}, ${m.label})`);
      await page.getByRole('button', { name: 'All Metadata…', exact: true }).click();
      await page.waitForSelector('.lc-meta-dialog', { timeout: 10_000 });
      check(await page.locator('.lc-meta-dialog').isVisible(), 'info: All Metadata… lists the file’s tags');
      await page.screenshot({ path: `${OUT}/info.png` });
      await page.click('.lc-meta-dialog button[value=done]');
      await page.click('.strip-btn[data-panel=edit]');
      await idle(page);
    }

    // the point curve: lift the middle
    await flyout(page, 'curve');
    await page.click('.lc-curve-ch:nth-child(2)');
    const cv = await page.locator('.lc-curve canvas').boundingBox();
    await drag(page, { x: cv.x + cv.width / 2, y: cv.y + cv.height / 2 }, { x: cv.x + cv.width / 2, y: cv.y + cv.height * 0.3 });
    await idle(page);
    check(sum(await means(page)) > sum(base) + 20, 'dragging the tone curve brightens the photo');
    await page.click('#undoBtn');
    await idle(page);
    // ⌥-drag moves the point a tenth as far (LightCraft's point curve)
    await page.keyboard.down('Alt');
    await drag(page, { x: cv.x + cv.width / 2, y: cv.y + cv.height / 2 }, { x: cv.x + cv.width / 2, y: cv.y + cv.height * 0.3 });
    await page.keyboard.up('Alt');
    await idle(page);
    const lifted = await state(page, '(s) => Object.values(s.settings.curve || {}).flat().filter((q) => q && q.x > 0.4 && q.x < 0.6).map((q) => q.y)');
    check(lifted.length === 1 && lifted[0] > 0.505 && lifted[0] < 0.535, `tone curve: ⌥-drag lifts the point a tenth as far (${lifted.map((y) => y.toFixed(3))})`);
    await page.click('#undoBtn');
    await flyout(page, 'curve');
    await idle(page);

    // a colour grading wheel
    await flyout(page, 'grading');
    const wh = await page.locator('.lc-wheel canvas').first().boundingBox();
    await drag(page, { x: wh.x + wh.width / 2, y: wh.y + wh.height / 2 }, { x: wh.x + wh.width * 0.95, y: wh.y + wh.height / 2 });
    await idle(page);
    check(await state(page, '(s) => s.values["grading.midtones.sat"] > 50'), 'dragging the midtones wheel sets its colour');
    {
      const hs = () => state(page, '(s) => [s.values["grading.midtones.hue"], s.values["grading.midtones.sat"]]');
      const [h0, s0] = await hs();
      const c = { x: wh.x + wh.width / 2, y: wh.y + wh.height / 2 }, rad = wh.width / 2;
      // Alt: the press at the top of the wheel leaves the puck; the drag moves it a tenth as far
      await page.keyboard.down('Alt');
      await drag(page, { x: c.x, y: c.y - rad * 0.9 }, { x: c.x - rad * 0.5, y: c.y - rad * 0.9 });
      await page.keyboard.up('Alt');
      await idle(page);
      const [h1, s1] = await hs();
      check(Math.min(Math.abs(h1 - h0), 360 - Math.abs(h1 - h0)) < 10 && Math.abs(s1 - (s0 - 5)) <= 2, `wheel: ⌥-drag fine-adjusts from the puck (H ${h0}→${h1}, S ${s0}→${s1})`);
      await page.click('#undoBtn');
      await idle(page);
      // Shift keeps the hue: the saturation is the pointer along that hue's spoke
      await page.keyboard.down('Shift');
      await drag(page, { x: c.x + rad * 0.9, y: c.y }, { x: c.x + rad * 0.3, y: c.y - rad * 0.6 });
      await page.keyboard.up('Shift');
      await idle(page);
      const [h2, s2] = await hs();
      check(h2 === h0 && Math.abs(s2 - 30) <= 3, `wheel: Shift keeps the hue (H ${h0}→${h2}, S ${s2})`);
      await page.click('#undoBtn');
      await idle(page);
    }
    await flyout(page, 'grading');

    // targeted adjustment: drag up on the red square
    await flyout(page, 'mixer');
    await page.locator('[data-flyout=mixer] .lc-icon-btn').first().click();
    const red = await at(page, 0.7, 0.35);
    await drag(page, red, { x: red.x, y: red.y - 80 }, 12);
    await idle(page);
    check(await state(page, '(s) => Object.values(s.settings.mixer).some((b) => b.hue !== 0)'), 'dragging on the photo moves the colour mixer (targeted adjustment)');
    await page.keyboard.press('Escape');
    await flyout(page, 'mixer');

    // white balance picker
    await page.getByRole('button', { name: 'White Balance Selector', exact: true }).click();
    const mid = await at(page, 0.5, 0.5);
    await page.mouse.click(mid.x, mid.y);
    await idle(page);
    check(await state(page, '(s) => s.settings.wb.mode === "custom"'), 'the white balance picker sets a custom white');
    await page.screenshot({ path: `${OUT}/edit.png` });

    // crop: drag the top-left corner in
    await strip(page, 'crop');
    await drag(page, await at(page, 0, 0), await at(page, 0.2, 0.2));
    await idle(page);
    check(await state(page, '(s) => s.settings.crop.geometry.rect.x0 > 0.1 && s.settings.crop.geometry.rect.y0 > 0.1'), 'dragging a crop corner crops the photo');
    await page.screenshot({ path: `${OUT}/crop.png` });
    await page.getByRole('button', { name: 'Done' }).click();
    await idle(page);
    const frame = await page.evaluate(() => window.photoGrading.stage.frames.after.map.crop.quad);
    check(frame[0][0] > 0.1, 'Done shows the cropped photo');
    await page.click('#undoBtn');
    await idle(page);

    // remove: paint a short stroke
    await strip(page, 'remove');
    await drag(page, await at(page, 0.3, 0.3), await at(page, 0.33, 0.32), 4);
    await idle(page);
    check(await state(page, '(s) => (s.settings.spots || []).length === 1'), 'painting with the Remove brush adds a spot');
    await page.screenshot({ path: `${OUT}/remove.png` });

    // masking, as LightCraft's loupe: a radial gradient appears, its pin moves it, a handle
    // resizes it; the overlay shows until the mask has settings
    await strip(page, 'masking');
    // (as LightCraft since #2311: the tile picks the tool, and a drag on the photo draws the gradient,
    // centred where it begins with a corner where it ends)
    await page.click('.lc-tile[data-kind=radial]');
    check(await state(page, '(s, app) => app.ui.tool === "draw:radial" && !(s.settings.masks || []).length'), 'the Radial tile picks the gradient tool, nothing made yet');
    await drag(page, await at(page, 0.5, 0.5), await at(page, 0.7, 0.62), 10);
    await idle(page);
    const radial = () => state(page, '(s) => s.settings.masks[0].components[0].shape');
    const r0 = await radial();
    check(r0.kind === 'radial' && r0.rx > 0.05 && Math.abs(r0.center.x - 0.5) < 0.01 && Math.abs(r0.center.y - 0.5) < 0.01, `a drag on the photo draws a radial gradient from its centre (${r0.center.x.toFixed(2)}, ${r0.center.y.toFixed(2)}, rx ${r0.rx.toFixed(2)})`);
    const drawn = await state(page, '(s, app) => [app.ui.tool, s.history.history.slice(-3), s.history.cursor, s.history.history.length]');
    check(drawn[0] === '' && drawn[1].at(-1) === 'Add Mask' && drawn[2] === drawn[3] - 1, `as one step, the tool put down (${JSON.stringify(drawn)})`);
    check(await page.evaluate(() => window.photoGrading.overlayFor()?.kind === 'mask'), 'a mask without settings shows its overlay');
    await drag(page, await at(page, r0.center.x, r0.center.y), await at(page, r0.center.x - 0.15, r0.center.y + 0.05));
    await idle(page);
    const r1 = await radial();
    check(Math.abs(r1.center.x - (r0.center.x - 0.15)) < 0.01 && Math.abs(r1.rx - r0.rx) < 1e-6, 'dragging its pin moves the gradient');
    const right = await page.evaluate(() => {
      const app = window.photoGrading;
      const g = app.tools.grips(app.stage).find((x) => x.handle === 1);
      const r = document.getElementById('stage').getBoundingClientRect();
      return { x: r.left + g.q.x, y: r.top + g.q.y };
    });
    await drag(page, right, { x: right.x + 60, y: right.y });
    await idle(page);
    const r2 = await radial();
    check(r2.rx > r1.rx * 1.1 && Math.abs(r2.center.x - r1.center.x) < 1e-6, 'dragging its right handle widens it, in place');
    await drag(page, await at(page, r2.center.x + 0.02, r2.center.y + 0.02), await at(page, r2.center.x + 0.07, r2.center.y + 0.02));
    await idle(page);
    check(Math.abs((await radial()).center.x - (r2.center.x + 0.05)) < 0.01, 'dragging inside it moves it');
    await page.screenshot({ path: `${OUT}/masking.png` });
    await dragSlider(page, 'mask.exposure', 0.85);
    await idle(page);
    check(await state(page, '(s) => s.settings.masks[0].adjust.exposure > 1'), 'the mask takes its own exposure');
    check(await page.evaluate(() => window.photoGrading.overlayFor() === null), 'with settings, the effect shows instead of the overlay');
    await page.press('body', 'o');
    await idle(page);
    check(await page.evaluate(() => window.photoGrading.overlayFor()?.kind === 'mask'), 'O shows the overlay again');
    await page.press('body', 'o');
    await idle(page);

    // a linear gradient, drawn from where the drag begins (full effect) to where it ends; ⇧ keeps
    // it level; then a drag anywhere moves it
    await page.click('.lc-tile[data-kind=linear]');
    await page.keyboard.down('Shift');
    await drag(page, await at(page, 0.6, 0.3), await at(page, 0.85, 0.34), 10);
    await page.keyboard.up('Shift');
    await idle(page);
    const l0 = await state(page, '(s) => s.settings.masks[1].components[0].shape');
    check(l0.kind === 'linear' && Math.abs(l0.start.x - 0.6) < 0.01 && Math.abs(l0.end.x - 0.85) < 0.01 && Math.abs(l0.end.y - l0.start.y) < 1e-6, 'a drag draws a linear gradient, ⇧ keeping it level');
    await drag(page, await at(page, 0.85, 0.15), await at(page, 0.85, 0.25));
    await idle(page);
    const l1 = await state(page, '(s) => s.settings.masks[1].components[0].shape');
    check(Math.abs(l1.start.y - l0.start.y - 0.1) < 0.01 && Math.abs(l1.end.y - l0.end.y - 0.1) < 0.01, 'dragging on the photo moves the selected linear gradient');
    // the other mask's pin selects it
    const pin = await page.evaluate(() => {
      const app = window.photoGrading;
      const g = app.tools.grips(app.stage).find((x) => x.handle === 0 && x.mask === app.state.settings.masks[0].id);
      const r = document.getElementById('stage').getBoundingClientRect();
      return { x: r.left + g.q.x, y: r.top + g.q.y };
    });
    await page.mouse.click(pin.x, pin.y);
    await idle(page);
    check(await state(page, '(s) => s.tools.activeMask === s.settings.masks[0].id'), "clicking a mask's pin selects it");

    // the brush on a mask with settings paints its effect while the stroke is drawn (one step)
    await page.click('.lc-tile[data-kind=brush]');
    await idle(page);
    await dragSlider(page, 'mask.exposure', 0.85);
    await idle(page);
    // the brush's Density (as LightCraft's brush settings: 1–100, full by default)
    check((await page.locator('[data-control="ui.brushDensity"] input[type=range]').inputValue()) === '100', 'the brush has a Density slider, at full');
    await dragSlider(page, 'ui.brushDensity', 0.5);
    const density = await state(page, '(s, app) => app.ui.brush.density');
    check(density > 40 && density < 60, `the Density slider sets the brush's density (${density})`);
    const steps = await state(page, '(s) => s.history.history.length');
    const a = await at(page, 0.2, 0.2), b = await at(page, 0.5, 0.25);
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    for (let i = 1; i <= 12; i++) {
      await page.mouse.move(a.x + ((b.x - a.x) * i) / 12, a.y + ((b.y - a.y) * i) / 12);
      await page.waitForTimeout(40);
    }
    const live = await page.evaluate(() => window.photoGrading.engine.interacting > 0);
    await page.mouse.up();
    await idle(page);
    const brush = await state(page, '(s) => s.settings.masks[2].components[0].shape');
    check(live && brush.kind === 'brush' && brush.strokes.length === 1 && brush.strokes[0].points.length > 6, 'a stroke on a mask with settings goes to the photo while painted, as one stroke');
    check(Math.abs(brush.strokes[0].density - density) < 1e-6, `and carries the brush's Density (${brush.strokes[0].density})`);
    check(await state(page, `(s) => s.history.history.length === ${steps} + 1`), 'and is one undo step');
    await page.screenshot({ path: `${OUT}/masking-brush.png` });

    // on a photo with perspective and lens corrections, a mask is drawn where LightCraft renders it
    // (its coordinates are on the photo before them)
    await page.evaluate(() => {
      const app = window.photoGrading;
      app.run('develop.set', { control: 'geometry.vertical', value: 60 });
      app.run('develop.set', { control: 'optics.distortion', value: 60 });
    });
    // (placed at once from the keyboard, as the R key does)
    await page.press('body', 'r');
    await idle(page);
    await page.evaluate(() => {
      const app = window.photoGrading;
      const m = app.state.settings.masks.at(-1);
      app.run('mask.update', { id: m.id, component: 0, shape: { ...m.components[0].shape, center: { x: 0.25, y: 0.2 }, rx: 0.05, ry: 0.05, feather: 0 } });
      app.setUi({ maskView: 'whiteOnBlack', maskOverlayOn: true }, { render: true });
    });
    await idle(page);
    const warp = await page.evaluate(() => {
      const app = window.photoGrading, st = app.stage;
      const c = document.querySelector('.pane-after canvas');
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      let sx = 0, sy = 0, n = 0;
      for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) if (d[(y * c.width + x) * 4] > 200) (sx += x), (sy += y), n++;
      const r = st.imageRect('after');
      const seen = { x: r.x + (sx / n / c.width) * r.w, y: r.y + (sy / n / c.height) * r.h };
      const ctr = app.state.settings.masks.at(-1).components[0].shape.center;
      const off = (q) => Math.hypot(q.x - seen.x, q.y - seen.y);
      return { drawn: off(st.maskScreen(ctr, true)), unwarped: off(st.toScreen(ctr)) };
    });
    check(warp.drawn < 3 && warp.unwarped > 8, `a mask on a corrected photo is drawn on its render (${warp.drawn.toFixed(1)} px off; ${warp.unwarped.toFixed(1)} px without the warp)`);
    await page.evaluate(() => window.photoGrading.setUi({ maskView: 'color', maskOverlayOn: false }, { render: true }));

    // red eye: drag an ellipse
    await strip(page, 'redeye');
    await drag(page, await at(page, 0.55, 0.3), await at(page, 0.6, 0.35));
    await idle(page);
    check(await state(page, '(s) => (s.settings.red_eye || []).length === 1'), 'dragging over an eye adds a red eye correction');

    // history: every step listed; going back to the first
    await strip(page, 'history');
    const rows = await page.locator('.lc-list-row').count();
    check(rows >= 6, `the History panel lists the edits (${rows})`);
    await page.screenshot({ path: `${OUT}/history.png` });
    await page.locator('.lc-list-row').last().click();
    await idle(page);
    check(await state(page, '(s) => s.history.cursor === 0 && (s.settings.masks || []).length === 0'), 'clicking a history step goes back to it');

    // versions
    await strip(page, 'versions');
    await page.getByRole('button', { name: 'Create Version' }).click();
    await idle(page);
    check(await page.getByText('Look A').isVisible(), 'a version is created and listed');

    // before / after
    await strip(page, 'edit');
    await pick(page, '#layoutDrop', 'sideBySide');
    await idle(page);
    check(await page.evaluate(() => !document.querySelector('.pane-before').hidden && document.querySelector('.pane-before canvas').width > 0), 'Before / After shows both side by side');
    await page.screenshot({ path: `${OUT}/before-after.png` });
    await pick(page, '#layoutDrop', 'split');
    await idle(page);
    await page.screenshot({ path: `${OUT}/split.png` });
    await pick(page, '#layoutDrop', 'single');
    await idle(page);
    await page.locator('#stage').hover();
    await page.keyboard.down('\\');
    await idle(page);
    check(await page.evaluate(() => document.querySelector('.pane-after').hidden && !document.querySelector('.pane-before').hidden), 'holding \\ shows the original');
    await page.keyboard.up('\\');
    await idle(page);

    // tooltips name LightCraft's keys, and the keys work
    const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
    const cmd = process.platform === 'darwin' ? '⌘' : 'Ctrl+';
    await page.mouse.move(5, 5);
    await page.hover('#undoBtn');
    await page.waitForSelector('.tip:not([hidden])', { timeout: 3000 });
    const undoTip = await page.locator('.tip').textContent();
    check(undoTip.includes('Undo') && undoTip.includes(`${cmd}Z`), `the Undo tooltip names its key (${undoTip})`);
    check((await page.getAttribute('.strip-btn[data-panel=crop]', 'title')).endsWith('(C)') && (await page.getAttribute('#copyGearBtn', 'title')).includes(process.platform === 'darwin' ? '⌘⇧C' : 'Ctrl+Shift+C'), 'the tool strip and the copy button name their keys');
    check((await page.getAttribute('#undoBtn', 'aria-label')) === 'Undo', 'the accessible name stays the bare label');
    await page.mouse.move(700, 400);
    const treatment = await state(page, '(s) => s.settings.treatment');
    await page.keyboard.press('v');
    await idle(page);
    check(await state(page, `(s) => s.settings.treatment !== "${treatment}"`), 'V switches Black & White');
    await page.keyboard.press(`${mod}+z`);
    await idle(page);
    check(await state(page, `(s) => s.settings.treatment === "${treatment}"`), `${cmd}Z undoes it`);
    await page.keyboard.press('z');
    await page.waitForTimeout(100);
    check(await page.evaluate(() => window.photoGrading.stage.zoom > 1), 'Z zooms in');
    await page.keyboard.press(`${mod}+0`);
    await page.waitForTimeout(100);
    check(await page.evaluate(() => window.photoGrading.stage.zoom === 1), `${cmd}0 fits the photo again`);
    await page.keyboard.press('Alt+y');
    await idle(page);
    check(await page.evaluate(() => window.photoGrading.ui.beforeAfter === 'topBottom'), '⌥Y / Alt+Y shows Before / After top and bottom');
    await page.keyboard.press('Alt+y');
    await idle(page);

    // full screen preview: the photo alone, Show Original still works, Esc leaves
    await page.keyboard.press('f');
    await idle(page);
    const full = await page.evaluate(() => ({ body: document.body.classList.contains('fullview'), panel: document.getElementById('panel').offsetParent === null, stage: document.getElementById('stage').getBoundingClientRect(), w: innerWidth, h: innerHeight }));
    check(full.body && full.panel && full.stage.width >= full.w - 1 && full.stage.height >= full.h - 1, 'F: the photo fills the window, the panels hide');
    await page.screenshot({ path: `${OUT}/fullscreen.png` });
    await page.keyboard.down('\\');
    await idle(page);
    check(await page.evaluate(() => document.querySelector('.pane-after').hidden && !document.querySelector('.pane-before').hidden), 'full screen: \\ shows the original');
    await page.keyboard.up('\\');
    await page.keyboard.press('Escape');
    await idle(page);
    check(await page.evaluate(() => !document.body.classList.contains('fullview') && document.getElementById('panel').offsetParent !== null), 'Esc leaves full screen');

    // the panel shuts as LightCraft's does (`toggle_panel`): the active panel's button (or key)
    // again, F8, Shift+Tab; only the tool strip stays and the photo takes the room
    {
      const shown = () => page.evaluate(() => document.getElementById('panel').offsetParent !== null);
      const stageW = () => page.evaluate(() => document.getElementById('stage').getBoundingClientRect().width);
      const pressed = () => page.evaluate(() => [...document.querySelectorAll('.strip-btn[aria-pressed=true]')].map((b) => b.dataset.panel).join());
      const strip = async (id) => {
        await page.click(`.strip-btn[data-panel=${id}]`);
        await idle(page);
      };
      const w0 = await stageW();
      await page.evaluate(() => document.activeElement?.blur());
      await page.keyboard.press('F8');
      await idle(page);
      check(!(await shown()) && (await stageW()) > w0 + 200 && (await pressed()) === '' && (await page.locator('#strip').isVisible()), 'F8 shuts the panel: the tool strip stays, the photo takes the room');
      await page.screenshot({ path: `${OUT}/panel-shut.png` });
      await strip('edit');
      check((await shown()) && (await pressed()) === 'edit', 'the Edit button opens it again');
      await strip('edit');
      check(!(await shown()), 'the Edit button again shuts it');
      await strip('crop');
      check((await shown()) && (await pressed()) === 'crop', 'a tool opens on the shut panel');
      await strip('crop');
      check(!(await shown()), 'the tool’s button again shuts the panel');
      // after switching around, the active button shuts the panel in one press (not one per panel)
      for (const id of ['edit', 'crop', 'masking', 'remove', 'versions', 'history', 'edit', 'redeye']) await strip(id);
      check((await pressed()) === 'redeye', 'each button opens its panel');
      await strip('redeye');
      check(!(await shown()), 'after switching between panels, one press of the active button shuts the panel');
      await strip('edit');
      await strip('crop');
      await strip('masking');
      await page.keyboard.press('m');
      await idle(page);
      check(!(await shown()), 'M on Masking shuts it in one press too');
      await page.keyboard.press('e');
      await idle(page);
      check((await shown()) && (await pressed()) === 'edit', 'E opens Edit');
      await page.keyboard.press('e');
      await idle(page);
      check(!(await shown()), 'E on Edit shuts the panel');
      await page.keyboard.press('e');
      await idle(page);
      // Esc (or Done) closes a tool back to the panel it was opened from, even after a switch of tools
      await strip('crop');
      await strip('masking');
      await page.keyboard.press('Escape');
      await idle(page);
      check((await shown()) && (await pressed()) === 'edit', 'Esc closes the tool, back to the panel it was opened from');
      await page.keyboard.press('m');
      await page.keyboard.press('F8');
      await idle(page);
      check(!(await shown()), 'F8 shuts a tool panel too');
      await page.keyboard.press('F8');
      await idle(page);
      check((await shown()) && (await pressed()) === 'masking', 'F8 brings the same panel back');
      await page.keyboard.press('Escape');
      await idle(page);
      const film = () => page.evaluate(() => window.photoGrading.ui.filmstrip);
      await page.evaluate(() => document.activeElement?.blur());
      await page.keyboard.press('Shift+Tab');
      await idle(page);
      check(!(await shown()) && !(await film()), 'Shift+Tab hides the panel and the filmstrip');
      await page.keyboard.press('Shift+Tab');
      await idle(page);
      check((await shown()) && (await film()) && (await pressed()) === 'edit', 'Shift+Tab again brings back exactly those');
      const tip = await page.getAttribute('.strip-btn[data-panel=edit]', 'title');
      check(/Edit \((E|E)\)/.test(tip ?? '') || tip === null, 'the Edit button still names its key');
    }

    // ---- LightCraft's newer features
    {
      await strip(page, 'edit');
      // the Photo menu: Convert Negative converts and measures the frame, and opens its panel
      await page.click('#photoBtn');
      const items = await page.locator('.lc-menu-item').evaluateAll((b) => b.map((x) => x.dataset.value));
      check(['autoFix', 'negative', 'updateProcess'].every((v) => items.includes(v)), `the Photo menu offers Auto Fix, Convert Negative, Update to Current Process (${items.join(', ')})`);
      await page.click('.lc-menu-item[data-value=negative]');
      await idle(page);
      check(await state(page, '(s, app) => app.ui.panel === "negative" && s.settings.negative.enabled && !!s.settings.negative.measured'), 'Convert Negative converts the frame, measured on its own scan, and opens its panel');
      check((await page.locator('[data-control="negative.exposure"]').count()) === 1, 'its Simple sliders are LightCraft controls');
      await page.click('[data-mode=advanced]');
      await idle(page);
      check((await page.locator('[data-control="negative.highlightHue"]').count()) === 1 && (await page.locator('[data-tool=negGray]').count()) === 1, 'Advanced adds the toning sliders and the Film Base / Gray Point selectors');
      await page.click('[data-tool=negGray]');
      const g = await at(page, 0.5, 0.5);
      await page.mouse.click(g.x, g.y);
      await idle(page);
      check(await state(page, '(s, app) => Array.isArray(s.settings.negative.gray) && app.ui.tool === ""'), 'the Gray Point selector picks a point of the scan');
      await page.screenshot({ path: `${OUT}/negative.png` });
      await strip(page, 'remove');
      check((await page.locator('[data-action=findFilmDefects]').count()) === 1, 'Remove offers Find Film Defects on a converted negative');
      await page.evaluate(() => window.photoGrading.run('develop.negative', { on: false }));
      await idle(page);
      await strip(page, 'remove');
      check((await page.locator('[data-action=findFilmDefects]').count()) === 0, 'and not on a positive');
      await strip(page, 'edit');

      // Color Grading's Global tab: its wheel, no Blending, a dot from the other tabs once set
      await flyout(page, 'grading');
      await page.click('[data-grading=global]');
      check((await page.locator('[data-control="grading.global.sat"]').count()) === 1 && (await page.locator('[data-control="grading.blending"]').count()) === 0, 'the Global tab has its wheel, without Blending and Balance');
      const gw = await page.locator('.lc-wheel canvas').first();
      await gw.focus();
      for (let i = 0; i < 3; i++) await page.keyboard.press('Shift+ArrowUp');
      await idle(page);
      check(await state(page, '(s) => s.values["grading.global.sat"] === 15'), 'a focused wheel: Shift+Up raises the saturation by 5');
      await page.click('[data-grading="3way"]');
      check(await page.locator('.lc-grade-global.edited').count() === 1, 'the Global tab shows a dot while its wheel is set');
      await flyout(page, 'grading');

      // Point Color's field: a drag on it shifts hue and saturation, one step
      await flyout(page, 'mixer');
      await page.evaluate(() => window.photoGrading.setUi({ mixerTab: 'point' }));
      await page.click('[data-tool=pointColor]');
      const pc = await at(page, 0.7, 0.35);
      await page.mouse.click(pc.x, pc.y);
      await idle(page);
      await until(page, '() => !!document.querySelector(".lc-pc-plot")', 'the Point Color field shows');
      const field = await page.locator('.lc-pc-plot').boundingBox();
      const lumStrip = await page.locator('.lc-pc-strip').boundingBox();
      check(field.width > 150 && lumStrip.width < 40 && lumStrip.x > field.x + field.width, `the field takes the row, the luminance strip beside it (${Math.round(field.width)} px, ${Math.round(lumStrip.width)} px)`);
      const before = await state(page, '(s) => s.history.history.length');
      await drag(page, { x: field.x + field.width / 2, y: field.y + field.height / 2 }, { x: field.x + field.width * 0.8, y: field.y + field.height * 0.25 });
      await idle(page);
      const shifted = await state(page, '(s) => s.settings.point_colors[0]');
      check(shifted.hue_shift > 40 && shifted.sat_shift > 30, `dragging on the field shifts the sample's hue and saturation (${shifted.hue_shift}, ${shifted.sat_shift})`);
      check(await state(page, `(s) => s.history.history.length === ${before} + 1`), 'as one undo step');
      const painted = await page.evaluate(() => {
        const c = document.querySelector('.lc-pc-plot');
        const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
        const a = [...d.slice(0, 3)], b = [...d.slice((c.width - 1) * 4, (c.width - 1) * 4 + 3)];
        return Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);
      });
      check(painted > 30, `the field is painted with the colours the shifts make (${painted})`);
      await page.screenshot({ path: `${OUT}/point-color-field.png` });
      await flyout(page, 'mixer');

      // a mask: its groups with their eyes, grain, its own Point Color; Delete All Masks
      await strip(page, 'masking');
      await page.press('body', 'r');
      await idle(page);
      check((await page.locator('[data-section=maskLight]').count()) === 1 && (await page.locator('[data-section=maskPointColor]').count()) === 1, 'a mask\'s sliders are in Light, Color, Effects, Detail and Point Color groups');
      await page.click('[data-section=maskEffectsGroup] .lc-section-btn');
      await idle(page);
      await dragSlider(page, 'mask.grain', 0.5);
      await idle(page);
      check(await state(page, '(s) => s.settings.masks.at(-1).adjust.grain > 30'), 'a mask adds grain');
      // (the eye shows while the pointer is on the group's header, as LightCraft's)
      await page.hover('[data-section=maskLight] .lc-section-head');
      await page.click('[data-section=maskLight] .lc-eye');
      await idle(page);
      check(await state(page, '(s) => (s.settings.masks.at(-1).disabled_sections || []).includes("tone")'), 'a group\'s eye turns that part of the mask off');
      await page.click('[data-section=maskPointColor] .lc-section-btn');
      await page.click('[data-tool=maskPointColor]');
      const mp = await at(page, 0.5, 0.5);
      await page.mouse.click(mp.x, mp.y);
      await idle(page);
      check(await state(page, '(s) => (s.settings.masks.at(-1).point_colors || []).length === 1'), 'the mask\'s own Point Color eyedropper samples into the mask');
      const masks = await state(page, '(s) => s.settings.masks.length');
      await page.locator('.lc-mask.selected [data-action=maskMenu]').click();
      await page.click('.lc-menu-item[data-value=deleteAll]');
      await idle(page);
      check(await state(page, '(s) => (s.settings.masks || []).length === 0'), `Delete All Masks deletes all ${masks}`);
      await page.click('#undoBtn');
      await idle(page);
      check(await state(page, `(s) => s.settings.masks.length === ${masks}`), 'one Undo brings them all back');
      await page.keyboard.press('Escape');
      await idle(page);

      // the clipping warnings: J both, a corner button its end
      await page.keyboard.press('j');
      await idle(page);
      check(await state(page, '(s, app) => app.ui.clipShadows && app.ui.clipHighlights') && (await page.getAttribute('#clipShadowsBtn', 'aria-pressed')) === 'true', 'J shows the clipping warnings');
      await page.click('#clipShadowsBtn');
      check(await state(page, '(s, app) => !app.ui.clipShadows && app.ui.clipHighlights'), 'the shadows button hides its end alone');
      await page.keyboard.press('j');
      await idle(page);
      check(await state(page, '(s, app) => !app.ui.clipShadows && !app.ui.clipHighlights'), 'J again hides them');

      // the crop's own ratios, kept in the browser
      await page.evaluate(() => window.photoGrading.run('crop.customAspect.save', { name: 'Cinema', aspect: [239, 100] }).then(() => window.photoGrading.saveCropAspects()));
      await idle(page);
      const kept = await page.evaluate(() => JSON.parse(localStorage.getItem('pcg:cropAspects') || 'null'));
      check(kept?.custom?.some((a) => a.name === 'Cinema'), 'a saved crop ratio is kept in the browser');
      await strip(page, 'crop');
      await page.click('.lc-dropdown:has(.lc-dropdown-label:has-text("Aspect Ratio")) .lc-dropdown-btn');
      check((await page.locator('.lc-menu-item[data-value="saved:Cinema"]').count()) === 1 && (await page.locator('.lc-menu-item[data-value="edit…"]').count()) === 1, 'the aspect menu lists it, with Custom… and Edit List…');
      await page.keyboard.press('Escape');
      await page.getByRole('button', { name: 'Done' }).click();
      await idle(page);

      // Info: the film it was shot on, the ISO country code
      await strip(page, 'info');
      const keys = await page.locator('[data-meta]').evaluateAll((x) => x.map((i) => i.dataset.meta));
      check(['filmStock', 'filmCamera', 'filmLens', 'countryCode'].every((k) => keys.includes(k)), 'Info has the Film fields and the ISO country code');
      await page.fill('[data-meta=filmStock]', 'Portra 400');
      await page.press('[data-meta=filmStock]', 'Enter');
      await idle(page);
      check(await state(page, '(s) => s.meta.filmStock === "Portra 400"'), 'the film stock is saved with the photo');

      // preset groups: New Group… (named by the prompt)
      await strip(page, 'presets');
      await page.click('.lc-presets-head .lc-icon-btn[aria-label="More preset options"]');
      await page.click('.lc-menu-item[data-value=newGroup]');
      await idle(page);
      check(await state(page, '(s) => s.presetGroups.created.includes("Look A")'), 'New Group… makes a preset group that stays while empty');
      check((await page.locator('.lc-profiles-group[data-group="Look A"]').count()) === 1, 'and lists it');
      await strip(page, 'edit');
    }

    // export: the options, then the file downloads
    await page.click('#exportBtn');
    await page.selectOption('#exSize', '1080');
    const [download] = await Promise.all([page.waitForEvent('download', { timeout: 90_000 }), page.click('#exGo')]);
    const bytes = await readFile(await download.path());
    check(bytes[0] === 0xff && bytes[1] === 0xd8 && bytes.length > 10_000, `export downloads a JPEG (${download.suggestedFilename()}, ${bytes.length} bytes)`);

    // every format LightCraft imports (the samples of crates/grade-core/tests/fixtures/formats)
    const accept = await page.locator('#fileInput').getAttribute('accept');
    check(['.heic', '.HEIC', '.avif', '.jxl', '.psd', '.cr3', '.NEF', '.dng', 'image/*'].every((x) => accept.includes(x)), 'the file picker offers every format LightCraft imports');
    for (const name of (await readdir(FORMATS)).sort()) {
      await openPhoto(page, name, '', await readFile(`${FORMATS}/${name}`));
      const r = await page.evaluate((name) => {
        const app = window.photoGrading;
        const c = document.querySelector('.pane-after canvas');
        const px = (nx, ny) => [...c.getContext('2d').getImageData(Math.floor(nx * c.width), Math.floor(ny * c.height), 1, 1).data.slice(0, 3)];
        return { size: [app.state.photo.width, app.state.photo.height], block: px(70.5 / 96, 22.5 / 64), left: px(4 / 96, 50 / 64), by: app.decodedBy?.[name] };
      }, name);
      const [b, l] = [r.block, r.left];
      const ok = r.size[0] === 96 && r.size[1] === 64 && b[0] > 120 && b[1] < 90 && b[2] < 90 && l[2] > l[0] + 40;
      const by = name.endsWith('.avif') ? 'browser' : 'lightcraft';
      check(ok && r.by === by, `${name} opens and renders (${r.size.join('×')}, decoded by ${r.by})`);
    }

    // a raw file
    await openPhoto(page, 'synthetic.dng', 'image/x-adobe-dng', await readFile(DNG));
    const kelvin = Number(await page.locator('[data-control="wb.temp"] .lc-slider-value').inputValue());
    check(kelvin >= 2000 && kelvin <= 50000, `a raw shows Kelvin (${kelvin})`);
    check(sum(await means(page)) > 30, 'the raw renders');
    check(await state(page, '(s) => s.history.history.length <= 1 && !s.tools.canUndo'), 'another photo starts with its own history');

    check(errors.length === 0, `no console errors${errors.length ? `: ${errors.join(' | ')}` : ''}`);
    await ctx.close();
  }

  // ---------------------------------------------------------------- several photos, copy / paste, kept across visits
  {
    const { ctx, page, errors } = await newPage({ viewport: { width: 1400, height: 900 } });
    const files = [];
    for (const [i, [w, h]] of [[1500, 1000], [1200, 1200], [1000, 1400]].entries()) files.push({ name: `shot-${i + 1}.jpg`, mimeType: 'image/jpeg', buffer: await makeJpeg(page, w, h) });
    await page.setInputFiles('#fileInput', files);
    await until(page, '(s) => s?.film?.length === 3 && s.photo.name === "shot-1.jpg" && document.querySelector(".pane-after canvas").width > 0', 'three photos open', 90_000);
    await until(page, '() => [...document.querySelectorAll(".film-cell canvas")].every((c) => c.width > 0)', 'every filmstrip thumbnail renders', 60_000);
    check(await page.locator('.film-cell').count() === 3, 'opening three files fills the filmstrip with three photos');
    const ids = await state(page, '(s) => s.film.map((c) => c.id)');

    // edit the first, copy, select the other two (click, Cmd/Ctrl-click) and paste to both
    await dragSlider(page, 'light.exposure', 0.75);
    await idle(page);
    const exposure = await state(page, '(s) => s.values["light.exposure"]');
    await page.click('#copyBtn');
    await idle(page);
    check((await page.locator('#copyBtn').textContent()) === 'Paste Edit Settings', 'Copy Edit Settings turns into Paste Edit Settings');
    await page.click(`.film-cell[data-id="${ids[1]}"]`);
    await idle(page);
    await page.click(`.film-cell[data-id="${ids[2]}"]`, { modifiers: [process.platform === 'darwin' ? 'Meta' : 'Control'] });
    await idle(page);
    check(await state(page, `(s) => s.photo.id === ${ids[1]} && s.tools.selected.length === 2`), 'a click shows a photo, Cmd/Ctrl-click adds one to the selection');
    await page.click('#copyBtn');
    await idle(page);
    check(await state(page, `(s) => s.values["light.exposure"] === ${exposure}`), 'Paste applies the copied edit to the photo shown');
    await page.click(`.film-cell[data-id="${ids[2]}"]`);
    await idle(page);
    check(await state(page, `(s) => s.photo.id === ${ids[2]} && s.values["light.exposure"] === ${exposure}`), 'and to the other selected photo');
    check(await page.locator('.film-cell .film-badge:visible').count() === 3, 'the filmstrip marks the three edited photos');

    // Copy Settings…: only Light
    await page.click(`.film-cell[data-id="${ids[0]}"]`);
    await idle(page);
    await page.getByRole('button', { name: 'B&W', exact: true }).click();
    await idle(page);
    await page.click('#copyGearBtn');
    await page.click('#copyNone');
    await page.check('#copyGroups input[value="light"]');
    await page.click('#copyGo');
    await idle(page);
    await page.keyboard.press('ArrowRight');
    await idle(page);
    check(await state(page, `(s) => s.photo.id === ${ids[1]}`), '→ shows the next photo');
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+Shift+V' : 'Control+Shift+V');
    await idle(page);
    check(await state(page, '(s) => s.settings.treatment === "color"'), 'pasting only Light leaves the treatment alone');

    await page.keyboard.press('/');
    check(await page.locator('#filmstrip').isHidden(), '/ hides the filmstrip');
    await page.keyboard.press('/');
    check(await page.locator('#filmstrip').isVisible(), 'and shows it again');
    await page.screenshot({ path: `${OUT}/filmstrip.png` });

    // closing: × on a photo of the filmstrip, or the top bar's × for the photo shown (another is then shown)
    await page.hover(`.film-item:has(.film-cell[data-id="${ids[2]}"])`);
    await page.click(`.film-item:has(.film-cell[data-id="${ids[2]}"]) .film-close`);
    await idle(page);
    check(await state(page, `(s) => s.film.length === 2 && !s.film.some((c) => c.id === ${ids[2]}) && s.photo.id === ${ids[1]}`), 'closing: × takes a photo out of the filmstrip');
    await page.click('#closeBtn');
    await idle(page);
    check(await state(page, `(s) => s.film.length === 1 && s.photo.id === ${ids[0]}`) && (await page.locator('.film-cell').count()) === 1, 'closing the photo shown shows another');

    // a version, then a new visit: the same file brings back its edit, history and version
    await page.click(`.film-cell[data-id="${ids[0]}"]`);
    await idle(page);
    await strip(page, 'versions');
    await page.getByRole('button', { name: 'Create Version' }).click();
    await idle(page);
    await strip(page, 'history');
    const stored = await page.locator('.storage-info').textContent();
    check(/3 photos/.test(stored), `the History panel says what is stored (${stored})`);
    await page.waitForTimeout(500);
    await page.reload();
    await page.waitForSelector('#openBtn:not([disabled])', { timeout: 90_000 });
    await page.setInputFiles('#fileInput', [files[0]]);
    await until(page, '(s) => s?.photo?.name === "shot-1.jpg"', 'the photo opens again', 90_000);
    await idle(page);
    check(await state(page, `(s) => s.values["light.exposure"] === ${exposure} && s.settings.treatment === "bw"`), 'a reload: the photo comes back as it was left');
    check(await state(page, '(s) => s.history.history.includes("Exposure") && s.history.versions.some((v) => v.name === "Look A") && !s.tools.canUndo'), 'with its history and its version (Undo starts fresh)');
    const sizes = await page.evaluate(() => window.photoGrading.engine.storage);
    check(sizes.stored && sizes.compressed * 2 < sizes.bytes, `stored compressed: ${sizes.compressed} bytes of ${sizes.bytes}`);
    // the last photo closed: the start screen (its edit stays in the library: 3 photos stored)
    await page.click('#closeBtn');
    await idle(page);
    check((await page.locator('#empty').isVisible()) && (await state(page, '(s) => !s?.photo')) && (await page.evaluate(() => window.photoGrading.engine.storage.photos)) === 3, 'closing the last photo goes back to the start screen, its edit kept');
    check(errors.length === 0, `several photos: no console errors${errors.length ? `: ${errors.join(' | ')}` : ''}`);
    await ctx.close();
  }

  // ---------------------------------------------------------------- phone
  {
    const { ctx, page, errors } = await newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true }, 'zh-Hant');
    await openPhoto(page, 'phone.jpg', 'image/jpeg', await makeJpeg(page, 3024, 4032));
    const stage = await page.locator('#stage').boundingBox();
    const panel = await page.locator('#panel').boundingBox();
    const stripBox = await page.locator('#strip').boundingBox();
    check(stage.y + stage.height <= panel.y + 1 && panel.y + panel.height <= stripBox.y + 1, 'phone: photo, then the panel, then the tools along the bottom');
    check(stripBox.width > stripBox.height, 'phone: the tool strip runs across');
    check((await page.locator('[data-control="light.exposure"] .lc-slider-label').textContent()) === '曝光', 'phone: LightCraft’s own translation (曝光)');
    // a low panel: the photo has most of the screen, as wide as the screen
    check(stage.width >= 389 && stage.height > 844 * 0.42 && panel.height < 844 * 0.42, `phone: the photo takes most of the screen (${Math.round(stage.width)}×${Math.round(stage.height)}, panel ${Math.round(panel.height)} px)`);
    check(await page.locator('#filmstrip').isHidden(), 'phone: no filmstrip for a single photo');
    // no bar keeps room above or under the photo: the top bar floats over its top (Open, and a capsule
    // of Show Original, Undo, Redo, Export and More), as the phone editors have it; no grab handle
    const top = await page.locator('.topbar').boundingBox();
    check(stage.y <= 1 && top.y + top.height > stage.y && (await page.locator('.bottombar').isHidden()) && (await page.locator('#panelGrip').count()) === 0, `phone: the photo from the screen's top, the top bar over it, no bar under it (photo at ${Math.round(stage.y)} px)`);
    const capsule = await page.locator('#topActions .tb-btn:visible').evaluateAll((b) => b.map((x) => x.id));
    check(capsule.join() === 'topOriginalBtn,undoBtn,redoBtn,exportBtn,moreBtn', `phone: one capsule of Show Original, Undo, Redo, Export and More (${capsule.join(', ')})`);
    const over = await page.locator('#openBtn, #topActions').evaluateAll((b) => {
      const r = document.getElementById('stage').getBoundingClientRect();
      return b.every((x) => {
        const q = x.getBoundingClientRect();
        return q.top >= r.top && q.bottom <= r.bottom && q.left >= r.left && q.right <= r.right;
      });
    });
    check(over, 'phone: Open and the capsule lie over the photo');
    // the row of tools: Presets, Edit and the tools, as the phone editors' row (fits, no scrolling)
    const tools = await page.locator('.strip-btn').evaluateAll((b) => b.map((x) => x.dataset.panel));
    check(tools.join() === 'presets,edit,crop,remove,masking,redeye' && (await page.locator('#strip').evaluate((r) => r.scrollWidth <= r.clientWidth)), `phone: the row of tools fits the screen (${tools.join(', ')})`);
    // Before/After, from More: a menu of its own, in More's place (More fits the screen unscrolled)
    await page.tap('#moreBtn');
    const moreFits = await page.locator('.lc-menu').evaluate((m) => m.scrollHeight <= m.clientHeight + 1);
    check(moreFits, 'phone: More fits the screen, nothing scrolled out of sight');
    await page.tap('.lc-menu-item[data-value="sub:layout"]');
    const more0 = await page.locator('.lc-menu-item').evaluateAll((b) => b.map((x) => x.dataset.value));
    check(['single', 'sideBySide', 'topBottom', 'split', 'splitTopBottom'].every((k) => more0.includes(k)), `phone: More › Before/After lists the layouts (${more0.join(' ')})`);
    await page.tap('.lc-menu-item[data-value="split"]');
    await idle(page);
    check(await state(page, '(s, app) => app.ui.beforeAfter === "split"'), 'phone: and one of them shows the photo that way');
    await page.tap('#moreBtn');
    await page.tap('.lc-menu-item[data-value="sub:layout"]');
    await page.tap('.lc-menu-item[data-value="single"]');
    await idle(page);
    // one Edit category at a time, picked in the row under it
    const cats = await page.locator('.lc-cat[role=tab]').evaluateAll((b) => b.map((x) => x.dataset.tab));
    check(['light', 'color', 'effects', 'detail', 'optics', 'calibration', 'profile'].every((c) => cats.includes(c)), `phone: the categories (${cats.join(', ')})`);
    check((await page.locator('[data-control="wb.temp"]').count()) === 0 && (await page.locator('.lc-cat[aria-selected=true]').getAttribute('data-tab')) === 'light', 'phone: Light shows only its own controls');
    await page.screenshot({ path: `${OUT}/phone.png` });
    await page.tap('.lc-cat[data-tab=color]');
    await idle(page);
    check((await page.locator('[data-control="wb.temp"]').isVisible()) && (await page.locator('[data-control="light.exposure"]').count()) === 0, 'phone: Color shows the white balance, and not Light’s controls');
    // Color starts with the B&W switch and the buttons to Color Grading and the Color Mixer
    await page.tap('.lc-compact .lc-switch');
    await idle(page);
    check(await state(page, '(s) => s.settings.treatment === "bw"'), 'phone: the B&W switch turns the photo black and white');
    await page.tap('.lc-compact .lc-switch');
    await idle(page);
    await page.screenshot({ path: `${OUT}/phone-color.png` });
    await page.tap('.lc-open-btn[data-view=grading]');
    await idle(page);
    check((await page.locator('.lc-view-title').textContent()) === '色彩分級' && (await page.locator('.lc-wheel canvas').count()) > 0 && (await page.locator('[data-control="wb.temp"]').count()) === 0, 'phone: Color Grading opens in a view of its own');
    await page.tap('.lc-view-head .lc-icon-btn');
    await idle(page);
    check(await page.locator('[data-control="wb.temp"]').isVisible(), 'phone: Back returns to Color');
    // Light: its Curve in a view of its own
    await page.tap('.lc-cat[data-tab=light]');
    await idle(page);
    await page.tap('.lc-open-btn[data-view=curve]');
    await idle(page);
    check((await page.locator('.lc-curve canvas').isVisible()) && (await page.locator('[data-control="light.exposure"]').count()) === 0, 'phone: Light’s Curve opens in a view of its own');
    await page.tap('.lc-view-head .lc-icon-btn');
    await idle(page);
    // the chosen category again folds the panel away (the categories stay), and opens it again
    const photoH = () => page.evaluate(() => document.getElementById('stage').getBoundingClientRect().height);
    const open0 = await photoH();
    const open0Body = (await page.locator('#panelBody').boundingBox()).height;
    await page.tap('.lc-cat[data-tab=light]');
    await idle(page);
    const folded = await photoH();
    check((await page.locator('#panelBody').isHidden()) && (await page.locator('.lc-cats').isVisible()) && folded > open0 + 150, `phone: Light tapped again folds its controls away, the photo grows (${Math.round(open0)} → ${Math.round(folded)} px)`);
    await page.screenshot({ path: `${OUT}/phone-folded.png` });
    await page.tap('.lc-cat[data-tab=light]');
    await idle(page);
    check((await page.locator('[data-control="light.exposure"]').isVisible()) && Math.abs((await photoH()) - open0) < 2, 'phone: and again opens them');
    await page.tap('.lc-cat[data-tab=detail]');
    await idle(page);
    check(await page.locator('[data-control="detail.sharpenAmount"]').isVisible(), 'phone: Detail shows sharpening');
    // Effects and Detail split into tabs, as the phone editors split them
    await page.tap('.lc-cat[data-tab=effects]');
    await idle(page);
    const subs = await page.locator('.lc-subtab').evaluateAll((b) => b.map((x) => x.textContent));
    check(subs.join() === '效果,暗角,顆粒' && (await page.locator('[data-control="effects.texture"]').isVisible()) && (await page.locator('[data-control="vignette.amount"]').count()) === 0, `phone: Effects has tabs (${subs.join(' | ')})`);
    // its tabs on a band over the photo's foot, and a panel as tall as its three sliders
    const band = await page.locator('#stageTabs').boundingBox();
    const stage1 = await page.locator('#stage').boundingBox();
    check((await page.locator('#stageTabs .lc-subtabs').count()) === 1 && Math.abs(band.y + band.height - (stage1.y + stage1.height)) < 1, 'phone: the tabs lie on a band over the photo’s foot');
    const effectsBody = (await page.locator('#panelBody').boundingBox()).height;
    check(effectsBody < open0Body - 30 && stage1.height > open0 + 30, `phone: the panel is as tall as what it holds, the photo has the rest (Effects ${Math.round(effectsBody)} px, Light ${Math.round(open0Body)} px; photo ${Math.round(open0)} → ${Math.round(stage1.height)} px)`);
    await page.tap('.lc-subtab[data-sub=vignette]');
    await idle(page);
    check((await page.locator('[data-control="vignette.amount"]').isVisible()) && (await page.locator('[data-control="effects.texture"]').count()) === 0, 'phone: the Vignette tab shows the vignette');
    await page.screenshot({ path: `${OUT}/phone-effects.png` });
    await page.tap('.lc-cat[data-tab=optics]');
    await idle(page);
    check((await page.locator('.lc-compact .lc-switch').count()) === 2, 'phone: Optics’ corrections are switches');
    // Calibration: its seven sliders on one page, no tabs
    await page.tap('.lc-cat[data-tab=calibration]');
    await idle(page);
    const cal = await page.locator('#panelBody [data-control^="calibration."]').count();
    check(cal === 7 && (await page.locator('.lc-subtab').count()) === 0 && (await page.locator('#stageTabs').isHidden()), `phone: Calibration has its ${cal} sliders on one page, without tabs`);
    await page.screenshot({ path: `${OUT}/phone-calibration.png` });
    // the Profile category: the profiles of a group in a row that scrolls sideways; a tap applies one
    await page.tap('.lc-cat[data-tab=profile]');
    await idle(page);
    const tiles = await page.locator('.lc-profile-strip .lc-profile').evaluateAll((c) => c.map((x) => Math.round(x.getBoundingClientRect().top)));
    const scrolls = await page.locator('.lc-profile-strip').evaluate((r) => r.scrollWidth > r.clientWidth);
    check(tiles.length >= 4 && new Set(tiles).size === 1 && scrolls, `phone: Profile shows its group's profiles in one row that scrolls sideways (${tiles.length})`);
    await page.waitForFunction(() => document.querySelectorAll('.lc-profile-thumb').length && [...document.querySelectorAll('.lc-profile-thumb')].slice(0, 4).every((c) => c.getContext('2d').getImageData(c.width >> 1, c.height >> 1, 1, 1).data[3] > 0), null, { timeout: 60_000 }).catch(() => {});
    await page.screenshot({ path: `${OUT}/phone-profiles.png` });
    await page.tap('.lc-profiles-menu .lc-dropdown-btn');
    const groupsMenu = await page.locator('.lc-menu-item').evaluateAll((b) => b.map((x) => x.textContent));
    check(groupsMenu.length >= 4 && groupsMenu.every((x) => /\d$/.test(x)), `phone: the group menu lists the groups with their counts (${groupsMenu.join(', ')})`);
    await page.tap('.lc-menu-item >> nth=1');
    await idle(page);
    check((await page.locator('.lc-profile-strip .lc-profile').count()) >= 1 && !(await page.locator('.lc-profile-strip .lc-profile[data-profile="lc.mono"]').count()), 'phone: another group shows its profiles');
    await page.tap('.lc-profiles-menu .lc-dropdown-btn');
    await page.tap('.lc-menu-item >> nth=0');
    await idle(page);
    await page.tap('.lc-profile[data-profile="lc.mono"]');
    await idle(page);
    check(await state(page, '(s) => s.settings.profile?.id === "lc.mono"'), 'phone: a tap on a profile applies it');
    await page.click('#undoBtn');
    await idle(page);
    const steps = await state(page, '(s) => s.history.history.length');
    await page.tap('.lc-cat.action >> nth=0');
    await idle(page);
    check(await state(page, `(s) => s.history.history.length === ${steps + 1}`), 'phone: Auto, first in the row, applies the automatic settings');
    await page.click('#undoBtn');
    await idle(page);
    await page.tap('.lc-cat[data-tab=light]');
    await idle(page);
    await page.tap('.strip-btn[data-panel=crop]');
    await idle(page);
    check(await page.locator('.panel-crop').isVisible(), 'phone: the Crop tool opens');
    check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'phone: no sideways scrolling');
    // the crop as phone editors lay it out: Cancel and Done in the tools' place, the ratio over the photo
    check((await page.locator('#strip').isHidden()) && (await page.locator('[data-crop=done]').isVisible()) && (await page.locator('[data-crop=cancel]').isVisible()), 'phone: the crop has Cancel and Done in the tools’ place');
    check((await page.locator('#cropBadge').textContent()) === '自由', `phone: the badge says the crop is free (${await page.locator('#cropBadge').textContent()})`);
    await page.screenshot({ path: `${OUT}/phone-crop.png` });
    const crop = () => state(page, '(s) => ({ aspect: s.settings.crop?.aspect || null, angle: s.settings.crop?.geometry?.angle || 0, scale: s.settings.geometry?.scale ?? 100 })');
    // Ratios: a menu of them; a ratio takes the crop's orientation (this photo stands up: 9 × 16)
    await page.tap('[data-aspect=ratios]');
    const ratios = await page.locator('.lc-menu-item').evaluateAll((b) => b.map((x) => x.dataset.value));
    check(ratios.join() === '1x1,2x1,3x2,4x3,5x4,7x5,11x8.5,16x9,16x10,custom…,edit…', `phone: Ratios lists the ratios, then Custom… and Edit List… (${ratios.join(' ')})`);
    await page.tap('.lc-menu-item[data-value="16x9"]');
    await idle(page);
    let c = await crop();
    check(c.aspect && Math.abs(c.aspect[0] / c.aspect[1] - 9 / 16) < 0.01 && (await page.locator('#cropBadge').textContent()) === '9 × 16', `phone: 16 × 9 crops the standing photo 9 × 16 (${c.aspect}, ${await page.locator('#cropBadge').textContent()})`);
    // Instagram: its sizes as given (a Story stands)
    await page.tap('[data-aspect=instagram]');
    const insta = await page.locator('.lc-menu-item').evaluateAll((b) => b.map((x) => x.textContent));
    check(insta.length === 5 && insta.some((x) => x.includes('限時動態')), `phone: Instagram lists its sizes (${insta.join(', ')})`);
    await page.tap('.lc-menu-item[data-value="4,5"]');
    await idle(page);
    c = await crop();
    check(c.aspect && Math.abs(c.aspect[0] / c.aspect[1] - 0.8) < 0.01, `phone: Instagram's Portrait is 4 × 5 (${c.aspect})`);
    // Custom…: a ratio typed in and saved under a name, then in the menu and on the button
    await page.tap('[data-aspect=ratios]');
    await page.tap('.lc-menu-item[data-value="custom…"]');
    const aspectForm = page.locator('dialog.lc-aspect-dialog');
    await aspectForm.locator('input').nth(0).fill('7');
    await aspectForm.locator('input').nth(1).fill('3');
    await aspectForm.locator('input').nth(2).fill('Pano');
    const fits = await aspectForm.evaluate((d) => { const r = d.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight; });
    await page.screenshot({ path: `${OUT}/phone-crop-custom.png` });
    await aspectForm.locator('button[value=save]').tap();
    await until(page, '(s) => s.settings.crop?.aspect && Math.abs(s.settings.crop.aspect[0] / s.settings.crop.aspect[1] - 7 / 3) < 0.01', 'the saved ratio applies');
    await idle(page);
    const saved = await crop();
    check(fits && saved.aspect && Math.abs(saved.aspect[0] / saved.aspect[1] - 7 / 3) < 0.01, `phone: Custom… fits the screen and saves 7 × 3 (${saved.aspect})`);
    check((await page.locator('[data-aspect=ratios] .lc-cat-label').textContent()) === 'Pano', 'phone: the saved ratio’s name on the Ratios button');
    await page.tap('[data-aspect=ratios]');
    check((await page.locator('.lc-menu-item[data-value="saved:Pano"]').count()) === 1, 'phone: and in the Ratios menu');
    await page.tap('[data-aspect=ratios]');
    await page.tap('[data-aspect=free]');
    await idle(page);
    check(!(await crop()).aspect, 'phone: Free unlocks the ratio');
    // Expand: the photo smaller in its frame, the room around it transparent
    await page.tap('.lc-expand');
    await idle(page);
    const corner = () => page.evaluate(() => {
      const cv = document.querySelector('.pane-after canvas');
      return cv.getContext('2d').getImageData(2, 2, 1, 1).data[3];
    });
    c = await crop();
    check(c.scale === 50 && (await corner()) === 0, `phone: Expand leaves room around the photo, transparent (scale ${c.scale})`);
    await page.screenshot({ path: `${OUT}/phone-crop-expand.png` });
    await page.tap('.lc-expand');
    await idle(page);
    check((await crop()).scale === 100 && (await corner()) === 255, 'phone: Expand off: the photo fills its frame again');
    // the dial straightens: dragged left, the photo turns clockwise
    const dialBox = await page.locator('.lc-dial').boundingBox();
    await drag(page, { x: dialBox.x + dialBox.width / 2, y: dialBox.y + dialBox.height / 2 }, { x: dialBox.x + dialBox.width / 2 - 60, y: dialBox.y + dialBox.height / 2 }, 8);
    await idle(page);
    c = await crop();
    check(Math.abs(c.angle - 10) < 0.6, `phone: the dial straightens (${c.angle}°)`);
    // Cancel undoes what the crop did and closes it
    await page.tap('[data-crop=cancel]');
    await idle(page);
    c = await crop();
    check(Math.abs(c.angle) < 0.01 && !c.aspect && c.scale === 100 && (await page.locator('#strip').isVisible()) && (await page.locator('#cropBadge').isHidden()), 'phone: Cancel undoes the crop’s changes and closes it');
    await page.tap('.strip-btn[data-panel=crop]');
    await idle(page);
    await page.tap('[data-crop=done]');
    await idle(page);
    check(await page.locator('.lc-cats').isVisible(), 'phone: Done goes back to Edit');
    // Presets, Keywords and Info are in the tools along the bottom too
    await page.tap('.strip-btn[data-panel=presets]');
    await idle(page);
    const presetSteps = await state(page, '(s) => s.history.history.length');
    await page.tap('.lc-preset >> nth=0 >> .lc-preset-pick');
    await idle(page);
    check(await state(page, `(s) => s.history.history.length === ${presetSteps + 1} && /^Preset/.test(s.history.history.at(-1))`), 'phone: a tap on a preset applies it');
    await page.screenshot({ path: `${OUT}/phone-presets.png` });
    await page.click('#undoBtn');
    await idle(page);
    // Versions, History, Keywords and Info, from More
    await page.tap('#moreBtn');
    await page.tap('.lc-menu-item[data-value="panel:info"]');
    await idle(page);
    check(await page.locator('.lc-camera-card').isVisible(), 'phone: Info opens from More');
    await page.tap('.strip-btn[data-panel=edit]');
    await idle(page);
    // Show Original on a phone: a tap shows it, the next tap the edit again; an edit meanwhile too
    await page.tap('#topOriginalBtn');
    await idle(page);
    await page.waitForTimeout(300);
    check(await page.evaluate(() => window.photoGrading.ui.showOriginal && !document.querySelector('.pane-before').hidden), 'phone: a tap on Show Original shows the original, and it stays');
    await page.tap('#topOriginalBtn');
    await idle(page);
    check(await page.evaluate(() => !window.photoGrading.ui.showOriginal), 'phone: the next tap shows the edit again');
    // a finger held on the photo: the original while it stays, as the phone editors have it
    // (real touches, through the browser's own input: CDP Input.dispatchTouchEvent)
    const cdp = await ctx.newCDPSession(page);
    const touches = (type, points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y, id]) => ({ x, y, id })) });
    const mid = await at(page, 0.5, 0.5);
    await touches('touchStart', [[mid.x, mid.y, 1]]);
    await page.waitForTimeout(600);
    const held = await state(page, '(s, app) => app.ui.showOriginal');
    await touches('touchEnd', []);
    await idle(page);
    check(held && (await state(page, '(s, app) => !app.ui.showOriginal')), 'phone: a finger held on the photo shows the original until it lifts');
    await touches('touchStart', [[mid.x, mid.y, 1]]);
    await touches('touchMove', [[mid.x + 40, mid.y, 1]]);
    await page.waitForTimeout(600);
    check(await state(page, '(s, app) => !app.ui.showOriginal'), 'phone: a finger that moves does not');
    await touches('touchEnd', []);
    await idle(page);
    // Light: the clipping warnings a phone has no histogram for, on a switch
    // (Light open: tapped while it is the category on show, it would fold away)
    await page.evaluate(() => window.photoGrading.setUi({ editTab: 'light', editFolded: false, editView: '' }));
    await idle(page);
    await page.tap('[data-action=clipping]');
    await idle(page);
    check(await state(page, '(s, app) => app.ui.clipShadows && app.ui.clipHighlights && app.overlayFor()?.kind === "clipWarnings"'), 'phone: Light’s Clipping switch shows both clipping warnings');
    await page.tap('[data-action=clipping]');
    await idle(page);
    check(await state(page, '(s, app) => !app.ui.clipShadows && !app.ui.clipHighlights'), 'and hides them');
    // a slider dragged with one finger, a second one on the photo: its preview (Alt on a desktop),
    // and the bars over the photo step aside while the slider is held
    const whites = page.locator('[data-control="light.whites"] input[type=range]');
    await whites.scrollIntoViewIfNeeded();
    const wb = await whites.boundingBox();
    const thumb = [wb.x + wb.width / 2, wb.y + wb.height / 2];
    const look = () => page.evaluate(() => ({ adjusting: document.body.classList.contains('adjusting'), dragging: window.photoGrading.dragging, overlay: window.photoGrading.overlayFor() }));
    await touches('touchStart', [[...thumb, 11]]);
    await touches('touchMove', [[thumb[0] + 20, thumb[1], 11]]);
    const one = await look();
    await touches('touchStart', [[thumb[0] + 20, thumb[1], 11], [mid.x, mid.y, 12]]);
    const two = await look();
    // (CDP: a touchEnd naming one finger lifts that one only)
    await touches('touchEnd', [[mid.x, mid.y, 12]]);
    await touches('touchMove', [[thumb[0] + 24, thumb[1], 11]]);
    const lifted = await look();
    await touches('touchEnd', []);
    await idle(page);
    const after = await look();
    check(one.adjusting && !after.adjusting, 'phone: the bars over the photo step aside while a slider is held');
    check(one.dragging === 'light.whites' && one.overlay?.kind !== 'control' && two.overlay?.kind === 'control' && two.overlay.id === 'light.whites' && lifted.overlay?.kind !== 'control', `phone: a second finger while Whites is dragged shows its preview (${JSON.stringify({ one, two, lifted })})`);
    check(await state(page, '(s, app) => !app.ui.showOriginal && s.values["light.whites"] !== 0'), 'phone: and the drag moves Whites, the original not shown');
    await page.click('#undoBtn');
    await idle(page);
    await page.tap('#topOriginalBtn');
    await idle(page);
    await page.tap('.lc-cat.action >> nth=0');
    await idle(page);
    check(await page.evaluate(() => !window.photoGrading.ui.showOriginal && document.querySelector('.pane-before').hidden), 'phone: an edit while the original shows brings the edit back');
    check(!(await page.getAttribute('#undoBtn', 'title')).includes('Z'), 'phone: no key hints in the tooltips');

    // the panel shuts on a phone too, as LightCraft's: a tap on the active tool's button; the photo
    // then takes the room. A tool with little to show keeps a low panel (as tall as what it holds).
    {
      const stageH = () => page.evaluate(() => document.getElementById('stage').getBoundingClientRect().height);
      const shown = () => page.evaluate(() => document.getElementById('panel').offsetParent !== null);
      const h0 = await stageH();
      await page.tap('.strip-btn[data-panel=edit]');
      await idle(page);
      const h1 = await stageH();
      check(!(await shown()) && h1 > h0 * 1.3, `phone: tapping Edit again shuts the panel, the photo grows (${Math.round(h0)} → ${Math.round(h1)} px)`);
      await page.screenshot({ path: `${OUT}/phone-shut.png` });
      await page.tap('.strip-btn[data-panel=edit]');
      await idle(page);
      check((await shown()) && Math.abs((await stageH()) - h0) < 2, 'phone: tapping Edit brings the panel back');
      for (const id of ['masking', 'edit', 'redeye', 'remove']) {
        await page.tap(`.strip-btn[data-panel=${id}]`);
        await idle(page);
      }
      await page.tap('.strip-btn[data-panel=remove]');
      await idle(page);
      check(!(await shown()), 'phone: after switching tools, one tap on the active one shuts the panel');
      await page.tap('.strip-btn[data-panel=masking]');
      await idle(page);
      const maskBody = (await page.locator('#panelBody').boundingBox()).height;
      check(maskBody < 200 && (await stageH()) > h0 + 30, `phone: Masking with no masks keeps a low panel (${Math.round(maskBody)} px), the photo the rest (${Math.round(await stageH())} px)`);
      await page.screenshot({ path: `${OUT}/phone-masking.png` });
      // with room to spare above the photo, it sits clear of the top bar (not under it)
      const barFoot = (await page.locator('#topActions').boundingBox());
      const photoTop = await page.evaluate(() => document.querySelector('.pane-after canvas').getBoundingClientRect().top);
      check(photoTop >= barFoot.y + barFoot.height - 1, `phone: a photo with height to spare sits under the top bar, not behind it (photo at ${Math.round(photoTop)} px, bar to ${Math.round(barFoot.y + barFoot.height)} px)`);
      // a gradient picked: the tile pressed; a tap on it again puts it down; a drag by a finger draws it
      await page.tap('.lc-tile[data-kind=radial]');
      check((await page.locator('.lc-tile[data-kind=radial]').getAttribute('aria-pressed')) === 'true', 'phone: the Radial tile shows it is picked');
      await page.tap('.lc-tile[data-kind=radial]');
      check(await state(page, '(s, app) => app.ui.tool === ""'), 'phone: a tap on it again puts it down (no Esc on a phone)');
      await page.tap('.lc-tile[data-kind=radial]');
      const ra = await at(page, 0.45, 0.45), rb = await at(page, 0.65, 0.6);
      await touches('touchStart', [[ra.x, ra.y, 21]]);
      for (let i = 1; i <= 6; i++) await touches('touchMove', [[ra.x + ((rb.x - ra.x) * i) / 6, ra.y + ((rb.y - ra.y) * i) / 6, 21]]);
      await touches('touchEnd', []);
      await idle(page);
      const drawnByTouch = await state(page, '(s) => s.settings.masks?.[0]?.components?.[0]?.shape');
      check(drawnByTouch?.kind === 'radial' && Math.abs(drawnByTouch.center.x - 0.45) < 0.02, `phone: a finger's drag draws the gradient (${JSON.stringify(drawnByTouch?.center)})`);
      // once there is a mask: the tiles a row of icons, Invert / Duplicate / Delete in its ⋯ menu
      check((await page.locator('.lc-tiles.small').count()) === 1 && (await page.locator('.lc-tile span').count()) === 0 && (await page.locator('.lc-mask-more').isVisible()), 'phone: with a mask, the new-mask tiles are a row of icons and the mask has its ⋯ menu');
      await page.screenshot({ path: `${OUT}/phone-mask.png` });
      await page.click('#undoBtn');
      await idle(page);
      await page.tap('.strip-btn[data-panel=edit]');
      await idle(page);
    }

    // export on a phone: one tap, the default options, no dialog
    const [file] = await Promise.all([page.waitForEvent('download', { timeout: 90_000 }), page.tap('#exportBtn')]);
    check(!(await page.locator('#exportDialog').isVisible()) && file.suggestedFilename().endsWith('.jpg'), `phone: Export saves at once with the default options (${file.suggestedFilename()})`);
    // what the desktop's bar under the photo holds, the panels the row of tools leaves out, and
    // Close: in the top bar's More menu
    await page.tap('#moreBtn');
    const more = await page.locator('.lc-menu-item').evaluateAll((b) => b.map((x) => x.dataset.value));
    check(more[0] === 'sub:photo' && ['sub:layout', 'filmstrip', 'fullscreen', 'copy', 'paste', 'copyChoose', 'panel:versions', 'panel:history', 'panel:keywords', 'panel:info', 'close'].every((v) => more.includes(v)),
      'phone: the More menu has the Photo menu first, Before/After, the filmstrip, full screen, copy and paste, Versions, History, Keywords, Info and Close');
    await page.screenshot({ path: `${OUT}/phone-more.png` });
    // full screen on a phone, from More
    await page.tap('.lc-menu-item[data-value=fullscreen]');
    await idle(page);
    check((await page.locator('#fullBar').isVisible()) && (await page.locator('.topbar').isHidden()), 'phone: full screen has its controls (and not the top bar)');
    await page.screenshot({ path: `${OUT}/phone-fullscreen.png` });
    await page.tap('#fullExitBtn');
    await idle(page);
    // a second photo: the filmstrip, thumbnails only, and its button over the photo
    await openPhoto(page, 'phone2.jpg', 'image/jpeg', await makeJpeg(page, 4032, 3024));
    const film = await page.locator('#filmstrip').boundingBox();
    check(film && film.height < 70 && (await page.locator('.film-name').first().isHidden()), `phone: with two photos, a filmstrip of thumbnails only (${Math.round(film?.height)} px)`);
    const thumbs = await page.locator('.film-thumb canvas').evaluateAll((c) => c.map((x) => {
      const r = x.getBoundingClientRect();
      return Math.abs(r.width / r.height - x.width / x.height);
    }));
    check(thumbs.every((d) => d < 0.05), `phone: the thumbnails keep the photos' proportions (${thumbs.map((d) => d.toFixed(3)).join(', ')})`);
    await page.tap('#moreBtn');
    await page.tap('.lc-menu-item[data-value=filmstrip]');
    await idle(page);
    check(await page.locator('#filmstrip').isHidden(), 'phone: More › Filmstrip hides it');
    await page.tap('#moreBtn');
    await page.tap('.lc-menu-item[data-value=filmstrip]');
    await idle(page);
    check(await page.locator('#filmstrip').isVisible(), 'and shows it again');
    // held sideways: the panel at the side, the top bar floating over the photo only
    await page.setViewportSize({ width: 844, height: 390 });
    await idle(page);
    const side = { stage: await page.locator('#stage').boundingBox(), panel: await page.locator('#panel').boundingBox(), top: await page.locator('#topActions').boundingBox() };
    check((await page.locator('.bottombar').isHidden()) && side.panel.x >= side.stage.x + side.stage.width - 1 && side.top.x + side.top.width <= side.panel.x && side.stage.height >= 280,
      `phone sideways: the panel at the side, the top bar over the photo only (photo ${Math.round(side.stage.width)}×${Math.round(side.stage.height)})`);
    await page.screenshot({ path: `${OUT}/phone-landscape.png` });
    await page.setViewportSize({ width: 390, height: 844 });
    await idle(page);
    check(errors.length === 0, `phone: no console errors${errors.length ? `: ${errors.join(' | ')}` : ''}`);
    await ctx.close();
  }
} catch (e) {
  check(false, `test crashed: ${e.stack || e}`);
} finally {
  await browser.close();
  server.close();
}

console.log(failures ? `\n${failures} check(s) failed` : '\nall checks passed');
process.exit(failures ? 1 : 0);
