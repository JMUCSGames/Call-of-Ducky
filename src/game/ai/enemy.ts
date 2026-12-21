import type { DifficultyDef, EnemyDef } from '../../content/enemies';
import type { Rng } from '../../core/rng';
import { EMPTY_COMMAND, type PlayerCommand } from '../../input/command';
import type { CoverPoint } from '../../world/cover';
import type { Nav } from '../../world/nav';
import type { RAPIER } from '../../world/physics';
import { angleDiff, anglesTo } from '../aimAssist';
import { MOVE, PlayerMotor, type MotorState, type Vec3 } from '../player/motor';
import { spreadDir } from '../weapons/ballistics';
import type { SquadCoordinator } from './squad';

/** A player as enemies perceive them. */
export interface AiTarget {
  slot: number;
  pos: Vec3;
  eye: Vec3;
  chest: Vec3;
  /** Horizontal speed, m/s. */
  speed: number;
  downed: boolean;
}

/** What the AI needs from the world. Implemented by Sim. */
export interface AiContext {
  readonly rng: Rng;
  readonly nav: Nav;
  readonly cover: readonly CoverPoint[];
  readonly squad: SquadCoordinator;
  readonly difficulty: DifficultyDef;
  readonly tick: number;
  readonly enemies: readonly Enemy[];
  /** Players that can be targeted (up or downed). Refreshed every tick. */
  readonly targets: readonly AiTarget[];
  /** Line of sight against the static level only (bodies don't block). */
  clear(from: Vec3, to: Vec3): boolean;
  enemyFire(e: Enemy, origin: Vec3, dir: Vec3): void;
  enemyGrenade(e: Enemy, origin: Vec3, vel: Vec3): void;
}

/**
 * patrol: wander near home. investigate: go to a heard or reported position.
 * engage: fight from cover (hide ⇄ peek) or, without cover, strafe at range.
 * flank: circle round to a new angle on a target that's gone to ground.
 * retreat: badly hurt, fall back to cover far from the threat.
 */
export type EnemyState = 'patrol' | 'investigate' | 'engage' | 'flank' | 'retreat';

const DEG = Math.PI / 180;
/** Perception runs every N ticks (staggered by id), decisions every M. */
const SENSE_TICKS = 12;
const THINK_TICKS = 30;
const SIGHT_RANGE = 60;
const SIGHT_HALF_ANGLE = 60 * DEG;
/** Within this distance enemies notice you whichever way they face. */
const NEAR_SENSE = 4.5;
const TURN_RATE = 5; // rad/s
/** Health fraction below which riflemen fall back (once). */
const RETREAT_AT = 0.35;

export class Enemy {
  readonly motor: PlayerMotor;
  readonly prev: MotorState;
  health: number;
  alive = true;
  /** Seconds since death (the view plays the fall, the sim removes the body). */
  deadFor = 0;
  state: EnemyState = 'patrol';
  home: Vec3;
  /** Script tag (missions spawn and check enemies by tag). */
  tag = '';
  /** Holds its post: turns and shoots but never moves (hostage guards). */
  anchored = false;
  /** Unaware: strolls around home and ignores everything until damaged or `wake()`n (Long Shot). */
  passive = false;
  /** High-value target (Long Shot): only a spotter's rangefinder tells it apart. */
  hvt = false;

  // What it knows.
  target = -1;
  visible = false;
  /** Seconds since this enemy last saw its target / since anyone reported it. */
  sinceSeen = 99;
  infoAge = 99;
  lastKnown: Vec3 | null = null;
  /** Seconds left before the first shot at a newly spotted target. */
  reactLeft = 0;
  /** Extra spread right after acquiring a target, decays to 0. */
  private settle = 0;

  // Movement.
  private goal: Vec3 | null = null;
  private path: Vec3[] = [];
  private pathIdx = 0;
  private repathIn = 0;
  private arrived = true;
  private unreachable = false;
  private lastThinkPos: Vec3;
  private stuck = 0;
  private stateTime = 0;
  private waitLeft = 0;
  private strafeGoal: Vec3 | null = null;
  private flankGoal: Vec3 | null = null;
  private crouch = false;
  private retreated = false;

