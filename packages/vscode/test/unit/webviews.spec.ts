// @vitest-environment happy-dom
// The extension's pages render each state the extension sends and post the messages the
// controllers expect (the controllers themselves are covered by the integration tests).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let posted: Record<string, unknown>[];
const listeners: [string, EventListenerOrEventListenerObject][] = [];
const addEventListener = window.addEventListener.bind(window);
const requestFrame = window.requestAnimationFrame.bind(window);

beforeEach(() => {
  vi.resetModules();
  // Pages listen on the shared window; each test removes what its page added.
  window.addEventListener = ((
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: unknown,
  ) => {
    listeners.push([type, listener]);
    addEventListener(type, listener, options as AddEventListenerOptions);
  }) as typeof window.addEventListener;
  window.requestAnimationFrame = requestFrame;
  posted = [];
  document.body.innerHTML = '<div id="app"></div>';
  (globalThis as unknown as { acquireVsCodeApi: () => unknown }).acquireVsCodeApi = () => ({
    postMessage: (message: Record<string, unknown>) => posted.push(message),
    getState: () => undefined,
    setState: () => {},
  });
  // happy-dom has no 2D canvas: drawing calls do nothing.
  const context = new Proxy({}, { get: () => () => {} });
  HTMLCanvasElement.prototype.getContext = (() => context) as never;
});
afterEach(() => {
  for (const [type, listener] of listeners.splice(0)) window.removeEventListener(type, listener);
  // Stops the preview loops of the page under test.
  window.requestAnimationFrame = () => 0;
});

async function page(name: string, state: unknown): Promise<HTMLElement> {
  await import(`../../webview/${name}.ts`);
  expect(posted[0]).toEqual({ type: 'ready' });
  window.dispatchEvent(new MessageEvent('message', { data: { type: 'state', state } }));
  return document.getElementById('app')!;
}

function click(element: Element | null | undefined): void {
  if (!element) throw new Error('element not found');
  element.dispatchEvent(new MouseEvent('click', { bubbles: true }));
}

function change(element: Element | null | undefined, value: string): void {
  if (!element) throw new Error('element not found');
  (element as HTMLInputElement).value = value;
  element.dispatchEvent(new Event('change', { bubbles: true }));
}

const button = (app: HTMLElement, text: string) =>
  [...app.querySelectorAll('button')].find((b) => b.textContent === text);

