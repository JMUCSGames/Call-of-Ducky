export type SoundStyle = 'gun' | 'cap' | 'paint' | 'brick' | 'fart';

/** Fart recordings in public/, served from the site root. */
const FART_FILES = ['apebble-fart-4-228244.mp3', 'apebble-fart-5-228245.mp3', 'apebble-fart-6-228246.mp3', 'apebble-fart-8-228248.mp3'];

/**
 * Sound effects: synthesized, plus recordings where a theme has them (the
 * Pottymouth farts). Each sound is panned toward the side of the screen of the
 * player it belongs to; world sounds toward the nearest player (PLAN.md §7).
 */
export class Sfx {
  readonly ctx: AudioContext;
  private readonly master: GainNode;
  /** Radio blips and menu sounds, under their own volume. */
  private readonly ui: GainNode;
  /** When each playing sound ends (ctx time), for the voice cap. */
  private voices: number[] = [];
  private readonly noise: AudioBuffer;
  volume = 0.5;
  private soundStyle: SoundStyle = 'gun';
  /** Recorded farts for the Pottymouth theme, decoded on first use (null until then). */
  private farts: AudioBuffer[] | null = null;
  private fartsLoading = false;

  constructor() {
    this.ctx = new AudioContext();
    this.master = this.ctx.createGain();
    this.master.gain.value = this.volume;
    this.ui = this.ctx.createGain();
    this.ui.connect(this.master);
    // TV speakers have little bass (PLAN.md §7): cut the rumble they can't play,
    // which would only eat headroom, and keep the mix mid-range.
    const highpass = this.ctx.createBiquadFilter();
    highpass.type = 'highpass';
    highpass.frequency.value = 70;
    // Gentle compression keeps four players' gunfire from clipping TV speakers.
    const comp = this.ctx.createDynamicsCompressor();
    comp.threshold.value = -18;
    comp.ratio.value = 4;
    this.master.connect(highpass).connect(comp).connect(this.ctx.destination);

    this.noise = this.ctx.createBuffer(1, this.ctx.sampleRate, this.ctx.sampleRate);
    const data = this.noise.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  }

  /** Weapon sound set, from the cosmetic theme. */
  get style(): SoundStyle {
    return this.soundStyle;
  }

  set style(s: SoundStyle) {
    this.soundStyle = s;
    if (s === 'fart') this.loadFarts();
  }

