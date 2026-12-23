import { zoomedLook } from '../../content/weapons';
import { PET_REVIVER_BASE } from '../pet';
import { Rng } from '../../core/rng';
import { Act, EMPTY_COMMAND, type PlayerCommand } from '../../input/command';
import { angleDiff, anglesTo } from '../aimAssist';
import { HEALTH } from '../player/health';
import type { Vec3 } from '../player/motor';
import type { Sim, SimPlayer } from '../sim';
import type { Vehicle } from '../vehicle';
import { eyeOf } from '../weapons/weaponUser';
import type { Enemy } from './enemy';

const DEG = Math.PI / 180;

/** Tuning for computer-controlled players (allies, and both sides' soldiers in Battle). */
export const ALLY = {
  /** Drop a healing bomb at your feet below this much health (or while reviving someone). */
  healBelow: 45,
  /** Seconds between an ally's healing bombs. */
  healGap: 12,
  /** Re-check what's visible every N ticks (staggered by slot). */
  senseTicks: 6,
  sightRange: 50,
  /** Battle: open ground, so they see further. */
  battleSight: 80,
  /** Unaware enemies are left alone unless this close (no blowing a stealth approach). */
  quietRange: 12,
  /** Seconds before the first shot at a newly seen enemy. */
  reaction: [0.35, 0.6] as const,
  /** Starting aim error on a new target (degrees), settling at `settleRate` per second. */
  aimError: 6,
  settleRate: 2.2,
  turnRate: 7,
  /** Start following when the leader is this far away; stop near the follow spot. */
  followStart: 5.5,
  /** Go and revive downed teammates within this distance. */
  reviveRange: 35,
  /** Teleport back to the leader when further than this, or stuck this long. */
  leashRange: 45,
  stuckTime: 4,
  /** Keep the line of fire this far from teammates and hostages. */
  clearance: 0.9,
  /** Battle: closer than this to a visible enemy, strafe instead of advancing. */
  strafeRange: 20,
  /** Man a free mounted gun within this distance (when there's something to shoot at). */
  seatRange: 14,
  /** Get off a gun after this long with nothing to shoot. */
  seatIdle: 6,
  /** Throw a frag at an enemy tank between these distances. */
  nadeRange: [8, 25] as const,
};

/** Something to shoot: a mission enemy or, in Battle, a player on the other team. */
type Foe = { kind: 'enemy'; enemy: Enemy } | { kind: 'player'; player: SimPlayer };

/**
 * Drives one AI player (PLAN.md §6: empty slots get computer teammates; Battle
 * fills both teams). Reads the sim and returns the same PlayerCommand a
 * controller would, so AI goes through every rule players do: weapons, damage,
 * downed/revive, vehicles. Deterministic (own RNG).
 *
 * Behavior, in priority order: revive a downed teammate nearby; man a free
 * mounted gun when there's something to shoot; fight what's in sight; then keep
 * up with the nearest human (allies) or push toward the other team (Battle).
 */
export class AllyBrain {
  private readonly rng: Rng;
  private target: Foe | null = null;
  private visible = false;
  private reactLeft = 0;
  private errYaw = 0;
  private errPitch = 0;
  private burst = 0;
  private pause = 0;
  private tick = 0;
  private following = false;
  private path: Vec3[] = [];
  private pathIdx = 0;
  private goal: Vec3 | null = null;
  private repathIn = 0;
  private stuck = 0;
  private lastPos: Vec3 | null = null;
  private reloadTap = false;
  private started = false;
  /** Battle: where we're pushing to, and when to pick again. */
  private push: Vec3 | null = null;
  private pushIn = 0;
  private strafe = 1;
  private strafeIn = 0;
  /** Seconds since a foe was last in sight, and where. */
  private sinceSeen = 99;
  private seenAt: Vec3 | null = null;
  /** A gun to go and man. */
  private seatGoal: Vehicle | null = null;
  private idleOnGun = 0;
  private tapped = false;
  /** An enemy tank in frag range, and the time until the next throw. */
  private armor: Vehicle | null = null;
  private nadeIn = 0;
  private healIn = 0;

  constructor(readonly slot: number, seed: number) {
    this.rng = new Rng(seed);
  }

