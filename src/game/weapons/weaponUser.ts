import { FRAG, LOADOUT_SIZE, MELEE, WEAPONS, type Loadout, type WeaponDef, type WeaponId } from '../../content/weapons';
import type { Rng } from '../../core/rng';
import { Act, has, pressed, type PlayerCommand } from '../../input/command';
import type { SimEvent } from '../events';
import type { MotorState, Vec3 } from '../player/motor';
import { MOVE } from '../player/motor';
import { spreadDir, viewDir } from './ballistics';

const DEG = Math.PI / 180;
/** Time after sprinting before you can fire. */
const SPRINT_OUT = 0.12;

/** What the weapon system needs from the world. Implemented by Sim. */
export interface WeaponWorld {
  readonly rng: Rng;
  emit(e: SimEvent): void;
  /** Fire `pellets` rays from `origin`; returns nothing, emits events. */
  fireShot(slot: number, def: WeaponDef, origin: Vec3, dirs: Vec3[], tracer: boolean): void;
  melee(slot: number, origin: Vec3, dir: Vec3): boolean;
  throwGrenade(slot: number, origin: Vec3, dir: Vec3): void;
  /** Pull the trigger on a tool (the rangefinder marks what you look at). */
  useTool(slot: number, origin: Vec3, dir: Vec3): void;
}

interface Ammo {
  mag: number;
  reserve: number;
}

/**
 * One player's weapons: three-gun loadout (Y cycles), ammo, fire modes, ADS, reload, swap,
 * recoil, melee and frags. Plain state + a fixed-step update.
 */
export class WeaponUser {
  readonly loadout: Loadout;
  readonly ammo: Ammo[];
  /** Index into the loadout. */
  current = 0;
  /** Seconds until the next shot is allowed. */
  cooldown = 0;
  /** Reload time remaining (0 = not reloading) and total, for the view. */
  reloadLeft = 0;
  reloadTotal = 0;
  swapLeft = 0;
  swapTotal = 0;
  /** 0 = hip, 1 = fully aimed. */
  ads = 0;
  /** Extra spread from sustained fire, degrees. */
  bloom = 0;
  /** Recoverable recoil offset added to the view, radians. */
  recoilPitch = 0;
  recoilYaw = 0;
  /** Seconds since the last shot (drives recoil recovery). */
  sinceShot = 99;
  sprintOut = 0;
  meleeLeft = 0;
  grenades: number = FRAG.count;
  grenadeLeft = 0;
  /** Count of shots fired (tracer cadence). */
  shots = 0;
  /** Practice range: reloads never use up reserve ammo. */
  infiniteReserve = false;
  /** Recruit: the whole recoil kick settles back, starting right after each shot. */
  steadyAim = false;
  /** Read by the motor next tick. */
  blocksSprint = false;
  moveMult = 1;

  constructor(
    readonly slot: number,
    loadout: Loadout,
  ) {
    this.loadout = loadout;
    this.ammo = loadout.map(ammoFor);
  }

  get def(): WeaponDef {
    return WEAPONS[this.loadout[this.current]!];
  }

  get mag(): Ammo {
    return this.ammo[this.current]!;
  }

  get reloading(): boolean {
    return this.reloadLeft > 0;
  }

  /** Current spread cone half-angle, degrees (also drives the crosshair). */
  spread(moving: number): number {
    const d = this.def;
    return d.hipSpread + (d.adsSpread - d.hipSpread) * this.ads + d.moveSpread * moving * (1 - this.ads * 0.7) + this.bloom;
  }

