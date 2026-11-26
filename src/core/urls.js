// AEM preview hosts lowercase branch names and replace unsupported characters with "-".
export function hostSafeBranch(branch) {
  return branch.toLowerCase().replace(/[^a-z0-9-]/g, '-');
}

// Default: each branch's own preview host. Optional contentHost: one host, code
// switched via ?milolibs= (only works on consumer sites, not on Milo itself).
export function buildUrl(config, path, branch) {
  if (config.contentHost) {
    const url = new URL(path, config.contentHost);
    if (branch && branch !== 'main') url.searchParams.set('milolibs', branch);
    return url.toString();
  }
  const host = branch === 'local'
    ? 'http://localhost:6456'
    : config.hostTemplate.replace('{branch}', hostSafeBranch(branch));
  return new URL(path, host).toString();
}

export function selectPages(pages, { only, blocks } = {}) {
  return pages.filter((p) => {
    if (p.disabled) return false;
    if (only?.length && !only.includes(p.id)) return false;
    if (blocks?.length && !p.blocks?.some((b) => blocks.includes(b))) return false;
    return true;
  });
}

// Video frames decode nondeterministically; masks keep the box so layout shifts still show.
export function pageMask(config, pageCfg) {
  return [
    ...(config.globalMask ?? []),
    ...(pageCfg.mask ?? []),
    ...((pageCfg.maskVideos ?? config.maskVideos) ? ['video'] : []),
  ];
}