  // Cover.
  cover = -1;
  phase: 'hide' | 'peek' = 'hide';
  private phaseLeft = 0;
  private coverCheckIn = 0;

  // Weapon.
  mag: number;
  reloadLeft = 0;
  private cooldown = 0;
  private burstLeft = 0;
  private burstPause = 0;
  grenades: number;
  /** Aim pitch, for the view (gun angle). */
  aimPitch = 0;

  constructor(
    readonly id: number,
    readonly def: EnemyDef,
    readonly squadId: number,
    world: RAPIER.World,
    spawn: Vec3,
    yaw: number,
  ) {
    this.motor = new PlayerMotor(world, spawn, yaw, { head: true });
    this.motor.speedMult = def.speed;
    this.prev = { ...this.motor.state, pos: { ...spawn }, vel: { x: 0, y: 0, z: 0 } };
    this.health = def.health;
    this.mag = def.weapon.magSize;
    this.grenades = def.grenades;
    this.home = { ...spawn };
    this.lastThinkPos = { ...spawn };
  }

  get pos(): Vec3 {
    return this.motor.state.pos;
  }

  get eye(): Vec3 {
    const s = this.motor.state;
    return { x: s.pos.x, y: s.pos.y + s.eyeHeight, z: s.pos.z };
  }

  get chest(): Vec3 {
    const s = this.motor.state;
    return { x: s.pos.x, y: s.pos.y + s.eyeHeight - 0.5, z: s.pos.z };
  }

  // ------------------------------------------------------------ stimuli

  /** Heard gunfire, or a squadmate called out a position. */
  alert(slot: number, pos: Vec3): void {
    if (!this.alive || this.visible || this.passive) return;
    this.target = slot;
    this.lastKnown = { ...pos };
    this.infoAge = 0;
    if (this.state === 'patrol') this.setState('investigate');
  }

  /** Took damage: a shot reveals where it came from. Returns true if it died. */
  damage(amount: number, attacker: number, from: Vec3): boolean {
    if (!this.alive) return false;
    this.health -= amount;
    this.passive = false;
    if (!this.visible) this.alert(attacker, from);
    if (this.health > 0) return false;
    this.alive = false;
    this.motor.setEnabled(false);
    return true;
  }

  /** Raise the alarm: a passive enemy starts paying attention. */
  wake(): void {
    this.passive = false;
  }

  // ------------------------------------------------------------ tick

  step(dt: number, ctx: AiContext): void {
    const s = this.motor.state;
    this.prev.pos.x = s.pos.x;
    this.prev.pos.y = s.pos.y;
    this.prev.pos.z = s.pos.z;
    this.prev.yaw = s.yaw;
    this.prev.eyeHeight = s.eyeHeight;
    if (!this.alive) {
      this.deadFor += dt;
      return;
    }
    if (this.passive) {
      this.drive(dt, this.anchored ? null : this.patrol(dt, ctx), undefined);
      return;
    }
    this.stateTime += dt;
    this.infoAge += dt;
    this.settle = Math.max(0, this.settle - dt * 1.2);

    const phaseTick = (ctx.tick + this.id) % SENSE_TICKS;
    if (phaseTick === 0) this.sense(ctx);
    const tgt = this.currentTarget(ctx);
    if (this.visible && tgt) {
      this.lastKnown = { ...tgt.pos };
      this.infoAge = 0;
      this.sinceSeen = 0;
      this.reactLeft -= dt;
    } else {
      this.sinceSeen += dt;
      if (this.visible) this.visible = false; // target died or left
    }
    if ((ctx.tick + this.id) % THINK_TICKS === 0) this.think(ctx);

    const move = this.behave(dt, ctx, tgt);
    this.weapon(dt, ctx, tgt, move);
    this.drive(dt, move, tgt);
  }

  private currentTarget(ctx: AiContext): AiTarget | undefined {
    return this.target >= 0 ? ctx.targets.find((t) => t.slot === this.target) : undefined;
  }

