import { t } from './i18n.js';
import { icon } from './icons.js';
import { el, iconButton, contextMenu, toast, debounce, basename, dirname, isInside, samePath, windowControls } from './ui.js';
import { coverUrl } from './thumbgen.js';

const api = window.scara;
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
const HISTORY = '::history'; // virtual folder: posters of every document ever opened

function pct(p) { return p && p.count > 1 ? Math.min(1, (p.page + 1) / p.count) : (p?.finished ? 1 : 0); }
function stateOf(p) { if (!p) return 'unread'; if (p.finished) return 'finished'; if (p.page > 0) return 'progress'; return 'unread'; }

export class Home {
  constructor(app) {
    this.app = app;
    this.dir = null;
    this.listing = null;
    this.query = '';
    this.filter = 'all';
    this.loadSeq = 0;
    this.build();
    this.observer = new IntersectionObserver((entries) => {
      for (const en of entries) if (en.isIntersecting) { this.observer.unobserve(en.target); this.loadCover(en.target); }
    }, { root: this.body, rootMargin: '300px 0px' });
  }

  get s() { return this.app.settings; }
  get root() { return this.s.general.rootFolder; }

  build() {
    this.crumbs = el('nav.h-crumbs');
    this.search = el('input.h-search', {
      type: 'search', placeholder: t('home.search'), spellcheck: 'false',
      oninput: debounce(() => { this.query = this.search.value.trim().toLowerCase(); this.render(); }, 120),
      onkeydown: (e) => { if (e.key === 'Escape') { this.search.value = ''; this.query = ''; this.render(); this.search.blur(); e.stopPropagation(); } },
    });
    this.sortSel = el('select.h-select', { title: t('home.sort.name'), onchange: () => { this.app.setSettings({ library: { sort: this.sortSel.value } }); this.render(); } },
      ...['name', 'recent', 'progress', 'added'].map((k) => el('option', { value: k, text: t('home.sort.' + k) })));
    this.filterSel = el('select.h-select', { onchange: () => { this.filter = this.filterSel.value; this.render(); } },
      ...['all', 'unread', 'progress', 'finished'].map((k) => el('option', { value: k, text: t('home.filter.' + k) })));
    this.sizeRange = el('input.h-size', {
      type: 'range', min: 110, max: 280, step: 10, title: t('home.size'),
      oninput: () => { this.root_.style.setProperty('--card', this.sizeRange.value + 'px'); },
      onchange: () => this.app.setSettings({ library: { cardSize: Number(this.sizeRange.value) } }),
    });
    this.upBtn = iconButton('up', t('home.up'), () => this.up());
    const header = el('header.h-header.app-bar',
      el('div.h-brand', { html: `${logo()}<span>Scarazis</span>`, onclick: () => this.go(this.root), title: t('home.library') }),
      this.upBtn,
      this.crumbs,
      el('div.h-spacer'),
      el('label.h-searchbox', { html: icon('search') }, this.search),
      this.filterSel, this.sortSel, this.sizeRange,
      iconButton('refresh', t('home.refresh'), () => this.refresh()),
      iconButton('open', t('act.openFile'), () => this.app.runAction('openFile')),
      iconButton('settings', t('home.settings'), () => this.app.runAction('settings')),
      windowControls());
    this.body = el('main.h-body');
    this.root_ = el('section.view.home#home', {}, header, this.body);
    this.body.addEventListener('contextmenu', (e) => { if (e.target === this.body) e.preventDefault(); });
  }

  applySettings() {
    this.sortSel.value = this.s.library.sort;
    this.sizeRange.value = this.s.library.cardSize;
    this.root_.style.setProperty('--card', this.s.library.cardSize + 'px');
  }

  // ------------------------------------------------------------------ navigation
  async show(dir) {
    this.applySettings();
    const root = this.root;
    if (!root) return this.renderWelcome();
    if (!(await api.isDir(root))) return this.renderWelcome(t('home.rootMissing', { p: root }));
    let target = dir && isInside(dir, root) && (await api.isDir(dir)) ? dir : null;
    if (!target) target = this.dir && isInside(this.dir, root) ? this.dir : (this.s.library.lastFolder && isInside(this.s.library.lastFolder, root) && await api.isDir(this.s.library.lastFolder) ? this.s.library.lastFolder : root);
    return this.go(target, { keepScroll: samePath(target, this.dir) });
  }

