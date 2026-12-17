// @blacklight-deterministic
import {
  Behavior,
  Bounce,
  DMath,
  Flash,
  FollowTarget,
  PathFollow,
  Patrol,
  PlayerInput,
  Sprite,
  didYouMean,
  facingOf,
  shapeBounds,
  type ActionName,
  type GameObject,
  type Point,
  type WorldShape,
} from '@blacklight/core';
import { combat, type Combat, type Hit, type PendingHit } from './combat';
import type { AttackDefinition, FrameWindow, HitEffect, HitWindow, Shape } from './data';
import { countdown, placeShape, reached } from './shapes';
import { shoot, type ShootOptions, type ShotClass } from './shoot';

/** Options of {@link fighter}. Callbacks are shared by the class: `me` is the fighter concerned. */
export interface FighterOptions<A extends string = string> {
  /** Attacks by name; write them here or with {@link defineAttacks}. */
  attacks?: Record<A, AttackDefinition<NoInfer<A>>>;
  /** Fighters of a team do not hit each other. Without a team, it fights everyone. */
  team?: string;
  /** Health it starts with. @defaultValue none: hits never defeat it */
  health?: number;
  /**
   * `'top'`: shapes turn to where the fighter looks. `'side'`: they are mirrored when it looks to
   * the left. @defaultValue `'top'`
   */
  view?: 'top' | 'side';
  /** Where it can be hit. @defaultValue the hitbox of the object, per frame if it has one per frame */
  hurtbox?: Shape;
  /** Time nothing can hit it after a hit, in ms; blinks with `behaviors.flash()`. @defaultValue `0` */
  invincible?: number;
  /** Divides the distance of knockback: 2 moves half as far, 0.5 twice. @defaultValue `1` */
  weight?: number;
  /** Time an attack asked too early is kept, in ms. @defaultValue `150` */
  buffer?: number;
  /** Reads the `input` of its attacks; turn it off for enemies. @defaultValue `true` */
  controlled?: boolean;
  /** Actions that do nothing while it attacks or is stunned. @defaultValue left, right, up, down and jump */
  locks?: readonly ActionName[];
  /** Hurts whoever it touches. */
  touch?: HitEffect & {
    /** Least time between two touches, in ms. @defaultValue `500` */
    every?: number;
  };
  /** Hits its own team too. @defaultValue `false` */
  friendlyFire?: boolean;
  /** Time without a hit that ends a {@link Fighter.combo}, in ms. @defaultValue `1000` */
  comboTime?: number;
  /** Animation of a stunned fighter, played if the sprite has it. @defaultValue `'hurt'` */
  hurtAnimation?: string;
  /** Health a hit takes from it, instead of `hit.damage`: armor, weak points, a shield. */
  takes?: (hit: Hit, me: Fighter) => number;
  /** It hit someone. */
  onHit?: (hit: Hit, me: Fighter) => void;
  /** It was hit. */
  onHurt?: (hit: Hit, me: Fighter) => void;
  /** Its health is gone. Without this callback the object is destroyed. */
  onDefeat?: (hit: Hit, me: Fighter) => void;
}

/**
 * What another behavior of the object can have to learn who hit it. `@blacklight/ai` has it.
 */
export interface HurtListener {
  /** The object was hit by `attacker`, when known. */
  hurtBy(attacker: GameObject | undefined): void;
}

/** A hitbox that is out this step. */
interface Strike {
  source: Fighter;
  shape: WorldShape;
  hasHit(target: Fighter): boolean;
  land(target: Fighter): PendingHit;
}

/** A push being given: `x`, `y` in total, over `time` ms. */
interface Push {
  x: number;
  y: number;
  time: number;
  elapsed: number;
}

const LOCKS: readonly string[] = ['left', 'right', 'up', 'down', 'jump'];
const KNOCKBACK_TIME = 180;
const LUNGE_TIME = 120;

