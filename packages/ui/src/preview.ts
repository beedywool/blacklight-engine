// Component preview (dev only): one .vue file of the game, for the VS Code extension's preview
// panel. A scene's screen (scenes/<scene>/ui/) is shown in its scene, as the game shows it; any
// other component alone, without a scene. The engine and the UI layer run either way, so
// components that use the game, the theme, i18n or focus work as in the game.
import type { Game, SceneName } from '@blacklight/core';
import { lockScene } from '@blacklight/core/debug';
import {
  defineComponent,
  h,
  markRaw,
  onErrorCaptured,
  ref,
  type Component,
  type VNodeChild,
} from 'vue';
import { UiRuntime, type ScreenHandle } from './runtime';
import { themeNames } from './theme';

/**
 * Props of one preview variant, by prop name. The key `$slots` is not a prop: it gives the
 * component's slots, each a text or a render function (`{ $slots: { default: 'Play' } }`).
 */
export type PreviewProps = Record<string, unknown>;

/** A prop the component declares, as its compiled runtime declaration says. */
export interface PreviewProp {
  /** The prop's name, as the component declares it. */
  name: string;
  /** The prop's type, `any` when not declared (or several). */
  type: 'string' | 'number' | 'boolean' | 'array' | 'object' | 'function' | 'any';
  /** Whether the component requires it (no `?` in `defineProps`). */
  required: boolean;
}

/**
 * How the component is shown: `scene` runs the scene the screen belongs to (its canvas, and the
 * screen as the scene opens it), `alone` shows the component by itself on a checkerboard.
 */
export type PreviewMode = 'scene' | 'alone';

/** What is behind a component shown alone: a dark checkerboard (transparent parts show), white or black. */
export type PreviewBackground = 'checker' | 'white' | 'black';

const BACKGROUNDS: Record<PreviewBackground, string> = {
  checker: 'repeating-conic-gradient(#161616 0 25%, #101010 0 50%) 0 0 / 24px 24px',
  white: '#ffffff',
  black: '#000000',
};

/** What {@link ComponentPreview.show} reports: the variant shown and the ones available. */
export interface PreviewState {
  /** Project path of the component (`ui/components/FramePlayer.vue`). */
  path: string;
  /** Project path of its preview file, which may not exist yet. */
  previewFile: string;
  /** Whether the preview file exists. */
  hasPreviewFile: boolean;
  /** Variant on screen. */
  variant: string;
  /** Variant names, `default` first when present. */
  variants: string[];
  /** UI theme the component is shown in. */
  theme: string;
  /** The game's own UI themes (the engine's `blacklight` and `persona` are left out). */
  themes: string[];
  /** How the component is shown. */
  mode: PreviewMode;
  /** The scene the component belongs to (`scenes/<scene>/ui/`), when the game has it. */
  scene?: string;
  /** The scene opened the component itself: its props are the scene's, not a variant's. */
  fromScene: boolean;
  /** What is behind the component when it is shown alone. */
  background: PreviewBackground;
  /** The props the component declares. */
  props: PreviewProp[];
  /**
   * Required props the variant does not give (all of them without a preview file): the preview
   * gives each a placeholder (the prop's name for a string, 1, false, an empty array or object, a
   * function doing nothing) so the component renders instead of failing.
   */
  placeholders: string[];
}

/** What {@link ComponentPreview.show} may change besides the variant. */
export interface PreviewOptions {
  /** UI theme to show the component in (one of `themes`). */
  theme?: string;
  /** What is behind a component shown alone. @defaultValue the current one, at first `'checker'` */
  background?: PreviewBackground;
}

/** The component on screen; {@link installPreview} returns it. */
export interface ComponentPreview {
  /** Shows a variant (the current one when omitted), optionally in another theme, and reports the state. */
  show(variant?: string, options?: PreviewOptions): Promise<PreviewState>;
}

const NO_FILE = 'default';
/** Themes the engine registers for every game: not offered by the preview's theme picker. */
const ENGINE_THEMES = new Set(['blacklight', 'persona']);
/** How long a scene may take to open its screen (loading included) before the preview opens it. */
const SCENE_WAIT_MS = 8000;