  async go(dir, { keepScroll = false } = {}) {
    if (!dir) return;
    const seq = ++this.loadSeq;
    const scroll = keepScroll ? this.body.scrollTop : 0;
    const changed = dir !== this.dir && !samePath(dir, this.dir);
    if (changed) { this.search.value = ''; this.query = ''; }
    this.dir = dir;
    this.renderCrumbs();
    let listing, recent = [];
    try {
      if (dir === HISTORY) {
        listing = { dir, entries: await api.history(), looseImages: 0 };
      } else {
        const atRoot = samePath(dir, this.root);
        let history;
        [listing, recent, history] = await Promise.all([api.listFolder(dir), atRoot && this.s.library.showContinue ? api.recent() : [], atRoot ? api.history() : null]);
        // The history is shown as a special folder at the root of the library.
        if (history) listing.entries.unshift({ type: 'folder', virtual: true, path: HISTORY, name: t('home.history'), count: history.length, coverUrl: history[0]?.cover, coverPath: history[0]?.missing ? null : history[0]?.path });
      }
    } catch (e) { toast(String(e.message || e)); return; }
    if (seq !== this.loadSeq) return;
    this.listing = listing;
    this.recent = recent;
    this.render();
    this.body.scrollTop = scroll;
    if (changed && dir !== HISTORY) this.app.setSettings({ library: { lastFolder: dir } });
  }

  refresh() { return this.go(this.dir, { keepScroll: true }); }

  up() {
    if (this.dir === HISTORY) { this.go(this.root); return; }
    if (!this.dir || samePath(this.dir, this.root) || !isInside(this.dir, this.root)) return;
    const from = this.dir;
    this.go(dirname(this.dir)).then(() => {
      const card = [...this.body.querySelectorAll('.card')].find((c) => samePath(c.dataset.path, from));
      card?.scrollIntoView({ block: 'center' });
      card?.classList.add('flash');
    });
  }

  renderCrumbs() {
    const root = this.root;
    this.crumbs.replaceChildren();
    this.upBtn.disabled = !this.dir || samePath(this.dir, root);
    if (!root || !this.dir) return;
    if (this.dir === HISTORY) {
      this.crumbs.append(el('button.crumb', { type: 'button', text: basename(root) || root, title: root, onclick: () => this.go(root) }),
        el('span.crumb-sep', { html: icon('chevRight') }), el('button.crumb.current', { type: 'button', text: t('home.history') }));
      return;
    }
    const rel = this.dir.slice(root.replace(/[\\/]+$/, '').length).split(/[\\/]/).filter(Boolean);
    const parts = [{ name: basename(root) || root, path: root }];
    let acc = root.replace(/[\\/]+$/, '');
    for (const r of rel) { acc += '\\' + r; parts.push({ name: r, path: acc }); }
    parts.forEach((p, i) => {
      if (i) this.crumbs.append(el('span.crumb-sep', { html: icon('chevRight') }));
      this.crumbs.append(el('button.crumb' + (i === parts.length - 1 ? '.current' : ''), { type: 'button', text: p.name, title: p.path, onclick: () => this.go(p.path) }));
    });
  }

  // ------------------------------------------------------------------ rendering
  renderWelcome(error) {
    this.dir = null;
    this.renderCrumbs();
    this.body.replaceChildren(el('div.welcome',
      el('div.welcome-logo', { html: logo() }),
      el('h1', { text: t('home.welcomeTitle') }),
      error ? el('p.error', { text: error }) : null,
      el('p.muted', { text: t('home.welcomeText') }),
      el('div.welcome-actions',
        el('button.btn.primary.big', { type: 'button', html: icon('folder') + `<span>${t('home.chooseRoot')}</span>`, onclick: () => this.chooseRoot() }),
        el('button.btn.ghost', { type: 'button', text: t('home.orOpen'), onclick: () => this.app.runAction('openFile') }))));
  }

