import type { WeaponId } from './weapons';

/**
 * Cosmetic themes. The sim never reads these: a theme only changes how the game
 * looks, sounds and words things, so missions play the same in every theme.
 * Toy Soldiers is the default; Classic keeps the original military look.
 */
export type ThemeId = 'classic' | 'toy' | 'paint' | 'bricks' | 'potty';

/** Level colors by block kind (the keys of levelSpec's PALETTE). */
export interface ThemePalette {
  floor: number;
  wall: number;
  concrete: number;
  crate: number;
  ramp: number;
  accent: number;
  ammo: number;
  door: number;
  sand: number;
  dark: number;
  roof: number;
  red: number;
  /** Flood water (Twin Locks), drawn see-through. */
  water: number;
}

/** Procedural textures (render/textures.ts), mapped in world space. */
export type TextureKind = 'bathFloor' | 'subwayTile' | 'cast' | 'ground' | 'wood' | 'studs' | 'blocks' | 'turf' | 'arena';

/** How a character is built: `toy` = one plastic color plus a little stand, `brick` = a blocky building-brick figure. */
export type FigureStyle = 'soldier' | 'toy' | 'paint' | 'brick';

export interface EnemyLook {
  body: number;
  vest: number;
  visor: number;
}

export interface ThemeDef {
  id: ThemeId;
  name: string;
  /** One line for the lobby. */
  blurb: string;
  palette: ThemePalette;
  /** Overrides the level's sky / fog color. */
  sky?: number;
  /** Floor grid line colors, or null for none. */
  grid: [number, number] | null;
  textures: Partial<Record<keyof ThemePalette, TextureKind>>;
  /** Level surface roughness (lower = shinier). */
  roughness: number;
  /** Crates are drawn as toilets (cube-ish ones) and vanities (the rest). */
  bathroomProps: boolean;

  figure: FigureStyle;
  /** Toy: one color for the whole enemy figure. */
  rifleman: EnemyLook;
  heavy: EnemyLook;
  hostage: { body: number; skin: number };

  shots: {
    /** Streak color; 'shooter' = the shooter's player color. */
    tracer: number | 'shooter';
    /** Visible blobs flying along each shot (paint balls, ...). */
    blobs: boolean;
    blobSize: number;
    /** Mark left where a shot hits the world. */
    mark: 'hole' | 'splat';
    markColor: number | 'shooter';
    markSize: number;
    maxMarks: number;
    /** Impact puff color, RGB 0..1, or 'shooter'. */
    dust: [number, number, number] | 'shooter';
    flash: number;
    /** What enemies shoot, for 'shooter' colors. */
    enemyColor: number;
  };
  blast: { fire: number | 'rainbow'; smoke: number; splats: boolean };
  /** Viewmodel colors (null = each weapon's own) and an extra bit on top. */
  gun: { color: number | 'player' | null; accent: number | 'player' | null; extra: 'hopper' | 'plunger' | 'studs' | null };
  grenade: number;
  sound: 'gun' | 'cap' | 'paint' | 'brick' | 'fart';
  words: {
    kills: string;
    grenade: string;
    weapons: Partial<Record<WeaponId, string>>;
  };
  /** Swap grim mission lines for gentler ones. */
  soften: boolean;
}

const CLASSIC_PALETTE: ThemePalette = {
  floor: 0x7d8a6a,
  wall: 0xb9b4a8,
  concrete: 0x8c96a3,
  crate: 0xa2814f,
  ramp: 0x9aa2a8,
  accent: 0x5d6b7a,
  ammo: 0x4d6a3c,
  door: 0x7a5534,
  sand: 0xc2ae84,
  dark: 0x545b63,
  roof: 0x6f7883,
  red: 0xa8453a,
  water: 0x3d7ea6,
};

