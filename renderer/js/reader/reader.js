import { t } from '../i18n.js';
import { icon } from '../icons.js';
import { el, iconButton, toast, contextMenu, prompt, debounce, basename, menuOpen, modalOpen, closeMenu } from '../ui.js';
import { comboFromWheel, comboFromMouse, combosFromKey, prettyCombo } from '../actions.js';
import { ImageSource, PdfSource } from './sources.js';
import { rotatedSize } from './process.js';
import { Scroller } from './scroller.js';
import { EpubTextView } from './epubtext.js';

const api = window.scara;
const VIEW_KEYS = ['layout', 'manga', 'fit', 'coverAlone', 'split', 'noEnlarge'];
const FITS = ['screen', 'width', 'height', 'none'];
const SCROLL_DIRS = { scrollDown: 'down', scrollUp: 'up', scrollLeft: 'left', scrollRight: 'right' };

export class Reader {
  constructor(app) {
    this.app = app;
    this.book = null;
    this.source = null;
    this.text = null;          // EpubTextView for text EPUB
    this.pos = 0; this.sub = 0; this.spread = []; this.crop = null;
    this.zoom = 1;
    this.rotAll = 0; this.rot = new Map();
    this.vs = {};
    this.showToken = 0;
    this.attempts = 0; this.lastAttempt = 0; this.lastWheelTurn = 0;
    this.pre = null;           // preloaded next book
    this.slideTimer = null;
    this.held = new Map();     // key code -> { timer }
    this.build();
    this.scroller = new Scroller(this.viewport);
    this.saveProgress = debounce(() => this.persistProgress(), 500);
    this.relayout = debounce(() => this.renderView(this.showToken, 'keep'), 90);
    this.zoomRender = debounce(() => this.renderView(this.showToken, 'keep-anchor'), 140);
    new ResizeObserver(() => { if (this.book) { this.applyCssSizes(); this.relayout(); } }).observe(this.viewport);
  }

  get s() { return this.app.settings; }

  // ------------------------------------------------------------------ DOM
  build() {
    const b = (name, act, title) => iconButton(name, title || t('act.' + act), () => this.app.runAction(act), { 'data-act': act });
    this.titleEl = el('div.r-title');
    this.pageBtn = el('button.r-pagebtn', { type: 'button', title: t('act.gotoPage'), onclick: () => this.run('gotoPage') });
    this.fitBtn = el('button.ibtn', { type: 'button', title: t('act.cycleFit'), onclick: (e) => this.fitMenu(e) });
    this.zoomLabel = el('button.r-zoom', { type: 'button', title: t('act.zoomReset'), onclick: () => this.run('zoomReset') });
    this.navGroup = el('div.tb-group.r-nav',
      b('prevFile', 'prevFile'), b('first', 'firstPage'), b('chevLeft', 'prevPage'),
      this.pageBtn,
      b('chevRight', 'nextPage'), b('last', 'lastPage'), b('nextFile', 'nextFile'));
    this.toolbar = el('div.r-toolbar',
      el('div.tb-group', b('library', 'library'), b('open', 'openFile')),
      this.navGroup,
      this.titleEl,
      el('div.tb-group',
        b('double', 'toggleDouble'), b('shift', 'shiftPage'), b('manga', 'toggleManga'), b('split', 'toggleSplit'),
        this.fitBtn, b('zoomOut', 'zoomOut'), this.zoomLabel, b('zoomIn', 'zoomIn'),
        b('rotate', 'rotateCW'), b('color', 'toggleAutoColor')),
      el('div.tb-group', b('thumbs', 'toggleThumbs'), b('play', 'slideshow'), b('fullscreen', 'fullscreen'), b('settings', 'settings')));
    this.pagesEl = el('div.r-pages');
    this.stage = el('div.r-stage', {}, this.pagesEl);
    this.viewport = el('div.r-viewport', { tabindex: '-1' }, this.stage);
    this.info = el('div.r-info');
    this.progressLine = el('div.r-progress', {}, el('div'));
    this.spinner = el('div.r-spinner');
    this.message = el('div.r-message');
    this.anchorEl = el('div.r-anchor', { html: icon('fitScreen') });
    this.edgeEl = el('div.r-edge');
    this.loadBar = el('div.r-loadbar', {}, el('span'), el('div.r-loadbar-track', {}, el('i')));
    this.thumbList = el('div.r-thumblist');
    this.slider = el('input.r-slider', { type: 'range', min: 1, max: 1, value: 1, oninput: () => this.onSlider(), onchange: () => this.onSlider(true) });
    this.thumbBar = el('div.r-thumbs', {}, this.thumbList, this.slider);
    this.main = el('div.r-main', {}, this.viewport, this.info, this.progressLine, this.spinner, this.message, this.anchorEl, this.edgeEl, this.loadBar);
    this.root = el('section.view.reader#reader', {}, this.toolbar, this.main, this.thumbBar);
    this.bindPointer();
    this.thumbBar.addEventListener('wheel', (e) => this.onThumbWheel(e), { passive: false });
    this.toolbar.addEventListener('mouseenter', () => this.root.classList.add('tb-hover'));
    this.toolbar.addEventListener('mouseleave', () => this.root.classList.remove('tb-hover'));
  }

  // ------------------------------------------------------------------ open / close
  async open(path, opts = {}) {
    this.stopSlideshow();
    this.app.showView('reader');
    this.setBusy(true);
    this.message.textContent = '';
    let desc;
    try {
      desc = await this.openDesc(path, opts.password);
    } catch (e) {
      this.setBusy(false);
      if (e.code === 'CANCELLED') { if (!this.book) this.app.showHome(); return false; }
      console.error(e);
      toast(e.code === 'UNSUPPORTED' ? t('reader.unsupported') : t('reader.error') + ' — ' + e.message, 3500);
      if (!this.book) this.app.showHome();
      return false;
    }
    let source;
    try {
      source = await this.makeSource(desc);
    } catch (e) {
      api.closeBook(desc.id);
      this.setBusy(false);
      toast(t('reader.error') + ' — ' + e.message, 3500);
      if (!this.book) this.app.showHome();
      return false;
    }
    if (!source.count) {
      api.closeBook(desc.id); source.close?.();
      this.setBusy(false);
      toast(t('reader.noPages'), 3000);
      if (!this.book) this.app.showHome();
      return false;
    }
    this.closeCurrent();
    this.book = desc;
    this.count = source.count;
    if (source instanceof EpubTextView) { this.text = source; this.source = null; } else { this.source = source; this.text = null; }
    this.source?.setCacheSize(this.s.perf.cacheSize);
    this.rot = new Map(); this.rotAll = 0; this.shifted = false;
    this.zoom = 1;
    this.loadViewState();
    const rec = desc.record || {};
    let start = 0;
    if (opts.page === 'last') start = this.count - 1;
    else if (Number.isInteger(opts.page)) start = opts.page;
    else if (desc.startPage > 0) start = desc.startPage;
    else if (rec.page > 0 && !(rec.finished && rec.page >= this.count - 1)) start = rec.page;
    start = Math.max(0, Math.min(this.count - 1, start));
    if (rec.count !== this.count) api.saveProgress(desc.path, { count: this.count, page: rec.page || 0 });
    api.setTitle(`${desc.name} — Scarazis`);
    this.titleEl.textContent = desc.name;
    this.titleEl.title = desc.path;
    this.slider.max = String(this.count);
    this.buildThumbs();
    this.updateChrome();
    this.renderCache?.clear();
    await this.show(start, { scroll: opts.page === 'last' ? 'end' : 'start', sub: opts.page === 'last' ? 1 : 0 });
    this.startFullLoad(start);
    this.setBusy(false);
    this.viewport.focus({ preventScroll: true });
    this.schedulePreload();
    return true;
  }

