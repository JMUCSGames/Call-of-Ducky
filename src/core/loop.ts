/**
 * Fixed-timestep simulation with interpolated rendering.
 *
 * The simulation always advances in whole SIM_DT steps (60 Hz) so game logic is
 * deterministic and frame-rate independent (needed for online play later, see
 * PLAN.md §2.1). Rendering happens once per display frame and receives `alpha`,
 * the fraction of a step that has accumulated, for interpolating between the
 * previous and current sim states.
 */

export const SIM_HZ = 60;
export const SIM_DT = 1 / SIM_HZ;

/** Cap on real time consumed per frame, so a stall (tab switch, GC) can't trigger a spiral of death. */
const MAX_FRAME_SECONDS = 0.25;

export interface StepResult {
  /** Sim steps to run this frame. */
  steps: number;
  /** Interpolation factor in [0, 1) between the previous and current sim state. */
  alpha: number;
}

/** Pure accumulator: no timers, no DOM. Easy to unit-test. */
export class FixedStepAccumulator {
  private accumulator = 0;

  constructor(private readonly dt = SIM_DT) {}

  advance(realSeconds: number): StepResult {
    this.accumulator += Math.min(Math.max(realSeconds, 0), MAX_FRAME_SECONDS);
    let steps = 0;
    // Small epsilon absorbs float drift so 1/60 s frames give exactly one step.
    while (this.accumulator + 1e-9 >= this.dt) {
      this.accumulator -= this.dt;
      steps++;
    }
    if (this.accumulator < 0) this.accumulator = 0;
    return { steps, alpha: this.accumulator / this.dt };
  }

  reset(): void {
    this.accumulator = 0;
  }
}

export interface LoopCallbacks {
  /** Once per rendered frame, before any sim steps: poll input, run menus. */
  beforeFrame?(frameSeconds: number): void;
  /** Advance the simulation by exactly one fixed step. `tick` is the sim tick about to be produced. */
  step(dt: number, tick: number): void;
  /** Draw a frame. `alpha` interpolates between the last two sim states. */
  render(alpha: number, frameSeconds: number): void;
}

export interface LoopOptions {
  /** Cap rendering to this many fps (0 = uncapped / display rate). Default 60. */
  maxRenderFps?: number;
}

/** Drives a FixedStepAccumulator from requestAnimationFrame. */
export class GameLoop {
  /** Slow motion: fewer fixed sim steps per real second (the sim itself never sees it). */
  timeScale = 1;
  private readonly acc = new FixedStepAccumulator();
  private rafId = 0;
  private lastTime = -1;
  private lastRenderTime = -1;
  private _tick = 0;
  maxRenderFps: number;

  constructor(
    private readonly cb: LoopCallbacks,
    opts: LoopOptions = {},
  ) {
    this.maxRenderFps = opts.maxRenderFps ?? 60;
  }

  /** Number of sim steps run so far. */
  get tick(): number {
    return this._tick;
  }

  get running(): boolean {
    return this.rafId !== 0;
  }

  start(): void {
    if (this.running) return;
    this.lastTime = -1;
    this.lastRenderTime = -1;
    this.acc.reset();
    this.rafId = requestAnimationFrame(this.frame);
  }

  stop(): void {
    cancelAnimationFrame(this.rafId);
    this.rafId = 0;
  }

  private readonly frame = (nowMs: number): void => {
    this.rafId = requestAnimationFrame(this.frame);

    // On 120 Hz displays (ProMotion, many TVs), skip rAF callbacks to hold the cap.
    // The 1 ms slack keeps us from skipping frames that arrive slightly early.
    if (this.maxRenderFps > 0 && this.lastRenderTime >= 0) {
      const minInterval = 1000 / this.maxRenderFps - 1;
      if (nowMs - this.lastRenderTime < minInterval) return;
    }

    const frameSeconds = this.lastTime < 0 ? 0 : (nowMs - this.lastTime) / 1000;
    this.lastTime = nowMs;
    this.lastRenderTime = nowMs;

    this.cb.beforeFrame?.(frameSeconds);
    const { steps, alpha } = this.acc.advance(frameSeconds * this.timeScale);
    for (let i = 0; i < steps; i++) {
      this.cb.step(SIM_DT, this._tick + 1);
      this._tick++;
    }
    this.cb.render(alpha, frameSeconds);
  };
}
