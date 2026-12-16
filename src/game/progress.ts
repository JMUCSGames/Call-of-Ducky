import type { DifficultyId } from '../content/enemies';

const KEY = 'call-of-ducky.progress.v1';
export const DIFFICULTY_ORDER: DifficultyId[] = ['recruit', 'veteran', 'hardmode'];

interface Saved {
  /** Mission id → difficulties cleared. */
  cleared: Record<string, DifficultyId[]>;
  /** Mission id → best clear time in seconds. */
  best: Record<string, number>;
}

/**
 * Stars and best times in localStorage (PLAN.md §9). One star per difficulty
 * tier cleared (§6). Quietly does nothing where storage is unavailable.
 */
export class Progress {
  private data: Saved = { cleared: {}, best: {} };

  constructor(private readonly storage: Pick<Storage, 'getItem' | 'setItem'> | null = safeStorage()) {
    try {
      const raw = this.storage?.getItem(KEY);
      if (raw) this.data = { cleared: {}, best: {}, ...JSON.parse(raw) };
    } catch {
      // Corrupt save: start fresh.
    }
  }

  stars(mission: string): number {
    return this.data.cleared[mission]?.length ?? 0;
  }

  /** "★★☆" */
  starText(mission: string): string {
    const n = this.stars(mission);
    return '★'.repeat(n) + '☆'.repeat(DIFFICULTY_ORDER.length - n);
  }

  best(mission: string): number | undefined {
    return this.data.best[mission];
  }

  /** Record a clear. Returns true if it earned a new star. */
  clear(mission: string, difficulty: DifficultyId, seconds: number): boolean {
    const list = (this.data.cleared[mission] ??= []);
    const fresh = !list.includes(difficulty);
    if (fresh) list.push(difficulty);
    const best = this.data.best[mission];
    if (best === undefined || seconds < best) this.data.best[mission] = seconds;
    try {
      this.storage?.setItem(KEY, JSON.stringify(this.data));
    } catch {
      // Full or blocked storage: progress lasts for this session only.
    }
    return fresh;
  }
}

function safeStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

export function formatTime(seconds: number): string {
  const t = Math.round(seconds);
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
}