  async openDesc(path, password) {
    if (this.pre && this.pre.path.toLowerCase() === path.toLowerCase() && this.pre.desc) {
      const pre = this.pre; this.pre = null;
      await api.markOpened(pre.desc.path);
      pre.desc.record = await api.getRecord(pre.desc.path);
      this.preSource = pre.source;
      return pre.desc;
    }
    this.closePreload();
    let error = null;
    for (; ;) {
      try {
        return await api.openBook(path, { password });
      } catch (e) {
        if (e.code !== 'NEED_PASSWORD' && e.code !== 'BAD_PASSWORD' && !/NEED_PASSWORD|BAD_PASSWORD/.test(e.message)) throw e;
        if (password) error = t('reader.badPassword');
        password = await prompt({ title: t('reader.passwordTitle'), text: t('reader.passwordText', { f: basename(path) }), type: 'password', error });
        if (password === null) { const c = new Error('cancelled'); c.code = 'CANCELLED'; throw c; }
      }
    }
  }

  async makeSource(desc) {
    if (this.preSource && this.preSource.book.id === desc.id) { const s = this.preSource; this.preSource = null; return s; }
    if (desc.kind === 'pdf') return new PdfSource(desc).init();
    if (desc.kind === 'epub-text') return new EpubTextView(desc, this);
    return new ImageSource(desc);
  }

  closeCurrent() {
    if (!this.book) return;
    this.saveProgress.cancel();
    this.persistProgress();
    this.source?.close();
    this.text?.close();
    api.closeBook(this.book.id);
    this.book = null; this.source = null; this.text = null;
    this.renderCache?.clear();
    this.loadBar.classList.remove('show');
    this.pagesEl.replaceChildren();
    this.thumbList.replaceChildren();
    this.thumbObserver?.disconnect();
  }

  /** Leaves the reader (to the library). */
  close() {
    this.stopSlideshow();
    this.closePreload();
    this.closeCurrent();
    api.setTitle('Scarazis');
  }

  loadViewState() {
    const v = this.s.view;
    this.vs = { layout: v.layout, manga: v.manga, fit: v.fit, coverAlone: v.coverAlone, split: false, noEnlarge: v.noEnlarge };
    const ov = this.s.general.perBookSettings ? this.book.record?.overrides : null;
    if (ov) for (const k of VIEW_KEYS) if (ov[k] !== undefined) this.vs[k] = ov[k];
    if (this.book.rtl && (!ov || ov.manga === undefined)) this.vs.manga = true;
  }

  setView(key, value) {
    this.vs[key] = value;
    if (this.s.general.perBookSettings && this.book) {
      api.updateRecord(this.book.path, { overrides: { [key]: value } });
      if (this.book.record) this.book.record.overrides = { ...(this.book.record.overrides || {}), [key]: value };
    } else if (key !== 'split') this.app.setSettings({ view: { [key]: value } });
  }

  // ------------------------------------------------------------------ spreads
  async dims(i) {
    if (this.text) return { w: 1, h: 1 };
    const d = await this.source.getDims(i);
    return rotatedSize(d.w, d.h, this.rotOf(i));
  }
  rotOf(i) { return ((this.rotAll + (this.rot.get(i) || 0)) % 360 + 360) % 360; }
  async isWide(i) { const d = await this.dims(i); return d.w > d.h * 1.02; }

  async spreadAt(pos) {
    if (this.text || this.vs.layout !== 'double' || this.vs.split) return [pos];
    if (pos === 0 && this.vs.coverAlone) return [0];
    if (pos >= this.count - 1) return [pos];
    if (this.s.view.detectSpreads) {
      const [a, b] = await Promise.all([this.isWide(pos), this.isWide(pos + 1)]);
      if (a || b) return [pos];
    }
    return [pos, pos + 1];
  }

  async prevStart(pos) {
    if (pos <= 0) return 0;
    if (this.text || this.vs.layout !== 'double' || this.vs.split) return pos - 1;
    const p = pos - 1;
    if (p === 0) return 0;
    if (p === 1 && this.vs.coverAlone) return 1;
    if (this.s.view.detectSpreads) {
      const [a, b] = await Promise.all([this.isWide(p), this.isWide(p - 1)]);
      if (a || b) return p;
    }
    return p - 1;
  }

  // ------------------------------------------------------------------ display
  async show(pos, { scroll = 'start', sub = 0 } = {}) {
    if (!this.book) return;
    const token = ++this.showToken;
    pos = Math.max(0, Math.min(this.count - 1, pos));
    const busy = setTimeout(() => token === this.showToken && this.setBusy(true), 450);
    try {
      const spread = await this.spreadAt(pos);
      if (token !== this.showToken) return;
      let crop = null;
      if (this.vs.split && spread.length === 1 && !this.text && await this.isWide(pos)) {
        sub = sub ? 1 : 0;
        crop = (sub === 0) !== this.vs.manga ? 'left' : 'right';
      } else sub = 0;
      if (token !== this.showToken) return;
      const changed = pos !== this.pos || sub !== this.sub;
      this.pos = pos; this.sub = sub; this.spread = spread; this.crop = crop;
      if (!this.s.view.keepZoom && changed) this.zoom = 1;
      this.attempts = 0;
      await this.renderView(token, scroll);
      if (token !== this.showToken) return;
      this.afterShow();
    } catch (e) {
      if (token === this.showToken) { console.error(e); this.message.textContent = t('reader.error') + ' — ' + (e.message || e); }
    } finally {
      clearTimeout(busy);
      if (token === this.showToken) this.setBusy(false);
    }
  }

  /** Computes CSS sizes of the visible pages. */
  async computeLayout(spread = this.spread, crop = this.crop) {
    const vw = this.viewport.clientWidth, vh = this.viewport.clientHeight;
    const order = this.vs.manga ? [...spread].reverse() : [...spread];
    const items = [];
    for (const i of order) {
      const d = await this.dims(i);
      items.push({ i, w: crop ? d.w / 2 : d.w, h: d.h, rot: this.rotOf(i), crop });
    }
    const gap = items.length > 1 ? this.s.view.pageGap : 0;
    let W, H;
    if (items.length > 1 && this.s.view.alignHeights) {
      const Hc = Math.max(...items.map((x) => x.h));
      for (const x of items) { x.k = Hc / x.h; }
      W = items.reduce((a, x) => a + x.w * x.k, 0); H = Hc;
    } else {
      for (const x of items) x.k = 1;
      W = items.reduce((a, x) => a + x.w, 0); H = Math.max(...items.map((x) => x.h));
    }
    const availW = Math.max(50, vw - gap), availH = Math.max(50, vh);
    let s;
    switch (this.vs.fit) {
      case 'width': s = availW / W; break;
      case 'height': s = availH / H; break;
      case 'none': s = 1; break;
      default: s = Math.min(availW / W, availH / H);
    }
    if (this.vs.noEnlarge && this.vs.fit !== 'none') s = Math.min(s, 1);
    this.baseScale = s;
    s *= this.zoom;
    for (const x of items) { x.cw = x.w * x.k * s; x.ch = x.h * x.k * s; }
    return { items, gap };
  }

