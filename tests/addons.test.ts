import { beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { HAIR, LOOK_FIELDS, PETS, defaultLook, loadLook, lookValues, saveLook } from '../src/content/looks';
import { THEMES, THEME_ORDER } from '../src/content/themes';
import { AllyBrain } from '../src/game/ai/ally';
import type { SimEvent } from '../src/game/events';
import { PET, PET_REVIVER_BASE } from '../src/game/pet';
import { HEALTH } from '../src/game/player/health';
import { HEAL_BOMB } from '../src/game/powerups';
import { Sim, type SimPlayer } from '../src/game/sim';
import { Act, EMPTY_COMMAND, type PlayerCommand } from '../src/input/command';
import { buildPet } from '../src/render/addonModels';
import { releaseSculpt, sculptCharacter } from '../src/render/character';
import { greyboxLevel } from '../src/world/greybox';
import { initNav } from '../src/world/nav';
import { initPhysics } from '../src/world/physics';

const DT = 1 / 60;

beforeAll(async () => {
  await Promise.all([initPhysics(), initNav()]);
});

function arena(seed = 5) {
  return new Sim({ level: greyboxLevel(), mode: 'mission', difficulty: 'veteran', seed });
}

function run(sim: Sim, ticks: number, cmds: (t: number) => Map<number, PlayerCommand> = () => new Map()): SimEvent[] {
  const events: SimEvent[] = [];
  for (let t = 0; t < ticks; t++) {
    sim.step(DT, cmds(t));
    events.push(...sim.events);
  }
  return events;
}

const at = (x: number, z: number) => ({ x, y: 0.05, z });
const flat = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.hypot(a.x - b.x, a.z - b.z);
/** Knock a player down the way the sim does it (bullets, blasts). */
function down(sim: Sim, p: SimPlayer): void {
  (sim as unknown as { damagePlayer(p: SimPlayer, n: number, from: unknown, src: number): string }).damagePlayer(p, HEALTH.max + 1, p.motor.state.pos, -1);
  expect(p.health.state).toBe('downed');
}

describe('character looks', () => {
  it('saves and loads per slot, ignoring junk', () => {
    const store = new Map<string, string>();
    (globalThis as { localStorage?: unknown }).localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
    };
    const l = defaultLook(1);
    l.pet = PETS.findIndex((p) => p.value === 'camel');
    saveLook(1, l);
    expect(loadLook(1)).toEqual(l);
    expect(loadLook(2)).toEqual(defaultLook(2));
    store.set('cod.look.p1', JSON.stringify({ hair: 999, eyes: 2, pet: 'dog' }));
    const odd = loadLook(0);
    expect(odd.hair).toBe(defaultLook(0).hair);
    expect(odd.eyes).toBe(2);
    expect(odd.pet).toBe(0);
    delete (globalThis as { localStorage?: unknown }).localStorage;
  });

  it('resolves to values ("Theme" color and skin mean the theme’s own)', () => {
    const v = lookValues(defaultLook(0));
    expect(v.color).toBeNull();
    expect(v.skin).toBeNull();
    expect(v.pet).toBe('none');
    expect(Object.keys(LOOK_FIELDS)).toEqual(['color', 'skin', 'hair', 'hairColor', 'eyes', 'mouth', 'pet']);
  });

  it.each(THEME_ORDER)('builds every hair, eye and mouth in %s', (id) => {
    const theme = THEMES[id];
    const base = lookValues(defaultLook(0));
    const plain = sculptCharacter(theme, theme.rifleman.body, 0);
    const count = (g: THREE.Object3D) => {
      let n = 0;
      g.traverse((o) => {
        if (o instanceof THREE.Mesh) n += o.geometry.getAttribute('position').count;
      });
      return n;
    };
    for (const hair of HAIR) {
      for (const eyes of LOOK_FIELDS.eyes.options) {
        const g = sculptCharacter(theme, 0xff0000, 0, false, { ...base, hair: hair.value, eyes: eyes.value, mouth: LOOK_FIELDS.mouth.options[(hair.value.length + eyes.value.length) % 6]!.value });
        expect(count(g)).toBeGreaterThan(0);
        releaseSculpt(g);
      }
    }
    expect(count(plain)).toBeGreaterThan(0);
    releaseSculpt(plain);
  });

  it('builds every service animal', () => {
    for (const p of PETS) {
      if (p.value === 'none') continue;
      const rig = buildPet(p.value, THEMES.classic, null);
      expect(rig.legs).toHaveLength(4);
      const box = new THREE.Box3().setFromObject(rig.root);
      expect(box.min.y).toBeGreaterThan(-0.1);
      expect(box.max.y).toBeGreaterThan(0.25);
      releaseSculpt(rig.root);
    }
  });
});

