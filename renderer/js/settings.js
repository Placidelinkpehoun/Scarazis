import { t } from './i18n.js';
import { icon } from './icons.js';
import { el, modal, toast, confirmBox } from './ui.js';
import { ACTIONS, CATEGORIES, captureCombo, comboFromWheel, comboFromMouse, prettyCombo } from './actions.js';

const api = window.scara;

// Field schema: [path, type, extra]
const TABS = {
  general: [
    ['general.rootFolder', 'folder'],
    ['general.language', 'select', { options: [['fr', 'Français'], ['en', 'English']] }],
    ['general.escapeAction', 'select', { options: [['library', 'set.escape.library'], ['quit', 'set.escape.quit']] }],
    ['general.resumeLastOnStartup', 'bool'],
    ['general.perBookSettings', 'bool'],
    ['general.clearHistoryOnExit', 'bool'],
    ['general.smallCursor', 'bool'],
    ['general.hideCursorDelay', 'number', { min: 0, max: 60 }],
    ['library.showContinue', 'bool'],
    ['_actions', 'actions', { items: [['set.clearHistory', async () => { await api.clearHistory(); toast(t('set.historyCleared')); }], ['set.clearThumbs', async () => { await api.clearThumbs(); toast(t('set.thumbsCleared')); }]] }],
  ],
  view: [
    ['view.layout', 'select', { options: [['single', 'reader.single'], ['double', 'reader.double']] }],
    ['view.manga', 'bool'],
    ['view.detectSpreads', 'bool'],
    ['view.coverAlone', 'bool'],
    ['view.alignHeights', 'bool'],
    ['view.spineShadow', 'bool'],
    ['view.fit', 'select', { options: [['screen', 'act.fitScreen'], ['width', 'act.fitWidth'], ['height', 'act.fitHeight'], ['none', 'act.fitNone']] }],
    ['view.noEnlarge', 'bool'],
    ['view.keepZoom', 'bool'],
    ['view.pageGap', 'number', { min: 0, max: 80 }],
    ['view.background', 'color'],
    ['view.showToolbar', 'bool'],
    ['view.toolbarAutoHide', 'bool'],
    ['view.showInfo', 'bool'],
    ['view.showThumbs', 'bool'],
  ],
  reading: [
    ['scroll.smooth', 'bool'],
    ['scroll.keyStep', 'number', { min: 10, max: 2000 }],
    ['scroll.wheelStep', 'number', { min: 10, max: 2000 }],
    ['scroll.attempts', 'number', { min: 0, max: 99 }],
    ['scroll.holdSpeed', 'number', { min: 100, max: 6000 }],
    ['scroll.autoNextFile', 'bool'],
    ['scroll.clickZones', 'bool'],
    ['scroll.hideScrollbars', 'bool'],
    ['files.recursion', 'number', { min: 0, max: 10 }],
    ['files.includeArchivesInNext', 'bool'],
    ['files.includeFoldersInNext', 'bool'],
    ['slideshow.interval', 'number', { min: 1, max: 600, label: 'set.slideInterval' }],
    ['slideshow.scrollFirst', 'bool', { label: 'set.slideScroll' }],
  ],
  image: [
    ['image.resample', 'select', { options: [['lanczos', 'set.resample.lanczos'], ['browser', 'set.resample.browser']] }],
    ['image.lanczosQuality', 'select', { options: [['lanczos3', 'set.q.lanczos3'], ['lanczos2', 'set.q.lanczos2'], ['mks2013', 'set.q.mks2013'], ['hamming', 'set.q.hamming']] }],
    ['image.sharpen', 'range', { min: 0, max: 100, step: 1 }],
    ['image.autoColor', 'bool'],
    ['image.autoColorSensitivity', 'range', { min: 0, max: 5, step: 0.1 }],
    ['image.gamma', 'range', { min: 0.3, max: 3, step: 0.05 }],
    ['image.gammaR', 'range', { min: 0.3, max: 3, step: 0.05 }],
    ['image.gammaG', 'range', { min: 0.3, max: 3, step: 0.05 }],
    ['image.gammaB', 'range', { min: 0.3, max: 3, step: 0.05 }],
    ['image.vibrance', 'range', { min: -100, max: 100, step: 1 }],
    ['image.brightness', 'range', { min: -100, max: 100, step: 1 }],
    ['image.contrast', 'range', { min: -100, max: 100, step: 1 }],
    ['_resetImage', 'actions', { items: [['set.resetImage', (ctx) => ctx.resetImage()]] }],
  ],
  perf: [
    ['perf.cacheSize', 'number', { min: 3, max: 200 }],
    ['perf.preload', 'number', { min: 0, max: 30 }],
    ['perf.preloadAll', 'bool'],
    ['perf.preloadNextFile', 'bool'],
  ],
};