  async renderView(token, scroll) {
    if (!this.book || token !== this.showToken) return;
    if (this.text) {
      await this.text.render(this.pos, this.zoom);
      if (token !== this.showToken) return;
      this.setScroll(scroll);
      return;
    }
    const anchor = scroll === 'keep' || scroll === 'keep-anchor' ? this.captureScroll(scroll === 'keep-anchor') : null;
    const { items, gap } = await this.computeLayout();
    if (token !== this.showToken) return;
    // Pre-rendered pages show instantly; otherwise draw a quick version now and refine it
    // with the high quality (Lanczos) resampler right after.
    let refine = false;
    const quickOk = this.source instanceof ImageSource && this.s.image.resample === 'lanczos';
    const nodes = await Promise.all(items.map(async (x) => {
      let node;
      if (!quickOk || this.isRendered(x)) node = await this.renderItem(x);
      else { refine = true; const { tw, th } = this.targetOf(x); node = await this.source.render(x.i, tw, th, { rot: x.rot, crop: x.crop, image: this.s.image, fast: true }); }
      node.classList.add('r-page');
      node.style.width = x.cw + 'px';
      node.style.height = x.ch + 'px';
      node.dataset.page = x.i;
      node.__css = { w: x.cw / this.zoom, h: x.ch / this.zoom };
      return node;
    }));
    if (token !== this.showToken) return;
    this.pagesEl.style.gap = gap + 'px';
    this.pagesEl.replaceChildren(...nodes);
    // Binding shadow between the two pages of a spread.
    const spine = nodes.length === 2 && this.s.view.spineShadow;
    this.pagesEl.classList.toggle('spine', spine);
    if (spine) this.pagesEl.style.setProperty('--spine-x', (100 * (items[0].cw + gap / 2) / (items[0].cw + items[1].cw + gap)).toFixed(3) + '%');
    this.renderedZoom = this.zoom;
    this.setScroll(scroll, anchor);
    if (refine) {
      setTimeout(async () => {
        if (token !== this.showToken) return;
        try { await Promise.all(items.map((x) => this.renderItem(x))); } catch { return; }
        if (token === this.showToken) this.renderView(token, 'none');
      }, 90);
    }
  }

  /** Renders one laid-out page, reusing a pre-rendered canvas when available. */
  targetOf(x) {
    const dpr = window.devicePixelRatio || 1;
    let tw = x.cw * dpr, th = x.ch * dpr;
    // Keep canvases within GPU limits; CSS scales the rest.
    const f = Math.min(1, 12000 / Math.max(tw, th), Math.sqrt(80e6 / (tw * th)));
    tw = Math.round(tw * f); th = Math.round(th * f);
    return { tw, th, key: `${x.i}|${tw}|${th}|${x.rot}|${x.crop}|${JSON.stringify(this.s.image)}` };
  }

  isRendered(x) { return !!this.renderCache?.has(this.targetOf(x).key); }

  renderItem(x) {
    const { tw, th, key } = this.targetOf(x);
    const image = this.s.image;
    const cache = this.renderCache || (this.renderCache = new Map());
    let p = cache.get(key);
    if (p) { cache.delete(key); cache.set(key, p); return p; }
    p = this.source.render(x.i, tw, th, { rot: x.rot, crop: x.crop, image });
    p.catch(() => cache.delete(key));
    cache.set(key, p);
    while (cache.size > 10) cache.delete(cache.keys().next().value);
    return p;
  }

  /** Renders the next and previous spreads in advance so page turns are instant. */
  async prerender() {
    const token = this.showToken, src = this.source;
    if (!src || this.text) return;
    const ok = () => token === this.showToken && src === this.source;
    const jobs = [];
    if (this.crop && this.sub === 0) jobs.push([this.pos, 1]);
    else if (this.pos + this.spread.length < this.count) jobs.push([this.pos + this.spread.length, 0]);
    if (this.pos > 0) jobs.push([await this.prevStart(this.pos), 1]);
    jobs.push('next2');
    let last = null;
    for (let job of jobs) {
      if (!ok()) return;
      if (job === 'next2') {
        // Second spread ahead, for fast page flipping.
        if (!last || last.pos + last.spread.length >= this.count) break;
        job = [last.pos + last.spread.length, 0];
      }
      const [pos, sub] = job;
      try {
        const spread = await this.spreadAt(pos);
        if (!last) last = { pos, spread };
        let crop = null;
        if (this.vs.split && spread.length === 1 && await this.isWide(pos)) crop = (sub === 0) !== this.vs.manga ? 'left' : 'right';
        if (!ok()) return;
        const { items } = await this.computeLayout(spread, crop);
        for (const x of items) { if (!ok()) return; await this.renderItem(x); }
      } catch { }
    }
  }

  /** Background loading of the whole document, with the small progress bar in the corner. */
  startFullLoad(start) {
    const src = this.source;
    const bar = this.loadBar, fill = bar.querySelector('i'), label = bar.querySelector('span');
    bar.classList.remove('show');
    if (!this.s.perf.preloadAll || !(src instanceof ImageSource)) return;
    let shown = false;
    const showTimer = setTimeout(() => { if (src === this.source) { shown = true; bar.classList.add('show'); } }, 250);
    src.preloadAll(start, (done, total) => {
      if (src !== this.source) return;
      fill.style.width = (100 * done / total).toFixed(1) + '%';
      label.textContent = t('reader.loadingPages', { p: done, n: total });
      if (done >= total) {
        clearTimeout(showTimer);
        setTimeout(() => { if (src === this.source) bar.classList.remove('show'); }, shown ? 500 : 0);
      }
    });
  }

  /** Instant CSS resize (while waiting for a sharp re-render). */
  applyCssSizes() {
    for (const n of this.pagesEl.children) {
      if (!n.__css) continue;
      n.style.width = n.__css.w * this.zoom + 'px';
      n.style.height = n.__css.h * this.zoom + 'px';
    }
  }

  captureScroll(useMouse) {
    const v = this.viewport;
    const r = this.pagesEl.getBoundingClientRect(), vr = v.getBoundingClientRect();
    const mx = useMouse && this.zoomAnchor ? this.zoomAnchor.x : vr.left + v.clientWidth / 2;
    const my = useMouse && this.zoomAnchor ? this.zoomAnchor.y : vr.top + v.clientHeight / 2;
    return { fx: r.width ? (mx - r.left) / r.width : 0.5, fy: r.height ? (my - r.top) / r.height : 0.5, mx, my };
  }

  restoreAnchor(a) {
    const v = this.viewport;
    const r = this.pagesEl.getBoundingClientRect();
    v.scrollLeft += r.left + a.fx * r.width - a.mx;
    v.scrollTop += r.top + a.fy * r.height - a.my;
  }

  setScroll(mode, anchor) {
    const sc = this.scroller;
    if (mode === 'keep' || mode === 'keep-anchor') { if (anchor) { sc.stop(); this.restoreAnchor(anchor); } return; }
    if (mode === 'none') return;
    const end = mode === 'end';
    const left = this.vs.manga ? end : !end;
    sc.to(left ? 0 : sc.maxX(), end ? sc.maxY() : 0, false);
  }

  afterShow() {
    this.updateInfo(true);
    this.updateChrome();
    this.highlightThumb();
    this.saveProgress();
    this.preloadPages();
    this.prerender();
  }

  lastVisible() { return this.spread[this.spread.length - 1] ?? this.pos; }

  setBusy(v) { this.spinner.classList.toggle('show', !!v); }

  // ------------------------------------------------------------------ navigation
  async next(opts = {}) {
    if (!this.book) return;
    if (this.crop && this.sub === 0) return this.show(this.pos, { sub: 1, scroll: opts.scroll || 'start' });
    const np = this.pos + this.spread.length;
    if (np >= this.count) return this.endOfBook();
    return this.show(np, { scroll: opts.scroll || 'start' });
  }

  async prev(opts = {}) {
    if (!this.book) return;
    if (this.crop && this.sub === 1) return this.show(this.pos, { sub: 0, scroll: opts.scroll || 'start' });
    if (this.pos <= 0) {
      if (this.s.scroll.autoNextFile) return this.gotoFile(-1, 'last');
      toast(t('reader.firstPage'));
      return;
    }
    const p = await this.prevStart(this.pos);
    return this.show(p, { scroll: opts.scroll || 'start', sub: 1 });
  }

