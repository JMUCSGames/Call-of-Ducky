import { Rng } from '../core/rng';
import { Btn } from './buttons';
import { Act, EMPTY_COMMAND, type PlayerCommand } from './command';
import { applyRadialDeadzone } from './deadzone';
import type { PadState } from './gamepadManager';
import { aimAssistStrength, type InputSettings } from './settings';
import { NO_NAV, NavRepeat, type MenuNav } from '../ui/menu';

const now = () => performance.now() / 1000;

const DEG = Math.PI / 180;

/** Where a player's commands come from. Online play (M7) adds a remote source. */
/** D-pad held this long with an idle left stick = MODE is on and they're trying to walk. */
const MODE_HOLD = 0.35;
/** How long the MODE alert flashes after they stop trying. */
const MODE_FLASH = 2.5;

export interface InputSource {
  readonly kind: 'pad' | 'kbm' | 'bot';
  readonly label: string;
  readonly connected: boolean;
  /** A problem with the device the player should fix (shown in the lobby and on their screen). */
  readonly warning?: string | null;
  /** Flash that player's screen with this right now (a problem they just ran into). */
  readonly alert?: string | null;
  /** Build this tick's command. Called once per sim tick. */
  command(dt: number, settings: InputSettings): PlayerCommand;
  /** Pause / menu button pressed this frame. */
  pausePressed(): boolean;
  /** Confirm (A or Start / Enter) pressed this frame. */
  confirmPressed(): boolean;
  /** Leave / back to lobby (View, Back or − / Backspace) pressed this frame. */
  backPressed(): boolean;
  /** Menu left/right this frame (LB/RB, or Q/E): -1, 0 or 1. */
  cyclePressed(): number;
  /** Lobby difficulty (LT/RT, or Z/X): -1, 0 or 1. */
  difficultyPressed(): number;
  /** Lobby role (D-pad up/down, or arrow keys): -1, 0 or 1. */
  rolePressed(): number;
  /** Secondary menu action (Y, or R): restart from the beginning on the results screen. */
  altPressed(): boolean;
  /** Open the settings menu from the lobby (X, or Tab). */
  settingsPressed(): boolean;
  /** Menu navigation this frame: D-pad or left stick, A, B (arrows/WASD, Enter/Space, Esc/Backspace). Call once per frame. */
  menuNav(): MenuNav;
}

/** Controller → command. The pad can be swapped on reconnect. */
export class PadSource implements InputSource {
  readonly kind = 'pad';

  private readonly navY = new NavRepeat();
  private readonly navX = new NavRepeat();

  constructor(public pad: PadState | null) {}

  /**
   * Logitech pads have a MODE button that swaps the left stick and the D-pad
   * (its light comes on). Browsers don't report the button, so we read it from
   * the sticks: with MODE on, pushing the real left stick arrives as a D-pad
   * held down while the left stick reads idle, which nobody does on purpose
   * in play. The real stick moving through in-between positions means MODE
   * is off again (a D-pad driving the stick only ever reads 0 or full).
   */
  private modeOn = false;
  /** Seconds the D-pad has been held with the left stick idle. */
  private dpadHeld = 0;
  /** Seconds left of the flashing alert. */
  private alertLeft = 0;

  /** Call every frame the player is in the lobby or playing (not in menus, where holding the D-pad scrolls). */
  watchMode(dt: number): void {
    const pad = this.pad;
    if (!pad?.connected || pad.profile.kind !== 'logitech') return;
    this.alertLeft = Math.max(0, this.alertLeft - dt);
    const l = pad.stick('left');
    const mag = Math.hypot(l.x, l.y);
    if (mag > 0.25 && mag < 0.9) {
      this.modeOn = false;
      this.dpadHeld = 0;
      this.alertLeft = 0;
      return;
    }
    const dpad = pad.held(Btn.Up) || pad.held(Btn.Down) || pad.held(Btn.Left) || pad.held(Btn.Right);
    this.dpadHeld = dpad && mag < 0.2 ? this.dpadHeld + dt : 0;
    if (this.dpadHeld >= MODE_HOLD) {
      // Just switched on, or still trying to walk with it on: flash.
      this.modeOn = true;
      this.alertLeft = MODE_FLASH;
    }
  }

