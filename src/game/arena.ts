import type { DifficultyDef, EnemyDef } from '../content/enemies';
import type { SimEvent } from './events';

export const ARENA = {
  waves: 5,
  /** Seconds before wave 1, and between waves. */
  firstDelay: 6,
  breakTime: 10,
  /** Enemies alive at once; the rest of the wave arrives as reinforcements. */
  maxAlive: 12,
  /** Max squad size and seconds between squads arriving. */
  squadSize: 4,
  squadGap: 2.5,
} as const;

export type ArenaPhase = 'break' | 'fighting' | 'won' | 'failed';

/** What the arena needs from the sim. */
export interface ArenaHost {
  readonly difficulty: DifficultyDef;
  readonly playerCount: number;
  aliveEnemies(): number;
  /** Spawn one squad. Returns false if there was nowhere safe to spawn it. */
  spawnSquad(types: EnemyDef['id'][]): boolean;
  /** Wave cleared: revive, respawn and restock players. */
  endOfWave(): void;
  emit(e: SimEvent): void;
}

/** Enemies in a wave: more each wave, scaled by player count and difficulty; heavies from wave 3. */
export function waveComposition(wave: number, players: number, d: DifficultyDef): EnemyDef['id'][] {
  const scale = (0.6 + 0.2 * Math.max(1, players)) * d.countMult;
  const riflemen = Math.max(2, Math.round((3 + wave * 2) * scale));
  const heavies = wave >= 3 ? Math.max(1, Math.round((wave - 2) * (players >= 3 ? 1.5 : 1))) : 0;
  const out: EnemyDef['id'][] = new Array(riflemen).fill('rifleman');
  // Spread heavies through the wave instead of all at the start.
  for (let i = 0; i < heavies; i++) out.splice(Math.min(out.length, Math.round(((i + 1) * out.length) / (heavies + 1))), 0, 'heavy');
  return out;
}

/**
 * Wave survival on the greybox (the M3 test mode): clear five waves together.
 * Mission fails when every player is down or dead at the same time.
 */
export class Arena {
  wave = 0;
  readonly total = ARENA.waves;
  phase: ArenaPhase = 'break';
  /** Seconds left in the current break. */
  timer: number = ARENA.firstDelay;
  /** Mission clock, seconds. */
  time = 0;
  private queue: EnemyDef['id'][] = [];
  private spawnIn = 0;

  get remaining(): number {
    return this.queue.length;
  }

  step(dt: number, host: ArenaHost): void {
    if (this.phase === 'won' || this.phase === 'failed') return;
    this.time += dt;
    if (this.phase === 'break') {
      this.timer -= dt;
      if (this.timer > 0) return;
      this.wave++;
      this.phase = 'fighting';
      this.queue = waveComposition(this.wave, host.playerCount, host.difficulty);
      this.spawnIn = 0;
      host.emit({ type: 'wave', wave: this.wave, total: this.total, phase: 'incoming' });
    }
    const alive = host.aliveEnemies();
    this.spawnIn -= dt;
    if (this.queue.length > 0 && this.spawnIn <= 0 && alive < ARENA.maxAlive) {
      const n = Math.min(ARENA.squadSize, ARENA.maxAlive - alive, this.queue.length);
      if (host.spawnSquad(this.queue.slice(0, n))) this.queue.splice(0, n);
      this.spawnIn = ARENA.squadGap;
    }
    if (this.queue.length === 0 && alive === 0) {
      host.emit({ type: 'wave', wave: this.wave, total: this.total, phase: 'cleared' });
      host.endOfWave();
      if (this.wave >= this.total) {
        this.phase = 'won';
        host.emit({ type: 'missionEnd', won: true });
      } else {
        this.phase = 'break';
        this.timer = ARENA.breakTime;
      }
    }
  }

  fail(host: ArenaHost): void {
    if (this.phase === 'won' || this.phase === 'failed') return;
    this.phase = 'failed';
    host.emit({ type: 'missionEnd', won: false });
  }
}
