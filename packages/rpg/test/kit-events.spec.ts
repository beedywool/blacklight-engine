import { GameObject, GridMovement, type SceneSnapshot } from '@blacklight/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mapOf, startMap, type EventScript } from '../src/index';
import { Hero, at, play } from './kit-data';

const texts = (p: ReturnType<typeof play>) => p.windows.log;
afterEach(() => vi.restoreAllMocks());

describe('objects of the map', () => {
  it('shows a sign with the action, once per press', async () => {
    const p = play([
      { type: 'Sign', ...at(1, 2), properties: { text: 'Low Fen', speaker: 'Sign' } },
    ]);
    await p.press('ArrowDown');
    expect(p.cell()).toEqual({ column: 1, row: 1 });
    await p.press('KeyX');
    expect(texts(p)).toEqual(['Sign: Low Fen']);
    expect(p.map.busy).toBe(true);
    await p.walk('ArrowRight', 10);
    expect(p.cell()).toEqual({ column: 1, row: 1 });
    p.windows.close();
    await p.run(3);
    expect([p.map.busy, p.windows.blocked]).toEqual([false, false]);
  });

  it('opens a chest once in the game, and leaves it closed when the bag is full', async () => {
    const chest = {
      type: 'Chest',
      name: 'box',
      ...at(1, 2),
      properties: { item: 'tea', count: 2 },
    };
    const p = play([chest]);
    p.rpg.bag.add('tea', 2);
    await p.press('ArrowDown');
    await p.press('KeyX');
    expect(texts(p)).toEqual(['<bag-full>']);
    expect(p.map.event('box')!.done).toBe(false);
    p.rpg.bag.take('tea', 2);
    p.windows.close();
    await p.run(3);
    await p.press('KeyX');
    p.windows.close();
    await p.run(3);
    await p.press('KeyX');
    expect(texts(p)).toEqual(['<bag-full>', '<item>', '<empty>']);
    expect(p.rpg.bag.count('tea')).toBe(2);
    expect(p.scene.game.state.entries()).toMatchObject({ 'event:test/box': true });
  });

  it('goes through a door when the hero walks in, not when it arrives in one', async () => {
    const p = play([
      { type: 'Door', ...at(3, 1), properties: { to: 'cellar', spawn: 'stairs' } },
      { type: 'Spawn', name: 'start', ...at(3, 1) },
    ]);
    await p.run(20);
    expect(p.gone).toEqual([]);
    await p.walk('ArrowRight', 2);
    await p.walk('ArrowLeft', 2);
    expect(p.gone).toEqual([
      ['cellar', { spawn: 'stairs', facing: 'left' }, { transition: 'fade' }],
    ]);
    // Until the other map is there, nothing else happens.
    expect(p.map.busy).toBe(true);
  });

  it('keeps a locked door closed until the key is used', async () => {
    const p = play([
      {
        type: 'Door',
        name: 'gate',
        ...at(2, 1),
        properties: { to: 'cellar', key: 'key', takeKey: true, text: 'It is locked.' },
      },
    ]);
    await p.walk('ArrowRight', 10);
    expect(p.cell()).toEqual({ column: 1, row: 1 });
    await p.press('KeyX');
    p.windows.close();
    await p.run(3);
    p.rpg.bag.add('key');
    await p.press('KeyX');
    expect(texts(p)).toEqual(['It is locked.', '<unlocked>']);
    p.windows.close();
    await p.run(3);
    expect([p.rpg.bag.count('key'), p.map.event('gate')!.locked]).toEqual([0, false]);
    await p.walk('ArrowRight', 2);
    expect(p.gone[0]?.[0]).toBe('cellar');
  });

  it('moves the hero within the map when a door names no scene', async () => {
    const p = play([
      { type: 'Door', ...at(2, 1), properties: { spawn: 'far' } },
      { type: 'Door', ...at(8, 6), properties: { spawn: 'start' } },
      { type: 'Spawn', name: 'start', ...at(1, 1) },
      { type: 'Spawn', name: 'far', ...at(8, 6), properties: { facing: 'up' } },
    ]);
    await p.walk('ArrowRight', 2);
    await p.run(30);
    expect(p.cell()).toEqual({ column: 8, row: 6 });
    expect(p.map.hero!.behavior(GridMovement)!.facing).toBe('up');
    expect(p.map.busy).toBe(false);
  });

  it('hides and opens the way by conditions', async () => {
    const p = play([
      { type: 'Sign', ...at(2, 1), properties: { text: 'x', unless: 'open' } },
      { type: 'Sign', name: 'later', ...at(1, 2), properties: { text: 'y', if: 'open' } },
    ]);
    await p.walk('ArrowRight', 10);
    expect(p.cell().column).toBe(1);
    expect(p.map.event('later')!.visible).toBe(false);
    p.scene.game.state.set('open' as never, true as never);
    await p.run();
    expect(p.map.event('later')!.visible).toBe(true);
    await p.walk('ArrowRight', 3);
    expect(p.cell().column).toBe(2);
  });

  it('reports typos of the map when it starts', () => {
    const load = (object: object) => () => play([{ ...at(2, 2), ...object }]);
    expect(load({ type: 'Event', properties: { script: 'nop' } })).toThrow(/script/);
    expect(load({ type: 'Event' })).toThrow(/needs the property `script`/);
    expect(load({ type: 'Chest', properties: { item: 'te' } })).toThrow(/Did you mean "tea"/);
    expect(load({ type: 'Chest', properties: { money: '5' } })).toThrow(/must be a number/);
    expect(load({ type: 'Npc', properties: { movement: 'run' } })).toThrow(/wander, route/);
    expect(load({ type: 'Npc', properties: { movement: 'route' } })).toThrow(/route/);
    expect(() => play([], { params: { spawn: 'x' } })).toThrow(/Spawns: start/);
  });
});

