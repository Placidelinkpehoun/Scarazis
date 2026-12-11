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

const HISTORY = '::history';
const crypto = require('crypto');
function newId() { return crypto.randomBytes(8).toString('hex'); }
function cleanInfo(info) {
  const o = {};
  for (const k of ['name', 'ext', 'folderBook']) if (info[k] !== undefined) o[k] = info[k];
  return o;
}
/** Name / format from a path (when the document is not at hand). */
function guessInfo(p) {
  let isDir = false;
  try { isDir = fs.statSync(p).isDirectory(); } catch { }
  const base = path.basename(p);
  return isDir ? { name: base, ext: 'dossier', folderBook: true } : { name: base.replace(/\.[^.]+$/, ''), ext: path.extname(base).slice(1).toLowerCase(), folderBook: false };
}

/** Normalised key for a path (Windows paths are case-insensitive). */
function keyOf(p) { return path.resolve(p).replace(/[\\/]+$/, '').toLowerCase(); }

class Library {
  constructor(dir) {
    this.store = new JsonStore(path.join(dir, 'library.json'), { books: {}, history: [], posters: [] });
    this.migrate();
  }
  /** v1 kept a path-only history and path-only posters: turn them into poster records. */
  migrate() {
    const d = this.store.data;
    let changed = false;
    for (const h of d.history || []) {
      if (!d.posters.some((x) => x.place === HISTORY && keyOf(x.source) === keyOf(h.path))) {
        d.posters.push({ id: newId(), place: HISTORY, source: h.path, ...guessInfo(h.path), created: h.time, time: h.time });
      }
      changed = true;
    }
    d.history = [];
    for (const p of d.posters) {
      if (p.target && !p.source) { p.source = p.target; p.place = p.dir; delete p.target; delete p.dir; changed = true; }
      if (!p.id) { p.id = newId(); changed = true; }
      if (!p.name) { Object.assign(p, guessInfo(p.source)); changed = true; }
    }
    if (changed) this.store.save();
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
  // ---------------------------------------------------------------- posters
  // A poster is an independent card: name, format and a stored cover of a document, plus the
  // path of the document (used to open it while it still exists). It survives the deletion of
  // the document. The History is the special place HISTORY, filled automatically.
  posterList() { return this.store.data.posters; }
  touchHistory(source, info = {}) {
    const k = keyOf(source);
    const list = this.store.data.posters;
    let p = list.find((x) => x.place === HISTORY && keyOf(x.source) === k);
    if (!p) { p = { id: newId(), place: HISTORY, source: path.resolve(source), created: Date.now() }; list.push(p); }
    Object.assign(p, cleanInfo(info), { time: Date.now() });
    const hist = list.filter((x) => x.place === HISTORY).sort((x, y) => y.time - x.time);
    if (hist.length > 5000) { const drop = new Set(hist.slice(5000)); this.store.data.posters = list.filter((x) => !drop.has(x)); }
    this.store.save();
    return p;
  }
  /** Posters of the History, most recently opened first. */
  history() { return this.store.data.posters.filter((x) => x.place === HISTORY).sort((x, y) => y.time - x.time); }
  /** Posters placed in a library folder. */
  posters(dir) {
    const k = keyOf(dir);
    return this.store.data.posters.filter((x) => x.place !== HISTORY && keyOf(x.place) === k);
  }
  addPoster(dir, source, info = {}) {
    const kd = keyOf(dir), ks = keyOf(source);
    if (this.store.data.posters.some((x) => x.place !== HISTORY && keyOf(x.place) === kd && keyOf(x.source) === ks)) return false;
    this.store.data.posters.push({ id: newId(), place: path.resolve(dir), source: path.resolve(source), ...cleanInfo(info), created: Date.now(), time: Date.now() });
    this.store.save();
    return true;
  }
  removePoster(id) { this.store.data.posters = this.store.data.posters.filter((x) => x.id !== id); this.store.save(); }
  removeHistory(source) {
    const k = keyOf(source);
    this.store.data.posters = this.store.data.posters.filter((x) => !(x.place === HISTORY && keyOf(x.source) === k));
    this.store.save();
  }
  clearHistory() { this.store.data.posters = this.store.data.posters.filter((x) => x.place !== HISTORY); this.store.save(); }
  flush() { this.store.flush(); }
}

module.exports = { JsonStore, Library, keyOf, deepMerge, HISTORY, guessInfo };
