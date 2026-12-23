/**
 * Weapon tuning (PLAN.md §5). Pure data: the sim reads these, the view builds
 * viewmodels from `model`. Angles in degrees, times in seconds, distances in meters.
 */
export type FireMode = 'auto' | 'semi' | 'pump' | 'bolt' | 'tool';

export interface WeaponDef {
  id: string;
  name: string;
  fireMode: FireMode;
  /** Rounds per minute (for pump/bolt: includes the cycle). */
  rpm: number;
  magSize: number;
  /** Spare ammo at spawn. */
  reserve: number;
  damage: number;
  headMultiplier: number;
  /** Projectiles per shot (shotgun pellets). */
  pellets: number;
  /** Full damage up to here... */
  falloffStart: number;
  /** ...dropping linearly to minDamage here. */
  falloffEnd: number;
  minDamage: number;
  /** Max hitscan range. */
  range: number;
  /** Cone half-angle for hip fire, ADS, and extra while moving. */
  hipSpread: number;
  adsSpread: number;
  moveSpread: number;
  /** Extra spread per shot while firing continuously (decays). */
  bloomPerShot: number;
  maxBloom: number;
  recoil: {
    /** Upward kick per shot. */
    pitch: number;
    /** Random sideways kick per shot (±). */
    yaw: number;
    /** Fraction of kick that recovers when you stop firing. */
    recovery: number;
  };
  /** Time to aim down sights. */
  adsTime: number;
  /** Zoom factor at full ADS (1 = none). */
  adsZoom: number;
  /** Look speed multiplier at full ADS. */
  adsLook: number;
  reloadTime: number;
  /** Empty reloads take longer (chamber a round). */
  reloadEmptyTime: number;
  swapTime: number;
  /** Movement speed multiplier while holding this weapon (and while ADS). */
  moveMult: number;
  adsMoveMult: number;
  /** Scope overlay instead of iron sights at full ADS. */
  scope: boolean;
  /** Rumble per shot [strong, weak, ms]. */
  rumble: [number, number, number];
  model: WeaponModel;
  /** Muzzle velocity, m/s: the round drops and drifts with the wind (Long Shot). Unset = hitscan. */
  velocity?: number;
  /** Not a gun: the trigger uses the tool (the rangefinder marks what you look at). */
  tool?: 'rangefinder';
}

/** Low-poly viewmodel built from boxes (PLAN.md §8). Units: meters. */
export interface WeaponModel {
  color: number;
  accent: number;
  /** Receiver length; barrel and stock lengths. */
  body: number;
  barrel: number;
  stock: number;
  /** Magazine height (0 = none, e.g. shotgun tube). */
  mag: number;
  /** Scope tube on top. */
  optic: boolean;
}

