const STOP_WORDS = new Set([
  'the', 'and', 'for', 'that', 'this', 'with', 'from', 'are', 'was', 'were',
  'will', 'have', 'has', 'had', 'been', 'our', 'your', 'you', 'they', 'their',
  'into', 'about', 'over', 'also', 'very', 'just', 'can', 'may', 'all', 'its',
  'before', 'after', 'back', 'let', 'tell', 'looking', 'ahead', 'now', 'then',
  'here', 'there', 'some', 'more', 'like', 'me', 'my', 'we', 'to', 'of', 'in',
  'les', 'des', 'une', 'pour', 'avec', 'dans', 'est', 'nous', 'vous', 'sur'
]);

function tokenize(text) {
  const lower = (text || '').toLowerCase();
  const tokens = new Set();

  // Latin words >= 2 chars + numbers
  const latinMatches = lower.match(/[a-z0-9]+(?:[.%-][a-z0-9]+)*/g) || [];
  for (const w of latinMatches) {
    if (w.length >= 2 && !STOP_WORDS.has(w)) {
      tokens.add(w);
    }
  }

  // CJK / Hangul character bigrams
  const cjkChunks = lower.match(/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]+/g) || [];
  for (const chunk of cjkChunks) {
    if (chunk.length === 1) {
      tokens.add(chunk);
    } else {
      for (let i = 0; i < chunk.length - 1; i++) {
        tokens.add(chunk.slice(i, i + 2));
      }
    }
  }
  return tokens;
}

function isSubstantiveUtterance(text) {
  const clean = (text || '').trim();
  const latinWords = clean.match(/[a-zA-Z]{2,}/g) || [];
  const cjkChars = clean.match(/[\u3400-\u9fff\uac00-\ud7af]/g) || [];
  return latinWords.length >= 5 || cjkChars.length >= 10;
}

export class ScriptTracker {
  constructor() {
    this.lastMatchedIndex = -1;
  }

  reset() {
    this.lastMatchedIndex = -1;
  }

  /**
   * Matches utterance against script paragraphs with gentle locality bias.
   * Returns { matchedIndex, score, isOffScript }.
   */
  match(utterance, paragraphs) {
    if (!utterance || !Array.isArray(paragraphs) || paragraphs.length === 0) {
      return { matchedIndex: -1, score: 0, isOffScript: false };
    }

    const uttTokens = tokenize(utterance);
    if (uttTokens.size === 0) {
      return { matchedIndex: -1, score: 0, isOffScript: false };
    }

    let bestIdx = -1;
    let bestScore = 0;
    let bestRawOverlap = 0;

    for (let i = 0; i < paragraphs.length; i++) {
      const pTokens = tokenize(paragraphs[i].text);
      if (pTokens.size === 0) continue;

      let hits = 0;
      for (const tok of uttTokens) {
        if (pTokens.has(tok)) hits++;
      }

      const rawScore = hits / uttTokens.size;
      // Gentle forward locality bias so repeated words stick near current speaker position
      let bias = 0;
      if (this.lastMatchedIndex >= 0) {
        if (i === this.lastMatchedIndex) bias = 0.03;
        else if (i === this.lastMatchedIndex + 1) bias = 0.02;
      }

      const score = rawScore + bias;
      if (score > bestScore) {
        bestScore = score;
        bestRawOverlap = rawScore;
        bestIdx = i;
      }
    }

    if (bestRawOverlap >= 0.22) {
      this.lastMatchedIndex = bestIdx;
      return { matchedIndex: bestIdx, score: bestRawOverlap, isOffScript: false };
    }

    const offScript = bestRawOverlap < 0.20 && isSubstantiveUtterance(utterance);
    return {
      matchedIndex: -1,
      score: bestRawOverlap,
      isOffScript: offScript
    };
  }
}
