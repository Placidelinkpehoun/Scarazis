// Page rendering pipeline: orientation/crop -> high quality resampling -> color corrections.
import Pica from '/lib/pica/dist/pica.mjs';

let pica = null;
function getPica() {
  if (!pica) pica = new Pica({ features: ['js', 'wasm', 'ww'], concurrency: Math.max(2, Math.min(4, navigator.hardwareConcurrency || 2)) });
  return pica;
}

export function rotatedSize(w, h, rot) { return rot % 180 === 0 ? { w, h } : { w: h, h: w }; }

/**
 * Builds a source canvas (rotated and optionally cropped to one half) when needed.
 * Returns the bitmap itself when no transform is required.
 */
function orient(bitmap, rot, crop) {
  if (!rot && !crop) return bitmap;
  const { w: rw, h: rh } = rotatedSize(bitmap.width, bitmap.height, rot);
  const half = crop ? Math.floor(rw / 2) : rw;
  const c = new OffscreenCanvas(half, rh);
  const ctx = c.getContext('2d');
  ctx.save();
  if (crop === 'right') ctx.translate(-(rw - half), 0);
  ctx.translate(rw / 2, rh / 2);
  ctx.rotate((rot * Math.PI) / 180);
  ctx.drawImage(bitmap, -bitmap.width / 2, -bitmap.height / 2);
  ctx.restore();
  return c;
}

/** Renders an image bitmap into a new canvas of tw×th device pixels. */
export async function renderBitmap(bitmap, tw, th, { rot = 0, crop = null, image, fast = false }) {
  const src = orient(bitmap, rot, crop);
  const out = document.createElement('canvas');
  out.width = Math.max(1, Math.round(tw));
  out.height = Math.max(1, Math.round(th));
  const same = out.width === src.width && out.height === src.height;
  if (!same && image.resample === 'lanczos' && !fast) {
    try {
      await getPica().resize(src, out, {
        filter: image.lanczosQuality || 'lanczos3',
        unsharpAmount: image.sharpen ? Math.round(image.sharpen * 1.6) : 0,
        unsharpRadius: 0.6,
        unsharpThreshold: 2,
      });
    } catch (e) {
      console.warn('pica failed, fallback', e);
      drawSmooth(out, src);
    }
  } else drawSmooth(out, src);
  applyColor(out, image);
  return out;
}

function drawSmooth(out, src) {
  const ctx = out.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, 0, 0, out.width, out.height);
}

export function colorActive(image) {
  return image.autoColor || image.vibrance || image.brightness || image.contrast ||
    [image.gamma, image.gammaR, image.gammaG, image.gammaB].some((g) => Math.abs((g ?? 1) - 1) > 0.001);
}

/** Auto levels / white balance, gamma (global + RGB), brightness, contrast, vibrance. In place. */
export function applyColor(canvas, image) {
  if (!colorActive(image)) return;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const { width: w, height: h } = canvas;
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  const n = d.length;

  // Per-channel input range (auto color = stretch each channel: levels + white balance).
  const lo = [0, 0, 0], hi = [255, 255, 255];
  if (image.autoColor) {
    const hist = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)];
    const step = Math.max(1, Math.floor(n / 4 / 250000)) * 4;
    let count = 0;
    for (let i = 0; i < n; i += step) { hist[0][d[i]]++; hist[1][d[i + 1]]++; hist[2][d[i + 2]]++; count++; }
    const clip = Math.max(0, Math.min(10, image.autoColorSensitivity ?? 0.6)) / 100 * count;
    for (let c = 0; c < 3; c++) {
      let acc = 0, a = 0, b = 255;
      while (a < 254 && (acc += hist[c][a]) <= clip) a++;
      acc = 0;
      while (b > a + 1 && (acc += hist[c][b]) <= clip) b--;
      // Don't overstretch nearly flat channels (avoids color noise on blank pages).
      if (b - a < 40) { a = Math.min(a, 0); b = Math.max(b, 255); }
      lo[c] = a; hi[c] = b;
    }
  }
  const g = image.gamma || 1;
  const gam = [g * (image.gammaR || 1), g * (image.gammaG || 1), g * (image.gammaB || 1)];
  const bri = (image.brightness || 0) / 100;
  const con = 1 + (image.contrast || 0) / 100;
  const luts = [0, 1, 2].map((c) => {
    const lut = new Uint8ClampedArray(256);
    const range = Math.max(1, hi[c] - lo[c]);
    for (let x = 0; x < 256; x++) {
      let v = (x - lo[c]) / range;
      v = Math.min(1, Math.max(0, v));
      v = Math.pow(v, 1 / gam[c]);
      v = (v - 0.5) * con + 0.5 + bri * 0.5;
      lut[x] = Math.round(v * 255);
    }
    return lut;
  });
  const [lr, lg, lb] = luts;
  const vib = (image.vibrance || 0) / 100;
  if (!vib) {
    for (let i = 0; i < n; i += 4) { d[i] = lr[d[i]]; d[i + 1] = lg[d[i + 1]]; d[i + 2] = lb[d[i + 2]]; }
  } else {
    const k = -vib * 3 / 255;
    for (let i = 0; i < n; i += 4) {
      let r = lr[d[i]], gg = lg[d[i + 1]], b = lb[d[i + 2]];
      const mx = r > gg ? (r > b ? r : b) : (gg > b ? gg : b);
      const avg = (r + gg + b) / 3;
      const amt = (mx - avg) * k; // < 0 pushes away from grey: boosts weakly saturated colors most
      r += (mx - r) * amt; gg += (mx - gg) * amt; b += (mx - b) * amt;
      d[i] = r; d[i + 1] = gg; d[i + 2] = b;
    }
  }
  ctx.putImageData(img, 0, 0);
}
