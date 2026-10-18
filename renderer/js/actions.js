// Every reader command, its category and default shortcuts (keyboard and mouse).
// Combos look like "Ctrl+Shift+PageDown", "Ctrl+WheelUp", "MouseX1", "MouseLeft+WheelDown", "DblClick".

export const ACTIONS = [
  // Navigation
  { id: 'nextPage', cat: 'nav', keys: ['PageDown', 'DblClick', 'MouseLeft+WheelDown'] },
  { id: 'prevPage', cat: 'nav', keys: ['PageUp', 'MouseLeft+WheelUp'] },
  { id: 'nextPageSingle', cat: 'nav', keys: ['Shift+PageDown'] },
  { id: 'prevPageSingle', cat: 'nav', keys: ['Shift+PageUp'] },
  { id: 'firstPage', cat: 'nav', keys: ['Home'] },
  { id: 'lastPage', cat: 'nav', keys: ['End'] },
  { id: 'gotoPage', cat: 'nav', keys: ['G', 'Ctrl+G'] },
  { id: 'nextFile', cat: 'nav', keys: ['Ctrl+PageDown', 'MouseX1', 'N'] },
  { id: 'prevFile', cat: 'nav', keys: ['Ctrl+PageUp', 'MouseX2', 'B'] },
  { id: 'resumeLast', cat: 'nav', keys: ['R'] },
  // Scrolling
  { id: 'scrollDown', cat: 'scroll', keys: ['ArrowDown', 'WheelDown'] },
  { id: 'scrollUp', cat: 'scroll', keys: ['ArrowUp', 'WheelUp'] },
  { id: 'scrollLeft', cat: 'scroll', keys: ['ArrowLeft', 'Shift+WheelUp'] },
  { id: 'scrollRight', cat: 'scroll', keys: ['ArrowRight', 'Shift+WheelDown'] },
  { id: 'screenDown', cat: 'scroll', keys: ['Space'] },
  { id: 'screenUp', cat: 'scroll', keys: ['Shift+Space'] },
  { id: 'freeScroll', cat: 'scroll', keys: ['MouseMiddle'] },
  // View
  { id: 'fullscreen', cat: 'view', keys: ['F11', 'Alt+Enter', 'F'] },
  { id: 'toggleDouble', cat: 'view', keys: ['D'] },
  { id: 'toggleManga', cat: 'view', keys: ['M'] },
  { id: 'toggleSplit', cat: 'view', keys: ['S'] },
  { id: 'toggleCoverAlone', cat: 'view', keys: ['Shift+D'] },
  { id: 'toggleShadow', cat: 'view', keys: ['Shift+S'] },
  { id: 'shiftPage', cat: 'view', keys: ['Ctrl+D', 'X'] },
  { id: 'fitScreen', cat: 'view', keys: ['1'] },
  { id: 'fitWidth', cat: 'view', keys: ['2'] },
  { id: 'fitHeight', cat: 'view', keys: ['3'] },
  { id: 'fitNone', cat: 'view', keys: ['4'] },
  { id: 'cycleFit', cat: 'view', keys: ['W'] },
  { id: 'toggleNoEnlarge', cat: 'view', keys: ['E'] },
  { id: 'zoomIn', cat: 'view', keys: ['Ctrl+WheelUp', 'Plus', 'NumpadAdd', 'Ctrl+Plus', 'Ctrl+='] },
  { id: 'zoomOut', cat: 'view', keys: ['Ctrl+WheelDown', 'Minus', 'NumpadSubtract', 'Ctrl+Minus'] },
  { id: 'zoomReset', cat: 'view', keys: ['Ctrl+0', 'NumpadMultiply', '0'] },
  { id: 'rotateCW', cat: 'view', keys: ['Ctrl+ArrowRight'] },
  { id: 'rotateCCW', cat: 'view', keys: ['Ctrl+ArrowLeft'] },
  { id: 'rotateAllCW', cat: 'view', keys: ['Ctrl+Shift+ArrowRight'] },
  { id: 'rotateAllCCW', cat: 'view', keys: ['Ctrl+Shift+ArrowLeft'] },
  { id: 'toggleToolbar', cat: 'view', keys: ['T'] },
  { id: 'toggleInfo', cat: 'view', keys: ['I'] },
  { id: 'toggleThumbs', cat: 'view', keys: ['Tab', 'P'] },
  { id: 'slideshow', cat: 'view', keys: ['F5'] },
  // Image
  { id: 'toggleAutoColor', cat: 'image', keys: ['C'] },
  { id: 'exportPage', cat: 'image', keys: ['Ctrl+S'] },
  { id: 'copyPage', cat: 'image', keys: ['Ctrl+C'] },
  // Application
  { id: 'openFile', cat: 'app', keys: ['O', 'Ctrl+O'] },
  { id: 'library', cat: 'app', keys: ['H', 'Backspace'] },
  { id: 'back', cat: 'app', keys: ['Escape'] },
  { id: 'settings', cat: 'app', keys: ['F2', 'Ctrl+,'] },
  { id: 'help', cat: 'app', keys: ['F1'] },
  { id: 'newWindow', cat: 'app', keys: ['Ctrl+N'] },
  { id: 'showInFolder', cat: 'app', keys: ['Ctrl+E'] },
  { id: 'quit', cat: 'app', keys: ['Ctrl+Q'] },
];

