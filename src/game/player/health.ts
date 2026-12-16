/** Player health, downed and revive tuning (PLAN.md §5). */
export const HEALTH = {
  max: 100,
  /** Seconds without damage before health starts coming back. */
  regenDelay: 4,
  /** Health per second while regenerating. */
  regenRate: 35,
  reviveTime: 2.5,
  /** How close a teammate must be to revive. */
  reviveRange: 1.8,
  revivedHealth: 40,
  /** Damage taken while downed eats into the bleed-out timer (seconds per point). */
  downedDamageToBleed: 0.12,
  /** Brief protection right after being revived or respawned. */
  graceTime: 1.5,
} as const;

export type LifeState = 'up' | 'downed' | 'dead';

/**
 * One player's health. Up → (0 HP) downed → (bleed-out runs out) dead.
 * A teammate holding Interact revives a downed player; dead players come back
 * at the next wave.
 */
export class Health {
  hp: number = HEALTH.max;
  state: LifeState = 'up';
  sinceDamage = 99;
  /** Bleed-out seconds left while downed, and the starting amount. */
  bleed = 0;
  bleedTotal = 1;
  /** Revive progress 0..1 and who is doing it (-1 = nobody). */
  revive = 0;
  reviver = -1;
  grace = 0;

  constructor(
    /** Seconds a downed player lasts (set by the sim from difficulty and player count). */
    public bleedOut: number,
  ) {}

  /** Returns what happened: nothing, went down, or died. */
  damage(amount: number): 'hurt' | 'downed' | 'died' | 'none' {
    if (this.state === 'dead' || this.grace > 0 || amount <= 0) return 'none';
    this.sinceDamage = 0;
    if (this.state === 'downed') {
      this.bleed -= amount * HEALTH.downedDamageToBleed;
      if (this.bleed > 0) return 'hurt';
      this.kill();
      return 'died';
    }
    this.hp -= amount;
    if (this.hp > 0) return 'hurt';
    this.hp = 0;
    this.state = 'downed';
    this.bleed = this.bleedTotal = this.bleedOut;
    this.revive = 0;
    this.reviver = -1;
    return 'downed';
  }

  /** Regenerate or bleed out. Returns true if the player just died. */
  step(dt: number): boolean {
    this.grace = Math.max(0, this.grace - dt);
    this.sinceDamage += dt;
    if (this.state === 'up') {
      if (this.sinceDamage >= HEALTH.regenDelay) this.hp = Math.min(HEALTH.max, this.hp + HEALTH.regenRate * dt);
      return false;
    }
    // The clock stops while someone is reviving you.
    if (this.state === 'downed' && this.reviver < 0) {
      this.bleed -= dt;
      if (this.bleed <= 0) {
        this.kill();
        return true;
      }
    }
    return false;
  }

  /** Advance a revive by `reviver`. Returns true when it completes. */
  progressRevive(reviver: number, dt: number): boolean {
    if (this.state !== 'downed') return false;
    if (this.reviver !== reviver) this.revive = 0;
    this.reviver = reviver;
    this.revive += dt / HEALTH.reviveTime;
    if (this.revive < 1) return false;
    this.state = 'up';
    this.hp = HEALTH.revivedHealth;
    this.sinceDamage = 0;
    this.grace = HEALTH.graceTime;
    this.revive = 0;
    this.reviver = -1;
    return true;
  }

  /** The reviver let go or moved away: progress is lost. */
  cancelRevive(): void {
    this.revive = 0;
    this.reviver = -1;
  }

  respawn(): void {
    this.state = 'up';
    this.hp = HEALTH.max;
    this.sinceDamage = 99;
    this.grace = HEALTH.graceTime;
    this.cancelRevive();
  }

  private kill(): void {
    this.state = 'dead';
    this.hp = 0;
    this.bleed = 0;
    this.cancelRevive();
  }
}
