/**
 * Keeps enemies from acting as a mob (PLAN.md §5): only a few may shoot at once,
 * one per squad flanks, grenades share a cooldown, and two enemies never pick
 * the same cover spot.
 */
export class SquadCoordinator {
  private readonly attackers = new Set<number>();
  private readonly coverOwner = new Map<number, number>();
  private readonly flankers = new Map<number, number>();
  /** Seconds until the next enemy grenade is allowed. */
  private grenadeIn: number;

  constructor(
    /** Enemies allowed to fire at the same time (heavies don't count). */
    public maxAttackers: number,
    private readonly grenadeCooldown: number,
  ) {
    this.grenadeIn = grenadeCooldown * 0.5;
  }

  step(dt: number): void {
    this.grenadeIn -= dt;
  }

  get attackerCount(): number {
    return this.attackers.size;
  }

  /** Ask to start a burst. Returns false if enough enemies are already firing. */
  requestAttack(id: number): boolean {
    if (this.attackers.has(id)) return true;
    if (this.attackers.size >= this.maxAttackers) return false;
    this.attackers.add(id);
    return true;
  }

  releaseAttack(id: number): void {
    this.attackers.delete(id);
  }

  coverOwnerOf(cover: number): number | undefined {
    return this.coverOwner.get(cover);
  }

  reserveCover(cover: number, id: number): void {
    this.releaseCover(id);
    this.coverOwner.set(cover, id);
  }

  releaseCover(id: number): void {
    for (const [c, owner] of this.coverOwner) if (owner === id) this.coverOwner.delete(c);
  }

  /** One flanker per squad at a time. */
  tryFlank(squad: number, id: number): boolean {
    const cur = this.flankers.get(squad);
    if (cur !== undefined && cur !== id) return false;
    this.flankers.set(squad, id);
    return true;
  }

  endFlank(squad: number, id: number): void {
    if (this.flankers.get(squad) === id) this.flankers.delete(squad);
  }

  tryGrenade(): boolean {
    if (this.grenadeIn > 0) return false;
    this.grenadeIn = this.grenadeCooldown;
    return true;
  }

  /** An enemy died or despawned: free everything it held. */
  remove(id: number, squad: number): void {
    this.releaseAttack(id);
    this.releaseCover(id);
    this.endFlank(squad, id);
  }
}