/**
 * Shows one component of the game. A scene's screen (`scenes/battle/ui/Hud.vue`) is shown in its
 * scene: the preview starts the scene, and the scene opens the screen with its own props, as in
 * the game; when the scene does not open it, the preview opens it over the scene. Any other
 * component, or any component with `mode: 'alone'`, is shown alone, centered on a neutral
 * background. Props, when the preview opens the component, come from the file next to it named
 * `<Component>.preview.ts`. Each export of that file is a variant: an object of props (and its
 * slots under `$slots`). A required prop a variant does not give gets a placeholder value.
 *
 * ```ts
 * // ui/components/FramePlayer.preview.ts
 * export default { frames: ['/skins/a.png', '/skins/b.png'], fps: 4 };
 * export const fast = { frames: ['/skins/a.png', '/skins/b.png'], fps: 12 };
 * ```
 *
 * The CLI's dev entry calls it when the page URL has `?blacklight-preview=<path of the .vue>`; start
 * the game with `startScene: false` so no scene draws behind the component.
 *
 * @example
 * ```ts
 * const preview = await installPreview(game, {
 *   path: 'ui/components/FramePlayer.vue',
 *   screens: import.meta.glob('../ui/**\/*.vue'),
 *   previews: import.meta.glob('../ui/**\/*.preview.ts'),
 * });
 * await preview.show('fast');
 * ```
 *
 * @throws When the game has no UI layer, or no screen file matches `path`.
 */
export async function installPreview(
  game: Game,
  options: {
    /** Project path of the .vue file, from the game folder. */
    path: string;
    /** The `.vue` loaders given to `ui({ screens })`. */
    screens: Record<string, () => Promise<unknown>>;
    /** Loaders of the `*.preview.ts` files. */
    previews?: Record<string, () => Promise<unknown>>;
    /** How to show it. @defaultValue `'scene'` for a scene's screen, else `'alone'` */
    mode?: PreviewMode;
  },
): Promise<ComponentPreview> {
  if (!(game.ui instanceof UiRuntime)) {
    throw new Error('installPreview() needs the UI layer: install @blacklight/ui first.');
  }
  const runtime = game.ui;
  const path = options.path.replace(/\\/g, '/').replace(/^\/+/, '');
  const loader = find(options.screens, path);
  if (!loader) {
    throw new Error(
      `No component ${path} in the game. Preview files in ui/ or scenes/<scene>/ui/ of the game folder.`,
    );
  }
  const previewFile = path.replace(/\.vue$/, '.preview.ts');
  const previewLoader = find(options.previews ?? {}, previewFile.replace(/\.ts$/, '')) ?? undefined;

  const owner = /^scenes\/([^/]+)\/ui\//.exec(path)?.[1];
  const scene = owner && game.sceneNames.includes(owner) ? owner : undefined;
  const mode: PreviewMode = scene && options.mode !== 'alone' ? 'scene' : 'alone';
  // A preview stays where it is: the component, or its scene, never sends the game elsewhere.
  const goto = lockScene(game);

  if (mode === 'alone') {
    // The world stays empty without a scene: hide it and show the component on a checkerboard,
    // so transparent parts of the component are visible as such.
    game.app.canvas.style.visibility = 'hidden';
    game.mount.style.background = BACKGROUNDS.checker;
  }

  let handle: ScreenHandle | undefined;
  let current = NO_FILE;
  let background: PreviewBackground = 'checker';
  /** Started once: whether the scene opened the component itself. */
  let sceneOpened: Promise<boolean> | undefined;

  const variantsOf = async (): Promise<Record<string, PreviewProps>> => {
    if (!previewLoader) return { [NO_FILE]: {} };
    const module = (await previewLoader()) as Record<string, unknown>;
    const variants: Record<string, PreviewProps> = {};
    for (const [name, value] of Object.entries(module)) {
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        variants[name] = value as PreviewProps;
      }
    }
    if (Object.keys(variants).length === 0) {
      throw new Error(
        `${previewFile} exports no props: export objects of props, e.g. \`export default { frames: [] }\`.`,
      );
    }
    return variants;
  };

  const preview: ComponentPreview = {
    async show(variant, show = {}) {
      if (show.theme && show.theme !== runtime.theme) runtime.theme = show.theme;
      if (show.background && BACKGROUNDS[show.background]) {
        background = show.background;
        if (mode === 'alone') game.mount.style.background = BACKGROUNDS[background];
      }
      const variants = await variantsOf();
      const names = Object.keys(variants).sort((a, b) =>
        a === 'default' ? -1 : b === 'default' ? 1 : 0,
      );
      const name = variant ?? current;
      current = variants[name] ? name : names[0]!;
      const component = ((await loader()) as { default: Component }).default;
      const declared = declaredProps(component);
      const { props, slots, placeholders } = variantProps(declared, variants[current]!);
      const state = (fromScene: boolean): PreviewState => ({
        path,
        previewFile,
        hasPreviewFile: !!previewLoader,
        variant: current,
        variants: names,
        theme: runtime.theme,
        themes: themeNames().filter((name) => !ENGINE_THEMES.has(name)),
        mode,
        ...(scene && { scene }),
        fromScene,
        background,
        props: declared,
        placeholders: fromScene ? [] : placeholders,
      });
      if (mode === 'scene') {
        sceneOpened ??= (async () => {
          await goto(scene as SceneName);
          return waitFor(() =>
            runtime.entries.some((entry) => sameComponent(entry.component, component)),
          );
        })();
        if (await sceneOpened) return state(true);
      }
      const previous = handle;
      handle = undefined;
      previous?.close();
      const options = {
        enter: 'none',
        leave: 'none',
        blockInput: false,
        closeOnBack: false,
      } as const;
      const opened = runtime.global.open(
        frame(component, props, slots, previewLoader ? undefined : previewFile),
        {},
        options,
      );
      handle = opened;
      // A menu closes itself on Back or Start: say so instead of leaving an empty frame.
      void opened.result.then(() => {
        if (handle !== opened) return;
        handle = runtime.global.open(
          closed(path, () => void preview.show()),
          {},
          options,
        );
      });
      return state(false);
    },
  };
  return preview;
}

