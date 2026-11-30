# How c2-visual-diff works (and how to build one yourself)

This guide explains **why** each part exists, **how** it works, and **what went
wrong along the way**. Read it top to bottom once. Then use the last section as
a recipe for architecting similar tools.

---

## 1. The problem, in one sentence

> "Did my branch change how C2 pages *look* compared to stage?"

Answering that by hand means opening many pages at several screen sizes and
eyeballing them. It's slow, and small regressions slip through. A computer can
do it reliably if we do three things:

1. **Take screenshots** of the same page from two places (stage and the branch).
2. **Compare them pixel by pixel.**
3. **Report** what changed, where, and by how much.

That's the whole idea. Everything else in the code exists to make those three
steps **trustworthy**.

---

## 2. The big picture

```
                     config/pages.json
                (which pages, sizes, masks)
                            │
  You ──► CLI (src/cli.js) ─┤
                            ├──► run()  (src/core/run.js)
  GitHub ► Action (.yml) ───┘        │
                                     │  for each page × viewport:
                                     │
                     ┌───────────────┼────────────────┐
                     ▼               ▼                ▼
               buildUrl()       capture()        diffPngs()
               (urls.js)       (capture.js)       (diff.js)
             stage URL +     open browser,      compare two PNGs,
             branch URL      stabilize, shoot   count changed pixels
                                     │
                                     ▼
                          report.json + index.html
                               (report.js)
```

### The most important design decision

**`run()` doesn't know who called it.** The CLI and the GitHub Action are thin
"wrappers" that:

1. turn their input (terminal flags or Action inputs) into options,
2. call `run(config, options)`,
3. turn the result into output (exit code, summary table).

This pattern is often called **"functional core, imperative shell"** or
**"ports and adapters."** Why it matters:

- **Adding new triggers is cheap.** A future "run on every PR" trigger is just
  another wrapper. The core doesn't change.
- **Testing is easy.** Tests call `run()` directly. No terminal, no GitHub.
- **Reasoning is easy.** The core takes data in and returns data out.

> 💡 **Takeaway:** When you build a tool you might later automate, put all real
> logic in a library function first. CLIs, Actions, bots and UIs are just
> different front doors.

---

## 3. Walking through a run

Let's follow `node src/cli.js -b my-branch -p bento --viewports desktop`.

### Step 1: The CLI parses arguments (`src/cli.js`)

It uses Node's built-in `parseArgs`, so no extra library is needed. It reads the
config file, picks an output folder, and calls `run()`.

When `run()` finishes, the CLI picks an **exit code**:

| Code | Meaning |
|---|---|
| `0` | No visual changes |
| `1` | Visual changes found |
| `2` | Something broke (page 404, crash, bad input) |

Exit codes are how programs talk to other programs. CI systems, shell scripts
and git hooks all read them. Keeping "changed" (1) separate from "broken" (2)
means automation can treat them differently. For example, "comment on the PR"
vs. "fail the build."

### Step 2: Resolve the branch, pick pages and build URLs (`src/core/branch.js`, `src/core/urls.js`)

`selectPages()` filters the config by `--pages` / `--blocks` and skips anything
marked `disabled`.

`buildUrl()` turns a branch name into a website address:

```
hostTemplate: https://{branch}--milo--adobecom.aem.live
branch "MWPW-123_fix" → "mwpw-123-fix" → https://mwpw-123-fix--milo--adobecom.aem.live/...
```

AEM preview hosts only allow lowercase letters, numbers and `-`, so
`hostSafeBranch()` converts the name.

**Before that, `src/core/branch.js` cleans up the input:**

- `resolveBranch()` accepts a branch name, a PR number or a PR URL. For a PR it
  asks the GitHub API (`/repos/adobecom/milo/pulls/<n>`) for the PR's branch,
  and rejects PRs from forks because they have no Milo preview host.
- `checkBranchHost()` runs at the start of `run()` and requests
  `/libs/utils/utils.js` from both hosts. This matters because **content pages
  return 200 for any branch name**, even one that doesn't exist (the content
  comes from DA, not git). Only code files 404. Without this check, a typo in
  the branch name would compare stage with stage and say "no changes."
- `getDrift()` (`src/core/drift.js`) asks the GitHub compare API
  (`/compare/<branch>...stage`) how many commits the branch is **behind**
  stage and which files stage changed since the branch split off. Files under
  shared paths (`libs/utils/`, `libs/c2/styles/`, global nav/footer…) can affect
  every page; files under `libs/c2/blocks/<name>/` only affect pages that list
  that block. A `changed` result on an affected page gets `driftSuspect: true`
  and the files that explain it.