  async chooseRoot() {
    const p = await api.pickFolder(t('home.chooseRoot'));
    if (!p) return;
    await this.app.setSettings({ general: { rootFolder: p }, library: { lastFolder: p } });
    this.dir = null;
    this.go(p);
  }

  sorted(list) {
    const mode = this.s.library.sort;
    // The history keeps its own order (most recently opened first) unless sorted by progress/date.
    if (this.dir === HISTORY && (mode === 'name' || mode === 'recent')) return [...list];
    const name = (a, b) => collator.compare(a.name, b.name);
    const last = (e) => e.progress?.lastRead || e.stats?.lastRead || 0;
    const rank = (e) => ({ progress: 0, unread: 1, finished: 2 }[stateOf(e.progress)]);
    const cmp = {
      name,
      recent: (a, b) => last(b) - last(a) || name(a, b),
      progress: (a, b) => rank(a) - rank(b) || pct(b.progress) - pct(a.progress) || name(a, b),
      added: (a, b) => (b.added || 0) - (a.added || 0) || name(a, b),
    }[mode] || name;
    return [...list].sort(cmp);
  }

  render() {
    if (!this.listing) return;
    this.observer.disconnect();
    const q = this.query;
    const match = (e) => !q || e.name.toLowerCase().includes(q);
    const filt = (e) => this.filter === 'all' || (e.type === 'book' && stateOf(e.progress) === this.filter);
    const folders = this.sorted(this.listing.entries.filter((e) => e.type === 'folder' && !e.virtual && match(e) && this.filter === 'all'));
    const special = this.listing.entries.find((e) => e.virtual);
    if (special && !q && this.filter === 'all') folders.unshift(special);
    const books = this.sorted(this.listing.entries.filter((e) => e.type === 'book' && match(e) && filt(e)));
    const frag = document.createDocumentFragment();

    if (this.recent?.length && !q && this.filter === 'all' && samePath(this.dir, this.root)) {
      const cont = this.recent.filter((r) => !r.progress.finished && r.progress.page > 0).slice(0, 14);
      if (cont.length) {
        frag.append(el('h2.h-section', { text: t('home.continue') }));
        frag.append(el('div.h-row', {}, ...cont.map((e) => this.card(e, { recent: true }))));
      }
    }
    if (folders.length) {
      frag.append(el('h2.h-section', {}, t('home.folders'), el('span.count', { text: folders.length })));
      frag.append(el('div.h-grid.folders', {}, ...folders.map((e) => this.folderCard(e))));
    }
    if (this.listing.looseImages && !q && this.filter === 'all') {
      books.unshift({ type: 'book', path: this.dir, name: t('home.looseImages'), ext: 'images', folderBook: true, images: this.listing.looseImages, loose: true });
    }
    if (books.length) {
      frag.append(el('h2.h-section', {}, this.dir === HISTORY ? t('home.history') : t('home.documents'), el('span.count', { text: books.length })));
      frag.append(el('div.h-grid', {}, ...books.map((e) => this.card(e))));
    }
    if (!folders.length && !books.length) {
      frag.append(el('div.h-empty', { html: icon('book') }, el('p', { text: q ? t('home.noMatch', { q: this.search.value }) : this.dir === HISTORY ? t('home.historyEmpty') : t('home.empty') })));
    }
    this.body.replaceChildren(frag);
  }

