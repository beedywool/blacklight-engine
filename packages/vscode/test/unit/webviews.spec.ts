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

/** The control with this `data-key`: a menu (combobox) or a segmented group (radiogroup). */
function control(app: HTMLElement, key: string): HTMLElement {
  const element = app.querySelector<HTMLElement>(`[data-key="${key}"]`);
  if (!element) throw new Error(`no control ${key}`);
  return element;
}

/** Values a menu or a segmented group offers (a menu is opened, read, and closed). */
function options(app: HTMLElement, key: string): string[] {
  const element = control(app, key);
  if (element.getAttribute('role') === 'radiogroup')
    return [...element.querySelectorAll<HTMLElement>('[data-value]')].map((o) => o.dataset.value!);
  click(element);
  const values = [
    ...document.querySelectorAll<HTMLElement>(
      `#${element.getAttribute('aria-controls')} [role="option"]`,
    ),
  ].map((o) => o.dataset.value!);
  element.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  return values;
}

/** Picks a value the way people do: opens the menu and clicks the option, or clicks the segment. */
function pick(app: HTMLElement, key: string, value: string): void {
  const element = control(app, key);
  if (element.getAttribute('role') === 'radiogroup')
    return click(element.querySelector(`[data-value="${value}"]`));
  expect(element.getAttribute('role')).toBe('combobox');
  click(element);
  expect(element.getAttribute('aria-expanded')).toBe('true');
  click(
    document.querySelector(
      `#${element.getAttribute('aria-controls')} [role="option"][data-value="${value}"]`,
    ),
  );
}

