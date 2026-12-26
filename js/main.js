import { BridgeClient, normalizeBaseUrl } from './bridge-client.js';
import { LANG_DIRECTIONS } from './constants.js';
import { GeminiTranslator } from './gemini-translator.js';
import { GlossaryPanel } from './glossary-panel.js';
import { InkCanvas } from './ink-canvas.js';
import { MockSpeaker } from './mock-speaker.js';
import { PdfStage } from './pdf-stage.js';
import { SafetyNet } from './safety-net.js';
import { ScriptPanel } from './script-panel.js';
import { ScriptTracker } from './script-tracker.js';
import { SettingsModal } from './settings-modal.js';
import { SpeechEngine } from './speech-engine.js';
import {
  getActiveGeminiModel,
  onStateChange,
  resetScriptToDefault,
  setScriptParagraphs,
  state,
  updateSettings,
  updateUi
} from './state.js';
import { TranscriptPanel } from './transcript-panel.js';
import { WakeLockManager } from './wake-lock.js';

const appShell = document.getElementById('app-shell');
const toastEl = document.getElementById('toast');
const engineBadgeEl = document.getElementById('engine-status-badge');
const bridgeBadgeEl = document.getElementById('bridge-status-badge');
const wakeLockBadgeEl = document.getElementById('wakelock-badge');
const langSelectEl = document.getElementById('lang-direction');
const recordBtn = document.getElementById('btn-record');
const recordLabelEl = document.getElementById('record-label');
const recordTimerEl = document.getElementById('record-timer');
const mockBtn = document.getElementById('btn-mock');
const mockLabelEl = document.getElementById('mock-label');

let toastTimer = null;
function showToast(msg) {
  if (!toastEl) return;
  toastEl.textContent = msg;
  toastEl.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toastEl.hidden = true;
  }, 2800);
}

let isMbpRecording = false;
let suppressSlideEcho = false;
let suppressGlossaryEcho = false;

// Wake Lock
const wakeLock = new WakeLockManager((status) => {
  if (!wakeLockBadgeEl) return;
  wakeLockBadgeEl.hidden = status !== 'locked';
});

// Bridge Client (M1 Pro Companion Mode)
const bridgeClient = new BridgeClient({
  onConnectionChange: (connected) => {
    syncBridgeBadge(connected);
    if (state.settings.engine === 'mbp' && connected) {
      bridgeClient.send({ type: 'sync_glossary', glossary: state.glossary });
    }
    if (!connected && isMbpRecording) {
      isMbpRecording = false;
      setRecordUi(false);
    }
  },
  onMessage: (msg) => handleBridgeMessage(msg)
});

function syncBridgeBadge(connected = bridgeClient.connected) {
  if (!bridgeBadgeEl) return;
  const shouldShow = state.settings.engine === 'mbp' || connected;
  bridgeBadgeEl.hidden = !shouldShow;
  bridgeBadgeEl.textContent = connected ? 'MBP 已連線' : 'MBP 斷線';
  bridgeBadgeEl.classList.toggle('connected', connected);
  bridgeBadgeEl.classList.toggle('disconnected', !connected);
}

function getEffectiveMbpUrl() {
  return normalizeBaseUrl(state.settings.mbpUrl) || '';
}

function syncBridgeConnection() {
  const url = getEffectiveMbpUrl();
  if (state.settings.engine === 'mbp' && url) {
    bridgeClient.connect(url);
  } else {
    bridgeClient.disconnect();
  }
  syncBridgeBadge();
}

// Ink Canvas & PDF Stage
const inkCanvas = new InkCanvas(document.getElementById('ink-canvas'));
const pdfStage = new PdfStage({
  stageEl: document.getElementById('pdf-stage'),
  pdfCanvasEl: document.getElementById('pdf-canvas'),
  indicatorEl: document.getElementById('pdf-page-indicator'),
  prevBtn: document.getElementById('btn-pdf-prev'),
  nextBtn: document.getElementById('btn-pdf-next'),
  docNameEl: document.getElementById('pdf-doc-name'),
  loadingEl: document.getElementById('pdf-loading'),
  errorEl: document.getElementById('pdf-error'),
  inkCanvas,
  onPageChange: (page, total) => {
    state.currentPage = page;
    state.pdfNumPages = total;
    if (!suppressSlideEcho && state.settings.engine === 'mbp' && bridgeClient.connected) {
      bridgeClient.send({ type: 'sync_slide', page });
    }
  },
  onLoaded: (total) => {
    state.pdfNumPages = total;
    state.currentPage = 1;
    scriptPanel.render();
  }
});

