import { Axis, BUTTON_COUNT, Btn } from './buttons';
import { isPressed } from './deadzone';
import { decodeHat, detectProfile, looksLikeHat, type ControllerProfile } from './profiles';

/** The subset of the Gamepad interface we read; lets tests pass plain objects. */
export interface GamepadLike {
  readonly id: string;
  readonly index: number;
  readonly connected: boolean;
  readonly mapping: string;
  readonly axes: readonly number[];
  readonly buttons: readonly { readonly pressed: boolean; readonly value: number }[];
  readonly vibrationActuator?: unknown;
}

/** One controller, normalized to the standard layout. */
export class PadState {
  readonly profile: ControllerProfile;
  /** 0–1 per canonical button. */
  readonly values = new Float32Array(BUTTON_COUNT);
  /** Raw stick axes after remap, before dead zone: [LX, LY, RX, RY]. */
  readonly axes = new Float32Array(4);
  private pressedBits = 0;
  /** Raw axis index carrying the D-pad hat, once found (non-standard pads only). */
  private hatIndex: number | null = null;
  private prevBits = 0;
  connected = true;
  /** Reference to the latest browser Gamepad (for rumble). */
  source: GamepadLike;

  constructor(gp: GamepadLike) {
    this.source = gp;
    this.profile = detectProfile(gp.id);
  }

  get index(): number {
    return this.source.index;
  }

  get id(): string {
    return this.source.id;
  }

  /** Raw axis index used for the D-pad hat, if one was found. */
  get hatAxisIndex(): number | null {
    return this.hatIndex;
  }

  /** True if the browser gave us its standard mapping (vs. our remap or a guess). */
  get standard(): boolean {
    return this.source.mapping === 'standard';
  }

  update(gp: GamepadLike): void {
    this.source = gp;
    this.prevBits = this.pressedBits;
    const map = this.standard ? undefined : this.profile.rawMap;

    let bits = 0;
    for (let b = 0; b < BUTTON_COUNT; b++) {
      const raw = map ? map.buttons[b]! : b;
      const btn = raw >= 0 ? gp.buttons[raw] : undefined;
      const v = btn ? Math.max(btn.value, btn.pressed ? 1 : 0) : 0;
      this.values[b] = v;
      if (isPressed(v)) bits |= 1 << b;
    }

    // Non-standard pads may report the D-pad as one hat axis.
    if (map?.hatAxis !== undefined) {
      if (this.hatIndex === null) {
        if (typeof map.hatAxis === 'number') this.hatIndex = map.hatAxis;
        else {
          // 'auto': the first axis past the sticks that rests outside [-1, 1].
          const found = gp.axes.findIndex((v, i) => i >= 4 && looksLikeHat(v));
          if (found >= 0) this.hatIndex = found;
        }
      }
      if (this.hatIndex !== null) {
        const dirs = decodeHat(gp.axes[this.hatIndex] ?? NaN);
        const btns = [Btn.Up, Btn.Down, Btn.Left, Btn.Right] as const;
        btns.forEach((b, i) => {
          if (!dirs[i]) return;
          this.values[b] = 1;
          bits |= 1 << b;
        });
      }
    }
    this.pressedBits = bits;

    const axisMap = map?.axes ?? [0, 1, 2, 3];
    for (let a = 0; a < 4; a++) this.axes[a] = gp.axes[axisMap[a]!] ?? 0;
  }


  held(b: Btn): boolean {
    return (this.pressedBits & (1 << b)) !== 0;
  }

  justPressed(b: Btn): boolean {
    return (this.pressedBits & (1 << b)) !== 0 && (this.prevBits & (1 << b)) === 0;
  }

  /** Any button went down this frame. */
  anyJustPressed(): boolean {
    return (this.pressedBits & ~this.prevBits) !== 0;
  }

  /** Bitfield of held canonical buttons. */
  get heldBits(): number {
    return this.pressedBits;
  }

  stick(which: 'left' | 'right'): { x: number; y: number } {
    return which === 'left'
      ? { x: this.axes[Axis.LX]!, y: this.axes[Axis.LY]! }
      : { x: this.axes[Axis.RX]!, y: this.axes[Axis.RY]! };
  }

  /** Fire a rumble effect if the pad supports it. Silently does nothing otherwise. */
  rumble(strong: number, weak: number, durationMs: number): void {
    const act = this.source.vibrationActuator as
      | { playEffect?: (type: string, params: object) => Promise<unknown> }
      | null
      | undefined;
    act?.playEffect?.('dual-rumble', { duration: durationMs, strongMagnitude: strong, weakMagnitude: weak }).catch(() => {});
  }
}

export type PadEvent = { type: 'connected' | 'disconnected'; pad: PadState };

/**
 * Polls the Gamepad API once per frame. Pads are keyed by Gamepad.index, which
 * browsers keep stable while a pad stays connected; slot binding (slots.ts)
 * deals with reconnects.
 */
export class GamepadManager {
  readonly pads = new Map<number, PadState>();
  private listeners: ((e: PadEvent) => void)[] = [];

  constructor(private readonly source: () => readonly (GamepadLike | null)[] = defaultSource) {}

  onChange(fn: (e: PadEvent) => void): void {
    this.listeners.push(fn);
  }

  poll(): void {
    const seen = new Set<number>();
    for (const gp of this.source()) {
      if (!gp || !gp.connected) continue;
      seen.add(gp.index);
      let pad = this.pads.get(gp.index);
      if (pad && pad.id !== gp.id) {
        // A different device took this index.
        this.remove(gp.index);
        pad = undefined;
      }
      if (!pad) {
        pad = new PadState(gp);
        this.pads.set(gp.index, pad);
        this.emit({ type: 'connected', pad });
      }
      pad.update(gp);
    }
    for (const index of [...this.pads.keys()]) if (!seen.has(index)) this.remove(index);
  }

  private remove(index: number): void {
    const pad = this.pads.get(index);
    if (!pad) return;
    pad.connected = false;
    this.pads.delete(index);
    this.emit({ type: 'disconnected', pad });
  }

  private emit(e: PadEvent): void {
    for (const fn of this.listeners) fn(e);
  }
}

function defaultSource(): readonly (GamepadLike | null)[] {
  return typeof navigator !== 'undefined' && navigator.getGamepads ? navigator.getGamepads() : [];
}
