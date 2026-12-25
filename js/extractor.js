const NUMBER_PATTERNS = [
  // Currencies with optional magnitudes (e.g., USD 4.8 billion, NT$ 38.6 billion, €850 million, $120,000)
  /\b(?:USD|EUR|GBP|JPY|KRW|TWD|NTD|CNY|RMB|HKD|SGD)\s*\$?\s*\d{1,3}(?:,\d{3})*(?:\.\d+)?(?:\s*(?:trillion|billion|million|thousand|[TBMK]))?/gi,
  /(?:NT\$|US\$|\$|€|£|¥|₩)\s*\d{1,3}(?:,\d{3})*(?:\.\d+)?(?:\s*(?:trillion|billion|million|thousand|萬億|兆|億|萬|[TBMK]))?/gi,
  // Dates & Quarters (e.g., March 15, 2027, 2026 Q4, Q4 2026, 2026/03/15, 2027年3月15日)
  /\b(?:January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)\.?\s+\d{1,2}(?:st|nd|rd|th)?(?:,\s*\d{4})?\b/gi,
  /\b20\d{2}\s*Q[1-4]\b|\bQ[1-4]\s*20\d{2}\b/gi,
  /\b\d{4}[\/\-]\d{1,2}(?:[\/\-]\d{1,2})?\b/g,
  /\d{4}\s*年\s*\d{1,2}\s*月(?:\s*\d{1,2}\s*日)?/g,
  // Percentages, multipliers, and technical units
  /\d{1,3}(?:,\d{3})*(?:\.\d+)?\s*(?:%|％|x\b|X\b|倍|GW|MW|kW|nm|wafers\/month|wafers|bps)/gi,
  // Numbers followed by magnitudes or Chinese counters
  /\d{1,3}(?:,\d{3})*(?:\.\d+)?\s*(?:trillion|billion|million|thousand|兆|億|萬|片|座|人|年|個月|天|小時)/gi,
  // Standalone decimals, years, or formatted numbers
  /\b\d{1,3}(?:,\d{3})+(?:\.\d+)?\b/g,
  /\b\d+\.\d+\b/g,
  /\b(?:19|20)\d{2}\b/g
];

const COMBINED_NUM_REGEX = new RegExp(
  NUMBER_PATTERNS.map((r) => `(?:${r.source})`).join('|'),
  'gi'
);

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function isAsciiWord(str) {
  return /^[\x00-\x7F]+$/.test(str);
}

function buildTermRegex(term) {
  const escaped = escapeRegExp(term.trim());
  if (!escaped) return null;
  if (isAsciiWord(term.trim())) {
    const startBound = /^\w/.test(term.trim()) ? '\\b' : '';
    const endBound = /\w$/.test(term.trim()) ? '\\b' : '';
    return new RegExp(`${startBound}${escaped}${endBound}`, 'gi');
  }
  return new RegExp(escaped, 'gi');
}

export function extractNumbers(text) {
  if (!text) return [];
  const seen = new Set();
  const out = [];
  const matches = text.matchAll(new RegExp(COMBINED_NUM_REGEX.source, 'gi'));
  for (const m of matches) {
    const token = m[0].trim().replace(/[.,;:]$/, '');
    if (!token) continue;
    const norm = token.toLowerCase().replace(/\s+/g, ' ');
    if (seen.has(norm)) continue;
    seen.add(norm);
    out.push(token);
  }
  return out;
}

export function extractGlossaryHits(text, glossary) {
  if (!text || !Array.isArray(glossary) || glossary.length === 0) return [];
  const hits = [];
  const seenIds = new Set();

  // Sort by longest phrase first so specific phrases match before substrings
  const sorted = [...glossary].sort((a, b) => {
    const maxA = Math.max((a.source || '').length, (a.target || '').length);
    const maxB = Math.max((b.source || '').length, (b.target || '').length);
    return maxB - maxA;
  });

  for (const entry of sorted) {
    const src = (entry.source || '').trim();
    const tgt = (entry.target || '').trim();
    if (!src || !tgt) continue;

    const srcRegex = buildTermRegex(src);
    const tgtRegex = tgt.length >= 2 ? buildTermRegex(tgt) : null;
    const matched = (srcRegex && srcRegex.test(text)) || (tgtRegex && tgtRegex.test(text));
    if (matched && !seenIds.has(entry.id || src.toLowerCase())) {
      seenIds.add(entry.id || src.toLowerCase());
      hits.push({
        id: entry.id || src,
        source: src,
        target: tgt
      });
    }
  }
  return hits;
}

/**
 * Highlights numbers and glossary terms inside text without overlapping spans.
 */
export function highlightHtml(text, glossary, { showInlineTranslation = false } = {}) {
  if (!text) return '';
  const spans = [];

  // Collect glossary term spans (source and target)
  const candidates = [];
  if (Array.isArray(glossary)) {
    for (const entry of glossary) {
      const src = (entry.source || '').trim();
      const tgt = (entry.target || '').trim();
      if (src) {
        candidates.push({ term: src, label: tgt, matchedSide: 'src' });
      }
      if (tgt && tgt.length >= 2 && tgt.toLowerCase() !== src.toLowerCase()) {
        candidates.push({ term: tgt, label: src, matchedSide: 'tgt' });
      }
    }
  }
  candidates.sort((a, b) => b.term.length - a.term.length);

  for (const cand of candidates) {
    const rx = buildTermRegex(cand.term);
    if (!rx) continue;
    for (const m of text.matchAll(rx)) {
      if (m.index === undefined) continue;
      spans.push({
        start: m.index,
        end: m.index + m[0].length,
        type: 'term',
        priority: 2000 + m[0].length,
        text: m[0],
        translation: cand.label
      });
    }
  }

  // Collect number spans
  for (const m of text.matchAll(new RegExp(COMBINED_NUM_REGEX.source, 'gi'))) {
    if (m.index === undefined) continue;
    const raw = m[0];
    const trimmed = raw.trimEnd();
    if (!trimmed) continue;
    spans.push({
      start: m.index,
      end: m.index + trimmed.length,
      type: 'num',
      priority: 1000 + trimmed.length,
      text: trimmed
    });
  }

  // Sort by highest priority first, then earliest start
  spans.sort((a, b) => b.priority - a.priority || a.start - b.start);

  const chosen = [];
  for (const s of spans) {
    const overlaps = chosen.some((c) => s.start < c.end && s.end > c.start);
    if (!overlaps) chosen.push(s);
  }
  chosen.sort((a, b) => a.start - b.start);

  let html = '';
  let cursor = 0;
  for (const span of chosen) {
    if (span.start > cursor) {
      html += escapeHtml(text.slice(cursor, span.start));
    }
    if (span.type === 'num') {
      html += `<mark class="hl-num">${escapeHtml(span.text)}</mark>`;
    } else {
      const tip = escapeHtml(span.translation);
      const inlineBadge = showInlineTranslation
        ? `<span class="hl-term-zh">${tip}</span>`
        : '';
      html += `<mark class="hl-term" title="${tip}" data-translation="${tip}">${escapeHtml(span.text)}${inlineBadge}</mark>`;
    }
    cursor = span.end;
  }
  if (cursor < text.length) {
    html += escapeHtml(text.slice(cursor));
  }
  return html;
}
