/**
 * Canonical controller layout = the W3C "standard" gamepad mapping. Every
 * controller is normalized into this, whatever the browser reports.
 * Names are positional (Xbox-style letters); glyphs.ts maps them to the labels
 * printed on each controller.
 */
export const Btn = {
  South: 0, // Xbox A · Nintendo B
  East: 1, // Xbox B · Nintendo A
  West: 2, // Xbox X · Nintendo Y
  North: 3, // Xbox Y · Nintendo X
  LB: 4,
  RB: 5,
  LT: 6,
  RT: 7,
  Back: 8, // View / Back / Minus
  Start: 9, // Menu / Start / Plus
  L3: 10,
  R3: 11,
  Up: 12,
  Down: 13,
  Left: 14,
  Right: 15,
  Home: 16,
} as const;
export type Btn = (typeof Btn)[keyof typeof Btn];
export const BUTTON_COUNT = 17;

export const Axis = { LX: 0, LY: 1, RX: 2, RY: 3 } as const;
export type Axis = (typeof Axis)[keyof typeof Axis];
