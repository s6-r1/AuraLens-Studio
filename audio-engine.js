/**
 * AuraLens Studio - Audio Mix Simulator Engine
 * Uses Web Audio API to simulate iPhone 16 Audio Mix tools (Standard, In-Frame, Studio, Cinematic)
 * Provides real-time audio playback preview for uploaded videos.
 */

class AudioMixEngine {
  constructor() {
    this.audioCtx = null;
    this.sourceNode = null;
    this.activeMode = 'standard';
    this.intensity = 1.0; // 0.0 to 1.0
    this.nodes = {};
    this.isInitialized = false;
  }

  init(mediaElement) {
    if (this.isInitialized && this.mediaElement === mediaElement) {
      return;
    }

    try {
      const AudioContext = window.AudioContext || window.webkitAudioContext;
      this.audioCtx = new AudioContext();
      this.mediaElement = mediaElement;

      // Create audio graph nodes
      this.sourceNode = this.audioCtx.createMediaElementSource(mediaElement);

      // 1. High-pass filter (cuts rumble/wind)
      this.nodes.highPass = this.audioCtx.createBiquadFilter();
      this.nodes.highPass.type = 'highpass';
      this.nodes.highPass.frequency.value = 20;

      // 2. Vocal Formant Peaking Filter (In-Frame voice boost)
      this.nodes.voicePeak = this.audioCtx.createBiquadFilter();
      this.nodes.voicePeak.type = 'peaking';
      this.nodes.voicePeak.frequency.value = 2400;
      this.nodes.voicePeak.Q.value = 1.5;
      this.nodes.voicePeak.gain.value = 0;

      // 3. Proximity Warmth Filter (Studio mode intimate low-mid)
      this.nodes.warmthPeak = this.audioCtx.createBiquadFilter();
      this.nodes.warmthPeak.type = 'peaking';
      this.nodes.warmthPeak.frequency.value = 260;
      this.nodes.warmthPeak.Q.value = 1.2;
      this.nodes.warmthPeak.gain.value = 0;

      // 4. Air / High-frequency sheen (Studio mode crisp presence)
      this.nodes.highShelf = this.audioCtx.createBiquadFilter();
      this.nodes.highShelf.type = 'highshelf';
      this.nodes.highShelf.frequency.value = 9000;
      this.nodes.highShelf.gain.value = 0;

      // 5. Ambient Low-pass (for aggressive background suppression)
      this.nodes.lowPass = this.audioCtx.createBiquadFilter();
      this.nodes.lowPass.type = 'lowpass';
      this.nodes.lowPass.frequency.value = 20000;

      // 6. Compressor (Speech leveling and dynamic control)
      this.nodes.compressor = this.audioCtx.createDynamicsCompressor();
      this.nodes.compressor.threshold.value = -18;
      this.nodes.compressor.knee.value = 12;
      this.nodes.compressor.ratio.value = 3;
      this.nodes.compressor.attack.value = 0.005;
      this.nodes.compressor.release.value = 0.25;

      // 7. Master Gain
      this.nodes.masterGain = this.audioCtx.createGain();
      this.nodes.masterGain.gain.value = 1.0;

      // Connect nodes in series:
      // source -> highPass -> voicePeak -> warmthPeak -> highShelf -> lowPass -> compressor -> masterGain -> destination
      this.sourceNode.connect(this.nodes.highPass);
      this.nodes.highPass.connect(this.nodes.voicePeak);
      this.nodes.voicePeak.connect(this.nodes.warmthPeak);
      this.nodes.warmthPeak.connect(this.nodes.highShelf);
      this.nodes.highShelf.connect(this.nodes.lowPass);
      this.nodes.lowPass.connect(this.nodes.compressor);
      this.nodes.compressor.connect(this.nodes.masterGain);
      this.nodes.masterGain.connect(this.audioCtx.destination);

      this.isInitialized = true;
      this.setMode(this.activeMode, this.intensity);
    } catch (err) {
      console.warn('Web Audio API not supported or already attached:', err);
    }
  }

  async resume() {
    if (this.audioCtx && this.audioCtx.state === 'suspended') {
      await this.audioCtx.resume();
    }
  }

