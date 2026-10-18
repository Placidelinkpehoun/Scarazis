'use strict';
const path = require('path').posix;
const { ZipProvider } = require('./zip');
const { isImage } = require('./common');

function attrs(tag) {
  const o = {};
  const re = /([\w:.-]+)\s*=\s*("([^"]*)"|'([^']*)')/g;
  let m;
  while ((m = re.exec(tag))) o[m[1].toLowerCase()] = m[3] !== undefined ? m[3] : m[4];
  return o;
}
function tags(xml, name) {
  const re = new RegExp(`<(?:[\\w-]+:)?${name}\\b[^>]*>`, 'gi');
  return (xml.match(re) || []).map(attrs);
}
function resolveHref(base, href) {
  const clean = decodeURIComponent(href.split('#')[0].split('?')[0]);
  return path.normalize(path.join(path.dirname(base), clean)).replace(/^\.\//, '');
}
function textLength(html) {
  const body = (/<body[\s\S]*?>([\s\S]*)<\/body>/i.exec(html) || [, html])[1];
  return body.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, '').replace(/<[^>]+>/g, '').replace(/&[#\w]+;/g, ' ').replace(/\s+/g, '').length;
}

/**
 * EPUB. Comic/manga EPUBs (one image per spine document) are exposed as pages like a CBZ.
 * Text EPUBs are exposed as chapters rendered by the reader in a sandboxed frame.
 */
class EpubProvider extends ZipProvider {
  async open() {
    await super.open();
    const container = (await this.readName('META-INF/container.xml')).data.toString('utf8');
    const rootfile = tags(container, 'rootfile')[0]?.['full-path'];
    if (!rootfile) throw new Error('EPUB: no rootfile');
    this.opfPath = rootfile;
    const opf = (await this.readName(rootfile)).data.toString('utf8');
    const manifest = new Map();
    for (const it of tags(opf, 'item')) if (it.id && it.href) manifest.set(it.id, { ...it, full: resolveHref(rootfile, it.href) });
    const spineTag = tags(opf, 'spine')[0] || {};
    this.rtl = spineTag['page-progression-direction'] === 'rtl';
    this.title = (/<dc:title[^>]*>([\s\S]*?)<\/dc:title>/i.exec(opf) || [])[1]?.trim() || null;
    const spine = tags(opf, 'itemref').map((r) => manifest.get(r.idref)).filter(Boolean);

    // Cover
    const coverMeta = tags(opf, 'meta').find((m) => m.name === 'cover');
    let cover = [...manifest.values()].find((m) => /cover-image/.test(m.properties || ''));
    if (!cover && coverMeta) cover = manifest.get(coverMeta.content);
    this.coverPath = cover && isImage(cover.full) ? cover.full : null;

    // Analyse spine documents
    const docs = [];
    for (const item of spine) {
      if (isImage(item.full)) { docs.push({ href: item.full, images: [item.full], text: 0 }); continue; }
      let html = '';
      try { html = (await this.readName(item.full)).data.toString('utf8'); } catch { continue; }
      const images = [];
      for (const t of [...tags(html, 'img'), ...tags(html, 'image')]) {
        const src = t.src || t['xlink:href'] || t.href;
        if (src && !/^data:/.test(src)) images.push(resolveHref(item.full, src));
      }
      docs.push({ href: item.full, images: images.filter((p) => this.has(p) || this.names().some((n) => n.toLowerCase() === p.toLowerCase())), text: textLength(html) });
    }
    const imageDocs = docs.filter((d) => d.images.length >= 1 && d.images.length <= 2 && d.text < 300);
    this.imageMode = docs.length > 0 && imageDocs.length / docs.length >= 0.8;
    if (this.imageMode) {
      const seen = new Set();
      this.pages = [];
      for (const d of docs) for (const img of d.images) if (!seen.has(img)) { seen.add(img); this.pages.push({ name: img }); }
      if (!this.coverPath && this.pages[0]) this.coverPath = this.pages[0].name;
    } else {
      this.pages = docs.map((d) => ({ name: d.href, chapter: true }));
      if (!this.coverPath) this.coverPath = docs.flatMap((d) => d.images)[0] || null;
    }
    return this;
  }

  async read(i) {
    const p = this.pages[i];
    if (!p) throw new Error('PAGE_OUT_OF_RANGE');
    return this.readName(p.name);
  }

  async readCover() {
    if (!this.coverPath) throw new Error('NO_COVER');
    return this.readName(this.coverPath);
  }
}

module.exports = { EpubProvider };
