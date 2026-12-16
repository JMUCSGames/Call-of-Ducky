import * as THREE from 'three';
import { Sfx } from './audio/sfx';
import type { DifficultyId } from './content/enemies';
import { WEAPONS } from './content/weapons';
import { GameLoop } from './core/loop';
import { DebugOverlay } from './debug/overlay';
import { ASSIST_LEVELS } from './game/aimAssist';
import type { SimEvent } from './game/events';
import { HEALTH } from './game/player/health';
import { Sim, type SimMode, type SimPlayer } from './game/sim';
import { GameView } from './game/view';
import { Btn } from './input/buttons';
import { EMPTY_COMMAND, type PlayerCommand } from './input/command';
import { GamepadManager } from './input/gamepadManager';
import { glyph } from './input/glyphs';
import { aimAssistName } from './input/settings';
import { PLAYER_COLORS, PlayerSlots, type Slot } from './input/slots';
import { BotSource, KeyboardMouseSource, PadSource, type InputSource } from './input/sources';
import type { Renderer } from './render/renderer';
import { Hud, type HudMarker, type HudPlayer } from './ui/hud';
import { LobbyScreen, PauseScreen, ResultsScreen } from './ui/screens';
import { buildGreybox, greyboxLevel, type Greybox } from './world/greybox';
import type { LevelData } from './world/level';

type State = 'lobby' | 'playing' | 'paused' | 'results';

const FIRE_MODE_LABEL = { auto: 'AUTO', semi: 'SEMI', pump: 'PUMP', bolt: 'BOLT' } as const;

