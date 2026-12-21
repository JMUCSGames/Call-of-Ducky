import * as THREE from 'three';
import { Sfx } from './audio/sfx';
import { DIFFICULTIES } from './content/enemies';
import { MISSION_DEFS } from './content/missions';
import { THEMES, initialTheme, nextTheme, saveTheme, soften, weaponName, type ThemeDef, type ThemeId } from './content/themes';
import { WEAPONS, type WeaponId } from './content/weapons';
import { GameLoop } from './core/loop';
import { DebugOverlay } from './debug/overlay';
import { ASSIST_LEVELS } from './game/aimAssist';
import type { SimEvent } from './game/events';
import { assignRoles } from './game/mission/runtime';
import type { MissionDef, RoleId } from './game/mission/types';
import { DIFFICULTY_ORDER, Progress, formatTime } from './game/progress';
import { HEALTH } from './game/player/health';
import { DRONE } from './game/drone';
import { HACK } from './game/hack';
import { holdMils, viewDir } from './game/weapons/ballistics';
import { Sim, type SimPlayer } from './game/sim';
import { GameView } from './game/view';
import { Btn } from './input/buttons';
import { Act, EMPTY_COMMAND, type PlayerCommand } from './input/command';
import { GamepadManager } from './input/gamepadManager';
import { glyph } from './input/glyphs';
import { aimAssistName } from './input/settings';
import { PLAYER_COLORS, PlayerSlots, type Slot } from './input/slots';
import { BotSource, KeyboardMouseSource, PadSource, type InputSource } from './input/sources';
import type { Renderer } from './render/renderer';
import { Hud, type HudMarker, type HudPlayer } from './ui/hud';
import { LobbyScreen, PauseScreen, ResultsScreen } from './ui/screens';
import { GREYBOX } from './world/greybox';
import { buildLevelData, buildLevelVisuals, disposeLevelVisuals, type LevelSpec, type LevelVisuals } from './world/levelSpec';
import type { LevelData } from './world/level';

type State = 'lobby' | 'playing' | 'paused' | 'results';

const FIRE_MODE_LABEL = { auto: 'AUTO', semi: 'SEMI', pump: 'PUMP', bolt: 'BOLT', tool: 'TOOL' } as const;

/** What the lobby can start: LB/RB picks the mode, LT/RT the difficulty. */
interface ModeDef {
  kind: 'mission' | 'arena' | 'range';
  id: string;
  name: string;
  detail: string;
  level: LevelSpec;
  mission?: MissionDef;
}

const MODES: ModeDef[] = [
  ...MISSION_DEFS.map((m): ModeDef => ({ kind: 'mission', id: m.id, name: m.name, detail: m.summary, level: m.level, mission: m })),
  { kind: 'arena', id: 'arena', name: 'Arena', detail: 'Survive 5 waves together on the greybox yard.', level: GREYBOX },
  { kind: 'range', id: 'range', name: 'Practice Range', detail: 'Targets and unlimited ammo. No enemies.', level: GREYBOX },
];

const DIFFICULTY_DETAIL = {
  recruit: 'Forgiving enemies, long bleed-out.',
  veteran: 'The intended challenge.',
  hardmode: 'Accurate enemies, short bleed-out.',
} as const;

/** Seconds between the mission ending and the results screen. */
const RESULTS_DELAY = 3;

/**
 * Top-level flow: lobby (join, pick a mode) → playing ⇄ paused → results →
 * retry or back to the lobby. Owns input polling and decides which sim/view
 * work runs each frame. Each mission gets a fresh Sim.
 */