/** The same component: the same object, or the same file (a named screen is wrapped for loading). */
function sameComponent(shown: Component, wanted: Component): boolean {
  if (shown === wanted) return true;
  const file = (component: Component) => (component as { __file?: string }).__file;
  const resolved = (shown as { __asyncResolved?: Component }).__asyncResolved;
  return (
    resolved === wanted ||
    (!!file(wanted) &&
      (file(shown) === file(wanted) || (!!resolved && file(resolved) === file(wanted))))
  );
}

/** Resolves true as soon as `test` passes, false after {@link SCENE_WAIT_MS}. */
function waitFor(test: () => boolean): Promise<boolean> {
  return new Promise((resolve) => {
    const started = performance.now();
    const check = () => {
      if (test()) resolve(true);
      else if (performance.now() - started > SCENE_WAIT_MS) resolve(false);
      else setTimeout(check, 50);
    };
    check();
  });
}

/** Loader whose glob key ends with the project path (keys are relative to the entry: `../ui/…`). */
function find<T>(loaders: Record<string, T>, path: string): T | undefined {
  for (const [key, value] of Object.entries(loaders)) {
    const normalized = key.replace(/\.(ts|js)$/, '');
    if (normalized === path || normalized.endsWith(`/${path}`)) return value;
  }
  return undefined;
}

/** What replaces a component that closed itself, with a button to show it again. */
function closed(path: string, again: () => void): Component {
  return markRaw(
    defineComponent({
      name: 'BlacklightPreviewClosed',
      setup: () => () =>
        h(
          'div',
          {
            class: 'bl-preview-closed',
            style:
              'position:absolute;inset:0;display:grid;place-content:center;gap:24px;text-align:center;pointer-events:auto;color:#ededed;font:32px/1.4 system-ui,sans-serif',
          },
          [
            h(
              'p',
              { style: 'margin:0' },
              `${path} closed itself (it called close(), on Back or Start).`,
            ),
            h(
              'button',
              {
                style:
                  'justify-self:center;font:inherit;font-weight:600;padding:12px 32px;border-radius:999px;border:0;background:#ededed;color:#080808;cursor:pointer',
                onClick: again,
              },
              'Show it again',
            ),
          ],
        ),
    }),
  );
}

/**
 * The props a component declares, from its runtime declaration (what `defineProps` compiles to).
 * Used by the preview; exported for its tests.
 * @internal
 */
