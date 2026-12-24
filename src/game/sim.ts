import { DIFFICULTIES, ENEMIES, type DifficultyDef, type DifficultyId, type EnemyDef } from '../content/enemies';
import { DEFAULT_LOADOUTS, FRAG, MELEE, zoomedLook, type Loadout, type WeaponDef } from '../content/weapons';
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
import { MOVE, PlayerMotor, type MotorState, type Vec3 } from './player/motor';
import { Dummy, RANGE_DUMMIES, type DummySpec } from './targets';
import { damageAt, explosionDamage, viewDir } from './weapons/ballistics';
import { WeaponUser, eyeOf, type WeaponWorld } from './weapons/weaponUser';
import { Hostage, HOSTAGE_ID_BASE } from './hostage';
import { MissionRun } from './mission/runtime';
import type { MissionCtx, MissionDef, RoleId } from './mission/types';
import { inBox } from '../world/levelSpec';
import { DRONE, MINE, distToRay, launch, stepDrone, type DronePad, type DroneState, type Mine, type Strike } from './drone';
import { makeTerminal, startHack, stepHack, type Terminal } from './hack';
import { bulletOffset, rightOf, spreadDir } from './weapons/ballistics';
import { VEHICLES, vehicleMarker, type VehicleKind } from '../content/vehicles';
import { Vehicle, wrap } from './vehicle';
import { BATTLE, Battle } from './battle';
import { PET, PET_REVIVER_BASE, Pet, type PetMode } from './pet';
import { HEAL_BOMB, inCloud, type HealCloud, type PowerUp } from './powerups';
import { BUILD, BUILD_SHAPES, Building, type BrickBlock, type PlayerBuild } from './building';
import type { PetId } from '../content/looks';

export type SimMode = 'range' | 'arena' | 'mission' | 'battle';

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
  /** A computer-controlled ally filling an empty slot: no role, no viewport, never presses mission buttons. */
  ai: boolean;
  /** Battle team (0 or 1). Everyone is on team 0 outside Battle. */
  team: number;
  /** In a vehicle or on a mounted gun: which, which seat, and the gun's zoom (0..1). */
  seat: { vehicle: number; seat: number; zoom: number; idle: number } | null;
  /** Healing bombs carried (thrown with Tactical). */
  healBombs: number;
  /** Service animal, if they brought one. */
  pet: Pet | null;
  /** Building mode: bricks carried, and whether they're placing blocks (D-pad ▼ / B). */
  bricks: number;
  build: PlayerBuild;
}