describe('triggers', () => {
  const event = (trigger: string, more = {}) => ({
    type: 'Event',
    name: 'e',
    ...at(3, 1),
    properties: { script: 'main', trigger, ...more },
  });

  it('touch runs each time the hero walks in', async () => {
    const main = vi.fn();
    const p = play([event('touch')], { scripts: { main } });
    await p.walk('ArrowRight', 8);
    expect(main).toHaveBeenCalledTimes(1);
    await p.run(20);
    expect(main).toHaveBeenCalledTimes(1);
    await p.walk('ArrowLeft', 8);
    await p.walk('ArrowRight', 8);
    expect(main).toHaveBeenCalledTimes(2);
  });

  it('auto runs when its conditions come true, once ever with `once`', async () => {
    const main = vi.fn();
    const p = play([event('auto', { if: 'go', once: true })], { scripts: { main } });
    const go = (on: boolean) => p.scene.game.state.set('go' as never, on as never);
    await p.run(3);
    expect(main).not.toHaveBeenCalled();
    go(true);
    await p.run(5);
    go(false);
    await p.run(5);
    go(true);
    await p.run(5);
    expect(main).toHaveBeenCalledTimes(1);
  });

  it('parallel leaves the hero free and stops with its conditions', async () => {
    const ticks: number[] = [];
    const main: EventScript = async ({ wait }) => {
      for (let i = 0; ; i++) {
        ticks.push(i);
        await wait(50);
      }
    };
    const p = play([event('parallel', { unless: 'stop' })], { scripts: { main } });
    await p.walk('ArrowRight', 8);
    expect(p.cell().column).toBeGreaterThan(1);
    expect(ticks.length).toBeGreaterThan(2);
    p.scene.game.state.set('stop' as never, true as never);
    await p.run(5);
    const { length } = ticks;
    await p.run(20);
    expect(ticks).toHaveLength(length);
  });

  it('runs one blocking script at a time, in order', async () => {
    const p = play([]);
    const order: string[] = [];
    const script =
      (name: string): EventScript =>
      async ({ wait }) => {
        order.push(`${name} in`);
        await wait(50);
        order.push(`${name} out`);
      };
    const both = Promise.all([p.map.run(script('a')), p.map.run(script('b'))]);
    await p.run(20);
    await both;
    expect(order).toEqual(['a in', 'a out', 'b in', 'b out']);
  });
});