// Script Panel & Tracker
const scriptTracker = new ScriptTracker();
const scriptPanel = new ScriptPanel({
  listEl: document.getElementById('script-list'),
  trackChipEl: document.getElementById('track-status-chip'),
  offscriptBannerEl: document.getElementById('offscript-banner'),
  offscriptDetailEl: document.getElementById('offscript-detail'),
  dismissOffscriptBtn: document.getElementById('btn-dismiss-offscript'),
  onJumpToSlide: (pageNum) => {
    if (pageNum && pageNum !== pdfStage.currentPage) {
      pdfStage.goToPage(pageNum);
    }
  }
});

// Quick Add-to-Glossary helper (from AI Instant Word Cards)
let glossaryPanel = null;
function quickAddGlossaryTerm(src, tgt) {
  if (!glossaryPanel || !src || !tgt) return;
  const { added, updated } = glossaryPanel.upsertEntries([{ source: src, target: tgt }]);
  if (added > 0) showToast(`已收入術語表：${src} → ${tgt}`);
  else if (updated > 0) showToast(`已更新術語表：${src} → ${tgt}`);
}

// Safety Net & Transcript
const safetyNet = new SafetyNet({
  segmentBadgeEl: document.getElementById('segment-badge'),
  numbersTrayEl: document.getElementById('safety-numbers'),
  termsTrayEl: document.getElementById('safety-terms'),
  aiTermsTrayEl: document.getElementById('safety-ai-terms'),
  mobileBadgeEl: document.getElementById('mobile-safety-count'),
  onAddTerm: quickAddGlossaryTerm
});

const geminiTranslator = new GeminiTranslator();

async function handleWordLookup(word, context) {
  const clean = (word || '').trim();
  if (!clean) return;
  showToast(`正在查詢「${clean}」…`);
  try {
    let result = null;
    if (state.settings.engine === 'mbp' && bridgeClient.connected) {
      result = await bridgeClient.lookupWord(getEffectiveMbpUrl(), {
        word: clean,
        context,
        langDir: state.ui.langDir,
        translator: state.settings.mbpTranslator || 'gemini',
        geminiKey: state.settings.geminiKey || '',
        geminiModel: getActiveGeminiModel(),
        geminiThinkingLevel: state.settings.geminiThinkingLevel || 'low'
      });
    } else {
      result = await geminiTranslator.lookupWord(clean, context);
      result.ok = Boolean(result.tgt);
    }

    if (result?.tgt) {
      safetyNet.ingestAiTerms([{ src: result.src || clean, tgt: result.tgt }]);
      const note = result.note ? `（${result.note}）` : '';
      showToast(`${result.src || clean} → ${result.tgt}${note}`);
    } else {
      showToast(result?.note || `查無「${clean}」的譯名`);
    }
  } catch (err) {
    showToast(err.message || `查詢「${clean}」失敗`);
  }
}

const transcriptPanel = new TranscriptPanel({
  streamEl: document.getElementById('transcript-stream'),
  emptyEl: document.getElementById('transcript-empty'),
  interimBoxEl: document.getElementById('interim-box'),
  interimTextEl: document.getElementById('interim-text'),
  scrollBtnEl: document.getElementById('btn-scroll-latest'),
  fontLabelEl: document.getElementById('font-size-label'),
  onAddTerm: quickAddGlossaryTerm,
  onLookupWord: handleWordLookup
});

