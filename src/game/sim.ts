import { DIFFICULTIES, ENEMIES, type DifficultyDef, type DifficultyId, type EnemyDef } from '../content/enemies';
import { DEFAULT_LOADOUTS, FRAG, MELEE, type Loadout, type WeaponDef } from '../content/weapons';
import { Rng } from '../core/rng';
import { Act, has, pressed, type PlayerCommand, EMPTY_COMMAND } from '../input/command';
import { generateCover, type CoverPoint } from '../world/cover';
import type { LevelData } from '../world/level';
import { Nav } from '../world/nav';
import { RAPIER, createWorld } from '../world/physics';
import { Enemy, type AiContext, type AiTarget } from './ai/enemy';
import { SquadCoordinator } from './ai/squad';
import { anglesTo, assistBubble, findAssistTarget, frictionScale, rotationAssist, ASSIST, angleDiff, type AssistTarget } from './aimAssist';
import { Arena, type ArenaHost } from './arena';
import { ENEMY_ID_BASE, type SimEvent } from './events';
import { Grenades } from './grenades';
import { PING, Pings } from './pings';
import { HEALTH, Health } from './player/health';
import { PlayerMotor, type MotorState, type Vec3 } from './player/motor';
import { Dummy, RANGE_DUMMIES, type DummySpec } from './targets';
import { damageAt, explosionDamage, viewDir } from './weapons/ballistics';
import { WeaponUser, eyeOf, type WeaponWorld } from './weapons/weaponUser';
import { Hostage, HOSTAGE_ID_BASE } from './hostage';
import { MissionRun } from './mission/runtime';
import type { MissionCtx, MissionDef, RoleId } from './mission/types';
import { inBox } from '../world/levelSpec';
import { DRONE, MINE, distToRay, launch, stepDrone, type DronePad, type DroneState, type Mine, type Strike } from './drone';
import { makeTerminal, startHack, stepHack, type Terminal } from './hack';
import { bulletOffset, rightOf } from './weapons/ballistics';

export type SimMode = 'range' | 'arena' | 'mission';

export interface PlayerStats {
  kills: number;
  downs: number;
  revives: number;
  deaths: number;
  shots: number;
  hits: number;
  damage: number;
  friendlyHits: number;
}

export interface SimPlayer {
  slot: number;
  motor: PlayerMotor;
  weapons: WeaponUser;
  health: Health;
  /** State at the end of the previous tick, for render interpolation. */
  prev: MotorState;
  prevCmd: PlayerCommand;
  /** ADS snap in progress toward this target. */
  snap: AssistTarget | null;
  /** Something in reach to hold Interact on (revive a teammate, restock), with progress 0..1. */
  interact: { kind: 'revive' | 'ammo'; target: number; progress: number } | null;
  spawn: Vec3;
  stats: PlayerStats;
  /** Action bits newly pressed this tick (mission scripts read these). */
  pressedActs: number;
  /** Mission hint for this player right now ("press X to breach"); X doesn't reload while one shows. */
  prompt: string | null;
  /** Hold progress 0..1 for the prompt (valves, deploying the relay), or -1. */
  promptProgress: number;
  /** Action bits held this tick (mission scripts read these). */
  cmdActions: number;
  /** Flying the recon drone (Eye in the Sky); the body stands still at the relay. */
  drone: DroneState | null;
  /** Hacking this terminal (Uplink): can't move or shoot. */
  hack: string | null;
}

type HitRef =
  | { kind: 'dummy'; dummy: Dummy; head: boolean }
  | { kind: 'enemy'; enemy: Enemy; head: boolean }
  | { kind: 'player'; slot: number }
  | { kind: 'hostage'; hostage: Hostage };

/** Something players can damage, for health bars and hit events. */
interface Damageable {
  id: number;
  health: number;
  maxHealth: number;
  heavy: boolean;
}

export interface SimOptions {
  seed?: number;
  /** Defaults to the difficulty's setting in the arena (Hardmode turns it on), off elsewhere. */
  friendlyFire?: boolean;
  /** Reserve ammo never runs out (practice range). */
  infiniteReserve?: boolean;
  dummies?: DummySpec[];
  /** Level collision, navmesh and spawns. Without one, tests add their own colliders. */
  level?: LevelData;
  mode?: SimMode;
  difficulty?: DifficultyId;
  /** Mission mode: the mission, roles per player slot, and the objective to start at (checkpoint). */
  mission?: { def: MissionDef; roles: Map<number, RoleId[]>; startAt?: number };
}

/** Hold Interact this long at the ammo crate. */
const RESTOCK_TIME = 0.6;
const CRATE_RANGE = 1.8;
/** Enemies hear gunfire this far away. */
const HEARING_RANGE = 40;
/** Corpses stay this long before the body is removed. */
const CORPSE_TIME = 6;
/** Enemy rounds lose some punch at long range. */
const ENEMY_FALLOFF_START = 35;

/**
 * The shared world simulation. Takes one command per player per tick and
 * advances everything by a fixed step. No rendering, DOM or wall-clock time.
 */
export class Sim implements WeaponWorld, AiContext, ArenaHost {
  readonly world: RAPIER.World;
  readonly rng: Rng;
  readonly mode: SimMode;
  readonly difficulty: DifficultyDef;
  readonly level: LevelData | null;
  readonly players = new Map<number, SimPlayer>();
  readonly dummies: Dummy[] = [];
  readonly enemies: Enemy[] = [];
  readonly grenades: Grenades;
  readonly pings = new Pings();
  readonly cover: CoverPoint[];
  readonly squad: SquadCoordinator;
  readonly arena: Arena | null;
  readonly run: MissionRun | null;
  readonly hostages: Hostage[] = [];
  /** Events from the last step. */
  readonly events: SimEvent[] = [];
  targets: AiTarget[] = [];
  friendlyFire: boolean;
  infiniteReserve: boolean;
  tick = 0;
  private readonly navMesh: Nav | null;
  private readonly hitRefs = new Map<number, HitRef>();
  private nextEnemyId = ENEMY_ID_BASE;
  private nextSquad = 0;
  /** Per player: seconds until their gunfire can alert enemies again (cheap hearing). */
  private readonly noiseIn = new Map<number, number>();
  private readonly doorColliders = new Map<string, RAPIER.Collider>();
  readonly openDoors = new Set<string>();
  /** Where roles can launch the recon drone (missions set these). */
  readonly dronePads: DronePad[] = [];
  readonly strikes: Strike[] = [];
  /** Strike charges left, shared by the team. */
  strikeCharges: number = DRONE.charges;
  readonly mines: Mine[] = [];
  readonly terminals = new Map<string, Terminal>();
  /** Wind for long-range rounds, m/s (x, z), or null for none. Changes in gusts. */
  wind: { x: number; z: number } | null = null;
  private windBase = { x: 0, z: 0 };
  private windT = 0;
  private slowLeft = 0;
  private slowScale = 1;
  /** Per player: seconds until the next "ping it first" hint. */
  private readonly hintIn = new Map<number, number>();
  private readonly ctx: MissionCtx;
  private dt = 1 / 60;

