import { t, setLanguage } from './i18n.js';
import { buildBindings, combosFromKey } from './actions.js';
import { Home } from './home.js';
import { Reader } from './reader/reader.js';
import { openSettings, openHelp } from './settings.js';
import { toast, modalOpen, menuOpen, closeMenu } from './ui.js';

const api = window.scara;

class App {
  async start() {
    const init = await api.init();
    this.version = init.version;
    this.settings = init.settings;
    this.defaults = init.defaults;
    this.fullscreen = init.fullscreen;
    this.bindings = buildBindings(this.settings.keys);
    this.applyLanguage();
    this.view = null;
    this.home = new Home(this);
    this.reader = new Reader(this);
    document.getElementById('app').append(this.home.root_, this.reader.root);

    document.addEventListener('keydown', (e) => this.onKeyDown(e));
    document.addEventListener('keyup', (e) => this.reader.onKeyUp(e));
    window.addEventListener('blur', () => { for (const k of [...this.reader.held.keys()]) this.reader.onKeyUp({ code: k }); });
    // Mouse back button in the library = parent folder.
    window.addEventListener('mouseup', (e) => { if (this.view === 'home' && e.button === 3 && !modalOpen()) { e.preventDefault(); this.home.up(); } });
    document.addEventListener('dragover', (e) => e.preventDefault());
    document.addEventListener('drop', (e) => this.onDrop(e));
    api.onOpenPath((p) => this.openBook(p));
    api.onFullscreen((v) => { this.fullscreen = v; this.reader.updateChrome(); document.body.classList.toggle('fs', v); });
    api.onMaximized((v) => document.body.classList.toggle('maximized', v));
    api.onSettings((s) => { const prev = this.settings; this.settings = s; this.bindings = buildBindings(s.keys); this.reader.onSettingsChanged(prev); });

    document.body.classList.toggle('fs', this.fullscreen);
    document.body.classList.toggle('maximized', !!init.maximized);
    if (init.openPath) {
      this.openBook(init.openPath);
    } else if (this.settings.general.resumeLastOnStartup && init.firstWindow) {
      const recent = await api.recent();
      if (recent[0]) this.openBook(recent[0].path); else this.showHome();
    } else this.showHome();
  }

  openSettingsTab(tab) { openSettings(this, tab); }

  applyLanguage() { setLanguage(this.settings.general.language); }

  async setSettings(patch) {
    const prev = this.settings;
    this.settings = await api.setSettings(patch);
    this.bindings = buildBindings(this.settings.keys);
    if (this.reader) this.reader.onSettingsChanged(prev);
    return this.settings;
  }

  async resetSettings() {
    const prev = this.settings;
    this.settings = await api.resetSettings();
    this.bindings = buildBindings(this.settings.keys);
    this.applyLanguage();
    this.reader.onSettingsChanged(prev);
  }

  showView(v) {
    this.view = v;
    this.home.root_.classList.toggle('active', v === 'home');
    this.reader.root.classList.toggle('active', v === 'reader');
  }

  async showHome() {
    const from = this.reader.book?.path;
    this.reader.close();
    if (this.fullscreen) api.setFullscreen(false);
    this.showView('home');
    await this.home.returnFrom(from);
  }

  async openBook(path) { closeMenu(); return this.reader.open(path); }

  async onDrop(e) {
    e.preventDefault();
    const f = e.dataTransfer?.files?.[0];
    const p = f ? api.pathForFile(f) : null;
    if (p) this.openBook(p);
  }

  /** Global keyboard dispatch. */
  onKeyDown(e) {
    if (modalOpen()) return;
    if (menuOpen() && e.key === 'Escape') { closeMenu(); e.preventDefault(); return; }
    const tag = e.target?.tagName;
    if ((tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') && e.key !== 'F11' && e.key !== 'F1') return;
    if (this.view === 'home') {
      if (this.home.onKeyDown(e)) return;
      for (const c of combosFromKey(e)) {
        const act = this.bindings.map.get(c);
        if (act && ['openFile', 'settings', 'help', 'fullscreen', 'newWindow', 'quit', 'resumeLast'].includes(act)) { e.preventDefault(); this.runAction(act); return; }
      }
      return;
    }
    this.reader.onKeyDown(e);
  }

  /** Runs an action from any source (keyboard, mouse, toolbar, menu). */
  runAction(act, ctx = {}) {
    switch (act) {
      case 'fullscreen': api.setFullscreen(); return true;
      case 'library': this.showHome(); return true;
      case 'openFile': api.openFileDialog().then((p) => p && this.openBook(p)); return true;
      case 'settings': openSettings(this, this.view === 'reader' ? 'view' : 'general'); return true;
      case 'help': openHelp(this); return true;
      case 'newWindow': api.newWindow(); return true;
      case 'quit': api.quit(); return true;
      case 'resumeLast':
        api.recent().then((list) => {
          const cur = this.reader.book?.path?.toLowerCase();
          const r = list.find((x) => x.path.toLowerCase() !== cur);
          if (r) this.openBook(r.path); else toast(t('reader.noLastFile'));
        });
        return true;
    }
    if (this.view === 'reader') return this.reader.run(act, ctx);
    return false;
  }
}

const app = new App();
window.__app = app;
app.start().catch((e) => { console.error(e); document.body.textContent = 'Erreur de démarrage : ' + e.message; });