/** Browser controls the BlackLight look replaces: none may be left in a page. */
function noBrowserControls(app: HTMLElement): void {
  expect(app.querySelectorAll('select, details, input[type="checkbox"]')).toHaveLength(0);
  expect([...app.querySelectorAll('[title]')].filter((e) => e.tagName !== 'IFRAME')).toEqual([]);
}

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
    // Switches in place of checkboxes, a menu in place of <select>.
    click(app.querySelector('[data-key="idle.loop"]'));
    expect(posted.at(-1)).toEqual({ type: 'set', animation: 'idle', key: 'loop', value: false });
    expect(options(app, 'idle.next')).toEqual(['', 'run']);
    pick(app, 'idle.next', 'run');
    expect(posted.at(-1)).toEqual({ type: 'set', animation: 'idle', key: 'next', value: 'run' });
    pick(document.getElementById('app')!, 'default', 'run');
    expect(posted.at(-1)).toEqual({ type: 'set', key: 'default', value: 'run' });
    noBrowserControls(document.getElementById('app')!);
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
    click(app.querySelector('[data-key="rename"]'));
    click(button(app, 'Save'));
    expect(posted.at(-1)).toMatchObject({ type: 'save', fps: 10, rename: false });
    noBrowserControls(app);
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
    click([...app.querySelectorAll('.item')].find((e) => e.textContent?.includes('Hero')));
    expect(document.getElementById('app')!.textContent).toContain('Click the scene to place Hero');
    noBrowserControls(app);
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
    click(app.querySelector('button[aria-label^="Forward"]'));
    expect(posted.at(-1)).toEqual({ type: 'edits', edits: [{ op: 'order', index: 0, to: 1 }] });
    click(app.querySelector('.tree-row[data-index="0"]'));
    // Shift+click adds to the selection; Delete removes both in one edit (one undo step).
    app
      .querySelector('.tree-row[data-index="1"]')!
      .dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }));
    expect(app.querySelector('.scene-inspector h2')?.textContent).toBe('2 objects');
    // Two layers in the selection: the menu says so, and the layer picked goes to both.
    expect(app.querySelector('[data-key="layer"] .val')?.textContent).toBe('Mixed');
    pick(app, 'layer', 'main');
    expect(posted.at(-1)).toEqual({
      type: 'edits',
      edits: [
        { op: 'update', index: 0, patch: { layer: undefined } },
        { op: 'update', index: 1, patch: { layer: undefined } },
      ],
    });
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
    click(app.querySelector('button[aria-label^="Undo"]'));
    expect(posted.at(-1)).toEqual({ type: 'undo' });
    pick(app, 'snap', '16');
    expect(app.querySelector<HTMLButtonElement>('[data-key="snap"]')!.value).toBe('16');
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

  it('sequence editor without a game: tracks, fields, keyboard and an edit', async () => {
    const app = await page('sequence', {
      file: 'scenes/arena/intro.sequence.json',
      sequence: {
        tracks: [
          {
            type: 'object',
            target: 'Hero',
            properties: {
              x: [
                { at: 0, value: 10 },
                { at: 1, value: 20 },
              ],
            },
          },
          { type: 'dialogue', clips: [{ at: 1, duration: 2, text: 'Hello' }] },
        ],
      },
      version: 0,
      duration: 3,
      scenes: ['arena', 'cave'],
      scene: 'arena',
      sounds: [],
      resolution: { width: 320, height: 180 },
      where: 'scene',
      devServer: 'missing',
      ready: false,
    });
    const items = () => [...app.querySelectorAll<HTMLElement>('.seq-item')];
    expect(items().map((i) => i.getAttribute('aria-label'))).toEqual([
      'Hero, x: 10, at 0 s',
      'Hero, x: 20, at 1 s',
      'Dialogue, Dialogue: Hello, at 1 s, 2 s long',
    ]);
    // One stop of the Tab key for all of them.
    expect(items().filter((i) => i.tabIndex === 0)).toHaveLength(1);
    expect(control(app, 'play')).toHaveProperty('disabled', true);
    click(button(app, 'Start the dev server'));
    expect(posted.at(-1)).toEqual({ type: 'startDevServer' });

    // A screen reader's click (no pointer) selects; its fields edit the file.
    click(items()[0]);
    change(app.querySelector('[data-key="value"]'), '12,5');
    const edit = posted.at(-1) as { type: string; version: number; sequence: never };
    expect(edit).toMatchObject({
      type: 'edit',
      version: 1,
      sequence: { tracks: [{ properties: { x: [{ at: 0, value: 12.5 }, { at: 1 }] } }, {}] },
    });
    items()[0]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true }));
    expect(items()).toHaveLength(2);
    expect(options(app, 'add-track')).toEqual([
      'camera',
      'object',
      'animation',
      'dialogue',
      'sound',
      'music',
      'fade',
      'light',
      'marker',
    ]);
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
    click(button(app, 'Add label'));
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
    click([...app.querySelectorAll('.item')].find((e) => e.textContent?.includes('Quit')));
    expect(posted.at(-1)).toEqual({ type: 'focus', index: 1 });
    pick(app, 'variant', 'paused');
    expect(posted.at(-1)).toEqual({ type: 'variant', variant: 'paused' });
    pick(app, 'theme', 'persona');
    expect(posted.at(-1)).toEqual({ type: 'theme', theme: 'persona' });
    noBrowserControls(app);
    // The frame renders at the device size, scaled to the stage.
    pick(app, 'device', 'phone');
    expect(app.querySelector('iframe')!.style.width).toBe('844px');
    expect(app.querySelector('iframe')!.style.height).toBe('390px');
    // Zoom: the menu, its buttons, Ctrl + wheel over the stage and the gestures the game page hands over.
    const frame = app.querySelector('iframe')!;
    const scale = () => Number(app.querySelector<HTMLElement>('.preview-device')!.dataset.scale);
    pick(app, 'zoom', '1');
    expect(frame.style.transform).toBe('scale(1)');
    click(app.querySelector('[aria-label^="Zoom in"]'));
    expect(scale()).toBe(1.25);
    click(app.querySelector('[aria-label^="Zoom out"]'));
    click(app.querySelector('[aria-label^="Zoom out"]'));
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
    expect(app.querySelector<HTMLButtonElement>('[data-key="zoom"]')!.value).toBe(String(scale()));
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
    pick(app, 'zoom', 'fit');
    expect(app.querySelector<HTMLButtonElement>('[data-key="zoom"]')!.value).toBe('fit');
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
    pick(app, 'mode', 'alone');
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
    click([...app.querySelectorAll('.item')].find((e) => e.textContent?.includes('Attack')));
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
    expect(options(app, 'background')).toEqual(['checker', 'white', 'black']);
    pick(app, 'background', 'white');
    expect(posted.at(-1)).toEqual({ type: 'background', background: 'white' });

    const mobile = app.querySelector('button[aria-label^="Mobile view"]') as HTMLButtonElement;
    expect(mobile.getAttribute('aria-pressed')).toBe('false');
    click(mobile);
    expect(posted.at(-1)).toEqual({ type: 'touch', touch: true });
    // The mobile view takes a phone's size.
    expect(app.querySelector<HTMLButtonElement>('[data-key="device"]')!.value).toBe('phone');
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
        { path: 'entry', label: 'First scene', type: 'scene', description: '' },
        { path: 'pauseOnBlur', label: 'Pause on blur', type: 'boolean', description: '' },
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
    expect(options(app, 'entry')).toEqual(['', 'arena']);
    pick(app, 'entry', 'arena');
    expect(posted.at(-1)).toEqual({ type: 'set', path: 'entry', value: 'arena' });
    pick(app, 'pauseOnBlur', 'false');
    expect(posted.at(-1)).toEqual({ type: 'set', path: 'pauseOnBlur', value: false });
    noBrowserControls(app);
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
    expect(app.querySelectorAll('.chip.tone-warn')).toHaveLength(1);
    noBrowserControls(app);
    click(app.querySelector('.thumb'));
    expect(posted.at(-1)).toEqual({ type: 'open', path: 'assets/a.png' });
    click(button(app, 'Weight per scene'));
    const scenes = document.getElementById('app')!;
    expect(scenes.textContent).toContain('2.0 KB');
    // The file list folds open in place of a <details>.
    const fold = scenes.querySelector<HTMLElement>('.expand')!;
    const head = fold.querySelector('.head')!;
    expect(head.getAttribute('aria-expanded')).toBe('false');
    expect(fold.querySelector<HTMLElement>('.body')!.inert).toBe(true);
    click(head);
    expect(head.getAttribute('aria-expanded')).toBe('true');
    expect(fold.classList.contains('open')).toBe(true);
    click([...scenes.querySelectorAll('.item')].find((e) => e.textContent?.includes('a.png')));
    expect(posted.at(-1)).toEqual({ type: 'open', path: 'assets/a.png' });
    noBrowserControls(scenes);
  });
});