  async endOfBook() {
    this.persistProgress(true);
    if (this.slideTimer && !this.s.scroll.autoNextFile) { this.stopSlideshow(); }
    if (this.s.scroll.autoNextFile) return this.gotoFile(1);
    toast(t('reader.lastPage'));
  }

  async gotoFile(dir, page) {
    if (!this.book) return;
    let target = null;
    if (dir > 0 && this.pre?.dir === 1 && this.pre.from === this.book.path) target = this.pre.path;
    else target = await api.sibling(this.book.path, dir);
    if (!target) { toast(dir > 0 ? t('reader.noNextFile') : t('reader.noPrevFile')); return; }
    if (dir > 0) this.persistProgress(true);
    toast(basename(target), 1500);
    await this.open(target, page ? { page } : {});
  }

  // ------------------------------------------------------------------ scrolling
  scrollDir(dir, src) {
    const step = src === 'wheel' ? this.s.scroll.wheelStep : this.s.scroll.keyStep;
    const sc = this.scroller;
    sc.smooth = this.s.scroll.smooth;
    const axis = dir === 'up' || dir === 'down' ? 'y' : 'x';
    if (sc.canScroll(dir)) {
      this.attempts = 0;
      const d = { down: [0, step], up: [0, -step], left: [-step, 0], right: [step, 0] }[dir];
      sc.by(d[0], d[1]);
      return;
    }
    const forward = dir === 'down' || (dir === 'right' && !this.vs.manga) || (dir === 'left' && this.vs.manga);
    const now = performance.now();
    if (now - this.lastAttempt > 1500) this.attempts = 0;
    this.lastAttempt = now;
    if (src === 'wheel' && now - this.lastWheelTurn < 220) return;
    const immediate = !sc.hasOverflow(axis);
    if (immediate || ++this.attempts > this.s.scroll.attempts) {
      this.attempts = 0;
      if (src === 'wheel') this.lastWheelTurn = now;
      if (forward) this.next({ scroll: 'start' });
      else this.prev({ scroll: axis === 'y' ? 'end' : 'start' });
    } else this.flashEdge(dir);
  }

  flashEdge(dir) {
    this.edgeEl.className = 'r-edge show ' + dir;
    clearTimeout(this.edgeTimer);
    this.edgeTimer = setTimeout(() => { this.edgeEl.className = 'r-edge'; }, 350);
  }

  screen(forward) {
    const sc = this.scroller;
    sc.smooth = this.s.scroll.smooth;
    const v = this.viewport;
    const dy = v.clientHeight * 0.88, dx = v.clientWidth * 0.88;
    const readDir = this.vs.manga ? 'left' : 'right', backDir = this.vs.manga ? 'right' : 'left';
    if (forward) {
      if (sc.canScroll('down')) return sc.by(0, dy);
      if (sc.canScroll(readDir)) return sc.to(v.scrollLeft + (this.vs.manga ? -dx : dx), 0);
      return this.next({ scroll: 'start' });
    }
    if (sc.canScroll('up')) return sc.by(0, -dy);
    if (sc.canScroll(backDir)) return sc.to(v.scrollLeft + (this.vs.manga ? dx : -dx), sc.maxY());
    return this.prev({ scroll: 'end' });
  }

  // ------------------------------------------------------------------ zoom / fit
  setZoom(z, anchorEvent) {
    z = Math.max(0.1, Math.min(10, z));
    if (Math.abs(z - this.zoom) < 1e-4) return;
    const anchor = this.captureScroll(!!anchorEvent && (this.zoomAnchor = { x: anchorEvent.clientX, y: anchorEvent.clientY }));
    if (!anchorEvent) this.zoomAnchor = null;
    this.zoom = z;
    if (this.text) { this.renderView(this.showToken, 'keep'); this.updateChrome(); return; }
    this.applyCssSizes();
    this.restoreAnchor(anchor);
    this.zoomRender();
    this.updateChrome();
    this.osd(t('reader.zoom', { z: Math.round(this.zoom * 100) }));
  }

  zoomStep(dir, e) {
    const steps = [0.25, 0.33, 0.5, 0.67, 0.75, 0.85, 1, 1.15, 1.3, 1.5, 1.75, 2, 2.5, 3, 4, 5, 6, 8, 10];
    let z;
    if (dir > 0) z = steps.find((s) => s > this.zoom + 1e-3) ?? 10;
    else z = [...steps].reverse().find((s) => s < this.zoom - 1e-3) ?? 0.25;
    this.setZoom(z, e);
  }

  setFit(fit) {
    this.setView('fit', fit);
    this.zoom = 1;
    this.rerender('start');
    this.osd(t('act.fit' + fit[0].toUpperCase() + fit.slice(1)));
    this.updateChrome();
  }

  rerender(scroll = 'keep') { if (this.book) this.show(this.pos, { scroll, sub: this.sub }); }

  fitMenu(e) {
    const r = e.currentTarget.getBoundingClientRect();
    contextMenu(r.left, r.bottom + 4, [
      ...FITS.map((f) => ({ label: t('act.fit' + f[0].toUpperCase() + f.slice(1)), checked: this.vs.fit === f, action: () => this.setFit(f), hint: this.keyHint('fit' + f[0].toUpperCase() + f.slice(1)) })),
      '-',
      { label: t('act.toggleNoEnlarge'), checked: this.vs.noEnlarge, action: () => this.run('toggleNoEnlarge') },
    ]);
  }

  keyHint(act) {
    const k = this.app.bindings.byAction[act]?.find((c) => !/Wheel|Mouse|DblClick/.test(c));
    return k ? prettyCombo(k, t) : '';
  }

  // ------------------------------------------------------------------ UI updates
  pageLabel() {
    if (!this.book) return '';
    if (this.text) return t('reader.chapter', { p: this.pos + 1, n: this.count });
    const pages = [...this.spread].sort((a, b) => a - b).map((i) => i + 1);
    let s = pages.length > 1 ? `${pages[0]}-${pages[pages.length - 1]}` : `${pages[0] ?? this.pos + 1}`;
    if (this.crop) s += this.sub ? 'b' : 'a';
    return `${s} / ${this.count}`;
  }

  updateInfo(flash) {
    this.pageBtn.textContent = this.pageLabel();
    const pct = this.count > 1 ? this.lastVisible() / (this.count - 1) : 1;
    this.progressLine.firstChild.style.width = (pct * 100).toFixed(2) + '%';
    this.progressLine.classList.toggle('rtl', !!this.vs.manga);
    this.slider.value = String(this.pos + 1);
    if (flash && this.s.view.showInfo) this.osd(this.pageLabel());
  }

  osd(text) {
    if (!this.s.view.showInfo) return;
    this.info.textContent = text;
    this.info.classList.add('show');
    clearTimeout(this.infoTimer);
    this.infoTimer = setTimeout(() => this.info.classList.remove('show'), 2200);
  }

