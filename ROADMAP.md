# Roadmap: after 1.8

The additions the owner picked on 2026-12-15, where each one goes in the engine, and the rules for building them. The owner said go on 2026-12-16; progress is in `PROGRESS.md`. `SPEC.md` stays the 1.0 contract; this file is the plan for the versions after it, and the new requirement IDs below are tracked in `PROGRESS.md` like the old ones.

## What was picked

| Addition               | IDs       | Where                                        |
| ---------------------- | --------- | -------------------------------------------- |
| RPG kit and template   | RPG-01…08 | `@blacklight/rpg`, `templates/rpg`           |
| Turn-based combat      | BTL-01…09 | `@blacklight/rpg` (`/battle` entry)          |
| Isometric maps         | ISO-01…06 | `@blacklight/core`                           |
| Water and physics      | WTR-01…05 | `@blacklight/core` and `@blacklight/physics` |
| Tile editor in VS Code | TIL-01…05 | `packages/vscode`, format in core            |
| 2D lights              | LGT-01…05 | `@blacklight/lights` (new package)           |
| Quests and journal     | QST-01…04 | `@blacklight/rpg`                            |
| Localisation, the gaps | LOC-01…04 | `@blacklight/ui` (exists)                    | Localisation gaps only; the RPG and battle screens are Vue components in `@blacklight/rpg/ui` | `@blacklight/ui` stays free of genre code. |

Combat style: both face-to-face (Persona, Final Fantasy) and tactics on a grid (Fire Emblem, Advance Wars), on one shared core.

## Core or package: the rule

`@blacklight/core` gets what several genres need and what changes how existing core features work; a package gets what one genre needs or what costs size or GPU time a game may not want. Registry modules (`game.modules.x`, `blacklight add`) are for services with configuration (storage, accounts, network); gameplay kits are engine packages like `@blacklight/ui` and `@blacklight/three`: classes you import, released with the engine at the same version.

Core keeps its size budget: under 150 KB gzip without Pixi, Vue and Three (`packages/cli/test/core-size.spec.ts`, 59.6 KB at 1.6). Every core addition below is small and tree-shakable; the test stays the gate.

### Goes into core

| What                                                                                                                                                           | Why core                                                                                                                                                                                             |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Depth sorting per layer** (`sort: 'y'` or a function on a layer)                                                                                             | Any top-down game needs a character to walk behind a tree: RPG, isometric, a farming game. Layers live in core (`scene.ts`, sortable Pixi containers already).                                       |
| **Isometric projection** for `TilemapLayer`, the `grid` behavior, pointer picking and the camera, plus screen ↔ cell conversion                                | Iso is a projection of features that are in core already; a separate package would have to fork the tilemap, the grid movement and the A* pathfinding.                                               |
| **Tiled import of iso and multi-layer maps, object layers**                                                                                                    | The Tiled reader is in core (`objects/tilemap.ts`); object layers are what map events are placed with.                                                                                               |
| **Persistent game state** (`game.state`: typed switches, variables, counters, saved with the save system)                                                      | Quests, RPG events, dialogue conditions and achievements all read and write the same flags; the save system is core. A typed store with change events, serialized in the save file and in snapshots. |
| **Interaction and trigger zones** (an `interactable` behavior: facing + the `interact` action fires an event; region triggers on enter/leave/stay)             | Doors, chests, signs, checkpoints, cutscene triggers exist in every genre, not only RPGs. Built on the collision world in core.                                                                      |
| **Water zones for the built-in movement** (buoyancy, drag, current; `inWater` state and enter/leave events; the platformer and eight-direction behaviors swim) | The platformer and movement behaviors are core; swimming changes how they move, so it cannot live outside them.                                                                                      |

### Goes into packages