> 🧠 **Lesson learned:** PR #7182's only visual change was behind a
> `max-height: 400px` media query that none of our viewports match, yet Bento
> and Tabs came back "changed." The branch was 65 commits behind stage, and
> stage had changed `tabs.css` and the shared C2 styles. The baseline is
> *today's* stage, so **anything stage gained since the branch was created
> looks like the PR's change.** Preview hosts exist per branch, not per commit,
> so we can't screenshot the branch's original base. Instead, the tool flags
> the risk and tells the author to update the branch.

> 🧠 **Lesson learned (from real testing):** Pasting a PR URL into the branch
> box produced 12 confusing 404 errors. Instead of documenting "don't do that,"
> we made the tool accept it. **When users make the same mistake, change the
> tool, not the instructions.** While fixing it we found the more dangerous
> silent case above. Failing early with one clear message beats 12 errors, or
> a false pass.

> 🧠 **Lesson learned:** We first used `?milolibs=<branch>` on stage. Every
> result came back "no change," which looked like a pass. It was actually
> broken. Milo **ignores** `milolibs` on its own site. We only found out by
> watching the browser's network requests and noticing `/libs/` always came
> from stage. **A test that always passes is suspicious.** Always prove your
> tool can detect a real change (see the end-to-end test in section 6).

### Step 3: Capture a screenshot (`src/core/capture.js`)

For each URL:

1. **Open a fresh browser context** (like a new incognito window) with a fixed
   viewport, `reducedMotion: 'reduce'`, and `deviceScaleFactor: 1`. A fresh
   context means no cookies or cache leak between captures.
2. **Navigate** and check the HTTP status. A 404 becomes an `error` result
   instead of a screenshot of a "not found" page that would "diff" weirdly.
3. **Stabilize** the page (next step).
4. **Run actions**, such as clicking the first FAQ item, then stabilize again.
5. **Screenshot in slices.** Instead of one giant image, take 2,000 px tall
   strips and stitch them together with `pngjs`.
6. **Mask** dynamic regions (videos, prices, promos). Playwright paints them
   solid magenta, so they're always identical but keep their size.

> 🧠 **Why slices?** Bento desktop is about 13,000 px tall. In one giant
> capture, Chromium sometimes dropped images, leaving blank boxes. That's a
> false "change." Smaller strips render reliably.

### Step 4: Stabilize (`src/core/stabilize.js`): the hard part

A web page is never truly "done." Images lazy-load, fonts swap, videos play,
animations run, and scripts add content late. If baseline and candidate are
captured at slightly different moments, they differ even when the code is the
same. That's a **flaky** test.

`stabilize()` makes the page boring and predictable:

| Problem | Fix |
|---|---|
| CSS animations/transitions mid-frame | Inject CSS setting all durations to `0s` |
| Lazy images not loaded off-screen | Scroll through the whole page first (`primeLazyContent`) |
| Footer/global chrome loads last | Pause 1 s at the bottom of the page |
| Scripts still adding DOM | `waitForDomQuiet`: a `MutationObserver` waits for 750 ms of no changes |
| Images loaded but not painted | Force `loading=eager`, `decoding=sync`, await `img.decode()` |
| New images appear after waiting | Repeat the image wait until the count stops changing (max 3 passes) |
| Videos at random frames | Pause, seek to `0`, wait for a frame (and mask them anyway) |
| Something never finishes loading | **Every wait has a timeout cap**, so one broken image can't hang the run |

> 💡 **Takeaway:** Waits should have a *condition* ("until images decoded")
> **and** a *ceiling* ("but no longer than 10 s"). Condition-only waits hang;
> ceiling-only waits (`sleep 5`) are slow *and* still flaky.

### Step 5: Compare (`src/core/diff.js`)

1. **Pad** both PNGs to the same size. If the branch made the page taller, the
   extra area counts as a difference, and `sizeChanged` is flagged.
2. **`pixelmatch`** compares each pixel using a perceptual color distance
   (`threshold: 0.1`). Different pixels are painted **red** in a diff image.
3. **Shift-tolerant filter** (our addition). Browsers sometimes render an image
   at a fractional position (e.g. x = 100.4 px). Edge pixels then blend slightly
   differently between loads, which creates thousands of fake "changes" along
   edges.

   For each red pixel we ask: *"Is this pixel's color within the range of its
   3×3 neighbors in the other image?"* We check **both directions** (A vs B's
   neighbors **and** B vs A's neighbors).

   - If yes both ways → it's resampling noise → paint it **orange**, don't count it.
   - If no → it's a real change → keep it **red**, count it.

   Why both directions? A thin line that disappears passes the check one way
   but fails the other. One-way checking would hide real regressions.

