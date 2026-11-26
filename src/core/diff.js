import { PNG } from 'pngjs';
import pixelmatch from 'pixelmatch';

// Full-page shots can differ in height; pad both to the same canvas.
function padTo(png, width, height) {
  if (png.width === width && png.height === height) return png;
  const out = new PNG({ width, height });
  out.data.fill(255);
  PNG.bitblt(png, out, 0, 0, png.width, png.height, 0, 0);
  return out;
}

export function diffPngs(baselineBuf, candidateBuf, { threshold = 0.1 } = {}) {
  const a = PNG.sync.read(baselineBuf);
  const b = PNG.sync.read(candidateBuf);
  const width = Math.max(a.width, b.width);
  const height = Math.max(a.height, b.height);
  const diff = new PNG({ width, height });
  const diffPixels = pixelmatch(
    padTo(a, width, height).data,
    padTo(b, width, height).data,
    diff.data,
    width,
    height,
    { threshold, includeAA: false },
  );
  return {
    diffPixels,
    diffRatio: diffPixels / (width * height),
    sizeChanged: a.width !== b.width || a.height !== b.height,
    baselineSize: { width: a.width, height: a.height },
    candidateSize: { width: b.width, height: b.height },
    diffPng: PNG.sync.write(diff),
  };
}