// Glossary Panel
glossaryPanel = new GlossaryPanel({
  searchEl: document.getElementById('glossary-search'),
  addFormEl: document.getElementById('glossary-add-form'),
  srcInputEl: document.getElementById('glossary-src-input'),
  tgtInputEl: document.getElementById('glossary-tgt-input'),
  batchInputEl: document.getElementById('glossary-batch-input'),
  batchPreviewEl: document.getElementById('batch-preview-count'),
  batchImportBtn: document.getElementById('btn-glossary-batch-import'),
  resetBtn: document.getElementById('btn-glossary-reset'),
  listEl: document.getElementById('glossary-list'),
  countBadgeEl: document.getElementById('glossary-count-badge'),
  onToast: showToast
});

// Shared Script Tracking helper
function trackUtterance(text) {
  if (!text || !state.ui.autoTrack) return false;
  const match = scriptTracker.match(text, state.scriptParagraphs);
  if (match.matchedIndex >= 0) {
    scriptPanel.setTrackedParagraph(match.matchedIndex, match.score);
    return false;
  }
  if (match.isOffScript) {
    scriptPanel.setOffScript(true, match.score);
    return true;
  }
  return false;
}

// Unified Local Utterance Pipeline (Web Speech / Deepgram / Soniox / Mock)
function handleInterimUtterance(text) {
  transcriptPanel.setInterim(text);
  if (text && state.ui.autoTrack) {
    const match = scriptTracker.match(text, state.scriptParagraphs);
    if (match.matchedIndex >= 0) {
      scriptPanel.setTrackedParagraph(match.matchedIndex, match.score);
    }
  }
}

function handleFinalUtterance(text, presetTranslation = '', presetAiTerms = []) {
  const clean = (text || '').trim();
  if (!clean) return;

  safetyNet.ingest(clean);
  if (Array.isArray(presetAiTerms) && presetAiTerms.length > 0) {
    safetyNet.ingestAiTerms(presetAiTerms);
  }

  const isOffScript = trackUtterance(clean);
  const useGemini = geminiTranslator.isConfigured();
  const entryId = transcriptPanel.addUtterance({
    text: clean,
    translation: useGemini ? '' : presetTranslation,
    aiTerms: useGemini ? [] : (presetAiTerms || []),
    offScript: isOffScript,
    pending: useGemini
  });

  if (useGemini) {
    geminiTranslator.translateUtterance(clean)
      .then(({ terms, translation }) => {
        const finalTerms = terms?.length ? terms : (presetAiTerms || []);
        safetyNet.ingestAiTerms(finalTerms);
        transcriptPanel.updateUtteranceResult(entryId, {
          translation: translation || presetTranslation || '',
          aiTerms: finalTerms
        });
      })
      .catch((err) => {
        safetyNet.ingestAiTerms(presetAiTerms || []);
        transcriptPanel.updateUtteranceResult(entryId, {
          translation: presetTranslation || `（譯文／單詞請求失敗：${err.message || err}）`,
          aiTerms: presetAiTerms || [],
          failed: true
        });
      });
  }
}

