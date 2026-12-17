import {
  GameObject,
  collide,
  type AnimationName,
  type AssetKey,
  type HitboxSpec,
  type Unsubscribe,
  type WorldShape,
} from '@blacklight/core';
import {
  Container,
  Matrix as PixiMatrix,
  Mesh,
  MeshGeometry,
  Rectangle,
  Sprite as PixiSprite,
  Texture,
} from 'pixi.js';
import type { SkeletonFile, SkeletonPart } from './format';
import { apply, compose, multiply } from './matrix';
import { SkeletonPlayer, type PlayerState } from './player';
import { attachmentOf, corners, list, resetPose, restPose, solve, type Pose } from './pose';
import { BONE, COLOR, boneAngle, prepare, type ReadyAttachment, type Skeleton } from './skeleton';

/** What an event of an animation gives to `onFrame()`. */
export interface SkeletalEvent {
  /** Name of the event in the file. */
  event: string;
  /** Animation it belongs to. */
  animation: string;
  /** Moment of the animation it is at, in ms. */
  time: number;
}

/** Options of {@link Skeletal.play}. */
export interface SkeletalPlayOptions {
  /** Starts over when it is already playing. */
  restart?: boolean;
  /** `2` plays twice as fast, `0` stops. Kept until the next animation. @defaultValue `1` */
  speed?: number;
  /** Time to go from the animation before to this one, in ms. @defaultValue `static blend` */
  blend?: number;
  /**
   * Animations of a higher layer go over those of the lower ones, for the bones they have keys for:
   * run on layer 0, shoot on layer 1. @defaultValue `0`
   */
  layer?: number;
}

/** A place in the scene, or an object to follow. */
export type AimTarget =
  | GameObject
  | {
      /** Horizontal position in the scene. */
      x: number;
      /** Vertical position in the scene. */
      y: number;
    };

interface Aimed {
  /** Object followed, or undefined for a point. */
  follow?: GameObject;
  x: number;
  y: number;
  weight?: number;
}

interface Held {
  bone: number;
  object: Container;
  holder: Container;
  above: number;
}

interface Drawn {
  attachment: ReadyAttachment;
  texture: Texture;
  node: PixiSprite | Mesh;
}

const IMAGES = ['png', 'webp', 'jpg', 'jpeg', 'avif'];
const textures = new WeakMap<Texture, Map<string, Texture>>();

/** A part of the image as a texture, made once for every character that uses it. */
function partTexture(image: Texture, name: string, part: SkeletonPart): Texture {
  let parts = textures.get(image);
  if (!parts) textures.set(image, (parts = new Map()));
  const key = `${name}:${Object.values(part)
    .map((v) => JSON.stringify(v))
    .join()}`;
  let texture = parts.get(key);
  if (texture) return texture;
  const { width, height, rotated, trim } = part;
  texture = new Texture({
    source: image.source,
    frame: new Rectangle(
      image.frame.x + part.x,
      image.frame.y + part.y,
      rotated ? height : width,
      rotated ? width : height,
    ),
    orig: new Rectangle(0, 0, trim?.width ?? width, trim?.height ?? height),
    ...(trim && { trim: new Rectangle(trim.x, trim.y, width, height) }),
    ...(rotated && { rotate: 2 }),
  });
  parts.set(key, texture);
  return texture;
}

/**
 * A character made of pictures held by bones, with the same methods as a sprite: `play()`,
 * `queue()`, `onFrame()`, `onEnd()`, `flipX`. Going from one animation to another is blended.
 *
 * The bones move at the fixed step, so what depends on them (hit boxes, the end of a gun) is the
 * same in a replay and for every player of an online game.
 *
 * @example
 * ```ts
 * import { Skeletal } from '@blacklight/skeletal';
 * import skeleton from './robot.skeleton.json';
 *
 * export default class Robot extends Skeletal {
 *   static skeleton = skeleton;
 *   static blend = 120;
 *   update() {
 *     this.play(this.velocity.length > 0 ? 'run' : 'idle');
 *     if (this.input.pressed('attack')) this.play('shoot', { layer: 1 });
 *   }
 * }
 * ```
 */
