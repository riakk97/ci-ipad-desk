import { escapeHtml, extractGlossaryHits, extractNumbers } from './extractor.js';
import { state } from './state.js';

export class SafetyNet {
  constructor({ segmentBadgeEl, numbersTrayEl, termsTrayEl, aiTermsTrayEl, mobileBadgeEl, onAddTerm }) {
    this.segmentBadgeEl = segmentBadgeEl;
    this.numbersTrayEl = numbersTrayEl;
    this.termsTrayEl = termsTrayEl;
    this.aiTermsTrayEl = aiTermsTrayEl;
    this.mobileBadgeEl = mobileBadgeEl;
    this.onAddTerm = onAddTerm;

    this.segmentNumber = 1;
    this.numbers = new Map(); // normalized -> display string
    this.terms = new Map();   // lowercase source -> { source, target }
    this.aiTerms = new Map(); // lowercase src -> { src, tgt }

    this.aiTermsTrayEl?.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-add-term-src]');
      if (!btn) return;
      const src = btn.dataset.addTermSrc || '';
      const tgt = btn.dataset.addTermTgt || '';
      if (src && tgt) {
        this.onAddTerm?.(src, tgt);
      }
    });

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
        this.aiTerms.delete(key);
        changed = true;
      }
    }

    if (changed) {
      this.render();
    }
  }

  ingestAiTerms(termsList) {
    if (!Array.isArray(termsList) || termsList.length === 0) return;
    const glossaryKeys = new Set(
      (state.glossary || []).map((g) => (g.source || '').trim().toLowerCase())
    );
    let changed = false;
    for (const item of termsList) {
      const src = (item?.src || item?.source || '').trim();
      const tgt = (item?.tgt || item?.target || '').trim();
      if (!src || !tgt) continue;
      const key = src.toLowerCase();
      if (glossaryKeys.has(key) || this.terms.has(key)) continue;
      if (!this.aiTerms.has(key) || this.aiTerms.get(key).tgt !== tgt) {
        this.aiTerms.set(key, { src, tgt });
        changed = true;
      }
    }
    if (changed) {
      this.render();
    }
  }

  hydrateFromSnapshot({ segmentNumber = 1, numbers = [], terms = [], aiTerms = [] } = {}) {
    this.segmentNumber = Math.max(1, Number(segmentNumber) || 1);
    this.numbers.clear();
    this.terms.clear();
    this.aiTerms.clear();
    for (const n of numbers) {
      this.numbers.set(String(n).toLowerCase().replace(/\s+/g, ' '), String(n));
    }
    for (const t of terms) {
      const src = (t?.source || '').trim();
      const tgt = (t?.target || '').trim();
      if (src && tgt) this.terms.set(src.toLowerCase(), { source: src, target: tgt });
    }
    this.ingestAiTerms(aiTerms);
    this.render();
  }

  resetForBookmark(explicitSegment) {
    this.segmentNumber = explicitSegment ? Number(explicitSegment) : this.segmentNumber + 1;
    this.numbers.clear();
    this.terms.clear();
    this.aiTerms.clear();
    this.render();
    return this.segmentNumber;
  }

  resetAll() {
    this.segmentNumber = 1;
    this.numbers.clear();
    this.terms.clear();
    this.aiTerms.clear();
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

    if (this.aiTermsTrayEl) {
      if (this.aiTerms.size === 0) {
        this.aiTermsTrayEl.innerHTML = '<span class="empty-hint">每句落地後自動抓出關鍵單詞／縮寫（或點擊逐字稿單詞即查）…</span>';
      } else {
        const glossaryKeys = new Set(
          (state.glossary || []).map((g) => (g.source || '').trim().toLowerCase())
        );
        this.aiTermsTrayEl.innerHTML = [...this.aiTerms.values()]
          .map((t) => {
            const exists = glossaryKeys.has(t.src.toLowerCase());
            const addBtn = exists
              ? ''
              : `<button type="button" class="chip-add-btn" data-add-term-src="${escapeHtml(t.src)}" data-add-term-tgt="${escapeHtml(t.tgt)}" title="加入術語表" aria-label="將 ${escapeHtml(t.src)} 加入術語表">＋</button>`;
            return `<span class="safety-ai-chip"><span class="ai-src">${escapeHtml(t.src)}</span><span class="term-arrow">→</span><span class="ai-tgt">${escapeHtml(t.tgt)}</span>${addBtn}</span>`;
          })
          .join('');
      }
    }

    const totalCount = this.numbers.size + this.terms.size + this.aiTerms.size;
    if (this.mobileBadgeEl) {
      this.mobileBadgeEl.textContent = String(totalCount);
      this.mobileBadgeEl.hidden = totalCount === 0;
    }
  }
}
