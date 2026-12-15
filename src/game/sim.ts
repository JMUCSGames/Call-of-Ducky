import { DEFAULT_LOADOUTS, FRAG, MELEE, type Loadout, type WeaponDef } from '../content/weapons';
import { Rng } from '../core/rng';
import { Act, has, type PlayerCommand, EMPTY_COMMAND } from '../input/command';
import { RAPIER, createWorld } from '../world/physics';
import { anglesTo, assistBubble, findAssistTarget, frictionScale, rotationAssist, ASSIST, angleDiff, type AssistTarget } from './aimAssist';
import type { SimEvent } from './events';
import { Grenades } from './grenades';
import { PlayerMotor, type MotorState, type Vec3 } from './player/motor';
import { Dummy, RANGE_DUMMIES, type DummySpec } from './targets';
import { damageAt, explosionDamage } from './weapons/ballistics';
import { WeaponUser, eyeOf, type WeaponWorld } from './weapons/weaponUser';

export interface SimPlayer {
  slot: number;
  motor: PlayerMotor;
  weapons: WeaponUser;
  /** State at the end of the previous tick, for render interpolation. */
  prev: MotorState;
  prevCmd: PlayerCommand;
  /** ADS snap in progress toward this target. */
  snap: AssistTarget | null;
}

type HitRef = { kind: 'dummy'; dummy: Dummy; head: boolean } | { kind: 'player'; slot: number };

export interface SimOptions {
  seed?: number;
  /** Off by default; Hardmode turns it on (PLAN.md §5). */
  friendlyFire?: boolean;
  /** Reserve ammo never runs out (practice range, until resupply exists). */
  infiniteReserve?: boolean;
  dummies?: DummySpec[];
}

/**
 * The shared world simulation. Takes one command per player per tick and
 * advances everything by a fixed step. No rendering, DOM or wall-clock time.
 */
export class Sim implements WeaponWorld {
  readonly world: RAPIER.World;
  readonly rng: Rng;
  readonly players = new Map<number, SimPlayer>();
  readonly dummies: Dummy[] = [];
  readonly grenades: Grenades;
  /** Events from the last step. */
  readonly events: SimEvent[] = [];
  friendlyFire: boolean;
  infiniteReserve: boolean;
  tick = 0;
  private readonly hitRefs = new Map<number, HitRef>();

  constructor(opts: SimOptions = {}) {
    this.world = createWorld();
    this.rng = new Rng(opts.seed ?? 1);
    this.friendlyFire = opts.friendlyFire ?? false;
    this.infiniteReserve = opts.infiniteReserve ?? false;
    this.grenades = new Grenades(this.world);
    (opts.dummies ?? []).forEach((spec) => this.addDummy(spec));
  }

  static withRange(opts: SimOptions = {}): Sim {
    return new Sim({ infiniteReserve: true, ...opts, dummies: opts.dummies ?? RANGE_DUMMIES });
  }

  addDummy(spec: DummySpec): Dummy {
    const d = new Dummy(this.dummies.length, this.world, spec);
    this.dummies.push(d);
    this.hitRefs.set(d.bodyCollider.handle, { kind: 'dummy', dummy: d, head: false });
    this.hitRefs.set(d.headCollider.handle, { kind: 'dummy', dummy: d, head: true });
    return d;
  }

  addPlayer(slot: number, spawn: Vec3, yaw = 0, loadout?: Loadout): SimPlayer {
    this.removePlayer(slot);
    const motor = new PlayerMotor(this.world, spawn, yaw);
    const weapons = new WeaponUser(slot, loadout ?? DEFAULT_LOADOUTS[slot % DEFAULT_LOADOUTS.length]!);
    weapons.infiniteReserve = this.infiniteReserve;
    const p: SimPlayer = { slot, motor, weapons, prev: cloneState(motor.state), prevCmd: { ...EMPTY_COMMAND }, snap: null };
    this.players.set(slot, p);
    this.hitRefs.set(motor.collider.handle, { kind: 'player', slot });
    return p;
  }

  removePlayer(slot: number): void {
    const p = this.players.get(slot);
    if (!p) return;
    this.hitRefs.delete(p.motor.collider.handle);
    p.motor.dispose();
    this.players.delete(slot);
  }

  step(dt: number, commands: ReadonlyMap<number, PlayerCommand>): void {
    this.events.length = 0;
    for (const d of this.dummies) d.step(dt);

    for (const p of this.players.values()) {
      copyState(p.motor.state, p.prev);
      const cmd = commands.get(p.slot) ?? EMPTY_COMMAND;
      this.stepPlayer(p, cmd, dt);
      p.prevCmd = cmd;
    }

    for (const g of this.grenades.step(dt)) this.explode(g.owner, g.pos);

    // Moves kinematic bodies and grenades so next tick's queries see them.
    this.world.step();
    this.grenades.syncPositions();
    this.tick++;
  }