export const WEAPONS = {
  rifle: {
    id: 'rifle',
    name: 'R-7 Rifle',
    fireMode: 'auto',
    rpm: 650,
    magSize: 30,
    reserve: 150,
    damage: 28,
    headMultiplier: 1.6,
    pellets: 1,
    falloffStart: 30,
    falloffEnd: 70,
    minDamage: 20,
    range: 300,
    hipSpread: 2.2,
    adsSpread: 0.25,
    moveSpread: 1.2,
    bloomPerShot: 0.25,
    maxBloom: 1.8,
    recoil: { pitch: 0.55, yaw: 0.25, recovery: 0.7 },
    adsTime: 0.22,
    adsZoom: 1.35,
    adsLook: 0.65,
    reloadTime: 1.3,
    reloadEmptyTime: 1.65,
    swapTime: 0.45,
    moveMult: 0.95,
    adsMoveMult: 0.6,
    scope: false,
    rumble: [0.25, 0.35, 70],
    model: { color: 0x2c3138, accent: 0x6b5a45, body: 0.34, barrel: 0.28, stock: 0.2, mag: 0.16, optic: false },
  },
  smg: {
    id: 'smg',
    name: 'Kestrel SMG',
    fireMode: 'auto',
    rpm: 900,
    magSize: 32,
    reserve: 192,
    damage: 20,
    headMultiplier: 1.4,
    pellets: 1,
    falloffStart: 12,
    falloffEnd: 35,
    minDamage: 12,
    range: 200,
    hipSpread: 1.8,
    adsSpread: 0.6,
    moveSpread: 0.6,
    bloomPerShot: 0.15,
    maxBloom: 1.4,
    recoil: { pitch: 0.35, yaw: 0.3, recovery: 0.75 },
    adsTime: 0.16,
    adsZoom: 1.2,
    adsLook: 0.75,
    reloadTime: 1.1,
    reloadEmptyTime: 1.4,
    swapTime: 0.35,
    moveMult: 1,
    adsMoveMult: 0.75,
    scope: false,
    rumble: [0.15, 0.3, 50],
    model: { color: 0x33383f, accent: 0x33383f, body: 0.26, barrel: 0.12, stock: 0.14, mag: 0.2, optic: false },
  },
  shotgun: {
    id: 'shotgun',
    name: 'Breacher 12',
    fireMode: 'pump',
    rpm: 70,
    magSize: 6,
    reserve: 30,
    damage: 16,
    headMultiplier: 1.2,
    pellets: 9,
    falloffStart: 6,
    falloffEnd: 18,
    minDamage: 4,
    range: 60,
    hipSpread: 4.5,
    adsSpread: 3.5,
    moveSpread: 0.5,
    bloomPerShot: 0,
    maxBloom: 0,
    recoil: { pitch: 3.5, yaw: 0.8, recovery: 0.85 },
    adsTime: 0.25,
    adsZoom: 1.15,
    adsLook: 0.8,
    reloadTime: 2.0, // full tube; real per-shell reloads come with polish
    reloadEmptyTime: 2.3,
    swapTime: 0.5,
    moveMult: 0.95,
    adsMoveMult: 0.65,
    scope: false,
    rumble: [0.8, 0.6, 140],
    model: { color: 0x2a2c2f, accent: 0x7a5a3a, body: 0.3, barrel: 0.4, stock: 0.24, mag: 0, optic: false },
  },
  sniper: {
    id: 'sniper',
    name: 'Longbow .338',
    fireMode: 'bolt',
    rpm: 45,
    magSize: 5,
    reserve: 25,
    damage: 110,
    headMultiplier: 2,
    pellets: 1,
    falloffStart: 400,
    falloffEnd: 500,
    minDamage: 110,
    range: 500,
    hipSpread: 5,
    adsSpread: 0,
    moveSpread: 2,
    bloomPerShot: 0,
    maxBloom: 0,
    recoil: { pitch: 4, yaw: 0.6, recovery: 0.9 },
    adsTime: 0.35,
    adsZoom: 4,
    adsLook: 0.3,
    reloadTime: 1.8,
    reloadEmptyTime: 2.2,
    swapTime: 0.6,
    moveMult: 0.88,
    adsMoveMult: 0.4,
    scope: true,
    rumble: [0.9, 0.5, 160],
    model: { color: 0x3a4232, accent: 0x3a4232, body: 0.4, barrel: 0.45, stock: 0.24, mag: 0.08, optic: true },
  },
  pistol: {
    id: 'pistol',
    name: 'M9 Sidearm',
    fireMode: 'semi',
    rpm: 400,
    magSize: 12,
    reserve: 48,
    damage: 32,
    headMultiplier: 1.5,
    pellets: 1,
    falloffStart: 12,
    falloffEnd: 35,
    minDamage: 18,
    range: 150,
    hipSpread: 1.5,
    adsSpread: 0.4,
    moveSpread: 0.6,
    bloomPerShot: 0.4,
    maxBloom: 1.2,
    recoil: { pitch: 1.2, yaw: 0.35, recovery: 0.85 },
    adsTime: 0.15,
    adsZoom: 1.15,
    adsLook: 0.8,
    reloadTime: 0.9,
    reloadEmptyTime: 1.1,
    swapTime: 0.3,
    moveMult: 1.05,
    adsMoveMult: 0.8,
    scope: false,
    rumble: [0.15, 0.25, 50],
    model: { color: 0x2b2e33, accent: 0x2b2e33, body: 0.18, barrel: 0.02, stock: 0, mag: 0.1, optic: false },
  },
  longshot: {
    id: 'longshot',
    name: 'Farsight .408',
    fireMode: 'bolt',
    rpm: 40,
    magSize: 5,
    reserve: 30,
    damage: 150,
    headMultiplier: 2,
    pellets: 1,
    falloffStart: 600,
    falloffEnd: 700,
    minDamage: 150,
    range: 600,
    hipSpread: 5,
    adsSpread: 0,
    moveSpread: 2,
    bloomPerShot: 0,
    maxBloom: 0,
    recoil: { pitch: 4.5, yaw: 0.6, recovery: 0.9 },
    adsTime: 0.4,
    adsZoom: 7,
    adsLook: 0.22,
    reloadTime: 2.0,
    reloadEmptyTime: 2.4,
    swapTime: 0.6,
    moveMult: 0.85,
    adsMoveMult: 0.3,
    scope: true,
    rumble: [0.9, 0.5, 160],
    model: { color: 0x4a4a3a, accent: 0x6b5a45, body: 0.44, barrel: 0.5, stock: 0.26, mag: 0.08, optic: true },
    velocity: 380,
  },
  rangefinder: {
    id: 'rangefinder',
    name: 'Rangefinder',
    fireMode: 'tool',
    rpm: 300,
    magSize: 1,
    reserve: 0,
    damage: 0,
    headMultiplier: 1,
    pellets: 1,
    falloffStart: 0,
    falloffEnd: 1,
    minDamage: 0,
    range: 600,
    hipSpread: 0,
    adsSpread: 0,
    moveSpread: 0,
    bloomPerShot: 0,
    maxBloom: 0,
    recoil: { pitch: 0, yaw: 0, recovery: 1 },
    adsTime: 0.25,
    adsZoom: 8,
    adsLook: 0.25,
    reloadTime: 0,
    reloadEmptyTime: 0,
    swapTime: 0.35,
    moveMult: 1,
    adsMoveMult: 0.5,
    scope: true,
    rumble: [0, 0.15, 30],
    model: { color: 0x2f3a2c, accent: 0x1c1f22, body: 0.16, barrel: 0, stock: 0, mag: 0, optic: true },
    tool: 'rangefinder',
  },
} satisfies Record<string, WeaponDef>;