type HitRef =
  | { kind: 'dummy'; dummy: Dummy; head: boolean }
  | { kind: 'enemy'; enemy: Enemy; head: boolean }
  | { kind: 'player'; slot: number }
  | { kind: 'hostage'; hostage: Hostage }
  | { kind: 'vehicle'; vehicle: Vehicle };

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
  /** Building mode (BUILDING.md): the level's breakable blocks break into bricks players build with. Bricks theme only. */
  building?: boolean;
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
/** AI allies' bullets do this fraction of the damage, so humans stay the ones carrying the fight. */
export const ALLY_DAMAGE = 0.6;
/** In Battle, AI soldiers' damage by difficulty (they fight humans and each other). */
export const BOT_DAMAGE = { recruit: 0.5, veteran: 0.7, hardmode: 0.9 } as const;
/** Getting run over: damage per m/s of the vehicle's speed, above this speed. */
const RAM_DAMAGE = 7;
const RAM_SPEED = 3;
/** A crushing vehicle (tank) rolls over people above this speed, m/s. */
const CRUSH_SPEED = 0.5;
const CRUSH_REACH = 0.3;
/** A vehicle blowing up: blast around it. */
const WRECK_BLAST = { radius: 6, inner: 2, max: 120 } as const;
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
  /** Vehicles and mounted guns, by id (index). Placed from the level's `jeep_*`, `tank_*`, `mg_*`, `at_*` markers. */
  readonly vehicles: Vehicle[] = [];
  readonly battle: Battle | null;
  /** Power-up pickups (healing bombs): from `powerup_*` markers and beside each ammo crate. */
  readonly powerups: PowerUp[] = [];
  readonly healClouds: HealCloud[] = [];
  /** Building mode: breakable blocks, brick piles and what players built (null when off). */
  readonly building: Building | null = null;
  private nextCloud = 1;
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
      const colliders = this.level.boxes.map((b) =>
        this.world.createCollider(RAPIER.ColliderDesc.cuboid(b.half.x, b.half.y, b.half.z).setTranslation(b.pos.x, b.pos.y, b.pos.z).setRotation(b.rot)),
      );
      if (opts.building) this.building = new Building(this.world, this.level, colliders);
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
    this.battle = this.mode === 'battle' ? new Battle() : null;
    this.run = opts.mission ? new MissionRun(opts.mission.def, opts.mission.roles, opts.mission.startAt ?? 0) : null;
    (opts.dummies ?? []).forEach((spec) => this.addDummy(spec));
    for (const [name, m] of Object.entries(this.level?.markers ?? {})) {
      const v = vehicleMarker(name);
      if (v) this.addVehicle(v.kind, m.pos, m.yaw, v.team);
      if (name.startsWith('powerup_')) this.addPowerUp(m.pos);
    }
    // A healing bomb beside every ammo crate, on whichever side you can stand.
    for (const c of this.level?.ammoCrates ?? []) {
      for (const [dx, dz] of [[1.8, 0], [-1.8, 0], [0, 1.8], [0, -1.8]] as const) {
        const want = { x: c.x + dx, y: c.y, z: c.z + dz };
        const at = this.navMesh?.closest(want, { x: 0.4, y: 1.5, z: 0.4 });
        if (!at) continue;
        this.addPowerUp(at);
        break;
      }
    }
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
      // Allies hold Interact to revive; that must never count as a breach, valve or hostage press.
      pressed: (p, act) => !p.ai && (p.pressedActs & act) !== 0,
      held: (p, act) => !p.ai && (p.cmdActions & act) !== 0,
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
    w.steadyAim = p.weapons.steadyAim;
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

  /** Human players (AI allies don't scale enemy counts or unlock 3–4P objectives). */
  get playerCount(): number {
    let n = 0;
    for (const p of this.players.values()) if (!p.ai) n++;
    return n;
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

  addPlayer(slot: number, spawn: Vec3, yaw = 0, loadout?: Loadout, ai = false, team = 0): SimPlayer {
    this.removePlayer(slot);
    const motor = new PlayerMotor(this.world, spawn, yaw);
    const weapons = new WeaponUser(slot, loadout ?? (ai ? undefined : this.roleLoadout(slot)) ?? DEFAULT_LOADOUTS[slot % DEFAULT_LOADOUTS.length]!);
    // Allies never need to find the ammo crate.
    weapons.infiniteReserve = this.infiniteReserve || ai;
    weapons.steadyAim = this.difficulty.steadyAim && !ai;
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
      ai,
      team,
      seat: null,
      healBombs: HEAL_BOMB.start,
      bricks: this.building ? BUILD.everyoneStarts : 0,
      build: { on: false, shape: 0, turn: 0, spot: null },
      pet: null,
    };
    this.players.set(slot, p);
    this.hitRefs.set(motor.collider.handle, { kind: 'player', slot });
    return p;
  }

  /**
   * Battle: put a player in the air above their team's start (`team_a` / `team_b`
   * marker), `index` around the ring, parachute open.
   */
  addBattlePlayer(slot: number, team: number, index: number, ai: boolean): SimPlayer {
    const m = this.level?.markers[team === 0 ? 'team_a' : 'team_b'];
    const base = m?.pos ?? { x: team === 0 ? -10 : 10, y: 0, z: 0 };
    const yaw = m?.yaw ?? 0;
    const a = yaw + (index / BATTLE.teamSize) * Math.PI * 2 + 0.4;
    const r = BATTLE.dropSpread;
    const at = { x: base.x + Math.cos(a) * r, y: base.y + BATTLE.dropHeight + index * 1.5, z: base.z + Math.sin(a) * r };
    const p = this.addPlayer(slot, at, yaw, undefined, ai, team);
    p.motor.chute = true;
    p.spawn = { ...base };
    return p;
  }

  /** Opposing teams (Battle). Outside Battle everyone is on team 0. */
  hostile(a: SimPlayer, b: SimPlayer): boolean {
    return a.team !== b.team;
  }

  addVehicle(kind: VehicleKind, pos: Vec3, yaw: number, team = -1): Vehicle {
    const v = new Vehicle(this.vehicles.length, VEHICLES[kind], this.world, { ...pos }, yaw, team, (c) => this.solid(c));
    this.vehicles.push(v);
    this.hitRefs.set(v.collider.handle, { kind: 'vehicle', vehicle: v });
    return v;
  }

  /** What vehicles bump into: the level and each other, not people (they get pushed aside or run over). */
  private solid(c: RAPIER.Collider): boolean {
    const r = this.hitRefs.get(c.handle);
    return !r || r.kind === 'vehicle';
  }

  /** The vehicle a player is in, if any. */
  vehicleOf(p: SimPlayer): Vehicle | null {
    return p.seat ? (this.vehicles[p.seat.vehicle] ?? null) : null;
  }

  /** Sitting inside armor: can't be shot or blasted directly (the vehicle takes it). */
  protectedInVehicle(p: SimPlayer): boolean {
    const v = this.vehicleOf(p);
    return !!v && !v.def.seats[p.seat!.seat]!.exposed;
  }

  /** Give a player a service animal (or take it away). It appears beside them. */
  setPet(slot: number, kind: PetId): void {
    const p = this.players.get(slot);
    if (!p) return;
    p.pet = kind === 'none' ? null : new Pet(kind, slot);
  }

  addPowerUp(pos: Vec3): PowerUp {
    const u: PowerUp = { id: this.powerups.length, kind: 'healBomb', pos: { ...pos }, respawn: 0 };
    this.powerups.push(u);
    return u;
  }

  removePlayer(slot: number): void {
    const p = this.players.get(slot);
    if (!p) return;
    if (p.seat) this.leaveVehicle(p);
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
    this.stepVehicles(dt);
    this.stepPets(dt);
    this.stepPowerUps(dt);
    this.stepBricks();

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
        if (!p.prompt && p.health.state === 'up') p.prompt = this.vehiclePrompt(p);
      }
    } else if (this.vehicles.length > 0) {
      for (const p of this.players.values()) p.prompt = p.health.state === 'up' ? this.vehiclePrompt(p) : null;
    }
    this.battle?.step(dt, [...this.players.values()].map((p) => ({ team: p.team, state: p.health.state })));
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

    for (const g of this.grenades.step(dt)) {
      if (g.kind === 'heal') this.healBurst(g.owner, g.pos);
      else this.explode(g.owner, g.pos);
    }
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

    // Everyone down or dead at once: mission failed. In a mission, so is every
    // human bleeding out while allies are still standing (they can't do the objectives).
    const all = [...this.players.values()];
    const humans = all.filter((p) => !p.ai);
    const nobodyUp = all.length > 0 && all.every((p) => p.health.state !== 'up');
    const humansGone = !!this.run && humans.length > 0 && humans.every((p) => p.health.state === 'dead');
    if (nobodyUp || humansGone) {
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
      if (p.seat) this.leaveVehicle(p);
    }
    if (p.seat) {
      this.stepSeated(p, cmd, dt);
      return;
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
    if (h.state === 'up' && !p.interact && pressed(cmd, p.prevCmd, Act.Interact) && (this.startDevice(p) || this.board(p))) return;
    // X is "use" while something is in reach; tapping it doesn't also reload.
    if (p.interact || p.prompt) c = { ...c, actions: c.actions & ~Act.Reload };
    if (using) c = { ...c, moveX: 0, moveY: 0, actions: c.actions & ~(Act.Fire | Act.Ads | Act.Lethal | Act.Melee | Act.Swap) };
    // Building: RT places, X changes the shape, Y turns it; the gun stays down.
    const build = this.building && h.state === 'up' && !using ? p.build : null;
    if (this.building && pressed(cmd, p.prevCmd, Act.Gadget)) {
      p.build.on = h.state === 'up' && !p.build.on;
      this.emit({ type: 'buildMode', slot: p.slot, on: p.build.on });
    }
    if (h.state !== 'up') p.build.on = false;
    if (build?.on) {
      if (pressed(cmd, p.prevCmd, Act.Reload)) build.shape = (build.shape + 1) % BUILD_SHAPES.length;
      if (pressed(cmd, p.prevCmd, Act.Swap)) build.turn = (build.turn + 1) % 4;
      c = { ...c, actions: c.actions & ~(Act.Fire | Act.Ads | Act.Reload | Act.Swap | Act.Lethal | Act.Tactical | Act.Melee) };
    }

    const m = p.motor.state;
    const w = p.weapons;
    const level = c.aimAssist;
    const assist = level > 0;

    // Look sensitivity drops while aiming (weapon tuning × the player's setting).
    const adsLook = 1 + (zoomedLook(w.def.adsZoom, w.def.adsLook) * c.adsLook - 1) * w.ads;
    let yawDelta = c.yawDelta * adsLook;
    let pitchDelta = c.pitchDelta * adsLook;

    const eyeBefore = eyeOf(m);
    const targets = assist ? this.assistTargets(p) : [];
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
    p.build.spot = null;
    if (build?.on && this.building) {
      const spot = this.building.findSpot(eyeOf(m), viewDir(m.yaw, m.pitch), m.yaw, build.shape, build.turn, this.levelBounds() ?? null, p.motor.body);
      const cost = BUILD_SHAPES[build.shape]!.cost;
      spot.ok &&= p.bricks >= cost;
      build.spot = spot;
      if (spot.ok && pressed(cmd, p.prevCmd, Act.Fire)) {
        this.building.place(spot);
        p.bricks -= cost;
        this.emit({ type: 'built', slot: p.slot, pos: { ...spot.pos } });
      }
    }
    if (h.state === 'up' && p.healBombs > 0 && pressed(cmd, p.prevCmd, Act.Tactical)) {
      p.healBombs--;
      this.grenades.throw(p.slot, eyeOf(m), viewDir(m.yaw, m.pitch), 'heal');
      this.emit({ type: 'healThrow', slot: p.slot });
    }
  }

  // ---------------------------------------------------------------- building

  /** A block broke (shot, blown up, or left with nothing under it). */
  private brokeBlock(b: BrickBlock): void {
    this.emit({ type: 'blockBroken', pos: { ...b.box.pos }, half: { ...b.box.half }, built: b.built });
  }

  /** Bullets on a block (true if it was one). */
  private shootBlock(collider: RAPIER.Collider, amount: number): boolean {
    const b = this.building?.blockFor(collider);
    if (!b || !this.building) return false;
    for (const f of this.building.damage(b, amount)) this.brokeBlock(f);
    return true;
  }

  /** Walk over a pile to pick its bricks up; piles drop when what they sat on breaks. */
  private stepBricks(): void {
    const bld = this.building;
    if (!bld) return;
    if (this.tick % 15 === 0) bld.settlePiles();
    for (const pile of [...bld.piles]) {
      for (const p of this.players.values()) {
        if (p.health.state !== 'up' || p.seat || p.bricks >= BUILD.maxBricks) continue;
        const s = p.motor.state.pos;
        if (Math.hypot(s.x - pile.pos.x, s.z - pile.pos.z) > BUILD.pickupRange || Math.abs(s.y - pile.pos.y) > 1.5) continue;
        const n = bld.take(pile, BUILD.maxBricks - p.bricks);
        p.bricks += n;
        if (n > 0) this.emit({ type: 'bricks', slot: p.slot, n, pos: { ...pile.pos } });
        break;
      }
    }
  }

  // ---------------------------------------------------------------- pets and power-ups

  /**
   * Pets follow their player; when the player goes down, the pet runs over and
   * revives them (slower than a teammate, then a cooldown). A teammate can take
   * over a pet's revive. Pets hide while their player rides a vehicle or
   * parachutes, and catch up if left far behind.
   */
  private stepPets(dt: number): void {
    for (const p of this.players.values()) {
      const pet = p.pet;
      if (!pet) continue;
      const h = p.health;
      const id = PET_REVIVER_BASE + p.slot;
      const m = p.motor.state;
      let mode: PetMode = 'follow';
      if (p.seat || p.motor.chute || (!m.grounded && m.vel.y < -6)) mode = 'hide';
      else if (h.state === 'dead') mode = 'wait';
      else if (h.state === 'downed' && pet.cooldown <= 0 && (h.reviver < 0 || h.reviver === id)) mode = 'revive';
      const beside = pet.step(dt, mode, { pos: m.pos, yaw: m.yaw, running: m.sprinting }, this.navMesh);
      pet.reviving = mode === 'revive' && beside;
      if (pet.reviving) {
        // Same revive as a teammate's, just slower.
        if (h.progressRevive(id, dt * (HEALTH.reviveTime / PET.reviveTime))) {
          p.motor.downed = false;
          pet.cooldown = PET.cooldown;
          pet.reviving = false;
          this.emit({ type: 'revived', slot: p.slot, by: id });
        }
      } else if (h.reviver === id) {
        h.cancelRevive();
      }
    }
  }

  /** Pickups: walk over one (with room to carry it) to take it; it comes back later. Clouds heal. */
  private stepPowerUps(dt: number): void {
    for (const u of this.powerups) {
      if (u.respawn > 0) {
        u.respawn = Math.max(0, u.respawn - dt);
        continue;
      }
      for (const p of this.players.values()) {
        if (p.health.state !== 'up' || p.seat || p.healBombs >= HEAL_BOMB.max) continue;
        const s = p.motor.state.pos;
        if (Math.hypot(s.x - u.pos.x, s.z - u.pos.z) > HEAL_BOMB.pickupRange || Math.abs(s.y - u.pos.y) > 1.5) continue;
        p.healBombs++;
        u.respawn = HEAL_BOMB.respawn;
        this.emit({ type: 'powerup', slot: p.slot, kind: u.kind, pos: { ...u.pos } });
        break;
      }
    }
    for (let i = this.healClouds.length - 1; i >= 0; i--) {
      const c = this.healClouds[i]!;
      c.left -= dt;
      if (c.left <= 0) {
        this.healClouds.splice(i, 1);
        continue;
      }
      for (const p of this.players.values()) {
        if (p.team !== c.team || p.seat || !inCloud(c, p.motor.state.pos)) continue;
        const h = p.health;
        if (h.state === 'up') h.hp = Math.min(HEALTH.max, h.hp + HEAL_BOMB.healRate * dt);
        // Downed: the bleed-out clock stops while you're in it.
        else if (h.state === 'downed') h.bleed = Math.min(h.bleedTotal, h.bleed + dt);
      }
    }
  }

  /** A healing bomb landed: a cloud for the thrower's side. */
  private healBurst(owner: number, pos: Vec3): void {
    const team = this.players.get(owner)?.team ?? 0;
    const at = this.navMesh?.closest(pos, { x: 1, y: 2, z: 1 }) ?? pos;
    const c: HealCloud = { id: this.nextCloud++, pos: { ...at }, radius: HEAL_BOMB.radius, left: HEAL_BOMB.duration, duration: HEAL_BOMB.duration, owner, team };
    this.healClouds.push(c);
    this.emit({ type: 'healCloud', pos: { ...at }, radius: c.radius });
  }

  // ---------------------------------------------------------------- vehicles

  /** The vehicle (and free seat) a player standing here can get into, nearest first. */
  boardable(p: SimPlayer): { vehicle: Vehicle; seat: number } | null {
    let best: { vehicle: Vehicle; seat: number } | null = null;
    let bestD = Infinity;
    const pos = p.motor.state.pos;
    for (const v of this.vehicles) {
      if (v.destroyed) continue;
      const seat = v.seats.indexOf(-1);
      if (seat < 0) continue;
      const l = v.toLocal(pos);
      const b = v.def.box;
      const dx = Math.max(0, Math.abs(l.x - b.at.x) - b.half.x);
      const dz = Math.max(0, Math.abs(l.z - b.at.z) - b.half.z);
      const d = Math.hypot(dx, dz);
      if (d > v.def.boardRange || l.y < -1.5 || l.y > 2.5) continue;
      if (d < bestD) {
        bestD = d;
        best = { vehicle: v, seat };
      }
    }
    return best;
  }

  /** Press Interact next to a vehicle or mounted gun: get in. */
  private board(p: SimPlayer): boolean {
    const b = this.boardable(p);
    if (!b) return false;
    this.enterSeat(p, b.vehicle, b.seat);
    return true;
  }

  enterSeat(p: SimPlayer, v: Vehicle, seat: number): void {
    if (p.seat) this.leaveVehicle(p);
    v.seats[seat] = p.slot;
    p.seat = { vehicle: v.id, seat, zoom: 0, idle: 0 };
    const s = v.def.seats[seat]!;
    if (!s.exposed) p.motor.setEnabled(false);
    p.motor.setCrouch(false);
    p.interact = null;
    p.snap = null;
    const m = p.motor.state;
    m.yaw = s.gun ? v.gunYaw : v.yaw;
    m.pitch = s.gun ? v.gunPitch : -0.12;
    m.vel.x = m.vel.y = m.vel.z = 0;
    this.placeOccupant(p, v);
    copyState(m, p.prev);
    this.emit({ type: 'vehicle', slot: p.slot, vehicle: v.id, on: true });
  }

  /** Get out beside the vehicle (driver's side first), or wherever there's room. */
  leaveVehicle(p: SimPlayer): void {
    const v = this.vehicleOf(p);
    if (!v || !p.seat) return;
    const i = p.seat.seat;
    v.seats[i] = -1;
    if (v.def.seats[i]!.drives) v.input.throttle = v.input.steer = 0;
    p.seat = null;
    const b = v.def.box;
    const sz = v.def.seats[i]!.at.z;
    const spots = [
      { x: b.at.x - b.half.x - 0.8, y: 0, z: sz },
      { x: b.at.x + b.half.x + 0.8, y: 0, z: sz },
      { x: 0, y: 0, z: b.at.z + b.half.z + 1 },
      { x: 0, y: 0, z: b.at.z - b.half.z - 1 },
    ];
    // Emplacements: step back off the gun.
    if (!v.def.mobile) spots.unshift({ x: 0, y: 0, z: 0.6 });
    let at = v.toWorld(spots[0]!);
    for (const s of spots) {
      const w = v.toWorld(s);
      const snapped = this.navMesh?.closest(w, { x: 0.6, y: 2, z: 0.6 });
      if (!this.navMesh || snapped) {
        at = snapped ?? w;
        break;
      }
    }
    if (p.health.state !== 'dead') p.motor.setEnabled(true);
    p.motor.teleport({ x: at.x, y: at.y + 0.05, z: at.z });
    p.motor.state.pitch = 0;
    copyState(p.motor.state, p.prev);
    this.emit({ type: 'vehicle', slot: p.slot, vehicle: v.id, on: false });
  }

  /** Swap (Y) moves to the next free seat (jeep: driver ⇄ gunner). */
  private switchSeat(p: SimPlayer): boolean {
    const v = this.vehicleOf(p)!;
    const n = v.seats.length;
    for (let k = 1; k < n; k++) {
      const j = (p.seat!.seat + k) % n;
      if (v.seats[j]! >= 0) continue;
      v.seats[p.seat!.seat] = -1;
      if (v.def.seats[p.seat!.seat]!.drives) v.input.throttle = v.input.steer = 0;
      p.seat = null;
      this.enterSeat(p, v, j);
      return true;
    }
    return false;
  }

  /** Driving and/or aiming the gun: look turns the gun (or the chase camera), the left stick drives. */
  private stepSeated(p: SimPlayer, cmd: PlayerCommand, dt: number): void {
    const v = this.vehicleOf(p)!;
    const seat = v.def.seats[p.seat!.seat]!;
    const m = p.motor.state;
    p.interact = null;
    p.weapons.step({ ...EMPTY_COMMAND }, { ...EMPTY_COMMAND }, dt, m, this);
    if (pressed(cmd, p.prevCmd, Act.Interact)) {
      this.leaveVehicle(p);
      return;
    }
    if (pressed(cmd, p.prevCmd, Act.Swap) && this.switchSeat(p)) return;

    const zoomWanted = seat.gun && has(cmd, Act.Ads) ? 1 : 0;
    p.seat!.zoom += Math.max(-dt / 0.18, Math.min(dt / 0.18, zoomWanted - p.seat!.zoom));
    const gw = v.gun.weapon;
    const look = 1 + (zoomedLook(gw.adsZoom, gw.adsLook) * cmd.adsLook - 1) * p.seat!.zoom;
    m.yaw = wrap(m.yaw + cmd.yawDelta * look);
    m.pitch = Math.max(-1.2, Math.min(1.2, m.pitch + cmd.pitchDelta * look));
    m.vel.x = m.vel.y = m.vel.z = 0;

    if (seat.drives) {
      v.input.throttle = cmd.moveY;
      v.input.steer = cmd.moveX;
      if (!seat.gun) {
        // Jeep driver: the chase camera drifts back behind the jeep when you stop looking around.
        const looking = Math.abs(cmd.yawDelta) > 1e-4 || Math.abs(cmd.pitchDelta) > 1e-4;
        p.seat!.idle = looking ? 0 : p.seat!.idle + dt;
        if (p.seat!.idle > 1) {
          m.yaw = wrap(m.yaw + Math.max(-3 * dt, Math.min(3 * dt, wrap(v.yaw - m.yaw))));
          m.pitch += (-0.15 - m.pitch) * Math.min(1, 3 * dt);
        }
        return;
      }
    }
    if (!seat.gun) return;
    if (v.def.gun.arc !== null || !seat.drives) {
      // First person on the gun: your view is the gun.
      const c = v.clampAim(m.yaw, m.pitch);
      m.yaw = c.yaw;
      m.pitch = c.pitch;
    }
    v.aimYaw = m.yaw;
    v.aimPitch = m.pitch;
    if (has(cmd, Act.Fire) && v.ready && !(v.gun.blast && !pressed(cmd, p.prevCmd, Act.Fire))) this.fireMounted(p, v);
    else if (pressed(cmd, p.prevCmd, Act.Fire) && !v.ready) this.emit({ type: 'dryFire', slot: p.slot });
  }

  /** One shot from a mounted gun: bullets for the MG, an explosive round for the cannon and launcher. */
  private fireMounted(p: SimPlayer, v: Vehicle): void {
    const g = v.gun;
    const w = g.weapon;
    const { origin, dir } = v.muzzle();
    const moving = Math.abs(v.speed) > 0.5 ? 0.8 : 0;
    const spread = w.hipSpread + (w.adsSpread - w.hipSpread) * p.seat!.zoom + moving;
    const aim = spreadDir(Math.atan2(-dir.x, -dir.z), Math.asin(Math.max(-1, Math.min(1, dir.y))), spread, this.rng);
    const n = v.shots++;
    v.fired();
    if (!g.blast) {
      this.fireRays(p.slot, w, origin, [aim], n % 3 === 0, v.body);
      return;
    }
    // Explosive round: drops a little over distance, bursts where it lands.
    const d = this.ballisticDir(w.velocity!, w.range, origin, aim, v.body);
    const hit = this.world.castRayAndGetNormal(new RAPIER.Ray(origin, d), w.range, true, RAPIER.QueryFilterFlags.EXCLUDE_DYNAMIC, undefined, undefined, v.body);
    const dist = hit ? hit.timeOfImpact : w.range;
    const end = { x: origin.x + d.x * dist, y: origin.y + d.y * dist, z: origin.z + d.z * dist };
    p.stats.shots++;
    this.makeNoise(p.slot, origin);
    this.emit({ type: 'shot', slot: p.slot, weapon: w.id, origin, end, hitNormal: hit ? { x: hit.normal.x, y: hit.normal.y, z: hit.normal.z } : null, tracer: true, surface: hit ? 'world' : null });
    if (!hit) return;
    const ref = this.hitRefs.get(hit.collider.handle);
    if (ref?.kind === 'vehicle' && this.canHurtVehicle(p, ref.vehicle)) {
      this.damageVehicle(ref.vehicle, g.blast.direct * ref.vehicle.def.blastMult, p.slot);
      this.emit({ type: 'hit', slot: p.slot, head: false, kill: ref.vehicle.destroyed, damage: g.blast.direct, friendly: false });
    }
    // Burst just in front of the surface so walls don't swallow the blast.
    const at = { x: end.x - d.x * 0.3, y: end.y - d.y * 0.3, z: end.z - d.z * 0.3 };
    this.explode(p.slot, at, g.blast.radius, g.blast.inner, g.blast.max);
  }

  /** Drive every vehicle, carry its occupants along, and push (or run over) anyone in the way. */
  private stepVehicles(dt: number): void {
    for (const v of this.vehicles) {
      v.step(dt);
      for (let i = 0; i < v.seats.length; i++) {
        const p = this.players.get(v.seats[i]!);
        if (p) this.placeOccupant(p, v);
      }
      if (v.def.mobile && !v.destroyed) this.shove(v);
    }
  }

  private placeOccupant(p: SimPlayer, v: Vehicle): void {
    const at = v.toWorld(v.def.seats[p.seat!.seat]!.at);
    const m = p.motor.state;
    m.pos.x = at.x;
    m.pos.y = at.y;
    m.pos.z = at.z;
    m.grounded = true;
    m.sprinting = false;
    p.motor.body.setNextKinematicTranslation(at);
  }

  /**
   * People overlapping a moving vehicle are pushed clear; hit fast enough, they get hurt.
   * A tank instead rolls over anyone it may hurt (the other team, or anyone with
   * friendly fire on): up or downed, they're killed outright and left behind it.
   */
  private shove(v: Vehicle): void {
    const b = v.def.box;
    const driver = this.players.get(v.driver);
    for (const q of this.players.values()) {
      if (q.seat || q.health.state === 'dead') continue;
      const l = v.toLocal(q.motor.state.pos);
      const lx = l.x - b.at.x;
      const lz = l.z - b.at.z;
      const ex = b.half.x + MOVE.radius;
      const ez = b.half.z + MOVE.radius;
      if (l.y < -1 || l.y > b.at.y + b.half.y) continue;
      const victim = !!driver && (this.hostile(driver, q) || this.friendlyFire);
      // A player's own movement keeps them just clear of the hull, so a tank reaches a little further.
      const reach = victim && v.def.crushes && Math.abs(v.speed) > CRUSH_SPEED ? CRUSH_REACH : 0;
      if (Math.abs(lx) >= ex + reach || Math.abs(lz) >= ez + reach) continue;
      if (reach > 0) {
        // Down, then finish: two hits so the kill and the death are both counted.
        let r = this.damagePlayer(q, 1e6, v.pos, driver!.slot);
        if (r === 'downed' || q.health.state === 'downed') r = this.damagePlayer(q, 1e6, v.pos, driver!.slot);
        if (r === 'died') continue;
      } else if (victim && Math.abs(v.speed) > RAM_SPEED) {
        this.damagePlayer(q, Math.abs(v.speed) * RAM_DAMAGE, v.pos, driver!.slot);
      }
      // Out the nearest side.
      const out = Math.abs(lx) / ex > Math.abs(lz) / ez ? { x: b.at.x + Math.sign(lx || 1) * (ex + 0.05), y: 0, z: l.z } : { x: l.x, y: 0, z: b.at.z + Math.sign(lz || 1) * (ez + 0.05) };
      const w = v.toWorld(out);
      q.motor.teleport({ x: w.x, y: q.motor.state.pos.y, z: w.z });
    }
  }

  /** Whose vehicle is it right now: its occupants' team, or nobody's when empty. */
  vehicleTeam(v: Vehicle): number {
    for (const s of v.seats) {
      const p = this.players.get(s);
      if (p) return p.team;
    }
    return -1;
  }

  /** Empty vehicles take damage from anyone; manned ones from the other team (or anyone with friendly fire). */
  private canHurtVehicle(shooter: SimPlayer | undefined, v: Vehicle): boolean {
    if (!shooter) return true;
    const team = this.vehicleTeam(v);
    return team < 0 || team !== shooter.team || this.friendlyFire;
  }

  private damageVehicle(v: Vehicle, amount: number, by: number): void {
    if (v.damage(amount, by)) this.destroyVehicle(v);
  }

  /** Everyone inside is thrown out, then it blows up around them. */
  private destroyVehicle(v: Vehicle): void {
    for (const s of [...v.seats]) {
      const p = this.players.get(s);
      if (p) this.leaveVehicle(p);
    }
    const center = v.toWorld(v.def.box.at);
    this.emit({ type: 'vehicleDestroyed', id: v.id, pos: { ...center } });
    this.explode(v.lastHitBy, center, WRECK_BLAST.radius, WRECK_BLAST.inner, WRECK_BLAST.max);
  }

  /** HUD hint: get in (on foot, next to one) or how to get out and switch seats. */
  private vehiclePrompt(p: SimPlayer): string | null {
    const v = this.vehicleOf(p);
    if (v) {
      const other = v.seats.length > 1 && v.seats.some((s) => s < 0) ? ' · {swap} switch seat' : '';
      return `{interact} get out${other}`;
    }
    const b = this.boardable(p);
    return b ? `Press {interact} to ${b.vehicle.def.seats[b.seat]!.label}` : null;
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
      if (q === p || q.health.state !== 'downed' || this.hostile(p, q)) continue;
      if (q.health.reviver >= 0 && q.health.reviver !== p.slot && q.health.reviver < PET_REVIVER_BASE) continue;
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

  /** Hurt a player. `source` is the player who did it (-1 = an enemy or the world). */
  private damagePlayer(p: SimPlayer, amount: number, from: Vec3, source: number): 'hurt' | 'downed' | 'died' | 'none' {
    p.health.bleedOut = this.bleedOutTime();
    const r = p.health.damage(amount);
    if (r === 'none') return r;
    const s = source >= 0 ? this.players.get(source) : undefined;
    const friendly = !!s && !this.hostile(s, p);
    if (s && friendly) s.stats.friendlyHits++;
    // Battle: putting an opponent down counts as a kill.
    if (s && !friendly && r === 'downed') s.stats.kills++;
    this.emit({ type: 'playerHit', slot: p.slot, amount, from: { ...from }, friendly });
    if (r === 'downed') {
      this.goDown(p);
    } else if (r === 'died') {
      this.onDied(p);
    }
    return r;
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
    // Battle: a fixed, shorter clock (teams are full, and the other side is trying to finish you).
    if (this.battle) return Math.max(8, this.difficulty.bleedOut * 0.6);
    return Math.max(8, this.difficulty.bleedOut - 2 * Math.max(0, this.playerCount - 2));
  }

  /** How hard AI-controlled players hit (allies are weaker so humans carry the fight). */
  private get aiDamage(): number {
    return this.battle ? BOT_DAMAGE[this.difficulty.id] : ALLY_DAMAGE;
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

  private assistTargets(p: SimPlayer): AssistTarget[] {
    const out: AssistTarget[] = this.dummies.filter((d) => d.alive).map((d) => ({ center: d.chest }));
    for (const e of this.enemies) if (e.alive) out.push({ center: e.chest });
    for (const t of this.targets) {
      const q = this.players.get(t.slot);
      if (q && this.hostile(p, q) && !this.protectedInVehicle(q)) out.push({ center: t.chest });
    }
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
    if (hit && !ref) this.shootBlock(hit.collider, w.damage);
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

  /** Move an AI ally that fell too far behind (or got stuck) next to its leader. */
  regroup(p: SimPlayer, near: Vec3): boolean {
    const at = this.navMesh?.closest(near, { x: 2, y: 2, z: 2 });
    if (!at) return false;
    p.motor.teleport({ x: at.x, y: at.y + 0.05, z: at.z });
    copyState(p.motor.state, p.prev);
    return true;
  }

  /** Bring players who bled out back next to a teammate who is up (missions: on each objective). */
  respawnDead(): void {
    const ups = [...this.players.values()].filter((q) => q.health.state === 'up');
    const up = ups.find((q) => !q.ai) ?? ups[0];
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
    this.fireRays(slot, def, origin, dirs, tracer);
  }

  /** Hitscan shots from `origin`. `exclude`: the body the shots start inside (the shooter's, or their vehicle's). */
  private fireRays(slot: number, def: WeaponDef, origin: Vec3, dirs: Vec3[], tracer: boolean, exclude?: RAPIER.RigidBody): void {
    const shooter = this.players.get(slot);
    const own = exclude ?? shooter?.motor.body;
    let damage = 0;
    let head = false;
    let kill = false;
    let friendly = false;
    let any = false;
    const perTarget = new Map<Damageable, { amount: number; head: boolean; kill: boolean }>();
    if (shooter) shooter.stats.shots++;
    this.makeNoise(slot, origin);

    dirs.forEach((aim, i) => {
      const dir = def.velocity ? this.ballisticDir(def.velocity, def.range, origin, aim, own) : aim;
      const ray = new RAPIER.Ray(origin, dir);
      const hit = this.world.castRayAndGetNormal(ray, def.range, true, RAPIER.QueryFilterFlags.EXCLUDE_DYNAMIC, undefined, undefined, own);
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
        if (hit && this.shootBlock(hit.collider, damageAt(dist, def) * (shooter?.ai ? this.aiDamage : 1))) return;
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
      const headHit = (ref.kind === 'dummy' || ref.kind === 'enemy') && ref.head;
      const dmg = damageAt(dist, def) * (headHit ? def.headMultiplier : 1) * (shooter?.ai ? this.aiDamage : 1);
      if (ref.kind === 'player') {
        any = true;
        const target = this.players.get(ref.slot);
        if (!target) return;
        if (shooter && this.hostile(shooter, target)) {
          // Battle: the other team.
          damage += dmg;
          kill ||= this.damagePlayer(target, dmg, origin, slot) === 'downed';
          return;
        }
        friendly = true;
        if (this.friendlyFire) this.damagePlayer(target, dmg, origin, slot);
        return;
      }
      if (ref.kind === 'vehicle') {
        const v = ref.vehicle;
        const vd = dmg * v.def.bulletMult;
        if (vd <= 0 || v.destroyed || !this.canHurtVehicle(shooter, v)) return;
        any = true;
        damage += vd;
        this.damageVehicle(v, vd, slot);
        kill ||= v.destroyed;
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
    if (ref?.kind === 'player') {
      const target = this.players.get(ref.slot);
      if (!shooter || !target || !this.hostile(shooter, target)) return true;
      const r = this.damagePlayer(target, MELEE.damage, origin, slot);
      this.emit({ type: 'hit', slot, head: false, kill: r === 'downed', damage: MELEE.damage, friendly: false });
      return true;
    }
    if (!ref || ref.kind === 'hostage' || ref.kind === 'vehicle') return !!hit;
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
    if (this.building) for (const b of this.building.blast(pos, radius, inner, max)) this.brokeBlock(b);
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
    // Players: enemy blasts hurt everyone; a player's blast hurts the other team, and their own only with friendly fire.
    const ownerP = owner >= 0 ? this.players.get(owner) : undefined;
    for (const p of this.players.values()) {
      if (p.health.state === 'dead' || this.protectedInVehicle(p)) continue;
      const hostileBlast = owner < 0 || (ownerP !== undefined && this.hostile(ownerP, p));
      if (!hostileBlast && !this.friendlyFire) continue;
      const s = p.motor.state;
      const dmg = blast({ x: s.pos.x, y: s.pos.y + Math.min(1.1, s.eyeHeight - 0.4), z: s.pos.z });
      if (dmg <= 0) continue;
      const r = this.damagePlayer(p, dmg * (owner < 0 ? this.difficulty.damageMult : ownerP?.ai ? this.aiDamage : 1), pos, owner);
      if (ownerP && this.hostile(ownerP, p)) {
        damage += dmg;
        if (r === 'downed') kills++;
      }
    }
    for (const v of this.vehicles) {
      if (v.destroyed || !Number.isFinite(v.health) || !this.canHurtVehicle(ownerP, v)) continue;
      const dmg = blast(v.toWorld(v.def.box.at)) * v.def.blastMult;
      if (dmg <= 0) continue;
      this.damageVehicle(v, dmg, owner);
      if (ownerP) damage += dmg;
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