describe('webview pages', () => {
  it('animation editor', async () => {
    const app = await page('animation', {
      file: 'objects/hero/hero.anim.json',
      json: {
        source: './hero@16x16.png',
        animations: { idle: { frames: [0, 1], fps: 2 }, run: { frames: { from: 2, to: 3 } } },
      },
      preview: {
        image: 'hero@16x16.png',
        default: 'idle',
        animations: [
          {
            name: 'idle',
            frames: [{ x: 0, y: 0, width: 16, height: 16 }],
            durations: [500],
            loop: true,
            events: {},
          },
          {
            name: 'run',
            frames: [{ x: 32, y: 0, width: 16, height: 16 }],
            durations: [100],
            loop: true,
            events: {},
          },
        ],
      },
      imageUrl: 'hero.png',
      version: 1,
    });
    expect(app.textContent).toContain('objects/hero/hero.anim.json');
    change(app.querySelector('[data-key="idle.fps"]'), '6');
    expect(posted.at(-1)).toEqual({ type: 'set', animation: 'idle', key: 'fps', value: 6 });
    change(app.querySelector('[data-key="idle.frames"]'), '0-3');
    expect(posted.at(-1)).toEqual({
      type: 'set',
      animation: 'idle',
      key: 'frames',
      value: { from: 0, to: 3 },
    });
    change(app.querySelector('[data-key="idle.events"]'), '1:step, 3:step|dust');
    expect(posted.at(-1)).toMatchObject({
      key: 'events',
      value: { 1: 'step', 3: ['step', 'dust'] },
    });
  });

  it('sprite-sheet slicer', async () => {
    const app = await page('slicer', {
      file: 'objects/slime/slime.png',
      imageUrl: 'slime.png',
      width: 64,
      height: 16,
      slice: { spec: { width: 16, height: 16, spacing: 0 }, columns: 4, rows: 1, frames: [] },
      gridName: 'slime@16x16.png',
    });
    expect(app.textContent).toContain('64 × 16 px');
    change(app.querySelector('[data-key="width"]'), '32');
    expect(posted.at(-1)).toEqual({ type: 'grid', width: 32, height: 16, spacing: 0 });
    click(button(app, 'Save'));
    expect(posted.at(-1)).toMatchObject({ type: 'save', fps: 10, rename: true });
  });

  it('scene editor', async () => {
    const app = await page('scene', {
      file: 'scenes/arena/arena.layout.json',
      scene: 'arena',
      layout: { objects: [{ type: 'Hero', x: 10, y: 20 }] },
      resolution: { width: 320, height: 180 },
      world: { width: 320, height: 180 },
      layers: ['main'],
      palette: [{ name: 'Hero', folder: 'objects/hero' }],
      live: { status: 'missing', objects: [] },
    });
    expect(app.textContent).toContain('Scene arena');
    expect(app.textContent).toContain('1 objects');
    expect(app.querySelector('.tree-row[data-index="0"]')?.textContent).toContain('Hero');
    click([...app.querySelectorAll('.list__item')].find((e) => e.textContent?.includes('Hero')));
    expect(document.getElementById('app')!.textContent).toContain('Click the scene to place Hero');
    // Without a dev server the editor still works, and offers to start one.
    click(button(app, 'Start dev server'));
    expect(posted.at(-1)).toEqual({ type: 'startDevServer' });
  });

  it('scene editor: hierarchy selection, typed inspector, batch delete, undo', async () => {
    const app = await page('scene', {
      file: 'scenes/arena/arena.layout.json',
      scene: 'arena',
      layout: {
        objects: [
          { type: 'Hero', x: 10, y: 20, props: { speed: 5, name: 'Ann' } },
          { type: 'Coin', x: 40, y: 20, layer: 'back' },
        ],
      },
      resolution: { width: 320, height: 180 },
      world: { width: 320, height: 180 },
      layers: ['back', 'main'],
      palette: [
        { name: 'Hero', folder: 'objects/hero' },
        { name: 'Coin', folder: 'objects/coin' },
      ],
      live: {
        status: 'ready',
        url: 'http://localhost:5371/?blacklight-client=scene-editor-1&blacklight-editor=arena',
        objects: [{ index: 0, type: 'Hero', bounds: { x: -8, y: -16, width: 16, height: 32 } }],
      },
    });
    expect(app.textContent).toContain('Drawn by the game');
    expect(app.querySelector('.scene-game iframe')?.getAttribute('src')).toContain(
      'blacklight-editor=arena',
    );
    // Hierarchy by layer, front layer first.
    const layers = [...app.querySelectorAll('.tree-row--layer')].map((r) => r.textContent);
    expect(layers[0]).toContain('main');
    expect(layers[1]).toContain('back');
    click(app.querySelector('.tree-row[data-index="0"]'));
    expect(app.querySelector('.scene-inspector h2')?.textContent).toBe('Hero #0');
    change(app.querySelector('[data-key="x"]'), '64');
    expect(posted.at(-1)).toEqual({
      type: 'edits',
      edits: [{ op: 'update', index: 0, patch: { x: 64 } }],
    });
    // Typed props: a number stays a number, a string a string.
    change(app.querySelector('[data-key="prop:speed"]'), '7');
    expect(posted.at(-1)).toMatchObject({
      edits: [{ patch: { props: { speed: 7, name: 'Ann' } } }],
    });
    change(app.querySelector('[data-key="prop:name"]'), '12');
    expect(posted.at(-1)).toMatchObject({
      edits: [{ patch: { props: { speed: 5, name: '12' } } }],
    });
    click(app.querySelector('button[title^="Forward"]'));
    expect(posted.at(-1)).toEqual({ type: 'edits', edits: [{ op: 'order', index: 0, to: 1 }] });
    click(app.querySelector('.tree-row[data-index="0"]'));
    // Shift+click adds to the selection; Delete removes both in one edit (one undo step).
    app
      .querySelector('.tree-row[data-index="1"]')!
      .dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }));
    expect(app.querySelector('.scene-inspector h2')?.textContent).toBe('2 objects');
    app
      .querySelector('canvas')!
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true }));
    expect(posted.at(-1)).toEqual({
      type: 'edits',
      edits: [
        { op: 'remove', index: 1 },
        { op: 'remove', index: 0 },
      ],
    });
    click(app.querySelector('button[title^="Undo"]'));
    expect(posted.at(-1)).toEqual({ type: 'undo' });
  });

  it('scene editor says what is wrong with a broken layout', async () => {
    const app = await page('scene', {
      file: 'scenes/arena/arena.layout.json',
      scene: 'arena',
      layout: undefined,
      error: 'Unexpected token } in JSON at position 12',
      resolution: { width: 320, height: 180 },
      world: { width: 320, height: 180 },
      layers: ['main'],
      palette: [],
      live: { status: 'missing', objects: [] },
    });
    expect(app.textContent).toContain('is not a valid layout: Unexpected token');
    click(button(app, 'Open as JSON'));
    expect(posted.at(-1)).toEqual({ type: 'openText' });
  });

  it('timeline editor', async () => {
    const app = await page('timeline', {
      file: 'animations/intro.timeline.json',
      timeline: { steps: [{ to: '.title', keyframes: { opacity: [0, 1] }, duration: 0.2 }] },
      rows: [{ index: 0, kind: 'to', title: '.title → opacity', start: 0, duration: 0.2 }],
      duration: 0.2,
      live: false,
    });
    expect(app.querySelectorAll('.timeline-bar')).toHaveLength(1);
    change(app.querySelector('[data-key="duration"]'), '0.5');
    expect(posted.at(-1)).toEqual({
      type: 'edit',
      edit: {
        op: 'update',
        index: 0,
        step: { to: '.title', keyframes: { opacity: [0, 1] }, duration: 0.5 },
      },
    });
    click(button(app, '+ Label'));
    expect(posted.at(-1)).toMatchObject({
      type: 'edit',
      edit: { op: 'add', step: { label: 'label-1' } },
    });
  });

  it('UI preview', async () => {
    const app = await page('ui-preview', {
      file: 'ui/Menu.vue',
      screen: 'Menu',
      url: 'http://localhost:5371/?blacklight-client=preview-1',
      clientId: 'preview-1',
      ready: true,
      focusables: [
        { index: 0, label: 'Resume', focused: true },
        { index: 1, label: 'Quit', focused: false },
      ],
      variants: ['default', 'paused'],
      variant: 'default',
      previewFile: 'ui/Menu.preview.ts',
      hasPreviewFile: true,
      theme: 'blacklight',
      themes: ['blacklight', 'persona'],
      resolution: { width: 1280, height: 720 },
      devServer: 'running',
    });
    expect(app.querySelector('iframe')?.getAttribute('src')).toBe(
      'http://localhost:5371/?blacklight-client=preview-1',
    );
    click([...app.querySelectorAll('.list__item')].find((e) => e.textContent?.includes('Quit')));
    expect(posted.at(-1)).toEqual({ type: 'focus', index: 1 });
    change(app.querySelector('[data-key="variant"]'), 'paused');
    expect(posted.at(-1)).toEqual({ type: 'variant', variant: 'paused' });
    change(app.querySelector('[data-key="theme"]'), 'persona');
    expect(posted.at(-1)).toEqual({ type: 'theme', theme: 'persona' });
    // The frame renders at the device size, scaled to the stage.
    change(app.querySelector('[data-key="device"]'), 'phone');
    expect(app.querySelector('iframe')!.style.width).toBe('844px');
    expect(app.querySelector('iframe')!.style.height).toBe('390px');
    // Zoom: the menu, its buttons, Ctrl + wheel over the stage and the gestures the game page hands over.
    const frame = app.querySelector('iframe')!;
    const scale = () => Number(app.querySelector<HTMLElement>('.preview-device')!.dataset.scale);
    change(app.querySelector('[data-key="zoom"]'), '1');
    expect(frame.style.transform).toBe('scale(1)');
    click(app.querySelector('[title^="Zoom in"]'));
    expect(scale()).toBe(1.25);
    click(app.querySelector('[title^="Zoom out"]'));
    click(app.querySelector('[title^="Zoom out"]'));
    expect(scale()).toBe(0.75);
    const stage = app.querySelector('.preview-stage')!;
    // happy-dom's WheelEvent has no modifier keys: set Ctrl on the event itself.
    const wheel = (ctrlKey: boolean) => {
      const event = new WheelEvent('wheel', { deltaY: -100, cancelable: true });
      Object.defineProperty(event, 'ctrlKey', { value: ctrlKey });
      stage.dispatchEvent(event);
    };
    wheel(true);
    expect(scale()).toBeCloseTo(0.75 * Math.exp(0.2), 2);
    expect(app.querySelector<HTMLSelectElement>('[data-key="zoom"]')!.value).toBe(String(scale()));
    wheel(false);
    expect(scale()).toBeCloseTo(0.75 * Math.exp(0.2), 2);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: '0', ctrlKey: true }));
    expect(scale()).toBe(1);
    const fromFrame = (data: unknown, source: Window | null = frame.contentWindow) =>
      window.dispatchEvent(new MessageEvent('message', { data, source }));
    fromFrame({ type: 'blacklight-preview-zoom', key: 'in' });
    expect(scale()).toBe(1.25);
    fromFrame({ type: 'blacklight-preview-zoom', deltaY: 100, x: 10, y: 10 });
    expect(scale()).toBeCloseTo(1.25 * Math.exp(-0.2), 2);
    // Only the frame may zoom the panel.
    fromFrame({ type: 'blacklight-preview-zoom', key: 'reset' }, window);
    expect(scale()).toBeCloseTo(1.25 * Math.exp(-0.2), 2);
    change(app.querySelector('[data-key="zoom"]'), 'fit');
  });

  it("UI preview of a scene's screen: shown in its scene, or alone on request", async () => {
    const app = await page('ui-preview', {
      file: 'scenes/battle/ui/Hud.vue',
      screen: 'Hud',
      url: 'http://localhost:5371/?blacklight-client=preview-5',
      clientId: 'preview-5',
      ready: true,
      focusables: [],
      variants: ['default', 'low'],
      variant: 'default',
      previewFile: 'scenes/battle/ui/Hud.preview.ts',
      hasPreviewFile: true,
      themes: [],
      mode: 'scene',
      scene: 'battle',
      fromScene: true,
      resolution: { width: 1280, height: 720 },
      devServer: 'running',
    });
    // The scene gives the props: no variant to pick, and the card says where they come from.
    expect(app.querySelector('[data-key="variant"]')).toBeNull();
    expect(app.textContent).toContain('The scene battle opened the component with its own props');
    change(app.querySelector('[data-key="mode"]'), 'alone');
    expect(posted.at(-1)).toEqual({ type: 'mode', mode: 'alone' });
  });

  it('Scene preview: the whole scene, without the component tools', async () => {
    const app = await page('ui-preview', {
      kind: 'scene',
      file: 'scenes/battle/battle.scene.ts',
      screen: 'battle',
      url: 'http://localhost:5371/?blacklight-client=preview-6&blacklight-preview-scene=battle',
      clientId: 'preview-6',
      ready: true,
      focusables: [{ index: 0, label: 'Attack', focused: true }],
      variants: [],
      hasPreviewFile: false,
      themes: ['dark', 'light'],
      mode: 'scene',
      scene: 'battle',
      fromScene: true,
      resolution: { width: 1280, height: 720 },
      devServer: 'running',
    });
    expect(app.querySelector('h1')?.textContent).toBe('Preview · scene battle');
    for (const key of ['mode', 'variant', 'theme', 'background'])
      expect(app.querySelector(`[data-key="${key}"]`)).toBeNull();
    expect(app.textContent).toContain('goto() does nothing in a preview');
    expect(app.textContent).not.toContain('Props');
    expect(app.querySelector('[data-key="device"]')).not.toBeNull();
    click([...app.querySelectorAll('.list__item')].find((e) => e.textContent?.includes('Attack')));
    expect(posted.at(-1)).toEqual({ type: 'focus', index: 0 });
  });

  it('UI preview says when the dev server stopped and waits for it', async () => {
    const app = await page('ui-preview', {
      kind: 'component',
      file: 'ui/Menu.vue',
      screen: 'Menu',
      url: 'http://localhost:5371/?blacklight-client=preview-7',
      clientId: 'preview-7',
      ready: false,
      focusables: [],
      variants: [],
      hasPreviewFile: false,
      themes: [],
      resolution: { width: 1280, height: 720 },
      devServer: 'missing',
    });
    expect(app.textContent).toContain(
      'The dev server stopped. The component shows again as soon as it runs.',
    );
    click(button(app, 'Start the dev server'));
    expect(posted.at(-1)).toEqual({ type: 'startDevServer' });
  });

  it('UI preview without a dev server offers to start one instead of a blank panel', async () => {
    const app = await page('ui-preview', {
      file: 'ui/Menu.vue',
      screen: 'Menu',
      clientId: 'preview-4',
      ready: false,
      focusables: [],
      variants: [],
      hasPreviewFile: false,
      themes: [],
      resolution: { width: 1280, height: 720 },
      devServer: 'missing',
    });
    expect(app.querySelector('iframe')).toBeNull();
    expect(app.textContent).toContain('no dev server runs for this game');
    click(button(app, 'Start the dev server'));
    expect(posted.at(-1)).toEqual({ type: 'startDevServer' });
  });

  it('UI preview offers to create the preview file of a component without one', async () => {
    const app = await page('ui-preview', {
      file: 'ui/components/FramePlayer.vue',
      screen: 'FramePlayer',
      url: 'http://localhost:5371/?blacklight-client=preview-3',
      clientId: 'preview-3',
      ready: true,
      focusables: [],
      variants: ['default'],
      variant: 'default',
      previewFile: 'ui/components/FramePlayer.preview.ts',
      hasPreviewFile: false,
      themes: [],
      resolution: { width: 1280, height: 720 },
      devServer: 'running',
    });
    expect(app.textContent).toContain('No ui/components/FramePlayer.preview.ts');
    click(button(app, 'Create preview file'));
    expect(posted.at(-1)).toEqual({ type: 'createPreviewFile' });
  });

  it('UI preview picks the background of a component alone and toggles the mobile view', async () => {
    const app = await page('ui-preview', {
      file: 'ui/components/TouchPad.vue',
      screen: 'TouchPad',
      url: 'http://localhost:5371/?blacklight-client=preview-4',
      clientId: 'preview-4',
      ready: true,
      focusables: [],
      variants: ['default'],
      variant: 'default',
      previewFile: 'ui/components/TouchPad.preview.ts',
      hasPreviewFile: true,
      themes: [],
      mode: 'alone',
      fromScene: false,
      placeholders: [],
      background: 'checker',
      touch: false,
      resolution: { width: 1920, height: 1080 },
      devServer: 'running',
    });
    const background = app.querySelector('select[data-key="background"]') as HTMLSelectElement;
    expect([...background.options].map((o) => o.value)).toEqual(['checker', 'white', 'black']);
    change(background, 'white');
    expect(posted.at(-1)).toEqual({ type: 'background', background: 'white' });

    const mobile = app.querySelector('button[aria-pressed]') as HTMLButtonElement;
    expect(mobile.getAttribute('aria-pressed')).toBe('false');
    click(mobile);
    expect(posted.at(-1)).toEqual({ type: 'touch', touch: true });
    // The mobile view takes a phone's size.
    expect((app.querySelector('select[data-key="device"]') as HTMLSelectElement).value).toBe(
      'phone',
    );
  });

  it('UI preview keeps its frame attached across states (a detached iframe reloads the game)', async () => {
    const state = {
      file: 'scenes/lobby/ui/LobbyScreen.vue',
      screen: 'LobbyScreen',
      url: 'http://localhost:5371/?blacklight-client=preview-2',
      clientId: 'preview-2',
      ready: false,
      focusables: [],
      variants: [],
      hasPreviewFile: false,
      themes: [],
      resolution: { width: 1280, height: 720 },
      devServer: 'running',
    };
    const app = await page('ui-preview', state);
    const frame = app.querySelector('iframe')!;
    const removed: Node[] = [];
    new MutationObserver((records) =>
      records.forEach((r) => removed.push(...r.removedNodes)),
    ).observe(app, { childList: true, subtree: true });
    window.dispatchEvent(
      new MessageEvent('message', {
        data: {
          type: 'state',
          state: {
            ...state,
            ready: true,
            focusables: [{ index: 0, label: 'Back', focused: true }],
          },
        },
      }),
    );
    await Promise.resolve();
    expect(app.querySelector('iframe')).toBe(frame);
    expect(removed.some((node) => node === frame || node.contains(frame))).toBe(false);
    expect(app.textContent).toContain('Back');
    expect(app.textContent).toContain('updates the preview');
  });

  it('config form', async () => {
    const app = await page('config', {
      file: 'game.config.ts',
      fields: [
        { path: 'name', label: 'Name', type: 'string', required: true, description: '' },
        { path: 'resolution.width', label: 'Width', type: 'number', description: '' },
        { path: 'input.actions', label: 'Input actions', type: 'actions', description: '' },
      ],
      values: { name: 'Game', 'resolution.width': 320, 'input.actions': { fire: ['KeyF'] } },
      computed: [],
      scenes: ['arena'],
    });
    change(app.querySelector('[data-key="resolution.width"]'), '640');
    expect(posted.at(-1)).toEqual({ type: 'set', path: 'resolution.width', value: 640 });
    change(app.querySelector('[data-key="action.fire"]'), 'KeyF, Pad:RT');
    expect(posted.at(-1)).toEqual({
      type: 'set',
      path: 'input.actions',
      value: { fire: ['KeyF', 'Pad:RT'] },
    });
  });

  it('asset browser', async () => {
    const app = await page('assets', {
      root: '/game',
      assets: [
        {
          path: 'assets/a.png',
          bytes: 2048,
          kind: 'image',
          used: true,
          usedBy: 'x',
          scenes: ['arena'],
        },
        { path: 'assets/old.ogg', bytes: 10, kind: 'audio', used: false, scenes: [] },
      ],
      scenes: [
        {
          scene: 'arena',
          bytes: 2048,
          files: [{ path: 'assets/a.png', bytes: 2048, reason: 'static assets' }],
        },
      ],
      totalBytes: 2058,
      thumbnails: { 'assets/a.png': 'a.png' },
    });
    expect(app.querySelectorAll('.thumb')).toHaveLength(2);
    expect(app.querySelectorAll('.badge--warn')).toHaveLength(1);
    click(app.querySelector('.thumb'));
    expect(posted.at(-1)).toEqual({ type: 'open', path: 'assets/a.png' });
    click(button(app, 'Weight per scene'));
    expect(document.getElementById('app')!.textContent).toContain('2.0 KB');
  });
});

describe('image()', () => {
  it('calls back after returning, also for an image already loaded', async () => {
    const original = globalThis.Image;
    // A cached image: complete with a size from the start.
    globalThis.Image = class {
      complete = true;
      naturalWidth = 4;
      naturalHeight = 4;
      src = '';
      addEventListener(): void {}
    } as unknown as typeof Image;
    try {
      const { image } = await import('../../webview/common');
      const seen: number[] = [];
      // The pattern the pages use: the callback reads the returned variable.
      const img = image('cached.png', () => seen.push(img.naturalWidth));
      expect(seen).toEqual([]);
      await Promise.resolve();
      expect(seen).toEqual([4]);
      image('cached.png', (loaded) => seen.push(loaded.naturalHeight));
      await Promise.resolve();
      expect(seen).toEqual([4, 4]);
    } finally {
      globalThis.Image = original;
    }
  });
});
