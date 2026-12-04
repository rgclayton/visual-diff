#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { run } from './core/run.js';
import { resolveBranch } from './core/branch.js';

const HELP = `Usage: visual-diff --branch <milo-branch | PR number | PR URL> [options]

  --branch, -b    Milo branch, PR number/URL, or "local", compared against stage
  --pages, -p     Comma-separated page ids from the config
  --blocks        Comma-separated block names (runs pages using them)
  --viewports     Comma-separated viewport names (default: all)
  --config, -c    Config path (default: config/pages.json)
  --out, -o       Output directory (default: out/<branch>-<timestamp>)

Exit codes: 0 no changes, 1 visual changes, 2 errors.`;

const list = (v) => (v ? v.split(',').map((s) => s.trim()).filter(Boolean) : undefined);

const { values } = parseArgs({
  options: {
    branch: { type: 'string', short: 'b' },
    pages: { type: 'string', short: 'p' },
    blocks: { type: 'string' },
    viewports: { type: 'string' },
    config: { type: 'string', short: 'c', default: 'config/pages.json' },
    out: { type: 'string', short: 'o' },
    help: { type: 'boolean', short: 'h' },
  },
});

if (values.help || !values.branch) {
  console.log(HELP);
  process.exit(values.help ? 0 : 2);
}

const config = JSON.parse(await readFile(resolve(values.config), 'utf8'));
const stamp = new Date().toISOString().replace(/[:.]/g, '-');

try {
  const { branch, pr } = await resolveBranch(values.branch, {
    repo: config.repo ?? 'adobecom/milo',
    token: process.env.GITHUB_TOKEN,
  });
  if (pr) console.log(`PR #${pr} → branch ${branch}`);
  const outDir = resolve(values.out ?? `out/${branch.replace(/[^\w-]/g, '_')}-${stamp}`);
  const summary = await run(config, {
    branch,
    pr,
    only: list(values.pages),
    blocks: list(values.blocks),
    viewports: list(values.viewports),
    outDir,
    token: process.env.GITHUB_TOKEN,
    log: (m) => console.log(m),
  });
  const { same, changed, error } = summary.counts;
  console.log(`\n${changed} changed · ${error} errors · ${same} unchanged`);
  if (summary.counts.driftSuspect) {
    console.log(`⚠ ${summary.counts.driftSuspect} changed may include stage drift; update the branch from ${summary.baseline} and rerun.`);
  }
  console.log(`Report: ${outDir}/index.html`);
  process.exit(error ? 2 : changed ? 1 : 0);
} catch (err) {
  console.error(err.message);
  process.exit(2);
}