export function declaredProps(component: Component): PreviewProp[] {
  const raw = (component as { props?: unknown }).props;
  if (Array.isArray(raw)) {
    return raw.map((name) => ({ name: String(name), type: 'any', required: false }));
  }
  if (!raw || typeof raw !== 'object') return [];
  return Object.entries(raw as Record<string, unknown>).map(([name, option]) => {
    const declared =
      option && typeof option === 'object' && !Array.isArray(option)
        ? (option as { type?: unknown; required?: boolean })
        : { type: option };
    const types = (Array.isArray(declared.type) ? declared.type : [declared.type]).filter(
      (type) => type !== undefined && type !== null,
    );
    const type =
      types.length === 1 ? (PROP_TYPES.get(types[0] as PropConstructor) ?? 'any') : 'any';
    return { name, type, required: declared.required === true };
  });
}

type PropConstructor =
  | StringConstructor
  | NumberConstructor
  | BooleanConstructor
  | ArrayConstructor
  | ObjectConstructor
  | FunctionConstructor;
const PROP_TYPES = new Map<PropConstructor, PreviewProp['type']>([
  [String, 'string'],
  [Number, 'number'],
  [Boolean, 'boolean'],
  [Array, 'array'],
  [Object, 'object'],
  [Function, 'function'],
]);

/** A value a required prop gets when the variant does not give it. */
function placeholder(prop: PreviewProp): unknown {
  switch (prop.type) {
    case 'number':
      return 1;
    case 'boolean':
      return false;
    case 'array':
      return [];
    case 'object':
      return {};
    case 'function':
      return () => undefined;
    default:
      return prop.name;
  }
}

/**
 * A variant's props with placeholders for the required ones it lacks, and its slots apart. Used by
 * the preview; exported for its tests.
 * @internal
 */
export function variantProps(
  declared: PreviewProp[],
  variant: PreviewProps,
): { props: PreviewProps; slots: PreviewSlots; placeholders: string[] } {
  const { $slots, ...given } = variant;
  const props: PreviewProps = { ...given };
  const placeholders: string[] = [];
  for (const prop of declared) {
    if (prop.required && props[prop.name] === undefined) {
      props[prop.name] = placeholder(prop);
      placeholders.push(prop.name);
    }
  }
  const slots: PreviewSlots = {};
  if ($slots && typeof $slots === 'object') {
    for (const [name, slot] of Object.entries($slots as Record<string, unknown>)) {
      slots[name] = typeof slot === 'function' ? (slot as () => VNodeChild) : () => String(slot);
    }
  }
  return { props, slots, placeholders };
}

/** Slots of a previewed component, by name: what a variant's `$slots` becomes. */
export type PreviewSlots = Record<string, () => VNodeChild>;

/** The component centered, its render errors shown in place instead of a blank page. */
function frame(
  component: Component,
  props: PreviewProps,
  slots: PreviewSlots,
  missingFile?: string,
): Component {
  return markRaw(
    defineComponent({
      name: 'BlacklightPreview',
      setup() {
        const error = ref<string>();
        onErrorCaptured((err) => {
          error.value = err instanceof Error ? err.message : String(err);
          return false;
        });
        return () =>
          h(
            'div',
            {
              style:
                'position:absolute;inset:0;display:grid;place-items:center;pointer-events:auto',
            },
            error.value
              ? h(
                  'pre',
                  {
                    style:
                      'max-width:80%;white-space:pre-wrap;color:#f2b8b5;background:#080808;padding:24px;border-radius:16px;font:28px/1.5 ui-monospace,monospace',
                  },
                  `${error.value}${
                    missingFile
                      ? `\n\nThe component may need other props: give them in ${missingFile}, e.g.\nexport default { ${exampleOf(props)} };`
                      : ''
                  }`,
                )
              : h(component, props, slots),
          );
      },
    }),
  );
}

/** A preview file line for the props shown: `frames: [], fps: 1`. */
function exampleOf(props: PreviewProps): string {
  const names = Object.keys(props);
  if (names.length === 0) return "title: 'Hello'";
  return names.map((name) => `${name}: ${JSON.stringify(props[name]) ?? '() => {}'}`).join(', ');
}