  /** Sight: a cone in front, plus anyone very close. Bodies don't block, walls do. */
  private sense(ctx: AiContext): void {
    const eye = this.eye;
    const yaw = this.motor.state.yaw;
    const fx = -Math.sin(yaw);
    const fz = -Math.cos(yaw);
    let best: AiTarget | null = null;
    let bestScore = Infinity;
    for (const t of ctx.targets) {
      const dx = t.chest.x - eye.x;
      const dz = t.chest.z - eye.z;
      const flat = Math.hypot(dx, dz);
      const d = Math.hypot(flat, t.chest.y - eye.y);
      if (d > SIGHT_RANGE) continue;
      const tracking = t.slot === this.target && this.sinceSeen < 2;
      const inCone = flat < 1e-3 || (dx * fx + dz * fz) / flat > Math.cos(SIGHT_HALF_ANGLE);
      if (!inCone && d > NEAR_SENSE && !tracking) continue;
      if (!ctx.clear(eye, t.chest) && !ctx.clear(eye, t.eye)) continue;
      const score = d * (t.downed ? 2.5 : 1) * (t.slot === this.target ? 0.75 : 1);
      if (score < bestScore) {
        bestScore = score;
        best = t;
      }
    }
    if (!best) {
      this.visible = false;
      return;
    }
    if (!this.visible || best.slot !== this.target) {
      // Newly spotted: a moment to react before the first shot.
      this.reactLeft = ctx.difficulty.reaction * ctx.rng.range(0.8, 1.2);
      this.settle = 1;
      // Call it out to the squad.
      for (const e of ctx.enemies) if (e !== this && e.squadId === this.squadId && Math.hypot(e.pos.x - this.pos.x, e.pos.z - this.pos.z) < 35) e.alert(best.slot, best.pos);
    }
    this.visible = true;
    this.target = best.slot;
  }

  /** Pick a state. Runs twice a second. */
  private think(ctx: AiContext): void {
    // Stuck detection: barely moved since the last think while trying to go somewhere.
    const moved = Math.hypot(this.pos.x - this.lastThinkPos.x, this.pos.z - this.lastThinkPos.z);
    this.lastThinkPos = { ...this.pos };
    if (this.goal && !this.arrived && moved < 0.25) {
      if (++this.stuck >= 3) {
        this.stuck = 0;
        this.repathIn = 0;
        this.strafeGoal = null;
        if (this.state === 'patrol') this.goal = null;
      }
    } else {
      this.stuck = 0;
    }

    if (!this.def.heavy && !this.retreated && this.health < this.def.health * RETREAT_AT && this.infoAge < 10) {
      this.retreated = true;
      this.setState('retreat');
      return;
    }
    if (this.state === 'retreat' && this.stateTime < 6) return;

    const recent = this.visible || this.infoAge < 4;
    if (recent) {
      if (this.state === 'flank') {
        if (this.visible || this.stateTime > 12 || this.arrived || this.unreachable) {
          ctx.squad.endFlank(this.squadId, this.id);
          this.setState('engage');
        }
        return;
      }
      if (this.state !== 'engage') this.setState('engage');
      this.maybeFlankOrFrag(ctx);
      return;
    }
    if (this.state === 'engage' && this.infoAge < 9) {
      // Lost sight: try a frag on the last position, or work round the side.
      if (this.maybeFlankOrFrag(ctx)) return;
    }
    if (this.lastKnown && this.infoAge < 20) {
      if (this.state !== 'investigate' && this.state !== 'flank') this.setState('investigate');
      return;
    }
    if (this.state !== 'patrol') this.setState('patrol');
  }

  /** Target has gone to ground: grenade them out, or send one squadmate round the side. */
  private maybeFlankOrFrag(ctx: AiContext): boolean {
    if (this.visible || !this.lastKnown || this.sinceSeen < 2.5) return false;
    const d = Math.hypot(this.lastKnown.x - this.pos.x, this.lastKnown.z - this.pos.z);
    if (this.grenades > 0 && d > 8 && d < 26 && ctx.squad.tryGrenade()) {
      this.throwGrenade(ctx, this.lastKnown);
      return true;
    }
    if (!this.def.heavy && !this.anchored && this.sinceSeen > 5 && ctx.squad.tryFlank(this.squadId, this.id)) {
      this.flankGoal = this.flankPoint(ctx, this.lastKnown);
      if (this.flankGoal) {
        this.setState('flank');
        return true;
      }
      ctx.squad.endFlank(this.squadId, this.id);
    }
    return false;
  }