  constructor(opts: SimOptions = {}) {
    this.world = createWorld();
    this.rng = new Rng(opts.seed ?? 1);
    this.mode = opts.mode ?? 'range';
    this.difficulty = DIFFICULTIES[opts.difficulty ?? 'veteran'];
    this.friendlyFire = opts.friendlyFire ?? (this.mode !== 'range' && this.difficulty.friendlyFire);
    this.infiniteReserve = opts.infiniteReserve ?? false;
    this.grenades = new Grenades(this.world);
    this.level = opts.level ?? null;
    if (this.level) {
      for (const b of this.level.boxes) {
        this.world.createCollider(RAPIER.ColliderDesc.cuboid(b.half.x, b.half.y, b.half.z).setTranslation(b.pos.x, b.pos.y, b.pos.z).setRotation(b.rot));
      }
      for (const [id, b] of Object.entries(this.level.doors)) {
        const desc = RAPIER.ColliderDesc.cuboid(b.half.x, b.half.y, b.half.z).setTranslation(b.pos.x, b.pos.y, b.pos.z).setRotation(b.rot);
        this.doorColliders.set(id, this.world.createCollider(desc));
      }
      this.navMesh = new Nav(this.level.navPositions, this.level.navIndices);
      this.cover = generateCover(this.level.boxes, this.navMesh);
    } else {
      this.navMesh = null;
      this.cover = [];
    }
    this.squad = new SquadCoordinator(this.difficulty.shooters + 1, this.difficulty.grenadeCooldown);
    this.arena = this.mode === 'arena' ? new Arena() : null;
    this.run = opts.mission ? new MissionRun(opts.mission.def, opts.mission.roles, opts.mission.startAt ?? 0) : null;
    (opts.dummies ?? []).forEach((spec) => this.addDummy(spec));
    const sim = this;
    this.ctx = {
      sim,
      get run() {
        return sim.run!;
      },
      get dt() {
        return sim.dt;
      },
      withRole: (role) => [...sim.players.values()].filter((p) => sim.run?.roles.get(p.slot)?.includes(role)),
      inVolume: (p, volume) => {
        const b = sim.level?.volumes[volume];
        if (!b) throw new Error(`Mission volume missing: ${volume}`);
        const pos = p.motor.state.pos;
        return inBox(b, { x: pos.x, y: pos.y + 0.9, z: pos.z });
      },
      pressed: (p, act) => (p.pressedActs & act) !== 0,
      held: (p, act) => (p.cmdActions & act) !== 0,
      marker: (name) => {
        const m = sim.level?.markers[name];
        if (!m) throw new Error(`Mission marker missing: ${name}`);
        return { ...m.pos };
      },
    };
  }

  /** Mission context for scripts and the HUD (objective text, prompts). */
  get missionCtx(): MissionCtx {
    return this.ctx;
  }

  /** Slow motion factor for the frame loop (1 = normal). The sim itself always steps the same. */
  get timeScale(): number {
    return this.slowLeft > 0 ? this.slowScale : 1;
  }

  newSquad(): number {
    return this.nextSquad++;
  }

  /** Remove a door's collider (scripts open breach doors and gates). */
  openDoor(id: string, breach = true): void {
    const c = this.doorColliders.get(id);
    if (!c || this.openDoors.has(id)) return;
    const t = c.translation();
    this.world.removeCollider(c, false);
    this.doorColliders.delete(id);
    this.openDoors.add(id);
    this.emit({ type: 'door', id, pos: { x: t.x, y: t.y, z: t.z }, open: true, breach });
  }

  /**
   * Close a gate again. Refuses (returns false) while anyone is standing in
   * the doorway, so nobody gets shut inside it.
   */
  closeDoor(id: string): boolean {
    const b = this.level?.doors[id];
    if (!b || !this.openDoors.has(id)) return true;
    const grown = { ...b, half: { x: b.half.x + 0.45, y: b.half.y + 0.5, z: b.half.z + 0.45 } };
    const bodies = [...[...this.players.values()].filter((p) => p.health.state !== 'dead').map((p) => p.motor.state.pos), ...this.enemies.filter((e) => e.alive).map((e) => e.pos)];
    if (bodies.some((pos) => inBox(grown, { x: pos.x, y: pos.y + 0.9, z: pos.z }))) return false;
    const desc = RAPIER.ColliderDesc.cuboid(b.half.x, b.half.y, b.half.z).setTranslation(b.pos.x, b.pos.y, b.pos.z).setRotation(b.rot);
    this.doorColliders.set(id, this.world.createCollider(desc));
    this.openDoors.delete(id);
    this.emit({ type: 'door', id, pos: { ...b.pos }, open: false, breach: false });
    return true;
  }

  /** Mission start: players whose role has a `start_<role>` marker begin there. */
  moveToRoleStarts(): void {
    for (const p of this.players.values()) {
      const role = this.run?.roles.get(p.slot)?.[0];
      const m = role ? this.level?.markers[`start_${role}`] : undefined;
      if (!m) continue;
      p.motor.teleport({ x: m.pos.x, y: m.pos.y + 0.05, z: m.pos.z });
      p.motor.state.yaw = m.yaw;
      p.spawn = { ...p.motor.state.pos };
      copyState(p.motor.state, p.prev);
    }
  }

  /** Swap a player's guns for another loadout (Long Shot's role swap). Full ammo. */
  setLoadout(p: SimPlayer, loadout: Loadout): void {
    const w = new WeaponUser(p.slot, loadout);
    w.infiniteReserve = this.infiniteReserve;
    w.grenades = p.weapons.grenades;
    p.weapons = w;
    p.snap = null;
  }

  /** The loadout a mission role carries, if it sets one. Solo runs can use the mission's own. */
  private roleLoadout(slot: number): Loadout | undefined {
    const run = this.run;
    const roles = run?.roles.get(slot);
    if (!run || !roles) return undefined;
    if (roles.length > 1 && run.def.soloLoadout) return run.def.soloLoadout;
    const all = [...run.def.roles.core, ...run.def.roles.extra];
    for (const r of roles) {
      const l = all.find((d) => d.id === r)?.loadout;
      if (l) return l;
    }
    return undefined;
  }

  // ---------------------------------------------------------------- mission devices

  /** Let these roles fly the recon drone from a pad volume (relay at the volume's floor). */
  addDronePad(volume: string, roles: string[]): void {
    const b = this.level?.volumes[volume];
    if (!b) throw new Error(`Mission volume missing: ${volume}`);
    this.dronePads.push({ volume, roles, relay: { x: b.pos.x, y: b.pos.y - b.half.y, z: b.pos.z } });
  }

  clearDronePads(): void {
    this.dronePads.length = 0;
    for (const p of this.players.values()) if (p.drone) this.landDrone(p);
  }

  landDrone(p: SimPlayer): void {
    if (!p.drone) return;
    p.drone = null;
    this.emit({ type: 'drone', slot: p.slot, on: false });
  }

  addMine(pos: Vec3): Mine {
    const m: Mine = { id: this.mines.length, pos: { ...pos }, revealed: false, live: true };
    this.mines.push(m);
    return m;
  }

