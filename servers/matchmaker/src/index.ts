export {
  defineMatchmaker,
  type LimitsConfig,
  type MatchmakerConfig,
  type MatchWeights,
  type ModeConfig,
  type Widening,
  type WideningPoint,
} from './config';
export {
  MatchmakerHub,
  type Connection,
  type HubOptions,
  type ModeStats,
  type PeerHandle,
  type PlayerClaim,
  type RatedResult,
} from './hub';
export { PRESETS, type PresetName } from './presets';
export type { Candidate, CandidateParty, MatchRule, RatedMatch, RatingRule } from './rules';
export { startMatchmaker, type MatchmakerOptions, type MatchmakerServer } from './server';
export {
  simulate,
  type Population,
  type SimulateOptions,
  type SimulationReport,
  type Spread,
} from './simulate';