  private setState(state: EnemyState): void {
    if (this.state === state) return;
    this.state = state;
    this.stateTime = 0;
    this.goal = null;
    this.strafeGoal = null;
    this.arrived = true;
    this.unreachable = false;
    this.waitLeft = 0;
    if (state !== 'engage' && state !== 'retreat') this.cover = -1;
    this.coverCheckIn = 0;
  }

  // ------------------------------------------------------------ behavior

  /** Returns the world-space move direction (length = stick amount). */
  private behave(dt: number, ctx: AiContext, tgt: AiTarget | undefined): Vec3 | null {
    this.crouch = false;
    if (this.anchored) return null;
    switch (this.state) {
      case 'patrol':
        return this.patrol(dt, ctx);
      case 'investigate': {
        if (!this.lastKnown) return null;
        const dir = this.navigate(ctx, this.lastKnown, 0.8);
        if (this.arrived || this.unreachable) {
          // Look around for a bit, then settle into patrolling here.
          this.waitLeft += dt;
          if (this.waitLeft > 3) {
            this.home = { ...this.pos };
            this.lastKnown = null;
            this.setState('patrol');
          }
        }
        return dir;
      }
      case 'flank':
        return this.flankGoal ? this.navigate(ctx, this.flankGoal, 1) : null;
      case 'retreat':
      case 'engage':
        return this.def.heavy ? this.push(dt, ctx) : this.fightFromCover(dt, ctx, tgt);
    }
  }

  private patrol(dt: number, ctx: AiContext): Vec3 | null {
    if (!this.goal || this.arrived || this.unreachable) {
      this.waitLeft -= dt;
      if (this.waitLeft > 0) return null;
      this.waitLeft = ctx.rng.range(2, 5);
      const a = ctx.rng.range(0, Math.PI * 2);
      const r = ctx.rng.range(2, 8);
      this.goal = ctx.nav.closest({ x: this.home.x + Math.cos(a) * r, y: this.home.y, z: this.home.z + Math.sin(a) * r });
      this.repathIn = 0;
      if (!this.goal) return null;
    }
    return this.navigate(ctx, this.goal, 0.45);
  }

  /** Heavies don't hide: they walk at you, firing. */
  private push(dt: number, ctx: AiContext): Vec3 | null {
    if (!this.lastKnown) return null;
    const d = Math.hypot(this.lastKnown.x - this.pos.x, this.lastKnown.z - this.pos.z);
    if (d > this.def.range[0] + 2) return this.navigate(ctx, this.lastKnown, 0.7);
    return this.strafe(dt, ctx, 0.35);
  }

  private fightFromCover(dt: number, ctx: AiContext, tgt: AiTarget | undefined): Vec3 | null {
    const threat = this.threatEye(tgt);
    if (!threat) return null;
    const retreat = this.state === 'retreat';

    this.coverCheckIn -= dt;
    if (this.coverCheckIn <= 0) {
      this.coverCheckIn = ctx.rng.range(1.2, 1.8);
      if (this.cover >= 0 && !this.coverStillGood(ctx, ctx.cover[this.cover]!, threat)) {
        ctx.squad.releaseCover(this.id);
        this.cover = -1;
      }
      if (this.cover < 0) {
        this.cover = this.pickCover(ctx, threat, retreat);
        if (this.cover >= 0) {
          ctx.squad.reserveCover(this.cover, this.id);
          this.phase = 'hide';
          this.phaseLeft = 0.4;
        }
      }
    }

    if (this.cover < 0) {
      // No usable cover: hold a good range and keep moving.
      const d = Math.hypot(threat.x - this.pos.x, threat.z - this.pos.z);
      if (d > this.def.range[1] && this.lastKnown) return this.navigate(ctx, this.lastKnown, 0.8);
      return this.strafe(dt, ctx, 0.6);
    }

    const c = ctx.cover[this.cover]!;
    const peekSpot = c.peek ?? c.pos;
    const spot = this.phase === 'peek' ? peekSpot : c.pos;
    const atSpot = Math.hypot(spot.x - this.pos.x, spot.z - this.pos.z) < 0.5;
    const atCover = atSpot || Math.hypot(c.pos.x - this.pos.x, c.pos.z - this.pos.z) < 0.5;
    if (!atCover && this.phase === 'hide') return this.navigate(ctx, c.pos, 1);

    this.phaseLeft -= dt;
    if (this.phase === 'hide') {
      this.crouch = c.low;
      if (this.mag < this.def.weapon.magSize * 0.5 && this.reloadLeft <= 0) this.reloadLeft = this.def.weapon.reloadTime;
      if (this.phaseLeft <= 0 && this.reloadLeft <= 0 && !(retreat && this.stateTime < 4) && c.peek) {
        this.phase = 'peek';
        this.phaseLeft = ctx.rng.range(1.6, 3.2);
      }
      return atSpot ? null : this.navigate(ctx, c.pos, 0.6);
    }
    // Peeking: stand up (low cover) or step out past the edge (tall cover).
    if (this.phaseLeft <= 0 || this.mag === 0 || (this.sinceSeen > 1.5 && this.phaseLeft < 1)) {
      this.phase = 'hide';
      this.phaseLeft = ctx.rng.range(0.9, 2.2);
    }
    return atSpot ? null : this.navigate(ctx, spot, 0.6);
  }

