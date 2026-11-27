import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const pct = (r) => `${(r * 100).toFixed(3)}%`;

function row(r) {
  const head = `<h2 class="${r.status}">${esc(r.id)} <span>${r.status}</span></h2>
  <p><a href="${esc(r.baselineUrl)}">baseline</a> · <a href="${esc(r.candidateUrl)}">candidate</a></p>`;
  if (r.status === 'error') return `<section>${head}<pre>${esc(r.error)}</pre></section>`;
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

export async function writeHtmlReport(outDir, summary) {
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
.changed span{background:#ffd7a8}.error span{background:#ffb3b3}.same span{background:#c8f0c8}
section{border-top:1px solid #ddd;padding-top:12px;margin-top:24px}
</style>
<h1>C2 visual diff</h1>
<p><b>${esc(summary.baseline)}</b> vs <b>${esc(summary.branch)}</b>${summary.pr ? ` (PR #${esc(summary.pr)})` : ''} · ${esc(summary.createdAt)}</p>
<p>${changed} changed · ${error} errors · ${same} unchanged</p>
${rows.map(row).join('\n')}
</html>`;
  await writeFile(join(outDir, 'index.html'), html);
}