describe('service animals', () => {
  it('follow their player around the level', () => {
    const sim = arena();
    const p = sim.addPlayer(0, at(-3, 24));
    sim.setPet(0, 'dog');
    run(sim, 10);
    const pet = p.pet!;
    expect(pet.hidden).toBe(false);
    expect(flat(pet.pos, p.motor.state.pos)).toBeLessThan(3);
    // Walk forward (-Z) for 3 s.
    run(sim, 180, () => new Map([[0, { ...EMPTY_COMMAND, moveY: 1 }]]));
    expect(p.motor.state.pos.z).toBeLessThan(19);
    run(sim, 90);
    expect(flat(pet.pos, p.motor.state.pos)).toBeLessThan(3.2);
    sim.dispose();
  });

  it('catch up instantly when left far behind', () => {
    const sim = arena();
    const p = sim.addPlayer(0, at(-3, 24));
    sim.setPet(0, 'bear');
    run(sim, 5);
    p.motor.teleport(at(0, -20));
    run(sim, 2);
    expect(flat(p.pet!.pos, p.motor.state.pos)).toBeLessThan(4);
    sim.dispose();
  });

  it('revive their downed player, slower than a teammate, then rest', () => {
    const sim = arena();
    const p = sim.addPlayer(0, at(-3, 24));
    sim.setPet(0, 'camel');
    run(sim, 30);
    down(sim, p);
    const events = run(sim, Math.round(60 * (PET.reviveTime + 1.5)));
    const revived = events.find((e) => e.type === 'revived');
    expect(revived).toMatchObject({ slot: 0, by: PET_REVIVER_BASE });
    expect(p.health.state).toBe('up');
    expect(p.pet!.cooldown).toBeGreaterThan(PET.cooldown - 2);
    // Down again soon after: no second pet revive during the cooldown.
    run(sim, 60 * 3);
    p.health.grace = 0;
    down(sim, p);
    run(sim, 60 * 6);
    expect(p.health.state).toBe('downed');
    expect(p.health.reviver).toBe(-1);
    sim.dispose();
  });

  it('take no damage and block nothing', () => {
    const sim = arena();
    const p = sim.addPlayer(0, at(-3, 24));
    sim.setPet(0, 'alpaca');
    run(sim, 30);
    // A blast right on the pet: it has no health to lose and stays put.
    const pos = { ...p.pet!.pos };
    (sim as unknown as { explode(o: number, at: unknown): void }).explode(-1, pos);
    run(sim, 1);
    expect(p.pet!.hidden).toBe(false);
    expect(flat(p.pet!.pos, pos)).toBeLessThan(1);
    sim.dispose();
  });

  it('let a teammate take over the revive', () => {
    const sim = arena();
    const p = sim.addPlayer(0, at(-3, 24));
    const q = sim.addPlayer(1, at(-2, 24));
    sim.setPet(0, 'cat');
    run(sim, 30);
    down(sim, p);
    run(sim, 60);
    expect(p.health.reviver).toBe(PET_REVIVER_BASE);
    const events = run(sim, 60 * 3, () => new Map([[1, { ...EMPTY_COMMAND, actions: Act.Interact }]]));
    expect(events.find((e) => e.type === 'revived')).toMatchObject({ slot: 0, by: 1 });
    expect(q.stats.revives).toBe(1);
    sim.dispose();
  });

  it('hide while their player rides a vehicle or parachutes', () => {
    const sim = arena();
    const p = sim.addPlayer(0, at(-3, 24));
    sim.setPet(0, 'monkey');
    run(sim, 5);
    p.motor.teleport(at(-3, 24 - 0.5));
    p.motor.state.pos.y = 30;
    p.motor.chute = true;
    run(sim, 2);
    expect(p.pet!.hidden).toBe(true);
    sim.dispose();
  });
});