  /** What it is doing (for tests and debugging). */
  task: 'idle' | 'follow' | 'revive' | 'fight' | 'push' | 'gun' | 'board' = 'idle';

  command(sim: Sim, dt: number): PlayerCommand {
    this.tick++;
    const p = sim.players.get(this.slot);
    if (!p || p.health.state === 'dead') {
      this.target = null;
      this.task = 'idle';
      return { ...EMPTY_COMMAND };
    }
    const m = p.motor.state;
    const battle = !!sim.battle;
    // Missions start humans at their role's marker: start next to them, not across the map.
    if (!this.started) {
      this.started = true;
      const l = battle ? null : this.leader(sim, p);
      if (l && Math.hypot(l.motor.state.pos.x - m.pos.x, l.motor.state.pos.z - m.pos.z) > ALLY.followStart * 2) sim.regroup(p, this.spot(l.motor.state.pos, l.motor.state.yaw, 2.2));
    }
    const eye = eyeOf(m);

    if ((this.tick + this.slot * 2) % ALLY.senseTicks === 0) this.sense(sim, p, eye);
    const tgtChest = this.target ? this.chestOf(sim, this.target) : null;
    if (this.target && !tgtChest) this.target = null;
    if (this.target && this.visible) this.reactLeft -= dt;
    this.sinceSeen = this.visible ? 0 : this.sinceSeen + dt;
    this.nadeIn -= dt;
    this.healIn -= dt;
    const settle = Math.exp(-ALLY.settleRate * dt);
    this.errYaw *= settle;
    this.errPitch *= settle;

    if (p.seat) return this.onGun(sim, p, eye, tgtChest, dt);

    let actions = 0;
    let move: Vec3 | null = null;
    const downed = p.health.state === 'downed';

    // 1. Revive.
    const patient = downed ? null : this.patient(sim, p);
    let reviving = false;
    if (patient) {
      this.task = 'revive';
      const q = patient.motor.state.pos;
      const d = Math.hypot(q.x - m.pos.x, q.z - m.pos.z);
      if (d < HEALTH.reviveRange - 0.45) {
        reviving = true;
        this.path = [];
        actions |= Act.Interact;
      } else {
        move = this.navigate(sim, m.pos, q, 1);
        if (d > 8 && !this.target) actions |= Act.SprintHold;
      }
    } else if (!downed && this.seatGoal && this.wantsSeat(sim, p, this.seatGoal)) {
      // 2. Man a mounted gun.
      this.task = 'board';
      const v = this.seatGoal;
      if (sim.boardable(p)?.vehicle === v) {
        this.tapped = !this.tapped;
        if (this.tapped) actions |= Act.Interact;
      } else {
        move = this.navigate(sim, m.pos, v.toWorld(v.def.seats[this.gunSeat(v)]!.at), 1);
        if (!this.visible) actions |= Act.SprintHold;
      }
    } else if (!downed) {
      this.seatGoal = null;
      if (battle) {
        // 3. Battle: push toward the other team; strafe when close to someone.
        this.task = this.target && this.visible ? 'fight' : 'push';
        move = this.battleMove(sim, p, tgtChest, dt);
        if (move && !this.visible && this.goal && Math.hypot(this.goal.x - m.pos.x, this.goal.z - m.pos.z) > 15) actions |= Act.SprintHold;
      } else {
        // 3. Keep up with the leader (also while fighting: allies shoot on the move).
        const leader = this.leader(sim, p);
        this.task = this.target && this.visible ? 'fight' : leader ? 'follow' : 'idle';
        if (leader) move = this.follow(sim, p, leader, dt);
        if (move && !this.target && this.goal && Math.hypot(this.goal.x - m.pos.x, this.goal.z - m.pos.z) > 10) actions |= Act.SprintHold;
      }
    }
    if (actions & Act.SprintHold && p.weapons.reloadLeft > 0) actions &= ~Act.SprintHold;

    // Look: at the target, else at a tank to frag, else where we're going.
    let wantYaw = m.yaw;
    let wantPitch = 0;
    const tgt = this.visible ? tgtChest : null;
    const busy = (actions & Act.Interact) !== 0;
    // Healing bomb at our feet: hurt, or reviving someone out in the open.
    const heal = !downed && p.healBombs > 0 && this.healIn <= 0 && (p.health.hp < ALLY.healBelow || reviving);
    const armor = !heal && !downed && !busy && this.armor && p.weapons.grenades > 0 && this.nadeIn <= 0 ? this.armor : null;
    if (heal) {
      wantPitch = -1.25;
    } else if (armor) {
      const c = armor.toWorld(armor.def.box.at);
      const a = anglesTo(eye, c);
      wantYaw = a.yaw;
      wantPitch = Math.max(-0.2, Math.min(0.45, (a.dist - 13) * 0.02));
    } else if (tgt && !busy) {
      const a = anglesTo(eye, tgt);
      wantYaw = a.yaw + this.errYaw;
      wantPitch = a.pitch + this.errPitch;
    } else if (move) {
      wantYaw = Math.atan2(-move.x, -move.z);
    } else if (patient) {
      const a = anglesTo(eye, patient.motor.state.pos);
      wantYaw = a.yaw;
      wantPitch = a.pitch;
    }
    const w = p.weapons;
    // The sim slows look while aiming; ask for more so the AI turns at the same rate.
    const lookScale = 1 + (zoomedLook(w.def.adsZoom, w.def.adsLook) - 1) * w.ads;
    const maxTurn = ALLY.turnRate * dt;
    const yawDelta = clamp(angleDiff(wantYaw, m.yaw), maxTurn) / lookScale;
    const pitchDelta = clamp(wantPitch - m.pitch, maxTurn) / lookScale;

    // Fire (or throw).
    if (heal) {
      this.burst = 0;
      if (m.pitch < -1.0) {
        actions |= Act.Tactical;
        this.healIn = ALLY.healGap;
      }
    } else if (armor) {
      this.burst = 0;
      if (Math.abs(angleDiff(wantYaw, m.yaw)) < 4 * DEG && Math.abs(wantPitch - m.pitch) < 4 * DEG) {
        actions |= Act.Lethal;
        this.nadeIn = this.rng.range(5, 8);
      }
    } else if (tgt && !busy) {
      actions &= ~Act.SprintHold;
      const a = anglesTo(eye, tgt);
      if (a.dist > 12 && !downed) actions |= Act.Ads;
      const tolerance = Math.atan(0.55 / a.dist) + 1.5 * DEG;
      const onTarget = Math.abs(angleDiff(a.yaw, m.yaw)) < tolerance + Math.abs(this.errYaw) && Math.abs(a.pitch - m.pitch) < tolerance + Math.abs(this.errPitch);
      if (this.reactLeft <= 0 && onTarget && this.lineClear(sim, p, eye, tgt)) actions |= this.trigger(p.weapons.def.fireMode === 'auto', dt);
      else this.burst = 0;
    } else {
      this.burst = 0;
      // Top up between fights.
      const mag = w.mag;
      if (!downed && !w.def.tool && mag.mag < w.def.magSize * 0.4 && w.reloadLeft <= 0) {
        this.reloadTap = !this.reloadTap;
        if (this.reloadTap) actions |= Act.Reload;
      }
    }

    let moveX = 0;
    let moveY = 0;
    if (move && !downed) {
      // World direction → stick, relative to the facing after this tick's turn.
      const yaw = m.yaw + yawDelta * lookScale;
      const sin = Math.sin(yaw);
      const cos = Math.cos(yaw);
      moveY = -move.x * sin - move.z * cos;
      moveX = move.x * cos - move.z * sin;
    }
    return { moveX, moveY, yawDelta, pitchDelta, actions, adsLook: 1, aimAssist: 0 };
  }

