'use strict';
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { isImage, isJunkEntry, sortEntryPaths, mimeOf, NeedPasswordError, deferred } = require('./common');
const { makeTempDir, removeDir } = require('./tempdir');

const BIN = require('7zip-bin').path7za.replace(/app\.asar([\\/])/, 'app.asar.unpacked$1');
const NO_PW = 'SCARAZIS_NO_PASSWORD';

function run(args, { onLine, collect = false } = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(BIN, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const out = [], err = [];
    let buf = '';
    p.stdout.on('data', (c) => {
      if (collect) { out.push(c); return; }
      buf += c.toString('utf8');
      let i;
      while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i).replace(/\r$/, ''); buf = buf.slice(i + 1); onLine && onLine(l); }
    });
    p.stderr.on('data', (c) => err.push(c));
    p.on('error', reject);
    p.on('close', (code) => {
      if (buf && onLine) onLine(buf);
      const msg = Buffer.concat(err).toString('utf8');
      if (code !== 0) {
        if (/wrong password|password/i.test(msg)) return reject(new NeedPasswordError(false));
        return reject(new Error('7z: ' + (msg.trim() || 'exit ' + code)));
      }
      resolve(collect ? Buffer.concat(out) : null);
    });
    run.last = p;
  });
}

/** 7z / CB7 / TAR / CBT (and encrypted ZIP fallback) through the bundled 7za.exe. */
class SevenZipProvider {
  constructor(file, password) { this.file = file; this.password = password || ''; this.pages = []; this.dir = null; this.proc = null; }

  pwArg() { return '-p' + (this.password || NO_PW); }

  async open() {
    const lines = [];
    try {
      await run(['l', '-slt', '-ba', '-sccUTF-8', this.pwArg(), this.file], { onLine: (l) => lines.push(l) });
    } catch (e) {
      if (e.code === 'NEED_PASSWORD' && this.password) throw new NeedPasswordError(true);
      throw e;
    }
    const entries = [];
    let cur = null;
    for (const l of lines) {
      const m = /^([^=]+?) = (.*)$/.exec(l);
      if (!m) continue;
      if (m[1] === 'Path') { cur = { name: m[2].replace(/\\/g, '/') }; entries.push(cur); }
      else if (cur) cur[m[1]] = m[2];
    }
    const imgs = entries.filter((e) => !(e.Folder === '+' || /D/.test(e.Attributes || '')) && isImage(e.name) && !isJunkEntry(e.name));
    if (imgs.some((e) => e.Encrypted === '+') && !this.password) throw new NeedPasswordError(false);
    this.pages = sortEntryPaths(imgs, (e) => e.name).map((e) => ({ name: e.name, ready: deferred() }));
    this.byName = new Map(this.pages.map((p) => [p.name, p]));
    return this;
  }

  startExtraction() {
    if (this.dir || !this.pages.length) return;
    this.dir = makeTempDir('7z');
    const seen = [];
    const job = run(['x', '-y', '-bb1', '-bsp0', '-sccUTF-8', this.pwArg(), '-o' + this.dir, this.file], {
      onLine: (l) => {
        if (!l.startsWith('- ')) return;
        // A new file started: every file announced before it is complete.
        for (const n of seen) this.byName.get(n)?.ready.resolve();
        seen.length = 0;
        seen.push(l.slice(2).replace(/\\/g, '/'));
      },
    });
    this.proc = run.last;
    job.then(() => {
      for (const p of this.pages) p.ready.resolve();
    }, (err) => { for (const p of this.pages) p.ready.reject(err); });
  }

  async read(i) {
    const p = this.pages[i];
    if (!p) throw new Error('PAGE_OUT_OF_RANGE');
    this.startExtraction();
    await p.ready.promise;
    return { data: await fs.promises.readFile(path.join(this.dir, p.name)), mime: mimeOf(p.name) };
  }

  async readCover() {
    const p = this.pages[0];
    if (!p) throw new Error('NO_PAGES');
    const data = await run(['e', '-so', '-sccUTF-8', this.pwArg(), this.file, p.name], { collect: true });
    return { data, mime: mimeOf(p.name) };
  }

  close() {
    if (this.proc) { try { this.proc.kill(); } catch { } this.proc = null; }
    if (this.dir) { const d = this.dir; this.dir = null; setTimeout(() => removeDir(d), 800); }
  }
}

module.exports = { SevenZipProvider };
