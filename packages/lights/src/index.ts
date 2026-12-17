export { AmbientLight, Light, PointLight, SpotLight, type FlickerOptions } from './light';
export { Lighting, lighting, type LightingOptions, type LightingStats } from './lighting';
export {
  DayCycle,
  DayNight,
  type DayMoment,
  type DefaultMoment,
  type MomentEvent,
} from './day-night';
export { NormalMap, normalMap, type NormalMapOptions } from './normal-map';
export { setCastsShadow, type CasterChoice } from './casters';
export {
  detectLightQuality,
  LIGHT_BUDGETS,
  type LightBudget,
  type LightDevice,
  type LightQuality,
} from './quality';
export { visibilityPolygon, type Edge, type LightPoint } from './geometry';