  addTerminal(id: string, volume: string, roles: RoleId[], needed: number, period: number): Terminal {
    const t = makeTerminal(id, volume, roles, needed, period);
    this.terminals.set(id, t);
    return t;
  }

  /** Long Shot: wind of about `speed` m/s from `fromDeg` (0 = from the north), gusting. */
  setWind(speed: number, fromDeg: number): void {
    const a = (fromDeg * Math.PI) / 180;
    // Blowing from the north means moving toward +z.
    this.windBase = { x: -Math.sin(a) * speed, z: Math.cos(a) * speed };
    this.wind = { ...this.windBase };
  }

  private stepWind(dt: number): void {
    if (!this.wind) return;
    this.windT += dt;
    // Slow, smooth gusts: ±35% strength and a little swing in direction.
    const k = 1 + 0.35 * Math.sin(this.windT * 0.21) * Math.cos(this.windT * 0.087);
    const swing = 0.25 * Math.sin(this.windT * 0.13);
    const c = Math.cos(swing);
    const sn = Math.sin(swing);
    this.wind.x = (this.windBase.x * c - this.windBase.z * sn) * k;
    this.wind.z = (this.windBase.x * sn + this.windBase.z * c) * k;
  }

  /**
   * What a player's rangefinder (or any eye ray) sees: distance to the first
   * surface and whether that's an enemy, and which kind.
   */
  rangefind(slot: number): { dist: number; enemy: 'hvt' | 'guard' | null } | null {
    const p = this.players.get(slot);
    if (!p) return null;
    const m = p.motor.state;
    const eye = eyeOf(m);
    const dir = viewDir(m.yaw, m.pitch);
    const hit = this.world.castRay(new RAPIER.Ray(eye, dir), 600, true, RAPIER.QueryFilterFlags.EXCLUDE_DYNAMIC, undefined, undefined, p.motor.body);
    if (!hit) return null;
    const ref = this.hitRefs.get(hit.collider.handle);
    const enemy = ref?.kind === 'enemy' && ref.enemy.alive ? (ref.enemy.hvt ? 'hvt' : 'guard') : null;
    return { dist: hit.timeOfImpact, enemy };
  }

  /** Crosswind (m/s, + = pushes right) for a shot along `dir`. */
  crosswind(dir: Vec3): number {
    if (!this.wind) return 0;
    const r = rightOf(dir);
    return this.wind.x * r.x + this.wind.z * r.z;
  }

  /** `seconds` of real time at `scale` speed. */
  slowMo(seconds: number, scale: number): void {
    this.slowScale = scale;
    this.slowLeft = seconds * scale;
    this.emit({ type: 'slowMo', seconds, scale });
  }

  /** Teleport players to `${prefix}_<role>` if the level has one, else `${prefix}_1..4` (checkpoint restarts). */
  moveToMarkers(prefix: string): void {
    for (const p of this.players.values()) {
      const role = this.run?.roles.get(p.slot)?.[0];
      const m = (role ? this.level?.markers[`${prefix}_${role}`] : undefined) ?? this.level?.markers[`${prefix}_${p.slot + 1}`];
      if (!m) continue;
      p.motor.teleport({ x: m.pos.x, y: m.pos.y + 0.05, z: m.pos.z });
      p.motor.state.yaw = m.yaw;
      p.spawn = { ...p.motor.state.pos };
      copyState(p.motor.state, p.prev);
    }
  }

  /** Training: down a player with no bleed-out (Proving Ground revive drill). */
  trainingDown(p: SimPlayer): void {
    if (p.health.state !== 'up') return;
    p.health.bleedOut = 1e6;
    p.health.grace = 0;
    if (p.health.damage(1e6) === 'downed') this.goDown(p);
  }

  addHostage(pos: Vec3, yaw: number): Hostage {
    const at = this.navMesh?.closest(pos) ?? pos;
    const h = new Hostage(HOSTAGE_ID_BASE + this.hostages.length, this.world, { x: at.x, y: at.y + 0.05, z: at.z }, yaw);
    this.hostages.push(h);
    this.hitRefs.set(h.motor.collider.handle, { kind: 'hostage', hostage: h });
    return h;
  }

  private damageHostage(h: Hostage, amount: number, by: number): void {
    if (!h.alive) return;
    const killed = h.damage(amount);
    this.emit({ type: 'hostageHit', id: h.id, by, killed });
  }

  static withRange(opts: SimOptions = {}): Sim {
    return new Sim({ infiniteReserve: true, ...opts, mode: 'range', dummies: opts.dummies ?? RANGE_DUMMIES });
  }

  get nav(): Nav {
    if (!this.navMesh) throw new Error('This sim has no level navmesh');
    return this.navMesh;
  }

  get playerCount(): number {
    return this.players.size;
  }