// Handle incoming MBP Bridge WebSocket events
function handleBridgeMessage(msg) {
  if (!msg || !msg.type) return;

  switch (msg.type) {
    case 'state_snapshot': {
      isMbpRecording = Boolean(msg.recording);
      setRecordUi(isMbpRecording);
      if (isMbpRecording) wakeLock.acquire();
      else if (!speechEngine.active && !mockSpeaker.running) wakeLock.release();

      transcriptPanel.hydrateFromSnapshot(msg.entries || []);
      safetyNet.hydrateFromSnapshot({
        segmentNumber: msg.segmentNumber || 1,
        numbers: msg.safetyNumbers || [],
        terms: msg.safetyTerms || [],
        aiTerms: msg.safetyAiTerms || []
      });

      if (msg.currentPage && msg.currentPage !== pdfStage.currentPage && pdfStage.pdfDoc) {
        suppressSlideEcho = true;
        pdfStage.goToPage(msg.currentPage).finally(() => {
          suppressSlideEcho = false;
        });
      }
      updateEngineBadge();
      break;
    }
    case 'recording_state': {
      isMbpRecording = Boolean(msg.recording);
      setRecordUi(isMbpRecording);
      if (isMbpRecording) wakeLock.acquire();
      else if (!speechEngine.active && !mockSpeaker.running) wakeLock.release();
      if (!isMbpRecording) updateEngineBadge();
      break;
    }
    case 'status': {
      if (msg.text) updateEngineBadge(msg.text);
      break;
    }
    case 'interim': {
      handleInterimUtterance(msg.text || '');
      break;
    }
    case 'final': {
      const e = msg.entry;
      if (!e?.text) break;
      safetyNet.ingest(e.text);
      if (Array.isArray(e.aiTerms) && e.aiTerms.length > 0) {
        safetyNet.ingestAiTerms(e.aiTerms);
      }
      const isOff = trackUtterance(e.text);
      transcriptPanel.addUtterance({
        id: e.id,
        time: e.time,
        text: e.text,
        translation: e.translation || '',
        aiTerms: e.aiTerms || [],
        offScript: isOff,
        pending: Boolean(e.pending)
      });
      break;
    }
    case 'translation_update': {
      if (Array.isArray(msg.aiTerms) && msg.aiTerms.length > 0) {
        safetyNet.ingestAiTerms(msg.aiTerms);
      }
      transcriptPanel.updateUtteranceResult(msg.id, {
        translation: msg.translation || '',
        aiTerms: msg.aiTerms || [],
        failed: Boolean(msg.failed)
      });
      break;
    }
    case 'bookmark': {
      const seg = safetyNet.resetForBookmark(msg.segmentNumber);
      transcriptPanel.addBookmark(seg, msg.entry || null);
      break;
    }
    case 'clear_transcript': {
      transcriptPanel.clear();
      safetyNet.resetAll();
      scriptPanel.setOffScript(false);
      scriptTracker.reset();
      break;
    }
    case 'slide_page': {
      if (msg.page && msg.page !== pdfStage.currentPage && pdfStage.pdfDoc) {
        suppressSlideEcho = true;
        pdfStage.goToPage(msg.page).finally(() => {
          suppressSlideEcho = false;
        });
      }
      break;
    }
    case 'glossary_sync': {
      if (Array.isArray(msg.glossary) && msg.glossary.length > 0) {
        suppressGlossaryEcho = true;
        glossaryPanel.upsertEntries(msg.glossary);
        suppressGlossaryEcho = false;
      }
      break;
    }
    case 'word_lookup': {
      if (msg.tgt) {
        safetyNet.ingestAiTerms([{ src: msg.src, tgt: msg.tgt }]);
      }
      break;
    }
    case 'error': {
      showToast(`MBP 錯誤：${msg.text || '未知錯誤'}`);
      break;
    }
  }
}

// Recording Timer
let timerInterval = null;
let recordStartTs = 0;

function startTimer() {
  if (timerInterval) return;
  recordStartTs = Date.now();
  if (recordTimerEl) {
    recordTimerEl.textContent = '00:00';
    recordTimerEl.hidden = false;
  }
  timerInterval = setInterval(() => {
    const sec = Math.floor((Date.now() - recordStartTs) / 1000);
    const mm = String(Math.floor(sec / 60)).padStart(2, '0');
    const ss = String(sec % 60).padStart(2, '0');
    if (recordTimerEl) recordTimerEl.textContent = `${mm}:${ss}`;
  }, 500);
}

function stopTimer() {
  clearInterval(timerInterval);
  timerInterval = null;
  if (recordTimerEl) recordTimerEl.hidden = true;
}

function updateEngineBadge(customText) {
  if (!engineBadgeEl) return;
  if (customText) {
    engineBadgeEl.textContent = customText;
    return;
  }
  const map = {
    webspeech: 'Web Speech',
    deepgram: `Deepgram · ${state.settings.deepgramModel || 'nova-3'}`,
    soniox: `Soniox · ${state.settings.sonioxModel || 'stt-rt'}`,
    mbp: `MBP · ${state.settings.mbpAsrEngine || 'mlx-whisper'}`
  };
  const base = map[state.settings.engine] || 'Web Speech';
  engineBadgeEl.textContent = state.settings.engine !== 'mbp' && geminiTranslator.isConfigured()
    ? `${base} + ${getActiveGeminiModel()}`
    : base;
}