describe('helpers', () => {
  const run = async (script: EventScript, objects: Parameters<typeof play>[0] = []) => {
    const p = play(objects);
    let ended = false;
    void p.map.run(script).then(() => (ended = true));
    await p.run();
    return { ...p, ended: () => ended };
  };

  it('asks, and answers with the name picked', async () => {
    let answer = '';
    const p = await run(async ({ choose }) => {
      answer = await choose({ yes: 'Yes', no: 'No' }, { cancel: 'no' });
    });
    expect(texts(p)).toEqual(['? Yes/No']);
    p.windows.close(1);
    await p.run(2);
    expect(answer).toBe('no');
  });

  it('changes the party and the quests, with a message each', async () => {
    const p = await run(async ({ give, take, giveMoney, recruit, startQuest, advance, heal }) => {
      await give('potion', 2);
      expect(await take('potion', 9)).toBe(false);
      await take('potion', 1, { quiet: true });
      await giveMoney(-30);
      await recruit('tam', { level: 2 });
      await startQuest('bell');
      await advance('bell', 'give');
      await advance('bell');
      await heal({ quiet: true });
    });
    for (let i = 0; i < 8; i++) {
      p.windows.close();
      await p.run(2);
    }
    expect(texts(p)).toEqual(['<item>', '<money>', '<joined>', '<quest>', '<quest>', '<quest>']);
    expect(p.ended()).toBe(true);
    expect([p.rpg.bag.count('potion'), p.rpg.money]).toEqual([4, 120]);
    expect(p.rpg.quests.status('bell')).toBe('completed');
  });

  it('walks people around, and says when the way is closed', async () => {
    const results: unknown[] = [];
    const p = await run(
      async ({ move, face }) => {
        results.push(await move('guard', { column: 5, row: 3 }));
        results.push(await move('hero', 'right', 2));
        results.push(await move('hero', 'up', 5));
        face('guard', 'hero');
      },
      [{ type: 'Npc', name: 'guard', ...at(3, 3), properties: { speed: 10 } }],
    );
    await p.run(120);
    expect(results).toEqual([true, true, false]);
    const guard = p.map.event('guard')!;
    expect(guard.cell).toEqual({ column: 5, row: 3 });
    expect(guard.body.behavior(GridMovement)!.facing).toBe('up');
    expect(p.cell()).toEqual({ column: 3, row: 0 });
  });

  it('plays a battle and writes it back; a defeat leads to the game over scene', async () => {
    const lost = {
      outcome: 'lost',
      rewards: { experience: 0, money: 0, items: [] },
      party: [{ id: 'noor', hp: 0, mp: 0, statuses: [] }],
      itemsUsed: [],
    };
    const p = await run(async ({ startBattle, say }) => {
      await startBattle(['moth'], { canLose: true });
      await say('Again.');
      await startBattle(['moth']);
      await say('Never said');
    });
    p.rpg.configure({ ...p.rpg.config, gameOver: 'over' as never });
    p.windows.close(lost);
    await p.run(3);
    expect(p.rpg.party.member('noor').hp).toBe(1);
    p.windows.close();
    await p.run(3);
    p.windows.close(lost);
    await p.run(5);
    expect(texts(p)).toEqual(['battle', 'Again.', 'battle']);
    expect(p.gone[0]?.[0]).toBe('over');
  });

  it('goes on after an error in a script, and says which', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const p = await run(async ({ move }) => {
      await move('nobody', 'up');
    });
    await p.run(3);
    expect(String(error.mock.calls[0]?.[1])).toMatch(/Nobody is named "nobody"/);
    expect(p.map.busy).toBe(false);
  });
});

