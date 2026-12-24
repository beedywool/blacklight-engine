import {
  Container as PixiContainer,
  Graphics as PixiGraphics,
  RenderTexture,
  Sprite as PixiSprite,
} from 'pixi.js';
import type { AnimatorState } from './anim/animator';
import { resolveProjectPath } from './assets';
import type { PlayOptions, SoundHandle } from './audio';
import type { MusicCue } from './audio-beat';
import type { MusicHandle, MusicOptions } from './audio-music';
import type { Behavior } from './behaviors/behavior';
import { Camera, type FollowOptions } from './camera';
import { CollisionWorld, type CollisionState, type RaycastHit } from './collision/world';
import type { WorldShape } from './collision/shapes';
import { cullLayers, cullMaps, type View } from './cull';
import { DepthLayer, type LayerSort } from './depth';
import type { WaterEvent } from './objects/zones';
import { Disposables, EventBus, type EventMap, type Unsubscribe } from './events';
import type { Game, GotoOptions, SceneUi } from './game';
import type { InputManager } from './input/input';
import { loadLayout, type SceneLayout } from './layout';
import type { Point, Rect } from './math';
import { Text } from './objects/basic';
import { GameObject, type GameObjectClass, type SpawnProps } from './objects/game-object';
import { Sprite } from './objects/sprite';
import { Random } from './random';
import type { AssetKey, ObjectName, SceneName } from './register';
import { nameOf } from './registry';
import {
  applyFields,
  areFieldsEncodedAs,
  decode,
  encode,
  encodeFields,
  isEncodedAs,
  type Encoded,
} from './serialize';
import { ObjectIndex } from './object-index';
import { didYouMean } from './suggest';
import { Timers, type TimerOptions, type TimersState } from './timers';
import { Tweens, type Tween, type TweenOptions } from './tween';

/** Events the engine emits on {@link Scene.events}; a game's own events have any name. */
export interface SceneEvents extends EventMap {
  /** An object went into a `WaterZone`. */
  'water-enter': WaterEvent;
  /** An object went out of a `WaterZone`. */
  'water-leave': WaterEvent;
}

/** The pointer in this scene's world coordinates (through the main camera). */
export interface ScenePointer extends Point {
  /** Position on screen, in virtual pixels of the design area. */
  screen: Point;
  /** The button (or finger) is held. */
  down: boolean;
  /** The button went down during this step. */
  pressed: boolean;
  /** The button went up during this step. */
  released: boolean;
}

/** Saved state of one object, part of a {@link SceneSnapshot}. */
export interface ObjectSnapshot {
  /** The object's id in its scene, kept on restore. */
  id: number;
  /** Registered name of the object's class, used to re-create it. */
  type: string;
  /** Id of the parent object, `undefined` when the object sits on a layer. */
  parent: number | undefined;
  /** Layer the object sits on (`'hud'` included), `undefined` when it has a parent object. */
  layer: string | undefined;
  /** State every game object has. */
  core: {
    /** Position, in world pixels. */
    x: number;
    /** Position, in world pixels. */
    y: number;
    /** Rotation, in radians. */
    rotation: number;
    /** Horizontal scale. */
    scaleX: number;
    /** Vertical scale. */
    scaleY: number;
    /** Opacity, 0 to 1. */
    alpha: number;
    /** Whether the object is drawn. */
    visible: boolean;
    /** Draw order inside its layer. */
    zIndex: number;
    /** Height above the ground, when not 0. */
    elevation?: number;
    /** Time it still stands still for, in ms, when not 0. */
    holding?: number;
    /** Feet for depth sorting, when set (`null` when the object cleared its class's value). */
    sortOffset?: number | null;
    /** Velocity, in pixels per second. */
    vx: number;
    /** Velocity, in pixels per second. */
    vy: number;
    /** Local player number (1–8) whose input the object reads. */
    player: number;
    /** The object's tags. */
    tags: string[];
    /** The hitbox, encoded. */
    hitbox: Encoded;
    /** Collision settings (layer, mask, solid…), encoded. */
    collision: Encoded;
  };
  /** Engine state of the object's class (text, flips…). */
  state: Record<string, Encoded>;
  /** The game's own fields (`static serialize`, or every own field), encoded. */
  data: Record<string, Encoded>;
  /** State of each behavior, in the object's order. */
  behaviors: {
    /** Whether the behavior runs. */
    enabled: boolean;
    /** The behavior's own fields, encoded. */
    data: Record<string, Encoded>;
  }[];
  /** Animation state of sprites with an animation sheet. */
  animation?: AnimatorState;
}

/**
 * Saved state of a scene (RT-19). JSON-safe except `memory`, which holds timers and is only
 * valid in the same session (rollback).
 */
export interface SceneSnapshot {
  /** Name of the scene. */
  scene: string;
  /** Fixed steps run since `create()`. */
  steps: number;
  /** Id the next spawned object gets. */
  nextId: number;
  /** State of the scene's random generator. */
  random: [number, number, number, number];
  /** Every camera, main camera first. */
  cameras: {
    /** Position, in world pixels. */
    x: number;
    /** Position, in world pixels. */
    y: number;
    /** Zoom factor. */
    zoom: number;
    /** Rotation, in radians. */
    rotation: number;
    /** Part of the screen the camera draws to, in fractions of the design size. */
    viewport: Rect;
    /** World area the camera stays inside, `null` when unbounded. */
    bounds: Rect | null;
    /** Id of the followed object. */
    follow: number | undefined;
    /** How the camera follows it. */
    followOptions: FollowOptions;
  }[];
  /** Every living object, in spawn order. */
  objects: ObjectSnapshot[];
  /** Values of `game.state`. */
  state?: Record<string, Encoded>;
  /** Timers and collision memory: functions and live references, valid in this session only. */
  memory?: {
    /** The scene's timers. */
    timers: TimersState;
    /** Each object's timers, by object id. */
    objectTimers: Map<number, TimersState>;
    /** Which pairs were touching, for enter and leave events. */
    collisions?: CollisionState;
  };
}

/** Fields of a behavior that are not its state. */
const BEHAVIOR_KEYS = new Set(['name', 'options', 'object', 'enabled', 'ownsMovement']);

