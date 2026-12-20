// Vesper Kestrel — synthesized WebAudio: engine, wind, chimes, thuds. No assets.
export class AudioEngine {
  constructor() {
    this.ctx = null; this.muted = false;
    this.engineOsc = null; this.engineGain = null; this.windGain = null; this.windFilter = null;
  }
  ensure() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = this.ctx = new AC();
    this.master = ctx.createGain(); this.master.gain.value = this.muted ? 0 : 0.9;
    this.master.connect(ctx.destination);
    // engine: two detuned saws through a lowpass, gain by throttle
    this.engineFilter = ctx.createBiquadFilter();
    this.engineFilter.type = 'lowpass'; this.engineFilter.frequency.value = 420; this.engineFilter.Q.value = 2;
    this.engineGain = ctx.createGain(); this.engineGain.gain.value = 0;
    this.engineOsc = ctx.createOscillator(); this.engineOsc.type = 'sawtooth'; this.engineOsc.frequency.value = 55;
    this.engineOsc2 = ctx.createOscillator(); this.engineOsc2.type = 'square'; this.engineOsc2.frequency.value = 28;
    const g2 = ctx.createGain(); g2.gain.value = 0.5;
    this.engineOsc.connect(this.engineFilter); this.engineOsc2.connect(g2); g2.connect(this.engineFilter);
    this.engineFilter.connect(this.engineGain); this.engineGain.connect(this.master);
    this.engineOsc.start(); this.engineOsc2.start();
    // wind: looped noise through bandpass
    const len = ctx.sampleRate * 2;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) { const w = Math.random() * 2 - 1; last = (last + 0.03 * w) / 1.03; d[i] = last * 3.2; }
    this.noiseBuf = buf;
    const src = ctx.createBufferSource(); src.buffer = buf; src.loop = true;
    this.windFilter = ctx.createBiquadFilter(); this.windFilter.type = 'bandpass';
    this.windFilter.frequency.value = 600; this.windFilter.Q.value = 0.6;
    this.windGain = ctx.createGain(); this.windGain.gain.value = 0;
    src.connect(this.windFilter); this.windFilter.connect(this.windGain); this.windGain.connect(this.master);
    src.start();
  }
  setMuted(m) {
    this.muted = m;
    if (this.master) this.master.gain.value = m ? 0 : 0.9;
  }
  // called every frame while flying
  flight(throttle, speed, flying) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const rpm = flying ? 0.25 + throttle * 0.75 : 0;
    this.engineGain.gain.setTargetAtTime(flying ? 0.05 + throttle * 0.10 : 0, t, 0.12);
    this.engineOsc.frequency.setTargetAtTime(48 + rpm * 95, t, 0.1);
    this.engineOsc2.frequency.setTargetAtTime(24 + rpm * 48, t, 0.1);
    this.engineFilter.frequency.setTargetAtTime(320 + rpm * 900, t, 0.15);
    this.windGain.gain.setTargetAtTime(flying ? Math.min(0.22, speed / 900) : 0, t, 0.2);
    this.windFilter.frequency.setTargetAtTime(380 + speed * 7, t, 0.2);
  }
  tone(freq, dur, type = 'sine', vol = 0.18, when = 0, slide = 0) {
    if (!this.ctx) return;
    const ctx = this.ctx, t0 = ctx.currentTime + when;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, t0);
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, freq + slide), t0 + dur);
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(vol, t0 + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g); g.connect(this.master);
    o.start(t0); o.stop(t0 + dur + 0.05);
  }
  noise(dur, vol, freq, when = 0, type = 'lowpass') {
    if (!this.ctx || !this.noiseBuf) return;
    const ctx = this.ctx, t0 = ctx.currentTime + when;
    const src = ctx.createBufferSource(); src.buffer = this.noiseBuf;
    src.playbackRate.value = 0.7 + Math.random() * 0.4;
    const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq;
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(f); f.connect(g); g.connect(this.master);
    src.start(t0); src.stop(t0 + dur + 0.05);
  }
  click() { this.tone(720, 0.07, 'triangle', 0.10); }
  ring(combo = 1) {
    const base = 660 * Math.pow(1.059, Math.min(combo, 8));
    this.tone(base, 0.35, 'sine', 0.20);
    this.tone(base * 1.5, 0.45, 'sine', 0.16, 0.07);
    this.tone(base * 2, 0.5, 'triangle', 0.10, 0.14);
  }
  miss() { this.tone(240, 0.3, 'triangle', 0.12, 0, -90); }
  thud(hard = 0.5) { this.noise(0.28, 0.25 + hard * 0.4, 160); this.tone(58, 0.3, 'sine', 0.3, 0, -24); }
  crash() { this.noise(0.9, 0.55, 300); this.tone(70, 0.8, 'sawtooth', 0.22, 0, -45); this.noise(0.5, 0.3, 900, 0.08); }
  warning() { this.tone(980, 0.14, 'square', 0.07); this.tone(980, 0.14, 'square', 0.07, 0.18); }
  thunder() { this.noise(1.6, 0.35, 110); this.noise(0.7, 0.18, 500, 0.05); }
  fanfare(win = true) {
    const notes = win ? [523, 659, 784, 1047] : [392, 370, 330, 262];
    notes.forEach((n, i) => this.tone(n, 0.55, 'triangle', 0.18, i * 0.16));
    if (win) this.tone(1319, 0.9, 'sine', 0.14, 0.68);
  }
  unlock() { [784, 988, 1175].forEach((n, i) => this.tone(n, 0.4, 'sine', 0.15, i * 0.1)); }
  radio() { // squelch + two clipped blips, like a tower call
    this.noise(0.06, 0.10, 2400, 0, 'bandpass');
    this.tone(1240, 0.07, 'square', 0.045, 0.05);
    this.tone(930, 0.09, 'square', 0.045, 0.15);
    this.noise(0.05, 0.08, 2400, 0.28, 'bandpass');
  }
  coin() { this.tone(1568, 0.12, 'triangle', 0.16); this.tone(2093, 0.3, 'triangle', 0.15, 0.09); }
  sputter() { for (let i = 0; i < 5; i++) this.noise(0.09, 0.22, 300, i * 0.17); this.tone(90, 0.7, 'sawtooth', 0.14, 0, -40); }
  alarm() { this.tone(740, 0.16, 'square', 0.09); this.tone(554, 0.2, 'square', 0.09, 0.18); }
  whoosh() { this.noise(0.55, 0.30, 900, 0, 'bandpass'); }
  winch() { for (let i = 0; i < 7; i++) this.tone(1500 + i * 90, 0.05, 'square', 0.05, i * 0.11); }
  rescue() { [659, 784, 988, 1319].forEach((n, i) => this.tone(n, 0.5, 'triangle', 0.18, i * 0.15)); }
  gate() { this.whoosh(); this.tone(1175, 0.28, 'triangle', 0.16); this.tone(1568, 0.34, 'sine', 0.14, 0.06); }
  dropWhistle() { this.tone(1900, 1.1, 'sine', 0.07, 0, -1250); }
  deck() { this.noise(0.35, 0.3, 220); [659, 880, 1175].forEach((n, i) => this.tone(n, 0.4, 'triangle', 0.16, i * 0.11)); }
  choice() { this.tone(880, 0.12, 'sine', 0.14); this.tone(1175, 0.2, 'sine', 0.14, 0.11); }
}
