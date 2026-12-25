import { SAMPLE_PDF_NAME, SAMPLE_PDF_URL } from './constants.js';

export class PdfStage {
  constructor({ stageEl, pdfCanvasEl, indicatorEl, prevBtn, nextBtn, docNameEl, loadingEl, errorEl, inkCanvas, onPageChange, onLoaded }) {
    this.stageEl = stageEl;
    this.pdfCanvas = pdfCanvasEl;
    this.ctx = pdfCanvasEl.getContext('2d');
    this.indicatorEl = indicatorEl;
    this.prevBtn = prevBtn;
    this.nextBtn = nextBtn;
    this.docNameEl = docNameEl;
    this.loadingEl = loadingEl;
    this.errorEl = errorEl;
    this.inkCanvas = inkCanvas;
    this.onPageChange = onPageChange;
    this.onLoaded = onLoaded;

    this.pdfDoc = null;
    this.currentPage = 1;
    this.numPages = 0;
    this.renderTask = null;
    this.renderSeq = 0;
    this.resizeTimer = null;
    this.lastWidth = 0;
    this.lastHeight = 0;

    if (window.pdfjsLib && window.pdfjsLib.GlobalWorkerOptions) {
      window.pdfjsLib.GlobalWorkerOptions.workerSrc = './vendor/pdfjs/pdf.worker.min.js';
    }

    this._observeResize();
  }

  _observeResize() {
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (!rect || rect.width < 40 || rect.height < 40) return;
      if (Math.abs(rect.width - this.lastWidth) < 4 && Math.abs(rect.height - this.lastHeight) < 4) {
        return;
      }
      this.lastWidth = rect.width;
      this.lastHeight = rect.height;
      clearTimeout(this.resizeTimer);
      this.resizeTimer = setTimeout(() => {
        if (this.pdfDoc) this.renderPage(this.currentPage);
      }, 90);
    });
    ro.observe(this.stageEl);
  }

  _setLoading(isLoading) {
    if (this.loadingEl) this.loadingEl.hidden = !isLoading;
  }

  _setError(msg) {
    if (!this.errorEl) return;
    this.errorEl.textContent = msg || '';
    this.errorEl.hidden = !msg;
  }

  async loadSample() {
    return this.loadFromUrl(SAMPLE_PDF_URL, SAMPLE_PDF_NAME);
  }

  async loadFromUrl(url, displayName = 'presentation.pdf') {
    this._setError('');
    this._setLoading(true);
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const buffer = await res.arrayBuffer();
      await this._openBuffer(buffer, displayName);
    } catch (err) {
      this._setError(`簡報載入失敗：${err.message || err}`);
    } finally {
      this._setLoading(false);
    }
  }

  async loadFromFile(file) {
    if (!file) return;
    this._setError('');
    this._setLoading(true);
    try {
      const buffer = await file.arrayBuffer();
      await this._openBuffer(buffer, file.name);
    } catch (err) {
      this._setError(`無法讀取 PDF 檔案：${err.message || err}`);
    } finally {
      this._setLoading(false);
    }
  }

  async _openBuffer(arrayBuffer, displayName) {
    if (!window.pdfjsLib) {
      throw new Error('PDF.js 尚未載入');
    }
    this.renderSeq += 1;
    if (this.renderTask) {
      const prev = this.renderTask;
      this.renderTask = null;
      try { prev.cancel(); } catch { /* ignore */ }
      await prev.promise.catch(() => {});
    }
    if (this.pdfDoc) {
      try { await this.pdfDoc.destroy(); } catch { /* ignore */ }
    }

    const loadingTask = window.pdfjsLib.getDocument({ data: new Uint8Array(arrayBuffer) });
    this.pdfDoc = await loadingTask.promise;
    this.numPages = this.pdfDoc.numPages;
    this.currentPage = 1;
    if (this.docNameEl) this.docNameEl.textContent = displayName;
    this.inkCanvas?.resetAllPages();
    this.inkCanvas?.setPage(1);
    this._updateControls();
    this.onLoaded?.(this.numPages, displayName);
    await this.renderPage(1);
  }

  _updateControls() {
    if (this.indicatorEl) {
      this.indicatorEl.textContent = this.numPages > 0 ? `${this.currentPage} / ${this.numPages}` : '0 / 0';
    }
    if (this.prevBtn) this.prevBtn.disabled = this.currentPage <= 1;
    if (this.nextBtn) this.nextBtn.disabled = this.currentPage >= this.numPages || this.numPages === 0;
  }

  async goToPage(pageNum) {
    if (!this.pdfDoc || this.numPages === 0) return;
    const clamped = Math.min(this.numPages, Math.max(1, Number(pageNum) || 1));
    if (clamped === this.currentPage) {
      this.inkCanvas?.setPage(clamped);
      return;
    }
    this.currentPage = clamped;
    this.inkCanvas?.setPage(clamped);
    this._updateControls();
    this.onPageChange?.(this.currentPage, this.numPages);
    await this.renderPage(clamped);
  }

  prevPage() {
    return this.goToPage(this.currentPage - 1);
  }

  nextPage() {
    return this.goToPage(this.currentPage + 1);
  }

  async renderPage(pageNum) {
    if (!this.pdfDoc) return;
    const seq = ++this.renderSeq;
    this._setError('');

    if (this.renderTask) {
      const prev = this.renderTask;
      this.renderTask = null;
      try { prev.cancel(); } catch { /* ignore */ }
      await prev.promise.catch(() => {});
    }
    if (seq !== this.renderSeq || !this.pdfDoc) return;

    const page = await this.pdfDoc.getPage(pageNum);
    if (seq !== this.renderSeq || !this.pdfDoc) return;

    const baseViewport = page.getViewport({ scale: 1 });
    const stageRect = this.stageEl.getBoundingClientRect();
    const availW = Math.max(220, (stageRect.width || 640) - 24);
    const availH = Math.max(140, (stageRect.height || 360) - 24);

    const scale = Math.min(availW / baseViewport.width, availH / baseViewport.height, 2.2);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    const cssViewport = page.getViewport({ scale: Math.max(0.25, scale) });
    const renderViewport = page.getViewport({ scale: Math.max(0.25, scale) * dpr });

    const cssW = Math.max(1, Math.floor(cssViewport.width));
    const cssH = Math.max(1, Math.floor(cssViewport.height));

    this.pdfCanvas.style.width = `${cssW}px`;
    this.pdfCanvas.style.height = `${cssH}px`;
    this.pdfCanvas.width = Math.max(1, Math.floor(renderViewport.width));
    this.pdfCanvas.height = Math.max(1, Math.floor(renderViewport.height));

    this.inkCanvas?.resizeToMatch(cssW, cssH, dpr);

    const task = page.render({
      canvasContext: this.ctx,
      viewport: renderViewport
    });
    this.renderTask = task;

    try {
      await task.promise;
    } catch (err) {
      if (seq === this.renderSeq && err?.name !== 'RenderingCancelledException') {
        this._setError(`渲染第 ${pageNum} 頁時發生錯誤`);
      }
    } finally {
      if (this.renderTask === task) this.renderTask = null;
    }
  }
}
