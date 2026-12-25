import { clearAllApiKeys, state, updateSettings } from './state.js';

export class SettingsModal {
  constructor({
    modalEl,
    openBtn,
    closeBtn,
    cancelBtn,
    saveBtn,
    clearKeysBtn,
    onSaved,
    onToast
  }) {
    this.modalEl = modalEl;
    this.onSaved = onSaved;
    this.onToast = onToast;

    this.dgConfigEl = document.getElementById('config-deepgram');
    this.sxConfigEl = document.getElementById('config-soniox');
    this.dgKeyEl = document.getElementById('input-deepgram-key');
    this.dgModelEl = document.getElementById('input-deepgram-model');
    this.sxKeyEl = document.getElementById('input-soniox-key');
    this.sxModelEl = document.getElementById('input-soniox-model');
    this.geminiKeyEl = document.getElementById('input-gemini-key');
    this.geminiModelEl = document.getElementById('select-gemini-model');
    this.geminiThinkingEl = document.getElementById('select-gemini-thinking');
    this.customModelWrap = document.getElementById('custom-gemini-model-wrap');
    this.customModelInput = document.getElementById('input-gemini-custom-model');
    this.engineRadios = [...modalEl.querySelectorAll('input[name="speech-engine"]')];

    openBtn?.addEventListener('click', () => this.open());
    closeBtn?.addEventListener('click', () => this.close());
    cancelBtn?.addEventListener('click', () => this.close());

    modalEl.addEventListener('click', (e) => {
      if (e.target === modalEl) this.close();
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !this.modalEl.hidden) {
        this.close();
      }
    });

    this.engineRadios.forEach((r) => {
      r.addEventListener('change', () => this._syncVisiblePanels());
    });

    this.geminiModelEl?.addEventListener('change', () => this._syncVisiblePanels());

    saveBtn?.addEventListener('click', () => {
      const selectedEngine = this.engineRadios.find((r) => r.checked)?.value || 'webspeech';
      updateSettings({
        engine: selectedEngine,
        deepgramKey: this.dgKeyEl.value.trim(),
        deepgramModel: this.dgModelEl.value.trim() || 'nova-3',
        sonioxKey: this.sxKeyEl.value.trim(),
        sonioxModel: this.sxModelEl.value.trim() || 'stt-rt-preview',
        geminiKey: this.geminiKeyEl.value.trim(),
        geminiModel: this.geminiModelEl.value || 'gemini-helium',
        geminiCustomModel: this.customModelInput.value.trim(),
        geminiThinkingLevel: this.geminiThinkingEl.value || 'low'
      });
      this.close();
      this.onSaved?.(state.settings);
      this.onToast?.('設定已儲存於此瀏覽器 localStorage');
    });

    clearKeysBtn?.addEventListener('click', () => {
      clearAllApiKeys();
      this.dgKeyEl.value = '';
      this.sxKeyEl.value = '';
      this.geminiKeyEl.value = '';
      this.onSaved?.(state.settings);
      this.onToast?.('已清除所有本機 API Key');
    });
  }

  open() {
    const s = state.settings;
    this.engineRadios.forEach((r) => {
      r.checked = r.value === (s.engine || 'webspeech');
    });
    this.dgKeyEl.value = s.deepgramKey || '';
    this.dgModelEl.value = s.deepgramModel || 'nova-3';
    this.sxKeyEl.value = s.sonioxKey || '';
    this.sxModelEl.value = s.sonioxModel || 'stt-rt-preview';
    this.geminiKeyEl.value = s.geminiKey || '';
    this.geminiModelEl.value = s.geminiModel || 'gemini-helium';
    this.geminiThinkingEl.value = s.geminiThinkingLevel || 'low';
    this.customModelInput.value = s.geminiCustomModel || '';

    this._syncVisiblePanels();
    this.modalEl.hidden = false;
  }

  close() {
    this.modalEl.hidden = true;
  }

  _syncVisiblePanels() {
    const engine = this.engineRadios.find((r) => r.checked)?.value || 'webspeech';
    if (this.dgConfigEl) this.dgConfigEl.hidden = engine !== 'deepgram';
    if (this.sxConfigEl) this.sxConfigEl.hidden = engine !== 'soniox';
    if (this.customModelWrap) this.customModelWrap.hidden = this.geminiModelEl.value !== 'custom';
  }
}
