// Reflowable (text) EPUB: one chapter per "page", rendered in a sandboxed same-origin frame.

const STYLE = `
  :root { color-scheme: dark; }
  html { background: #1a1a1d !important; }
  body { color: #e6e3dc !important; background: transparent !important; font-family: Georgia, 'Iowan Old Style', 'Palatino Linotype', serif;
    line-height: 1.65; margin: 0 !important; padding: 40px 48px 72px !important; max-width: none !important; }
  body * { color: inherit !important; background-color: transparent !important; }
  a { color: #e3b05c !important; }
  img, svg, image, video { max-width: 100% !important; height: auto !important; }
  p { margin: 0 0 .9em; }
  h1, h2, h3 { line-height: 1.25; }
  ::selection { background: #e3b05c55; }
`;

export class EpubTextView {
  constructor(book, reader) {
    this.book = book;
    this.reader = reader;
    this.count = book.count;
    this.chapters = book.pages;
    this.current = -1;
    this.frame = null;
  }

  url(i) { return `app://local/api/epub/${this.book.id}/${this.chapters[i].split('/').map(encodeURIComponent).join('/')}`; }

  ensureFrame() {
    if (this.frame && this.frame.isConnected) return this.frame;
    const f = document.createElement('iframe');
    f.className = 'r-text';
    f.setAttribute('sandbox', 'allow-same-origin');
    f.setAttribute('scrolling', 'no');
    this.reader.pagesEl.replaceChildren(f);
    this.frame = f;
    return f;
  }

  render(i, zoom) {
    const f = this.ensureFrame();
    const width = Math.min(this.reader.viewport.clientWidth - 32, 920);
    f.style.width = Math.max(280, width) + 'px';
    if (this.current === i && f.contentDocument?.body) {
      this.applyZoom(zoom);
      return Promise.resolve();
    }
    this.current = i;
    return new Promise((resolve) => {
      f.onload = () => {
        try { this.setup(f.contentDocument, zoom); } catch (e) { console.error(e); }
        resolve();
      };
      f.src = this.url(i);
    });
  }

  setup(doc, zoom) {
    const st = doc.createElementNS('http://www.w3.org/1999/xhtml', 'style');
    st.textContent = STYLE;
    (doc.head || doc.documentElement).append(st);
    this.applyZoom(zoom);
    const fit = () => { if (this.frame?.contentDocument === doc) this.frame.style.height = Math.ceil(doc.documentElement.scrollHeight) + 'px'; };
    fit();
    new ResizeObserver(fit).observe(doc.documentElement);
    for (const img of doc.images) img.addEventListener('load', fit);
    const r = this.reader;
    // Events inside the frame do not reach the reader: forward them.
    doc.addEventListener('keydown', (e) => r.app.onKeyDown(e));
    doc.addEventListener('keyup', (e) => r.onKeyUp(e));
    doc.addEventListener('wheel', (e) => {
      e.preventDefault();
      const fr = this.frame.getBoundingClientRect();
      r.viewport.dispatchEvent(new WheelEvent('wheel', {
        deltaX: e.deltaX, deltaY: e.deltaY, deltaMode: e.deltaMode, ctrlKey: e.ctrlKey, shiftKey: e.shiftKey, altKey: e.altKey,
        clientX: e.clientX + fr.left, clientY: e.clientY + fr.top, bubbles: true, cancelable: true,
      }));
    }, { passive: false });
    doc.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      const fr = this.frame.getBoundingClientRect();
      r.contextMenu({ clientX: e.clientX + fr.left, clientY: e.clientY + fr.top });
    });
    doc.addEventListener('click', (e) => {
      const a = e.target.closest && e.target.closest('a[href]');
      if (!a) return;
      e.preventDefault();
      const href = a.getAttribute('href');
      if (/^https?:/i.test(href)) { window.open(href); return; }
      const target = new URL(href, doc.URL);
      const prefix = `/api/epub/${this.book.id}/`;
      const path = decodeURIComponent(target.pathname.slice(prefix.length));
      const idx = this.chapters.findIndex((c) => c === path);
      if (idx >= 0) r.show(idx).then(() => {
        const anchor = target.hash && this.frame.contentDocument.getElementById(decodeURIComponent(target.hash.slice(1)));
        if (anchor) r.scroller.to(r.viewport.scrollLeft, this.frame.offsetTop + anchor.getBoundingClientRect().top, false);
      });
    });
  }

  applyZoom(z) {
    const doc = this.frame?.contentDocument;
    if (!doc?.documentElement) return;
    doc.documentElement.style.fontSize = Math.round(112 * z) + '%';
  }

  close() { this.frame?.remove(); this.frame = null; }
}
