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

export class TranscriptPanel {
  constructor({ streamEl, emptyEl, interimBoxEl, interimTextEl, scrollBtnEl, fontLabelEl }) {
    this.streamEl = streamEl;
    this.emptyEl = emptyEl;
    this.interimBoxEl = interimBoxEl;
    this.interimTextEl = interimTextEl;
    this.scrollBtnEl = scrollBtnEl;
    this.fontLabelEl = fontLabelEl;

    this.entries = []; // { type: 'bookmark' | 'utterance', id, time, segment, text, translation, offScript, pending }
    this.stickToBottom = true;

    this.streamEl.addEventListener('scroll', () => {
      const dist = this.streamEl.scrollHeight - this.streamEl.scrollTop - this.streamEl.clientHeight;
      this.stickToBottom = dist < 56;
      if (this.scrollBtnEl) {
        this.scrollBtnEl.hidden = this.stickToBottom;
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

  addBookmark(segmentNum) {
    const time = formatClock();
    const entry = {
      type: 'bookmark',
      id: `bm-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      segment: segmentNum,
      time
    };
    this.entries.push(entry);
    this._hideEmpty();
    this.streamEl.appendChild(this._createBookmarkEl(entry));
    if (this.stickToBottom) this._scrollToBottom();
    return entry;
  }

  addUtterance({ text, translation = '', offScript = false, pending = false }) {
    const time = formatClock();
    const entry = {
      type: 'utterance',
      id: `utt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      time,
      text,
      translation,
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

  updateUtteranceTranslation(id, translation, failed = false) {
    const entry = this.entries.find((e) => e.id === id);
    if (!entry) return;
    entry.translation = translation;
    entry.pending = false;
    entry.failed = failed;

    const card = this.streamEl.querySelector(`[data-entry-id="${id}"]`);
    if (!card) return;
    this._syncTranslationEl(card, entry);
    if (this.stickToBottom) this._scrollToBottom();
  }

  updateUtteranceOffScript(id, isOff) {
    const entry = this.entries.find((e) => e.id === id);
    if (!entry) return;
    entry.offScript = isOff;
    const card = this.streamEl.querySelector(`[data-entry-id="${id}"]`);
    if (!card) return;
    card.classList.toggle('offscript', isOff);
    const metaRight = card.querySelector('.utterance-meta-right');
    if (metaRight) {
      metaRight.innerHTML = isOff ? '<span class="utterance-tag-warn">疑似脫稿</span>' : '';
    }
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
    src.innerHTML = highlightHtml(entry.text, state.glossary, { showInlineTranslation: true });

    card.appendChild(meta);
    card.appendChild(src);
    this._syncTranslationEl(card, entry);
    return card;
  }

  _syncTranslationEl(card, entry) {
    let transEl = card.querySelector('.utterance-translation');
    if (!state.ui.showTranslation) {
      transEl?.remove();
      return;
    }

    const content = entry.pending
      ? '參考譯文生成中…'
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
