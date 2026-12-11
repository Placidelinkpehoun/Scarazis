'use strict';
const { app, BrowserWindow, protocol, ipcMain, dialog, shell, screen, nativeImage, clipboard, net, Menu, nativeTheme } = require('electron');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

// ---- Portable mode: a "data" folder next to the executable keeps everything local.
if (process.env.SCARAZIS_USERDATA) app.setPath('userData', process.env.SCARAZIS_USERDATA);
else if (app.isPackaged) {
  const portableDir = path.join(process.env.PORTABLE_EXECUTABLE_DIR || path.dirname(process.execPath), 'data');
  if (fs.existsSync(portableDir)) app.setPath('userData', portableDir);
}

const DEFAULTS = require('./defaults');
const { JsonStore, Library, deepMerge, guessInfo } = require('./store');
const books = require('./books');
const { listFolder, sibling, inspectDir, posterEntry } = require('./library');
const { Covers } = require('./covers');
const { Thumbs } = require('./thumbs');
const { cleanupStale } = require('./books/tempdir');
const { mimeOf } = require('./books/common');

const APP_ROOT = path.join(__dirname, '..');
const USER = app.getPath('userData');

protocol.registerSchemesAsPrivileged([{
  scheme: 'app',
  privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true },
}]);

if (!app.requestSingleInstanceLock()) { app.quit(); process.exit(0); }

let settings, library, thumbs, covers;
const windows = new Set();

// ------------------------------------------------------------------ helpers
function fileFromArgv(argv, cwd) {
  const args = argv.slice(app.isPackaged ? 1 : 2).filter((a) => a && !a.startsWith('-') && a !== '.');
  for (const a of args) {
    const p = path.resolve(cwd || process.cwd(), a);
    try { if (fs.existsSync(p) && p !== APP_ROOT) return p; } catch { }
  }
  return null;
}

function validBounds(b) {
  if (!b || !b.width || !b.height) return null;
  // The display it was on may have been unplugged: keep the bounds only if visible somewhere.
  const visible = screen.getAllDisplays().some((d) => {
    const a = d.workArea;
    return b.x + 80 < a.x + a.width && b.x + b.width - 80 > a.x && b.y >= a.y - 20 && b.y + 40 < a.y + a.height;
  });
  return visible ? b : { width: b.width, height: b.height };
}

function createWindow(openPath) {
  const ws = settings.data.window;
  const b = validBounds(ws.bounds) || { width: 1280, height: 860 };
  const win = new BrowserWindow({
    ...b,
    minWidth: 480, minHeight: 360,
    backgroundColor: '#141414',
    show: false,
    title: 'Scarazis',
    icon: path.join(APP_ROOT, 'build', 'icon.png'),
    autoHideMenuBar: true,
    frame: false,                 // window buttons live in the app toolbars
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      backgroundThrottling: false,
    },
  });
  win.removeMenu();
  win.__openPath = openPath || null;
  win.__books = new Set();
  windows.add(win);
  if (windows.size === 1 && ws.maximized) win.maximize();
  win.once('ready-to-show', () => win.show());
  win.loadURL('app://local/ui/index.html');

  const saveBounds = () => {
    if (win.isDestroyed() || win.isFullScreen() || win.isMinimized()) return;
    if (!win.isMaximized()) settings.data.window.bounds = win.getBounds();
    settings.data.window.maximized = win.isMaximized();
    settings.save(1000);
  };
  win.on('resize', saveBounds);
  win.on('move', saveBounds);
  win.on('maximize', () => win.webContents.send('maximized', true));
  win.on('unmaximize', () => win.webContents.send('maximized', false));
  win.on('enter-full-screen', () => { win.webContents.send('fullscreen', true); settings.data.window.fullscreen = true; settings.save(); });
  win.on('leave-full-screen', () => { win.webContents.send('fullscreen', false); settings.data.window.fullscreen = false; settings.save(); });
  win.webContents.on('before-input-event', (e, input) => {
    if (input.type === 'keyDown' && input.key === 'F12' && input.control && input.shift) win.webContents.toggleDevTools();
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('app://local/ui/')) e.preventDefault(); });
  win.on('closed', () => {
    for (const id of win.__books) books.closeBook(id);
    windows.delete(win);
  });
  return win;
}

