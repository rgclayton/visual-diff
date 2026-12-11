# visual-diff

Visual regression diffs for Milo C2 blocks. Loads each example page from the
`stage` preview host (baseline) and from the branch's own preview host
(`https://<branch>--milo--adobecom.aem.live`, candidate) at mobile, tablet and
desktop widths, then pixel-diffs the screenshots and writes an HTML + JSON report.

> `?milolibs=` is ignored on Milo's own site—Milo always loads its own libs—so
> branch hosts are the default. Set `contentHost` to use `milolibs` mode for
> consumer sites (BACOM, CC, etc.).

**New here?** Read [docs/how-it-works.md](docs/how-it-works.md). It walks
through the architecture, explains why each piece exists, and ends with a recipe
and exercises for building similar tools.

## Quick start

```sh
npm install
npx playwright install chromium
node src/cli.js --branch <milo-branch>          # all pages, all viewports
node src/cli.js -b <branch> -p bento --viewports desktop
open out/<branch>-<timestamp>/index.html
```

Exit codes: `0` no changes · `1` visual changes · `2` errors.

**Which branch?** `--branch` is a branch on `adobecom/milo`, not a branch in this
repo. You can also pass a PR number (`7201`, `#7201`) or a PR URL, and the tool
looks up the PR's branch. The branch must be pushed to `adobecom/milo`; PRs from
forks are rejected. In the GitHub Action, leave "Use workflow from" on `main` and
enter the Milo branch or PR in the `branch` input.

Before capturing anything, the tool requests a code file (`codeProbePath`) from
both preview hosts. Content pages return 200 even for branches that don't exist,
so without this check a typo would quietly report "no changes."

**Stale branches.** The baseline is today's `stage`, so anything stage gained
after the branch was created also shows up as a diff. The tool asks the GitHub
compare API how far the branch is behind stage. When stage has changed shared
code or a tested page's block since then, that page's `changed` results are
marked **may include stage drift**, and the report lists the files. To get a
clean result, merge or rebase stage into the branch and rerun. Set
`GITHUB_TOKEN` locally to avoid API rate limits; the Action sets it automatically.

**Noise check:** `node src/cli.js -b stage` compares stage to itself and should
report 0 changes. Run it after changing stabilization or adding pages.

## Hosted reports

Each Action run publishes its report to https://rgclayton.github.io/visual-diff/
(index of the latest 20 runs), and the run summary links to it. The hosted copy
leaves out screenshots of unchanged shots to keep the site small; the full set
is still in the run's `visual-diff-report` artifact. The `gh-pages` branch is
force-pushed as a single commit on each publish, so old screenshots don't build
up in git history.

## Configuration (`config/pages.json`)

| Key | Purpose |
|---|---|
| `repo` | GitHub repo used to resolve PR numbers/URLs to branches (`adobecom/milo`) |
| `codeProbePath` | Code file requested from each branch host before capturing; a 404 means the branch doesn't exist |
| `driftSharedPaths` | Optional: path prefixes whose stage changes can affect every page (default in `src/core/drift.js`) |
| `hostTemplate` | Branch preview host, `{branch}` replaced (`.aem.live`; `.aem.page` is 401 headless). `--branch local` uses `localhost:6456` |
| `contentHost` | Optional: single content host + `?milolibs=<branch>` (consumer sites only) |
| `baseline` | Baseline branch (default `stage`) |
| `threshold` | Per-pixel color tolerance for pixelmatch (0–1) |
| `maxDiffRatio` | Fraction of changed pixels before a shot counts as `changed` |
| `shiftTolerance` | Neighbor radius (px) for ignoring sub-pixel edge noise; `0` disables. Hard edges that move by less than this radius are ignored too |
| `maskVideos` | Mask `<video>` (frames are nondeterministic; box geometry still compared) |
| `globalMask` | Selectors masked on every page (dynamic prices, promos) |
| `pages[]` | `id`, `path`, `blocks`, optional `actions`, `mask`, `threshold`, `maxDiffRatio`, `maskVideos`, `disabled` |

`actions` run before capture, e.g. `{ "click": ".faq summary", "first": true }`.

## Architecture

```
src/core/   pure library — run(config, options) → summary (no process/CLI concerns)
  run.js        orchestrates pages × viewports, writes report.json + index.html
  branch.js     PR number/URL → branch; preflight check that the branch host has code
  drift.js      how far the branch is behind stage; flags results stage changes could explain
  capture.js    Playwright page load + screenshot
  stabilize.js  freeze animations, prime lazy content, pause videos, wait for fonts/images
  diff.js       pixelmatch + shift-tolerant noise filter, size padding
  report.js     static HTML report
  publish.js    adds a report to the GitHub Pages site (latest 20 runs)
src/cli.js  thin CLI wrapper (args, exit codes)
.github/workflows/visual-diff.yml  thin CI wrapper (manual dispatch for now)
```

The CLI and the Action both call `run()`, so automatic PR runs only need a new
trigger plus a PR-comment step.

## Stabilization notes

Each of these caused a false "changed" result during the noise checks:

- **Parallel captures** starved image loads, so baseline and candidate are captured one after the other.
- **Lazy images** may not paint in full-page shots, so all images are forced to load eagerly and decode synchronously.
- **Deferred chrome** (the global footer logo) appears late, so stabilization waits for the DOM to go quiet and for the image count to stop changing.
- **Very tall full-page shots** (Bento desktop is about 13,000 px) sometimes dropped image rasters, so pages are captured in 2,000 px slices and stitched together. Each slice is recaptured until two consecutive shots match, because CI sometimes captures an image only partly painted at a slice edge.
- **Sub-pixel resampling** makes image edges differ slightly between loads. A changed pixel is ignored when it falls within the color range of the other image's neighbors, checked in both directions. The diff image paints those pixels orange, and `report.json` records `rawDiffPixels` (before filtering) alongside `diffPixels`.
- **Web fonts load lazily** per weight and style, so CI sometimes captured text in the fallback font. Every declared font face is now loaded before capture. Adobe Macs with Adobe Clean installed locally never use the web fonts, so this only showed on CI.
- **Video frames** decode nondeterministically, so videos are masked by default.
- **Measured page height can exceed the painted height** (on CI, 20–77 px), which leaves unpainted rows at the bottom. Trailing fully transparent rows are cropped from the stitched image.
- **`?milolibs=` is ignored on Milo's own site.** Use branch hosts.

Use `npm run flake -- <page-id> <viewport> [runs]` to check a page before trusting it.

## Roadmap

1. Manual runs and stabilization tuning (done)
2. Hosted reports on GitHub Pages (current)
3. PR comment: summary with thumbnails and a link to the hosted report
4. PR trigger: detect changed `libs/c2/blocks/<name>` → `--blocks`
5. axe accessibility pass on the same page loads

## Tests

```sh
npm test
```
