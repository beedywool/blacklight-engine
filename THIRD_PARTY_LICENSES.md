# Third-party licenses

Every dependency that ships inside a game or a published package, and every asset pack. Development-only tools (TypeScript, ESLint, Vitest, Playwright, tsup) are not listed.

## Runtime (inside games)

| Package                 | Version | License      | Used by                                                                                |
| ----------------------- | ------- | ------------ | -------------------------------------------------------------------------------------- |
| pixi.js                 | 8.22.0  | MIT          | @blacklight/core                                                                       |
| libktx (in pixi.js)     | 8.22.0  | Apache-2.0   | games built with `compressImages`; the copy is changed (no `new Function`) and says so |
| @pixi/colord            | 2.9.6   | MIT          | pixi.js                                                                                |
| @xmldom/xmldom          | 0.8.15  | MIT          | pixi.js                                                                                |
| earcut                  | 3.2.4   | ISC          | pixi.js                                                                                |
| eventemitter3           | 5.0.4   | MIT          | pixi.js                                                                                |
| gifuct-js               | 2.1.2   | MIT          | pixi.js                                                                                |
| js-binary-schema-parser | 2.0.3   | MIT          | gifuct-js                                                                              |
| ismobilejs              | 1.1.1   | MIT          | pixi.js                                                                                |
| parse-svg-path          | 0.2.0   | MIT          | pixi.js                                                                                |
| tiny-lru                | 11.4.7  | BSD-3-Clause | pixi.js                                                                                |

## Tooling packages (published, not inside games)

| Package | Version | License | Used by         |
| ------- | ------- | ------- | --------------- |
| vite    | 8.3.5   | MIT     | @blacklight/cli |
| cac     | 7.1.0   | MIT     | @blacklight/cli |

## Documentation site

| Package or asset                       | Version | License                                         |
| -------------------------------------- | ------- | ----------------------------------------------- |
| vitepress                              | 1.6.4   | MIT                                             |
| vue                                    | 3.5.44  | MIT                                             |
| Google Sans Flex (font files)          | —       | SIL Open Font License 1.1                       |
| Material Symbols Rounded (subset font) | —       | Apache License 2.0                              |
| BlackLight logo                        | —       | © BlackLight, used with permission of the owner |

## Mobile (inside Android and iOS apps, `@blacklight/mobile`)

| Package                                                     | Version         | License                                   | Used by                                                            |
| ----------------------------------------------------------- | --------------- | ----------------------------------------- | ------------------------------------------------------------------ |
| @capacitor/core                                             | 8.6.0           | MIT                                       | @blacklight/mobile                                                 |
| @capacitor/android                                          | 8.6.0           | MIT                                       | Android apps                                                       |
| @capacitor/ios                                              | 8.6.0           | MIT                                       | iOS apps (capacitor-swift-pm)                                      |
| @capacitor/app                                              | 8.1.2           | MIT                                       | @blacklight/mobile                                                 |
| @capacitor/browser                                          | 8.0.5           | MIT                                       | @blacklight/mobile                                                 |
| @capacitor/filesystem                                       | 8.1.5           | MIT                                       | @blacklight/mobile                                                 |
| io.ionic.libs:ionfilesystem (Android/iOS)                   | 1.1.1           | MIT                                       | @capacitor/filesystem                                              |
| @capacitor/haptics                                          | 8.0.2           | MIT                                       | @blacklight/mobile                                                 |
| @capacitor/screen-orientation                               | 8.0.2           | MIT                                       | @blacklight/mobile                                                 |
| @capacitor-community/keep-awake                             | 8.0.1           | MIT                                       | @blacklight/mobile                                                 |
| capacitor-secure-storage-plugin                             | 0.13.0          | MIT                                       | @blacklight/mobile (save key, secure-storage)                      |
| SwiftKeychainWrapper                                        | 4.x             | MIT                                       | capacitor-secure-storage-plugin (iOS)                              |
| @capacitor-community/sqlite                                 | 8.1.1           | MIT                                       | SQLite builds only                                                 |
| SQLCipher for Android                                       | 4.17.0          | BSD-3-Clause                              | @capacitor-community/sqlite (Android)                              |
| jeep-sqlite                                                 | 2.x             | MIT                                       | @capacitor-community/sqlite (web fallback, not bundled in apps)    |
| AndroidX libraries (appcompat, core, webkit, room, sqlite…) | per Capacitor 8 | Apache-2.0                                | Capacitor Android                                                  |
| Apache Cordova Android (compat layer)                       | 14.0.1          | Apache-2.0                                | @capacitor/android                                                 |
| play-services-games-v2                                      | 22.1.0          | Android SDK License (proprietary, Google) | Only apps with `mobile.playGamesAppId` (optional, like Steamworks) |
| GameKit                                                     | iOS SDK         | Apple SDK                                 | `gamecenter` (system framework)                                    |

