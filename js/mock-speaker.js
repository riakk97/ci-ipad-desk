import { MOCK_SPEECH_STEPS } from './constants.js';
import { state } from './state.js';

export class MockSpeaker {
  constructor({ onInterim, onFinal, onStateChange }) {
    this.onInterim = onInterim;
    this.onFinal = onFinal;
    this.onStateChange = onStateChange;
    this.running = false;
    this.timers = [];
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.onStateChange?.(true);

    const steps = MOCK_SPEECH_STEPS[state.ui.langDir] || MOCK_SPEECH_STEPS['en-zh'];
    let delay = 250;

    steps.forEach((step, idx) => {
      const t1 = setTimeout(() => {
        if (!this.running) return;
        this.onInterim?.(step.interim);
      }, delay);
      this.timers.push(t1);

      delay += 1200;
      const t2 = setTimeout(() => {
        if (!this.running) return;
        this.onInterim?.('');
        this.onFinal?.(step.text, step.translation, step.aiTerms || []);
      }, delay);
      this.timers.push(t2);

      delay += idx === steps.length - 1 ? 450 : 1800;
    });

    const endTimer = setTimeout(() => {
      if (this.running) {
        this.stop();
      }
    }, delay);
    this.timers.push(endTimer);
  }

  stop() {
    this.timers.forEach((id) => clearTimeout(id));
    this.timers = [];
    const wasRunning = this.running;
    this.running = false;
    this.onInterim?.('');
    if (wasRunning) {
      this.onStateChange?.(false);
    }
  }
}
