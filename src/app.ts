import * as THREE from 'three';
import { Sfx } from './audio/sfx';
import { DIFFICULTIES } from './content/enemies';
import { MISSION_DEFS } from './content/missions';
import { THEMES, initialTheme, nextTheme, saveTheme, soften, weaponName, type ThemeDef, type ThemeId } from './content/themes';
import { WEAPONS, type WeaponId } from './content/weapons';
import { GameLoop } from './core/loop';
import { DebugOverlay } from './debug/overlay';
import { ASSIST_LEVELS } from './game/aimAssist';
import { AllyBrain } from './game/ai/ally';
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
import { MAX_PLAYERS, PLAYER_COLORS, PlayerSlots, type Slot } from './input/slots';
import { BotSource, KeyboardMouseSource, PadSource, type InputSource } from './input/sources';
import type { Renderer } from './render/renderer';
import { Hud, type HudMarker, type HudPlayer } from './ui/hud';
import { LobbyScreen, MenuScreen, PauseScreen, ResultsScreen } from './ui/screens';
import { QUALITY_NAMES, loadGameSettings, saveGameSettings, type GameSettings } from './ui/gameSettings';
import { Menu, type MenuItem, type MenuNav, type MenuResult } from './ui/menu';
import { settingsMenu } from './ui/settingsMenu';
import { loadInputSettings, saveInputSettings } from './input/settings';
import { DynamicResolution } from './render/dynamicResolution';
import { FrameBench } from './debug/bench';
import { GREYBOX } from './world/greybox';
import { BATTLEFIELD } from './world/battlefield';
import { BATTLE, TEAMS } from './game/battle';
import { shotWeapon } from './content/vehicles';
import { buildLevelData, buildLevelVisuals, disposeLevelVisuals, type LevelSpec, type LevelVisuals } from './world/levelSpec';
import type { LevelData } from './world/level';
import { LevelEditor, type EditorInput, type EditorKeys } from './editor/levelEditor';
import { SIZES, SIZE_ORDER, deleteLevel, levelName, loadLevels, newLevel, parseLevel, problems, saveLevel, toLevelSpec, type CustomLevel } from './world/customLevel';
import { LOOK_FIELDS, loadLook, lookValues, saveLook, type Look, type LookValues } from './content/looks';
import { CharacterPreview } from './render/characterPreview';
import { playerFinish } from './render/character';
import { PET_REVIVER_BASE, PET_SPECS } from './game/pet';
import { BUILD_SHAPES } from './game/building';

type State = 'lobby' | 'playing' | 'paused' | 'results' | 'editor';

const FIRE_MODE_LABEL = { auto: 'AUTO', semi: 'SEMI', pump: 'PUMP', bolt: 'BOLT', tool: 'TOOL' } as const;

/** What the lobby can start: LB/RB picks the mode, LT/RT the difficulty. */
interface ModeDef {
  kind: 'mission' | 'arena' | 'battle' | 'range' | 'editor';
  id: string;
  name: string;
  detail: string;
  level: LevelSpec;
  mission?: MissionDef;
  /** A level made in the Level Creator. */
  custom?: CustomLevel;
}

const EDITOR_MODE: ModeDef = {
  kind: 'editor',
  id: 'editor',
  name: 'Level Creator',
  detail: 'Build your own level, then play it as an Arena or a Battle. Press Start to open it.',
  level: toLevelSpec(newLevel('New level')),
};

/** A saved level as a lobby mode. */
function customMode(l: CustomLevel, kind: 'arena' | 'battle'): ModeDef {
  return {
    kind,
    id: `custom:${l.id}:${kind}`,
    name: `${l.name} · ${kind === 'arena' ? 'Arena' : 'Battle'}`,
    detail: kind === 'arena' ? 'Your level: survive 5 waves together.' : 'Your level: two teams, last team standing wins.',
    level: toLevelSpec(l),
    custom: l,
  };
}