export class App {
  private state: State = 'lobby';
  private readonly scene = new THREE.Scene();
  private levelSpec: LevelSpec;
  /** Cosmetic theme (lobby: Y / R). The level is rebuilt when it changes. */
  private themeId: ThemeId = initialTheme();
  private levelTheme: ThemeId;
  private levelData: LevelData;
  private sim: Sim;
  private readonly sfx = new Sfx();
  /** Sim events from this frame's ticks, handled once at render time. */
  private readonly frameEvents: SimEvent[] = [];
  private level: LevelVisuals;
  private readonly view: GameView;
  private readonly pads = new GamepadManager();
  private readonly slots = new PlayerSlots();
  private readonly kbm: KeyboardMouseSource;
  private readonly hud: Hud;
  private readonly lobby = new LobbyScreen();
  private readonly pause = new PauseScreen();
  private readonly results = new ResultsScreen();
  private readonly loop: GameLoop;
  private readonly debug: DebugOverlay;
  private readonly lobbyCamera = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 300);
  private readonly commands = new Map<number, PlayerCommand>();
  private lobbySignature = '';
  private pauseSignature = '';
  private lobbyTime = 0;
  private modeIndex = 0;
  private diffIndex = 1;
  /** Role each player picked in the lobby, by slot. */
  private readonly rolePrefs = new Map<number, RoleId>();
  /** Objective index the next run starts at (checkpoint retry). */
  private startAt = 0;
  /** Where a failed mission can be retried from. */
  private retryCheckpoint = 0;
  private readonly progress = new Progress();
  /** Radio lines on screen: text, seconds left, and for whom (undefined = everyone). */
  private radio: { text: string; left: number; slot?: number }[] = [];
  /** Counts down after the arena is won or lost, then shows results. */
  private endTimer = -1;

  constructor(private readonly renderer: Renderer) {
    this.levelSpec = this.mode.level;
    this.levelData = buildLevelData(this.levelSpec);
    this.levelTheme = this.themeId;
    this.level = buildLevelVisuals(this.scene, this.levelSpec, this.theme);
    this.sim = this.createSim();
    this.view = new GameView(renderer, this.scene, this.level);
    this.view.setTheme(this.theme);
    this.sfx.style = this.theme.sound;
    this.kbm = new KeyboardMouseSource(renderer.canvas);
    this.hud = new Hud(document.getElementById('hud-root')!);

    this.loop = new GameLoop({
      beforeFrame: (dt) => this.beforeFrame(dt),
      step: (dt) => this.step(dt),
      render: (alpha, frameSeconds) => this.render(alpha, frameSeconds),
    });
    this.debug = new DebugOverlay(renderer, this.loop);
    // Audio needs a user gesture. Keys and clicks always count; pad presses are
    // tried too (beforeFrame) since some browsers accept them.
    for (const type of ['keydown', 'pointerdown'] as const) window.addEventListener(type, () => this.sfx.resume());
    this.addDebugControls();

    const params = new URLSearchParams(location.search);
    // ?bots=N fills slots with wandering placeholder players (for 3–4P perf testing).
    const bots = Number(params.get('bots') ?? 0);
    for (let i = 0; i < Math.min(bots, 3); i++) this.addBot();
    // ?mode=<mission id>|arena|range and ?difficulty=recruit|veteran|hardmode preselect the lobby.
    // (?mode=recruit|veteran|hardmode still means the arena on that difficulty.)
    const modeParam = params.get('mode') ?? '';
    const asDiff = DIFFICULTY_ORDER.indexOf(modeParam as never);
    const pick = asDiff >= 0 ? MODES.findIndex((m) => m.kind === 'arena') : MODES.findIndex((m) => m.id === modeParam);
    if (pick >= 0) this.modeIndex = pick;
    const diff = DIFFICULTY_ORDER.indexOf((params.get('difficulty') ?? '') as never);
    if (diff >= 0 || asDiff >= 0) this.diffIndex = diff >= 0 ? diff : asDiff;
    this.useLevel(this.mode.level);

    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        if (this.state === 'playing') this.setState('paused');
        this.loop.stop();
      } else {
        this.loop.start();
      }
    });
    this.setState('lobby');
  }

  start(): void {
    this.loop.start();
  }

  /** Exposed for the browser console in dev builds. */
  get internals() {
    const app = this;
    return {
      get sim() {
        return app.sim;
      },
      view: this.view,
      pads: this.pads,
      slots: this.slots,
      loop: this.loop,
      renderer: this.renderer,
    };
  }

  private get mode(): ModeDef {
    return MODES[this.modeIndex]!;
  }

  private get theme(): ThemeDef {
    return THEMES[this.themeId];
  }

  private get difficulty() {
    return DIFFICULTIES[DIFFICULTY_ORDER[this.diffIndex]!];
  }

  /** Swap the level's visuals and data (lobby selection or mission start). */
  private useLevel(spec: LevelSpec): void {
    if (spec === this.levelSpec && this.levelTheme === this.themeId && this.view) return;
    if (spec !== this.levelSpec || this.levelTheme !== this.themeId) {
      disposeLevelVisuals(this.scene, this.level);
      this.levelSpec = spec;
      this.levelTheme = this.themeId;
      this.levelData = buildLevelData(spec);
      this.level = buildLevelVisuals(this.scene, spec, this.theme);
    }
    this.view?.setLevel(this.level);
  }

  /** Roles for the players in the lobby, honoring their picks (PLAN.md §6 role scaling). */
  private lobbyRoles(): Map<number, RoleId[]> {
    const def = this.mode.mission;
    if (!def) return new Map();
    const slots = this.slots.active.map((s) => s.index).sort((a, b) => a - b);
    const all = [...def.roles.core, ...def.roles.extra].map((r) => r.id);
    const taken = new Set<RoleId>();
    const order = slots.map((slot) => {
      const want = this.rolePrefs.get(slot);
      const pick = want && !taken.has(want) && all.includes(want) ? want : all.find((r) => !taken.has(r))!;
      taken.add(pick);
      return pick;
    });
    return assignRoles(def, slots, order);
  }

  /** D-pad up/down in the lobby: take the next role, swapping with whoever had it. */
  private cycleRole(slot: number, dir: number): void {
    const def = this.mode.mission;
    const roles = this.lobbyRoles();
    if (!def || roles.size < 2) return;
    const all = [...def.roles.core, ...def.roles.extra].map((r) => r.id).slice(0, Math.max(2, roles.size));
    for (const [s, r] of roles) this.rolePrefs.set(s, r[0]!);
    const mine = this.rolePrefs.get(slot)!;
    const next = all[(all.indexOf(mine) + dir + all.length) % all.length]!;
    const holder = [...this.rolePrefs.entries()].find(([s, r]) => r === next && s !== slot && roles.has(s));
    if (holder) this.rolePrefs.set(holder[0], mine);
    this.rolePrefs.set(slot, next);
  }

  private createSim(): Sim {
    const m = this.mode;
    // Seed per run: the sim is deterministic, but each attempt should play out differently.
    const seed = (Math.random() * 0x7fffffff) | 0;
    const level = this.levelData;
    const difficulty = this.difficulty.id;
    if (m.kind === 'range') return Sim.withRange({ level, seed });
    if (m.kind === 'arena') return new Sim({ level, mode: 'arena', difficulty, seed });
    return new Sim({ level, mode: 'mission', difficulty, seed, mission: { def: m.mission!, roles: this.lobbyRoles(), startAt: this.startAt } });
  }

  // ---------------------------------------------------------------- frame

  private beforeFrame(dt: number): void {
    this.pads.poll();
    this.loop.timeScale = this.state === 'playing' || this.state === 'results' ? this.sim.timeScale : 1;
    if (!this.sfx.running && [...this.pads.pads.values()].some((p) => p.anyJustPressed())) this.sfx.resume();
    if (this.state === 'lobby') this.updateLobby(dt);
    else if (this.state === 'results') this.updateResults();
    else this.updateInGame(dt);
  }

  private step(dt: number): void {
    if (this.state !== 'playing' && this.state !== 'results') return;
    this.commands.clear();
    if (this.state === 'playing') {
      for (const slot of this.slots.active) {
        this.commands.set(slot.index, slot.source.connected ? slot.source.command(dt, slot.settings) : EMPTY_COMMAND);
      }
    }
    this.sim.step(dt, this.commands);
    this.frameEvents.push(...this.sim.events);
  }

  private render(alpha: number, frameSeconds: number): void {
    this.renderer.beginFrame();
    if (this.state === 'lobby') {
      this.renderLobbyBackdrop();
    } else {
      this.view.sync(this.sim, alpha, frameSeconds);
      for (const e of this.frameEvents) this.handleEvent(e);
      this.view.render();
      this.updateHud(frameSeconds);
    }
    this.frameEvents.length = 0;
    this.debug.update(frameSeconds);
    this.kbm.endFrame();
  }

  // ---------------------------------------------------------------- lobby

  private updateLobby(dt: number): void {
    this.lobbyTime += dt;

    // Start: any joined human presses Start / Enter (checked before joins so
    // the press that joins keyboard doesn't also start the game).
    const humans = this.slots.active.filter((s) => s.source.kind !== 'bot');
    const startPressed = humans.some((s) =>
      s.source instanceof PadSource ? !!s.source.pad?.justPressed(Btn.Start) : s.source.confirmPressed(),
    );
    if (startPressed) {
      this.startMission();
      return;
    }

    // Join: unbound pad presses A or Start; keyboard presses Enter.
    for (const pad of this.pads.pads.values()) {
      if (this.slots.isBound(pad)) continue;
      if (pad.justPressed(Btn.South) || pad.justPressed(Btn.Start)) this.slots.join(new PadSource(pad));
    }
    if (!this.slots.active.some((s) => s.source === this.kbm) && this.kbm.joinPressed()) this.slots.join(this.kbm);

    this.handleAssistInput();

    // Mode: LB/RB (Q/E). Difficulty: LT/RT (Z/X). Own role: D-pad up/down (arrow keys).
    for (const s of humans) {
      const dir = s.source.cyclePressed();
      if (dir) {
        this.modeIndex = (this.modeIndex + dir + MODES.length) % MODES.length;
        this.useLevel(this.mode.level);
      }
      const d = s.source.difficultyPressed();
      if (d) this.diffIndex = Math.max(0, Math.min(DIFFICULTY_ORDER.length - 1, this.diffIndex + d));
      const r = s.source.rolePressed();
      if (r) this.cycleRole(s.index, r);
      if (s.source.altPressed()) this.setTheme(nextTheme(this.themeId, 1));
    }

    // Leave: View / Back / − (Backspace on keyboard). A disconnected pad frees its slot in the lobby.
    for (const slot of this.slots.active) {
      if (slot.source.backPressed() || (slot.source instanceof PadSource && !slot.source.connected)) {
        this.slots.leave(slot.index);
      }
    }

    const first = humans[0];
    const signature =
      this.slots.slots.map((s) => (s ? `${s.source.kind}:${s.source.label}:${s.settings.aimAssistLevel}` : '-')).join('|') +
      this.sfx.running +
      this.modeIndex +
      this.diffIndex +
      this.themeId +
      [...this.lobbyRoles()].map(([s, r]) => `${s}${r}`).join() +
      (first?.source.kind ?? '');
    if (signature !== this.lobbySignature) {
      this.lobbySignature = signature;
      const pad = first?.source instanceof PadSource ? first.source.pad : null;
      this.lobby.render(
        this.slots.slots,
        (src) => src.label,
        (slot) => leaveGlyph(slot.source),
        humans.length > 0,
        first ? startGlyph(first.source) : 'Start',
        this.sfx.running,
        {
          name: this.mode.name,
          detail: soften(this.theme, this.mode.kind === 'range' ? this.mode.detail : `${this.mode.detail} ${DIFFICULTY_DETAIL[this.difficulty.id]}`),
          prev: pad ? glyph(pad.profile.kind, Btn.LB) : 'Q',
          next: pad ? glyph(pad.profile.kind, Btn.RB) : 'E',
          stars: this.mode.mission ? this.progress.starText(this.mode.id) : '',
          difficulty:
            this.mode.kind === 'range'
              ? null
              : {
                  name: this.difficulty.name,
                  prev: pad ? glyph(pad.profile.kind, Btn.LT) : 'Z',
                  next: pad ? glyph(pad.profile.kind, Btn.RT) : 'X',
                  ff: this.difficulty.friendlyFire,
                },
          theme: { name: this.theme.name, blurb: this.theme.blurb, key: pad ? glyph(pad.profile.kind, Btn.North) : 'R' },
        },
        this.lobbyRoleCards(),
      );

    }
  }

  /** Switch the cosmetic theme (lobby only): level, characters, effects and sounds. */
  private setTheme(id: ThemeId): void {
    this.themeId = id;
    saveTheme(id);
    this.view.setTheme(this.theme);
    this.sfx.style = this.theme.sound;
    this.useLevel(this.mode.level);
  }

  /** D-pad left/right changes that player's own aim assist level (lobby and pause). */
  private handleAssistInput(): void {
    for (const slot of this.slots.active) {
      const pad = slot.source instanceof PadSource ? slot.source.pad : null;
      if (!pad) continue;
      const dir = pad.justPressed(Btn.Right) ? 1 : pad.justPressed(Btn.Left) ? -1 : 0;
      if (!dir) continue;
      const max = ASSIST_LEVELS.length - 1;
      slot.settings.aimAssistLevel = Math.max(0, Math.min(max, slot.settings.aimAssistLevel + dir));
    }
  }

  private renderLobbyBackdrop(): void {
    const t = this.lobbyTime * 0.08;
    const [minX, minZ, maxX, maxZ] = this.levelSpec.bounds;
    const cx = (minX + maxX) / 2;
    const cz = (minZ + maxZ) / 2;
    const r = Math.max(maxX - minX, maxZ - minZ) * 0.62;
    this.lobbyCamera.position.set(cx + Math.sin(t) * r, r * 0.45, cz + Math.cos(t) * r);
    this.lobbyCamera.lookAt(cx, 0, cz);
    this.lobbyCamera.aspect = this.renderer.aspect;
    this.lobbyCamera.updateProjectionMatrix();
    this.renderer.gl.setViewport(0, 0, this.renderer.canvas.clientWidth, this.renderer.canvas.clientHeight);
    this.renderer.gl.render(this.scene, this.lobbyCamera);
  }

  // ---------------------------------------------------------------- in game

  private startMission(fromCheckpoint = false): void {
    this.startAt = fromCheckpoint ? this.retryCheckpoint : 0;
    this.useLevel(this.mode.level);
    this.radio = [];
    this.removePlayers();
    this.sim.dispose();
    this.sim = this.createSim();
    this.view.reset();
    this.endTimer = -1;
    for (const slot of this.slots.active) {
      const spawn = this.levelData.playerSpawns[slot.index]!;
      this.sim.addPlayer(slot.index, spawn, this.levelData.markers[`spawn_${slot.index + 1}`]?.yaw ?? 0);
      this.view.addPlayer(slot.index, slot.color);
    }
    this.view.warmup();
    this.frameEvents.length = 0;
    this.setState('playing');
  }

  private removePlayers(): void {
    for (const slot of [0, 1, 2, 3]) {
      this.sim.removePlayer(slot);
      this.view.removePlayer(slot);
    }
  }

  private endMission(): void {
    this.removePlayers();
    // Pads that left during the mission free their slots now.
    for (const slot of this.slots.disconnected) this.slots.leave(slot.index);
    this.lobbySignature = '';
    this.setState('lobby');
  }

  private updateInGame(dt: number): void {
    this.slots.reclaim(this.pads);
    const lost = this.slots.disconnected;

    if (this.state === 'playing') {
      const phase = this.sim.arena?.phase ?? this.sim.run?.phase;
      if (phase === 'won' || phase === 'failed') {
        if (this.endTimer < 0) this.endTimer = RESULTS_DELAY;
        this.endTimer -= dt;
        if (this.endTimer <= 0) {
          this.showResults();
          return;
        }
      }
      if (lost.length > 0 || this.slots.active.some((s) => s.source.pausePressed())) this.setState('paused');
      return;
    }

    // Paused.
    this.handleAssistInput();
    if (this.slots.active.some((s) => s.source.backPressed())) {
      this.endMission();
      return;
    }
    if (lost.length === 0 && this.slots.active.some((s) => s.source.pausePressed())) {
      this.setState('playing');
      return;
    }
    const lines =
      lost.length > 0
        ? [
            `Reconnect the controller for ${lost.map((s) => `Player ${s.index + 1}`).join(', ')}.`,
            'Or press any button on another controller to take over.',
          ]
        : [
            ...(this.sim.run ? [`<b>${this.mode.name}</b> · ${this.difficulty.name}`] : []),
            '<b>Start</b> / <b>Menu</b> / <b>+</b> to resume',
            '<b>View</b> / <b>Back</b> / <b>−</b> to leave the mission',
            `<span style="opacity:.75">RT fire · LT aim · X reload · hold X revive / ammo · Y swap · RB ${this.theme.words.grenade.toLowerCase()} · D-pad ▲ ping · RS melee · LS sprint</span>`,
            '<span style="opacity:.6">Keyboard: P to resume, Backspace to leave · F revive · Q ping</span>',
          ];
    if (lost.length === 0) {
      const rows = this.slots.active
        .filter((s) => s.source.kind === 'pad')
        .map((s) => `<span style="color:${s.color};font-weight:700">P${s.index + 1}</span> aim assist: <b>◀ ${aimAssistName(s.settings)} ▶</b>`);
      if (rows.length) lines.push(`${rows.join(' &nbsp; ')}<br><small>Each player: D-pad left/right to change your own</small>`);
    }
    const sig = lines.join();
    if (sig !== this.pauseSignature) {
      this.pauseSignature = sig;
      this.pause.render(lost.length > 0 ? 'CONTROLLER DISCONNECTED' : 'PAUSED', lines);
    }
  }

  private showResults(): void {
    const rows = [...this.sim.players.values()].map((p) => ({
      color: PLAYER_COLORS[p.slot]!,
      name: `P${p.slot + 1}`,
      kills: p.stats.kills,
      revives: p.stats.revives,
      downs: p.stats.downs,
      deaths: p.stats.deaths,
      accuracy: p.stats.shots ? p.stats.hits / p.stats.shots : 0,
    }));
    const first = this.slots.active.find((s) => s.source.kind !== 'bot')?.source;
    const pad = first instanceof PadSource ? first.pad : null;
    const a = pad ? glyph(pad.profile.kind, Btn.South) : 'Enter';
    const y = pad ? glyph(pad.profile.kind, Btn.North) : 'R';
    const back = first ? leaveGlyph(first) : 'Backspace';
    const diff = this.difficulty.name;

    const run = this.sim.run;
    if (run) {
      const won = run.phase === 'won';
      const id = this.mode.id;
      let stars = '';
      let summary = `${this.mode.name} · ${diff} · ${formatTime(run.time)} (par ${formatTime(run.def.parTime)})`;
      if (won) {
        const prevBest = this.progress.best(id);
        // A run started from a checkpoint doesn't count for times.
        const fresh = this.startAt === 0 ? this.progress.clear(id, this.difficulty.id, run.time) : false;
        stars = this.progress.starText(id);
        if (fresh) summary += ` · new star for ${diff}!`;
        else if (this.startAt === 0 && prevBest !== undefined && run.time < prevBest) summary += ' · new best time!';
        if (this.startAt > 0) summary += ' · from checkpoint (no star)';
      }
      this.retryCheckpoint = won ? 0 : run.checkpoint;
      const hints = won
        ? `<b>${a}</b> play again · <b>${back}</b> back to the lobby`
        : this.retryCheckpoint > 0
          ? `<b>${a}</b> retry from checkpoint · <b>${y}</b> restart the mission · <b>${back}</b> back to the lobby`
          : `<b>${a}</b> try again · <b>${back}</b> back to the lobby`;
      const reason = won || !run.failReason ? undefined : soften(this.theme, run.failReason);
      this.results.render({ title: won ? 'MISSION COMPLETE' : 'MISSION FAILED', won, summary, reason, stars, rows, hints, killsLabel: this.theme.words.kills });
    } else {
      const arena = this.sim.arena!;
      const won = arena.phase === 'won';
      this.retryCheckpoint = 0;
      const summary = `Arena · ${diff} · ${won ? `all ${arena.total} waves` : `reached wave ${arena.wave} of ${arena.total}`} · ${formatTime(arena.time)}`;
      this.results.render({ title: won ? 'ARENA CLEARED' : 'MISSION FAILED', won, summary, rows, hints: `<b>${a}</b> play again · <b>${back}</b> back to the lobby`, killsLabel: this.theme.words.kills });
    }
    this.setState('results');
  }

  private updateResults(): void {
    const sources = this.slots.active.map((s) => s.source);
    if (sources.some((s) => s.backPressed())) this.endMission();
    else if (sources.some((s) => s.confirmPressed())) this.startMission(this.retryCheckpoint > 0);
    else if (this.retryCheckpoint > 0 && sources.some((s) => s.altPressed())) this.startMission(false);
  }

  private updateHud(dt: number): void {
    const rects = new Map(this.view.viewRects().map((v) => [v.slot, v.rect]));
    const players: HudPlayer[] = [];
    for (const s of this.slots.active) {
      const rect = rects.get(s.index);
      const p = this.sim.players.get(s.index);
      if (!rect || !p) continue;
      const w = p.weapons;
      const m = p.motor.state;
      const moving = Math.min(1, Math.hypot(m.vel.x, m.vel.z) / 4.5);
      const h = p.health;
      players.push({
        slot: s.index,
        rect,
        color: s.color,
        label: `P${s.index + 1} · ${s.source.label}`,
        banner: s.source.connected ? null : 'Controller disconnected',
        pos: { x: m.pos.x, z: m.pos.z },
        yaw: m.yaw,
        life:
          this.sim.mode !== 'range'
            ? {
                hp: h.hp / HEALTH.max,
                state: h.state,
                bleed: h.bleed,
                revive: h.revive,
                reviver: h.reviver >= 0 ? `P${h.reviver + 1}` : null,
                spectating: h.state === 'dead' ? this.spectating(p) : null,
                returns: this.sim.run ? 'NEXT OBJECTIVE' : 'NEXT WAVE',
              }
            : null,
        interact: this.interactPrompt(p, s.source),
        markers: this.markersFor(p),
        mission: this.missionLine(),
        objective: this.objectiveFor(p, s.source),
        radio: this.radio.find((r) => r.slot === undefined || r.slot === s.index)?.text ?? null,
        drone: p.drone ? `<div class="info">DRONE · ${Math.round(Math.hypot(p.drone.pos.x - p.drone.relay.x, p.drone.pos.z - p.drone.relay.z))}/${DRONE.range} m · STRIKES ${this.sim.strikeCharges}</div>` : null,
        hack: this.hackFor(p, s.source),
        rangefinder: this.rangefinderFor(p, w.def.id === 'rangefinder' && w.ads > 0.85),
        weapon: {
          name: weaponName(this.theme, w.def.id as WeaponId, w.def.name),
          mag: w.mag.mag,
          magSize: w.def.magSize,
          reserve: w.mag.reserve,
          grenades: w.grenades,
          reload: w.reloadLeft > 0 ? 1 - w.reloadLeft / w.reloadTotal : -1,
          spreadPx: this.view.spreadToPixels(s.index, w.spread(moving)),
          infinite: w.infiniteReserve,
          inventory: w.loadout.map((id, i) => ({
            name: weaponName(this.theme, id, WEAPONS[id].name),
            mode: FIRE_MODE_LABEL[WEAPONS[id].fireMode],
            mag: w.ammo[i]!.mag,
            reserve: w.ammo[i]!.reserve,
            current: i === w.current,
          })),
          ads: w.ads,
          scoped: w.def.scope && w.ads > 0.85,
          milPx: w.def.id === 'longshot' ? this.view.spreadToPixels(s.index, 0.001 / (Math.PI / 180)) : 0,
          tool: w.def.fireMode === 'tool',
        },
      });
    }
    this.hud.update(players, dt);
    for (const r of this.radio) r.left -= dt;
    this.radio = this.radio.filter((r) => r.left > 0);
  }

  /** Lobby cards: each player's role and how to change it. */
  private lobbyRoleCards() {
    const def = this.mode.mission;
    if (!def) return [];
    const roles = this.lobbyRoles();
    const all = [...def.roles.core, ...def.roles.extra];
    return this.slots.slots.map((slot) => {
      const ids = slot ? roles.get(slot.index) : undefined;
      if (!slot || !ids) return null;
      const defs = ids.map((id) => all.find((r) => r.id === id)!);
      const hint = roles.size < 2 ? 'Solo: you take every role' : slot.source.kind === 'bot' ? '' : slot.source.kind === 'pad' ? 'D-pad ▲▼ to change' : '↑ ↓ to change';
      return { name: defs.map((r) => r.name).join(' + '), brief: defs.length === 1 ? defs[0]!.brief : '', hint };
    });
  }

  /** This player's name for a button: {fire} {ads} {interact} {ping} {lethal} {swap}. */
  private keyNames(src: InputSource): Record<string, string> {
    const pad = src instanceof PadSource ? src.pad : null;
    if (pad) {
      const k = pad.profile.kind;
      return {
        fire: glyph(k, Btn.RT),
        ads: glyph(k, Btn.LT),
        interact: glyph(k, Btn.West),
        ping: 'D-pad ▲',
        lethal: glyph(k, Btn.RB),
        swap: glyph(k, Btn.North),
        jump: glyph(k, Btn.South),
        crouch: glyph(k, Btn.East),
        reload: glyph(k, Btn.West),
      };
    }
    return { fire: 'Left mouse', ads: 'Right mouse', interact: 'F', ping: 'Q', lethal: 'G', swap: 'E', jump: 'Space', crouch: 'C', reload: 'R' };
  }

  /** Replace {fire} {ads} {interact} … with this player's button names. */
  private glyphs(text: string, src: InputSource): string {
    const keys = this.keyNames(src);
    return escHtml(text).replace(/\{(\w+)\}/g, (m, k: string) => (keys[k] ? `<b>${keys[k]}</b>` : m));
  }

  private objectiveFor(p: SimPlayer, src: InputSource): string | null {
    const run = this.sim.run;
    if (!run || run.phase !== 'running') return null;
    const text = run.textFor(run.roles.get(p.slot) ?? []);
    return text ? this.glyphs(soften(this.theme, text), src) : null;
  }

  private spectating(p: SimPlayer): string | null {
    const others = [...this.sim.players.values()].filter((q) => q !== p && q.health.state !== 'dead');
    const q = others.find((o) => o.health.state === 'up') ?? others[0];
    return q ? `P${q.slot + 1}` : null;
  }

  /** The upload minigame for a player at a terminal. */
  private hackFor(p: SimPlayer, src: InputSource): HudPlayer['hack'] {
    const t = p.hack ? this.sim.terminals.get(p.hack) : undefined;
    if (!t) return null;
    const names = this.keyNames(src);
    const act = HACK.buttons[t.button]!;
    const key = act === Act.Jump ? names.jump : act === Act.Crouch ? names.crouch : act === Act.Reload ? names.reload : names.swap;
    return { button: key!, beat: t.t / t.period, hits: t.hits, needed: t.needed, last: t.lastAge < 0.25 ? t.last : null, stop: names.ads! };
  }

  /** Rangefinder readout: range, crosswind and the holdover for the long rifle, and what's under the reticle. */
  private rangefinderFor(p: SimPlayer, aiming: boolean): string | null {
    if (!aiming) return null;
    const r = this.sim.rangefind(p.slot);
    if (!r) return 'RANGE ---';
    const m = p.motor.state;
    const cross = this.sim.crosswind(viewDir(m.yaw, m.pitch));
    const hold = holdMils(r.dist, WEAPONS.longshot.velocity!, cross);
    const wind = Math.abs(cross) < 0.3 ? 'CALM' : `${Math.abs(cross).toFixed(1)} m/s ${cross > 0 ? '→' : '←'}`;
    const lr = Math.abs(hold.left) < 0.05 ? '0' : `${Math.abs(hold.left).toFixed(1)} ${hold.left > 0 ? 'L' : 'R'}`;
    const tag = r.enemy === 'hvt' ? ' · <span class="tgt">TARGET</span>' : r.enemy === 'guard' ? ' · <span class="grd">GUARD</span>' : '';
    return `${Math.round(r.dist)} m · WIND ${wind}${tag}<br>HOLD ${hold.up.toFixed(1)} UP · ${lr}`;
  }

  private interactPrompt(p: SimPlayer, src: InputSource): HudPlayer['interact'] {
    const it = p.interact;
    if (!it) return p.prompt ? { html: this.glyphs(p.prompt, src), progress: Math.max(0, p.promptProgress) } : null;
    const key = src instanceof PadSource && src.pad ? glyph(src.pad.profile.kind, Btn.West) : 'F';
    const what = it.kind === 'revive' ? `revive P${it.target + 1}` : 'ammo';
    return { html: `Hold <b>${key}</b> to ${what}`, progress: it.progress };
  }

  /** Pings, teammates (downed ones loudly) and the ammo crate, projected into this player's view. */
  private markersFor(p: SimPlayer): HudMarker[] {
    const out: HudMarker[] = [];
    const me = p.motor.state.pos;
    const add = (pos: { x: number; y: number; z: number }, kind: HudMarker['kind'], color: string, label: string, clamp: boolean) => {
      const at = this.view.project(p.slot, pos);
      if (at) out.push({ ...at, kind, color, label, clamp });
    };
    const dist = (q: { x: number; z: number }) => `${Math.round(Math.hypot(q.x - me.x, q.z - me.z))}m`;
    for (const ping of this.sim.pings.list) add(ping.pos, ping.kind, PLAYER_COLORS[ping.slot]!, dist(ping.pos), true);
    for (const q of this.sim.players.values()) {
      if (q === p || q.health.state === 'dead') continue;
      const s = q.motor.state;
      const color = PLAYER_COLORS[q.slot]!;
      if (q.health.state === 'downed') {
        add({ x: s.pos.x, y: s.pos.y + 1.1, z: s.pos.z }, 'downed', color, `P${q.slot + 1} · ${Math.ceil(q.health.bleed)}s`, true);
      } else {
        add({ x: s.pos.x, y: s.pos.y + s.eyeHeight + 0.55, z: s.pos.z }, 'teammate', color, `P${q.slot + 1}`, false);
      }
    }
    // Strikes on the way: everyone gets a warning where they'll land.
    for (const st of this.sim.strikes) add({ ...st.pos, y: st.pos.y + 0.5 }, 'strike', '#ff6b3d', `STRIKE ${st.left.toFixed(1)}s`, true);
    for (const mine of this.sim.mines) {
      if (mine.live && mine.revealed && Math.hypot(mine.pos.x - me.x, mine.pos.z - me.z) < 40) add({ ...mine.pos, y: mine.pos.y + 0.4 }, 'mine', '#ff3b2f', 'MINE', false);
    }
    // Drone thermal: enemies and buried mines show up as heat.
    if (p.drone) {
      const d = p.drone.pos;
      const near = (q: { x: number; z: number }) => Math.hypot(q.x - d.x, q.z - d.z) < DRONE.thermalRange;
      for (const e of this.sim.enemies) if (e.alive && near(e.pos)) add({ ...e.pos, y: e.pos.y + 1 }, 'heat', '#ff8030', '', false);
      for (const mine of this.sim.mines) if (mine.live && !mine.revealed && near(mine.pos)) add(mine.pos, 'heat', '#ff8030', '?', false);
    }
    const run = this.sim.run;
    const o = run?.phase === 'running' ? run.current : null;
    const myRoles = run?.roles.get(p.slot) ?? [];
    for (const m of o?.markers ?? []) {
      if (m.roles && !m.roles.some((r) => myRoles.includes(r))) continue;
      let pos: { x: number; y: number; z: number } | null = null;
      if (typeof m.at === 'function') {
        const at = m.at(this.sim.missionCtx);
        pos = at ? { x: at.x, y: at.y + 1.2, z: at.z } : null;
      } else {
        const v = this.levelData.volumes[m.at];
        const mk = this.levelData.markers[m.at];
        pos = v ? { x: v.pos.x, y: v.pos.y - v.half.y + 1.2, z: v.pos.z } : mk ? { ...mk.pos, y: mk.pos.y + 1.2 } : null;
      }
      if (pos) add(pos, 'objective', '#ffd54a', `${m.label} · ${dist(pos)}`, true);
    }
    if (this.sim.mode !== 'range' && p.weapons.needsAmmo() && p.health.state === 'up') {

      for (const c of this.levelData.ammoCrates) {
        if (Math.hypot(c.x - me.x, c.z - me.z) < 16) add({ x: c.x, y: c.y + 0.9, z: c.z }, 'ammo', '#e8c547', 'AMMO', false);
      }
    }
    return out;
  }

  private missionLine(): string | null {
    const run = this.sim.run;
    if (run) {
      if (run.phase === 'won') return 'MISSION COMPLETE';
      if (run.phase === 'failed') return 'MISSION FAILED';
      const n = run.objectives.filter((o) => (o.minPlayers ?? 1) <= this.sim.players.size).length;
      const i = run.objectives.slice(0, run.index + 1).filter((o) => (o.minPlayers ?? 1) <= this.sim.players.size).length;
      return `${this.mode.name.toUpperCase()} · ${i}/${n} · ${formatTime(run.time)}`;
    }
    const a = this.sim.arena;
    if (!a) return 'PRACTICE RANGE';
    switch (a.phase) {
      case 'break':
        return a.wave === 0 ? `FIRST WAVE IN ${Math.ceil(a.timer)}` : `WAVE ${a.wave} CLEARED · NEXT IN ${Math.ceil(a.timer)}`;
      case 'fighting':
        return `WAVE ${a.wave}/${a.total} · ${this.sim.aliveEnemies() + a.remaining} LEFT`;
      case 'won':
        return 'ARENA CLEARED';
      case 'failed':
        return 'MISSION FAILED';
    }
  }

  /** Route one sim event to effects, HUD, sound and rumble. */
  private handleEvent(e: SimEvent): void {
    this.view.handleEvent(e, this.sim);
    switch (e.type) {
      case 'shot': {
        if (e.slot < 0) {
          // Enemy fire: one shared sound, louder the closer it is to anyone.
          const near = this.nearestPlayer(e.origin);
          if (e.tracer || near.dist < 25) this.sfx.enemyShot(Math.max(0.15, 1 - near.dist / 70), this.panFor(near.slot));
          break;
        }
        const p = this.sim.players.get(e.slot);
        const def = WEAPONS[e.weapon as keyof typeof WEAPONS];
        // Pellets after the first are the same trigger pull.
        if (!def || (def.pellets > 1 && !e.tracer)) break;
        this.sfx.shot(e.weapon, this.panFor(e.slot));
        if (p) this.rumble(e.slot, ...def.rumble);
        break;
      }
      case 'hit':
        if (e.friendly || e.slot < 0) break;
        this.hud.hitmarker(e.slot, e.kill, e.head);
        this.sfx.hitmarker(this.panFor(e.slot), e.kill);
        break;
      case 'playerHit':
        this.hud.hurt(e.slot, e.from, e.amount);
        this.sfx.hurt(this.panFor(e.slot));
        this.rumble(e.slot, 0.55, 0.35, 110);
        break;
      case 'downed':
        this.sfx.downed(this.panFor(e.slot));
        this.rumble(e.slot, 1, 0.8, 450);
        break;
      case 'revived':
        this.sfx.revived(this.panFor(e.slot));
        break;
      case 'ping':
        this.sfx.ping(this.panFor(e.slot), e.kind === 'enemy');
        break;
      case 'resupply':
        this.sfx.reload(this.panFor(e.slot));
        break;
      case 'wave':
        this.sfx.wave(e.phase === 'cleared');
        break;
      case 'message':
        this.radio.unshift({ text: soften(this.theme, e.text), left: e.seconds, slot: e.slot });
        break;
      case 'objective':
        if (e.phase === 'complete') this.sfx.wave(true);
        break;
      case 'door': {
        this.view.setDoor(e.id, e.open);
        if (!e.breach) {
          this.sfx.ping(this.panFor(this.nearestPlayer(e.pos).slot), !e.open);
          break;
        }
        const near = this.nearestPlayer(e.pos);
        this.sfx.explosion(this.panFor(near.slot), 0.6);
        for (const p of this.sim.players.values()) {
          const s = p.motor.state.pos;
          const strength = Math.max(0, 1 - Math.hypot(s.x - e.pos.x, s.z - e.pos.z) / 12);
          if (strength > 0) this.rumble(p.slot, strength, strength * 0.6, 250);
        }
        break;
      }
      case 'strike':
        this.sfx.strike(0);
        this.radio.unshift({ text: `Strike inbound: ${e.delay.toFixed(0)} seconds. Clear the marked area!`, left: 2.5 });
        break;
      case 'mineRevealed':
        this.sfx.ping(this.panFor(e.slot), true);
        this.radio.unshift({ text: 'Mine marked: shoot it from a distance or walk around it.', left: 2.5 });
        break;
      case 'hack':
        this.sfx.hack(this.panFor(e.slot), e.result);
        if (e.result === 'hit' || e.result === 'miss') this.rumble(e.slot, e.result === 'miss' ? 0.5 : 0.15, 0.2, 60);
        break;
      case 'drone':
        this.sfx.drone(this.panFor(e.slot), e.on);
        break;
      case 'hostageHit':
        if (e.by >= 0) this.radio.unshift({ text: soften(this.theme, e.killed ? 'You killed a hostage!' : 'Check your fire! You hit a hostage!'), left: 2.5, slot: e.by });
        break;
      case 'missionEnd':
        this.sfx.wave(e.won);
        break;
      case 'dryFire':
        this.sfx.click(this.panFor(e.slot));
        break;
      case 'reload':
        this.sfx.reload(this.panFor(e.slot));
        break;
      case 'explosion': {
        let nearest = Infinity;
        for (const p of this.sim.players.values()) {
          const s = p.motor.state.pos;
          const d = Math.hypot(s.x - e.pos.x, s.y - e.pos.y, s.z - e.pos.z);
          nearest = Math.min(nearest, d);
          const strength = Math.max(0, 1 - d / 18);
          if (strength > 0) this.rumble(p.slot, strength, strength * 0.8, 350);
        }
        this.sfx.explosion(0, Math.max(0.25, 1 - nearest / 40));
        break;
      }
    }
  }

  private nearestPlayer(at: { x: number; y: number; z: number }): { slot: number; dist: number } {
    let best = { slot: -1, dist: Infinity };
    for (const p of this.sim.players.values()) {
      const s = p.motor.state.pos;
      const d = Math.hypot(s.x - at.x, s.y - at.y, s.z - at.z);
      if (d < best.dist) best = { slot: p.slot, dist: d };
    }
    return best;
  }

  /** Stereo pan toward a player's side of the screen (PLAN.md §7). */
  private panFor(slot: number): number {
    const r = this.view.viewRects().find((v) => v.slot === slot)?.rect;
    return r ? (r.x + r.w / 2 - 0.5) * 1.2 : 0;
  }

  private rumble(slot: number, strong: number, weak: number, ms: number): void {
    const src = this.slots.slots[slot]?.source;
    // PadState.rumble checks for a vibration actuator and does nothing without one.
    if (src instanceof PadSource) src.pad?.rumble(strong, weak, ms);
  }

  private setState(state: State): void {
    this.state = state;
    this.lobby.show(state === 'lobby');
    this.pause.show(state === 'paused');
    this.results.show(state === 'results');
    this.hud.setVisible(state === 'playing' || state === 'paused');
    this.pauseSignature = '';
    if (state !== 'playing' && document.pointerLockElement) document.exitPointerLock();
  }

  // ---------------------------------------------------------------- debug

  private addBot(): void {
    const n = this.slots.active.filter((s) => s.source.kind === 'bot').length;
    this.slots.join(new BotSource(`Bot ${n + 1}`, 1000 + n));
  }

  private addDebugControls(): void {
    const f = this.debug.gui.addFolder('Split screen');
    const opts = { orientation: this.view.orientation, fov: this.view.fov, safeArea: this.hud.safeArea };
    f.add(opts, 'orientation', ['horizontal', 'vertical']).name('2P split').onChange((v: 'horizontal' | 'vertical') => this.view.setOrientation(v));
    f.add(opts, 'fov', 60, 110, 1).name('FOV (16:9 horiz.)').onChange((v: number) => (this.view.fov = v));
    f.add(opts, 'safeArea', 0, 0.1, 0.005).name('TV safe area').onChange((v: number) => (this.hud.safeArea = v));
    f.add({ addBot: () => this.state === 'lobby' && this.addBot() }, 'addBot').name('Add bot (lobby only)');
    const g = this.debug.gui.addFolder('Missions');
    g.add({ skip: () => this.sim.run?.current && (this.sim.run.current.complete = () => true) }, 'skip').name('Complete current objective');
    g.add({ god: () => this.sim.players.forEach((p) => (p.health.grace = 1e9)) }, 'god').name('Players invulnerable (this run)');
    g.add({ skip: () => this.sim.enemies.forEach((e) => e.damage(1e6, -1, e.pos) && this.sim.squad.remove(e.id, e.squadId)) }, 'skip').name('Kill all enemies');
  }
}

function startGlyph(src: InputSource): string {
  return src instanceof PadSource && src.pad ? glyph(src.pad.profile.kind, Btn.Start) : 'Enter';
}

function leaveGlyph(src: Slot['source']): string {
  return src instanceof PadSource && src.pad ? glyph(src.pad.profile.kind, Btn.Back) : 'Backspace';
}
function escHtml(s: string): string {
  return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
}