/**
 * Finds saved objects by id. Objects keep their order from one snapshot to the next, so asking in
 * that order costs one comparison; the index is only built when the order differs.
 */
function savedById(list: readonly ObjectSnapshot[]): (id: number) => ObjectSnapshot | undefined {
  let next = 0;
  let index: Map<number, ObjectSnapshot> | undefined;
  return (id) => {
    const expected = list[next++];
    if (expected?.id === id) return expected;
    index ??= new Map(list.map((o) => [o.id, o]));
    return index.get(id);
  };
}

/** Deep copy of the plain data in a saved state. */
function copyData<T>(value: T): T {
  if (typeof value !== 'object' || value === null) return value;
  if (Array.isArray(value)) return value.map(copyData) as T;
  const proto: unknown = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return value;
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, copyData(v)])) as T;
}

/** Own keys of an object seen last, and those that are data of the game. */
const DATA_KEYS = new WeakMap<object, { all: string[]; data: string[] }>();

/** The fields of `target` a snapshot saves, without testing each one when there is no new field. */
function dataKeys(target: object, skip: ReadonlySet<string>): string[] {
  const all = Object.keys(target);
  const known = DATA_KEYS.get(target);
  if (known?.all.length === all.length) {
    let i = 0;
    while (i < all.length && known.all[i] === all[i]) i++;
    if (i === all.length) return known.data;
  }
  const data = all.filter((k) => !skip.has(k));
  DATA_KEYS.set(target, { all, data });
  return data;
}

type SavedCore = ObjectSnapshot['core'];

function initialSortOffset(o: GameObject): number | undefined {
  return (o.constructor as typeof GameObject).sortOffset;
}

function captureCore(o: GameObject): SavedCore {
  return {
    x: o.x,
    y: o.y,
    rotation: o.rotation,
    scaleX: o.scale.x,
    scaleY: o.scale.y,
    alpha: o.alpha,
    visible: o.visible,
    zIndex: o.zIndex,
    ...(o.elevation !== 0 && { elevation: o.elevation }),
    ...(o.holding > 0 && { holding: o.holding }),
    ...(o.sortOffset !== initialSortOffset(o) && { sortOffset: o.sortOffset ?? null }),
    vx: o.velocity.x,
    vy: o.velocity.y,
    player: o.player,
    tags: [...o.tags],
    hitbox: encode(o.hitbox),
    collision: encode(o.collision),
  };
}

/** `true` when {@link captureCore} would give `core` again. Keep the two lists of fields alike. */
function isCore(o: GameObject, core: SavedCore): boolean {
  return (
    Object.is(o.x, core.x) &&
    Object.is(o.y, core.y) &&
    Object.is(o.velocity.x, core.vx) &&
    Object.is(o.velocity.y, core.vy) &&
    Object.is(o.rotation, core.rotation) &&
    Object.is(o.scale.x, core.scaleX) &&
    Object.is(o.scale.y, core.scaleY) &&
    Object.is(o.alpha, core.alpha) &&
    o.visible === core.visible &&
    Object.is(o.zIndex, core.zIndex) &&
    o.player === core.player &&
    Object.is(o.elevation === 0 ? undefined : o.elevation, core.elevation) &&
    Object.is(o.holding > 0 ? o.holding : undefined, core.holding) &&
    (o.sortOffset === initialSortOffset(o)
      ? core.sortOffset === undefined
      : Object.is(o.sortOffset ?? null, core.sortOffset)) &&
    o.tags.size === core.tags.length &&
    (o.tags.size === 0 || [...o.tags].every((tag, i) => tag === core.tags[i])) &&
    isEncodedAs(o.hitbox, core.hitbox) &&
    isEncodedAs(o.collision, core.collision)
  );
}

function captureData(target: object, keys: string[], before?: Record<string, Encoded>) {
  return before && areFieldsEncodedAs(target, keys, before) ? before : encodeFields(target, keys);
}

const isShared = <T extends object>(value: T, before: T | undefined): before is T =>
  before !== undefined && isEncodedAs(value, before);

/** State of one object. What did not change since `before` is shared with it. */
function captureObject(
  o: GameObject,
  layers: ReadonlyMap<PixiContainer | null, string>,
  before: ObjectSnapshot | undefined,
): ObjectSnapshot {
  const type = nameOf(o.constructor as typeof GameObject);
  const parent = o.parent instanceof GameObject ? o.parent.id : undefined;
  const layer = parent === undefined ? layers.get(o.parent) : undefined;
  const core = before && isCore(o, before.core) ? before.core : captureCore(o);
  const keys = (o.constructor as typeof GameObject).serialize ?? dataKeys(o, o.engineKeys);
  const data = captureData(o, keys, before?.data);
  const captured = o.snapshotState(before?.state);
  const state = isShared(captured, before?.state) ? before!.state : captured;
  let same = before?.behaviors.length === o.behaviors.length;
  const behaviors = o.behaviors.map((b, i) => {
    const old = before?.behaviors[i];
    const saved = captureData(b, dataKeys(b, BEHAVIOR_KEYS), old?.data);
    if (old && saved === old.data && old.enabled === b.enabled) return old;
    same = false;
    return { enabled: b.enabled, data: saved };
  });
  let animation = o instanceof Sprite && o.animator ? o.animator.capture() : undefined;
  if (animation && isShared(animation, before?.animation)) animation = before!.animation;
  // The parts are shared by now: comparing references is enough.
  if (
    before &&
    same &&
    type === before.type &&
    parent === before.parent &&
    layer === before.layer &&
    core === before.core &&
    data === before.data &&
    state === before.state &&
    animation === before.animation
  )
    return before;
  return { id: o.id, type, parent, layer, core, data, state, behaviors, animation };
}

/** Audio bound to a scene: keys are looked up in the scene's folder first. */
export interface SceneAudio {
  /** Plays a sound effect by key (`'coin'`) or path. */
  play(key: AssetKey, options?: PlayOptions): SoundHandle;
  /** Starts a music track, replacing the current one (`fade`), at once or on the beat (`on`). */
  music(key: AssetKey, options?: MusicOptions): MusicHandle;
  /** Reads or changes the intensity of the music, 0 to 1, which its layers follow. */
  intensity(value?: number, fade?: number): number;
  /** Stops the music, fading out over `fade` milliseconds. */
  stopMusic(options?: { fade?: number; on?: MusicCue }): void;
}