export class Skeletal extends GameObject {
  static override hitbox: HitboxSpec = 'auto';
  /** The character: an imported `.skeleton.json`, or what `importDragonBones()` gives. */
  static skeleton: SkeletonFile | undefined;
  /** Time to go from an animation to the next, in ms, unless `play()` says otherwise. */
  static blend: number | undefined;
  /** Animation it starts with. @defaultValue the first of the file */
  static animation: AnimationName | undefined;

  static override requiredAssets(): string[] {
    return this.skeleton ? [this.skeleton.image as AssetKey] : [];
  }

  /** The Pixi container of the pictures. */
  readonly view = new Container();
  private data: Skeleton | undefined;
  private player_: SkeletonPlayer | undefined;
  private pose!: Pose;
  private world = new Float64Array(0);
  private worn: string[] = [];
  private changed: Record<string, string | null> = {};
  private aims: Record<string, Aimed> = {};
  private flip = { x: false, y: false };
  private drawn: (Drawn | undefined)[] = [];
  private held: Held[] = [];
  private order = '';
  private box_: Exclude<HitboxSpec, 'auto' | 'none' | 'pixel'> | undefined;
  private readonly frameListeners = new Set<(event: SkeletalEvent) => void>();
  private readonly endListeners = new Set<(name: string) => void>();

  constructor() {
    super();
    this.addChild(this.view);
    const { skeleton } = this.constructor as typeof Skeletal;
    if (skeleton) this.load(skeleton);
    this.markEngineKeys();
  }

  private load(file: SkeletonFile): void {
    const type = this.constructor as typeof Skeletal;
    const before = this.player_?.save();
    const data = prepare(file, type.objectName ?? type.name);
    this.data = data;
    this.pose = restPose(data);
    this.world = new Float64Array(data.parents.length * 6);
    this.player_ = new SkeletonPlayer(
      data,
      {
        event: (event, animation, time) => {
          for (const listener of [...this.frameListeners]) listener({ event, animation, time });
        },
        end: (name) => {
          for (const listener of [...this.endListeners]) listener(name);
        },
      },
      { base: restPose(data), target: restPose(data) },
    );
    this.worn = this.worn.filter((skin) => data.skins.has(skin));
    for (const drawn of this.drawn) drawn?.node.destroy();
    this.drawn = data.ready.map(() => undefined);
    this.order = '';
    this.box_ = undefined;
    if (before?.length) this.player_.load(before);
    else {
      const first = type.animation ?? Object.keys(file.animations ?? {})[0];
      if (first !== undefined) this.player_.play(first, { blend: 0 });
    }
  }

  private get skeleton(): Skeleton {
    if (!this.data)
      throw new Error(
        `${this.objectName} has no skeleton. Give its class one: static skeleton = skeleton (import skeleton from './x.skeleton.json').`,
      );
    return this.data;
  }

  private get animations(): SkeletonPlayer {
    return this.skeleton && this.player_!;
  }

  /** @internal */
  override onAttach(): void {
    if (this.data) this.refresh();
  }

  // ─── Animations ───────────────────────────────────────────────────────────────────────────────

  /** Name of the animation of layer 0. */
  get animation(): string | undefined {
    return this.player_?.current()?.name ?? undefined;
  }

  /** Names of the animations of the skeleton. */
  get animationNames(): string[] {
    return Object.keys(this.data?.file.animations ?? {});
  }

  /** Moment of the animation of layer 0, in ms. */
  get time(): number {
    return this.player_?.current()?.time ?? 0;
  }

  /** Stops the animations where they are; aims and attached objects still follow. */
  get paused(): boolean {
    return this.player_?.paused ?? false;
  }
  set paused(value: boolean) {
    this.animations.paused = value;
  }

  /**
   * Plays an animation. Calling it every step with the same name keeps it running; `restart`
   * starts it over. Clears the `queue()` of the layer; the animation it replaces does not fire
   * `onEnd`.
   *
   * @throws Error when the skeleton has no such animation.
   * @example
   * ```ts
   * this.play('run', { blend: 150 });
   * this.play('wave', { layer: 1 }); // the arm waves, the legs run
   * ```
   */
  play(name: AnimationName, options: SkeletalPlayOptions = {}): this {
    this.animations.play(name, { ...options, blend: options.blend ?? this.blendTime });
    return this;
  }

