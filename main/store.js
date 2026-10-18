'use strict';
const fs = require('fs');
const path = require('path');

/** Small JSON file store with debounced, atomic writes. */
class JsonStore {
  constructor(file, defaults = {}) {
    this.file = file;
    this.timer = null;
    let data = {};
    try { data = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {
      try { data = JSON.parse(fs.readFileSync(file + '.bak', 'utf8')); } catch { }
    }
    this.loadedVersion = data.settingsVersion || (Object.keys(data).length ? 1 : null);
    this.data = deepMerge(structuredClone(defaults), data);
  }
  save(delay = 400) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), delay);
  }
  flush() {
    clearTimeout(this.timer); this.timer = null;
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = this.file + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(this.data));
      if (fs.existsSync(this.file)) fs.copyFileSync(this.file, this.file + '.bak');
      fs.renameSync(tmp, this.file);
    } catch (e) { console.error('store write failed', this.file, e); }
  }
}

function isObj(v) { return v && typeof v === 'object' && !Array.isArray(v); }
function deepMerge(base, over) {
  if (!isObj(over)) return base;
  for (const [k, v] of Object.entries(over)) {
    if (isObj(v) && isObj(base[k])) deepMerge(base[k], v);
    else base[k] = v;
  }
  return base;
}

/** Normalised key for a path (Windows paths are case-insensitive). */
function keyOf(p) { return path.resolve(p).replace(/[\\/]+$/, '').toLowerCase(); }

class Library {
  constructor(dir) {
    this.store = new JsonStore(path.join(dir, 'library.json'), { books: {}, history: [] });
  }
  get(p) { return this.store.data.books[keyOf(p)] || null; }
  all() { return this.store.data.books; }
  /** Merges fields into the record of a book. */
  update(p, fields) {
    const k = keyOf(p);
    const rec = this.store.data.books[k] || { path: path.resolve(p) };
    Object.assign(rec, fields, { path: path.resolve(p) });
    if (fields.overrides) rec.overrides = { ...(this.store.data.books[k]?.overrides || {}), ...fields.overrides };
    this.store.data.books[k] = rec;
    this.store.save();
    return rec;
  }
  remove(p) { delete this.store.data.books[keyOf(p)]; this.store.save(); }
  pushHistory(p) {
    const k = keyOf(p);
    const h = this.store.data.history.filter((x) => keyOf(x.path) !== k);
    h.unshift({ path: path.resolve(p), time: Date.now() });
    this.store.data.history = h.slice(0, 60);
    this.store.save();
  }
  history() { return this.store.data.history; }
  removeHistory(p) {
    const k = keyOf(p);
    this.store.data.history = this.store.data.history.filter((x) => keyOf(x.path) !== k);
    this.store.save();
  }
  clearHistory() { this.store.data.history = []; this.store.save(); }
  flush() { this.store.flush(); }
}

module.exports = { JsonStore, Library, keyOf, deepMerge };
