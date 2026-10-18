// Cover thumbnails for the library: requested lazily for visible cards, generated once, cached on disk.
import { decodeToBitmap, loadPdfjs, PDF_OPTIONS } from './decode.js';

const api = window.scara;
const H = 420; // cached thumbnail height (px)
const memo = new Map(); // `${path}|${folder}` -> Promise<url|null>
let active = 0;
const waiting = [];

function slot() {
  if (active < 3) { active++; return Promise.resolve(); }
  return new Promise((r) => waiting.push(r));
}
function release() { const n = waiting.shift(); if (n) n(); else active--; }

async function toJpeg(source, w, h) {
  const scale = Math.min(1, H / h);
  const tw = Math.max(1, Math.round(w * scale)), th = Math.max(1, Math.round(h * scale));
  const c = new OffscreenCanvas(tw, th);
  const ctx = c.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, tw, th);
  const blob = await c.convertToBlob({ type: 'image/jpeg', quality: 0.86 });
  return new Uint8Array(await blob.arrayBuffer());
}

async function generate(job) {
  const r = await fetch(job.job);
  if (!r.ok) throw new Error('job ' + r.status);
  const buf = await r.arrayBuffer();
  if (job.kind === 'pdf') {
    const pdfjs = await loadPdfjs();
    const task = pdfjs.getDocument({ data: new Uint8Array(buf), ...PDF_OPTIONS });
    const doc = await task.promise;
    try {
      const page = await doc.getPage(1);
      const vp0 = page.getViewport({ scale: 1 });
      const vp = page.getViewport({ scale: H / vp0.height });
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(vp.width); canvas.height = Math.round(vp.height);
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport: vp }).promise;
      return toJpeg(canvas, canvas.width, canvas.height);
    } finally { task.destroy(); }
  }
  // Decode at reduced size directly when possible (fast for huge scans).
  let bm;
  try { bm = await decodeToBitmap(buf, job.mime, { resizeHeight: H, resizeQuality: 'high' }); } catch { bm = await decodeToBitmap(buf, job.mime); }
  try { return await toJpeg(bm, bm.width, bm.height); } finally { bm.close?.(); }
}

/** Returns a URL for the cover of `path` (document, image folder, or folder card). */
export function coverUrl(path, isFolder) {
  const k = `${path}|${isFolder ? 1 : 0}`;
  if (memo.has(k)) return memo.get(k);
  const p = (async () => {
    await slot();
    try {
      const res = await api.requestThumb(path, isFolder);
      if (res.url) return res.url;
      if (!res.job) return null;
      let bytes = null;
      try { bytes = await generate(res); } catch (e) { console.warn('cover failed', path, e); }
      return bytes ? await api.saveThumb(res.key, bytes) : (await api.saveThumb(res.key, null), null);
    } catch (e) { console.warn(e); return null; } finally { release(); }
  })();
  memo.set(k, p);
  return p;
}

export function forgetCovers() { memo.clear(); }
