'use strict';
const fs = require('fs');
const path = require('path');

const IMAGE_EXT = new Set(['.jpg', '.jpeg', '.jpe', '.jfif', '.png', '.gif', '.bmp', '.webp', '.tif', '.tiff', '.avif']);
const ARCHIVE_EXT = new Set(['.cbz', '.zip', '.cbr', '.rar', '.cb7', '.7z', '.cbt', '.tar']);
const DOC_EXT = new Set([...ARCHIVE_EXT, '.pdf', '.epub']);

const MIME = {
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.jpe': 'image/jpeg', '.jfif': 'image/jpeg',
  '.png': 'image/png', '.gif': 'image/gif', '.bmp': 'image/bmp', '.webp': 'image/webp',
  '.tif': 'image/tiff', '.tiff': 'image/tiff', '.avif': 'image/avif',
  '.svg': 'image/svg+xml', '.pdf': 'application/pdf',
  '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8',
  '.xhtml': 'application/xhtml+xml; charset=utf-8', '.xml': 'application/xml',
  '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json',
  '.wasm': 'application/wasm', '.ttf': 'font/ttf', '.otf': 'font/otf',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.bcmap': 'application/octet-stream',
  '.pfb': 'application/octet-stream', '.ico': 'image/x-icon',
};

function ext(p) { return path.extname(p).toLowerCase(); }
function isImage(p) { return IMAGE_EXT.has(ext(p)); }
function isDocument(p) { return DOC_EXT.has(ext(p)); }
function mimeOf(p) { return MIME[ext(p)] || 'application/octet-stream'; }

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
/** Natural ("human") sort: page2 < page10. */
function naturalCompare(a, b) { return collator.compare(a, b); }

/** Sort entry paths so that files of a folder come before its sub-folders, naturally. */
function sortEntryPaths(list, key = (x) => x) {
  return list.sort((a, b) => {
    const pa = key(a).replace(/\\/g, '/').split('/');
    const pb = key(b).replace(/\\/g, '/').split('/');
    const n = Math.min(pa.length, pb.length);
    for (let i = 0; i < n; i++) {
      const lastA = i === pa.length - 1, lastB = i === pb.length - 1;
      if (pa[i] !== pb[i] || lastA !== lastB) {
        if (lastA !== lastB) return lastA ? -1 : 1; // files before sub-directories
        return naturalCompare(pa[i], pb[i]);
      }
    }
    return pa.length - pb.length;
  });
}

/** Ignore macOS resource forks, thumbnails db, hidden files. */
function isJunkEntry(name) {
  const n = name.replace(/\\/g, '/');
  return n.startsWith('__MACOSX/') || n.includes('/__MACOSX/') || /(^|\/)\._/.test(n) || /(^|\/)\.[^/]+$/.test(n);
}

/** Detects the real container type from magic bytes (CBR files are often ZIPs, etc.). */
function sniffType(filePath) {
  let fd;
  try {
    fd = fs.openSync(filePath, 'r');
    const buf = Buffer.alloc(512);
    const n = fs.readSync(fd, buf, 0, 512, 0);
    const b = buf.subarray(0, n);
    if (b[0] === 0x50 && b[1] === 0x4b) return 'zip';
    if (b.subarray(0, 4).toString('latin1') === 'Rar!') return 'rar';
    if (b[0] === 0x37 && b[1] === 0x7a && b[2] === 0xbc && b[3] === 0xaf) return '7z';
    if (b.subarray(0, 5).toString('latin1') === '%PDF-' || b.indexOf('%PDF-') >= 0 && b.indexOf('%PDF-') < 64) return 'pdf';
    if (n >= 262 && b.subarray(257, 262).toString('latin1') === 'ustar') return 'tar';
  } catch { /* ignore */ } finally { if (fd !== undefined) try { fs.closeSync(fd); } catch { } }
  const e = ext(filePath);
  if (e === '.cbz' || e === '.zip' || e === '.epub') return 'zip';
  if (e === '.cbr' || e === '.rar') return 'rar';
  if (e === '.cb7' || e === '.7z') return '7z';
  if (e === '.cbt' || e === '.tar') return 'tar';
  if (e === '.pdf') return 'pdf';
  return null;
}

class NeedPasswordError extends Error {
  constructor(bad) { super(bad ? 'BAD_PASSWORD' : 'NEED_PASSWORD'); this.code = bad ? 'BAD_PASSWORD' : 'NEED_PASSWORD'; }
}

/** A tiny deferred helper. */
function deferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  promise.catch(() => { });
  return { promise, resolve, reject };
}

module.exports = {
  IMAGE_EXT, ARCHIVE_EXT, DOC_EXT, ext, isImage, isDocument, mimeOf, naturalCompare,
  sortEntryPaths, isJunkEntry, sniffType, NeedPasswordError, deferred,
};