| Package                                | What                                                                                                                                                                                                                                             | Why not core                                                                                               |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------- |
| `@blacklight/rpg` (new)                | Map events on top of core triggers (NPC, chest, door to another map, scripted sequences), inventory, items and equipment, party and stats, message box with portrait, shop, quests and journal, and the battle system (`@blacklight/rpg/battle`) | Genre code: most games never use it. One package so items, stats, quests and battles share one data model. |
| `@blacklight/physics` (exists, Rapier) | Buoyancy for Rapier bodies, an animated water surface (springs, waves, splashes), an optional particle fluid                                                                                                                                     | Depends on Rapier or costs CPU; the surface is a visual effect most games skip.                            |
| `@blacklight/lights` (new)             | Point, spot and ambient lights, shadow casters from hitboxes and tiles, day/night tint, normal-mapped sprites                                                                                                                                    | Needs a render pass and shaders; GPU cost a game opts into.                                                |
| `@blacklight/ui` (exists)              | RPG windows as Vue components (message box, shop, party, battle menus), localisation gaps                                                                                                                                                        | Screens are Vue; the UI layer is optional in core's design.                                                |
| `packages/vscode`                      | Tile editor, missing-translation report                                                                                                                                                                                                          | Tooling.                                                                                                   |

## The additions

### RPG kit and template (RPG)

- **RPG-01 Map events**: `Event` objects placed in a map (Tiled object layer or the tile editor) with a trigger (interact, touch, auto, parallel) and an async script: `say`, `choose`, `give`, `take`, `setFlag`, `goto(map, x, y)`, `move`, `wait`, `fade`, `playSound`, `startBattle`, `if(flag)`. Scripts are TypeScript async functions with typed helpers, not a visual or text scripting language (CLAUDE.md: no visual scripting).
- **RPG-02 Doors and map changes**: a door event changes map with a transition and places the player at the target spawn; the map keeps its event states (`game.state`).
- **RPG-03 Items and inventory**: typed item definitions (`defineItems`), stacks, key items, use effects, equipment slots; saved.
- **RPG-04 Party and stats**: members, levels and experience curves, stats with modifiers from equipment and statuses; saved.
- **RPG-05 Message box**: portrait, name plate, typewriter, choices, Ink stories as scripts (reusing `Dialogue`), gamepad and touch.
- **RPG-06 Shop and menus**: buy/sell, party, items, equipment, save screen; Persona-style by default, themeable.
- **RPG-07 NPC behaviors**: wander in an area, face the player when spoken to, follow a route; on top of core `grid` movement.
- **RPG-08 Template `templates/rpg`**: two towns, a dungeon, five NPCs, a shop, a quest, two battle types; CC0 placeholder art made for it; builds for every target like the other templates.

### Turn-based combat (BTL)

