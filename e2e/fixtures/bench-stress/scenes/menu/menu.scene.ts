import { Scene } from '@blacklight/core';

/** Opens the stress test named in the address: `?scene=objects` or `?scene=map`. */
export default class Menu extends Scene {
  override create() {
    const name = new URLSearchParams(location.search).get('scene');
    if (name) void this.goto(name as never);
  }
}