  private stepPlayer(p: SimPlayer, cmd: PlayerCommand, dt: number): void {
    const m = p.motor.state;
    const w = p.weapons;
    const level = cmd.aimAssist;
    const assist = level > 0;

    // Look sensitivity drops while aiming (weapon tuning × the player's setting).
    const adsLook = 1 + (w.def.adsLook * cmd.adsLook - 1) * w.ads;
    let yawDelta = cmd.yawDelta * adsLook;
    let pitchDelta = cmd.pitchDelta * adsLook;

    const eyeBefore = eyeOf(m);
    const targets = assist ? this.assistTargets() : [];
    const hit = assist
      ? findAssistTarget(eyeBefore, m.yaw, m.pitch, targets, w.ads, (t) => this.canSee(eyeBefore, t.center, p), assistBubble(level))
      : null;
    if (hit) {
      const f = frictionScale(hit, w.ads, level);
      yawDelta *= f;
      pitchDelta *= f;
    }

    p.motor.speedMult = w.moveMult;
    p.motor.sprintBlocked = w.blocksSprint;
    p.motor.step({ ...cmd, yawDelta, pitchDelta }, dt);

    if (hit) {
      const rot = rotationAssist(eyeBefore, eyeOf(m), hit, level);
      m.yaw += rot.yaw;
      m.pitch += rot.pitch;
    }

    // ADS snap: starting to aim near a target pulls toward it while ADS comes up.
    const adsStarting = has(cmd, Act.Ads) && !has(p.prevCmd, Act.Ads);
    if (assist && adsStarting) {
      const eye = eyeOf(m);
      const snap = findAssistTarget(eye, m.yaw, m.pitch, targets, 1, (t) => this.canSee(eye, t.center, p), snapScale(eye, targets) * assistBubble(level));
      p.snap = snap?.target ?? null;
    }
    if (!has(cmd, Act.Ads) || w.ads >= 1) p.snap = null;
    if (p.snap) {
      const a = anglesTo(eyeOf(m), p.snap.center);
      const pull = Math.min(0.5, ASSIST.snapPull * level);
      m.yaw += angleDiff(a.yaw, m.yaw) * pull;
      m.pitch += angleDiff(a.pitch, m.pitch) * pull;
    }

    w.step(cmd, p.prevCmd, dt, m, this);
  }

  private assistTargets(): AssistTarget[] {
    return this.dummies.filter((d) => d.alive).map((d) => ({ center: d.chest }));
  }

  /** Line of sight from `eye` to `point`, ignoring the viewer's own body. */
  private canSee(eye: Vec3, point: Vec3, viewer: SimPlayer): boolean {
    const dx = point.x - eye.x;
    const dy = point.y - eye.y;
    const dz = point.z - eye.z;
    const dist = Math.hypot(dx, dy, dz);
    const ray = new RAPIER.Ray(eye, { x: dx / dist, y: dy / dist, z: dz / dist });
    const hit = this.world.castRay(ray, dist, true, RAPIER.QueryFilterFlags.EXCLUDE_DYNAMIC, undefined, undefined, viewer.motor.body);
    if (!hit) return true;
    // Blocked only if something other than a target is in the way before the point.
    return this.hitRefs.get(hit.collider.handle)?.kind === 'dummy' || hit.timeOfImpact >= dist - 0.4;
  }

  // ---------------------------------------------------------------- WeaponWorld

  emit(e: SimEvent): void {
    this.events.push(e);
  }

  fireShot(slot: number, def: WeaponDef, origin: Vec3, dirs: Vec3[], tracer: boolean): void {
    const shooter = this.players.get(slot);
    let damage = 0;
    let head = false;
    let kill = false;
    let friendly = false;
    let any = false;
    const perTarget = new Map<Dummy, { amount: number; head: boolean; kill: boolean }>();

    dirs.forEach((dir, i) => {
      const ray = new RAPIER.Ray(origin, dir);
      const hit = this.world.castRayAndGetNormal(ray, def.range, true, RAPIER.QueryFilterFlags.EXCLUDE_DYNAMIC, undefined, undefined, shooter?.motor.body);
      const dist = hit ? hit.timeOfImpact : def.range;
      const end = { x: origin.x + dir.x * dist, y: origin.y + dir.y * dist, z: origin.z + dir.z * dist };
      const ref = hit ? this.hitRefs.get(hit.collider.handle) : undefined;
      // One tracer per shot (first pellet) keeps shotguns readable.
      this.emit({
        type: 'shot',
        slot,
        weapon: def.id,
        origin,
        end,
        hitNormal: hit ? { x: hit.normal.x, y: hit.normal.y, z: hit.normal.z } : null,
        tracer: tracer && i === 0,
        surface: !hit ? null : !ref ? 'world' : ref.kind === 'dummy' ? 'target' : 'player',
      });
      if (!ref) return;
      if (ref.kind === 'player') {
        friendly = true;
        any = true;
        // Player health arrives with M3; with friendly fire on, hits will count then.
        return;
      }
      const dmg = damageAt(dist, def) * (ref.head ? def.headMultiplier : 1);
      any = true;
      damage += dmg;
      head ||= ref.head;
      const killed = ref.dummy.damage(dmg);
      kill ||= killed;
      const t = perTarget.get(ref.dummy) ?? { amount: 0, head: false, kill: false };
      t.amount += dmg;
      t.head ||= ref.head;
      t.kill ||= killed;
      perTarget.set(ref.dummy, t);
    });

    for (const [d, t] of perTarget) this.emitDamage(slot, d, t.amount, t.head, t.kill);

    if (any) this.emit({ type: 'hit', slot, head, kill, damage, friendly: friendly && damage === 0 });
  }

