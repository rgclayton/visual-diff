import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdtemp, mkdir, readdir, readFile, rm, writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { publishReport } from '../src/core/publish.js';

async function makeReport(dir, createdAt) {
  await mkdir(dir, { recursive: true });
  const results = [
    { id: 'a--mobile', status: 'changed', diffPixels: 5, diffRatio: 0.1 },
    { id: 'b--mobile', status: 'same', diffPixels: 0, diffRatio: 0 },
  ];
  const summary = {
    branch: 'x', baseline: 'stage', createdAt, counts: { same: 1, changed: 1, error: 0 }, results,
  };
  await writeFile(join(dir, 'report.json'), JSON.stringify(summary));
  for (const r of results) {
    for (const kind of ['baseline', 'candidate', 'diff']) await writeFile(join(dir, `${r.id}.${kind}.png`), '');
  }
}

test('publishReport drops unchanged screenshots and keeps the newest runs', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'visual-diff-pub-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const site = join(root, 'site');

  for (const [id, day] of [['1', '01'], ['2', '02'], ['3', '03']]) {
    const rep = join(root, `rep${id}`);
    await makeReport(rep, `2026-12-${day}T00:00:00Z`);
    await publishReport({ reportDir: rep, siteDir: site, runId: id, keep: 2 });
  }

  assert.deepEqual((await readdir(join(site, 'runs'))).sort(), ['2', '3']);
  const files = await readdir(join(site, 'runs', '3'));
  assert.ok(files.includes('a--mobile.diff.png'));
  assert.ok(!files.some((f) => f.startsWith('b--mobile')));
  assert.doesNotMatch(await readFile(join(site, 'runs', '3', 'index.html'), 'utf8'), /b--mobile\.baseline\.png/);
  assert.match(await readFile(join(site, 'index.html'), 'utf8'), /runs\/3\/[\s\S]*runs\/2\//);
});
