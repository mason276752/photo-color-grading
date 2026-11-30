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
    check((await page.locator('.strip-btn').count()) === 7, 'the tool strip has Edit, Crop, Remove, Masking, Red Eye, Versions, History');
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
    check(await state(page, '(s) => s.history.history.length === 1 && s.history.history[0] === "Exposure"'), 'the whole drag is one history step');
    await page.click('#undoBtn');
    await idle(page);
    check(Math.abs(sum(await means(page)) - sum(base)) < 6, 'undo restores the photo');

    await page.getByRole('button', { name: 'B&W', exact: true }).click();
    await idle(page);
    const grey = await means(page);
    check(Math.abs(grey[0] - grey[2]) < 2, 'B&W removes the colour');
    await page.getByRole('button', { name: 'B&W', exact: true }).click();
    await idle(page);

    // the point curve: lift the middle
    await flyout(page, 'curve');
    await page.click('.lc-curve-ch:nth-child(2)');
    const cv = await page.locator('.lc-curve canvas').boundingBox();
    await drag(page, { x: cv.x + cv.width / 2, y: cv.y + cv.height / 2 }, { x: cv.x + cv.width / 2, y: cv.y + cv.height * 0.3 });
    await idle(page);
    check(sum(await means(page)) > sum(base) + 20, 'dragging the tone curve brightens the photo');
    await page.click('#undoBtn');
    await flyout(page, 'curve');
    await idle(page);

    // a colour grading wheel
    await flyout(page, 'grading');
    const wh = await page.locator('.lc-wheel canvas').first().boundingBox();
    await drag(page, { x: wh.x + wh.width / 2, y: wh.y + wh.height / 2 }, { x: wh.x + wh.width * 0.95, y: wh.y + wh.height / 2 });
    await idle(page);
    check(await state(page, '(s) => s.values["grading.midtones.sat"] > 50'), 'dragging the midtones wheel sets its colour');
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
    await page.getByRole('button', { name: 'White Balance Selector (W)' }).click();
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

    // masking: a radial gradient drawn on the photo, then its exposure
    await strip(page, 'masking');
    await page.click('.lc-tile[data-kind=radial]');
    await idle(page);
    await drag(page, await at(page, 0.3, 0.6), await at(page, 0.45, 0.6));
    await idle(page);
    check(await state(page, '(s) => s.settings.masks.length === 1 && s.settings.masks[0].components[0].shape.kind === "radial" && s.settings.masks[0].components[0].shape.rx > 0.05'), 'dragging on the photo draws a radial mask');
    await page.screenshot({ path: `${OUT}/masking.png` });
    await dragSlider(page, 'mask.exposure', 0.85);
    await idle(page);
    check(await state(page, '(s) => s.settings.masks[0].adjust.exposure > 1'), 'the mask takes its own exposure');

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
    await page.selectOption('#layoutSel', 'sideBySide');
    await idle(page);
    check(await page.evaluate(() => !document.querySelector('.pane-before').hidden && document.querySelector('.pane-before canvas').width > 0), 'Before / After shows both side by side');
    await page.screenshot({ path: `${OUT}/before-after.png` });
    await page.selectOption('#layoutSel', 'split');
    await idle(page);
    await page.screenshot({ path: `${OUT}/split.png` });
    await page.selectOption('#layoutSel', 'single');
    await idle(page);
    await page.locator('#stage').hover();
    await page.keyboard.down('\\');
    await idle(page);
    check(await page.evaluate(() => document.querySelector('.pane-after').hidden && !document.querySelector('.pane-before').hidden), 'holding \\ shows the original');
    await page.keyboard.up('\\');
    await idle(page);

    // export
    await page.click('#exportBtn');
    await page.selectOption('#exSize', '1080');
    await page.click('#exGo');
    await page.waitForSelector('#exDone:not([hidden])', { timeout: 90_000 });
    const [download] = await Promise.all([page.waitForEvent('download'), page.click('#exDownload')]);
    const bytes = await readFile(await download.path());
    check(bytes[0] === 0xff && bytes[1] === 0xd8 && bytes.length > 10_000, `export downloads a JPEG (${download.suggestedFilename()}, ${bytes.length} bytes)`);

    // every format LightCraft imports (the samples of crates/grade-core/tests/fixtures/formats)
    const accept = await page.locator('#fileInput').getAttribute('accept');
    check(['.heic', '.HEIC', '.avif', '.jxl', '.psd', '.cr3', '.NEF', '.dng', 'image/*'].every((x) => accept.includes(x)), 'the file picker offers every format LightCraft imports');
    for (const name of (await readdir(FORMATS)).sort()) {
      await openPhoto(page, name, '', await readFile(`${FORMATS}/${name}`));
      const r = await page.evaluate(() => {
        const app = window.photoGrading;
        const c = document.querySelector('.pane-after canvas');
        const px = (nx, ny) => [...c.getContext('2d').getImageData(Math.floor(nx * c.width), Math.floor(ny * c.height), 1, 1).data.slice(0, 3)];
        return { size: [app.state.photo.width, app.state.photo.height], block: px(70.5 / 96, 22.5 / 64), left: px(4 / 96, 50 / 64), by: app.decodedBy };
      });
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
    check(await state(page, '(s) => s.history.history.length === 0 && !s.tools.canUndo'), 'another photo starts with its own history');

    check(errors.length === 0, `no console errors${errors.length ? `: ${errors.join(' | ')}` : ''}`);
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
    await page.screenshot({ path: `${OUT}/phone.png` });
    await page.tap('.strip-btn[data-panel=crop]');
    await idle(page);
    check(await page.locator('.lc-panel-header', { hasText: '裁切' }).isVisible(), 'phone: the Crop tool opens');
    check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'phone: no sideways scrolling');
    await page.screenshot({ path: `${OUT}/phone-crop.png` });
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
