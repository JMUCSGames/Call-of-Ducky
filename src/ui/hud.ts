import type { Rect } from '../render/layout';

export interface HudPlayer {
  slot: number;
  rect: Rect;
  color: string;
  label: string;
  /** Centered banner text (e.g. "Controller disconnected"), or null. */
  banner: string | null;
}

/**
 * Per-viewport DOM HUD (PLAN.md §3): colored border, player tag, crosshair and a
 * banner. Labels stay inside the TV title-safe area.
 */
export class Hud {
  private readonly el = new Map<number, { root: HTMLDivElement; tag: HTMLDivElement; banner: HTMLDivElement }>();
  /** Title-safe inset, as a fraction of the screen (5% default; adjustable for overscan). */
  safeArea = 0.05;

  constructor(private readonly root: HTMLElement) {}

  update(players: HudPlayer[]): void {
    const keep = new Set(players.map((p) => p.slot));
    for (const [slot, e] of this.el) {
      if (!keep.has(slot)) {
        e.root.remove();
        this.el.delete(slot);
      }
    }
    for (const p of players) {
      let e = this.el.get(p.slot);
      if (!e) {
        e = this.create();
        this.el.set(p.slot, e);
      }
      const { root, tag, banner } = e;
      Object.assign(root.style, {
        left: pct(p.rect.x),
        top: pct(p.rect.y),
        width: pct(p.rect.w),
        height: pct(p.rect.h),
        borderColor: p.color,
      });
      root.style.setProperty('--player-color', p.color);
      // Inset the tag only on edges that touch the screen edge (that's where overscan bites).
      const sx = this.safeArea * 100;
      tag.style.left = p.rect.x === 0 ? `${sx}vw` : '1.2vw';
      tag.style.top = p.rect.y === 0 ? `${sx}vh` : '1.2vh';
      tag.textContent = p.label;
      banner.textContent = p.banner ?? '';
      banner.style.display = p.banner ? 'block' : 'none';
    }
  }

  setVisible(v: boolean): void {
    this.root.style.display = v ? 'block' : 'none';
  }

  private create() {
    const root = div('hud-view');
    const tag = div('hud-tag');
    const cross = div('hud-crosshair');
    const banner = div('hud-banner');
    root.append(tag, cross, banner);
    this.root.append(root);
    return { root, tag, banner };
  }
}

function div(className: string): HTMLDivElement {
  const d = document.createElement('div');
  d.className = className;
  return d;
}

function pct(v: number): string {
  return `${v * 100}%`;
}
