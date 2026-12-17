/** Values a property of a map object can take in the tile editor. */
export interface MapPropertyDefinition {
  /** How the value is written in the file. */
  type: 'string' | 'number' | 'boolean';
  /** Value when the property is left out. */
  default: string | number | boolean;
  /** One sentence for the tile editor. */
  description: string;
  /** Accepted values, when the list is closed. */
  values?: readonly string[];
  /**
   * What the text names, so an editor can suggest and check it: a scene, a game object, a script, an
   * item, a shop, a value of `game.state`, or another object of this map (`spawn` of a door: of the
   * map in `to`).
   */
  refers?:
    | 'scene'
    | 'object'
    | 'script'
    | 'item'
    | 'shop'
    | 'state'
    | 'sound'
    | 'spawn'
    | 'area'
    | 'route';
  /** The object does nothing without it. */
  required?: boolean;
}

/** A type of map object {@link startMap} understands. */
export interface MapObjectDefinition {
  /** One sentence for the tile editor. */
  description: string;
  /** Shapes it can be drawn with; the first one is what an editor places by default. */
  shapes: readonly ('point' | 'rectangle' | 'ellipse' | 'polygon' | 'polyline' | 'tile')[];
  /** Its properties. */
  properties: Readonly<Record<string, MapPropertyDefinition>>;
}

/** A type of {@link RPG_MAP_OBJECTS}. */
export type RpgMapObjectType =
  'Spawn' | 'Event' | 'Sign' | 'Chest' | 'Door' | 'Npc' | 'SavePoint' | 'Area' | 'Route';

const text = (description: string, more: Partial<MapPropertyDefinition> = {}) =>
  ({ type: 'string', default: '', description, ...more }) as const;
const amount = (value: number, description: string) =>
  ({ type: 'number', default: value, description }) as const;
const yes = (value: boolean, description: string) =>
  ({ type: 'boolean', default: value, description }) as const;

const VISIBLE = {
  object: text('Game object drawn there. A tile object shows its tile instead.', {
    refers: 'object',
  }),
  if: text('Only there while this value of game.state is set and not false, 0 or empty.', {
    refers: 'state',
  }),
  unless: text('Not there while this value of game.state is set.', { refers: 'state' }),
  range: amount(24, 'Longest gap in px from which the interact action reaches it.'),
} as const;
const FACINGS = [
  '',
  'up',
  'down',
  'left',
  'right',
  'upleft',
  'upright',
  'downleft',
  'downright',
] as const;

/**
 * The object types a map can place without code, with their properties: what `startMap` reads, and
 * what the tile editor of the VS Code extension offers. Every value is a string, a number or a
 * boolean of the object's `properties`.
 *
 * @example
 * ```ts
 * import { RPG_MAP_OBJECTS } from '@blacklight/rpg';
 *
 * Object.keys(RPG_MAP_OBJECTS.Chest.properties); // ['item', 'count', 'money', …]
 * ```
 */
