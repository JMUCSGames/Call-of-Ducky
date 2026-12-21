/**
 * Frame-time benchmark (`?bench`): collects frame durations after a warm-up
 * and summarizes them the way the M6 exit criteria are stated (PLAN.md §0, §3:
 * 2P 60 fps, 4P ≥ 30 fps, aiming for 60).
 */
export interface BenchSummary {
  frames: number;
  seconds: number;
  avgFps: number;
  /** Frame rate of the slowest 1% of frames. */
  low1Fps: number;
  p95Ms: number;
  worstMs: number;
  /** Share of frames that missed the 60 fps budget by a clear margin (> 20 ms). */
  slowShare: number;
}

export class FrameBench {
  private readonly samples: number[] = [];
  private elapsed = 0;

  constructor(
    readonly warmup = 3,
    readonly duration = 30,
  ) {}

  get done(): boolean {
    return this.elapsed >= this.warmup + this.duration;
  }

  /** 0..1 through the measured part. */
  get progress(): number {
    return Math.max(0, Math.min(1, (this.elapsed - this.warmup) / this.duration));
  }

  add(seconds: number): void {
    if (this.done) return;
    this.elapsed += seconds;
    if (this.elapsed > this.warmup) this.samples.push(seconds);
  }

  summary(): BenchSummary {
    const s = [...this.samples].sort((a, b) => a - b);
    const n = s.length;
    if (n === 0) return { frames: 0, seconds: 0, avgFps: 0, low1Fps: 0, p95Ms: 0, worstMs: 0, slowShare: 0 };
    const total = s.reduce((a, b) => a + b, 0);
    const at = (q: number) => s[Math.min(n - 1, Math.floor(q * n))]!;
    const worst1 = s.slice(Math.floor(n * 0.99));
    const worst1Avg = worst1.reduce((a, b) => a + b, 0) / worst1.length;
    return {
      frames: n,
      seconds: total,
      avgFps: n / total,
      low1Fps: 1 / worst1Avg,
      p95Ms: at(0.95) * 1000,
      worstMs: s[n - 1]! * 1000,
      slowShare: s.filter((x) => x > 0.02).length / n,
    };
  }
}
