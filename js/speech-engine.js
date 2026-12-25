import { LANG_DIRECTIONS } from './constants.js';
import { state } from './state.js';

const TARGET_SAMPLE_RATE = 16000;

function downsampleToInt16(float32, inputSampleRate) {
  if (inputSampleRate === TARGET_SAMPLE_RATE) {
    const out = new Int16Array(float32.length);
    for (let i = 0; i < float32.length; i++) {
      const s = Math.max(-1, Math.min(1, float32[i]));
      out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    return out;
  }

  const ratio = inputSampleRate / TARGET_SAMPLE_RATE;
  const newLength = Math.floor(float32.length / ratio);
  const out = new Int16Array(newLength);
  for (let i = 0; i < newLength; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(float32.length, Math.floor((i + 1) * ratio));
    let sum = 0;
    let count = 0;
    for (let j = start; j < end; j++) {
      sum += float32[j];
      count++;
    }
    const sample = count > 0 ? sum / count : 0;
    const clamped = Math.max(-1, Math.min(1, sample));
    out[i] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
  }
  return out;
}

export class SpeechEngine {
  constructor({ onInterim, onFinal, onStatus, onError }) {
    this.onInterim = onInterim;
    this.onFinal = onFinal;
    this.onStatus = onStatus;
    this.onError = onError;

    this.active = false;
    this.currentEngine = null;

    // Web Speech state
    this.recognition = null;
    this.reconnectTimer = null;
    this.reconnectAttempts = 0;

    // WebSocket + PCM audio state
    this.ws = null;
    this.mediaStream = null;
    this.audioCtx = null;
    this.processorNode = null;
    this.sourceNode = null;
    this.sonioxBuffer = '';
  }

  async start() {
    if (this.active) return true;
    const engine = state.settings.engine || 'webspeech';
    this.currentEngine = engine;
    this.active = true;
    this.reconnectAttempts = 0;

    try {
      if (engine === 'deepgram') {
        await this._startDeepgram();
      } else if (engine === 'soniox') {
        await this._startSoniox();
      } else {
        await this._startWebSpeech();
      }
      return true;
    } catch (err) {
      this.active = false;
      this.onError?.(err.message || String(err));
      this.stop();
      return false;
    }
  }

  stop() {
    this.active = false;
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;

    if (this.recognition) {
      try {
        this.recognition.onend = null;
        this.recognition.onerror = null;
        this.recognition.stop();
      } catch { /* ignore */ }
      this.recognition = null;
    }

    if (this.ws) {
      try {
        if (this.ws.readyState === WebSocket.OPEN && this.currentEngine === 'soniox') {
          this.ws.send('');
        }
        this.ws.close();
      } catch { /* ignore */ }
      this.ws = null;
    }

    this._stopPcmCapture();
    this.onInterim?.('');
    this.onStatus?.('已停止');
  }

  async _startWebSpeech() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) {
      throw new Error('此瀏覽器不支援 Web Speech API，請改用 iPad Safari／Chrome 或設定 Deepgram／Soniox API');
    }

    const dir = LANG_DIRECTIONS[state.ui.langDir] || LANG_DIRECTIONS['en-zh'];
    const rec = new SR();
    rec.lang = dir.srcBcp47;
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;

    rec.onstart = () => {
      this.reconnectAttempts = 0;
      this.onStatus?.(`Web Speech 收音中（${dir.label}）`);
    };

    rec.onresult = (event) => {
      let interim = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const res = event.results[i];
        const transcript = (res[0]?.transcript || '').trim();
        if (!transcript) continue;
        if (res.isFinal) {
          this.onFinal?.(transcript);
        } else {
          interim += (interim ? ' ' : '') + transcript;
        }
      }
      this.onInterim?.(interim);
    };

    rec.onerror = (event) => {
      const code = event.error;
      if (code === 'not-allowed' || code === 'service-not-allowed') {
        this.active = false;
        this.onError?.('麥克風權限被拒絕，請至 Safari 網站設定允許麥克風存取');
        this.stop();
        return;
      }
      if (code === 'audio-capture') {
        this.active = false;
        this.onError?.('找不到可用的麥克風裝置');
        this.stop();
        return;
      }
      // Transient Safari errors (no-speech, aborted, network) are handled by auto-reconnect in onend
    };

    rec.onend = () => {
      if (!this.active || this.currentEngine !== 'webspeech') return;
      // iPad Safari frequently ends continuous Web Speech sessions after silence; auto-reconnect with backoff
      const delay = Math.min(2000, 220 * Math.pow(1.4, this.reconnectAttempts));
      this.reconnectAttempts = Math.min(this.reconnectAttempts + 1, 6);
      this.onStatus?.('Web Speech 自動重連中…');
      this.reconnectTimer = setTimeout(() => {
        if (!this.active) return;
        try {
          rec.start();
        } catch {
          this._startWebSpeech().catch(() => {});
        }
      }, delay);
    };

    this.recognition = rec;
    rec.start();
  }

  async _startPcmCapture(onChunk) {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('此瀏覽器不支援麥克風串流（需使用 HTTPS 或 localhost）');
    }
    this.mediaStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true
      }
    });

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    this.audioCtx = new AudioCtx();
    if (this.audioCtx.state === 'suspended') {
      await this.audioCtx.resume();
    }

    this.sourceNode = this.audioCtx.createMediaStreamSource(this.mediaStream);
    // ScriptProcessorNode offers broad iPad Safari compatibility without extra AudioWorklet files
    this.processorNode = this.audioCtx.createScriptProcessor(4096, 1, 1);
    const inputRate = this.audioCtx.sampleRate;

    this.processorNode.onaudioprocess = (e) => {
      if (!this.active) return;
      const channelData = e.inputBuffer.getChannelData(0);
      const int16 = downsampleToInt16(channelData, inputRate);
      if (int16.length > 0) {
        onChunk(int16.buffer);
      }
    };

    const muteGain = this.audioCtx.createGain();
    muteGain.gain.value = 0;
    this.sourceNode.connect(this.processorNode);
    this.processorNode.connect(muteGain);
    muteGain.connect(this.audioCtx.destination);
  }

  _stopPcmCapture() {
    try { this.processorNode?.disconnect(); } catch { /* ignore */ }
    try { this.sourceNode?.disconnect(); } catch { /* ignore */ }
    this.processorNode = null;
    this.sourceNode = null;

    if (this.audioCtx) {
      try { this.audioCtx.close(); } catch { /* ignore */ }
      this.audioCtx = null;
    }

    if (this.mediaStream) {
      this.mediaStream.getTracks().forEach((t) => t.stop());
      this.mediaStream = null;
    }
  }

  async _startDeepgram() {
    const apiKey = (state.settings.deepgramKey || '').trim();
    if (!apiKey) {
      throw new Error('請先於設定視窗填入 Deepgram API Key');
    }
    const model = (state.settings.deepgramModel || 'nova-3').trim();
    const dir = LANG_DIRECTIONS[state.ui.langDir] || LANG_DIRECTIONS['en-zh'];
    const params = new URLSearchParams({
      model,
      language: dir.dgLang,
      encoding: 'linear16',
      sample_rate: String(TARGET_SAMPLE_RATE),
      channels: '1',
      interim_results: 'true',
      punctuate: 'true',
      smart_format: 'true',
      endpointing: '300'
    });

    const url = `wss://api.deepgram.com/v1/listen?${params.toString()}`;
    const ws = new WebSocket(url, ['token', apiKey]);
    this.ws = ws;

    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Deepgram 連線逾時')), 8000);
      ws.onopen = () => {
        clearTimeout(timer);
        resolve();
      };
      ws.onerror = () => {
        clearTimeout(timer);
        reject(new Error('Deepgram WebSocket 連線失敗，請檢查 API Key 與網路'));
      };
    });

    this.onStatus?.(`Deepgram (${model}) 收音中`);

    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data);
        const alt = msg?.channel?.alternatives?.[0];
        const text = (alt?.transcript || '').trim();
        if (!text) return;
        if (msg.is_final) {
          this.onFinal?.(text);
          this.onInterim?.('');
        } else {
          this.onInterim?.(text);
        }
      } catch {
        // ignore malformed frame
      }
    };

    ws.onclose = () => {
      if (this.active) {
        this.onError?.('Deepgram 連線已中斷');
        this.stop();
      }
    };

    await this._startPcmCapture((buf) => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(buf);
      }
    });
  }

  async _startSoniox() {
    const apiKey = (state.settings.sonioxKey || '').trim();
    if (!apiKey) {
      throw new Error('請先於設定視窗填入 Soniox API Key');
    }
    const model = (state.settings.sonioxModel || 'stt-rt-preview').trim();
    const dir = LANG_DIRECTIONS[state.ui.langDir] || LANG_DIRECTIONS['en-zh'];
    this.sonioxBuffer = '';

    const ws = new WebSocket('wss://stt-rt.soniox.com/transcribe-websocket');
    this.ws = ws;

    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Soniox 連線逾時')), 8000);
      ws.onopen = () => {
        clearTimeout(timer);
        ws.send(JSON.stringify({
          api_key: apiKey,
          model,
          audio_format: 'pcm_s16le',
          sample_rate: TARGET_SAMPLE_RATE,
          num_channels: 1,
          language_hints: [dir.sonioxLang],
          enable_endpoint_detection: true
        }));
        resolve();
      };
      ws.onerror = () => {
        clearTimeout(timer);
        reject(new Error('Soniox WebSocket 連線失敗，請檢查 API Key 與網路'));
      };
    });

    this.onStatus?.(`Soniox (${model}) 收音中`);

    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data);
        if (msg.error_message) {
          this.onError?.(`Soniox 錯誤：${msg.error_message}`);
          this.stop();
          return;
        }
        const tokens = Array.isArray(msg.tokens) ? msg.tokens : [];
        let interim = '';
        let flushNow = false;
        for (const tok of tokens) {
          if (tok.text === '<end>') {
            flushNow = true;
            continue;
          }
          if (tok.is_final) {
            this.sonioxBuffer += tok.text || '';
          } else {
            interim += tok.text || '';
          }
        }
        if (flushNow && this.sonioxBuffer.trim()) {
          this.onFinal?.(this.sonioxBuffer.trim());
          this.sonioxBuffer = '';
        }
        const preview = (this.sonioxBuffer + interim).trim();
        this.onInterim?.(preview);
      } catch {
        // ignore malformed frame
      }
    };

    ws.onclose = () => {
      if (this.sonioxBuffer.trim()) {
        this.onFinal?.(this.sonioxBuffer.trim());
        this.sonioxBuffer = '';
      }
      if (this.active) {
        this.onError?.('Soniox 連線已中斷');
        this.stop();
      }
    };

    await this._startPcmCapture((buf) => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(buf);
      }
    });
  }
}
