import { describe, expect, it } from 'vitest';
import { THEMES, THEME_ORDER, nextTheme, soften, weaponName } from '../src/content/themes';
import { WEAPONS } from '../src/content/weapons';

describe('themes', () => {
  it('every theme colors every level block kind', () => {
    const keys = Object.keys(THEMES.classic.palette).sort();
    for (const id of THEME_ORDER) expect(Object.keys(THEMES[id].palette).sort()).toEqual(keys);
  });

  it('cycles through all themes and wraps', () => {
    let id = THEME_ORDER[0]!;
    const seen = new Set<string>();
    for (let i = 0; i < THEME_ORDER.length; i++) {
      seen.add(id);
      id = nextTheme(id, 1);
    }
    expect(seen.size).toBe(THEME_ORDER.length);
    expect(id).toBe(THEME_ORDER[0]);
    expect(nextTheme(THEME_ORDER[0]!, -1)).toBe(THEME_ORDER.at(-1));
  });

  it('softens grim lines only outside the classic theme', () => {
    const line = 'The breach wasn’t together. The guards executed the hostages.';
    expect(soften(THEMES.classic, line)).toBe(line);
    expect(soften(THEMES.paint, line)).not.toContain('executed');
  });

  it('renames weapons per theme, falling back to the real name', () => {
    expect(weaponName(THEMES.classic, 'rifle', WEAPONS.rifle.name)).toBe(WEAPONS.rifle.name);
    expect(weaponName(THEMES.potty, 'rifle', WEAPONS.rifle.name)).toBe('Plopper');
  });
});
