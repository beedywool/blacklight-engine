# Publish to the market

The market lists four kinds of packages: **modules** (code installed as a dependency, see [Modules](./modules)), **asset packs** (files copied into a game's `assets/`), **objects** (object and behavior folders copied into `objects/` and `behaviors/`) and **game templates** (a whole game that `create-blacklight` starts from). This page is for authors: how to make a package of each kind, where to host it, and how it gets listed. Games use the market through `blacklight add`, `blacklight search`, `pnpm create blacklight --template` and the hub ([Module registry](./modules-registry)).

## Start a package

```sh
pnpm blacklight create-module chat                    # module: blacklight-module-chat/
pnpm blacklight create-module forest --kind assets    # asset pack: blacklight-assets-forest/
pnpm blacklight create-module door --kind object      # object: blacklight-object-door/
pnpm blacklight create-module shmup --kind template   # game template: blacklight-template-shmup/
```

Each folder holds a `package.json` with the `blacklight` manifest, the npm keyword of its kind, `files`, an `icon.svg` to replace and a README. The copied kinds keep what they give in `content/`:

| Kind       | `content/` holds                                                                                                 | The game gets                                   |
| ---------- | ---------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| `assets`   | the pack's files, and `CREDITS.md`                                                                               | `assets/<name>/` (the whole `content/` folder)  |
| `object`   | one folder per object (`door/door.object.ts`, its images and `.anim.json`), behaviors in `behaviors/<behavior>/` | `objects/<folder>/` and `behaviors/<behavior>/` |
| `template` | a complete game: `package.json`, `game.config.ts`, `scenes/`, `objects/`, `ui/`, `_gitignore`                    | a new project, made by `create-blacklight`      |

A template's `content/` is a game you can run in place:

```sh
cd blacklight-template-shmup/content
pnpm install
pnpm dev
```

Its engine dependencies are release tarball URLs (or `workspace:*`); `create-blacklight` points them at the release the developer picks, renames the package after the new folder and turns `_gitignore` into `.gitignore` (npm drops dotted ignore files from packages).

Try an asset pack or object in a game before publishing it: `pnpm blacklight add ../blacklight-assets-forest` copies the folder's `content/` and records it, and `pnpm blacklight remove forest` deletes the copy again.

## The manifest

```json
{
  "name": "blacklight-assets-forest",
  "version": "1.0.0",
  "description": "Forest tiles and props, 16x16.",
  "license": "CC-BY-4.0",
  "keywords": ["blacklight-assets", "tiles", "forest"],
  "repository": "https://github.com/me/blacklight-assets-forest",
  "files": ["content", "icon.svg", "preview.png"],
  "blacklight": {
    "assets": "forest",
    "engine": "^1.0.0",
    "icon": "icon.svg",
    "preview": "preview.png"
  }
}
```

| Field                                      | Required | Meaning                                                                                                                                          |
| ------------------------------------------ | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `module`, `assets`, `object` or `template` | one      | The kind and the item's name: lowercase letters, digits and dashes, starting with a letter. The package name must be `blacklight-<kind>-<name>`. |
| `engine`                                   | yes      | Semver range of `@blacklight/core` versions the content works with; `blacklight add` checks it.                                                  |
| `icon`                                     | no       | Square image in the package (`.svg`, `.png`, `.jpg`, `.webp`).                                                                                   |
| `preview`                                  | no       | Screenshot in the package (`.png`, `.jpg`, `.webp`, 16:9), shown by the hub on asset packs and templates.                                        |
| `platforms`, `permissions`, `dependencies` | modules  | See [Module registry](./modules-registry#market-packages); not used by the copied kinds.                                                         |

Licenses: MIT-compatible (`MIT`, `ISC`, `BSD-2-Clause`, `BSD-3-Clause`, `Apache-2.0`, `Zlib`, `0BSD`, `CC0-1.0`) for every kind; asset packs may also use `CC-BY-4.0`, with every author credited in `content/CREDITS.md`, which ends up in the game.

## Check and publish

```sh
pnpm blacklight publish --dry-run   # every check, nothing sent
pnpm blacklight publish             # npm publish --access public
```

`publish` checks the name, version, description, license and manifest; for a module, the built files of `exports`; for the other kinds, that `content/` exists and is in `files`, that `icon` and `preview` exist and are in `files`, `content/CREDITS.md` for a CC-BY-4.0 pack, at least one folder in an object's `content/`, and `content/package.json` and `content/game.config.ts` for a template. It warns when `keywords` lacks the kind's keyword.

Without an npm account, host the package on GitHub: a public repository whose root is the package, with a semver tag per version.

```sh
pnpm blacklight publish --github    # checks, then prints the tag commands
git tag v1.0.0
git push origin v1.0.0
```

The market lists the highest semver tag (`v1.2.0` or `1.2.0`; pre-releases such as `v2.0.0-beta.1` are skipped) and reads `package.json` at that tag. `blacklight add` clones that tag; `create-blacklight --template github:me/blacklight-template-shmup#v1.0.0` works without any listing.

## Get listed

| Tier      | What to do                                                                                                                                                       | When it appears                |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ |
| Community | npm: keep the keyword (`blacklight-module`, `blacklight-assets`, `blacklight-object`, `blacklight-template`). GitHub: add the `blacklight-plugin` topic and tag. | within a day                   |
| Verified  | open a pull request adding the `entries/<name>.json` that `blacklight publish` prints (`package` for npm, `github` for a repository)                             | once merged, at the next build |

Community items carry a "Not reviewed" badge; `blacklight add` and `create-blacklight` ask before using one (`--yes` skips the question). A package that fails a check is not listed; `registry/v1/rejected.json` on the market's site says why:

```sh
curl -s https://beedywool.github.io/blacklight-engine/registry/v1/rejected.json
```

Names are unique across tiers: a name already listed in a higher tier, or by a Community package with more npm downloads, keeps your package out until you rename it. New versions need nothing: the daily build reads them.

## Limits

- The market checks manifests and licenses, not code or files. Verified means a maintainer merged the entry, not an audit of every version.
- Copied content cannot be updated in place: games remove it and add it again, and keep their own changes by hand.
- A GitHub package lists one version, its latest semver tag. Private repositories cannot be listed (`blacklight add github:...` still installs a private module through your own git access).
- There is no unpublish through the market: removing an entry or blocking a package stops new installs, not existing copies.
