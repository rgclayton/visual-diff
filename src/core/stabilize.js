const FREEZE_CSS = `
*, *::before, *::after {
  animation-duration: 0s !important;
  animation-delay: 0s !important;
  transition-duration: 0s !important;
  transition-delay: 0s !important;
  caret-color: transparent !important;
  scroll-behavior: auto !important;
}`;

// Scroll through the page so lazy media and blocks load, then return to top.
async function primeLazyContent(page) {
  await page.evaluate(async () => {
    const step = window.innerHeight;
    for (let y = 0, i = 0; y < document.body.scrollHeight && i < 60; y += step, i += 1) {
      window.scrollTo(0, y);
      await new Promise((r) => { setTimeout(r, 150); });
    }
    // Footer and other deferred chrome load near the bottom.
    window.scrollTo(0, document.body.scrollHeight);
    await new Promise((r) => { setTimeout(r, 1000); });
    window.scrollTo(0, 0);
  });
}

// Resolve once the DOM has had no mutations for quietMs (capped by maxMs).
async function waitForDomQuiet(page, { quietMs = 750, maxMs = 8000 } = {}) {
  await page.evaluate(({ quietMs: q, maxMs: m }) => new Promise((resolve) => {
    let timer;
    const obs = new MutationObserver(() => {
      clearTimeout(timer);
      timer = setTimeout(done, q);
    });
    function done() { obs.disconnect(); resolve(); }
    obs.observe(document.body, { childList: true, subtree: true, attributes: true });
    timer = setTimeout(done, q);
    setTimeout(done, m);
  }), { quietMs, maxMs });
}

// Web fonts load lazily per weight/style, so a capture can catch text in the fallback
// font. Load every declared face up front (capped). Locally installed fonts (e.g. Adobe
// Clean on Adobe Macs) hide this, so it mostly shows on CI.
async function loadAllFonts(page) {
  return page.evaluate(async () => {
    const pending = [...document.fonts].filter((f) => f.status !== 'loaded')
      .map((f) => f.load().catch(() => {}));
    await Promise.race([
      Promise.all(pending).then(() => document.fonts.ready),
      new Promise((r) => { setTimeout(r, 10000); }),
    ]);
  });
}

// Load every image and wait for decode; lazy ones may not paint in full-page shots.
// Hidden images may never load, so each pass is capped.
async function waitForImages(page) {
  return page.evaluate(async () => {
    const imgs = [...document.images];
    imgs.forEach((img) => {
      if (img.loading === 'lazy') img.loading = 'eager';
      // Async decode can leave off-screen images blank in full-page captures.
      img.decoding = 'sync';
    });
    const imagesReady = Promise.all(imgs.map(async (img) => {
      if (!img.complete) {
        await new Promise((r) => {
          img.addEventListener('load', r, { once: true });
          img.addEventListener('error', r, { once: true });
        });
      }
      await img.decode().catch(() => {});
    }));
    await Promise.race([
      Promise.all([document.fonts.ready, imagesReady]),
      new Promise((r) => { setTimeout(r, 10000); }),
    ]);
    return imgs.length;
  });
}

export async function stabilize(page, { settleMs = 500 } = {}) {
  await page.addStyleTag({ content: FREEZE_CSS });
  await primeLazyContent(page);
  await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
  await waitForDomQuiet(page);
  await page.evaluate(async () => {
    // Rewind videos and wait for the first frame to paint, capped per video.
    const videoReady = (v) => new Promise((r) => {
      const done = () => (v.readyState >= 2 ? r() : setTimeout(done, 100));
      setTimeout(r, 5000);
      done();
    });
    await Promise.all([...document.querySelectorAll('video')].map(async (v) => {
      v.pause();
      if (v.preload === 'none') v.preload = 'auto';
      if (v.currentTime !== 0) {
        const seeked = new Promise((r) => {
          v.addEventListener('seeked', r, { once: true });
          setTimeout(r, 5000);
        });
        v.currentTime = 0;
        await seeked;
      }
      await videoReady(v);
    }));
  });
  // Repeat until no new images appear (deferred blocks/footer can add more).
  let count = -1;
  for (let pass = 0; pass < 3; pass += 1) {
    await loadAllFonts(page);
    const next = await waitForImages(page);
    if (next === count) break;
    count = next;
    await waitForDomQuiet(page, { quietMs: 500, maxMs: 4000 });
  }
  await page.waitForTimeout(settleMs);
}

export async function runActions(page, actions = []) {
  for (const action of actions) {
    if (action.click) {
      const target = page.locator(action.click);
      const el = action.first ? target.first() : target;
      await el.scrollIntoViewIfNeeded();
      await el.click();
    }
    if (action.wait) await page.waitForTimeout(action.wait);
  }
}