  dispose(): void {
    this.navMesh?.dispose();
    this.world.free();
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
    const weapons = new WeaponUser(slot, loadout ?? this.roleLoadout(slot) ?? DEFAULT_LOADOUTS[slot % DEFAULT_LOADOUTS.length]!);
    weapons.infiniteReserve = this.infiniteReserve;
    const p: SimPlayer = {
      slot,
      motor,
      weapons,
      health: new Health(this.difficulty.bleedOut),
      prev: cloneState(motor.state),
      prevCmd: { ...EMPTY_COMMAND },
      snap: null,
      interact: null,
      spawn: { ...spawn },
      stats: { kills: 0, downs: 0, revives: 0, deaths: 0, shots: 0, hits: 0, damage: 0, friendlyHits: 0 },
      pressedActs: 0,
      prompt: null,
      promptProgress: -1,
      cmdActions: 0,
      drone: null,
      hack: null,
    };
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

  /** Spawn one enemy at a point (snapped to the navmesh). */
  addEnemy(type: EnemyDef['id'], pos: Vec3, squad = this.nextSquad++, yaw = 0): Enemy {
    const at = this.navMesh?.closest(pos) ?? pos;
    const e = new Enemy(this.nextEnemyId++, ENEMIES[type], squad, this.world, { x: at.x, y: at.y + 0.05, z: at.z }, yaw);
    this.enemies.push(e);
    this.hitRefs.set(e.motor.collider.handle, { kind: 'enemy', enemy: e, head: false });
    this.hitRefs.set(e.motor.headCollider!.handle, { kind: 'enemy', enemy: e, head: true });
    return e;
  }

  enemy(id: number): Enemy | undefined {
    return this.enemies.find((e) => e.id === id);
  }

  step(dt: number, commands: ReadonlyMap<number, PlayerCommand>): void {
    this.events.length = 0;
    this.dt = dt;
    if (this.slowLeft > 0) this.slowLeft -= dt;
    for (const [slot, t] of this.hintIn) this.hintIn.set(slot, t - dt);
    for (const d of this.dummies) d.step(dt);
    for (const [slot, t] of this.noiseIn) this.noiseIn.set(slot, t - dt);

    this.squad.maxAttackers = this.difficulty.shooters + this.players.size;
    this.squad.step(dt);
    this.arena?.step(dt, this);

    for (const p of this.players.values()) {
      copyState(p.motor.state, p.prev);
      const cmd = commands.get(p.slot) ?? EMPTY_COMMAND;
      p.pressedActs = cmd.actions & ~p.prevCmd.actions;
      p.cmdActions = cmd.actions;
      this.stepPlayer(p, cmd, dt);
      p.prevCmd = cmd;
    }

    this.refreshTargets();
    for (const e of this.enemies) e.step(dt, this);
    if (this.hostages.length > 0) {
      const up = new Map<number, Vec3>();
      for (const p of this.players.values()) if (p.health.state === 'up') up.set(p.slot, p.motor.state.pos);
      for (const h of this.hostages) h.step(dt, this.navMesh, up);
    }
    if (this.run) {
      this.run.step(this.ctx);
      const o = this.run.phase === 'running' ? this.run.current : null;
      for (const p of this.players.values()) {
        const pr = o?.prompt && p.health.state === 'up' ? o.prompt(this.ctx, p) : null;
        p.prompt = typeof pr === 'string' ? pr : (pr?.text ?? null);
        p.promptProgress = pr && typeof pr !== 'string' ? pr.progress : -1;
        if (!p.prompt && p.health.state === 'up') p.prompt = this.devicePrompt(p);
      }
    }
    this.stepStrikes(dt);
    this.stepMines();
    this.stepWind(dt);
    for (let i = this.enemies.length - 1; i >= 0; i--) {
      const e = this.enemies[i]!;
      if (e.alive || e.deadFor < CORPSE_TIME) continue;
      this.hitRefs.delete(e.motor.collider.handle);
      this.hitRefs.delete(e.motor.headCollider!.handle);
      e.motor.dispose();
      this.enemies.splice(i, 1);
    }

    for (const g of this.grenades.step(dt)) this.explode(g.owner, g.pos);
    this.pings.step(dt, (id) => {
      if (id < ENEMY_ID_BASE) {
        const d = this.dummies[id];
        return d?.alive ? { x: d.chest.x, y: d.chest.y + 1.2, z: d.chest.z } : null;
      }
      const e = this.enemy(id);
      return e?.alive ? { x: e.pos.x, y: e.pos.y + 2.1, z: e.pos.z } : null;
    });

    // Moves kinematic bodies and grenades so next tick's queries see them.
    this.world.step();
    this.grenades.syncPositions();

    // Everyone down or dead at once: mission failed.
    if (this.players.size > 0 && [...this.players.values()].every((p) => p.health.state !== 'up')) {
      this.arena?.fail(this);
      if (this.run && this.run.phase === 'running') this.run.fail(this.ctx, 'Everyone went down');
    }
    this.tick++;
  }

  // ---------------------------------------------------------------- players

  private stepPlayer(p: SimPlayer, cmd: PlayerCommand, dt: number): void {
    const h = p.health;
    if (h.step(dt)) this.onDied(p);
    if (h.state === 'dead') {
      p.interact = null;
      return;
    }

    if (h.state !== 'up') {
      if (p.drone) this.landDrone(p);
      if (p.hack) this.stopHack(p);
    }
    if (p.drone || p.hack) {
      // Flying or hacking: the body stays put and the guns stay down.
      if (p.drone) this.flyDrone(p, cmd, dt);
      else this.hackTick(p, cmd, dt);
      p.interact = null;
      p.motor.step({ ...EMPTY_COMMAND }, dt);
      p.weapons.step({ ...EMPTY_COMMAND }, { ...EMPTY_COMMAND }, dt, p.motor.state, this);
      return;
    }

    let c = cmd;
    if (h.state === 'downed') {
      // Crawling with the sidearm: no jumping, sprinting, swapping, frags or melee.
      c = { ...c, actions: c.actions & ~(Act.Jump | Act.Crouch | Act.Sprint | Act.SprintHold | Act.Swap | Act.Melee | Act.Lethal | Act.Tactical | Act.Interact) };
    }
    const using = h.state === 'up' && this.updateInteract(p, cmd, dt);
    if (h.state === 'up' && !p.interact && pressed(cmd, p.prevCmd, Act.Interact) && this.startDevice(p)) return;
    // X is "use" while something is in reach; tapping it doesn't also reload.
    if (p.interact || p.prompt) c = { ...c, actions: c.actions & ~Act.Reload };
    if (using) c = { ...c, moveX: 0, moveY: 0, actions: c.actions & ~(Act.Fire | Act.Ads | Act.Lethal | Act.Melee | Act.Swap) };

    const m = p.motor.state;
    const w = p.weapons;
    const level = c.aimAssist;
    const assist = level > 0;

    // Look sensitivity drops while aiming (weapon tuning × the player's setting).
    const adsLook = 1 + (w.def.adsLook * c.adsLook - 1) * w.ads;
    let yawDelta = c.yawDelta * adsLook;
    let pitchDelta = c.pitchDelta * adsLook;

    const eyeBefore = eyeOf(m);
    const targets = assist ? this.assistTargets() : [];
    const hit = assist ? findAssistTarget(eyeBefore, m.yaw, m.pitch, targets, w.ads, (t) => this.clear(eyeBefore, t.center), assistBubble(level)) : null;
    if (hit) {
      const f = frictionScale(hit, w.ads, level);
      yawDelta *= f;
      pitchDelta *= f;
    }

    p.motor.speedMult = w.moveMult;
    p.motor.sprintBlocked = w.blocksSprint;
    p.motor.step({ ...c, yawDelta, pitchDelta }, dt);

    if (hit) {
      const rot = rotationAssist(eyeBefore, eyeOf(m), hit, level);
      m.yaw += rot.yaw;
      m.pitch += rot.pitch;
    }

    // ADS snap: starting to aim near a target pulls toward it while ADS comes up.
    const adsStarting = has(c, Act.Ads) && !has(p.prevCmd, Act.Ads);
    if (assist && adsStarting) {
      const eye = eyeOf(m);
      const snap = findAssistTarget(eye, m.yaw, m.pitch, targets, 1, (t) => this.clear(eye, t.center), snapScale(eye, targets) * assistBubble(level));
      p.snap = snap?.target ?? null;
    }
    if (!has(c, Act.Ads) || w.ads >= 1) p.snap = null;
    if (p.snap) {
      const a = anglesTo(eyeOf(m), p.snap.center);
      const pull = Math.min(0.5, ASSIST.snapPull * level);
      m.yaw += angleDiff(a.yaw, m.yaw) * pull;
      m.pitch += angleDiff(a.pitch, m.pitch) * pull;
    }

    w.step(c, p.prevCmd, dt, m, this);
    if (pressed(cmd, p.prevCmd, Act.Ping)) this.ping(p);
  }

  /** Press Interact at a drone pad or a terminal: launch / start hacking. */
  private startDevice(p: SimPlayer): boolean {
    const roles = this.run?.roles.get(p.slot) ?? [];
    for (const pad of this.dronePads) {
      if (!pad.roles.some((r) => roles.includes(r)) || !this.ctx.inVolume(p, pad.volume)) continue;
      p.drone = launch(pad.relay, p.motor.state.yaw);
      this.emit({ type: 'drone', slot: p.slot, on: true });
      return true;
    }
    for (const t of this.terminals.values()) {
      if (t.done || t.slot >= 0 || !t.roles.some((r) => roles.includes(r)) || !this.ctx.inVolume(p, t.volume)) continue;
      p.hack = t.id;
      startHack(t, p.slot, this.rng);
      return true;
    }
    return false;
  }

  /** What Interact does here, if a device is in reach (shown when the objective has no prompt). */
  private devicePrompt(p: SimPlayer): string | null {
    if (p.drone) return `{interact} land · {fire} mark · {lethal} strike (${this.strikeCharges} left)`;
    if (p.hack) return null;
    const roles = this.run?.roles.get(p.slot) ?? [];
    if (this.dronePads.some((pad) => pad.roles.some((r) => roles.includes(r)) && this.ctx.inVolume(p, pad.volume))) return 'Press {interact} to fly the drone';
    for (const t of this.terminals.values()) {
      if (t.done || !t.roles.some((r) => roles.includes(r)) || !this.ctx.inVolume(p, t.volume)) continue;
      return t.slot >= 0 ? null : t.hits > 0 ? 'Press {interact} to resume the upload' : 'Press {interact} to start the upload';
    }
    return null;
  }

  private flyDrone(p: SimPlayer, cmd: PlayerCommand, dt: number): void {
    const d = p.drone!;
    const b = this.level ? this.levelBounds() : undefined;
    stepDrone(d, cmd, dt, b);
    if (pressed(cmd, p.prevCmd, Act.Interact)) {
      this.landDrone(p);
      return;
    }
    const dir = viewDir(d.yaw, d.pitch);
    if (pressed(cmd, p.prevCmd, Act.Fire) || pressed(cmd, p.prevCmd, Act.Ping)) this.droneMark(p, d.pos, dir);
    if (pressed(cmd, p.prevCmd, Act.Lethal) && this.strikeCharges > 0) {
      const hit = this.world.castRay(new RAPIER.Ray(d.pos, dir), 200, true, RAPIER.QueryFilterFlags.EXCLUDE_DYNAMIC);
      if (hit) {
        const t = hit.timeOfImpact;
        const pos = { x: d.pos.x + dir.x * t, y: d.pos.y + dir.y * t, z: d.pos.z + dir.z * t };
        this.strikeCharges--;
        this.strikes.push({ slot: p.slot, pos, left: DRONE.strikeDelay });
        this.emit({ type: 'strike', slot: p.slot, pos: { ...pos }, delay: DRONE.strikeDelay });
      }
    }
  }

  /** Drone mark: reveal buried mines near where you aim, else a normal ping. */
  private droneMark(p: SimPlayer, eye: Vec3, dir: Vec3): void {
    const hit = this.world.castRay(new RAPIER.Ray(eye, dir), 200, true, RAPIER.QueryFilterFlags.EXCLUDE_DYNAMIC);
    const len = hit ? hit.timeOfImpact + 1 : 200;
    let found = false;
    for (const m of this.mines) {
      if (!m.live || m.revealed || distToRay(m.pos, eye, dir, len) > DRONE.revealRadius) continue;
      m.revealed = true;
      found = true;
      this.emit({ type: 'mineRevealed', slot: p.slot, pos: { ...m.pos } });
    }
    if (!found) this.pingFrom(p.slot, eye, dir, 200);
  }

  private levelBounds(): [number, number, number, number] | undefined {
    const b = this.level?.boxes;
    if (!b || b.length === 0) return undefined;
    let x0 = Infinity;
    let z0 = Infinity;
    let x1 = -Infinity;
    let z1 = -Infinity;
    for (const box of b) {
      x0 = Math.min(x0, box.pos.x - box.half.x);
      z0 = Math.min(z0, box.pos.z - box.half.z);
      x1 = Math.max(x1, box.pos.x + box.half.x);
      z1 = Math.max(z1, box.pos.z + box.half.z);
    }
    return [x0, z0, x1, z1];
  }

  private stepStrikes(dt: number): void {
    for (let i = this.strikes.length - 1; i >= 0; i--) {
      const s = this.strikes[i]!;
      s.left -= dt;
      if (s.left > 0) continue;
      this.strikes.splice(i, 1);
      this.explode(s.slot, s.pos, DRONE.strikeRadius, DRONE.strikeInner, DRONE.strikeDamage);
      for (const m of this.mines) if (m.live && Math.hypot(m.pos.x - s.pos.x, m.pos.z - s.pos.z) < DRONE.strikeRadius) this.detonateMine(m, s.slot);
    }
  }

  /** Anyone walking onto a live mine sets it off. */
  private stepMines(): void {
    for (const m of this.mines) {
      if (!m.live) continue;
      for (const p of this.players.values()) {
        if (p.health.state === 'dead') continue;
        const s = p.motor.state.pos;
        if (Math.hypot(s.x - m.pos.x, s.z - m.pos.z) < MINE.trigger && Math.abs(s.y - m.pos.y) < 1.2) {
          this.detonateMine(m, -1);
          break;
        }
      }
    }
  }

  private detonateMine(m: Mine, owner: number): void {
    if (!m.live) return;
    m.live = false;
    this.explode(owner, m.pos, MINE.radius, MINE.inner, MINE.damage);
  }

  private hackTick(p: SimPlayer, cmd: PlayerCommand, dt: number): void {
    const t = this.terminals.get(p.hack!);
    if (!t || t.done || pressed(cmd, p.prevCmd, Act.Ads)) {
      this.stopHack(p);
      return;
    }
    const r = stepHack(t, p.pressedActs, dt, this.rng);
    if (r) this.emit({ type: 'hack', slot: p.slot, result: r });
    if (t.done) this.stopHack(p);
  }

  private stopHack(p: SimPlayer): void {
    const t = p.hack ? this.terminals.get(p.hack) : undefined;
    if (t) t.slot = -1;
    p.hack = null;
  }

  /**
   * Find what's in reach (a downed teammate first, then the ammo crate) and
   * advance the hold. Returns true while the player is busy using it.
   */
  private updateInteract(p: SimPlayer, cmd: PlayerCommand, dt: number): boolean {
    const pos = p.motor.state.pos;
    let found: { kind: 'revive' | 'ammo'; target: number } | null = null;
    let best: number = HEALTH.reviveRange;
    for (const q of this.players.values()) {
      if (q === p || q.health.state !== 'downed') continue;
      if (q.health.reviver >= 0 && q.health.reviver !== p.slot) continue;
      const d = Math.hypot(q.motor.state.pos.x - pos.x, q.motor.state.pos.z - pos.z);
      if (d < best && Math.abs(q.motor.state.pos.y - pos.y) < 1.5) {
        best = d;
        found = { kind: 'revive', target: q.slot };
      }
    }
    if (!found && this.level && p.weapons.needsAmmo() && !this.infiniteReserve) {
      this.level.ammoCrates.forEach((c, i) => {
        if (!found && Math.hypot(c.x - pos.x, c.z - pos.z) < CRATE_RANGE && Math.abs(c.y - pos.y) < 1.5) found = { kind: 'ammo', target: i };
      });
    }

    const prev = p.interact;
    const changed = !found || !prev || prev.kind !== found.kind || prev.target !== found.target;
    if (changed && prev?.kind === 'revive') this.stopReviving(p, prev.target);
    if (!found) {
      p.interact = null;
      return false;
    }
    if (changed) p.interact = { ...found, progress: 0 };
    const it = p.interact!;

    if (!has(cmd, Act.Interact)) {
      if (it.kind === 'revive') this.stopReviving(p, it.target);
      it.progress = 0;
      return false;
    }
    if (it.kind === 'revive') {
      const q = this.players.get(it.target)!;
      if (q.health.progressRevive(p.slot, dt)) {
        q.motor.downed = false;
        p.stats.revives++;
        this.emit({ type: 'revived', slot: q.slot, by: p.slot });
        p.interact = null;
      } else {
        it.progress = q.health.revive;
      }
      return true;
    }
    it.progress += dt / RESTOCK_TIME;
    if (it.progress >= 1) {
      p.weapons.refill();
      this.emit({ type: 'resupply', slot: p.slot });
      p.interact = null;
    }
    return true;
  }

  private stopReviving(p: SimPlayer, target: number): void {
    const q = this.players.get(target);
    if (q && q.health.reviver === p.slot) q.health.cancelRevive();
  }

  /** Mark what the player is looking at: an enemy (generously), else a spot in the world. */
  private ping(p: SimPlayer): void {
    const m = p.motor.state;
    this.pingFrom(p.slot, eyeOf(m), viewDir(m.yaw + p.weapons.recoilYaw, m.pitch + p.weapons.recoilPitch));
  }

  /** Ping along any ray (a player's eye, the drone camera, the rangefinder). */
  private pingFrom(slot: number, eye: Vec3, dir: Vec3, range: number = PING.range): void {
    const p = this.players.get(slot)!;
    const hit = this.world.castRay(new RAPIER.Ray(eye, dir), range, true, RAPIER.QueryFilterFlags.EXCLUDE_DYNAMIC, undefined, undefined, p.motor.body);
    const ref = hit ? this.hitRefs.get(hit.collider.handle) : undefined;
    if (ref?.kind === 'dummy' && ref.dummy.alive) {
      const d = ref.dummy;
      const added = this.pings.add(p.slot, 'enemy', { x: d.chest.x, y: d.chest.y + 1.2, z: d.chest.z }, d.id);
      if (added) this.emit({ type: 'ping', slot: p.slot, kind: 'enemy', pos: { ...added.pos } });
      return;
    }
    let enemy = ref?.kind === 'enemy' && ref.enemy.alive ? ref.enemy : null;
    if (!enemy) {
      let bestAngle = (PING.enemyConeDeg * Math.PI) / 180;
      for (const e of this.enemies) {
        if (!e.alive) continue;
        const v = { x: e.chest.x - eye.x, y: e.chest.y - eye.y, z: e.chest.z - eye.z };
        const len = Math.hypot(v.x, v.y, v.z);
        if (len > range) continue;
        const angle = Math.acos(Math.min(1, (v.x * dir.x + v.y * dir.y + v.z * dir.z) / len));
        if (angle < bestAngle && this.clear(eye, e.chest)) {
          bestAngle = angle;
          enemy = e;
        }
      }
    }
    let added = null;
    if (enemy) {
      added = this.pings.add(p.slot, 'enemy', { x: enemy.pos.x, y: enemy.pos.y + 2.1, z: enemy.pos.z }, enemy.id);
    } else if (hit) {
      const t = hit.timeOfImpact;
      added = this.pings.add(p.slot, 'location', { x: eye.x + dir.x * t, y: eye.y + dir.y * t + 0.05, z: eye.z + dir.z * t });
    }
    if (added) this.emit({ type: 'ping', slot: p.slot, kind: added.kind, pos: { ...added.pos } });
  }

  private damagePlayer(p: SimPlayer, amount: number, from: Vec3, source: number): void {
    p.health.bleedOut = this.bleedOutTime();
    const r = p.health.damage(amount);
    if (r === 'none') return;
    if (source >= 0) {
      const s = this.players.get(source);
      if (s) s.stats.friendlyHits++;
    }
    this.emit({ type: 'playerHit', slot: p.slot, amount, from: { ...from }, friendly: source >= 0 });
    if (r === 'downed') {
      this.goDown(p);
    } else if (r === 'died') {
      this.onDied(p);
    }
  }

  private goDown(p: SimPlayer): void {
    p.motor.downed = true;
    p.weapons.forceSidearm();
    p.snap = null;
    if (p.interact?.kind === 'revive') this.stopReviving(p, p.interact.target);
    p.interact = null;
    p.stats.downs++;
    this.emit({ type: 'downed', slot: p.slot });
  }

  private onDied(p: SimPlayer): void {
    p.motor.downed = false;
    p.motor.setEnabled(false);
    p.interact = null;
    p.stats.deaths++;
    this.emit({ type: 'died', slot: p.slot });
  }

  /** Shortens slightly per player beyond two: more people to come and help (PLAN.md §6). */
  private bleedOutTime(): number {
    return Math.max(8, this.difficulty.bleedOut - 2 * Math.max(0, this.players.size - 2));
  }

  private refreshTargets(): void {
    this.targets = [];
    for (const p of this.players.values()) {
      if (p.health.state === 'dead') continue;
      const s = p.motor.state;
      const eye = { x: s.pos.x, y: s.pos.y + s.eyeHeight, z: s.pos.z };
      const downed = p.health.state === 'downed';
      this.targets.push({
        slot: p.slot,
        pos: { ...s.pos },
        eye,
        chest: { x: eye.x, y: downed ? s.pos.y + 0.35 : eye.y - 0.45, z: eye.z },
        speed: Math.hypot(s.vel.x, s.vel.z),
        downed,
      });
    }
  }

  private assistTargets(): AssistTarget[] {
    const out: AssistTarget[] = this.dummies.filter((d) => d.alive).map((d) => ({ center: d.chest }));
    for (const e of this.enemies) if (e.alive) out.push({ center: e.chest });
    return out;
  }

  // ---------------------------------------------------------------- AiContext / ArenaHost

  /** Line of sight against the static level only: players, enemies and grenades don't block. */
  clear(from: Vec3, to: Vec3): boolean {
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const dz = to.z - from.z;
    const dist = Math.hypot(dx, dy, dz);
    if (dist < 1e-4) return true;
    const ray = new RAPIER.Ray(from, { x: dx / dist, y: dy / dist, z: dz / dist });
    const flags = RAPIER.QueryFilterFlags.EXCLUDE_DYNAMIC | RAPIER.QueryFilterFlags.EXCLUDE_KINEMATIC;
    return !this.world.castRay(ray, dist - 0.05, true, flags);
  }

  enemyFire(e: Enemy, origin: Vec3, dir: Vec3): void {
    const w = e.def.weapon;
    const hit = this.world.castRayAndGetNormal(new RAPIER.Ray(origin, dir), w.range, true, RAPIER.QueryFilterFlags.EXCLUDE_DYNAMIC, undefined, undefined, e.motor.body);
    const dist = hit ? hit.timeOfImpact : w.range;
    const ref = hit ? this.hitRefs.get(hit.collider.handle) : undefined;
    this.emit({
      type: 'shot',
      slot: -1,
      weapon: e.def.id,
      origin,
      end: { x: origin.x + dir.x * dist, y: origin.y + dir.y * dist, z: origin.z + dir.z * dist },
      hitNormal: hit ? { x: hit.normal.x, y: hit.normal.y, z: hit.normal.z } : null,
      tracer: this.rng.next() < 0.5,
      surface: !hit ? null : !ref ? 'world' : ref.kind === 'player' || ref.kind === 'hostage' ? 'player' : 'target',
      enemy: e.id,
    });
    if (ref?.kind === 'hostage') this.damageHostage(ref.hostage, w.damage * this.difficulty.damageMult, -1);
    if (ref?.kind !== 'player') return;
    const p = this.players.get(ref.slot);
    if (!p) return;
    const falloff = dist > ENEMY_FALLOFF_START ? 0.7 : 1;
    this.damagePlayer(p, w.damage * this.difficulty.damageMult * falloff, e.eye, -1);
  }

  enemyGrenade(_e: Enemy, origin: Vec3, vel: Vec3): void {
    this.grenades.launch(-1, origin, vel);
    this.emit({ type: 'throw', slot: -1, pos: { ...origin } });
  }

  aliveEnemies(): number {
    let n = 0;
    for (const e of this.enemies) if (e.alive) n++;
    return n;
  }

  /** Bring a squad in at an enemy spawn far from (and preferably out of sight of) every player. */
  spawnSquad(types: EnemyDef['id'][]): boolean {
    if (!this.level || !this.navMesh) return false;
    const players = [...this.players.values()].filter((p) => p.health.state !== 'dead');
    const scored = this.level.enemySpawns
      .map((s) => {
        let near = Infinity;
        let seen = false;
        for (const p of players) {
          const pos = p.motor.state.pos;
          near = Math.min(near, Math.hypot(s.x - pos.x, s.z - pos.z));
          seen ||= this.clear(eyeOf(p.motor.state), { x: s.x, y: s.y + 1.2, z: s.z });
        }
        return { s, near, seen };
      })
      .filter((c) => c.near > 22);
    if (scored.length === 0) return false;
    const hidden = scored.filter((c) => !c.seen);
    const pool = hidden.length > 0 ? hidden : scored;
    const at = this.rng.pick(pool).s;
    const squad = this.nextSquad++;
    // Face the middle of the map.
    const yaw = Math.atan2(at.x, at.z);
    types.forEach((type, i) => {
      const a = (i / types.length) * Math.PI * 2 + this.rng.range(0, 1);
      const r = i === 0 ? 0 : this.rng.range(1.2, 2.5);
      const enemy = this.addEnemy(type, { x: at.x + Math.cos(a) * r, y: at.y, z: at.z + Math.sin(a) * r }, squad, yaw);
      // Arriving squads already know roughly where the players are.
      const t = this.rng.pick(players);
      if (t) enemy.alert(t.slot, t.motor.state.pos);
    });
    return true;
  }

  /** Bring players who bled out back next to a teammate who is up (missions: on each objective). */
  respawnDead(): void {
    const up = [...this.players.values()].find((q) => q.health.state === 'up');
    if (!up) return;
    for (const p of this.players.values()) {
      if (p.health.state !== 'dead') continue;
      const at = this.navMesh?.closest({ ...up.motor.state.pos, x: up.motor.state.pos.x + 1 }) ?? up.motor.state.pos;
      p.motor.setEnabled(true);
      p.motor.teleport({ x: at.x, y: at.y + 0.05, z: at.z });
      copyState(p.motor.state, p.prev);
      p.health.respawn();
      p.weapons.refill();
      this.emit({ type: 'respawned', slot: p.slot });
    }
  }

  endOfWave(): void {
    for (const p of this.players.values()) {
      const h = p.health;
      if (h.state === 'dead') {
        p.motor.setEnabled(true);
        p.motor.teleport(p.spawn);
        copyState(p.motor.state, p.prev);
        this.emit({ type: 'respawned', slot: p.slot });
      } else if (h.state === 'downed') {
        this.emit({ type: 'revived', slot: p.slot, by: -1 });
      }
      h.respawn();
      p.motor.downed = false;
      p.weapons.refill();
    }
    this.pings.clear();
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
    const perTarget = new Map<Damageable, { amount: number; head: boolean; kill: boolean }>();
    if (shooter) shooter.stats.shots++;
    this.makeNoise(slot, origin);

    dirs.forEach((aim, i) => {
      const dir = def.velocity ? this.ballisticDir(def.velocity, def.range, origin, aim, shooter?.motor.body) : aim;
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
        surface: !hit ? null : !ref ? 'world' : ref.kind === 'player' || ref.kind === 'hostage' ? 'player' : 'target',
      });
      if (!ref) {
        // A shot landing on a revealed mine sets it off.
        for (const m of this.mines) {
          if (m.live && m.revealed && Math.hypot(m.pos.x - end.x, m.pos.y - end.y, m.pos.z - end.z) < MINE.shotRadius) this.detonateMine(m, slot);
        }
        return;
      }
      if (ref.kind === 'hostage') {
        any = true;
        friendly = true;
        this.damageHostage(ref.hostage, damageAt(dist, def), slot);
        return;
      }
      const headHit = ref.kind !== 'player' && ref.head;
      const dmg = damageAt(dist, def) * (headHit ? def.headMultiplier : 1);
      if (ref.kind === 'player') {
        friendly = true;
        any = true;
        const target = this.players.get(ref.slot);
        if (this.friendlyFire && target) this.damagePlayer(target, dmg, origin, slot);
        return;
      }
      any = true;
      damage += dmg;
      head ||= headHit;
      const { target, killed } = this.damageTarget(ref, dmg, slot, origin);
      kill ||= killed;
      const t = perTarget.get(target) ?? { amount: 0, head: false, kill: false };
      t.amount += dmg;
      t.head ||= headHit;
      t.kill ||= killed;
      perTarget.set(target, t);
    });