  /** On a mounted gun: aim and fire at what's in sight; get off when there's nothing to do. */
  private onGun(sim: Sim, p: SimPlayer, eye: Vec3, tgt: Vec3 | null, dt: number): PlayerCommand {
    this.task = 'gun';
    this.seatGoal = null;
    const v = sim.vehicleOf(p)!;
    const seat = v.def.seats[p.seat!.seat]!;
    const m = p.motor.state;
    const friendlyDriver = v.driver >= 0 && v.driver !== p.slot;
    let actions = 0;
    // AI doesn't drive: out of a driver's seat at once.
    if (!seat.gun || seat.drives) {
      this.tapped = !this.tapped;
      return { ...EMPTY_COMMAND, actions: this.tapped ? Act.Interact : 0 };
    }
    const aim = this.visible ? tgt : null;
    let inArc = true;
    if (aim) {
      const a = anglesTo(eye, aim);
      const c = v.clampAim(a.yaw, a.pitch);
      inArc = Math.abs(angleDiff(c.yaw, a.yaw)) < 2 * DEG;
    }
    this.idleOnGun = aim && inArc ? 0 : this.idleOnGun + dt;
    if (this.idleOnGun > ALLY.seatIdle && !friendlyDriver) {
      this.idleOnGun = 0;
      return { ...EMPTY_COMMAND, actions: Act.Interact };
    }
    let yawDelta = 0;
    let pitchDelta = 0;
    if (aim) {
      const a = anglesTo(eye, aim);
      const maxTurn = ALLY.turnRate * dt;
      yawDelta = clamp(angleDiff(a.yaw + this.errYaw, m.yaw), maxTurn);
      pitchDelta = clamp(a.pitch + this.errPitch - m.pitch, maxTurn);
      const tolerance = Math.atan(0.7 / a.dist) + 2 * DEG;
      const onTarget = Math.abs(angleDiff(a.yaw, m.yaw)) < tolerance + Math.abs(this.errYaw) && Math.abs(a.pitch - m.pitch) < tolerance + Math.abs(this.errPitch);
      if (inArc && this.reactLeft <= 0 && onTarget && this.lineClear(sim, p, eye, aim)) actions |= this.trigger(!v.gun.blast, dt);
      else this.burst = 0;
    }
    return { moveX: 0, moveY: 0, yawDelta, pitchDelta, actions, adsLook: 1, aimAssist: 0 };
  }