export type WeaponId = keyof typeof WEAPONS;

/** Three guns: full auto, semi-auto, single shot (pump or bolt). */
export type Loadout = [WeaponId, WeaponId, WeaponId];
/**
 * Fully zoomed, the crosshair moves across the screen at most this fast
 * relative to unzoomed aiming. Screen speed is look scale × zoom, so a 7× scope
 * at the weapon's own 0.22 would be 1.5× as jumpy as hip-fire. Fine aim is
 * the point of zooming.
 */
export const ZOOM_SCREEN_SPEED = 0.85;

/** Look speed multiplier at full zoom: the weapon's own, capped so high zoom stays steady on screen. */
export function zoomedLook(adsZoom: number, adsLook: number): number {
  return Math.min(adsLook, ZOOM_SCREEN_SPEED / adsZoom);
}

export const LOADOUT_SIZE = 3;

/**
 * Starting loadouts by player slot, until loadout selection exists (M4).
 * Every player carries one of each fire type: full auto, semi-auto, single shot.
 */
export const DEFAULT_LOADOUTS: Loadout[] = [
  ['rifle', 'pistol', 'sniper'],
  ['smg', 'pistol', 'shotgun'],
  ['rifle', 'pistol', 'shotgun'],
  ['smg', 'pistol', 'sniper'],
];

export const FRAG = {
  count: 2,
  throwSpeed: 16,
  throwUp: 3,
  fuse: 3,
  radius: 7,
  maxDamage: 160,
  /** Within this distance, full damage. */
  innerRadius: 1.5,
  cooldown: 0.8,
} as const;

export const MELEE = {
  range: 1.8,
  damage: 60,
  cooldown: 0.7,
} as const;
