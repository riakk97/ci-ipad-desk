export function normalizeBaseUrl(rawUrl) {
  const clean = (rawUrl || '').trim().replace(/\/+$/, '');
  if (!clean) return '';
  if (/^https?:\/\//i.test(clean)) return clean;
  return `http://${clean}`;
}

function toWsUrl(baseUrl) {
  const normalized = normalizeBaseUrl(baseUrl);
  if (!normalized) return '';
  return normalized.replace(/^http:/i, 'ws:').replace(/^https:/i, 'wss:') + '/ws';
}

export class BridgeClient {
  constructor({ onConnectionChange, onMessage } = {}) {
    this.onConnectionChange = onConnectionChange;
    this.onMessage = onMessage;

    this.baseUrl = '';
    this.ws = null;
    this.shouldConnect = false;
    this.connected = false;
    this.reconnectTimer = null;
    this.reconnectAttempts = 0;
  }

  async fetchHealth(baseUrl, timeoutMs = 1800) {
    const base = normalizeBaseUrl(baseUrl);
    if (!base) throw new Error('未指定主機網址');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(`${base}/api/health`, {
        signal: controller.signal,
        cache: 'no-store'
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (data?.service !== 'ci-ipad-desk-bridge') {
        throw new Error('非 ci-ipad-desk 本機伴侶主機');
      }
      return data;
    } finally {
      clearTimeout(timer);
    }
  }

  async fetchDevices(baseUrl) {
    const base = normalizeBaseUrl(baseUrl);
    if (!base) return [];
    const res = await fetch(`${base}/api/devices`, { cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    return Array.isArray(data?.devices) ? data.devices : [];
  }

  async lookupWord(baseUrl, payload) {
    const base = normalizeBaseUrl(baseUrl);
    if (!base) throw new Error('未連線 MBP 主機');
    const res = await fetch(`${base}/api/lookup-word`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  }

  connect(baseUrl) {
    const normalized = normalizeBaseUrl(baseUrl);
    if (!normalized) return;
    if (this.shouldConnect && this.baseUrl === normalized && this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }
    this.disconnect();
    this.baseUrl = normalized;
    this.shouldConnect = true;
    this.reconnectAttempts = 0;
    this._openSocket();
  }

  disconnect() {
    this.shouldConnect = false;
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    if (this.ws) {
      try {
        this.ws.onclose = null;
        this.ws.close();
      } catch { /* ignore */ }
      this.ws = null;
    }
    this._setConnected(false);
  }

  _setConnected(flag) {
    if (this.connected !== flag) {
      this.connected = flag;
      this.onConnectionChange?.(flag);
    }
  }

  _openSocket() {
    const wsUrl = toWsUrl(this.baseUrl);
    if (!wsUrl) return;
    let ws;
    try {
      ws = new WebSocket(wsUrl);
    } catch {
      this._scheduleReconnect();
      return;
    }
    this.ws = ws;

    ws.onopen = () => {
      this.reconnectAttempts = 0;
      this._setConnected(true);
    };

    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data);
        this.onMessage?.(msg);
      } catch {
        // ignore malformed frame
      }
    };

    ws.onerror = () => {
      // handled cleanly by onclose
    };

    ws.onclose = () => {
      this.ws = null;
      this._setConnected(false);
      if (this.shouldConnect) {
        this._scheduleReconnect();
      }
    };
  }

  _scheduleReconnect() {
    clearTimeout(this.reconnectTimer);
    const delay = Math.min(4000, 450 * Math.pow(1.4, this.reconnectAttempts));
    this.reconnectAttempts = Math.min(this.reconnectAttempts + 1, 6);
    this.reconnectTimer = setTimeout(() => {
      if (this.shouldConnect) this._openSocket();
    }, delay);
  }

  send(payload) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(payload));
      return true;
    }
    return false;
  }
}