function isInside(node: PixiContainer, root: PixiContainer): boolean {
  for (let at: PixiContainer | null = node; at; at = at.parent) if (at === root) return true;
  return false;
}

/**
 * What a cached layer's picture is drawn from: the count of its objects and, for each, its place,
 * turn, scale, opacity, visibility, child count and picture (texture or text). Equal keys, equal
 * pictures.
 */
function layerKey(layer: PixiContainer): string {
  let key = `${layer.children.length}`;
  for (const child of layer.children) {
    // `_position` is Pixi's drawn point: a game object's `x` is its logical place, which stays
    // put while the display slides toward it between two steps.
    const c = child as PixiContainer & {
      _position: { x: number; y: number };
      texture?: { uid: number };
      text?: unknown;
    };
    const { x, y } = c._position;
    key += `|${c.uid}:${x},${y},${c.rotation},${c.scale.x},${c.scale.y},${c.alpha},${c.visible ? 1 : 0},${c.children.length}`;
    if (c.texture) key += `,t${c.texture.uid}`;
    if (c.text !== undefined) key += `,${String(c.text)}`;
  }
  return key;
}

/**
 * Base class of every scene. A scene lives in `scenes/<name>/<name>.scene.ts` and is the default
 * export of that file; `P` types the parameters passed by `goto(name, params)`.
 *
 * @example
 * ```ts
 * export default class Battle extends Scene<{ enemy?: string }> {
 *   static assets = ['./assets/arena.png', '@assets/music/battle.ogg'];
 *   player!: Player;
 *
 *   create() {
 *     this.player = this.spawn(Player, { x: 320, y: 540 });
 *     this.audio.music('battle', { fade: 800 });
 *   }
 *   update() {
 *     if (this.input.pressed('pause')) this.game.overlay('pause');
 *   }
 * }
 * ```
 */
export abstract class Scene<P = void> {
  /** Files preloaded before `create()`, relative to the scene folder; a path ending with `/` loads a whole folder. */
  static assets: string[] | undefined;
  /** Draw layers of the world, back to front. `'hud'` is always available and ignores cameras. */
  static layers: string[] = ['main'];
  /**
   * Layers whose picture is kept in a texture and drawn again only when it changes: backgrounds,
   * decor, boards that stay still while the game moves above them. A cached layer is redrawn when
   * an object is added to it or leaves it, when one of its objects moves, turns, scales, fades,
   * shows, hides or changes picture or text, when the text resolution changes (window, zoom), and
   * when {@link Scene.refreshLayer} asks. A change deeper inside an object (a child of its own, a
   * redrawn graphic) needs `refreshLayer`. Empty by default: no layer is cached.
   *
   * @example
   * ```ts
   * static layers = ['board', 'main'];
   * static cachedLayers = ['board'];
   * ```
   */
  static cachedLayers: string[] = [];
  /**
   * Layers that draw their objects by depth instead of spawn order, so a character walks behind a
   * tree and in front of it: `{ actors: 'y' }`. See {@link LayerSort}.
   */
  static layerSort: Record<string, LayerSort> | undefined;
  /**
   * Keeps the images of this scene after it ends, on the graphics card too. By default those that
   * no other running or preloaded scene needs leave it, and memory with `freeImages` in the config.
   */
  static keepAssets = false;
  /**
   * Leaves out of the picture what no camera shows: parts of tile maps, and the objects that ask
   * for it with `cullable = true`. Their logic runs all the same. `false` draws everything.
   */
  static culling = true;
  /** World size: `onLeave`, `destroyOutsideLayout` and the default camera bounds. Defaults to the design size, without bounds. */
  static size:
    | {
        /** World width, in pixels. */
        width: number;
        /** World height, in pixels. */
        height: number;
      }
    | undefined;

  /** The running game. */
  game!: Game;
  /** Scene name (its folder). */
  name = '';
  /** Root display container. */
  readonly stage = new PixiContainer();
  /** World container, moved by the camera; holds the layers. */
  readonly world = new PixiContainer();
  /** Screen-space container drawn above the world (scores, HUD). */
  readonly hud = new PixiContainer();
  /** Events of this scene, for the game's own messages; listeners go away with the scene. */
  readonly events = new EventBus<SceneEvents>();
  /** Timers on the game clock; prefer {@link Scene.after} and {@link Scene.every}. */
  readonly timers = new Timers();
  /** Running tweens; prefer {@link Scene.tween}. */
  readonly tweens = new Tweens();
  /** Collision detection between the scene's objects: queries, raycasts, solid tiles. */
  readonly collisions: CollisionWorld;
  /** Cleanups run when the scene ends; add unsubscribe functions and handles to it. */
  readonly disposables = new Disposables();
  /** Scene random generator, seeded from the game's. */
  random = new Random(0);
  /** Every camera, main camera first; see {@link Scene.addCamera}. */
  readonly cameras: Camera[] = [];
  /** Fixed steps run since `create()`. */
  steps = 0;
  /**
   * `true` while several machines simulate this scene together (`rollback` of `@blacklight/net`
   * sets it): rules must then not depend on the settings of one player.
   */
  synced = false;
  /**
   * Called every step after the objects and before collision detection; packages such as
   * `@blacklight/physics` step their world here.
   */
  readonly afterObjects = new Set<(dt: number) => void>();
  /** Scenes hosted inside this one. */
  readonly hosted: Scene<never>[] = [];
  /** The zoom this scene's texts were last drawn for, in quarter steps. */
  private textZoom = 4;
  /** The scene hosting this one, if any. */
  host: Scene<never> | undefined;
  /** Rectangle in the host's HUD, for hosted scenes. */
  hostRect: Rect | undefined;

  private readonly objectList: GameObject[] = [];
  private readonly objectIndex = new ObjectIndex(this.objectList);
  private readonly layerMap = new Map<string, PixiContainer>();
  private readonly view = new PixiContainer();
  private nextId = 1;
  private split: { camera: Camera; texture: RenderTexture; sprite: PixiSprite }[] = [];
  private cameraPrev: Point[] = [];
  private sceneAudio: SceneAudio | undefined;
  /** Every camera of a split screen, while they draw one after the other. */
  private splitViews: View[] | undefined;
  /** @internal Objects the last frame left out, for the profiler. */
  culled = 0;

