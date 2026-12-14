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
      theme: 'blacklight',
      themes: expect.arrayContaining(['blacklight']),
      mode: 'alone',
      fromScene: false,
    });
    expect(runtime.element.querySelector('.badge')?.textContent).toBe('HI×1');
    expect(game.app.canvas.style.visibility).toBe('hidden');

    await preview.show('big');
    await settle();
    expect(runtime.element.querySelectorAll('.badge')).toHaveLength(1);
    expect(runtime.element.querySelector('.badge')?.textContent).toBe('BIG×3');
    // Without a variant, the current one stays.
    expect((await preview.show()).variant).toBe('big');

    const other = shown.themes.find((t) => t !== 'blacklight');
    if (other) {
      expect((await preview.show(undefined, { theme: other })).theme).toBe(other);
      expect(runtime.theme).toBe(other);
    }
  });

  it("shows a scene's screen in its scene, opened by the scene with the scene's props", async () => {
    const { game, runtime } = installUi();
    const gone: string[] = [];
    Object.assign(game, {
      sceneNames: ['battle'],
      goto: async (name: string) => {
        gone.push(name);
        runtime.global.open(Badge, { label: 'scene' });
      },
    });
    const preview = await installPreview(game, {
      path: 'scenes/battle/ui/Badge.vue',
      screens: { '../scenes/battle/ui/Badge.vue': async () => ({ default: Badge }) },
      previews: {
        '../scenes/battle/ui/Badge.preview.ts': async () => ({ default: { label: 'variant' } }),
      },
    });
    const shown = await preview.show();
    await settle();
    expect(shown).toMatchObject({ mode: 'scene', scene: 'battle', fromScene: true });
    expect(gone).toEqual(['battle']);
    expect(game.app.canvas.style.visibility).not.toBe('hidden');
    expect([...runtime.element.querySelectorAll('.badge')].map((e) => e.textContent)).toEqual([
      'SCENE×1',
    ]);
    // Shown again (a reloaded frame, another variant): the scene is not started twice.
    await preview.show();
    expect(gone).toEqual(['battle']);
  });

  it("shows a scene's screen alone on request, and alone when the game has no such scene", async () => {
    for (const [mode, sceneNames] of [
      ['alone', ['battle']],
      [undefined, []],
    ] as const) {
      const { game, runtime } = installUi();
      Object.assign(game, { sceneNames, goto: async () => expect.fail('no scene starts') });
      const preview = await installPreview(game, {
        path: 'scenes/battle/ui/Badge.vue',
        screens: { '../scenes/battle/ui/Badge.vue': async () => ({ default: Badge }) },
        previews: {
          '../scenes/battle/ui/Badge.preview.ts': async () => ({ default: { label: 'variant' } }),
        },
        ...(mode && { mode }),
      });
      const shown = await preview.show();
      await settle();
      expect(shown).toMatchObject({ mode: 'alone', fromScene: false });
      expect(runtime.element.querySelector('.badge')?.textContent).toBe('VARIANT×1');
    }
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

  it('says the component closed itself instead of leaving an empty frame, and shows it again', async () => {
    const { game, runtime } = installUi();
    const preview = await installPreview(game, {
      path: 'ui/components/Badge.vue',
      screens,
      previews: { '../ui/components/Badge.preview.ts': async () => ({ default: { label: 'hi' } }) },
    });
    await preview.show();
    await settle();
    // The component closes its own screen, like a menu on Back.
    runtime.close(runtime.entries.at(-1)!);
    await settle();
    await settle();
    expect(runtime.element.querySelector('.badge')).toBeNull();
    const notice = runtime.element.querySelector<HTMLElement>('.bl-preview-closed');
    expect(notice?.textContent).toContain('ui/components/Badge.vue closed itself');
    notice!.querySelector('button')!.click();
    await settle();
    await settle();
    expect(runtime.element.querySelector('.badge')?.textContent).toBe('HI×1');
    expect(runtime.element.querySelector('.bl-preview-closed')).toBeNull();
  });

  it('says which file is missing', async () => {
    const { game } = installUi();
    await expect(installPreview(game, { path: 'ui/Nope.vue', screens })).rejects.toThrow(
      /No component ui\/Nope\.vue/,
    );
  });
});
