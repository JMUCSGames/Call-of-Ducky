import { expect, it } from 'vitest';
import * as THREE from 'three';
import { THEMES, THEME_ORDER } from '../src/content/themes';
import { Character, playerFinish, releaseSculpt, sculptCharacter } from '../src/render/character';
import { MOVE, type MotorState } from '../src/game/player/motor';

const moving: MotorState = {
  pos: { x: 0, y: 0, z: 0 },
  vel: { x: 0, y: 0, z: -4 },
  grounded: true,
  crouched: false,
  sprinting: false,
  yaw: 0,
  pitch: 0,
  eyeHeight: MOVE.standEye,
};

it('assigns the classic and JMU duck colors by player slot', () => {
  expect([0, 1, 2, 3].map((i) => playerFinish(THEMES.potty, i, 0))).toEqual([0xffd21c, 0x450084, 0x009698, 0x8ee4d7]);
});

it.each(THEME_ORDER)('animates %s independently on shared geometry', (id) => {
  const theme = THEMES[id];
  const model = sculptCharacter(theme, theme.rifleman.body, -1);
  const a = new Character(model, id === 'potty', true);
  const b = new Character(model, id === 'potty', true);
  expect(a.material).not.toBe(b.material);
  const bounds = () => new THREE.Box3().setFromObject(a.root, true);
  a.update(moving, 0.1, MOVE.standEye, 0);
  expect(bounds().max.y).toBeGreaterThan(1.65);
  a.fire();
  a.update(moving, 0.016, MOVE.standEye, 0);
  expect(a.aim.rotation.x).toBeGreaterThan(0);
  expect(b.aim.rotation.x).toBeCloseTo(0);
  a.update({ ...moving, crouched: true }, 0.1, MOVE.crouchEye, 0);
  expect(bounds().max.y).toBeLessThan(1.45);
  a.update(moving, 0.1, MOVE.downedEye, 0, -1, true);
  a.update(moving, 0.1, MOVE.standEye, 0);
  expect(a.root.scale.toArray()).toEqual([1, 1, 1]);
  expect(a.root.rotation.x).toBeCloseTo(0);
  a.material.dispose();
  b.material.dispose();
  releaseSculpt(model);
});