4. Return counts: `rawDiffPixels` (before filter), `diffPixels` (after), and
   `diffRatio = diffPixels / totalPixels`.

### Step 6: Decide and report (`src/core/run.js`, `report.js`)

```
status = diffRatio > maxDiffRatio (0.001 = 0.1%)  OR  size changed
           ? "changed" : "same"
```

Every shot writes `*.baseline.png`, `*.candidate.png`, `*.diff.png`.
Then `report.json` (for machines) and `index.html` (for humans) are written.

> 💡 **Takeaway:** Always produce **both** a machine-readable output (JSON) and
> a human-readable one (HTML). Today you read the HTML. Tomorrow a PR bot reads
> the JSON.

---

## 4. Configuration over code (`config/pages.json`)

Pages, viewports, thresholds and masks live in JSON, not in JavaScript.

```json
{
  "id": "faq-open",
  "path": "/docs/authoring/c2/examples/faq",
  "blocks": ["faq"],
  "actions": [{ "click": ".faq details summary", "first": true }]
}
```

- Adding a page = adding an object. No code change.
- `blocks` is a tag, so `--blocks faq` runs only pages using FAQ. This is the
  hook for future automation: *"PR touched `libs/c2/blocks/faq/` → run
  `--blocks faq`."*
- Global defaults (`threshold`, `maxDiffRatio`, `maskVideos`) can be overridden
  per page with `pageCfg.x ?? config.x`.

---

## 5. The GitHub Action (`.github/workflows/visual-diff.yml`)

A GitHub Action is just "run these shell commands on a fresh Linux machine when
something happens." Line by line:

```yaml
on:
  workflow_dispatch:        # "Run workflow" button in the Actions tab
    inputs: branch, pages, viewports
```

`workflow_dispatch` = manual trigger with a form. Later we can add
`pull_request:` as a second trigger.

```yaml
steps:
  - uses: actions/checkout@v4          # copy this repo onto the machine
  - uses: actions/setup-node@v4        # install Node 22 (+ cache npm)
  - run: npm ci                        # install exact versions from package-lock
  - run: npx playwright install --with-deps chromium   # browser + Linux libs
```

`npm ci` (not `npm install`) installs exactly what's in the lockfile. That
makes CI reproducible.

```yaml
  - name: Run diff
    continue-on-error: true
    env:
      BRANCH: ${{ inputs.branch }}
    run: node src/cli.js --branch "$BRANCH" --out out/report
```

Two important details:

- **`continue-on-error: true`.** Exit code 1 ("changed") would normally stop
  the job. We still want the summary and the report upload to run.
- **Inputs go through `env:`, never directly into the script.** If you wrote
  `run: node src/cli.js --branch ${{ inputs.branch }}`, GitHub pastes the text
  into the shell *before* running it. A branch named `x; rm -rf /` would
  execute. Passing it as an environment variable keeps it as plain data.
  This is **shell injection**, the #1 security mistake in Actions.

```yaml
  - name: Summary        # writes a markdown table to $GITHUB_STEP_SUMMARY
  - uses: actions/upload-artifact@v4   # zip out/report and attach it to the run
```

`$GITHUB_STEP_SUMMARY` is a special file. Markdown written there shows on the
run's summary page. Artifacts are downloadable files kept for 14 days.

> 💡 **Takeaway:** Notice the Action has **no logic** about pages or diffs. It
> calls the same CLI you run locally. If it works on your laptop, it works in
> CI.

---

## 6. Testing: how we know it actually works (`test/`)

