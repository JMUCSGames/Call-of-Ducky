/**
 * Placeholder synthesized sound effects (real audio is M6). Each sound is panned
 * toward the side of the screen of the player it belongs to (PLAN.md §7).
 */
export class Sfx {
  readonly ctx: AudioContext;
  private readonly master: GainNode;
  private readonly noise: AudioBuffer;
  volume = 0.5;

  constructor() {
    this.ctx = new AudioContext();
    this.master = this.ctx.createGain();
    this.master.gain.value = this.volume;
    // Gentle compression keeps four players' gunfire from clipping TV speakers.
    const comp = this.ctx.createDynamicsCompressor();
    comp.threshold.value = -18;
    comp.ratio.value = 4;
    this.master.connect(comp).connect(this.ctx.destination);

    this.noise = this.ctx.createBuffer(1, this.ctx.sampleRate, this.ctx.sampleRate);
    const data = this.noise.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  }

  /** Browsers start audio suspended until a user gesture. */
  get running(): boolean {
    return this.ctx.state === 'running';
  }

  resume(): void {
    if (this.ctx.state === 'suspended') void this.ctx.resume();
  }

  setVolume(v: number): void {
    this.volume = v;
    this.master.gain.value = v;
  }

  shot(weapon: string, pan: number): void {
    const heavy = weapon === 'shotgun' || weapon === 'sniper';
    const quiet = weapon === 'pistol' || weapon === 'smg';
    this.burst({ pan, gain: heavy ? 0.9 : quiet ? 0.45 : 0.6, freq: heavy ? 900 : 1600, q: 0.8, decay: heavy ? 0.28 : 0.1 });
    this.thump({ pan, gain: heavy ? 0.9 : 0.5, from: heavy ? 140 : 180, to: 45, decay: heavy ? 0.22 : 0.09 });
  }

  explosion(pan: number, gain: number): void {
    this.burst({ pan, gain: 1.2 * gain, freq: 400, q: 0.5, decay: 0.9 });
    this.thump({ pan, gain: 1.4 * gain, from: 90, to: 28, decay: 0.7 });
  }

  hitmarker(pan: number, kill: boolean): void {
    this.tone({ pan, gain: 0.25, freq: kill ? 1500 : 2400, decay: kill ? 0.12 : 0.05 });
  }

  click(pan: number): void {
    this.tone({ pan, gain: 0.2, freq: 3200, decay: 0.025 });
  }

  reload(pan: number): void {
    this.tone({ pan, gain: 0.15, freq: 900, decay: 0.04 });
    this.tone({ pan, gain: 0.15, freq: 700, decay: 0.05, delay: 0.25 });
  }

  /** Enemy gunfire: a duller crack, quieter with distance. */
  enemyShot(gain: number, pan: number): void {
    this.burst({ pan, gain: 0.45 * gain, freq: 1100, q: 1.1, decay: 0.08 });
    this.thump({ pan, gain: 0.35 * gain, from: 150, to: 50, decay: 0.07 });
  }

  /** You got hit. */
  hurt(pan: number): void {
    this.thump({ pan, gain: 0.7, from: 110, to: 40, decay: 0.16 });
    this.burst({ pan, gain: 0.25, freq: 600, q: 0.7, decay: 0.08 });
  }

  downed(pan: number): void {
    this.tone({ pan, gain: 0.18, freq: 440, decay: 0.25 });
    this.tone({ pan, gain: 0.18, freq: 330, decay: 0.35, delay: 0.2 });
  }

  revived(pan: number): void {
    this.tone({ pan, gain: 0.16, freq: 660, decay: 0.12 });
    this.tone({ pan, gain: 0.16, freq: 990, decay: 0.18, delay: 0.12 });
  }

  ping(pan: number, enemy: boolean): void {
    this.tone({ pan, gain: 0.14, freq: enemy ? 1250 : 1750, decay: 0.09 });
    if (enemy) this.tone({ pan, gain: 0.12, freq: 1250, decay: 0.09, delay: 0.11 });
  }

  /** Wave starting / cleared, played once for everyone. */
  wave(cleared: boolean): void {
    const notes = cleared ? [523, 659, 784] : [392, 392, 311];
    notes.forEach((f, i) => this.tone({ pan: 0, gain: 0.14, freq: f, decay: 0.2, delay: i * 0.16 }));
  }

  private out(pan: number): StereoPannerNode {
    const p = this.ctx.createStereoPanner();
    p.pan.value = Math.max(-1, Math.min(1, pan));
    p.connect(this.master);
    return p;
  }

  private burst(o: { pan: number; gain: number; freq: number; q: number; decay: number }): void {
    if (!this.running) return;
    const t = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noise;
    src.playbackRate.value = 0.8 + Math.random() * 0.4;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = o.freq;
    filter.Q.value = o.q;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(o.gain, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + o.decay);
    src.connect(filter).connect(g).connect(this.out(o.pan));
    src.start(t, Math.random() * 0.5, o.decay + 0.05);
  }

  private thump(o: { pan: number; gain: number; from: number; to: number; decay: number }): void {
    if (!this.running) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.frequency.setValueAtTime(o.from, t);
    osc.frequency.exponentialRampToValueAtTime(o.to, t + o.decay);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(o.gain, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + o.decay);
    osc.connect(g).connect(this.out(o.pan));
    osc.start(t);
    osc.stop(t + o.decay + 0.05);
  }

  private tone(o: { pan: number; gain: number; freq: number; decay: number; delay?: number }): void {
    if (!this.running) return;
    const t = this.ctx.currentTime + (o.delay ?? 0);
    const osc = this.ctx.createOscillator();
    osc.type = 'square';
    osc.frequency.value = o.freq;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(o.gain, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + o.decay);
    osc.connect(g).connect(this.out(o.pan));
    osc.start(t);
    osc.stop(t + o.decay + 0.02);
  }
}
