import * as pdfjs from './vendor/pdfjs/pdf.min.js';
import { drawMark, drawLabels } from './marks.js';
const at = p => new URL('./vendor/pdfjs/' + p, import.meta.url).href;
pdfjs.GlobalWorkerOptions.workerSrc = at('pdf.worker.min.js');

export const openPdf = buf => pdfjs.getDocument({
  data: new Uint8Array(buf).slice(), isEvalSupported: false,
  standardFontDataUrl: at('standard_fonts/'), wasmUrl: at('wasm/'), iccUrl: at('iccs/'),
}).promise;

/** Рисует страницу целиком, длинная сторона = side пикселей. */
export async function renderPage(page, side) {
  const v1 = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: side / Math.max(v1.width, v1.height) });
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(viewport.width); canvas.height = Math.round(viewport.height);
  await page.render({ canvas, viewport, intent: 'print' }).promise; // print: рисует и в фоне, когда приложение свёрнуто
  return canvas;
}

export const MARK_R = 13;

export class Viewer {
  // cb: { marks(): [{p, net}], selected(): id, placing(): bool, onPlace(x,y), onPick(p), onMoved(p, from) }
  constructor(stage, cb) {
    this.stage = stage; this.cb = cb; this.view = { s: 1, x: 0, y: 0 };
    this.ptrs = new Map(); this.token = 0;
    this.sheet = document.createElement('div'); this.sheet.className = 'layer';
    this.detail = document.createElement('div'); this.detail.className = 'layer';
    this.marks = document.createElement('canvas'); this.marks.className = 'marks';
    stage.replaceChildren(this.sheet, this.detail, this.marks);
    stage.addEventListener('pointerdown', e => this.down(e));
    stage.addEventListener('pointermove', e => this.move(e));
    stage.addEventListener('pointerup', e => this.up(e, true));
    stage.addEventListener('pointercancel', e => this.up(e, false));
    stage.addEventListener('wheel', e => { e.preventDefault(); const [x, y] = this.pos(e); this.zoom(Math.exp(-Math.max(-120, Math.min(120, e.deltaY)) * .0022), x, y); }, { passive: false });
    this.ro = new ResizeObserver(() => { if (this.page) { this.resize(); this.changed(); const p = this.cb.selectedPoint(); if (p) this.reveal(p); } });
    this.ro.observe(stage);
  }
  destroy() { this.token++; this.ro.disconnect(); clearTimeout(this.timer); this.task?.cancel(); }
  resize() {
    this.vw = this.stage.clientWidth; this.vh = this.stage.clientHeight; this.dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    this.marks.width = this.vw * this.dpr; this.marks.height = this.vh * this.dpr;
  }
  async setPage(page) {
    const token = ++this.token;
    this.task?.cancel(); this.detail.replaceChildren(); this.sheet.replaceChildren();
    this.page = page;
    const v = page.getViewport({ scale: 1 }); this.W = v.width; this.H = v.height;
    this.fit();
    const canvas = await renderPage(page, 2200);
    if (token !== this.token) return;
    this.baseScale = canvas.width / this.W;
    this.sheet.replaceChildren(canvas); this.changed();
  }
  fit() {
    this.resize();
    const s = Math.min(this.vw / this.W, this.vh / this.H) * .97;
    this.minS = s * .6; this.maxS = Math.max(s * 40, 6);
    this.view = { s, x: (this.vw - this.W * s) / 2, y: (this.vh - this.H * s) / 2 };
    this.changed();
  }
  zoom(k, cx, cy) {
    const v = this.view, s = Math.max(this.minS, Math.min(this.maxS, v.s * k)); k = s / v.s;
    this.view = { s, x: cx - (cx - v.x) * k, y: cy - (cy - v.y) * k };
    this.changed();
  }
  changed() {
    // Чертёж нельзя утащить за край экрана целиком
    const v = this.view, m = 60;
    v.x = Math.min(this.vw - m, Math.max(m - this.W * v.s, v.x));
    v.y = Math.min(this.vh - m, Math.max(m - this.H * v.s, v.y));
    if (this.baseScale) this.sheet.style.transform = `translate(${v.x}px,${v.y}px) scale(${v.s / this.baseScale})`;
    if (this.snap) { const k = v.s / this.snap.s; this.detail.style.transform = `translate(${v.x - this.snap.x * k}px,${v.y - this.snap.y * k}px) scale(${k / this.snap.dpr})`; }
    this.redraw();
    clearTimeout(this.timer); this.timer = setTimeout(() => this.sharpen(), 180);
  }
  // Чёткая прорисовка только видимого куска — чтобы большой чертёж читался при увеличении
  async sharpen() {
    this.task?.cancel();
    if (!this.baseScale) return;
    if (this.view.s * this.dpr <= this.baseScale * 1.05) { this.detail.replaceChildren(); this.snap = null; return; }
    const token = this.token, snap = { ...this.view, dpr: this.dpr }, canvas = document.createElement('canvas');
    canvas.width = this.vw * this.dpr; canvas.height = this.vh * this.dpr;
    const viewport = this.page.getViewport({ scale: snap.s * snap.dpr, offsetX: snap.x * snap.dpr, offsetY: snap.y * snap.dpr });
    const task = this.task = this.page.render({ canvas, viewport });
    try { await task.promise; } catch { return; }
    if (token !== this.token || task !== this.task) return;
    const page = document.createElement('canvas'); page.width = canvas.width; page.height = canvas.height;
    const c = page.getContext('2d'); c.beginPath();
    c.rect(snap.x * snap.dpr, snap.y * snap.dpr, this.W * snap.s * snap.dpr, this.H * snap.s * snap.dpr); c.clip(); c.drawImage(canvas, 0, 0);
    this.snap = snap; this.detail.replaceChildren(page);
    const v = this.view, k = v.s / snap.s;
    this.detail.style.transform = `translate(${v.x - snap.x * k}px,${v.y - snap.y * k}px) scale(${k / snap.dpr})`;
  }
  redraw() { this.raf ||= requestAnimationFrame(() => { this.raf = 0; this.paint(); }); }
  screen(p) { return [this.view.x + p.x * this.W * this.view.s, this.view.y + p.y * this.H * this.view.s]; }
  paint() {
    const ctx = this.marks.getContext('2d');
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0); ctx.clearRect(0, 0, this.vw, this.vh);
    const sel = this.cb.selected(), list = this.cb.marks();
    const seen = list.map(({ p, net }) => { const [x, y] = this.screen(p); return { x, y, p, net, text: p.label, color: net.color, always: p.id === sel }; })
      .filter(i => i.x > -80 && i.y > -80 && i.x < this.vw + 80 && i.y < this.vh + 80).sort((a, b) => b.always - a.always);
    drawLabels(ctx, seen, MARK_R);
    for (const i of seen.reverse()) drawMark(ctx, i.x, i.y, MARK_R, i.net, i.p.status, { selected: i.always, problem: i.p.problem });
  }
  reveal(p) {   // не прятать выбранную точку под карточкой
    const [x, y] = this.screen(p), max = this.vh - 30;
    if (y > max) { this.view.y -= y - this.vh / 2; this.changed(); }
  }
  pos(e) { const r = this.stage.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; }
  hit(x, y, touch) {
    let best = null, bd = touch ? 24 : 16;
    for (const { p } of this.cb.marks()) { const [a, b] = this.screen(p), d = Math.hypot(a - x, b - y); if (d < bd) { bd = d; best = p; } }
    return best;
  }
  down(e) {
    if (!this.page || (e.pointerType === 'mouse' && e.button !== 0)) return;
    this.stage.setPointerCapture(e.pointerId);
    const [x, y] = this.pos(e); this.ptrs.set(e.pointerId, { x, y });
    if (this.ptrs.size === 1) this.g = { x, y, moved: false, p: this.hit(x, y, e.pointerType !== 'mouse') };
    else if (this.g) { this.dropDrag(false); this.g.moved = true; this.g.p = null; }
  }
  // Второй палец или прерванное касание — это не перенос: точка возвращается на место
  dropDrag(ok) {
    const g = this.g; if (!g?.dragging) return;
    g.dragging = false;
    if (ok) this.cb.onMoved(g.p, g.from); else { Object.assign(g.p, g.from); this.redraw(); }
  }
  move(e) {
    const q = this.ptrs.get(e.pointerId); if (!q || !this.g) return;
    const [x, y] = this.pos(e), g = this.g;
    if (this.ptrs.size === 1) {
      if (!g.moved && Math.hypot(x - g.x, y - g.y) < 8) return;
      if (!g.moved) { g.moved = true; g.dragging = !!g.p && this.cb.placing(); if (g.dragging) g.from = { x: g.p.x, y: g.p.y }; }
      if (g.dragging) {
        g.p.x = Math.min(1, Math.max(0, g.p.x + (x - q.x) / (this.W * this.view.s)));
        g.p.y = Math.min(1, Math.max(0, g.p.y + (y - q.y) / (this.H * this.view.s)));
        this.redraw();
      } else { this.view.x += x - q.x; this.view.y += y - q.y; this.changed(); }
    } else if (this.ptrs.size === 2) {
      const o = [...this.ptrs].find(([id]) => id !== e.pointerId)[1];
      const d0 = Math.hypot(q.x - o.x, q.y - o.y), d1 = Math.hypot(x - o.x, y - o.y);
      this.view.x += (x - q.x) / 2; this.view.y += (y - q.y) / 2;
      this.zoom(d0 > 1 ? d1 / d0 : 1, (x + o.x) / 2, (y + o.y) / 2);
    }
    q.x = x; q.y = y;
  }
  up(e, ok) {
    if (!this.ptrs.delete(e.pointerId) || this.ptrs.size) return;
    const g = this.g; this.dropDrag(ok); this.g = null;
    if (!ok || !g || g.moved) return;
    if (g.p) return this.cb.onPick(g.p);
    const x = (g.x - this.view.x) / (this.W * this.view.s), y = (g.y - this.view.y) / (this.H * this.view.s);
    if (this.cb.placing() && x >= 0 && x <= 1 && y >= 0 && y <= 1) this.cb.onPlace(x, y);
    else this.cb.onPick(null);
  }
}
