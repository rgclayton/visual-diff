#!/usr/bin/env node
// Capture one page/viewport repeatedly from the baseline and diff each shot
// against the first. Any non-zero result means stabilization needs work.
// Usage: node scripts/flake-check.mjs <page-id> <viewport> [runs=5]
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { capture } from '../src/core/capture.js';
import { diffPngs } from '../src/core/diff.js';
import { buildUrl, pageMask } from '../src/core/urls.js';

const [pageId, vp, runs = '5'] = process.argv.slice(2);
const config = JSON.parse(await readFile(new URL('../config/pages.json', import.meta.url), 'utf8'));
const pageCfg = config.pages.find((p) => p.id === pageId);
const viewport = config.viewports[vp];
if (!pageCfg || !viewport) {
  console.error('Usage: node scripts/flake-check.mjs <page-id> <viewport> [runs=5]');
  process.exit(2);
}

const mask = pageMask(config, pageCfg);
const url = buildUrl(config, pageCfg.path, config.baseline);
const browser = await chromium.launch();
let first;
let flaky = false;
try {
  for (let i = 0; i < Number(runs); i += 1) {
    const t = Date.now();
    const shot = await capture(browser, { url, viewport, mask, actions: pageCfg.actions });
    first ??= shot;
    const { diffPixels, rawDiffPixels } = diffPngs(first, shot, {
      threshold: config.threshold,
      shiftTolerance: pageCfg.shiftTolerance ?? config.shiftTolerance,
    });
    flaky ||= diffPixels > 0;
    console.log(`run ${i}: ${diffPixels} px (raw ${rawDiffPixels}) (${Math.round((Date.now() - t) / 1000)}s)`);
  }
} finally {
  await browser.close();
}
process.exit(flaky ? 1 : 0);