## Mobile tooling (in `@blacklight/cli`, not inside games)

| Package        | Version | License    | Used by                                   |
| -------------- | ------- | ---------- | ----------------------------------------- |
| @capacitor/cli | 8.6.0   | MIT        | @blacklight/cli (`--target android\|ios`) |
| native-run     | 2.0.3   | MIT        | @capacitor/cli                            |
| plist          | 5.0.0   | MIT        | @blacklight/cli (Info.plist)              |
| Gradle wrapper | 8.14.3  | Apache-2.0 | generated Android project                 |

## Light 3D (`@blacklight/three`, inside games that use it)

| Package or asset                                  | Version  | License    | Used by                                                 |
| ------------------------------------------------- | -------- | ---------- | ------------------------------------------------------- |
| three                                             | 0.186.1  | MIT        | @blacklight/three                                       |
| Draco decoder (three/examples/jsm/libs/draco)     | in three | Apache-2.0 | DRACOLoader, emitted into builds, loaded on demand      |
| Basis Universal transcoder (three/.../libs/basis) | in three | Apache-2.0 | KTX2Loader, emitted into builds, loaded on demand       |
| @types/three                                      | 0.186.0  | MIT        | @blacklight/three public types (no runtime code)        |
| templates/2d-with-3d/models (hero, crate)         | —        | CC0        | generated by packages/three/scripts/generate-models.mjs |

## Official modules (inside games that use them)

| Package        | Version | License       | Used by                                                           |
| -------------- | ------- | ------------- | ----------------------------------------------------------------- |
| sql.js         | 1.15.2  | MIT           | @blacklight/module-sqlite (web backend, lazy chunk)               |
| SQLite         | 3.x     | Public domain | compiled into sql.js and better-sqlite3                           |
| better-sqlite3 | 13.0.3  | MIT           | @blacklight/module-sqlite/native (desktop, Electron main process) |

`@blacklight/module-http`, `-cloud-save`, `-accounts-oidc`, `-achievements` and `-telemetry` have no runtime dependencies (WebCrypto PKCE, hand-written Sentry envelopes).

## Module registry and reference server (published, not inside games)

| Package or image | Version | License                          | Used by                                                    |
| ---------------- | ------- | -------------------------------- | ---------------------------------------------------------- |
| semver           | 7.8.5   | ISC                              | @blacklight/cli, @blacklight/registry                      |
| node:24-alpine   | 24      | MIT (Node.js), Alpine components | servers/reference Docker image; the server has no npm deps |

## Relay server (Docker image; desktop builds that host LAN games)

| Package | Version | License | Used by                                                                                   |
| ------- | ------- | ------- | ----------------------------------------------------------------------------------------- |
| ws      | 8.22.0  | MIT     | @blacklight/relay and @blacklight/matchmaker (bundled into `relay.cjs`, `matchmaker.cjs`) |

`@blacklight/net` and `eslint-plugin-blacklight` have no runtime dependencies.

## Tooling added by phase 3g (CLI and VS Code extension)

