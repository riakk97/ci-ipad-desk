import { escapeHtml, extractGlossaryHits, extractNumbers } from './extractor.js';
import { state } from './state.js';

export class SafetyNet {
  constructor({ segmentBadgeEl, numbersTrayEl, termsTrayEl, mobileBadgeEl }) {
    this.segmentBadgeEl = segmentBadgeEl;
    this.numbersTrayEl = numbersTrayEl;
    this.termsTrayEl = termsTrayEl;
    this.mobileBadgeEl = mobileBadgeEl;

    this.segmentNumber = 1;
    this.numbers = new Map(); // normalized -> display string
    this.terms = new Map();   // lowercase source -> { source, target }

    this.render();
  }

  ingest(text) {
    if (!text) return;
    let changed = false;

    for (const num of extractNumbers(text)) {
      const norm = num.toLowerCase().replace(/\s+/g, ' ');
      if (!this.numbers.has(norm)) {
        this.numbers.set(norm, num);
        changed = true;
      }
    }

    for (const hit of extractGlossaryHits(text, state.glossary)) {
      const key = hit.source.toLowerCase();
      if (!this.terms.has(key)) {
        this.terms.set(key, hit);
        changed = true;
      }
    }

    if (changed) {
      this.render();
    }
  }

  resetForBookmark() {
    this.segmentNumber += 1;
    this.numbers.clear();
    this.terms.clear();
    this.render();
    return this.segmentNumber;
  }

  resetAll() {
    this.segmentNumber = 1;
    this.numbers.clear();
    this.terms.clear();
    this.render();
  }

  render() {
    if (this.segmentBadgeEl) {
      this.segmentBadgeEl.textContent = `第 ${this.segmentNumber} 段`;
    }

    if (this.numbersTrayEl) {
      if (this.numbers.size === 0) {
        this.numbersTrayEl.innerHTML = '<span class="empty-hint">等待偵測數字與日期…</span>';
      } else {
        this.numbersTrayEl.innerHTML = [...this.numbers.values()]
          .map((n) => `<span class="safety-num-chip">${escapeHtml(n)}</span>`)
          .join('');
      }
    }

    if (this.termsTrayEl) {
      if (this.terms.size === 0) {
        this.termsTrayEl.innerHTML = '<span class="empty-hint">等待偵測術語表詞彙…</span>';
      } else {
        this.termsTrayEl.innerHTML = [...this.terms.values()]
          .map(
            (t) =>
              `<span class="safety-term-chip"><span>${escapeHtml(t.source)}</span><span class="term-arrow">→</span><span class="term-tgt">${escapeHtml(t.target)}</span></span>`
          )
          .join('');
      }
    }

    const totalCount = this.numbers.size + this.terms.size;
    if (this.mobileBadgeEl) {
      this.mobileBadgeEl.textContent = String(totalCount);
      this.mobileBadgeEl.hidden = totalCount === 0;
    }
  }
}
