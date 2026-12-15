import type { Rect } from '../render/layout';

export interface HudPlayer {
  slot: number;
  rect: Rect;
  color: string;
  label: string;
  /** Centered banner text (e.g. "Controller disconnected"), or null. */
  banner: string | null;
  weapon: {
    name: string;
    mag: number;
    magSize: number;
    reserve: number;
    grenades: number;
    /** 0–1 reload progress, or -1. */
    reload: number;
    /** Crosshair gap in CSS pixels. */
    spreadPx: number;
    /** Reserve never runs out (practice range). */
    infinite: boolean;
    /** All carried guns, in swap order. */
    inventory: { name: string; mode: string; mag: number; reserve: number; current: boolean }[];
    ads: number;
    scoped: boolean;
  } | null;
}

interface ViewEls {
  root: HTMLDivElement;
  tag: HTMLDivElement;
  banner: HTMLDivElement;
  cross: HTMLDivElement;
  hit: HTMLDivElement;
  scope: HTMLDivElement;
  ammo: HTMLDivElement;
  weaponName: HTMLDivElement;
  count: HTMLDivElement;
  frags: HTMLDivElement;
  inv: HTMLDivElement;
  reloadBar: HTMLDivElement;
  prompt: HTMLDivElement;
  hitLeft: number;
}

/**
 * Per-viewport DOM HUD (PLAN.md §3): colored border, player tag, dynamic
 * crosshair, hitmarker, ammo, frags, reload prompt, scope overlay. Text stays
 * inside the TV title-safe area.
 */
export class Hud {
  private readonly el = new Map<number, ViewEls>();
  /** Title-safe inset, as a fraction of the screen (5% default; adjustable for overscan). */
  safeArea = 0.05;

  constructor(private readonly root: HTMLElement) {}

  /** Flash the hitmarker for a player. */
  hitmarker(slot: number, kill: boolean, head: boolean): void {
    const e = this.el.get(slot);
    if (!e) return;
    e.hitLeft = kill ? 0.3 : 0.15;
    e.hit.classList.toggle('kill', kill);
    e.hit.classList.toggle('head', head);
  }

  update(players: HudPlayer[], dt: number): void {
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
      const r = p.rect;
      Object.assign(e.root.style, { left: pct(r.x), top: pct(r.y), width: pct(r.w), height: pct(r.h), borderColor: p.color });
      e.root.style.setProperty('--player-color', p.color);

      // Inset text only on edges that touch the screen edge (that's where overscan bites).
      const sx = this.safeArea * 100;
      e.tag.style.left = r.x === 0 ? `${sx}vw` : '1.2vw';
      e.tag.style.top = r.y === 0 ? `${sx}vh` : '1.2vh';
      e.ammo.style.right = r.x + r.w >= 1 ? `${sx}vw` : '1.2vw';
      e.ammo.style.bottom = r.y + r.h >= 1 ? `${sx}vh` : '1.2vh';
      setText(e.tag, p.label);
      setText(e.banner, p.banner ?? '');
      e.banner.style.display = p.banner ? 'block' : 'none';

      e.hitLeft = Math.max(0, e.hitLeft - dt);
      e.hit.style.opacity = e.hitLeft > 0 ? '1' : '0';

      const w = p.weapon;
      e.ammo.style.display = w ? 'block' : 'none';
      if (!w) continue;
      setText(e.weaponName, w.name);
      const reserve = w.infinite ? '∞' : String(w.reserve);
      setText(e.count, `${w.mag} / ${reserve}`);
      const inv = w.inventory
        .map((g) => `<div class="${g.current ? 'cur' : ''}"><span>${g.current ? '▸ ' : ''}${g.name}</span><span class="m">${g.mode}</span><span class="a">${g.mag}/${w.infinite ? '∞' : g.reserve}</span></div>`)
        .join('');
      if (e.inv.innerHTML !== inv) e.inv.innerHTML = inv;
      e.count.classList.toggle('low', w.mag <= Math.ceil(w.magSize * 0.25));
      setText(e.frags, '● '.repeat(w.grenades).trim() || '—');
      e.reloadBar.style.display = w.reload >= 0 ? 'block' : 'none';
      e.reloadBar.style.setProperty('--p', String(Math.max(0, w.reload)));

      const hasReserve = w.infinite || w.reserve > 0;
      const prompt =
        w.reload >= 0 ? '' : w.mag === 0 && !hasReserve ? 'NO AMMO · SWAP (Y)' : w.mag <= Math.ceil(w.magSize * 0.25) && hasReserve ? 'RELOAD' : '';
      setText(e.prompt, prompt);

      // Crosshair: four ticks pushed out by the spread; fades out while aiming.
      e.cross.style.setProperty('--gap', `${Math.min(120, 4 + w.spreadPx).toFixed(1)}px`);
      e.cross.style.opacity = String(Math.max(0, 1 - w.ads * 1.6));
      e.scope.style.display = w.scoped ? 'block' : 'none';
    }
  }

  setVisible(v: boolean): void {
    this.root.style.display = v ? 'block' : 'none';
  }

  private create(): ViewEls {
    const root = div('hud-view');
    const scope = div('hud-scope');
    const tag = div('hud-tag');
    const cross = div('hud-cross');
    cross.innerHTML = '<i class="t"></i><i class="b"></i><i class="l"></i><i class="r"></i><i class="c"></i>';
    const hit = div('hud-hit');
    hit.innerHTML = '<i></i><i></i><i></i><i></i>';
    const banner = div('hud-banner');
    const prompt = div('hud-prompt');
    const ammo = div('hud-ammo');
    const weaponName = div('name');
    const count = div('count');
    const frags = div('frags');
    const reloadBar = div('reload');
    const inv = div('inv');
    ammo.append(weaponName, count, reloadBar, frags, inv);
    root.append(scope, tag, cross, hit, prompt, banner, ammo);
    this.root.append(root);
    return { root, tag, banner, cross, hit, scope, ammo, weaponName, count, frags, inv, reloadBar, prompt, hitLeft: 0 };
  }
}

function setText(el: HTMLElement, text: string): void {
  if (el.textContent !== text) el.textContent = text;
}

function div(className: string): HTMLDivElement {
  const d = document.createElement('div');
  d.className = className;
  return d;
}

function pct(v: number): string {
  return `${v * 100}%`;
}
