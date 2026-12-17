// The waiting screen over a pretend search: accept the match, then players arrive one by one.
import { EventBus, Graphics, Scene, Text } from '@blacklight/core';
import { MatchmakingScreen, type MatchSearchStatus, type MatchSearchView } from '@blacklight/ui';

/** Stands in for `findMatch()` of `@blacklight/net`: this page has no server to talk to. */
class PretendSearch implements MatchSearchView {
  readonly events = new EventBus<{ status: MatchSearchStatus }>();
  status: MatchSearchStatus = {
    phase: 'connecting',
    waited: 0,
    waiting: 0,
    arrived: 0,
    players: 0,
  };

  constructor(scene: Scene, found: boolean) {
    scene.every(1000, () => {
      const waited = this.status.waited + 1;
      if (this.status.phase === 'done' || this.status.phase === 'failed') return;
      if (waited < 5) this.set({ phase: 'searching', waited, waiting: waited });
      else if (!found)
        this.set({ phase: 'failed', waited, error: { code: 'timeout', message: 'Nobody came.' } });
      else if (!this.status.accepted) this.propose(waited);
      else if (this.status.arrived < 3)
        this.set({ phase: 'joining', waited, arrived: this.status.arrived + 1 });
      else this.set({ phase: 'done', waited });
    });
  }

  /** Ten seconds to say yes, as a server does with `accept: 10`. */
  private propose(waited: number) {
    const left = (this.status.left ?? 11) - 1;
    const error = { code: 'not-accepted', message: 'No answer.' };
    if (left < 0) this.set({ phase: 'failed', waited, error });
    else this.set({ phase: 'accepting', waited, players: 3, bots: 1, left });
  }

  accept() {
    this.set({ accepted: true });
  }

  cancel() {
    if (this.status.phase !== 'done')
      this.set({ phase: 'failed', error: { code: 'cancelled', message: 'Cancelled.' } });
  }

  private set(change: Partial<MatchSearchStatus>) {
    this.status = { ...this.status, ...change };
    this.events.emit('status', this.status);
  }
}

export default class Example extends Scene {
  private info!: Text;
  private tries = 0;
  private busy = false;

  override create() {
    this.spawn(Graphics).draw.rect(0, 0, this.width, this.height).fill(0x181818);
    this.info = this.spawn(Text, {
      x: this.width / 2,
      y: this.height / 2,
      text: 'Enter or click to look for a match',
      style: { fill: 0xededed, fontFamily: 'system-ui, sans-serif', fontSize: 40 },
    });
    void this.look();
  }

  override update() {
    if (!this.busy && (this.input.pressed('confirm') || this.pointer.pressed)) void this.look();
  }

  private async look() {
    this.busy = true;
    let choice: unknown;
    do {
      // Every other search finds nobody, to show both ends.
      const search = new PretendSearch(this, this.tries++ % 2 === 0);
      choice = await this.ui.modal(MatchmakingScreen, { search, mode: 'Four players' });
    } while (choice === 'retry');
    this.info.text = `${String(choice)} · Enter or click to look again`;
    this.busy = false;
  }
}
