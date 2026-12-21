import type { MissionDef } from '../../game/mission/types';
import { EYE_IN_THE_SKY } from './eyeInTheSky';
import { LONG_SHOT } from './longShot';
import { PROVING_GROUND } from './provingGround';
import { TWIN_LOCKS } from './twinLocks';
import { TWO_DOORS } from './twoDoors';
import { UPLINK } from './uplink';

/** Campaign missions in play order (PLAN.md §6 build order: 1 → 5 → 2 → 3, then the rest). */
export const MISSION_DEFS: MissionDef[] = [PROVING_GROUND, TWO_DOORS, EYE_IN_THE_SKY, TWIN_LOCKS, LONG_SHOT, UPLINK];
