'use strict';
const yauzl = require('yauzl');
const { isImage, isJunkEntry, sortEntryPaths, mimeOf } = require('./common');

function openZip(file) {
  return new Promise((resolve, reject) => {
    yauzl.open(file, { lazyEntries: true, autoClose: false, decodeStrings: true, strictFileNames: false, validateEntrySizes: false }, (err, zip) => {
      if (err) return reject(err);
      const entries = [];
      zip.on('entry', (e) => { entries.push(e); zip.readEntry(); });
      zip.on('end', () => resolve({ zip, entries }));
      zip.on('error', reject);
      zip.readEntry();
    });
  });
}

function readEntry(zip, entry) {
  return new Promise((resolve, reject) => {
    zip.openReadStream(entry, (err, stream) => {
      if (err) return reject(err);
      const chunks = [];
      stream.on('data', (c) => chunks.push(c));
      stream.on('end', () => resolve(Buffer.concat(chunks)));
      stream.on('error', reject);
    });
  });
}

/** Random-access ZIP reader (CBZ / ZIP / EPUB container). */
class ZipProvider {
  constructor(file) { this.file = file; this.zip = null; this.entries = []; this.byName = new Map(); this.pages = []; }

  async open() {
    const { zip, entries } = await openZip(this.file);
    this.zip = zip;
    this.entries = entries.filter((e) => !/\/$/.test(e.fileName));
    if (this.entries.some((e) => (e.generalPurposeBitFlag & 1) !== 0)) {
      zip.close();
      const err = new Error('ENCRYPTED_ZIP'); err.code = 'ENCRYPTED_ZIP'; throw err;
    }
    for (const e of this.entries) this.byName.set(e.fileName.replace(/\\/g, '/'), e);
    const imgs = this.entries.filter((e) => isImage(e.fileName) && !isJunkEntry(e.fileName));
    this.pages = sortEntryPaths(imgs, (e) => e.fileName).map((e) => ({ name: e.fileName, entry: e }));
    return this;
  }

  names() { return [...this.byName.keys()]; }
  has(name) { return this.byName.has(name); }

  async readName(name) {
    const e = this.byName.get(name) || [...this.byName.entries()].find(([k]) => k.toLowerCase() === name.toLowerCase())?.[1];
    if (!e) { const err = new Error('ENTRY_NOT_FOUND ' + name); err.code = 'ENOENT'; throw err; }
    return { data: await readEntry(this.zip, e), mime: mimeOf(name) };
  }

  async read(i) {
    const p = this.pages[i];
    if (!p) throw new Error('PAGE_OUT_OF_RANGE');
    return { data: await readEntry(this.zip, p.entry), mime: mimeOf(p.name) };
  }

  async readCover() { return this.read(0); }

  close() { try { this.zip && this.zip.close(); } catch { } this.zip = null; }
}

module.exports = { ZipProvider };
