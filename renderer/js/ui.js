import { icon } from './icons.js';
import { t } from './i18n.js';

/** Tiny element factory: el('div.cls#id', {attrs}, children...) */
export function el(spec, attrs = {}, ...children) {
  if (attrs instanceof Node || typeof attrs === 'string' || Array.isArray(attrs)) { children.unshift(attrs); attrs = {}; }
  const m = /^([a-z0-9-]+)?((?:[.#][\w-]+)*)$/i.exec(spec) || [];
  const node = document.createElement(m[1] || 'div');
  for (const part of (m[2] || '').match(/[.#][\w-]+/g) || []) {
    if (part[0] === '.') node.classList.add(part.slice(1)); else node.id = part.slice(1);
  }
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2), v);
    else if (k === 'html') node.innerHTML = v;
    else if (k === 'text') node.textContent = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(node.style, v);
    else if (k === 'dataset') Object.assign(node.dataset, v);
    else if (v === true) node.setAttribute(k, '');
    else node.setAttribute(k, v);
  }
  for (const c of children.flat()) if (c !== null && c !== undefined && c !== false) node.append(c instanceof Node ? c : document.createTextNode(String(c)));
  return node;
}

export function iconButton(name, title, onClick, extra = {}) {
  return el('button.ibtn', { title, 'aria-label': title, html: icon(name), onclick: onClick, type: 'button', ...extra });
}

/** Minimize / maximize / close buttons, placed at the right end of a toolbar (the window has no frame). */
export function windowControls() {
  const api = window.scara;
  const max = el('button.ibtn.wc-max', {
    type: 'button', title: t('win.maximize'), 'aria-label': t('win.maximize'),
    html: icon('winMax', 'wc-ic-max') + icon('winRestore', 'wc-ic-restore'), onclick: () => api.toggleMaximize(),
  });
  return el('div.win-controls',
    iconButton('winMin', t('win.minimize'), () => api.minimize()),
    max,
    el('button.ibtn.wc-close', { type: 'button', title: t('win.close'), 'aria-label': t('win.close'), html: icon('winClose'), onclick: () => api.closeWindow() }));
}

// ---------------------------------------------------------------- toast
let toastTimer;
export function toast(msg, ms = 1800) {
  let node = document.getElementById('toast');
  if (!node) { node = el('div#toast'); document.body.append(node); }
  node.textContent = msg;
  node.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => node.classList.remove('show'), ms);
}

// ---------------------------------------------------------------- context menu (cascading, Windows style)
let currentMenu = null; // layer holding the root menu and its open sub-menus
export function closeMenu() { if (currentMenu) { currentMenu.remove(); currentMenu = null; } }

/**
 * items: [{ label, icon?, action?, checked?, radio?, disabled?, hint?, submenu?: items | () => items } | '-']
 */
export function contextMenu(x, y, items) {
  closeMenu();
  const layer = el('div.menu-layer');
  document.body.append(layer);
  currentMenu = layer;
  const root = buildMenu(items, layer, 0);
  place(root, x, y, null);
  return root;
}

function buildMenu(items, layer, depth) {
  const menu = el('div.menu', { role: 'menu', dataset: { depth } });
  let openChild = null, openItem = null, timer = 0;
  const closeChild = () => {
    if (openChild) { openChild.__close?.(); openChild.remove(); openChild = null; }
    openItem?.classList.remove('open'); openItem = null;
  };
  menu.__close = closeChild;
  for (const it of items) {
    if (it === '-') { menu.append(el('div.menu-sep')); continue; }
    if (!it) continue;
    const hasSub = !!it.submenu;
    const mark = it.checked ? (it.radio ? '<span class="menu-dot"></span>' : icon('check')) : (it.icon ? icon(it.icon) : '');
    const b = el('button.menu-item' + (hasSub ? '.has-sub' : ''), { type: 'button', disabled: it.disabled, role: 'menuitem' },
      el('span.menu-check', { html: mark }),
      el('span.menu-label', { text: it.label }),
      el('span.menu-hint', { text: it.hint || '' }),
      el('span.menu-arrow', { html: hasSub ? '<svg viewBox="0 0 8 8" width="8" height="8"><path d="M2 0l4 4-4 4z" fill="currentColor"/></svg>' : '' }));
    const openSub = () => {
      if (openItem === b) return;
      closeChild();
      const sub = typeof it.submenu === 'function' ? it.submenu() : it.submenu;
      if (!sub || !sub.length) return;
      openChild = buildMenu(sub, layer, depth + 1);
      openItem = b; b.classList.add('open');
      place(openChild, 0, 0, b);
    };
    b.addEventListener('mouseenter', () => {
      clearTimeout(timer);
      if (it.disabled) return;
      timer = setTimeout(() => (hasSub ? openSub() : closeChild()), hasSub ? 120 : 250);
    });
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      if (it.disabled) return;
      if (hasSub) { clearTimeout(timer); openSub(); return; }
      closeMenu();
      it.action && it.action();
    });
    menu.append(b);
  }
  layer.append(menu);
  return menu;
}

