# Blacklight Hub

A desktop app that creates and manages Blacklight Engine projects: add or create a game, run its dev server, build it per target, add or remove modules, asset packs and objects from the market, change its engine version, open it in VS Code. Each action runs the project's own CLI in its folder. User guide: [docs/guide/hub.md](../../docs/guide/hub.md).

| Folder                    | What                                                                                                       |
| ------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `src/`                    | The window: Vue 3 and `@beedywool/kit`, BlackLight's fixed theme; `api.ts` lists every command it may call |
| `src/mock/`               | A pretend Rust side for a plain browser (`pnpm dev:web`, `e2e/hub.spec.ts`); never in a build              |
| `src-tauri/core/`         | `hub-core`: projects, tasks, releases, registry, argument checks; no Tauri, tested with `cargo test`       |
| `src-tauri/src/`          | The Tauri shell: one window, the commands of `hub-core`, the dialog and opener plugins (Rust side only)    |
| `src-tauri/capabilities/` | What the window may call: the hub's commands and task events                                               |
| `scripts/`                | `copy-create.mjs` (bundles create-blacklight), `build-app-icons.mjs` (favicon and app icon)                |

```sh
pnpm --filter create-blacklight build     # the scaffolder the hub ships
pnpm --filter blacklight-hub tauri dev    # the app, Vite on :5299
pnpm --filter blacklight-hub test:rust    # hub-core's tests
pnpm --filter blacklight-hub typecheck    # vue-tsc
pnpm --filter blacklight-hub package      # installers in src-tauri/target/release/bundle
pnpm --filter blacklight-hub icons        # icon font subset, then favicon and app icon (then `pnpm tauri icon src-tauri/icons/icon-source.png -o src-tauri/icons`)
```

Linux needs WebKitGTK to build the app: `sudo apt install libwebkit2gtk-4.1-dev libxdo-dev libayatana-appindicator3-dev librsvg2-dev`.
