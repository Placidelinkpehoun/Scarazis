'use strict';
const fs = require('fs');
const path = require('path');
const { isDocument, isImage, naturalCompare, ext } = require('./books/common');
const { keyOf } = require('./store');

async function readdirSafe(dir) {
  try { return await fs.promises.readdir(dir, { withFileTypes: true }); } catch { return []; }
}

/** Runs async fn over items with limited concurrency. */
async function pMap(items, fn, limit = 8) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) { const k = i++; out[k] = await fn(items[k], k); }
  }));
  return out;
}

/** Quick look into a folder: what does it contain? */
async function inspectDir(dir) {
  const items = await readdirSafe(dir);
  let docs = 0, images = 0, dirs = 0;
  for (const it of items) {
    if (it.name.startsWith('.') || it.name.startsWith('$')) continue;
    if (it.isDirectory()) dirs++;
    else if (isDocument(it.name)) docs++;
    else if (isImage(it.name)) images++;
  }
  return { docs, images, dirs };
}

/**
 * Lists a library folder: sub-folders, documents and image folders (folders that only
 * hold images are books themselves).
 */
async function listFolder(dir, library, covers) {
  const items = await readdirSafe(dir);
  const records = library.all();
  const entries = [];
  let looseImages = 0;
  const subdirs = [];
  for (const it of items) {
    if (it.name.startsWith('.') || it.name.startsWith('$') || /^(System Volume Information|desktop\.ini|thumbs\.db)$/i.test(it.name)) continue;
    const full = path.join(dir, it.name);
    if (it.isDirectory()) subdirs.push(full);
    else if (isDocument(it.name)) entries.push({ type: 'book', path: full, name: it.name.replace(/\.[^.]+$/, ''), ext: ext(it.name).slice(1) });
    else if (isImage(it.name)) looseImages++;
  }
  await pMap(subdirs, async (full) => {
    const info = await inspectDir(full);
    const name = path.basename(full);
    if (info.images > 0 && info.docs === 0 && info.dirs === 0) entries.push({ type: 'book', path: full, name, ext: 'dossier', folderBook: true, images: info.images });
    else if (info.images > 0 && info.docs === 0) {
      // Images + sub-folders (chapters): still readable as one book with recursion.
      entries.push({ type: 'book', path: full, name, ext: 'dossier', folderBook: true, images: info.images, hasChapters: true });
    } else entries.push({ type: 'folder', path: full, name, count: info.docs + info.dirs });
  });
  await pMap(entries, async (e) => {
    try {
      const st = await fs.promises.stat(e.path);
      e.mtime = st.mtimeMs; e.size = st.isFile() ? st.size : 0; e.added = st.birthtimeMs || st.mtimeMs;
    } catch { }
    if (e.type === 'book') {
      const r = records[keyOf(e.path)];
      if (r) e.progress = { page: r.page || 0, count: r.count || 0, finished: !!r.finished, lastRead: r.lastRead || 0 };
    } else {
      // Folder progress: books read below this folder.
      const prefix = keyOf(e.path) + path.sep;
      let read = 0, started = 0, lastRead = 0;
      for (const [k, r] of Object.entries(records)) {
        if (!k.startsWith(prefix)) continue;
        if (r.finished) read++; else if (r.page > 0) started++;
        lastRead = Math.max(lastRead, r.lastRead || 0);
      }
      e.stats = { read, started, lastRead };
    }
  }, 16);
  // Posters placed in this folder (independent cards), without duplicating a document already here.
  const here = new Set(entries.map((e) => keyOf(e.path)));
  for (const p of library.posters(dir)) {
    if (here.has(keyOf(p.source))) continue;
    here.add(keyOf(p.source));
    entries.push(await posterEntry(p, records, covers));
  }
  entries.sort((a, b) => (a.type === b.type ? naturalCompare(a.name, b.name) : a.type === 'folder' ? -1 : 1));
  return { dir, entries, looseImages };
}

/** Card data of a poster: works whether or not the document still exists. */
async function posterEntry(p, records, covers) {
  let exists = false;
  try { await fs.promises.access(p.source); exists = true; } catch { }
  const r = records[keyOf(p.source)];
  return {
    type: 'book', poster: true, posterId: p.id, place: p.place, path: p.source,
    name: p.name || path.basename(p.source), ext: p.ext || '', folderBook: !!p.folderBook,
    cover: covers.url(p.source), missing: !exists, added: p.created, time: p.time,
    progress: r ? { page: r.page || 0, count: r.count || 0, finished: !!r.finished, lastRead: r.lastRead || p.time || 0 } : undefined,
  };
}

/** Documents (or image folders) that can represent a folder's cover, best first. */
async function findFolderCover(dir, depth = 0, out = [], max = 4) {
  const items = (await readdirSafe(dir)).filter((i) => !i.name.startsWith('.')).sort((a, b) => naturalCompare(a.name, b.name));
  if (items.some((i) => i.isFile() && isImage(i.name))) out.push(dir);
  for (const it of items) {
    if (out.length >= max) return out;
    if (it.isFile() && isDocument(it.name)) out.push(path.join(dir, it.name));
  }
  if (depth >= 3) return out;
  for (const it of items.filter((i) => i.isDirectory())) {
    if (out.length >= max) break;
    await findFolderCover(path.join(dir, it.name), depth + 1, out, max);
  }
  return out;
}

/** Next / previous readable item next to a book (for "fichier suivant"). */
async function sibling(bookPath, dir, opts) {
  const parent = path.dirname(bookPath);
  const items = await readdirSafe(parent);
  const list = [];
  for (const it of items) {
    if (it.name.startsWith('.')) continue;
    const full = path.join(parent, it.name);
    if (it.isFile() && isDocument(it.name) && opts.includeArchivesInNext !== false) list.push(full);
    else if (it.isDirectory() && opts.includeFoldersInNext !== false) {
      const info = await inspectDir(full);
      if (info.images > 0) list.push(full);
    }
  }
  if (!list.some((p) => keyOf(p) === keyOf(bookPath))) list.push(bookPath);
  list.sort((a, b) => naturalCompare(path.basename(a), path.basename(b)));
  const i = list.findIndex((p) => keyOf(p) === keyOf(bookPath));
  return list[i + dir] || null;
}

module.exports = { listFolder, findFolderCover, sibling, inspectDir, posterEntry };
