import { PNG } from 'pngjs';
import { stabilize, runActions } from './stabilize.js';

const SLICE_HEIGHT = 2000;

// scrollHeight can briefly exceed the painted page, leaving unpainted (alpha 0) rows at
// the bottom; crop them so that doesn't show up as a size change.
export function trimTransparentTail(png) {
  const { width, data } = png;
  let rows = png.height;
  const rowPainted = (y) => {
    for (let x = 0; x < width; x += 1) if (data[(y * width + x) * 4 + 3]) return true;
    return false;
  };
  while (rows > 1 && !rowPainted(rows - 1)) rows -= 1;
  if (rows === png.height) return png;
  const out = new PNG({ width, height: rows });
  PNG.bitblt(png, out, 0, 0, width, rows, 0, 0);
  return out;
}

// Off-screen images are sometimes only partly painted when a slice is captured, so
// recapture until two consecutive shots match (like Playwright's toHaveScreenshot).
async function stableShot(page, options, maxTries = 5) {
  let prev = await page.screenshot(options);
  for (let i = 1; i < maxTries; i += 1) {
    const next = await page.screenshot(options);
    if (next.equals(prev)) return next;
    prev = next;
  }
  return prev;
}

// One huge full-page raster can drop off-screen images, so capture in slices and stitch.
async function sliceScreenshot(page, options) {
  const { width, height } = await page.evaluate(() => ({
    width: document.documentElement.scrollWidth,
    height: document.documentElement.scrollHeight,
  }));
  const out = new PNG({ width, height });
  for (let y = 0; y < height; y += SLICE_HEIGHT) {
    const h = Math.min(SLICE_HEIGHT, height - y);
    const buf = await stableShot(page, { ...options, fullPage: true, clip: { x: 0, y, width, height: h } });
    const slice = PNG.sync.read(buf);
    PNG.bitblt(slice, out, 0, 0, Math.min(slice.width, width), Math.min(slice.height, h), 0, y);
  }
  return PNG.sync.write(trimTransparentTail(out));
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
