import type { EventScript } from './context';
import type { MapEvent } from './map-event';

/** Thrown by the helpers of a script that was stopped; the runner swallows it. */
export class ScriptStopped extends Error {
  constructor() {
    super('This script was stopped: its scene ended or went back to a snapshot.');
  }
}

/** A script on its way. */
export class Run {
  /** It must not act any more. */
  stopped = false;
  /** It covered the map. */
  covered = false;
  /** It left the map: nothing else starts. */
  leaving = false;
  /** Resolves the promise of `map.run()`. */
  finish: () => void = () => {};
  /** Called when it ends by itself or leaves. */
  onEnd: (() => void) | undefined;

  constructor(
    readonly script: EventScript,
    /** The hero waits for it. */
    readonly blocking: boolean,
    readonly event?: MapEvent,
  ) {}

  /** Throws when the script was stopped, so nothing it does reaches another scene. */
  check(): void {
    if (this.stopped) throw new ScriptStopped();
  }
}