  /**
   * Plays `name` after the current animation and those already queued: when one that does not loop
   * ends, or when one that loops gets to its end.
   *
   * @example
   * ```ts
   * this.play('attack').queue('idle');
   * ```
   */
  queue(name: AnimationName, options: Pick<SkeletalPlayOptions, 'layer'> = {}): this {
    this.animations.queue(name, options.layer ?? 0, this.blendTime);
    return this;
  }

  /**
   * Takes the animation of a layer away, with a blend: the bones go back to the layers under it, or
   * to rest for layer 0.
   *
   * @example
   * ```ts
   * this.play('shoot', { layer: 1 });
   * this.onEnd((name) => {
   *   if (name === 'shoot') this.stop({ layer: 1 });
   * });
   * ```
   */
  stop(options: Pick<SkeletalPlayOptions, 'layer' | 'blend'> = {}): this {
    this.animations.stop(options.layer ?? 0, options.blend ?? this.blendTime);
    return this;
  }

  private get blendTime(): number {
    return (this.constructor as typeof Skeletal).blend ?? 0;
  }

  /**
   * Listens to an event of the animations (`"events": [{ "at": 120, "name": "step" }]`). Returns a
   * function that removes the listener.
   *
   * @example
   * ```ts
   * this.onFrame('step', () => this.scene.audio.play('step'));
   * ```
   */
  onFrame(event: string, listener: (event: SkeletalEvent) => void): Unsubscribe {
    const wrapped = (fired: SkeletalEvent) => {
      if (fired.event === event) listener(fired);
    };
    this.frameListeners.add(wrapped);
    return () => this.frameListeners.delete(wrapped);
  }

  /**
   * Called when an animation that does not loop gets to its end, before the queued one starts. Not
   * called for an animation that `play()` replaces.
   *
   * @example
   * ```ts
   * this.onEnd((animation) => {
   *   if (animation === 'die') this.destroy();
   * });
   * ```
   */
  onEnd(listener: (animation: string) => void): Unsubscribe {
    this.endListeners.add(listener);
    return () => this.endListeners.delete(listener);
  }

  // ─── Looks ────────────────────────────────────────────────────────────────────────────────────

  /** Skins put on over `default`. */
  get skins(): readonly string[] {
    return this.worn;
  }

  /** Names of the skins of the skeleton. */
  get skinNames(): string[] {
    return [...(this.data?.skins.keys() ?? [])];
  }

  /**
   * Puts skins on over the default one, and takes the others off. Each fills the slots it has
   * pictures for; the last one wins.
   *
   * @throws Error when the skeleton has no such skin.
   * @example
   * ```ts
   * this.wear('armor', 'red-cape');
   * this.wear(); // the default skin alone
   * ```
   */
  wear(...skins: string[]): this {
    for (const skin of skins)
      if (!this.skeleton.skins.has(skin))
        throw new Error(
          `${this.objectName} has no skin "${skin}". It has: ${list(this.skinNames)}.`,
        );
    this.worn = skins;
    this.refresh();
    return this;
  }

  /**
   * Chooses what a slot shows, whatever the animation says: another weapon in the hand. `null`
   * empties it; without a second argument the animation decides again.
   *
   * @throws Error when the slot or the attachment does not exist.
   * @example
   * ```ts
   * this.show('hand', 'sword');
   * this.show('hand'); // as the animation says
   * ```
   */
  show(slot: string, attachment?: string | null): this {
    const index = this.slotIndex(slot);
    if (attachment === undefined) delete this.changed[slot];
    else {
      if (attachment !== null) {
        const names = new Set(
          [...this.skeleton.skins.values()].flatMap((skin) => [...skin[index]!.keys()]),
        );
        if (!names.has(attachment))
          throw new Error(
            `Slot "${slot}" of ${this.objectName} has no "${attachment}". It has: ${list(names)}.`,
          );
      }
      this.changed[slot] = attachment;
    }
    this.refresh();
    return this;
  }

  /** Mirrors the character horizontally, with its bones. */
  get flipX(): boolean {
    return this.flip.x;
  }
  set flipX(value: boolean) {
    if (value === this.flip.x) return;
    this.flip.x = value;
    this.refresh();
  }

