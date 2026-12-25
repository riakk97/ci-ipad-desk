export class InkCanvas {
  constructor(canvasEl, { onChange } = {}) {
    this.canvas = canvasEl;
    this.ctx = canvasEl.getContext('2d');
    this.onChange = onChange;

    this.tool = 'browse'; // 'browse' | 'pen' | 'highlighter'
    this.page = 1;
    this.strokesByPage = new Map(); // Map<number, Stroke[]>
    this.activeStroke = null;
    this.drawingPointerId = null;

    this._bindEvents();
    this.setTool('browse');
  }

  _bindEvents() {
    this.canvas.addEventListener('pointerdown', (e) => this._onDown(e));
    this.canvas.addEventListener('pointermove', (e) => this._onMove(e));
    this.canvas.addEventListener('pointerup', (e) => this._onUp(e));
    this.canvas.addEventListener('pointercancel', (e) => this._onUp(e));
  }

  setTool(tool) {
    this.tool = tool;
    const isDrawing = tool === 'pen' || tool === 'highlighter';
    this.canvas.classList.toggle('drawing', isDrawing);
  }

  setPage(pageNum) {
    this.page = pageNum;
    this.activeStroke = null;
    this.drawingPointerId = null;
    this.redraw();
  }

  resetAllPages() {
    this.strokesByPage.clear();
    this.activeStroke = null;
    this.redraw();
  }

  resizeToMatch(cssWidth, cssHeight, dpr = window.devicePixelRatio || 1) {
    const w = Math.max(1, Math.round(cssWidth));
    const h = Math.max(1, Math.round(cssHeight));
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.cssWidth = w;
    this.cssHeight = h;
    this.redraw();
  }

  _getNormalizedPoint(e) {
    const rect = this.canvas.getBoundingClientRect();
    const w = rect.width || 1;
    const h = rect.height || 1;
    const x = Math.min(1, Math.max(0, (e.clientX - rect.left) / w));
    const y = Math.min(1, Math.max(0, (e.clientY - rect.top) / h));
    const pressure = e.pointerType === 'pen' && e.pressure > 0 ? e.pressure : 0.5;
    return { x, y, p: pressure };
  }

  _onDown(e) {
    if (this.tool === 'browse') return;
    if (this.drawingPointerId !== null) return;
    e.preventDefault();
    this.drawingPointerId = e.pointerId;
    try {
      this.canvas.setPointerCapture(e.pointerId);
    } catch {
      // ignore pointer capture error
    }
    const pt = this._getNormalizedPoint(e);
    const stroke = {
      tool: this.tool,
      points: [pt]
    };
    this.activeStroke = stroke;
    this.redraw();
  }

  _onMove(e) {
    if (!this.activeStroke || e.pointerId !== this.drawingPointerId) return;
    e.preventDefault();
    const pt = this._getNormalizedPoint(e);
    const pts = this.activeStroke.points;
    const last = pts[pts.length - 1];
    if (!last || Math.hypot(pt.x - last.x, pt.y - last.y) >= 0.0015) {
      pts.push(pt);
      this.redraw();
    }
  }

  _onUp(e) {
    if (!this.activeStroke || e.pointerId !== this.drawingPointerId) return;
    e.preventDefault();
    const list = this.strokesByPage.get(this.page) || [];
    list.push(this.activeStroke);
    this.strokesByPage.set(this.page, list);
    this.activeStroke = null;
    this.drawingPointerId = null;
    this.redraw();
    this.onChange?.(this.page, list.length);
  }

  undo() {
    const list = this.strokesByPage.get(this.page);
    if (!list || list.length === 0) return false;
    list.pop();
    this.redraw();
    this.onChange?.(this.page, list.length);
    return true;
  }

  clearPage() {
    const existed = (this.strokesByPage.get(this.page) || []).length > 0;
    this.strokesByPage.delete(this.page);
    this.activeStroke = null;
    this.redraw();
    this.onChange?.(this.page, 0);
    return existed;
  }

  getStrokeCount(pageNum = this.page) {
    return (this.strokesByPage.get(pageNum) || []).length;
  }

  _drawStroke(stroke) {
    if (!stroke || !stroke.points.length) return;
    const w = this.cssWidth || this.canvas.getBoundingClientRect().width || 1;
    const h = this.cssHeight || this.canvas.getBoundingClientRect().height || 1;
    const ctx = this.ctx;

    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    if (stroke.tool === 'highlighter') {
      ctx.globalCompositeOperation = 'multiply';
      ctx.strokeStyle = 'rgba(255, 235, 59, 0.45)';
      ctx.fillStyle = 'rgba(255, 235, 59, 0.45)';
      const width = Math.max(12, Math.min(26, w * 0.022));
      ctx.lineWidth = width;
    } else {
      ctx.globalCompositeOperation = 'source-over';
      ctx.strokeStyle = '#D93025';
      ctx.fillStyle = '#D93025';
      const avgP = stroke.points.reduce((acc, pt) => acc + (pt.p || 0.5), 0) / stroke.points.length;
      ctx.lineWidth = Math.max(2, Math.min(5.5, (2.2 + avgP * 2.2) * (w / 720)));
    }

    const pts = stroke.points;
    if (pts.length === 1) {
      const p0 = pts[0];
      ctx.beginPath();
      ctx.arc(p0.x * w, p0.y * h, ctx.lineWidth / 2, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.beginPath();
      ctx.moveTo(pts[0].x * w, pts[0].y * h);
      for (let i = 1; i < pts.length - 1; i++) {
        const midX = ((pts[i].x + pts[i + 1].x) / 2) * w;
        const midY = ((pts[i].y + pts[i + 1].y) / 2) * h;
        ctx.quadraticCurveTo(pts[i].x * w, pts[i].y * h, midX, midY);
      }
      const last = pts[pts.length - 1];
      ctx.lineTo(last.x * w, last.y * h);
      ctx.stroke();
    }
    ctx.restore();
  }

  redraw() {
    const w = this.cssWidth || this.canvas.getBoundingClientRect().width || 1;
    const h = this.cssHeight || this.canvas.getBoundingClientRect().height || 1;
    this.ctx.clearRect(0, 0, w, h);

    const pageStrokes = this.strokesByPage.get(this.page) || [];
    for (const s of pageStrokes) {
      this._drawStroke(s);
    }
    if (this.activeStroke) {
      this._drawStroke(this.activeStroke);
    }
  }
}
