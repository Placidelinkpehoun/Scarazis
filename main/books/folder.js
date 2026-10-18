'use strict';
const fs = require('fs');
const path = require('path');
const { isImage, sortEntryPaths, mimeOf } = require('./common');

async function collectImages(root, maxDepth) {
  const out = [];
  async function walk(dir, depth) {
    let items;
    try { items = await fs.promises.readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const it of items) {
      if (it.name.startsWith('.')) continue;
      const full = path.join(dir, it.name);
      if (it.isDirectory()) { if (depth < maxDepth) await walk(full, depth + 1); }
      else if (isImage(it.name)) out.push(path.relative(root, full));
    }
  }
  await walk(root, 0);
  return sortEntryPaths(out);
}

/** A folder of loose images (with configurable sub-folder recursion). */
class FolderProvider {
  constructor(dir, recursion = 0) { this.dir = dir; this.recursion = recursion; this.pages = []; }

  async open() {
    const rel = await collectImages(this.dir, this.recursion);
    this.pages = rel.map((r) => ({ name: r.replace(/\\/g, '/'), full: path.join(this.dir, r) }));
    return this;
  }

  indexOfFile(file) {
    const f = path.resolve(file).toLowerCase();
    return Math.max(0, this.pages.findIndex((p) => p.full.toLowerCase() === f));
  }

  async read(i) {
    const p = this.pages[i];
    if (!p) throw new Error('PAGE_OUT_OF_RANGE');
    return { data: await fs.promises.readFile(p.full), mime: mimeOf(p.name) };
  }

  async readCover() { return this.read(0); }
  close() { }
}

module.exports = { FolderProvider, collectImages };