  constructor() {
    this.collisions = new CollisionWorld(() => this.objectList);
  }

  /** Called once when the scene starts, with the parameters given to `goto`. */
  create(_params: P): void | Promise<void> {}

  /** Called at every fixed step, before the objects. */
  update(): void {}

  /**
   * Called once per displayed frame after the logic steps.
   * @param _alpha - Interpolation factor between the last step and the next, in [0, 1).
   */
  render(_alpha: number): void {}

  /** Called when the scene stops. Its objects are destroyed afterwards. */
  destroy(): void {}

  /** Design width in virtual pixels (the host rectangle for hosted scenes). */
  get width(): number {
    return this.hostRect?.width ?? this.game.config.resolution.width;
  }

  /** Design height in virtual pixels. */
  get height(): number {
    return this.hostRect?.height ?? this.game.config.resolution.height;
  }

  /** World area used for `onLeave` and object culling. */
  get bounds(): Rect {
    const size = (this.constructor as typeof Scene).size;
    return { x: 0, y: 0, width: size?.width ?? this.width, height: size?.height ?? this.height };
  }

  /** The main camera. */
  get camera(): Camera {
    return this.cameras[0]!;
  }

  /** The game's input: actions, keys, gamepads, pointer (same as `game.input`). */
  get input(): InputManager {
    return this.game.input;
  }

  /**
   * Screens of this scene (`@blacklight/ui`): `this.ui.open(Hud)`, `this.ui.push('PauseMenu')`.
   * They close when the scene ends.
   */
  get ui(): SceneUi {
    if (!this.game.ui) {
      throw new Error(
        'No UI layer: add @blacklight/ui to the game (`pnpm blacklight add @blacklight/ui`, then `pnpm add vue`).',
      );
    }
    return this.game.ui.forScene(this as Scene<never>);
  }

  /** Sound and music; keys are looked up in this scene's folder first. */
  get audio(): SceneAudio {
    const prefer = [`scenes/${this.name}`];
    this.sceneAudio ??= {
      play: (key, options) => this.game.audio.play(key, options, prefer),
      music: (key, options) => this.game.audio.music(key, options, prefer),
      intensity: (value, fade) => this.game.audio.intensity(value, fade),
      stopMusic: (options) => this.game.audio.stopMusic(options),
    };
    return this.sceneAudio;
  }

  /** Pointer in world coordinates of the main camera. */
  get pointer(): ScenePointer {
    const p = this.game.input.pointer;
    const screen = this.hostRect
      ? { x: p.x - this.hostRect.x, y: p.y - this.hostRect.y }
      : { x: p.x, y: p.y };
    const world = this.camera.toWorld(screen);
    return { ...world, screen, down: p.down, pressed: p.pressed, released: p.released };
  }

  /** Pixels per text pixel on screen: the window's scale and this scene's camera zoom, at most 4. */
  private get textResolution(): number {
    return Math.min(4, Math.max(1, this.game.textResolution * this.camera.zoom));
  }

  /**
   * Draws this scene's texts at the size they appear. Called when the window or the zoom changes;
   * a zoom in progress only redraws them every quarter step, as drawing a text is not free.
   */
  refreshTextResolution(): void {
    this.textZoom = Math.round(this.camera.zoom * 4);
    for (const object of this.objects) {
      if (object instanceof Text) object.setScreenResolution(this.textResolution);
    }
    for (const scene of this.hosted) scene.refreshTextResolution();
  }

  private followCameraZoom(): void {
    if (Math.round(this.camera.zoom * 4) !== this.textZoom) this.refreshTextResolution();
  }

  /** Living objects in spawn order. */
  get objects(): readonly GameObject[] {
    return this.objectList;
  }

  /** The container of a layer (`'hud'` for screen space). */
  layer(name: string): PixiContainer {
    if (name === 'hud') return this.hud;
    const layer = this.layerMap.get(name);
    if (!layer) {
      throw new Error(
        `Unknown layer "${name}".${didYouMean(name, this.layerMap.keys())} Declare it in \`static layers\` of the scene.`,
      );
    }
    return layer;
  }

  /**
   * Creates an object and adds it to the scene. `Type` is a class or a registered name; names
   * defined in this scene's `objects/` folder shadow global ones.
   *
   * @example
   * ```ts
   * const coin = this.spawn(Coin, { x: 200, y: 300 });
   * this.spawn('Shadow', { x: 900, y: 540, layer: 'enemies' });
   * ```
   */
  spawn<T extends GameObject>(Type: GameObjectClass<T> | (new () => T), props?: SpawnProps<T>): T;
  spawn(Type: ObjectName, props?: SpawnProps<GameObject> & Record<string, unknown>): GameObject;
  spawn(Type: string | (new () => GameObject), props: Record<string, unknown> = {}): GameObject {
    const Class = typeof Type === 'string' ? this.game.objectClass(Type, this.name) : Type;
    const object = new Class();
    const { layer, parent, ...rest } = props as { layer?: string; parent?: GameObject };
    this.applyProps(object, rest);
    return this.add(object, { layer, parent });
  }

  /**
   * Spawns the objects placed in a layout file (`<name>.layout.json`, saved by the VS Code scene
   * editor), in order. Returns them.
   *
   * @example
   * ```ts
   * import layout from './level.layout.json';
   * create() {
   *   this.load(layout);
   *   this.player = this.find('Player')!;
   * }
   * ```
   */
  load(layout: SceneLayout): GameObject[] {
    return loadLayout(this as Scene<never>, layout);
  }

  /** Spawns `count` objects; `props` receives the index. */
  spawnMany<T extends GameObject>(
    Type: GameObjectClass<T> | (new () => T),
    count: number,
    props: (index: number) => SpawnProps<T>,
  ): T[] {
    return Array.from({ length: count }, (_, i) => this.spawn(Type, props(i)));
  }