/** The input of a player, without the actions a fighter cannot use now. */
class LockedInput extends PlayerInput {
  constructor(private readonly fighter: Fighter) {
    super(fighter.object.player, fighter.object.game.input);
  }
  private get real(): PlayerInput {
    return this.fighter.input;
  }
  private open(action: ActionName): boolean {
    return !this.fighter.locked || !(this.fighter.options.locks ?? LOCKS).includes(action);
  }
  override pressed(action: ActionName): boolean {
    return this.open(action) && this.real.pressed(action);
  }
  override held(action: ActionName): boolean {
    return this.open(action) && this.real.held(action);
  }
  override released(action: ActionName): boolean {
    return this.open(action) && this.real.released(action);
  }
  override value(action: ActionName): number {
    return this.open(action) ? this.real.value(action) : 0;
  }
  override rumble(strong: number, weak?: number, duration?: number): void {
    this.real.rumble(strong, weak, duration);
  }
}

/**
 * Attacks, health and hits of an object. Add it with {@link fighter}, after the behavior that moves
 * the object. Everything here is saved in snapshots, so a fight goes on where it was after a
 * restore or a rollback.
 *
 * @example
 * ```ts
 * import { Graphics } from '@blacklight/core';
 * import { Fighter } from '@blacklight/action';
 *
 * class LifeBar extends Graphics {
 *   update() {
 *     const { health, maxHealth } = this.scene.find('Hero')!.behavior(Fighter)!;
 *     this.draw.clear().rect(0, 0, (200 * health) / maxHealth, 12).fill(0xffffff);
 *   }
 * }
 * ```
 */
export class Fighter<A extends string = string> extends Behavior<FighterOptions<A>> {
  readonly name = 'fighter';
  /** Health left. Set it to heal. */
  health: number;
  /** Health it starts with, 0 when nothing defeats it. */
  maxHealth: number;
  /** Team it fights for, `null` for none. */
  team: string | null;
  /** Direction it faces and strikes, in radians (0 = right). Follows its movement. */
  angle = 0;
  /** Attack in progress. */
  attacking: A | null = null;
  /** Frame of the attack in progress. */
  frame = 0;
  /** Hits it landed in a row; back to 0 after `comboTime` without one. */
  combo = 0;
  /** Its health is gone. */
  defeated = false;
  private stun = 0;
  private immune = 0;
  private comboLeft = 0;
  private touchWait = 0;
  private elapsed = 0;
  /** Last frame whose hitboxes were tested. */
  private seen = -1;
  /** Animation of the attack, as the sprite named it. */
  private playing: string | null = null;
  private hasHitOnce = false;
  private hasShot = false;
  /** `window:id` of those this attack already hit. */
  private struck: string[] = [];
  private waiting: { attacks: string[]; left: number; angle: number | null } | null = null;
  private cooldowns: Record<string, number> = {};
  private push: Push | null = null;
  /** Indexes of the movement behaviors it turned off. */
  private paused: number[] = [];

  constructor(options: FighterOptions<A>) {
    super(options);
    this.health = this.maxHealth = options.health ?? 0;
    this.team = options.team ?? null;
  }

  /** The fights of the scene. */
  private get combat(): Combat {
    return combat(this.object.scene);
  }

  /** The player's input, with the actions {@link Fighter.locked} hides from the object. */
  get input(): PlayerInput {
    return this.object.game.input.player(this.object.player);
  }

  /** Attacking, stunned or defeated: it cannot start something else. */
  get busy(): boolean {
    return this.attacking !== null || this.stunned || this.defeated;
  }

  /** Hitboxes out on this frame of the attack, to draw them or to test something else with them. */
  get hitboxes(): WorldShape[] {
    const { frame, object } = this;
    return (this.current?.hits ?? [])
      .filter((window) => this.inWindow(window.frames, frame, frame))
      .flatMap((window) => window.shape)
      .map((shape) => placeShape(shape, object, this.angle, this.options.view ?? 'top'));
  }

  /** Stopped by a hit. */
  get stunned(): boolean {
    return this.stun > 0;
  }

  /** It cannot walk now. */
  get locked(): boolean {
    return this.stunned || this.defeated || (this.attacking !== null && !this.current?.moves);
  }

  /** Something can hit it now. */
  get vulnerable(): boolean {
    return !this.defeated && this.immune <= 0 && this.object.alive;
  }

  /** It looks to the left, for `sprite.flipX`. */
  get facesLeft(): boolean {
    return DMath.cos(this.angle) < 0;
  }

