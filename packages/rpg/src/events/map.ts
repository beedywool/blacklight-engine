import {
  Behavior,
  GameObject,
  GridMovement,
  loadTilemap,
  type AnyBehavior,
  type Cell,
  type Facing,
  type FollowOptions,
  type GameObjectClass,
  type LoadTilemapOptions,
  type LoadedTilemap,
  type MapObject,
  type Scene,
  type TilemapFile,
  type Tileset,
} from '@blacklight/core';
import { requireName } from '../model/define';
import { rpgOf, setupRpg, type Rpg, type RpgConfig } from '../rpg';
import type { EventScript } from './context';
import { createContext } from './helpers';
import { facingOfObject, facingTowards, setFacing } from './facing';
import { MapEvent } from './map-event';
import { RPG_MAP_OBJECTS, type RpgMapObjectType } from './map-objects';
import { maps } from './registry';
import { Run, ScriptStopped } from './run';
import type { ScriptView } from './screens';
import { silentScreens } from './silent';

/** Parameters of a scene that shows a map: what doors and `goto` give it. */
export interface MapParams {
  /** Name of the spawn to arrive at, or a cell. */
  spawn?: string | Cell;
  /** Way the hero looks. */
  facing?: Facing;
}

/** Options of {@link startMap}. */
export interface StartMapOptions {
  /** The map: a `.tilemap.json` file. */
  map: TilemapFile;
  /** Class of the hero; it needs a grid movement and an interactor. */
  hero?: GameObjectClass;
  /** Parameters `create()` was given. */
  params?: MapParams | undefined | void;
  /** Config for {@link setupRpg}, when no scene called it before. */
  rpg?: RpgConfig;
  /** Scripts of this map; they win over those of the config with the same name. */
  scripts?: Readonly<Record<string, EventScript>>;
  /** What to do with other types of map objects, as in `loadTilemap`. */
  on?: LoadTilemapOptions['on'];
  /** The camera follows the hero inside the map. `false` leaves it alone. */
  camera?: FollowOptions | false;
  /** The `menu` action (`pause` when the game has none) opens the party menu. @defaultValue `true` */
  menu?: boolean;
}

const KINDS = Object.keys(RPG_MAP_OBJECTS) as RpgMapObjectType[];
const PLACES: RpgMapObjectType[] = ['Spawn', 'Area', 'Route'];

/** Runs the events of the map; the last object of the scene to step. */
class Director extends Behavior {
  readonly name = 'rpgDirector';
  override update(object: GameObject, dt: number): void {
    maps.get(object.scene)?.step(dt * 1000);
  }
}

/** Invisible object that gives the map its steps, and tells it about snapshots. */
class MapDirector extends GameObject {
  static override objectName = 'RpgMapDirector';
  static override behaviors = [() => new Director({})];

  override restoreState(): void {
    maps.get(this.scene)?.restored();
  }
  override onDestroy(): void {
    const map = maps.get(this.scene);
    if (map && !map.director) map.halt();
  }
}

/**
 * A map in play: what {@link startMap} returns, and {@link mapOf} finds again.
 *
 * @example
 * ```ts
 * const map = startMap(this, { map: village, hero: Hero, params, scripts });
 * await map.run(async ({ say }) => say('The village of Low Fen.'));
 * ```
 */
export class RpgMap {
  /** The map as `loadTilemap` gives it. */
  tilemap!: LoadedTilemap;
  private heroId = 0;
  private view!: ScriptView;
  private current: Run | undefined;
  private readonly waiting: Run[] = [];
  private readonly parallel = new Set<Run>();
  private settled: (() => void)[] = [];
  private polls: { run: Run; poll: (ms: number) => boolean }[] = [];
  private readonly directed = new Map<number, number>();
  /** Windows are shown one at a time, whoever asks. */
  private windows: Promise<unknown> = Promise.resolve();
  private open = 0;
  private blocked = false;
  private halted = false;
  private directorId = 0;

  /** @internal Use {@link startMap}. */
  constructor(
    /** The scene of the map. */
    readonly scene: Scene<never>,
    /** The RPG of the game. */
    readonly rpg: Rpg,
    private readonly options: StartMapOptions,
  ) {}

