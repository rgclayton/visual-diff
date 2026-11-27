import { buildUrl } from './urls.js';

const PR_URL = /^https?:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)/i;

// Returns a PR number for "7201", "#7201" or a PR URL; null for a plain branch name.
export function parsePrRef(input, repo) {
  const s = input.trim();
  const url = s.match(PR_URL);
  if (url) {
    if (url[1].toLowerCase() !== repo.toLowerCase()) {
      throw new Error(`PR belongs to ${url[1]}, expected ${repo}`);
    }
    return Number(url[2]);
  }
  const num = s.match(/^#?(\d+)$/);
  return num ? Number(num[1]) : null;
}

// Turns a branch name, PR number or PR URL into { branch, pr? }.
export async function resolveBranch(input, { repo, token, fetchImpl = fetch } = {}) {
  const pr = parsePrRef(input, repo);
  if (pr === null) return { branch: input.trim() };
  const res = await fetchImpl(`https://api.github.com/repos/${repo}/pulls/${pr}`, {
    headers: {
      accept: 'application/vnd.github+json',
      'user-agent': 'c2-visual-diff',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
  });
  if (!res.ok) throw new Error(`Could not look up ${repo}#${pr} (HTTP ${res.status})`);
  const data = await res.json();
  const headRepo = data.head?.repo?.full_name;
  if (headRepo?.toLowerCase() !== repo.toLowerCase()) {
    throw new Error(`${repo}#${pr} comes from ${headRepo ?? 'a deleted fork'}; only ${repo} branches have preview hosts`);
  }
  return { branch: data.head.ref, pr };
}

// Content pages return 200 for any branch name (content comes from DA), so probe a
// code file, which 404s when the branch doesn't exist.
export async function checkBranchHost(config, branch, fetchImpl = fetch) {
  if (!config.codeProbePath || config.contentHost) return;
  const url = buildUrl(config, config.codeProbePath, branch);
  let res;
  try {
    res = await fetchImpl(url);
  } catch (err) {
    throw new Error(`Cannot reach ${url}: ${err.message}`);
  }
  await res.body?.cancel();
  if (res.status >= 400) {
    throw new Error(`No code found for branch "${branch}" (${url} → HTTP ${res.status}). `
      + `Check the branch name and that it is pushed to ${config.repo ?? 'the repo'}.`);
  }
}
