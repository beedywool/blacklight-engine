// The content of a small RPG and a map to walk on, for the specs of the kit.
import type { Scene } from '@blacklight/core';
import {
  EventBus,
  GameObject,
  GridMovement,
  Interactor,
  behaviors,
  type Game,
  type TilemapFile,
  type TilemapFileObject,
} from '@blacklight/core';
import * as helpers from '../../core/test/map-helpers';
import {
  defineActors,
  defineEnemies,
  defineItems,
  defineQuests,
  defineRpg,
  defineShops,
  defineSkills,
  defineTerrains,
  defineStatuses,
  rpgBehaviors,
  rpgOf,
  setupRpg,
  startMap,
  type RpgConfig,
  type RpgMap,
  type RpgScreens,
  type ScriptView,
  type StartMapOptions,
} from '../src/index';

// Core's helpers are typed against its sources, the kit against its build: the same classes here.
const { mapScene, hold, release } = helpers as unknown as {
  mapScene(Class?: new () => Scene<never>): Scene<never> & { tick(n?: number): void };
  hold(scene: Scene<never>, ...codes: string[]): void;
  release(scene: Scene<never>, ...codes: string[]): void;
};

export const data = defineRpg({
  skills: defineSkills({
    spark: { name: 'Spark', target: 'enemy', effects: [{ type: 'damage', power: 90 }] },
    glow: { name: 'Glow', target: 'self', effects: [{ type: 'heal', power: 50 }] },
  }),
  statuses: defineStatuses({
    poison: { name: 'Poison', persists: true },
    haste: { name: 'Haste', kind: 'buff' },
  }),
  items: defineItems({
    potion: {
      name: 'Potion',
      price: 10,
      use: { target: 'ally', effects: [{ type: 'heal', amount: 20 }] },
    },
    tea: {
      name: 'Tea',
      price: 30,
      stack: 3,
      use: { target: 'all-allies', effects: [{ type: 'cure' }, { type: 'heal', percent: 50 }] },
    },
    feather: {
      name: 'Feather',
      use: { target: 'fallen-ally', effects: [{ type: 'revive', percent: 50 }] },
    },
    bomb: {
      name: 'Bomb',
      use: { target: 'enemy', effects: [{ type: 'damage', power: 100 }] },
    },
    key: { name: 'Key', key: true, price: 5 },
    saber: {
      name: 'Saber',
      price: 40,
      equip: { slot: 'weapon', stats: { add: { attack: 5 } }, skills: ['spark'] },
    },
    robe: {
      name: 'Robe',
      equip: { slot: 'body', stats: { add: { maxHp: 10 } }, actors: ['tam'] },
    },
  }),
  actors: defineActors({
    noor: {
      name: 'Noor',
      stats: { maxHp: 40, maxMp: 10, attack: 8 },
      growth: { maxHp: 6, attack: 1.5 },
      learns: [
        { level: 1, skill: 'glow' },
        { level: 3, skill: 'spark' },
      ],
    },
    tam: { name: 'Tam', stats: { maxHp: 30 }, equipment: { body: 'robe' } },
  }),
  enemies: defineEnemies({
    moth: { name: 'Moth', stats: { maxHp: 5, attack: 1 }, experience: 20 },
  }),
  terrains: defineTerrains({ floor: {} }),
});

export const quests = defineQuests({
  bell: {
    name: 'The bell',
    steps: {
      find: { text: 'Find the bell.', when: { items: { key: 1 } } },
      wait: { text: 'Wait for rain.', when: ({ state }) => state.is('rain' as never) },
      give: { text: 'Give it back.' },
    },
    reward: { money: 50, experience: 60, items: { potion: 2 } },
  },
  after: {
    name: 'After',
    steps: { only: { text: 'Finish the bell.', when: { quests: { bell: 'completed' } } } },
    reward: { money: 1 },
  },
});

export const shops = defineShops({
  stand: {
    name: 'Stand',
    sells: ['potion', { item: 'saber', price: 35, stock: 1 }, { item: 'tea', when: { level: 2 } }],
  },
});

export const config: RpgConfig = {
  data,
  quests,
  shops,
  start: { party: ['noor'], money: 100, items: { potion: 1 } },
};