  step(cmd: PlayerCommand, prev: PlayerCommand, dt: number, m: MotorState, world: WeaponWorld): void {
    const d = this.def;
    this.cooldown = Math.max(0, this.cooldown - dt);
    this.meleeLeft = Math.max(0, this.meleeLeft - dt);
    this.grenadeLeft = Math.max(0, this.grenadeLeft - dt);
    this.sprintOut = m.sprinting ? SPRINT_OUT : Math.max(0, this.sprintOut - dt);
    this.sinceShot += dt;

    // Swap (Y) cycles through the loadout. Cancels a reload.
    if (this.swapLeft > 0) {
      this.swapLeft = Math.max(0, this.swapLeft - dt);
    } else if (pressed(cmd, prev, Act.Swap)) {
      this.current = (this.current + 1) % LOADOUT_SIZE;
      this.reloadLeft = 0;
      this.swapTotal = this.swapLeft = this.def.swapTime;
      this.bloom = 0;
      world.emit({ type: 'swap', slot: this.slot });
    }

    // Reload (X), finishing one in progress.
    if (this.reloadLeft > 0) {
      this.reloadLeft -= dt;
      if (this.reloadLeft <= 0) {
        this.reloadLeft = 0;
        const need = d.magSize - this.mag.mag;
        const take = this.infiniteReserve ? need : Math.min(need, this.mag.reserve);
        this.mag.mag += take;
        if (!this.infiniteReserve) this.mag.reserve -= take;
      }
    } else if (pressed(cmd, prev, Act.Reload)) {
      this.startReload(world);
    }

    const busy = this.swapLeft > 0 || this.meleeLeft > MELEE.cooldown - 0.35;

    // ADS (LT). Not while sprinting or swapping.
    const wantAds = has(cmd, Act.Ads) && !m.sprinting && this.swapLeft <= 0;
    this.ads = approach(this.ads, wantAds ? 1 : 0, dt / d.adsTime);

    // Melee (R3).
    if (pressed(cmd, prev, Act.Melee) && this.meleeLeft <= 0 && this.swapLeft <= 0) {
      this.reloadLeft = 0;
      this.meleeLeft = MELEE.cooldown;
      const hit = world.melee(this.slot, eyeOf(m), viewDir(m.yaw, m.pitch));
      world.emit({ type: 'melee', slot: this.slot, hit });
    }

    // Frag (RB).
    if (pressed(cmd, prev, Act.Lethal) && this.grenades > 0 && this.grenadeLeft <= 0 && !busy) {
      this.grenades--;
      this.grenadeLeft = FRAG.cooldown;
      world.throwGrenade(this.slot, eyeOf(m), viewDir(m.yaw + this.recoilYaw, m.pitch + this.recoilPitch));
      world.emit({ type: 'throw', slot: this.slot });
    }

    // Fire (RT).
    const trigger = d.fireMode === 'auto' ? has(cmd, Act.Fire) : pressed(cmd, prev, Act.Fire);
    const canFire = !busy && !this.reloading && this.sprintOut <= 0 && !m.sprinting && this.cooldown <= 0;
    if (trigger && canFire && d.tool) {
      this.cooldown = 60 / d.rpm;
      world.useTool(this.slot, eyeOf(m), viewDir(m.yaw, m.pitch));
    } else if (trigger && canFire) {
      if (this.mag.mag <= 0) {
        if (pressed(cmd, prev, Act.Fire)) world.emit({ type: 'dryFire', slot: this.slot });
        this.startReload(world);
      } else {
        this.fire(m, world);
      }
    }

    // Recoil recovery and bloom decay once you stop shooting (steady aim recovers all the time).
    const stopped = this.sinceShot > 60 / d.rpm + 0.05;
    if (stopped || this.steadyAim) {
      const k = Math.exp(-10 * dt);
      this.recoilPitch *= k;
      this.recoilYaw *= k;
    }
    if (stopped) {
      this.bloom = Math.max(0, this.bloom - d.maxBloom * 3 * dt);
    }

    this.blocksSprint = has(cmd, Act.Fire) || this.ads > 0.2;
    this.moveMult = d.moveMult + (d.adsMoveMult - d.moveMult) * this.ads;
  }

  /** Downed: switch straight to the sidearm (the semi-auto gun in the loadout). */
  forceSidearm(): void {
    const i = this.loadout.findIndex((id) => WEAPONS[id].fireMode === 'semi');
    if (i >= 0) this.current = i;
    this.reloadLeft = 0;
    this.swapLeft = 0;
    this.ads = 0;
    this.bloom = 0;
  }

  /** Any reserve or frags missing? */
  needsAmmo(): boolean {
    return this.grenades < FRAG.count || this.loadout.some((id, i) => !(WEAPONS[id] as WeaponDef).tool && this.ammo[i]!.reserve < WEAPONS[id].reserve);
  }

  /** Ammo crate / end of wave: reserves and frags back to full (magazines are left alone). */
  refill(): void {
    this.loadout.forEach((id, i) => (this.ammo[i]!.reserve = Math.max(this.ammo[i]!.reserve, WEAPONS[id].reserve)));
    this.grenades = FRAG.count;
  }

  private startReload(world: WeaponWorld): void {
    if (this.reloading || this.swapLeft > 0) return;
    const d = this.def;
    if (d.tool) return;
    if (this.mag.mag >= d.magSize || (this.mag.reserve <= 0 && !this.infiniteReserve)) return;
    const empty = this.mag.mag === 0;
    this.reloadTotal = this.reloadLeft = empty ? d.reloadEmptyTime : d.reloadTime;
    world.emit({ type: 'reload', slot: this.slot, empty });
  }

  private fire(m: MotorState, world: WeaponWorld): void {
    const d = this.def;
    const moving = Math.min(1, Math.hypot(m.vel.x, m.vel.z) / MOVE.walkSpeed);
    const spread = this.spread(moving);
    const yaw = m.yaw + this.recoilYaw;
    const pitch = m.pitch + this.recoilPitch;
    const dirs: Vec3[] = [];
    for (let i = 0; i < d.pellets; i++) dirs.push(spreadDir(yaw, pitch, spread, world.rng));

    this.shots++;
    const tracer = d.fireMode !== 'auto' || this.shots % 2 === 1;
    world.fireShot(this.slot, d, eyeOf(m), dirs, tracer);

    this.mag.mag--;
    this.cooldown = 60 / d.rpm;
    this.sinceShot = 0;
    this.bloom = Math.min(d.maxBloom, this.bloom + d.bloomPerShot);

    // Recoil: ADS steadies it. The recoverable part rides on top of the view and
    // settles back; the rest moves your aim for real (you pull down to compensate).
    // With steady aim all of it is recoverable.
    const recovery = this.steadyAim ? 1 : d.recoil.recovery;
    const steady = 1 - 0.35 * this.ads;
    const kick = d.recoil.pitch * DEG * steady;
    const side = (world.rng.next() * 2 - 1) * d.recoil.yaw * DEG * steady;
    this.recoilPitch += kick * recovery;
    this.recoilYaw += side * recovery;
    m.pitch += kick * (1 - recovery);
    m.yaw += side * (1 - recovery);
  }
}

export function eyeOf(m: MotorState): Vec3 {
  return { x: m.pos.x, y: m.pos.y + m.eyeHeight, z: m.pos.z };
}

function ammoFor(id: WeaponId): Ammo {
  const w = WEAPONS[id];
  return { mag: w.magSize, reserve: w.reserve };
}

function approach(v: number, target: number, step: number): number {
  return v < target ? Math.min(v + step, target) : Math.max(v - step, target);
}