  private get current(): AttackDefinition<A> | undefined {
    return this.attacking === null ? undefined : this.options.attacks?.[this.attacking];
  }

  override attach(object: GameObject): void {
    super.attach(object);
    this.combat.fighters.add(this as unknown as Fighter);
    // What moves the object reads `object.input`; the fighter hides the locked actions there.
    let masked: LockedInput | undefined;
    Object.defineProperty(object, 'input', {
      configurable: true,
      get: () => {
        if (masked?.number !== object.player) masked = new LockedInput(this as unknown as Fighter);
        return masked;
      },
    });
  }

  override detach(object: GameObject): void {
    combat(object.scene).fighters.delete(this as unknown as Fighter);
    delete (object as { input?: PlayerInput }).input;
  }

  /**
   * Starts an attack, towards `angle` if given. While another one runs, it starts if that one can
   * be canceled into it; otherwise the fighter remembers it for `buffer` ms and starts it as soon
   * as it can.
   *
   * @returns `true` when it started now.
   * @throws Error when no attack has that name.
   */
  attack(name: A, options: { /** Direction in radians. */ angle?: number } = {}): boolean {
    this.definition(name);
    return this.ask([name], options.angle ?? null);
  }

  /** Whether `attack(name)` would start now. */
  canAttack(name: A): boolean {
    this.definition(name);
    if (this.stunned || this.defeated || this.cooldowns[name]) return false;
    return this.attacking === null || this.canCancelInto(name);
  }

  /** Stops the attack in progress, for a dodge or a cutscene. */
  cancel(): void {
    this.attacking = null;
    this.playing = null;
  }

  /** Nothing hits it for `ms`: a dodge, a respawn. Never shortens a longer time. */
  protect(ms: number): void {
    this.immune = Math.max(this.immune, ms);
  }

  /** Turns to a direction in radians, or towards a point. */
  face(to: number | Point): void {
    this.angle =
      typeof to === 'number' ? to : DMath.atan2(to.y - this.object.y, to.x - this.object.x);
  }

  /**
   * Hurts this fighter without an attacker: lava, spikes, a fall. Same effects as a hit.
   *
   * @param from - Where it comes from, for the direction of the knockback.
   * @returns `false` when it cannot be hit now.
   */
  hurt(effect: HitEffect, from?: Point): boolean {
    const { x, y } = this.object;
    const angle = from ? DMath.atan2(y - from.y, x - from.x) : -DMath.PI / 2;
    return this.combat.apply(
      this.pending(this as unknown as Fighter, effect, { angle, x, y, hitStop: 0 }),
    );
  }

  /**
   * Shoots where it faces, for its team.
   *
   * @example
   * ```ts
   * import { patterns } from '@blacklight/action';
   *
   * this.behavior(Fighter)!.shoot(Feather, { pattern: patterns.fan({ count: 5, spread: 50 }) });
   * ```
   */
  shoot(type: ShotClass, options: Omit<ShootOptions, 'from' | 'team'> = {}): GameObject[] {
    const { target } = options;
    const aim = target
      ? DMath.atan2(target.y - this.object.y, target.x - this.object.x)
      : this.angle;
    return shoot(this.object.scene, type, {
      angle: aim,
      ...options,
      from: this.object,
      team: this.team ?? undefined,
    });
  }

  /** Whether its attacks can hurt `other`. */
  canHit(other: Fighter): boolean {
    if (other === (this as unknown as Fighter)) return false;
    return !!this.options.friendlyFire || this.team === null || this.team !== other.team;
  }

  // One step: time, pushes, what the player asks, then what it can do.
  override update(object: GameObject, dt: number): void {
    const ms = dt * 1000;
    this.stun = countdown(this.stun, ms);
    this.immune = countdown(this.immune, ms);
    this.touchWait = countdown(this.touchWait, ms);
    this.comboLeft = countdown(this.comboLeft, ms);
    if (this.comboLeft === 0) this.combo = 0;
    for (const [name, left] of Object.entries(this.cooldowns)) {
      const rest = countdown(left, ms);
      if (rest > 0) this.cooldowns[name] = rest;
      else delete this.cooldowns[name];
    }
    if (this.attacking !== null) this.elapsed += ms;
    this.slide(object, ms);
    if (!this.defeated) this.listen(ms);
    if (!this.locked) this.turn(object);
    this.pauseMovement(object);
  }

