import { ASSIST_LEVELS } from '../game/aimAssist';
import { defaultInputSettings, type InputSettings } from '../input/settings';
import { GAME_SETTING_LIMITS, QUALITY_NAMES, defaultGameSettings, nextQuality, type GameSettings } from './gameSettings';
import { Menu, stepValue, type MenuItem } from './menu';

const pct = (v: number) => `${Math.round(v * 100)}%`;
const onOff = (v: boolean) => (v ? 'On' : 'Off');
const DEADZONES: (number | null)[] = [null, 0.04, 0.06, 0.08, 0.1, 0.12, 0.15, 0.18, 0.22, 0.26, 0.3];

export interface SettingsMenuHooks {
  /** This player's settings changed (save them). */
  player(): void;
  /** A shared setting changed (save and apply). */
  game(): void;
  fullscreen: { get(): boolean; toggle(): void };
  /** Open this player's Character menu (lobby only: absent in game). */
  character?: () => void;
  done(): void;
}

/**
 * Settings (PLAN.md §9): the player who opened it edits their own controls;
 * the "Game" part is shared by everyone on this machine.
 */
export function settingsMenu(o: {
  playerName: string;
  device: 'pad' | 'kbm';
  player: InputSettings;
  game: GameSettings;
  hooks: SettingsMenuHooks;
}): Menu {
  const p = o.player;
  const g = o.game;
  const h = o.hooks;
  const def = defaultInputSettings();
  const pad = o.device === 'pad';
  const P = (item: MenuItem): MenuItem => ({
    ...item,
    change: item.change
      ? (d) => {
          item.change!(d);
          h.player();
        }
      : undefined,
    activate: item.activate
      ? () => {
          item.activate!();
          h.player();
        }
      : undefined,
  });
  const G = (item: MenuItem): MenuItem => ({
    ...item,
    change: item.change
      ? (d) => {
          item.change!(d);
          h.game();
        }
      : undefined,
    activate: item.activate
      ? () => {
          item.activate!();
          h.game();
        }
      : undefined,
  });

  const mine: MenuItem[] = pad
    ? [
        P({
          section: `${o.playerName} · your controls`,
          label: 'Look sensitivity',
          value: () => `${(p.lookSpeedX / def.lookSpeedX).toFixed(1)}×`,
          change: (d) => {
            const m = stepValue(p.lookSpeedX / def.lookSpeedX, d, 0.1, 0.3, 2.5);
            p.lookSpeedX = def.lookSpeedX * m;
            p.lookSpeedY = def.lookSpeedY * m;
          },
          hint: 'How fast the right stick turns.',
        }),
        P({ label: 'Aiming sensitivity', value: () => pct(p.adsLook), change: (d) => (p.adsLook = stepValue(p.adsLook, d, 0.05, 0.3, 1.5)), hint: 'Look speed while aiming down sights, relative to normal.' }),
        P({ label: 'Invert look', value: () => onOff(p.invertY), change: () => (p.invertY = !p.invertY), hint: 'Push the stick up to look down.' }),
        P({
          label: 'Stick response',
          value: () => (p.lookExponent <= 1.05 ? 'Linear' : p.lookExponent.toFixed(1)),
          change: (d) => (p.lookExponent = stepValue(p.lookExponent, d, 0.2, 1, 3)),
          hint: 'Higher = finer control near the center of the stick.',
        }),
        P({
          label: 'Stick dead zone',
          value: () => (p.deadzone === null ? 'Auto' : pct(p.deadzone)),
          change: (d) => {
            const i = DEADZONES.indexOf(p.deadzone);
            p.deadzone = DEADZONES[Math.max(0, Math.min(DEADZONES.length - 1, (i < 0 ? 0 : i) + d))]!;
          },
          hint: 'Raise it if your view drifts with the stick untouched. Auto uses the controller’s profile.',
        }),
        P({
          label: 'Aim assist',
          value: () => ASSIST_LEVELS[p.aimAssistLevel]?.name ?? '?',
          change: (d) => (p.aimAssistLevel = Math.max(0, Math.min(ASSIST_LEVELS.length - 1, p.aimAssistLevel + d))),
        }),
        P({ label: 'Vibration', value: () => onOff(p.rumble), change: () => (p.rumble = !p.rumble) }),
      ]
    : [
        P({
          section: `${o.playerName} · your controls`,
          label: 'Mouse sensitivity',
          value: () => `${(p.mouseSensitivity / def.mouseSensitivity).toFixed(1)}×`,
          change: (d) => (p.mouseSensitivity = def.mouseSensitivity * stepValue(p.mouseSensitivity / def.mouseSensitivity, d, 0.1, 0.2, 4)),
        }),
        P({ label: 'Aiming sensitivity', value: () => pct(p.adsLook), change: (d) => (p.adsLook = stepValue(p.adsLook, d, 0.05, 0.3, 1.5)) }),
        P({ label: 'Invert look', value: () => onOff(p.invertY), change: () => (p.invertY = !p.invertY) }),
      ];
  mine.push(P({ label: 'Reset my controls', activate: () => Object.assign(p, defaultInputSettings()), hint: 'Back to the defaults for this controller.' }));

  const [vLo, vHi] = GAME_SETTING_LIMITS.volume;
  const [fLo, fHi] = GAME_SETTING_LIMITS.fov;
  const [hLo, hHi] = GAME_SETTING_LIMITS.hudScale;
  const [sLo, sHi] = GAME_SETTING_LIMITS.safeArea;
  const shared: MenuItem[] = [
    G({ section: 'Game · everyone', label: 'Volume', value: () => pct(g.volume), change: (d) => (g.volume = stepValue(g.volume, d, 0.05, vLo, vHi)) }),
    G({ label: 'Radio & menu sounds', value: () => pct(g.uiVolume), change: (d) => (g.uiVolume = stepValue(g.uiVolume, d, 0.1, vLo, vHi)) }),
    G({ label: 'AI allies', value: () => onOff(g.allies), change: () => (g.allies = !g.allies), hint: 'Computer teammates fill empty player slots in missions and the arena. They fight, follow and revive, but never take a role.' }),
    G({
      label: 'Two-player split',
      value: () => (g.split === 'horizontal' ? 'Top / bottom' : 'Side by side'),
      change: () => (g.split = g.split === 'horizontal' ? 'vertical' : 'horizontal'),
      hint: 'Top / bottom keeps the full width; side by side keeps the full height.',
    }),
    G({ label: 'Field of view', value: () => `${g.fov}°`, change: (d) => (g.fov = stepValue(g.fov, d, 5, fLo, fHi)), hint: 'Horizontal, for a 16:9 view.' }),
    G({
      label: 'Quality',
      value: () => QUALITY_NAMES[g.quality],
      change: (d) => (g.quality = nextQuality(g.quality, d)),
      hint: 'Auto: High at 1–2 players, Balanced at 3–4. Performance turns shadows off.',
    }),
    G({
      label: 'Dynamic resolution',
      value: () => onOff(g.dynamicResolution),
      change: () => (g.dynamicResolution = !g.dynamicResolution),
      hint: 'Lowers the render resolution a little when the frame rate drops, and raises it again when it can.',
    }),
    G({ label: 'HUD & menu size', value: () => pct(g.hudScale), change: (d) => (g.hudScale = stepValue(g.hudScale, d, 0.1, hLo, hHi)) }),
    G({
      label: 'TV safe area',
      value: () => pct(g.safeArea),
      change: (d) => (g.safeArea = stepValue(g.safeArea, d, 0.01, sLo, sHi)),
      hint: 'Move the dashed frame in until all of it is visible on your TV.',
    }),
    G({ label: 'Fullscreen', value: () => onOff(h.fullscreen.get()), activate: () => h.fullscreen.toggle(), change: () => h.fullscreen.toggle() }),
    G({ label: 'FPS counter', value: () => onOff(g.showFps), change: () => (g.showFps = !g.showFps) }),
    G({ label: 'Reset game settings', activate: () => Object.assign(g, defaultGameSettings()) }),
    { label: 'Done', activate: () => h.done() },
  ];
  const top: MenuItem[] = h.character ? [{ section: `${o.playerName} · you`, label: 'Character…', activate: h.character, hint: 'Your color, face, hair and service animal.' }] : [];
  return new Menu('SETTINGS', [...top, ...mine, ...shared]);
}