- **BTL-01 Data-driven core**: the battle is a pure state machine over plain data (`BattleState`, `Action`, `Effect`), deterministic (core `dmath`, seeded `random`), no rendering, no timers. Tested without a screen; a battle log replays exactly; it can run under `@blacklight/net` rollback.
- **BTL-02 Turn order**: speed order, or an ATB-style gauge as a turn-order strategy.
- **BTL-03 Actions**: attack, skills (cost, element, target rule), items, guard, flee; typed definitions.
- **BTL-04 Statuses and elements**: poison, stun, buffs and debuffs with durations; weaknesses and resistances (Persona's "one more" as an option).
- **BTL-05 Enemy AI**: weighted action tables with conditions; replaceable by a function.
- **BTL-06 Face-to-face view**: party and enemies on screen, Persona-style command menu, targeting with gamepad, pointer and touch, damage numbers, victory screen with rewards.
- **BTL-07 Grid tactics view**: units on a tile map, move range and attack range from core pathfinding, terrain costs and bonuses, phase per side.
- **BTL-08 Both views on the same core**: the same skills, statuses and AI in both; one docs page per view, one live example each.
- **BTL-09 Online duels**: two players fight over `@blacklight/net` and the relay; both clients reach the same state; a disconnect ends the battle cleanly.

### Isometric (ISO)

- **ISO-01** `TilemapLayer` with `projection: 'isometric' | 'staggered'` and per-tile height.
- **ISO-02** `screenToCell` / `cellToScreen` on the layer; pointer picking of cells, with heights.
- **ISO-03** Depth sorting of objects and tall tiles (core layer sorting, iso key).
- **ISO-04** `grid` behavior and A* on iso maps (same API, the projection decides the drawing).
- **ISO-05** Tiled iso and staggered maps imported.
- **ISO-06** An isometric example scene in the docs and in the 2D-with-3D or RPG template.

### Water and physics (WTR)

- **WTR-01 Core water zones**: buoyancy, drag, current; `inWater` events; swimming in the platformer and eight-direction behaviors (swim speed, surface jump).
- **WTR-02 Rapier buoyancy** in `@blacklight/physics`: bodies float by their submerged area.
- **WTR-03 Water surface**: a surface of springs drawn as a mesh; objects that enter make waves and splash particles; tunable stiffness, spread, colours from the game's palette.
- **WTR-04 Particle fluid** (optional, opt-in): small particle-based fluid for puzzles, with a hard cap on particles and a fallback when the device is slow.
- **WTR-05** Docs page with live examples; benchmark entry in `docs/benchmarks.md` (fps with the surface and the fluid on the reference machines).

### Tile editor in VS Code (TIL)

- **TIL-01** Paint, erase, fill, rectangle and line on `.tilemap.json`, several layers, from a tileset picker.
- **TIL-02** Auto-tiling (terrain rules: 47-tile blob and Wang sets).
- **TIL-03** Solid, one-way and slope flags per tile; animated tiles.
- **TIL-04** Object layer: place events, spawns, doors and triggers with typed properties (the RPG-01 events).
- **TIL-05** Orthogonal and isometric; the running game updates live like the scene editor. Webview follows the kit rules like the other panels.

### 2D lights (LGT)

- **LGT-01** Point, spot and ambient lights as objects; colour, radius, intensity, flicker.
- **LGT-02** Shadows from hitboxes and solid tiles.
- **LGT-03** Day/night tint over time, per scene.
- **LGT-04** Normal-mapped sprites (optional per sprite).
- **LGT-05** Budget: a light count limit per device class, benchmark entry, a fallback without shadows on weak GPUs.

### Quests and journal (QST)

- **QST-01** Typed quest definitions with steps, conditions on `game.state`, rewards.
- **QST-02** Events and script helpers: `startQuest`, `advance`, `complete`, `fail`.
- **QST-03** Journal screen (active, done, failed) in `@blacklight/ui`, gamepad navigable.
- **QST-04** Saved with the game; achievements can listen to quest events.

### Localisation gaps (LOC)

Most of it exists (`locales/<lang>.json`, `t()`, plural forms, right-to-left text, one Ink story per language, CJK fonts). First audit what is left, then:

- **LOC-01** In-world text (`Text` objects in scenes, not only Vue) reads translation keys and changes with the language.
- **LOC-02** `blacklight i18n check`: missing, unused and mismatched keys between languages, and Ink stories whose knots or choices differ between languages.
- **LOC-03** VS Code: missing-key diagnostics, completion of keys, a side-by-side translation table.
- **LOC-04** Per-language font sets and the subset build for each language.

## Order of work

Core first, alone, because every package builds on it: depth sorting, `game.state`, interaction and trigger zones, water zones, the iso projection, the Tiled reader. One agent, one series of small commits, each with its tests; `DECISIONS.md` records the core API before the others start.

Then in parallel, one sub-agent per row, each owning its packages: `@blacklight/rpg` (RPG + QST), battle (`@blacklight/rpg/battle`; it agrees the data model with the RPG agent through `DECISIONS.md`), `@blacklight/physics` (WTR-02…04), `@blacklight/lights`, the tile editor, localisation. Last, the RPG template, which uses all of them, and the docs pages.

Each gate is automated, like the 1.0 phases:

| Gate         | Check                                                                                                                              |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------- |
| Core         | unit tests for each addition; core size test under budget; `pnpm api:check` additive only                                          |
| RPG          | Playwright: the RPG template played by simulated input from the first town to the end of the quest, a battle won, saved and loaded |
| Battle       | the battle core replays a recorded log to the same state on V8 and JavaScriptCore; both views screenshot-tested                    |
| Iso          | screenshot tests of an iso map with objects behind walls; picking tests with heights                                               |
| Water        | screenshot tests of the surface after a splash at a fixed step; buoyancy unit tests; benchmark within budget                       |
| Tile editor  | VS Code integration tests per TIL item, under Xvfb                                                                                 |
| Lights       | screenshot tests with shadows; benchmark within budget; fallback path tested                                                       |
| Localisation | `blacklight i18n check` fixtures that must fail and pass; VS Code tests                                                            |

## Rules for this work

From `CLAUDE.md` (they all still apply):

- Never mark a requirement done without a test; `PROGRESS.md` gets one line per ID with its test.
- Every open choice gets one line in `DECISIONS.md` (`date · topic · choice · why`).
- What cannot be checked automatically gets exact steps in `MANUAL_TESTS.md`.
- No reduced scope: when something turns out impossible, the closest behaviour, documented under the docs' Limits and in `DECISIONS.md`.
- No GSAP, no visual scripting, no `nodeIntegration`, no keys in source, no Fusion-style conventions (numeric directions, A–Z values, numbered animations), no auto-update, no monetization, no modding.
- TypeScript strict, ESM, no `any` in public types, no default exports in engine packages, TSDoc with an example on every public symbol, error messages that say what went wrong and how to fix it.
- Typed names everywhere: items, skills, quests, events, maps, flags are typed from the project (`.blacklight/types.d.ts`), like animations and scenes.
- Every dependency pinned, its licence checked against `SPEC.md` §9 and listed in `THIRD_PARTY_LICENSES.md`.
- Docs in the house style: English, direct, dense paragraphs, exact commands in `sh` blocks, a Limits section, no marketing words, no "simply" or "just". Every new feature gets a docs page with a live example.

How the work is run (owner's instructions in this project):

- Nothing ever opens a visible window on the owner's screen: browsers headless; Electron, Tauri and VS Code only through `~/.local/hub-sysroot/hidden-display <command>`, which starts Xvfb and hides the real Wayland and X sockets. Setting `DISPLAY` is not enough: Electron finds the Wayland session by itself. No `xdg-open`.
- No sudo on the owner's machine: system libraries go to a user folder (`~/.local/hub-sysroot` holds WebKitGTK and Xvfb).
- Node 24 (`~/.nvm/versions/node/v24.22.3/bin`); the default Node 20 is too old.
- The owner commits, pushes and tags; the assistant gives one-line commands to copy. No Claude or AI credit in commits, tags, pull requests or release notes.
- Public API changes stay additive within a major version: `node scripts/api-check.mjs --update`, then the diff only adds lines.
- UI (hub, VS Code webviews, docs, RPG windows) follows the beedywool kit rules and the BlackLight theme: monochrome seed, CSS roles only, no browser controls, no title tooltips, 28 px cards, 12 px inner shapes, 360 px phone width works. Screenshots at 360 and 1200 px are looked at before a change is called done.
- Sub-agents get a written contract when they share a format, stay inside the packages they own, use unique temporary file names in the scratchpad, and report test counts and what is not done. The coordinator verifies their work before it is called done.
- The owner writes in French; the assistant answers in French, short, plain.

## Design answers

Owner, 2026-12-16:

- **Battle view**: both, one option per game: the party on screen (Final Fantasy, Persona 5) or first person (Dragon Quest).
- **Online battles**: in scope now, two-player duels through the existing relay (BTL-09).
- **Lights**: both looks, one option per scene: smooth gradients with soft shadows, or hard steps for pixel art.
- **Particle fluid**: yes, optional and off by default, with a particle cap (WTR-04).

Defaults taken without asking:

- **RPG view**: top-down. Interaction and triggers are in core and work in a side view too.
- **RPG events**: TypeScript async scripts. Events placed on a map carry data (kind, properties, script name), so signs, chests and doors need no code.

# After 1.9

Picked by the owner on 2026-12-16. Started the same day at the owner's request, all in parallel, in a separate copy of the repository (`../blacklight-engine-next`) so that 1.9 can be released on its own; merged here after 1.9. The core-or-package rule and the working rules above apply unchanged. Package names and the split below are proposals until the design questions at the end are answered.

| Addition              | IDs       | Where (proposed)                                                     |
| --------------------- | --------- | -------------------------------------------------------------------- |
| Profiler              | PRO-01…04 | hooks in core (development only), panel in `packages/vscode`         |
| Optimisations         | OPT-01…10 | core, `@blacklight/net`, `packages/cli`, `packages/native`           |
| Enemy AI              | AI-01…05  | `@blacklight/ai` (new), on core pathfinding                          |
| Adaptive audio        | AUD-01…04 | `@blacklight/core` (`audio.ts`)                                      |
| Cutscene sequencer    | SEQ-01…06 | player in `@blacklight/sequencer` (new), editor in `packages/vscode` |
| Action kit            | ACT-01…05 | `@blacklight/action` (new)                                           |
| Procedural levels     | GEN-01…04 | `@blacklight/procgen` (new)                                          |
| Online matchmaking    | MM-01…04  | `@blacklight/net` and `servers/`                                     |
| 2D skeletal animation | SKL-01…04 | `@blacklight/skeletal` (new)                                         |
| Particle editor       | PE-01…03  | `packages/vscode`, existing particle format in core                  |
| Colour-blind modes    | CB-01…03  | setting in core, control in `@blacklight/ui`                         |
| Replays and clips     | REP-01…04 | recorder in core, clip export in a package                           |
| Map tools             | MAP-01…02 | LDtk reader in core, height brush in `packages/vscode`               |

### Profiler (PRO)

- **PRO-01** Time per frame split by scene, object class, behavior, effect and render pass; nothing of it remains in a release build.
- **PRO-02** VS Code panel: live frame graph, the slowest entries first, a click opens the source.
- **PRO-03** Record a session, save it, compare two recordings.
- **PRO-04** Warnings that name the cause and the fix: too many lights, a tile map redrawn every frame, objects never destroyed.

### Optimisations (OPT)

Found by reading the code on 2026-12-16; no gain has been measured yet. Each item is measured before and after with the stress tests of OPT-01, and dropped (with a line in `DECISIONS.md`) when it shows no gain. Game results stay identical: same update order, same contacts, same paths, same checksums under rollback.

- **OPT-01** Stress tests next to the 300-sprite benchmark: 2,000 objects, a very large map, an 8-player online match.
- **OPT-02** Culling: objects outside every camera are not drawn. Their logic still runs.
- **OPT-03** Images a scene no longer needs are freed when it is left, unless another scene or a preload holds them.
- **OPT-04** Compressed textures (KTX2) for 2D images and atlases, made by the release build, with the normal image as fallback. The transcoder must run under the release CSP (see `docs/guide/security.md`).
- **OPT-05** Indexes for finding objects by id and by type, in place of a scan of the whole list.
- **OPT-06** Collision contacts reuse their maps between steps, to create less garbage.
- **OPT-07** Rollback snapshots that save only what changed since the previous one.
- **OPT-08** Pathfinding with numeric cell keys, and a search that can be spread over several steps. The exploration order does not change: online games depend on it.
- **OPT-09** Desktop start: gamepad support (about 250 ms of the start in `docs/benchmarks.md`) loads after the window opens.
- **OPT-10** Automatic quality, on by choice: resolution, lights and particles go down when the frame rate drops, and back up with a delay. Display only, never the game logic.

### Enemy AI (AI)

- **AI-01** Typed state machines in TypeScript, with enter, update and leave.
- **AI-02** Ready-made states: patrol, chase, attack, flee, search, return.
- **AI-03** Sight (cone, distance, blocked by walls) and hearing.
- **AI-04** Group movement: separation, formation, surrounding a target without stacking.
- **AI-05** Debug overlay: current state, sight cone, path. Deterministic, so it runs under rollback.

### Adaptive audio (AUD)

- **AUD-01** Music layers in sync, faded in and out by intensity.
- **AUD-02** Changes between tracks on the beat or the bar.
- **AUD-03** Reverb and filters by zone.
- **AUD-04** Music lowered under dialogue and chosen sounds.

### Cutscene sequencer (SEQ)

- **SEQ-01** A `.sequence.json` file: tracks of keys and clips over time, typed and checked like the other project files.
- **SEQ-02** Tracks: camera, object movement and properties, animation, sound and music, dialogue, fades, lights.
- **SEQ-03** Player: `await` a sequence from a script, pause, skip, resume; skipping leaves the same final state as watching.
- **SEQ-04** Visual editor in the VS Code extension (asked for by the owner): a timeline with tracks to drag, trim, snap and zoom, keys with easing curves, undo.
- **SEQ-05** Live preview: scrubbing the timeline moves the running game or the scene preview, which never leaves its scene.
- **SEQ-06** Markers that call a named TypeScript function. The editor arranges data in time and has no conditions, variables or logic nodes: visual scripting stays rejected.

### Action kit (ACT)

- **ACT-01** Hitboxes and hurtboxes tied to animation frames, teams, invincibility time.
- **ACT-02** Combos with input buffering and cancel windows.
- **ACT-03** Projectiles with pooling: straight, homing, arc, patterns.
- **ACT-04** Waves and spawners as typed data.
- **ACT-05** Hit stop, knockback and camera shake, adjustable or off for accessibility.

### Procedural levels (GEN)

- **GEN-01** Seeded and deterministic: the same seed gives the same level on every platform.
- **GEN-02** Generators: rooms and corridors, caves, hand-made rooms joined together.
- **GEN-03** Output is a normal tile map with objects, so terrains, lights and pathfinding work on it.
- **GEN-04** Guarantees: every room reachable, keys before their doors; a preview by seed in VS Code.

### Online matchmaking (MM)

- **MM-01** A queue by game mode, party size and region, ending in a relay lobby.
- **MM-02** Skill rating that widens its range with waiting time.
- **MM-03** A server the game's owner hosts, like the relay, with limits against abuse and no personal data beyond the player id.
- **MM-04** Cancel, time-out, a player who leaves before the start, and a waiting screen component.
- **MM-05** Finely tunable by the game's developer, per game mode (asked for by the owner): widening over time, weights, teams, parties, roles, latency, rating and penalties as typed configuration with presets; match rule and rating replaceable by functions; a simulator that reports waiting times and match quality for a configuration; a game without configuration still works.

### 2D skeletal animation (SKL)

- **SKL-01** Bones, slots, skins and mesh deformation, drawn by Pixi.
- **SKL-02** Same API as sprite animations (`play`, events, typed names), with blending between animations.
- **SKL-03** Import from an existing editor's format. Its licence is checked against `SPEC.md` §9 first; Spine's runtime needs a paid licence, so an open format comes first.
- **SKL-04** Attachments, bones that aim at a target, preview in VS Code.

### Particle editor (PE)

- **PE-01** Edit an effect in VS Code with sliders, colour and size curves, and a live preview.
- **PE-02** Saved as data and updated live in the running game.
- **PE-03** Starting presets: fire, smoke, rain, sparks, magic; a cost indicator.

### Colour-blind modes (CB)

- **CB-01** Correction filters for protanopia, deuteranopia and tritanopia, with strength, saved in the settings.
- **CB-02** A simulation mode in VS Code, to see the game as a player does.
- **CB-03** Docs: do not rely on colour alone, with examples using shapes and icons.

### Replays and clips (REP)

- **REP-01** Record the seed and inputs, replay to the same state; a version mismatch is refused with a clear message.
- **REP-02** Replay controls: pause, speed, jump to a time.
- **REP-03** Video clip of the last seconds, saved only when the player asks, where the platform can encode it.
- **REP-04** Attach a replay to a bug report, with the player's consent.

### Map tools (MAP)

- **MAP-01** LDtk import: layers, auto-tiles, entities, several levels.
- **MAP-02** Height brush for isometric maps in the tile editor: raise, lower, level.

## Order of work after 1.9

In progress: Performance, Online, Gameplay and Sequencer, in parallel, each owning its files. Paused on 2026-12-16 at the owner's request, to save tokens: Media, Levels, Skeletal and Tools; they restart when the owner says so.

| Agent       | Work                                                      |
| ----------- | --------------------------------------------------------- |
| Performance | OPT-01, 02, 03, 05, 06, 08, 10; PRO-01 and PRO-04 in core |
| Online      | MM, OPT-07, REP                                           |
| Media       | AUD, CB-01 and CB-03, OPT-04, OPT-09                      |
| Gameplay    | AI, ACT                                                   |
| Levels      | GEN, MAP                                                  |
| Skeletal    | SKL                                                       |
| Sequencer   | SEQ, player and VS Code editor                            |
| Tools       | PRO-02, PRO-03, PE, CB-02 in VS Code                      |

The coordinator then merges, runs the whole test suite and the benchmarks alone on a quiet machine, and looks at the screenshots.

## Answers taken for after 1.9

The owner asked for speed without losing quality, so these defaults were taken; each can be changed.

- **Skeletal format**: a documented format of the engine's own, plus an importer for DragonBones JSON if its licence passes `SPEC.md` §9. Spine is left out: its runtime needs a paid licence.
- **Matchmaking**: shipped as a server each game hosts itself, next to the relay.
- **Release**: one version, 1.10.

# Ideas for later

Nothing here is planned or started. Each idea needs the owner's go and a feasibility test first.

## Consoles and dual screens

The owner's idea, 2026-12-17: export to Nintendo 3DS, Wii U (with the GamePad) and Switch, dual-screen support in general, and a port to other consoles that is as close to automatic as possible. The notes below are a first opinion, to be checked before any work.

**What makes it hard.** A Blacklight game runs in a browser engine: JavaScript with a fast compiler, WebGL through Pixi, and Vue screens made of HTML and CSS. These consoles give a game no such browser. A port needs a second runtime with the same API: a small JavaScript engine (QuickJS or similar, interpreted, so much slower), a renderer on the console's own graphics library, its audio and input, and a replacement for the HTML screens. The screens are the largest part: a subset of the Vue components drawn without HTML.

**In order of what it would bring for the work:**

1. **Dual screen** (`game.screens`, a scene or a Vue screen on each, touch on either). Useful without any console: a second window on a PC, a phone as a second screen, dual-screen handhelds. It is also the API that 3DS and Wii U would need. Feasible in the present engine.
2. **The portable part**: keep game logic free of browser APIs, with a lint rule and a "console profile" that says what in a game would not port; then a headless run of the game logic in QuickJS to measure speed. Cheap, and it answers whether the rest is worth it.
3. **Switch**: the strongest of the three consoles. An official release needs Nintendo's approval as a developer, and the code that uses its SDK is confidential, so it would live in a private repository, outside this one. A homebrew build needs no approval but cannot be sold and runs only on modified consoles.
4. **Wii U**: homebrew only, its shop is closed. The GamePad is a second screen with touch, so it builds on step 1.
5. **3DS**: homebrew only, its shop is closed. Very little memory and a slow processor: small 2D games at most, with their own reduced assets. The least certain.
6. **Xbox and PlayStation**: also behind developer programs. To study when there is a game to release.

**Fully automatic ports** are realistic for the logic, the scenes, sprites, maps and sounds. Vue screens, 3D, shaders and Rapier physics would need a console version or a fallback.

**First step when it restarts:** steps 1 and 2 only, then decide with the measurements.
