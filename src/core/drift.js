// Files every page loads; a stage change here can affect any page.
export const DEFAULT_SHARED_PATHS = [
  'libs/utils/',
  'libs/styles/',
  'libs/c2/styles/',
  'libs/c2/utils/',
  'libs/c2/scroll-animations.js',
  'libs/c2/blocks/global-navigation/',
  'libs/c2/blocks/global-footer/',
];

// The compare API returns at most 300 files; beyond that the list is incomplete.
const COMPARE_FILE_LIMIT = 300;
const BLOCK_PATH = /^libs\/(?:c2\/)?blocks\/([^/]+)\//;

// Splits stage-side changed files into shared files and files per block.
export function classifyDrift(files, sharedPaths = DEFAULT_SHARED_PATHS) {
  const shared = [];
  const blocks = {};
  for (const f of files) {
    if (f.endsWith('.md')) continue;
    if (sharedPaths.some((p) => f.startsWith(p))) {
      shared.push(f);
      continue;
    }
    const m = f.match(BLOCK_PATH);
    if (m) (blocks[m[1]] ??= []).push(f);
  }
  return { shared, blocks };
}

// Keeps only the block entries for the pages being tested.
export function scopeDrift(drift, pages) {
  if (!drift?.blocks) return drift;
  const names = new Set(pages.flatMap((p) => p.blocks ?? []));
  const blocks = Object.fromEntries(Object.entries(drift.blocks).filter(([b]) => names.has(b)));
  return { ...drift, blocks };
}

// Drifted files that could change this page's rendering (empty when none).
export function pageDriftFiles(drift, pageCfg) {
  if (!drift?.behindBy) return [];
  if (drift.truncated) return ['(file list truncated; any page may be affected)'];
  return [
    ...drift.shared,
    ...(pageCfg.blocks ?? []).flatMap((b) => drift.blocks[b] ?? []),
  ];
}

// Commits and files on the baseline since the branch split off. Returns null when not
// applicable (local, consumer-site mode, no repo), or { error } when the lookup fails.
export async function getDrift(config, branch, { token, fetchImpl = fetch } = {}) {
  const { repo, baseline } = config;
  if (!repo || config.contentHost || branch === 'local' || branch === baseline) return null;
  const url = `https://api.github.com/repos/${repo}/compare/${encodeURIComponent(branch)}...${encodeURIComponent(baseline)}`;
  try {
    const res = await fetchImpl(url, {
      headers: {
        accept: 'application/vnd.github+json',
        'user-agent': 'c2-visual-diff',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
    });
    if (!res.ok) return { error: `compare ${branch}...${baseline} failed (HTTP ${res.status})` };
    const data = await res.json();
    const files = (data.files ?? []).map((f) => f.filename);
    return {
      behindBy: data.ahead_by,
      truncated: files.length >= COMPARE_FILE_LIMIT,
      ...classifyDrift(files, config.driftSharedPaths ?? DEFAULT_SHARED_PATHS),
    };
  } catch (err) {
    return { error: `compare ${branch}...${baseline} failed: ${err.message}` };
  }
}
