import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PNG } from 'pngjs';
import { buildUrl, selectPages } from '../src/core/urls.js';
import { diffPngs } from '../src/core/diff.js';
import { trimTransparentTail } from '../src/core/capture.js';
import { parsePrRef, resolveBranch, checkBranchHost } from '../src/core/branch.js';
import { classifyDrift, pageDriftFiles, getDrift, scopeDrift } from '../src/core/drift.js';

const REPO = 'adobecom/milo';
const fakeFetch = (status, body = {}) => async () => ({ ok: status < 400, status, json: async () => body });

test('parsePrRef accepts numbers and PR URLs, leaves branch names alone', () => {
  assert.equal(parsePrRef('7201', REPO), 7201);
  assert.equal(parsePrRef('#7201', REPO), 7201);
  assert.equal(parsePrRef('https://github.com/adobecom/milo/pull/7201/files', REPO), 7201);
  assert.equal(parsePrRef('mwpw-216025-shared-c2-chevron', REPO), null);
  assert.throws(() => parsePrRef('https://github.com/other/repo/pull/1', REPO), /expected adobecom\/milo/);
});

test('resolveBranch maps a PR to its head branch and rejects forks', async () => {
  const head = (fullName) => ({ head: { ref: 'my-branch', repo: { full_name: fullName } } });
  assert.deepEqual(await resolveBranch('my-branch', { repo: REPO }), { branch: 'my-branch' });
  assert.deepEqual(
    await resolveBranch('#5', { repo: REPO, fetchImpl: fakeFetch(200, head(REPO)) }),
    { branch: 'my-branch', pr: 5 },
  );
  await assert.rejects(resolveBranch('5', { repo: REPO, fetchImpl: fakeFetch(200, head('someone/milo')) }), /someone\/milo/);
  await assert.rejects(resolveBranch('5', { repo: REPO, fetchImpl: fakeFetch(404) }), /HTTP 404/);
});

test('checkBranchHost fails when the branch has no code', async () => {
  const cfg = { hostTemplate: 'https://{branch}--milo--adobecom.aem.live', codeProbePath: '/libs/utils/utils.js' };
  await checkBranchHost(cfg, 'stage', fakeFetch(200));
  await assert.rejects(checkBranchHost(cfg, 'typo', fakeFetch(404)), /No code found for branch "typo"/);
});

test('classifyDrift and pageDriftFiles flag only shared or same-block files', () => {
  const files = [
    'libs/c2/styles/styles.css',
    'libs/c2/blocks/tabs/tabs.css',
    'libs/blocks/caas/utils.js',
    'test/blocks/tabs/tabs.test.js',
    'libs/c2/blocks/tabs/README.md',
  ];
  const drift = { behindBy: 3, truncated: false, ...classifyDrift(files) };
  assert.deepEqual(drift.shared, ['libs/c2/styles/styles.css']);
  assert.deepEqual(drift.blocks, { tabs: ['libs/c2/blocks/tabs/tabs.css'], caas: ['libs/blocks/caas/utils.js'] });
  assert.deepEqual(pageDriftFiles(drift, { blocks: ['tabs'] }), ['libs/c2/styles/styles.css', 'libs/c2/blocks/tabs/tabs.css']);
  assert.deepEqual(Object.keys(scopeDrift(drift, [{ blocks: ['tabs'] }]).blocks), ['tabs']);

  const blockOnly = { behindBy: 3, truncated: false, ...classifyDrift(['libs/c2/blocks/tabs/tabs.js']) };
  assert.deepEqual(pageDriftFiles(blockOnly, { blocks: ['bento'] }), []);
  assert.deepEqual(pageDriftFiles({ ...blockOnly, behindBy: 0 }, { blocks: ['tabs'] }), []);
  assert.equal(pageDriftFiles({ ...blockOnly, truncated: true }, { blocks: ['bento'] }).length, 1);
});

test('getDrift compares branch...baseline and degrades on errors', async () => {
  const cfg = { repo: REPO, baseline: 'stage' };
  let calledUrl;
  const ok = async (url) => {
    calledUrl = url;
    return { ok: true, status: 200, json: async () => ({ ahead_by: 65, files: [{ filename: 'libs/utils/utils.js' }] }) };
  };
  const d = await getDrift(cfg, 'rm-font', { fetchImpl: ok });
  assert.match(calledUrl, /compare\/rm-font\.\.\.stage$/);
  assert.equal(d.behindBy, 65);
  assert.deepEqual(d.shared, ['libs/utils/utils.js']);
  assert.match((await getDrift(cfg, 'x', { fetchImpl: fakeFetch(404) })).error, /HTTP 404/);
  assert.equal(await getDrift(cfg, 'local'), null);
  assert.equal(await getDrift({ baseline: 'stage' }, 'x'), null);
});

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

test('trimTransparentTail crops only unpainted bottom rows', () => {
  const p = PNG.sync.read(png(4, 10));
  p.data.fill(0, 4 * 4 * 7);
  assert.equal(trimTransparentTail(p).height, 7);
  const full = PNG.sync.read(png(4, 10));
  assert.equal(trimTransparentTail(full), full);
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