  /** Reads the input of the attacks, then starts what was asked as soon as it can. */
  private listen(ms: number): void {
    if (this.waiting) {
      const left = countdown(this.waiting.left, ms);
      this.waiting = left > 0 ? { ...this.waiting, left } : null;
    }
    const { attacks, controlled = true } = this.options;
    if (controlled && attacks) {
      const { input } = this;
      const asked: { name: string; keys: number }[] = [];
      for (const [name, attack] of Object.entries<AttackDefinition<A>>(attacks)) {
        if (!attack.input) continue;
        const keys = [attack.input].flat() as ActionName[];
        if (!input.pressed(keys.at(-1)!) || !keys.slice(0, -1).every((key) => input.held(key)))
          continue;
        asked.push({ name, keys: keys.length });
      }
      // The most precise command first: down + punch before punch. Sorting keeps the listed order.
      asked.sort((a, b) => b.keys - a.keys);
      if (asked.length > 0) {
        this.ask(
          asked.map((a) => a.name),
          null,
        );
        return;
      }
    }
    if (this.waiting && this.tryStart(this.waiting.attacks, this.waiting.angle))
      this.waiting = null;
  }

  private ask(names: string[], angle: number | null): boolean {
    if (this.defeated) return false;
    if (this.tryStart(names, angle)) {
      this.waiting = null;
      return true;
    }
    this.waiting = { attacks: names, left: this.options.buffer ?? 150, angle };
    return false;
  }

  private tryStart(names: readonly string[], angle: number | null): boolean {
    const name = names.find((n) => this.options.attacks?.[n as A] && this.canAttack(n as A));
    if (name === undefined) return false;
    if (angle !== null) this.angle = angle;
    this.start(name as A);
    return true;
  }

  private canCancelInto(name: string): boolean {
    for (const cancel of this.current?.cancels ?? []) {
      if (![cancel.into].flat().includes(name as A)) continue;
      if (cancel.on === 'hit' && !this.hasHitOnce) continue;
      if (this.inWindow(cancel.frames, this.frame, this.frame)) return true;
    }
    return false;
  }

  private start(name: A): void {
    const attack = this.definition(name);
    const { object } = this;
    this.attacking = name;
    this.frame = 0;
    this.seen = -1;
    this.elapsed = 0;
    this.hasHitOnce = this.hasShot = false;
    this.struck = [];
    this.playing = this.playFor(attack.animation ?? name, attack.animation !== undefined);
    if (attack.cooldown) this.cooldowns[name] = attack.cooldown;
    if (attack.lunge) this.pushBy(this.angle, attack.lunge, LUNGE_TIME);
    if (!this.playing && usesEvents(attack))
      throw new Error(
        `The attack "${name}" of ${object.objectName} uses an event of an animation as \`frames\`, but plays none. Give it an \`animation\`, or frame numbers.`,
      );
  }

  /** Plays an animation, the one for its direction if there is one. Returns what the sprite plays. */
  private playFor(name: string, required: boolean): string | null {
    const { object } = this;
    if (!(object instanceof Sprite) || !object.animator) return null;
    const { animations } = object.animator;
    const directional = [...animations.keys()].some((key) => {
      const dash = key.lastIndexOf('-');
      return dash > 0 && key.slice(0, dash) === name;
    });
    if (!directional && !animations.has(name) && !required) return null;
    const facing = facingOf(DMath.cos(this.angle), DMath.sin(this.angle));
    object.play(directional ? `${name}-${facing}` : name, { restart: true });
    return object.animator.name ?? null;
  }

  private definition(name: A): AttackDefinition<A> {
    const { attacks } = this.options;
    const found = attacks?.[name];
    if (found) return found;
    const known = Object.keys(attacks ?? {});
    throw new Error(
      `${this.object.objectName} has no attack "${name}".${didYouMean(name, known)} Attacks: ${known.join(', ') || 'none'}.`,
    );
  }

  private turn(object: GameObject): void {
    const { x, y } = object.velocity;
    if (this.options.view === 'side') {
      if (Math.abs(x) > 1) this.angle = x < 0 ? DMath.PI : 0;
    } else if (Math.abs(x) > 1 || Math.abs(y) > 1) this.angle = DMath.atan2(y, x);
  }

