'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { readCoverOf } = require('./books');
const { findFolderCover } = require('./library');
const { keyOf } = require('./store');

/**
 * Cover thumbnails. Main extracts the cover bytes; the renderer decodes/resizes them (it can
 * decode WebP/AVIF/PDF) and sends back a small JPEG that is cached on disk.
 */
class Thumbs {
  constructor(dir) {
    this.dir = dir;
    fs.mkdirSync(dir, { recursive: true });
    this.jobs = new Map();     // token -> { data, mime } | { file }
    this.sources = new Map();  // key -> document path
    this.onSaved = null;       // (documentPath, thumbFile) => void
    this.failed = new Map();   // key -> time
    this.running = 0;
    this.queue = [];
  }

  async keyFor(p) {
    const st = await fs.promises.stat(p);
    return crypto.createHash('sha1').update(`${keyOf(p)}|${st.isFile() ? st.mtimeMs + '|' + st.size : 'dir|' + st.mtimeMs}`).digest('hex').slice(0, 24);
  }

  file(key) { return path.join(this.dir, key + '.jpg'); }
  url(key) { return `app://local/api/thumb/${key}.jpg`; }

  limit(fn) {
    return new Promise((resolve, reject) => {
      const run = async () => {
        this.running++;
        try { resolve(await fn()); } catch (e) { reject(e); } finally {
          this.running--; const n = this.queue.shift(); n && n();
        }
      };
      this.running < 3 ? run() : this.queue.push(run);
    });
  }

  /** @returns {{url}|{job, key, kind}|{none:true}} */
  async request(p, isFolderCard, recursion) {
    if (!isFolderCard) return this.requestOne(p, recursion);
    // A folder shows the cover of its first readable content.
    for (const source of await findFolderCover(p)) {
      const r = await this.requestOne(source, recursion);
      if (!r.none) return r;
    }
    return { none: true };
  }

  async requestOne(source, recursion) {
    let key, st;
    try { st = await fs.promises.stat(source); key = await this.keyFor(source); } catch { return { none: true }; }
    this.sources.set(key, source);
    if (fs.existsSync(this.file(key))) {
      if (this.onSaved) this.onSaved(source, this.file(key)); // posters copy it if they have no cover yet
      return { url: this.url(key), key };
    }
    if (this.failed.has(key)) return { none: true };
    return this.limit(async () => {
      if (fs.existsSync(this.file(key))) return { url: this.url(key), key };
      try {
        const cover = await readCoverOf(source, { recursion: st.isDirectory() ? recursion : 0 });
        const token = crypto.randomBytes(8).toString('hex');
        if (cover.pdf) this.jobs.set(token, { file: source, mime: 'application/pdf' });
        else this.jobs.set(token, cover);
        setTimeout(() => this.jobs.delete(token), 120000);
        return { job: `app://local/api/job/${token}`, key, kind: cover.pdf ? 'pdf' : 'image', mime: cover.mime };
      } catch (e) {
        this.failed.set(key, Date.now());
        return { none: true, error: String(e.message || e) };
      }
    });
  }

  takeJob(token) { const j = this.jobs.get(token); this.jobs.delete(token); return j; }

  async save(key, bytes) {
    if (!/^[0-9a-f]{24}$/.test(key)) return null;
    if (!bytes) { this.failed.set(key, Date.now()); return null; }
    await fs.promises.writeFile(this.file(key), Buffer.from(bytes));
    if (this.onSaved && this.sources.has(key)) this.onSaved(this.sources.get(key), this.file(key));
    return this.url(key);
  }

  async clear() {
    for (const f of await fs.promises.readdir(this.dir)) await fs.promises.rm(path.join(this.dir, f), { force: true });
    this.failed.clear();
  }
}

module.exports = { Thumbs };
