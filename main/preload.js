'use strict';
const { contextBridge, ipcRenderer, webUtils } = require('electron');

async function call(ch, ...args) {
  const r = await ipcRenderer.invoke(ch, ...args);
  if (!r.ok) { const e = new Error(r.error); e.code = r.code; throw e; }
  return r.value;
}

const on = (ch) => (fn) => { const l = (e, ...a) => fn(...a); ipcRenderer.on(ch, l); return () => ipcRenderer.removeListener(ch, l); };

contextBridge.exposeInMainWorld('scara', {
  init: () => call('app:init'),
  setSettings: (patch) => call('settings:set', patch),
  resetSettings: () => call('settings:reset'),

  openFileDialog: () => call('dialog:openFile'),
  pickFolder: (title, defaultPath) => call('dialog:pickFolder', title, defaultPath),

  listFolder: (dir) => call('lib:list', dir),
  exists: (p) => call('lib:exists', p),
  isDir: (p) => call('lib:isDir', p),
  recent: () => call('lib:recent'),
  updateRecord: (p, fields) => call('lib:update', p, fields),
  forget: (p) => call('lib:forget', p),
  getRecord: (p) => call('lib:get', p),
  clearHistory: () => call('lib:clearHistory'),
  removeHistory: (p) => call('lib:removeHistory', p),
  history: () => call('lib:history'),
  addPoster: (dir, source, info) => call('lib:addPoster', dir, source, info),
  removePoster: (id) => call('lib:removePoster', id),

  requestThumb: (p, isFolder) => call('thumb:request', p, isFolder),
  saveThumb: (key, bytes) => call('thumb:save', key, bytes),
  clearThumbs: () => call('thumb:clear'),

  openBook: (p, opts) => call('book:open', p, opts),
  closeBook: (id) => call('book:close', id),
  markOpened: (p) => call('book:opened', p),
  saveProgress: (p, fields) => call('book:progress', p, fields),
  sibling: (p, dir) => call('book:sibling', p, dir),

  showInFolder: (p) => call('shell:show', p),
  copyImage: (bytes) => call('clipboard:image', bytes),
  savePage: (bytes, name) => call('file:savePage', bytes, name),

  setFullscreen: (v) => call('win:fullscreen', v),
  setTitle: (t) => call('win:title', t),
  newWindow: (p) => call('win:new', p),
  closeWindow: () => call('win:close'),
  minimize: () => call('win:minimize'),
  toggleMaximize: () => call('win:maximize'),
  quit: () => call('app:quit'),

  pathForFile: (f) => { try { return webUtils.getPathForFile(f); } catch { return null; } },
  onOpenPath: on('open-path'),
  onFullscreen: on('fullscreen'),
  onMaximized: on('maximized'),
  onSettings: on('settings'),
});
