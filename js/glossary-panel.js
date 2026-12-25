import { escapeHtml } from './extractor.js';
import { resetGlossaryToDefault, setGlossary, state } from './state.js';

function parseCsvLine(line) {
  const cols = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      cols.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  cols.push(cur.trim());
  return cols;
}

export function parseGlossaryBatch(rawText) {
  if (!rawText) return [];
  const lines = rawText.replace(/\r\n/g, '\n').split('\n');
  const results = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;

    let parts;
    if (line.includes('\t')) {
      parts = line.split('\t').map((s) => s.trim());
    } else if (line.includes(',')) {
      parts = parseCsvLine(line);
    } else {
      continue;
    }

    if (parts.length < 2) continue;
    const source = parts[0].replace(/^"|"$/g, '').trim();
    const target = parts[1].replace(/^"|"$/g, '').trim();
    if (!source || !target) continue;

    // Skip typical spreadsheet header row
    if (i === 0 && /^(source|term|原文|英文|術語)$/i.test(source) && /^(target|translation|譯名|中文|翻譯)$/i.test(target)) {
      continue;
    }

    results.push({ source, target });
  }
  return results;
}

export class GlossaryPanel {
  constructor({
    searchEl,
    addFormEl,
    srcInputEl,
    tgtInputEl,
    batchInputEl,
    batchPreviewEl,
    batchImportBtn,
    resetBtn,
    listEl,
    countBadgeEl,
    onToast
  }) {
    this.searchEl = searchEl;
    this.addFormEl = addFormEl;
    this.srcInputEl = srcInputEl;
    this.tgtInputEl = tgtInputEl;
    this.batchInputEl = batchInputEl;
    this.batchPreviewEl = batchPreviewEl;
    this.listEl = listEl;
    this.countBadgeEl = countBadgeEl;
    this.onToast = onToast;

    this.query = '';

    this.searchEl?.addEventListener('input', () => {
      this.query = this.searchEl.value.trim().toLowerCase();
      this.render();
    });

    this.addFormEl?.addEventListener('submit', (e) => {
      e.preventDefault();
      const source = this.srcInputEl.value.trim();
      const target = this.tgtInputEl.value.trim();
      if (!source || !target) return;
      this.upsertEntries([{ source, target }]);
      this.srcInputEl.value = '';
      this.tgtInputEl.value = '';
      this.srcInputEl.focus();
      this.onToast?.(`已新增術語：${source}`);
    });

    this.batchInputEl?.addEventListener('input', () => {
      const parsed = parseGlossaryBatch(this.batchInputEl.value);
      if (this.batchPreviewEl) {
        this.batchPreviewEl.textContent = `已偵測 ${parsed.length} 筆有效詞條`;
      }
    });

    batchImportBtn?.addEventListener('click', () => {
      const parsed = parseGlossaryBatch(this.batchInputEl.value);
      if (parsed.length === 0) {
        this.onToast?.('未偵測到有效雙欄詞條，請確認以 Tab 或逗號分隔');
        return;
      }
      const { added, updated } = this.upsertEntries(parsed);
      this.batchInputEl.value = '';
      if (this.batchPreviewEl) {
        this.batchPreviewEl.textContent = '已偵測 0 筆有效詞條';
      }
      this.onToast?.(`批次匯入完成：新增 ${added} 筆、更新 ${updated} 筆`);
    });

    resetBtn?.addEventListener('click', () => {
      resetGlossaryToDefault();
      this.onToast?.('已還原預設範例術語表');
    });

    this.render();
  }

  upsertEntries(incoming) {
    const map = new Map();
    const next = state.glossary.map((item) => {
      const copy = { ...item };
      map.set(copy.source.toLowerCase(), copy);
      return copy;
    });

    let added = 0;
    let updated = 0;
    for (const pair of incoming) {
      const key = pair.source.toLowerCase();
      if (map.has(key)) {
        map.get(key).target = pair.target;
        updated++;
      } else {
        const entry = {
          id: `g-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          source: pair.source,
          target: pair.target
        };
        next.unshift(entry);
        map.set(key, entry);
        added++;
      }
    }

    setGlossary(next);
    return { added, updated };
  }

  removeEntry(id) {
    const next = state.glossary.filter((item) => item.id !== id);
    setGlossary(next);
    this.onToast?.('已刪除術語');
  }

  render() {
    const all = state.glossary;
    if (this.countBadgeEl) {
      this.countBadgeEl.textContent = String(all.length);
    }

    const filtered = this.query
      ? all.filter(
          (item) =>
            item.source.toLowerCase().includes(this.query) ||
            item.target.toLowerCase().includes(this.query)
        )
      : all;

    this.listEl.innerHTML = '';

    if (filtered.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'transcript-empty';
      empty.innerHTML = this.query
        ? '<p class="empty-title">找不到符合條件的術語</p>'
        : '<p class="empty-title">術語表目前是空的</p><p class="empty-sub">可在上方新增單筆或批次貼上 Google 試算表雙欄。</p>';
      this.listEl.appendChild(empty);
      return;
    }

    for (const item of filtered) {
      const row = document.createElement('div');
      row.className = 'glossary-row';
      row.innerHTML = `
        <div class="glossary-pair">
          <span class="glossary-src">${escapeHtml(item.source)}</span>
          <span class="glossary-arrow">→</span>
          <span class="glossary-tgt">${escapeHtml(item.target)}</span>
        </div>
      `;

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'btn btn-compact btn-ghost';
      delBtn.textContent = '刪除';
      delBtn.setAttribute('aria-label', `刪除術語 ${item.source}`);
      delBtn.addEventListener('click', () => this.removeEntry(item.id));
      row.appendChild(delBtn);

      this.listEl.appendChild(row);
    }
  }
}