/** Positions a menu at (x, y), or next to `item` for a sub-menu, keeping it on screen. */
function place(menu, x, y, item) {
  const r = menu.getBoundingClientRect();
  let left = x, top = y;
  if (item) {
    const ir = item.getBoundingClientRect();
    left = ir.right - 2; top = ir.top - 3;
    if (left + r.width > innerWidth - 2) left = ir.left - r.width + 2;
  }
  menu.style.left = Math.max(2, Math.min(left, innerWidth - r.width - 2)) + 'px';
  menu.style.top = Math.max(2, Math.min(top, innerHeight - r.height - 2)) + 'px';
}
addEventListener('mousedown', (e) => { if (currentMenu && !currentMenu.contains(e.target)) closeMenu(); }, true);
addEventListener('blur', closeMenu);
addEventListener('resize', closeMenu);
export function menuOpen() { return !!currentMenu; }

// ---------------------------------------------------------------- modal dialogs
let modalDepth = 0;
export function modalOpen() { return modalDepth > 0; }

/** Generic modal. Returns {root, close}. */
export function modal(content, { onClose, cls = '' } = {}) {
  modalDepth++;
  const overlay = el('div.overlay' + (cls ? '.' + cls : ''));
  const box = el('div.dialog');
  box.append(content);
  overlay.append(box);
  let closed = false;
  const close = (v) => {
    if (closed) return; closed = true; modalDepth--;
    overlay.classList.add('closing');
    setTimeout(() => overlay.remove(), 120);
    document.removeEventListener('keydown', onKey, true);
    onClose && onClose(v);
  };
  const onKey = (e) => { if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); e.stopPropagation(); close(null); } };
  document.addEventListener('keydown', onKey, true);
  overlay.addEventListener('mousedown', (e) => { if (e.target === overlay) close(null); });
  document.body.append(overlay);
  return { root: box, close };
}

/** Prompt for a value. Resolves to the string, or null when cancelled. */
export function prompt({ title, text, value = '', type = 'text', okLabel = t('reader.ok'), error, min, max }) {
  return new Promise((resolve) => {
    const input = el('input.input', { type, value, min, max, autocomplete: 'off', spellcheck: 'false' });
    const form = el('form.prompt', { onsubmit: (e) => { e.preventDefault(); m.close(input.value); } },
      el('h2', { text: title }),
      text ? el('p.muted', { text }) : null,
      error ? el('p.error', { text: error }) : null,
      input,
      el('div.dialog-actions',
        el('button.btn', { type: 'button', text: t('reader.cancel'), onclick: () => m.close(null) }),
        el('button.btn.primary', { type: 'submit', text: okLabel })));
    const m = modal(form, { onClose: resolve });
    setTimeout(() => { input.focus(); input.select(); }, 30);
  });
}

export function confirmBox(text) {
  return new Promise((resolve) => {
    const box = el('div.prompt', {},
      el('p', { text }),
      el('div.dialog-actions',
        el('button.btn', { type: 'button', text: t('misc.no'), onclick: () => m.close(false) }),
        el('button.btn.primary', { type: 'button', text: t('misc.yes'), onclick: () => m.close(true) })));
    const m = modal(box, { onClose: (v) => resolve(!!v) });
  });
}

export function debounce(fn, ms) {
  let tm;
  const d = (...a) => { clearTimeout(tm); tm = setTimeout(() => fn(...a), ms); };
  d.cancel = () => clearTimeout(tm);
  return d;
}

export function escapeHtml(s) { return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\'': '&#39;' }[c])); }

export function basename(p) { return String(p).split(/[\\/]/).filter(Boolean).pop() || p; }
export function dirname(p) { const s = String(p).replace(/[\\/]+$/, ''); const i = Math.max(s.lastIndexOf('\\'), s.lastIndexOf('/')); return i > 0 ? s.slice(0, i) + (i === 2 && s[1] === ':' ? '\\' : '') : s; }
export function samePath(a, b) { return !!a && !!b && a.replace(/[\\/]+$/, '').toLowerCase() === b.replace(/[\\/]+$/, '').toLowerCase(); }
export function isInside(child, parent) {
  if (!child || !parent) return false;
  const c = child.replace(/[\\/]+$/, '').toLowerCase(), p = parent.replace(/[\\/]+$/, '').toLowerCase();
  return c === p || c.startsWith(p + '\\') || c.startsWith(p + '/');
}
