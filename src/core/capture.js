import { stabilize, runActions } from './stabilize.js';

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
    return await page.screenshot({
      fullPage: true,
      animations: 'disabled',
      mask: mask.map((sel) => page.locator(sel)),
      maskColor: '#ff00ff',
    });
  } finally {
    await context.close();
  }
}