describe('a script and its scene', () => {
  it('never goes on once the scene has ended', async () => {
    const after = vi.fn();
    const p = play([]);
    void p.map.run(async ({ say }) => {
      await say('Wait for it');
      after();
    });
    await p.run(2);
    p.scene.dispose();
    p.windows.close();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(after).not.toHaveBeenCalled();
  });

  it('refuses to act when it waited for something else meanwhile', async () => {
    const p = play([]);
    let release = () => {};
    const outside = new Promise<void>((resolve) => (release = resolve));
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    void p.map.run(async ({ setFlag }) => {
      await outside;
      setFlag('late' as never);
    });
    await p.run();
    p.map.halt();
    release();
    await p.run(2);
    expect(p.scene.game.state.entries()).not.toHaveProperty('late');
    expect(error).not.toHaveBeenCalled();
  });

  it('waits while the scene has no steps', async () => {
    const after = vi.fn();
    const p = play([]);
    void p.map.run(async ({ wait }) => {
      await wait(10);
      after();
    });
    await p.run();
    const { length } = after.mock.calls;
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(after.mock.calls).toHaveLength(length);
    await p.run(3);
    expect(after).toHaveBeenCalledOnce();
  });

  it('stops on a snapshot; only what runs by itself starts again', async () => {
    const started: string[] = [];
    const intro: EventScript = async ({ say }) => {
      started.push('intro');
      await say('Intro');
    };
    const p = play(
      [{ type: 'Event', name: 'e', ...at(5, 5), properties: { script: 'intro', trigger: 'auto' } }],
      { scripts: { intro } },
    );
    await p.run(2);
    const during = p.scene.snapshot();
    p.windows.close();
    await p.run(3);
    const after = p.scene.snapshot();
    void p.map.run(async ({ say }) => {
      await say('By code');
      started.push('never');
    });
    await p.run(2);
    p.scene.restore(after);
    await p.run(3);
    expect([p.map.busy, p.windows.blocked, started]).toEqual([false, false, ['intro']]);
    p.scene.restore(during);
    await p.run(3);
    expect(started).toEqual(['intro', 'intro']);
    expect(p.map.busy).toBe(true);
  });

  it('keeps chests, people and the hero through a snapshot, re-created ones included', async () => {
    const p = play([
      { type: 'Chest', name: 'box', ...at(1, 2), properties: { item: 'tea' } },
      { type: 'Npc', name: 'guard', ...at(6, 6), properties: { text: 'Hm' } },
    ]);
    await p.run(2);
    const before: SceneSnapshot = p.scene.snapshot();
    await p.press('ArrowDown');
    await p.press('KeyX');
    p.windows.close();
    await p.run(3);
    p.map.event('guard')!.destroy();
    expect(p.map.event('box')!.done).toBe(true);
    p.scene.restore(before);
    await p.run();
    expect([p.map.event('box')!.done, p.rpg.bag.count('tea')]).toEqual([false, 0]);
    const guard = p.map.event('guard')!;
    expect([guard.cell, guard.trigger, !!guard.behavior(GridMovement)]).toEqual([
      { column: 6, row: 6 },
      'interact',
      true,
    ]);
  });

  it('hands over to the new scene on hot reload', async () => {
    const p = play([{ type: 'Npc', name: 'guard', ...at(2, 1), properties: { text: 'Hm' } }]);
    await p.walk('ArrowDown', 8);
    const saved = JSON.parse(JSON.stringify({ ...p.scene.snapshot(), memory: undefined }));
    const { cell } = p;
    const next = play([{ type: 'Npc', name: 'guard', ...at(2, 1), properties: { text: 'New' } }]);
    next.scene.restore(saved);
    await next.run();
    expect(next.cell()).toEqual(cell());
    expect(mapOf(next.scene)).toBe(next.map);
    expect(next.map.busy).toBe(false);
  });
});

describe('saves', () => {
  it('remembers the place, and resumes there when a save is loaded', async () => {
    const p = play([]);
    await p.walk('ArrowRight', 8);
    const { column, row } = p.cell();
    expect(p.rpg.store.get('place')).toEqual({ map: 'test', column, row, facing: 'right' });
    p.scene.game.save.events.emit('loaded', {} as never);
    expect(p.gone).toEqual([
      ['test', { spawn: { column, row }, facing: 'right' }, { transition: 'fade' }],
    ]);
    // The old map must not write over the loaded state while it fades.
    p.rpg.store.delete('place');
    await p.run(5);
    expect(p.rpg.store.get('place')).toBeUndefined();
  });
});