  /** Mirrors the character vertically, with its bones. */
  get flipY(): boolean {
    return this.flip.y;
  }
  set flipY(value: boolean) {
    if (value === this.flip.y) return;
    this.flip.y = value;
    this.refresh();
  }

  // ─── Bones ────────────────────────────────────────────────────────────────────────────────────

  /** Names of the bones, parents first. */
  get boneNames(): string[] {
    return [...(this.data?.bones.keys() ?? [])];
  }

  /**
   * Where a bone is in the scene, and the direction it points at in degrees: the end of a gun.
   * As of the last step.
   *
   * @throws Error when the skeleton has no such bone.
   * @example
   * ```ts
   * const muzzle = this.bone('muzzle');
   * this.scene.spawn(Bullet, { x: muzzle.x, y: muzzle.y, angle: muzzle.angle });
   * ```
   */
  bone(name: string): {
    /** Horizontal position in the scene. */
    x: number;
    /** Vertical position in the scene. */
    y: number;
    /** Direction in degrees: 0 is right, 90 is down. */
    angle: number;
  } {
    const index = this.boneIndex(name);
    const toScene = this.toScene();
    const at = toScene(this.world[index * 6 + 4]!, this.world[index * 6 + 5]!);
    const ahead = toScene(
      this.world[index * 6 + 4]! + this.world[index * 6]!,
      this.world[index * 6 + 5]! + this.world[index * 6 + 1]!,
    );
    boneSpace.set([ahead.x - at.x, ahead.y - at.y]);
    return { x: at.x, y: at.y, angle: boneAngle(boneSpace, 0) };
  }

  /**
   * Turns a bone towards a point of the scene or an object, at every step, over the animation: a
   * head that looks, a gun that aims. A bone the file gives a `reach` aim brings its end there
   * instead, by bending its parent too. `null` gives the bone back to the animation.
   *
   * @param weight - How much, from 0 to 1.
   * @throws Error when the skeleton has no such bone.
   * @example
   * ```ts
   * this.aim('head', this.scene.find(Player)!, 0.6);
   * this.aim('gun', this.scene.pointer);
   * this.aim('gun', null);
   * ```
   */
  aim(bone: string, target: AimTarget | null, weight?: number): this {
    this.boneIndex(bone);
    if (target === null) delete this.aims[bone];
    else {
      const point = { x: target.x, y: target.y, ...(weight !== undefined && { weight }) };
      this.aims[bone] = target instanceof GameObject ? { ...point, follow: target } : point;
    }
    return this;
  }

  /**
   * Makes a display object or a game object follow a bone: a hat, a sword with its own hitbox, a
   * flame. It is drawn over the character, or right over the slot `above`. What is attached is not
   * part of a saved state: attach it again in `onRestore()`.
   *
   * @throws Error when the bone or the slot does not exist.
   * @example
   * ```ts
   * create() {
   *   this.attach('hand', this.scene.spawn(Sword), { above: 'arm' });
   * }
   * ```
   */
  attach(
    bone: string,
    object: Container,
    options: {
      /** Slot it is drawn right over. */
      above?: string;
    } = {},
  ): this {
    this.detach(object);
    const holder = object instanceof GameObject ? object : new Container({ children: [object] });
    this.held.push({
      bone: this.boneIndex(bone),
      object,
      holder,
      above: options.above === undefined ? -1 : this.slotIndex(options.above),
    });
    this.order = '';
    this.refresh();
    if (object instanceof GameObject) object.teleport(object.x, object.y);
    return this;
  }

  /** Lets go of an attached object; it has no parent any more, and is not destroyed. */
  detach(object: Container): this {
    const index = this.held.findIndex((held) => held.object === object);
    if (index < 0) return this;
    const [held] = this.held.splice(index, 1);
    object.removeFromParent();
    if (held!.holder !== object) held!.holder.destroy();
    return this;
  }