  /** Fetch and decode the fart recordings (the synthesized fart covers until they're ready, or if they fail). */
  private loadFarts(): void {
    if (this.farts || this.fartsLoading) return;
    this.fartsLoading = true;
    const base = import.meta.env.BASE_URL;
    Promise.all(
      FART_FILES.map(async (f) => {
        const res = await fetch(`${base}${f}`);
        if (!res.ok) throw new Error(`${f}: ${res.status}`);
        return this.ctx.decodeAudioData(await res.arrayBuffer());
      }),
    )
      .then((buffers) => (this.farts = buffers))
      .catch((e) => console.warn('Fart sounds failed to load; using synthesized ones.', e))
      .finally(() => (this.fartsLoading = false));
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

  /** Radio and menu sounds, relative to the master volume. */
  setUiVolume(v: number): void {
    this.ui.gain.value = v;
  }

  /**
   * Voice cap (PLAN.md §7): with four players fighting, low-priority sounds
   * (distant enemy fire, pings) give way first so the important ones stay clear.
   * Returns false if this sound should be skipped.
   */
  private admit(priority: 'low' | 'mid' | 'high', seconds: number): boolean {
    if (!this.running) return false;
    const t = this.ctx.currentTime;
    this.voices = this.voices.filter((end) => end > t);
    const cap = priority === 'low' ? 14 : priority === 'mid' ? 22 : 32;
    if (this.voices.length >= cap) return false;
    this.voices.push(t + seconds);
    return true;
  }

  /** Playing sounds right now (for tests and the debug overlay). */
  get activeVoices(): number {
    const t = this.ctx.currentTime;
    return this.voices.filter((end) => end > t).length;
  }

  // ---- menus (on the UI bus) ----

  menuMove(): void {
    this.tone({ pan: 0, gain: 0.08, freq: 1500, decay: 0.03, bus: 'ui' });
  }

  menuChange(dir: number): void {
    this.tone({ pan: 0, gain: 0.09, freq: dir > 0 ? 1800 : 1300, decay: 0.04, bus: 'ui' });
  }

  menuConfirm(): void {
    this.tone({ pan: 0, gain: 0.1, freq: 1200, decay: 0.05, bus: 'ui' });
    this.tone({ pan: 0, gain: 0.1, freq: 1800, decay: 0.08, delay: 0.06, bus: 'ui' });
  }

  menuBack(): void {
    this.tone({ pan: 0, gain: 0.1, freq: 1400, decay: 0.05, bus: 'ui' });
    this.tone({ pan: 0, gain: 0.1, freq: 900, decay: 0.08, delay: 0.06, bus: 'ui' });
  }

  /** A radio line arrives: a short squelch. */
  radio(): void {
    if (!this.admit('mid', 0.15)) return;
    this.burst({ pan: 0, gain: 0.05, freq: 2400, q: 2, decay: 0.06, bus: 'ui' });
    this.tone({ pan: 0, gain: 0.06, freq: 1100, decay: 0.06, delay: 0.05, bus: 'ui' });
  }

  /** A gunshot. `level` scales it (an ally's gun across the map); `priority` for the voice cap. */
  shot(weapon: string, pan: number, level = 1, priority: 'mid' | 'high' = 'high'): void {
    if (!this.admit(priority, 0.3)) return;
    const big = weapon === 'cannon' || weapon === 'rocket';
    const heavy = big || weapon === 'shotgun' || weapon === 'sniper';
    const quiet = weapon === 'pistol' || weapon === 'smg';
    // Tank cannon and rocket launcher: a deep boom under whatever the theme's shot sounds like.
    if (big) this.thump({ pan, gain: 1.1 * level, from: weapon === 'cannon' ? 95 : 160, to: 30, decay: weapon === 'cannon' ? 0.55 : 0.35 });
    switch (this.style) {
      case 'cap':
        // Toy cap gun: a sharp snap with a tinny ring.
        this.burst({ pan, gain: (heavy ? 0.7 : quiet ? 0.4 : 0.55) * level, freq: heavy ? 2200 : 3200, q: 1.2, decay: heavy ? 0.12 : 0.05 });
        this.tone({ pan, gain: 0.05 * level, freq: heavy ? 1400 : 2100, decay: 0.06 });
        return;
      case 'paint':
        // Paintball marker: a puff of air and a soft pop.
        this.burst({ pan, gain: (heavy ? 0.6 : quiet ? 0.3 : 0.42) * level, freq: heavy ? 1400 : 2000, q: 1.6, decay: heavy ? 0.14 : 0.07 });
        this.thump({ pan, gain: (heavy ? 0.45 : 0.3) * level, from: 420, to: 160, decay: 0.05 });
        return;
      case 'brick':
        // Plastic blaster: a hard click-clack with a little spring.
        this.burst({ pan, gain: (heavy ? 0.6 : quiet ? 0.32 : 0.45) * level, freq: heavy ? 2600 : 3800, q: 2.2, decay: 0.03 });
        this.tone({ pan, gain: 0.07 * level, freq: heavy ? 900 : 1300, decay: 0.05 });
        this.burst({ pan, gain: (heavy ? 0.4 : 0.25) * level, freq: heavy ? 3200 : 4600, q: 2.5, decay: 0.025, delay: 0.035 });
        return;
      case 'fart': {
        const len = weapon === 'sniper' ? 0.6 : weapon === 'shotgun' ? 0.42 : weapon === 'rifle' ? 0.15 : weapon === 'smg' ? 0.09 : 0.2;
        this.fart({ pan, gain: (heavy ? 0.8 : quiet ? 0.5 : 0.6) * level, pitch: heavy ? 70 : quiet ? 140 : 105, len });
        return;
      }
      default:
        this.burst({ pan, gain: (heavy ? 0.9 : quiet ? 0.45 : 0.6) * level, freq: heavy ? 900 : 1600, q: 0.8, decay: heavy ? 0.28 : 0.1 });
        this.thump({ pan, gain: (heavy ? 0.9 : 0.5) * level, from: heavy ? 140 : 180, to: 45, decay: heavy ? 0.22 : 0.09 });
    }
  }

  explosion(pan: number, gain: number): void {
    if (!this.admit('high', 1)) return;
    switch (this.style) {
      case 'cap':
        // Firecracker: a few quick pops.
        for (let i = 0; i < 4; i++) this.burst({ pan, gain: 0.8 * gain, freq: 1800 + i * 300, q: 0.9, decay: 0.08, delay: i * 0.07 });
        return;
      case 'paint':
        // A big wet splat.
        this.burst({ pan, gain: 1.0 * gain, freq: 700, q: 0.6, decay: 0.45 });
        this.thump({ pan, gain: 0.8 * gain, from: 240, to: 60, decay: 0.3 });
        return;
      case 'brick':
        // A pile of bricks clattering apart.
        this.thump({ pan, gain: 0.7 * gain, from: 260, to: 80, decay: 0.2 });
        for (let i = 0; i < 9; i++) this.burst({ pan, gain: (0.7 - i * 0.05) * gain, freq: 2400 + ((i * 1370) % 2600), q: 2.4, decay: 0.035, delay: 0.04 + i * 0.045 + (i % 3) * 0.012 });
        return;
      case 'fart':
        this.fart({ pan, gain: 1.1 * gain, pitch: 55, len: 1.3 });
        this.burst({ pan, gain: 0.6 * gain, freq: 500, q: 0.6, decay: 0.4, delay: 0.1 });
        return;
      default:
        this.burst({ pan, gain: 1.2 * gain, freq: 400, q: 0.5, decay: 0.9 });
        this.thump({ pan, gain: 1.4 * gain, from: 90, to: 28, decay: 0.7 });
    }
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
    if (!this.admit(gain > 0.5 ? 'mid' : 'low', 0.15)) return;
    switch (this.style) {
      case 'cap':
        this.burst({ pan, gain: 0.35 * gain, freq: 2600, q: 1.4, decay: 0.05 });
        return;
      case 'paint':
        this.burst({ pan, gain: 0.3 * gain, freq: 1700, q: 1.8, decay: 0.06 });
        return;
      case 'brick':
        this.burst({ pan, gain: 0.3 * gain, freq: 3000, q: 2.2, decay: 0.03 });
        return;
      case 'fart':
        this.fart({ pan, gain: 0.4 * gain, pitch: 120, len: 0.12 });
        return;
      default:
        this.burst({ pan, gain: 0.45 * gain, freq: 1100, q: 1.1, decay: 0.08 });
        this.thump({ pan, gain: 0.35 * gain, from: 150, to: 50, decay: 0.07 });
    }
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

  /** Healing bomb: a soft whoosh and a rising sparkle when the cloud blooms. */
  heal(pan: number, gain = 1): void {
    this.burst({ pan, gain: 0.25 * gain, freq: 700, q: 0.6, decay: 0.35 });
    [784, 988, 1175, 1568].forEach((f, i) => this.tone({ pan, gain: 0.07 * gain, freq: f, decay: 0.3, delay: 0.05 + i * 0.06 }));
  }

  /** A block breaking apart: a clatter of plastic bricks. */
  clatter(pan: number, gain = 1): void {
    if (!this.admit('mid', 0.08)) return;
    for (let i = 0; i < 7; i++) this.burst({ pan, gain: (0.22 - i * 0.02) * gain, freq: 1800 + ((i * 739) % 1600), q: 6, decay: 0.03, delay: i * 0.045 + (i % 2) * 0.02 });
    this.thump({ pan, gain: 0.25 * gain, from: 200, to: 90, decay: 0.08 });
  }

  /** A brick snapping into place. */
  snap(pan: number): void {
    this.burst({ pan, gain: 0.3, freq: 2400, q: 5, decay: 0.025 });
    this.tone({ pan, gain: 0.08, freq: 520, decay: 0.06, delay: 0.02 });
  }

  /** Picked up a power-up. */
  pickup(pan: number): void {
    this.tone({ pan, gain: 0.13, freq: 880, decay: 0.08 });
    this.tone({ pan, gain: 0.13, freq: 1320, decay: 0.14, delay: 0.07 });
  }

  ping(pan: number, enemy: boolean): void {
    if (!this.admit('mid', 0.2)) return;
    this.tone({ pan, gain: 0.14, freq: enemy ? 1250 : 1750, decay: 0.09 });
    if (enemy) this.tone({ pan, gain: 0.12, freq: 1250, decay: 0.09, delay: 0.11 });
  }

  /** Hacking beat: a blip up for a hit, a buzz down for a miss, a chord when it's done. */
  hack(pan: number, result: 'hit' | 'miss' | 'done'): void {
    if (result === 'hit') this.tone({ pan, gain: 0.14, freq: 1320, decay: 0.07 });
    else if (result === 'miss') this.tone({ pan, gain: 0.16, freq: 180, decay: 0.18 });
    else [880, 1109, 1319].forEach((f, i) => this.tone({ pan, gain: 0.13, freq: f, decay: 0.25, delay: i * 0.07 }));
  }

  /** Air strike called in: a falling whistle. */
  strike(pan: number): void {
    for (let i = 0; i < 6; i++) this.tone({ pan, gain: 0.06, freq: 1400 - i * 160, decay: 0.2, delay: i * 0.18 });
  }

  /** Getting into a vehicle or onto a gun (a clunk), or out (a lighter one). */
  vehicle(pan: number, on: boolean): void {
    this.thump({ pan, gain: on ? 0.5 : 0.35, from: on ? 160 : 220, to: 60, decay: 0.12 });
    this.burst({ pan, gain: 0.18, freq: 2600, q: 2, decay: 0.03, delay: on ? 0.06 : 0 });
  }

  /** Drone up or down. */
  drone(pan: number, on: boolean): void {
    this.tone({ pan, gain: 0.12, freq: on ? 520 : 780, decay: 0.12 });
    this.tone({ pan, gain: 0.12, freq: on ? 780 : 520, decay: 0.16, delay: 0.1 });
  }

  /** Wave starting / cleared, played once for everyone. */
  wave(cleared: boolean): void {
    const notes = cleared ? [523, 659, 784] : [392, 392, 311];
    notes.forEach((f, i) => this.tone({ pan: 0, gain: 0.14, freq: f, decay: 0.2, delay: i * 0.16 }));
  }

  private out(pan: number, bus?: 'ui'): StereoPannerNode {
    const p = this.ctx.createStereoPanner();
    p.pan.value = Math.max(-1, Math.min(1, pan));
    p.connect(bus === 'ui' ? this.ui : this.master);
    return p;
  }

  /**
   * A fart: one of the recordings, pitched by `pitch` (lower = bigger gun) and
   * cut to about `len` seconds so rapid fire doesn't pile up. Until the
   * recordings have loaded, a synthesized one.
   */
  private fart(o: { pan: number; gain: number; pitch: number; len: number }): void {
    if (!this.running) return;
    if (this.farts?.length) {
      this.sampleFart(this.farts[Math.floor(Math.random() * this.farts.length)]!, o);
      return;
    }
    this.synthFart(o);
  }

  private sampleFart(buf: AudioBuffer, o: { pan: number; gain: number; pitch: number; len: number }): void {
    const t = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    // 105 Hz is the rifle's pitch: play it as recorded. A little random detune so repeats differ.
    src.playbackRate.value = Math.min(1.8, Math.max(0.55, o.pitch / 105)) * (0.92 + Math.random() * 0.16);
    const dur = Math.min(buf.duration / src.playbackRate.value, Math.max(0.12, o.len * 1.4));
    const fade = Math.min(0.06, dur * 0.3);
    const g = this.ctx.createGain();
    // The recordings are loud; scale to sit with the other effects.
    const level = o.gain * 0.7;
    g.gain.setValueAtTime(level, t);
    g.gain.setValueAtTime(level, t + dur - fade);
    g.gain.linearRampToValueAtTime(0, t + dur);
    src.connect(g).connect(this.out(o.pan));
    src.start(t);
    src.stop(t + dur + 0.02);
  }

  /**
   * A synthesized raspberry: a buzzy low oscillator whose pitch and volume
   * flutter, through a low-pass filter, with a puff of noise.
   */
  private synthFart(o: { pan: number; gain: number; pitch: number; len: number }): void {
    const t = this.ctx.currentTime;
    const pitch = o.pitch * (0.85 + Math.random() * 0.3);
    const osc = this.ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(pitch * 1.15, t);
    osc.frequency.exponentialRampToValueAtTime(pitch * 0.75, t + o.len);
    // Flutter: a fast wobble on pitch and on volume.
    const lfo = this.ctx.createOscillator();
    lfo.type = 'square';
    lfo.frequency.value = 18 + Math.random() * 14;
    const lfoPitch = this.ctx.createGain();
    lfoPitch.gain.value = pitch * 0.25;
    lfo.connect(lfoPitch).connect(osc.frequency);
    const flutter = this.ctx.createGain();
    flutter.gain.value = 0.6;
    const lfoAmp = this.ctx.createGain();
    lfoAmp.gain.value = 0.4;
    lfo.connect(lfoAmp).connect(flutter.gain);
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 520;
    filter.Q.value = 4;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, t);
    g.gain.exponentialRampToValueAtTime(o.gain, t + 0.02);
    g.gain.setValueAtTime(o.gain, t + o.len * 0.7);
    g.gain.exponentialRampToValueAtTime(0.001, t + o.len);
    osc.connect(flutter).connect(filter).connect(g).connect(this.out(o.pan));
    osc.start(t);
    lfo.start(t);
    osc.stop(t + o.len + 0.05);
    lfo.stop(t + o.len + 0.05);
    this.burst({ pan: o.pan, gain: o.gain * 0.25, freq: 300, q: 0.7, decay: Math.min(0.25, o.len) });
  }

  private burst(o: { pan: number; gain: number; freq: number; q: number; decay: number; delay?: number; bus?: 'ui' }): void {
    if (!this.running) return;
    const t = this.ctx.currentTime + (o.delay ?? 0);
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
    src.connect(filter).connect(g).connect(this.out(o.pan, o.bus));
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

  private tone(o: { pan: number; gain: number; freq: number; decay: number; delay?: number; bus?: 'ui' }): void {
    if (!this.running) return;
    const t = this.ctx.currentTime + (o.delay ?? 0);
    const osc = this.ctx.createOscillator();
    osc.type = 'square';
    osc.frequency.value = o.freq;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(o.gain, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + o.decay);
    osc.connect(g).connect(this.out(o.pan, o.bus));
    osc.start(t);
    osc.stop(t + o.decay + 0.02);
  }
}
