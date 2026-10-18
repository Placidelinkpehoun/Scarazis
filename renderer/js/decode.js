// Image decoding helpers shared by the reader and the cover generator.

let utifPromise = null;
function loadScript(src) {
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src; s.onload = resolve; s.onerror = reject;
    document.head.append(s);
  });
}
function loadUtif() {
  if (!utifPromise) utifPromise = loadScript('/lib/pako/dist/pako.min.js').then(() => loadScript('/lib/utif2/UTIF.js')).then(() => self.UTIF);
  return utifPromise;
}

let pdfjsPromise = null;
export function loadPdfjs() {
  if (!pdfjsPromise) {
    pdfjsPromise = import('/lib/pdfjs-dist/legacy/build/pdf.min.mjs').then((m) => {
      m.GlobalWorkerOptions.workerSrc = '/lib/pdfjs-dist/legacy/build/pdf.worker.min.mjs';
      return m;
    });
  }
  return pdfjsPromise;
}
export const PDF_OPTIONS = {
  cMapUrl: '/lib/pdfjs-dist/cmaps/', cMapPacked: true,
  standardFontDataUrl: '/lib/pdfjs-dist/standard_fonts/',
  wasmUrl: '/lib/pdfjs-dist/wasm/',
  iccUrl: '/lib/pdfjs-dist/iccs/',
  isEvalSupported: false,
  enableXfa: false,
};

/** Is this GIF / WebP / PNG animated? (cheap header scan) */
export function isAnimated(bytes, mime) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (mime === 'image/gif' || (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46)) {
    // Count graphic control extensions followed by an image descriptor.
    let frames = 0;
    for (let i = 13; i < b.length - 3 && frames < 2; i++) {
      if (b[i] === 0x21 && b[i + 1] === 0xf9 && b[i + 2] === 0x04) { frames++; i += 6; }
    }
    return frames > 1;
  }
  if (mime === 'image/webp' || (b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50)) {
    // VP8X chunk, animation flag (bit 1).
    return b[12] === 0x56 && b[13] === 0x50 && b[14] === 0x38 && b[15] === 0x58 && (b[20] & 0x02) !== 0;
  }
  if (mime === 'image/png') {
    const n = Math.min(b.length - 4, 4096);
    for (let i = 8; i < n; i++) if (b[i] === 0x61 && b[i + 1] === 0x63 && b[i + 2] === 0x54 && b[i + 3] === 0x4c) return true; // acTL
  }
  return false;
}

function isTiff(b, mime) {
  return mime === 'image/tiff' || (b[0] === 0x49 && b[1] === 0x49 && b[2] === 0x2a) || (b[0] === 0x4d && b[1] === 0x4d && b[3] === 0x2a);
}

/** Decodes bytes to an ImageBitmap (TIFF through UTIF). options = createImageBitmap options */
export async function decodeToBitmap(buf, mime, options) {
  const b = new Uint8Array(buf, 0, Math.min(buf.byteLength, 64));
  if (isTiff(b, mime)) {
    const UTIF = await loadUtif();
    const ifds = UTIF.decode(buf);
    const page = ifds[0];
    UTIF.decodeImage(buf, page, ifds);
    const rgba = UTIF.toRGBA8(page);
    const data = new ImageData(new Uint8ClampedArray(rgba.buffer, rgba.byteOffset, page.width * page.height * 4), page.width, page.height);
    return createImageBitmap(data, options);
  }
  const blob = new Blob([buf], { type: mime || '' });
  return createImageBitmap(blob, options);
}
