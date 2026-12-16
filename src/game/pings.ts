import type { Vec3 } from './player/motor';

export const PING = {
  /** Each player keeps their most recent pings; older ones drop off. */
  maxPerPlayer: 2,
  locationTtl: 12,
  enemyTtl: 8,
  range: 120,
  /** Pinging near (not exactly on) an enemy still marks it, within this angle. */
  enemyConeDeg: 6,
} as const;

export interface Ping {
  id: number;
  slot: number;
  kind: 'enemy' | 'location';
  pos: Vec3;
  /** Enemy id for enemy pings (the marker follows them), else -1. */
  enemy: number;
  ttl: number;
}

/**
 * World markers (PLAN.md §5): D-pad up marks an enemy or a spot, shown in every
 * viewport in the pinger's color. Pinging the same thing again removes it.
 */
export class Pings {
  readonly list: Ping[] = [];
  private nextId = 1;

  /** Returns the new ping, or null if this toggled an existing one off. */
  add(slot: number, kind: Ping['kind'], pos: Vec3, enemy = -1): Ping | null {
    const same = this.list.findIndex(
      (p) => p.slot === slot && p.kind === kind && (kind === 'enemy' ? p.enemy === enemy : Math.hypot(p.pos.x - pos.x, p.pos.y - pos.y, p.pos.z - pos.z) < 2),
    );
    if (same >= 0) {
      this.list.splice(same, 1);
      return null;
    }
    // An enemy already marked by someone else just gets refreshed under the new pinger.
    if (kind === 'enemy') {
      const other = this.list.findIndex((p) => p.kind === 'enemy' && p.enemy === enemy);
      if (other >= 0) this.list.splice(other, 1);
    }
    const mine = this.list.filter((p) => p.slot === slot);
    if (mine.length >= PING.maxPerPlayer) this.list.splice(this.list.indexOf(mine[0]!), 1);
    const ping: Ping = { id: this.nextId++, slot, kind, pos: { ...pos }, enemy, ttl: kind === 'enemy' ? PING.enemyTtl : PING.locationTtl };
    this.list.push(ping);
    return ping;
  }

  /** Age pings; enemy pings follow their enemy and vanish when it dies. */
  step(dt: number, enemyPos: (id: number) => Vec3 | null): void {
    for (let i = this.list.length - 1; i >= 0; i--) {
      const p = this.list[i]!;
      p.ttl -= dt;
      if (p.kind === 'enemy') {
        const at = enemyPos(p.enemy);
        if (at) p.pos = { x: at.x, y: at.y, z: at.z };
        else p.ttl = 0;
      }
      if (p.ttl <= 0) this.list.splice(i, 1);
    }
  }

  clear(): void {
    this.list.length = 0;
  }
}