  updateChrome() {
    const v = this.s.view;
    const fs = this.app.fullscreen;
    this.root.classList.toggle('no-toolbar', !v.showToolbar);
    this.root.classList.toggle('fs', fs);
    this.root.classList.toggle('tb-auto', fs && v.toolbarAutoHide);
    this.root.classList.toggle('no-thumbs', !v.showThumbs || !!this.text);
    this.root.classList.toggle('manga', !!this.vs.manga);
    this.root.classList.toggle('no-scrollbars', this.s.scroll.hideScrollbars);
    this.root.classList.toggle('small-cursor', this.s.general.smallCursor);
    this.root.classList.toggle('no-progress', !v.showInfo);
    this.root.style.setProperty('--reader-bg', v.background);
    this.root.style.setProperty('--thumb-h', v.thumbSize + 'px');
    const set = (act, on) => this.toolbar.querySelector(`[data-act="${act}"]`)?.classList.toggle('on', !!on);
    const dbl = this.toolbar.querySelector('[data-act="toggleDouble"]');
    if (dbl) dbl.innerHTML = icon(this.vs.layout === 'double' ? 'double' : 'single');
    dbl && (dbl.title = this.vs.layout === 'double' ? t('reader.double') : t('reader.single'));
    const mg = this.toolbar.querySelector('[data-act="toggleManga"]');
    if (mg) { mg.innerHTML = icon(this.vs.manga ? 'manga' : 'western'); mg.title = this.vs.manga ? t('reader.manga') : t('reader.western'); }
    set('toggleManga', this.vs.manga);
    this.toolbar.querySelector('[data-act="shiftPage"]')?.classList.toggle('hidden', this.vs.layout !== 'double');
    set('shiftPage', this.shifted);
    set('toggleSplit', this.vs.split);
    set('toggleAutoColor', this.s.image.autoColor);
    set('toggleThumbs', v.showThumbs);
    set('slideshow', !!this.slideTimer);
    const ss = this.toolbar.querySelector('[data-act="slideshow"]');
    if (ss) ss.innerHTML = icon(this.slideTimer ? 'pause' : 'play');
    const fsb = this.toolbar.querySelector('[data-act="fullscreen"]');
    if (fsb) fsb.innerHTML = icon(fs ? 'exitFullscreen' : 'fullscreen');
    const fitIcon = { screen: 'fitScreen', width: 'fitWidth', height: 'fitHeight', none: 'fitNone' }[this.vs.fit] || 'fitScreen';
    this.fitBtn.innerHTML = icon(fitIcon);
    this.fitBtn.title = t('reader.fit.' + this.vs.fit);
    this.zoomLabel.textContent = Math.round(this.zoom * 100) + '%';
    this.thumbBar.classList.toggle('rtl', !!this.vs.manga);
    this.slider.style.direction = this.vs.manga ? 'rtl' : 'ltr';
    this.titleEl.classList.toggle('hidden', !this.book);
  }

  // ------------------------------------------------------------------ thumbnails
  buildThumbs() {
    this.thumbObserver?.disconnect();
    this.thumbList.replaceChildren();
    if (this.text || !this.source) return;
    this.thumbObserver = new IntersectionObserver((entries) => {
      for (const en of entries) if (en.isIntersecting) this.loadThumb(en.target);
    }, { root: this.thumbList, rootMargin: '0px 400px' });
    const frag = document.createDocumentFragment();
    for (let i = 0; i < this.count; i++) {
      const item = el('button.r-thumb', { type: 'button', dataset: { i }, onclick: () => this.show(i) }, el('span.r-thumb-img'), el('span.r-thumb-n', { text: i + 1 }));
      frag.append(item);
      this.thumbObserver.observe(item);
    }
    this.thumbList.append(frag);
  }

  async loadThumb(item) {
    if (item.__loaded || !this.source) return;
    item.__loaded = true;
    const src = this.source, i = Number(item.dataset.i);
    try {
      const h = Math.round(this.s.view.thumbSize * (window.devicePixelRatio || 1) * 1.25);
      const bm = await src.thumb(i, h);
      if (src !== this.source) return;
      const c = document.createElement('canvas');
      c.width = bm.width; c.height = bm.height;
      c.getContext('2d').drawImage(bm, 0, 0);
      item.firstChild.replaceChildren(c);
    } catch { item.__loaded = false; }
  }

  highlightThumb() {
    if (this.root.classList.contains('no-thumbs')) return;
    const set = new Set(this.spread);
    let first = null;
    for (const n of this.thumbList.children) {
      const on = set.has(Number(n.dataset.i));
      n.classList.toggle('on', on);
      if (on && !first) first = n;
    }
    first?.scrollIntoView({ block: 'nearest', inline: 'center', behavior: this.s.scroll.smooth ? 'smooth' : 'auto' });
  }

  onThumbWheel(e) {
    e.preventDefault();
    if (e.ctrlKey) {
      const size = Math.max(60, Math.min(260, this.s.view.thumbSize + (e.deltaY < 0 ? 10 : -10)));
      this.app.setSettings({ view: { thumbSize: size } });
      this.root.style.setProperty('--thumb-h', size + 'px');
      for (const n of this.thumbList.children) { n.__loaded = false; }
      this.thumbObserver && [...this.thumbList.children].forEach((n) => { this.thumbObserver.unobserve(n); this.thumbObserver.observe(n); });
      return;
    }
    const d = (Math.abs(e.deltaY) > Math.abs(e.deltaX) ? e.deltaY : e.deltaX);
    this.thumbList.scrollLeft += (this.vs.manga ? -d : d) * 1.2;
  }

  onSlider(commit) {
    const p = Number(this.slider.value) - 1;
    this.pageBtn.textContent = `${p + 1} / ${this.count}`;
    clearTimeout(this.sliderTimer);
    this.sliderTimer = setTimeout(() => this.show(p), commit ? 0 : 120);
  }

  // ------------------------------------------------------------------ preload / progress
  preloadPages() {
    if (!this.source || !(this.source instanceof ImageSource)) return;
    const keep = new Set(this.spread);
    const last = this.lastVisible();
    const n = this.s.perf.preload;
    const src = this.source;
    const jobs = [];
    for (let k = 1; k <= n; k++) if (last + k < this.count) { keep.add(last + k); jobs.push(last + k); }
    if (this.pos > 0) { keep.add(this.pos - 1); jobs.push(this.pos - 1); }
    if (this.pos > 1 && this.vs.layout === 'double') { keep.add(this.pos - 2); jobs.push(this.pos - 2); }
    src.trim(keep);
    (async () => { for (const i of jobs) { if (src !== this.source) return; try { await src.get(i); } catch { } } })();
  }

  schedulePreload() {
    clearTimeout(this.preTimer);
    if (!this.s.perf.preloadNextFile) return;
    const from = this.book?.path;
    this.preTimer = setTimeout(async () => {
      if (!this.book || this.book.path !== from) return;
      try {
        const next = await api.sibling(from, 1);
        if (!next || !this.book || this.book.path !== from) return;
        if (this.pre && this.pre.path === next) return;
        this.closePreload();
        const pre = { path: next, from, dir: 1 };
        this.pre = pre;
        const desc = await api.openBook(next, { preload: true });
        if (this.pre !== pre) { api.closeBook(desc.id); return; }
        pre.desc = desc;
        if (desc.kind === 'images') {
          pre.source = new ImageSource(desc);
          pre.source.setCacheSize(this.s.perf.cacheSize);
          await pre.source.get(0).catch(() => { });
          if (this.s.view.layout === 'double') await pre.source.get(1).catch(() => { });
        }
      } catch { /* password protected or unreadable: open normally later */ if (this.pre && !this.pre.desc) this.pre = null; }
    }, 1500);
  }

  closePreload() {
    const pre = this.pre;
    this.pre = null;
    if (pre?.desc && pre.desc.id !== this.book?.id) { pre.source?.close(); api.closeBook(pre.desc.id); }
    if (this.preSource) { this.preSource.close?.(); this.preSource = null; }
  }

  persistProgress(finished) {
    if (!this.book) return;
    const rec = this.book.record || (this.book.record = {});
    const atEnd = this.lastVisible() >= this.count - 1 && (!this.crop || this.sub === 1);
    const fields = { page: this.pos, count: this.count };
    if (finished || atEnd) fields.finished = true;
    Object.assign(rec, fields);
    api.saveProgress(this.book.path, fields);
  }

