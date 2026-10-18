'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(os.tmpdir(), 'scarazis-cache');

function makeTempDir(tag = 'x') {
  const dir = path.join(ROOT, `${process.pid}-${tag}-${crypto.randomBytes(5).toString('hex')}`);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function removeDir(dir) {
  if (!dir || !dir.startsWith(ROOT)) return;
  fs.rm(dir, { recursive: true, force: true, maxRetries: 3 }, () => { });
}

/** Removes directories left by previous runs (crash, kill...). */
function cleanupStale() {
  try {
    for (const name of fs.readdirSync(ROOT)) {
      const pid = Number(name.split('-')[0]);
      let alive = false;
      if (pid && pid !== process.pid) { try { process.kill(pid, 0); alive = true; } catch { } }
      if (pid === process.pid) alive = true;
      if (!alive) fs.rm(path.join(ROOT, name), { recursive: true, force: true }, () => { });
    }
  } catch { }
}

module.exports = { ROOT, makeTempDir, removeDir, cleanupStale };
