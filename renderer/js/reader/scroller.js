// Smooth scrolling engine for the reader viewport (keyboard steps, wheel, held keys, free scroll).

export class Scroller {
  constructor(el) {
    this.el = el;
    this.smooth = true;
    this.tx = null; this.ty = null; // targets
    this.raf = 0;
    this.hold = null; // { vx, vy }
    this.last = 0;
  }

  maxX() { return Math.max(0, this.el.scrollWidth - this.el.clientWidth); }
  maxY() { return Math.max(0, this.el.scrollHeight - this.el.clientHeight); }
  clampX(x) { return Math.min(this.maxX(), Math.max(0, x)); }
  clampY(y) { return Math.min(this.maxY(), Math.max(0, y)); }

  /** Can the content move in this direction? dir: 'down'|'up'|'left'|'right' */
  canScroll(dir) {
    const x = this.tx ?? this.el.scrollLeft, y = this.ty ?? this.el.scrollTop;
    switch (dir) {
      case 'down': return y < this.maxY() - 1;
      case 'up': return y > 1;
      case 'right': return x < this.maxX() - 1;
      case 'left': return x > 1;
    }
    return false;
  }
  hasOverflow(axis) { return axis === 'x' ? this.maxX() > 1 : this.maxY() > 1; }

  by(dx, dy, smooth = this.smooth) {
    const x = this.clampX((this.tx ?? this.el.scrollLeft) + dx);
    const y = this.clampY((this.ty ?? this.el.scrollTop) + dy);
    this.to(x, y, smooth);
  }

  to(x, y, smooth = this.smooth) {
    x = this.clampX(x); y = this.clampY(y);
    if (!smooth) {
      this.stop();
      this.el.scrollLeft = x; this.el.scrollTop = y;
      return;
    }
    this.tx = x; this.ty = y;
    this.start();
  }

  stop() {
    this.tx = this.ty = null;
    if (!this.hold) { cancelAnimationFrame(this.raf); this.raf = 0; }
  }

  start() {
    if (this.raf) return;
    this.last = performance.now();
    this.cx = this.el.scrollLeft; this.cy = this.el.scrollTop;
    const tick = (now) => {
      const dt = Math.min(0.05, (now - this.last) / 1000);
      this.last = now;
      let active = false;
      if (this.hold) {
        this.tx = null; this.ty = null;
        this.el.scrollLeft = this.clampX(this.el.scrollLeft + this.hold.vx * dt);
        this.el.scrollTop = this.clampY(this.el.scrollTop + this.hold.vy * dt);
        active = true;
      } else if (this.tx !== null) {
        // Track float positions ourselves: scrollTop may be rounded by the browser.
        if (this.cx === undefined || Math.abs(this.el.scrollLeft - this.cx) > 2) this.cx = this.el.scrollLeft;
        if (this.cy === undefined || Math.abs(this.el.scrollTop - this.cy) > 2) this.cy = this.el.scrollTop;
        const k = 1 - Math.exp(-dt * 16);
        this.cx += (this.tx - this.cx) * k;
        this.cy += (this.ty - this.cy) * k;
        const done = Math.abs(this.tx - this.cx) < 0.6 && Math.abs(this.ty - this.cy) < 0.6;
        if (done) { this.cx = this.tx; this.cy = this.ty; }
        this.el.scrollLeft = this.cx;
        this.el.scrollTop = this.cy;
        if (done) { this.tx = this.ty = null; } else active = true;
      }
      this.raf = active ? requestAnimationFrame(tick) : 0;
    };
    this.raf = requestAnimationFrame(tick);
  }

  /** Continuous scrolling while a key is held. */
  startHold(vx, vy) { this.hold = { vx, vy }; this.tx = this.ty = null; this.start(); }
  stopHold() { this.hold = null; }
}
