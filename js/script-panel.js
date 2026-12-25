import { highlightHtml } from './extractor.js';
import { setScriptParagraphs, state } from './state.js';

export class ScriptPanel {
  constructor({ listEl, trackChipEl, offscriptBannerEl, offscriptDetailEl, dismissOffscriptBtn, onJumpToSlide }) {
    this.listEl = listEl;
    this.trackChipEl = trackChipEl;
    this.offscriptBannerEl = offscriptBannerEl;
    this.offscriptDetailEl = offscriptDetailEl;
    this.onJumpToSlide = onJumpToSlide;

    this.activeIdx = -1;

    dismissOffscriptBtn?.addEventListener('click', () => {
      this.setOffScript(false);
    });
  }

  render() {
    const paragraphs = state.scriptParagraphs;
    const glossary = state.glossary;
    const totalSlides = Math.max(1, state.pdfNumPages || 1);

    this.listEl.innerHTML = '';

    if (!paragraphs.length) {
      const empty = document.createElement('div');
      empty.className = 'transcript-empty';
      empty.innerHTML = '<p class="empty-title">尚未載入講稿</p><p class="empty-sub">請點擊「貼上講稿」或「匯入 .txt」，系統將依空白行自動分段。</p>';
      this.listEl.appendChild(empty);
      return;
    }

    paragraphs.forEach((p, idx) => {
      const card = document.createElement('article');
      card.className = 'script-card';
      card.dataset.idx = String(idx);
      if (p.interpreted) card.classList.add('interpreted');
      if (idx === this.activeIdx) card.classList.add('tracked');

      const meta = document.createElement('div');
      meta.className = 'script-card-meta';

      const leftMeta = document.createElement('div');
      leftMeta.className = 'script-card-left-meta';

      const idxChip = document.createElement('span');
      idxChip.className = 'para-index';
      idxChip.textContent = `段 ${idx + 1}`;
      leftMeta.appendChild(idxChip);

      if (p.slidePage) {
        const jumpBtn = document.createElement('button');
        jumpBtn.type = 'button';
        jumpBtn.className = 'slide-bind-btn';
        jumpBtn.textContent = `Slide P.${p.slidePage}`;
        jumpBtn.title = `點擊跳轉至第 ${p.slidePage} 頁簡報`;
        jumpBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          this.onJumpToSlide?.(p.slidePage);
        });
        leftMeta.appendChild(jumpBtn);
      }

      const bindSelect = document.createElement('select');
      bindSelect.className = 'slide-select';
      bindSelect.setAttribute('aria-label', `段落 ${idx + 1} 綁定簡報頁碼`);
      const noneOpt = document.createElement('option');
      noneOpt.value = '';
      noneOpt.textContent = '綁定頁碼';
      bindSelect.appendChild(noneOpt);
      for (let s = 1; s <= totalSlides; s++) {
        const opt = document.createElement('option');
        opt.value = String(s);
        opt.textContent = `P.${s}`;
        if (Number(p.slidePage) === s) opt.selected = true;
        bindSelect.appendChild(opt);
      }
      bindSelect.addEventListener('click', (e) => e.stopPropagation());
      bindSelect.addEventListener('change', (e) => {
        e.stopPropagation();
        const nextVal = e.target.value ? Number(e.target.value) : null;
        const next = state.scriptParagraphs.map((item, i) =>
          i === idx ? { ...item, slidePage: nextVal } : item
        );
        setScriptParagraphs(next);
        if (nextVal) this.onJumpToSlide?.(nextVal);
      });
      leftMeta.appendChild(bindSelect);

      const doneBtn = document.createElement('button');
      doneBtn.type = 'button';
      doneBtn.className = 'done-badge';
      doneBtn.textContent = p.interpreted ? '✓ 已譯' : '標記已譯';
      doneBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.toggleInterpreted(idx);
      });

      meta.appendChild(leftMeta);
      meta.appendChild(doneBtn);

      const body = document.createElement('p');
      body.className = 'script-text';
      body.innerHTML = highlightHtml(p.text, glossary, { showInlineTranslation: false });

      card.addEventListener('click', () => this.toggleInterpreted(idx));
      card.appendChild(meta);
      card.appendChild(body);
      this.listEl.appendChild(card);
    });
  }

  toggleInterpreted(idx) {
    const next = state.scriptParagraphs.map((item, i) =>
      i === idx ? { ...item, interpreted: !item.interpreted } : item
    );
    setScriptParagraphs(next);
  }

  setTrackedParagraph(idx, score = 0) {
    this.activeIdx = idx;
    state.trackedParagraphIdx = idx;

    this.listEl.querySelectorAll('.script-card').forEach((card) => {
      const match = Number(card.dataset.idx) === idx;
      card.classList.toggle('tracked', match);
      if (match) {
        card.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
    });

    if (idx >= 0) {
      this.setOffScript(false);
      if (this.trackChipEl) {
        this.trackChipEl.textContent = `鎖定段 ${idx + 1}（${Math.round(score * 100)}%）`;
        this.trackChipEl.className = 'track-score-chip locked';
      }
      const slidePage = state.scriptParagraphs[idx]?.slidePage;
      if (slidePage) {
        this.onJumpToSlide?.(slidePage);
      }
    }
  }

  setOffScript(isOff, score = 0) {
    if (this.offscriptBannerEl) {
      this.offscriptBannerEl.hidden = !isOff;
    }
    if (isOff) {
      if (this.offscriptDetailEl) {
        this.offscriptDetailEl.textContent = `目前語音與講稿吻合度僅 ${Math.round(score * 100)}%，請留意右側即時轉寫與安全網。`;
      }
      if (this.trackChipEl) {
        this.trackChipEl.textContent = `疑似脫稿（${Math.round(score * 100)}%）`;
        this.trackChipEl.className = 'track-score-chip warn';
      }
    } else if (this.trackChipEl && this.trackChipEl.classList.contains('warn')) {
      this.trackChipEl.textContent = '追稿中';
      this.trackChipEl.className = 'track-score-chip';
    }
  }

  static splitTextToParagraphs(rawText) {
    const cleaned = (rawText || '').replace(/\r\n/g, '\n').trim();
    if (!cleaned) return [];
    const blocks = cleaned
      .split(/\n\s*\n+/)
      .map((s) => s.replace(/\s+/g, ' ').trim())
      .filter(Boolean);
    return blocks.map((text, idx) => ({
      id: `p-${Date.now()}-${idx}`,
      text,
      slidePage: idx + 1 <= (state.pdfNumPages || 4) ? idx + 1 : null,
      interpreted: false
    }));
  }
}
