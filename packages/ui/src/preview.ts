// Component preview (dev only): one .vue file of the game shown alone, without a scene, for the
// VS Code extension's preview panel. The engine and the UI layer still run, so components that
// use the game, the theme, i18n or focus work as in the game.
import type { Game } from '@blacklight/core';
import { defineComponent, h, markRaw, onErrorCaptured, ref, type Component } from 'vue';
import { UiRuntime, type ScreenHandle } from './runtime';

/** Props of one preview variant, by prop name. */
export type PreviewProps = Record<string, unknown>;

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
}

/** The component on screen; {@link installPreview} returns it. */
export interface ComponentPreview {
  /** Shows a variant (the current one when omitted) and reports the state. */
  show(variant?: string): Promise<PreviewState>;
}

const NO_FILE = 'default';

/**
 * Shows one component of the game alone, centered on a neutral background, with props from the
 * file next to it named `<Component>.preview.ts`. Each export of that file is a variant: an object
 * of props.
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

  // The world stays empty without a scene: hide it and show the component on a checkerboard,
  // so transparent parts of the component are visible as such.
  game.app.canvas.style.visibility = 'hidden';
  Object.assign(game.mount.style, {
    background: 'repeating-conic-gradient(#161616 0 25%, #101010 0 50%) 0 0 / 24px 24px',
  });

  let handle: ScreenHandle | undefined;
  let current = NO_FILE;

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

  return {
    async show(variant) {
      const variants = await variantsOf();
      const names = Object.keys(variants).sort((a, b) =>
        a === 'default' ? -1 : b === 'default' ? 1 : 0,
      );
      const name = variant ?? current;
      current = variants[name] ? name : names[0]!;
      const component = ((await loader()) as { default: Component }).default;
      handle?.close();
      handle = runtime.global.open(
        frame(component, variants[current]!, previewLoader ? undefined : previewFile),
        {},
        { enter: 'none', leave: 'none', blockInput: false, closeOnBack: false },
      );
      return {
        path,
        previewFile,
        hasPreviewFile: !!previewLoader,
        variant: current,
        variants: names,
      };
    },
  };
}

/** Loader whose glob key ends with the project path (keys are relative to the entry: `../ui/…`). */
function find<T>(loaders: Record<string, T>, path: string): T | undefined {
  for (const [key, value] of Object.entries(loaders)) {
    const normalized = key.replace(/\.(ts|js)$/, '');
    if (normalized === path || normalized.endsWith(`/${path}`)) return value;
  }
  return undefined;
}

/** The component centered, its render errors shown in place instead of a blank page. */
function frame(component: Component, props: PreviewProps, missingFile?: string): Component {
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
                      ? `\n\nThe component may need props: give them in ${missingFile}, e.g.\nexport default { title: 'Hello' };`
                      : ''
                  }`,
                )
              : h(component, props),
          );
      },
    }),
  );
}