  /** Movement that reads no input goes on by itself: it is turned off while the fighter is locked. */
  private pauseMovement(object: GameObject): void {
    if (!this.locked) {
      for (const index of this.paused) {
        const behavior = object.behaviors[index];
        if (behavior) behavior.enabled = true;
      }
      if (this.paused.length > 0) this.paused = [];
      return;
    }
    object.behaviors.forEach((behavior, index) => {
      if (!behavior.enabled) return;
      if (
        behavior instanceof FollowTarget ||
        behavior instanceof Patrol ||
        behavior instanceof PathFollow ||
        behavior instanceof Bounce
      ) {
        behavior.enabled = false;
        this.paused.push(index);
      }
    });
    if (this.paused.length > 0) object.velocity.set(0, 0);
  }

  private pushBy(angle: number, distance: number, time: number): void {
    const side = this.options.view === 'side';
    const cos = DMath.cos(angle);
    this.push = {
      x: side ? (cos < 0 ? -distance : distance) : cos * distance,
      y: side ? 0 : DMath.sin(angle) * distance,
      time,
      elapsed: 0,
    };
  }

  /** Moves along the push, fast then slow, over exactly its distance. */
  private slide(object: GameObject, ms: number): void {
    const { push } = this;
    if (!push) return;
    const part = (at: number) => {
      const rest = 1 - Math.min(1, at / push.time);
      return 1 - rest * rest;
    };
    const elapsed = push.elapsed + ms;
    const share = part(elapsed) - part(push.elapsed);
    object.move(push.x * share, push.y * share);
    this.push = reached(elapsed, push.time) ? null : { ...push, elapsed };
  }

  /** @internal Finds the frame the attack is at, once the sprite has moved on. */
  advance(): void {
    const attack = this.current;
    if (!attack) {
      this.cancel();
      return;
    }
    const { object } = this;
    if (this.playing !== null && object instanceof Sprite && object.animator) {
      const { animator } = object;
      const { current } = animator;
      const still = current?.frames.length === 1 && reached(this.elapsed, current.durations[0]!);
      if (
        animator.name !== this.playing ||
        animator.finished ||
        animator.index < this.frame ||
        still
      )
        return this.cancel();
      this.frame = animator.index;
    } else {
      const frame = Math.floor((this.elapsed * (attack.fps ?? 12)) / 1000 + 1e-6);
      if (frame >= (attack.frames ?? lastFrame(attack) + 3)) return this.cancel();
      this.frame = frame;
    }
    const { shoots } = attack;
    if (shoots && !this.hasShot && this.inWindow(shoots.frame, this.seen + 1, this.frame)) {
      this.hasShot = true;
      this.shoot(shoots.type, { attack: this.attacking!, ...shoots });
    }
  }

  /** Whether a window covers one of the frames `from`…`to`. */
  private inWindow(window: FrameWindow, from: number, to: number): boolean {
    if (typeof window === 'number') return window >= from && window <= to;
    if (typeof window !== 'string') return window[0] <= to && window[1] >= from;
    const { object } = this;
    if (!(object instanceof Sprite)) return false;
    const events = object.animator?.current?.events;
    for (let frame = from; frame <= to; frame++)
      if (events?.get(frame)?.includes(window)) return true;
    return false;
  }

  /** @internal Hitboxes out this step. Every frame since the last step counts. */
  strikes(): Strike[] {
    const strikes: Strike[] = [];
    const { object } = this;
    const source = this as unknown as Fighter;
    const attack = this.current;
    if (attack && object.alive) {
      const from = Math.min(this.seen + 1, this.frame);
      attack.hits?.forEach((window, index) => {
        if (!this.inWindow(window.frames, from, this.frame)) return;
        for (const local of [window.shape].flat() as Shape[]) {
          const shape = placeShape(local, object, this.angle, this.options.view ?? 'top');
          const key = (target: Fighter) => `${index}:${target.object.id}`;
          strikes.push({
            source,
            shape,
            hasHit: (target) => this.struck.includes(key(target)),
            land: (target) => {
              this.struck.push(key(target));
              return this.against(target, shape, { ...attack, ...effectOf(window) }, true);
            },
          });
        }
      });
      this.seen = this.frame;
    }
    const { touch } = this.options;
    if (touch && this.touchWait <= 0 && !this.stunned && !this.defeated && object.alive) {
      const shape = object.worldShape();
      if (shape)
        strikes.push({
          source,
          shape,
          hasHit: () => false,
          land: (target) => {
            this.touchWait = touch.every ?? 500;
            return this.against(target, shape, { hitStop: 0, ...touch }, false);
          },
        });
    }
    return strikes;
  }