function winOf(e) { return BrowserWindow.fromWebContents(e.sender); }

// ------------------------------------------------------------------ protocol
const LIB_ALLOWED = ['pdfjs-dist', 'pica', 'utif2', 'pako'];

async function handleRequest(req) {
  const url = new URL(req.url);
  const parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
  const head = { 'cache-control': 'no-store' };
  const notFound = () => new Response('Not found', { status: 404 });
  try {
    if (parts[0] === 'ui' || parts[0] === 'lib') {
      let base, rel;
      if (parts[0] === 'ui') { base = path.join(APP_ROOT, 'renderer'); rel = parts.slice(1); }
      else { if (!LIB_ALLOWED.includes(parts[1])) return notFound(); base = path.join(APP_ROOT, 'node_modules', parts[1]); rel = parts.slice(2); }
      const file = path.normalize(path.join(base, ...rel));
      if (!file.startsWith(base)) return notFound();
      const data = await fs.promises.readFile(file);
      return new Response(data, { headers: { 'content-type': mimeOf(file), 'cache-control': parts[0] === 'lib' ? 'max-age=31536000' : 'no-cache' } });
    }
    if (parts[0] !== 'api') return notFound();
    switch (parts[1]) {
      case 'page': {
        const b = books.getBook(parts[2]);
        if (!b) return notFound();
        const { data, mime } = await b.provider.read(Number(parts[3]));
        return new Response(data, { headers: { ...head, 'content-type': mime } });
      }
      case 'file': {
        const b = books.getBook(parts[2]);
        if (!b || b.kind !== 'pdf') return notFound();
        return net.fetch(pathToFileURL(b.provider.file).toString());
      }
      case 'epub': {
        const b = books.getBook(parts[2]);
        if (!b) return notFound();
        const name = parts.slice(3).join('/');
        const { data } = await b.provider.readName(name);
        return new Response(data, { headers: { ...head, 'content-type': mimeOf(name) } });
      }
      case 'thumb': {
        const key = (parts[2] || '').replace(/\.jpg$/, '');
        if (!/^[0-9a-f]{24}$/.test(key)) return notFound();
        const data = await fs.promises.readFile(thumbs.file(key));
        return new Response(data, { headers: { 'content-type': 'image/jpeg', 'cache-control': 'max-age=86400' } });
      }
      case 'cover': {
        const id = (parts[2] || '').replace(/\.jpg$/, '');
        if (!/^[0-9a-f]{24}$/.test(id)) return notFound();
        const data = await fs.promises.readFile(covers.file(id));
        return new Response(data, { headers: { 'content-type': 'image/jpeg', 'cache-control': 'no-cache' } });
      }
      case 'job': {
        const j = thumbs.takeJob(parts[2]);
        if (!j) return notFound();
        if (j.file) return net.fetch(pathToFileURL(j.file).toString());
        return new Response(j.data, { headers: { ...head, 'content-type': j.mime } });
      }
    }
  } catch (e) {
    return new Response(String(e && e.message || e), { status: e && e.code === 'NEED_PASSWORD' ? 401 : 500 });
  }
  return notFound();
}

