import {
  cp, mkdir, readdir, readFile, rm, writeFile,
} from 'node:fs/promises';
import { join } from 'node:path';
import { writeHtmlReport } from './report.js';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

// Copies a report into <siteDir>/runs/<runId>/ without screenshots of unchanged
// shots, keeps the newest `keep` runs and rebuilds the site index.
export async function publishReport({ reportDir, siteDir, runId, keep = 20, runUrl }) {
  const summary = JSON.parse(await readFile(join(reportDir, 'report.json'), 'utf8'));
  const dest = join(siteDir, 'runs', String(runId));
  await rm(dest, { recursive: true, force: true });
  await mkdir(dest, { recursive: true });
  const sameIds = new Set(summary.results.filter((r) => r.status === 'same').map((r) => r.id));
  const files = await readdir(reportDir);
  await Promise.all(files
    .filter((f) => f !== 'index.html' && !(f.endsWith('.png') && sameIds.has(f.split('.')[0])))
    .map((f) => cp(join(reportDir, f), join(dest, f), { recursive: true })));
  await writeHtmlReport(dest, { ...summary, ...(runUrl ? { runUrl } : {}) }, { sameImages: false });

  const runs = [];
  for (const id of await readdir(join(siteDir, 'runs'))) {
    try {
      const r = JSON.parse(await readFile(join(siteDir, 'runs', id, 'report.json'), 'utf8'));
      runs.push({ id, ...r });
    } catch {
      // Not a report folder; removed below.
      runs.push({ id, createdAt: '' });
    }
  }
  runs.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const kept = runs.filter((r) => r.counts).slice(0, keep);
  const keptIds = new Set(kept.map((r) => r.id));
  await Promise.all(runs.filter((r) => !keptIds.has(r.id))
    .map((r) => rm(join(siteDir, 'runs', r.id), { recursive: true, force: true })));

  const rowsHtml = kept.map((r) => `<tr><td><a href="runs/${esc(r.id)}/">${esc(r.branch)}${r.pr ? ` (PR #${esc(r.pr)})` : ''}</a></td>
<td>${r.counts.changed}</td><td>${r.counts.error}</td><td>${r.counts.same}</td><td>${esc(r.createdAt.slice(0, 16).replace('T', ' '))} UTC</td></tr>`).join('\n');
  await writeFile(join(siteDir, 'index.html'), `<!doctype html><html lang="en"><meta charset="utf-8">
<title>Visual diff reports</title>
<style>body{font:14px system-ui,sans-serif;margin:24px;color:#222}td,th{padding:4px 12px;text-align:left;border-bottom:1px solid #ddd}</style>
<h1>Visual diff reports</h1>
<p>Latest ${kept.length} runs (stage vs branch).</p>
<table><tr><th>Branch</th><th>Changed</th><th>Errors</th><th>Unchanged</th><th>Run</th></tr>
${rowsHtml}
</table></html>`);
  await writeFile(join(siteDir, '.nojekyll'), '');
  return { path: `runs/${runId}/`, kept: kept.length };
}