  private against(
    target: Fighter,
    shape: WorldShape,
    effect: HitEffect,
    named: boolean,
  ): PendingHit {
    const from = middle(shape);
    const to = middle(target.hurtShapes()[0] ?? shape);
    const { object } = this;
    const side = this.options.view === 'side';
    const away = DMath.atan2(target.object.y - object.y, target.object.x - object.x);
    const angle = side ? (target.object.x < object.x ? DMath.PI : 0) : away;
    return {
      ...this.pending(target, effect, {
        angle,
        x: (from.x + to.x) / 2,
        y: (from.y + to.y) / 2,
        hitStop: 60,
      }),
      source: this as unknown as Fighter,
      hit: {
        attacker: object,
        by: object,
        target: target.object,
        attack: named ? this.attacking! : undefined,
        damage: effect.damage ?? 1,
        angle,
        x: (from.x + to.x) / 2,
        y: (from.y + to.y) / 2,
      },
    };
  }

  private pending(
    target: Fighter,
    effect: HitEffect,
    at: { angle: number; x: number; y: number; hitStop: number },
  ): PendingHit {
    return {
      target,
      effect: { hitStop: at.hitStop, ...effect },
      source: undefined,
      hit: {
        attacker: undefined,
        by: undefined,
        target: target.object,
        attack: undefined,
        damage: effect.damage ?? 1,
        angle: at.angle,
        x: at.x,
        y: at.y,
      },
    };
  }

  /** @internal Where it can be hit now. */
  hurtShapes(): WorldShape[] {
    const { object, options } = this;
    const { view = 'top' } = options;
    const local = this.current?.hurt?.find((h) => this.inWindow(h.frames, this.frame, this.frame));
    if (local?.shape === 'none') return [];
    const shape = local?.shape ?? options.hurtbox;
    if (shape) return [placeShape(shape, object, this.angle, view)];
    const body = object.worldShape();
    return body ? [body] : [];
  }

  /** @internal It landed a hit. */
  landed(hit: Hit): void {
    this.hasHitOnce ||= hit.by === this.object;
    this.combo++;
    this.comboLeft = this.options.comboTime ?? 1000;
    this.options.onHit?.(hit, this as unknown as Fighter);
  }

  /** @internal Takes a hit; `false` when it cannot be hit. */
  take({ hit, effect, source }: PendingHit): boolean {
    if (!this.vulnerable) return false;
    const { object, options } = this;
    hit.damage = options.takes ? options.takes(hit, this as unknown as Fighter) : hit.damage;
    if (this.maxHealth > 0) {
      // `takes` can heal, up to the full health; a bonus above it is only worn down.
      const most = Math.max(this.maxHealth, this.health);
      this.health = Math.min(most, Math.max(0, this.health - hit.damage));
    }
    if (!this.current?.armor) {
      this.cancel();
      this.stun = Math.max(this.stun, effect.stun ?? 200);
      if (effect.knockback)
        this.pushBy(hit.angle, effect.knockback / (options.weight ?? 1), KNOCKBACK_TIME);
      if (effect.launch && options.view === 'side') object.velocity.y = -effect.launch;
      if (this.stunned) this.playFor(options.hurtAnimation ?? 'hurt', false);
    }
    if (options.invincible) {
      this.protect(options.invincible);
      object.behavior(Flash)?.start(options.invincible);
    }
    const stop = (effect.hitStop ?? 0) * this.combat.hitStop;
    if (stop > 0) {
      object.hold(stop);
      // A shooter far away does not stop with its target.
      if (hit.by === source?.object) source?.object.hold(stop);
    }
    this.options.onHurt?.(hit, this as unknown as Fighter);
    for (const behavior of object.behaviors)
      (behavior as Partial<HurtListener>).hurtBy?.(hit.attacker);
    return true;
  }