  /** @internal */
  start(): void {
    const { scene, options, rpg } = this;
    const on: LoadTilemapOptions['on'] = {};
    const begin = (map: LoadedTilemap) => {
      if (this.tilemap === map) return;
      this.tilemap = map;
      // Before the first object is placed: the message names the mistake, not what it breaks.
      this.check();
    };
    for (const kind of KINDS)
      on[kind] = (object, map) => {
        begin(map);
        return PLACES.includes(kind) ? undefined : this.place(kind, object);
      };
    begin(loadTilemap(scene, options.map, { on: { ...on, ...options.on } }));
    const params = options.params ?? {};
    if (options.hero) {
      const { cell, facing } = this.arrival(params.spawn);
      const { x, y, elevation } = this.tilemap.ground.cellToScene(cell.column, cell.row);
      const layers = (scene.constructor as typeof Scene).layers;
      const layer = this.tilemap.objects.find((o) => layers.includes(o.layer))?.layer;
      const hero = scene.spawn(options.hero, { x, y, elevation, ...(layer && { layer }) } as never);
      this.heroId = hero.id;
      setFacing(hero, (facing || params.facing || facingOfObject(hero) || 'down') as Facing);
      if (options.camera !== false) {
        scene.camera.bounds = this.tilemap.area;
        scene.camera.x = x;
        scene.camera.y = y;
        scene.camera.follow(hero, options.camera ?? {});
      }
    }
    const menu = options.menu === false ? undefined : () => this.openMenu();
    this.view = (rpg.config.screens ?? silentScreens).open(scene, rpg, menu);
    this.directorId = scene.spawn(MapDirector).id;
    for (const event of this.events) event.sync();
    this.remember();
  }

  /** @internal The object that steps it, while the scene has it. */
  get director(): GameObject | undefined {
    const object = this.scene.byId(this.directorId);
    return object?.alive ? object : undefined;
  }

  /** The hero, with `hero` in the options. */
  get hero(): GameObject | undefined {
    return this.heroId ? this.scene.byId(this.heroId) : undefined;
  }

  /** Events, signs, chests, doors and people of the map, those not there now included. */
  get events(): MapEvent[] {
    return this.scene.objects.filter((o): o is MapEvent => o instanceof MapEvent && o.alive);
  }

  /** An event by its name in the map. */
  event(name: string): MapEvent | undefined {
    return this.events.find((e) => e.key === name);
  }

  /** `true` while the hero waits: a script runs, or a window is open. */
  get busy(): boolean {
    return this.halted || !!this.current || this.waiting.length > 0 || this.open > 0;
  }

  /**
   * Runs a script now, or after the one that runs. The promise resolves when it ends, and never when
   * it is stopped or leaves the map.
   */
  run(script: EventScript | string): Promise<void> {
    const run = new Run(typeof script === 'string' ? this.script(script) : script, true);
    return new Promise((resolve) => {
      run.finish = resolve;
      this.enqueue(run);
    });
  }

  /** Uses an event, as if the hero had pressed the action in front of it. */
  use(event: MapEvent): void {
    if (this.busy || !event.present || event.trigger !== 'interact') return;
    // A tap brings the hero beside it, from any side. An event under the hero has no side.
    const { hero } = this;
    const cell = hero?.behavior(GridMovement)?.cell;
    const at = event.cell;
    if (hero && cell && at && (cell.column !== at.column || cell.row !== at.row))
      setFacing(hero, facingTowards(this.tilemap.grid, cell, hero, event.sceneTransform()));
    this.runEvent(event);
  }

  /** Opens the party menu, unless the hero waits. */
  openMenu(): void {
    if (!this.busy) void this.run(({ openMenu }) => openMenu());
  }

  /** @internal `true` while a script walks this object. */
  directs(object: GameObject): boolean {
    return this.directed.has(object.id);
  }

  // Placing.

  /** @internal */
  script(name: string): EventScript {
    const scripts = { ...this.rpg.config.scripts, ...this.options.scripts };
    requireName(scripts, 'script', name, `The map of "${this.scene.name}"`);
    return scripts[name]!;
  }

  private arrival(spawn: string | Cell | undefined): { cell: Cell; facing?: string } {
    if (typeof spawn === 'object') return { cell: spawn };
    const spawns = this.tilemap.objects.filter((o) => o.type === 'Spawn');
    const found =
      spawn === undefined
        ? (spawns.find((o) => o.name === 'start') ?? spawns[0])
        : spawns.find((o) => o.name === spawn);
    if (!found)
      throw new Error(
        spawn === undefined
          ? `The map of "${this.scene.name}" has no Spawn: add a point of type "Spawn" where the hero arrives.`
          : `The map of "${this.scene.name}" has no Spawn named "${spawn}". Spawns: ${spawns.map((o) => o.name).join(', ') || 'none'}.`,
      );
    return { cell: found.cell, facing: found.properties.facing as string | undefined };
  }

