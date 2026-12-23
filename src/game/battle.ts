import type { LifeState } from './player/health';

export const BATTLE = {
  /** Players per team; empty places are played by AI. */
  teamSize: 4,
  /** Drop height above each team's start point, meters. */
  dropHeight: 26,
  /** Ring the team lands in around its start point. */
  dropSpread: 4,
  /** Down → out of the fight; this long after one team is out, the round ends. */
  endDelay: 0.5,
} as const;

/** Team names and colors (teams are told apart by color first, PLAN.md §8). */
export const TEAMS = [
  { name: 'Blue', color: '#3d8bff' },
  { name: 'Orange', color: '#ff7a1f' },
] as const;

export type BattlePhase = 'fighting' | 'over';

export interface BattleMember {
  team: number;
  state: LifeState;
}

/**
 * Two-team elimination (Battle mode): both teams drop in at their own start,
 * and a team is out when nobody on it is still up (downed players need an up
 * teammate to revive them). Last team standing wins; both out at once is a draw.
 */
export class Battle {
  phase: BattlePhase = 'fighting';
  /** Winning team, or -1 for a draw (set when the round is over). */
  winner = -1;
  time = 0;
  private outFor = 0;

  step(dt: number, members: Iterable<BattleMember>): void {
    if (this.phase === 'over') return;
    this.time += dt;
    const up = [0, 0];
    const any = [0, 0];
    for (const m of members) {
      if (m.team < 0 || m.team > 1) continue;
      any[m.team]!++;
      if (m.state === 'up') up[m.team]!++;
    }
    const out = [any[0]! > 0 && up[0] === 0, any[1]! > 0 && up[1] === 0];
    if (!out[0] && !out[1]) {
      this.outFor = 0;
      return;
    }
    // A short grace so a team wiped in the same exchange of fire counts as a draw.
    this.outFor += dt;
    if (this.outFor < BATTLE_END_DELAY) return;
    this.phase = 'over';
    this.winner = out[0] && out[1] ? -1 : out[0] ? 1 : 0;
  }

  /** Members still up, per team (HUD). */
  static alive(members: Iterable<BattleMember>): [number, number] {
    const up: [number, number] = [0, 0];
    for (const m of members) if (m.state === 'up' && (m.team === 0 || m.team === 1)) up[m.team]++;
    return up;
  }
}

const BATTLE_END_DELAY = BATTLE.endDelay;
