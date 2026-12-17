// Draw a wall with the pointer to lead the fluid into the cup. `quality: 'simple'` shows the
// particles one by one; `viscosity: 10` pours honey.
import { Graphics, Scene, Text, type Rect } from '@blacklight/core';
import { ParticleFluid } from '@blacklight/physics/water';

const CUP: Rect = { x: 900, y: 480, width: 200, height: 170 };
const FULL = 120;

export default class Example extends Scene {
  fluid!: ParticleFluid;
  score!: Text;

  override create() {
    const wall = (x: number, y: number, width: number, height: number) => {
      const block = this.spawn(Graphics, { x, y, hitbox: { type: 'box', width, height } });
      block.draw.rect(0, 0, width, height).fill(0x5c5c5c);
      block.collision.solid = true;
    };
    wall(CUP.x - 20, CUP.y, 20, CUP.height + 20);
    wall(CUP.x + CUP.width, CUP.y, 20, CUP.height + 20);
    wall(CUP.x, CUP.y + CUP.height, CUP.width, 20);
    this.ramp(220, 300);
    this.ramp(430, 385);
    this.ramp(640, 470);
    this.fluid = this.spawn(ParticleFluid, {
      options: { max: 400, spacing: 12, color: 0x4a7fb0, viscosity: 1 },
    });
    this.score = this.spawn(Text, { x: 1000, y: 430, style: { fill: 0xbdbdbd } });
  }

  ramp(x: number, y: number) {
    const points: [number, number][] = [
      [0, 0],
      [230, 60],
      [230, 84],
      [0, 24],
    ];
    const ramp = this.spawn(Graphics, { x, y, hitbox: { type: 'polygon', points } });
    ramp.draw.poly(points.flat()).fill(0x5c5c5c);
    ramp.collision.solid = true;
  }

  override update() {
    const inside = this.fluid.countIn(CUP);
    if (inside < FULL) this.fluid.pour({ x: 280, y: 60, count: 3, velocity: { x: 0, y: 240 } });
    this.score.text = inside < FULL ? `${Math.floor((inside / FULL) * 100)} %` : 'Full';
    if (this.pointer.down && this.steps % 3 === 0) {
      const { x, y } = this.pointer;
      const dot = this.spawn(Graphics, { x, y, hitbox: { type: 'circle', radius: 16 } });
      dot.draw.circle(0, 0, 16).fill(0xf2f2f2);
      dot.collision.solid = true;
    }
  }
}
