import { PAD_BUTTONS } from './gamepad';

/** Index of the first remote pad: far above the browser's and SDL's own (0, 1, 2…). */
export const REMOTE_PAD_BASE = 64;

/** Options of {@link RemotePads.connect}. */
export interface RemotePadOptions {
  /** Name the input system reports as the pad's `id` (shown in controller lists). */
  name: string;
  /**
   * Called when the game rumbles the pad (`player.rumble()`), to forward it to the device:
   * strengths 0–1, duration in ms.
   */
  onRumble?: (strong: number, weak: number, duration: number) => void;
}

/**
 * One gamepad fed by code: a phone used as a controller, a pad on another machine, a test. Set its
 * buttons and sticks whenever the device reports them; the input system reads it at the next step,
 * like a browser gamepad, with the standard layout (`Pad:A`, `Pad:LeftStickUp`…).
 *
 * @example
 * ```ts
 * const pad = game.input.remotePads.connect({ name: 'Phone 1' });
 * pad.set({ buttons: { 0: 1 }, axes: [0.5, 0, 0, 0] }); // A held, left stick half right
 * ```
 */
export class RemotePad {
  /** Button values 0–1 in `PAD_BUTTONS` order (`A`, `B`, `X`, `Y`…). */
  readonly buttons: number[] = PAD_BUTTONS.map(() => 0);
  /** Left stick x, y, right stick x, y, each −1 to 1. */
  readonly axes: [number, number, number, number] = [0, 0, 0, 0];
  /** Presses not read yet: a tap shorter than a step still reads as one press. */
  private readonly latched = new Set<number>();
  private connected = true;

  constructor(
    /** The index the input system knows the pad by (`game.input.gamepads`, `assignPad`). */
    readonly index: number,
    /** What it was connected with: its name and rumble forwarding. */
    readonly options: RemotePadOptions,
    private readonly owner: RemotePads,
  ) {}

  /** The pad is still connected. */
  get isConnected(): boolean {
    return this.connected;
  }

  /**
   * Replaces the pad's state. Missing entries keep their value; values are clamped.
   *
   * @example
   * ```ts
   * pad.set({ buttons: { 0: 1 } }); // A down
   * pad.set({ axes: [0.7, -0.7] }); // left stick up and right
   * ```
   */
  set(state: { buttons?: Record<number, number> | number[]; axes?: number[] }): void {
    if (state.buttons) {
      for (const [key, raw] of Object.entries(state.buttons)) {
        const button = Number(key);
        if (!(button >= 0 && button < this.buttons.length)) continue;
        const value = clamp(Number(raw) || 0, 0, 1);
        if (value > 0.5 && this.buttons[button]! <= 0.5) this.latched.add(button);
        this.buttons[button] = value;
      }
    }
    state.axes?.forEach((raw, axis) => {
      if (axis < 4) this.axes[axis] = clamp(Number(raw) || 0, -1, 1);
    });
  }

  /** Lets go of every button and centers the sticks (the device lost its connection for a while). */
  release(): void {
    this.buttons.fill(0);
    this.axes.fill(0);
  }

  /** Removes the pad: the input system reports it disconnected at the next step. */
  disconnect(): void {
    if (!this.connected) return;
    this.connected = false;
    this.owner.remove(this);
  }

  /** @internal The pad as the Gamepad API shows one; `consume` clears the latched presses. */
  read(consume: boolean): Gamepad {
    const buttons = this.buttons.map((value, button) => {
      const shown = this.latched.has(button) ? Math.max(value, 1) : value;
      return { value: shown, pressed: shown > 0.5, touched: shown > 0 };
    });
    if (consume) this.latched.clear();
    const rumble = this.options.onRumble;
    return {
      index: this.index,
      id: this.options.name,
      mapping: 'standard',
      connected: true,
      timestamp: performance.now(),
      axes: [...this.axes],
      buttons,
      vibrationActuator: rumble
        ? {
            type: 'dual-rumble',
            effects: ['dual-rumble'],
            playEffect: (_type: string, params?: GamepadEffectParameters) => {
              rumble(
                clamp(params?.strongMagnitude ?? 0, 0, 1),
                clamp(params?.weakMagnitude ?? 0, 0, 1),
                params?.duration ?? 200,
              );
              return Promise.resolve('complete');
            },
            reset: () => Promise.resolve('complete'),
          }
        : null,
      hapticActuators: [],
    } as unknown as Gamepad;
  }
}

/**
 * Gamepads that do not come from the browser or SDL: phones used as controllers, pads streamed
 * from another machine. The input system reads them next to the real pads (`game.input.gamepads`),
 * so players join, bindings, rebinding and menus work with them unchanged. Read through
 * `game.input.remotePads`.
 *
 * @example
 * ```ts
 * const pad = game.input.remotePads.connect({ name: 'Phone 1', onRumble: (s, w, ms) => send({ s, w, ms }) });
 * socket.onmessage = (event) => pad.set(JSON.parse(event.data));
 * socket.onclose = () => pad.disconnect();
 * ```
 */
export class RemotePads {
  private readonly pads = new Map<number, RemotePad>();

  /** Adds a pad; it gets the lowest free index from {@link REMOTE_PAD_BASE}. */
  connect(options: RemotePadOptions): RemotePad {
    let index = REMOTE_PAD_BASE;
    while (this.pads.has(index)) index++;
    const pad = new RemotePad(index, options, this);
    this.pads.set(index, pad);
    return pad;
  }

  /** The connected remote pads. */
  get list(): RemotePad[] {
    return [...this.pads.values()];
  }

  /** The remote pad with this index, if connected. */
  get(index: number): RemotePad | undefined {
    return this.pads.get(index);
  }

  /** @internal */
  remove(pad: RemotePad): void {
    if (this.pads.get(pad.index) === pad) this.pads.delete(pad.index);
  }

  /** @internal What the input system polls, in the Gamepad API's shape. */
  read(consume: boolean): Gamepad[] {
    return this.list.map((pad) => pad.read(consume));
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
