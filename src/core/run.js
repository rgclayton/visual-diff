import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { buildUrl, pageMask, selectPages } from './urls.js';
import { capture } from './capture.js';
import { diffPngs } from './diff.js';
import { writeHtmlReport } from './report.js';
import { checkBranchHost } from './branch.js';
import { getDrift, pageDriftFiles, scopeDrift } from './drift.js';

// Pure entry point shared by the CLI and CI; returns a JSON-serializable summary.
export async function run(config, {
  branch, pr, only, blocks, viewports, outDir, token, fetchImpl, log = () => {},
}) {
  if (!branch) throw new Error('branch is required');
  const pages = selectPages(config.pages, { only, blocks });
  if (!pages.length) throw new Error('No pages selected');
  const vpNames = viewports?.length ? viewports : Object.keys(config.viewports);
  await checkBranchHost(config, config.baseline);
  await checkBranchHost(config, branch);
  // The baseline is the current stage, so stage changes the branch lacks show up as diffs.
  const drift = scopeDrift(await getDrift(config, branch, { token, fetchImpl }), pages);
  if (drift?.error) log(`⚠ Could not check drift: ${drift.error}`);
  else if (drift?.behindBy) {
    log(`⚠ ${branch} is ${drift.behindBy} commits behind ${config.baseline}; changes on affected pages may come from ${config.baseline}, not the branch.`);
  }

  await mkdir(outDir, { recursive: true });
  const browser = await chromium.launch();
  const results = [];
  try {
    for (const pageCfg of pages) {
      for (const vp of vpNames) {
        const id = `${pageCfg.id}--${vp}`;
        const viewport = config.viewports[vp];
        const mask = pageMask(config, pageCfg);
        const baselineUrl = buildUrl(config, pageCfg.path, config.baseline);
        const candidateUrl = buildUrl(config, pageCfg.path, branch);
        log(`• ${id}`);
        try {
          const opts = { viewport, mask, actions: pageCfg.actions };
          // Sequential captures avoid parallel pages starving each other's image loads.
          const base = await capture(browser, { ...opts, url: baselineUrl });
          const cand = await capture(browser, { ...opts, url: candidateUrl });
          const d = diffPngs(base, cand, {
            threshold: pageCfg.threshold ?? config.threshold,
            shiftTolerance: pageCfg.shiftTolerance ?? config.shiftTolerance,
          });
          const maxRatio = pageCfg.maxDiffRatio ?? config.maxDiffRatio;
          await Promise.all([
            writeFile(join(outDir, `${id}.baseline.png`), base),
            writeFile(join(outDir, `${id}.candidate.png`), cand),
            writeFile(join(outDir, `${id}.diff.png`), d.diffPng),
          ]);
          const status = d.diffRatio > maxRatio || d.sizeChanged ? 'changed' : 'same';
          const driftFiles = status === 'changed' ? pageDriftFiles(drift, pageCfg) : [];
          results.push({
            id,
            page: pageCfg.id,
            viewport: vp,
            baselineUrl,
            candidateUrl,
            status,
            ...(driftFiles.length ? { driftSuspect: true, driftFiles } : {}),
            diffPixels: d.diffPixels,
            rawDiffPixels: d.rawDiffPixels,
            diffRatio: d.diffRatio,
            sizeChanged: d.sizeChanged,
            baselineSize: d.baselineSize,
            candidateSize: d.candidateSize,
          });
        } catch (err) {
          results.push({ id, page: pageCfg.id, viewport: vp, baselineUrl, candidateUrl, status: 'error', error: err.message });
        }
        log(`  → ${results.at(-1).status}${results.at(-1).driftSuspect ? ' (may include stage drift)' : ''}`);
      }
    }
  } finally {
    await browser.close();
  }

  const summary = {
    branch,
    ...(pr ? { pr } : {}),
    baseline: config.baseline,
    ...(drift ? { drift } : {}),
    createdAt: new Date().toISOString(),
    counts: {
      same: results.filter((r) => r.status === 'same').length,
      changed: results.filter((r) => r.status === 'changed').length,
      driftSuspect: results.filter((r) => r.driftSuspect).length,
      error: results.filter((r) => r.status === 'error').length,
    },
    results,
  };
  await writeFile(join(outDir, 'report.json'), JSON.stringify(summary, null, 2));
  await writeHtmlReport(outDir, summary);
  return summary;
}