  private strafe(dt: number, ctx: AiContext, amount: number): Vec3 | null {
    this.waitLeft -= dt;
    if (!this.strafeGoal || this.waitLeft <= 0 || this.arrived) {
      this.waitLeft = ctx.rng.range(1.2, 2.6);
      const yaw = this.motor.state.yaw;
      const side = ctx.rng.next() < 0.5 ? -1 : 1;
      const rx = Math.cos(yaw) * side;
      const rz = -Math.sin(yaw) * side;
      const r = ctx.rng.range(1.5, 3.5);
      this.strafeGoal = ctx.nav.closest({ x: this.pos.x + rx * r, y: this.pos.y, z: this.pos.z + rz * r });
      this.repathIn = 0;
      if (!this.strafeGoal) return null;
    }
    return this.navigate(ctx, this.strafeGoal, amount);
  }

  /** Where the threat looks from: the target if visible, else the last known position. */
  private threatEye(tgt: AiTarget | undefined): Vec3 | null {
    if (this.visible && tgt) return tgt.eye;
    if (!this.lastKnown) return null;
    return { x: this.lastKnown.x, y: this.lastKnown.y + MOVE.standEye, z: this.lastKnown.z };
  }

  private coverStillGood(ctx: AiContext, c: CoverPoint, threat: Vec3): boolean {
    return !ctx.clear(threat, { x: c.pos.x, y: c.pos.y + (c.low ? 0.85 : 1.3), z: c.pos.z });
  }

  /**
   * Best cover spot against `threat`: close to us, at our preferred range (or
   * far away, when retreating), not crowded, actually protected from the
   * threat, and with a peek spot that can see it.
   */
  private pickCover(ctx: AiContext, threat: Vec3, retreat: boolean): number {
    const [near, far] = this.def.range;
    const cands: { i: number; score: number }[] = [];
    ctx.cover.forEach((c, i) => {
      const owner = ctx.squad.coverOwnerOf(i);
      if (owner !== undefined && owner !== this.id) return;
      if (!retreat && !c.peek) return;
      const d = Math.hypot(c.pos.x - this.pos.x, c.pos.z - this.pos.z);
      if (d > (retreat ? 26 : 18) || Math.abs(c.pos.y - this.pos.y) > 3) return;
      const tx = threat.x - c.pos.x;
      const tz = threat.z - c.pos.z;
      const dt = Math.hypot(tx, tz);
      if (dt < 5) return;
      // The threat has to be on the far side of the cover.
      if ((tx * c.normal.x + tz * c.normal.z) / dt > -0.3) return;
      let score = d;
      score += retreat ? -dt * 1.2 : dt < near ? (near - dt) * 2 : dt > far ? (dt - far) : 0;
      for (const e of ctx.enemies) if (e !== this && e.alive && Math.hypot(e.pos.x - c.pos.x, e.pos.z - c.pos.z) < 2.5) score += 6;
      cands.push({ i, score });
    });
    cands.sort((a, b) => a.score - b.score);
    for (const { i } of cands.slice(0, 6)) {
      const c = ctx.cover[i]!;
      if (!this.coverStillGood(ctx, c, threat)) continue;
      if (!retreat) {
        const p = c.peek!;
        const chest = { x: threat.x, y: threat.y - 0.4, z: threat.z };
        if (!ctx.clear({ x: p.x, y: p.y + MOVE.standEye, z: p.z }, chest)) continue;
      }
      return i;
    }
    return -1;
  }

