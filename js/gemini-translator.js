import { LANG_DIRECTIONS } from './constants.js';
import { extractGlossaryHits } from './extractor.js';
import { getActiveGeminiModel, state } from './state.js';

function stripFences(raw) {
  return String(raw || '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '')
    .trim();
}

function parseStructured(raw) {
  const cleaned = stripFences(raw);
  if (!cleaned) return { terms: [], translation: '' };
  try {
    const obj = JSON.parse(cleaned);
    if (obj && typeof obj === 'object') {
      const terms = [];
      for (const item of obj.terms || []) {
        if (!item || typeof item !== 'object') continue;
        const src = String(item.src || item.source || '').trim();
        const tgt = String(item.tgt || item.target || '').trim();
        if (src && tgt) terms.push({ src, tgt });
      }
      return {
        terms: terms.slice(0, 6),
        translation: String(obj.translation || '').trim()
      };
    }
  } catch {
    // graceful fallback when model returns plain text
  }
  return { terms: [], translation: cleaned };
}

export class GeminiTranslator {
  isConfigured() {
    return Boolean((state.settings.geminiKey || '').trim());
  }

  async _callGemini(systemText, userText, maxOutputTokens = 320, jsonMode = true) {
    const apiKey = (state.settings.geminiKey || '').trim();
    if (!apiKey) throw new Error('尚未填入 Gemini API Key');

    const model = getActiveGeminiModel();
    const thinkingLevel = state.settings.geminiThinkingLevel || 'low';

    const generationConfig = {
      temperature: 0.2,
      maxOutputTokens
    };
    if (jsonMode) {
      generationConfig.responseMimeType = 'application/json';
    }

    if (/^gemini-2\.5/i.test(model)) {
      generationConfig.thinkingConfig = {
        thinkingBudget: thinkingLevel === 'minimal' ? 0 : thinkingLevel === 'low' ? 128 : 512
      };
    } else {
      generationConfig.thinkingConfig = {
        thinkingLevel
      };
    }

    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey
      },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemText }] },
        contents: [{ role: 'user', parts: [{ text: userText }] }],
        generationConfig
      })
    });

    if (!res.ok) {
      let detail = `HTTP ${res.status}`;
      try {
        const errJson = await res.json();
        detail = errJson?.error?.message || detail;
      } catch {
        // ignore parse error
      }
      throw new Error(detail);
    }

    const data = await res.json();
    const parts = data?.candidates?.[0]?.content?.parts || [];
    return parts
      .filter((p) => !p.thought && typeof p.text === 'string')
      .map((p) => p.text)
      .join('')
      .trim();
  }

  /**
   * Returns { terms: [{ src, tgt }], translation } prioritizing difficult single words/terms first.
   */
  async translateUtterance(text) {
    if (!text?.trim() || !this.isConfigured()) {
      return { terms: [], translation: '' };
    }

    const dir = LANG_DIRECTIONS[state.ui.langDir] || LANG_DIRECTIONS['en-zh'];
    const matched = extractGlossaryHits(text, state.glossary);
    const pool = [...matched];
    for (const entry of state.glossary) {
      if (pool.length >= 40) break;
      if (!pool.some((p) => p.source.toLowerCase() === entry.source.toLowerCase())) {
        pool.push(entry);
      }
    }

    const glossaryLines = pool.map((g) => `- ${g.source} => ${g.target}`).join('\n');
    const systemText = [
      `你是專業現場逐步口譯（CI）即時輔助助手。講者語言為「${dir.srcName}」，目標語言為「${dir.tgtName}」。`,
      `口譯員最需要的是「關鍵單詞／專有名詞譯名」，其次才是精簡參考譯句。`,
      `請只回傳 JSON 物件，格式嚴格如下：`,
      `{"terms":[{"src":"原文單詞/縮寫/片語","tgt":"簡短精準譯名"}],"translation":"精簡口語化參考譯句"}`,
      `規則：`,
      `1. terms：挑出 2 到 5 個最容易卡住口譯員的專業單詞、縮寫、動詞片語或專有名詞（排除基礎常用字與下方已列術語）。`,
      `2. translation：務必精準保留所有數字、貨幣、百分比與日期。`,
      glossaryLines ? `【使用者既有術語表（務必遵循且勿重複放入 terms）】\n${glossaryLines}` : ''
    ].filter(Boolean).join('\n');

    const raw = await this._callGemini(systemText, text, 320, true);
    return parseStructured(raw);
  }

  async lookupWord(word, context = '') {
    const w = (word || '').trim();
    if (!w) return { src: '', tgt: '', note: '' };

    const hit = state.glossary.find(
      (g) => (g.source || '').trim().toLowerCase() === w.toLowerCase()
    );
    if (hit) {
      return { src: hit.source, tgt: hit.target, note: '來自您的術語表' };
    }

    if (!this.isConfigured()) {
      throw new Error('請先於設定填入 Gemini API Key 或連線 MBP 主機以即時查詞');
    }

    const dir = LANG_DIRECTIONS[state.ui.langDir] || LANG_DIRECTIONS['en-zh'];
    const sys = `你是現場逐步口譯即時字典。請依語境將「${dir.srcName}」詞彙翻成「${dir.tgtName}」，只輸出 JSON：{"src":"原詞","tgt":"簡短最貼切譯名","note":"可選 8 字內補充"}`;
    const raw = await this._callGemini(sys, `單詞：${w}\n語境：${context || w}`, 120, true);
    try {
      const obj = JSON.parse(stripFences(raw));
      return {
        src: String(obj.src || w).trim(),
        tgt: String(obj.tgt || '').trim(),
        note: String(obj.note || '').trim()
      };
    } catch {
      return { src: w, tgt: stripFences(raw).slice(0, 40), note: '' };
    }
  }
}
