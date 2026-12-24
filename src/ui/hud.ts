import type { Rect } from '../render/layout';

/** Seconds a damage-direction arc stays up. */
const HURT_TIME = 1.4;

export interface HudMarker {
  /** Position in the viewport, 0..1 from the top-left. */
  x: number;
  y: number;
  behind: boolean;
  kind: 'enemy' | 'location' | 'teammate' | 'downed' | 'ammo' | 'objective' | 'heat' | 'mine' | 'strike';
  color: string;
  label: string;
  /** Keep it on screen (pinned to the edge with an arrow) when it's off-screen. */
  clamp: boolean;
}

export interface HudPlayer {
  slot: number;
  rect: Rect;
  color: string;
  label: string;
  /** Player position and facing, for damage-direction arcs. */
  pos: { x: number; z: number };
  yaw: number;
  life: {
    /** Health 0..1. */
    hp: number;
    state: 'up' | 'downed' | 'dead';
    /** Seconds of bleed-out left while downed. */
    bleed: number;
    /** Being revived: progress 0..1 and by whom. */
    revive: number;
    reviver: string | null;
    /** Name of the teammate being watched while dead. */
    spectating: string | null;
    /** When a player who bled out comes back ("NEXT WAVE"). */
    returns: string;
  } | null;
  /** Hold-to-use prompt (HTML) and progress 0..1. */
  interact: { html: string; progress: number } | null;
  markers: HudMarker[];
  /** Small caps mission line under the health bar (waves, mission clock), or null. */
  mission: string | null;
  /** Current objective for this player (HTML: glyphs in <b>), or null. */
  objective: string | null;
  /** Radio line across the top of the view, or null. */
  radio: string | null;
  /** Centered banner text (e.g. "Controller disconnected"), or null. */
  banner: string | null;
  /** Flashing full-view alert (a controller problem they just ran into), or null. */
  alert?: string | null;
  /** Flying the recon drone: thermal overlay and status line (HTML). */
  drone: string | null;
  /** Hacking minigame state, while uploading. */
  hack: {
    /** Glyph of the button asked for this beat. */
    button: string;
    /** 0..1 through the beat (1 = press now). */
    beat: number;
    hits: number;
    needed: number;
    /** Result flash, fading out. */
    last: 'hit' | 'miss' | null;
    stop: string;
  } | null;
  /** Rangefinder readout (HTML) while aiming it, or null. */
  rangefinder: string | null;
  weapon: {
    name: string;
    /** In a vehicle: replaces the ammo count (heat, reload, speed). */
    countText?: string;
    /** No crosshair (driving a jeep). */
    noCross?: boolean;
    mag: number;
    magSize: number;
    reserve: number;
    grenades: number;
    /** Healing bombs carried (omitted in vehicles). */
    healBombs?: number;
    /** Building mode: bricks carried. */
    bricks?: number;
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
    /** Long-range scope: pixels per milliradian for the holdover marks (0 = plain crosshair). */
    milPx: number;
    /** A tool, not a gun: no ammo count. */
    tool: boolean;
  } | null;
}

interface ViewEls {
  root: HTMLDivElement;
  tag: HTMLDivElement;
  banner: HTMLDivElement;
  alert: HTMLDivElement;
  cross: HTMLDivElement;
  hit: HTMLDivElement;
  scope: HTMLDivElement;
  mils: HTMLDivElement;
  drone: HTMLDivElement;
  hack: HTMLDivElement;
  rf: HTMLDivElement;
  ammo: HTMLDivElement;
  weaponName: HTMLDivElement;
  count: HTMLDivElement;
  frags: HTMLDivElement;
  inv: HTMLDivElement;
  reloadBar: HTMLDivElement;
  prompt: HTMLDivElement;
  hitLeft: number;
  vignette: HTMLDivElement;
  health: HTMLDivElement;
  dmg: HTMLDivElement;
  markers: HTMLDivElement;
  interact: HTMLDivElement;
  interactText: HTMLDivElement;
  status: HTMLDivElement;
  mission: HTMLDivElement;
  objective: HTMLDivElement;
  radio: HTMLDivElement;
  /** Recent hits: where from (world x/z) and how long left to show. */
  hurts: { x: number; z: number; left: number }[];
  hurtFlash: number;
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