  /** Hold the trigger in short bursts (auto), or tap it (semi-auto, pump, bolt, launchers). */
  private trigger(auto: boolean, dt: number): number {
    if (this.pause > 0) {
      this.pause -= dt;
      return 0;
    }
    if (this.burst <= 0) this.burst = this.rng.range(0.25, 0.6);
    this.burst -= dt;
    if (this.burst <= 0) {
      this.pause = this.rng.range(0.2, 0.45);
      // A little fresh error each burst, so AI isn't laser-accurate.
      this.errYaw += this.rng.range(-1, 1) * DEG;
      this.errPitch += this.rng.range(-0.6, 0.6) * DEG;
      return 0;
    }
    if (auto) return Act.Fire;
    return this.tick % 6 < 3 ? Act.Fire : 0;
  }

  /** Where to shoot at a foe, or null if it's gone (dead, or inside armor bullets can't hurt). */
  private chestOf(sim: Sim, f: Foe): Vec3 | null {
    if (f.kind === 'enemy') return f.enemy.alive ? f.enemy.chest : null;
    const q = f.player;
    if (q.health.state === 'dead' || !sim.players.has(q.slot)) return null;
    if (sim.protectedInVehicle(q)) {
      const v = sim.vehicleOf(q)!;
      return v.def.bulletMult >= 0.2 && !v.destroyed ? v.toWorld(v.def.box.at) : null;
    }
    const s = q.motor.state;
    return { x: s.pos.x, y: q.health.state === 'downed' ? s.pos.y + 0.35 : s.pos.y + s.eyeHeight - 0.45, z: s.pos.z };
  }