export const RPG_MAP_OBJECTS: Readonly<Record<RpgMapObjectType, MapObjectDefinition>> = {
  Spawn: {
    description: 'Where the hero can arrive. The one named "start" is the default.',
    shapes: ['point'],
    properties: {
      facing: text('Way the hero looks on arrival; empty keeps the way it walked.', {
        values: FACINGS,
      }),
    },
  },
  Event: {
    description: 'Runs a script of the game.',
    shapes: ['rectangle', 'point', 'tile', 'ellipse', 'polygon'],
    properties: {
      script: text('Name of the script to run.', { refers: 'script', required: true }),
      trigger: {
        type: 'string',
        default: 'interact',
        values: ['interact', 'touch', 'auto', 'parallel'],
        description:
          'interact: the action in front of it. touch: the hero walks in. auto: as soon as it is there, the hero waits. parallel: the same, the hero stays free.',
      },
      once: yes(false, 'Runs once in the whole game.'),
      solid: yes(false, 'Blocks the way.'),
      ...VISIBLE,
    },
  },
  Sign: {
    description: 'Shows a text.',
    shapes: ['tile', 'rectangle', 'point'],
    properties: {
      text: text('The text, or its translation key.', { required: true }),
      speaker: text('Name plate over the text, or its translation key.'),
      solid: yes(true, 'Blocks the way.'),
      ...VISIBLE,
    },
  },
  Chest: {
    description: 'Gives what it holds once, and stays open.',
    shapes: ['tile', 'rectangle', 'point'],
    properties: {
      item: text('Item it holds.', { refers: 'item' }),
      count: amount(1, 'How many of the item.'),
      money: amount(0, 'Money it holds.'),
      openTile: amount(0, 'Tile shown once open, for a tile object, numbered as in the layers.'),
      openAnimation: text('Animation its object plays once open ("open" by default).'),
      solid: yes(true, 'Blocks the way.'),
      ...VISIBLE,
    },
  },
  Door: {
    description: 'Takes the hero to another map, or elsewhere in this one.',
    shapes: ['rectangle', 'point', 'tile', 'polygon'],
    properties: {
      to: text('Scene of the other map; empty stays in this one.', { refers: 'scene' }),
      spawn: text('Spawn it arrives at; empty for the default one.', { refers: 'spawn' }),
      trigger: {
        type: 'string',
        default: 'touch',
        values: ['touch', 'interact'],
        description: 'touch: the hero walks in. interact: the action in front of it.',
      },
      key: text('Item that unlocks it. Locked, it blocks the way and answers the action.', {
        refers: 'item',
      }),
      takeKey: yes(false, 'The key is used up.'),
      text: text('Said when it is locked, or its translation key.'),
      transition: text('Scene transition ("fade" by default, "none" for none).'),
      sound: text('Sound played when going through.', { refers: 'sound' }),
      ...VISIBLE,
    },
  },
  Npc: {
    description: 'Someone to talk to, who can walk.',
    shapes: ['point', 'tile', 'rectangle'],
    properties: {
      script: text('Script run when spoken to; wins over `shop` and `text`.', {
        refers: 'script',
      }),
      shop: text('Shop opened when spoken to, after `text`.', { refers: 'shop' }),
      text: text('What it says, or its translation key.'),
      speaker: text('Its name, or its translation key.'),
      portrait: text('Portrait shown with its lines: "<character> <expression>".'),
      facing: {
        type: 'string',
        default: 'down',
        values: FACINGS.filter(Boolean),
        description: 'Way it looks at first.',
      },
      movement: {
        type: 'string',
        default: 'none',
        values: ['none', 'wander', 'route'],
        description: 'Stays there, walks around, or follows a route.',
      },
      area: text('Name of the Area it wanders in; empty for `radius`.', { refers: 'area' }),
      radius: amount(3, 'Cells it wanders away from its place.'),
      route: text('Name of the Route it follows.', { refers: 'route' }),
      loop: {
        type: 'string',
        default: 'loop',
        values: ['loop', 'back-and-forth', 'once'],
        description: 'What it does at the end of the route.',
      },
      speed: amount(2, 'Cells per second.'),
      pause: amount(1000, 'Longest rest between two walks, in ms.'),
      facePlayer: yes(true, 'Turns to the hero when spoken to.'),
      solid: yes(true, 'Blocks the way.'),
      ...VISIBLE,
    },
  },
  SavePoint: {
    description: 'Opens the save screen.',
    shapes: ['tile', 'rectangle', 'point'],
    properties: {
      heal: yes(false, 'Restores the party first.'),
      solid: yes(true, 'Blocks the way.'),
      ...VISIBLE,
    },
  },
  Area: {
    description: 'An area an Npc wanders in.',
    shapes: ['rectangle', 'polygon', 'ellipse'],
    properties: {},
  },
  Route: {
    description: 'The way an Npc walks, corner by corner.',
    shapes: ['polyline', 'polygon'],
    properties: {},
  },
};
