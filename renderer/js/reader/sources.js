// Page sources: they hide where a page comes from (archive image, PDF page) behind one API.
import { decodeToBitmap, isAnimated, loadPdfjs, PDF_OPTIONS } from '../decode.js';
import { renderBitmap, applyColor, rotatedSize } from './process.js';

const PDF_BASE = 96 / 72; // PDF points -> CSS pixels at 100 %
const RAW_LIMIT = 1.5 * 1024 ** 3; // max compressed bytes kept in memory per document

class BaseSource {
  constructor(book) { this.book = book; this.count = book.count; this.dims = new Map(); this.thumbs = new Map(); this.cacheSize = 12; }
  setCacheSize(n) { this.cacheSize = Math.max(3, n | 0); }
  knownDims(i) { return this.dims.get(i) || null; }
}

/** Pages that are images served by the main process (archives, folders, image EPUB). */
export class ImageSource extends BaseSource {
  constructor(book) { super(book); this.cache = new Map(); this.kind = 'images'; this.raw = new Map(); this.rawBytes = 0; this.closed = false; }

  url(i) { return `app://local/api/page/${this.book.id}/${i}`; }

  async fetchBytes(i) {
    const kept = this.raw.get(i);
    if (kept) return kept;
    const r = await fetch(this.url(i));
    if (!r.ok) throw new Error((await r.text()) || 'HTTP ' + r.status);
    const out = { buf: await r.arrayBuffer(), mime: (r.headers.get('content-type') || '').split(';')[0] };
    // Keep the (compressed) bytes of every page in memory: page turns never wait for the archive.
    if (!this.closed && this.rawBytes + out.buf.byteLength < RAW_LIMIT) { this.raw.set(i, out); this.rawBytes += out.buf.byteLength; }
    return out;
  }

  /** Loads every page of the document in the background, current page first. */
  async preloadAll(from, onProgress) {
    const order = [];
    for (let i = from; i < this.count; i++) order.push(i);
    for (let i = from - 1; i >= 0; i--) order.push(i);
    let done = 0, next = 0;
    const worker = async () => {
      while (next < order.length && !this.closed) {
        const i = order[next++];
        try { await this.fetchBytes(i); } catch { }
        done++;
        onProgress(done, this.count);
      }
    };
    await Promise.all([worker(), worker()]);
  }

  /** Decoded page (cached, LRU). */
  get(i) {
    if (i < 0 || i >= this.count) return Promise.reject(new Error('out of range'));
    let p = this.cache.get(i);
    if (p) { this.cache.delete(i); this.cache.set(i, p); return p; }
    p = (async () => {
      const { buf, mime } = await this.fetchBytes(i);
      const animated = isAnimated(new Uint8Array(buf, 0, Math.min(buf.byteLength, 1 << 20)), mime);
      const bitmap = await decodeToBitmap(buf, mime);
      const entry = { i, w: bitmap.width, h: bitmap.height, bitmap, animated, mime };
      if (animated) entry.url = URL.createObjectURL(new Blob([buf], { type: mime }));
      this.dims.set(i, { w: entry.w, h: entry.h });
      return entry;
    })();
    p.catch(() => this.cache.delete(i));
    this.cache.set(i, p);
    return p;
  }

  async getDims(i) {
    if (this.dims.has(i)) return this.dims.get(i);
    const e = await this.get(i);
    return { w: e.w, h: e.h };
  }

  /** Renders page i at tw×th device pixels. Returns a canvas or (animated) an <img>. */
  async render(i, tw, th, opts) {
    const e = await this.get(i);
    if (e.animated && !opts.crop) {
      const img = new Image();
      img.src = e.url;
      img.decoding = 'async';
      img.className = 'anim';
      if (opts.rot) img.style.transform = `rotate(${opts.rot}deg)`;
      return img;
    }
    return renderBitmap(e.bitmap, tw, th, opts);
  }

  async thumb(i, h) {
    if (this.thumbs.has(i)) return this.thumbs.get(i);
    const p = (async () => {
      const cached = this.cache.get(i);
      if (cached) {
        const e = await cached;
        return createImageBitmap(e.bitmap, { resizeHeight: h, resizeQuality: 'medium' });
      }
      const { buf, mime } = await this.fetchBytes(i);
      const bm = await decodeToBitmap(buf, mime, { resizeHeight: h, resizeQuality: 'medium' });
      return bm;
    })();
    p.catch(() => this.thumbs.delete(i));
    this.thumbs.set(i, p);
    return p;
  }