  get warning(): string | null {
    return this.modeOn ? 'MODE light is on: the left stick is working as the D-pad. Press MODE to turn it off.' : null;
  }

  get alert(): string | null {
    return this.alertLeft > 0 ? 'Press MODE on your controller! Its light is on, so the left stick can’t move you.' : null;
  }

  settingsPressed(): boolean {
    return !!this.pad?.justPressed(Btn.West);
  }

  menuNav(): MenuNav {
    const pad = this.pad;
    if (!pad || !pad.connected) return NO_NAV;
    const st = pad.stick('left');
    const t = now();
    const y = pad.held(Btn.Up) || st.y < -0.6 ? -1 : pad.held(Btn.Down) || st.y > 0.6 ? 1 : 0;
    const x = pad.held(Btn.Left) || st.x < -0.6 ? -1 : pad.held(Btn.Right) || st.x > 0.6 ? 1 : 0;
    return { dy: this.navY.update(y, t), dx: this.navX.update(x, t), ok: pad.justPressed(Btn.South), back: pad.justPressed(Btn.East) };
  }

  get label(): string {
    return this.pad?.profile.name ?? 'Disconnected';
  }

  get connected(): boolean {
    return this.pad?.connected ?? false;
  }

  command(dt: number, s: InputSettings): PlayerCommand {
    const pad = this.pad;
    if (!pad || !pad.connected) return { ...EMPTY_COMMAND };
    const dz = s.deadzone ?? pad.profile.deadzone;

    const l = pad.stick('left');
    const move = applyRadialDeadzone(l.x, l.y, dz);
    const r = pad.stick('right');
    const look = applyRadialDeadzone(r.x, r.y, dz, 0.95, s.lookExponent);

    let actions = 0;
    const map: [Btn, number][] = [
      [Btn.South, Act.Jump],
      [Btn.East, Act.Crouch],
      [Btn.L3, Act.Sprint],
      [Btn.RT, Act.Fire],
      [Btn.LT, Act.Ads],
      [Btn.West, Act.Reload | Act.Interact],
      [Btn.North, Act.Swap],
      [Btn.R3, Act.Melee],
      [Btn.Up, Act.Ping],
      [Btn.Down, Act.Gadget],
      [Btn.LB, Act.Tactical],
      [Btn.RB, Act.Lethal],
    ];
    for (const [btn, act] of map) if (pad.held(btn)) actions |= act;

    return {
      moveX: move.x,
      moveY: -move.y, // stick up is negative
      yawDelta: -look.x * s.lookSpeedX * DEG * dt,
      pitchDelta: -look.y * s.lookSpeedY * DEG * dt * (s.invertY ? -1 : 1),
      actions,
      adsLook: s.adsLook,
      aimAssist: aimAssistStrength(s),
    };
  }

  pausePressed(): boolean {
    return !!this.pad?.justPressed(Btn.Start);
  }

  confirmPressed(): boolean {
    return !!this.pad && (this.pad.justPressed(Btn.South) || this.pad.justPressed(Btn.Start));
  }

  backPressed(): boolean {
    return !!this.pad?.justPressed(Btn.Back);
  }

  cyclePressed(): number {
    if (!this.pad) return 0;
    return this.pad.justPressed(Btn.RB) ? 1 : this.pad.justPressed(Btn.LB) ? -1 : 0;
  }

  difficultyPressed(): number {
    if (!this.pad) return 0;
    return this.pad.justPressed(Btn.RT) ? 1 : this.pad.justPressed(Btn.LT) ? -1 : 0;
  }

  rolePressed(): number {
    if (!this.pad) return 0;
    return this.pad.justPressed(Btn.Down) ? 1 : this.pad.justPressed(Btn.Up) ? -1 : 0;
  }

  altPressed(): boolean {
    return !!this.pad?.justPressed(Btn.North);
  }
}

/**
 * Keyboard + mouse, for development (PLAN.md §4.1). WASD, mouse look (click the
 * game to lock the pointer), Space jump, C crouch, Shift sprint, Enter confirm,
 * Escape/P pause.
 */