  /** Pick the nearest foe that's in the fight and in sight; spot enemy tanks and free guns. */
  private sense(sim: Sim, p: SimPlayer, eye: Vec3): void {
    let best: Foe | null = null;
    let bestScore = Infinity;
    const range = sim.battle ? ALLY.battleSight : ALLY.sightRange;
    const consider = (f: Foe, chest: Vec3, mult: number) => {
      const d = Math.hypot(chest.x - eye.x, chest.y - eye.y, chest.z - eye.z);
      if (d > range || !sim.clear(eye, chest)) return;
      const same = this.target && (f.kind === 'enemy' ? this.target.kind === 'enemy' && this.target.enemy === f.enemy : this.target.kind === 'player' && this.target.player === f.player);
      const score = d * mult * (same ? 0.7 : 1);
      if (score < bestScore) {
        bestScore = score;
        best = f;
      }
    };
    for (const e of sim.enemies) {
      if (!e.alive || e.passive) continue;
      const d = Math.hypot(e.chest.x - eye.x, e.chest.z - eye.z);
      if (e.state === 'patrol' && (e.anchored || d > ALLY.quietRange)) continue;
      consider({ kind: 'enemy', enemy: e }, e.chest, 1);
    }
    this.armor = null;
    let armorD = Infinity;
    for (const q of sim.players.values()) {
      if (q === p || !sim.hostile(p, q) || q.health.state === 'dead') continue;
      const v = sim.vehicleOf(q);
      if (v && v.def.bulletMult < 0.2 && !v.destroyed) {
        // Bullets won't do it: frag it if it's close enough.
        const c = v.toWorld(v.def.box.at);
        const d = Math.hypot(c.x - eye.x, c.z - eye.z);
        if (d > ALLY.nadeRange[0] && d < ALLY.nadeRange[1] && d < armorD && sim.clear(eye, c)) {
          armorD = d;
          this.armor = v;
        }
        continue;
      }
      const f: Foe = { kind: 'player', player: q };
      const chest = this.chestOf(sim, f);
      if (chest) consider(f, chest, q.health.state === 'downed' ? 2.5 : 1);
    }
    const found = best as Foe | null;
    if (found && !(this.target && sameFoe(found, this.target))) {
      this.reactLeft = this.rng.range(ALLY.reaction[0], ALLY.reaction[1]);
      const side = this.rng.next() < 0.5 ? -1 : 1;
      this.errYaw = side * ALLY.aimError * this.rng.range(0.6, 1) * DEG;
      this.errPitch = this.rng.range(-0.5, 0.5) * ALLY.aimError * DEG;
    }
    if (found || (this.target && !this.chestOf(sim, this.target))) this.target = found;
    this.visible = !!found;
    if (found) this.seenAt = this.chestOf(sim, found);
    if (!p.seat && p.health.state === 'up') this.seatGoal = this.findSeat(sim, p);
  }

  /** The seat on a vehicle that works its gun without driving. */
  private gunSeat(v: Vehicle): number {
    return v.def.seats.findIndex((s) => s.gun && !s.drives);
  }

  /** A free mounted gun worth getting on: an emplacement facing a foe we've seen, or a teammate's jeep. */
  private findSeat(sim: Sim, p: SimPlayer): Vehicle | null {
    const me = p.motor.state.pos;
    let best: Vehicle | null = null;
    let bestD: number = ALLY.seatRange;
    for (const v of sim.vehicles) {
      const i = this.gunSeat(v);
      if (v.destroyed || i < 0 || v.seats[i]! >= 0) continue;
      const d = Math.hypot(v.pos.x - me.x, v.pos.z - me.z);
      if (d > bestD) continue;
      if (this.wantsSeat(sim, p, v)) {
        bestD = d;
        best = v;
      }
    }
    return best;
  }

  private wantsSeat(sim: Sim, p: SimPlayer, v: Vehicle): boolean {
    const i = this.gunSeat(v);
    if (v.destroyed || i < 0 || v.seats[i]! >= 0) return false;
    if (v.def.mobile) {
      // Ride shotgun with a teammate who's stopped to pick us up.
      const d = sim.players.get(v.driver);
      return !!d && !sim.hostile(p, d) && Math.abs(v.speed) < 3;
    }
    if (this.sinceSeen > 3 || !this.seenAt) return false;
    const pivot = v.toWorld(v.def.gun.pivot);
    const a = anglesTo(pivot, this.seenAt);
    if (a.dist > 90) return false;
    const c = v.clampAim(a.yaw, a.pitch);
    return Math.abs(angleDiff(c.yaw, a.yaw)) < 1 * DEG;
  }

