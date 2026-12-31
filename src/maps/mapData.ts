/**
 * A design map of Advance Wars 1 or 2, byte for byte as the games send it over the link and keep it in their save:
 * its size, 30x20 terrain tiles, its name and a few facts about it, and the units placed on it.
 */
import {GameVariant} from '../emulator/link/awProtocol';

export const MAP_WIDTH = 30;
export const MAP_HEIGHT = 20;
export const MAP_CELLS = MAP_WIDTH * MAP_HEIGHT;
/** Bytes the games tell each other about a map before one is sent: its name and facts, and three empty ones. */
export const MAP_INFO_BYTES = 28;
/** The most characters the games' own name entry takes. */
export const MAP_NAME_LENGTH = 12;

/** In a map's info: how many players it is for, 0 while it can't be played yet, 0xFF for a slot without a map. */
const INFO_PLAYERS = 0x11;
/** The armies in the order of their turns. */
const INFO_TURNS = 0x13;
const INFO_PROPERTIES = 0x17;
/** One more than the most properties that one army, or nobody, has. */
const INFO_MOST_OWNED = 0x18;
/** Bytes of the info in a map: the units follow it at once. */
const INFO_LENGTH = 25;
const EMPTY_SLOT = 0xFF;
const NAME_BYTES = 16;
/** The games know this many tiles, and this many kinds of units. */
const TILE_COUNT = 0x200;
const UNIT_COUNT = 24;
const UNIT_KIND = 0x3F;

/** Where the parts of a map are, in bytes, and how long it is. */
interface MapLayout {
  tiles: number;
  info: number;
  units: number;
  size: number;
}

/** Advance Wars 1 keeps the size as two 16-bit numbers, Advance Wars 2 as two bytes. */
const LAYOUTS: Record<GameVariant, MapLayout> = {
  [GameVariant.Aw1]: { tiles: 4, info: 1204, units: 1204 + INFO_LENGTH, size: 1832 },
  [GameVariant.Aw2]: { tiles: 2, info: 1202, units: 1202 + INFO_LENGTH, size: 1828 },
};

/** Bytes of a map in that game. */
export function mapBytes(variant: GameVariant): number {
  return LAYOUTS[variant].size;
}

/** What a map is made from: a tile and a unit for every place, row by row. */
export interface MapParts {
  name: string;
  tiles: ArrayLike<number>;
  units: ArrayLike<number>;
  /** Players the map is for; 0 when it can't be played. */
  players: number;
  properties: number;
  /** The most properties that one army, or nobody, has. */
  mostOwned: number;
}

export interface MapInfo {
  name: string;
  /** Players the map is for; 0 when it can't be played yet. */
  players: number;
  /** Cities, bases, HQs and the like on it. */
  properties: number;
}

export class DesignMap {
  constructor(readonly variant: GameVariant, readonly bytes: Uint8Array) {
    if (!isMapData(variant, bytes)) throw new Error('This is not an Advance Wars map.');
  }

  static from(variant: GameVariant, parts: MapParts): DesignMap {
    const { tiles, info, units, size } = LAYOUTS[variant];
    const bytes = new Uint8Array(size);
    bytes[0] = MAP_WIDTH;
    bytes[tiles / 2] = MAP_HEIGHT;
    for (let i = 0; i < MAP_CELLS; i++) {
      bytes[tiles + 2 * i] = parts.tiles[i] & 0xFF;
      bytes[tiles + 2 * i + 1] = parts.tiles[i] >> 8;
      bytes[units + i] = parts.units[i];
    }
    bytes[info + INFO_PLAYERS] = parts.players;
    bytes.set([1, 2, 3, 4], info + INFO_TURNS);
    bytes[info + INFO_PROPERTIES] = parts.properties;
    bytes[info + INFO_MOST_OWNED] = parts.mostOwned + 1;
    writeName(bytes.subarray(info), parts.name);
    return new DesignMap(variant, bytes);
  }

  /** The same map with the name of another one, whatever letters it has. */
  withNameOf(other: DesignMap): DesignMap {
    const bytes = this.bytes.slice();
    bytes.set(other.infoBytes.subarray(0, NAME_BYTES), LAYOUTS[this.variant].info);
    return new DesignMap(this.variant, bytes);
  }