  /**
   * Outline of a `box` attachment where it is now, in the scene, or `undefined` while its slot does
   * not show it: an animation that shows the box of a blade only while it cuts needs nothing else.
   * The outline has to be convex.
   *
   * @throws Error when the skeleton has no such slot.
   * @example
   * ```ts
   * for (const enemy of this.scene.findAll(Enemy)) if (this.hits('blade', enemy)) enemy.hurt(1);
   * ```
   */
  box(slot: string): WorldShape | undefined {
    const index = this.slotIndex(slot);
    const attachment = attachmentOf(this.skeleton, this.worn, index, this.pose.shown);
    if (attachment?.type !== 'box') return undefined;
    const at: number[] = [];
    corners(this.skeleton, index, attachment, this.pose, this.world, at);
    const toScene = this.toScene();
    const points = [];
    for (let i = 0; i < at.length; i += 2) points.push(toScene(at[i]!, at[i + 1]!));
    return { kind: 'polygon', points };
  }

  /** Whether the box a slot shows now touches the hitbox of another object. See {@link box}. */
  hits(slot: string, other: GameObject): boolean {
    const box = this.box(slot);
    const shape = box && other.worldShape();
    return !!shape && collide(box, shape) !== undefined;
  }

  private boneIndex(name: string): number {
    const index = this.skeleton.bones.get(name);
    if (index === undefined)
      throw new Error(`${this.objectName} has no bone "${name}". It has: ${list(this.boneNames)}.`);
    return index;
  }

  private slotIndex(name: string): number {
    const index = this.skeleton.slots.get(name);
    if (index === undefined)
      throw new Error(
        `${this.objectName} has no slot "${name}". It has: ${list(this.skeleton.slots.keys())}.`,
      );
    return index;
  }

  /** Turns a point of this object into one of the scene. */
  private toScene() {
    const t = this.sceneTransform();
    axes(t.rotation);
    const [cos, sin] = [turn[0]!, turn[1]!];
    return (x: number, y: number) => ({
      x: t.x + x * t.scaleX * cos - y * t.scaleY * sin,
      y: t.y + x * t.scaleX * sin + y * t.scaleY * cos,
    });
  }

  // ─── Steps ────────────────────────────────────────────────────────────────────────────────────

  protected override stepInternal(dt: number): void {
    const { skeleton } = this.constructor as typeof Skeletal;
    // The file was saved while the game runs.
    if (skeleton && skeleton !== this.data?.file) this.load(skeleton);
    if (!this.data) return;
    this.player_!.advance(dt * 1000, () => this.blendTime);
    if (this.alive) this.refresh();
  }

  /** Places the bones for this moment, then the pictures. */
  private refresh(): void {
    const data = this.data;
    if (!data) return;
    const { pose } = this;
    resetPose(data, pose);
    this.player_!.apply(pose);
    for (const [slot, attachment] of Object.entries(this.changed)) {
      const index = data.slots.get(slot);
      if (index !== undefined) pose.shown[index] = attachment;
    }
    root[0] = this.flip.x ? -1 : 1;
    root[3] = this.flip.y ? -1 : 1;
    solve(data, pose, this.world, this.goals(), root);
    if (this.game) this.draw(data);
  }

  /** The points to aim at, in the space of this object. */
  private goals() {
    const goals = new Map<string, { x: number; y: number; weight?: number }>();
    const names = Object.keys(this.aims);
    if (names.length === 0) return goals;
    const t = this.sceneTransform();
    axes(t.rotation);
    const [cos, sin] = [turn[0]!, turn[1]!];
    for (const name of names) {
      const aim = this.aims[name]!;
      if (aim.follow?.alive === false) delete aim.follow;
      if (aim.follow) ({ x: aim.x, y: aim.y } = aim.follow.sceneTransform());
      const dx = aim.x - t.x;
      const dy = aim.y - t.y;
      goals.set(name, {
        x: (dx * cos + dy * sin) / (t.scaleX || 1),
        y: (dy * cos - dx * sin) / (t.scaleY || 1),
        weight: aim.weight,
      });
    }
    return goals;
  }