  /** Battle movement: toward the nearest opponent (re-picked every few seconds), strafing once close. */
  private battleMove(sim: Sim, p: SimPlayer, tgt: Vec3 | null, dt: number): Vec3 | null {
    const m = p.motor.state;
    this.pushIn -= dt;
    if (this.pushIn <= 0 || !this.push) {
      this.pushIn = this.rng.range(2, 3.5);
      let near: Vec3 | null = null;
      let nearD = Infinity;
      for (const q of sim.players.values()) {
        if (!sim.hostile(p, q) || q.health.state === 'dead') continue;
        const s = q.motor.state.pos;
        const d = Math.hypot(s.x - m.pos.x, s.z - m.pos.z);
        if (d < nearD) {
          nearD = d;
          near = s;
        }
      }
      this.push = near ? { x: near.x + this.rng.range(-5, 5), y: near.y, z: near.z + this.rng.range(-5, 5) } : null;
    }
    if (p.motor.chute) {
      // Still floating down: steer straight at it.
      const goal = this.push ?? m.pos;
      const dx = goal.x - m.pos.x;
      const dz = goal.z - m.pos.z;
      const d = Math.hypot(dx, dz);
      return d < 1 ? null : { x: dx / d, y: 0, z: dz / d };
    }
    if (tgt && this.visible) {
      const dx = tgt.x - m.pos.x;
      const dz = tgt.z - m.pos.z;
      const d = Math.hypot(dx, dz);
      if (d < ALLY.strafeRange) {
        this.strafeIn -= dt;
        if (this.strafeIn <= 0) {
          this.strafe = this.rng.next() < 0.5 ? -1 : 1;
          this.strafeIn = this.rng.range(0.8, 1.8);
        }
        // Sideways, a little forward or back to hold ~12 m.
        const k = d > 12 ? 0.3 : -0.3;
        return { x: (-dz / d) * this.strafe * 0.8 + (dx / d) * k, y: 0, z: (dx / d) * this.strafe * 0.8 + (dz / d) * k };
      }
    }
    if (!this.push) return null;
    const move = this.navigate(sim, m.pos, this.push, 1);
    // Stuck behind something: pick somewhere else next time.
    if (this.lastPos && Math.hypot(m.pos.x - this.lastPos.x, m.pos.z - this.lastPos.z) < 0.6 * dt) this.stuck += dt;
    else this.stuck = Math.max(0, this.stuck - dt);
    this.lastPos = { ...m.pos };
    if (this.stuck > 2) {
      this.stuck = 0;
      this.push = { x: m.pos.x + this.rng.range(-12, 12), y: m.pos.y, z: m.pos.z + this.rng.range(-12, 12) };
      this.pushIn = 3;
      this.path = [];
    }
    return move;
  }

  /** A downed teammate nobody else is already reviving (humans first). */
  private patient(sim: Sim, p: SimPlayer): SimPlayer | null {
    const me = p.motor.state.pos;
    let best: SimPlayer | null = null;
    let bestScore = Infinity;
    for (const q of sim.players.values()) {
      if (q === p || q.health.state !== 'downed' || sim.hostile(p, q)) continue;
      // Someone else is on it (a pet's slow revive doesn't count: take over).
      if (q.health.reviver >= 0 && q.health.reviver !== p.slot && q.health.reviver < PET_REVIVER_BASE) continue;
      const s = q.motor.state.pos;
      const d = Math.hypot(s.x - me.x, s.z - me.z);
      if (d > ALLY.reviveRange) continue;
      const score = d * (q.ai ? 1.5 : 1);
      if (score < bestScore) {
        bestScore = score;
        best = q;
      }
    }
    return best;
  }

  /** The nearest human teammate still in the fight; another ally if every human is gone. */
  private leader(sim: Sim, p: SimPlayer): SimPlayer | null {
    const me = p.motor.state.pos;
    let best: SimPlayer | null = null;
    let bestScore = Infinity;
    for (const q of sim.players.values()) {
      if (q === p || q.health.state === 'dead' || sim.hostile(p, q)) continue;
      const s = q.motor.state.pos;
      const score = Math.hypot(s.x - me.x, s.z - me.z) + (q.ai ? 1000 : 0);
      if (score < bestScore) {
        bestScore = score;
        best = q;
      }
    }
    return best;
  }

