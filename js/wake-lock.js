export class WakeLockManager {
  constructor(onStatusChange) {
    this.onStatusChange = onStatusChange;
    this.sentinel = null;
    this.shouldHold = false;
    this.supported = typeof navigator !== 'undefined' && 'wakeLock' in navigator;

    this._onVisibilityChange = () => {
      if (document.visibilityState === 'visible' && this.shouldHold) {
        this._request();
      }
    };
    document.addEventListener('visibilitychange', this._onVisibilityChange);
  }

  async acquire() {
    this.shouldHold = true;
    await this._request();
  }

  async _request() {
    if (!this.supported) {
      this.onStatusChange?.('unsupported');
      return;
    }
    if (this.sentinel && !this.sentinel.released) {
      this.onStatusChange?.('locked');
      return;
    }
    try {
      this.sentinel = await navigator.wakeLock.request('screen');
      this.onStatusChange?.('locked');
      this.sentinel.addEventListener('release', () => {
        if (!this.shouldHold) {
          this.onStatusChange?.('idle');
        }
      });
    } catch {
      this.onStatusChange?.('idle');
    }
  }

  async release() {
    this.shouldHold = false;
    if (this.sentinel) {
      try {
        await this.sentinel.release();
      } catch {
        // ignore release error
      }
      this.sentinel = null;
    }
    this.onStatusChange?.('idle');
  }
}