  /** @internal Ends the fighter if the hit took the last of its health. */
  settleDefeat(hit: Hit): void {
    if (this.maxHealth <= 0 || this.health > 0 || this.defeated) return;
    this.defeated = true;
    this.waiting = null;
    this.object.scene.events.emit('defeat', hit);
    if (this.options.onDefeat) this.options.onDefeat(hit, this as unknown as Fighter);
    else this.object.destroy();
  }

  /** Back in the fight with full health: a respawn, the next round. */
  revive(health = this.maxHealth): void {
    this.health = health;
    this.defeated = false;
    this.stun = 0;
    this.push = null;
    this.combo = 0;
    this.cancel();
  }
}

/** The fields of a hit window that change the attack's effect. */
function effectOf({ frames: _, shape: __, ...effect }: HitWindow): HitEffect {
  return effect;
}

function middle(shape: WorldShape): Point {
  const b = shapeBounds(shape);
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
}

/** Every frame window of an attack. */
function windowsOf(attack: AttackDefinition): FrameWindow[] {
  return [
    ...(attack.hits ?? []).map((h) => h.frames),
    ...(attack.hurt ?? []).map((h) => h.frames),
    ...(attack.cancels ?? []).map((c) => c.frames),
    ...(attack.shoots ? [attack.shoots.frame] : []),
  ];
}

function usesEvents(attack: AttackDefinition): boolean {
  return windowsOf(attack).some((w) => typeof w === 'string');
}

/** Last frame an attack mentions. */
function lastFrame(attack: AttackDefinition): number {
  return Math.max(
    0,
    ...windowsOf(attack).map((w) => (typeof w === 'number' ? w : typeof w === 'string' ? 0 : w[1])),
  );
}

/** What {@link fighter} returns: an entry of `static behaviors` that knows the names of its attacks. */
export interface FighterSpec<A extends string> {
  (): Fighter<A>;
  /** The attacks, by name. */
  readonly attacks: Readonly<Record<A, AttackDefinition<A>>>;
  /** The fighter of an object made with this spec, typed with its attacks. */
  of(object: GameObject): Fighter<A>;
}

/**
 * Makes an object fight: attacks with hitboxes by frame, combos, health, knockback. List it after
 * the behavior that moves the object. Keep the result in a constant to get typed attack names from
 * `.of(object)`.
 *
 * @example
 * ```ts
 * import { Sprite, behaviors } from '@blacklight/core';
 * import { fighter } from '@blacklight/action';
 *
 * const hero = fighter({
 *   team: 'heroes',
 *   health: 100,
 *   invincible: 600,
 *   attacks: {
 *     slash: {
 *       input: 'action',
 *       damage: 10,
 *       knockback: 60,
 *       hits: [{ frames: [2, 3], shape: { type: 'box', x: 8, y: -14, width: 40, height: 28 } }],
 *     },
 *   },
 * });
 *
 * export class Hero extends Sprite {
 *   static behaviors = [behaviors.eightDirections({ speed: 220 }), hero, behaviors.flash()];
 *   update() {
 *     if (!hero.of(this).busy) this.play(this.velocity.length > 0 ? 'run' : 'idle');
 *   }
 * }
 * ```
 */
export function fighter<const A extends string = string>(
  options: FighterOptions<A>,
): FighterSpec<A> {
  const attacks = (options.attacks ?? {}) as Record<A, AttackDefinition<A>>;
  for (const [name, attack] of Object.entries<AttackDefinition<A>>(attacks))
    for (const { into } of attack.cancels ?? [])
      for (const next of [into].flat() as string[])
        if (!Object.hasOwn(attacks, next))
          throw new Error(
            `The attack "${name}" cancels into "${next}", which does not exist.${didYouMean(next, Object.keys(attacks))}`,
          );
  return Object.assign(() => new Fighter<A>(options), {
    attacks,
    of(object: GameObject): Fighter<A> {
      const found = object.behavior(Fighter);
      if (!found)
        throw new Error(
          `${object.objectName} is not a fighter: add fighter({ … }) to its \`static behaviors\`.`,
        );
      return found as unknown as Fighter<A>;
    },
  });
}