  /** Walk to a spot just behind and beside the leader; teleport if left far behind or stuck. */
  private follow(sim: Sim, p: SimPlayer, leader: SimPlayer, dt: number): Vec3 | null {
    const me = p.motor.state.pos;
    const l = leader.motor.state;
    const dist = Math.hypot(l.pos.x - me.x, l.pos.z - me.z);
    if (dist > ALLY.leashRange || (this.stuck > ALLY.stuckTime && dist > ALLY.followStart)) {
      this.stuck = 0;
      this.path = [];
      if (sim.regroup(p, this.spot(l.pos, l.yaw, 2.5))) return null;
    }
    if (!this.following && dist > ALLY.followStart) this.following = true;
    if (!this.following) {
      this.stuck = 0;
      return null;
    }
    const spot = this.spot(l.pos, l.yaw, 2.2);
    const move = this.navigate(sim, me, spot, 1);
    if (!move || dist < 2.2) {
      this.following = false;
      this.stuck = 0;
      return null;
    }
    // Stuck: wanting to move but not getting anywhere.
    if (this.lastPos && Math.hypot(me.x - this.lastPos.x, me.z - this.lastPos.z) < 0.6 * dt) this.stuck += dt;
    else this.stuck = Math.max(0, this.stuck - dt);
    this.lastPos = { ...me };
    return move;
  }

  /** Behind the leader, fanned out by slot so allies don't stack up. */
  private spot(pos: Vec3, yaw: number, back: number): Vec3 {
    const side = [-1.6, 1.6, -0.8, 0.8][this.slot % 4] ?? 0;
    const fx = -Math.sin(yaw);
    const fz = -Math.cos(yaw);
    return { x: pos.x - fx * back + fz * side, y: pos.y, z: pos.z - fz * back - fx * side };
  }

  /** Follow a navmesh path (straight line without a level). Returns a unit move, or null on arrival. */
  private navigate(sim: Sim, from: Vec3, to: Vec3, amount: number): Vec3 | null {
    if (!sim.level) {
      const dx = to.x - from.x;
      const dz = to.z - from.z;
      const d = Math.hypot(dx, dz);
      return d < 0.4 ? null : { x: (dx / d) * amount, y: 0, z: (dz / d) * amount };
    }
    const changed = !this.goal || Math.hypot(to.x - this.goal.x, to.z - this.goal.z) > 1.2;
    this.repathIn -= 1 / 60;
    if (changed || this.repathIn <= 0 || this.path.length === 0) {
      const goal = sim.nav.closest(to, { x: 3, y: 3, z: 3 }) ?? to;
      this.goal = { ...to };
      this.path = sim.nav.path(from, goal) ?? [];
      this.pathIdx = 1;
      this.repathIn = 1;
    }
    if (this.path.length === 0) return null;
    const last = this.path.length - 1;
    while (this.pathIdx < last) {
      const c = this.path[this.pathIdx]!;
      if (Math.hypot(c.x - from.x, c.z - from.z) > 0.4) break;
      this.pathIdx++;
    }
    const c = this.path[Math.min(this.pathIdx, last)]!;
    const dx = c.x - from.x;
    const dz = c.z - from.z;
    const d = Math.hypot(dx, dz);
    if (this.pathIdx >= last && d < 0.5) return null;
    return { x: (dx / d) * amount, y: 0, z: (dz / d) * amount };
  }

  /** No teammate or hostage near the line of fire (friendly fire is on in Hardmode, and hostages always count). */
  private lineClear(sim: Sim, p: SimPlayer, from: Vec3, to: Vec3): boolean {
    const blockers: Vec3[] = [];
    for (const q of sim.players.values()) {
      if (q === p || q.health.state === 'dead' || sim.hostile(p, q)) continue;
      const s = q.motor.state;
      blockers.push({ x: s.pos.x, y: s.pos.y + (q.health.state === 'downed' ? 0.3 : 1.1), z: s.pos.z });
    }
    for (const h of sim.hostages) if (h.alive) blockers.push(h.chest);
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const dz = to.z - from.z;
    const len2 = dx * dx + dy * dy + dz * dz;
    for (const b of blockers) {
      const t = ((b.x - from.x) * dx + (b.y - from.y) * dy + (b.z - from.z) * dz) / len2;
      if (t < 0 || t > 1) continue;
      const cx = from.x + dx * t - b.x;
      const cy = from.y + dy * t - b.y;
      const cz = from.z + dz * t - b.z;
      if (Math.hypot(cx, cy * 0.6, cz) < ALLY.clearance) return false;
    }
    return true;
  }
}

function sameFoe(a: Foe, b: Foe): boolean {
  return a.kind === 'enemy' ? b.kind === 'enemy' && a.enemy === b.enemy : b.kind === 'player' && a.player === b.player;
}

function clamp(v: number, max: number): number {
  return Math.max(-max, Math.min(max, v));
}
