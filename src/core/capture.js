import { PNG } from 'pngjs';
import { stabilize, runActions } from './stabilize.js';

const SLICE_HEIGHT = 2000;

// One huge full-page raster can drop off-screen images, so capture in slices and stitch.
async function sliceScreenshot(page, options) {
  const { width, height } = await page.evaluate(() => ({
    width: document.documentElement.scrollWidth,
    height: document.documentElement.scrollHeight,
  }));
  const out = new PNG({ width, height });
  for (let y = 0; y < height; y += SLICE_HEIGHT) {
    const h = Math.min(SLICE_HEIGHT, height - y);
    const buf = await page.screenshot({ ...options, fullPage: true, clip: { x: 0, y, width, height: h } });
    const slice = PNG.sync.read(buf);
    PNG.bitblt(slice, out, 0, 0, Math.min(slice.width, width), Math.min(slice.height, h), 0, y);
  }
  return PNG.sync.write(out);
}

export async function capture(browser, { url, viewport, mask = [], actions = [] }) {
  const context = await browser.newContext({
    viewport,
    reducedMotion: 'reduce',
    deviceScaleFactor: 1,
  });
  const page = await context.newPage();
  try {
    const res = await page.goto(url, { waitUntil: 'load', timeout: 45000 });
    if (!res || res.status() >= 400) {
      throw new Error(`HTTP ${res?.status() ?? 'no response'} for ${url}`);
    }
    await stabilize(page);
    await runActions(page, actions);
    await stabilize(page, { settleMs: 300 });
    return await sliceScreenshot(page, {
      animations: 'disabled',
      mask: mask.map((sel) => page.locator(sel)),
      maskColor: '#ff00ff',
    });
  } finally {
    await context.close();
  }
}