function setRecordUi(isRec) {
  recordBtn?.classList.toggle('recording', isRec);
  recordBtn?.setAttribute('aria-pressed', String(isRec));
  if (recordLabelEl) {
    recordLabelEl.textContent = isRec ? '停止收音' : '開始收音';
  }
  if (isRec) startTimer();
  else stopTimer();
}

// Speech Engine (Browser Standalone)
const speechEngine = new SpeechEngine({
  onInterim: handleInterimUtterance,
  onFinal: (text) => handleFinalUtterance(text, '', []),
  onStatus: (statusText) => updateEngineBadge(statusText),
  onError: (msg) => {
    showToast(msg);
    setRecordUi(false);
    updateEngineBadge();
    wakeLock.release();
  }
});

// Mock Speaker (Browser Standalone)
const mockSpeaker = new MockSpeaker({
  onInterim: handleInterimUtterance,
  onFinal: (text, presetTrans, presetTerms) => handleFinalUtterance(text, presetTrans, presetTerms),
  onStateChange: (running) => {
    mockBtn?.setAttribute('aria-pressed', String(running));
    if (mockLabelEl) mockLabelEl.textContent = running ? '停止模擬' : '模擬演講';
    if (running) {
      updateEngineBadge('模擬演講播放中');
      wakeLock.acquire();
      showToast('已開始模擬演講（含 AI 單詞卡、數字、翻頁與脫稿演示）');
    } else {
      updateEngineBadge();
      if (!speechEngine.active && !isMbpRecording) wakeLock.release();
    }
  }
});

// Settings Modal
new SettingsModal({
  modalEl: document.getElementById('settings-modal'),
  openBtn: document.getElementById('btn-settings'),
  closeBtn: document.getElementById('btn-close-settings'),
  cancelBtn: document.getElementById('btn-cancel-settings'),
  saveBtn: document.getElementById('btn-save-settings'),
  clearKeysBtn: document.getElementById('btn-clear-keys'),
  bridgeClient,
  onSaved: () => {
    updateEngineBadge();
    syncBridgeConnection();
  },
  onToast: showToast
});

let lastLayoutKey = '';
function syncUiFromState() {
  const ui = state.ui;
  appShell.dataset.split = ui.splitRatio || '6-4';
  appShell.dataset.leftMode = ui.leftMode || 'split';
  if (langSelectEl) langSelectEl.value = ui.langDir || 'en-zh';

  document.querySelectorAll('button[data-split-ratio]').forEach((btn) => {
    btn.setAttribute('aria-pressed', String(btn.dataset.splitRatio === ui.splitRatio));
  });

  document.querySelectorAll('#left-mode-switcher button[data-left-mode]').forEach((btn) => {
    btn.setAttribute('aria-pressed', String(btn.dataset.leftMode === ui.leftMode));
  });

  const assistActive = ui.rightTab !== 'glossary';
  document.getElementById('tab-assist')?.setAttribute('aria-selected', String(assistActive));
  document.getElementById('tab-glossary')?.setAttribute('aria-selected', String(!assistActive));
  document.getElementById('assist-view').hidden = !assistActive;
  document.getElementById('glossary-view').hidden = assistActive;

  document.getElementById('toggle-autotrack').checked = Boolean(ui.autoTrack);
  document.getElementById('toggle-translation').checked = Boolean(ui.showTranslation);
  const wordsOnlyEl = document.getElementById('toggle-words-only');
  if (wordsOnlyEl) wordsOnlyEl.checked = Boolean(ui.wordsOnlyMode);
  transcriptPanel.applyFontSize(ui.fontSize);

  const layoutKey = `${ui.splitRatio}|${ui.leftMode}`;
  if (layoutKey !== lastLayoutKey) {
    lastLayoutKey = layoutKey;
    setTimeout(() => {
      if (pdfStage.pdfDoc && ui.leftMode !== 'script') {
        pdfStage.renderPage(pdfStage.currentPage);
      }
    }, 80);
  }
}