  private place(kind: RpgMapObjectType, object: MapObject): GameObject {
    const { scene } = this;
    const definitions = RPG_MAP_OBJECTS[kind].properties;
    const props = {
      ...Object.fromEntries(Object.entries(definitions).map(([k, d]) => [k, d.default])),
      ...object.properties,
    };
    const { ground } = this.tilemap;
    const { placement, source } = object;
    const half: MapEvent['hitbox'] = {
      type: 'box',
      x: -ground.grid.cellWidth / 4,
      y: -ground.grid.cellHeight / 4,
      width: ground.grid.cellWidth / 2,
      height: ground.grid.cellHeight / 2,
    };
    const name = String(props.object ?? '');
    const body = name ? scene.spawn(name, { ...placement } as never) : undefined;
    if (body) {
      const { hitbox } = body.constructor as typeof GameObject;
      // A picture taller than a cell must not block the cells behind it.
      if (hitbox === 'auto' || hitbox === 'none') body.hitbox = half;
      if (object.name) body.tags.add(object.name);
    }
    const tile = !body && object.shape === 'tile' && source.tile ? source.tile : 0;
    const event = scene.spawn(MapEvent, {
      ...(body ? { parent: body as GameObject } : placement),
      kind,
      key: object.name || String(object.id),
      props,
      point: object.shape === 'point',
      outline:
        object.shape === 'polygon'
          ? object.points.map((p) => [p.x - object.x, p.y - object.y])
          : null,
      hitbox: object.hitbox === 'none' ? half : object.hitbox,
      tile: tile
        ? {
            value: tile,
            // The flips are in the high bits of a tile's value.
            tileset: (this.options.map.tilesets as Tileset[]).findLast(
              (t) => (t.firstTile ?? 1) <= (tile & 0x1fffffff),
            )!,
            width: object.width,
            height: object.height,
            foot: object.height / 2,
          }
        : null,
    } as never);
    if (object.name) event.tags.add(object.name);
    if (kind === 'Npc')
      event.body.behavior(GridMovement)?.place(object.cell.column, object.cell.row);
    return event.body;
  }

  /** Says at once what a typo in the map would only show once played. */
  private check(): void {
    const { data, config } = this.rpg;
    const scripts = { ...config.scripts, ...this.options.scripts };
    const { objects } = this.tilemap;
    const named = (type: string) =>
      Object.fromEntries(objects.filter((o) => o.type === type).map((o) => [o.name, o]));
    const tables: Record<string, [Record<string, unknown>, string]> = {
      script: [scripts, 'script'],
      item: [data.items, 'item'],
      shop: [config.shops ?? {}, 'shop'],
      area: [named('Area'), 'Area'],
      route: [named('Route'), 'Route'],
    };
    for (const object of objects) {
      const kind = KINDS.find((k) => k === object.type);
      if (!kind || this.options.on?.[kind]) continue;
      const where = `${kind} "${object.name || object.id}" of the map of "${this.scene.name}"`;
      for (const [key, rule] of Object.entries(RPG_MAP_OBJECTS[kind].properties)) {
        const value = object.properties[key];
        if (value === undefined || value === '') {
          if (rule.required)
            throw new Error(`${where} needs the property \`${key}\`: ${rule.description}`);
          continue;
        }
        if (typeof value !== rule.type)
          throw new Error(
            `${where} has \`${key}: ${JSON.stringify(value)}\`; it must be a ${rule.type}.`,
          );
        if (rule.values && !rule.values.includes(value as string))
          throw new Error(
            `${where} has \`${key}: "${value}"\`; use one of: ${rule.values.filter(Boolean).join(', ')}.`,
          );
        const table = rule.refers && tables[rule.refers];
        if (table) requireName(table[0], table[1], value as string, where);
      }
      if (object.properties.movement === 'route' && !object.properties.route)
        throw new Error(`${where} follows a route: give it the name of one in \`route\`.`);
    }
  }

  // Running.

  private enqueue(run: Run): void {
    if (this.halted) return;
    if (run.event) run.event.running = true;
    this.waiting.push(run);
    if (!this.current) this.next();
  }