export const CATEGORIES = ['nav', 'scroll', 'view', 'image', 'app'];

/** Effective bindings: defaults overridden per action by the user's settings. */
export function buildBindings(userKeys = {}) {
  const map = new Map(); // combo -> action id
  const byAction = {};
  for (const a of ACTIONS) {
    const keys = userKeys[a.id] || a.keys;
    byAction[a.id] = keys;
    for (const k of keys) if (!map.has(k)) map.set(k, a.id);
  }
  return { map, byAction };
}

const KEY_NAMES = { ' ': 'Space', '+': 'Plus', '-': 'Minus', 'Esc': 'Escape', 'Del': 'Delete', 'Left': 'ArrowLeft', 'Right': 'ArrowRight', 'Up': 'ArrowUp', 'Down': 'ArrowDown' };

function mods(e, skipShift) {
  let s = '';
  if (e.ctrlKey || e.metaKey) s += 'Ctrl+';
  if (e.altKey) s += 'Alt+';
  if (e.shiftKey && !skipShift) s += 'Shift+';
  return s;
}

const MODIFIER_KEYS = ['Control', 'Shift', 'Alt', 'Meta', 'AltGraph', 'CapsLock', 'NumLock'];

/**
 * Keyboard event -> candidate combos, most specific first. The character combo works with any
 * layout ("Minus", "Plus"); the position combo lets AZERTY users use the digit row ("1").
 */
export function combosFromKey(e) {
  if (MODIFIER_KEYS.includes(e.key)) return [];
  const out = [comboFromKey(e)];
  if (/^Digit\d$/.test(e.code)) out.push(mods(e) + e.code.slice(5), mods(e, true) + e.code.slice(5));
  return [...new Set(out.filter(Boolean))];
}

/** Combo used when recording a shortcut in the editor. */
export function captureCombo(e) {
  if (MODIFIER_KEYS.includes(e.key)) return null;
  if (/^Digit\d$/.test(e.code) && !['-', '+', '*', '/', '='].includes(e.key)) return mods(e, !/\d/.test(e.key)) + e.code.slice(5);
  return comboFromKey(e);
}

function comboFromKey(e) {
  let key;
  if (/^Numpad/.test(e.code) && /^[\d+\-*/.,]$/.test(e.key)) key = e.code;
  else if (e.key && e.key.length === 1) {
    key = KEY_NAMES[e.key] || e.key.toUpperCase();
    // A symbol already implies Shift on many layouts: ignore it.
    if (!/^[A-Z]$/.test(key) && key !== 'Space') return mods(e, true) + key;
  } else key = KEY_NAMES[e.key] || e.key;
  return mods(e) + key;
}

export function comboFromWheel(e, leftHeld) {
  const dir = (Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX) > 0 ? 'WheelDown' : 'WheelUp';
  return mods(e) + (leftHeld ? 'MouseLeft+' : '') + dir;
}

export function comboFromMouse(e) {
  const names = { 1: 'MouseMiddle', 3: 'MouseX1', 4: 'MouseX2' };
  return names[e.button] ? mods(e) + names[e.button] : null;
}

/** Human-readable combo (localized names of a few keys). */
export function prettyCombo(c, t) {
  return c.split('+').map((p) => {
    const tr = t('key.' + p);
    return tr !== 'key.' + p ? tr : p.replace(/^Arrow/, '').replace(/^Numpad/, 'Num ');
  }).join(' + ');
}
