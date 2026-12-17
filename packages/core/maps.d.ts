// Maps of other editors, imported as they are: `import world from './world.ldtk'`.
declare module '*.ldtk' {
  import type { LdtkProject } from '@blacklight/core';
  const project: LdtkProject;
  export default project;
}
declare module '*.ldtkl' {
  import type { LdtkLevel } from '@blacklight/core';
  const level: LdtkLevel;
  export default level;
}
declare module '*.tmj' {
  import type { TiledMapFile } from '@blacklight/core';
  const map: TiledMapFile;
  export default map;
}
declare module '*.tsj' {
  import type { TiledTileset } from '@blacklight/core';
  const tileset: TiledTileset;
  export default tileset;
}