function get(obj, path) { return path.split('.').reduce((o, k) => o?.[k], obj); }
function patchOf(path, value) {
  const keys = path.split('.');
  const out = {};
  let o = out;
  keys.forEach((k, i) => { if (i === keys.length - 1) o[k] = value; else o = o[k] = {}; });
  return out;
}

export function openSettings(app, startTab = 'general') {
  let tab = startTab;
  const nav = el('nav.set-nav');
  const body = el('div.set-body');
  const tabs = ['general', 'view', 'reading', 'image', 'perf', 'keys', 'about'];
  const tabIcons = { general: 'settings', view: 'single', reading: 'book', image: 'image', perf: 'refresh', keys: 'keyboard', about: 'info' };
  const ctx = {
    async resetImage() {
      await app.setSettings({ image: structuredClone(app.defaults.image) });
      renderTab();
    },
  };

  const save = (path, value) => app.setSettings(patchOf(path, value));

  function field([path, type, extra = {}]) {
    const key = path.split('.').pop();
    const label = t(extra.label || 'set.' + key);
    const value = get(app.settings, path);
    let control;
    switch (type) {
      case 'bool':
        control = el('input.switch', { type: 'checkbox', checked: !!value, onchange: (e) => save(path, e.target.checked) });
        return el('label.set-row.bool', {}, el('span.set-label', { text: label }), control);
      case 'select':
        control = el('select.input', { onchange: (e) => save(path, e.target.value).then(() => { if (path === 'general.language') { app.applyLanguage(); close(); openSettings(app, tab); } }) },
          ...extra.options.map(([v, l]) => el('option', { value: v, text: l.includes('.') ? t(l) : l, selected: v === value })));
        break;
      case 'number':
        control = el('input.input.num', { type: 'number', value, min: extra.min, max: extra.max, onchange: (e) => {
          let v = Number(e.target.value);
          if (!Number.isFinite(v)) v = get(app.defaults, path);
          v = Math.max(extra.min ?? -Infinity, Math.min(extra.max ?? Infinity, v));
          e.target.value = v; save(path, v);
        } });
        break;
      case 'range': {
        const out = el('span.range-val', { text: fmt(value) });
        const input = el('input.range', { type: 'range', min: extra.min, max: extra.max, step: extra.step, value,
          oninput: (e) => { out.textContent = fmt(Number(e.target.value)); },
          onchange: (e) => save(path, Number(e.target.value)) });
        const reset = el('button.ibtn.small', { type: 'button', title: t('set.keyReset'), html: icon('refresh'), onclick: () => { const d = get(app.defaults, path); input.value = d; out.textContent = fmt(d); save(path, d); } });
        control = el('div.range-wrap', {}, input, out, reset);
        break;
      }
      case 'color':
        control = el('input.color', { type: 'color', value, onchange: (e) => save(path, e.target.value) });
        break;
      case 'folder': {
        const input = el('input.input.grow', { type: 'text', value: value || '', readonly: true, placeholder: '—' });
        control = el('div.folder-pick', {}, input, el('button.btn', { type: 'button', text: t('set.browse'), onclick: async () => {
          const p = await api.pickFolder(label);
          if (p) { input.value = p; await save(path, p); app.home.dir = null; }
        } }));
        break;
      }
      case 'actions':
        return el('div.set-row.actions', {}, ...extra.items.map(([l, fn]) => el('button.btn', { type: 'button', text: t(l), onclick: () => fn(ctx) })));
    }
    return el('div.set-row', {}, el('span.set-label', { text: label }), control);
  }

  function fmt(v) { return Number.isInteger(v) ? String(v) : Number(v).toFixed(2); }

  function renderTab() {
    for (const b of nav.children) b.classList.toggle('on', b.dataset.tab === tab);
    body.replaceChildren();
    body.scrollTop = 0;
    if (TABS[tab]) body.append(el('h3', { text: t('set.tab.' + tab) }), ...TABS[tab].map(field));
    else if (tab === 'keys') body.append(...keysTab(app, renderTab));
    else if (tab === 'about') body.append(aboutTab(app));
  }

  for (const k of tabs) nav.append(el('button.set-tab', { type: 'button', dataset: { tab: k }, html: icon(tabIcons[k]) + `<span>${t('set.tab.' + k)}</span>`, onclick: () => { tab = k; renderTab(); } }));
  nav.append(el('div.grow'), el('button.btn.ghost.small', { type: 'button', text: t('set.reset'), onclick: async () => {
    if (await confirmBox(t('set.resetConfirm'))) { await app.resetSettings(); renderTab(); }
  } }));

  const root = el('div.settings', {},
    el('div.set-head', {}, el('h2', { text: t('set.title') }), el('button.ibtn', { type: 'button', title: t('set.close'), html: icon('x'), onclick: () => close() })),
    el('div.set-main', {}, nav, body));
  const m = modal(root, { cls: 'wide' });
  const close = m.close;
  renderTab();
  return m;
}

