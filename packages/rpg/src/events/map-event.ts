import {
  GameObject,
  GridMovement,
  Interactable,
  MapTile,
  Sprite,
  behaviors,
  collide,
  type Cell,
  type Facing,
  type MapProperties,
  type Tileset,
  type WorldShape,
} from '@blacklight/core';
import { FollowRoute, Wander } from '../npc/behaviors';
import { isOn } from '../quests/condition';
import { facingTowards, insideOutline, setFacing } from './facing';
import type { RpgMapObjectType } from './map-objects';
import { maps } from './registry';

/** What starts an event. */
export type EventTrigger = 'interact' | 'touch' | 'auto' | 'parallel';

/** The values `game.state` keeps for events: opened, unlocked, run. */
type EventFlags = Record<string, boolean>;

/**
 * Something {@link startMap} placed from the map: an event, a sign, a chest, a door, someone. When
 * the map names a game object to show, that object is the event's parent and is what moves and
 * blocks the way ({@link MapEvent.body}).
 *
 * @example
 * ```ts
 * const map = startMap(this, { map: cellar, hero: Hero, params });
 * const chest = map.event('chest-by-the-stairs')!;
 * if (chest.done) this.openShortcut(); // opened in this game, now or on an earlier visit
 * ```
 */
export class MapEvent extends GameObject {
  static override objectName = 'RpgMapEvent';
  static override behaviors = [
    () =>
      new Interactable({
        onInteract: (event) => maps.get(event.scene)?.use(event as MapEvent),
      }),
  ];

  /** Its type in the map. */
  kind: RpgMapObjectType = 'Event';
  /** Its name in the map, or its id. */
  key = '';
  /** Its properties, defaults filled in. */
  props: MapProperties = {};
  /** Its hero was in it at the last step; `null` before the first one. */
  heroInside: boolean | null = null;
  /** An `auto` or `parallel` event ran since its conditions hold. */
  started = false;
  /** Whether its conditions hold (`if`, `unless`). */
  present: boolean | null = null;
  /** A script of it is running or waits. */
  running = false;
  /** Placed as a point: it is in its cell. */
  point = false;
  /** Outline of a polygon, around its position. */
  outline: [number, number][] | null = null;
  /** The tile it shows, for a tile object. */
  tile: {
    /** Its number in the map. */
    value: number;
    /** The tileset it comes from. */
    tileset: Tileset;
    /** Width it is drawn at. */
    width: number;
    /** Height it is drawn at. */
    height: number;
    /** From its middle down to its foot. */
    foot: number;
  } | null = null;

  /** The object that moves and blocks the way: the game object it shows, or itself. */
  get body(): GameObject {
    return this.parent instanceof GameObject ? this.parent : this;
  }

  private get flags() {
    return this.game.state.scope<EventFlags>('event');
  }
  private get flag(): string {
    return `${this.scene.name}/${this.key}`;
  }

  /** It happened in this game: the chest is open, the door unlocked, the `once` event over. */
  get done(): boolean {
    return this.flags.is(this.flag);
  }
  set done(value: boolean) {
    if (value === this.done) return;
    if (value) this.flags.set(this.flag, true);
    else this.flags.delete(this.flag);
    this.look();
  }

  /** The door is locked. */
  get locked(): boolean {
    return this.kind === 'Door' && !!this.props.key && !this.done;
  }

  /** What starts it now. A locked door answers the action whatever its trigger. */
  get trigger(): EventTrigger {
    if (this.kind === 'Event' || (this.kind === 'Door' && !this.locked))
      return this.props.trigger as EventTrigger;
    return 'interact';
  }

  override create(): void {
    this.behavior(Interactable)!.options.range = Number(this.props.range ?? 24);
    this.equip();
    this.look();
  }

  override onRestore(): void {
    this.behavior(Interactable)!.options.range = Number(this.props.range ?? 24);
    this.equip();
  }

  /** Gives the body what someone who walks needs, unless its class has its own. */
  private equip(): void {
    if (this.kind !== 'Npc') return;
    const { body, props } = this;
    if (!body.behavior(GridMovement)) {
      const grid = body.addBehavior(
        behaviors.gridMovement({ map: true, controlled: false, speed: Number(props.speed) }),
      );
      grid.facing = (props.facing || 'down') as Facing;
    }
    if (props.movement === 'wander' && !body.behavior(Wander))
      body.addBehavior(
        new Wander({
          ...(props.area ? { area: String(props.area) } : { radius: Number(props.radius) }),
          pause: Number(props.pause),
        }),
      );
    if (props.movement === 'route' && !body.behavior(FollowRoute))
      body.addBehavior(
        new FollowRoute({
          route: String(props.route),
          loop: props.loop as 'loop',
          pause: Number(props.pause),
        }),
      );
  }

  /** Shows what it is now: an open chest has its `openTile` or its animation. */
  private look(): void {
    const { tile, props, body } = this;
    const open = this.kind === 'Chest' && this.done;
    if (tile) {
      for (const child of [...this.children]) if (child instanceof MapTile) child.destroy();
      this.scene.spawn(MapTile, {
        parent: this as GameObject,
        y: tile.foot,
        tile: (open && Number(props.openTile)) || tile.value,
        tileset: tile.tileset,
        size: { width: tile.width, height: tile.height },
      } as never);
    } else if (open && body instanceof Sprite && body.animator) {
      body.play(String(props.openAnimation || 'open'));
    }
  }

  /** Turns its body towards something. */
  faceTo(other: GameObject): void {
    const map = maps.get(this.scene);
    const { body } = this;
    if (!map) return;
    const { ground } = map.tilemap;
    setFacing(body, facingTowards(ground.grid, ground.cellAt(body.x, body.y), body, other));
  }

  override worldShape(): WorldShape | undefined {
    const { body } = this;
    return (body === this ? undefined : body.worldShape()) ?? super.worldShape();
  }

  /** Cell of its body. */
  get cell(): Cell | undefined {
    const { x, y } = this.sceneTransform();
    return maps.get(this.scene)?.tilemap.ground.cellAt(x, y);
  }

  /** `true` when a point of the scene is in it. */
  covers(x: number, y: number): boolean {
    if (this.point) {
      const there = maps.get(this.scene)?.tilemap.ground.cellAt(x, y);
      const { cell } = this;
      return !!cell && cell.column === there?.column && cell.row === there.row;
    }
    if (this.outline) {
      const t = this.sceneTransform();
      return insideOutline(this.outline, x - t.x, y - t.y);
    }
    const shape = this.worldShape();
    return !!shape && collide({ kind: 'circle', x, y, radius: 0.01 }, shape) !== undefined;
  }

  /** @internal Reads its conditions again; called every step by the map. */
  sync(): void {
    const { props, game, body } = this;
    const value = (key: unknown) =>
      (game.state as unknown as { get(key: string): unknown }).get(String(key));
    const present =
      (!props.if || isOn(value(props.if))) && (!props.unless || !isOn(value(props.unless)));
    if (present !== this.present) {
      this.present = present;
      body.visible = present;
      if (!present) this.started = false;
    }
    const solid = present && (this.kind === 'Door' ? this.locked : !!props.solid);
    if (!!body.collision.solid !== solid) body.collision = { ...body.collision, solid };
    this.behavior(Interactable)!.enabled =
      present && this.trigger === 'interact' && !(props.once && this.done);
  }
}