describe('controls', () => {
  const config = {
    file: 'game.config.ts',
    fields: [
      { path: 'entry', label: 'First scene', type: 'scene', required: true, description: '' },
    ],
    values: { entry: 'title' },
    computed: [],
    scenes: ['title', 'arena', 'bonus'],
  };
  const key = (target: Element, name: string) => {
    const event = new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true });
    target.dispatchEvent(event);
    return event;
  };

  it('menu: arrows move, Enter picks, Escape closes only the menu', async () => {
    const app = await page('config', config);
    const menu = control(app, 'entry');
    expect(menu.getAttribute('aria-label')).toBe('First scene');
    key(menu, 'ArrowDown');
    expect(menu.getAttribute('aria-expanded')).toBe('true');
    // The chosen option is active first and marked; the list is the menu's own.
    const list = document.getElementById(menu.getAttribute('aria-controls')!)!;
    expect(list.getAttribute('role')).toBe('listbox');
    expect(list.querySelector('.active')?.getAttribute('data-value')).toBe('title');
    expect(list.querySelector('[aria-selected="true"]')?.getAttribute('data-value')).toBe('title');
    key(menu, 'ArrowDown');
    expect(menu.getAttribute('aria-activedescendant')).toBe(list.querySelector('.active')!.id);
    // Escape closes the menu and stops there: the editor around it never sees it.
    const outer = vi.fn();
    document.body.addEventListener('keydown', outer);
    key(menu, 'Escape');
    document.body.removeEventListener('keydown', outer);
    expect(outer).not.toHaveBeenCalled();
    expect(menu.getAttribute('aria-expanded')).toBe('false');
    const before = posted.length;
    key(menu, 'Enter');
    key(menu, 'End');
    key(menu, 'Enter');
    expect(posted.slice(before)).toEqual([{ type: 'set', path: 'entry', value: 'bonus' }]);
    // Letters jump to the next option starting with them.
    key(menu, 'ArrowDown');
    key(menu, 'a');
    key(menu, ' ');
    expect(posted.at(-1)).toEqual({ type: 'set', path: 'entry', value: 'arena' });
  });

  it('menu closes on a press outside it, without picking', async () => {
    const app = await page('config', config);
    const menu = control(app, 'entry');
    click(menu);
    expect(menu.getAttribute('aria-expanded')).toBe('true');
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(menu.getAttribute('aria-expanded')).toBe('false');
    expect(posted).toEqual([{ type: 'ready' }]);
  });

  it('icon buttons are named by their tooltip, never by a title', async () => {
    const { iconButton, tip, h } = await import('../../webview/common');
    const zoom = iconButton('zoom_in', 'Zoom in', () => {});
    expect(zoom.getAttribute('aria-label')).toBe('Zoom in');
    expect(zoom.dataset.tip).toBe('Zoom in');
    expect(zoom.hasAttribute('title')).toBe(false);
    // The icon's name is drawn by CSS: it is not part of the text people read.
    expect(zoom.textContent).toBe('');
    // A button with a label keeps its label as its name; the tip is an extra hint.
    const labelled = tip(h('button', {}, 'Create'), 'Writes the file.');
    expect(labelled.hasAttribute('aria-label')).toBe(false);
  });

  it('errors from the extension show in the snackbar', async () => {
    await page('config', config);
    window.dispatchEvent(
      new MessageEvent('message', { data: { type: 'error', message: 'The file is read-only.' } }),
    );
    const snackbar = document.querySelector('.snackbar')!;
    expect(snackbar.textContent).toContain('The file is read-only.');
    expect(snackbar.classList.contains('visible')).toBe(true);
    expect(snackbar.classList.contains('error')).toBe(true);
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

  const tilemapState = (more: Record<string, unknown> = {}) => ({
    file: 'scenes/town/town.tilemap.json',
    rev: '1.0',
    map: {
      columns: 4,
      rows: 3,
      cellWidth: 16,
      cellHeight: 16,
      tilesets: [{ image: 'town', tileWidth: 16, tileHeight: 16 }],
      layers: [
        { type: 'tiles', name: 'ground', tiles: new Array(12).fill(0) },
        {
          type: 'objects',
          name: 'objects',
          objects: [{ id: 3, name: 'door', type: 'Door', x: 8, y: 8, properties: { to: 'inn' } }],
        },
      ],
    },
    images: {},
    choices: [{ ref: 'town', path: 'assets/town.png', url: 'town.png' }],
    types: [
      {
        name: 'Door',
        from: 'package',
        shapes: ['rectangle', 'point'],
        properties: [
          { name: 'to', kind: 'string', refers: 'scene', required: true },
          { name: 'spawn', kind: 'string', refers: 'spawn' },
          { name: 'range', kind: 'number', default: 24 },
        ],
      },
    ],
    names: {
      scene: ['town', 'inn'],
      object: [],
      sound: [],
      maps: { inn: { Spawn: ['bed', 'front'] } },
    },
    scene: 'town',
    sceneLayers: ['main'],
    live: { status: 'connected', maps: 0 },
    ...more,
  });
  const key = (app: HTMLElement, name: string, more: KeyboardEventInit = {}) =>
    control(app, 'map').dispatchEvent(
      new KeyboardEvent('keydown', { key: name, bubbles: true, ...more }),
    );

  it('tile map editor paints with the keyboard and follows the versions of the file', async () => {
    const app = await page('tilemap', tilemapState());
    noBrowserControls(app);
    key(app, 'ArrowRight');
    key(app, 'Enter');
    expect(posted.at(-1)).toEqual({
      type: 'edits',
      base: '1.0',
      edits: [{ op: 'cells', layer: 0, cells: [1, 1] }],
    });
    // A rectangle from the cursor: Enter, arrows, Enter. The second edit builds on the first.
    key(app, 'r');
    key(app, 'Enter');
    key(app, 'ArrowRight');
    key(app, 'ArrowDown');
    key(app, 'Enter');
    expect(posted.at(-1)).toEqual({
      type: 'edits',
      base: '1.1',
      edits: [{ op: 'cells', layer: 0, cells: [2, 1, 5, 1, 6, 1] }],
    });
    // A stroke that is cancelled sends nothing.
    const sent = posted.length;
    key(app, 'Enter');
    key(app, 'ArrowLeft');
    key(app, 'Escape');
    expect(posted).toHaveLength(sent);
    // A state without a map keeps the page's own; one with a map replaces it.
    const light = { ...tilemapState({ rev: '1.2' }), map: undefined };
    window.dispatchEvent(new MessageEvent('message', { data: { type: 'state', state: light } }));
    key(app, 'e');
    key(app, 'Enter');
    expect(posted.at(-1)).toMatchObject({ base: '1.2' });
    window.dispatchEvent(
      new MessageEvent('message', {
        data: { type: 'state', state: tilemapState({ rev: '5.0' }) },
      }),
    );
    key(app, 'b');
    key(app, 'Enter');
    expect(posted.at(-1)).toMatchObject({ base: '5.0' });
  });

  it('tile map editor raises and levels the ground', async () => {
    const app = await page('tilemap', tilemapState());
    const card = app.querySelector<HTMLElement>('.map-ground')!;
    expect(card.hidden).toBe(true);
    key(app, 'h');
    expect(card.hidden).toBe(false);
    noBrowserControls(app);
    // Half a cell by default; each cell once, however the stroke goes over it.
    key(app, 'ArrowRight', { shiftKey: true });
    key(app, 'ArrowLeft', { shiftKey: true });
    key(app, 'Enter');
    expect(posted.at(-1)).toEqual({
      type: 'edits',
      base: '1.0',
      edits: [{ op: 'heights', cells: [0, 8, 1, 8] }],
    });
    change(control(app, 'ground-step'), '4');
    change(control(app, 'ground-size'), '2');
    key(app, 'Enter');
    expect(posted.at(-1)).toMatchObject({ edits: [{ cells: [0, 12, 1, 12, 4, 4, 5, 4] }] });
    expect(app.textContent).toContain('height 12');
    // Level: the height of the first cell, for the others.
    pick(app, 'ground-mode', 'level');
    expect(app.querySelector('[data-key="ground-step"]')).toBeNull();
    change(control(app, 'ground-size'), '1');
    key(app, 'ArrowDown', { shiftKey: true });
    key(app, 'Enter');
    expect(posted.at(-1)).toMatchObject({ edits: [{ op: 'heights', cells: [4, 12] }] });
    // Cancelled: nothing is sent.
    const sent = posted.length;
    key(app, 'ArrowDown', { shiftKey: true });
    key(app, 'Escape');
    expect(posted).toHaveLength(sent);
    key(app, 'b');
    expect(card.hidden).toBe(true);
  });

  it('tile map editor sets up terrains and layers', async () => {
    const app = await page('tilemap', tilemapState());
    click([...app.querySelectorAll('[role="tab"]')].find((t) => t.textContent === 'Terrain'));
    const form = control(app, 'new-terrain').closest('form')!;
    (control(app, 'new-terrain') as HTMLInputElement).value = 'grass';
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    click(control(app, 'mask:0:0'));
    click(control(app, 'mask:0:-1'));
    expect(posted.at(-1)).toMatchObject({
      edits: [
        {
          op: 'tileset.update',
          patch: { terrains: [{ name: 'grass', mode: 'blob', tiles: [{ tile: 1, mask: 1 }] }] },
        },
      ],
    });
    click(button(app, 'Objects'));
    expect(posted.at(-1)).toMatchObject({
      edits: [{ op: 'layer.add', at: 1, layer: { type: 'objects', name: 'objects-2' } }],
    });
    noBrowserControls(app);
  });

  it('tile map editor edits typed properties of objects', async () => {
    const app = await page('tilemap', tilemapState());
    click(control(app, 'layer:objects'));
    click(control(app, 'object:3'));
    noBrowserControls(app);
    // The spawns offered are those of the scene the door leads to.
    expect(options(app, 'prop:3:spawn')).toEqual(['\0', 'bed', 'front']);
    pick(app, 'prop:3:spawn', 'bed');
    expect(posted.at(-1)).toMatchObject({
      edits: [
        {
          op: 'objects.update',
          layer: 1,
          objects: [{ id: 3, patch: { properties: { to: 'inn', spawn: 'bed' } } }],
        },
      ],
    });
    // An area with the keyboard: pick the type, Enter, arrows, Enter.
    key(app, 'Escape');
    pick(app, 'place-type', 'Door');
    key(app, 'Enter');
    key(app, 'ArrowRight');
    key(app, 'Enter');
    expect(posted.at(-1)).toMatchObject({
      edits: [
        {
          op: 'objects.add',
          layer: 1,
          objects: [{ type: 'Door', shape: 'rectangle', x: 0, y: 0, width: 32, height: 16 }],
        },
      ],
    });
  });

  it('tile map editor says what is wrong with a file', async () => {
    const app = await page('tilemap', { ...tilemapState(), map: undefined, error: 'Layer 1…' });
    expect(app.querySelector('[role="alert"]')!.textContent).toContain('Layer 1…');
    click(button(app, 'Open as JSON'));
    expect(posted.at(-1)).toEqual({ type: 'openText' });
  });
});