function keysTab(app, rerender) {
  const user = () => app.settings.keys || {};
  const search = el('input.input', { type: 'search', placeholder: t('set.searchKeys'), oninput: () => draw() });
  const list = el('div.keys');

  async function setKeys(id, keys) {
    const next = { ...user() };
    const def = ACTIONS.find((a) => a.id === id).keys;
    if (JSON.stringify(keys) === JSON.stringify(def)) delete next[id]; else next[id] = keys;
    await app.setSettings({ keys: next });
  }

  async function add(id) {
    const combo = await capture();
    if (!combo) return;
    const b = app.bindings.byAction;
    for (const a of ACTIONS) {
      if (a.id !== id && b[a.id].includes(combo)) {
        await setKeys(a.id, b[a.id].filter((c) => c !== combo));
        toast(t('set.keyTaken', { k: prettyCombo(combo, t), a: t('act.' + a.id) }), 3000);
      }
    }
    const cur = app.bindings.byAction[id];
    if (!cur.includes(combo)) await setKeys(id, [...cur, combo]);
    draw();
  }

  function draw() {
    const q = search.value.trim().toLowerCase();
    list.replaceChildren();
    for (const cat of CATEGORIES) {
      const acts = ACTIONS.filter((a) => a.cat === cat && (!q || t('act.' + a.id).toLowerCase().includes(q)));
      if (!acts.length) continue;
      list.append(el('h4', { text: t('cat.' + cat) }));
      for (const a of acts) {
        const keys = app.bindings.byAction[a.id];
        const custom = !!user()[a.id];
        list.append(el('div.key-row' + (custom ? '.custom' : ''), {},
          el('span.key-label', { text: t('act.' + a.id) }),
          el('div.key-chips', {},
            ...keys.map((k) => el('span.chip', {}, prettyCombo(k, t), el('button', { type: 'button', title: '×', html: icon('x'), onclick: async () => { await setKeys(a.id, keys.filter((x) => x !== k)); draw(); } }))),
            el('button.chip.add', { type: 'button', html: icon('plus'), title: t('set.keysHelp'), onclick: () => add(a.id) })),
          custom ? el('button.ibtn.small', { type: 'button', title: t('set.keyReset'), html: icon('refresh'), onclick: async () => { await setKeys(a.id, a.keys); draw(); } }) : el('span.ibtn-ph')));
      }
    }
  }
  draw();
  return [
    el('h3', { text: t('set.tab.keys') }),
    el('p.muted', { text: t('set.keysHelp') }),
    el('div.keys-tools', {}, search, el('button.btn', { type: 'button', text: t('set.keysResetAll'), onclick: async () => { await app.setSettings({ keys: {} }); draw(); } })),
    list,
  ];
}

