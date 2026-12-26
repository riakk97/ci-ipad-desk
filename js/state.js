import { DEFAULT_GLOSSARY, DEFAULT_SCRIPT_PARAGRAPHS } from './constants.js';

const STORAGE_KEYS = {
  settings: 'ci_desk_settings_v1',
  ui: 'ci_desk_ui_v1',
  glossary: 'ci_desk_glossary_v1',
  script: 'ci_desk_script_v1'
};

export const DEFAULT_SETTINGS = {
  engine: 'webspeech', // 'webspeech' | 'deepgram' | 'soniox' | 'mbp'
  deepgramKey: '',
  deepgramModel: 'nova-3',
  sonioxKey: '',
  sonioxModel: 'stt-rt-preview',
  geminiKey: '',
  geminiModel: 'gemini-helium',
  geminiCustomModel: '',
  geminiThinkingLevel: 'low', // 'minimal' | 'low' | 'medium'
  mbpUrl: '',
  mbpAsrEngine: 'mlx-whisper',
  mbpDeviceId: '',
  mbpTranslator: 'gemini'
};

export const DEFAULT_UI = {
  langDir: 'en-zh',
  splitRatio: '6-4', // '6-4' | '7-3' | '5-5'
  leftMode: 'split', // 'pdf' | 'script' | 'split'
  rightTab: 'assist', // 'assist' | 'glossary'
  fontSize: 18,
  showTranslation: true,
  wordsOnlyMode: false,
  autoTrack: true
};

function readJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function writeJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // localStorage quota or private mode fallback
  }
}

function cloneDefaultGlossary() {
  return DEFAULT_GLOSSARY.map((item) => ({ ...item }));
}

function cloneDefaultScript() {
  return DEFAULT_SCRIPT_PARAGRAPHS.map((p) => ({ ...p }));
}

const listeners = new Map();

export const state = {
  settings: { ...DEFAULT_SETTINGS, ...readJson(STORAGE_KEYS.settings, {}) },
  ui: { ...DEFAULT_UI, ...readJson(STORAGE_KEYS.ui, {}) },
  glossary: (() => {
    const saved = readJson(STORAGE_KEYS.glossary, null);
    return Array.isArray(saved) && saved.length > 0 ? saved : cloneDefaultGlossary();
  })(),
  scriptParagraphs: (() => {
    const saved = readJson(STORAGE_KEYS.script, null);
    return Array.isArray(saved) && saved.length > 0 ? saved : cloneDefaultScript();
  })(),
  pdfNumPages: 4,
  currentPage: 1,
  trackedParagraphIdx: -1
};

export function onStateChange(topic, callback) {
  if (!listeners.has(topic)) listeners.set(topic, new Set());
  listeners.get(topic).add(callback);
  return () => listeners.get(topic)?.delete(callback);
}

function emit(topic, payload) {
  listeners.get(topic)?.forEach((cb) => cb(payload));
}

export function updateSettings(partial) {
  state.settings = { ...state.settings, ...partial };
  writeJson(STORAGE_KEYS.settings, state.settings);
  emit('settings', state.settings);
}

export function clearAllApiKeys() {
  updateSettings({
    deepgramKey: '',
    sonioxKey: '',
    geminiKey: ''
  });
}

export function updateUi(partial) {
  state.ui = { ...state.ui, ...partial };
  writeJson(STORAGE_KEYS.ui, state.ui);
  emit('ui', state.ui);
}

export function setGlossary(list) {
  state.glossary = list;
  writeJson(STORAGE_KEYS.glossary, state.glossary);
  emit('glossary', state.glossary);
}

export function resetGlossaryToDefault() {
  setGlossary(cloneDefaultGlossary());
}

export function setScriptParagraphs(paragraphs) {
  state.scriptParagraphs = paragraphs;
  writeJson(STORAGE_KEYS.script, state.scriptParagraphs);
  emit('script', state.scriptParagraphs);
}

export function resetScriptToDefault() {
  setScriptParagraphs(cloneDefaultScript());
}

export function getActiveGeminiModel() {
  if (state.settings.geminiModel === 'custom') {
    return (state.settings.geminiCustomModel || '').trim() || 'gemini-helium';
  }
  return state.settings.geminiModel || 'gemini-helium';
}