  // ------------------------------------------------------------------ slideshow
  toggleSlideshow() { this.slideTimer ? this.stopSlideshow(true) : this.startSlideshow(); }
  startSlideshow() {
    this.stopSlideshow();
    const tick = () => {
      if (!this.book) return this.stopSlideshow();
      const sc = this.scroller;
      if (this.s.slideshow.scrollFirst && sc.canScroll('down')) sc.by(0, this.viewport.clientHeight * 0.85, true);
      else if (this.lastVisible() >= this.count - 1 && !this.s.scroll.autoNextFile) { this.stopSlideshow(true); return; }
      else this.next();
      this.slideTimer = setTimeout(tick, this.s.slideshow.interval * 1000);
      this.updateChrome();
    };
    this.slideTimer = setTimeout(tick, this.s.slideshow.interval * 1000);
    toast(t('reader.slideshowOn'));
    this.updateChrome();
  }
  stopSlideshow(say) {
    if (!this.slideTimer) return;
    clearTimeout(this.slideTimer); this.slideTimer = null;
    if (say) toast(t('reader.slideshowOff'));
    this.updateChrome();
  }

  // ------------------------------------------------------------------ export
  async exportPage(copy) {
    if (!this.source) return;
    const i = this.spread[0] ?? this.pos;
    try {
      const { buf, mime, name } = await this.source.exportBytes(i);
      if (copy) {
        let bytes = buf;
        if (mime !== 'image/png' && mime !== 'image/jpeg') {
          const bm = await createImageBitmap(new Blob([buf], { type: mime }));
          const c = new OffscreenCanvas(bm.width, bm.height);
          c.getContext('2d').drawImage(bm, 0, 0);
          bytes = await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer();
        }
        await api.copyImage(new Uint8Array(bytes));
        toast(t('reader.copied'));
      } else {
        const base = this.book.name.replace(/[\\/:*?"<>|]/g, '_');
        const p = await api.savePage(new Uint8Array(buf), `${base} - ${name.split(/[\\/]/).pop()}`);
        if (p) toast(t('reader.exported', { p }), 2500);
      }
    } catch (e) { toast(String(e.message || e)); }
  }

  async gotoDialog() {
    const v = await prompt({ title: t('reader.gotoTitle'), text: `1 – ${this.count}`, value: String(this.pos + 1), type: 'number', okLabel: t('reader.go'), min: 1, max: this.count });
    const n = parseInt(v, 10);
    if (Number.isFinite(n)) this.show(Math.max(1, Math.min(this.count, n)) - 1);
  }

  rotate(delta, all) {
    if (all) this.rotAll = (this.rotAll + delta + 360) % 360;
    else for (const i of this.spread) this.rot.set(i, ((this.rot.get(i) || 0) + delta + 360) % 360);
    this.rerender('start');
    this.osd(t('reader.rotated', { d: this.rotOf(this.pos) }));
  }

  // ------------------------------------------------------------------ actions
  /** Executes an action. Returns false when the action does not apply to the reader. */
  run(act, ctx = {}) {
    const has = !!this.book;
    if (SCROLL_DIRS[act]) { if (has) this.scrollDir(SCROLL_DIRS[act], ctx.source); return true; }
    switch (act) {
      case 'nextPage': if (has) this.next(); break;
      case 'prevPage': if (has) this.prev(); break;
      case 'nextPageSingle': if (has) this.show(this.pos + 1); break;
      case 'prevPageSingle': if (has) this.show(this.pos - 1); break;
      case 'firstPage': if (has) this.show(0); break;
      case 'lastPage': if (has) this.show(this.count - 1, { scroll: 'start' }); break;
      case 'gotoPage': if (has) this.gotoDialog(); break;
      case 'nextFile': this.gotoFile(1); break;
      case 'prevFile': this.gotoFile(-1); break;
      case 'screenDown': if (has) this.screen(true); break;
      case 'screenUp': if (has) this.screen(false); break;
      case 'toggleDouble': this.setView('layout', this.vs.layout === 'double' ? 'single' : 'double'); this.osd(this.vs.layout === 'double' ? t('reader.double') : t('reader.single')); this.rerender('start'); this.updateChrome(); break;
      case 'toggleManga': this.setView('manga', !this.vs.manga); this.osd(this.vs.manga ? t('reader.manga') : t('reader.western')); this.rerender('start'); this.updateChrome(); break;
      case 'toggleSplit': this.setView('split', !this.vs.split); toast(this.vs.split ? t('reader.splitOn') : t('reader.splitOff')); this.rerender('start'); this.updateChrome(); break;
      case 'toggleShadow': this.app.setSettings({ view: { spineShadow: !this.s.view.spineShadow } }); toast(this.s.view.spineShadow ? t('reader.shadowOn') : t('reader.shadowOff')); this.updateChrome(); break;
      case 'shiftPage': if (has) this.shiftPage(); break;
      case 'toggleCoverAlone': this.setView('coverAlone', !this.vs.coverAlone); toast(this.vs.coverAlone ? t('reader.coverAloneOn') : t('reader.coverAloneOff')); this.rerender('start'); break;
      case 'toggleNoEnlarge': this.setView('noEnlarge', !this.vs.noEnlarge); toast(this.vs.noEnlarge ? t('reader.noEnlargeOn') : t('reader.noEnlargeOff')); this.rerender('keep'); break;
      case 'fitScreen': this.setFit('screen'); break;
      case 'fitWidth': this.setFit('width'); break;
      case 'fitHeight': this.setFit('height'); break;
      case 'fitNone': this.setFit('none'); break;
      case 'cycleFit': this.setFit(FITS[(FITS.indexOf(this.vs.fit) + 1) % FITS.length]); break;
      case 'zoomIn': this.zoomStep(1, ctx.event && ctx.source === 'wheel' ? ctx.event : null); break;
      case 'zoomOut': this.zoomStep(-1, ctx.event && ctx.source === 'wheel' ? ctx.event : null); break;
      case 'zoomReset': this.setZoom(1); break;
      case 'rotateCW': this.rotate(90); break;
      case 'rotateCCW': this.rotate(-90); break;
      case 'rotateAllCW': this.rotate(90, true); break;
      case 'rotateAllCCW': this.rotate(-90, true); break;
      case 'toggleToolbar': this.app.setSettings({ view: { showToolbar: !this.s.view.showToolbar } }); this.updateChrome(); break;
      case 'toggleInfo': {
        const on = !this.s.view.showInfo;
        this.app.setSettings({ view: { showInfo: on } }); this.updateChrome();
        toast(t('act.toggleInfo') + ' : ' + (on ? t('misc.on') : t('misc.off')));
        break;
      }
      case 'toggleThumbs': this.app.setSettings({ view: { showThumbs: !this.s.view.showThumbs } }); this.updateChrome(); this.highlightThumb(); break;
      case 'slideshow': if (has) this.toggleSlideshow(); break;
      case 'toggleAutoColor': this.app.setSettings({ image: { autoColor: !this.s.image.autoColor } }); toast(this.s.image.autoColor ? t('reader.autoColorOn') : t('reader.autoColorOff')); this.rerender('keep'); this.updateChrome(); break;
      case 'exportPage': this.exportPage(false); break;
      case 'copyPage': this.exportPage(true); break;
      case 'showInFolder': if (has) api.showInFolder(this.book.openedPath || this.book.path); break;
      case 'back':
        if (this.slideTimer) { this.stopSlideshow(true); break; }
        if (this.autoScroll) { this.stopFreeScroll(); break; }
        if (this.app.fullscreen) { api.setFullscreen(false); break; }
        if (this.s.general.escapeAction === 'quit') api.closeWindow(); else this.app.showHome();
        break;
      default: return false;
    }
    return true;
  }

  // ------------------------------------------------------------------ input
  onKeyDown(e) {
    const combos = combosFromKey(e);
    if (!combos.length) return false;
    let act = null;
    for (const c of combos) { act = this.app.bindings.map.get(c); if (act) break; }
    if (!act) return false;
    e.preventDefault();
    if (SCROLL_DIRS[act]) {
      if (e.repeat) return true; // continuous scrolling handled by the hold timer
      this.scrollDir(SCROLL_DIRS[act], 'key');
      const dir = SCROLL_DIRS[act];
      const code = e.code;
      this.held.get(code) && clearTimeout(this.held.get(code).timer);
      const timer = setTimeout(() => {
        if (!this.held.has(code) || !this.scroller.canScroll(dir)) return;
        const v = this.s.scroll.holdSpeed;
        const vec = { down: [0, v], up: [0, -v], left: [-v, 0], right: [v, 0] }[dir];
        this.scroller.startHold(vec[0], vec[1]);
      }, 260);
      this.held.set(code, { timer });
      return true;
    }
    if (e.repeat && !['nextPage', 'prevPage', 'zoomIn', 'zoomOut', 'nextPageSingle', 'prevPageSingle', 'screenDown', 'screenUp'].includes(act)) return true;
    return this.app.runAction(act, { source: 'key', event: e });
  }

  onKeyUp(e) {
    const h = this.held.get(e.code);
    if (h) { clearTimeout(h.timer); this.held.delete(e.code); if (!this.held.size) this.scroller.stopHold(); }
  }

  bindPointer() {
    const v = this.viewport;
    let drag = null;
    this.leftHeld = false;

    v.addEventListener('wheel', (e) => {
      e.preventDefault();
      if (!this.book) return;
      this.pokeCursor();
      if (this.autoScroll) return;
      // Precise touchpads: follow the finger directly.
      const precise = e.deltaMode === 0 && Math.abs(e.deltaY) < 40 && Math.abs(e.deltaX) < 40 && !e.ctrlKey && !e.shiftKey && !this.leftHeld && (e.deltaY % 1 !== 0 || e.deltaX !== 0);
      if (precise) {
        const sc = this.scroller;
        const dir = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? (e.deltaY > 0 ? 'down' : 'up') : (e.deltaX > 0 ? 'right' : 'left');
        if (sc.canScroll(dir)) { sc.by(e.deltaX, e.deltaY, false); return; }
      }
      if (this.leftHeld && drag) drag.consumed = true;
      const combo = comboFromWheel(e, this.leftHeld);
      const act = this.app.bindings.map.get(combo);
      if (act) this.app.runAction(act, { source: 'wheel', event: e });
    }, { passive: false });

    v.addEventListener('mousedown', (e) => {
      this.pokeCursor();
      if (menuOpen()) return;
      if (this.autoScroll) { e.preventDefault(); this.stopFreeScroll(); return; }
      if (e.button === 0) {
        this.leftHeld = true;
        drag = { x: e.clientX, y: e.clientY, sl: v.scrollLeft, st: v.scrollTop, moved: false, consumed: false };
        this.scroller.stop();
        e.preventDefault();
        v.focus({ preventScroll: true });
      } else if (e.button === 1) {
        e.preventDefault();
        const combo = comboFromMouse(e);
        const act = this.app.bindings.map.get(combo);
        if (act === 'freeScroll') this.startFreeScroll(e);
        else if (act) this.app.runAction(act, { source: 'mouse', event: e });
      } else if (e.button === 3 || e.button === 4) e.preventDefault();
    });

    window.addEventListener('mousemove', (e) => {
      if (this.app.view !== 'reader') return;
      this.pokeCursor(e);
      if (this.autoScroll) { this.updateFreeScroll(e); return; }
      if (!drag || !(e.buttons & 1)) return;
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (!drag.moved && Math.hypot(dx, dy) > 4) { drag.moved = true; this.root.classList.add('dragging'); }
      if (drag.moved) { v.scrollLeft = drag.sl - dx; v.scrollTop = drag.st - dy; }
    });

    window.addEventListener('mouseup', (e) => {
      if (this.app.view !== 'reader') return;
      if (e.button === 0 && drag) {
        const d = drag; drag = null; this.leftHeld = false;
        this.root.classList.remove('dragging');
        if (!d.moved && !d.consumed && this.s.scroll.clickZones && v.contains(e.target)) {
          const zone = this.zoneOf(e);
          if (zone) {
            const forward = zone === 'right' ? !this.vs.manga : this.vs.manga;
            forward ? this.next() : this.prev();
          }
        }
      } else if (e.button === 1 && this.autoScroll && this.autoScroll.moved) this.stopFreeScroll();
      else if ((e.button === 3 || e.button === 4) && !modalOpen()) {
        e.preventDefault();
        const act = this.app.bindings.map.get(comboFromMouse(e));
        if (act) this.app.runAction(act, { source: 'mouse', event: e });
      }
    });

    v.addEventListener('dblclick', (e) => {
      if (e.button !== 0 || !this.book) return;
      if (this.s.scroll.clickZones && this.zoneOf(e)) return;
      const combo = (e.ctrlKey ? 'Ctrl+' : '') + (e.altKey ? 'Alt+' : '') + (e.shiftKey ? 'Shift+' : '') + 'DblClick';
      const act = this.app.bindings.map.get(combo);
      if (act) this.app.runAction(act, { source: 'mouse', event: e });
    });

    v.addEventListener('contextmenu', (e) => { e.preventDefault(); this.contextMenu(e); });
    this.main.addEventListener('mousemove', (e) => {
      const near = e.clientY - this.main.getBoundingClientRect().top < 56;
      this.root.classList.toggle('tb-peek', near);
    });
  }

  zoneOf(e) {
    const r = this.viewport.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width;
    return x < 0.3 ? 'left' : x > 0.7 ? 'right' : null;
  }

  pokeCursor() {
    this.root.classList.remove('nocursor');
    clearTimeout(this.cursorTimer);
    const d = this.s.general.hideCursorDelay;
    if (d > 0) this.cursorTimer = setTimeout(() => { if (!this.root.classList.contains('dragging')) this.root.classList.add('nocursor'); }, d * 1000);
  }

  startFreeScroll(e) {
    this.autoScroll = { x: e.clientX, y: e.clientY, moved: false };
    const r = this.main.getBoundingClientRect();
    this.anchorEl.style.left = e.clientX - r.left + 'px';
    this.anchorEl.style.top = e.clientY - r.top + 'px';
    this.anchorEl.classList.add('show');
    this.root.classList.add('free-scroll');
    this.scroller.startHold(0, 0);
  }
  updateFreeScroll(e) {
    const a = this.autoScroll;
    const dx = e.clientX - a.x, dy = e.clientY - a.y;
    const f = (d) => { const m = Math.abs(d) - 12; return m <= 0 ? 0 : Math.sign(d) * Math.pow(m, 1.35) * 6; };
    if (Math.hypot(dx, dy) > 12) a.moved = true;
    this.scroller.startHold(f(dx), f(dy));
  }
  stopFreeScroll() {
    this.autoScroll = null;
    this.scroller.stopHold();
    this.anchorEl.classList.remove('show');
    this.root.classList.remove('free-scroll');
  }

  /** Right-click menu: Fichier / Lire / Options / Aide, with cascading sub-menus. */
  async contextMenu(e) {
    const x = e.clientX, y = e.clientY;
    const has = !!this.book;
    const recent = await api.recent().catch(() => []);
    const k = (a) => this.keyHint(a);
    const it = (act, extra = {}) => ({ label: t('act.' + act), action: () => this.app.runAction(act), hint: k(act), disabled: !has && !['openFile', 'resumeLast', 'library', 'settings', 'help', 'quit', 'fullscreen'].includes(act), ...extra });
    const radio = (label, checked, action, hint) => ({ label, checked, radio: true, action, hint });
    const check = (label, checked, action, hint) => ({ label, checked, action, hint });
    const img = this.s.image, v = this.s.view;
    const algo = img.resample === 'browser' ? 'browser' : img.lanczosQuality;
    const setAlgo = (a) => this.app.setSettings({ image: a === 'browser' ? { resample: 'browser' } : { resample: 'lanczos', lanczosQuality: a } });
    const fitItem = (f) => radio(t('act.fit' + f[0].toUpperCase() + f.slice(1)), this.vs.fit === f, () => this.setFit(f), k('fit' + f[0].toUpperCase() + f.slice(1)));
    const rotMenu = (all) => [
      { label: t('cm.left'), icon: 'rotateL', action: () => this.rotate(-90, all), hint: k(all ? 'rotateAllCCW' : 'rotateCCW'), disabled: !has },
      { label: t('cm.right'), icon: 'rotate', action: () => this.rotate(90, all), hint: k(all ? 'rotateAllCW' : 'rotateCW'), disabled: !has },
      { label: t('cm.reset'), action: () => this.resetRotation(all), disabled: !has },
    ];
    const reopen = recent.filter((r) => r.path !== this.book?.path).slice(0, 20)
      .map((r) => ({ label: basename(r.path), action: () => this.app.openBook(r.path), hint: r.progress?.count ? `${r.progress.page + 1}/${r.progress.count}` : '' }));
    contextMenu(x, y, [
      { label: t('cm.file'), submenu: [
        it('openFile', { icon: 'open' }),
        { label: t('cm.openFolder'), icon: 'folder', action: () => this.openFolderDialog() },
        it('resumeLast', { icon: 'refresh' }),
        { label: t('cm.reopen'), submenu: reopen, disabled: !reopen.length },
        it('nextFile'), it('prevFile'),
        '-',
        it('exportPage'), it('copyPage'), it('showInFolder'),
        '-',
        it('fullscreen', { icon: 'fullscreen', checked: this.app.fullscreen }),
        it('library', { icon: 'library' }),
        it('newWindow'),
        { label: t('cm.minimize'), action: () => api.minimize() },
        it('quit'),
      ] },
      { label: t('cm.read'), submenu: [
        it('firstPage', { icon: 'first' }), it('lastPage', { icon: 'last' }),
        it('nextPage', { icon: 'chevRight' }), it('prevPage', { icon: 'chevLeft' }),
        it('nextPageSingle'), it('prevPageSingle'), it('gotoPage'),
        '-',
        it('scrollUp'), it('scrollDown'), it('scrollLeft'), it('scrollRight'),
        '-',
        it('toggleThumbs', { icon: 'thumbs', checked: v.showThumbs, disabled: !!this.text }),
        it('slideshow', { icon: 'play', checked: !!this.slideTimer }),
      ] },
      { label: t('cm.options'), submenu: [
        { label: t('cm.doublePage'), icon: 'double', submenu: [
          check(t('cm.doubleOn'), this.vs.layout === 'double', () => this.run('toggleDouble'), k('toggleDouble')),
          check(t('act.toggleCoverAlone'), this.vs.coverAlone, () => this.run('toggleCoverAlone'), k('toggleCoverAlone')),
          check(t('cm.detectSpreads'), v.detectSpreads, () => this.app.setSettings({ view: { detectSpreads: !v.detectSpreads } })),
          check(t('cm.alignHeights'), v.alignHeights, () => this.app.setSettings({ view: { alignHeights: !v.alignHeights } })),
          check(t('act.toggleShadow'), v.spineShadow, () => this.run('toggleShadow'), k('toggleShadow')),
          { label: t('act.shiftPage'), icon: 'shift', action: () => this.run('shiftPage'), hint: k('shiftPage'), disabled: !has || this.vs.layout !== 'double' },
          '-',
          check(t('act.toggleSplit'), this.vs.split, () => this.run('toggleSplit'), k('toggleSplit')),
        ] },
        { label: t('cm.zoom'), icon: 'zoomIn', submenu: [
          it('zoomIn', { icon: 'zoomIn' }), it('zoomOut', { icon: 'zoomOut' }),
          '-',
          ...[1, 1.25, 1.5, 2, 4].map((z) => radio(`Zoom ${z * 100} %`, Math.abs(this.zoom - z) < 1e-3, () => this.setZoom(z), z === 1 ? k('zoomReset') : '')),
        ] },
        { label: t('cm.rotate'), submenu: rotMenu(false) },
        { label: t('cm.rotateAll'), submenu: rotMenu(true) },
        { label: t('cm.algorithm'), submenu: [
          radio(t('set.resample.browser'), algo === 'browser', () => setAlgo('browser')),
          radio(t('set.q.hamming'), algo === 'hamming', () => setAlgo('hamming')),
          radio(t('set.q.mks2013'), algo === 'mks2013', () => setAlgo('mks2013')),
          radio(t('set.q.lanczos2'), algo === 'lanczos2', () => setAlgo('lanczos2')),
          radio(t('set.q.lanczos3'), algo === 'lanczos3', () => setAlgo('lanczos3')),
        ] },
        { label: t('cm.fit'), icon: 'fitScreen', submenu: [
          ...FITS.map(fitItem), '-',
          check(t('act.toggleNoEnlarge'), this.vs.noEnlarge, () => this.run('toggleNoEnlarge'), k('toggleNoEnlarge')),
        ] },
        it('toggleAutoColor', { icon: 'color', checked: img.autoColor }),
        it('toggleManga', { icon: 'manga', checked: this.vs.manga }),
        '-',
        check(t('cm.scrollbars'), !this.s.scroll.hideScrollbars, () => this.app.setSettings({ scroll: { hideScrollbars: !this.s.scroll.hideScrollbars } })),
        it('toggleToolbar', { checked: v.showToolbar, label: t('cm.toolbar') }),
        it('toggleInfo', { checked: v.showInfo }),
        it('settings', { icon: 'settings', label: t('cm.configure') }),
        { label: t('set.clearHistory'), action: async () => { await api.clearHistory(); toast(t('set.historyCleared')); } },
      ] },
      { label: t('cm.help'), submenu: [
        it('help', { icon: 'keyboard' }),
        { label: t('set.tab.about'), icon: 'info', action: () => this.app.openSettingsTab('about') },
      ] },
    ]);
  }

  async openFolderDialog() {
    const p = await api.pickFolder(t('cm.openFolder'));
    if (p) this.app.openBook(p);
  }

  /** Double page: moves the pairing one page forward (11/12 -> 12/13), then back again. */
  shiftPage() {
    if (this.vs.layout !== 'double') { toast(t('reader.shiftOnlyDouble')); return; }
    const dir = this.shifted ? -1 : 1;
    const target = Math.max(0, Math.min(this.count - 1, this.pos + dir));
    if (target === this.pos) return;
    this.shifted = !this.shifted;
    this.show(target, { scroll: 'start' });
  }

  resetRotation(all) {
    if (all) { this.rotAll = 0; this.rot.clear(); } else for (const i of this.spread) this.rot.delete(i);
    this.rerender('start');
  }

  /** Settings changed somewhere: re-apply. */
  onSettingsChanged(prev) {
    if (!this.book) return;
    this.source?.setCacheSize(this.s.perf.cacheSize);
    const s = this.s;
    const imgChanged = JSON.stringify(prev.image) !== JSON.stringify(s.image);
    const viewChanged = ['detectSpreads', 'alignHeights', 'pageGap'].some((k) => prev.view[k] !== s.view[k]);
    if (!s.general.perBookSettings || !this.book.record?.overrides) {
      for (const k of ['layout', 'manga', 'fit', 'coverAlone', 'noEnlarge']) if (prev.view[k] !== s.view[k]) { this.vs[k] = s.view[k]; }
    }
    this.updateChrome();
    if (prev.view.thumbSize !== s.view.thumbSize) this.buildThumbs();
    if (imgChanged || viewChanged || ['layout', 'manga', 'fit', 'coverAlone', 'noEnlarge'].some((k) => prev.view[k] !== s.view[k])) this.rerender('keep');
    if (s.view.showThumbs) this.highlightThumb();
  }
}