  private applyProps(object: GameObject, props: Record<string, unknown>): void {
    for (const [key, value] of Object.entries(props)) {
      if (key === 'scale') {
        if (typeof value === 'number') object.scale.set(value);
        else object.scale.set((value as Point).x, (value as Point).y);
      } else if (key === 'velocity') {
        object.velocity.copy(value as Point);
      } else {
        (object as unknown as Record<string, unknown>)[key] = value;
      }
    }
  }

  /**
   * Adds an object created with `new` (spawn does this for you). Children of `parent` move with it.
   */
  add<T extends GameObject>(object: T, options: { layer?: string; parent?: GameObject } = {}): T {
    const container = options.parent ?? this.layer(options.layer ?? this.defaultLayer);
    container.addChild(object);
    this.attach(object);
    return object;
  }

  private attach(object: GameObject, create = true): void {
    object.scene = this as Scene<never>;
    object.game = this.game;
    if (!object.id) object.id = this.nextId++;
    else this.nextId = Math.max(this.nextId, object.id + 1);
    object.prevX = object.x;
    object.prevY = object.y;
    object.prevElevation = object.elevation;
    this.objectList.push(object);
    this.objectIndex.add(object);
    this.game.rememberClass(object.constructor as typeof GameObject);
    if (object instanceof Sprite && !object.animator)
      object.initSheet(this.game.sheets.get(object.constructor as typeof Sprite));
    if (object instanceof Text) object.setScreenResolution(this.textResolution);
    object.onAttach();
    const type = object.constructor as typeof GameObject;
    if (object.behaviors.length === 0)
      for (const spec of type.behaviors ?? []) object.behaviors.push(spec());
    for (const behavior of object.behaviors) (behavior as unknown as Behavior).attach(object);
    // Children added before the object joined the scene join with it.
    for (const child of object.children)
      if (child instanceof GameObject && !child.scene) this.attach(child, create);
    if (create) object.create();
  }

  /** @internal Called by `GameObject.destroy`. */
  forget(object: GameObject): void {
    const index = this.objectList.indexOf(object);
    if (index >= 0) {
      this.objectList.splice(index, 1);
      this.objectIndex.remove(object);
    }
    this.collisions.remove(object);
    this.tweens.stopTweensOf(object);
  }

  /** First object with that name, tag or class. */
  find<T extends GameObject = GameObject>(
    what: ObjectName | (string & {}) | (abstract new (...args: never[]) => T),
  ): T | undefined {
    return this.objectIndex.matching(what).find((o) => o.alive) as T | undefined;
  }

  /** Every object with that name, tag or class. */
  findAll<T extends GameObject = GameObject>(
    what: ObjectName | (string & {}) | (abstract new (...args: never[]) => T),
  ): T[] {
    return this.objectIndex.matching(what).filter((o) => o.alive) as T[];
  }

  /** Object with that id. */
  byId(id: number): GameObject | undefined {
    return this.objectIndex.byId(id);
  }

  /** @internal Id of the last object spawned. */
  get newestId(): number {
    return this.nextId - 1;
  }

  /** Runs `callback` after `ms` of game time, unless the scene ends first. */
  after(ms: number, callback: () => void, options?: TimerOptions): Unsubscribe {
    return this.timers.after(ms, callback, options);
  }

  /** Runs `callback` every `ms` of game time while the scene runs. */
  every(ms: number, callback: () => void): Unsubscribe {
    return this.timers.every(ms, callback);
  }

  /** Animates numeric properties of any object on the game clock. */
  tween(target: object, to: Record<string, number>, options?: TweenOptions): Tween {
    return this.tweens.add(target, to, options);
  }

  /** Listens to a bus until the scene ends. */
  listen<E extends object, K extends keyof E>(
    bus: EventBus<E>,
    name: K,
    listener: (payload: E[K]) => void,
  ): Unsubscribe {
    return this.disposables.add(bus.on(name, listener));
  }

  /** First object or solid tile hit by the segment. */
  raycast(
    from: Point,
    to: Point,
    filter?: (object: GameObject) => boolean,
  ): RaycastHit | undefined {
    return this.collisions.raycast(from, to, filter);
  }

  /** Objects overlapping a shape. */
  query(shape: WorldShape, filter?: (object: GameObject) => boolean): GameObject[] {
    return this.collisions.query(shape, filter);
  }

  /** Stops this scene and starts another one (from the top-level scene). */
  goto(name: SceneName, params?: unknown, options?: GotoOptions): Promise<void> {
    return this.game.goto(name, params, options);
  }

  /**
   * Runs another scene inside this one, in a rectangle of this scene's HUD (virtual pixels).
   * The hosted scene has its own camera and objects and is updated with this one.
   */
  async hostScene(name: SceneName, rect: Rect, params?: unknown): Promise<Scene<never>> {
    const scene = await this.game.instantiate(name);
    scene.host = this as Scene<never>;
    scene.hostRect = { ...rect };
    const frame = new PixiContainer();
    frame.position.set(rect.x, rect.y);
    const mask = new PixiGraphics().rect(0, 0, rect.width, rect.height).fill(0xffffff);
    frame.addChild(mask, scene.stage);
    scene.stage.mask = mask;
    this.hud.addChild(frame);
    this.hosted.push(scene);
    await scene.start(params);
    return scene;
  }

  /** Stops a hosted scene. */
  closeHosted(scene: Scene<never>): void {
    const index = this.hosted.indexOf(scene);
    if (index < 0) return;
    this.hosted.splice(index, 1);
    const frame = scene.stage.parent;
    scene.dispose();
    frame?.destroy({ children: true });
  }

  /**
   * Adds a camera drawing to part of the screen (fractions of the design size). With more than
   * one camera the screen is split; up to 4.
   */
  addCamera(viewport: Rect): Camera {
    if (this.cameras.length >= 4) throw new Error('A scene has at most 4 cameras.');
    const camera = this.makeCamera();
    camera.viewport = { ...viewport };
    this.cameras.push(camera);
    return camera;
  }

  /** Removes a camera added with {@link Scene.addCamera}. The main camera is never removed. */
  removeCamera(camera: Camera): void {
    if (this.cameras.length <= 1) return;
    const index = this.cameras.indexOf(camera);
    if (index >= 0) this.cameras.splice(index, 1);
  }

