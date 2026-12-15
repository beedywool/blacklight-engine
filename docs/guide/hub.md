# Blacklight Hub

Blacklight Hub is a desktop app that lists your games and runs what you would otherwise type in a terminal of each game folder: create a project from a template, install it, start the dev server, build for a target, add or remove modules, asset packs and objects from the market, change the engine version, check the project. Every action runs the project's own CLI (`pnpm exec blacklight …`) in its folder, so the hub does exactly what the command line does and its output shows under the button that started it. Nothing is installed globally: each project depends on one engine release, and the hub changes it per project.

The hub is a [Tauri](https://tauri.app) app: a small Rust program and the system's web view (WebView2 on Windows, WebKit on macOS and Linux). It has the same version as the engine and ships with each [GitHub release](https://github.com/beedywool/blacklight-engine/releases):

| System  | File                                                                   |
| ------- | ---------------------------------------------------------------------- |
| Windows | `blacklight-hub-<version>-windows-x64-setup.exe`                       |
| macOS   | `blacklight-hub-<version>-macos-arm64.dmg`                             |
| Linux   | `blacklight-hub-<version>-linux-x86_64.AppImage` or `-linux-amd64.deb` |

The installers are not signed: Windows SmartScreen asks to confirm the first start (**More info** > **Run anyway**), and macOS Gatekeeper needs a right-click > **Open** the first time. On Linux, make the AppImage executable (`chmod +x`) before you start it.

The hub needs the same tools as a project: Node.js and pnpm, and VS Code for **Open in VS Code**. **Settings** > **Tools** says which ones it finds and links to their downloads. Started from a desktop launcher, the hub reads the `PATH` of your login shell once, so Node.js installed with nvm or fnm is found too.

## Projects

**Projects** lists every game the hub knows, last opened first, with its engine version, its scene count and whether it is installed or running. **Add** takes a folder that already exists: the game folder (the one with `game.config.ts`), or a repository root whose `game/` or `client/` folder holds the game. **New project** asks for a folder name, a location (`~/Blacklight Projects` unless **Settings** says otherwise), a template and an engine release, copies the template with `create-blacklight` and starts `pnpm install`.

Removing a project from the hub (**⋮** > **Remove from the hub**) only takes it out of the list: its folder stays as it is.

## A project

The project's page has four tabs:

| Tab      | What it does                                                                                                                                                           |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Overview | **Start dev server** (`blacklight dev`), then **Open in browser**; the scene, object and plugin counts; the folder.                                                    |
| Content  | The modules in `game.config.ts` and `package.json`, the asset packs and objects copied from the market, **Remove** (`blacklight remove`), and **Add from the market**. |
| Builds   | A target (web, Windows, macOS, Linux, Android, iOS, Steam) and **Build** (`blacklight build --target <target>`).                                                       |
| Engine   | The engine version the project uses, and **Change** to another release (`blacklight upgrade <version>`).                                                               |

**Open in VS Code** runs `code <folder>`. The **⋮** menu also shows the folder in the file manager, runs `blacklight doctor` and runs the install again. A project whose folder or `game.config.ts` is gone shows as missing until you remove it.

Each command shows its output live, with its state (running, done, failed, stopped) and **Stop**, which ends the command and every process it started. One dev server runs per project; closing the hub stops the dev servers and builds it started.

## Market

**Market** lists the [registry](./modules) (`BLACKLIGHT_REGISTRY` replaces its address) in two tabs. **Verified** holds the official items, maintained with the engine (the verified badge), and the ones whose entry the maintainer reviewed and merged, sorted by name. **Community** holds what the registry finds by itself, npm packages with a `blacklight-*` keyword and GitHub repositories with the `blacklight-plugin` topic, sorted by downloads: nobody reviewed them, so each card carries a **Not reviewed** chip and the tab says to read an item's source first. The kind buttons narrow the list to modules, asset packs, objects or templates; the search field matches names, descriptions and package names.

A card shows the item's icon, kind, version, platforms (modules) and download count, its screenshot when it has one, and **Source**, which opens its repository or npm page in the browser. What its main button does depends on the kind:

| Kind     | Button           | What happens                                                                                                                        |
| -------- | ---------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Module   | Add to a project | `blacklight add <name>`: installs the package and lists it under `modules` in `game.config.ts`.                                     |
| Assets   | Add to a project | `blacklight add <name>`: copies the pack's files into `assets/<name>/`; they are the game's files from then on.                     |
| Object   | Add to a project | `blacklight add <name>`: copies its objects into `objects/` and its behaviors into `behaviors/`; the TypeScript is yours to change. |
| Template | New project      | Opens **New project** with that template chosen; **Create** runs `create-blacklight --template <name>`.                             |

**Add to a project** asks which project (one that has the item already, or is not installed, is greyed with the reason). For a community item the dialog repeats the warning and its button says **Add anyway**: the hub then runs `blacklight add <name> --yes`, the answer to the question the CLI asks in a terminal. The project's **Content** tab shows the output and, once it is done, the item: modules under **Modules**, copied packs and objects under **Assets and objects** with the folders they wrote (read from `blacklight.content` of the game's `package.json`). **Remove** deletes exactly those folders. When files in them changed since they were copied, the CLI refuses and says so; **Remove anyway** asks again and runs `blacklight remove <name> --force`.

