import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { run } from '../src/core/run.js';

// Serves a different page per branch via *.localhost subdomains (Chromium resolves them to loopback).
const PAGES = {
  stage: '<h1 style="color:#000">Card</h1><div style="width:200px;height:100px;background:#06c"></div>',
  same: '<h1 style="color:#000">Card</h1><div style="width:200px;height:100px;background:#06c"></div>',
  changed: '<h1 style="color:#000">Card</h1><div style="width:200px;height:100px;background:#c00"></div>',
};

test('run() reports same for identical branches and changed for visual edits', async (t) => {
  const server = createServer((req, res) => {
    const branch = req.headers.host.split('.')[0];
    res.writeHead(PAGES[branch] ? 200 : 404, { 'content-type': 'text/html' });
    res.end(`<!doctype html><body style="margin:0;font:16px sans-serif">${PAGES[branch] ?? ''}</body>`);
  });
  await new Promise((r) => { server.listen(0, '127.0.0.1', r); });
  const outDir = await mkdtemp(join(tmpdir(), 'visual-diff-'));
  t.after(async () => {
    server.close();
    await rm(outDir, { recursive: true, force: true });
  });

  const config = {
    hostTemplate: `http://{branch}.localhost:${server.address().port}`,
    codeProbePath: '/',
    baseline: 'stage',
    threshold: 0.1,
    maxDiffRatio: 0.001,
    viewports: { small: { width: 400, height: 300 } },
    pages: [{ id: 'card', path: '/' }],
  };

  const same = await run(config, { branch: 'same', outDir: join(outDir, 'same') });
  assert.equal(same.results[0].status, 'same');

  const changed = await run(config, { branch: 'changed', outDir: join(outDir, 'changed') });
  assert.equal(changed.results[0].status, 'changed');
  assert.ok(changed.results[0].diffPixels >= 200 * 100);

  await assert.rejects(
    run(config, { branch: 'missing', outDir: join(outDir, 'missing') }),
    /No code found for branch "missing"/,
  );
});
