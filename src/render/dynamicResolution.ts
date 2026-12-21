/**
 * Dynamic resolution (PLAN.md §3, M6): watches frame times in one-second
 * windows and trades render resolution for frame rate.
 *
 * - A window averaging slower than ~53 fps drops the scale a step at once.
 * - Five fast windows in a row raise it a small step.
 * - If a raise is followed by a drop within a few seconds, that level is
 *   remembered as too high and not tried again for a while, so the scale
 *   doesn't hunt up and down.
 *
 * Pure (no DOM, no clock): feed it frame durations.
 */
export interface DynamicResolutionOptions {
  /** Frame rate to hold. */
  targetFps?: number;
  min?: number;
  max?: number;
  down?: number;
  up?: number;
}

export class DynamicResolution {
  scale: number;
  readonly min: number;
  readonly max: number;
  private readonly budget: number;
  private readonly down: number;
  private readonly up: number;
  private windowTime = 0;
  private windowFrames = 0;
  private fastWindows = 0;
  /** Seconds since the last raise (to catch a raise that didn't hold). */
  private sinceRaise = Infinity;
  /** A scale that proved too much, and for how much longer to avoid it. */
  private ceiling = Infinity;
  private ceilingLeft = 0;

  constructor(o: DynamicResolutionOptions = {}) {
    this.budget = 1 / (o.targetFps ?? 60);
    this.min = o.min ?? 0.6;
    this.max = o.max ?? 1;
    this.down = o.down ?? 0.1;
    this.up = o.up ?? 0.05;
    this.scale = this.max;
  }

  reset(): void {
    this.scale = this.max;
    this.windowTime = this.windowFrames = this.fastWindows = 0;
    this.sinceRaise = Infinity;
    this.ceiling = Infinity;
    this.ceilingLeft = 0;
  }

  /** One rendered frame took `seconds`. Returns true when the scale changed. */
  update(seconds: number): boolean {
    // Hitches (tab switch, GC, loading) say nothing about steady-state cost.
    if (!(seconds > 0) || seconds > 0.25) return false;
    this.windowTime += seconds;
    this.windowFrames++;
    this.sinceRaise += seconds;
    if (this.ceilingLeft > 0) {
      this.ceilingLeft -= seconds;
      if (this.ceilingLeft <= 0) this.ceiling = Infinity;
    }
    if (this.windowTime < 1) return false;

    const avg = this.windowTime / this.windowFrames;
    this.windowTime = this.windowFrames = 0;
    const before = this.scale;

    if (avg > this.budget * 1.12) {
      this.fastWindows = 0;
      if (this.sinceRaise < 4) {
        // The last raise didn't hold: step back to where it was, and don't try it again for 30 s.
        this.ceiling = this.scale;
        this.ceilingLeft = 30;
        this.sinceRaise = Infinity;
        this.scale = round(Math.max(this.min, this.scale - this.up));
      } else {
        this.scale = round(Math.max(this.min, this.scale - this.down));
      }
    } else if (avg < this.budget * 1.04) {
      this.fastWindows++;
      const next = round(Math.min(this.max, this.scale + this.up));
      if (this.fastWindows >= 5 && next > this.scale && next < this.ceiling) {
        this.scale = next;
        this.fastWindows = 0;
        this.sinceRaise = 0;
      }
    } else {
      this.fastWindows = 0;
    }
    return this.scale !== before;
  }
}

const round = (v: number) => Math.round(v * 100) / 100;
