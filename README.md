# c2-visual-diff

Visual regression diffs for Milo C2 blocks. Loads each example page from the
`stage` preview host (baseline) and from the branch's own preview host
(`https://<branch>--milo--adobecom.aem.live`, candidate) at mobile, tablet and
desktop widths, then pixel-diffs the screenshots and writes an HTML + JSON report.

> `?milolibs=` is ignored on Milo's own site—Milo always loads its own libs—so
> branch hosts are the default. Set `contentHost` to use `milolibs` mode for
> consumer sites (BACOM, CC, etc.).

## Quick start

```sh
npm install
npx playwright install chromium
node src/cli.js --branch <milo-branch>          # all pages, all viewports
node src/cli.js -b <branch> -p bento --viewports desktop
open out/<branch>-<timestamp>/index.html
```

Exit codes: `0` no changes · `1` visual changes · `2` errors.

**Noise check:** `node src/cli.js -b stage` compares stage to itself and should
report 0 changes. Run it after changing stabilization or adding pages.

## Configuration (`config/pages.json`)

| Key | Purpose |
|---|---|
| `hostTemplate` | Branch preview host, `{branch}` replaced (`.aem.live`; `.aem.page` is 401 headless). `--branch local` uses `localhost:6456` |
| `contentHost` | Optional: single content host + `?milolibs=<branch>` (consumer sites only) |
| `baseline` | Baseline branch (default `stage`) |
| `threshold` | Per-pixel color tolerance for pixelmatch (0–1) |
| `maxDiffRatio` | Fraction of changed pixels before a shot counts as `changed` |
| `maskVideos` | Mask `<video>` (frames are nondeterministic; box geometry still compared) |
| `globalMask` | Selectors masked on every page (dynamic prices, promos) |
| `pages[]` | `id`, `path`, `blocks`, optional `actions`, `mask`, `threshold`, `maxDiffRatio`, `maskVideos`, `disabled` |

`actions` run before capture, e.g. `{ "click": ".faq summary", "first": true }`.

## Architecture

```
src/core/   pure library — run(config, options) → summary (no process/CLI concerns)
  run.js        orchestrates pages × viewports, writes report.json + index.html
  capture.js    Playwright page load + screenshot
  stabilize.js  freeze animations, prime lazy content, pause videos, wait for fonts/images
  diff.js       pixelmatch with size padding
  report.js     static HTML report
src/cli.js  thin CLI wrapper (args, exit codes)
.github/workflows/visual-diff.yml  thin CI wrapper (manual dispatch for now)
```

The CLI and the Action both call `run()`, so automatic PR runs only need a new
trigger plus a PR-comment step.

## Roadmap

1. Manual runs and stabilization tuning (current)
2. PR trigger: detect changed `libs/c2/blocks/<name>` → `--blocks`, post PR comment
3. Hosted reports (GitHub Pages), axe accessibility pass on the same loads

## Tests

```sh
npm test
```