  /**
   * Captures the state of every object, the random generator and the cameras (RT-19).
   *
   * @param previous - An earlier snapshot of this scene, for code that takes one at every step
   *   (rollback, replays): the records of objects that did not change are shared with it instead of
   *   copied. The result holds the same data either way. Treat snapshots as read-only.
   */
  snapshot(previous?: SceneSnapshot): SceneSnapshot {
    const objectTimers = new Map<number, TimersState>();
    const layers = new Map<PixiContainer | null, string>([[this.hud, 'hud']]);
    for (const [name, container] of this.layerMap) layers.set(container, name);
    const before = previous && savedById(previous.objects);
    const objects: ObjectSnapshot[] = [];
    for (const o of this.objectList) {
      if (!o.alive) continue;
      objectTimers.set(o.id, o.timers.capture());
      objects.push(captureObject(o, layers, before?.(o.id)));
    }
    return {
      scene: this.name,
      steps: this.steps,
      nextId: this.nextId,
      random: this.random.state,
      cameras: this.cameras.map((c) => ({
        x: c.x,
        y: c.y,
        zoom: c.zoom,
        rotation: c.rotation,
        viewport: { ...c.viewport },
        bounds: c.bounds ? { ...c.bounds } : null,
        follow: c.following instanceof GameObject ? c.following.id : undefined,
        followOptions: JSON.parse(JSON.stringify(c.followSettings)) as FollowOptions,
      })),
      objects,
      // Tests and tools run scenes against partial games, without a state.
      ...(this.game.state && { state: this.game.state.capture() }),
      memory: {
        timers: this.timers.capture(),
        objectTimers,
        collisions: this.collisions.capture(),
      },
    };
  }

  /**
   * Returns to a snapshot: objects that did not exist are destroyed, missing ones re-created
   * (without calling `create()`), and every saved field restored.
   *
   * @param options - `state: false` leaves `game.state` as it is: use it to bring back a room as
   *   the player left it without undoing what happened elsewhere since.
   */
  restore(
    snapshot: SceneSnapshot,
    options: {
      /** Restore the values of `game.state` too. @defaultValue `true` */
      state?: boolean;
    } = {},
  ): void {
    if (snapshot.scene !== this.name) {
      throw new Error(
        `This snapshot is of scene "${snapshot.scene}"; it cannot be restored into "${this.name}".`,
      );
    }
    const created = new Set<GameObject>();
    const wanted = new Set(snapshot.objects.map((o) => o.id));
    for (const object of [...this.objectList])
      if (!wanted.has(object.id) && object.alive) object.destroy();
    const byId = new Map(this.objectList.map((o) => [o.id, o]));
    const ordered = [...snapshot.objects].sort(
      (a, b) => (a.parent === undefined ? 0 : 1) - (b.parent === undefined ? 0 : 1),
    );
    for (const saved of ordered) {
      let object = byId.get(saved.id);
      if (object && nameOf(object.constructor as typeof GameObject) !== saved.type) {
        object.destroy();
        object = undefined;
      }
      if (!object) {
        const Class = this.game.objectClass(saved.type, this.name);
        object = new Class();
        object.id = saved.id;
        const parent = saved.parent !== undefined ? byId.get(saved.parent) : undefined;
        (parent ?? this.layer(saved.layer ?? this.defaultLayer)).addChild(object);
        this.attach(object, false);
        byId.set(saved.id, object);
        created.add(object);
      }
    }
    const lookup = (id: number) => byId.get(id);
    for (const saved of snapshot.objects) {
      const o = byId.get(saved.id)!;
      const c = saved.core;
      o.elevation = c.elevation ?? 0;
      o.holding = c.holding ?? 0;
      o.sortOffset =
        c.sortOffset === undefined
          ? (o.constructor as typeof GameObject).sortOffset
          : (c.sortOffset ?? undefined);
      o.teleport(c.x, c.y);
      o.rotation = c.rotation;
      o.scale.set(c.scaleX, c.scaleY);
      o.alpha = c.alpha;
      o.visible = c.visible;
      o.zIndex = c.zIndex;
      o.velocity.set(c.vx, c.vy);
      o.player = c.player;
      o.tags.clear();
      for (const tag of c.tags) o.tags.add(tag);
      o.hitbox = decode(c.hitbox, lookup) as GameObject['hitbox'];
      o.collision = decode(c.collision, lookup) as GameObject['collision'];
      applyFields(o, saved.data, lookup);
      // A copy: an object may keep the value and change it, and the snapshot may be restored again.
      o.restoreState(copyData(saved.state));
      if (created.has(o)) o.onRestore?.();
      saved.behaviors.forEach((b, i) => {
        const behavior = o.behaviors[i];
        if (!behavior) return;
        behavior.enabled = b.enabled;
        applyFields(behavior, b.data, lookup);
      });
      if (saved.animation && o instanceof Sprite && o.animator) {
        o.animator.restore(saved.animation);
        o.syncFrame();
      }
      const timers = snapshot.memory?.objectTimers.get(saved.id);
      if (timers) o.timers.restore(timers);
    }
    // Same update order and ids as when the snapshot was taken: re-created objects were appended,
    // and objects spawned after a rollback must get the ids they had the first time.
    const order = new Map(snapshot.objects.map((o, i) => [o.id, i]));
    this.objectList.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
    this.objectIndex.reset();
    this.steps = snapshot.steps;
    this.nextId = snapshot.nextId;
    this.random.state = [...snapshot.random];
    snapshot.cameras.forEach((saved, i) => {
      const camera = this.cameras[i] ?? this.addCamera(saved.viewport);
      const { follow, followOptions, bounds, ...rest } = saved;
      Object.assign(camera, rest);
      camera.bounds = bounds ?? undefined;
      const target = follow !== undefined ? byId.get(follow) : undefined;
      if (target) camera.follow(target, followOptions);
      else camera.unfollow();
    });
    while (this.cameras.length > snapshot.cameras.length) this.removeCamera(this.cameras.at(-1)!);
    if (snapshot.memory) this.timers.restore(snapshot.memory.timers);
    if (snapshot.memory?.collisions) this.collisions.restore(snapshot.memory.collisions, lookup);
    // Last: listeners of `game.state` see the restored scene. Snapshots written before it existed
    // have none and leave it alone.
    if (snapshot.state && options.state !== false) this.game.state?.restore(snapshot.state);
  }