// Topbar bindings
langSelectEl?.addEventListener('change', () => {
  updateUi({ langDir: langSelectEl.value });
  const label = LANG_DIRECTIONS[langSelectEl.value]?.label || langSelectEl.value;
  showToast(`已切換語言方向：${label}`);
  if (speechEngine.active) {
    speechEngine.stop();
    speechEngine.start();
  }
});

recordBtn?.addEventListener('click', async () => {
  // MBP companion mode
  if (state.settings.engine === 'mbp') {
    if (!bridgeClient.connected) {
      syncBridgeConnection();
      showToast('尚未連上 MBP 主機，請確認主機已啟動並檢查網址設定');
      return;
    }
    if (isMbpRecording) {
      bridgeClient.send({ type: 'stop_recording' });
      showToast('已通知 MBP 停止收音');
      return;
    }
    if (mockSpeaker.running) mockSpeaker.stop();
    bridgeClient.send({
      type: 'start_recording',
      langDir: state.ui.langDir,
      asrEngine: state.settings.mbpAsrEngine || 'mlx-whisper',
      deviceId: state.settings.mbpDeviceId || '',
      translator: state.settings.mbpTranslator || 'gemini',
      glossary: state.glossary,
      geminiKey: state.settings.geminiKey || '',
      geminiModel: getActiveGeminiModel(),
      geminiThinkingLevel: state.settings.geminiThinkingLevel || 'low',
      deepgramKey: state.settings.deepgramKey || '',
      deepgramModel: state.settings.deepgramModel || 'nova-3',
      sonioxKey: state.settings.sonioxKey || '',
      sonioxModel: state.settings.sonioxModel || 'stt-rt-preview'
    });
    return;
  }

  // Standalone browser mode
  if (speechEngine.active) {
    speechEngine.stop();
    setRecordUi(false);
    updateEngineBadge();
    await wakeLock.release();
    showToast('已停止收音');
    return;
  }

  if (mockSpeaker.running) mockSpeaker.stop();
  const ok = await speechEngine.start();
  if (ok) {
    setRecordUi(true);
    await wakeLock.acquire();
  }
});

mockBtn?.addEventListener('click', () => {
  if (mockSpeaker.running) {
    mockSpeaker.stop();
    showToast('已停止模擬演講');
  } else {
    if (speechEngine.active) {
      speechEngine.stop();
      setRecordUi(false);
    }
    scriptTracker.reset();
    mockSpeaker.start();
  }
});

document.querySelectorAll('button[data-split-ratio]').forEach((btn) => {
  btn.addEventListener('click', () => updateUi({ splitRatio: btn.dataset.splitRatio }));
});

// Mobile pane tabs
document.querySelectorAll('button[data-mobile-target]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const target = btn.dataset.mobileTarget;
    appShell.dataset.mobilePane = target;
    document.querySelectorAll('button[data-mobile-target]').forEach((b) => {
      b.setAttribute('aria-pressed', String(b === btn));
    });
    if (target === 'left' && pdfStage.pdfDoc && state.ui.leftMode !== 'script') {
      setTimeout(() => pdfStage.renderPage(pdfStage.currentPage), 60);
    }
  });
});

// Left mode switcher
document.querySelectorAll('#left-mode-switcher button[data-left-mode]').forEach((btn) => {
  btn.addEventListener('click', () => updateUi({ leftMode: btn.dataset.leftMode }));
});

// Right tab switcher
document.querySelectorAll('#right-tab-switcher button[data-right-tab]').forEach((btn) => {
  btn.addEventListener('click', () => updateUi({ rightTab: btn.dataset.rightTab }));
});

// PDF & Ink controls
document.getElementById('pdf-file-input')?.addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  await pdfStage.loadFromFile(file);
  showToast(`已匯入簡報：${file.name}`);
  e.target.value = '';
});

document.getElementById('btn-sample-pdf')?.addEventListener('click', async () => {
  await pdfStage.loadSample();
  showToast('已載入內建 4 頁範例簡報');
});

