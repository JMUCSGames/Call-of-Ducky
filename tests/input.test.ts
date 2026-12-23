import { describe, expect, it } from 'vitest';
import { Btn } from '../src/input/buttons';
import { Act } from '../src/input/command';
import { applyRadialDeadzone } from '../src/input/deadzone';
import { GamepadManager, type GamepadLike } from '../src/input/gamepadManager';
import { glyph } from '../src/input/glyphs';
import { detectProfile, parseDeviceIds } from '../src/input/profiles';
import { defaultInputSettings } from '../src/input/settings';
import { PlayerSlots } from '../src/input/slots';
import { PadSource } from '../src/input/sources';

function fakePad(over: Partial<GamepadLike> & { pressed?: number[] } = {}): GamepadLike {
  const buttons = Array.from({ length: 17 }, (_, i) => ({
    pressed: over.pressed?.includes(i) ?? false,
    value: over.pressed?.includes(i) ? 1 : 0,
  }));
  return {
    id: 'Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b13)',
    index: 0,
    connected: true,
    mapping: 'standard',
    axes: [0, 0, 0, 0],
    buttons,
    ...over,
  };
}

describe('parseDeviceIds', () => {
  it('reads Chromium ids', () => {
    expect(parseDeviceIds('Pro Controller (STANDARD GAMEPAD Vendor: 057e Product: 2009)')).toEqual({ vendor: '057e', product: '2009' });
  });
  it('reads Firefox ids and pads them', () => {
    expect(parseDeviceIds('45e-b13-Xbox Wireless Controller')).toEqual({ vendor: '045e', product: '0b13' });
  });
  it('returns nulls for Safari-style names', () => {
    expect(parseDeviceIds('Xbox Wireless Controller')).toEqual({ vendor: null, product: null });
  });
});

describe('detectProfile', () => {
  it.each([
    ['Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b13)', 'xbox', false],
    ['Logitech Gamepad F310 (STANDARD GAMEPAD Vendor: 046d Product: c21d)', 'logitech', false],
    ['Logitech Dual Action (Vendor: 046d Product: c216)', 'logitech', true],
    ['Pro Controller (STANDARD GAMEPAD Vendor: 057e Product: 2009)', 'nintendo', false],
    ['Pro Controller', 'nintendo', false],
    ['Some Arcade Stick (Vendor: 1234 Product: 5678)', 'generic', false],
  ])('%s → %s', (id, kind, hasRemap) => {
    const p = detectProfile(id);
    expect(p.kind).toBe(kind);
    expect(!!p.rawMap).toBe(hasRemap);
  });
});

describe('applyRadialDeadzone', () => {
  it('zeros input inside the dead zone', () => {
    expect(applyRadialDeadzone(0.1, 0.05, 0.15)).toEqual({ x: 0, y: 0 });
  });
  it('rescales so output starts near 0 just past the edge', () => {
    const out = applyRadialDeadzone(0.16, 0, 0.15);
    expect(out.x).toBeGreaterThan(0);
    expect(out.x).toBeLessThan(0.02);
  });
  it('saturates at the outer edge and keeps direction', () => {
    const out = applyRadialDeadzone(0.7, 0.7, 0.15);
    expect(Math.hypot(out.x, out.y)).toBeCloseTo(1);
    expect(out.x).toBeCloseTo(out.y);
  });
  it('exponent makes small deflections finer', () => {
    const lin = applyRadialDeadzone(0.5, 0, 0.1, 0.95, 1).x;
    const curved = applyRadialDeadzone(0.5, 0, 0.1, 0.95, 2).x;
    expect(curved).toBeLessThan(lin);
  });
});