  // Engine side.

  /** @internal Sets up containers and cameras; called before `create()`. */
  init(game: Game, name: string): void {
    this.game = game;
    this.name = name;
    game.holdImages?.(this as Scene<never>);
    this.random = new Random(game.random.int(0, 2 ** 31));
    this.cosmetic = new Random(`${name}:${this.random.state.join(',')}`);
    const { layers, layerSort = {} } = this.constructor as typeof Scene;
    for (const name of Object.keys(layerSort)) {
      if (layers.includes(name)) continue;
      throw new Error(
        `\`static layerSort\` of this scene sorts the layer "${name}", which \`static layers\` does not declare.${didYouMean(name, layers)}`,
      );
    }
    for (const layer of layers) {
      const sort = layerSort[layer];
      const container = sort
        ? new DepthLayer(layer, sort)
        : new PixiContainer({ sortableChildren: true, label: layer });
      this.layerMap.set(layer, container);
      this.world.addChild(container);
    }
    for (const name of (this.constructor as typeof Scene).cachedLayers) {
      const container = this.layerMap.get(name);
      if (!container) {
        throw new Error(
          `\`static cachedLayers\` of this scene caches the layer "${name}", which \`static layers\` does not declare.${didYouMean(name, layers)}`,
        );
      }
      this.cached.set(container, { key: '', resolution: 0 });
    }
    this.view.addChild(this.world);
    this.stage.addChild(this.view, this.hud);
    this.cameras.push(this.makeCamera());
  }

  /** Random generator for cosmetic effects (camera shake), so they do not shift `random`. */
  private cosmetic = new Random(0);

  private makeCamera(): Camera {
    const camera = new Camera(
      () => ({ width: this.width, height: this.height }),
      () => this.cosmetic,
      () => {
        const v = this.game.viewport;
        // Split screens render the design area of each viewport; one camera shows the whole visible area.
        return this.hostRect || !v || this.cameras.length > 1
          ? { width: this.width, height: this.height }
          : { width: v.visibleWidth, height: v.visibleHeight };
      },
    );
    const size = (this.constructor as typeof Scene).size;
    if (size) camera.bounds = { x: 0, y: 0, width: size.width, height: size.height };
    return camera;
  }

  /** Layer used when `spawn` / `add` get none: `'main'` when declared, else the first layer. */
  get defaultLayer(): string {
    const layers = (this.constructor as typeof Scene).layers;
    return layers.includes('main') ? 'main' : (layers[0] ?? 'main');
  }

  /** @internal Parameters given to `create()`; hot reload creates the new version with them. */
  params: unknown;

  /** @internal Runs `create()`. */
  async start(params: unknown): Promise<void> {
    this.params = params;
    await this.create(params as P);
  }

  /** @internal One fixed step. */
  step(dt: number): void {
    this.steps++;
    this.keepCameraPositions();
    for (const object of this.objectList) {
      object.prevX = object.x;
      object.prevY = object.y;
      object.prevElevation = object.elevation;
    }
    this.timers.advance(dt * 1000);
    this.update();
    // The objects of the step's start: those spawned during it wait for the next. One array is
    // reused (a rollback runs several steps a frame); a nested step of this scene cannot happen.
    const list = this.stepList;
    for (const object of this.objectList) list.push(object);
    try {
      for (const object of list) if (object.alive) object.step(dt);
    } finally {
      list.length = 0;
    }
    for (const hook of this.afterObjects) hook(dt);
    this.collisions.step(this.bounds, this.synced);
    this.tweens.step(dt * 1000);
    for (const camera of this.cameras) camera.step(dt * 1000);
    this.game.audio.updateListener({ x: this.camera.x, y: this.camera.y });
    for (const scene of [...this.hosted]) scene.step(dt);
  }

  private readonly stepList: GameObject[] = [];

  /** Camera positions at the start of the step, for interpolation; the points are reused. */
  private keepCameraPositions(): void {
    const prev = this.cameraPrev;
    prev.length = this.cameras.length;
    for (let i = 0; i < this.cameras.length; i++) {
      const camera = this.cameras[i]!;
      const point = (prev[i] ??= { x: 0, y: 0 });
      point.x = camera.x;
      point.y = camera.y;
    }
  }

  /** @internal Shows the scene where it is, without sliding from the step before: it stands still. */
  settle(): void {
    this.keepCameraPositions();
    for (const object of this.objectList) {
      object.prevX = object.x;
      object.prevY = object.y;
      object.prevElevation = object.elevation;
    }
    for (const scene of this.hosted) scene.settle();
  }

  /** @internal Draws one frame. */
  draw(alpha: number): void {
    const round = this.game.config.resolution.pixelArt;
    for (const object of this.objectList) object.interpolate(alpha, round);
    this.followCameraZoom();
    this.render(alpha);
    if (this.cameras.length === 1) {
      this.clearSplit();
      if (this.world.parent !== this.view) this.view.addChildAt(this.world, 0);
      this.placeWorld(this.camera, 0, alpha, 0, 0);
      this.prepareMaps(this.screenViews());
      this.sortLayers();
    } else {
      this.drawSplit(alpha);
    }
    for (const scene of this.hosted) scene.draw(alpha);
  }

  private sortLayers(): void {
    for (const layer of this.layerMap.values()) if (layer instanceof DepthLayer) layer.refresh();
    if (this.cached.size > 0) this.updateCachedLayers();
  }

  /** Cached layers (`static cachedLayers`) and what their texture was last drawn from. */
  private readonly cached = new Map<PixiContainer, { key: string; resolution: number }>();

  /**
   * Draws a cached layer's texture again at the next frame (see `static cachedLayers`), after a
   * change inside one of its objects that the scene cannot see. Does nothing for other layers.
   *
   * @example
   * ```ts
   * this.boardTitle.text = 'Round 2';
   * this.refreshLayer('board');
   * ```
   */
  refreshLayer(name: string): void {
    const state = this.cached.get(this.layer(name));
    if (state) state.key = '';
  }