  private draw(data: Skeleton): void {
    const { pose, world } = this;
    for (let slot = 0; slot < data.ready.length; slot++) {
      const attachment = attachmentOf(data, this.worn, slot, pose.shown);
      const visible = attachment !== undefined && attachment.type !== 'box';
      const node = visible ? this.nodeOf(data, slot, attachment) : this.drawn[slot]?.node;
      if (!node) continue;
      node.visible = visible;
      if (!visible) continue;
      const c = slot * COLOR;
      const channel = (i: number) =>
        Math.round(Math.max(0, Math.min(1, pose.colors[c + i]!)) * 255);
      node.tint = (channel(0) << 16) | (channel(1) << 8) | channel(2);
      node.alpha = pose.colors[c + 3]!;
      if (attachment.type === 'image') {
        multiply(place, 0, world, data.ready[slot]!.bone * 6, attachment.matrix, 0);
        node.setFromMatrix(
          matrix.set(place[0]!, place[1]!, place[2]!, place[3]!, place[4]!, place[5]!),
        );
      } else {
        const buffer = (node as Mesh<MeshGeometry>).geometry.getBuffer('aPosition');
        corners(data, slot, attachment, pose, world, buffer.data as Float32Array);
        buffer.update();
      }
    }
    for (const { bone, holder } of this.held) {
      matrix.set(
        world[bone * 6]!,
        world[bone * 6 + 1]!,
        world[bone * 6 + 2]!,
        world[bone * 6 + 3]!,
        world[bone * 6 + 4]!,
        world[bone * 6 + 5]!,
      );
      if (holder instanceof GameObject) this.carry(holder, bone);
      else holder.setFromMatrix(matrix);
    }
    this.sort();
  }

  /** Puts a game object on a bone, through the fields its collisions use. */
  private carry(object: GameObject, bone: number): void {
    const o = bone * 6;
    const [a, b, c, d] = [
      this.world[o]!,
      this.world[o + 1]!,
      this.world[o + 2]!,
      this.world[o + 3]!,
    ];
    object.x = this.world[o + 4]!;
    object.y = this.world[o + 5]!;
    object.rotation = boneAngle(this.world, bone) * RAD;
    const wide = Math.sqrt(a * a + b * b);
    object.scale.set(wide, wide > 0 ? (a * d - b * c) / wide : 0);
  }

  private nodeOf(data: Skeleton, slot: number, attachment: ReadyAttachment): PixiSprite | Mesh {
    const now = this.drawn[slot];
    if (now?.attachment === attachment) return now.node;
    const name = attachment.def.part ?? attachment.name;
    const texture = partTexture(this.image(data), name, data.file.parts[name]!);
    let node: PixiSprite | Mesh;
    if (attachment.type === 'image' && now?.attachment.type === 'image') {
      node = now.node as PixiSprite;
      node.texture = texture;
    } else {
      now?.node.destroy();
      node =
        attachment.type === 'image'
          ? new PixiSprite(texture)
          : new Mesh({
              texture,
              geometry: new MeshGeometry({
                positions: new Float32Array(attachment.vertices!.length),
                uvs: meshUvs(attachment.def.uvs!, data.file.parts[name]!),
                indices: Uint32Array.from(attachment.def.triangles!),
              }),
            });
      node.blendMode = (data.ready[slot]!.def.blend ?? 'normal') as PixiSprite['blendMode'];
      this.order = '';
    }
    if (attachment.type === 'image') {
      const [x = 0.5, y = 0.5] = attachment.def.pivot ?? [];
      (node as PixiSprite).anchor.set(x, y);
    }
    this.drawn[slot] = { attachment, texture, node };
    return node;
  }

  private image(data: Skeleton): Texture {
    const path = this.game.assets.find(data.file.image as AssetKey, {
      baseDir: (this.constructor as typeof Skeletal).objectPath,
      extensions: IMAGES,
    })[0]!;
    return this.game.assets.texture(path);
  }

  /** Puts the pictures in their drawing order, when it changed. */
  private sort(): void {
    const key = this.pose.order.join();
    if (key === this.order) return;
    this.order = key;
    const over = (slot: number) =>
      this.held.filter((held) => held.above === slot).map((held) => held.holder);
    const nodes: Container[] = [];
    for (const slot of this.pose.order) {
      const node = this.drawn[slot]?.node;
      if (node) nodes.push(node);
      nodes.push(...over(slot));
    }
    nodes.push(...over(-1));
    this.view.removeChildren();
    if (nodes.length > 0) this.view.addChild(...nodes);
  }