/** Records the next key / mouse button / wheel combo. */
function capture() {
  return new Promise((resolve) => {
    const box = el('div.capture', { tabindex: '0' }, el('div.capture-ic', { html: icon('keyboard') }), el('p', { text: t('set.keyCapture') }));
    let done = false;
    const finish = (v) => { if (done) return; done = true; cleanup(); m.close(); resolve(v); };
    const onKey = (e) => {
      e.preventDefault(); e.stopPropagation();
      if (e.key === 'Escape' && !e.ctrlKey && !e.shiftKey && !e.altKey) return finish(null);
      const c = captureCombo(e);
      if (c) finish(c);
    };
    const onWheel = (e) => { e.preventDefault(); finish(comboFromWheel(e, (e.buttons & 1) === 1)); };
    const onDown = (e) => {
      if (e.button === 0) return; // left click: double-click handled below
      e.preventDefault();
      const c = comboFromMouse(e);
      if (c) finish(c);
    };
    const onDbl = (e) => { e.preventDefault(); finish((e.ctrlKey ? 'Ctrl+' : '') + (e.shiftKey ? 'Shift+' : '') + 'DblClick'); };
    const ctx = (e) => e.preventDefault();
    window.addEventListener('keydown', onKey, true);
    box.addEventListener('wheel', onWheel, { passive: false });
    box.addEventListener('mousedown', onDown);
    box.addEventListener('mouseup', (e) => { if (e.button === 3 || e.button === 4) e.preventDefault(); });
    box.addEventListener('dblclick', onDbl);
    box.addEventListener('contextmenu', ctx);
    const cleanup = () => window.removeEventListener('keydown', onKey, true);
    const m = modal(box, { onClose: () => { if (!done) { done = true; cleanup(); resolve(null); } } });
    setTimeout(() => box.focus(), 20);
  });
}

function aboutTab(app) {
  return el('div.about', {},
    el('h3', { text: 'Scarazis ' + app.version }),
    el('p', { text: t('set.about') }),
    el('p.muted', { text: t('set.formats') }),
    el('p.muted', { text: t('set.dataFolder') }),
    el('h4', { text: t('help.title') }),
    el('p.muted', { text: t('help.mouse') }));
}

/** Shortcut overview (F1). */
export function openHelp(app) {
  const groups = CATEGORIES.map((cat) => el('div.help-group', {},
    el('h4', { text: t('cat.' + cat) }),
    ...ACTIONS.filter((a) => a.cat === cat).map((a) => el('div.help-row', {},
      el('span', { text: t('act.' + a.id) }),
      el('span.help-keys', {}, ...app.bindings.byAction[a.id].map((k) => el('kbd', { text: prettyCombo(k, t) })))))));
  const root = el('div.help', {},
    el('div.set-head', {}, el('h2', { text: t('help.title') }), el('button.ibtn', { type: 'button', html: icon('x'), onclick: () => m.close() })),
    el('p.muted', { text: t('help.mouse') }),
    el('div.help-grid', {}, ...groups));
  const m = modal(root, { cls: 'wide' });
}
