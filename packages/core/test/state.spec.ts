// game.state: typed values in the save data, in snapshots, with change events.
import { describe, expect, expectTypeOf, it } from 'vitest';
import { EventBus } from '../src/events';
import { WebPlatform } from '../src/platform';
import { SaveManager } from '../src/save/index';
import { GameState, type CounterKey, type StateChange, type SwitchKey } from '../src/state';
import { mapScene } from './map-helpers';

interface Values {
  coins: number;
  open: boolean;
  chapter: 'one' | 'two';
  party: readonly string[];
}

function setup(platform = new WebPlatform('com.test.state')) {
  const save = new SaveManager({
    config: { id: 'com.test.state' },
    platform,
    events: new EventBus<{ step: { step: number }; scene: { name: string } }>(),
    time: { dt: 1 / 60 },
  });
  const state = new GameState<Values>(save);
  save.onReplaced = () => state.refresh();
  const changes: StateChange<Record<string, never>>[] = [];
  state.events.on('change', (change) => changes.push(change as never));
  return { save, state, changes, platform };
}

describe('game.state', () => {
  it('reads, sets, counts and flips values, with defaults', () => {
    const { state } = setup();
    expect(state.get('coins')).toBeUndefined();
    expect(state.get('coins', 3)).toBe(3);
    state.define({ coins: 10, chapter: 'one' });
    expect(state.get('coins')).toBe(10);
    expect(state.has('coins')).toBe(false);
    expect(state.add('coins', 5)).toBe(15);
    expect(state.add('coins')).toBe(16);
    expect(state.is('open')).toBe(false);
    expect(state.toggle('open')).toBe(true);
    expect(state.is('open')).toBe(true);
    state.set('party', ['ann']);
    expect(state.entries()).toEqual({ coins: 16, open: true, party: ['ann'] });
    state.delete('coins');
    expect(state.get('coins')).toBe(10);
  });

  it('types names by the kind of their value', () => {
    expectTypeOf<CounterKey<Values>>().toEqualTypeOf<'coins'>();
    expectTypeOf<SwitchKey<Values>>().toEqualTypeOf<'open'>();
    const { state } = setup();
    // @ts-expect-error -- not a chapter
    state.set('chapter', 'three');
    // @ts-expect-error -- not a counter
    expect(() => state.add('chapter')).toThrow(/needs a number; it holds "three"/);
  });

  it('refuses what a save cannot hold, naming where it is', () => {
    const { state } = setup();
    expect(() => state.set('coins', NaN)).toThrow(/cannot keep coins = NaN/);
    expect(() => state.set('party', [new Map() as never])).toThrow(/party\[0\] = Map/);
    expect(() => state.set('party', undefined as never)).not.toThrow();
  });

  it('emits a change once per real change', () => {
    const { state, changes } = setup();
    const seen: unknown[] = [];
    const off = state.watch('coins', (value, { previous }) => seen.push([previous, value]));
    state.define({ coins: 0 });
    state.set('coins', 0); // equal to the default
    state.set('coins', 2);
    state.set('coins', 2);
    off();
    state.set('coins', 3);
    expect(seen).toEqual([[0, 2]]);
    expect(changes.map((c) => [c.key, c.value, c.cause])).toEqual([
      ['coins', 2, 'set'],
      ['coins', 3, 'set'],
    ]);
  });

  it('is part of the save: saved, loaded with events, cleared by a new game', async () => {
    const { save, state, changes, platform } = setup();
    save.data.gold = 7;
    state.set('coins', 4);
    await save.save(1, { thumbnail: false });
    state.set('coins', 9);
    changes.length = 0;
    await save.load(1);
    expect(state.get('coins')).toBe(4);
    expect(save.data.gold).toBe(7);
    expect(changes).toEqual([{ key: 'coins', value: 4, previous: 9, cause: 'load' }]);
    save.reset({ gold: 0 });
    expect(state.get('coins')).toBeUndefined();
    expect(changes.at(-1)).toMatchObject({ key: 'coins', value: undefined, cause: 'load' });

    // Another session reads the same file.
    const later = setup(platform);
    await later.save.load(1);
    expect(later.state.get('coins')).toBe(4);
  });

  it('loads saves written before it existed', async () => {
    const { save, state, platform } = setup();
    const old = { version: 1, meta: { date: 1, playTime: 0 }, data: { gold: 12, state: 'mine' } };
    await platform.files.write('saves/2.sav', new TextEncoder().encode(JSON.stringify(old)));
    state.define({ coins: 1 });
    await save.load(2);
    expect(save.data).toEqual({ gold: 12, state: 'mine' });
    expect(state.get('coins')).toBe(1);
    expect(state.entries()).toEqual({});
  });

  it('keeps scopes apart in one store', () => {
    const { state, changes } = setup();
    const quests = state.scope<Record<string, 'active' | 'done'>>('quest');
    const seen: unknown[] = [];
    quests.watch('cat', (value, change) => seen.push([value, change.key]));
    quests.set('cat', 'active');
    state.set('coins', 1);
    expect(quests.entries()).toEqual({ cat: 'active' });
    expect(state.entries()).toEqual({ 'quest:cat': 'active', coins: 1 });
    expect(seen).toEqual([['active', 'cat']]);
    expect(changes[0]!.key).toBe('quest:cat');
  });

  it('rewinds with scene snapshots, also once written to JSON', () => {
    const scene = mapScene();
    const { state } = scene.game;
    const empty = scene.snapshot();
    state.set('lever', true);
    state.set('count', 1);
    const before = scene.snapshot();
    const text = JSON.stringify({ ...before, memory: undefined });
    state.add('count', 4);
    state.delete('lever');
    const seen: unknown[] = [];
    state.events.on('change', (c) => seen.push([c.key, c.value, c.cause]));
    scene.restore(before);
    expect(state.entries()).toEqual({ lever: true, count: 1 });
    expect(seen).toEqual([
      ['count', 1, 'restore'],
      ['lever', true, 'restore'],
    ]);
    state.set('count', 8);
    scene.restore(JSON.parse(text));
    expect(state.get('count')).toBe(1);
    // A snapshot from before the first value clears them.
    scene.restore(empty);
    expect(state.entries()).toEqual({});
  });

  it('stays as it is for rooms brought back and for old snapshots', () => {
    const scene = mapScene();
    const { state } = scene.game;
    const room = scene.snapshot();
    state.set('boss-beaten', true);
    scene.restore(room, { state: false });
    expect(state.is('boss-beaten')).toBe(true);
    scene.restore({ ...room, state: undefined });
    expect(state.is('boss-beaten')).toBe(true);
  });
});
