import { beforeAll, describe, expect, it } from 'vitest';
import { FRAG, WEAPONS, ZOOM_SCREEN_SPEED, zoomedLook, type Loadout } from '../src/content/weapons';
import { MOUNTED_GUNS } from '../src/content/vehicles';
import { Rng } from '../src/core/rng';
import { ASSIST, findAssistTarget, frictionScale } from '../src/game/aimAssist';
import { Sim } from '../src/game/sim';
import { damageAt, explosionDamage, spreadDir, viewDir } from '../src/game/weapons/ballistics';
import { Act, type PlayerCommand } from '../src/input/command';
import { RAPIER, initPhysics } from '../src/world/physics';

const DT = 1 / 60;
const idle: PlayerCommand = { moveX: 0, moveY: 0, yawDelta: 0, pitchDelta: 0, actions: 0, adsLook: 1, aimAssist: 0 };

beforeAll(async () => {
  await initPhysics();
});

/** Flat floor, one player at the origin facing -Z, one dummy straight ahead. */
function range(dummyZ = -10, loadout: Loadout = ['rifle', 'pistol', 'sniper']) {
  const sim = new Sim({ dummies: [{ pos: { x: 0, y: 0, z: dummyZ } }] });
  sim.world.createCollider(RAPIER.ColliderDesc.cuboid(50, 0.5, 50).setTranslation(0, -0.5, 0));
  const p = sim.addPlayer(0, { x: 0, y: 0.05, z: 0 }, 0, loadout);
  const run = (cmd: PlayerCommand, ticks = 1) => {
    const events = [];
    for (let i = 0; i < ticks; i++) {
      sim.step(DT, new Map([[0, cmd]]));
      events.push(...sim.events);
    }
    return events;
  };
  run(idle, 20); // settle on the floor
  // Aim at the dummy's chest.
  const eyeY = p.motor.state.pos.y + p.motor.state.eyeHeight;
  p.motor.state.pitch = Math.atan2(1.15 - eyeY, -dummyZ);
  return { sim, p, run, dummy: sim.dummies[0]! };
}

describe('ballistics', () => {
  it('viewDir faces -Z at yaw 0', () => {
    const d = viewDir(0, 0);
    expect(d.z).toBeCloseTo(-1);
  });
  it('spread stays inside the cone', () => {
    const rng = new Rng(3);
    for (let i = 0; i < 500; i++) {
      const d = spreadDir(0, 0, 2, rng);
      const angle = Math.acos(-d.z) * (180 / Math.PI);
      expect(angle).toBeLessThanOrEqual(2.01);
    }
  });
  it('damage falls off linearly', () => {
    const w = WEAPONS.rifle;
    expect(damageAt(10, w)).toBe(w.damage);
    expect(damageAt(500, w)).toBe(w.minDamage);
    expect(damageAt((w.falloffStart + w.falloffEnd) / 2, w)).toBeCloseTo((w.damage + w.minDamage) / 2);
  });
  it('explosion damage is full inside the inner radius and zero at the edge', () => {
    expect(explosionDamage(1, 7, 1.5, 160)).toBe(160);
    expect(explosionDamage(7, 7, 1.5, 160)).toBe(0);
  });
});

describe('firing', () => {
  it('hits and kills a dummy, then it respawns', () => {
    const { run, dummy } = range();
    const events = run({ ...idle, actions: Act.Fire | Act.Ads }, 60);
    expect(events.some((e) => e.type === 'hit')).toBe(true);
    expect(events.some((e) => e.type === 'hit' && e.kill)).toBe(true);
    expect(dummy.alive).toBe(false);
    run(idle, 60 * 3 + 5);
    expect(dummy.alive).toBe(true);
  });

  it('auto weapons respect fire rate', () => {
    const { run, p } = range(-60);
    const before = p.weapons.mag.mag;
    run({ ...idle, actions: Act.Fire }, 60); // one second
    const fired = before - p.weapons.mag.mag;
    expect(fired).toBeGreaterThanOrEqual(10);
    expect(fired).toBeLessThanOrEqual(11); // 650 rpm ≈ 10.8/s
  });

  it('semi-auto needs a new trigger pull per shot', () => {
    const { run, p } = range(-60, ['pistol', 'smg', 'shotgun']);
    run({ ...idle, actions: Act.Fire }, 60);
    expect(p.weapons.mag.mag).toBe(WEAPONS.pistol.magSize - 1);
  });

  it('shotgun fires all pellets per shot as one hit event', () => {
    const { run } = range(-4, ['shotgun', 'pistol', 'smg']);
    const events = run({ ...idle, actions: Act.Fire }, 1);
    expect(events.filter((e) => e.type === 'shot')).toHaveLength(WEAPONS.shotgun.pellets);
    expect(events.filter((e) => e.type === 'hit')).toHaveLength(1);
  });

  it('reloads from reserve, and auto-reloads when empty', () => {
    const { run, p } = range(-60, ['pistol', 'smg', 'shotgun']);
    for (let i = 0; i < WEAPONS.pistol.magSize; i++) {
      run({ ...idle, actions: Act.Fire }, 1);
      run(idle, 10);
    }
    expect(p.weapons.mag.mag).toBe(0);
    const events = run({ ...idle, actions: Act.Fire }, 1);
    expect(events.some((e) => e.type === 'dryFire')).toBe(true);
    expect(events.some((e) => e.type === 'reload' && e.empty)).toBe(true);
    run(idle, Math.ceil(WEAPONS.pistol.reloadEmptyTime * 60) + 1);
    expect(p.weapons.mag.mag).toBe(WEAPONS.pistol.magSize);
    expect(p.weapons.mag.reserve).toBe(WEAPONS.pistol.reserve - WEAPONS.pistol.magSize);
  });

  it('swap cycles through all three guns and keeps ammo per weapon', () => {
    const { run, p } = range(-60);
    run({ ...idle, actions: Act.Fire }, 10);
    const rifleMag = p.weapons.mag.mag;
    const seen: string[] = [];
    for (let i = 0; i < 3; i++) {
      run({ ...idle, actions: Act.Swap }, 1);
      seen.push(p.weapons.def.id);
      run(idle, 60);
    }
    expect(seen).toEqual(['pistol', 'sniper', 'rifle']);
    expect(p.weapons.mag.mag).toBe(rifleMag);
  });

  it('every default loadout has full auto, semi-auto and single shot', async () => {
    const { DEFAULT_LOADOUTS } = await import('../src/content/weapons');
    for (const l of DEFAULT_LOADOUTS) {
      const modes = new Set(l.map((id) => WEAPONS[id].fireMode));
      expect(modes.has('auto')).toBe(true);
      expect(modes.has('semi')).toBe(true);
      expect(modes.has('pump') || modes.has('bolt')).toBe(true);
    }
  });

  it('recoil kicks the aim up and recovers most of it', () => {
    const { run, p } = range(-60);
    const pitch0 = p.motor.state.pitch;
    run({ ...idle, actions: Act.Fire }, 20);
    expect(p.weapons.recoilPitch + p.motor.state.pitch).toBeGreaterThan(pitch0);
    run(idle, 60);
    expect(p.weapons.recoilPitch).toBeLessThan(0.001);
  });

  it('cannot fire while sprinting', () => {
    const { run, p } = range(-60);
    run({ ...idle, moveY: 1, actions: Act.SprintHold }, 30);
    expect(p.motor.state.sprinting).toBe(true);
    const mag = p.weapons.mag.mag;
    run({ ...idle, moveY: 1, actions: Act.SprintHold | Act.Fire }, 1);
    expect(p.weapons.mag.mag).toBe(mag); // the first tick only cancels sprint
  });

  it('ADS reaches full aim in adsTime', () => {
    const { run, p } = range();
    run({ ...idle, actions: Act.Ads }, Math.ceil(WEAPONS.rifle.adsTime * 60) + 1);
    expect(p.weapons.ads).toBe(1);
  });
});