  card(e, { recent = false } = {}) {
    const isFolder = e.type === 'folder';
    const p = e.progress;
    const st = stateOf(p);
    const img = el('img', { alt: '', draggable: 'false', decoding: 'async' });
    img.addEventListener('load', () => { img.classList.add('ok'); if (img.naturalWidth > img.naturalHeight * 1.1) img.classList.add('wide'); });
    const cover = el('div.cover' + (isFolder ? '.stack' : ''), {},
      el('div.cover-ph', { html: icon(isFolder ? 'folder' : e.folderBook ? 'image' : 'book') }, isFolder ? null : el('span.cover-name', { text: e.name })),
      img);
    if (!isFolder) {
      const label = (e.ext || '').toUpperCase();
      if (label && label !== 'DOSSIER' && label !== 'IMAGES') cover.append(el('span.badge', { text: label }));
      if (st === 'progress' || (st === 'finished' && p.count)) cover.append(el('div.bar', {}, el('i', { style: { width: (pct(p) * 100).toFixed(1) + '%' } })));
      if (st === 'unread' && !e.loose && !p && !e.missing) cover.append(el('span.new', { text: t('home.new') }));
      if (e.poster && e.place !== HISTORY) cover.append(el('span.poster-ic', { html: icon('shortcut'), title: t('home.poster') }));
    } else cover.append(el('span.folder-ic', { html: icon('folder') }));

    let sub;
    if (isFolder) {
      const parts = [e.count === 1 ? t('home.item') : t('home.items', { n: e.count })];
      if (e.stats?.read) parts.push(e.stats.read === 1 ? t('home.readOne') : t('home.readCount', { n: e.stats.read }));
      if (e.stats?.started) parts.push(t('home.inProgress', { n: e.stats.started }));
      sub = parts.join(' · ');
    } else if (st === 'finished') sub = t('home.finished');
    else if (st === 'progress') sub = `${t('home.pageOf', { p: p.page + 1, n: p.count || '?' })} · ${Math.round(pct(p) * 100)} %`;
    else sub = e.folderBook ? t('home.images', { n: e.images ?? '' }) : t('home.unread');
    if (e.missing) sub = t('home.deleted');

    const node = el('div.card' + (isFolder ? '.folder' : '') + (recent ? '.recent' : '') + (e.missing ? '.missing' : '') + '.' + st, {
      tabindex: '0', title: e.path, dataset: { path: e.path },
      onclick: (ev) => this.activate(e, ev),
      onauxclick: (ev) => { if (ev.button === 1 && !isFolder) { ev.preventDefault(); api.newWindow(e.path); } },
      onkeydown: (ev) => { if (ev.key === 'Enter') this.activate(e, ev); },
      oncontextmenu: (ev) => { ev.preventDefault(); this.menu(e, ev); },
    }, cover, el('div.card-title', { text: e.name }), el('div.card-sub', { text: sub }));
    if (recent) node.querySelector('.card-sub').prepend(el('span.recent-dir', { text: basename(dirname(e.path)) + ' · ' }));
    node.__entry = e;
    this.observer.observe(node);
    return node;
  }

  /** Folder: a wide, short card (cover strip + name + counts), unlike book cards. */
  folderCard(e) {
    const img = el('img', { alt: '', draggable: 'false', decoding: 'async' });
    img.addEventListener('load', () => img.classList.add('ok'));
    const parts = [e.count === 1 ? t('home.item') : t('home.items', { n: e.count })];
    if (e.virtual) parts[0] = e.count === 1 ? t('home.historyOne') : t('home.historyCount', { n: e.count });
    if (e.stats?.read) parts.push(e.stats.read === 1 ? t('home.readOne') : t('home.readCount', { n: e.stats.read }));
    if (e.stats?.started) parts.push(t('home.inProgress', { n: e.stats.started }));
    const ratio = e.count ? Math.min(1, (e.stats?.read || 0) / e.count) : 0;
    const node = el('div.card.folder' + (e.virtual ? '.special' : ''), {
      tabindex: '0', title: e.virtual ? t('home.history') : e.path, dataset: { path: e.path },
      onclick: (ev) => this.activate(e, ev),
      onkeydown: (ev) => { if (ev.key === 'Enter') this.activate(e, ev); },
      oncontextmenu: (ev) => { ev.preventDefault(); this.menu(e, ev); },
    },
    el('div.fcover', {}, el('div.cover-ph', { html: icon('folder') }), img),
    el('div.finfo', {},
      el('div.ftitle', { html: icon(e.virtual ? 'clock' : 'folder') }, el('span', { text: e.name })),
      el('div.card-sub', { text: parts.join(' · ') }),
      el('div.fbar', { title: Math.round(ratio * 100) + ' %' }, el('i', { style: { width: (ratio * 100).toFixed(1) + '%' } }))));
    node.__entry = e;
    this.observer.observe(node);
    return node;
  }

