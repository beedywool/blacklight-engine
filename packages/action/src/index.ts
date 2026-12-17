export {
  defineAttacks,
  type AttackDefinition,
  type CancelWindow,
  type FrameWindow,
  type HitEffect,
  type HitWindow,
  type Shape,
} from './data';
export { Combat, combat, type Hit } from './combat';
export {
  Fighter,
  fighter,
  type FighterOptions,
  type FighterSpec,
  type HurtListener,
} from './fighter';
export {
  Projectile,
  projectile,
  type Motion,
  type ProjectileEnd,
  type ProjectileOptions,
} from './projectile';
export { patterns, type Pattern, type PatternShot } from './patterns';
export { prewarm, shoot, type ShootOptions, type ShotClass, type ShotSpec } from './shoot';
export {
  WaveSpawner,
  defineWaves,
  type SpawnPlace,
  type Wave,
  type WaveGroup,
  type WaveInfo,
  type WaveSet,
} from './waves';