  /** A spot off to the side of the target, about 10 m away, reachable on the navmesh. */
  private flankPoint(ctx: AiContext, target: Vec3): Vec3 | null {
    const vx = this.pos.x - target.x;
    const vz = this.pos.z - target.z;
    const len = Math.hypot(vx, vz) || 1;
    const dist = Math.min(14, Math.max(8, len * 0.8));
    const first = ctx.rng.next() < 0.5 ? 1 : -1;
    for (const side of [first, -first]) {
      const a = side * ctx.rng.range(70, 100) * DEG;
      const ux = (vx * Math.cos(a) - vz * Math.sin(a)) / len;
      const uz = (vx * Math.sin(a) + vz * Math.cos(a)) / len;
      const p = ctx.nav.closest({ x: target.x + ux * dist, y: target.y, z: target.z + uz * dist }, { x: 3, y: 3, z: 3 });
      if (p && ctx.nav.path(this.pos, p)) return p;
    }
    return null;
  }

  /** Follow a navmesh path toward `goal`. Returns the move direction, or null on arrival. */
  private navigate(ctx: AiContext, goal: Vec3, amount: number): Vec3 | null {
    const changed = !this.goal || Math.hypot(goal.x - this.goal.x, goal.z - this.goal.z) > 1;
    this.repathIn -= 1 / 60; // called once per tick while moving
    if (changed || this.repathIn <= 0) {
      this.goal = { ...goal };
      this.path = ctx.nav.path(this.pos, goal) ?? [];
      this.pathIdx = 1;
      this.repathIn = 1.5;
      this.unreachable = this.path.length === 0;
    }
    if (this.unreachable) {
      this.arrived = false;
      return null;
    }
    const last = this.path.length - 1;
    while (this.pathIdx < last) {
      const c = this.path[this.pathIdx]!;
      if (Math.hypot(c.x - this.pos.x, c.z - this.pos.z) > 0.35) break;
      this.pathIdx++;
    }
    const c = this.path[Math.min(this.pathIdx, last)]!;
    const dx = c.x - this.pos.x;
    const dz = c.z - this.pos.z;
    const d = Math.hypot(dx, dz);
    if (this.pathIdx >= last && d < 0.4) {
      this.arrived = true;
      return null;
    }
    this.arrived = false;
    return { x: (dx / d) * amount, y: 0, z: (dz / d) * amount };
  }

  // ------------------------------------------------------------ weapon

  private weapon(dt: number, ctx: AiContext, tgt: AiTarget | undefined, move: Vec3 | null): void {
    const w = this.def.weapon;
    this.cooldown -= dt;
    this.burstPause -= dt;
    if (this.reloadLeft > 0) {
      this.reloadLeft -= dt;
      if (this.reloadLeft <= 0) this.mag = w.magSize;
      this.endBurst(ctx);
      return;
    }

    const hiding = (this.state === 'engage' || this.state === 'retreat') && this.cover >= 0 && this.phase === 'hide' && ctx.cover[this.cover]!.low;
    const aim = tgt ? anglesTo(this.eye, tgt.chest) : null;
    const onTarget = !!aim && Math.abs(angleDiff(aim.yaw, this.motor.state.yaw)) < 0.3;
    const canShoot = this.visible && !!tgt && this.reactLeft <= 0 && onTarget && !hiding && this.state !== 'patrol';
    if (!canShoot) {
      this.endBurst(ctx);
      return;
    }
    if (this.burstLeft <= 0) {
      if (this.burstPause > 0) return;
      if (!this.def.heavy && !ctx.squad.requestAttack(this.id)) return;
      this.burstLeft = ctx.rng.int(w.burst[0], w.burst[1]);
    }
    if (this.cooldown > 0) return;

    const d = aim!.dist;
    const spread =
      w.spread *
      ctx.difficulty.spreadMult *
      (1 + this.settle * 1.5) *
      (tgt!.speed > 2 ? 1.35 : 1) *
      (move ? 1.3 : 1) *
      (d > 30 ? 1.25 : 1);
    const jitterY = ctx.rng.range(-0.15, 0.2);
    const a = anglesTo(this.eye, { x: tgt!.chest.x, y: tgt!.chest.y + jitterY, z: tgt!.chest.z });
    ctx.enemyFire(this, this.eye, spreadDir(a.yaw, a.pitch, spread, ctx.rng));
    this.mag--;
    this.cooldown = 60 / w.rpm;
    this.burstLeft--;
    if (this.mag <= 0) {
      this.reloadLeft = w.reloadTime;
      this.endBurst(ctx, true);
    } else if (this.burstLeft <= 0) {
      this.endBurst(ctx, true);
    }
  }

