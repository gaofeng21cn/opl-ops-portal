class SoundEngine {
  private ctx: AudioContext | null = null;
  private enabled = false;

  isEnabled(): boolean {
    return this.enabled;
  }

  toggle(): boolean {
    this.enabled = !this.enabled;
    if (this.enabled) {
      this.ensureCtx();
      this.playChime([523.25, 659.25, 783.99], 0.045);
    }
    return this.enabled;
  }

  private ensureCtx(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (Ctor) this.ctx = new Ctor();
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  playHoverTick(): void {
    if (!this.enabled) return;
    this.playChime([740.0], 0.014);
  }

  playSelect(kind: 'free' | 'hold' | 'active' | 'constellation' = 'active'): void {
    if (!this.enabled) return;
    if (kind === 'free') this.playChime([587.33, 880.0], 0.04);
    else if (kind === 'hold') this.playChime([440.0, 392.0], 0.045);
    else if (kind === 'constellation') this.playChime([523.25, 659.25, 987.77], 0.045);
    else this.playChime([493.88, 659.25], 0.035);
  }

  private playChime(freqs: number[], peakGain: number): void {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    freqs.forEach((f, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, now + idx * 0.055);
      gain.gain.setValueAtTime(0.0001, now + idx * 0.055);
      gain.gain.exponentialRampToValueAtTime(peakGain, now + idx * 0.055 + 0.016);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.055 + 0.24);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.055);
      osc.stop(now + idx * 0.055 + 0.26);
    });
  }
}

export const soundFx = new SoundEngine();
