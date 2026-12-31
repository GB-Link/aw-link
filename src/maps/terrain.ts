/**
 * What a map's tiles stand for. Both games number their tiles alike: a tile is one picture of a terrain, so the many
 * shapes of a coast or a road are tiles of their own.
 */
import {GameVariant} from '../emulator/link/awProtocol';
import {DesignMap, MAP_HEIGHT, MAP_WIDTH} from './mapData';
import {unitById, UnitName} from './units';

export type Terrain = 'plain' | 'mountain' | 'forest' | 'road' | 'river' | 'riverBridge' | 'bridge' | 'sea' | 'shoal'
  | 'reef' | 'pipe' | 'seam' | 'silo' | 'emptySilo' | 'hq' | 'base' | 'city' | 'airport' | 'port' | 'lab';

/** The armies as the games number the ones of units; a property can also be nobody's. */
export enum Army { OrangeStar, BlueMoon, GreenEarth, YellowComet, Neutral }

export const ARMY_NAMES: Record<Army, string> = {
  [Army.OrangeStar]: 'Orange Star', [Army.BlueMoon]: 'Blue Moon', [Army.GreenEarth]: 'Green Earth', [Army.YellowComet]: 'Yellow Comet', [Army.Neutral]: 'Nobody',
};

export const TERRAIN_NAMES: Record<Terrain, string> = {
  plain: 'Plain', mountain: 'Mountain', forest: 'Forest', road: 'Road', river: 'River', riverBridge: 'Bridge', bridge: 'Bridge', sea: 'Sea',
  shoal: 'Beach', reef: 'Reef', pipe: 'Pipe', seam: 'Pipe seam', silo: 'Silo', emptySilo: 'Empty silo',
  hq: 'HQ', base: 'Base', city: 'City', airport: 'Airport', port: 'Port', lab: 'Lab',
};

export const PROPERTY_KINDS: ReadonlySet<Terrain> = new Set(['hq', 'base', 'city', 'airport', 'port', 'lab']);

export interface PlacedUnit {
  unit: UnitName;
  army: Army;
}

export interface TerrainGrid {
  readonly width: number;
  readonly height: number;
  terrain(x: number, y: number): Terrain;
  owner(x: number, y: number): Army;
  /** Whether the bridge there goes from top to bottom, and not across. */
  bridgeDown(x: number, y: number): boolean;
  unit(x: number, y: number): PlacedUnit | null;
  /** The tile a game has there. A grid without them gets the ones that fit together. */
  tile?(x: number, y: number): number;
}

const LETTERS: Record<string, Terrain> = {
  '.': 'plain', '^': 'mountain', f: 'forest', '=': 'road', '~': 'river', '%': 'riverBridge', '#': 'bridge', w: 'sea', s: 'shoal', r: 'reef',
  p: 'pipe', x: 'seam', o: 'silo', u: 'emptySilo',
};

/** The terrain of every tile up to the properties, 32 tiles a row. A space is a tile no design map has. */
const TILES = [
  ' .^..   wwwwww  s  %##%w~~~~~~~~',
  '^.^^ffffwwwwwwss sswww#w~~~ ~~  ',
  '===.ffffwwwww  sss sss ~~~~~~~~~',
  '=== ffffwwwwwss      s  ~~~~~~~~',
  '======ffwwww   s  ss    ~~~~~~~~',
  '======ffwwww   ss ss  ss~~~~~~~~',
  '======ffww   ssss ss  ss~~~~~~~~',
  '======f wwwww  s  ss    ~~~~~~  ',
  '==pp==..wwwww     ss    ~~~~~~  ',
  'pp..==..wwwww           ~~      ',
  'pppp==                          ',
  'ppxx==  r                       ',
  'o                               ',
  'u                               ',
].join('');

/** The tiles of the bridges that go from top to bottom. */
const BRIDGES_DOWN = [0x16, 0x36];

const PROPERTIES: Terrain[] = ['hq', 'base', 'city', 'airport', 'port'];
/** From here on, the kinds of property nobody owns, then those of each army; then the labs in the same order. */
const FIRST_PROPERTY = 0x1C0;
const FIRST_LAB = 5 * PROPERTIES.length;
/** The games have the properties twice, this far apart. */
const PROPERTY_SET = 0x20;
/** Advance Wars 1 has forests where Advance Wars 2 has plains and nothing. */
const AW1_FORESTS = [0x04, 0x07];

/** A design map as terrain, for painting it. */
export function mapTerrain(map: DesignMap): TerrainGrid {
  /** A property's number in its set, -1 for a tile without one. */
  const property = (tile: number) => tile < FIRST_PROPERTY ? -1 : (tile - FIRST_PROPERTY) % PROPERTY_SET;
  return {
    width: MAP_WIDTH,
    height: MAP_HEIGHT,
    terrain: (x, y) => {
      const tile = map.tile(x, y);
      const number = property(tile);
      if (number >= 0) return number >= FIRST_LAB ? 'lab' : PROPERTIES[number % PROPERTIES.length];
      if (map.variant === GameVariant.Aw1 && tile >= AW1_FORESTS[0] && tile <= AW1_FORESTS[1]) return 'forest';
      return LETTERS[TILES[tile]] ?? 'plain';
    },
    owner: (x, y) => {
      const number = property(map.tile(x, y));
      if (number < 0) return Army.Neutral;
      const owner = number >= FIRST_LAB ? number - FIRST_LAB : Math.floor(number / PROPERTIES.length);
      return owner === 0 || owner > 4 ? Army.Neutral : owner - 1;
    },
    bridgeDown: (x, y) => BRIDGES_DOWN.includes(map.tile(x, y)),
    unit: (x, y) => {
      const placed = map.unit(x, y);
      const unit = unitById(placed & 0x3F);
      return unit && { unit, army: placed >> 6 };
    },
    tile: (x, y) => map.tile(x, y),
  };
}
