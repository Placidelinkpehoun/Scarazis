'use strict';
// Runs node-unrar-js (WASM, synchronous) off the main thread.
const { parentPort, workerData } = require('worker_threads');
const { createExtractorFromFile } = require('node-unrar-js');

function reason(err) { return (err && err.reason) || (err && err.message) || String(err); }

(async () => {
  const { file, target, password, mode, names } = workerData;
  try {
    // names: archive name -> output file name (relative to target)
    const map = new Map(Object.entries(names || {}));
    const extractor = await createExtractorFromFile({
      filepath: file,
      targetPath: target || '',
      password: password || '',
      filenameTransform: (n) => map.get(n.replace(/\\/g, '/')) || map.get(n) || n,
    });
    if (mode === 'list') {
      const list = extractor.getFileList();
      const headers = [...list.fileHeaders].map((h) => ({ name: h.name.replace(/\\/g, '/'), dir: h.flags.directory, encrypted: h.flags.encrypted }));
      parentPort.postMessage({ type: 'list', headers, solid: !!list.arcHeader.flags.solid });
      return;
    }
    const wanted = new Set(map.keys());
    const res = extractor.extract({ files: (h) => wanted.has(h.name.replace(/\\/g, '/')) });
    for (const f of res.files) {
      parentPort.postMessage({ type: 'file', name: f.fileHeader.name.replace(/\\/g, '/') });
    }
    parentPort.postMessage({ type: 'done' });
  } catch (err) {
    parentPort.postMessage({ type: 'error', reason: reason(err) });
  }
})();
