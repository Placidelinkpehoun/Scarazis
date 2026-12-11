'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { nativeImage } = require('electron');
const { readCoverOf } = require('./books');
const { keyOf } = require('./store');

/**
 * Permanent poster covers: one small JPEG per document, copied into the user data folder so a
 * poster keeps its cover after the document is deleted. Independent from the thumbnail cache,
 * which can be cleared at any time.
 */
class Covers {
  constructor(dir) {
    this.dir = dir;
    fs.mkdirSync(dir, { recursive: true });
    this.busy = new Map();
  }

  id(p) { return crypto.createHash('sha1').update(keyOf(p)).digest('hex').slice(0, 24); }
  file(id) { return path.join(this.dir, id + '.jpg'); }
  has(p) { return fs.existsSync(this.file(this.id(p))); }
  url(p) {
    const id = this.id(p);
    return fs.existsSync(this.file(id)) ? `app://local/api/cover/${id}.jpg` : null;
  }

  /** Copies a freshly generated library thumbnail when the document has no stored cover yet. */
  fromThumb(source, thumbFile) {
    if (!source || this.has(source)) return;
    fs.promises.copyFile(thumbFile, this.file(this.id(source))).catch(() => { });
  }

  /**
   * Stores the cover of a document now. JPEG/PNG covers are resized here; other formats (WebP,
   * PDF…) are stored as soon as the library generates their thumbnail (fromThumb).
   */
  snapshot(p, thumbs) {
    const k = keyOf(p);
    if (this.has(p) || this.busy.has(k)) return;
    const job = (async () => {
      try {
        const st = await fs.promises.stat(p);
        const key = await thumbs.keyFor(p);
        if (fs.existsSync(thumbs.file(key))) { await fs.promises.copyFile(thumbs.file(key), this.file(this.id(p))); return; }
        const cover = await readCoverOf(p, { recursion: st.isDirectory() ? 1 : 0 });
        if (!cover.data || !/jpeg|png/.test(cover.mime || '')) return;
        let img = nativeImage.createFromBuffer(Buffer.from(cover.data));
        if (img.isEmpty()) return;
        if (img.getSize().height > 420) img = img.resize({ height: 420, quality: 'best' });
        await fs.promises.writeFile(this.file(this.id(p)), img.toJPEG(86));
      } catch { /* unreadable document: no cover */ }
    })();
    this.busy.set(k, job);
    job.finally(() => this.busy.delete(k));
  }
}

module.exports = { Covers };