/** What the lobby can start (LB/RB to pick). */
const MISSIONS: { mode: SimMode; difficulty: DifficultyId; name: string; detail: string }[] = [
  { mode: 'arena', difficulty: 'recruit', name: 'Arena · Recruit', detail: 'Survive 5 waves together. Forgiving enemies, long bleed-out.' },
  { mode: 'arena', difficulty: 'veteran', name: 'Arena · Veteran', detail: 'Survive 5 waves together. The intended challenge.' },
  { mode: 'arena', difficulty: 'hardmode', name: 'Arena · Hardmode', detail: 'Accurate enemies, short bleed-out, friendly fire ON.' },
  { mode: 'range', difficulty: 'veteran', name: 'Practice Range', detail: 'Targets and unlimited ammo. No enemies.' },
];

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
  private readonly levelData: LevelData = greyboxLevel();
  private sim: Sim;
  private readonly sfx = new Sfx();
  /** Sim events from this frame's ticks, handled once at render time. */
  private readonly frameEvents: SimEvent[] = [];
  private readonly level: Greybox;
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
  private missionIndex = 1;
  /** Counts down after the arena is won or lost, then shows results. */
  private endTimer = -1;

  constructor(private readonly renderer: Renderer) {
    this.level = buildGreybox(this.scene);
    this.sim = this.createSim();
    this.view = new GameView(renderer, this.scene, this.level);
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
    // ?mode=range|recruit|veteran|hardmode preselects the lobby option.
    const pick = MISSIONS.findIndex((m) => m.difficulty === params.get('mode') || (params.get('mode') === 'range' && m.mode === 'range'));
    if (pick >= 0) this.missionIndex = pick;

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

  private get mission() {
    return MISSIONS[this.missionIndex]!;
  }

  private createSim(): Sim {
    const m = this.mission;
    // Seed per run: the sim is deterministic, but each attempt should play out differently.
    const seed = (Math.random() * 0x7fffffff) | 0;
    return m.mode === 'range'
      ? Sim.withRange({ level: this.levelData, seed })
      : new Sim({ level: this.levelData, mode: 'arena', difficulty: m.difficulty, seed });
  }

  // ---------------------------------------------------------------- frame

  private beforeFrame(dt: number): void {
    this.pads.poll();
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

    // Mode: any joined player cycles with LB/RB (Q/E on keyboard).
    for (const s of humans) {
      const dir = s.source.cyclePressed();
      if (dir) this.missionIndex = (this.missionIndex + dir + MISSIONS.length) % MISSIONS.length;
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
      this.missionIndex +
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
          name: this.mission.name,
          detail: this.mission.detail,
          prev: pad ? glyph(pad.profile.kind, Btn.LB) : 'Q',
          next: pad ? glyph(pad.profile.kind, Btn.RB) : 'E',
        },
      );
    }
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
    this.lobbyCamera.position.set(Math.sin(t) * 38, 18, Math.cos(t) * 38);
    this.lobbyCamera.lookAt(0, 0, 0);
    this.lobbyCamera.aspect = this.renderer.aspect;
    this.lobbyCamera.updateProjectionMatrix();
    this.renderer.gl.setViewport(0, 0, this.renderer.canvas.clientWidth, this.renderer.canvas.clientHeight);
    this.renderer.gl.render(this.scene, this.lobbyCamera);
  }

  // ---------------------------------------------------------------- in game

  private startMission(): void {
    this.removePlayers();
    this.sim.dispose();
    this.sim = this.createSim();
    this.view.reset();
    this.endTimer = -1;
    for (const slot of this.slots.active) {
      const spawn = this.levelData.playerSpawns[slot.index]!;
      this.sim.addPlayer(slot.index, spawn, 0);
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
      const arena = this.sim.arena;
      if (arena && (arena.phase === 'won' || arena.phase === 'failed')) {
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
            '<b>Start</b> / <b>Menu</b> / <b>+</b> to resume',
            '<b>View</b> / <b>Back</b> / <b>−</b> to leave the mission',
            '<span style="opacity:.75">RT fire · LT aim · X reload · hold X revive / ammo · Y swap · RB frag · D-pad ▲ ping · RS melee · LS sprint</span>',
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
    const arena = this.sim.arena!;
    const won = arena.phase === 'won';
    const t = Math.round(arena.time);
    const time = `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
    const summary = `${this.mission.name} · ${won ? `all ${arena.total} waves` : `reached wave ${arena.wave} of ${arena.total}`} · ${time}`;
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
    const retry = pad ? glyph(pad.profile.kind, Btn.South) : 'Enter';
    const back = first ? leaveGlyph(first) : 'Backspace';
    this.results.render(won, summary, rows, `<b>${retry}</b> play again · <b>${back}</b> back to the lobby · <b>LB</b>/<b>RB</b> change mode first`);
    this.setState('results');
  }

  private updateResults(): void {
    const sources = this.slots.active.map((s) => s.source);
    for (const s of sources) {
      const dir = s.cyclePressed();
      if (dir) {
        this.missionIndex = (this.missionIndex + dir + MISSIONS.length) % MISSIONS.length;
        this.lobbySignature = '';
      }
    }
    if (sources.some((s) => s.backPressed())) this.endMission();
    else if (sources.some((s) => s.confirmPressed())) this.startMission();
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
          this.sim.mode === 'arena'
            ? {
                hp: h.hp / HEALTH.max,
                state: h.state,
                bleed: h.bleed,
                revive: h.revive,
                reviver: h.reviver >= 0 ? `P${h.reviver + 1}` : null,
                spectating: h.state === 'dead' ? this.spectating(p) : null,
              }
            : null,
        interact: this.interactPrompt(p, s.source),
        markers: this.markersFor(p),
        mission: this.missionLine(),
        weapon: {
          name: w.def.name,
          mag: w.mag.mag,
          magSize: w.def.magSize,
          reserve: w.mag.reserve,
          grenades: w.grenades,
          reload: w.reloadLeft > 0 ? 1 - w.reloadLeft / w.reloadTotal : -1,
          spreadPx: this.view.spreadToPixels(s.index, w.spread(moving)),
          infinite: w.infiniteReserve,
          inventory: w.loadout.map((id, i) => ({
            name: WEAPONS[id].name,
            mode: FIRE_MODE_LABEL[WEAPONS[id].fireMode],
            mag: w.ammo[i]!.mag,
            reserve: w.ammo[i]!.reserve,
            current: i === w.current,
          })),
          ads: w.ads,
          scoped: w.def.scope && w.ads > 0.85,
        },
      });
    }
    this.hud.update(players, dt);
  }

  private spectating(p: SimPlayer): string | null {
    const others = [...this.sim.players.values()].filter((q) => q !== p && q.health.state !== 'dead');
    const q = others.find((o) => o.health.state === 'up') ?? others[0];
    return q ? `P${q.slot + 1}` : null;
  }

  private interactPrompt(p: SimPlayer, src: InputSource): HudPlayer['interact'] {
    const it = p.interact;
    if (!it) return null;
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
    if (this.sim.mode === 'arena' && p.weapons.needsAmmo() && p.health.state === 'up') {
      for (const c of this.levelData.ammoCrates) {
        if (Math.hypot(c.x - me.x, c.z - me.z) < 16) add({ x: c.x, y: c.y + 0.9, z: c.z }, 'ammo', '#e8c547', 'AMMO', false);
      }
    }
    return out;
  }

  private missionLine(): string | null {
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
    const g = this.debug.gui.addFolder('Arena');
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