document.getElementById('btn-pdf-prev')?.addEventListener('click', () => pdfStage.prevPage());
document.getElementById('btn-pdf-next')?.addEventListener('click', () => pdfStage.nextPage());

document.querySelectorAll('#ink-tools button[data-ink-tool]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const tool = btn.dataset.inkTool;
    inkCanvas.setTool(tool);
    document.querySelectorAll('#ink-tools button[data-ink-tool]').forEach((b) => {
      b.setAttribute('aria-pressed', String(b === btn));
    });
  });
});

document.getElementById('btn-ink-undo')?.addEventListener('click', () => {
  if (!inkCanvas.undo()) showToast('本頁沒有可復原的筆跡');
});

document.getElementById('btn-ink-clear')?.addEventListener('click', () => {
  inkCanvas.clearPage();
  showToast(`已清除第 ${pdfStage.currentPage} 頁畫記`);
});

// Keyboard slide navigation
document.addEventListener('keydown', (e) => {
  const tag = document.activeElement?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
  if (!document.getElementById('settings-modal').hidden) return;
  if (!document.getElementById('script-modal').hidden) return;
  if (state.ui.leftMode === 'script') return;

  if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
    pdfStage.prevPage();
  } else if (e.key === 'ArrowRight' || e.key === 'PageDown') {
    pdfStage.nextPage();
  }
});

// Script controls
document.getElementById('toggle-autotrack')?.addEventListener('change', (e) => {
  updateUi({ autoTrack: e.target.checked });
  if (!e.target.checked) {
    scriptPanel.setOffScript(false);
    document.getElementById('track-status-chip').textContent = '已暫停追稿';
    document.getElementById('track-status-chip').className = 'track-score-chip';
  }
});

document.getElementById('btn-sample-script')?.addEventListener('click', () => {
  resetScriptToDefault();
  scriptTracker.reset();
  scriptPanel.setTrackedParagraph(-1);
  scriptPanel.setOffScript(false);
  showToast('已還原範例講稿（4 段）');
});

document.getElementById('script-file-input')?.addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  const text = await file.text();
  const paragraphs = ScriptPanel.splitTextToParagraphs(text);
  if (paragraphs.length === 0) {
    showToast('檔案內容為空');
    return;
  }
  setScriptParagraphs(paragraphs);
  scriptTracker.reset();
  scriptPanel.setTrackedParagraph(-1);
  showToast(`已匯入講稿：共 ${paragraphs.length} 段`);
  e.target.value = '';
});

// Paste script modal
const scriptModal = document.getElementById('script-modal');
const scriptPasteArea = document.getElementById('script-paste-textarea');
const scriptPastePreview = document.getElementById('script-paste-preview');

function updateScriptPastePreview() {
  const count = ScriptPanel.splitTextToParagraphs(scriptPasteArea.value).length;
  if (scriptPastePreview) scriptPastePreview.textContent = `將切分為 ${count} 段`;
}

document.getElementById('btn-paste-script')?.addEventListener('click', () => {
  scriptPasteArea.value = state.scriptParagraphs.map((p) => p.text).join('\n\n');
  updateScriptPastePreview();
  scriptModal.hidden = false;
  scriptPasteArea.focus();
});

scriptPasteArea?.addEventListener('input', updateScriptPastePreview);

function closeScriptModal() {
  scriptModal.hidden = true;
}

document.getElementById('btn-close-script-modal')?.addEventListener('click', closeScriptModal);
document.getElementById('btn-cancel-script-modal')?.addEventListener('click', closeScriptModal);
scriptModal?.addEventListener('click', (e) => {
  if (e.target === scriptModal) closeScriptModal();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !scriptModal.hidden) closeScriptModal();
});

document.getElementById('btn-apply-script-modal')?.addEventListener('click', () => {
  const paragraphs = ScriptPanel.splitTextToParagraphs(scriptPasteArea.value);
  if (paragraphs.length === 0) {
    showToast('請輸入講稿文字');
    return;
  }
  setScriptParagraphs(paragraphs);
  scriptTracker.reset();
  scriptPanel.setTrackedParagraph(-1);
  closeScriptModal();
  showToast(`已套用講稿：共 ${paragraphs.length} 段`);
});

