import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const pct = (r) => `${(r * 100).toFixed(3)}%`;

function driftBanner(summary) {
  const { drift, baseline, branch } = summary;
  if (drift?.error) return `<p class="warn">Could not check whether ${esc(branch)} is behind ${esc(baseline)}: ${esc(drift.error)}</p>`;
  if (!drift?.behindBy) return '';
  const files = [...drift.shared, ...Object.values(drift.blocks).flat()];
  return `<div class="warn"><p><b>${esc(branch)} is ${drift.behindBy} commits behind ${esc(baseline)}.</b>
  Changes marked “may include stage drift” could come from ${esc(baseline)}, not this branch.
  Merge or rebase ${esc(baseline)} into the branch and rerun for a clean result.</p>
  ${files.length ? `<details><summary>${files.length} relevant files changed on ${esc(baseline)}${drift.truncated ? ' (list truncated)' : ''}</summary>
  <ul>${files.map((f) => `<li><code>${esc(f)}</code></li>`).join('')}</ul></details>` : ''}</div>`;
}

function row(r, { sameImages = true } = {}) {
  const drift = r.driftSuspect ? ' <span class="drift">may include stage drift</span>' : '';
  const head = `<h2 class="${r.status}">${esc(r.id)} <span>${r.status}</span>${drift}</h2>
  <p><a href="${esc(r.baselineUrl)}">baseline</a> · <a href="${esc(r.candidateUrl)}">candidate</a></p>`;
  if (r.status === 'error') return `<section>${head}<pre>${esc(r.error)}</pre></section>`;
  if (r.status === 'same' && !sameImages) return `<section>${head}<p>${r.diffPixels} px (${pct(r.diffRatio)})</p></section>`;
  const size = r.sizeChanged
    ? ` · size ${r.baselineSize.width}×${r.baselineSize.height} → ${r.candidateSize.width}×${r.candidateSize.height}`
    : '';
  return `<section>${head}<p>${r.diffPixels} px (${pct(r.diffRatio)})${size}</p>
  <div class="grid">
    <figure><figcaption>Baseline</figcaption><img loading="lazy" src="${esc(r.id)}.baseline.png"></figure>
    <figure><figcaption>Candidate</figcaption><img loading="lazy" src="${esc(r.id)}.candidate.png"></figure>
    <figure><figcaption>Diff</figcaption><img loading="lazy" src="${esc(r.id)}.diff.png"></figure>
  </div></section>`;
}

// sameImages: false omits screenshots for unchanged shots (used for the hosted copy).
export async function writeHtmlReport(outDir, summary, { sameImages = true } = {}) {
  const order = { changed: 0, error: 1, same: 2 };
  const rows = [...summary.results].sort((a, b) => order[a.status] - order[b.status]);
  const { same, changed, error } = summary.counts;
  const html = `<!doctype html><html lang="en"><meta charset="utf-8">
<title>C2 visual diff: ${esc(summary.branch)}</title>
<style>
body{font:14px system-ui,sans-serif;margin:24px;color:#222}
.grid{display:grid;grid-template-columns:repeat(3,1fr);gap:12px;align-items:start}
img{width:100%;border:1px solid #ddd}figure{margin:0}
h2 span{font-size:12px;padding:2px 8px;border-radius:10px;background:#eee}
.changed span{background:#ffd7a8}h2 span.drift{background:#ffe97a}
.warn{background:#fff6d6;border:1px solid #e6c84f;padding:8px 12px;border-radius:6px}.error span{background:#ffb3b3}.same span{background:#c8f0c8}
section{border-top:1px solid #ddd;padding-top:12px;margin-top:24px}
</style>
<h1>C2 visual diff</h1>
<p><b>${esc(summary.baseline)}</b> vs <b>${esc(summary.branch)}</b>${summary.pr ? ` (PR #${esc(summary.pr)})` : ''} · ${esc(summary.createdAt)}${summary.runUrl ? ` · <a href="${esc(summary.runUrl)}">Action run</a>` : ''}</p>
<p>${changed} changed · ${error} errors · ${same} unchanged</p>
${driftBanner(summary)}
${rows.map((r) => row(r, { sameImages })).join('\n')}
</html>`;
  await writeFile(join(outDir, 'index.html'), html);
}
