# Command line tools

Besides `create`, `dev`, `build` and `preview`, the `blacklight` command checks the machine (`doctor`), checks a game (`lint`) and its translations (`i18n check`), starts it on a target (`run`) and moves it to another engine release (`upgrade`). Run them from the game's folder, or pass the folder as the first argument.

```sh
pnpm blacklight doctor
pnpm blacklight lint
pnpm blacklight i18n check
pnpm blacklight run --target web
```

## doctor

`blacklight doctor` lists, for every target, what it needs and what this machine has. A target is `ready` when every required check passes; signing checks are warnings, because unsigned builds still work for testing.

| Target    | Required                                                                                                                       | Warnings (optional)                                                                                                              |
| --------- | ------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------- |
| `web`     | Node.js 24 or later, pnpm                                                                                                      | —                                                                                                                                |
| `win`     | Node.js, pnpm, `electron` installed in the game                                                                                | Code signing certificate: `WIN_CSC_LINK` (or `CSC_LINK`) and `WIN_CSC_KEY_PASSWORD`                                              |
| `mac`     | Node.js, pnpm, a Mac, Xcode command line tools, `electron`                                                                     | "Developer ID Application" identity in the keychain; `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID` for notarization |
| `linux`   | Node.js, pnpm, `electron`                                                                                                      | —                                                                                                                                |
| `steam`   | Node.js, pnpm, `electron`                                                                                                      | `steamcmd` on the `PATH` (uploads)                                                                                               |
| `android` | Node.js, pnpm, JDK 21 or later (`JAVA_HOME` or `java`), Android SDK with platform-tools (`ANDROID_HOME` or `ANDROID_SDK_ROOT`) | Release keystore: `ANDROID_KEYSTORE`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`                   |
| `ios`     | Node.js, pnpm, a Mac, Xcode (`xcodebuild`)                                                                                     | Apple Development or Distribution identity and `APPLE_TEAM_ID`                                                                   |

Every failed check prints how to fix it. The exit code is 0 for the full report; with `--target <name>` it is 1 when that target is not ready, so CI can stop early:

```sh
pnpm blacklight doctor --target android || exit 1
```

| Option              | Default | Effect                                           |
| ------------------- | ------- | ------------------------------------------------ |
| `--target <target>` | all     | Check one target; exit code 1 when not ready.    |
| `--json`            | off     | Print the report as JSON (one entry per target). |

Signing identities are read with `security find-identity` on macOS; nothing is read from the certificate files themselves.

## lint

`blacklight lint` checks a game against the engine's rules. It exits with code 1 when it finds an error, so it fits in CI and pre-commit hooks.

| Rule                                                                 | Severity | What it checks                                                                                             |
| -------------------------------------------------------------------- | -------- | ---------------------------------------------------------------------------------------------------------- |
| `config`                                                             | error    | `game.config.ts` loads and passes validation (every invalid field is listed).                              |
| `scene-file-name`, `object-file-name`                                | error    | `scenes/<name>/<name>.scene.ts` and `objects/<name>/<name>.object.ts` are named after their folder.        |
| `default-export`                                                     | error    | Scene and object files `export default class …`.                                                           |
| `anim-schema`, `layout-schema`, `timeline-schema`, `sequence-schema` | error    | `.anim.json`, `.layout.json`, `.timeline.json` and `.sequence.json` files match the engine's JSON Schemas. |
| `sequence-scene`                                                     | error    | The `scene` of a `.sequence.json` exists.                                                                  |
| `json-syntax`                                                        | error    | Those files are valid JSON.                                                                                |
| `anim-source`                                                        | error    | The `source` of an `.anim.json` exists next to it.                                                         |
| `layout-object`                                                      | error    | Objects placed in a layout exist.                                                                          |
| `missing-asset`                                                      | error    | Every `static assets` entry points to a file (or a folder, with a trailing `/`).                           |
| `unknown-scene`                                                      | error    | `goto`, `overlay`, `hostScene` and `preload` name an existing scene.                                       |
| `unknown-action`                                                     | error    | `input.pressed/held/released('x')` names an action of `input.actions` or a default action.                 |
| `unknown-animation`                                                  | warning  | `this.play('x')` in an object names an animation of its `.anim.json` (directional fallbacks are accepted). |

Names are checked where they are written as string literals; computed names are left to TypeScript, which already types scene, object and action names through `.blacklight/types.d.ts`.

When the game has `eslint` and `eslint-plugin-blacklight` installed, `lint` also runs ESLint on `scenes/`, `objects/`, `ui/` and `modules/` with the plugin's recommended rules (or with the game's own `eslint.config.js` when there is one) and reports its messages in the same list.

| Option        | Default   | Effect                                         |
| ------------- | --------- | ---------------------------------------------- |
| `--no-eslint` | ESLint on | Skip ESLint even when the plugin is installed. |
| `--json`      | off       | Print `{ issues, notes }` as JSON.             |

## i18n check

`blacklight i18n check` compares the files of `locales/` with each other and with the code, and the Ink stories of each language. It exits with code 1 when it finds an error. Every language is compared with the fallback language (`locales.fallback`).

| Rule                                                                | Severity       | What it checks                                                                                                                                              |
| ------------------------------------------------------------------- | -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `json-syntax`, `duplicate-key`, `invalid-message`                   | error          | The file parses, no key is written twice, every message is a string or an object of plural forms with `other`                                               |
| `missing-key`                                                       | error          | Every key exists in every language                                                                                                                          |
| `empty-message`                                                     | warning        | No message is an empty string                                                                                                                               |
| `plural-forms`                                                      | error, warning | A plural message has the forms its language uses for whole numbers (Arabic six, Japanese one); a form the language never uses is a warning                  |
| `parameters`                                                        | error          | A translation uses the same `{name}` placeholders                                                                                                           |
| `unknown-key`                                                       | error          | A key written in the code (`t`, `$t`, `i18n.t`, `i18n.has`, the `key` of a `LocalizedText`) exists                                                          |
| `unused-key`                                                        | warning        | A key that no code asks for                                                                                                                                 |
| `possibly-unused-key`                                               | info           | The same, in a project where some call has a key only known at run time (`t(item.name)`)                                                                    |
| `font-folder`                                                       | error, warning | A font of `locales/fonts/` is in the folder of a language (error) that has a file (warning), see [Fonts per language](./ui-localization#fonts-per-language) |
| `font-family`                                                       | error          | A language font does not have the name of a font that every language loads                                                                                  |
| `ink-story`, `ink-syntax`                                           | error          | Each story exists in every language and compiles; compiler warnings are warnings                                                                            |
| `ink-knot`, `ink-stitch`, `ink-choice`, `ink-variable`, `ink-label` | error          | Knots, stitches, number of choices, variables and labels are the same in every language, so a save or a language switch lands at the same place             |

A key built in a template is a pattern: ``t(`item.${id}.name`)`` uses every key that starts with `item.` and ends with `.name`. A string elsewhere in the code that equals a key (`const labels = ['menu.start']`) also counts as a use. `bl.*` keys belong to the engine's screens and are never reported as unused, and neither are the `rpg.*` keys that `@blacklight/rpg` reads by itself. Every source folder of the game is read, `data/` included.

| Option   | Default | Effect                                                                                               |
| -------- | ------- | ---------------------------------------------------------------------------------------------------- |
| `--json` | off     | Print the report as JSON: `languages`, `keys`, `stories` and `issues` with file, line, rule and key. |

## run

`blacklight run --target <target>` starts the game where it will be played.

| Target                         | What happens                                                                                            |
| ------------------------------ | ------------------------------------------------------------------------------------------------------- |
| `web` (default)                | Starts the dev server (hot reload included) and opens the browser on it.                                |
| `win`, `mac`, `linux`, `steam` | Runs the desktop runner: the game in its Electron window.                                               |
| `android`, `ios`               | Runs the mobile runner: builds, installs and starts the game on `--device`, or on the running emulator. |

| Option            | Default | Effect                                    |
| ----------------- | ------- | ----------------------------------------- |
| `--target <name>` | `web`   | Target to run.                            |
| `--device <id>`   | —       | Device or emulator id for mobile targets. |
| `--port <port>`   | `5173`  | Port of the dev server.                   |

Set `BROWSER=none` to start the web target without opening a browser. When a target has no runner in the installed `@blacklight/cli`, the command says so and points to `blacklight build --target <name>` and `blacklight doctor --target <name>`.

### Adding a runner

Runners live in a registry next to the build targets (`packages/cli/src/targets/runners.ts`). A platform registers its own from its file under `targets/`:

```ts
import { runners } from './runners';