// Safety Net & Transcript controls
document.getElementById('btn-bookmark')?.addEventListener('click', () => {
  if (state.settings.engine === 'mbp' && bridgeClient.connected) {
    bridgeClient.send({ type: 'bookmark' });
    showToast('已同步插入分段書籤並清空安全網');
    return;
  }
  const seg = safetyNet.resetForBookmark();
  transcriptPanel.addBookmark(seg);
  showToast(`已插入第 ${seg} 段書籤並清空本段安全網`);
});

document.getElementById('btn-font-dec')?.addEventListener('click', () => {
  const next = transcriptPanel.applyFontSize((state.ui.fontSize || 18) - 2);
  updateUi({ fontSize: next });
});

document.getElementById('btn-font-inc')?.addEventListener('click', () => {
  const next = transcriptPanel.applyFontSize((state.ui.fontSize || 18) + 2);
  updateUi({ fontSize: next });
});

document.getElementById('toggle-words-only')?.addEventListener('change', (e) => {
  updateUi({ wordsOnlyMode: e.target.checked });
  transcriptPanel.rerenderAll();
  showToast(e.target.checked ? '已切換：純單詞速掃模式（隱藏長句譯文）' : '已切換：顯示單詞卡與參考譯文');
});

document.getElementById('toggle-translation')?.addEventListener('change', (e) => {
  updateUi({ showTranslation: e.target.checked });
  transcriptPanel.rerenderAll();
});

document.getElementById('btn-clear-transcript')?.addEventListener('click', () => {
  if (state.settings.engine === 'mbp' && bridgeClient.connected) {
    bridgeClient.send({ type: 'clear_transcript' });
    showToast('已同步清空轉寫紀錄與安全網');
    return;
  }
  transcriptPanel.clear();
  safetyNet.resetAll();
  scriptPanel.setOffScript(false);
  scriptTracker.reset();
  showToast('已清空轉寫紀錄與本段安全網');
});

document.getElementById('btn-export-txt')?.addEventListener('click', () => {
  const ok = transcriptPanel.exportTxt();
  if (!ok) showToast('目前尚無轉寫內容可匯出');
  else showToast('已匯出雙語逐字稿 (.txt)');
});

// Reactive state subscriptions
onStateChange('ui', () => syncUiFromState());
onStateChange('glossary', () => {
  glossaryPanel.render();
  scriptPanel.render();
  transcriptPanel.rerenderAll();
  safetyNet.render();
  if (!suppressGlossaryEcho && state.settings.engine === 'mbp' && bridgeClient.connected) {
    bridgeClient.send({ type: 'sync_glossary', glossary: state.glossary });
  }
});
onStateChange('script', () => scriptPanel.render());

// Auto-detect if served directly from MBP mac-bridge (same-origin)
async function autoDetectSameOriginBridge() {
  if (!/^https?:$/i.test(window.location.protocol)) return;
  try {
    const health = await bridgeClient.fetchHealth(window.location.origin, 1200);
    if (health?.ok) {
      updateSettings({
        engine: 'mbp',
        mbpUrl: window.location.origin,
        mbpAsrEngine: state.settings.mbpAsrEngine || health.defaults?.asrEngine || 'mlx-whisper',
        mbpTranslator: state.settings.mbpTranslator || health.defaults?.translator || 'gemini'
      });
      updateEngineBadge();
      syncBridgeConnection();
      showToast('已自動偵測並連線至 M1 Pro 本機伴侶主機');
      return;
    }
  } catch {
    // Normal on GitHub Pages standalone mode
  }
  syncBridgeConnection();
}

// Service Worker registration
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {
      // ignore SW registration failure in restricted environments
    });
  });
}

// Initial boot
syncUiFromState();
updateEngineBadge();
scriptPanel.render();
pdfStage.loadSample();
autoDetectSameOriginBridge();