  async exportBytes(i) {
    const { buf, mime } = await this.fetchBytes(i);
    return { buf, mime, name: this.book.pages[i]?.split('/').pop() || `page-${i + 1}.png` };
  }

  /** Drops decoded pages beyond the cache size, keeping the ones in `keep`. */
  trim(keep) {
    for (const [i, p] of this.cache) {
      if (this.cache.size <= this.cacheSize) break;
      if (keep.has(i)) continue;
      this.cache.delete(i);
      p.then((e) => { e.bitmap?.close?.(); if (e.url) URL.revokeObjectURL(e.url); }, () => { });
    }
  }

  close() {
    for (const p of this.cache.values()) p.then((e) => { e.bitmap?.close?.(); if (e.url) URL.revokeObjectURL(e.url); }, () => { });
    for (const p of this.thumbs.values()) p.then((b) => b.close?.(), () => { });
    this.cache.clear(); this.thumbs.clear(); this.raw.clear(); this.closed = true;
  }
}

/** PDF pages rendered with pdf.js directly at the target resolution (always sharp). */
export class PdfSource extends BaseSource {
  constructor(book) { super(book); this.kind = 'pdf'; this.pages = new Map(); this.rendered = new Map(); }

  async init() {
    const pdfjs = await loadPdfjs();
    this.task = pdfjs.getDocument({ url: `app://local/api/file/${this.book.id}`, ...PDF_OPTIONS });
    this.doc = await this.task.promise;
    this.count = this.doc.numPages;
    return this;
  }

  page(i) {
    if (!this.pages.has(i)) this.pages.set(i, this.doc.getPage(i + 1));
    return this.pages.get(i);
  }

  async getDims(i) {
    if (this.dims.has(i)) return this.dims.get(i);
    const p = await this.page(i);
    const vp = p.getViewport({ scale: PDF_BASE });
    const d = { w: vp.width, h: vp.height };
    this.dims.set(i, d);
    return d;
  }

  get(i) { return this.getDims(i); }

  async renderRaw(i, tw, th, rot, crop) {
    const p = await this.page(i);
    const base = await this.getDims(i);
    const full = rotatedSize(base.w, base.h, rot);
    const fullW = crop ? tw * 2 : tw;
    const scale = PDF_BASE * fullW / full.w;
    const vp = p.getViewport({ scale, rotation: (p.rotate + rot) % 360 });
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(vp.width));
    canvas.height = Math.max(1, Math.round(vp.height));
    const ctx = canvas.getContext('2d', { alpha: false });
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    await p.render({ canvasContext: ctx, viewport: vp, background: 'white' }).promise;
    if (!crop) return canvas;
    const half = document.createElement('canvas');
    half.width = Math.floor(canvas.width / 2); half.height = canvas.height;
    half.getContext('2d').drawImage(canvas, crop === 'right' ? canvas.width - half.width : 0, 0, half.width, half.height, 0, 0, half.width, half.height);
    return half;
  }

  async render(i, tw, th, { rot = 0, crop = null, image }) {
    const key = `${i}|${Math.round(tw)}|${Math.round(th)}|${rot}|${crop}`;
    let c = this.rendered.get(key);
    if (!c) {
      c = this.renderRaw(i, tw, th, rot, crop);
      this.rendered.set(key, c);
      c.catch(() => this.rendered.delete(key));
      while (this.rendered.size > 8) this.rendered.delete(this.rendered.keys().next().value);
    }
    const src = await c;
    // Return a copy so color settings can be applied without touching the cache.
    const out = document.createElement('canvas');
    out.width = src.width; out.height = src.height;
    out.getContext('2d').drawImage(src, 0, 0);
    applyColor(out, image);
    return out;
  }

  async thumb(i, h) {
    if (this.thumbs.has(i)) return this.thumbs.get(i);
    const p = (async () => {
      const d = await this.getDims(i);
      const c = await this.renderRaw(i, d.w * h / d.h, h, 0, null);
      return createImageBitmap(c);
    })();
    this.thumbs.set(i, p);
    return p;
  }

  async exportBytes(i, scale = 2) {
    const d = await this.getDims(i);
    const c = await this.renderRaw(i, d.w * scale, d.h * scale, 0, null);
    const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
    return { buf: await blob.arrayBuffer(), mime: 'image/png', name: `page-${i + 1}.png` };
  }

  trim() { }
  close() { try { this.task?.destroy(); } catch { } this.thumbs.clear(); this.rendered.clear(); }
}
