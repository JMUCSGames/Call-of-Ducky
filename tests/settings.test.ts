import { describe, expect, it } from 'vitest';
import { defaultInputSettings, loadInputSettings, saveInputSettings } from '../src/input/settings';
import { qualityFor } from '../src/render/quality';
import { defaultGameSettings, loadGameSettings, nextQuality, saveGameSettings } from '../src/ui/gameSettings';
import { Menu, NavRepeat, stepValue } from '../src/ui/menu';
import { settingsMenu } from '../src/ui/settingsMenu';

/** In-memory stand-in for localStorage. */
function memoryStore(): Storage {
  const m = new Map<string, string>();
  return {
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => void m.set(k, v),
    removeItem: (k) => void m.delete(k),
    clear: () => m.clear(),
    key: (i) => [...m.keys()][i] ?? null,
    get length() {
      return m.size;
    },
  };
}

const nav = (o: Partial<{ dy: number; dx: number; ok: boolean; back: boolean }>) => ({ dy: 0, dx: 0, ok: false, back: false, ...o });

describe('game settings storage', () => {
  it('round-trips and falls back to defaults', () => {
    const store = memoryStore();
    expect(loadGameSettings(store)).toEqual(defaultGameSettings());
    const s = { ...defaultGameSettings(), volume: 0.2, split: 'vertical' as const, quality: 'performance' as const, showFps: true };
    saveGameSettings(s, store);
    expect(loadGameSettings(store)).toEqual(s);
  });

  it('ignores junk and clamps out-of-range values', () => {
    const store = memoryStore();
    store.setItem('cod.settings', JSON.stringify({ volume: 7, fov: 'wide', quality: 'ultra', safeArea: -1, split: 'diagonal' }));
    const s = loadGameSettings(store);
    expect(s.volume).toBe(1);
    expect(s.fov).toBe(90);
    expect(s.quality).toBe('auto');
    expect(s.safeArea).toBe(0);
    expect(s.split).toBe('horizontal');
    store.setItem('cod.settings', '{not json');
    expect(loadGameSettings(store)).toEqual(defaultGameSettings());
  });
});

describe('per-controller settings storage', () => {
  it('remembers each device separately', () => {
    const store = memoryStore();
    const a = { ...defaultInputSettings(), invertY: true, deadzone: 0.12, rumble: false };
    saveInputSettings('pad:Xbox', a, store);
    expect(loadInputSettings('pad:Xbox', store)).toEqual(a);
    expect(loadInputSettings('kbm', store)).toEqual(defaultInputSettings());
  });

  it('keeps defaults for fields missing from older saves', () => {
    const store = memoryStore();
    store.setItem('cod.players', JSON.stringify({ kbm: { invertY: true, rumble: 'yes' } }));
    const s = loadInputSettings('kbm', store);
    expect(s.invertY).toBe(true);
    expect(s.rumble).toBe(true);
    expect(s.lookSpeedX).toBe(defaultInputSettings().lookSpeedX);
  });
});

describe('menu', () => {
  it('moves, wraps, changes values and activates', () => {
    let v = 0;
    let hit = 0;
    const m = new Menu('T', [
      { label: 'a', value: () => String(v), change: (d) => (v += d) },
      { label: 'b', activate: () => hit++ },
    ]);
    expect(m.nav(nav({ dx: 1 }))).toBe('changed');
    expect(v).toBe(1);
    expect(m.nav(nav({ dy: -1 }))).toBe('moved');
    expect(m.cursor).toBe(1);
    expect(m.nav(nav({ ok: true }))).toBe('activated');
    expect(hit).toBe(1);
    expect(m.nav(nav({ dx: 1 }))).toBeNull();
    expect(m.nav(nav({ back: true }))).toBe('back');
  });

  it('steps values cleanly and repeats held directions', () => {
    expect(stepValue(0.2, 1, 0.1, 0, 1)).toBe(0.3);
    expect(stepValue(0.95, 1, 0.1, 0, 1)).toBe(1);
    const r = new NavRepeat(0.4, 0.1);
    expect(r.update(1, 0)).toBe(1);
    expect(r.update(1, 0.2)).toBe(0);
    expect(r.update(1, 0.45)).toBe(1);
    expect(r.update(1, 0.5)).toBe(0);
    expect(r.update(1, 0.56)).toBe(1);
    expect(r.update(0, 0.6)).toBe(0);
    expect(r.update(-1, 0.7)).toBe(-1);
  });
});

describe('settings menu', () => {
  function build(device: 'pad' | 'kbm') {
    const player = defaultInputSettings();
    const game = defaultGameSettings();
    const calls = { player: 0, game: 0, done: 0 };
    const menu = settingsMenu({
      playerName: 'P1',
      device,
      player,
      game,
      hooks: { player: () => calls.player++, game: () => calls.game++, fullscreen: { get: () => false, toggle: () => {} }, done: () => calls.done++ },
    });
    const go = (label: string) => {
      menu.cursor = menu.items.findIndex((i) => i.label === label);
      expect(menu.cursor).toBeGreaterThanOrEqual(0);
    };
    return { player, game, calls, menu, go };
  }

  it('edits the owner’s controls and saves them', () => {
    const { player, calls, menu, go } = build('pad');
    go('Look sensitivity');
    menu.nav(nav({ dx: 1 }));
    expect(player.lookSpeedX).toBeCloseTo(defaultInputSettings().lookSpeedX * 1.1);
    expect(player.lookSpeedY).toBeCloseTo(defaultInputSettings().lookSpeedY * 1.1);
    go('Stick dead zone');
    menu.nav(nav({ dx: 1 }));
    expect(player.deadzone).toBe(0.04);
    menu.nav(nav({ dx: -1 }));
    expect(player.deadzone).toBeNull();
    go('Vibration');
    menu.nav(nav({ ok: true }));
    expect(player.rumble).toBe(false);
    go('Reset my controls');
    menu.nav(nav({ ok: true }));
    expect(player).toEqual(defaultInputSettings());
    expect(calls.player).toBe(5);
    expect(calls.game).toBe(0);
  });

  it('edits shared settings and closes with Done', () => {
    const { game, calls, menu, go } = build('kbm');
    expect(menu.items.some((i) => i.label === 'Stick dead zone')).toBe(false);
    go('Quality');
    menu.nav(nav({ dx: 1 }));
    expect(game.quality).toBe('high');
    go('TV safe area');
    menu.nav(nav({ dx: 1 }));
    expect(game.safeArea).toBe(0.06);
    go('Two-player split');
    menu.nav(nav({ ok: true }));
    expect(game.split).toBe('vertical');
    expect(calls.game).toBe(3);
    go('Done');
    menu.nav(nav({ ok: true }));
    expect(calls.done).toBe(1);
  });
});

describe('quality levels', () => {
  it('auto follows player count; fixed levels ignore it', () => {
    expect(qualityFor(2, 'auto')).toEqual(qualityFor(2, 'high'));
    expect(qualityFor(4, 'auto')).toEqual(qualityFor(4, 'balanced'));
    expect(qualityFor(1, 'performance').shadows).toBe(false);
    expect(nextQuality('performance', 1)).toBe('performance');
    expect(nextQuality('auto', -1)).toBe('auto');
  });
});
