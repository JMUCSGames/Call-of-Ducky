import { BUTTON_COUNT } from './buttons';

export type ProfileKind = 'xbox' | 'logitech' | 'nintendo' | 'generic';

/** How to read a controller the browser does NOT report with the standard mapping. */
export interface RawMap {
  /** buttons[canonical] = raw button index (or -1 if absent). */
  buttons: readonly number[];
  /** axes[canonical LX, LY, RX, RY] = raw axis index. */
  axes: readonly [number, number, number, number];
  /**
   * D-pad reported as a single "hat" axis: an axis index, or 'auto' to use the
   * first axis past the sticks that looks like a hat (see decodeHat).
   */
  hatAxis?: number | 'auto';
}

/**
 * Browsers expose an 8-way hat switch as one axis: -1 = up, then +2/7 per
 * 45° step clockwise (up, up-right, right, …, up-left), and a value outside
 * [-1, 1] (often 3.28) when centered. Returns [up, down, left, right].
 */
export function decodeHat(v: number): [boolean, boolean, boolean, boolean] {
  if (!Number.isFinite(v) || v < -1.05 || v > 1.05) return [false, false, false, false];
  const dir = Math.round(((v + 1) * 7) / 2); // 0..7
  return [dir === 7 || dir <= 1, dir >= 3 && dir <= 5, dir >= 5 && dir <= 7, dir >= 1 && dir <= 3];
}

/** Does this resting axis value look like a centered hat? */
export function looksLikeHat(v: number): boolean {
  return Math.abs(v) > 1.05;
}

export interface ControllerProfile {
  kind: ProfileKind;
  name: string;
  /** Inner radial dead zone for sticks (0–1). Worn/cheaper sticks need more. */
  deadzone: number;
  analogTriggers: boolean;
  /** Whether we expect `vibrationActuator` to work. Still checked at runtime. */
  rumble: boolean;
  /** Used only when gamepad.mapping !== 'standard'. */
  rawMap?: RawMap;
  /** Shown on the join screen / pad debug page. */
  hint?: string;
}

export interface DeviceIds {
  vendor: string | null; // 4-digit lowercase hex
  product: string | null;
}

/**
 * Parse vendor/product from Gamepad.id. Formats seen:
 *  Chromium: "Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b13)"
 *  Firefox:  "45e-b13-Xbox Wireless Controller"
 *  Safari:   "Xbox Wireless Controller" (no ids)
 */
export function parseDeviceIds(id: string): DeviceIds {
  const chromium = /Vendor:\s*([0-9a-f]{1,4})\s+Product:\s*([0-9a-f]{1,4})/i.exec(id);
  if (chromium) return { vendor: pad4(chromium[1]!), product: pad4(chromium[2]!) };
  const firefox = /^([0-9a-f]{1,4})-([0-9a-f]{1,4})-/i.exec(id);
  if (firefox) return { vendor: pad4(firefox[1]!), product: pad4(firefox[2]!) };
  return { vendor: null, product: null };
}

function pad4(hex: string): string {
  return hex.toLowerCase().padStart(4, '0');
}

/**
 * Logitech "Dual Action" layout, used by the F310 in DirectInput (D) mode when the
 * browser doesn't map it to standard. Indices from SDL's controller database.
 * D-pad arrives as a hat axis in that mode and is not mapped yet:
 * VERIFY ON DEVICE with /?debug=pads.
 */
const DUAL_ACTION: RawMap = {
  buttons: rawButtons({ South: 1, East: 2, West: 0, North: 3, LB: 4, RB: 5, LT: 6, RT: 7, Back: 8, Start: 9, L3: 10, R3: 11 }),
  axes: [0, 1, 2, 3],
  hatAxis: 'auto',
};

const MODE_HINT = 'If the left stick acts as the D-pad, the MODE light is on: press MODE to turn it off.';

function rawButtons(map: Partial<Record<string, number>>): number[] {
  const order = ['South', 'East', 'West', 'North', 'LB', 'RB', 'LT', 'RT', 'Back', 'Start', 'L3', 'R3', 'Up', 'Down', 'Left', 'Right', 'Home'];
  const out = new Array<number>(BUTTON_COUNT).fill(-1);
  order.forEach((name, i) => (out[i] = map[name] ?? -1));
  return out;
}

function isMac(): boolean {
  return typeof navigator !== 'undefined' && /Mac/.test(navigator.platform ?? '');
}

const XBOX: ControllerProfile = { kind: 'xbox', name: 'Xbox Controller', deadzone: 0.12, analogTriggers: true, rumble: true };

const F310_X: ControllerProfile = {
  kind: 'logitech',
  name: 'Logitech F310 (X mode)',
  deadzone: 0.15,
  analogTriggers: true,
  rumble: false,
  hint: MODE_HINT,
};

const F310_D: ControllerProfile = {
  kind: 'logitech',
  name: 'Logitech F310 (D mode)',
  deadzone: 0.15,
  analogTriggers: false,
  rumble: false,
  rawMap: DUAL_ACTION,
  hint: `${isMac() ? 'D mode is expected on macOS.' : 'Tip: flip the switch on the back to X for the best experience.'} ${MODE_HINT}`,
};

const SWITCH_PRO: ControllerProfile = {
  kind: 'nintendo',
  name: 'Switch Pro Controller',
  deadzone: 0.18,
  analogTriggers: false,
  rumble: false, // Not exposed by browsers today; runtime check may still find it.
};

const GENERIC: ControllerProfile = { kind: 'generic', name: 'Controller', deadzone: 0.15, analogTriggers: true, rumble: false };

export function detectProfile(id: string): ControllerProfile {
  const { vendor, product } = parseDeviceIds(id);
  const name = id.toLowerCase();

  if (vendor === '045e' || /xbox|xinput/.test(name)) return XBOX;
  if (vendor === '046d' || /logitech|dual action|f310/.test(name)) {
    // c216 = Dual Action (D mode); c21d/c21e/c21f = F310/F510/F710 in X mode.
    if (product === 'c216' || /dual action/.test(name)) return F310_D;
    return F310_X;
  }
  if ((vendor === '057e' && product === '2009') || /pro controller/.test(name)) return SWITCH_PRO;
  return GENERIC;
}
