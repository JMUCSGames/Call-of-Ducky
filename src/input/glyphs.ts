import { Btn } from './buttons';
import type { ProfileKind } from './profiles';

/**
 * Button labels as printed on each controller (PLAN.md §4.2). The standard
 * mapping is positional, so on a Switch Pro the bottom button (South) is "B".
 */
const LABELS: Record<ProfileKind, Partial<Record<Btn, string>>> = {
  xbox: { [Btn.South]: 'A', [Btn.East]: 'B', [Btn.West]: 'X', [Btn.North]: 'Y', [Btn.LB]: 'LB', [Btn.RB]: 'RB', [Btn.LT]: 'LT', [Btn.RT]: 'RT', [Btn.Back]: 'View', [Btn.Start]: 'Menu', [Btn.L3]: 'LS', [Btn.R3]: 'RS' },
  logitech: { [Btn.South]: 'A', [Btn.East]: 'B', [Btn.West]: 'X', [Btn.North]: 'Y', [Btn.LB]: 'LB', [Btn.RB]: 'RB', [Btn.LT]: 'LT', [Btn.RT]: 'RT', [Btn.Back]: 'Back', [Btn.Start]: 'Start', [Btn.L3]: 'LS', [Btn.R3]: 'RS' },
  nintendo: { [Btn.South]: 'B', [Btn.East]: 'A', [Btn.West]: 'Y', [Btn.North]: 'X', [Btn.LB]: 'L', [Btn.RB]: 'R', [Btn.LT]: 'ZL', [Btn.RT]: 'ZR', [Btn.Back]: '−', [Btn.Start]: '+', [Btn.L3]: 'LS', [Btn.R3]: 'RS' },
  generic: { [Btn.South]: 'A', [Btn.East]: 'B', [Btn.West]: 'X', [Btn.North]: 'Y', [Btn.LB]: 'LB', [Btn.RB]: 'RB', [Btn.LT]: 'LT', [Btn.RT]: 'RT', [Btn.Back]: 'Back', [Btn.Start]: 'Start', [Btn.L3]: 'LS', [Btn.R3]: 'RS' },
};

const DPAD: Partial<Record<Btn, string>> = { [Btn.Up]: 'D-pad ↑', [Btn.Down]: 'D-pad ↓', [Btn.Left]: 'D-pad ←', [Btn.Right]: 'D-pad →', [Btn.Home]: 'Home' };

export function glyph(kind: ProfileKind, btn: Btn): string {
  return LABELS[kind][btn] ?? DPAD[btn] ?? `#${btn}`;
}
