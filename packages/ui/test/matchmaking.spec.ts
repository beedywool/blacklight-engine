// MM-04: the waiting screen, played with a gamepad's actions.
import { EventBus, ReplayPlayer } from '@blacklight/core';
import { describe, expect, it, vi } from 'vitest';
import { isReactive, reactive } from 'vue';
import type { MatchSearchStatus, MatchSearchView } from '../src/matchmaking';
import MatchmakingScreen from '../src/screens/MatchmakingScreen.vue';
import { installUi, settle } from './helpers';

function fakeSearch() {
  const events = new EventBus<{ status: MatchSearchStatus }>();
  const search = {
    status: { phase: 'connecting', waited: 0, waiting: 0, arrived: 0, players: 0 },
    events,
    cancel: vi.fn(() => {
      if (search.status.phase !== 'done')
        set({ phase: 'failed', error: { code: 'cancelled', message: '' } });
    }),
  } as MatchSearchView & {
    status: MatchSearchStatus;
    cancel: ReturnType<typeof vi.fn>;
  };
  const set = (change: Partial<MatchSearchStatus>) => {
    search.status = { ...search.status, ...change };
    events.emit('status', search.status);
  };
  return { search, set };
}

async function open() {
  const { runtime } = installUi();
  await runtime.ready;
  const fake = fakeSearch();
  const handle = runtime.global.push(
    MatchmakingScreen,
    { search: fake.search, mode: 'Duel' },
    { enter: 'none', leave: 'none' },
  );
  await settle();
  const root = () => runtime.element.querySelector<HTMLElement>('.bl-match')!;
  const focused = () => runtime.element.querySelector('[data-bl-focused]')?.textContent?.trim();
  return { runtime, handle, root, focused, ...fake };
}

describe('MatchmakingScreen', () => {
  it('shows the time, who waits and who arrived, then closes when the match begins', async () => {
    const { root, set, handle } = await open();
    expect(root().textContent).toContain('Duel');
    set({ phase: 'searching', waited: 75, waiting: 3 });
    await settle();
    expect(root().querySelector('.bl-match__time')!.textContent).toBe('1:15');
    expect(root().textContent).toContain('3 waiting');
    set({ phase: 'joining', players: 4, arrived: 2 });
    await settle();
    expect(root().querySelectorAll('.bl-match__seat')).toHaveLength(4);
    expect(root().querySelectorAll('.bl-match__seat--here')).toHaveLength(2);
    set({ phase: 'done', arrived: 4 });
    expect(await handle.result).toBe('found');
  });

  it('focuses Cancel, which ends the search', async () => {
    const { focused, search, handle, runtime } = await open();
    expect(focused()).toBe('CANCEL');
    runtime.element.querySelector<HTMLElement>('[data-bl-focused]')!.click();
    expect(await handle.result).toBe('cancelled');
    expect(search.cancel).toHaveBeenCalledTimes(1);
  });

  it('offers to try again, by direction keys, when it fails', async () => {
    const { focused, root, set, handle, runtime } = await open();
    set({ phase: 'failed', error: { code: 'timeout', message: 'raw' } });
    await settle();
    expect(root().textContent).toContain('Nobody was found this time.');
    expect(root().textContent).not.toContain('raw');
    expect(focused()).toBe('TRY AGAIN');
    set({ error: { code: 'party-size', message: '' } });
    await settle();
    expect(root().textContent).toContain('The search stopped.');
    runtime.focus.focus(runtime.element.querySelectorAll<HTMLElement>('.bl-button')[0]!);
    runtime.element.querySelectorAll<HTMLElement>('.bl-button')[0]!.click();
    expect(await handle.result).toBe('retry');
  });

  it('asks to accept the match, then waits for the others', async () => {
    const { focused, root, set, search, runtime } = await open();
    search.accept = vi.fn(() => set({ accepted: true }));
    set({ phase: 'accepting', players: 2, bots: 2, left: 12 });
    await settle();
    expect(root().querySelector('.bl-match__time')!.textContent).toBe('12');
    expect(root().textContent).toContain('Bots: 2');
    expect(focused()).toBe('ACCEPT');
    runtime.element.querySelector<HTMLElement>('[data-bl-focused]')!.click();
    await settle();
    expect(search.accept).toHaveBeenCalledTimes(1);
    expect(root().textContent).not.toContain('ACCEPT');
    expect(focused()).toBe('CANCEL');
    set({ phase: 'failed', error: { code: 'penalty', message: '', wait: 40 } });
    await settle();
    expect(root().textContent).toContain('Search again in 40 seconds.');
  });

  it('gives up the search when the screen is closed from elsewhere', async () => {
    const { search, runtime } = await open();
    runtime.global.closeAll();
    await settle();
    await vi.waitFor(() => expect(search.cancel).toHaveBeenCalledTimes(1));
  });

  it('is closed at once when the match had begun before it opened', async () => {
    const { runtime } = installUi();
    await runtime.ready;
    const { search, set } = fakeSearch();
    set({ phase: 'done' });
    const handle = runtime.global.push(MatchmakingScreen, { search });
    expect(await handle.result).toBe('found');
    expect(search.cancel).not.toHaveBeenCalled();
  });
});

it('hands a replay player to a screen as it is, not through a proxy (REP-02)', () => {
  const player = Object.create(ReplayPlayer.prototype) as ReplayPlayer;
  expect(isReactive(reactive({ player }).player)).toBe(false);
});
