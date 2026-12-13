import { describe, expect, it } from 'vitest';
import { defineComponent, h } from 'vue';
import { installPreview } from '../src/preview';
import { installUi, settle } from './helpers';

const Badge = defineComponent({
  props: { label: { type: String, required: true }, size: { type: Number, default: 1 } },
  setup: (props) => () =>
    h('span', { class: 'badge' }, `${props.label.toUpperCase()}×${props.size}`),
});

const screens = { '../ui/components/Badge.vue': async () => ({ default: Badge }) };

describe('installPreview', () => {
  it('shows the component alone with the props of each variant of its preview file', async () => {
    const { game, runtime } = installUi();
    const preview = await installPreview(game, {
      path: 'ui/components/Badge.vue',
      screens,
      previews: {
        '../ui/components/Badge.preview.ts': async () => ({
          big: { label: 'big', size: 3 },
          default: { label: 'hi' },
        }),
      },
    });
    const shown = await preview.show();
    await settle();
    expect(shown).toEqual({
      path: 'ui/components/Badge.vue',
      previewFile: 'ui/components/Badge.preview.ts',
      hasPreviewFile: true,
      variant: 'default',
      variants: ['default', 'big'],
    });
    expect(runtime.element.querySelector('.badge')?.textContent).toBe('HI×1');
    expect(game.app.canvas.style.visibility).toBe('hidden');

    await preview.show('big');
    await settle();
    expect(runtime.element.querySelectorAll('.badge')).toHaveLength(1);
    expect(runtime.element.querySelector('.badge')?.textContent).toBe('BIG×3');
    // Without a variant, the current one stays.
    expect((await preview.show()).variant).toBe('big');
  });

  it('shows a render error in place, pointing at the preview file, when props are missing', async () => {
    const { game, runtime } = installUi();
    const preview = await installPreview(game, { path: 'ui/components/Badge.vue', screens });
    const shown = await preview.show();
    await settle();
    expect(shown.hasPreviewFile).toBe(false);
    expect(shown.variants).toEqual(['default']);
    const text = runtime.element.textContent ?? '';
    expect(text).toContain('toUpperCase');
    expect(text).toContain('ui/components/Badge.preview.ts');
  });

  it('says which file is missing', async () => {
    const { game } = installUi();
    await expect(installPreview(game, { path: 'ui/Nope.vue', screens })).rejects.toThrow(
      /No component ui\/Nope\.vue/,
    );
  });
});
