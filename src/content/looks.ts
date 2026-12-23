/**
 * Character customization (ADDONS.md): each player picks a color, skin tone,
 * hair, eyes, mouth and a service animal in the lobby. Saved per player slot.
 */

export interface Option<T = number> {
  name: string;
  value: T;
}

/** Body color. `-1` = the theme's own (slot color, plastic green, duck yellow…). */
export const LOOK_COLORS: Option[] = [
  { name: 'Theme', value: -1 },
  { name: 'Red', value: 0xd8343a },
  { name: 'Orange', value: 0xf07a1c },
  { name: 'Yellow', value: 0xf2c522 },
  { name: 'Green', value: 0x3e9a3a },
  { name: 'Teal', value: 0x149a96 },
  { name: 'Blue', value: 0x2f6bd8 },
  { name: 'Purple', value: 0x7a3bc4 },
  { name: 'Pink', value: 0xf06aa8 },
  { name: 'White', value: 0xeeeae2 },
  { name: 'Black', value: 0x24272c },
];

/** Skin tone. `-1` = the theme's (brick figures are yellow; soldiers a mid tone). */
export const SKIN_TONES: Option[] = [
  { name: 'Theme', value: -1 },
  { name: 'Light', value: 0xf6d7c0 },
  { name: 'Fair', value: 0xeabf98 },
  { name: 'Tan', value: 0xcf9a6c },
  { name: 'Brown', value: 0x9a6440 },
  { name: 'Dark', value: 0x5e3b24 },
  { name: 'Yellow', value: 0xffd23a },
  { name: 'Green', value: 0x8fd16a },
  { name: 'Blue', value: 0x7fb8ff },
];

export type HairId = 'none' | 'short' | 'long' | 'ponytail' | 'pigtails' | 'curly' | 'mohawk' | 'beard';
export const HAIR: Option<HairId>[] = [
  { name: 'Under the helmet', value: 'none' },
  { name: 'Short', value: 'short' },
  { name: 'Long', value: 'long' },
  { name: 'Ponytail', value: 'ponytail' },
  { name: 'Pigtails', value: 'pigtails' },
  { name: 'Curly', value: 'curly' },
  { name: 'Mohawk', value: 'mohawk' },
  { name: 'Beard', value: 'beard' },
];

export const HAIR_COLORS: Option[] = [
  { name: 'Brown', value: 0x5a3820 },
  { name: 'Black', value: 0x1d1a18 },
  { name: 'Blond', value: 0xe2c06a },
  { name: 'Red', value: 0xb4482a },
  { name: 'Grey', value: 0xa8a8a8 },
  { name: 'Pink', value: 0xff6fb5 },
  { name: 'Blue', value: 0x3f8cff },
  { name: 'Green', value: 0x46c35a },
];

export type EyesId = 'round' | 'big' | 'happy' | 'sleepy' | 'angry' | 'shades';
export const EYES: Option<EyesId>[] = [
  { name: 'Round', value: 'round' },
  { name: 'Big', value: 'big' },
  { name: 'Happy', value: 'happy' },
  { name: 'Sleepy', value: 'sleepy' },
  { name: 'Angry', value: 'angry' },
  { name: 'Sunglasses', value: 'shades' },
];

export type MouthId = 'smile' | 'grin' | 'flat' | 'open' | 'tongue' | 'frown';
export const MOUTHS: Option<MouthId>[] = [
  { name: 'Smile', value: 'smile' },
  { name: 'Grin', value: 'grin' },
  { name: 'Straight', value: 'flat' },
  { name: 'Surprised', value: 'open' },
  { name: 'Tongue out', value: 'tongue' },
  { name: 'Frown', value: 'frown' },
];

export type PetId = 'none' | 'dog' | 'cat' | 'camel' | 'alpaca' | 'bear' | 'badger' | 'monkey';
export const PETS: Option<PetId>[] = [
  { name: 'None', value: 'none' },
  { name: 'Dog', value: 'dog' },
  { name: 'Cat', value: 'cat' },
  { name: 'Camel', value: 'camel' },
  { name: 'Alpaca', value: 'alpaca' },
  { name: 'Bear', value: 'bear' },
  { name: 'Honey badger', value: 'badger' },
  { name: 'Monkey', value: 'monkey' },
];

/** Indices into the lists above. */
export interface Look {
  color: number;
  skin: number;
  hair: number;
  hairColor: number;
  eyes: number;
  mouth: number;
  pet: number;
}

/** Field → its option list, in menu order. */
export const LOOK_FIELDS = {
  color: { label: 'Color', options: LOOK_COLORS },
  skin: { label: 'Skin', options: SKIN_TONES },
  hair: { label: 'Hair', options: HAIR },
  hairColor: { label: 'Hair color', options: HAIR_COLORS },
  eyes: { label: 'Eyes', options: EYES },
  mouth: { label: 'Mouth', options: MOUTHS },
  pet: { label: 'Service animal', options: PETS },
} as const satisfies Record<keyof Look, { label: string; options: Option<unknown>[] }>;

/** A different default face per slot so a fresh lobby isn't four clones. */
export function defaultLook(slot: number): Look {
  return { color: 0, skin: 0, hair: [1, 3, 5, 7][slot % 4]!, hairColor: slot % HAIR_COLORS.length, eyes: slot % 3, mouth: [0, 1, 0, 4][slot % 4]!, pet: 0 };
}

/** The look, resolved to values. */
export interface LookValues {
  /** Body color, or null for the theme's. */
  color: number | null;
  skin: number | null;
  hair: HairId;
  hairColor: number;
  eyes: EyesId;
  mouth: MouthId;
  pet: PetId;
}

export function lookValues(l: Look): LookValues {
  const pick = <T>(list: Option<T>[], i: number) => (list[i] ?? list[0]!).value;
  const color = pick(LOOK_COLORS, l.color);
  const skin = pick(SKIN_TONES, l.skin);
  return {
    color: color < 0 ? null : color,
    skin: skin < 0 ? null : skin,
    hair: pick(HAIR, l.hair),
    hairColor: pick(HAIR_COLORS, l.hairColor),
    eyes: pick(EYES, l.eyes),
    mouth: pick(MOUTHS, l.mouth),
    pet: pick(PETS, l.pet),
  };
}

const key = (slot: number) => `cod.look.p${slot + 1}`;

export function loadLook(slot: number): Look {
  const base = defaultLook(slot);
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(key(slot)) : null;
    if (!raw) return base;
    const saved = JSON.parse(raw) as Partial<Look>;
    for (const k of Object.keys(LOOK_FIELDS) as (keyof Look)[]) {
      const v = saved[k];
      if (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < LOOK_FIELDS[k].options.length) base[k] = v;
    }
  } catch {
    // Unreadable save: defaults.
  }
  return base;
}

export function saveLook(slot: number, look: Look): void {
  try {
    localStorage.setItem(key(slot), JSON.stringify(look));
  } catch {
    // Private mode or full storage: the look just isn't remembered.
  }
}