  loadCover(node) {
    const e = node.__entry;
    const img = node.querySelector('img');
    const stored = e.virtual ? e.coverUrl : e.cover;
    const source = e.virtual ? e.coverPath : (e.missing ? null : e.path);
    const generate = () => {
      if (!source) { node.classList.add('nocover'); return; }
      coverUrl(source, e.type === 'folder' && !e.virtual).then((url) => { if (url) img.src = url; else node.classList.add('nocover'); });
    };
    // Posters keep their own copy of the cover (still there after the document is deleted).
    if (stored) { img.onerror = () => { img.onerror = null; generate(); }; img.src = stored; } else generate();
  }

  activate(e, ev) {
    if (e.type === 'folder') return this.go(e.path);
    if (e.missing) { toast(t('home.deletedOpen'), 2500); return; }
    if (ev && (ev.ctrlKey || ev.shiftKey)) return api.newWindow(e.path);
    // Remember where the book was opened from (history, poster folder) to come back there.
    this.openedFrom = this.dir; this.openedBook = e.path;
    this.app.openBook(e.path);
  }

  // ------------------------------------------------------------------ context menus
  menu(e, ev) {
    const isFolder = e.type === 'folder';
    const st = stateOf(e.progress);
    if (e.virtual) {
      contextMenu(ev.clientX, ev.clientY, [
        { label: t('menu.open'), action: () => this.go(HISTORY) },
        '-',
        { label: t('menu.clearHistory'), disabled: !e.count, action: async () => { await api.clearHistory(); this.refresh(); } },
      ]);
      return;
    }
    const removePoster = e.poster && e.place === HISTORY
      ? { label: t('menu.removeHistory'), action: () => api.removeHistory(e.path).then(() => this.refresh()) }
      : e.poster ? { label: t('menu.removePoster'), action: () => api.removePoster(e.posterId).then(() => this.refresh()) } : null;
    if (e.missing) {
      contextMenu(ev.clientX, ev.clientY, [
        { label: t('home.deleted'), disabled: true },
        '-',
        { label: t('menu.createPoster'), icon: 'shortcut', action: () => this.createPoster(e) },
        removePoster,
      ]);
      return;
    }
    const items = isFolder ? [
      { label: t('menu.open'), action: () => this.go(e.path) },
      '-',
      { label: t('menu.markAllRead'), action: () => this.markFolder(e.path, true) },
      { label: t('menu.markAllUnread'), action: () => this.markFolder(e.path, false) },
      '-',
      { label: t('menu.showInFolder'), action: () => api.showInFolder(e.path) },
      { label: t('menu.setRoot'), action: () => this.setRoot(e.path) },
    ] : [
      { label: t('menu.open'), action: () => this.activate(e) },
      { label: t('menu.openNewWindow'), action: () => api.newWindow(e.path) },
      '-',
      st !== 'finished' ? { label: t('menu.markRead'), action: () => this.mark(e, true) } : { label: t('menu.markUnread'), action: () => this.mark(e, false) },
      st !== 'unread' ? { label: t('menu.resetProgress'), action: () => this.reset(e) } : null,
      e.progress && this.recent?.some((r) => samePath(r.path, e.path)) ? { label: t('menu.removeRecent'), action: () => api.removeHistory(e.path).then(() => this.refresh()) } : null,
      '-',
      e.loose ? null : { label: t('menu.createPoster'), icon: 'shortcut', action: () => this.createPoster(e) },
      removePoster,
      '-',
      { label: t('menu.showInFolder'), action: () => api.showInFolder(e.path) },
    ];
    contextMenu(ev.clientX, ev.clientY, items);
  }