  private next(): void {
    const run = this.waiting.shift();
    this.current = run;
    this.block();
    if (!run) return;
    // The hero ends its step and goes no further.
    const walking = this.hero?.behavior(GridMovement);
    if (walking) walking.path = [];
    this.launch(run);
  }

  private launch(run: Run): void {
    const context = createContext(this, run);
    void (async () => {
      try {
        await run.script(context);
      } catch (error) {
        if (error instanceof ScriptStopped || run.stopped) return;
        console.error(
          `[blacklight] The script${run.event ? ` of "${run.event.key}"` : ''} in "${this.scene.name}" failed:`,
          error,
        );
      }
      // Its last line runs outside a step; the map goes on in the next one.
      if (!run.stopped && !run.leaving) this.settled.push(() => this.end(run));
    })();
  }

  private end(run: Run): void {
    if (run.stopped) return;
    run.stopped = true;
    if (run.covered) this.view.fade(0, 200, '');
    if (run.event) run.event.running = false;
    run.onEnd?.();
    this.parallel.delete(run);
    if (this.current === run) this.next();
    run.finish();
  }

  /** Stops a script where it waits. */
  private stop(run: Run): void {
    run.stopped = true;
    if (run.event?.alive) run.event.running = false;
    if (run.covered) this.view.fade(0, 0, '');
  }

  private block(): void {
    const on = !!this.current || this.open > 0;
    if (on === this.blocked) return;
    this.blocked = on;
    this.view.block(on);
  }

  private runEvent(event: MapEvent): void {
    const { trigger } = event;
    const once = !!event.props.once;
    if (once && event.done) return;
    const script =
      event.kind === 'Event' ? this.script(String(event.props.script)) : SCRIPTS[event.kind];
    if (!script) return;
    const run = new Run(script, trigger !== 'parallel', event);
    // Taken now: a script that ends after a change of map has no event to mark.
    if (once)
      run.onEnd = () => {
        if (event.alive) event.done = true;
      };
    if (run.blocking) this.enqueue(run);
    else {
      event.running = true;
      this.parallel.add(run);
      this.launch(run);
    }
  }

  /** @internal One step of the scene. */
  step(ms: number): void {
    const { settled } = this;
    this.settled = [];
    for (const settle of settled) settle();
    for (const entry of [...this.polls]) {
      if (!entry.run.stopped && !entry.poll(ms)) continue;
      this.polls = this.polls.filter((p) => p !== entry);
    }
    if (this.halted) return;
    for (const event of this.events) this.stepEvent(event);
    this.remember();
    const { input } = this.scene.game;
    if (this.options.menu === false || input.blocked) return;
    const action = input.hasAction('menu') ? 'menu' : 'pause';
    if (this.scene.input.pressed(action as never)) this.openMenu();
  }

  private stepEvent(event: MapEvent): void {
    event.sync();
    const { trigger, present } = event;
    if (!present) {
      event.heroInside = null;
      if (event.running)
        for (const run of [...this.parallel])
          if (run.event === event) {
            this.stop(run);
            this.parallel.delete(run);
          }
      return;
    }
    if (trigger === 'auto' || trigger === 'parallel') {
      if (event.started || event.running || this.current?.leaving) return;
      event.started = true;
      this.runEvent(event);
      return;
    }
    const { hero } = this;
    if (trigger !== 'touch' || !hero?.alive) return;
    const inside = event.covers(hero.x, hero.y);
    const before = event.heroInside;
    // Scripts walk the hero through doors: only the player's own steps count.
    event.heroInside = inside;
    if (inside && before === false && !this.busy) this.runEvent(event);
  }

  /** Writes where the hero is, for the save. */
  private remember(): void {
    const { hero, scene, rpg } = this;
    if (!hero?.alive || scene.host || scene.game.scene !== scene) return;
    const { column, row } =
      hero.behavior(GridMovement)?.cell ?? this.tilemap.ground.cellAt(hero.x, hero.y);
    const facing = facingOfObject(hero);
    const place = rpg.store.get('place');
    if (
      place?.map === scene.name &&
      place.column === column &&
      place.row === row &&
      place.facing === facing
    )
      return;
    const { title } = this.tilemap.properties;
    rpg.store.set('place', {
      map: scene.name,
      column,
      row,
      ...(facing && { facing }),
      ...(typeof title === 'string' && title && { title }),
    });
  }