const MODES: ModeDef[] = [
  ...MISSION_DEFS.map((m): ModeDef => ({ kind: 'mission', id: m.id, name: m.name, detail: m.summary, level: m.level, mission: m })),
  { kind: 'arena', id: 'arena', name: 'Arena', detail: 'Survive 5 waves together on the greybox yard.', level: GREYBOX },
  {
    kind: 'battle',
    id: 'battle',
    name: 'Battle',
    detail: 'Two teams parachute in at opposite ends of a big field. Last team standing wins. Jeeps, tanks and mounted guns.',
    level: BATTLEFIELD,
  },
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
  private readonly menuScreen = new MenuScreen();
  /** Open menus, innermost last. `owner` is the slot driving it (null = anyone). */
  private menus: { menu: Menu; owner: number | null }[] = [];
  /** Shared settings (PLAN.md §9 "Global"), saved in the browser. */
  private readonly settings: GameSettings = loadGameSettings();
  private readonly dynRes = new DynamicResolution();
  private readonly safeGuide = document.createElement('div');
  private readonly fpsEl = document.createElement('div');
  private fpsTime = 0;
  private fpsFrames = 0;
  private menuNote = '';
  /** The player whose input the menu is acting on this frame. */
  private menuActor: Slot | null = null;
  /** `?bench`: a timed run with bots, then a frame-time report. */
  private bench: { run: FrameBench; el: HTMLDivElement; players: number; reported: boolean } | null = null;
  private readonly loop: GameLoop;
  private readonly debug: DebugOverlay;
  private readonly lobbyCamera = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 300);
  private readonly commands = new Map<number, PlayerCommand>();
  /** AI allies in this run, by slot (the slots nobody joined). */
  private readonly allies = new Map<number, AllyBrain>();
  /** Lobby modes: built-in, the Level Creator, saved levels. */
  private modes: ModeDef[] = this.listModes();
  /** Level Creator (made the first time it opens). */
  private editor: LevelEditor | null = null;
  private editorLevel: CustomLevel | null = null;
  /** An edit is waiting to be rebuilt and saved (batched while drawing). */
  private editorPending = false;
  private editorWait = 0;
  private lastPointer: { x: number; y: number } | null = null;
  private renameInput: HTMLInputElement | null = null;
  /** Playing a level straight from the Level Creator (back to it afterwards). */
  private testMode: ModeDef | null = null;
  /** Each player slot's character look (Settings → Character, saved per slot). */
  private readonly looks: Look[] = Array.from({ length: MAX_PLAYERS }, (_, i) => loadLook(i));
  private readonly preview = new CharacterPreview();
  /** The Character menu, while it's open (its owner's slot shows in the preview). */
  private characterMenu: { menu: Menu; slot: number } | null = null;
  private lobbySignature = '';
  private pauseSignature = '';
  private lobbyTime = 0;
  private modeIndex = 0;
  private diffIndex = 1;
  /** Role each player picked in the lobby, by slot. */
  private readonly rolePrefs = new Map<number, RoleId>();
  /** Battle: the team each player picked in the lobby (default: alternate by slot). */
  private readonly teamPrefs = new Map<number, number>();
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
    this.safeGuide.className = 'safe-guide';
    this.fpsEl.className = 'fps-counter';
    document.body.append(this.safeGuide, this.fpsEl);
    this.applySettings();

    const params = new URLSearchParams(location.search);
    // ?bots=N fills slots with wandering placeholder players (for 3–4P perf testing).
    const bots = Number(params.get('bots') ?? 0);
    for (let i = 0; i < Math.min(bots, 3); i++) this.addBot();
    // ?mode=<mission id>|arena|range and ?difficulty=recruit|veteran|hardmode preselect the lobby.
    // (?mode=recruit|veteran|hardmode still means the arena on that difficulty.)
    const modeParam = params.get('mode') ?? '';
    const asDiff = DIFFICULTY_ORDER.indexOf(modeParam as never);
    const pick = asDiff >= 0 ? this.modes.findIndex((m) => m.kind === 'arena') : this.modes.findIndex((m) => m.id === modeParam);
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
    if (params.has('bench')) this.startBench(params);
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
    return this.testMode ?? this.modes[this.modeIndex]!;
  }

  /** Built-in modes, the Level Creator, then saved levels (each mode they're ready for). */
  private listModes(): ModeDef[] {
    const custom: ModeDef[] = [];
    for (const l of loadLevels()) {
      const p = problems(l);
      if (l.modes.arena && p.arena.length === 0) custom.push(customMode(l, 'arena'));
      if (l.modes.battle && p.battle.length === 0) custom.push(customMode(l, 'battle'));
    }
    return [...MODES, EDITOR_MODE, ...custom];
  }

  /** Re-read saved levels into the lobby list, keeping the selection (or picking `selectId`). */
  private refreshModes(selectId?: string): void {
    const keep = selectId ?? this.modes[this.modeIndex]?.id;
    this.modes = this.listModes();
    const i = this.modes.findIndex((m) => m.id === keep);
    this.modeIndex = i >= 0 ? i : Math.min(this.modeIndex, this.modes.length - 1);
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

  /** Building mode is on here (Bricks theme, a level that allows it). */
  private get buildingOn(): boolean {
    return this.theme.id === 'bricks' && !!this.mode.level.building;
  }

  private buildingNote(): string {
    if (this.mode.kind === 'editor' || !this.mode.level.building) return '';
    return this.theme.id === 'bricks' ? ' Building mode: shoot cover apart, grab the bricks, build with D-pad ▼ (B).' : ' (Bricks theme adds building mode here.)';
  }

  private createSim(): Sim {
    const m = this.mode;
    const building = this.buildingOn;
    // Seed per run: the sim is deterministic, but each attempt should play out differently.
    const seed = (Math.random() * 0x7fffffff) | 0;
    const level = this.levelData;
    const difficulty = this.difficulty.id;
    if (m.kind === 'range') return Sim.withRange({ level, seed, building });
    if (m.kind === 'arena') return new Sim({ level, mode: 'arena', difficulty, seed, building });
    if (m.kind === 'battle') return new Sim({ level, mode: 'battle', difficulty, seed, building });
    return new Sim({ level, mode: 'mission', difficulty, seed, mission: { def: m.mission!, roles: this.lobbyRoles(), startAt: this.startAt } });
  }

  // ---------------------------------------------------------------- frame

  private beforeFrame(dt: number): void {
    this.pads.poll();
    // Logitech MODE check: in the lobby and in play, not in menus (holding the D-pad scrolls there).
    if (this.menus.length === 0 && (this.state === 'lobby' || this.state === 'playing')) {
      for (const s of this.slots.active) if (s.source instanceof PadSource) s.source.watchMode(dt);
    }
    this.loop.timeScale = this.state === 'playing' || this.state === 'results' ? this.sim.timeScale : 1;
    if (!this.sfx.running && [...this.pads.pads.values()].some((p) => p.anyJustPressed())) this.sfx.resume();
    if (this.state === 'lobby') this.updateLobby(dt);
    else if (this.state === 'results') this.updateResults();
    else if (this.state === 'editor') this.updateEditor(dt);
    else this.updateInGame(dt);
  }

  private step(dt: number): void {
    if (this.state !== 'playing' && this.state !== 'results') return;
    this.commands.clear();
    if (this.state === 'playing') {
      for (const slot of this.slots.active) {
        this.commands.set(slot.index, slot.source.connected ? slot.source.command(dt, slot.settings) : EMPTY_COMMAND);
      }
      for (const [slot, brain] of this.allies) this.commands.set(slot, brain.command(this.sim, dt));
    }
    this.sim.step(dt, this.commands);
    this.frameEvents.push(...this.sim.events);
  }

  private render(alpha: number, frameSeconds: number): void {
    this.renderer.beginFrame();
    if (this.state === 'lobby') {
      this.renderLobbyBackdrop();
      this.renderCharacterPreview(frameSeconds);
    } else if (this.state === 'editor') {
      this.editor?.render(this.renderer.gl, this.renderer.canvas.clientWidth, this.renderer.canvas.clientHeight);
    } else {
      this.view.sync(this.sim, alpha, frameSeconds);
      for (const e of this.frameEvents) this.handleEvent(e);
      this.view.render();
      this.updateHud(frameSeconds);
    }
    this.frameEvents.length = 0;
    if (this.settings.dynamicResolution && this.state === 'playing' && this.dynRes.update(frameSeconds)) this.view.setResolutionScale(this.dynRes.scale);
    this.updateFps(frameSeconds);
    if (this.bench && this.state === 'playing') this.updateBench(frameSeconds);
    this.debug.update(frameSeconds);
    this.kbm.endFrame();
  }

  /**
   * `?bench=N` (default 4): N bots play the arena on Hardmode, invulnerable,
   * for 30 s after a 3 s warm-up; then a report of the frame times. Dynamic
   * resolution is off unless `&dynres=1`, so the numbers are the preset's.
   */
  private startBench(params: URLSearchParams): void {
    const players = Math.max(1, Math.min(4, Number(params.get('bench')) || 4));
    for (const s of [...this.slots.active]) this.slots.leave(s.index);
    for (let i = 0; i < players; i++) this.addBot();
    this.modeIndex = this.modes.findIndex((m) => m.kind === 'arena');
    if (!params.has('difficulty')) this.diffIndex = DIFFICULTY_ORDER.indexOf('hardmode');
    if (params.get('dynres') !== '1') {
      this.settings.dynamicResolution = false;
      this.applySettings();
    }
    const el = document.createElement('div');
    el.className = 'bench-report';
    document.body.append(el);
    this.bench = { run: new FrameBench(3, 30), el, players, reported: false };
    this.startMission();
    this.sim.players.forEach((p) => (p.health.grace = 1e9));
  }

  private updateBench(frameSeconds: number): void {
    const b = this.bench!;
    this.sim.players.forEach((p) => (p.health.grace = 1e9));
    b.run.add(frameSeconds);
    const size = this.renderer.drawingBufferSize;
    const setup = `${b.players}P · ${QUALITY_NAMES[this.settings.quality]} · ${size.x}×${size.y} · ${this.view.viewRects().length} views`;
    if (!b.run.done) {
      b.el.textContent = `Benchmark ${setup} · ${Math.round(b.run.progress * 100)}%`;
      return;
    }
    if (b.reported) return;
    b.reported = true;
    const r = b.run.summary();
    const target = b.players <= 2 ? 60 : 30;
    const pass = r.avgFps >= target * 0.97 && r.low1Fps >= target * 0.75;
    const lines = [
      `Benchmark ${setup}`,
      `${r.avgFps.toFixed(1)} fps average · ${r.low1Fps.toFixed(1)} fps 1% low`,
      `95th percentile ${r.p95Ms.toFixed(1)} ms · worst ${r.worstMs.toFixed(1)} ms · ${(r.slowShare * 100).toFixed(1)}% of frames over 20 ms`,
      `${pass ? 'PASS' : 'BELOW TARGET'}: target ${target} fps for ${b.players}P (PLAN.md §0)`,
    ];
    b.el.innerHTML = lines.map((l, i) => (i === 0 ? `<b>${escHtml(l)}</b>` : escHtml(l))).join('<br>');
    b.el.classList.add(pass ? 'pass' : 'fail');
    console.info(`[bench] ${lines.join(' | ')}`, r);
  }

  private updateFps(frameSeconds: number): void {
    if (!this.settings.showFps) return;
    this.fpsTime += frameSeconds;
    this.fpsFrames++;
    if (this.fpsTime < 0.5) return;
    const fps = this.fpsFrames / this.fpsTime;
    this.fpsTime = this.fpsFrames = 0;
    const h = this.renderer.drawingBufferSize.y;
    this.fpsEl.textContent = `${Math.round(fps)} fps · ${h}p${this.settings.dynamicResolution ? ` · dyn ${Math.round(this.dynRes.scale * 100)}%` : ''}`;
  }

  // ---------------------------------------------------------------- lobby

  private updateLobby(dt: number): void {
    this.lobbyTime += dt;

    // Settings open: only its owner drives it; the lobby waits.
    if (this.menus.length > 0) {
      this.driveMenus();
      return;
    }
    const opener = this.slots.active.find((s) => s.source.kind !== 'bot' && s.source.settingsPressed());
    if (opener) {
      this.openSettings(opener);
      return;
    }

    // Start: any joined human presses Start / Enter (checked before joins so
    // the press that joins keyboard doesn't also start the game).
    const humans = this.slots.active.filter((s) => s.source.kind !== 'bot');
    const startPressed = humans.some((s) =>
      s.source instanceof PadSource ? !!s.source.pad?.justPressed(Btn.Start) : s.source.confirmPressed(),
    );
    if (startPressed) {
      if (this.mode.kind === 'editor') this.openEditor(loadLevels()[0] ?? null);
      else this.startMission();
      return;
    }

    // Join: unbound pad presses A or Start; keyboard presses Enter.
    for (const pad of this.pads.pads.values()) {
      if (this.slots.isBound(pad)) continue;
      if (pad.justPressed(Btn.South) || pad.justPressed(Btn.Start)) this.joinWithSettings(new PadSource(pad));
    }
    if (!this.slots.active.some((s) => s.source === this.kbm) && this.kbm.joinPressed()) this.joinWithSettings(this.kbm);

    this.handleAssistInput();

    // Mode: LB/RB (Q/E). Difficulty: LT/RT (Z/X). Theme: Y (R). Own role: D-pad up/down (arrow keys).
    // The keyboard can change mode, difficulty and theme before joining, as the lobby hints show.
    const pickers: { source: InputSource; index: number }[] = [...humans];
    if (!humans.some((s) => s.source === this.kbm)) pickers.push({ source: this.kbm, index: -1 });
    for (const s of pickers) {
      const dir = s.source.cyclePressed();
      if (dir) {
        this.modeIndex = (this.modeIndex + dir + this.modes.length) % this.modes.length;
        this.useLevel(this.mode.level);
      }
      const d = s.source.difficultyPressed();
      if (d) this.diffIndex = Math.max(0, Math.min(DIFFICULTY_ORDER.length - 1, this.diffIndex + d));
      const r = s.source.rolePressed();
      if (r && s.index >= 0) {
        if (this.mode.kind === 'battle') this.teamPrefs.set(s.index, 1 - this.teamOf(s.index));
        else this.cycleRole(s.index, r);
      }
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
      this.slots.slots.map((s) => (s ? `${s.source.kind}:${s.source.label}:${s.settings.aimAssistLevel}:${s.source.warning ?? ''}:${!!s.source.alert}` : '-')).join('|') +
      this.sfx.running +
      this.modeIndex +
      this.diffIndex +
      this.themeId +
      this.settings.allies +
      [...this.lobbyRoles()].map(([s, r]) => `${s}${r}`).join() +
      this.slots.active.map((s) => this.teamOf(s.index)).join() +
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
          detail: soften(this.theme, (this.mode.kind === 'range' || this.mode.kind === 'editor' ? this.mode.detail : `${this.mode.detail} ${DIFFICULTY_DETAIL[this.difficulty.id]}`) + this.buildingNote()),
          prev: pad ? glyph(pad.profile.kind, Btn.LB) : 'Q',
          next: pad ? glyph(pad.profile.kind, Btn.RB) : 'E',
          stars: this.mode.mission ? this.progress.starText(this.mode.id) : '',
          difficulty:
            this.mode.kind === 'range' || this.mode.kind === 'editor'
              ? null
              : {
                  name: this.difficulty.name,
                  prev: pad ? glyph(pad.profile.kind, Btn.LT) : 'Z',
                  next: pad ? glyph(pad.profile.kind, Btn.RT) : 'X',
                  ff: this.difficulty.friendlyFire,
                },
          theme: { name: this.theme.name, blurb: this.theme.blurb, key: pad ? glyph(pad.profile.kind, Btn.North) : 'R' },
          settingsKey: pad ? glyph(pad.profile.kind, Btn.West) : 'Tab',
          allies: this.settings.allies && this.mode.kind !== 'range' && this.mode.kind !== 'battle' && this.mode.kind !== 'editor' && humans.length > 0,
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
      saveInputSettings(deviceKey(slot.source), slot.settings);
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
    if (this.mode.kind === 'battle') {
      this.startBattle();
    } else {
      for (const slot of this.slots.active) {
        const spawn = this.levelData.playerSpawns[slot.index]!;
        this.sim.addPlayer(slot.index, spawn, this.levelData.markers[`spawn_${slot.index + 1}`]?.yaw ?? 0);
        const look = this.lookOf(slot.index);
        this.view.addPlayer(slot.index, slot.color, true, undefined, look);
        this.sim.setPet(slot.index, look.pet);
      }
      this.addAllies();
    }
    this.view.warmup();
    this.frameEvents.length = 0;
    this.setState('playing');
  }

  /**
   * Fill the slots nobody joined with AI teammates (missions and the arena, not
   * the range or a benchmark). They get a body in the world but no viewport.
   */
  private addAllies(): void {
    if (!this.settings.allies || this.mode.kind === 'range' || this.bench) return;
    const seed = this.sim.rng.int(1, 1e9);
    for (let i = 0; i < MAX_PLAYERS; i++) {
      if (this.slots.slots[i]) continue;
      const spawn = this.levelData.playerSpawns[i] ?? this.levelData.playerSpawns[0]!;
      this.sim.addPlayer(i, spawn, this.levelData.markers[`spawn_${i + 1}`]?.yaw ?? 0, undefined, true);
      this.view.addPlayer(i, PLAYER_COLORS[i]!, false);
      this.allies.set(i, new AllyBrain(i, seed + i));
    }
  }

  /**
   * Battle: humans drop in with the team they picked; AI soldiers (slots 4 and
   * up) fill both teams to `BATTLE.teamSize`. With AI allies off, only an empty
   * side gets bots, as many as the other side has players, so there's a fight.
   */
  private startBattle(): void {
    const humans = this.slots.active.map((s) => s.index).sort((a, b) => a - b);
    const counts = [0, 0];
    for (const slot of humans) {
      const team = this.teamOf(slot);
      const s = this.slots.slots[slot]!;
      this.sim.addBattlePlayer(slot, team, counts[team]!++, false);
      // Faces and pets come along; the body stays in team colors.
      const look = this.lookOf(slot);
      this.view.addPlayer(slot, s.color, true, { index: team, color: TEAMS[team]!.color }, look);
      this.sim.setPet(slot, look.pet);
    }
    const want = counts.map((n, t) => (this.bench ? n : this.settings.allies ? Math.max(n, BATTLE.teamSize) : n > 0 ? n : counts[1 - t]!));
    const seed = this.sim.rng.int(1, 1e9);
    let slot = MAX_PLAYERS;
    for (const team of [0, 1]) {
      while (counts[team]! < want[team]!) {
        this.sim.addBattlePlayer(slot, team, counts[team]!++, true);
        this.view.addPlayer(slot, TEAMS[team]!.color, false, { index: team, color: TEAMS[team]!.color });
        this.allies.set(slot, new AllyBrain(slot, seed + slot));
        slot++;
      }
    }
  }

  /** Battle team for a player slot: their lobby pick, else alternating. */
  private teamOf(slot: number): number {
    return this.teamPrefs.get(slot) ?? slot % 2;
  }

  /** "P3" for a player, "P3 · AI" for an ally, "Blue AI 2" for a battle bot. */
  private playerName(slot: number): string {
    if (slot >= MAX_PLAYERS) {
      const team = this.sim.players.get(slot)?.team ?? 0;
      const n = [...this.sim.players.values()].filter((q) => q.slot >= MAX_PLAYERS && q.team === team && q.slot <= slot).length;
      return `${TEAMS[team]!.name} AI ${n}`;
    }
    return this.allies.has(slot) ? `P${slot + 1} · AI` : `P${slot + 1}`;
  }

  /** Marker color for a player: their own, or their team's for battle bots. */
  private colorOf(slot: number): string {
    return PLAYER_COLORS[slot] ?? TEAMS[this.sim.players.get(slot)?.team ?? 0]!.color;
  }

  private removePlayers(): void {
    this.allies.clear();
    const slots = new Set([0, 1, 2, 3, ...this.sim.players.keys()]);
    for (const slot of slots) {
      this.sim.removePlayer(slot);
      this.view.removePlayer(slot);
    }
  }

  private endMission(): void {
    this.removePlayers();
    // The lobby and the Level Creator draw the same scene: don't leave tanks and enemies standing in it.
    this.view.reset();
    // Pads that left during the mission free their slots now.
    for (const slot of this.slots.disconnected) this.slots.leave(slot.index);
    this.lobbySignature = '';
    // A test run from the Level Creator goes back to it.
    if (this.testMode && this.editorLevel) {
      this.testMode = null;
      this.openEditor(this.editorLevel);
      return;
    }
    this.setState('lobby');
  }

  private updateInGame(dt: number): void {
    this.slots.reclaim(this.pads);
    const lost = this.slots.disconnected;

    if (this.state === 'playing') {
      const phase = this.sim.arena?.phase ?? this.sim.run?.phase ?? this.sim.battle?.phase;
      if (phase === 'won' || phase === 'failed' || phase === 'over') {
        if (this.endTimer < 0) this.endTimer = RESULTS_DELAY;
        this.endTimer -= dt;
        if (this.endTimer <= 0) {
          this.showResults();
          return;
        }
      }
      const pauser = this.slots.active.find((s) => s.source.pausePressed());
      if (lost.length > 0 || pauser) {
        this.setState('paused');
        if (lost.length === 0) this.openPauseMenu();
      }
      return;
    }

    // Paused with a controller missing: wait for it (the menu comes back after).
    if (lost.length > 0) {
      this.closeMenus();
      const lines = [
        `Reconnect the controller for ${lost.map((s) => `Player ${s.index + 1}`).join(', ')}.`,
        'Or press any button on another controller to take over.',
      ];
      const sig = lines.join();
      if (sig !== this.pauseSignature) {
        this.pauseSignature = sig;
        this.pause.show(true);
        this.pause.render('CONTROLLER DISCONNECTED', lines);
      }
      return;
    }
    if (this.pauseSignature) {
      this.pauseSignature = '';
      this.pause.show(false);
    }
    if (this.menus.length === 0) this.openPauseMenu();
    // Start / P resumes from anywhere in the pause menus (unless a menu used the press).
    const used = this.driveMenus();
    if (this.state === 'paused' && !used && this.slots.active.some((s) => s.source.pausePressed())) this.resume();
  }

  // ---------------------------------------------------------------- menus

  private joinWithSettings(source: InputSource): void {
    const slot = this.slots.join(source);
    if (slot) slot.settings = loadInputSettings(deviceKey(source));
  }

  /** Feed this frame's menu input to the innermost menu. Returns true if anything happened. */
  private driveMenus(): boolean {
    const top = this.menus[this.menus.length - 1];
    if (!top) return false;
    let result: MenuResult = null;
    let changeDir = 0;
    for (const slot of this.slots.active) {
      // Read every player's input each frame (keeps key-repeat state fresh), act on the owner's.
      const nav: MenuNav = slot.source.menuNav();
      if (result || (top.owner !== null && slot.index !== top.owner)) continue;
      this.menuActor = slot;
      result = top.menu.nav(nav);
      changeDir = nav.dx || 1;
    }
    // The Level Creator takes the keyboard even if it never joined.
    if (this.state === 'editor' && top.owner === null && !this.slots.active.some((s) => s.source === this.kbm)) {
      const nav = this.kbm.menuNav();
      if (!result) {
        result = top.menu.nav(nav);
        changeDir = nav.dx || 1;
      }
    }
    switch (result) {
      case 'moved':
        this.sfx.menuMove();
        break;
      case 'changed':
        this.sfx.menuChange(changeDir);
        break;
      case 'activated':
        this.sfx.menuConfirm();
        break;
      case 'back':
        this.sfx.menuBack();
        this.popMenu();
        break;
    }
    this.renderMenu();
    return result !== null;
  }

  private pushMenu(menu: Menu, owner: number | null): void {
    this.menus.push({ menu, owner });
    this.menuNote = '';
    this.menuScreen.invalidate();
    this.menuScreen.show(true);
    this.renderMenu();
  }

  private popMenu(): void {
    const closed = this.menus.pop();
    if (closed && closed.menu === this.characterMenu?.menu) {
      this.characterMenu = null;
      this.lobby.el.style.visibility = '';
    }
    this.menuNote = '';
    if (this.menus.length === 0) {
      this.menuScreen.show(false);
      this.safeGuide.classList.remove('on');
      // Backing out of the top pause menu resumes the game.
      if (this.state === 'paused' && closed) this.resume();
      return;
    }
    this.menuScreen.invalidate();
    this.renderMenu();
  }

  private closeMenus(): void {
    this.menus = [];
    this.characterMenu = null;
    this.lobby.el.style.visibility = '';
    this.menuScreen.show(false);
    this.safeGuide.classList.remove('on');
  }

  private renderMenu(): void {
    const top = this.menus[this.menus.length - 1];
    if (!top) return;
    const owner = top.owner !== null ? this.slots.slots[top.owner] : null;
    const src = owner?.source ?? this.slots.active.find((s) => s.source.kind !== 'bot')?.source;
    const pad = src instanceof PadSource ? src.pad : null;
    const ok = pad ? glyph(pad.profile.kind, Btn.South) : 'Enter';
    const back = pad ? glyph(pad.profile.kind, Btn.East) : 'Esc';
    const footer = `<b>${pad ? 'D-pad' : '↑ ↓'}</b> choose · <b>${pad ? '◀ ▶' : '← →'}</b> change · <b>${ok}</b> select · <b>${back}</b> back`;
    this.menuScreen.render(top.menu, {
      owner: owner ? { name: `P${owner.index + 1} · ${owner.source.label}`, color: owner.color } : undefined,
      footer,
      note: this.menuNote,
      preview: !!this.characterMenu && top.menu === this.characterMenu.menu,
    });
    // The lobby cards would cover the character preview.
    this.lobby.el.style.visibility = this.characterMenu && top.menu === this.characterMenu.menu ? 'hidden' : '';
    this.safeGuide.classList.toggle('on', top.menu.current?.label === 'TV safe area');
  }

  private openPauseMenu(): void {
    const items = [
      { label: 'Resume', activate: () => this.resume() },
      {
        label: 'Settings',
        activate: () => {
          // Whoever pressed A owns the settings menu (their controls are the ones shown).
          const who = this.menuActor ?? this.slots.active[0];
          if (who) this.openSettings(who);
        },
      },
      { label: 'Controls', activate: () => this.pushMenu(this.controlsMenu(), null) },
      {
        label: 'Leave mission',
        activate: () =>
          this.pushMenu(
            new Menu('LEAVE THE MISSION?', [
              { label: 'Keep playing', activate: () => this.popMenu() },
              { label: this.testMode ? 'Back to the Level Creator' : 'Leave to the lobby', activate: () => this.endMission(), hint: 'Progress in this run is lost.' },
            ]),
            null,
          ),
      },
    ];
    const title = this.sim.run ? `PAUSED · ${this.mode.name.toUpperCase()}` : 'PAUSED';
    this.pushMenu(new Menu(title, items), null);
  }

  private controlsMenu(): Menu {
    const g = this.theme.words.grenade.toLowerCase();
    const row = (label: string, pad: string, keys: string) => ({ label, value: () => `${pad}   ·   ${keys}` });
    return new Menu('CONTROLS', [
      { ...row('Move / look', 'Sticks', 'WASD / mouse'), section: 'Controller · keyboard' },
      row('Fire / aim', 'RT / LT', 'Mouse buttons'),
      row('Reload · hold: revive, ammo, use', 'X', 'R · F'),
      row('Swap weapon', 'Y', 'E'),
      row('Vehicle / gun: in · out · seat', 'X · X · Y', 'F · F · E'),
      row(`Throw ${g}`, 'RB', 'G'),
      row('Healing bomb', 'LB', 'H'),
      row('Build (Bricks theme)', 'D-pad ▼', 'B'),
      row('Ping', 'D-pad ▲', 'Q'),
      row('Jump · crouch', 'A · B', 'Space · C'),
      row('Sprint · melee', 'L3 · R3', 'Shift · V'),
      row('Pause', 'Start', 'P / Esc'),
    ]);
  }

  private lookOf(slot: number): LookValues {
    return lookValues(this.looks[slot]!);
  }

  /** Settings → Character (lobby): pick color, face, hair and service animal, with a turning 3D preview. */
  private openCharacter(slot: Slot): void {
    const look = this.looks[slot.index]!;
    const items = (Object.keys(LOOK_FIELDS) as (keyof Look)[]).map((k) => {
      const f = LOOK_FIELDS[k];
      return {
        label: f.label,
        value: () => f.options[look[k]]?.name ?? '',
        change: (d: number) => {
          look[k] = (look[k] + d + f.options.length) % f.options.length;
          saveLook(slot.index, look);
        },
        hint:
          k === 'pet'
            ? 'Follows you everywhere and revives you when you go down (slower than a teammate). Animals can’t be hurt.'
            : k === 'color'
              ? 'Theme = your slot’s usual color. In Battle you wear your team’s color.'
              : undefined,
      };
    });
    const menu = new Menu('CHARACTER', [...items, { label: 'Done', activate: () => this.popMenu() }]);
    this.characterMenu = { menu, slot: slot.index };
    this.pushMenu(menu, slot.index);
  }

  /** The Character menu is on top: draw its owner's preview beside the panel. */
  private renderCharacterPreview(dt: number): void {
    const top = this.menus[this.menus.length - 1];
    const cm = this.characterMenu;
    if (!cm || top?.menu !== cm.menu) return;
    const slot = this.slots.slots[cm.slot];
    const color = playerFinish(this.theme, cm.slot, new THREE.Color(slot?.color ?? PLAYER_COLORS[cm.slot]!).getHex());
    this.preview.set(this.theme, color, cm.slot, this.lookOf(cm.slot));
    const w = this.renderer.canvas.clientWidth;
    const h = this.renderer.canvas.clientHeight;
    // Left 45% of the screen (the panel sits on the right).
    this.preview.render(this.renderer.gl, dt, { x: 0, y: 0, w: Math.round(w * 0.45), h });
  }

  private openSettings(slot: Slot): void {
    const key = deviceKey(slot.source);
    const menu = settingsMenu({
      playerName: `P${slot.index + 1}`,
      device: slot.source.kind === 'pad' ? 'pad' : 'kbm',
      player: slot.settings,
      game: this.settings,
      hooks: {
        player: () => saveInputSettings(key, slot.settings),
        game: () => {
          saveGameSettings(this.settings);
          this.applySettings();
        },
        fullscreen: {
          get: () => !!document.fullscreenElement,
          toggle: () => this.toggleFullscreen(),
        },
        character: this.state === 'lobby' ? () => this.openCharacter(slot) : undefined,
        done: () => this.popMenu(),
      },
    });
    this.pushMenu(menu, slot.index);
  }

  private toggleFullscreen(): void {
    if (document.fullscreenElement) {
      void document.exitFullscreen();
      return;
    }
    // Browsers only allow fullscreen from a key press or click, not a controller button.
    const req = document.documentElement.requestFullscreen?.();
    if (!req) {
      this.menuNote = 'Fullscreen isn’t available here. Use the browser’s own fullscreen (F11, or ⌃⌘F on a Mac).';
      return;
    }
    req.catch(() => {
      this.menuNote = 'The browser only allows fullscreen from the keyboard or mouse: press Enter on this item, or F11 (⌃⌘F on a Mac).';
      this.renderMenu();
    });
  }

  private resume(): void {
    this.closeMenus();
    this.setState('playing');
  }

  /** Push the shared settings to everything that uses them. */
  private applySettings(): void {
    const g = this.settings;
    this.sfx.setVolume(g.volume);
    this.sfx.setUiVolume(g.uiVolume);
    this.view.setOrientation(g.split);
    this.view.fov = g.fov;
    this.view.setQualityLevel(g.quality);
    if (!g.dynamicResolution) {
      this.dynRes.reset();
      this.view.setResolutionScale(1);
    }
    this.hud.safeArea = g.safeArea;
    const root = document.documentElement.style;
    root.setProperty('--safe', String(g.safeArea));
    root.setProperty('--ui-scale', String(g.hudScale));
    this.fpsEl.style.display = g.showFps ? 'block' : 'none';
  }

  private showResults(): void {
    const battle = this.sim.battle;
    const players = [...this.sim.players.values()];
    // Battle: grouped by team, winners first.
    if (battle) players.sort((a, b) => (a.team === battle.winner ? 0 : 1) - (b.team === battle.winner ? 0 : 1) || a.team - b.team || a.slot - b.slot);
    const rows = players.map((p) => ({
      color: this.colorOf(p.slot),
      name: this.playerName(p.slot),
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
    } else if (battle) {
      this.retryCheckpoint = 0;
      const title = battle.winner < 0 ? 'DRAW' : `${TEAMS[battle.winner]!.name.toUpperCase()} TEAM WINS`;
      const mine = this.slots.active.map((s) => this.teamOf(s.index));
      // "Won" (green) when every human was on the winning side.
      const won = battle.winner >= 0 && mine.length > 0 && mine.every((t) => t === battle.winner);
      const summary = `Battle · ${diff} · ${formatTime(battle.time)}`;
      this.results.render({ title, won, summary, rows, hints: `<b>${a}</b> play again · <b>${back}</b> back to the lobby`, killsLabel: this.theme.words.kills });
    } else {
      const arena = this.sim.arena!;
      const won = arena.phase === 'won';
      this.retryCheckpoint = 0;
      const summary = `Arena · ${diff} · ${won ? `all ${arena.total} waves` : `reached wave ${arena.wave} of ${arena.total}`} · ${formatTime(arena.time)}`;
      this.results.render({ title: won ? 'ARENA CLEARED' : 'MISSION FAILED', won, summary, rows, hints: `<b>${a}</b> play again · <b>${back}</b> back to the lobby`, killsLabel: this.theme.words.kills });
    }
    this.setState('results');
  }

  // ---------------------------------------------------------------- level creator

  /** Open the Level Creator on a level (null: a new one). */
  private openEditor(level: CustomLevel | null): void {
    this.flushEditor();
    const l = level ?? newLevel(levelName(Math.floor(Math.random() * 144)));
    if (!level) saveLevel(l);
    this.editorLevel = l;
    this.editorPending = false;
    this.editor ??= new LevelEditor(this.scene, () => {
      if (!this.editorPending) this.editorWait = 0;
      this.editorPending = true;
    });
    this.closeMenus();
    this.useLevel(toLevelSpec(l));
    this.editor.open(l);
    this.kbm.freeCursor = true;
    this.lastPointer = null;
    this.setState('editor');
  }

  /** Rebuild the level's look and save it (edits are batched so drawing stays smooth). */
  private flushEditor(): void {
    if (!this.editorPending || !this.editorLevel || !this.editor) return;
    this.editorPending = false;
    this.useLevel(toLevelSpec(this.editorLevel));
    this.editor.saveFailed = !saveLevel(this.editorLevel);
  }

  private closeEditor(): void {
    this.flushEditor();
    this.editor?.close();
    this.kbm.freeCursor = false;
    const l = this.editorLevel;
    const ready = l ? this.listModes().find((m) => m.custom?.id === l.id) : undefined;
    this.refreshModes(ready?.id ?? 'editor');
    this.useLevel(this.mode.level);
    this.lobbySignature = '';
    this.setState('lobby');
  }

  private updateEditor(dt: number): void {
    const ed = this.editor;
    if (!ed || !this.editorLevel) return;
    if (this.editorPending && (this.editorWait += dt) > 0.12) this.flushEditor();
    if (this.renameInput) return;
    if (this.menus.length > 0) {
      this.driveMenus();
      return;
    }
    const { input, menu } = this.editorInput();
    if (menu) {
      this.openEditorMenu();
      return;
    }
    ed.update(dt, input, this.editorKeys());
  }

  /** Everyone joined can build at once: sticks and buttons add up. */
  private editorInput(): { input: EditorInput; menu: boolean } {
    const i: EditorInput = {
      move: { x: 0, y: 0 },
      orbit: { x: 0, y: 0 },
      zoom: 0,
      zoomSteps: 0,
      place: false,
      placePressed: false,
      erase: false,
      erasePressed: false,
      rotate: 0,
      piece: 0,
      color: 0,
      lift: 0,
      undo: false,
      redo: false,
      pointer: null,
      pointerMoved: false,
    };
    let menu = false;
    const dz = (v: number) => (Math.abs(v) < 0.2 ? 0 : (v - Math.sign(v) * 0.2) / 0.8);
    for (const s of this.slots.active) {
      const pad = s.source instanceof PadSource ? s.source.pad : null;
      if (!pad) continue;
      const l = pad.stick('left');
      const r = pad.stick('right');
      i.move.x += dz(l.x);
      i.move.y -= dz(l.y);
      i.orbit.x += dz(r.x);
      i.orbit.y -= dz(r.y);
      i.zoom += (pad.held(Btn.LT) ? 1 : 0) - (pad.held(Btn.RT) ? 1 : 0);
      i.place ||= pad.held(Btn.South);
      i.placePressed ||= pad.justPressed(Btn.South);
      i.erase ||= pad.held(Btn.West);
      i.erasePressed ||= pad.justPressed(Btn.West);
      if (pad.justPressed(Btn.North)) i.rotate = 1;
      if (pad.justPressed(Btn.LB)) i.piece = -1;
      if (pad.justPressed(Btn.RB)) i.piece = 1;
      if (pad.justPressed(Btn.Left)) i.color = -1;
      if (pad.justPressed(Btn.Right)) i.color = 1;
      if (pad.justPressed(Btn.Up)) i.lift = 1;
      if (pad.justPressed(Btn.Down)) i.lift = -1;
      i.undo ||= pad.justPressed(Btn.East);
      i.redo ||= pad.justPressed(Btn.Back);
      menu ||= pad.justPressed(Btn.Start);
    }
    // Keyboard and mouse work whether or not they joined.
    const k = this.kbm;
    const ctrl = k.held('ControlLeft') || k.held('ControlRight') || k.held('MetaLeft') || k.held('MetaRight');
    const shift = k.held('ShiftLeft') || k.held('ShiftRight');
    i.move.x += (k.held('KeyD') ? 1 : 0) - (k.held('KeyA') ? 1 : 0);
    i.move.y += (k.held('KeyW') ? 1 : 0) - (k.held('KeyS') ? 1 : 0);
    i.orbit.x += (k.held('ArrowRight') ? 1 : 0) - (k.held('ArrowLeft') ? 1 : 0);
    i.orbit.y += (k.held('ArrowUp') ? 1 : 0) - (k.held('ArrowDown') ? 1 : 0);
    i.zoom += (k.held('Minus') ? 1 : 0) - (k.held('Equal') ? 1 : 0);
    i.zoomSteps = k.wheel;
    k.wheel = 0;
    i.place ||= k.mouseHeld(0) || k.held('Space');
    i.placePressed ||= k.mousePressed(0) || k.pressed('Space');
    i.erase ||= k.mouseHeld(2) || k.held('KeyX') || k.held('Delete');
    i.erasePressed ||= k.mousePressed(2) || k.pressed('KeyX') || k.pressed('Delete');
    if (k.pressed('KeyR')) i.rotate = shift ? -1 : 1;
    if (k.pressed('KeyQ')) i.piece = -1;
    if (k.pressed('KeyE')) i.piece = 1;
    if (k.pressed('KeyC')) i.color = shift ? -1 : 1;
    if (k.pressed('PageUp') || k.pressed('BracketRight')) i.lift = 1;
    if (k.pressed('PageDown') || k.pressed('BracketLeft')) i.lift = -1;
    if (k.pressed('KeyZ')) {
      if (ctrl && shift) i.redo = true;
      else i.undo = true;
    }
    if (k.pressed('KeyY') && ctrl) i.redo = true;
    menu ||= k.pressed('Escape') || k.pressed('Tab');
    i.pointer = k.pointer;
    const p = k.pointer;
    i.pointerMoved = !!p && (!this.lastPointer || Math.abs(p.x - this.lastPointer.x) + Math.abs(p.y - this.lastPointer.y) > 0.002);
    this.lastPointer = p ? { ...p } : null;
    if (k.mousePressed(0) || k.mousePressed(2)) i.pointerMoved = !!p;
    return { input: i, menu };
  }

  private editorKeys(): EditorKeys {
    const first = this.slots.active.find((s) => s.source instanceof PadSource);
    const pad = first?.source instanceof PadSource ? first.source.pad : null;
    if (!pad) {
      return { place: 'Click', erase: 'Right-click', rotate: 'R', piece: 'Q E', color: 'C', lift: '[ ]', undo: 'Z', menu: 'Esc', move: 'WASD', camera: '← → ↑ ↓', zoom: 'Wheel' };
    }
    const g = (b: Btn) => glyph(pad.profile.kind, b);
    return {
      place: g(Btn.South),
      erase: g(Btn.West),
      rotate: g(Btn.North),
      piece: `${g(Btn.LB)} ${g(Btn.RB)}`,
      color: 'D-pad ◀▶',
      lift: 'D-pad ▲▼',
      undo: g(Btn.East),
      menu: g(Btn.Start),
      move: 'Left stick',
      camera: 'Right stick',
      zoom: `${g(Btn.LT)} ${g(Btn.RT)}`,
    };
  }

  /** Try the level now (back to the editor afterwards). */
  private testLevel(kind: 'arena' | 'battle'): void {
    const l = this.editorLevel;
    if (!l) return;
    const todo = problems(l)[kind];
    if (todo.length) {
      this.menuNote = `Not ready for ${kind === 'arena' ? 'Arena' : 'Battle'} yet: ${todo.join(', ').toLowerCase()}.`;
      this.renderMenu();
      return;
    }
    if (this.slots.active.length === 0) {
      this.menuNote = 'Join first: press A or Start on a controller (Enter for keyboard) back in the lobby.';
      this.renderMenu();
      return;
    }
    this.flushEditor();
    this.closeMenus();
    this.editor?.close();
    this.kbm.freeCursor = false;
    this.testMode = customMode(l, kind);
    this.startMission();
  }

  private openEditorMenu(): void {
    const l = this.editorLevel!;
    const ed = this.editor!;
    const onOff = (v: boolean) => (v ? 'Yes' : 'No');
    const changed = () => ed.settingsChanged();
    const p = problems(l);
    const ready = (list: string[]) => (list.length ? `Still needs: ${list.join(', ').toLowerCase()}.` : 'Ready to play.');
    const items: MenuItem[] = [
      { label: 'Keep building', activate: () => this.popMenu() },
      { section: 'Try it', label: 'Test as Arena', activate: () => this.testLevel('arena'), hint: `Survive waves from your enemy spawns. ${ready(p.arena)}` },
      { label: 'Test as Battle', activate: () => this.testLevel('battle'), hint: `Two teams drop in at your bases. ${ready(p.battle)}` },
      {
        section: 'This level',
        label: 'Name',
        value: () => l.name,
        change: () => {
          l.name = levelName(Math.floor(Math.random() * 144));
          changed();
        },
        activate: () => this.renameLevel(),
        hint: 'Left / right for a random name. With a keyboard, press Enter to type one.',
      },
      {
        label: 'Size',
        value: () => SIZES[l.size].name,
        change: (d) => {
          l.size = SIZE_ORDER[(SIZE_ORDER.indexOf(l.size) + d + SIZE_ORDER.length) % SIZE_ORDER.length]!;
          changed();
        },
        hint: 'Pieces off a smaller plate are kept, but left out of the level until it grows again.',
      },
      {
        label: 'In the lobby as Arena',
        value: () => onOff(l.modes.arena),
        change: () => {
          l.modes.arena = !l.modes.arena;
          changed();
        },
        hint: 'Shows up in the lobby’s mode list once it’s ready.',
      },
      {
        label: 'In the lobby as Battle',
        value: () => onOff(l.modes.battle),
        change: () => {
          l.modes.battle = !l.modes.battle;
          changed();
        },
        hint: 'Shows up in the lobby’s mode list once it’s ready.',
      },
      {
        label: 'Building mode',
        value: () => onOff(!!l.building),
        change: () => {
          l.building = !l.building;
          changed();
        },
        hint: 'In the Bricks theme, players shoot your walls and cover apart and build with the bricks. (The floor and outer walls never break.)',
      },
      { section: 'Levels', label: 'New level', activate: () => this.openEditor(null), hint: 'This one is already saved.' },
      { label: 'Open another level…', activate: () => this.pushMenu(this.levelListMenu(), null) },
      {
        label: 'Delete this level',
        activate: () =>
          this.pushMenu(
            new Menu(`DELETE “${l.name.toUpperCase()}”?`, [
              { label: 'Keep it', activate: () => this.popMenu() },
              {
                label: 'Delete it',
                activate: () => {
                  this.editorPending = false;
                  deleteLevel(l.id);
                  this.editorLevel = null;
                  this.closeEditor();
                },
                hint: 'It can’t be brought back (unless you saved a copy to a file).',
              },
            ]),
            null,
          ),
      },
      { label: 'Save a copy to a file', activate: () => this.exportLevel(l), hint: 'Downloads a .json file you can share or load later.' },
      { label: 'Load a level from a file', activate: () => this.importLevel(), hint: 'Keyboard or mouse only (browsers only open files from them).' },
      { label: 'Exit to the lobby', activate: () => this.closeEditor(), hint: 'Your level is saved in this browser.' },
    ];
    this.pushMenu(new Menu('LEVEL CREATOR', items), null);
  }

  private levelListMenu(): Menu {
    const current = this.editorLevel?.id;
    this.flushEditor();
    const items: MenuItem[] = loadLevels().map((l) => ({
      label: l.id === current ? `${l.name} (open now)` : l.name,
      value: () => `${l.items.length} pieces`,
      activate: () => (l.id === current ? this.closeMenus() : this.openEditor(l)),
    }));
    items.push({ label: 'Back', activate: () => this.popMenu() });
    return new Menu('OPEN A LEVEL', items);
  }

  /** Type a name (keyboard): a text box over the menu; Enter keeps it, Esc cancels. */
  private renameLevel(): void {
    const l = this.editorLevel;
    if (!l || this.renameInput) return;
    const input = document.createElement('input');
    input.className = 'rename-input';
    input.maxLength = 32;
    input.value = l.name;
    input.setAttribute('aria-label', 'Level name');
    let done = false;
    const finish = (keep: boolean) => {
      if (done) return;
      done = true;
      const name = input.value.trim();
      if (keep && name) {
        l.name = name.slice(0, 32);
        this.editor?.settingsChanged();
      }
      input.remove();
      this.renameInput = null;
      this.menuScreen.invalidate();
      this.renderMenu();
    };
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') finish(true);
      else if (e.key === 'Escape') finish(false);
    });
    input.addEventListener('blur', () => finish(true));
    document.getElementById('app')!.append(input);
    this.renameInput = input;
    input.focus();
    input.select();
  }

  private exportLevel(l: CustomLevel): void {
    this.flushEditor();
    const blob = new Blob([JSON.stringify(l, null, 1)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${l.name.replace(/[^a-z0-9]+/gi, '-').toLowerCase() || 'level'}.level.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    this.menuNote = `Saved “${a.download}” to your downloads.`;
  }

  private importLevel(): void {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json,application/json';
    input.addEventListener('change', () => {
      const file = input.files?.[0];
      if (!file) return;
      void file.text().then((text) => {
        let parsed: CustomLevel | null = null;
        try {
          parsed = parseLevel(JSON.parse(text));
        } catch {
          parsed = null;
        }
        if (!parsed) {
          this.menuNote = 'That file isn’t a level from the Level Creator.';
          this.renderMenu();
          return;
        }
        // A fresh id, so loading never overwrites a level already here.
        const l: CustomLevel = { ...parsed, id: newLevel('').id, updated: Date.now() };
        saveLevel(l);
        this.flushEditor();
        this.openEditor(l);
        this.editor?.say(`Loaded “${l.name}”`);
      });
    });
    input.click();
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
        banner: s.source.connected ? (s.source.warning ?? null) : 'Controller disconnected',
        alert: s.source.connected ? (s.source.alert ?? null) : null,
        pos: { x: m.pos.x, z: m.pos.z },
        yaw: m.yaw,
        life:
          this.sim.mode !== 'range'
            ? {
                hp: h.hp / HEALTH.max,
                state: h.state,
                bleed: h.bleed,
                revive: h.revive,
                reviver: h.reviver >= PET_REVIVER_BASE ? `Your ${p.pet ? PET_SPECS[p.pet.kind].name.toLowerCase() : 'animal'}` : h.reviver >= 0 ? this.playerName(h.reviver) : null,
                spectating: h.state === 'dead' ? this.spectating(p) : null,
                returns: this.sim.run ? 'NEXT OBJECTIVE' : this.sim.battle ? 'NEXT BATTLE' : 'NEXT WAVE',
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
        weapon: this.vehicleReadout(p, s.index) ?? this.buildReadout(p) ?? {
          name: weaponName(this.theme, w.def.id as WeaponId, w.def.name),
          mag: w.mag.mag,
          magSize: w.def.magSize,
          reserve: w.mag.reserve,
          grenades: w.grenades,
          healBombs: p.healBombs,
          bricks: this.sim.building ? p.bricks : undefined,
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

  /** Lobby cards: each player's role (Battle: team) and how to change it. */
  private lobbyRoleCards() {
    if (this.mode.kind === 'battle') {
      return this.slots.slots.map((slot) => {
        if (!slot) return null;
        const team = TEAMS[this.teamOf(slot.index)]!;
        const hint = slot.source.kind === 'bot' ? '' : slot.source.kind === 'pad' ? 'D-pad ▲▼ to switch' : '↑ ↓ to switch';
        return { name: `${team.name} team`, color: team.color, brief: '', hint };
      });
    }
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
    const others = [...this.sim.players.values()].filter((q) => q !== p && q.health.state !== 'dead' && q.team === p.team);
    const q = others.find((o) => o.health.state === 'up') ?? others[0];
    return q ? this.playerName(q.slot) : null;
  }

  /** In a vehicle or on a gun: what it is, its health, and the gun's heat or reload. */
  private vehicleReadout(p: SimPlayer, slot: number): HudPlayer['weapon'] | null {
    const v = this.sim.vehicleOf(p);
    if (!v || !p.seat) return null;
    const seat = v.def.seats[p.seat.seat]!;
    const hp = Number.isFinite(v.def.health) ? ` · ${Math.ceil((v.health / v.def.health) * 100)}%` : '';
    const g = v.gun;
    const w = g.weapon;
    let countText: string;
    let reload = -1;
    if (!seat.gun) {
      countText = `${Math.round(Math.abs(v.speed) * 3.6)} km/h`;
    } else if (g.blast) {
      countText = v.cooldown > 0 ? 'LOADING' : 'READY';
      reload = v.cooldown > 0 ? 1 - v.cooldown / g.cooldown : -1;
    } else {
      countText = v.overheated ? 'OVERHEATED' : `HEAT ${Math.round(v.heat * 100)}%`;
      reload = v.heat > 0.02 ? v.heat : -1;
    }
    return {
      name: v.def.mobile ? `${v.def.name.toUpperCase()}${seat.gun ? ` · ${w.name}` : ''}${hp}` : w.name,
      countText,
      noCross: !seat.gun,
      mag: 1,
      magSize: 1,
      reserve: 0,
      grenades: p.weapons.grenades,
      reload,
      spreadPx: seat.gun ? this.view.spreadToPixels(slot, w.hipSpread + (w.adsSpread - w.hipSpread) * p.seat.zoom) : 0,
      infinite: true,
      inventory: [],
      ads: 0,
      scoped: false,
      milPx: 0,
      tool: false,
    };
  }

  /** Building mode: what you're about to build and how many bricks you have. */
  private buildReadout(p: SimPlayer): HudPlayer['weapon'] | null {
    if (!p.build.on) return null;
    const shape = BUILD_SHAPES[p.build.shape]!;
    return {
      name: `BUILD · ${shape.name.toUpperCase()} (${shape.cost} bricks)`,
      countText: `${p.bricks} bricks`,
      mag: 1,
      magSize: 1,
      reserve: 0,
      grenades: p.weapons.grenades,
      reload: -1,
      spreadPx: 0,
      infinite: true,
      inventory: [],
      ads: 0,
      scoped: false,
      milPx: 0,
      tool: false,
    };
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
    const mates = (slot: number) => this.sim.players.get(slot)?.team === p.team;
    for (const ping of this.sim.pings.list) if (mates(ping.slot)) add(ping.pos, ping.kind, this.colorOf(ping.slot), dist(ping.pos), true);
    for (const q of this.sim.players.values()) {
      // Battle: only your own team gets markers.
      if (q === p || q.health.state === 'dead' || q.team !== p.team) continue;
      const s = q.motor.state;
      const color = this.colorOf(q.slot);
      if (q.health.state === 'downed') {
        add({ x: s.pos.x, y: s.pos.y + 1.1, z: s.pos.z }, 'downed', color, `${this.playerName(q.slot)} · ${Math.ceil(q.health.bleed)}s`, true);
      } else {
        add({ x: s.pos.x, y: s.pos.y + s.eyeHeight + 0.55, z: s.pos.z }, 'teammate', color, this.playerName(q.slot), false);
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
      const n = run.objectives.filter((o) => (o.minPlayers ?? 1) <= this.sim.playerCount).length;
      const i = run.objectives.slice(0, run.index + 1).filter((o) => (o.minPlayers ?? 1) <= this.sim.playerCount).length;
      return `${this.mode.name.toUpperCase()} · ${i}/${n} · ${formatTime(run.time)}`;
    }
    const b = this.sim.battle;
    if (b) {
      if (b.phase === 'over') return b.winner < 0 ? 'DRAW' : `${TEAMS[b.winner]!.name.toUpperCase()} TEAM WINS`;
      const up = [0, 1].map((t) => [...this.sim.players.values()].filter((p) => p.team === t && p.health.state === 'up').length);
      return `${TEAMS[0]!.name.toUpperCase()} ${up[0]} · ${up[1]} ${TEAMS[1]!.name.toUpperCase()} · ${formatTime(b.time)}`;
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
        const def = shotWeapon(e.weapon);
        // Pellets after the first are the same trigger pull.
        if (!def || (def.pellets > 1 && !e.tracer)) break;
        if (p?.ai) {
          // An ally's gun is a world sound: quieter with distance from the nearest human.
          const near = this.nearestPlayer(e.origin);
          this.sfx.shot(e.weapon, this.panFor(near.slot), Math.max(0.15, 0.7 - near.dist / 70), 'mid');
          break;
        }
        this.sfx.shot(e.weapon, this.panFor(e.slot));
        if (p) this.rumble(e.slot, ...def.rumble);
        break;
      }
      case 'hit':
        if (e.friendly || e.slot < 0 || this.allies.has(e.slot)) break;
        this.hud.hitmarker(e.slot, e.kill, e.head);
        this.sfx.hitmarker(this.panFor(e.slot), e.kill);
        break;
      case 'playerHit':
        if (this.allies.has(e.slot)) break;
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
        if (this.allies.has(e.slot)) break;
        this.sfx.reload(this.panFor(e.slot));
        break;
      case 'wave':
        this.sfx.wave(e.phase === 'cleared');
        break;
      case 'message':
        this.radio.unshift({ text: soften(this.theme, e.text), left: e.seconds, slot: e.slot });
        this.sfx.radio();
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
      case 'vehicle':
        if (!this.allies.has(e.slot)) this.sfx.vehicle(this.panFor(e.slot), e.on);
        break;
      case 'hostageHit':
        if (e.by >= 0) this.radio.unshift({ text: soften(this.theme, e.killed ? 'You killed a hostage!' : 'Check your fire! You hit a hostage!'), left: 2.5, slot: e.by });
        break;
      case 'missionEnd':
        this.sfx.wave(e.won);
        break;
      case 'dryFire':
        if (this.allies.has(e.slot)) break;
        this.sfx.click(this.panFor(e.slot));
        break;
      case 'reload':
        if (this.allies.has(e.slot)) break;
        this.sfx.reload(this.panFor(e.slot));
        break;
      case 'healCloud': {
        const near = this.nearestPlayer(e.pos);
        const s = this.sim.players.get(near.slot)?.motor.state.pos;
        const d = s ? Math.hypot(s.x - e.pos.x, s.z - e.pos.z) : 0;
        this.sfx.heal(this.panFor(near.slot), Math.max(0.2, 1 - d / 35));
        break;
      }
      case 'powerup':
        if (!this.sim.players.get(e.slot)?.ai) this.sfx.pickup(this.panFor(e.slot));
        break;
      case 'bricks':
        if (!this.sim.players.get(e.slot)?.ai) this.sfx.pickup(this.panFor(e.slot));
        break;
      case 'built':
        this.sfx.snap(this.panFor(e.slot));
        break;
      case 'buildMode':
        this.sfx.menuChange(e.on ? 1 : -1);
        break;
      case 'blockBroken': {
        const near = this.nearestPlayer(e.pos);
        const s = this.sim.players.get(near.slot)?.motor.state.pos;
        const d = s ? Math.hypot(s.x - e.pos.x, s.z - e.pos.z) : 0;
        this.sfx.clatter(this.panFor(near.slot), Math.max(0.2, 1 - d / 40));
        break;
      }
      case 'explosion': {
        let nearest = Infinity;
        for (const p of this.sim.players.values()) {
          if (p.ai) continue;
          const s = p.motor.state.pos;
          const d = Math.hypot(s.x - e.pos.x, s.y - e.pos.y, s.z - e.pos.z);
          nearest = Math.min(nearest, d);
          const strength = Math.max(0, 1 - d / 18);
          if (strength > 0) this.rumble(p.slot, strength, strength * 0.8, 350);
        }
        // World sound: heard by the nearest player, panned to their side (PLAN.md §7).
        this.sfx.explosion(this.panFor(this.nearestPlayer(e.pos).slot), Math.max(0.25, 1 - nearest / 40));
        break;
      }
    }
  }

  private nearestPlayer(at: { x: number; y: number; z: number }): { slot: number; dist: number } {
    let best = { slot: -1, dist: Infinity };
    // Only humans are listening.
    for (const p of this.sim.players.values()) {
      if (p.ai) continue;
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
    if (src instanceof PadSource && this.slots.slots[slot]?.settings.rumble) src.pad?.rumble(strong, weak, ms);
  }

  private setState(state: State): void {
    this.state = state;
    if (state !== 'paused' && state !== 'lobby') this.closeMenus();
    if (state === 'lobby') this.closeMenus();
    this.lobby.show(state === 'lobby');
    this.pause.show(false);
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
    // Same values as the Settings menu.
    const apply = () => {
      saveGameSettings(this.settings);
      this.applySettings();
    };
    f.add(this.settings, 'split', ['horizontal', 'vertical']).name('2P split').onChange(apply);
    f.add(this.settings, 'fov', 60, 110, 1).name('FOV (16:9 horiz.)').onChange(apply);
    f.add(this.settings, 'safeArea', 0, 0.1, 0.005).name('TV safe area').onChange(apply);
    f.add({ addBot: () => this.state === 'lobby' && this.addBot() }, 'addBot').name('Add bot (lobby only)');
    const g = this.debug.gui.addFolder('Missions');
    g.add({ skip: () => this.sim.run?.current && (this.sim.run.current.complete = () => true) }, 'skip').name('Complete current objective');
    g.add({ god: () => this.sim.players.forEach((p) => (p.health.grace = 1e9)) }, 'god').name('Players invulnerable (this run)');
    g.add({ skip: () => this.sim.enemies.forEach((e) => e.damage(1e6, -1, e.pos) && this.sim.squad.remove(e.id, e.squadId)) }, 'skip').name('Kill all enemies');
  }
}

/** Where a player's settings are remembered: per controller model, or keyboard + mouse. */
function deviceKey(src: InputSource): string {
  return src instanceof PadSource ? `pad:${src.pad?.id ?? 'unknown'}` : src.kind;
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