  /** Redraws the textures of cached layers whose content changed since they were drawn. */
  private updateCachedLayers(): void {
    const resolution = this.textResolution * (this.game.app?.renderer?.resolution ?? 1);
    for (const [layer, state] of this.cached) {
      const key = layerKey(layer);
      if (key === state.key && resolution === state.resolution) continue;
      if (resolution !== state.resolution || !layer.isCachedAsTexture) {
        layer.cacheAsTexture({ resolution, antialias: true });
      } else {
        layer.updateCacheTexture();
      }
      state.key = key;
      state.resolution = resolution;
    }
  }

  /** Draws the parts of the maps that are about to show; all of them without views. */
  private prepareMaps(views: readonly View[] | undefined): void {
    const { culling } = this.constructor as typeof Scene;
    cullMaps(this.collisions.providers, culling ? views : undefined, true);
  }

  /** What the next frame shows: the whole screen, from the top of the display tree. */
  private screenViews(): View[] | undefined {
    const renderer = this.game.app?.renderer;
    if (!renderer) return undefined;
    let root: PixiContainer = this.stage;
    while (root.parent) root = root.parent;
    root.updateLocalTransform();
    const { width, height } = renderer.screen;
    return [{ root, transform: root.localTransform, width, height }];
  }

  /**
   * @internal Before every render of the Pixi renderer, the game's frame or any other picture of
   * the scene (a screenshot, a small map): leaves out what it does not show.
   */
  cull(view: View): void {
    if (!(this.constructor as typeof Scene).culling) return;
    let views: readonly View[] = [view];
    if (view.root === this.world && this.splitViews) views = this.splitViews;
    else if (!isInside(this.world, view.root)) views = [];
    // Maps can also be in the HUD, outside the world.
    cullMaps(this.collisions.providers, views.length > 0 ? views : [view], false);
    if (views.length > 0) this.culled = cullLayers(this.layerMap.values(), views);
    for (const scene of this.hosted) scene.cull(view);
  }

  private placeWorld(
    camera: Camera,
    index: number,
    alpha: number,
    originX: number,
    originY: number,
  ): void {
    const prev = this.cameraPrev[index] ?? camera;
    let x = prev.x + (camera.x - prev.x) * alpha + camera.shakeOffset.x;
    let y = prev.y + (camera.y - prev.y) * alpha + camera.shakeOffset.y;
    if (this.game.config.resolution.pixelArt) {
      x = Math.round(x * camera.zoom) / camera.zoom;
      y = Math.round(y * camera.zoom) / camera.zoom;
    }
    this.world.pivot.set(x, y);
    this.world.scale.set(camera.zoom);
    this.world.rotation = camera.rotation;
    this.world.position.set(
      originX + (camera.viewport.width * this.width) / 2,
      originY + (camera.viewport.height * this.height) / 2,
    );
  }

  private drawSplit(alpha: number): void {
    if (this.world.parent) this.world.parent.removeChild(this.world);
    const renderer = this.game.app.renderer;
    const resolution = renderer.resolution * (this.game.viewport?.scale ?? 1);
    if (
      this.split.length !== this.cameras.length ||
      this.split.some(
        (s, i) => s.camera !== this.cameras[i] || s.texture.source.resolution !== resolution,
      )
    ) {
      this.clearSplit();
      this.split = this.cameras.map((camera) => {
        const texture = RenderTexture.create({
          width: Math.max(1, camera.viewport.width * this.width),
          height: Math.max(1, camera.viewport.height * this.height),
          resolution,
        });
        const sprite = new PixiSprite(texture);
        sprite.position.set(camera.viewport.x * this.width, camera.viewport.y * this.height);
        this.view.addChild(sprite);
        return { camera, texture, sprite };
      });
    }
    // What one camera shows is drawn for all: hiding it from the others would change the draw list
    // at each of them.
    const views = this.split.map(({ camera, texture }, i) => {
      this.placeWorld(camera, i, alpha, 0, 0);
      this.world.updateLocalTransform();
      const { width, height } = texture;
      return { root: this.world, transform: this.world.localTransform.clone(), width, height };
    });
    this.prepareMaps([...views, ...(this.screenViews() ?? [])]);
    this.sortLayers();
    this.splitViews = views;
    this.split.forEach(({ camera, texture }, i) => {
      this.placeWorld(camera, i, alpha, 0, 0);
      renderer.render({ container: this.world, target: texture, clear: true });
    });
    this.splitViews = undefined;
  }

  private clearSplit(): void {
    for (const { texture, sprite } of this.split) {
      sprite.destroy();
      texture.destroy(true);
    }
    this.split = [];
  }

  /** @internal Stops the scene: user `destroy()`, objects, listeners, display. */
  dispose(): void {
    this.game.ui?.sceneEnded(this as Scene<never>);
    for (const scene of [...this.hosted]) this.closeHosted(scene);
    this.destroy();
    for (const object of [...this.objectList]) object.destroy();
    this.timers.clear();
    this.tweens.clear();
    this.events.clear();
    this.disposables.dispose();
    this.clearSplit();
    this.world.destroy({ children: true });
    this.stage.destroy({ children: true });
    this.game.releaseImages?.(this as Scene<never>);
  }

  /** @internal Resolves `static assets` entries to project paths. */
  static assetPaths(type: typeof Scene, name: string, all: string[]): string[] {
    const base = `scenes/${name}`;
    const out = new Set<string>();
    for (const file of all) if (file.startsWith(`${base}/assets/`)) out.add(file);
    for (const entry of type.assets ?? []) {
      const path = resolveProjectPath(entry, base);
      if (entry.endsWith('/')) {
        for (const file of all) if (file.startsWith(`${path}/`)) out.add(file);
      } else if (all.includes(path)) {
        out.add(path);
      } else {
        const variants = all.filter((f) => f.slice(0, f.lastIndexOf('.')) === path);
        if (variants.length === 0)
          throw new Error(
            `scenes/${name}: \`static assets\` lists "${entry}" but there is no file at ${path}.${didYouMean(path, all)}`,
          );
        for (const v of variants) out.add(v);
      }
    }
    return [...out];
  }
}