  /** @internal The scene went back to a snapshot, or is a hot-reloaded one. */
  restored(): void {
    // A script cannot go back to the line it was at: those that run by themselves start again.
    for (const event of this.events)
      if (event.running) {
        event.running = false;
        event.started = false;
      }
    this.stopAll();
  }

  /** @internal Stops everything: the scene ends, or another game was loaded. */
  halt(): void {
    this.halted = true;
    this.stopAll();
  }

  private stopAll(): void {
    const { current } = this;
    const runs = [...(current ? [current] : []), ...this.waiting, ...this.parallel];
    this.current = undefined;
    this.waiting.length = 0;
    this.parallel.clear();
    this.polls = [];
    this.settled = [];
    this.directed.clear();
    for (const run of runs) this.stop(run);
    this.view?.cancel();
    this.open = 0;
    this.windows = Promise.resolve();
    this.block();
  }

  // What the helpers are made of.

  /** @internal A promise that settles in a step of the scene, and never once the script is stopped. */
  settle<T>(run: Run, promise: Promise<T>): Promise<T> {
    return new Promise((resolve, reject) => {
      const later = (act: () => void) => {
        if (!run.stopped)
          this.settled.push(() => {
            if (!run.stopped) act();
          });
      };
      promise.then(
        (value) => later(() => resolve(value)),
        (error: unknown) => later(() => reject(error as Error)),
      );
    });
  }

  /** @internal Waits until `poll` returns `true`, asked once per step. */
  until(run: Run, poll: (ms: number) => boolean): Promise<void> {
    return new Promise((resolve) => {
      this.polls.push({
        run,
        poll: (ms) => {
          if (!poll(ms)) return false;
          resolve();
          return true;
        },
      });
    });
  }

  /** @internal Shows a window once those asked before are closed. The hero waits. */
  window<T>(run: Run, show: (view: ScriptView) => Promise<T>): Promise<T> {
    run.check();
    const shown = this.windows.then(async () => {
      // Never settled: the script that asked is not there any more.
      if (run.stopped) return new Promise<T>(() => {});
      this.open++;
      this.block();
      try {
        return await show(this.view);
      } finally {
        if (!run.stopped) {
          this.open = Math.max(0, this.open - 1);
          // In the next step: the press that closed it must not reach the hero.
          this.settled.push(() => this.block());
        }
      }
    });
    this.windows = shown.then(
      () => {},
      () => {},
    );
    return this.settle(run, shown);
  }

  /** @internal Covers the map for a script. */
  cover(run: Run, opacity: number, duration: number, color: string): void {
    run.covered = opacity > 0;
    this.view.fade(opacity, duration, color);
  }

  /** @internal Someone a script names. */
  walker(run: Run, who: string | GameObject): GameObject {
    if (who instanceof GameObject) return who;
    const found =
      who === 'hero'
        ? this.hero
        : who === 'self'
          ? run.event?.body
          : (this.event(who)?.body ?? this.scene.find(who));
    if (!found)
      throw new Error(
        who === 'self'
          ? "'self' is the object of the event, and this script was not started by one: name who moves."
          : `Nobody is named "${who}" on the map of "${this.scene.name}". People: ${this.events.map((e) => e.key).join(', ')}.`,
      );
    return found;
  }

  /** @internal Walks someone along a path, or to a cell. */
  async walk(
    run: Run,
    object: GameObject,
    go: (grid: GridMovement) => Cell | undefined,
  ): Promise<boolean> {
    let grid = object.behavior(GridMovement);
    if (!grid) {
      if (object.behaviors.some((b: AnyBehavior) => b.ownsMovement))
        throw new Error(
          `A script cannot walk "${object.objectName}": it needs \`behaviors.gridMovement({ map: true })\`.`,
        );
      grid = object.addBehavior(new GridMovement({ map: true, controlled: false, speed: 4 }));
    }
    const { id } = object;
    this.directed.set(id, (this.directed.get(id) ?? 0) + 1);
    grid.path = [];
    // The step it is in first: a path starts from a cell.
    await this.until(run, () => !object.alive || !grid.moving);
    const goal = object.alive ? go(grid) : undefined;
    if (goal) await this.until(run, () => !object.alive || !grid.moving);
    const left = (this.directed.get(id) ?? 1) - 1;
    if (left > 0) this.directed.set(id, left);
    else this.directed.delete(id);
    if (!goal || !object.alive) return false;
    const { column, row } = grid.cell;
    return column === goal.column && row === goal.row;
  }