// ------------------------------------------------------------------ IPC
function registerIpc() {
  const h = (ch, fn) => ipcMain.handle(ch, async (e, ...a) => {
    try { return { ok: true, value: await fn(e, ...a) }; } catch (err) {
      return { ok: false, error: String(err && err.message || err), code: err && err.code };
    }
  });

  h('app:init', (e) => {
    const win = winOf(e);
    const openPath = win.__openPath; win.__openPath = null;
    return {
      version: app.getVersion(), settings: settings.data, defaults: DEFAULTS, openPath,
      fullscreen: win.isFullScreen(), maximized: win.isMaximized(), firstWindow: windows.size === 1,
    };
  });
  h('settings:set', (e, patch) => {
    deepMerge(settings.data, patch);
    if (patch.keys) settings.data.keys = patch.keys; // replace, don't merge (deletions)
    settings.save();
    for (const w of windows) if (w.webContents !== e.sender) w.webContents.send('settings', settings.data);
    return settings.data;
  });
  h('settings:reset', () => {
    const keep = { general: { rootFolder: settings.data.general.rootFolder }, window: settings.data.window };
    settings.data = deepMerge(structuredClone(DEFAULTS), keep);
    settings.save();
    return settings.data;
  });

  h('dialog:openFile', async (e) => {
    const r = await dialog.showOpenDialog(winOf(e), {
      title: 'Ouvrir',
      properties: ['openFile'],
      filters: [
        { name: 'Documents', extensions: ['cbz', 'cbr', 'cb7', 'cbt', 'zip', 'rar', '7z', 'tar', 'pdf', 'epub', 'jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'tif', 'tiff', 'avif'] },
        { name: 'Tous les fichiers', extensions: ['*'] },
      ],
    });
    return r.canceled ? null : r.filePaths[0];
  });
  h('dialog:pickFolder', async (e, title, defaultPath) => {
    const r = await dialog.showOpenDialog(winOf(e), { title: title || 'Choisir un dossier', defaultPath: defaultPath || undefined, properties: ['openDirectory'] });
    return r.canceled ? null : r.filePaths[0];
  });

  h('lib:list', (e, dir) => listFolder(dir, library, covers));
  h('lib:exists', (e, p) => fs.existsSync(p));
  h('lib:recent', async () => {
    const out = [];
    const records = library.all();
    for (const p of library.history()) {
      const e = await posterEntry(p, records, covers);
      if (e.missing) continue;
      e.poster = false; // shown as a normal card in "Continuer la lecture"
      e.progress = e.progress || { page: 0, count: 0, finished: false, lastRead: p.time };
      out.push(e);
      if (out.length >= 30) break;
    }
    return out;
  });
  // History: posters of every document ever opened (kept even when the document is deleted).
  h('lib:history', async () => {
    const records = library.all();
    return Promise.all(library.history().map((p) => posterEntry(p, records, covers)));
  });
  h('lib:addPoster', (e, dir, source, info) => {
    const ok = library.addPoster(dir, source, info || guessInfo(source));
    covers.snapshot(source, thumbs);
    return ok;
  });
  h('lib:removePoster', (e, id) => library.removePoster(id));
  h('lib:update', (e, p, fields) => library.update(p, fields));
  h('lib:forget', (e, p) => library.remove(p));
  h('lib:clearHistory', () => library.clearHistory());
  h('lib:removeHistory', (e, p) => library.removeHistory(p));
  h('lib:get', (e, p) => library.get(p));
  h('lib:inspect', (e, p) => inspectDir(p));
  h('lib:isDir', async (e, p) => { try { return (await fs.promises.stat(p)).isDirectory(); } catch { return false; } });

  h('thumb:request', (e, p, isFolder) => thumbs.request(p, isFolder, settings.data.files.recursion));
  h('thumb:save', (e, key, bytes) => thumbs.save(key, bytes));
  h('thumb:clear', () => thumbs.clear());

  h('book:open', async (e, p, opts = {}) => {
    const win = winOf(e);
    const desc = await books.openBook(p, { password: opts.password, recursion: settings.data.files.recursion });
    win.__books.add(desc.id);
    desc.record = library.get(desc.path);
    if (!opts.preload) {
      library.touchHistory(desc.path, guessInfo(desc.path));
      covers.snapshot(desc.path, thumbs);
      library.update(desc.path, { lastRead: Date.now(), count: desc.count || desc.record?.count || 0 });
    }
    return desc;
  });
  h('book:opened', (e, p) => { library.touchHistory(p, guessInfo(p)); covers.snapshot(p, thumbs); library.update(p, { lastRead: Date.now() }); });
  h('book:close', (e, id) => { books.closeBook(id); winOf(e)?.__books.delete(id); });
  h('book:progress', (e, p, fields) => library.update(p, { ...fields, lastRead: Date.now() }));
  h('book:sibling', (e, p, dir) => sibling(p, dir, settings.data.files));

  h('shell:show', (e, p) => shell.showItemInFolder(p));
  h('clipboard:image', (e, bytes) => { clipboard.writeImage(nativeImage.createFromBuffer(Buffer.from(bytes))); });
  h('file:savePage', async (e, bytes, name) => {
    const r = await dialog.showSaveDialog(winOf(e), {
      defaultPath: path.join(app.getPath('pictures'), name || 'page.png'),
      filters: [{ name: 'Image', extensions: [path.extname(name || '.png').slice(1) || 'png'] }],
    });
    if (r.canceled || !r.filePath) return null;
    await fs.promises.writeFile(r.filePath, Buffer.from(bytes));
    return r.filePath;
  });

  h('win:fullscreen', (e, v) => { const w = winOf(e); w.setFullScreen(v === undefined ? !w.isFullScreen() : !!v); return w.isFullScreen(); });
  h('win:title', (e, t) => winOf(e).setTitle(t || 'Scarazis'));
  h('win:new', (e, p) => { createWindow(p || null); });
  h('win:close', (e) => winOf(e).close());
  h('win:minimize', (e) => winOf(e).minimize());
  h('win:maximize', (e) => { const w = winOf(e); if (w.isMaximized()) w.unmaximize(); else w.maximize(); return w.isMaximized(); });
  h('app:quit', () => app.quit());
}

// ------------------------------------------------------------------ lifecycle
app.on('second-instance', (e, argv, cwd) => {
  const p = fileFromArgv(argv, cwd);
  const win = BrowserWindow.getFocusedWindow() || [...windows].pop();
  if (!win) { createWindow(p); return; }
  if (win.isMinimized()) win.restore();
  win.focus();
  if (p) win.webContents.send('open-path', p);
});

app.whenReady().then(() => {
  nativeTheme.themeSource = 'dark';
  Menu.setApplicationMenu(null);
  settings = new JsonStore(path.join(USER, 'settings.json'), DEFAULTS);
  if (settings.loadedVersion && settings.loadedVersion < 2) {
    // v2: smooth scrolling is now off by default.
    settings.data.scroll.smooth = false;
    settings.data.settingsVersion = 2;
    settings.save();
  }
  library = new Library(USER);
  thumbs = new Thumbs(path.join(USER, 'thumbs'));
  covers = new Covers(path.join(USER, 'covers'));
  thumbs.onSaved = (source, file) => covers.fromThumb(source, file);
  cleanupStale();
  protocol.handle('app', handleRequest);
  registerIpc();
  createWindow(fileFromArgv(process.argv));
  registerFriendlyName();
});

/** Windows caches the name shown in "Open with": make sure it is just "Scarazis". */
function registerFriendlyName() {
  if (!app.isPackaged || process.platform !== 'win32') return;
  const { execFile } = require('child_process');
  const exe = process.env.PORTABLE_EXECUTABLE_FILE || process.execPath;
  const reg = (args) => execFile('reg', args, { windowsHide: true }, () => { });
  reg(['add', 'HKCU\\Software\\Classes\\Applications\\' + path.basename(exe), '/v', 'FriendlyAppName', '/t', 'REG_SZ', '/d', 'Scarazis', '/f']);
  reg(['add', 'HKCU\\Software\\Classes\\Local Settings\\Software\\Microsoft\\Windows\\Shell\\MuiCache', '/v', exe + '.FriendlyAppName', '/t', 'REG_SZ', '/d', 'Scarazis', '/f']);
}

app.on('window-all-closed', () => app.quit());
app.on('before-quit', () => {
  books.closeAll();
  if (settings?.data.general.clearHistoryOnExit) library.clearHistory();
  settings?.flush();
  library?.flush();
});
