# Accessibility

The player's accessibility options live in one reactive object, `accessibility`, saved in settings (`a11y.*`) and applied by the UI layer at once: text size, contrast, color-blind filters, reduced motion, subtitles and text speed. The ready-made [settings screen](./ui-screens#settings) has a tab for all of them; games can also set them from code.

```ts
import { accessibility } from '@blacklight/ui';

accessibility.textScale = 1.25;
accessibility.colorFilter = 'deuteranopia';
accessibility.reducedMotion = 'on';
```

| Option                | Default    | Effect                                                                                                                                       |
| --------------------- | ---------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `textScale`           | `1`        | 0.8–2. Multiplies `--bl-text-scale`, used by rich text, dialogue, the backlog, subtitles and floating texts.                                 |
| `contrast`            | `'normal'` | `'high'`: darker modal backdrop, muted text at full color, a dark outline around text, solid dialogue and subtitle boxes, a 4 px focus ring. |
| `colorFilter`         | `'none'`   | `'protanopia'`, `'deuteranopia'`, `'tritanopia'` (daltonization) or `'grayscale'`, applied to the whole game: canvas and UI.                 |
| `colorFilterStrength` | `1`        | 0 to 1: how far the filter shifts colors.                                                                                                    |
| `reducedMotion`       | `'system'` | `'system'` follows `prefers-reduced-motion`; `'on'` / `'off'` override it.                                                                   |
| `subtitles`           | `true`     | Show subtitles of videos and of `subtitle()`.                                                                                                |
| `subtitleSize`        | `1`        | 0.75–2, multiplies the subtitle font size.                                                                                                   |
| `subtitleBackground`  | `0.6`      | Opacity of the box behind subtitles, 0–1.                                                                                                    |
| `textSpeed`           | `45`       | Typewriter characters per second; `0` shows text at once.                                                                                    |
| `screenShake`         | `1`        | 0 to 1: shake of the camera on impacts, read by [`@blacklight/action`](./action).                                                            |
| `hitStop`             | `1`        | 0 to 1: freeze of fighters on impacts, read by the same package.                                                                             |

The object is the same as `uiOf(game).accessibility`. Values are read from settings when the UI layer starts; a saved value of the wrong type is replaced by the default.

<LiveExample src="concepts/accessibility" hint="Accessibility options apply at once to the canvas and the UI. Enter: color filter, Space: contrast, up and down: text size. A subtitle shows every few seconds." />

## In your screens

- **Text size.** Write font sizes of long text as `calc(32px * var(--bl-text-scale))`. Menus with fixed layouts can keep fixed sizes.
- **Contrast.** The root has `data-contrast="high"`; add rules under `.bl-ui[data-contrast='high']` for your own panels.
- **Reduced motion.** The root has `data-reduced-motion`, which turns off CSS transitions and animations inside the UI. Screen transitions, timelines, the typewriter, rich-text effects, FX fades and floating texts check `prefersReducedMotion()`, exported for your code.

## Color filters

About one man in twelve confuses some colors. The filter moves the difference they lose into colors they see. `game.colorFilter` does it without the UI layer, and the settings screen has it with its strength.

```ts
this.game.colorFilter.set('deuteranopia', 0.8);
this.game.colorFilter.set('none');
```

It covers the canvas and the screens, is saved, and applies at the next start. Grays stay gray. It is a daltonization (Fidaner, Lin and Ozguven) folded into one 3×3 matrix, an SVG `feColorMatrix` on the game's element; `colorFilterMatrix(filter, strength)` gives the matrix for a shader. Tritanopia uses another simulation (Machado, Oliveira and Fernandes), because the first one turns reds into blues.

To see your game the way these players do, use the [preview of the VS Code extension](./vscode#color-blind-preview), or `applyColorMatrix(document.documentElement, colorSimulationMatrix('deuteranopia'), { linear: true })`. The player's filter stacks under it, so you can check that it helps.

## Not only color

A filter helps; a game that does not need it helps everyone, also in the sun or on a bad screen. Say each thing twice:

| With color alone            | With a second sign                                     |
| --------------------------- | ------------------------------------------------------ |
| Red and green teams         | A shape or an emblem for each team, an outline, a name |
| A red door needs a red key  | The same symbol on the door and on the key             |
| Health turns red            | The bar gets shorter, blinks, and shows a number       |
| Green is correct, red wrong | A check mark and a cross, two different sounds         |
| Enemies in another tint     | Another silhouette, or an icon above them              |

```ts
const SIGNS = { red: '▲', green: '●', blue: '■' } as const;

this.spawn(Text, { parent: key, y: -24, text: SIGNS[key.color] });
```

Where two colors must stand side by side, choose blue and orange rather than red and green, and make one clearly lighter than the other: a difference of brightness is seen by everyone. The quickest test is the `'grayscale'` filter: what you can no longer tell apart depends on color alone.

## Subtitles

Videos show their subtitle file ([video](./ui-video)); voice barks and radio lines use `subtitle(text, options)`, drawn at the bottom of the screen above every screen. Both follow `subtitles`, `subtitleSize` and `subtitleBackground`.

```ts
const radio = this.audio.play('radio_01', { bus: 'voice' });
subtitle('Bravo team, move in.', { speaker: 'Radio', until: radio.ended });
```

| Option     | Default | Meaning                                             |
| ---------- | ------- | --------------------------------------------------- |
| `speaker`  | none    | Bold name before the text.                          |
| `duration` | `3000`  | Lifetime in ms.                                     |
| `until`    | none    | A promise that ends the line instead of `duration`. |

`subtitle()` returns a function that removes the line early.

## Limits

- The color filter is a CSS filter over the whole page area of the game: it costs GPU time on low-end phones, and screenshots taken through `renderer.extract` do not include it.
- Daltonization improves contrast between confusable colors; it does not restore them. Design with shapes and labels too.
- `textScale` does not scale menus with fixed layouts; use the [UI scale](./ui-style#ui-scale) for that.
- Screen readers: screens are plain HTML with roles on widgets, but there is no dedicated screen-reader mode.