export class KeyboardMouseSource implements InputSource {
  readonly kind = 'kbm';
  readonly label = 'Keyboard + Mouse';
  readonly connected = true;
  private readonly down = new Set<string>();
  private readonly justDown = new Set<string>();
  /** Keys pressed since the last tick: a tap shorter than one tick still registers once. */
  private readonly tapped = new Set<string>();
  private mouseDX = 0;
  private mouseDY = 0;
  private mouseButtons = 0;
  /** Level creator: the mouse is a normal pointer (no pointer lock). */
  freeCursor = false;
  /** Pointer position over the canvas, 0..1 from the top left, or null when it's off the canvas. */
  pointer: { x: number; y: number } | null = null;
  /** Wheel steps since the editor last read them (positive = toward you). */
  wheel = 0;
  /** Mouse buttons pressed this frame (bit per button). */
  private clicked = 0;

  constructor(target: HTMLElement) {
    window.addEventListener('keydown', (e) => {
      // Tab opens settings; don't let it move the browser's focus.
      if (e.code === 'Tab') e.preventDefault();
      if (!e.repeat) {
        this.justDown.add(e.code);
        this.tapped.add(e.code);
      }
      this.down.add(e.code);
    });
    window.addEventListener('keyup', (e) => this.down.delete(e.code));
    window.addEventListener('blur', () => this.down.clear());
    target.addEventListener('mousedown', (e) => {
      this.mouseButtons |= 1 << e.button;
      this.clicked |= 1 << e.button;
      if (!this.freeCursor && document.pointerLockElement !== target) void target.requestPointerLock?.();
    });
    target.addEventListener('contextmenu', (e) => {
      if (this.freeCursor) e.preventDefault();
    });
    target.addEventListener('wheel', (e) => {
      if (!this.freeCursor) return;
      e.preventDefault();
      this.wheel += Math.sign(e.deltaY);
    }, { passive: false });
    target.addEventListener('pointermove', (e) => {
      const r = target.getBoundingClientRect();
      this.pointer = { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
    });
    target.addEventListener('pointerleave', () => (this.pointer = null));
    window.addEventListener('mouseup', (e) => (this.mouseButtons &= ~(1 << e.button)));
    window.addEventListener('mousemove', (e) => {
      if (document.pointerLockElement !== target) return;
      this.mouseDX += e.movementX;
      this.mouseDY += e.movementY;
    });
  }

  /** Call at the end of each rendered frame so "just pressed" lasts one frame. */
  endFrame(): void {
    this.justDown.clear();
    this.clicked = 0;
  }

  /** Key held (KeyboardEvent.code). */
  held(code: string): boolean {
    return this.down.has(code);
  }

  /** Key pressed this frame. */
  pressed(code: string): boolean {
    return this.justDown.has(code);
  }

  /** Mouse button held / pressed this frame (0 left, 1 middle, 2 right). */
  mouseHeld(button: number): boolean {
    return (this.mouseButtons & (1 << button)) !== 0;
  }

  mousePressed(button: number): boolean {
    return (this.clicked & (1 << button)) !== 0;
  }

  command(_dt: number, s: InputSettings): PlayerCommand {
    const k = (code: string) => this.down.has(code) || this.tapped.has(code);
    let moveX = (k('KeyD') ? 1 : 0) - (k('KeyA') ? 1 : 0);
    let moveY = (k('KeyW') ? 1 : 0) - (k('KeyS') ? 1 : 0);
    const len = Math.hypot(moveX, moveY);
    if (len > 1) {
      moveX /= len;
      moveY /= len;
    }

    let actions = 0;
    if (k('Space')) actions |= Act.Jump;
    if (k('KeyC') || k('ControlLeft')) actions |= Act.Crouch;
    if (k('ShiftLeft')) actions |= Act.SprintHold;
    if (this.mouseButtons & 1) actions |= Act.Fire;
    if (this.mouseButtons & 4) actions |= Act.Ads;
    if (k('KeyR')) actions |= Act.Reload | Act.Interact;
    if (k('KeyF')) actions |= Act.Interact;
    if (k('KeyQ')) actions |= Act.Ping;
    if (k('Digit1') || k('KeyE')) actions |= Act.Swap;
    if (k('KeyV')) actions |= Act.Melee;
    if (k('KeyG')) actions |= Act.Lethal;
    if (k('KeyH')) actions |= Act.Tactical;
    if (k('KeyB')) actions |= Act.Gadget;

    // Mouse movement is consumed by the first tick that reads it.
    const yawDelta = -this.mouseDX * s.mouseSensitivity;
    const pitchDelta = -this.mouseDY * s.mouseSensitivity * (s.invertY ? -1 : 1);
    this.mouseDX = this.mouseDY = 0;
    this.tapped.clear();

    return { moveX, moveY, yawDelta, pitchDelta, actions, adsLook: s.adsLook, aimAssist: 0 };
  }

  pausePressed(): boolean {
    return this.justDown.has('KeyP') || this.justDown.has('Escape');
  }

  confirmPressed(): boolean {
    return this.justDown.has('Enter') || this.justDown.has('NumpadEnter');
  }

  backPressed(): boolean {
    return this.justDown.has('Backspace');
  }

  cyclePressed(): number {
    return this.justDown.has('KeyE') ? 1 : this.justDown.has('KeyQ') ? -1 : 0;
  }

  difficultyPressed(): number {
    return this.justDown.has('KeyX') ? 1 : this.justDown.has('KeyZ') ? -1 : 0;
  }

  rolePressed(): number {
    return this.justDown.has('ArrowDown') ? 1 : this.justDown.has('ArrowUp') ? -1 : 0;
  }

  altPressed(): boolean {
    return this.justDown.has('KeyR');
  }

  settingsPressed(): boolean {
    return this.justDown.has('Tab');
  }

  private readonly navY = new NavRepeat();
  private readonly navX = new NavRepeat();

  menuNav(): MenuNav {
    const k = (c: string) => this.down.has(c);
    const t = now();
    const y = k('ArrowUp') || k('KeyW') ? -1 : k('ArrowDown') || k('KeyS') ? 1 : 0;
    const x = k('ArrowLeft') || k('KeyA') ? -1 : k('ArrowRight') || k('KeyD') ? 1 : 0;
    return {
      dy: this.navY.update(y, t),
      dx: this.navX.update(x, t),
      ok: this.justDown.has('Enter') || this.justDown.has('NumpadEnter') || this.justDown.has('Space'),
      back: this.justDown.has('Escape') || this.justDown.has('Backspace'),
    };
  }

  /** Lobby: Enter joins keyboard + mouse. */
  joinPressed(): boolean {
    return this.justDown.has('Enter') || this.justDown.has('NumpadEnter');
  }
}

/**
 * Placeholder player that wanders around. Fills empty slots so 3–4 player
 * split-screen can be performance-tested with fewer controllers (?bots=N).
 */
export class BotSource implements InputSource {
  readonly kind = 'bot';
  readonly connected = true;
  private readonly rng: Rng;
  private turn = 0;
  private ticksLeft = 0;

  constructor(readonly label: string, seed: number) {
    this.rng = new Rng(seed);
  }

  command(dt: number): PlayerCommand {
    if (this.ticksLeft-- <= 0) {
      this.turn = this.rng.range(-1, 1);
      this.ticksLeft = this.rng.int(60, 180);
    }
    const actions = this.rng.next() < 0.005 ? Act.Jump : 0;
    return { moveX: 0, moveY: 0.6, yawDelta: this.turn * 60 * DEG * dt, pitchDelta: 0, actions, adsLook: 1, aimAssist: 0 };
  }

  pausePressed(): boolean {
    return false;
  }

  confirmPressed(): boolean {
    return false;
  }

  backPressed(): boolean {
    return false;
  }

  cyclePressed(): number {
    return 0;
  }

  difficultyPressed(): number {
    return 0;
  }

  rolePressed(): number {
    return 0;
  }

  altPressed(): boolean {
    return false;
  }

  settingsPressed(): boolean {
    return false;
  }

  menuNav(): MenuNav {
    return NO_NAV;
  }
}