  setMode(mode, intensity = 1.0) {
    this.activeMode = mode;
    this.intensity = Math.max(0, Math.min(1, intensity));

    if (!this.isInitialized) return;

    const t = this.audioCtx.currentTime;
    const factor = this.intensity;

    switch (mode) {
      case 'in-frame':
        // In-Frame: Focuses strictly on on-camera voices, cuts low wind rumble & harsh high sizzle
        this.nodes.highPass.frequency.setTargetAtTime(95, t, 0.05);
        this.nodes.voicePeak.gain.setTargetAtTime(5.5 * factor, t, 0.05);
        this.nodes.voicePeak.frequency.setTargetAtTime(2200, t, 0.05);
        this.nodes.warmthPeak.gain.setTargetAtTime(1.0 * factor, t, 0.05);
        this.nodes.highShelf.gain.setTargetAtTime(-3.0 * factor, t, 0.05);
        this.nodes.lowPass.frequency.setTargetAtTime(12000, t, 0.05);
        this.nodes.compressor.threshold.setTargetAtTime(-24, t, 0.05);
        this.nodes.compressor.ratio.setTargetAtTime(6.0, t, 0.05);
        this.nodes.masterGain.gain.setTargetAtTime(1.2, t, 0.05);
        break;

      case 'studio':
        // Studio: Simulates an acoustically-treated studio vocal mic (warm lows, crisp speech, tight room dampening)
        this.nodes.highPass.frequency.setTargetAtTime(75, t, 0.05);
        this.nodes.voicePeak.gain.setTargetAtTime(3.0 * factor, t, 0.05);
        this.nodes.voicePeak.frequency.setTargetAtTime(3100, t, 0.05);
        this.nodes.warmthPeak.gain.setTargetAtTime(4.2 * factor, t, 0.05);
        this.nodes.warmthPeak.frequency.setTargetAtTime(260, t, 0.05);
        this.nodes.highShelf.gain.setTargetAtTime(3.5 * factor, t, 0.05);
        this.nodes.lowPass.frequency.setTargetAtTime(18000, t, 0.05);
        this.nodes.compressor.threshold.setTargetAtTime(-20, t, 0.05);
        this.nodes.compressor.ratio.setTargetAtTime(4.0, t, 0.05);
        this.nodes.masterGain.gain.setTargetAtTime(1.15, t, 0.05);
        break;

      case 'cinematic':
        // Cinematic: Front voice clarity with expansive atmospheric surround dynamics
        this.nodes.highPass.frequency.setTargetAtTime(45, t, 0.05);
        this.nodes.voicePeak.gain.setTargetAtTime(2.5 * factor, t, 0.05);
        this.nodes.voicePeak.frequency.setTargetAtTime(2600, t, 0.05);
        this.nodes.warmthPeak.gain.setTargetAtTime(2.0 * factor, t, 0.05);
        this.nodes.warmthPeak.frequency.setTargetAtTime(180, t, 0.05);
        this.nodes.highShelf.gain.setTargetAtTime(1.5 * factor, t, 0.05);
        this.nodes.lowPass.frequency.setTargetAtTime(20000, t, 0.05);
        this.nodes.compressor.threshold.setTargetAtTime(-15, t, 0.05);
        this.nodes.compressor.ratio.setTargetAtTime(2.5, t, 0.05);
        this.nodes.masterGain.gain.setTargetAtTime(1.05, t, 0.05);
        break;

      case 'standard':
      default:
        // Standard: Pure pass-through
        this.nodes.highPass.frequency.setTargetAtTime(20, t, 0.05);
        this.nodes.voicePeak.gain.setTargetAtTime(0, t, 0.05);
        this.nodes.warmthPeak.gain.setTargetAtTime(0, t, 0.05);
        this.nodes.highShelf.gain.setTargetAtTime(0, t, 0.05);
        this.nodes.lowPass.frequency.setTargetAtTime(20000, t, 0.05);
        this.nodes.compressor.threshold.setTargetAtTime(-6, t, 0.05);
        this.nodes.compressor.ratio.setTargetAtTime(1.2, t, 0.05);
        this.nodes.masterGain.gain.setTargetAtTime(1.0, t, 0.05);
        break;
    }
  }
}

if (typeof window !== 'undefined') {
  window.AudioMixEngine = AudioMixEngine;
}