export const THEMES: Record<ThemeId, ThemeDef> = {
  classic: {
    id: 'classic',
    name: 'Classic',
    blurb: 'Modern military.',
    palette: CLASSIC_PALETTE,
    grid: null,
    textures: { floor: 'ground', wall: 'cast', concrete: 'cast', crate: 'wood', sand: 'ground', ramp: 'cast' },
    roughness: 0.95,
    bathroomProps: false,
    figure: 'soldier',
    rifleman: { body: 0x3b424d, vest: 0x56603e, visor: 0xff3b2f },
    heavy: { body: 0x2a2a30, vest: 0xd1a03a, visor: 0xffc23a },
    hostage: { body: 0xf07b22, skin: 0xd9a77e },
    shots: {
      tracer: 0xffe08a,
      blobs: false,
      blobSize: 0,
      mark: 'hole',
      markColor: 0x1a1a1a,
      markSize: 0.045,
      maxMarks: 160,
      dust: [0.82, 0.78, 0.68],
      flash: 0xffd27a,
      enemyColor: 0xffe08a,
    },
    blast: { fire: 0xffa040, smoke: 0x4a4a48, splats: false },
    gun: { color: null, accent: null, extra: null },
    grenade: 0x3d4a2f,
    sound: 'gun',
    words: { kills: 'Kills', grenade: 'Frag', weapons: {} },
    soften: false,
  },

  toy: {
    id: 'toy',
    name: 'Toy Soldiers',
    blurb: 'Plastic army men on the playroom floor.',
    palette: {
      floor: 0x6f9c4a, // play mat
      wall: 0xd8c9a8,
      concrete: 0xb7aa92,
      crate: 0xc79a55,
      ramp: 0xd2b98c,
      accent: 0xd94b3c,
      ammo: 0x4f7a34,
      door: 0x3f6fb5,
      sand: 0xe0c98f,
      dark: 0x8a7a64,
      roof: 0xc4553e,
      red: 0xd94b3c,
      water: 0x4aa3df,
    },
    sky: 0xe9dcc4, // bedroom wall
    grid: null,
    textures: { floor: 'studs', wall: 'blocks', concrete: 'blocks', crate: 'wood' },
    roughness: 0.6,
    bathroomProps: false,
    figure: 'toy',
    rifleman: { body: 0xc8a466, vest: 0xc8a466, visor: 0xc8a466 },
    heavy: { body: 0x8c6a3a, vest: 0x8c6a3a, visor: 0x8c6a3a },
    hostage: { body: 0xe8e4da, skin: 0xe8e4da },
    shots: {
      tracer: 0xfff6d0,
      blobs: false,
      blobSize: 0,
      mark: 'hole',
      markColor: 0x3a3a3a,
      markSize: 0.03,
      maxMarks: 160,
      dust: [0.95, 0.92, 0.85],
      flash: 0xfff0b0,
      enemyColor: 0xfff6d0,
    },
    blast: { fire: 0xffd060, smoke: 0xb8b0a0, splats: false },
    gun: { color: 'player', accent: 'player', extra: null },
    grenade: 0x4f7a34,
    sound: 'cap',
    words: { kills: 'Knockdowns', grenade: 'Firecracker', weapons: {} },
    soften: true,
  },

  paint: {
    id: 'paint',
    name: 'Paint',
    blurb: 'Paintball: splat the other team, color the map.',
    palette: {
      floor: 0x8fcf5a, // turf
      wall: 0xf2efe6,
      concrete: 0xd9dde3,
      crate: 0x2e86de, // inflatable bunkers
      ramp: 0xf5d547,
      accent: 0xff5fa2,
      ammo: 0x2bb673,
      door: 0x7b5cff,
      sand: 0xf5e2a8,
      dark: 0x58606b,
      roof: 0xf08a3c,
      red: 0xff5a4d,
      water: 0x48c6ef,
    },
    sky: 0x9ed8ff,
    grid: null,
    textures: { floor: 'turf', wall: 'arena', concrete: 'arena' },
    roughness: 0.7,
    bathroomProps: false,
    figure: 'paint',
    rifleman: { body: 0x2b2b31, vest: 0xe0325a, visor: 0xffe14a },
    heavy: { body: 0x2b2b31, vest: 0xd1a03a, visor: 0xffe14a },
    hostage: { body: 0xf07b22, skin: 0xd9a77e },
    shots: {
      tracer: 'shooter',
      blobs: true,
      blobSize: 0.05,
      mark: 'splat',
      markColor: 'shooter',
      markSize: 0.22,
      maxMarks: 600,
      dust: 'shooter',
      flash: 0xffffff,
      enemyColor: 0xe0325a,
    },
    blast: { fire: 'rainbow', smoke: 0xffffff, splats: true },
    gun: { color: 0x2c2f36, accent: 'player', extra: 'hopper' },
    grenade: 0xff5fa2,
    sound: 'paint',
    words: {
      kills: 'Tags',
      grenade: 'Paint bomb',
      weapons: { rifle: 'Splat-7 Marker', smg: 'Spritzer', shotgun: 'Bucket 12', sniper: 'Long Brush', pistol: 'Pocket Splat' },
    },
    soften: true,
  },

  bricks: {
    id: 'bricks',
    name: 'Bricks',
    blurb: 'Snap-together builders on a giant baseplate.',
    palette: {
      floor: 0x4caf50, // baseplate
      wall: 0xf4f1ea,
      concrete: 0xc9ccd1,
      crate: 0xd7263d, // crates are drawn as big bricks in rotating colors
      ramp: 0xa7adb5,
      accent: 0x1e64c8,
      ammo: 0x2e9e48,
      door: 0x1e64c8,
      sand: 0xe8cf8a,
      dark: 0x5b6370,
      roof: 0xd7263d,
      red: 0xd7263d,
      water: 0x3aa0e8,
    },
    sky: 0xcfe8ff,
    grid: null,
    textures: { floor: 'studs', wall: 'blocks', concrete: 'blocks', roof: 'studs', ramp: 'blocks' },
    roughness: 0.4,
    bathroomProps: false,
    figure: 'brick',
    rifleman: { body: 0x4a505a, vest: 0x1d2027, visor: 0xff3b30 },
    heavy: { body: 0x7d1f24, vest: 0x1d2027, visor: 0xffc23a },
    hostage: { body: 0xf07b22, skin: 0xffd23a },
    shots: {
      tracer: 'shooter',
      blobs: true,
      blobSize: 0.035,
      mark: 'splat',
      markColor: 'shooter',
      markSize: 0.07,
      maxMarks: 400,
      dust: 'shooter',
      flash: 0xffffff,
      enemyColor: 0xff3b30,
    },
    blast: { fire: 'rainbow', smoke: 0xf4f1ea, splats: true },
    gun: { color: 0x3b4250, accent: 'player', extra: 'studs' },
    grenade: 0xd7263d,
    sound: 'brick',
    words: {
      kills: 'Smashes',
      grenade: 'Brick bomb',
      weapons: { rifle: 'Stud Blaster', smg: 'Clicker', shotgun: 'Brick Scatter', sniper: 'Long Plate', pistol: 'Mini Blaster' },
    },
    soften: true,
  },

  potty: {
    id: 'potty',
    name: 'Pottymouth',
    blurb: 'Poop blasters in the world’s worst restroom.',
    palette: {
      floor: 0xffffff, // tiles carry the color
      wall: 0xffffff,
      concrete: 0xd6e6e8,
      crate: 0x8a6a4a, // vanity cabinets
      ramp: 0xbfd0d4,
      accent: 0xc8d0d6, // chrome rails
      ammo: 0xf4f1e8,
      door: 0x7fb8c9, // stall doors
      sand: 0xe7dcc6,
      dark: 0x6f8a92,
      roof: 0x9fb9c0,
      red: 0x7fb8c9,
      water: 0x8a7a3c, // you don't want to know
    },
    sky: 0xd8eef0,
    grid: null,
    textures: { floor: 'bathFloor', wall: 'subwayTile', concrete: 'subwayTile', sand: 'bathFloor' },
    roughness: 0.45,
    bathroomProps: true,
    figure: 'soldier',
    rifleman: { body: 0x333333, vest: 0x333333, visor: 0xff5535 }, // opposing ducks
    heavy: { body: 0x333333, vest: 0xd1a03a, visor: 0xff5535 },
    hostage: { body: 0xf07b22, skin: 0xd9a77e },
    shots: {
      tracer: 0x6b4423,
      blobs: true,
      blobSize: 0.06,
      mark: 'splat',
      markColor: 0x5a3a1c,
      markSize: 0.17,
      maxMarks: 500,
      dust: [0.42, 0.28, 0.14],
      flash: 0x8a5a2b,
      enemyColor: 0x6b8f2a,
    },
    blast: { fire: 0x7a4a1f, smoke: 0x8a8a3a, splats: true },
    gun: { color: 0xf2f0ea, accent: 0x6b4423, extra: 'plunger' },
    grenade: 0x6b4423,
    sound: 'fart',
    words: {
      kills: 'Splats',
      grenade: 'Stink bomb',
      weapons: { rifle: 'Plopper', smg: 'Squirt-o-Matic', shotgun: 'Clog Buster', sniper: 'Long Drop', pistol: 'Little Stinker' },
    },
    soften: true,
  },
};

