'use strict';

// Keep synthesis independent of the UI so late voice lists and cancellations
// can be tested without sending lesson text to any speech provider.
class EnglishSpeechPlayer {
  constructor(synth, Utterance) {
    this.synth = synth;
    this.Utterance = Utterance;
    this.allVoices = [];
    this.active = null;
    this.onVoicesChanged = null;
    if (synth && synth.addEventListener) {
      synth.addEventListener('voiceschanged', () => {
        this.refresh();
        if (this.onVoicesChanged) this.onVoicesChanged();
      });
    }
    this.refresh();
  }

  static language(voice) {
    return String(voice.lang || '').replace(/_/g, '-');
  }

  refresh() {
    try { this.allVoices = this.synth ? Array.from(this.synth.getVoices()) : []; }
    catch (_) { this.allVoices = []; }
  }

  voices(allowOnline = false) {
    const score = v => (v.localService === true ? 1000 : 0) +
      (/^en-US(?:-|$)/i.test(EnglishSpeechPlayer.language(v)) ? 100 : 0) +
      (/premium|enhanced|natural|neural/i.test(v.name) ? 10 : 0) + (v.default ? 1 : 0);
    return this.allVoices.filter(v => /^en(?:-|$)/i.test(EnglishSpeechPlayer.language(v)) &&
      (v.localService === true || allowOnline === true)).sort((a, b) => score(b) - score(a));
  }

  cancel() {
    if (this.active) this.active.dispose();
    this.active = null;
    // Avoid cancelling an idle Windows engine immediately before speak().
    try { if (this.synth && (this.synth.speaking || this.synth.pending)) this.synth.cancel(); }
    catch (_) {}
  }

  speak(text, { voiceURI = '', rate = 1, allowOnline = false,
    onStart = () => {}, onEnd = () => {}, onError = () => {} } = {}) {
    this.cancel();
    if (!this.synth || !this.Utterance) { onError({ error: 'unsupported' }); return; }
    const synth = this.synth;
    let disposed = false, voiceTimer, startTimer, endTimer, utterance = null;
    const clearUtterance = () => {
      clearTimeout(startTimer); clearTimeout(endTimer);
      if (utterance) utterance.onstart = utterance.onend = utterance.onerror = null;
      utterance = null;
    };
    const request = { dispose: () => {
      disposed = true;
      clearTimeout(voiceTimer);
      clearUtterance();
    } };
    this.active = request;
    const finish = (error) => {
      if (disposed) return;
      request.dispose();
      if (this.active === request) this.active = null;
      if (error) {
        try { if (synth.speaking || synth.pending) synth.cancel(); } catch (_) {}
        onError({ error });
      } else onEnd();
    };
    const safeRate = Number.isFinite(Number(rate)) ? Math.min(2, Math.max(0.5, Number(rate))) : 1;
    const startVoice = (candidates, position) => {
      if (disposed) return;
      clearUtterance();
      const voice = candidates[position];
      const u = new this.Utterance(text);
      // Retain the utterance until the engine finishes, including on Safari.
      utterance = u;
      let started = false;
      u.lang = EnglishSpeechPlayer.language(voice);
      u.voice = voice;
      u.rate = safeRate;
      u.volume = 1;
      const fail = error => {
        if (disposed || utterance !== u) return;
        const canRetry = !started && position + 1 < candidates.length &&
          ['voice-unavailable', 'language-unavailable', 'synthesis-unavailable', 'synthesis-failed'].includes(error);
        if (!canRetry) { finish(error); return; }
        clearUtterance();
        try { synth.cancel(); } catch (_) {}
        startVoice(candidates, position + 1);
      };
      u.onstart = () => {
        if (disposed || utterance !== u) return;
        started = true;
        clearTimeout(startTimer);
        endTimer = setTimeout(() => finish('playback-timeout'), Math.max(20000, text.length * 160 / safeRate));
        onStart(voice);
      };
      u.onend = () => {
        if (disposed || utterance !== u) return;
        finish(started ? null : 'synthesis-failed');
      };
      u.onerror = event => fail(event.error || 'synthesis-failed');
      startTimer = setTimeout(() => finish('start-timeout'), 6000);
      try {
        if (synth.paused) synth.resume();
        // When voices are ready this runs synchronously in the click handler.
        synth.speak(u);
      } catch (_) { fail('synthesis-failed'); }
    };
    let polls = 0;
    const chooseVoice = () => {
      if (disposed) return;
      this.refresh();
      const candidates = this.voices(allowOnline);
      if (!candidates.length) {
        if (polls++ < 10) { voiceTimer = setTimeout(chooseVoice, 200); return; }
        finish(this.voices(true).length ? 'no-local-voice' : 'no-english-voice');
        return;
      }
      const preferred = candidates.findIndex(v => v.voiceURI === voiceURI);
      if (preferred > 0) candidates.unshift(candidates.splice(preferred, 1)[0]);
      startVoice(candidates, 0);
    };
    chooseVoice();
  }
}