  melee(slot: number, origin: Vec3, dir: Vec3): boolean {
    const shooter = this.players.get(slot);
    const hit = this.world.castRay(new RAPIER.Ray(origin, dir), MELEE.range, true, RAPIER.QueryFilterFlags.EXCLUDE_DYNAMIC, undefined, undefined, shooter?.motor.body);
    const ref = hit ? this.hitRefs.get(hit.collider.handle) : undefined;
    if (ref?.kind !== 'dummy') return !!hit;
    const kill = ref.dummy.damage(MELEE.damage);
    this.emitDamage(slot, ref.dummy, MELEE.damage, false, kill);
    this.emit({ type: 'hit', slot, head: false, kill, damage: MELEE.damage, friendly: false });
    return true;
  }

  private emitDamage(slot: number, d: Dummy, amount: number, head: boolean, kill: boolean): void {
    this.emit({ type: 'damage', slot, target: d.id, amount, health: Math.max(0, d.health), maxHealth: d.maxHealth, head, kill });
  }

  throwGrenade(slot: number, origin: Vec3, dir: Vec3): void {
    this.grenades.throw(slot, origin, dir);
  }

  private explode(owner: number, pos: Vec3): void {
    this.emit({ type: 'explosion', pos: { ...pos }, radius: FRAG.radius });
    let damage = 0;
    let kills = 0;
    for (const d of this.dummies) {
      if (!d.alive) continue;
      const c = d.chest;
      const dist = Math.hypot(c.x - pos.x, c.y - pos.y, c.z - pos.z);
      if (dist >= FRAG.radius || !this.explosionReaches(pos, c, d)) continue;
      const dmg = explosionDamage(dist, FRAG.radius, FRAG.innerRadius, FRAG.maxDamage);
      damage += dmg;
      const killed = d.damage(dmg);
      if (killed) kills++;
      this.emitDamage(owner, d, dmg, false, killed);
    }
    if (damage > 0) this.emit({ type: 'hit', slot: owner, head: false, kill: kills > 0, damage, friendly: false });
  }

  /** Walls block blast damage. */
  private explosionReaches(from: Vec3, to: Vec3, target: Dummy): boolean {
    const start = { x: from.x, y: from.y + 0.15, z: from.z };
    const dx = to.x - start.x;
    const dy = to.y - start.y;
    const dz = to.z - start.z;
    const dist = Math.hypot(dx, dy, dz);
    const hit = this.world.castRay(new RAPIER.Ray(start, { x: dx / dist, y: dy / dist, z: dz / dist }), dist, true, RAPIER.QueryFilterFlags.EXCLUDE_DYNAMIC);
    if (!hit) return true;
    const ref = this.hitRefs.get(hit.collider.handle);
    return ref?.kind === 'dummy' ? ref.dummy === target : ref?.kind === 'player';
  }
}

/** The snap cone is a fixed angle, not a bubble: convert to a bubble scale at the nearest target. */
function snapScale(eye: Vec3, targets: AssistTarget[]): number {
  let near = Infinity;
  for (const t of targets) near = Math.min(near, anglesTo(eye, t.center).dist);
  if (!Number.isFinite(near)) return 1;
  const wanted = Math.tan((ASSIST.snapAngle * Math.PI) / 180) * near;
  return Math.max(1, wanted / ASSIST.adsRadius);
}

function cloneState(s: MotorState): MotorState {
  return { ...s, pos: { ...s.pos }, vel: { ...s.vel } };
}

function copyState(from: MotorState, to: MotorState): void {
  Object.assign(to, from, { pos: { ...from.pos }, vel: { ...from.vel } });
}
