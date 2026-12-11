#!/usr/bin/env node
// Adds a report to a GitHub Pages checkout. Used by the Action.
// Usage: node scripts/publish-pages.mjs <reportDir> <siteDir> <runId> [runUrl]
import { publishReport } from '../src/core/publish.js';

const [reportDir, siteDir, runId, runUrl] = process.argv.slice(2);
if (!reportDir || !siteDir || !runId) {
  console.error('Usage: node scripts/publish-pages.mjs <reportDir> <siteDir> <runId> [runUrl]');
  process.exit(2);
}
const { path, kept } = await publishReport({ reportDir, siteDir, runId, runUrl });
console.log(`Published ${path} (${kept} runs kept)`);
