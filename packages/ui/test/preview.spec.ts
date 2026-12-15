import { assert, describe, expect, it } from 'vitest';
import { defineComponent, h } from 'vue';
import {
  declaredProps,
  emulateTouch,
  forwardZoomGestures,
  installPreview,
  variantProps,
} from '../src/preview';
import { installUi, settle } from './helpers';

const Badge = defineComponent({
  props: { label: { type: String, required: true }, size: { type: Number, default: 1 } },
  setup: (props) => () =>
    h('span', { class: 'badge' }, `${props.label.toUpperCase()}×${props.size}`),
});

const screens = { '../ui/components/Badge.vue': async () => ({ default: Badge }) };

describe('installPreview', () => {
  it('puts a white or black background behind a component shown alone, and says which', async () => {
    const { game } = installUi();
    const preview = await installPreview(game, {
      path: 'ui/components/Badge.vue',
      screens,
      previews: { '../ui/components/Badge.preview.ts': async () => ({ default: { label: 'hi' } }) },
    });
    expect((await preview.show()).background).toBe('checker');
    expect(game.mount.style.background).toContain('repeating-conic-gradient');
    expect((await preview.show(undefined, { background: 'white' })).background).toBe('white');
    expect(game.mount.style.background).toMatch(/#ffffff|rgb\(255, 255, 255\)/);
    // The background stays for the next variant.
    expect((await preview.show()).background).toBe('white');
  });

  it('makes the page look like a touch screen for the mobile view', () => {
    const fake = {
      navigator: { maxTouchPoints: 0 },
      matchMedia: (query: string) => ({ matches: false, media: query }) as MediaQueryList,
    } as unknown as Window;
    emulateTouch(fake);
    expect(fake.navigator.maxTouchPoints).toBe(5);
    expect('ontouchstart' in fake).toBe(true);
    expect(fake.matchMedia('(pointer: coarse)').matches).toBe(true);
    expect(fake.matchMedia('(any-pointer: fine)').matches).toBe(false);
    expect(fake.matchMedia('(hover: none)').matches).toBe(true);
    expect(fake.matchMedia('(hover:hover)').matches).toBe(false);
    // Other queries go to the real matchMedia.
    expect(fake.matchMedia('(min-width: 600px)').media).toBe('(min-width: 600px)');
    expect(fake.matchMedia('(min-width: 600px)').matches).toBe(false);
  });

  it('hands Ctrl + wheel and the zoom keys to the panel, and leaves other input to the component', () => {
    const listeners: Record<string, (event: Event) => void> = {};
    const posted: unknown[] = [];
    const parent = { postMessage: (message: unknown) => posted.push(message) };
    const page = {
      parent,
      addEventListener: (type: string, listener: (event: Event) => void) =>
        (listeners[type] = listener),
    } as unknown as Window;
    forwardZoomGestures(page);
    const event = (fields: Record<string, unknown>) => {
      let prevented = false;
      return {
        ...fields,
        preventDefault: () => (prevented = true),
        stopPropagation: () => undefined,
        get defaultPrevented() {
          return prevented;
        },
      } as unknown as Event;
    };
    const plain = event({ deltaY: 100, deltaMode: 0, ctrlKey: false, metaKey: false });
    listeners.wheel!(plain);
    expect(posted).toEqual([]);
    expect(plain.defaultPrevented).toBe(false);
    const pinch = event({ deltaY: -3, deltaMode: 1, ctrlKey: true, clientX: 10, clientY: 20 });
    listeners.wheel!(pinch);
    expect(pinch.defaultPrevented).toBe(true);
    expect(posted.at(-1)).toEqual({ type: 'blacklight-preview-zoom', deltaY: -48, x: 10, y: 20 });
    listeners.keydown!(event({ key: '=', ctrlKey: true }));
    listeners.keydown!(event({ key: '0', metaKey: true }));
    expect(posted.slice(-2)).toEqual([
      { type: 'blacklight-preview-zoom', key: 'in' },
      { type: 'blacklight-preview-zoom', key: 'reset' },
    ]);
    listeners.keydown!(event({ key: '-' }));
    expect(posted).toHaveLength(3);
    // A page that is not in a frame listens to nothing.
    const alone = { addEventListener: () => assert.fail('listened') } as unknown as Window;
    (alone as { parent: Window }).parent = alone;
    forwardZoomGestures(alone);
  });

  it('gives required props a placeholder without a preview file, and slots from $slots', async () => {
    const Player = defineComponent({
      props: {
        frames: { type: Array, required: true },
        title: { type: String, required: true },
        fps: { type: Number, default: 12 },
      },
      setup:
        (props, { slots }) =>
        () =>
          h('div', { class: 'player' }, [
            `${(props.frames as string[]).length} ${props.title} ${props.fps}`,
            slots.default?.(),
          ]),
    });
    const { game, runtime } = installUi();
    const alone = await installPreview(game, {
      path: 'ui/components/Player.vue',
      screens: { '../ui/components/Player.vue': async () => ({ default: Player }) },
    });
    const shown = await alone.show();
    await settle();
    expect(shown.placeholders).toEqual(['frames', 'title']);
    expect(runtime.element.querySelector('.player')?.textContent).toBe('0 title 12');

    const { game: other, runtime: otherRuntime } = installUi();
    const withFile = await installPreview(other, {
      path: 'ui/components/Player.vue',
      screens: { '../ui/components/Player.vue': async () => ({ default: Player }) },
      previews: {
        '../ui/components/Player.preview.ts': async () => ({
          default: { frames: ['a', 'b'], $slots: { default: 'inside' } },
        }),
      },
    });
    expect((await withFile.show()).placeholders).toEqual(['title']);
    await settle();
    expect(otherRuntime.element.querySelector('.player')?.textContent).toBe('2 title 12inside');
  });

  it('reads the props a component declares, in every form defineProps compiles to', () => {
    expect(
      declaredProps(
        defineComponent({
          props: {
            name: String,
            count: { type: Number, required: true },
            either: { type: [String, Number], required: true },
            on: { type: Boolean },
            list: { type: Array, required: true },
            data: { type: Object },
            act: { type: Function },
            loose: null,
          },
        }),
      ),
    ).toEqual([
      { name: 'name', type: 'string', required: false },
      { name: 'count', type: 'number', required: true },
      { name: 'either', type: 'any', required: true },
      { name: 'on', type: 'boolean', required: false },
      { name: 'list', type: 'array', required: true },
      { name: 'data', type: 'object', required: false },
      { name: 'act', type: 'function', required: false },
      { name: 'loose', type: 'any', required: false },
    ]);
    expect(declaredProps(defineComponent({ props: ['a', 'b'] }))).toEqual([
      { name: 'a', type: 'any', required: false },
      { name: 'b', type: 'any', required: false },
    ]);
    const { props, placeholders } = variantProps(
      [
        { name: 'on', type: 'boolean', required: true },
        { name: 'act', type: 'function', required: true },
        { name: 'data', type: 'object', required: true },
        { name: 'given', type: 'number', required: true },
      ],
      { given: 5 },
    );
    expect(placeholders).toEqual(['on', 'act', 'data']);
    expect(props).toMatchObject({ on: false, data: {}, given: 5 });
    expect(typeof props.act).toBe('function');
  });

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
      themes: expect.not.arrayContaining(['blacklight', 'persona']),
      mode: 'alone',
      fromScene: false,
      background: 'checker',
      props: [
        { name: 'label', type: 'string', required: true },
        { name: 'size', type: 'number', required: false },
      ],
      placeholders: [],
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
    // The scene's own code cannot leave it: the preview stays in battle.
    const info = console.info;
    console.info = () => {};
    await game.goto('title' as never);
    console.info = info;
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
      // A component shown alone cannot start a scene either (goto resolves, nothing starts).
      const info = console.info;
      console.info = () => {};
      await game.goto('battle' as never);
      console.info = info;
    }
  });

  it('shows a render error in place, pointing at the preview file with the props it gave', async () => {
    // An optional prop the component still needs: no placeholder for it.
    const Needy = defineComponent({
      props: { label: { type: String, required: true }, item: { type: Object } },
      setup: (props) => () => h('span', (props.item as { name: string }).name),
    });
    const { game, runtime } = installUi();
    const preview = await installPreview(game, {
      path: 'ui/components/Needy.vue',
      screens: { '../ui/components/Needy.vue': async () => ({ default: Needy }) },
    });
    const shown = await preview.show();
    await settle();
    expect(shown.hasPreviewFile).toBe(false);
    expect(shown.variants).toEqual(['default']);
    const text = runtime.element.textContent ?? '';
    expect(text).toContain("reading 'name'");
    expect(text).toContain('ui/components/Needy.preview.ts');
    expect(text).toContain('export default { label: "label" };');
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