| Package                                                  | Version | License                   | Used by                                                              |
| -------------------------------------------------------- | ------- | ------------------------- | -------------------------------------------------------------------- |
| magic-string                                             | 1.4.5   | MIT                       | @blacklight/cli (hot reload transform, dev only)                     |
| typescript                                               | 6.0.3   | Apache-2.0                | VS Code extension (bundled: `game.config.ts` form, scene code edits) |
| @blacklight/core (parts)                                 | —       | MIT                       | VS Code extension (bundled: animation and sheet resolution)          |
| Google Sans Flex (font files, `media/fonts`)             | —       | SIL Open Font License 1.1 | VS Code extension (webview text)                                     |
| Material Symbols Rounded (55-icon subset, `media/fonts`) | —       | Apache License 2.0        | VS Code extension (webview icons)                                    |

Development tools of the extension, not shipped: @vscode/test-electron 3.1.0 (MIT), @vscode/vsce 4.0.0 (MIT), ovsx 1.3.0 (EPL-2.0, publishing CLI only), @types/vscode 1.125.0 (MIT), happy-dom 21.0.4 (MIT).

## Blacklight Hub (`packages/hub`, desktop app)

Inside the app:

| Package or asset                            | Version          | License                                       | Used by                              |
| ------------------------------------------- | ---------------- | --------------------------------------------- | ------------------------------------ |
| tauri, tauri-build                          | 2.13.1, 2.8.1    | Apache-2.0 OR MIT                             | the app shell                        |
| tauri-plugin-dialog                         | 2.9.0            | Apache-2.0 OR MIT                             | folder dialog (Rust side only)       |
| tauri-plugin-opener                         | 2.7.3            | Apache-2.0 OR MIT                             | browser and file manager (Rust side) |
| @tauri-apps/api                             | 2.13.0           | Apache-2.0 OR MIT                             | the window's IPC calls               |
| serde, serde_json                           | 1.0.230, 1.0.157 | MIT OR Apache-2.0                             | hub-core                             |
| ureq                                        | 3.6.0            | MIT OR Apache-2.0                             | hub-core (GitHub releases, registry) |
| regex                                       | 1.13.2           | MIT OR Apache-2.0                             | hub-core                             |
| uuid                                        | 1.29.3           | Apache-2.0 OR MIT                             | hub-core                             |
| dirs                                        | 7.0.0            | MIT OR Apache-2.0                             | hub-core                             |
| libc                                        | 0.2.191          | MIT OR Apache-2.0                             | hub-core (process-group Stop, Unix)  |
| @beedywool/kit                              | 0.7.4            | MIT                                           | the window's components and styles   |
| vue, vue-router                             | 3.5.44, 4.6.4    | MIT                                           | the window                           |
| @material/material-color-utilities          | 0.3.0            | Apache-2.0                                    | BlackLight theme roles               |
| Google Sans Flex (font files, from the kit) | —                | SIL Open Font License 1.1                     | text                                 |
| Material Symbols Rounded (141-icon subset)  | —                | Apache License 2.0                            | icons and the app icon's glyph       |
| Pixellita (font file, from BlackLight SSO)  | —                | BlackLight asset, used at the owner's request | page titles                          |
| create-blacklight (this repository)         | —                | MIT                                           | project creation (bundled resource)  |