describe('grenades', () => {
  it('a frag explodes after its fuse and damages nearby dummies', () => {
    const { run, dummy, p } = range(-6);
    p.motor.state.pitch = -0.3; // lob it short so it lands by the dummy
    run({ ...idle, actions: Act.Lethal }, 1);
    expect(p.weapons.grenades).toBe(FRAG.count - 1);
    const events = run(idle, Math.ceil(FRAG.fuse * 60) + 2);
    expect(events.some((e) => e.type === 'explosion')).toBe(true);
    expect(dummy.health).toBeLessThan(100);
  });
});

describe('aim assist', () => {
  it('finds a target near the crosshair and slows look', () => {
    const t = { center: { x: 0.3, y: 1.6, z: -10 } };
    const hit = findAssistTarget({ x: 0, y: 1.6, z: 0 }, 0, 0, [t], 0, () => true);
    expect(hit).not.toBeNull();
    expect(frictionScale(hit, 0)).toBeLessThan(1);
    expect(frictionScale(hit, 0)).toBeGreaterThanOrEqual(ASSIST.friction);
  });
  it('ignores targets outside the bubble or out of sight', () => {
    const t = { center: { x: 5, y: 1.6, z: -10 } };
    expect(findAssistTarget({ x: 0, y: 1.6, z: 0 }, 0, 0, [t], 0, () => true)).toBeNull();
    const near = { center: { x: 0.1, y: 1.6, z: -10 } };
    expect(findAssistTarget({ x: 0, y: 1.6, z: 0 }, 0, 0, [near], 0, () => false)).toBeNull();
  });
  it('is only applied when the command asks for it, and scales with the level', () => {
    const turned = (level: number) => {
      const r = range();
      r.run({ ...idle, yawDelta: 0.01, aimAssist: level }, 5);
      return Math.abs(r.p.motor.state.yaw);
    };
    const off = turned(0);
    const low = turned(0.5);
    const max = turned(2);
    expect(low).toBeLessThan(off);
    expect(max).toBeLessThan(low);
  });
});

describe('determinism', () => {
  it('same commands + seed → same result, with spread and recoil', () => {
    const go = () => {
      const { run, p, dummy } = range(-15);
      for (let i = 0; i < 300; i++) run({ ...idle, moveX: Math.sin(i / 30), actions: (i % 90 < 40 ? Act.Fire : 0) | (i === 150 ? Act.Lethal : 0) });
      return [p.motor.state.pos, p.motor.state.yaw, p.weapons.mag.mag, dummy.health, dummy.alive];
    };
    expect(go()).toEqual(go());
  });
});

describe('zoomed look speed', () => {
  it('never moves the crosshair across the screen faster zoomed than unzoomed', () => {
    const all = [...Object.values(WEAPONS), ...Object.values(MOUNTED_GUNS).map((g) => g.weapon)];
    for (const w of all) {
      const look = zoomedLook(w.adsZoom, w.adsLook);
      expect(look * w.adsZoom, w.id).toBeLessThanOrEqual(ZOOM_SCREEN_SPEED + 1e-9);
      expect(look, w.id).toBeLessThanOrEqual(w.adsLook);
    }
    // Scopes slow right down; low-zoom sights barely change.
    expect(zoomedLook(WEAPONS.longshot.adsZoom, WEAPONS.longshot.adsLook)).toBeLessThan(0.13);
    expect(zoomedLook(WEAPONS.rifle.adsZoom, WEAPONS.rifle.adsLook)).toBeGreaterThan(0.6);
  });
});
