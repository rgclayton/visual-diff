import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PNG } from 'pngjs';
import { buildUrl, selectPages } from '../src/core/urls.js';
import { diffPngs } from '../src/core/diff.js';

const png = (w, h, rgb = [255, 255, 255]) => {
  const p = new PNG({ width: w, height: h });
  for (let i = 0; i < p.data.length; i += 4) p.data.set([...rgb, 255], i);
  return PNG.sync.write(p);
};

test('buildUrl uses branch preview hosts by default', () => {
  const cfg = { hostTemplate: 'https://{branch}--milo--adobecom.aem.live' };
  assert.equal(buildUrl(cfg, '/a', 'stage'), 'https://stage--milo--adobecom.aem.live/a');
  assert.equal(buildUrl(cfg, '/a', 'MWPW-1_fix'), 'https://mwpw-1-fix--milo--adobecom.aem.live/a');
  assert.equal(buildUrl(cfg, '/a', 'local'), 'http://localhost:6456/a');
});

test('buildUrl uses milolibs when contentHost is set', () => {
  const host = 'https://main--cc--adobecom.aem.live';
  assert.equal(buildUrl({ contentHost: host }, '/a', 'stage'), `${host}/a?milolibs=stage`);
  assert.equal(buildUrl({ contentHost: host }, '/a', 'main'), `${host}/a`);
});

test('selectPages skips disabled and filters by id or block', () => {
  const pages = [
    { id: 'a', blocks: ['x'] },
    { id: 'b', blocks: ['y'] },
    { id: 'c', blocks: ['x'], disabled: 'reason' },
  ];
  assert.deepEqual(selectPages(pages).map((p) => p.id), ['a', 'b']);
  assert.deepEqual(selectPages(pages, { only: ['b'] }).map((p) => p.id), ['b']);
  assert.deepEqual(selectPages(pages, { blocks: ['x'] }).map((p) => p.id), ['a']);
});

test('diffPngs reports identical images as zero diff', () => {
  const d = diffPngs(png(10, 10), png(10, 10));
  assert.equal(d.diffPixels, 0);
  assert.equal(d.sizeChanged, false);
});

test('diffPngs pads height changes and flags them', () => {
  const d = diffPngs(png(10, 10), png(10, 12, [0, 0, 0]));
  assert.equal(d.sizeChanged, true);
  assert.equal(d.diffPixels, 120);
});

const gray = (w, h, f) => {
  const p = new PNG({ width: w, height: h });
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const v = f(x, y);
      p.data.set([v, v, v, 255], (y * w + x) * 4);
    }
  }
  return PNG.sync.write(p);
};
const stripes = (offset = 0) => gray(20, 20, (x) => ((x + offset) % 2 ? 255 : 0));

test('diffPngs ignores 1px shifts within shiftTolerance', () => {
  const d = diffPngs(stripes(), stripes(1));
  assert.ok(d.rawDiffPixels > 0);
  assert.equal(d.diffPixels, 0);
  assert.ok(diffPngs(stripes(), stripes(1), { shiftTolerance: 0 }).diffPixels > 0);
});

test('diffPngs still counts real changes', () => {
  assert.equal(diffPngs(gray(10, 10, () => 50), gray(10, 10, () => 200)).diffPixels, 100);
  assert.ok(diffPngs(stripes(), gray(20, 20, () => 128)).diffPixels > 0);
  const edge = (at) => gray(20, 10, (x) => (x < at ? 0 : 255));
  assert.ok(diffPngs(edge(10), edge(13)).diffPixels > 0);
});