The Rust crates bring their own dependencies (Tauri's tree: tao, wry, webkit2gtk on Linux, WebView2 on Windows), under MIT, Apache-2.0, BSD, ISC, Zlib, Unicode-3.0 or Unlicense, with two exceptions inside Tauri's own tree: cssparser, cssparser-macros, selectors, dtoa-short and option-ext under MPL-2.0 (file-level copyleft, used unmodified; DECISIONS.md 2026-12-15) and webpki-roots under CDLA-Permissive-2.0 (root certificate data, through ureq). `cargo metadata` in `packages/hub/src-tauri` lists every crate with its license. Development only: @tauri-apps/cli 2.13.1 (Apache-2.0 OR MIT), tempfile 3.27.0 (MIT OR Apache-2.0).

## Added in phase 3a (UI complete)

Runtime (inside games, through `@blacklight/ui`):

| Package | Version | License | Used by                                                  |
| ------- | ------- | ------- | -------------------------------------------------------- |
| inkjs   | 2.4.0   | MIT     | @blacklight/ui (Ink runtime), @blacklight/cli (compiler) |
| pixi.js | 8.22.0  | MIT     | @blacklight/ui (FX filters, overlay canvas)              |

Tooling (`@blacklight/cli`, build time only, never inside games):

| Package             | Version | License                                                                                | Used by             |
| ------------------- | ------- | -------------------------------------------------------------------------------------- | ------------------- |
| subset-font         | 2.9.0   | BSD-3-Clause                                                                           | @blacklight/cli     |
| harfbuzzjs          | 1.6.4   | MIT (HarfBuzz "Old MIT")                                                               | subset-font         |
| fontverter          | 2.0.0   | BSD-3-Clause                                                                           | subset-font         |
| wawoff2             | 2.0.1   | MIT                                                                                    | fontverter          |
| woff2sfnt-sfnt2woff | 1.0.0   | MIT                                                                                    | fontverter          |
| pako                | 1.0.11  | MIT AND Zlib                                                                           | woff2sfnt-sfnt2woff |
| p-limit             | 3.1.0   | MIT                                                                                    | subset-font         |
| yocto-queue         | 0.1.0   | MIT                                                                                    | p-limit             |
| argparse            | 2.0.1   | Python-2.0 (PSF, permissive; used by wawoff2's command line, which the CLI never runs) | wawoff2             |

Assets:

| Asset                                                                        | License        | Origin                                                                                                                               |
| ---------------------------------------------------------------------------- | -------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| templates/visual-novel portraits, gallery images, sounds, music, intro video | CC0            | Generated for the template by `e2e/fixtures/generate-visual-novel-assets.mjs`                                                        |
| templates/party-game mini-game cards (SVG) and sound effects (WAV)           | CC0 (original) | Generated for the template by `e2e/fixtures/generate-party-game-assets.mjs`; skins and arenas are drawn in code (Pixi graphics, SVG) |

## Desktop app (phase 3c: inside desktop builds)

| Package              | Version | License                                          | Used by                                                                                          |
| -------------------- | ------- | ------------------------------------------------ | ------------------------------------------------------------------------------------------------ |
| electron             | 44.9.3  | MIT (Chromium BSD-3-Clause, Node.js MIT, others) | desktop builds (runtime of the app)                                                              |
| @kmamal/sdl          | 0.11.13 | MIT                                              | @blacklight/native (gamepads, main process)                                                      |
| SDL2                 | 2.x     | zlib                                             | shipped inside @kmamal/sdl's prebuilt binary                                                     |
| steamworks.js        | 0.4.0   | MIT                                              | @blacklight/native (steam target only)                                                           |
| Steamworks SDK       | —       | Valve Steamworks SDK Access Agreement            | redistributable steam_api library inside steamworks.js (steam target only, optional per SPEC §9) |
| bytenode             | 2.1.0   | MIT                                              | V8 bytecode loader of release desktop builds                                                     |
| SDL_GameControllerDB | —       | zlib                                             | bundled into the main process (same file as core)                                                |

## Desktop tooling (published, not inside games)

| Package               | Version | License      | Used by                                           |
| --------------------- | ------- | ------------ | ------------------------------------------------- |
| electron-builder      | 26.18.1 | MIT          | @blacklight/native/build (installers)             |
| @electron/fuses       | 2.1.3   | MIT          | @blacklight/native/build (fuses, verification)    |
| @electron/get         | 5.1.0   | MIT          | @blacklight/native/build (universal macOS app)    |
| javascript-obfuscator | 5.9.0   | BSD-2-Clause | @blacklight/cli (release obfuscation, build time) |

## Added in phase 4c (templates, PWA, release tooling)

The web target's manifest, icons and service worker are generated by `@blacklight/cli` (`packages/cli/src/pwa.ts`, pngjs already listed); no service-worker library ships in games. The changelog script (`scripts/changelog.mjs`) uses git only.

| Package | Version | License | Used by                                                      |
| ------- | ------- | ------- | ------------------------------------------------------------ |
| yaml    | 2.9.1   | ISC     | create-blacklight tests (parses the template build workflow) |

Assets:

| Asset                                                           | License | Origin                                                                        |
| --------------------------------------------------------------- | ------- | ----------------------------------------------------------------------------- |
| templates/platformer sprites, tileset, sounds, Tiled level      | CC0     | Generated for the template by `e2e/fixtures/generate-platformer-assets.mjs`   |
| templates/rpg sprites, tilesets, portraits, sounds, music, maps | CC0     | Drawn and composed for the template by `e2e/fixtures/generate-rpg-assets.mjs` |
| Placeholder PWA icon (white bulb on black), drawn by the CLI    | CC0     | `packages/cli/src/pwa.ts`                                                     |

## Documentation site: live examples and API reference (phase 4a, not inside games)

| Package                                                                                                                                                              | Version | License    | Used by                                        |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- | ---------- | ---------------------------------------------- |
| codemirror                                                                                                                                                           | 6.0.2   | MIT        | docs live examples (editor)                    |
| @codemirror/state                                                                                                                                                    | 6.7.6   | MIT        | codemirror                                     |
| @codemirror/view                                                                                                                                                     | 6.43.15 | MIT        | codemirror                                     |
| @codemirror/commands                                                                                                                                                 | 6.11.1  | MIT        | codemirror                                     |
| @codemirror/language                                                                                                                                                 | 6.13.1  | MIT        | codemirror                                     |
| @codemirror/lang-javascript                                                                                                                                          | 6.2.5   | MIT        | codemirror (TypeScript mode)                   |
| @codemirror/lang-json                                                                                                                                                | 6.0.2   | MIT        | codemirror (JSON mode)                         |
| @codemirror/autocomplete                                                                                                                                             | 6.20.4  | MIT        | codemirror                                     |
| @codemirror/lint                                                                                                                                                     | 6.9.7   | MIT        | codemirror                                     |
| @codemirror/search                                                                                                                                                   | 6.7.2   | MIT        | codemirror                                     |
| @lezer/common, lr, highlight, javascript, json                                                                                                                       | 1.x     | MIT        | codemirror parsers                             |
| style-mod                                                                                                                                                            | 4.1.4   | MIT        | codemirror                                     |
| w3c-keyname                                                                                                                                                          | 2.2.8   | MIT        | codemirror                                     |
| crelt                                                                                                                                                                | 1.0.7   | MIT        | codemirror                                     |
| @marijn/find-cluster-break                                                                                                                                           | 1.0.4   | MIT        | codemirror                                     |
| sucrase                                                                                                                                                              | 3.35.1  | MIT        | docs runner (strips TypeScript in the browser) |
| lines-and-columns                                                                                                                                                    | 1.2.4   | MIT        | sucrase                                        |
| typedoc                                                                                                                                                              | 0.28.20 | Apache-2.0 | API reference (build time)                     |
| typedoc-plugin-markdown                                                                                                                                              | 4.14.1  | MIT        | API reference (build time)                     |
| typedoc-vitepress-theme                                                                                                                                              | 1.1.4   | MIT        | API reference (build time)                     |
| Example art and sounds (`docs/examples/assets`, generated by `docs/scripts/generate-example-assets.mjs`; video from `e2e/fixtures/generate-visual-novel-assets.mjs`) | —       | CC0        | docs examples, playground, getting started     |

`blacklight build` with `compressImages` encodes images with `ktx2-encoder` 0.6.0 (MIT), which contains Basis Universal (Apache-2.0, © Binomial LLC). It runs at build time and is not in the game.
