import { Scene } from '@blacklight/core';
import { RelayClient, type OnlineMatch } from '@blacklight/net';
import { playBattle } from '@blacklight/rpg/ui';
import { Duel } from '@blacklight/rpg/online';
import '@blacklight/rpg/style.css';
import { member, rpg } from '../../data';

interface DuelState {
  status: string;
  room?: string;
  error?: string;
  duel?: Duel;
  checksums: number[];
}
declare global {
  interface Window {
    duelState?: DuelState;
  }
}

/** `?relay=ws://…` opens a room, `&room=CODE` joins one. */
export default class DuelScene extends Scene {
  override create(): void {
    const state: DuelState = { status: 'connecting', checksums: [] };
    window.duelState = state;
    this.connect(state)
      .then(({ match, client }) => this.play(match, client, state))
      .catch((error: unknown) => Object.assign(state, { status: 'error', error: String(error) }));
  }

  private async connect(state: DuelState): Promise<{ match: OnlineMatch; client: RelayClient }> {
    const params = new URLSearchParams(location.search);
    const code = params.get('room');
    const client = await RelayClient.connect(params.get('relay')!, {
      name: code ? 'Guest' : 'Host',
      game: this.game.config.id,
    });
    if (code) {
      await client.joinRoom(code);
      client.setReady(true);
      return { match: await client.match(), client };
    }
    const room = await client.createRoom({ maxPlayers: 2 });
    state.room = room.code;
    await new Promise<void>((resolve) =>
      client.events.on('room', ({ members, host }) => {
        if (members.some((m) => m.id !== host && m.ready)) resolve();
      }),
    );
    return { match: await client.start(), client };
  }

  private async play(match: OnlineMatch, client: RelayClient, state: DuelState): Promise<void> {
    const first = match.self === 1;
    const duel = new Duel(match, {
      data: rpg,
      team: {
        units: first ? [member('noor'), member('tam')] : [member('ilse'), member('tam')],
        items: { potion: 1 },
      },
      battle: { order: 'rounds' },
    });
    state.duel = duel;
    duel.events.on('step', () => state.checksums.push(duel.battle.checksum()));
    client.events.on('close', () => duel.connectionLost());
    this.disposables.add(this.game.events.on('step', () => duel.poll()));
    const battle = await duel.ready;
    state.status = 'playing';
    await playBattle(this, battle, { controller: duel, speed: 8 });
    state.status = 'over';
  }
}
