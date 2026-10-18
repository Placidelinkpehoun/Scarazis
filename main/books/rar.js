'use strict';
const fs = require('fs');
const path = require('path');
const { Worker } = require('worker_threads');
const { isImage, isJunkEntry, sortEntryPaths, mimeOf, NeedPasswordError, deferred, ext } = require('./common');
const { makeTempDir, removeDir } = require('./tempdir');

const WORKER = path.join(__dirname, 'rar-worker.js').replace(/app\.asar([\\/])/, 'app.asar.unpacked$1');

function runWorker(data, onMessage) {
  const w = new Worker(WORKER, { workerData: data });
  const done = new Promise((resolve, reject) => {
    w.on('message', (m) => {
      if (m.type === 'error') {
        if (/MISSING_PASSWORD/.test(m.reason)) reject(new NeedPasswordError(false));
        else if (/BAD_PASSWORD|BAD_DATA/.test(m.reason) && data.password) reject(new NeedPasswordError(true));
        else reject(new Error('RAR: ' + m.reason));
      } else if (onMessage(m) === 'end') resolve();
    });
    w.on('error', reject);
    w.on('exit', (code) => resolve(code));
  });
  return { worker: w, done };
}

/**
 * RAR / CBR (RAR4 + RAR5, encrypted too). Pages are extracted sequentially by a worker into a
 * temp dir; each page becomes readable as soon as it is written, so the first page shows fast.
 */
class RarProvider {
  constructor(file, password) { this.file = file; this.password = password || ''; this.pages = []; this.dir = null; this.worker = null; }

  async open() {
    let headers;
    await runWorker({ file: this.file, password: this.password, mode: 'list' }, (m) => {
      if (m.type === 'list') { headers = m.headers; return 'end'; }
    }).done;
    if (!headers) throw new Error('RAR: cannot list archive');
    const imgs = headers.filter((h) => !h.dir && isImage(h.name) && !isJunkEntry(h.name));
    if (imgs.some((h) => h.encrypted) && !this.password) throw new NeedPasswordError(false);
    this.pages = sortEntryPaths(imgs, (h) => h.name).map((h, i) => ({ name: h.name, out: `p${String(i).padStart(5, '0')}${ext(h.name)}`, ready: deferred() }));
    this.byName = new Map(this.pages.map((p) => [p.name, p]));
    return this;
  }

  startExtraction() {
    if (this.worker || !this.pages.length) return;
    this.dir = makeTempDir('rar');
    const names = Object.fromEntries(this.pages.map((p) => [p.name, p.out]));
    const job = runWorker({ file: this.file, password: this.password, mode: 'extract', target: this.dir, names }, (m) => {
      if (m.type === 'file') this.byName.get(m.name)?.ready.resolve();
      if (m.type === 'done') return 'end';
    });
    this.worker = job.worker;
    job.done.then(() => {
      const err = new Error('RAR: page missing');
      for (const p of this.pages) p.ready.reject(err); // no-op for already resolved pages
    }, (err) => { for (const p of this.pages) p.ready.reject(err); });
  }

  async read(i) {
    const p = this.pages[i];
    if (!p) throw new Error('PAGE_OUT_OF_RANGE');
    this.startExtraction();
    await p.ready.promise;
    return { data: await fs.promises.readFile(path.join(this.dir, p.out)), mime: mimeOf(p.name) };
  }

  /** Extracts only the cover (used for library thumbnails). */
  async readCover() {
    const p = this.pages[0];
    if (!p) throw new Error('NO_PAGES');
    const dir = makeTempDir('rarc');
    try {
      await runWorker({ file: this.file, password: this.password, mode: 'extract', target: dir, names: { [p.name]: p.out } }, (m) => {
        if (m.type === 'done') return 'end';
      }).done;
      return { data: await fs.promises.readFile(path.join(dir, p.out)), mime: mimeOf(p.name) };
    } finally { removeDir(dir); }
  }

  close() {
    if (this.worker) { this.worker.terminate().catch(() => { }); this.worker = null; }
    if (this.dir) { const d = this.dir; this.dir = null; setTimeout(() => removeDir(d), 500); }
  }
}

module.exports = { RarProvider };