  /** @internal Puts the hero elsewhere on the map. */
  moveHero(spawn: string | Cell | undefined): void {
    const { hero } = this;
    if (!hero) return;
    const { cell, facing } = this.arrival(spawn);
    const grid = hero.behavior(GridMovement);
    if (grid) grid.place(cell.column, cell.row);
    else {
      const { x, y } = this.tilemap.ground.cellToScene(cell.column, cell.row);
      hero.teleport(x, y);
    }
    if (facing) setFacing(hero, facing as Facing);
    // Arriving in a door is not walking in.
    for (const event of this.events) event.heroInside = null;
    const { camera } = this.scene;
    if (this.options.camera !== false) {
      camera.x = hero.x;
      camera.y = hero.y;
    }
  }
}

/** What signs, chests, doors and people do: scripts like those of a game. */
const SCRIPTS: Partial<Record<RpgMapObjectType, EventScript>> = {
  Sign: async ({ event, say }) => {
    await say(String(event!.props.text));
  },

  Chest: async ({ event, rpg, give, giveMoney, notice }) => {
    const { item, count, money } = event!.props as { item: string; count: number; money: number };
    if (event!.done) return notice({ type: 'empty' });
    if (item && rpg.bag.room(item) < Number(count)) return notice({ type: 'bag-full', item });
    // Before the messages: a save or a snapshot never sees a closed chest whose content is taken.
    event!.done = true;
    if (money) await giveMoney(Number(money));
    if (item) await give(item, Number(count));
    if (!item && !money) await notice({ type: 'empty' });
  },

  Door: async ({ event, rpg, say, take, goto, playSound, notice }) => {
    const door = event!;
    const { key, takeKey, text, to, spawn, transition, sound, trigger } = door.props as Record<
      string,
      string
    >;
    if (door.locked) {
      if (!rpg.bag.has(key!)) return text ? say(text) : notice({ type: 'locked' });
      door.done = true;
      if (takeKey) await take(key!, 1, { quiet: true });
      await notice({ type: 'unlocked', item: key! });
      if (trigger !== 'interact') return;
    }
    if (sound) playSound(sound);
    await goto(to as never, spawn || undefined, transition ? { transition } : {});
  },

  Npc: async (context) => {
    const { event, hero, say, openShop } = context;
    const npc = event!;
    const { script, shop, text, facePlayer } = npc.props as Record<string, string>;
    const facing = facingOfObject(npc.body);
    if (facePlayer && hero) npc.faceTo(hero);
    if (script) await maps.get(npc.scene)!.script(script)(context);
    else {
      if (text) await say(text);
      if (shop) await openShop(shop as never);
    }
    // It may have walked since: then it looks where it goes.
    if (facing && npc.alive && npc.props.movement === 'none') setFacing(npc.body, facing);
  },

  SavePoint: async ({ event, heal, openSave }) => {
    if (event!.props.heal) await heal();
    await openSave();
  },
};

/**
 * Shows a map and plays it: loads the `.tilemap.json`, spawns the hero where it arrives, follows it
 * with the camera, and runs the signs, chests, doors, people and events placed on it. The types of
 * objects and their properties are in {@link RPG_MAP_OBJECTS}; other types go through `on`, as in
 * `loadTilemap`.
 *
 * @example
 * ```ts
 * import { Scene } from '@blacklight/core';
 * import { startMap, type MapParams } from '@blacklight/rpg';
 * import village from './village.tilemap.json';
 *
 * export default class Village extends Scene<MapParams> {
 *   static layers = ['ground', 'actors'];
 *   static layerSort = { actors: 'y' as const };
 *
 *   create(params: MapParams) {
 *     startMap(this, { map: village, hero: Hero, params, rpg: config, scripts });
 *   }
 * }
 * ```
 */
export function startMap(scene: Scene<never>, options: StartMapOptions): RpgMap {
  const rpg = options.rpg ? setupRpg(scene.game, options.rpg) : rpgOf(scene.game);
  const map = new RpgMap(scene, rpg, options);
  maps.set(scene, map);
  map.start();
  return map;
}

/**
 * The map a scene plays, `undefined` when {@link startMap} was not called in it.
 *
 * @example
 * ```ts
 * import { mapOf } from '@blacklight/rpg';
 *
 * if (!mapOf(this.scene)?.busy) this.blink();
 * ```
 */
export function mapOf(scene: Scene<never>): RpgMap | undefined {
  return maps.get(scene);
}
