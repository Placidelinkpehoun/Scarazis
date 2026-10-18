'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { ZipProvider } = require('./zip');
const { RarProvider } = require('./rar');
const { SevenZipProvider } = require('./sevenzip');
const { FolderProvider } = require('./folder');
const { EpubProvider } = require('./epub');
const { isImage, ext, sniffType } = require('./common');

class PdfProvider {
  constructor(file) { this.file = file; this.pages = []; }
  async open() { return this; }
  close() { }
}

/**
 * Creates the right provider for a path. Returns { provider, bookPath, kind, startPage }.
 * - bookPath is the folder when an image file is opened (the book is the folder).
 */
async function createProvider(target, { password, recursion = 2 } = {}) {
  const st = await fs.promises.stat(target);
  if (st.isDirectory()) {
    const p = await new FolderProvider(target, recursion).open();
    return { provider: p, bookPath: target, kind: 'images', startPage: 0 };
  }
  if (isImage(target)) {
    const dir = path.dirname(target);
    const p = await new FolderProvider(dir, 0).open();
    return { provider: p, bookPath: dir, kind: 'images', startPage: p.indexOfFile(target) };
  }
  if (ext(target) === '.epub') {
    const p = await new EpubProvider(target).open();
    return { provider: p, bookPath: target, kind: p.imageMode ? 'images' : 'epub-text', startPage: 0 };
  }
  const type = sniffType(target);
  let p;
  switch (type) {
    case 'zip':
      try { p = await new ZipProvider(target).open(); } catch (e) {
        if (e.code !== 'ENCRYPTED_ZIP') throw e;
        p = await new SevenZipProvider(target, password).open();
      }
      break;
    case 'rar': p = await new RarProvider(target, password).open(); break;
    case '7z': case 'tar': p = await new SevenZipProvider(target, password).open(); break;
    case 'pdf': return { provider: await new PdfProvider(target).open(), bookPath: target, kind: 'pdf', startPage: 0 };
    default: throw Object.assign(new Error('UNSUPPORTED'), { code: 'UNSUPPORTED' });
  }
  return { provider: p, bookPath: target, kind: 'images', startPage: 0 };
}

const books = new Map(); // id -> { provider, path, kind }

async function openBook(target, opts = {}) {
  const res = await createProvider(target, opts);
  const id = crypto.randomBytes(8).toString('hex');
  books.set(id, { ...res, id, opened: Date.now() });
  const prov = res.provider;
  return {
    id,
    path: res.bookPath,
    openedPath: target,
    name: prov.title || path.basename(res.bookPath).replace(/\.[^.]+$/, '') || res.bookPath,
    fileName: path.basename(res.bookPath),
    kind: res.kind,
    count: res.kind === 'pdf' ? 0 : prov.pages.length,
    pages: prov.pages.map((p) => p.name),
    rtl: !!prov.rtl,
    startPage: res.startPage,
  };
}

function getBook(id) { return books.get(id); }

function closeBook(id) {
  const b = books.get(id);
  if (!b) return;
  books.delete(id);
  try { b.provider.close(); } catch { }
}

function closeAll() { for (const id of [...books.keys()]) closeBook(id); }

/** Reads the cover of a document without keeping it open. */
async function readCoverOf(target, opts = {}) {
  const { provider, kind } = await createProvider(target, { ...opts, recursion: opts.recursion ?? 1 });
  try {
    if (kind === 'pdf') return { pdf: true };
    if (!provider.pages.length && !provider.coverPath) throw new Error('NO_PAGES');
    return await provider.readCover();
  } finally { provider.close(); }
}

module.exports = { openBook, getBook, closeBook, closeAll, readCoverOf, createProvider };