  /** Took damage from a world position: red arc pointing at it, and a flash. */
  hurt(slot: number, from: { x: number; z: number }, amount: number): void {
    const e = this.el.get(slot);
    if (!e) return;
    const same = e.hurts.find((h) => Math.hypot(h.x - from.x, h.z - from.z) < 2);
    if (same) same.left = HURT_TIME;
    else e.hurts.push({ x: from.x, z: from.z, left: HURT_TIME });
    if (e.hurts.length > 6) e.hurts.shift();
    e.hurtFlash = Math.min(0.5, e.hurtFlash + amount / 60);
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
      setText(e.tag.firstElementChild as HTMLElement, p.label);
      setText(e.banner, p.banner ?? '');
      e.banner.style.display = p.banner && !p.alert ? 'block' : 'none';
      setText(e.alert, p.alert ?? '');
      e.alert.style.display = p.alert ? 'flex' : 'none';

      e.hitLeft = Math.max(0, e.hitLeft - dt);
      e.hit.style.opacity = e.hitLeft > 0 ? '1' : '0';
      setText(e.mission, p.mission ?? '');
      e.mission.style.display = p.mission ? 'block' : 'none';
      const obj = p.objective ?? '';
      if (e.objective.innerHTML !== obj) {
        e.objective.innerHTML = obj;
        // Restart the "new objective" flash.
        e.objective.classList.remove('new');
        void e.objective.offsetWidth;
        if (obj) e.objective.classList.add('new');
      }
      e.objective.style.display = obj ? 'block' : 'none';
      setText(e.radio, p.radio ?? '');
      e.radio.style.display = p.radio ? 'block' : 'none';
      this.updateLife(e, p, dt);
      this.updateMarkers(e, p.markers);
      e.root.classList.toggle('flying', !!p.drone);
      e.drone.style.display = p.drone ? 'block' : 'none';
      if (p.drone && e.drone.innerHTML !== p.drone) e.drone.innerHTML = p.drone;
      this.updateHack(e, p.hack);
      e.rf.style.display = p.rangefinder ? 'block' : 'none';
      if (p.rangefinder && e.rf.innerHTML !== p.rangefinder) e.rf.innerHTML = p.rangefinder;
      e.interact.style.display = p.interact ? 'block' : 'none';
      if (p.interact) {
        if (e.interactText.innerHTML !== p.interact.html) e.interactText.innerHTML = p.interact.html;
        e.interact.style.setProperty('--p', String(p.interact.progress));
      }

      const w = p.life?.state === 'dead' ? null : p.weapon;
      e.ammo.style.display = w ? 'block' : 'none';
      e.cross.style.display = (w && !w.noCross) || p.drone ? 'block' : 'none';
      if (p.drone) {
        e.cross.style.setProperty('--gap', '10px');
        e.cross.style.opacity = '1';
      }
      if (!w) {
        e.scope.style.display = 'none';
        continue;
      }
      setText(e.weaponName, w.name);
      const reserve = w.infinite ? '∞' : String(w.reserve);
      setText(e.count, w.countText ?? (w.tool ? '' : `${w.mag} / ${reserve}`));
      const inv = w.inventory
        .map((g) => `<div class="${g.current ? 'cur' : ''}"><span>${g.current ? '▸ ' : ''}${g.name}</span><span class="m">${g.mode}</span><span class="a">${g.mode === 'TOOL' ? '' : `${g.mag}/${w.infinite ? '∞' : g.reserve}`}</span></div>`)
        .join('');
      if (e.inv.innerHTML !== inv) e.inv.innerHTML = inv;
      e.count.classList.toggle('low', w.countText ? w.countText.startsWith('OVERHEAT') : w.mag <= Math.ceil(w.magSize * 0.25));
      setText(e.frags, ('● '.repeat(w.grenades).trim() || '—') + (w.healBombs ? '  ' + '✚'.repeat(w.healBombs) : '') + (w.bricks !== undefined ? `  ▦ ${w.bricks}` : ''));
      e.reloadBar.style.display = w.reload >= 0 ? 'block' : 'none';
      e.reloadBar.style.setProperty('--p', String(Math.max(0, w.reload)));

      const hasReserve = w.infinite || w.reserve > 0;
      const prompt =
        w.reload >= 0 || w.countText !== undefined ? '' : w.mag === 0 && !hasReserve ? 'NO AMMO · SWAP (Y)' : w.mag <= Math.ceil(w.magSize * 0.25) && hasReserve ? 'RELOAD' : '';
      setText(e.prompt, prompt);

      // Crosshair: four ticks pushed out by the spread; fades out while aiming.
      e.cross.style.setProperty('--gap', `${Math.min(120, 4 + w.spreadPx).toFixed(1)}px`);
      e.cross.style.opacity = String(Math.max(0, 1 - w.ads * 1.6));
      e.scope.style.display = w.scoped ? 'block' : 'none';
      e.mils.style.display = w.scoped && w.milPx > 0 ? 'block' : 'none';
      if (w.milPx > 0) e.mils.style.setProperty('--mil', `${w.milPx.toFixed(2)}px`);
    }
  }

  /** The upload minigame: the button for this beat, a ring closing in on the beat, progress. */
  private updateHack(e: ViewEls, h: HudPlayer['hack']): void {
    e.hack.style.display = h ? 'block' : 'none';
    e.root.classList.toggle('hacking', !!h);
    if (!h) return;
    if (!e.hack.firstElementChild) e.hack.innerHTML = '<div class="beat"><i class="ring"></i><b class="btn"></b></div><div class="bar"></div><small></small>';
    const btn = e.hack.querySelector('.btn') as HTMLElement;
    setText(btn, h.button);
    // Ring shrinks from 2.6× to the button's size as the beat arrives.
    (e.hack.querySelector('.ring') as HTMLElement).style.transform = `scale(${(1 + 1.6 * (1 - Math.min(1, h.beat))).toFixed(3)})`;
    e.hack.querySelector('.bar')!.setAttribute('style', `--p:${(h.hits / h.needed).toFixed(3)}`);
    setText(e.hack.querySelector('small') as HTMLElement, `UPLOAD ${h.hits}/${h.needed} · ${h.stop} to stop`);
    e.hack.classList.toggle('hit', h.last === 'hit');
    e.hack.classList.toggle('miss', h.last === 'miss');
  }

  private updateLife(e: ViewEls, p: HudPlayer, dt: number): void {
    const life = p.life;
    const hp = life ? life.hp : 1;
    e.health.style.display = life ? 'block' : 'none';
    e.health.style.setProperty('--hp', hp.toFixed(3));
    e.health.classList.toggle('low', hp < 0.35);

    // Red edges: grow as health drops, flash on each hit, solid while downed.
    e.hurtFlash = Math.max(0, e.hurtFlash - dt * 1.5);
    const base = !life || life.state === 'dead' ? 0 : life.state === 'downed' ? 0.8 : Math.pow(1 - hp, 1.6) * 0.8;
    e.vignette.style.opacity = Math.min(1, base + e.hurtFlash).toFixed(3);

    // Damage arcs, re-aimed every frame as you turn.
    e.hurts = e.hurts.filter((h) => (h.left -= dt) > 0);
    while (e.dmg.children.length < e.hurts.length) e.dmg.append(div('arc'));
    const fx = -Math.sin(p.yaw);
    const fz = -Math.cos(p.yaw);
    Array.from(e.dmg.children as HTMLCollectionOf<HTMLElement>).forEach((arc, i) => {
      const h = e.hurts[i];
      arc.style.display = h ? 'block' : 'none';
      if (!h) return;
      const dx = h.x - p.pos.x;
      const dz = h.z - p.pos.z;
      const ahead = dx * fx + dz * fz;
      const right = dx * -fz + dz * fx;
      const deg = (Math.atan2(right, ahead) * 180) / Math.PI;
      arc.style.transform = `translate(-50%, -50%) rotate(${deg.toFixed(1)}deg)`;
      arc.style.opacity = Math.min(1, h.left / (HURT_TIME * 0.5)).toFixed(2);
    });

    let status = '';
    if (life?.state === 'downed') {
      status = life.reviver
        ? `<b>${life.reviver}</b> is reviving you<div class="bar" style="--p:${life.revive.toFixed(3)}"></div>`
        : `DOWNED · ${Math.ceil(life.bleed)}s<small>Crawl to cover · a teammate can revive you</small>`;
    } else if (life?.state === 'dead') {
      status = `OUT UNTIL ${life.spectating ? `<small>Watching ${life.spectating}</small>` : ''}`;
    }
    if (e.status.innerHTML !== status) e.status.innerHTML = status;
    e.status.style.display = status ? 'block' : 'none';
    e.status.classList.toggle('downed', life?.state === 'downed');
  }

  /** World markers: pings, teammates, downed teammates, the ammo crate. */
  private updateMarkers(e: ViewEls, markers: HudMarker[]): void {
    while (e.markers.children.length < markers.length) {
      const m = div('hud-marker');
      m.innerHTML = '<b class="arrow"></b><i class="icon"></i><span class="label"></span>';
      e.markers.append(m);
    }
    Array.from(e.markers.children as HTMLCollectionOf<HTMLElement>).forEach((el, i) => {
      const m = markers[i];
      if (!m) {
        el.style.display = 'none';
        return;
      }
      let { x, y } = m;
      const off = m.behind || x < 0.04 || x > 0.96 || y < 0.07 || y > 0.93;
      if (off && !m.clamp) {
        el.style.display = 'none';
        return;
      }
      let arrow = 0;
      if (off) {
        // Pin to the edge, along the direction from the center.
        let dx = x - 0.5;
        let dy = y - 0.5;
        if (Math.abs(dx) + Math.abs(dy) < 1e-3) dy = 1;
        const k = Math.min(0.44 / Math.max(1e-4, Math.abs(dx)), 0.4 / Math.max(1e-4, Math.abs(dy)));
        x = 0.5 + dx * k;
        y = 0.5 + dy * k;
        arrow = (Math.atan2(dy, dx) * 180) / Math.PI;
      }
      el.style.display = 'flex';
      const cls = `hud-marker ${m.kind}${off ? ' off' : ''}`;
      if (el.className !== cls) el.className = cls;
      el.style.left = `${(x * 100).toFixed(2)}%`;
      el.style.top = `${(y * 100).toFixed(2)}%`;
      el.style.setProperty('--c', m.color);
      (el.firstElementChild as HTMLElement).style.transform = `rotate(${arrow.toFixed(0)}deg)`;
      setText(el.lastElementChild as HTMLElement, m.label);
    });
  }

  setVisible(v: boolean): void {
    this.root.style.display = v ? 'block' : 'none';
  }

  private create(): ViewEls {
    const root = div('hud-view');
    const scope = div('hud-scope');
    const mils = div('hud-mils');
    mils.innerHTML = '<i class="h"></i><i class="v"></i>';
    scope.append(mils);
    const drone = div('hud-drone');
    const hack = div('hud-hack');
    const rf = div('hud-rf');
    const tag = div('hud-tag');
    const cross = div('hud-cross');
    cross.innerHTML = '<i class="t"></i><i class="b"></i><i class="l"></i><i class="r"></i><i class="c"></i>';
    const hit = div('hud-hit');
    hit.innerHTML = '<i></i><i></i><i></i><i></i>';
    const banner = div('hud-banner');
    const alert = div('hud-alert');
    const prompt = div('hud-prompt');
    const ammo = div('hud-ammo');
    const weaponName = div('name');
    const count = div('count');
    const frags = div('frags');
    const reloadBar = div('reload');
    const inv = div('inv');
    ammo.append(weaponName, count, reloadBar, frags, inv);
    const vignette = div('hud-vignette');
    const health = div('hud-health');
    health.innerHTML = '<i></i>';
    const dmg = div('hud-dmg');
    const markers = div('hud-markers');
    const interact = div('hud-interact');
    const interactText = div('t');
    interact.append(interactText, div('bar'));
    const status = div('hud-status');
    const mission = div('hud-mission');
    const objective = div('hud-objective');
    const radio = div('hud-radio');
    tag.append(document.createElement('span'), health, mission, objective);
    root.append(vignette, scope, drone, markers, dmg, tag, radio, cross, hit, prompt, interact, status, banner, ammo, hack, rf, alert);
    this.root.append(root);
    return {
      root, tag, banner, alert, cross, hit, scope, mils, drone, hack, rf, ammo, weaponName, count, frags, inv, reloadBar, prompt, hitLeft: 0,
      vignette, health, dmg, markers, interact, interactText, status, mission, objective, radio, hurts: [], hurtFlash: 0,
    };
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