/** The order the lobby cycles through; the first is the default. */
export const THEME_ORDER: ThemeId[] = ['toy', 'paint', 'bricks', 'potty', 'classic'];

const STORAGE_KEY = 'cod.theme';

/** ?theme=… wins, then the last theme picked on this browser, then Toy Soldiers. */
export function initialTheme(): ThemeId {
  const param = new URLSearchParams(location.search).get('theme');
  if (param && param in THEMES) return param as ThemeId;
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved && saved in THEMES) return saved as ThemeId;
  } catch {
    // Storage blocked: fall through.
  }
  return THEME_ORDER[0]!;
}

export function saveTheme(id: ThemeId): void {
  try {
    localStorage.setItem(STORAGE_KEY, id);
  } catch {
    // Not saved; the theme still applies for this session.
  }
}

export function nextTheme(id: ThemeId, dir: number): ThemeId {
  const i = THEME_ORDER.indexOf(id);
  return THEME_ORDER[(i + dir + THEME_ORDER.length) % THEME_ORDER.length]!;
}

export function weaponName(theme: ThemeDef, id: WeaponId, fallback: string): string {
  return theme.words.weapons[id] ?? fallback;
}

/** Gentler wording for the non-classic themes (only lines that need it). */
const SOFT_LINES: [RegExp, string][] = [
  [/The guards executed the hostages\./g, 'The guards ran off with the hostages.'],
  [/Go early and the hostages die\./g, 'Go early and the guards run off with the hostages.'],
  [/A hostage was killed\./g, 'A hostage got hit.'],
  [/You killed a hostage!/g, 'You knocked out a hostage!'],
  [/Drop the guards\./g, 'Take out the guards.'],
];

export function soften(theme: ThemeDef, text: string): string {
  if (!theme.soften) return text;
  let out = text;
  for (const [re, to] of SOFT_LINES) out = out.replace(re, to);
  return out;
}