runners.android = async ({ root, device, port, flags }) => {
  // build, install with adb, start the activity on `device`
};
```

The checks of `doctor` are a registry as well (`doctorChecks` in `packages/cli/src/doctor.ts`); a platform appends what its target needs.

## upgrade

```sh
pnpm blacklight upgrade          # the latest GitHub release
pnpm blacklight upgrade 1.3.0    # a given release
```

A game installs the engine from the tarballs of one [GitHub release](https://github.com/beedywool/blacklight-engine/releases): each `@blacklight/*` entry of its `package.json` is a URL such as `https://github.com/beedywool/blacklight-engine/releases/download/v1.2.0/blacklight-core-1.2.0.tgz`. `upgrade` rewrites every such URL to the same package in the other release, keeps the other dependencies as they are, then runs `pnpm install` (or the game's package manager) so the lock file follows. Without a version it asks the GitHub API for the latest release. `--no-install` only rewrites `package.json`.

It refuses a game whose engine is linked to a checkout (`create-blacklight --link`: pull and rebuild the checkout instead) and a game with no engine dependency on a release tarball. Read the release notes between the two versions first: a major version may change the API ([semantic versioning](https://github.com/beedywool/blacklight-engine/blob/main/CONTRIBUTING.md#versions-and-releases)). The VS Code extension is upgraded separately, from the `.vsix` of the new release.

`BLACKLIGHT_RELEASE_URL` replaces the release folder URL (`https://github.com/beedywool/blacklight-engine/releases/download/v<version>`) for `upgrade` and `create-blacklight`; the engine's own tests serve a packed release from a local folder with it.

## Limits

- `doctor` checks that tools exist and answer; it does not build anything, so a broken SDK installation can still fail at build time.
- Certificates are found by environment variables and keychain identities; their expiry dates are not checked.
- `lint` reads code with patterns, not a type checker: names built at runtime (`this.play(\`walk-${dir}\`)`) are not checked.
- `upgrade` changes which engine the game installs; it does not change the game's code for an API that moved.
- Only the web target has a runner in this package; desktop and mobile runners come with their platform packages.
- `i18n check` reads code with patterns, not a type checker. A key that reaches `t` through a variable is only found when the string is written somewhere in the game's files, so look at an `unused-key` before deleting it.
