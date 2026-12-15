import * as THREE from 'three';
import { Sfx } from './audio/sfx';
import { WEAPONS } from './content/weapons';
import { GameLoop } from './core/loop';
import { DebugOverlay } from './debug/overlay';
import type { SimEvent } from './game/events';
import { GameView } from './game/view';
import { Sim } from './game/sim';
import { Btn } from './input/buttons';
import { EMPTY_COMMAND, type PlayerCommand } from './input/command';
import { GamepadManager } from './input/gamepadManager';
import { glyph } from './input/glyphs';
import { aimAssistName } from './input/settings';
import { PlayerSlots, type Slot } from './input/slots';
import { ASSIST_LEVELS } from './game/aimAssist';
import { BotSource, KeyboardMouseSource, PadSource, type InputSource } from './input/sources';
import type { Renderer } from './render/renderer';
import { Hud } from './ui/hud';
import { LobbyScreen, PauseScreen } from './ui/screens';
import { buildGreybox, type Greybox } from './world/greybox';

type State = 'lobby' | 'playing' | 'paused';

const FIRE_MODE_LABEL = { auto: 'AUTO', semi: 'SEMI', pump: 'PUMP', bolt: 'BOLT' } as const;

/**
 * Top-level flow: lobby (join) → playing ⇄ paused → back to lobby.
 * Owns input polling and decides which sim/view work runs each frame.
 */
export class App {
  private state: State = 'lobby';
  private readonly scene = new THREE.Scene();
  private readonly sim = Sim.withRange();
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
  private readonly loop: GameLoop;
  private readonly debug: DebugOverlay;
  private readonly lobbyCamera = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 300);
  private readonly commands = new Map<number, PlayerCommand>();
  private lobbySignature = '';
  private pauseSignature = '';
  private lobbyTime = 0;

  constructor(private readonly renderer: Renderer) {
    this.level = buildGreybox(this.scene, this.sim.world);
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

    // ?bots=N fills slots with wandering placeholder players (for 3–4P perf testing).
    const bots = Number(new URLSearchParams(location.search).get('bots') ?? 0);
    for (let i = 0; i < Math.min(bots, 3); i++) this.addBot();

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
    return { sim: this.sim, view: this.view, pads: this.pads, slots: this.slots, loop: this.loop, renderer: this.renderer };
  }

  // ---------------------------------------------------------------- frame

  private beforeFrame(dt: number): void {
    this.pads.poll();
    if (!this.sfx.running && [...this.pads.pads.values()].some((p) => p.anyJustPressed())) this.sfx.resume();
    if (this.state === 'lobby') this.updateLobby(dt);
    else this.updateInGame();
  }

  private step(dt: number): void {
    if (this.state !== 'playing') return;
    this.commands.clear();
    for (const slot of this.slots.active) {
      this.commands.set(slot.index, slot.source.connected ? slot.source.command(dt, slot.settings) : EMPTY_COMMAND);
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

    // Leave: View / Back / − (Backspace on keyboard). A disconnected pad frees its slot in the lobby.
    for (const slot of this.slots.active) {
      if (slot.source.backPressed() || (slot.source instanceof PadSource && !slot.source.connected)) {
        this.slots.leave(slot.index);
      }
    }

    const signature =
      this.slots.slots.map((s) => (s ? `${s.source.kind}:${s.source.label}:${s.settings.aimAssistLevel}` : '-')).join('|') + this.sfx.running;
    if (signature !== this.lobbySignature) {
      this.lobbySignature = signature;
      const first = humans[0];
      this.lobby.render(
        this.slots.slots,
        (src) => src.label,
        (slot) => leaveGlyph(slot.source),
        humans.length > 0,
        first ? startGlyph(first.source) : 'Start',
        this.sfx.running,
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
    for (const slot of this.slots.active) {
      const spawn = this.level.spawns[slot.index]!;
      this.sim.addPlayer(slot.index, { x: spawn.x, y: spawn.y + 0.05, z: spawn.z }, 0);
      this.view.addPlayer(slot.index, slot.color);
    }
    this.view.warmup();
    this.setState('playing');
  }

  private endMission(): void {
    for (const slot of [0, 1, 2, 3]) {
      this.sim.removePlayer(slot);
      this.view.removePlayer(slot);
    }
    // Pads that left during the mission free their slots now.
    for (const slot of this.slots.disconnected) this.slots.leave(slot.index);
    this.lobbySignature = '';
    this.setState('lobby');
  }

  private updateInGame(): void {
    this.slots.reclaim(this.pads);
    const lost = this.slots.disconnected;

    if (this.state === 'playing') {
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
            '<span style="opacity:.75">RT fire · LT aim · X reload · Y swap weapon · RB frag · click RS melee · click LS sprint</span>',
            '<span style="opacity:.6">Keyboard: P to resume, Backspace to leave</span>',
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

  private updateHud(dt: number): void {
    const rects = new Map(this.view.viewRects().map((v) => [v.slot, v.rect]));
    this.hud.update(
      this.slots.active
        .filter((s) => rects.has(s.index))
        .map((s) => {
          const p = this.sim.players.get(s.index);
          const w = p?.weapons;
          const m = p?.motor.state;
          const moving = m ? Math.min(1, Math.hypot(m.vel.x, m.vel.z) / 4.5) : 0;
          return {
            slot: s.index,
            rect: rects.get(s.index)!,
            color: s.color,
            label: `P${s.index + 1} · ${s.source.label}`,
            banner: s.source.connected ? null : 'Controller disconnected',
            weapon: w
              ? {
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
                }
              : null,
          };
        }),
      dt,
    );
  }

  /** Route one sim event to effects, HUD, sound and rumble. */
  private handleEvent(e: SimEvent): void {
    this.view.handleEvent(e, this.sim);
    switch (e.type) {
      case 'shot': {
        const p = this.sim.players.get(e.slot);
        const def = WEAPONS[e.weapon as keyof typeof WEAPONS];
        // Pellets after the first are the same trigger pull.
        if (!def || (def.pellets > 1 && !e.tracer)) break;
        this.sfx.shot(e.weapon, this.panFor(e.slot));
        if (p) this.rumble(e.slot, ...def.rumble);
        break;
      }
      case 'hit':
        if (e.friendly) break;
        this.hud.hitmarker(e.slot, e.kill, e.head);
        this.sfx.hitmarker(this.panFor(e.slot), e.kill);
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
    this.hud.setVisible(state !== 'lobby');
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
  }
}

function startGlyph(src: InputSource): string {
  return src instanceof PadSource && src.pad ? glyph(src.pad.profile.kind, Btn.Start) : 'Enter';
}

function leaveGlyph(src: Slot['source']): string {
  return src instanceof PadSource && src.pad ? glyph(src.pad.profile.kind, Btn.Back) : 'Backspace';
}
