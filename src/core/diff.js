import { PNG } from 'pngjs';
import pixelmatch from 'pixelmatch';

const DIFF_COLOR = [255, 0, 0];
const NOISE_COLOR = [255, 200, 120];

// Full-page shots can differ in height; pad both to the same canvas.
function padTo(png, width, height) {
  if (png.width === width && png.height === height) return png;
  const out = new PNG({ width, height });
  out.data.fill(255);
  PNG.bitblt(png, out, 0, 0, png.width, png.height, 0, 0);
  return out;
}

// True if pixel (x, y) of `src` lies within the per-channel color range of the
// (2r+1)² neighborhood around (x, y) in `ref`, plus a small tolerance. Sub-pixel
// resampling produces values between neighbors; real changes usually don't.
function withinNeighborRange(src, ref, x, y, width, height, r, tol) {
  const i = (y * width + x) * 4;
  for (let c = 0; c < 3; c += 1) {
    let lo = 255;
    let hi = 0;
    for (let dy = -r; dy <= r; dy += 1) {
      const yy = y + dy;
      if (yy >= 0 && yy < height) {
        for (let dx = -r; dx <= r; dx += 1) {
          const xx = x + dx;
          if (xx >= 0 && xx < width) {
            const v = ref.data[(yy * width + xx) * 4 + c];
            if (v < lo) lo = v;
            if (v > hi) hi = v;
          }
        }
      }
    }
    const v = src.data[i + c];
    if (v < lo - tol || v > hi + tol) return false;
  }
  return true;
}

export function diffPngs(
  baselineBuf,
  candidateBuf,
  { threshold = 0.1, shiftTolerance = 1, colorTolerance = 8 } = {},
) {
  const a0 = PNG.sync.read(baselineBuf);
  const b0 = PNG.sync.read(candidateBuf);
  const width = Math.max(a0.width, b0.width);
  const height = Math.max(a0.height, b0.height);
  const a = padTo(a0, width, height);
  const b = padTo(b0, width, height);
  const diff = new PNG({ width, height });
  const rawDiffPixels = pixelmatch(a.data, b.data, diff.data, width, height, {
    threshold,
    includeAA: false,
    diffColor: DIFF_COLOR,
  });

  let diffPixels = rawDiffPixels;
  if (shiftTolerance > 0 && rawDiffPixels > 0) {
    diffPixels = 0;
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const i = (y * width + x) * 4;
        const isDiff = diff.data[i] === DIFF_COLOR[0]
          && diff.data[i + 1] === DIFF_COLOR[1]
          && diff.data[i + 2] === DIFF_COLOR[2];
        if (isDiff) {
          const noise = withinNeighborRange(b, a, x, y, width, height, shiftTolerance, colorTolerance)
            && withinNeighborRange(a, b, x, y, width, height, shiftTolerance, colorTolerance);
          if (noise) diff.data.set(NOISE_COLOR, i);
          else diffPixels += 1;
        }
      }
    }
  }

  return {
    diffPixels,
    rawDiffPixels,
    diffRatio: diffPixels / (width * height),
    sizeChanged: a0.width !== b0.width || a0.height !== b0.height,
    baselineSize: { width: a0.width, height: a0.height },
    candidateSize: { width: b0.width, height: b0.height },
    diffPng: PNG.sync.write(diff),
  };
}