  /** Poster: shows this document as a card in another folder of the library. */
  async createPoster(e) {
    const dir = await api.pickFolder(t('home.posterPick'), this.dir !== HISTORY && this.dir ? this.dir : this.root);
    if (!dir) return;
    if (!e.missing && (samePath(dirname(e.path), dir) || samePath(e.path, dir))) { toast(t('home.posterSameDir')); return; }
    // Make sure the cover exists so the poster gets its own copy of it.
    if (!e.missing) await coverUrl(e.path, false);
    const ok = await api.addPoster(dir, e.path, { name: e.name, ext: e.ext, folderBook: !!e.folderBook });
    toast(ok ? t('home.posterCreated', { f: basename(dir) }) : t('home.posterExists'), 2500);
    if (samePath(dir, this.dir)) this.refresh();
  }

  async mark(e, read) {
    const count = e.progress?.count || 0;
    await api.updateRecord(e.path, read ? { finished: true, page: Math.max(0, count - 1), lastRead: Date.now() } : { finished: false, page: 0 });
    this.refresh();
  }

  async reset(e) { await api.forget(e.path); this.refresh(); }

  async markFolder(path, read) {
    const listing = await api.listFolder(path);
    for (const b of listing.entries.filter((x) => x.type === 'book')) {
      const count = b.progress?.count || 0;
      await api.updateRecord(b.path, read ? { finished: true, page: Math.max(0, count - 1) } : { finished: false, page: 0 });
    }
    this.refresh();
  }

  async setRoot(path) {
    await this.app.setSettings({ general: { rootFolder: path } });
    this.go(path);
  }

  // ------------------------------------------------------------------ keyboard
  onKeyDown(e) {
    if (e.target === this.search) return false;
    if ((e.ctrlKey && e.key.toLowerCase() === 'f') || (e.key === '/' && !e.ctrlKey)) { e.preventDefault(); this.search.focus(); this.search.select(); return true; }
    if (e.key === 'Backspace' || (e.altKey && e.key === 'ArrowLeft')) { e.preventDefault(); this.up(); return true; }
    if (e.key === 'F5') { e.preventDefault(); this.refresh(); return true; }
    if (e.key.startsWith('Arrow') && !e.altKey) return this.moveFocus(e);
    return false;
  }

  moveFocus(e) {
    const cards = [...this.body.querySelectorAll('.card')];
    if (!cards.length) return false;
    e.preventDefault();
    let i = cards.indexOf(document.activeElement);
    if (i < 0) { cards[0].focus(); return true; }
    const cur = cards[i].getBoundingClientRect();
    if (e.key === 'ArrowRight') i = Math.min(cards.length - 1, i + 1);
    else if (e.key === 'ArrowLeft') i = Math.max(0, i - 1);
    else {
      const down = e.key === 'ArrowDown';
      const cands = cards.map((c, k) => ({ k, r: c.getBoundingClientRect() }))
        .filter(({ r }) => down ? r.top > cur.top + 5 : r.top < cur.top - 5)
        .sort((a, b) => (down ? a.r.top - b.r.top : b.r.top - a.r.top) || Math.abs(a.r.left - cur.left) - Math.abs(b.r.left - cur.left));
      if (cands.length) {
        const rowTop = cands[0].r.top;
        const row = cands.filter((c) => Math.abs(c.r.top - rowTop) < 5).sort((a, b) => Math.abs(a.r.left - cur.left) - Math.abs(b.r.left - cur.left));
        i = row[0].k;
      }
    }
    cards[i].focus();
    cards[i].scrollIntoView({ block: 'nearest' });
    return true;
  }

  /** Called when coming back from the reader: refresh progress and reveal the book. */
  async returnFrom(bookPath) {
    let dir = bookPath ? dirname(bookPath) : null;
    const from = this.openedFrom;
    if (from && bookPath && samePath(bookPath, this.openedBook)) {
      this.applySettings();
      if (from === HISTORY) await this.go(HISTORY); else await this.show(from);
    } else await this.show(dir && isInside(dir, this.root) ? dir : null);
    if (bookPath) {
      const card = [...this.body.querySelectorAll('.h-grid .card')].find((c) => samePath(c.dataset.path, bookPath));
      if (card) { card.scrollIntoView({ block: 'center' }); card.classList.add('flash'); card.focus({ preventScroll: true }); }
    }
  }
}

export function logo() {
  return '<img class="logo" src="img/icon.svg" alt="" draggable="false">';
}