    for (const [d, t] of perTarget) this.emitDamage(slot, d, t.amount, t.head, t.kill);
    if (shooter && damage > 0) {
      shooter.stats.hits++;
      shooter.stats.damage += damage;
    }
    if (any) this.emit({ type: 'hit', slot, head, kill, damage, friendly: friendly && damage === 0 });
  }

  /**
   * Where a long-range round really goes: it leaves along `aim`, then falls and
   * drifts with the wind. The curved path is traced in short straight
   * segments; returns the straight direction from the muzzle to where it lands,
   * so the normal hit test along it finds the same thing.
   */
  private ballisticDir(velocity: number, range: number, origin: Vec3, aim: Vec3, exclude?: RAPIER.RigidBody): Vec3 {
    const flags = RAPIER.QueryFilterFlags.EXCLUDE_DYNAMIC;
    const cross = this.crosswind(aim);
    const r = rightOf(aim);
    const at = (d: number): Vec3 => {
      const o = bulletOffset(d, velocity, cross);
      return { x: origin.x + aim.x * d + r.x * o.drift, y: origin.y + aim.y * d - o.drop, z: origin.z + aim.z * d + r.z * o.drift };
    };
    const STEP = 8;
    let a = origin;
    let land = at(range);
    for (let d = STEP; d <= range; d += STEP) {
      const b = at(d);
      const len = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
      const dir = { x: (b.x - a.x) / len, y: (b.y - a.y) / len, z: (b.z - a.z) / len };
      const hit = this.world.castRay(new RAPIER.Ray(a, dir), len, true, flags, undefined, undefined, exclude);
      if (hit) {
        land = { x: a.x + dir.x * hit.timeOfImpact, y: a.y + dir.y * hit.timeOfImpact, z: a.z + dir.z * hit.timeOfImpact };
        break;
      }
      a = b;
    }
    // Aim a hair past the landing point so the straight test ray reaches it.
    const len = Math.hypot(land.x - origin.x, land.y - origin.y, land.z - origin.z) || 1;
    return { x: (land.x - origin.x) / len, y: (land.y - origin.y) / len, z: (land.z - origin.z) / len };
  }

  /** Damage a practice target or an enemy; returns it (for events) and whether it died. */
  private damageTarget(ref: Extract<HitRef, { kind: 'dummy' | 'enemy' }>, dmg: number, slot: number, from: Vec3): { target: Damageable; killed: boolean } {
    if (ref.kind === 'dummy') {
      const d = ref.dummy;
      if (d.shielded && !this.pings.list.some((pg) => pg.enemy === d.id)) {
        if ((this.hintIn.get(slot) ?? 0) <= 0) {
          this.hintIn.set(slot, 2.5);
          this.emit({ type: 'message', text: 'Shielded: ping it first (D-pad ▲ / Q)', seconds: 2.5, slot });
        }
        return { target: { id: d.id, health: d.health, maxHealth: d.maxHealth, heavy: d.heavy }, killed: false };
      }
      const killed = d.damage(dmg);
      return { target: { id: d.id, health: d.health, maxHealth: d.maxHealth, heavy: d.heavy }, killed };
    }
    const e = ref.enemy;
    const killed = e.damage(dmg, slot, from);
    if (killed) {
      this.squad.remove(e.id, e.squadId);
      const p = this.players.get(slot);
      if (p) p.stats.kills++;
    }
    return { target: { id: e.id, health: e.health, maxHealth: e.def.health, heavy: e.def.heavy }, killed };
  }

  /** Gunfire draws enemies within earshot (throttled per player). */
  private makeNoise(slot: number, at: Vec3): void {
    if ((this.noiseIn.get(slot) ?? 0) > 0) return;
    this.noiseIn.set(slot, 0.4);
    for (const e of this.enemies) {
      if (e.alive && Math.hypot(e.pos.x - at.x, e.pos.z - at.z) < HEARING_RANGE) e.alert(slot, { x: at.x, y: at.y - 1.6, z: at.z });
    }
  }

  melee(slot: number, origin: Vec3, dir: Vec3): boolean {
    const shooter = this.players.get(slot);
    const hit = this.world.castRay(new RAPIER.Ray(origin, dir), MELEE.range, true, RAPIER.QueryFilterFlags.EXCLUDE_DYNAMIC, undefined, undefined, shooter?.motor.body);
    const ref = hit ? this.hitRefs.get(hit.collider.handle) : undefined;
    if (!ref || ref.kind === 'player' || ref.kind === 'hostage') return !!hit;
    const { target, killed } = this.damageTarget(ref, MELEE.damage, slot, origin);
    this.emitDamage(slot, target, MELEE.damage, false, killed);
    this.emit({ type: 'hit', slot, head: false, kill: killed, damage: MELEE.damage, friendly: false });
    return true;
  }

  private emitDamage(slot: number, d: Damageable, amount: number, head: boolean, kill: boolean): void {
    this.emit({ type: 'damage', slot, target: d.id, amount, health: Math.max(0, d.health), maxHealth: d.maxHealth, head, kill, heavy: d.heavy });
  }

  throwGrenade(slot: number, origin: Vec3, dir: Vec3): void {
    this.grenades.throw(slot, origin, dir);
  }

  /** Rangefinder trigger: mark what it's pointed at, out to its full range. */
  useTool(slot: number, origin: Vec3, dir: Vec3): void {
    this.pingFrom(slot, origin, dir, 600);
  }

  /**
   * Frag damage. Players' frags hurt enemies and targets (and players only with
   * friendly fire on). Enemy frags hurt players only. Walls block the blast.
   */
  private explode(owner: number, pos: Vec3, radius: number = FRAG.radius, inner: number = FRAG.innerRadius, max: number = FRAG.maxDamage): void {
    this.emit({ type: 'explosion', pos: { ...pos }, radius });
    const from = { x: pos.x, y: pos.y + 0.15, z: pos.z };
    const blast = (to: Vec3) => {
      const dist = Math.hypot(to.x - pos.x, to.y - pos.y, to.z - pos.z);
      if (dist >= radius || !this.clear(from, to)) return 0;
      return explosionDamage(dist, radius, inner, max);
    };
    let damage = 0;
    let kills = 0;
    if (owner >= 0) {
      for (const d of this.dummies) {
        if (!d.alive) continue;
        const dmg = blast(d.chest);
        if (dmg <= 0) continue;
        damage += dmg;
        const { target, killed } = this.damageTarget({ kind: 'dummy', dummy: d, head: false }, dmg, owner, pos);
        if (killed) kills++;
        this.emitDamage(owner, target, dmg, false, killed);
      }
      for (const e of this.enemies) {
        if (!e.alive) continue;
        const dmg = blast(e.chest);
        if (dmg <= 0) continue;
        damage += dmg;
        const { target, killed } = this.damageTarget({ kind: 'enemy', enemy: e, head: false }, dmg, owner, pos);
        if (killed) kills++;
        this.emitDamage(owner, target, dmg, false, killed);
      }
    }
    if (owner < 0 || this.friendlyFire) {
      for (const p of this.players.values()) {
        if (p.health.state === 'dead') continue;
        const s = p.motor.state;
        const dmg = blast({ x: s.pos.x, y: s.pos.y + Math.min(1.1, s.eyeHeight - 0.4), z: s.pos.z });
        if (dmg > 0) this.damagePlayer(p, dmg * (owner < 0 ? this.difficulty.damageMult : 1), pos, owner);
      }
    }
    for (const h of this.hostages) {
      if (!h.alive) continue;
      const dmg = blast(h.chest);
      if (dmg > 0) this.damageHostage(h, dmg, owner);
    }
    if (damage > 0) this.emit({ type: 'hit', slot: owner, head: false, kill: kills > 0, damage, friendly: false });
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