**New project** lists the market's templates after the bundled ones once the market was read, a community one with the same warning. The hub checks a template name against the bundled list and the registry's templates before it runs `create-blacklight`.

## Versions

**Versions** lists the engine's releases with their notes and the projects that use each one; **New project** there starts a project on that release.

The market and the releases come from the internet. The hub keeps the last answer, icons and screenshots included, so they still show offline; the window itself reaches no outside address (its content security policy allows none), the Rust side reads them and hands images over as `data:` URLs. A screenshot is read when its card first shows, at most 1 MiB, PNG, JPEG or WebP.

## Updates

**Settings** > **About** checks the engine's latest release once when it opens and on **Check**. A newer version shows a badge on **Settings** and a **Download** button that opens its release page; the hub never downloads or installs anything by itself.

## Security

The window runs without Node.js and calls the Rust side through Tauri's IPC only. Its capability (`src-tauri/capabilities/main.json`) allows the hub's own commands and its task events, nothing else: no file system, shell or dialog access from the page. The Rust side checks every argument again: template and target names against their lists (market templates against the registry), versions and plugin names against strict patterns, folder names without path separators, addresses opened in the browser limited to `https://` and the local dev server.

## Build it from source

```sh
pnpm install
pnpm --filter create-blacklight build
pnpm --filter blacklight-hub tauri dev        # the window, with Vite on :5299
pnpm --filter blacklight-hub package          # installers in packages/hub/src-tauri/target/release/bundle
pnpm --filter blacklight-hub test:rust        # the Rust side's tests, no window
```

Tauri needs Rust (stable) and, on Linux, WebKitGTK: `sudo apt install libwebkit2gtk-4.1-dev libxdo-dev libayatana-appindicator3-dev librsvg2-dev`. `pnpm --filter blacklight-hub dev:web` serves the window alone in a browser, with a pretend Rust side (`src/mock/backend.ts`, never in a build); `e2e/hub.spec.ts` drives that page.

## Limits

- The installers are not signed or notarized (no certificates in the project): the first start asks for confirmation.
- The macOS build is for Apple silicon only; Intel Macs build from source.
- The hub creates projects with pnpm. Projects that use npm, Yarn or Bun work once added, with their own package manager.
- Builds for Android, iOS and Steam need the same tools as on the command line (Android SDK, Xcode on a Mac, Steamworks); the hub shows the CLI's error when one is missing.
- There is no auto-update: the hub opens the release page.
- The hub browses and installs from the market; publishing an item stays in the CLI (`blacklight create-module`, `blacklight publish`).
- Community items, screenshots, download counts, copied asset packs and objects, and market templates in `create-blacklight` appear as the registry and the CLI ship them; until then the market lists the official and verified modules only.