/** What the fake windows showed, and the way to answer them. */
export class FakeScreens {
  readonly log: string[] = [];
  private answer: ((value: never) => void) | undefined;
  blocked = false;
  private wait<T>(line: string): Promise<T> {
    this.log.push(line);
    return new Promise<T>((resolve) => (this.answer = resolve as never));
  }
  get waiting() {
    return !!this.answer;
  }
  /** Closes the window shown, with an answer. */
  close(value?: unknown) {
    const { answer } = this;
    this.answer = undefined;
    answer?.(value as never);
  }
  readonly screens: RpgScreens = {
    open: (scene): ScriptView => ({
      block: (on) => {
        this.blocked = scene.game.input.blocked = on;
      },
      say: ({ text, speaker }) => this.wait(speaker ? `${speaker}: ${text}` : text),
      notice: (n) => this.wait(`<${n.type}>`),
      choose: (choices) => this.wait(`? ${choices.join('/')}`),
      story: () => this.wait('story'),
      fade: (opacity) => void this.log.push(`fade ${opacity}`),
      cancel: () => {
        this.answer = undefined;
        this.log.push('cancel');
      },
    }),
    battle: () => this.wait('battle'),
    shop: (_s, _r, name) => this.wait(`shop ${name}`),
    menu: () => this.wait('menu'),
    save: () => this.wait('save'),
  };
}

export class Hero extends GameObject {
  static override hitbox = { type: 'box', x: -4, y: -4, width: 8, height: 8 } as const;
  static override behaviors = [rpgBehaviors.hero({ speed: 10 }), behaviors.interactor()];
}

/** A map of 10 × 8 cells of 16 px. `#` cells are walls. */
export function mapFile(objects: Partial<TilemapFileObject>[], walls: string[] = []): TilemapFile {
  const columns = 10;
  const rows = 8;
  const tiles = Array.from({ length: columns * rows }, (_, i) =>
    walls[Math.floor(i / columns)]?.[i % columns] === '#' ? 2 : 1,
  );
  return {
    projection: 'orthogonal',
    columns,
    rows,
    cellWidth: 16,
    cellHeight: 16,
    tilesets: [{ image: 'tiles.png', tileWidth: 16, tileHeight: 16, firstTile: 1, solid: [2] }],
    layers: [
      { name: 'ground', type: 'tiles', tiles },
      {
        name: 'things',
        type: 'objects',
        objects: objects.map((o, i) => ({ id: i + 1, x: 0, y: 0, ...o })),
      },
    ],
  } as TilemapFile;
}

/** A point in the middle of a cell. */
export const at = (column: number, row: number) => ({ x: column * 16 + 8, y: row * 16 + 8 });

/** A game whose state and save events work, without a scene. */
export function bareGame(): Game {
  const { game } = mapScene();
  Object.assign(game.save, {
    events: new EventBus(),
    reset: () => {
      game.save.data = {};
      game.state.refresh();
    },
  });
  return game;
}

/** A map in play, with a way to give it steps and let promises go on between them. */
export function play(
  objects: Partial<TilemapFileObject>[],
  options: Partial<StartMapOptions> & { walls?: string[] } = {},
) {
  const windows = new FakeScreens();
  const scene = mapScene();
  const gone: unknown[][] = [];
  Object.assign(scene.game, {
    scene,
    goto: (...args: unknown[]) => {
      gone.push(args);
      return Promise.resolve();
    },
  });
  Object.assign(scene.game.save, {
    events: new EventBus(),
    reset: () => {
      scene.game.save.data = {};
      scene.game.state.refresh();
    },
  });
  const { walls, ...rest } = options;
  const file = mapFile(
    objects.some((o) => o.type === 'Spawn')
      ? objects
      : [...objects, { type: 'Spawn', name: 'start', ...at(1, 1) }],
    walls,
  );
  const rpg = setupRpg(scene.game, { ...config, screens: windows.screens });
  const map: RpgMap = startMap(scene, { map: file, hero: Hero, ...rest });
  const run = async (steps = 1) => {
    for (let i = 0; i < steps; i++) {
      scene.tick();
      // Scripts go on in microtasks; a timer lets every one of them through.
      await new Promise((resolve) => setImmediate(resolve));
    }
  };
  return {
    scene,
    map,
    rpg,
    windows,
    gone,
    run,
    file,
    cell: () => map.hero!.behavior(GridMovement)!.cell,
    press: async (code: string) => {
      hold(scene, code);
      await run();
      release(scene, code);
      await run();
    },
    walk: async (code: string, steps: number) => {
      hold(scene, code);
      await run(steps);
      release(scene, code);
      await run(8);
    },
  };
}

export { Interactor, rpgOf };