/** Media features a touch screen has (`true`) and has not (`false`), by query. */
const TOUCH_MEDIA: [RegExp, boolean][] = [
  [/^\(\s*(any-)?pointer\s*:\s*coarse\s*\)$/, true],
  [/^\(\s*(any-)?pointer\s*:\s*fine\s*\)$/, false],
  [/^\(\s*(any-)?hover\s*:\s*none\s*\)$/, true],
  [/^\(\s*(any-)?hover\s*:\s*hover\s*\)$/, false],
];

/** Message the preview page posts to the panel around it for a zoom gesture made over the component. */
export interface PreviewZoomMessage {
  /** Tells this message from the others the panel receives. */
  type: 'blacklight-preview-zoom';
  /** A Ctrl/Cmd + wheel (or trackpad pinch) step, in pixels; negative zooms in. */
  deltaY?: number;
  /** Where the pointer was across the page, in CSS pixels (the panel zooms around it). */
  x?: number;
  /** Where the pointer was down the page, in CSS pixels. */
  y?: number;
  /** A zoom shortcut: `in` (Ctrl/Cmd + =), `out` (Ctrl/Cmd + -) or `reset` (Ctrl/Cmd + 0). */
  key?: 'in' | 'out' | 'reset';
}

const ZOOM_KEYS: Record<string, PreviewZoomMessage['key']> = {
  '=': 'in',
  '+': 'in',
  '-': 'out',
  _: 'out',
  '0': 'reset',
};

/**
 * Hands zoom gestures made over the component to the panel that frames the page: the panel's
 * document cannot see wheel or key events inside a frame of another origin. Only Ctrl/Cmd + wheel
 * (a trackpad pinch is one) and Ctrl/Cmd + `=`, `-`, `0` are taken; the component keeps every
 * other wheel and key. Does nothing when the page is not in a frame.
 *
 * @example
 * ```ts
 * if (new URLSearchParams(location.search).has('blacklight-preview')) forwardZoomGestures();
 * ```
 */
export function forwardZoomGestures(target: Window = window): void {
  if (target.parent === target) return;
  const post = (message: PreviewZoomMessage) => target.parent.postMessage(message, '*');
  target.addEventListener(
    'wheel',
    (event) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      // Lines and pages are turned into pixels so the panel deals with one unit.
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 400 : 1;
      post({
        type: 'blacklight-preview-zoom',
        deltaY: event.deltaY * unit,
        x: event.clientX,
        y: event.clientY,
      });
    },
    { capture: true, passive: false },
  );
  target.addEventListener(
    'keydown',
    (event) => {
      const key = (event.ctrlKey || event.metaKey) && !event.altKey && ZOOM_KEYS[event.key];
      if (!key) return;
      event.preventDefault();
      event.stopPropagation();
      post({ type: 'blacklight-preview-zoom', key });
    },
    { capture: true },
  );
}

/**
 * Makes the page look like a touch screen to scripts, for the preview's mobile view: 5 touch
 * points in `navigator.maxTouchPoints`, an `ontouchstart` on the window, and `matchMedia` answering
 * a single pointer or hover feature (`(pointer: coarse)`, `(any-hover: none)`…) as a phone does.
 * Call it before the game starts. Stylesheet `@media` rules are not changed, and mouse events stay
 * mouse events.
 *
 * @example
 * ```ts
 * if (new URLSearchParams(location.search).has('blacklight-preview-touch')) emulateTouch();
 * matchMedia('(pointer: coarse)').matches; // true
 * ```
 */
export function emulateTouch(target: Window = window): void {
  Object.defineProperty(target.navigator, 'maxTouchPoints', { configurable: true, get: () => 5 });
  if (!('ontouchstart' in target)) {
    Object.defineProperty(target, 'ontouchstart', {
      configurable: true,
      writable: true,
      value: null,
    });
  }
  const original = target.matchMedia.bind(target);
  target.matchMedia = (query: string): MediaQueryList => {
    const rule = TOUCH_MEDIA.find(([pattern]) => pattern.test(query.trim().toLowerCase()));
    if (!rule) return original(query);
    return {
      matches: rule[1],
      media: query,
      onchange: null,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
      dispatchEvent: () => false,
    } as MediaQueryList;
  };
}
