# VS Code extension

The Blacklight Engine extension adds editors, completion and live debugging to VS Code. It activates in a folder that contains a `game.config.ts` and finds the game from the open file, so a monorepo with several games works too. Everything it edits stays plain TypeScript or JSON: you can edit the same files by hand, review them in a diff and keep them in git.

Install the `.vsix` file attached to each [GitHub release](https://github.com/beedywool/blacklight-engine/releases) (`blacklight-vscode-<version>.vsix`) with `code --install-extension blacklight-vscode-1.2.0.vsix`, or with **Install from VSIX...** in the `...` menu of the Extensions view ([Install the tools](./installation#the-blacklight-engine-extension)). The extension is not on the Marketplace or Open VSX yet. To try a change of this repository, build and install the package yourself:

```sh
pnpm --filter blacklight-vscode build
pnpm --filter blacklight-vscode package   # writes packages/vscode/dist/blacklight.vsix
code --install-extension packages/vscode/dist/blacklight.vsix
```

| Feature                                             | Opens with                                                                                        |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| [New scene, new object](#new-scene-and-new-object)  | **Blacklight: New Scene / New Object**, or right-click `scenes/` or a folder                      |
| [Snippets and completion](#snippets-and-completion) | Typing in `.ts` files                                                                             |
| [Sprite-sheet slicer](#sprite-sheet-slicer)         | Right-click a `.png` > **Slice Sprite Sheet**                                                     |
| [Animation editor](#animation-editor)               | **Open Animation Editor** in the title bar of an `.anim.json`                                     |
| [Scene editor](#scene-editor)                       | Opening a `.layout.json`, or **Open Scene Editor** on a scene                                     |
| [Tile map editor](#tile-map-editor)                 | Opening a `.tilemap.json`, or **New Tile Map** in the command palette                             |
| [UI preview](#ui-component-preview)                 | **Preview UI Component** in the title bar of a `.vue` file                                        |
| [Scene preview](#scene-preview)                     | **Preview Scene** in the title bar of a `.scene.ts` file, a scene folder, or a Live Objects scene |
| [UI timeline editor](#ui-timeline-editor)           | Opening a `.timeline.json`, or **New UI Timeline**                                                |
| [Sequence editor](#sequence-editor)                 | Opening a `.sequence.json`, or **New Sequence**                                                   |
| [Particle editor](#particle-editor)                 | Opening a `.particles.json`, or **New Particle Effect**                                           |
| [Profiler](#profiler)                               | **Open Profiler**                                                                                 |
| [Color-blind preview](#color-blind-preview)         | **Seen with**, in a component or scene preview                                                    |
| [Skeleton preview](#skeleton-preview)               | Opening a `.skeleton.json` or a DragonBones `_ske.json`                                           |
| [Configuration form](#configuration-form)           | **Edit Game Configuration** in the title bar of `game.config.ts`                                  |
| [Asset browser](#asset-browser)                     | **Blacklight: Open Asset Browser**                                                                |
| [Translations](#translations)                       | Typing in `t('…')`; **Open Translation Table** in the title bar of a file of `locales/`           |
| [Debugging](#debugging)                             | **Blacklight: Debug Game in Browser**, the **Live Objects** view in the Blacklight activity bar   |
| [Plugins](#plugins)                                 | The **Plugins** view in the Blacklight activity bar                                               |

The editors use the BlackLight look: black surfaces, grey containers, white focus outlines.

## New scene and new object

**New Scene** asks for a name and writes `scenes/<name>/<name>.scene.ts` (a `Scene` subclass with `create()` and `update()`) and an empty `assets/` folder. **New Object** asks for a name and a kind and writes `objects/<name>/<name>.object.ts`:

| Kind            | Files                                                                                           |
| --------------- | ----------------------------------------------------------------------------------------------- |
| Animated sprite | `<name>.object.ts` (a `Sprite` with `static animations`) and `<name>.anim.json` (`idle`, `run`) |
| Sprite          | `<name>.object.ts`; the sprite shows `<name>.png` from the folder                               |
| Shape           | `<name>.object.ts`: a `Graphics` drawing a 16 px square with a box hitbox                       |

Run from the explorer on a scene folder, New Object writes a scene-local object (`scenes/<scene>/objects/<name>/`). Names are turned into folder names (`Big Enemy` → `big-enemy`, class `BigEnemy`); a name that exists is refused.

## Snippets and completion

| Prefix                                                      | Inserts                                                 |
| ----------------------------------------------------------- | ------------------------------------------------------- |
| `bl-scene`                                                  | A scene class named after the file                      |
| `bl-object`                                                 | An animated sprite object with a behavior               |
| `bl-spawn`                                                  | `this.spawn('Name', { x, y })`                          |
| `bl-pressed`                                                | `if (this.input.pressed('confirm')) { }`                |
| `bl-collide`                                                | An `onCollide(other)` handler                           |
| `bl-after`, `bl-tween`, `bl-goto`, `bl-screen`, `bl-layout` | Timer, tween, scene change, screen, `this.load(layout)` |

Completion fills in names the engine reads as strings, from the project files:

| Where                                              | Suggests                                                                                                                                                            |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `static ` in a scene or object class body          | The static properties the engine reads (`assets`, `layers`, `size` / `animations`, `behaviors`, `hitbox`, `collision`, `tags`, `serialize`, `texture`), as snippets |
| `this.play('…')`                                   | Animation names of the object's `.anim.json` (of every object outside object folders)                                                                               |
| `input.pressed('…')`, `held`, `released`, `rebind` | Input actions: `.blacklight/types.d.ts` when the CLI wrote it, else the defaults and `input.actions` of `game.config.ts`                                            |
| `static assets = ['…']`                            | Asset paths as the runtime resolves them: `./…` in the file's folder, `@assets/…`, `@objects/…`, `/…`                                                               |
| `audio.play('…')`, `audio.music('…')`              | Sound keys (file names without extension)                                                                                                                           |
| `goto('…')`, `overlay`, `hostScene`, `preload`     | Scene names                                                                                                                                                         |
| `spawn('…')`, `find`, `findAll`, `is`              | Object names                                                                                                                                                        |
| `ui.push('…')`, `open`, `modal`, `replace`         | Screen names (`.vue` files of `ui/` and `scenes/*/ui/`)                                                                                                             |

TypeScript keeps checking the same names through the generated `Register` types; completion only saves typing.

## JSON Schemas

`.anim.json`, `.layout.json`, `.tilemap.json`, `.timeline.json` and `.sequence.json` files are validated against the engine's schemas (`@blacklight/core/schema/*.schema.json`), so VS Code underlines a negative `fps`, a misspelled key or a missing `type`, and completes keys with their documentation. Files that set `$schema` use that path instead.

## Sprite-sheet slicer

Opens a PNG with a frame grid over it. Set the frame width, height and spacing (margin and gap between frames); the grid is guessed from the name (`hero@32x32.png`) or from the image shape (a horizontal strip of square frames). Frames are numbered in the order the runtime reads them: left to right, top to bottom.

Add animations by name, click frames to add them to the selected animation (Shift-click adds a range) and watch the preview at the chosen FPS. **Save**:

- renames the image after its grid (`slime.png` → `slime@16x16.png`; `+2` is added for spacing), which is how the runtime knows the frame size;
- writes `<folder>.anim.json` with `source`, `fps`, `default` (the first animation) and one entry per animation; consecutive frames are written as a range (`{ "from": 0, "to": 3 }`). An existing file is replaced after a confirmation.

## Animation editor

A form next to a live preview of an `.anim.json`: the file's `source`, default FPS and default animation; each animation's name, frames (`0-3`, `0, 2, 4`, or an Aseprite tag), FPS, loop, ping-pong, reverse, the animation that follows, and frame events (`1:step, 3:step|dust`). The preview plays the selected animation with the same frame resolution as the runtime (grid names, Aseprite frame durations and tags, ranges, ping-pong), shows events as they fire and lists the frames; click a frame to stop on it.

Each change rewrites the JSON (formatted, short values on one line) as one undo step. Edits made in the text editor update the preview as you type. **Show JSON** opens the text beside it.

## Scene editor

Places objects in a scene visually. The placement is saved in `scenes/<name>/<name>.layout.json`:

```json
{
  "$schema": "../../node_modules/@blacklight/core/schema/layout.schema.json",
  "objects": [
    { "type": "Hero", "x": 60, "y": 100 },
    { "type": "Coin", "x": 140, "y": 100, "tags": ["first"] },
    {
      "type": "Door",
      "x": 300,
      "y": 80,
      "layer": "back",
      "angle": 90,
      "scale": 2,
      "props": { "locked": true }
    }
  ]
}
```

| Field    | Required | Effect                                                         |
| -------- | -------- | -------------------------------------------------------------- |
| `type`   | yes      | Object name (the PascalCase folder name).                      |
| `x`, `y` | yes      | Position in virtual pixels.                                    |
| `layer`  | no       | Scene layer; the default layer when omitted.                   |
| `angle`  | no       | Rotation in degrees.                                           |
| `scale`  | no       | Uniform scale or `{ "x", "y" }`.                               |
| `tags`   | no       | Tags added to the object; `this.find('first')` finds it.       |
| `props`  | no       | Other public fields, set before `create()` like `spawn` props. |

The scene spawns them in order with `scene.load(layout)`:

```ts
import { Scene } from '@blacklight/core';
import layout from './level.layout.json';

export default class Level extends Scene {
  override create() {
    this.load(layout);
    this.player = this.find('Player')!;
  }
}
```

**Open Scene Editor** on a scene without a layout creates the file and adds the import and the `this.load(layout)` line to its `create()`.

The editor opens on the scene of the active file (its `.scene.ts`, its layout or one of its objects) without asking. On the left, the **Objects** palette (the scene's own objects and the global ones) and the **Hierarchy**: the placed objects by layer, front layer first, each layer with buttons to hide it or lock it (hidden and locked objects cannot be selected). In the middle, the world (`static size`, else the design resolution; the design area is dashed). On the right, the inspector.

With the dev server running (`blacklight dev`, or **Start dev server** in the toolbar), the editor runs the scene paused in a small frame (the **Game** view in the corner) and draws what the game draws: the world as the scene's code paints it (floors and objects spawned in `create()`), and each placed object as the game renders it, `Graphics` and text included. Every edit reaches the running games at once (the editor's frame and any open game tab on that scene), before you save. Without a dev server, objects are drawn from their sprite or first animation frame, and code-drawn ones as labelled boxes.

| Action                          | How                                                                                           |
| ------------------------------- | --------------------------------------------------------------------------------------------- |
| Place                           | Pick an object in the palette, click the scene (Shift keeps placing, Escape stops)            |
| Select                          | Click; Shift or Ctrl+click adds; drag on empty space selects an area; Ctrl+A selects all      |
| Move                            | Drag (snapped to the grid, Alt for no snap); arrows move by the snap step (×10 with Shift)    |
| Scale                           | Drag a corner handle (keeps proportions) or an edge handle (one axis); Shift: steps of 0.25   |
| Rotate                          | Drag the round handle above the box; Shift: steps of 15°                                      |
| Duplicate, copy, paste, delete  | Ctrl+D, Ctrl+C, Ctrl+V, Delete                                                                |
| Zoom, pan                       | Wheel or pinch zooms around the pointer; Space+drag or middle drag pans; Shift+wheel scrolls  |
| Fit, frame the selection, 100 % | 0, F, 1 (or the toolbar)                                                                      |
| Undo, redo                      | Ctrl+Z, Ctrl+Shift+Z or the toolbar: each gesture (a drag of several objects too) is one step |
| Open an object's code           | Double-click it, or **Open code** in the inspector                                            |

The inspector edits the type, position, scale per axis, angle, layer (from `static layers`), tags and props. Props keep their type: `5` and `true` stay a number and a boolean, a field that held text stays text; new props are read as JSON (`"text"`, `[1, 2]`), else as text. **Back** and **Forward** change the list order, which is the spawn and draw order within a layer. A layout file with a JSON error shows the error and **Open as JSON** instead of an empty canvas.

## Tile map editor

`.tilemap.json` files open in an editor that paints layers of tiles, fits the borders of a terrain, sets what each tile does and places objects with typed properties. The running game follows each edit. [Tile map editor](./tilemap-editor) describes it.

## UI component preview

Shows one `.vue` file in the running game (`?blacklight-preview=<path>`), with the engine, the theme, i18n and focus working as in the game. A scene's screen (`scenes/<scene>/ui/`) is shown in its scene: the preview starts that scene, which draws its world and opens the screen with its own props, so the screen looks as it does in the game; if the scene does not open it within 8 s, the preview opens it over the scene. **Show: Alone** shows it by itself instead (`blacklight-preview-mode=alone`). Any other component is shown alone, on a checkerboard, without a scene. The frame renders at a screen size and is scaled to the panel: the game's design resolution, HD, Full HD, QHD, a handheld (1280 × 800), a tablet or a phone, in landscape or portrait, fitted or at 25, 50 or 100 %. The toolbar switches between the UI themes the game registers (the engine's `blacklight` and `persona` are not offered; the picker shows when the game has two themes or more) and opens the page in the browser.

A preview never leaves its scene: in the frame, `goto()` does nothing and resolves at once, whether the component, its scene, a pause menu's **Quit** or the debug channel asks for it, and the browser console says which scene was asked for. A component shown alone never starts a scene. Overlays still open. Open the game in the browser to follow scene changes. When the dev server stops, the panel says so; when it runs again (restarted from a terminal, a task or the panel's button), the panel loads the frame again by itself.

When the preview opens the component (alone, or over a scene that did not open it), props come from the component's `.preview.ts` file: each export is a set of props (a variant) picked in the toolbar, and its `$slots` key gives the component's slots (`{ $slots: { default: 'Play' } }`, a text or a render function). When a component with required props has no `.preview.ts` file, the preview shows it with placeholder values and asks what to do: **Create Preview File** writes the file next to the component with sample data and opens it, and the frame reloads with it; **Continue Anyway** keeps the placeholders (the side card still has **Create preview file**); **Don't Show Again** sets `blacklight.preview.missingFile` to `continue`. Set that setting to `create` to write the file without asking, or back to `ask`. **Create Preview File with Sample Data** (right-click a `.vue` file in the explorer) does the same without a running game. The values come from the TypeScript type of `defineProps<…>()`, including interfaces and type aliases of the component and of the files it imports by relative path, and are chosen by prop name and type: a `title` gets `'Title'`, a `playerName` a first name, a `score` `1250`, a `progress` `0.6`, a `color` a hex colour, an image prop the first image of the game, a union of literals its first member, a `Date` a fixed date, and a list three entries that differ from each other (`[{ name: 'Alex', points: 1250 }, { name: 'Sam', points: 980 }, …]`). Required props are set, optional ones and props with a default are written commented out. A runtime declaration (`defineProps({ count: Number })`) gets a value of its runtime type.

A required prop the variant does not give gets a placeholder (its name for a string, `1`, `false`, `[]`, `{}`), listed in the side card, so the component still shows; **Add missing props** writes sample values for those props into the variant, before its closing brace. A component that still fails to render shows its error in place, with the file to create.

The toolbar's **Background** picker (a component shown alone) puts a checkerboard, white or black behind it, without reloading. The **mobile view** button (the phone icon) reloads the frame as a touch screen and takes the phone size: `navigator.maxTouchPoints`, `ontouchstart` and `matchMedia('(pointer: coarse)')` (and `any-pointer`, `hover`) answer as on a phone, so components shown only on touch screens appear. Stylesheet `@media` rules and mouse events are unchanged.

```ts
// ui/components/FramePlayer.preview.ts
import loader from '@ui/images/loader.png';
import loader2 from '@ui/images/loader-2.png';

export default { frames: [loader, loader2], fps: 12 };
export const slow = { frames: [loader, loader2], fps: 2 };
```

The side card lists the focusable elements of the top screen. Click one to move the focus there, or **Cycle states** to focus each in turn every 1.2 s, to check every focused style, glyph and tooltip. Saving the component's files (its `.vue`, and its `.html` and `.css` when it is split) or its `.preview.ts` updates the frame through hot reload, keeping the variant and theme. A component that closes itself (a menu on Back or Start) is replaced by a note with **Show it again**.

Without a dev server the panel says so and offers **Start the dev server** (it runs `blacklight dev` in a terminal); a server started any other way is picked up too. A game that fails to start shows its error in the panel.

### Color-blind preview

The **Seen with** picker, in the toolbar of the component and scene previews, shows the frame as a color-blind player sees it: green-weak (the most common, about 1 man in 20), no green, red-weak, no red, no blue, or no color. The colors are changed between the frame and the screen, so the game is neither reloaded nor changed, and its own [color filter](./ui-accessibility) stacks under it: turn both on to check that the filter helps.

The simulation is that of Machado, Oliveira and Fernandes (2009). It shows which colors become alike; what a person sees differs from one to the next.

## Plugins

The **Plugins** view lists the game's [modules](./modules), each with its icon and its status as a badge and a colour on its name: a green `✓` once the running game set it up, a red `!` when it failed or is not installed, a yellow `!` when it needs attention (an engine range, not enabled), a grey `–` when it is unavailable on the platform, a grey name when it is not enabled. The icon is an image: the one the module's `package.json` names in `blacklight.icon` (a `.svg`, `.png`, `.jpg` or `.webp` inside the package), else an `icon.svg` or `icon.png` in its folder (a game's own `modules/<name>/` too), else the official module's image bundled with the extension, else a grey puzzle piece. `blacklight create-module` writes a placeholder `icon.svg` to replace. **Add Module…** shows the official modules' images too. The view lists the ones under `modules` in `game.config.ts`, the module packages installed but not enabled, and the game's own `modules/<name>/<name>.module.ts`. Each shows its version and where it comes from (official, registry, local folder, git, tarball, workspace or game module); expand it for its package, source, supported engine versions (checked against the installed `@blacklight/core`), platforms, permissions, its config from `game.config.ts` and, while the game runs, its status (set up in how many ms, unavailable on this platform, or failed with the error) and the API it adds to `game.modules`. A game that did not start shows why at the top.

| Action          | How                                                                                                                                                                         |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Add Module…     | `+` in the view title: an official module, a folder, a `.tgz`, or any source `blacklight add` takes (`github:me/repo`, a package name); runs `blacklight add` in a terminal |
| Open its config | The gear on the module, or click its **Config** line: opens `game.config.ts` at its entry                                                                                   |
| Enable          | On an installed module that is not listed: adds `'<name>': {}` to `modules`                                                                                                 |
| Open README     | The book on the module: its README, else its `package.json` or `.module.ts`                                                                                                 |
| Reveal Folder   | Context menu: the package folder (in the file manager for `node_modules`, which the explorer hides)                                                                         |
| Remove Module   | Context menu: removes its `game.config.ts` entry and uninstalls the package (`blacklight remove` when the CLI has it)                                                       |

## UI timeline editor

Edits timelines saved as data, `*.timeline.json`, with the semantics of [`useTimeline()`](./ui-style):

```json
{
  "$schema": "../node_modules/@blacklight/core/schema/timeline.schema.json",
  "steps": [
    { "to": ".title", "keyframes": { "x": ["-120%", "0%"] }, "duration": 0.35, "ease": "backOut" },
    { "sound": "ui-slash", "at": "<" },
    { "label": "items" },
    {
      "to": ".menu-item",
      "keyframes": { "opacity": [0, 1], "x": [40, 0] },
      "at": "items",
      "duration": 0.2
    }
  ]
}
```

| Step             | Fields                                                                              |
| ---------------- | ----------------------------------------------------------------------------------- |
| Animation (`to`) | `to` (CSS selector), `keyframes` (Motion keyframes), `at`, `duration` (0.3), `ease` |
| Label            | `label`, `at`                                                                       |
| Sound            | `sound` (asset key, played on the `ui` bus), `at`                                   |

`at` is a time in seconds, `"+0.1"` / `"-0.1"` after or before the end of the previous step, `"<"` with the previous step, a label, or `"label+0.2"`; without it a step starts when the previous one ends. Play a file in a screen with `applyTimeline`:

```ts
import { applyTimeline, useTimeline } from '@blacklight/ui';
import intro from '@ui/pause-intro.timeline.json';

const root = ref<HTMLElement>();
const timeline = useTimeline();
onMounted(() => applyTimeline(timeline, intro, { root: root.value }).play());
```

With `root`, selectors match inside the screen's element; without it, in the whole page when the timeline plays.

The editor draws each step as a bar on a time ruler. Drag a bar to move it (this writes a number in `at`), drag its right edge to change the duration, and edit the fields below. **Play in game** plays the timeline over the screens open in the running game: open the screen first (in the game or in the UI preview).

## Sequence editor

Edits cutscenes, `*.sequence.json`, played by `@blacklight/sequencer`: tracks for the camera, objects, animations, dialogue, sounds, fades, lights and markers on one timeline, over a live preview of their scene. [Sequences and cutscenes](./sequences#the-editor) describes the format, the mouse and the keys. The timeline works without the dev server; the preview needs it, and a game that depends on `@blacklight/sequencer`.

## Generated levels

Opens a recipe of [`@blacklight/procgen`](./procedural-levels), `*.procgen.json`, on the level it makes: a seed to type, the next and previous ones, the ways between rooms, the locks, the keys and the objects. Its fields change the recipe. It needs neither the dev server nor the module installed.

## Particle editor

Opens `*.particles.json` files, the effects that [`Particles`](./objects#particles) plays by name. **New Particle Effect**, in the command palette and the menu of a folder in `assets/`, `objects/` or `scenes/`, asks what to start from (fire, smoke, rain, sparks, magic) and a name.

- The preview plays the effect with the code of the engine. Drag to move the emitter; an effect that only bursts plays again when its last particle is gone.
- Every setting is a slider; a range has two handles. Size and opacity over the life of a particle are curves: click to add a point, drag it or move it with the arrow keys, press Delete to remove it. Colors work the same way on a strip, with a field for the code of the color.
- While a slider moves, the running game shows the effect in every emitter that plays the file, and the line under the preview counts them. The file is written when the slider is let go, as one undo step. **Start from** replaces the whole effect, also as one step.
- The same line estimates the cost: particles alive at once, and how many times the effect covers a 1280 × 720 screen. It says `medium` above 300 particles or one screen and `heavy` above 1000 or four. The estimate assumes the 16 × 16 px built-in images, so a larger `texture` costs more than it says; the [profiler](./performance) measures the real cost.

## Skeleton preview

Opens a character of [`@blacklight/skeletal`](./skeletal), `*.skeleton.json` or a DragonBones `*_ske.json` with its `_tex.json` file: its animations with their blend, a second one over them, skins, bones, hit boxes, and a bone that aims where you drag. It changes nothing in the file, and needs neither the dev server nor the module installed.

## Configuration form

A form over `game.config.ts`: name, identifier, version, first scene (a list of the scenes), resolution, fit mode, pixel art, steps per second, pause when hidden, random seed, UI theme and scale, and the input actions with their bindings. Each change edits only that value in the TypeScript source, found through its syntax tree: comments, order and the rest of the file stay as written, and new fields are added at the end of their object. The file is saved at once, so the dev server restarts the game with it. A value written as code (`seed: Date.now()`) is shown as computed and is edited in the file.

## Asset browser

Lists every asset of the game (the same files the runtime manifest holds) with a thumbnail for images and its size.

- **Unused** marks a file that no code or data file of the game references by its path, its file name or its key (`'coin'`). Object sheets named after their folder (`hero.png`, `hero@16x16.png`) and fonts in `assets/` count as used, because the engine loads them by convention. Filter with **Unused only** to find files to delete.
- **Weight per scene** sums what each scene downloads before it starts, the same set the runtime preloads: its `assets/` folder, its `static assets`, and the files of every object it can spawn (global objects and its own). Each file is listed with the reason it is loaded.

Click a file to open it. The list follows file changes.

## Translations

In a game with a `locales/` folder, the extension runs the checks of [`blacklight i18n check`](./tooling#i18n-check) 400 ms after an edit, unsaved files included, and lists what they find in the Problems view with the same rule names. Keys that no code asks for are greyed out instead of listed. `possibly-unused-key` is left out, because it is a guess.

- **Completion** offers the keys with their text in the fallback language in `t('…')`, `$t('…')`, `i18n.t('…')`, `i18n.has('…')` and the `key` of a `LocalizedText`, in `.ts`, `.js` and `.vue` files.
- **Hover** a key to read it in every language, with the missing ones marked. The link opens the table on that key.
- **Open Translation Table** shows each key next to its text in every language. A missing text is outlined, with the fallback language's text as a hint; a plural message has one field per form the language uses. Leaving a field or pressing Enter writes that one message in its JSON file and saves it (Shift+Enter adds a line). Emptying a field removes the translation, so the fallback language shows. **New key** adds an empty message to the fallback language. Search looks in keys and texts, **Problems only** keeps the rows with something to fix, and the language list narrows the table to one language next to the fallback.

`.vue` files need an extension that gives them the Vue language, such as Vue - Official, for completion and hovers.

## Debugging

### Breakpoints

**Debug Game in Browser** (or a `launch.json` configuration of type `blacklight`) opens the game of the running dev server in Chrome (or Edge) under VS Code's JavaScript debugger. Breakpoints set in `.ts` and `.vue` files of the game stop there, with the source maps Vite serves.

```json
{
  "type": "blacklight",
  "request": "launch",
  "name": "Debug game",
  "root": "${workspaceFolder}",
  "browser": "chrome"
}
```

| Field     | Default                           | Effect                |
| --------- | --------------------------------- | --------------------- |
| `root`    | the workspace folder              | Game folder.          |
| `url`     | the URL of the running dev server | Page to open.         |
| `browser` | `chrome`                          | `chrome` or `msedge`. |

Start `blacklight dev` first: the configuration reads its URL from `.blacklight/dev-server.json`.

## Scene preview

**Preview Scene** shows one scene in the running game (`?blacklight-preview-scene=<scene>`), in the same panel as the component preview: the scene starts as the game starts it, with its world, its screens and focus, and stays there, because `goto()` does nothing in a preview (see above). Run it from the title bar of a `.scene.ts` file, from the explorer (right-click a `.scene.ts` file or a folder of `scenes/`), from a scene row of the **Live Objects** view, or from the command palette (the scene of the active file, else a list). The toolbar has the screen sizes, zoom, mobile view and **Open in the browser**; the side card lists the focusable elements of the top screen. Props, variants, themes and backgrounds belong to the component preview and are not shown. Saving the scene's files updates the frame through hot reload.

### Live objects and variables

The **Live Objects** view (Blacklight activity bar) is laid out like the debugger of a game editor. Its first row says whether the game is **Running** or **Paused**, with the fixed step, the game time, the frame rate and the number of objects. Under it, each scene lists its object types with the number of instances (`Coin ×5`), each type its instances (`Coin #12` with position and tags), and each instance its properties in groups:

| Group       | What it holds                                                                                  |
| ----------- | ---------------------------------------------------------------------------------------------- |
| Position    | `x`, `y`, `zIndex`, and the layer (read only)                                                  |
| Movement    | velocity `vx`, `vy`                                                                            |
| Display     | `visible`, `alpha`, `rotation`, `scaleX`, `scaleY`, `player`                                   |
| Values      | the object's own fields that are not true/false                                                |
| Flags       | the object's own true/false fields, as check boxes                                             |
| _behavior_  | one group per behavior, named after it, with a check box that runs or stops it, and its fields |
| Animation   | the animation state (read only: play animations from code)                                     |
| State, Tags | engine state of the class (text, flips) and the tags, read only                                |

Variables keep the names they have in code: the view does not number values or directions. Click a value (or its pencil) to change it (type a JSON value: `12`, `true`, `"text"`); tick or untick a flag or a behavior. The game applies the change at once. The list refreshes every second while the view is visible.

The title bar holds the controls that apply now: **Pause** while the game runs; **Resume** and **Step One Frame** while it is paused; **Restart Scene** (the scene starts again with the parameters it was given); **Go to Scene…** (a list of the game's scenes: the running game goes to the one you pick); **Filter Objects…** (words matched against type, tags, layer and `#id`; the filter shows next to the view's name and the clear button removes it); **Refresh**; and, in its `…` menu, **Debug Game in Browser**. The same Pause, Resume, Step and Restart buttons sit on the Running/Paused row. A type or an instance has a button that opens its source file; a scene has a button that opens its [scene preview](#scene-preview). The view asks the game itself: preview frames and the scene editor answer only their own panel (`targetedOnly` of `installDebugChannel`).

### Profiler

**Open Profiler**, in the command palette and above Live Objects, measures the running game: what each frame does on the main thread, and what takes the most time.

- The graph has one bar for each frame, over ten seconds, and a line for the budget: what one step may last (16.7 ms at 60 steps a second). Bars over it are red. Click a bar, or choose one with the arrow keys, to see that frame alone; Escape goes back to the average.
- The list is sorted, slowest first: object classes, behaviors, effects, scenes, drawing, and the engine's own parts. Times are own times, so a behavior is not counted again in its object. Click a line to open its source.
- Mistakes that the profiler recognizes (too many lights, a map redrawn every frame, objects never destroyed) show above the graph with what to do about them. [Performance](./performance) explains each.
- **Stop** ends the measure and keeps the frames, up to five minutes. **Save** writes them to a `.profile.json` file. **Compare with…** reads such a file and shows what each line took before, the largest change first: save a recording, change the code, compare. A recording can be opened without a running game.

The game runs a little slower while it is measured. Closing the panel or pressing **Stop** ends that.

### Debug channel

The live features talk to the game over the dev server's own WebSocket. In dev, the generated entry calls `installDebugChannel(game, import.meta.hot)` from `@blacklight/core/debug`; the CLI relays the custom `blacklight:debug` event between every connected client and writes `.blacklight/dev-server.json` (`url`, `port`, `token`, `pid`) so tools can find it. A tool connects like a browser tab (`ws://localhost:<port>/?token=<token>`, protocol `vite-hmr`) and sends requests:

```json
{
  "type": "custom",
  "event": "blacklight:debug",
  "data": { "kind": "request", "id": "1", "method": "objects" }
}
```

| Method                    | Params                         | Result                                                                         |
| ------------------------- | ------------------------------ | ------------------------------------------------------------------------------ |
| `hello`                   | —                              | Client id, URL, game name, scene                                               |
| `objects`                 | —                              | Scene, pause state, step, and every live object                                |
| `inspect`                 | `id`, `scene`                  | The object's snapshot (fields, behaviors, animation)                           |
| `set`                     | `id`, `scene`, `path`, `value` | Sets `hp`, `core.x`, `behaviors.0.speed`…; new snapshot                        |
| `pause`, `resume`, `step` | `count` for `step`             | New state                                                                      |
| `goto`                    | `scene`                        | Starts a scene                                                                 |
| `ui.open`                 | `screen`, `props`              | Pushes a named screen                                                          |
| `ui.focusables`           | —                              | Focusable elements of the top screen and which is focused                      |
| `ui.focus`                | `index`                        | Focuses one                                                                    |
| `ui.timeline`             | `timeline`                     | Plays a timeline file's content                                                |
| `sequence.open`           | `scene`, `file`, `path`        | Holds the game in its scene and opens a sequence in it                         |
| `sequence.update`         | `file`, `time`                 | Shows a changed sequence                                                       |
| `sequence.seek`           | `time`                         | Moves the playhead: the scene as it is at that time                            |
| `sequence.play`           | `from`                         | Plays; `sequence.stop` and `sequence.state` follow                             |
| `sequence.close`          |                                | Puts the scene back and lets the game go                                       |
| `modules`                 | —                              | Each module's state (`ready`, `unavailable`, `failed`), reason, config and API |
| `preview.show`            | `variant`, `theme`             | Shows a variant of the previewed component                                     |
| `editor.open`             | `scene`                        | Shows a scene paused and silent (the scene editor's frame)                     |
| `editor.snapshot`         | `scene`, `world`, `maxSize`    | Pictures of the world without the layout's objects and of each layout object   |
| `editor.layout`           | `scene`, `layout`              | Replaces the layout's objects in every running copy of the scene               |

Games answer with `{ "kind": "response", "id", "client", "result" | "error" }` and announce themselves with `{ "kind": "event", "type": "hello" }` when they start; a game that fails to start sends `{ "kind": "event", "type": "error", "data": { "message" } }`. A request with `target` is answered only by the game whose client id matches (the page's `?blacklight-client=` parameter). `installDebugChannel` returns its method table, so engine packages can add methods (`channel.methods.name = (params) => result`); the generated entry adds `ui.timeline` this way.

## Limits

- The live features (UI preview, Live Objects, Play in game, Debug Game) need `blacklight dev`; they do not attach to release builds, desktop or mobile builds.
- Breakpoints need Chrome or Edge installed; Firefox is not supported by VS Code's JavaScript debugger.
- Without a dev server, the scene editor draws objects from their sprite image or first animation frame; shapes drawn in code (`Graphics`) and text show as labelled boxes, and the world drawn by the scene's code is not shown.
- The scene editor's game pictures are taken with the scene paused after `create()`: animations show their first frame, and objects that move in `update()` show where they start.
- The animation preview reads PNG sizes from the file header; JPEG and WebP sheets are listed but not previewed.
- The translation table edits JSON files, not Ink stories, and it has no undo of its own: use undo in the JSON file.
- Completion, the translation checks and the asset browser read files with patterns, not a type checker: names built at runtime are not resolved, and a string that only looks like an asset key counts as a use.
- The configuration form edits literal values only; fields computed in code stay read-only in the form. Fields other areas add to `GameConfig` appear in the form once listed in `CONFIG_FIELDS`.
- Sample preview data is built from the syntax of the prop types, not a type checker: types from packages, classes (a scene, a game object) and computed types (`typeof x`, `T['key']`) get `{}` or `undefined` with a comment saying to fill them in, and conditional or mapped types other than `Partial`, `Required`, `Readonly`, `Pick`, `Omit` and `Record` fall back to the runtime type's value.
- Variables are edited as JSON values; references to other objects and class instances are shown but cannot be set from the view.