describe('people', () => {
  const steps = async (p: ReturnType<typeof play>, n: number) => {
    const cells = new Set<string>();
    for (let i = 0; i < n; i++) {
      p.scene.tick();
      const { column, row } = p.map.event('who')!.cell!;
      cells.add(`${column},${row}`);
    }
    return [...cells];
  };
  const wanderer = (more = {}) => ({
    type: 'Npc',
    name: 'who',
    ...at(5, 4),
    properties: { movement: 'wander', radius: 1, pause: 100, speed: 8, text: 'Hi', ...more },
  });

  it('wanders within its radius, the same way every time', async () => {
    const one = await steps(play([wanderer()]), 1500);
    const two = await steps(play([wanderer()]), 1500);
    expect(one).toEqual(two);
    expect(one.length).toBeGreaterThan(5);
    for (const cell of one) {
      const [c, r] = cell.split(',').map(Number);
      expect(Math.abs(c! - 5) <= 1 && Math.abs(r! - 4) <= 1).toBe(true);
    }
  });

  it('stays in its area', async () => {
    const cells = await steps(
      play([
        wanderer({ area: 'yard' }),
        { type: 'Area', name: 'yard', x: 80, y: 64, width: 48, height: 16, shape: 'rectangle' },
      ]),
      1500,
    );
    expect(cells.sort()).toEqual(['5,4', '6,4', '7,4']);
  });

  it('follows a route around what is in the way', async () => {
    const route = {
      type: 'Route',
      name: 'rounds',
      shape: 'polyline',
      ...at(2, 3),
      points: [
        [0, 0],
        [64, 0],
      ] as [number, number][],
    };
    const p = play(
      [
        {
          ...wanderer({ movement: 'route', route: 'rounds', loop: 'back-and-forth', pause: 0 }),
          ...at(2, 3),
        },
        route,
      ],
      { walls: ['', '', '', '....#'] },
    );
    const cells = await steps(p, 400);
    expect(cells).toContain('6,3');
    expect(cells).not.toContain('4,3');
    expect(cells.some((c) => c.startsWith('4,'))).toBe(true);
  });

  it('stands still and looks at the hero while it talks', async () => {
    const p = play([{ ...wanderer({ pause: 50 }), ...at(1, 2) }], {});
    const who = p.map.event('who')!;
    who.body.behavior('wander')!.enabled = false;
    await p.press('ArrowDown');
    await p.press('KeyX');
    expect(texts(p)).toEqual(['Hi']);
    expect(who.body.behavior(GridMovement)!.facing).toBe('up');
    who.body.behavior('wander')!.enabled = true;
    const before = who.cell;
    await p.run(60);
    expect(who.cell).toEqual(before);
  });

  it('gives a game object its movement and its hitbox', async () => {
    class Guard extends GameObject {}
    const file = play([]);
    file.scene.game.rememberClass(Guard);
    const map = startMap(file.scene, {
      hero: Hero,
      map: {
        ...file.file,
        layers: file.file.layers.map((layer) =>
          layer.type === 'objects'
            ? {
                ...layer,
                objects: [
                  { id: 1, type: 'Spawn', name: 'start', ...at(1, 1) },
                  { id: 2, type: 'Npc', name: 'who', ...at(2, 1), properties: { object: 'Guard' } },
                ],
              }
            : layer,
        ),
      } as never,
    });
    const { body } = map.event('who')!;
    expect(body).toBeInstanceOf(Guard);
    file.scene.tick();
    expect([body.collision.solid, !!body.behavior(GridMovement)]).toEqual([true, true]);
    // Its event is a child of the object, at 0, 0: the hero still turns to where it stands.
    map.hero!.behavior(GridMovement)!.facing = 'up';
    map.use(map.event('who')!);
    expect(map.hero!.behavior(GridMovement)!.facing).toBe('right');
  });
});

describe('a tap', () => {
  it('walks to a cell, and to someone to use them', async () => {
    const p = play([{ type: 'Sign', ...at(6, 4), properties: { text: 'Far' } }]);
    const tap = async (column: number, row: number) => {
      const { x, y } = at(column, row);
      Object.defineProperty(p.scene, 'pointer', {
        configurable: true,
        value: { x, y, pressed: true, down: true, released: false, screen: { x, y } },
      });
      await p.run();
      Object.defineProperty(p.scene, 'pointer', {
        configurable: true,
        value: { x, y, pressed: false, down: false, released: true, screen: { x, y } },
      });
    };
    await tap(3, 1);
    await p.run(20);
    expect(p.cell()).toEqual({ column: 3, row: 1 });
    await tap(6, 4);
    await p.run(60);
    expect(texts(p)).toEqual(['Far']);
    // The hero looks at the sign, whichever side it came from.
    const beside = p.cell();
    const facing =
      beside.column < 6 ? 'right' : beside.column > 6 ? 'left' : beside.row < 4 ? 'down' : 'up';
    expect(p.map.hero!.behavior(GridMovement)!.facing).toBe(facing);
  });
});
