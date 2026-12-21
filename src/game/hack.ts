import type { Rng } from '../core/rng';
import { Act } from '../input/command';
import type { RoleId } from './mission/types';

/**
 * Uplink's hacking minigame: while uploading, the hacker can't move or shoot.
 * A beat comes round every `period` seconds, each asking for one face button.
 * The right button inside the timing window scores; a wrong or badly timed
 * press costs one. A beat that passes untouched costs nothing but time.
 */
export const HACK = {
  /** Face buttons in on-screen order: A, B, X, Y (keyboard Space, C, R, E). */
  buttons: [Act.Jump, Act.Crouch, Act.Reload, Act.Swap] as const,
  /** Seconds either side of the beat that count. */
  window: 0.22,
} as const;

export const HACK_MASK = HACK.buttons.reduce((a, b) => a | b, 0);

export interface Terminal {
  id: string;
  volume: string;
  /** Roles allowed to hack it. */
  roles: RoleId[];
  needed: number;
  period: number;
  hits: number;
  done: boolean;
  /** Who is hacking (-1 = nobody). */
  slot: number;
  /** Time in the current beat; the beat lands at `period`. */
  t: number;
  /** Index into HACK.buttons asked for this beat. */
  button: number;
  /** The current beat already scored or missed. */
  resolved: boolean;
  /** Last result and how long ago, for the HUD flash. */
  last: 'hit' | 'miss' | null;
  lastAge: number;
}

export function makeTerminal(id: string, volume: string, roles: RoleId[], needed: number, period: number): Terminal {
  return { id, volume, roles, needed, period, hits: 0, done: false, slot: -1, t: 0, button: 0, resolved: false, last: null, lastAge: 99 };
}

export function startHack(t: Terminal, slot: number, rng: Rng): void {
  t.slot = slot;
  t.t = 0;
  t.resolved = false;
  t.button = rng.int(0, HACK.buttons.length - 1);
}

/**
 * One tick of hacking. `pressedActs` are this tick's newly pressed actions.
 * Returns what happened, for events.
 */
export function stepHack(t: Terminal, pressedActs: number, dt: number, rng: Rng): 'hit' | 'miss' | 'done' | null {
  t.t += dt;
  t.lastAge += dt;
  let out: 'hit' | 'miss' | 'done' | null = null;
  const presses = pressedActs & HACK_MASK;
  if (presses && !t.resolved) {
    const inWindow = Math.abs(t.t - t.period) <= HACK.window;
    const right = (presses & HACK.buttons[t.button]!) !== 0 && (presses & ~HACK.buttons[t.button]!) === 0;
    t.resolved = true;
    t.lastAge = 0;
    if (inWindow && right) {
      t.hits++;
      t.last = 'hit';
      out = 'hit';
      if (t.hits >= t.needed) {
        t.done = true;
        return 'done';
      }
    } else {
      t.hits = Math.max(0, t.hits - 1);
      t.last = 'miss';
      out = 'miss';
    }
  }
  if (t.t >= t.period + HACK.window) {
    t.t -= t.period;
    t.resolved = false;
    t.button = rng.int(0, HACK.buttons.length - 1);
  }
  return out;
}