  /** Stop firing and give up the squad's fire token; a finished or broken-off burst earns a pause. */
  private endBurst(ctx: AiContext, finished = false): void {
    if (finished || this.burstLeft > 0) this.burstPause = ctx.rng.range(this.def.weapon.burstPause[0], this.def.weapon.burstPause[1]);
    this.burstLeft = 0;
    ctx.squad.releaseAttack(this.id);
  }

  /** Lob a frag onto `at` (45° arc, solved for the drop height). */
  private throwGrenade(ctx: AiContext, at: Vec3): void {
    const eye = this.eye;
    const dx = at.x - eye.x;
    const dz = at.z - eye.z;
    const d = Math.hypot(dx, dz);
    const h = at.y - eye.y;
    const theta = 45 * DEG;
    const denom = 2 * Math.cos(theta) ** 2 * (d * Math.tan(theta) - h);
    if (denom <= 0) return;
    const v = Math.min(18, Math.sqrt((9.81 * d * d) / denom) * 1.05); // a little extra for air drag
    const ux = dx / d;
    const uz = dz / d;
    this.grenades--;
    ctx.enemyGrenade(
      this,
      { x: eye.x + ux * 0.5, y: eye.y + 0.1, z: eye.z + uz * 0.5 },
      { x: ux * v * Math.cos(theta), y: v * Math.sin(theta), z: uz * v * Math.cos(theta) },
    );
  }

  // ------------------------------------------------------------ motor

  /** Turn toward the target (or the way we're walking) and feed the shared motor. */
  private drive(dt: number, move: Vec3 | null, tgt: AiTarget | undefined): void {
    const s = this.motor.state;
    let wantYaw = s.yaw;
    let wantPitch = 0;
    // Face the target while fighting (even while moving to cover); otherwise face where we walk.
    let lookAt: Vec3 | null = null;
    if (this.visible && tgt) lookAt = tgt.chest;
    else if (this.lastKnown && (this.state === 'engage' || this.state === 'retreat' || (!move && this.state !== 'patrol'))) {
      lookAt = { x: this.lastKnown.x, y: this.lastKnown.y + 1.2, z: this.lastKnown.z };
    }
    if (lookAt) {
      const a = anglesTo(this.eye, lookAt);
      wantYaw = a.yaw;
      wantPitch = a.pitch;
    } else if (move) {
      wantYaw = Math.atan2(-move.x, -move.z);
    } else if (this.state === 'investigate' && this.arrived) {
      wantYaw = s.yaw + 1.2; // scan the area
    }
    const maxTurn = TURN_RATE * dt;
    const yawDelta = Math.max(-maxTurn, Math.min(maxTurn, angleDiff(wantYaw, s.yaw)));
    const yaw = s.yaw + yawDelta;
    this.aimPitch += (wantPitch - this.aimPitch) * Math.min(1, dt * 10);

    if (this.crouch !== s.crouched) this.motor.setCrouch(this.crouch);
    let moveX = 0;
    let moveY = 0;
    if (move) {
      // World direction → stick, relative to the new facing.
      const sin = Math.sin(yaw);
      const cos = Math.cos(yaw);
      moveY = -move.x * sin - move.z * cos;
      moveX = move.x * cos - move.z * sin;
    }
    const cmd: PlayerCommand = { ...EMPTY_COMMAND, moveX, moveY, yawDelta };
    this.motor.step(cmd, dt);
  }
}
