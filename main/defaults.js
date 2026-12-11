'use strict';

/** Default settings. Every option is editable in Paramètres. */
module.exports = {
  general: {
    language: 'fr',
    rootFolder: '',
    resumeLastOnStartup: false,   // open the last book instead of the library when launched without a file
    clearHistoryOnExit: false,
    escapeAction: 'library',      // 'library' | 'quit'
    smallCursor: false,
    hideCursorDelay: 2,           // seconds, 0 = never hide
    perBookSettings: true,        // remember reading mode (manga, double page...) per book
  },
  view: {
    layout: 'single',             // 'single' | 'double'
    detectSpreads: true,          // a landscape image is a spread and is shown alone
    coverAlone: true,             // first page alone in double page mode
    alignHeights: true,           // same height for both pages in double page mode
    spineShadow: true,            // binding shadow between the two pages
    manga: false,                 // right-to-left reading
    fit: 'screen',                // 'screen' | 'width' | 'height' | 'none'
    noEnlarge: false,             // never upscale small images when fitting
    keepZoom: true,               // keep zoom level when changing page
    background: '#141414',
    pageGap: 0,
    showInfo: true,               // on-screen page info
    showThumbs: false,
    thumbSize: 110,
    toolbarAutoHide: true,        // reader toolbar slides in only when the cursor touches the top edge
  },
  scroll: {
    smooth: false,
    keyStep: 140,                 // px per arrow key press
    wheelStep: 160,               // px per wheel notch
    attempts: 1,                  // extra scroll attempts at page end before page change (0 = immediate)
    holdSpeed: 1100,              // px/s while an arrow key is held
    autoNextFile: true,           // go to next file after the last page
    clickZones: false,            // click left/right third of the screen to turn pages
    resetScrollOnPage: true,
    hideScrollbars: true,
  },
  files: {
    recursion: 2,                 // sub-folder depth when opening an image folder
    includeArchivesInNext: true,  // "next file" also walks into archives/documents
    includeFoldersInNext: true,
  },
  image: {
    resample: 'lanczos',          // 'lanczos' | 'browser'
    lanczosQuality: 'lanczos3',   // 'lanczos3' | 'lanczos2' | 'mks2013' | 'hamming'
    sharpen: 0,                   // unsharp mask amount 0-100
    autoColor: false,             // auto white balance / levels
    autoColorSensitivity: 0.6,    // % of pixels clipped per channel
    gamma: 1.0, gammaR: 1.0, gammaG: 1.0, gammaB: 1.0,
    vibrance: 0,                  // -100..100
    brightness: 0, contrast: 0,   // -100..100
  },
  perf: {
    cacheSize: 12,                // decoded pages kept in memory
    preload: 3,                   // pages preloaded ahead
    preloadNextFile: true,
    preloadAll: true,             // load every page of the document when it opens
  },
  slideshow: {
    interval: 6,                  // seconds per page
    scrollFirst: true,            // scroll the page down before going to the next one
  },
  library: {
    sort: 'name',                 // 'name' | 'recent' | 'progress' | 'added'
    cardSize: 170,
    showContinue: true,
    lastFolder: '',
  },
  keys: {},                       // user overrides: action -> [combos]
  settingsVersion: 2,
  window: { bounds: null, maximized: false, fullscreen: false },
};