  /** The same map with another name. */
  renamed(name: string): DesignMap {
    const bytes = this.bytes.slice();
    writeName(bytes.subarray(LAYOUTS[this.variant].info), name);
    return new DesignMap(this.variant, bytes);
  }

  get info(): MapInfo {
    return readInfo(this.infoBytes)!;
  }

  get infoBytes(): Uint8Array {
    const { info, units } = LAYOUTS[this.variant];
    const bytes = new Uint8Array(MAP_INFO_BYTES);
    bytes.set(this.bytes.subarray(info, units));
    return bytes;
  }

  /** The tile at a place, as the game numbers its tiles. */
  tile(x: number, y: number): number {
    const at = LAYOUTS[this.variant].tiles + 2 * (y * MAP_WIDTH + x);
    return this.bytes[at] | (this.bytes[at + 1] << 8);
  }

  /** The unit placed there, 0 without one. */
  unit(x: number, y: number): number {
    return this.bytes[LAYOUTS[this.variant].units + y * MAP_WIDTH + x];
  }

  get unitCount(): number {
    const { units } = LAYOUTS[this.variant];
    return this.bytes.subarray(units, units + MAP_CELLS).filter(unit => unit).length;
  }
}

/** Whether these bytes are a map of that game: the right length, the games' one map size, and a map in them. */
export function isMapData(variant: GameVariant, bytes: Uint8Array): boolean {
  if (bytes.length !== mapBytes(variant)) return false;
  const size = variant === GameVariant.Aw1 ? [MAP_WIDTH, 0, MAP_HEIGHT, 0] : [MAP_WIDTH, MAP_HEIGHT];
  if (!size.every((value, i) => bytes[i] === value)) return false;
  return bytes[LAYOUTS[variant].info + INFO_PLAYERS] <= 4;
}

/**
 * The map in a file or a link, for the game it is made for, or null when there is none. Such a map can be anything, and
 * it ends up in a game: nothing goes through that the games don't know.
 */
export function readMap(bytes: Uint8Array): DesignMap | null {
  const variant = [GameVariant.Aw1, GameVariant.Aw2].find(v => isMapData(v, bytes));
  if (variant === undefined) return null;
  const map = new DesignMap(variant, bytes);
  if (!map.infoBytes.subarray(0, NAME_BYTES).includes(0)) return null;
  for (let y = 0; y < MAP_HEIGHT; y++) {
    for (let x = 0; x < MAP_WIDTH; x++) {
      if (map.tile(x, y) >= TILE_COUNT || (map.unit(x, y) & UNIT_KIND) > UNIT_COUNT) return null;
    }
  }
  return map;
}

/** What a map's info says, null for a slot without a map. */
export function readInfo(info: Uint8Array): MapInfo | null {
  if (info[INFO_PLAYERS] === EMPTY_SLOT) return null;
  return { name: readText(info.subarray(0, NAME_BYTES)), players: info[INFO_PLAYERS], properties: info[INFO_PROPERTIES] };
}

/** The info of a slot without a map. */
export function emptyInfo(): Uint8Array {
  const info = new Uint8Array(MAP_INFO_BYTES);
  info[INFO_PLAYERS] = EMPTY_SLOT;
  return info;
}

/** Letters a name typed on the page can have: the ones in the games' fonts that take one byte. */
export function isMapName(name: string): boolean {
  return name.length <= MAP_NAME_LENGTH && /^[ -~]*$/.test(name);
}

function writeName(info: Uint8Array, name: string): void {
  if (!isMapName(name)) throw new Error('The games can\'t show this name.');
  info.fill(0, 0, NAME_BYTES);
  info.set(new TextEncoder().encode(name));
}

/** A name from the games, which write in Shift-JIS and end it with a zero. */
export function readText(bytes: Uint8Array): string {
  const end = bytes.indexOf(0);
  return new TextDecoder('shift_jis').decode(end < 0 ? bytes : bytes.subarray(0, end)).normalize('NFKC').trim();
}
