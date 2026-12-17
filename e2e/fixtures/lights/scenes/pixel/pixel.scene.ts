import { lighting, PointLight, SpotLight, type LightingOptions } from '@blacklight/lights';
import { Graphics, Scene } from '@blacklight/core';
import { Box } from '../smooth/smooth.scene';

/** Pixel look: light in 4 steps on a grid of 4 scene pixels, so a screenshot shows the grid. */
export default class Pixel extends Scene {
  static lighting: LightingOptions = {
    look: 'pixel',
    ambient: 0x202020,
    steps: 4,
    pixelSize: 4,
    quality: 'high',
  };

  override create() {
    lighting(this);
    this.spawn(Graphics, { hitbox: 'none' }).draw.rect(-1000, -1000, 3000, 3000).fill(0xffffff);
    this.spawn(PointLight, { x: 320, y: 180, radius: 160, falloff: 1 });
    this.spawn(Box, { x: 400, y: 180 });
    this.spawn(SpotLight, { x: 60, y: 60, radius: 240, cone: 40, color: 0xffc040, rotation: 0.6 });
  }
}