  /**
   * The rectangle around the pictures at rest. It does not follow the animation: a character that
   * raises an arm does not push a wall.
   */
  protected override autoHitbox(): Exclude<HitboxSpec, 'auto' | 'none' | 'pixel'> | undefined {
    const data = this.data;
    if (!data) return undefined;
    this.box_ ??= restBox(data);
    const box = this.box_;
    if (box?.type !== 'box') return undefined;
    return {
      ...box,
      x: this.flip.x ? -(box.x! + box.width) : box.x,
      y: this.flip.y ? -(box.y! + box.height) : box.y,
    };
  }

  // ─── Saved states ─────────────────────────────────────────────────────────────────────────────

  override snapshotState() {
    const aims: Record<string, unknown> = {};
    for (const [bone, { follow, ...point }] of Object.entries(this.aims))
      aims[bone] = { ...point, ...(follow && { follow: follow.id }) };
    return {
      flipX: this.flip.x,
      flipY: this.flip.y,
      playing: this.player_?.save() ?? [],
      paused: this.paused,
      skins: [...this.worn],
      shown: { ...this.changed },
      aims,
    };
  }

  override restoreState(state: Record<string, unknown>): void {
    this.flip = { x: !!state.flipX, y: !!state.flipY };
    this.worn = state.skins as string[];
    this.changed = state.shown as Record<string, string | null>;
    this.aims = {};
    for (const [bone, saved] of Object.entries(
      state.aims as Record<string, Omit<Aimed, 'follow'> & { follow?: number }>,
    )) {
      const { follow, ...point } = saved;
      const object = follow === undefined ? undefined : this.scene.byId(follow);
      this.aims[bone] = { ...point, ...(object && { follow: object }) };
    }
    if (!this.player_) return;
    this.player_.load(state.playing as PlayerState);
    this.player_.paused = !!state.paused;
    this.refresh();
  }
}

const RAD = Math.PI / 180;
const root = [1, 0, 0, 1, 0, 0];
const matrix = new PixiMatrix();
const place = new Float64Array(6);
const boneSpace = new Float64Array(6);
const turn = new Float64Array(6);

/** Cosine and sine of an angle in radians, in `turn`. */
function axes(rotation: number): void {
  compose(turn, 0, 0, 0, rotation / RAD, 0, 1, 1);
}

/** Mesh corners are given over the whole picture; the texture holds it without its cut border. */
function meshUvs(uvs: number[], part: SkeletonPart): Float32Array {
  const out = Float32Array.from(uvs);
  const { trim } = part;
  if (trim)
    for (let i = 0; i < out.length; i += 2) {
      out[i] = (uvs[i]! * trim.width - trim.x) / part.width;
      out[i + 1] = (uvs[i + 1]! * trim.height - trim.y) / part.height;
    }
  return out;
}

/** Rectangle around what is shown at rest. */
function restBox(data: Skeleton): Extract<HitboxSpec, { type: 'box' }> | undefined {
  const pose = restPose(data);
  const world = new Float64Array((data.rest.length / BONE) * 6);
  solve(data, pose, world);
  let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
  const add = (x: number, y: number) => {
    left = Math.min(left, x);
    right = Math.max(right, x);
    top = Math.min(top, y);
    bottom = Math.max(bottom, y);
  };
  data.ready.forEach((slot, i) => {
    const attachment = attachmentOf(data, [], i, pose.shown);
    if (!attachment || attachment.type === 'box') return;
    if (attachment.type === 'mesh') {
      const at: number[] = [];
      corners(data, i, attachment, pose, world, at);
      for (let n = 0; n < at.length; n += 2) add(at[n]!, at[n + 1]!);
      return;
    }
    const part = data.file.parts[attachment.def.part ?? attachment.name]!;
    const { width, height } = part.trim ?? part;
    const [px = 0.5, py = 0.5] = attachment.def.pivot ?? [];
    multiply(place, 0, world, slot.bone * 6, attachment.matrix, 0);
    for (const u of [-px, 1 - px])
      for (const v of [-py, 1 - py]) {
        const at = apply(place, 0, u * width, v * height);
        add(at.x, at.y);
      }
  });
  if (!(right > left && bottom > top)) return undefined;
  return { type: 'box', x: left, y: top, width: right - left, height: bottom - top };
}