describe('GamepadManager', () => {
  it('detects connect, edges and disconnect', () => {
    let list: (GamepadLike | null)[] = [fakePad()];
    const m = new GamepadManager(() => list);
    const events: string[] = [];
    m.onChange((e) => events.push(e.type));
    m.poll();
    const pad = m.pads.get(0)!;
    expect(pad.justPressed(Btn.South)).toBe(false);

    list = [fakePad({ pressed: [Btn.South] })];
    m.poll();
    expect(pad.justPressed(Btn.South)).toBe(true);
    m.poll();
    expect(pad.justPressed(Btn.South)).toBe(false);
    expect(pad.held(Btn.South)).toBe(true);

    list = [];
    m.poll();
    expect(events).toEqual(['connected', 'disconnected']);
    expect(pad.connected).toBe(false);
  });

  it('remaps a non-standard F310 in D mode', () => {
    // Dual Action: raw button 1 is the bottom face button (South).
    const buttons = Array.from({ length: 12 }, (_, i) => ({ pressed: i === 1, value: i === 1 ? 1 : 0 }));
    const gp = fakePad({ id: 'Logitech Dual Action (Vendor: 046d Product: c216)', mapping: '', buttons });
    const m = new GamepadManager(() => [gp]);
    m.poll();
    expect(m.pads.get(0)!.held(Btn.South)).toBe(true);
    expect(m.pads.get(0)!.held(Btn.East)).toBe(false);
  });
});

describe('PadSource commands', () => {
  it('maps sticks and buttons into a command', () => {
    const gp = fakePad({ axes: [0, -1, 1, 0], pressed: [Btn.South, Btn.RT] });
    const m = new GamepadManager(() => [gp]);
    m.poll();
    const cmd = new PadSource(m.pads.get(0)!).command(1 / 60, defaultInputSettings());
    expect(cmd.moveY).toBeCloseTo(1); // stick up = forward
    expect(cmd.yawDelta).toBeLessThan(0); // stick right = turn right
    expect(cmd.actions & Act.Jump).toBeTruthy();
    expect(cmd.actions & Act.Fire).toBeTruthy();
  });
});

describe('Logitech MODE detection', () => {
  const F310 = 'Logitech Gamepad F310 (STANDARD GAMEPAD Vendor: 046d Product: c21d)';
  const DT = 1 / 60;
  /** Feed `n` frames of one pad state through the manager and the source's MODE watch. */
  function setup(id = F310) {
    let gp = fakePad({ id });
    const m = new GamepadManager(() => [gp]);
    m.poll();
    const src = new PadSource(m.pads.get(0)!);
    const feed = (state: Partial<GamepadLike> & { pressed?: number[] }, n: number) => {
      for (let i = 0; i < n; i++) {
        gp = fakePad({ id, ...state });
        m.poll();
        src.watchMode(DT);
      }
    };
    return { src, feed };
  }

  it('ignores D-pad taps and the real stick', () => {
    const { src, feed } = setup();
    for (let i = 0; i < 20; i++) {
      feed({ pressed: [Btn.Up] }, 6); // a ping
      feed({}, 20);
    }
    feed({ axes: [0.3, -0.6, 0, 0] }, 30);
    feed({ axes: [0, -1, 0, 0] }, 60); // pushed all the way
    expect(src.warning).toBeNull();
    expect(src.alert).toBeNull();
  });

  it('flashes as soon as they try to walk with MODE on, and keeps a banner until it is off', () => {
    const { src, feed } = setup();
    feed({ axes: [0.4, -0.5, 0, 0] }, 10); // walking normally
    feed({}, 30);
    // MODE pressed (not reported); they push the stick: it arrives as the D-pad.
    feed({ pressed: [Btn.Up] }, 15);
    expect(src.alert).toBeNull(); // not yet: could be a long ping
    feed({ pressed: [Btn.Up] }, 10);
    expect(src.alert).toContain('MODE');
    expect(src.warning).toContain('MODE');
    // Let go: the flash fades, the banner stays.
    feed({}, 60 * 3);
    expect(src.alert).toBeNull();
    expect(src.warning).toContain('MODE');
    // The physical D-pad now drives the stick axes: full or nothing, which doesn't clear it.
    feed({ axes: [0, -1, 0, 0] }, 20);
    expect(src.warning).toContain('MODE');
    // Try to walk again: flashes again.
    feed({ pressed: [Btn.Left] }, 25);
    expect(src.alert).toContain('MODE');
    // MODE off: the real stick moves through in-between positions. All clear.
    feed({ axes: [0, -0.5, 0, 0] }, 1);
    expect(src.alert).toBeNull();
    expect(src.warning).toBeNull();
  });

  it('never fires for other controllers', () => {
    const { src, feed } = setup('Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b13)');
    feed({ pressed: [Btn.Up] }, 200);
    expect(src.alert).toBeNull();
    expect(src.warning).toBeNull();
  });
});