describe('healing bombs', () => {
  it('place a pickup beside each ammo crate', () => {
    const sim = arena();
    expect(sim.powerups).toHaveLength(1);
    const crate = sim.level!.ammoCrates[0]!;
    expect(flat(sim.powerups[0]!.pos, crate)).toBeLessThan(2.5);
    sim.dispose();
  });

  it('are picked up by walking over them (up to the max), and come back', () => {
    const sim = arena();
    const u = sim.powerups[0]!;
    const p = sim.addPlayer(0, { x: u.pos.x, y: u.pos.y + 0.05, z: u.pos.z });
    expect(p.healBombs).toBe(HEAL_BOMB.start);
    const ev = run(sim, 2);
    expect(ev.some((e) => e.type === 'powerup')).toBe(true);
    expect(p.healBombs).toBe(HEAL_BOMB.start + 1);
    expect(u.respawn).toBeGreaterThan(0);
    run(sim, Math.round(60 * (HEAL_BOMB.respawn + 0.1)));
    // Full: it stays there for someone else.
    expect(p.healBombs).toBe(HEAL_BOMB.max);
    expect(u.respawn).toBe(0);
    sim.dispose();
  });

  it('thrown with Tactical, burst into a cloud that heals friends fast', () => {
    const sim = arena();
    const p = sim.addPlayer(0, at(-3, 24));
    const q = sim.addPlayer(1, at(-1.5, 24));
    run(sim, 5);
    p.motor.state.pitch = -1.3; // at our feet
    q.health.hp = 20;
    p.health.hp = 30;
    const ev = run(sim, 2, (t) => new Map([[0, t === 0 ? { ...EMPTY_COMMAND, actions: Act.Tactical } : EMPTY_COMMAND]]));
    expect(ev.some((e) => e.type === 'healThrow')).toBe(true);
    expect(p.healBombs).toBe(HEAL_BOMB.start - 1);
    const more = run(sim, Math.round(60 * (HEAL_BOMB.fuse + 0.3)));
    expect(more.some((e) => e.type === 'healCloud')).toBe(true);
    expect(more.some((e) => e.type === 'explosion')).toBe(false);
    expect(sim.healClouds).toHaveLength(1);
    run(sim, 60);
    // Well past normal regen (which waits 4 s after a hit).
    expect(q.health.hp).toBeGreaterThan(50);
    expect(p.health.hp).toBeGreaterThan(60);
    run(sim, 60 * HEAL_BOMB.duration);
    expect(sim.healClouds).toHaveLength(0);
    sim.dispose();
  });

  it('pause the bleed-out of a downed friend inside', () => {
    const sim = arena();
    const p = sim.addPlayer(0, at(-3, 24));
    sim.addPlayer(1, at(5, 24));
    run(sim, 5);
    down(sim, p);
    const bleed = p.health.bleed;
    sim.healClouds.push({ id: 99, pos: { ...p.motor.state.pos }, radius: 4, left: 5, duration: 5, owner: 1, team: 0 });
    run(sim, 120);
    expect(p.health.bleed).toBeCloseTo(bleed, 1);
    sim.dispose();
  });

  it('only heal the thrower’s team in Battle', () => {
    const sim = new Sim({ level: greyboxLevel(), mode: 'battle', difficulty: 'veteran', seed: 2 });
    const a = sim.addPlayer(0, at(-3, 24), 0, undefined, false, 0);
    const b = sim.addPlayer(1, at(-2, 24), 0, undefined, false, 1);
    run(sim, 5);
    a.health.damage(70);
    b.health.damage(70);
    sim.healClouds.push({ id: 1, pos: { ...a.motor.state.pos }, radius: 4, left: 5, duration: 5, owner: 0, team: 0 });
    run(sim, 30);
    expect(a.health.hp).toBeGreaterThan(40);
    expect(b.health.hp).toBeCloseTo(30, 0);
    sim.dispose();
  });

  it('AI allies drop one at their feet when hurt', () => {
    const sim = arena();
    const p = sim.addPlayer(0, at(-3, 24));
    const ally = sim.addPlayer(1, at(3, 24), 0, undefined, true);
    const brain = new AllyBrain(1, 7);
    run(sim, 5);
    ally.health.hp = 25;
    const ev = run(sim, 90, () => new Map([[1, brain.command(sim, DT)]]));
    expect(ev.some((e) => e.type === 'healThrow' && e.slot === 1)).toBe(true);
    void p;
    sim.dispose();
  });
});
