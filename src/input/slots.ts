import type { GamepadManager, PadState } from './gamepadManager';
import { defaultInputSettings, type InputSettings } from './settings';
import { PadSource, type InputSource } from './sources';

export const MAX_PLAYERS = 4;

/** Okabe–Ito colorblind-safe palette (PLAN.md §8). */
export const PLAYER_COLORS = ['#56b4e9', '#e69f00', '#009e73', '#cc79a7'] as const;

export interface Slot {
  readonly index: number;
  readonly color: string;
  source: InputSource;
  settings: InputSettings;
}

/**
 * Up to four player slots. A slot is bound to an input source, not to a
 * Gamepad.index: when a pad disconnects the slot stays, and the next unbound pad
 * to press a button (preferring the same model) takes it over.
 */
export class PlayerSlots {
  readonly slots: (Slot | null)[] = new Array(MAX_PLAYERS).fill(null);

  get active(): Slot[] {
    return this.slots.filter((s): s is Slot => s !== null);
  }

  get count(): number {
    return this.active.length;
  }

  join(source: InputSource): Slot | null {
    const index = this.slots.indexOf(null);
    if (index < 0) return null;
    const slot: Slot = { index, color: PLAYER_COLORS[index]!, source, settings: defaultInputSettings() };
    this.slots[index] = slot;
    return slot;
  }

  leave(index: number): void {
    this.slots[index] = null;
  }

  /** Is this pad already driving a slot? */
  isBound(pad: PadState): boolean {
    return this.active.some((s) => s.source instanceof PadSource && s.source.pad === pad);
  }

  /** Slots whose controller is gone. */
  get disconnected(): Slot[] {
    return this.active.filter((s) => s.source instanceof PadSource && !s.source.connected);
  }

  /**
   * Hand disconnected slots to unbound pads that pressed a button this frame.
   * A pad of the same model as the lost one is preferred.
   */
  reclaim(pads: GamepadManager): Slot[] {
    const claimed: Slot[] = [];
    const lost = this.disconnected;
    if (lost.length === 0) return claimed;
    const candidates = [...pads.pads.values()].filter((p) => !this.isBound(p) && p.anyJustPressed());
    for (const pad of candidates) {
      const sameModel = lost.find((s) => (s.source as PadSource).pad?.id === pad.id);
      const slot = sameModel ?? lost[0];
      if (!slot) break;
      (slot.source as PadSource).pad = pad;
      lost.splice(lost.indexOf(slot), 1);
      claimed.push(slot);
    }
    return claimed;
  }
}
