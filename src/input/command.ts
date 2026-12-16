/**
 * The only thing the simulation knows about input (PLAN.md §2.1). One command
 * per player per sim tick. Plain data so it can be recorded, replayed and later
 * sent over the network.
 */
export const Act = {
  Jump: 1 << 0,
  Crouch: 1 << 1,
  /** Edge toggles sprint (controller L3 style). */
  Sprint: 1 << 2,
  /** Sprint while held (keyboard Shift style). */
  SprintHold: 1 << 3,
  Fire: 1 << 4,
  Ads: 1 << 5,
  Reload: 1 << 6,
  Swap: 1 << 7,
  Melee: 1 << 8,
  Ping: 1 << 9,
  Gadget: 1 << 10,
  Tactical: 1 << 11,
  Lethal: 1 << 12,
  /** Hold to revive or use (same button as reload on controllers). */
  Interact: 1 << 13,
} as const;

export interface PlayerCommand {
  /** Strafe, -1 (left) to 1 (right). */
  moveX: number;
  /** Forward, -1 (back) to 1 (forward). */
  moveY: number;
  /** Radians to turn this tick. Positive = turn left (three.js Y-up convention). */
  yawDelta: number;
  /** Radians to pitch this tick. Positive = look up. */
  pitchDelta: number;
  /** Bitfield of held Act flags. */
  actions: number;
  /** Player's ADS look-speed setting (multiplies the weapon's own ADS slowdown). */
  adsLook: number;
  /** Aim assist strength, 0 (off) to 2. Controllers only; always 0 for mouse. */
  aimAssist: number;
}

export const EMPTY_COMMAND: Readonly<PlayerCommand> = Object.freeze({
  moveX: 0,
  moveY: 0,
  yawDelta: 0,
  pitchDelta: 0,
  actions: 0,
  adsLook: 1,
  aimAssist: 0,
});

export function has(cmd: PlayerCommand, act: number): boolean {
  return (cmd.actions & act) !== 0;
}

/** Act went from up to down between two commands. */
export function pressed(cmd: PlayerCommand, prev: PlayerCommand, act: number): boolean {
  return (cmd.actions & act) !== 0 && (prev.actions & act) === 0;
}
