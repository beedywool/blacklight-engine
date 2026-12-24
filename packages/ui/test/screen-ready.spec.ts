import { afterEach, describe, expect, it, vi } from 'vitest';
import { Teleport, defineComponent, h } from 'vue';
import { installUi, settle } from './helpers';

/** Decodes that finish when the test says so. */
function holdDecodes() {
  const pending: (() => void)[] = [];
  const decode = vi
    .spyOn(HTMLImageElement.prototype, 'decode')
    .mockImplementation(() => new Promise<void>((resolve) => pending.push(resolve)));
  // happy-dom loads nothing: every picture reads as loaded and 1 pixel wide.
  const width = vi.spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get').mockReturnValue(1);
  return {
    get count() {
      return pending.length;
    },
    release: () => pending.splice(0).forEach((resolve) => resolve()),
    restore: () => {
      decode.mockRestore();
      width.mockRestore();
    },
  };
}

const visible = (element: Element | null) =>
  !!element &&
  (element as HTMLElement).closest<HTMLElement>('[style*="visibility: hidden"]') === null;

afterEach(() => vi.useRealTimers());

describe('screens wait for their pictures', () => {
  it('shows a screen once its images are decoded, not image by image', async () => {
    const decodes = holdDecodes();
    try {
      const { runtime } = installUi();
      const Title = defineComponent({
        setup: () => () => h('div', [h('img', { class: 'logo', src: '/logo-a.png' }), 'NumX']),
      });
      runtime.global.push(Title, {}, { enter: 'none' });
      await settle();
      const logo = runtime.element.querySelector('.logo');
      expect(decodes.count).toBe(1);
      expect(visible(logo)).toBe(false);
      decodes.release();
      await settle();
      expect(visible(logo)).toBe(true);
    } finally {
      decodes.restore();
    }
  });

  it('also hides what the screen teleports, and its CSS backgrounds count', async () => {
    const decodes = holdDecodes();
    try {
      const { runtime } = installUi();
      const Intro = defineComponent({
        setup: () => () =>
          h(Teleport, { to: 'body' }, [
            h('div', { class: 'bulb', style: 'background-image: url("/bulb-b.png")' }, 'cord'),
          ]),
      });
      runtime.global.push(Intro, {}, { enter: 'none' });
      await settle();
      const bulb = document.querySelector('.bulb');
      expect(decodes.count).toBe(1);
      expect(visible(bulb)).toBe(false);
      decodes.release();
      await settle();
      expect(visible(bulb)).toBe(true);
    } finally {
      decodes.restore();
    }
  });

  it('shows the screen anyway after the time limit, and at once with waitForAssets: false', async () => {
    const decodes = holdDecodes();
    vi.useFakeTimers();
    try {
      const { runtime } = installUi();
      const Slow = defineComponent({
        setup: () => () => h('img', { class: 'slow', src: '/slow-c.png' }),
      });
      const Now = defineComponent({
        setup: () => () => h('img', { class: 'now', src: '/now-d.png' }),
      });
      runtime.global.open(Slow, {}, { enter: 'none', waitForAssets: 500 });
      runtime.global.open(Now, {}, { enter: 'none', waitForAssets: false });
      await vi.advanceTimersByTimeAsync(0);
      expect(visible(runtime.element.querySelector('.now'))).toBe(true);
      expect(visible(runtime.element.querySelector('.slow'))).toBe(false);
      await vi.advanceTimersByTimeAsync(500);
      expect(visible(runtime.element.querySelector('.slow'))).toBe(true);
    } finally {
      decodes.restore();
    }
  });

  it('tells the opener when the screen shows, or that it closed before', async () => {
    const decodes = holdDecodes();
    vi.useFakeTimers();
    try {
      const { runtime } = installUi();
      const Slow = defineComponent({
        props: { src: { type: String, required: true } },
        setup: (props) => () => h('img', { class: 'slow', src: props.src }),
      });
      const options = { enter: 'none', waitForAssets: 500 };
      const settled: string[] = [];
      const shown = runtime.global.open(Slow, { src: '/slow-e.png' }, options);
      const closed = runtime.global.open(Slow, { src: '/slow-f.png' }, options);
      void shown.ready.then(() => settled.push('shown'));
      void closed.ready.then(() => settled.push('closed'));
      await vi.advanceTimersByTimeAsync(100);
      expect(settled).toEqual([]);
      closed.close();
      await vi.advanceTimersByTimeAsync(0);
      expect(settled).toEqual(['closed']);
      await vi.advanceTimersByTimeAsync(500);
      expect(settled).toEqual(['closed', 'shown']);
    } finally {
      decodes.restore();
      vi.useRealTimers();
    }
  });
});
