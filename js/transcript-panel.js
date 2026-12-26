import { LANG_DIRECTIONS } from './constants.js';
import { escapeHtml, highlightHtml } from './extractor.js';
import { state } from './state.js';

function formatClock(date = new Date()) {
  return date.toLocaleTimeString('zh-TW', {
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  });
}

function getWordAtPoint(clientX, clientY) {
  let range = null;
  if (document.caretRangeFromPoint) {
    range = document.caretRangeFromPoint(clientX, clientY);
  } else if (document.caretPositionFromPoint) {
    const pos = document.caretPositionFromPoint(clientX, clientY);
    if (pos) {
      range = document.createRange();
      range.setStart(pos.offsetNode, pos.offset);
      range.collapse(true);
    }
  }
  if (!range || range.startContainer.nodeType !== Node.TEXT_NODE) return '';
  const text = range.startContainer.textContent || '';
  const idx = range.startOffset;
  if (!text) return '';

  // Try Latin word around caret
  const isWordChar = (ch) => /[A-Za-z0-9À-ÿ'-]/.test(ch);
  if (isWordChar(text[idx] || '') || isWordChar(text[idx - 1] || '')) {
    let start = idx;
    let end = idx;
    while (start > 0 && isWordChar(text[start - 1])) start--;
    while (end < text.length && isWordChar(text[end])) end++;
    return text.slice(start, end).replace(/^['-]+|['-]+$/g, '');
  }

  // Fallback for CJK/Korean: take small surrounding chunk
  const cjk = text.slice(Math.max(0, idx - 1), Math.min(text.length, idx + 3)).trim();
  return cjk.length >= 2 ? cjk : '';
}

export class TranscriptPanel {
  constructor({ streamEl, emptyEl, interimBoxEl, interimTextEl, scrollBtnEl, fontLabelEl, onAddTerm, onLookupWord }) {
    this.streamEl = streamEl;
    this.emptyEl = emptyEl;
    this.interimBoxEl = interimBoxEl;
    this.interimTextEl = interimTextEl;
    this.scrollBtnEl = scrollBtnEl;
    this.fontLabelEl = fontLabelEl;
    this.onAddTerm = onAddTerm;
    this.onLookupWord = onLookupWord;

    this.entries = []; // { type: 'bookmark' | 'utterance', id, time, segment, text, translation, aiTerms, offScript, pending }
    this.stickToBottom = true;

    this.streamEl.addEventListener('scroll', () => {
      const dist = this.streamEl.scrollHeight - this.streamEl.scrollTop - this.streamEl.clientHeight;
      this.stickToBottom = dist < 56;
      if (this.scrollBtnEl) {
        this.scrollBtnEl.hidden = this.stickToBottom;
      }
    });

    this.streamEl.addEventListener('click', (e) => {
      const addBtn = e.target.closest('button[data-add-term-src]');
      if (addBtn) {
        e.stopPropagation();
        this.onAddTerm?.(addBtn.dataset.addTermSrc || '', addBtn.dataset.addTermTgt || '');
        return;
      }

      // Tap-to-lookup any word inside .utterance-source
      const srcEl = e.target.closest('.utterance-source');
      if (!srcEl || e.target.closest('mark')) return;
      const selection = window.getSelection()?.toString().trim();
      const clickedWord = selection && selection.length <= 40
        ? selection
        : getWordAtPoint(e.clientX, e.clientY);
      if (clickedWord && clickedWord.length >= 2) {
        const card = srcEl.closest('.utterance-card');
        const entryId = card?.dataset.entryId;
        const entry = this.entries.find((item) => item.id === entryId);
        this.onLookupWord?.(clickedWord, entry?.text || srcEl.textContent || '');
      }
    });

    this.scrollBtnEl?.addEventListener('click', () => {
      this.stickToBottom = true;
      this._scrollToBottom();
      this.scrollBtnEl.hidden = true;
    });

    this.applyFontSize(state.ui.fontSize);
  }

  applyFontSize(size) {
    const clamped = Math.min(30, Math.max(13, Number(size) || 18));
    this.streamEl.style.setProperty('--transcript-font-size', `${clamped}px`);
    if (this.fontLabelEl) {
      this.fontLabelEl.textContent = `${clamped}px`;
    }
    return clamped;
  }

  setInterim(text) {
    if (!this.interimBoxEl || !this.interimTextEl) return;
    if (!text) {
      this.interimBoxEl.hidden = true;
      this.interimTextEl.textContent = '';
      return;
    }
    this.interimTextEl.innerHTML = highlightHtml(text, state.glossary, { showInlineTranslation: false });
    this.interimBoxEl.hidden = false;
  }

  addBookmark(segmentNum, explicitEntry = null) {
    const entry = explicitEntry || {
      type: 'bookmark',
      id: `bm-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      segment: segmentNum,
      time: formatClock()
    };
    if (this.entries.some((e) => e.id === entry.id)) return entry;
    this.entries.push(entry);
    this._hideEmpty();
    this.streamEl.appendChild(this._createBookmarkEl(entry));
    if (this.stickToBottom) this._scrollToBottom();
    return entry;
  }

  addUtterance({ id, time, text, translation = '', aiTerms = [], offScript = false, pending = false }) {
    const entryId = id || `utt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    if (this.entries.some((e) => e.id === entryId)) return entryId;

    const entry = {
      type: 'utterance',
      id: entryId,
      time: time || formatClock(),
      text,
      translation,
      aiTerms: Array.isArray(aiTerms) ? aiTerms : [],
      offScript,
      pending
    };
    this.entries.push(entry);
    this._hideEmpty();
    const el = this._createUtteranceEl(entry);
    this.streamEl.appendChild(el);
    if (this.stickToBottom) this._scrollToBottom();
    return entry.id;
  }

  updateUtteranceResult(id, { translation = '', aiTerms = null, failed = false } = {}) {
    const entry = this.entries.find((e) => e.id === id);
    if (!entry) return;
    entry.translation = translation;
    if (Array.isArray(aiTerms)) {
      entry.aiTerms = aiTerms;
    }
    entry.pending = false;
    entry.failed = failed;

    const card = this.streamEl.querySelector(`[data-entry-id="${id}"]`);
    if (!card) return;
    this._syncTermsEl(card, entry);
    this._syncTranslationEl(card, entry);
    if (this.stickToBottom) this._scrollToBottom();
  }

  updateUtteranceTranslation(id, translation, failed = false) {
    this.updateUtteranceResult(id, { translation, failed });
  }

  hydrateFromSnapshot(entries = []) {
    this.entries = Array.isArray(entries)
      ? entries.map((e) => ({
          ...e,
          aiTerms: Array.isArray(e.aiTerms) ? e.aiTerms : []
        }))
      : [];
    this.setInterim('');
    this.rerenderAll();
  }

  rerenderAll() {
    this.streamEl.innerHTML = '';
    if (this.entries.length === 0) {
      if (this.emptyEl) {
        this.emptyEl.hidden = false;
        this.streamEl.appendChild(this.emptyEl);
      }
      return;
    }
    for (const entry of this.entries) {
      if (entry.type === 'bookmark') {
        this.streamEl.appendChild(this._createBookmarkEl(entry));
      } else {
        this.streamEl.appendChild(this._createUtteranceEl(entry));
      }
    }
    if (this.stickToBottom) this._scrollToBottom();
  }

  clear() {
    this.entries = [];
    this.setInterim('');
    this.rerenderAll();
  }

  _hideEmpty() {
    if (this.emptyEl && this.emptyEl.parentElement === this.streamEl) {
      this.emptyEl.remove();
    }
  }

  _createBookmarkEl(entry) {
    const div = document.createElement('div');
    div.className = 'segment-divider';
    div.dataset.entryId = entry.id;
    div.textContent = `分段書籤 · 第 ${entry.segment} 段 · ${entry.time}`;
    return div;
  }

  _createUtteranceEl(entry) {
    const card = document.createElement('article');
    card.className = 'utterance-card';
    if (entry.offScript) card.classList.add('offscript');
    card.dataset.entryId = entry.id;

    const meta = document.createElement('div');
    meta.className = 'utterance-meta';
    meta.innerHTML = `<span>${escapeHtml(entry.time)}</span><span class="utterance-meta-right">${entry.offScript ? '<span class="utterance-tag-warn">疑似脫稿</span>' : ''}</span>`;

    const src = document.createElement('p');
    src.className = 'utterance-source';
    src.title = '點一下任意單詞可即時查譯名';
    src.innerHTML = highlightHtml(entry.text, state.glossary, { showInlineTranslation: true });

    card.appendChild(meta);
    card.appendChild(src);
    this._syncTermsEl(card, entry);
    this._syncTranslationEl(card, entry);
    return card;
  }

  _syncTermsEl(card, entry) {
    let row = card.querySelector('.utterance-terms');
    const terms = Array.isArray(entry.aiTerms) ? entry.aiTerms : [];
    if (terms.length === 0) {
      row?.remove();
      return;
    }

    const glossaryKeys = new Set(
      (state.glossary || []).map((g) => (g.source || '').trim().toLowerCase())
    );
    const html = terms
      .filter((t) => t?.src && t?.tgt)
      .map((t) => {
        const exists = glossaryKeys.has(t.src.toLowerCase());
        const addBtn = exists
          ? ''
          : `<button type="button" class="chip-add-btn" data-add-term-src="${escapeHtml(t.src)}" data-add-term-tgt="${escapeHtml(t.tgt)}" title="加入術語表" aria-label="將 ${escapeHtml(t.src)} 加入術語表">＋</button>`;
        return `<span class="safety-ai-chip compact"><span class="ai-src">${escapeHtml(t.src)}</span><span class="term-arrow">→</span><span class="ai-tgt">${escapeHtml(t.tgt)}</span>${addBtn}</span>`;
      })
      .join('');

    if (!html) {
      row?.remove();
      return;
    }

    if (!row) {
      row = document.createElement('div');
      row.className = 'utterance-terms';
      const transEl = card.querySelector('.utterance-translation');
      if (transEl) card.insertBefore(row, transEl);
      else card.appendChild(row);
    }
    row.innerHTML = html;
  }

  _syncTranslationEl(card, entry) {
    let transEl = card.querySelector('.utterance-translation');
    if (!state.ui.showTranslation || state.ui.wordsOnlyMode) {
      transEl?.remove();
      return;
    }

    const content = entry.pending
      ? '單詞與參考譯文生成中…'
      : entry.translation || '';

    if (!content) {
      transEl?.remove();
      return;
    }

    if (!transEl) {
      transEl = document.createElement('p');
      transEl.className = 'utterance-translation';
      card.appendChild(transEl);
    }
    transEl.classList.toggle('pending', Boolean(entry.pending));
    transEl.textContent = content;
  }

  _scrollToBottom() {
    this.streamEl.scrollTop = this.streamEl.scrollHeight;
  }

  buildExportText() {
    const dir = LANG_DIRECTIONS[state.ui.langDir]?.label || state.ui.langDir;
    const header = [
      'CI 口譯工作台 · 雙語逐字稿匯出',
      `匯出時間：${new Date().toLocaleString('zh-TW', { hour12: false })}`,
      `語言方向：${dir}`,
      '------------------------------------------------------------',
      ''
    ];

    const body = this.entries.map((e) => {
      if (e.type === 'bookmark') {
        return `\n=== [分段書籤 · 第 ${e.segment} 段 · ${e.time}] ===\n`;
      }
      const lines = [`[${e.time}]${e.offScript ? ' [疑似脫稿]' : ''} ${e.text}`];
      if (Array.isArray(e.aiTerms) && e.aiTerms.length > 0) {
        lines.push(`關鍵單詞：${e.aiTerms.map((t) => `${t.src}→${t.tgt}`).join(' / ')}`);
      }
      if (e.translation) {
        lines.push(`參考譯文：${e.translation}`);
      }
      return lines.join('\n') + '\n';
    });

    return header.concat(body).join('\n').trim() + '\n';
  }

  exportTxt() {
    if (this.entries.length === 0) return false;
    const content = this.buildExportText();
    const blob = new Blob(['\uFEFF' + content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 16);
    a.href = url;
    a.download = `ci-transcript-${stamp}.txt`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return true;
  }
}
