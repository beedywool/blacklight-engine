# What's new

What each version added, with a link to the page that explains it. `pnpm blacklight upgrade` moves a game to the latest version ([Command line tools](./tooling#upgrade)), and nothing below changes a game that does not use it. The full list of releases and their files is on [GitHub](https://github.com/beedywool/blacklight-engine/releases).

## 1.10

### New packages

| Package                 | What it gives                                                                                                          | Page                                     |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| `@blacklight/ai`        | Enemies that patrol, chase, flee and search; sight and hearing blocked by walls; groups that surround without stacking | [Enemy AI](./ai)                         |
| `@blacklight/action`    | Hit boxes by animation frame, combos, projectiles, waves, knockback and hit stop                                       | [Action and combat](./action)            |
| `@blacklight/sequencer` | Cutscenes as a file: camera, movement, animation, sound, dialogue and fades on a timeline                              | [Sequences and cutscenes](./sequences)   |
| `@blacklight/skeletal`  | Characters made of bones, with blended animations, skins and aims; reads DragonBones files                             | [Skeletal animation](./skeletal)         |
| `@blacklight/procgen`   | Levels generated from a seed: rooms and corridors, caves, rooms drawn by hand, keys before their locks                 | [Procedural levels](./procedural-levels) |

### In the engine

- **Music that follows the game**: layers by intensity, changes on the beat or the bar, echo and filters by place, music lowered under a voice. [Audio](./audio#music)
- **Replays and clips**: record a game and play it again exactly, with pause, speed and jumps; save a video of the last seconds; attach a replay to a bug report. [Replays and clips](./replays)
- **Matchmaking**: a queue by mode, party, region and skill, on a server you host, tuned for each mode. [Matchmaking](./matchmaking)
- **Speed**: parts of a map that no camera shows are not drawn, images leave memory with the last scene that uses them, compressed images, automatic quality, long path searches spread over several steps. [Performance](./performance)
- **LDtk maps** are read as they are. [Tilemaps](./tilemaps#ldtk)
- **Particle effects as files**, played by name, with curves for size, opacity and color. [Particles](./objects#particles)
- **Color filters** have a strength, and screen shake and impact freezes can be lowered or turned off by the player. [Accessibility](./ui-accessibility#color-filters)
- **Sign-in popups** of the sites you list, in the desktop app. [Production hardening](./security#sign-in-popups)
- **Desktop games start faster**: gamepad support loads after the first frame. [Benchmarks](/benchmarks)

### In VS Code

- [Particle editor](./vscode#particle-editor): sliders and curves with a live preview, fire, smoke, rain, sparks and magic to start from, and an estimate of the cost.
- [Profiler](./vscode#profiler): what each frame takes, slowest first, with recordings to compare.
- [Sequence editor](./vscode#sequence-editor): drag, trim and snap clips while the game follows.
- [Color-blind preview](./vscode#color-blind-preview): see a screen or a scene as a color-blind player does.
- [Skeleton preview](./vscode#skeleton-preview) and [generated levels](./vscode#generated-levels) by seed.
- [Ground height](./tilemap-editor#ground-height) brush for isometric maps.

## 1.9

- **RPG kit**: maps, events and people, party, bag and shops, quests, ready-made screens. [RPG kit](./rpg)
- **Turn-based battles**, in a scene or online, with tactics on a grid. [Turn-based battles](./rpg-battle)
- **Isometric maps** with ground height, depth order and movement. [Isometric maps](./isometric)
- **Water** with swimming, floating bodies and particle fluid. [Water](./water)
- **Lights and shadows**, smooth or in pixel steps, with day and night. [Lights, shadows and day/night](./lights)
- **Localization** with plural messages, fonts by language and right-to-left text. [Localization](./ui-localization)
- **Tile map editor** in VS Code. [Tile map editor](./tilemap-editor)
- **Websites inside the game**, from a list of addresses. [Production hardening](./security#showing-a-website-inside-the-game)

## Older versions

[Version 1.0](/release-notes-1.0) describes the first release. `CHANGELOG.md`, in the repository, has one line for each change since.
