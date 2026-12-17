# Module registry

The registry (the market) is the list of what `blacklight add`, `blacklight search`, `create-blacklight --template` and the hub know: modules, asset packs, objects and game templates. It indexes packages: an item is published on npm or as a tagged public GitHub repository, and is listed in one of three tiers: **official** (maintained with the engine, tarballs of the engine's GitHub releases), **verified** (a one-file pull request on the index repository, merged after CI checks it) and **community** (found automatically by its npm keyword or GitHub topic, not reviewed). Publishing is described in [Publish to the market](./market-publish). The index is a static set of JSON files built by CI, so anyone can host one; the registry never stores package tarballs. The default registry is `https://beedywool.github.io/blacklight-engine/registry`, rebuilt by each engine release ([Deploy the module registry](./deploy-registry)).

## Commands

```sh
blacklight search save                       # items whose name, description or keywords contain "save"
blacklight search --kind assets --tier verified
blacklight add sqlite                        # install a module and list it in game.config.ts
blacklight add pixel-forest                  # copy an asset pack into assets/pixel-forest/
blacklight add ../blacklight-module-chat     # a module from a folder, a .tgz, git or npm (below)
blacklight add @blacklight/ui                # install an engine package from the game's release
blacklight remove sqlite                     # take a module out of the game, or delete copied content
blacklight create-module chat                # start a module package of your own
blacklight create-module forest --kind assets  # or an asset pack, object or game template
blacklight publish --dry-run                 # check a package before publishing it
```

### `blacklight add <module>`

Run it in a game folder. It reads `v1/modules/<module>.json` from the registry, prints the module's platforms and permissions, and checks its `engine` range against the installed `@blacklight/core`; an incompatible module stops the command. Modules listed in the manifest's `dependencies` are added first, recursively. The packages are installed with the game's package manager (`pnpm-lock.yaml` → `pnpm add`, `yarn.lock` → `yarn add`, `bun.lock` → `bun add`, otherwise `npm install`), each module gets an empty entry under `modules` in `game.config.ts` (`modules: { sqlite: {} }`), and `.blacklight/types.d.ts` is regenerated so `game.modules.sqlite` is typed at once.

| Option             | Default                                          | Meaning                                                                      |
| ------------------ | ------------------------------------------------ | ---------------------------------------------------------------------------- |
| `--registry <url>` | `BLACKLIGHT_REGISTRY`, else the default registry | Registry base URL (the folder holding `v1/`).                                |
| `--no-install`     | install                                          | Edit `game.config.ts` without running the package manager.                   |
| `--force`          | off                                              | Install a module whose `engine` range does not include the installed engine. |
| `-y`, `--yes`      | ask                                              | Add a Community item without the confirmation question.                      |

A Community item (any kind) prints `Not reviewed: <name> is listed automatically. Read its source before you use it: <repository>` and asks `Add <name> anyway? [y/N]`; outside an interactive terminal (CI, the hub) it stops unless `--yes` is given. A game template is refused with the command that uses it: `pnpm create blacklight my-game --template <name>`.

Where a package comes from:

- The official modules (`http`, `sqlite`, `cloud-save`, `accounts-oidc`, `achievements`, `telemetry`) come from the engine release the game installs `@blacklight/core` from: `@blacklight/module-sqlite` is `<release>/blacklight-module-sqlite-<version>.tgz` of the same release, whatever version the registry lists, so modules and engine always match.
- A module whose registry entry has a `tarball` URL is installed from that URL; a module listed from GitHub from its tag (`<package>@github:owner/name#v1.2.0`, with the `allowBuilds` entry pnpm needs for its `prepare` script); any other from npm at the registry's `version`.
- A game created with `create-blacklight --link <checkout>` installs the modules of the same checkout as `link:` dependencies.

The official modules are known to the CLI: when the registry cannot be reached, or the host has no registry (`v1/index.json` answers 404), `blacklight add` installs them and their known dependencies without the registry data (no engine check).

Some modules need configuration fields that have no default; the type check of `game.config.ts` fails until they are set. `add` names them as its last line, e.g. for `accounts-oidc`: ``add `issuer: 'https://your-provider', clientId: 'your-client-id'` to modules['accounts-oidc'] in game.config.ts`` ([OpenID Connect provider](/publishing/oidc)).

`blacklight add @blacklight/<package>` installs an engine package instead of a module (`ui`, `three`, `physics`, `lights`, `rpg`, `net`, `native`, `mobile`, `relay`): from the same release as the game's `@blacklight/core`, or from the same checkout with `--link`. It does not touch `game.config.ts`.

When `game.config.ts` is written in an unusual way (no `defineConfig({ ... })` or `export default { ... }`), the file is left untouched and the command prints the line to add.

#### Asset packs and objects

An asset pack or an object is copied into the game instead of installed: its files become the game's own, and no package manager runs. The command fetches the package into a temporary folder (`npm pack` then `tar -xzf` for npm, `git clone --depth 1 --branch <tag>` for GitHub), checks its manifest and `engine` range, and copies its `content/` folder:

| Kind     | Copied to                                                                                           |
| -------- | --------------------------------------------------------------------------------------------------- |
| `assets` | `content/` → `assets/<name>/`                                                                       |
| `object` | each folder of `content/` → `objects/<folder>/`; each folder of `content/behaviors/` → `behaviors/` |

Files directly in `content/` of an object package (a README) are not copied. A target folder that already exists stops the command (`--force` copies over it), and so does a name the game already has. The copy is recorded in the game's `package.json`, which `blacklight remove` and the hub read:

```json
"blacklight": {
  "content": {
    "pixel-forest": {
      "kind": "assets",
      "source": "github:me/blacklight-assets-pixel-forest#v1.2.0",
      "version": "1.2.0",
      "files": ["assets/pixel-forest"],
      "hashes": { "assets/pixel-forest/tiles/oak.png": "<sha-256>" }
    }
  }
}
```

The same works without the registry: `blacklight add ../blacklight-assets-forest` (a folder, copied as it is), `blacklight add github:me/blacklight-object-door#v1.0.0` and `blacklight add blacklight-assets-forest@1.2.0` copy when the package's manifest (or name) says `assets` or `object`.

#### Modules outside the registry

`<module>` may also be where a module package is, for a module of your own, a private one, or one the registry does not list yet:

```sh
blacklight add ../blacklight-module-chat                      # a folder on this machine
blacklight add ./blacklight-module-chat-0.3.0.tgz             # a packed module, file or https URL
blacklight add github:me/blacklight-module-chat#v0.3.0        # a git repository, a tag or a branch
blacklight add github:me/monorepo#main&path:/packages/chat    # a sub-folder (pnpm)
blacklight add git+ssh://git@git.example.com/me/chat.git      # any git server
blacklight add @me/blacklight-module-chat@0.3.0               # an npm package, with a scope or a version
```

What decides the kind: a path (`./`, `../`, `/`, `~/`, `C:\`) is a folder, a name ending in `.tgz` or `.tar.gz` a tarball, `github:`, `gitlab:`, `bitbucket:`, `git+…` and other URLs a git repository, a scoped name or one with `@<version>` an npm package. A bare name (`chat`, `blacklight-module-chat`) is looked up in the registry first, as above; a full package name the registry does not list is then installed from npm.

The package manager installs the package, and the command reads the `blacklight` field of its `package.json`: the module name comes from there, not from the package name, so a package called anything can be added. The engine range is checked, the modules of its `dependencies` are added from the registry, and the module is listed in `game.config.ts` with the types regenerated. A package that is no module (no `"blacklight": { "module": … }`), that would give the game a second module of a name it already has (a folder in `modules/`, another package, an official module's name), or that needs another engine (without `--force`) is removed again, with the reason.

- A folder is read before anything is installed: it must be a module and be built (the files of its `exports` must exist, `pnpm build` in its folder). pnpm and yarn link it (`link:`), npm and bun copy it (`file:`), with a path relative to the game; while you work on the module, its `pnpm dev` rebuilds and the game's dev server picks the change up.
- A git repository is read first with a shallow `git clone` through your own git setup (SSH keys, credential helper), so private repositories work like any repository you can clone; nothing asks for a token. The package manager builds the module with its `prepare` script; pnpm only runs it for git packages listed in `allowBuilds`, so the command adds `'<package>@<source>': true` there (`pnpm-workspace.yaml`) and `remove` takes the entry out again. `#<ref>` picks a tag, branch or commit and `&path:/<folder>` a folder of the repository (pnpm only).
- A tarball or npm package is installed first; its manifest is read from `node_modules`.

`--no-install` works with folders, git repositories and npm packages, whose name is known before the install.

### `blacklight remove <module>`

Takes the module's entry out of `modules` in `game.config.ts`, uninstalls its package with the game's package manager and regenerates the types. `<module>` is the module name or the package name. A game-local module (`modules/<name>/<name>.module.ts`) is only taken out of the configuration; its folder stays. `--no-install` edits `game.config.ts` without running the package manager.

For copied content (an entry under `blacklight.content` in `package.json`), it deletes the recorded folders and the entry. When a file in those folders changed since the copy, or a file was added, it lists them and stops; move what you want to keep, or pass `--force` to delete them anyway. A deleted file is not a change.

### `blacklight create-module <name> [dir]`

Writes a module package ready to build, test and add (default folder `blacklight-module-<name>`):

| File                                                                                | What it holds                                                                                                                                                                              |
| ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `package.json`                                                                      | name `blacklight-module-<name>`, the `blacklight` manifest (engine range from this CLI's version to the next major, every platform, no permissions), `@blacklight/core` as a peer, scripts |
| `src/index.ts`                                                                      | `defineModule` with an option schema built with `t` and one example method                                                                                                                 |
| `test/index.spec.ts`                                                                | a Vitest test of the options and the method                                                                                                                                                |
| `tsconfig.json`, `tsup.config.ts`, `pnpm-workspace.yaml`, `.gitignore`, `README.md` | TypeScript, the build to `dist/`, pnpm settings, ignored files, how to develop and add it                                                                                                  |

`@blacklight/core` comes from the engine release of the CLI (`--engine-version 1.2.0` picks another), or from a checkout with `--link <checkout>`. `--force` writes into a folder that is not empty.

`--kind assets|object|template` writes the package of another kind instead (default folder `blacklight-<kind>-<name>`): `package.json` with its manifest, keyword and `files`, an `icon.svg`, a README, and `content/`: a sample tile and `CREDITS.md` for an asset pack, a `<name>/<name>.object.ts` for an object, and the bundled `empty` game (engine pinned to the release, runnable in `content/`) for a template. See [Publish to the market](./market-publish).

```sh
pnpm blacklight create-module chat
cd blacklight-module-chat
pnpm install            # also builds dist/ (the prepare script)
pnpm test
cd ../my-game
pnpm blacklight add ../blacklight-module-chat
```

### `blacklight search [query]`

Without a query, lists every item. The match is case-insensitive on the name, the description and the keywords. The table shows the name, version, kind, tier, platforms (modules) and description.

| Option             | Default                                          | Meaning                                     |
| ------------------ | ------------------------------------------------ | ------------------------------------------- |
| `--registry <url>` | `BLACKLIGHT_REGISTRY`, else the default registry | Registry base URL.                          |
| `--kind <kind>`    | all                                              | `module`, `assets`, `object` or `template`. |
| `--tier <tier>`    | all                                              | `official`, `verified` or `community`.      |
| `--json`           | off                                              | Print the matching `v1/index.json` entries. |

### `blacklight publish [dir]`

Run it in a package folder (default `.`), any kind. It checks the package (name, version, description, license, manifest, see below), that the files named by `exports` (or `main`) exist for a module, and `content/` for the other kinds; then it runs `npm publish --access public`. It prints every problem at once and exits with an error before anything is published. Afterwards it prints the `entries/<name>.json` file to submit for the Verified tier, and the keyword or topic that is enough for the Community tier.

| Option             | Default                                          | Meaning                                                                   |
| ------------------ | ------------------------------------------------ | ------------------------------------------------------------------------- |
| `--dry-run`        | off                                              | Run the checks and print the npm command without running it.              |
| `--github`         | off                                              | GitHub hosting: no npm; print the tag to push and an entry with `github`. |
| `--registry <url>` | `BLACKLIGHT_REGISTRY`, else the default registry | Registry named in the printed instructions.                               |

Publishing on npm needs an npm account (`npm login`); with `--github`, a public repository named in the package's `repository` field.

## Market packages

Every kind is a package with a `blacklight` field; [Publish to the market](./market-publish) describes asset packs, objects and templates. Modules:

A module package is named `blacklight-module-<name>` or `@scope/blacklight-module-<name>`; official modules are `@blacklight/module-<name>`. `<name>` uses lowercase letters, digits and dashes and starts with a letter; it is the key under `modules` in `game.config.ts` and under `game.modules`. The package's license must be MIT-compatible: `MIT`, `ISC`, `BSD-2-Clause`, `BSD-3-Clause`, `Apache-2.0`, `Zlib`, `0BSD` or `CC0-1.0` (an SPDX `OR` expression passes when one side does, an `AND` expression when all parts do).

The manifest is the `blacklight` field of the package's `package.json`:

```json
{
  "name": "blacklight-module-chat",
  "version": "1.0.0",
  "description": "Text chat between players of a room.",
  "license": "MIT",
  "keywords": ["blacklight-module", "chat"],
  "blacklight": {
    "module": "chat",
    "engine": "^1.0.0",
    "platforms": ["web", "desktop", "android", "ios"],
    "permissions": ["network"],
    "dependencies": ["http"],
    "icon": "icon.svg"
  }
}
```

| Field          | Required | Meaning                                                                                                                                                  |
| -------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `module`       | yes      | Module name; must match the package name.                                                                                                                |
| `engine`       | yes      | Semver range of `@blacklight/core` versions the module works with (`^1.0.0`).                                                                            |
| `platforms`    | yes      | Non-empty list of `web`, `desktop`, `android`, `ios`.                                                                                                    |
| `permissions`  | yes      | What the module does, shown before install (`[]` when nothing below applies).                                                                            |
| `dependencies` | no       | Other modules it needs; `blacklight add` installs and configures them too. Each must be listed in the index.                                             |
| `icon`         | no       | Path of its icon image in the package (`.svg`, `.png`, `.jpg` or `.webp`, square, 32 px or more), shown in the VS Code Plugins view; list it in `files`. |
| `preview`      | no       | Path of a screenshot (`.png`, `.jpg` or `.webp`, 16:9), shown by the hub; list it in `files`.                                                            |

| Permission  | Meaning                                                                                  |
| ----------- | ---------------------------------------------------------------------------------------- |
| `network`   | Talks to servers.                                                                        |
| `storage`   | Writes files on the device.                                                              |
| `native`    | Has a native part: Node code in the Electron main process, a Capacitor plugin on mobile. |
| `accounts`  | Handles sign-in tokens.                                                                  |
| `telemetry` | Sends usage or crash data.                                                               |

Permissions are declarations checked by review, not a sandbox: a module runs with the game's rights.

## The index repository

The index is a Git repository with one file per Verified item, and a blocklist:

```
entries/
  chat.json
  pixel-forest.json
  sqlite.json
blocked.json
.github/workflows/validate.yml
README.md
```

```json
{ "name": "chat", "package": "blacklight-module-chat", "repository": "https://github.com/me/chat" }
{ "name": "pixel-forest", "github": "me/blacklight-assets-pixel-forest" }
```

| Field        | Required              | Meaning                                                                              |
| ------------ | --------------------- | ------------------------------------------------------------------------------------ |
| `name`       | yes                   | Item name; equals the file name.                                                     |
| `package`    | `package` or `github` | npm package; its name must carry the item name (`blacklight-<kind>-<name>`).         |
| `github`     | `package` or `github` | `owner/name` of a public repository; its latest semver tag is listed.                |
| `repository` | no                    | Source URL; defaults to the package's `repository` field (or the GitHub repository). |
| `official`   | no                    | Set by the maintainers for items maintained with the engine.                         |

`blocked.json` (`{ "packages": [...], "repos": [...] }`) names npm packages and GitHub repositories that are never listed, in any tier.

`blacklight-registry build --community` adds the Community tier: npm packages found by the keywords `blacklight-module`, `blacklight-assets`, `blacklight-object` and `blacklight-template` (`/-/v1/search`, every page), and public repositories with the `blacklight-plugin` topic (GitHub search API, `GITHUB_TOKEN` raises the rate limit), each read at its latest version (npm `latest`, or the latest semver tag and its `package.json`). They pass the same package checks as Verified entries; those that fail are left out and listed with the reason in `v1/rejected.json`. Names are unique across tiers: a Community item whose name is listed in a higher tier is left out, and between two Community items the one with more npm downloads stays.

A built index adds `tarball` to a module (and to each version) when it is built with `--release-url <folder>`: the official modules then point at the tarballs of that release instead of npm. The engine's release workflow builds the official index this way.

The engine repository keeps the official index and a CI template in `packages/registry/index/`. CI runs `blacklight-registry validate` on every pull request: the file name equals `name`, the package is published (or the repository has a semver tag), its latest version passes the package checks above, its manifest names `name`, no package is listed twice and every dependency has an entry. On `main` and once a day, `blacklight-registry build --community` writes the static API and the workflow deploys it (GitHub Pages in the template). The engine's own index is rebuilt with each release and once a day by `.github/workflows/pages.yml`. New versions of a listed package need no pull request; the daily build picks them up.

```sh
pnpm dlx --package=@blacklight/registry blacklight-registry validate .
pnpm dlx --package=@blacklight/registry blacklight-registry build . --out public
# without npm, from local package folders (a package, or a folder of packages):
blacklight-registry build . --out public --local ../engine/packages/modules
```

## Static API

Two kinds of files, served as they are by any static host (GitHub Pages, an S3 bucket, nginx):

| Path                        | Content                                                                           |
| --------------------------- | --------------------------------------------------------------------------------- |
| `v1/index.json`             | `{ generatedAt, modules: ModuleSummary[] }`, every kind and tier, sorted by name. |
| `v1/modules/<name>.json`    | `ModuleSummary` plus `versions`: the manifest of every published version.         |
| `v1/icons/`, `v1/previews/` | Icons and previews of packages read from disk (`--local`).                        |
| `v1/rejected.json`          | With `--community`: `{ generatedAt, rejected: [{ package or repo, reason }] }`.   |

```json
{
  "name": "sqlite",
  "package": "@blacklight/module-sqlite",
  "version": "1.0.0",
  "description": "Local SQLite databases for Blacklight Engine games…",
  "keywords": ["blacklight", "blacklight-module", "sqlite"],
  "platforms": ["web", "desktop", "android", "ios"],
  "permissions": ["storage", "native"],
  "engine": "^1.0.0",
  "dependencies": [],
  "kind": "module",
  "tier": "official",
  "source": { "type": "npm", "package": "@blacklight/module-sqlite" },
  "official": true,
  "license": "MIT",
  "icon": "icons/sqlite.svg",
  "versions": {
    "1.0.0": {
      "engine": "^1.0.0",
      "platforms": ["web", "desktop", "android", "ios"],
      "permissions": ["storage", "native"],
      "dependencies": []
    }
  }
}
```

`version` is the npm `latest` tag, or the latest semver tag for a GitHub item (`v1.2.0` → `1.2.0`, with `source: { "type": "github", "repo", "ref" }`). Versions whose manifest is invalid are left out of `versions`. `kind` is `module`, `assets`, `object` or `template`; `tier` is `official`, `verified` or `community` (`official: true` is kept for older clients). `icon` and `preview` are relative to `v1/index.json` (copied by the build) or absolute jsDelivr URLs (`https://cdn.jsdelivr.net/npm/<pkg>@<version>/<path>`, `https://cdn.jsdelivr.net/gh/<repo>@<tag>/<path>`); resolve them with `new URL(icon, indexUrl)`. `downloads` is the npm downloads of the last month, when known (Community builds). For asset packs, objects and templates, `platforms`, `permissions` and `dependencies` are empty. Indexes built before 1.8 have no `kind`, `tier` or `source`: read them as npm modules.

## Self-hosting

Copy `packages/registry/index/` into a new repository, adjust the deploy job to your host, and point the CLI at it:

```sh
export BLACKLIGHT_REGISTRY=https://modules.example.com
blacklight search
```

`--registry` on a command overrides the variable. The default registry is the engine's, on GitHub Pages: `https://beedywool.github.io/blacklight-engine/registry`.

## Limits

- The registry lists packages; npm or a GitHub release hosts them. A package removed from npm breaks `blacklight add` for it, whatever the index says.
- Validation checks names, manifests and licenses, not code. Permissions are declarations, not enforced. Community items are not reviewed at all; the blocklist removes abuse after the fact.
- A Community item appears up to a day after it is published (the daily rebuild).
- GitHub items list one version, the latest semver tag; older tags are not offered.
- Copied content belongs to the game: there is no update command. `blacklight remove` then `blacklight add` fetches the latest version; files you changed must be moved first.
- The engine check compares the manifest's `engine` range with the installed `@blacklight/core`; it cannot tell whether a module actually works with that version.
- Offline, `blacklight add` only knows the official modules and installs their latest version without the engine check.
- `game.config.ts` is edited as text; unusual layouts get a printed instruction instead of an edit.
