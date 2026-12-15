# Blacklight market index

The list of items that `blacklight add`, `blacklight search`, `create-blacklight --template` and the hub know: modules, asset packs, objects and game templates. CI checks every pull request and builds the static API (`v1/index.json`, `v1/modules/<name>.json`, icons and previews), which the engine's Pages site serves under `registry/`. Packages stay on npm or GitHub: this repository never hosts them.

## Tiers

| Tier        | How an item gets there                                                                                                                                                                                                             | Shown as                                    |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| `official`  | an entry with `"official": true`, set by the maintainers                                                                                                                                                                           | official badge                              |
| `verified`  | an entry file `entries/<name>.json`, merged by the maintainer once CI passes                                                                                                                                                       | listed                                      |
| `community` | found by the daily build: npm packages with the `blacklight-module`, `blacklight-assets`, `blacklight-object` or `blacklight-template` keyword, and public GitHub repositories with the `blacklight-plugin` topic and a semver tag | "Not reviewed"; `blacklight add` asks first |

Names are unique across tiers: when a Community item has the name of a listed item, the listed item wins and the Community item is left out. Community packages that fail the checks are left out too; `v1/rejected.json` says why, for their authors.

## Add a Verified item

1. Publish the package: on npm as `blacklight-<kind>-<name>` (or `@scope/blacklight-<kind>-<name>`), or as a public GitHub repository with a `v1.2.0`-style tag. `blacklight publish` (`--github` for GitHub) checks it first and prints the entry. The `blacklight` field of its `package.json` declares the kind:

   ```json
   "blacklight": { "module": "chat", "engine": "^1.0.0", "platforms": ["web", "desktop", "android", "ios"], "permissions": ["network"] }
   "blacklight": { "assets": "pixel-forest", "engine": "^1.0.0", "preview": "preview.png" }
   "blacklight": { "object": "door", "engine": "^1.0.0" }
   "blacklight": { "template": "shmup", "engine": "^1.0.0", "preview": "preview.png" }
   ```

2. Open a pull request that adds `entries/<name>.json`, with `package` (npm) or `github` (a repository):

   ```json
   { "name": "chat", "package": "blacklight-module-chat", "repository": "https://github.com/me/blacklight-module-chat" }
   { "name": "pixel-forest", "github": "me/blacklight-assets-pixel-forest" }
   ```

3. CI runs `blacklight-registry validate`: the file name equals `name`, the package exists (npm) or the repository has a semver tag with a `package.json` (GitHub), its manifest declares `name`, its license is MIT-compatible (CC-BY-4.0 is also accepted for asset packs), and every module it depends on has an entry. Fix what it lists and push again.

New versions need no pull request: the next build (on each release and once a day) reads them from npm, or the latest semver tag from GitHub.

## Block an item

`blocked.json` lists npm package names and GitHub repositories that are never listed, in any tier:

```json
{ "packages": ["blacklight-assets-spam"], "repos": ["someone/spam"] }
```

## Check locally

```sh
npx -p @blacklight/registry blacklight-registry validate .
npx -p @blacklight/registry blacklight-registry build . --out public
GITHUB_TOKEN=... npx -p @blacklight/registry blacklight-registry build . --out public --community
```

`public/` is the folder to serve. Any static host works; clients read `v1/index.json` and `v1/modules/<name>.json`.

## Limits

- The index checks manifests, names and licenses, not code or files. Community items are not reviewed at all.
- GitHub items list the latest semver tag only (`versions` holds that one version); npm items list every valid version.
- `official: true` is set by the maintainers only.
- Removing or blocking an item does not unpublish it; games that installed or copied it keep their copy.
- The GitHub topic search returns at most 1000 repositories, and the npm search at most 5000 packages per keyword.
