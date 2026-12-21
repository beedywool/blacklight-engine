// GameObject.matchVersion and matchCacheable: what code that keeps `is()` answers relies on.
import { describe, expect, it } from 'vitest';
import { GameObject } from '../src/objects/game-object';
import { stamp } from '../src/registry';
import { testScene } from './helpers';

class Walker extends GameObject {}
class Shapeshifter extends GameObject {
  form = 'cat';
  override is(what: string | (abstract new (...args: never[]) => GameObject)): boolean {
    return what === this.form || super.is(what as string);
  }
}

describe('GameObject.matchVersion', () => {
  it('changes when a tag comes or goes, and when a class is named', () => {
    const walker = testScene().spawn(Walker);
    let version = GameObject.matchVersion;
    const changed = () => {
      const now = GameObject.matchVersion;
      const result = now !== version;
      version = now;
      return result;
    };
    walker.tags.add('red');
    expect(changed()).toBe(true);
    walker.tags.add('red');
    expect(changed()).toBe(false);
    walker.tags.delete('blue');
    expect(changed()).toBe(false);
    walker.tags.delete('red');
    expect(changed()).toBe(true);
    walker.tags.add('a');
    changed();
    walker.tags.clear();
    expect(changed()).toBe(true);
    stamp(Walker, 'Strider', 'objects/strider');
    expect(changed()).toBe(true);
    expect(walker.is('Strider')).toBe(true);
  });

  it('does not change when objects only move', () => {
    const walker = testScene().spawn(Walker);
    const version = GameObject.matchVersion;
    walker.x += 10;
    walker.destroy();
    expect(GameObject.matchVersion).toBe(version);
  });
});

describe('GameObject.matchCacheable', () => {
  it('is false for an object that answers is() its own way', () => {
    const scene = testScene();
    expect(scene.spawn(Walker).matchCacheable).toBe(true);
    const shifter = scene.spawn(Shapeshifter);
    expect(shifter.matchCacheable).toBe(false);
    const version = GameObject.matchVersion;
    shifter.form = 'dog';
    expect(shifter.is('dog')).toBe(true);
    expect(GameObject.matchVersion).toBe(version);
  });
});
