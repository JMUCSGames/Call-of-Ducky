/**
 * Gamepad-navigable menus for the TV (PLAN.md §9): a list of items, D-pad or
 * stick up/down to move, left/right to change a value, A to activate, B to go back.
 * The model is plain data so it can be tested without a DOM.
 */

/** One frame of menu input from one player. */
export interface MenuNav {
  /** -1 up, 1 down. */
  dy: number;
  /** -1 left, 1 right. */
  dx: number;
  ok: boolean;
  back: boolean;
}

export const NO_NAV: MenuNav = { dy: 0, dx: 0, ok: false, back: false };

export interface MenuItem {
  label: string;
  /** Shown on the right; a value item shows ◀ ▶ around it. */
  value?: () => string;
  /** Left/right (and A, for toggles and lists). */
  change?: (dir: number) => void;
  /** A. */
  activate?: () => void;
  /** A heading above this item. */
  section?: string;
  /** Extra line under the menu while this item is selected. */
  hint?: string;
}

export type MenuResult = 'moved' | 'changed' | 'activated' | 'back' | null;

export class Menu {
  cursor = 0;

  constructor(
    public title: string,
    public items: MenuItem[],
  ) {}

  get current(): MenuItem | undefined {
    return this.items[this.cursor];
  }

  /** Apply one frame of input. Returns what happened (for sounds and closing). */
  nav(n: MenuNav): MenuResult {
    if (n.back) return 'back';
    const count = this.items.length;
    if (count === 0) return null;
    if (n.dy) {
      this.cursor = (this.cursor + Math.sign(n.dy) + count) % count;
      return 'moved';
    }
    const item = this.items[this.cursor]!;
    if (n.dx && item.change) {
      item.change(Math.sign(n.dx));
      return 'changed';
    }
    if (n.ok) {
      if (item.activate) {
        item.activate();
        return 'activated';
      }
      if (item.change) {
        item.change(1);
        return 'changed';
      }
    }
    return null;
  }
}

/** Step a number within [lo, hi], rounded to the step (avoids 0.30000000000000004). */
export function stepValue(v: number, dir: number, step: number, lo: number, hi: number): number {
  const next = Math.round((v + dir * step) / step) * step;
  return Math.min(hi, Math.max(lo, Number(next.toFixed(6))));
}

/**
 * Turns "held" directions into menu steps: one step on press, then repeats
 * after a delay while held (for sliders and long lists).
 */
export class NavRepeat {
  private dir = 0;
  private since = 0;
  private last = 0;

  constructor(
    private readonly delay = 0.4,
    private readonly interval = 0.11,
  ) {}

  /** `held` is the direction held now (-1, 0, 1); `now` in seconds. Returns a step or 0. */
  update(held: number, now: number): number {
    if (held !== this.dir) {
      this.dir = held;
      this.since = now;
      this.last = now;
      return held;
    }
    if (held === 0 || now - this.since < this.delay || now - this.last < this.interval) return 0;
    this.last = now;
    return held;
  }
}
