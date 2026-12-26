import { clearAllApiKeys, state, updateSettings } from './state.js';

export class SettingsModal {
  constructor({
    modalEl,
    openBtn,
    closeBtn,
    cancelBtn,
    saveBtn,
    clearKeysBtn,
    bridgeClient,
    onSaved,
    onToast
  }) {
    this.modalEl = modalEl;
    this.bridgeClient = bridgeClient;
    this.onSaved = onSaved;
    this.onToast = onToast;

    this.dgConfigEl = document.getElementById('config-deepgram');
    this.sxConfigEl = document.getElementById('config-soniox');
    this.mbpConfigEl = document.getElementById('config-mbp');

    this.dgKeyEl = document.getElementById('input-deepgram-key');
    this.dgModelEl = document.getElementById('input-deepgram-model');
    this.sxKeyEl = document.getElementById('input-soniox-key');
    this.sxModelEl = document.getElementById('input-soniox-model');

    this.mbpUrlEl = document.getElementById('input-mbp-url');
    this.mbpProbeBtn = document.getElementById('btn-mbp-probe');
    this.mbpProbeStatusEl = document.getElementById('mbp-probe-status');
    this.mbpDeviceEl = document.getElementById('select-mbp-device');
    this.mbpAsrEl = document.getElementById('select-mbp-asr');
    this.mbpTranslatorEl = document.getElementById('select-mbp-translator');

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

    this.mbpProbeBtn?.addEventListener('click', () => this.probeMbp());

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
        geminiThinkingLevel: this.geminiThinkingEl.value || 'low',
        mbpUrl: this.mbpUrlEl?.value.trim() || '',
        mbpAsrEngine: this.mbpAsrEl?.value || 'mlx-whisper',
        mbpDeviceId: this.mbpDeviceEl?.value || '',
        mbpTranslator: this.mbpTranslatorEl?.value || 'gemini'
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

  async probeMbp() {
    if (!this.bridgeClient || !this.mbpUrlEl) return;
    const url = this.mbpUrlEl.value.trim() || window.location.origin;
    if (this.mbpProbeStatusEl) {
      this.mbpProbeStatusEl.textContent = '偵測中…';
    }
    try {
      const health = await this.bridgeClient.fetchHealth(url, 3000);
      const devices = await this.bridgeClient.fetchDevices(url).catch(() => []);
      if (this.mbpDeviceEl) {
        const current = this.mbpDeviceEl.value || state.settings.mbpDeviceId || '';
        this.mbpDeviceEl.innerHTML = '<option value="">系統預設麥克風</option>';
        for (const d of devices) {
          const opt = document.createElement('option');
          opt.value = d.id;
          opt.textContent = `${d.name}${d.isDefault ? '（預設）' : ''}`;
          if (d.id === current) opt.selected = true;
          this.mbpDeviceEl.appendChild(opt);
        }
      }
      const mlxLabel = health.mlxWhisperAvailable ? 'MLX-Whisper 可用' : 'MLX 未安裝（可用 mock / API）';
      if (this.mbpProbeStatusEl) {
        this.mbpProbeStatusEl.textContent = `已連線：${health.platform} (${health.arch}) · ${mlxLabel} · 裝置 ${devices.length} 個`;
      }
      if (!this.mbpUrlEl.value.trim()) {
        this.mbpUrlEl.value = window.location.origin;
      }
    } catch (err) {
      if (this.mbpProbeStatusEl) {
        this.mbpProbeStatusEl.textContent = `無法連線：${err.message || err}`;
      }
    }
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

    if (this.mbpUrlEl) this.mbpUrlEl.value = s.mbpUrl || '';
    if (this.mbpAsrEl) this.mbpAsrEl.value = s.mbpAsrEngine || 'mlx-whisper';
    if (this.mbpTranslatorEl) this.mbpTranslatorEl.value = s.mbpTranslator || 'gemini';
    if (this.mbpDeviceEl && s.mbpDeviceId) this.mbpDeviceEl.value = s.mbpDeviceId;
    if (this.mbpProbeStatusEl) this.mbpProbeStatusEl.textContent = '';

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
    if (this.mbpConfigEl) this.mbpConfigEl.hidden = engine !== 'mbp';
    if (this.customModelWrap) this.customModelWrap.hidden = this.geminiModelEl.value !== 'custom';
  }
}
