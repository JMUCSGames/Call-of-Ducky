import type { MissionDef } from '../../game/mission/types';
import { PROVING_GROUND } from './provingGround';
import { TWO_DOORS } from './twoDoors';

/** Campaign missions in play order (PLAN.md §6 build order: 1 → 5 → ...). */
export const MISSION_DEFS: MissionDef[] = [PROVING_GROUND, TWO_DOORS];