describe('PlayerSlots', () => {
  it('hands a lost slot to the next pad that presses a button, preferring the same model', () => {
    let list: (GamepadLike | null)[] = [fakePad({ index: 0 })];
    const m = new GamepadManager(() => list);
    m.poll();
    const slots = new PlayerSlots();
    const slot = slots.join(new PadSource(m.pads.get(0)!))!;

    list = [];
    m.poll();
    expect(slots.disconnected).toEqual([slot]);

    // A pad that doesn't press anything doesn't claim it.
    list = [fakePad({ index: 1 })];
    m.poll();
    expect(slots.reclaim(m)).toEqual([]);

    list = [fakePad({ index: 1, pressed: [Btn.East] })];
    m.poll();
    expect(slots.reclaim(m)).toEqual([slot]);
    expect(slots.disconnected).toEqual([]);
  });

  it('caps at four players', () => {
    const slots = new PlayerSlots();
    for (let i = 0; i < 4; i++) expect(slots.join(new PadSource(null))).not.toBeNull();
    expect(slots.join(new PadSource(null))).toBeNull();
  });
});

describe('glyph', () => {
  it('uses Nintendo labels positionally', () => {
    expect(glyph('nintendo', Btn.South)).toBe('B');
    expect(glyph('xbox', Btn.South)).toBe('A');
    expect(glyph('nintendo', Btn.Start)).toBe('+');
  });
});

describe('D-pad hat axis (non-standard pads)', () => {
  it('decodes the 8 hat directions and centered', async () => {
    const { decodeHat } = await import('../src/input/profiles');
    const step = 2 / 7;
    expect(decodeHat(-1)).toEqual([true, false, false, false]); // up
    expect(decodeHat(-1 + 2 * step)).toEqual([false, false, false, true]); // right
    expect(decodeHat(-1 + 4 * step)).toEqual([false, true, false, false]); // down
    expect(decodeHat(-1 + 6 * step)).toEqual([false, false, true, false]); // left
    expect(decodeHat(-1 + step)).toEqual([true, false, false, true]); // up-right
    expect(decodeHat(3.2857)).toEqual([false, false, false, false]); // centered
  });

  it('auto-finds the hat on an F310 in D mode and maps it to the D-pad', () => {
    const buttons = Array.from({ length: 12 }, () => ({ pressed: false, value: 0 }));
    const axes = [0, 0, 0, 0, 0, 0, 0, 0, 0, 3.2857];
    const gp = fakePad({ id: 'Logitech Dual Action (Vendor: 046d Product: c216)', mapping: '', buttons, axes });
    const m = new GamepadManager(() => [gp]);
    m.poll();
    const pad = m.pads.get(0)!;
    expect(pad.hatAxisIndex).toBe(9);
    expect(pad.held(Btn.Up)).toBe(false);
    axes[9] = -1;
    m.poll();
    expect(pad.justPressed(Btn.Up)).toBe(true);
    // Left stick stays on axes 0/1, untouched by the hat.
    expect(pad.stick('left')).toEqual({ x: 0, y: 0 });
  });
});