Run with `npm test` (Node's built-in test runner, `node --test`).

### Unit tests (`core.test.js`), fast and no browser

They test pure functions: URL building, page filtering, and diffing synthetic
images. The diff tests use **striped patterns**, because pixelmatch's
anti-aliasing detection already ignores some simple edges. That hid our filter's
behavior until we used stripes.

### End-to-end test (`run.e2e.test.js`), the "positive control"

This test spins up a tiny local web server that serves different HTML depending
on the hostname:

```
stage.localhost   → blue box     (baseline)
same.localhost    → blue box     → expect "same"
changed.localhost → red box      → expect "changed"
missing.localhost → 404          → expect "error"
```

Chromium resolves any `*.localhost` to your own machine, so we can fake
"branch hosts" with zero setup. This proves the **whole pipeline** can detect a
real change. That's exactly the check that would have caught the `milolibs` bug
on day one.

### Noise test (manual): `node src/cli.js -b stage`

Compare stage **to itself**. Anything other than 0 changes is flakiness. We ran
this over and over, and each failure revealed one row of the stabilization table
above. `npm run flake -- <page> <viewport> [runs]` repeats one page many times to
hunt flakes faster.

> 💡 **Takeaway:** A visual-diff tool needs two proofs. **It says "same" when
> nothing changed** (noise test) and **it says "changed" when something did**
> (positive control). Either one alone is misleading.

---

## 7. How it was built: the actual process

This order is worth copying for your own projects:

1. **Define the question and the output first.** "Stage vs branch, per page ×
   viewport, same/changed/error, JSON + HTML." Before any code.
2. **Choose boring, proven tools.** Playwright (browser automation, already used
   by Milo's Nala), pixelmatch (tiny, well-known diff library), pngjs (read and
   write PNGs). No frameworks.
3. **Write the core as a library**, then the thinnest possible CLI.
4. **Start with the simplest page** (Base Card), then harder ones (Bento's
   tall layout → FAQ's interaction → video). Each new page exposed new problems.
5. **Run the noise test → fix one flake → repeat.** Most of the effort went
   here. Each fix is documented with a short code comment explaining *why*.
6. **Add the positive control** once noise was low.
7. **Wrap it in an Action**, reusing the CLI unchanged.
8. **Write things down** (README, this doc, a handoff note) while the reasons
   are still fresh.

---

## 8. Architect your own: a reusable recipe

Use this checklist for any "automated checker" tool, such as accessibility
audits, link checkers, performance budgets or content linting:

1. **Inputs → Core → Outputs.** Write down exactly what goes in (config, CLI
   flags) and what comes out (JSON shape, exit codes) before coding.
2. **Pure core function.** `check(config, options) → summary`. No
   `process.exit`, no `console.log` inside (pass a `log` function in instead,
   like `run()` does).
3. **Config file for the "what"** (targets, thresholds); **code for the "how."**
4. **Thin wrappers**: CLI first, Action second, PR bot third.
5. **Meaningful exit codes**: success / found-issues / broke.
6. **Two outputs**: JSON for machines, HTML/markdown for humans.
7. **Determinism**: identify every source of randomness (time, network, media,
   animations) and pin, wait for, or mask it. Every wait gets a ceiling.
8. **Two proofs**: a "nothing changed → pass" test and a "something changed →
   detected" test.
9. **CI safety**: `npm ci`, inputs via `env:`, `continue-on-error` + always
   upload results.
10. **Document the why** in short comments and a README section of lessons
    learned.

---

## 9. Exercises to lock it in

Try these in order. Each one touches a different layer.

1. **Config only:** Add a new example page to `pages.json` and run it with
   `-p <id>`. Run `-b stage` to confirm it's stable.
2. **Debug a flake:** Run `npm run flake -- bento desktop 5`. Open the diff
   images. Red = counted, orange = filtered noise. Can you explain each?
3. **Change a threshold:** Set `shiftTolerance: 0` for one page and rerun the
   noise test. Watch `rawDiffPixels` vs `diffPixels` in `report.json`.
4. **Add a CLI flag:** Add `--threshold` that overrides `config.threshold` in
   `cli.js` before calling `run()`. The core doesn't change at all.
5. **Add an Action trigger:** Add a `schedule:` (cron) trigger that runs
   `-b main` nightly. This is your first fully automatic run.
6. **Stretch, PR automation:** Write a script that takes a list of changed
   files (`gh pr diff --name-only`), extracts `libs/c2/blocks/<name>/`, and
   prints `--blocks name1,name2`. That's the core of the future PR bot.

---

## Glossary

- **Baseline / candidate:** The "before" (stage) and "after" (your branch) screenshots.
- **Viewport:** Browser window size (mobile 375, tablet 768, desktop 1440 px wide).
- **Flaky:** A test that gives different results without any code change.
- **Mask:** A region painted a solid color so it's ignored in the comparison.
- **Browser context:** An isolated browser session (own cookies/cache), like incognito.
- **Positive control:** A test with a *known* change, proving the tool can detect it.
- **Artifact:** A file a GitHub Action saves and attaches to the run for download.
- **Shell injection:** Untrusted text being executed as a command instead of treated as data.
