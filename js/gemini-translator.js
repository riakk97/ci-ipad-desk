import { LANG_DIRECTIONS } from './constants.js';
import { extractGlossaryHits } from './extractor.js';
import { getActiveGeminiModel, state } from './state.js';

export class GeminiTranslator {
  isConfigured() {
    return Boolean((state.settings.geminiKey || '').trim());
  }

  async translateUtterance(text) {
    const apiKey = (state.settings.geminiKey || '').trim();
    if (!apiKey || !text?.trim()) return '';

    const model = getActiveGeminiModel();
    const dir = LANG_DIRECTIONS[state.ui.langDir] || LANG_DIRECTIONS['en-zh'];
    const thinkingLevel = state.settings.geminiThinkingLevel || 'low';

    const matched = extractGlossaryHits(text, state.glossary);
    const pool = [...matched];
    for (const entry of state.glossary) {
      if (pool.length >= 40) break;
      if (!pool.some((p) => p.source.toLowerCase() === entry.source.toLowerCase())) {
        pool.push(entry);
      }
    }

    const glossaryLines = pool
      .map((g) => `- ${g.source} => ${g.target}`)
      .join('\n');

    const systemText = [
      `你是專業的現場逐步口譯（CI）即時輔助助手。`,
      `請將使用者提供的「${dir.srcName}」單句或短段，翻譯成精簡、自然、口語化、適合口譯員快速掃視的「${dir.tgtName}」重點譯句。`,
      `規則：`,
      `1. 只輸出譯文句子本身，不要加任何前綴、解釋、引號或備註。`,
      `2. 務必精準保留所有數字、貨幣、百分比與日期。`,
      glossaryLines ? `3. 務必優先遵循以下術語表：\n${glossaryLines}` : ''
    ].filter(Boolean).join('\n');

    const generationConfig = {
      temperature: 0.2,
      maxOutputTokens: 256
    };

    // Gemini 4 / 3 models use thinkingLevel; legacy 2.5 models use thinkingBudget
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
        systemInstruction: {
          parts: [{ text: systemText }]
        },
        contents: [
          {
            role: 'user',
            parts: [{ text }]
          }
        ],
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
    const output = parts
      .filter((p) => !p.thought && typeof p.text === 'string')
      .map((p) => p.text)
      .join('')
      .trim();

    return output;
  }
}
