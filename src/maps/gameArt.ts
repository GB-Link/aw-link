/**
 * The pictures of the games, read from a ROM the player has: the tiles of the map, the buildings and the units. All
 * releases hold the same pictures, only at other places.
 */
import {GameVariant} from '../emulator/link/awProtocol';
import {headerCode} from '../emulator/rom';
import type {Picture} from './mapPainter';
import type {SpriteName} from './modelArt';
import {Army, Terrain} from './terrain';
import {UnitName, UNITS} from './units';

/** Pixels of a tile. */
export const GAME_TILE = 16;

/** A picture to put onto another: a color for each pixel, 0 where there is none. */
export interface Stamp {
  width: number;
  height: number;
  colors: Uint32Array<ArrayBuffer>;
}

/** Where a game's pictures are in a ROM. */
interface Places {
  /** Small tiles of 8 by 8 pixels, packed, and the palettes for them. */
  tiles: number;
  tileColors: number;
  /** The four small tiles that every tile of a map is made of. */
  shapes: number;
  buildings: number;
  buildingColors: number;
  units: number;
  unitColors: number;
}

function places(tiles: number, tileColors: number, shapes: number, buildings: number, buildingColors: number, units: number, unitColors: number): Places {
  return { tiles, tileColors, shapes, buildings, buildingColors, units, unitColors };
}

/** By the game code and revision in a ROM's header. */
const RELEASES: Record<string, Partial<Record<GameVariant, Places>>> = {
  'AWRE 0': { [GameVariant.Aw1]: places(0x82920, 0x84DBC, 0xD1F60, 0xA26B4, 0xCE0BC, 0x8AE1C, 0x850DC) },
  'AWRE 1': { [GameVariant.Aw1]: places(0x82980, 0x84E1C, 0xD1FC0, 0xA2714, 0xCE11C, 0x8AE7C, 0x8513C) },
  'AWRP 0': { [GameVariant.Aw1]: places(0x81BB0, 0x8404C, 0xF2C84, 0xA9C6C, 0xECB84, 0x8A0AC, 0x8436C) },
  'AW2E 0': { [GameVariant.Aw2]: places(0xBD1EC, 0xBF8C4, 0xBFBC4, 0xD0044, 0xD3DE4, 0x10BE60, 0x10E6E0) },
  'AW2P 0': { [GameVariant.Aw2]: places(0xBDD78, 0xC0450, 0xC0750, 0xD0BD0, 0xD4970, 0xFC7E0, 0xFF060) },
  'BGWJ 0': {
    [GameVariant.Aw1]: places(0x391A40, 0x393EDC, 0x402B14, 0x3B9AFC, 0x3FCA14, 0x399F3C, 0x3941FC),
    [GameVariant.Aw2]: places(0x41A2DC, 0x41C9B4, 0x41CCB4, 0x42D134, 0x430ED4, 0x46A164, 0x46C9E4),
  },
};
const REVISION_AT = 0xBC;

/** Bytes of a small tile, of a whole one and of a building two tiles high. */
const SMALL_TILE = 0x20, TILE = 4 * SMALL_TILE, TALL = 2 * TILE;
const TILES_SIZE = 0x300 * SMALL_TILE;
const SHAPE_COUNT = 0x200, SHAPE_SIZE = 8;
const PALETTE_SIZE = 0x20;

type Building = Extract<Terrain, 'hq' | 'base' | 'city' | 'airport' | 'port' | 'lab' | 'silo' | 'emptySilo'>;

/** What differs between the two games. */
interface Layout {
  /** A shape's small tiles go down first in Advance Wars 1, and across first in Advance Wars 2. */
  downFirst: boolean;
  /** Units in the order of their pictures. Infantry and mechs come after them, a pair for each army. */
  units: UnitName[];
  /** Pictures of the buildings and their sizes, from the first one on. The headquarters are one for each army. */
  buildings: Partial<Record<Building, [at: number, size: number]>>;
  buildingsSize: number;
}

const VEHICLES: UnitName[] = [
  'tank', 'recon', 'apc', 'artillery', 'rockets', 'antiAir', 'missiles', 'fighter', 'bomber', 'bCopter', 'tCopter', 'battleship', 'cruiser', 'lander', 'sub',
];
const LAYOUTS: Record<GameVariant, Layout> = {
  [GameVariant.Aw1]: {
    downFirst: true,
    units: ['mdTank', ...VEHICLES],
    buildings: { hq: [0, TALL], city: [0x500, TALL], airport: [0x600, TALL], port: [0x700, TALL], base: [0xC00, TALL] },
    buildingsSize: 0xD00,
  },
  [GameVariant.Aw2]: {
    downFirst: false,
    units: ['mdTank', 'neotank', ...VEHICLES],
    buildings: {
      base: [0, TILE], airport: [0x80, TALL], port: [0x180, TALL], city: [0x380, TALL], lab: [0x880, TALL],
      silo: [0x980, TALL], emptySilo: [0xA80, TILE], hq: [0x1680, TALL],
    },
    buildingsSize: 0x1A80,
  },
};
const FOOT_SOLDIERS: UnitName[] = ['infantry', 'mech'];
const ARMY_COUNT = 4;
/** The units are drawn as they look to the left; these armies look to the right. */
const LOOKS_RIGHT: ReadonlySet<Army> = new Set([Army.OrangeStar, Army.GreenEarth]);

/** Plain, the foot of a mountain, and plain with a mountain's top. */
const PLAIN = 0x01, MOUNTAIN = 0x23, MOUNTAIN_TOP = 0x43, FOREST = 0x87, REEF = 0x168;

export class GameArt {
  private readonly stamps = new Map<string, Stamp | null>();
  private readonly layout: Layout;

  private constructor(readonly variant: GameVariant, private readonly small: Uint8Array, private readonly shapes: Uint8Array, private readonly tileColors: Uint32Array,
                      private readonly buildings: Uint8Array, private readonly buildingColors: Uint32Array, private readonly units: Uint8Array, private readonly unitColors: Uint32Array) {
    this.layout = LAYOUTS[variant];
  }

  /** The pictures of a game that a ROM has, or null when it has none that are known. */
  static read(rom: Uint8Array, variant: GameVariant): GameArt | null {
    const places = RELEASES[`${headerCode(rom)} ${rom[REVISION_AT]}`]?.[variant];
    const small = places && unpack(rom, places.tiles);
    if (!places || small?.length !== TILES_SIZE) return null;
    // Copies, so that the ROM itself can go
    const part = (at: number, size: number) => rom.slice(at, at + size), layout = LAYOUTS[variant];
    return new GameArt(
      variant, small, part(places.shapes, SHAPE_COUNT * SHAPE_SIZE), colors(part(places.tileColors, 8 * PALETTE_SIZE)),
      part(places.buildings, layout.buildingsSize), colors(part(places.buildingColors, (1 + ARMY_COUNT) * PALETTE_SIZE)),
      part(places.units, (layout.units.length + FOOT_SOLDIERS.length * ARMY_COUNT) * TILE), colors(part(places.unitColors, ARMY_COUNT * PALETTE_SIZE)),
    );
  }

  /** A tile of a map, by its number. */
  tile(tile: number): Stamp {
    return this.kept(`tile ${tile}`, () => {
      const stamp = emptyStamp(2);
      for (let i = 0; i < 4; i++) {
        const at = tile * SHAPE_SIZE + 2 * (this.layout.downFirst ? [0, 2, 1, 3][i] : i), shape = this.shapes[at] | (this.shapes[at + 1] << 8);
        this.drawSmall(stamp, this.small, (shape & 0x3FF) * SMALL_TILE, this.tileColors, shape >> 12, 8 * (i & 1), 8 * (i >> 1), !!(shape & 0x400), !!(shape & 0x800));
      }
      return stamp;
    })!;
  }

  /** A building, null for one the game doesn't have. */
  building(kind: Terrain, owner: Army): Stamp | null {
    const place = this.layout.buildings[kind as Building];
    if (!place) return null;
    return this.kept(`${kind} ${owner}`, () => {
      const [at, size] = place, isOwned = owner !== Army.Neutral;
      return this.picture(this.buildings, at + (kind === 'hq' && isOwned ? owner * TALL : 0), size, this.buildingColors, isOwned ? owner + 1 : 0);
    });
  }

  /** A unit, null for one the game doesn't have. */
  unit(unit: UnitName, army: Army): Stamp | null {
    return this.kept(`${unit} ${army}`, () => {
      const { units } = this.layout, foot = FOOT_SOLDIERS.indexOf(unit);
      const number = foot < 0 ? units.indexOf(unit) : units.length + FOOT_SOLDIERS.length * army + foot;
      return number < 0 ? null : this.picture(this.units, number * TILE, TILE, this.unitColors, army, LOOKS_RIGHT.has(army));
    });
  }

  /** One thing by itself, null for one the game doesn't have. */
  sprite(name: SpriteName, army: Army): Stamp | null {
    switch (name) {
      case 'mountain': return this.kept('mountain', () => cutFrom(this.tile(PLAIN), [this.tile(MOUNTAIN_TOP), this.tile(MOUNTAIN)]));
      case 'forest': return this.kept('forest', () => cutFrom(this.tile(PLAIN), [this.tile(FOREST)]));
      case 'reef': return this.tile(REEF);
      default: return name in UNITS ? this.unit(name as UnitName, army) : this.building(name as Terrain, army);
    }
  }

  private kept(key: string, make: () => Stamp | null): Stamp | null {
    let stamp = this.stamps.get(key);
    if (stamp === undefined) this.stamps.set(key, stamp = make());
    return stamp;
  }

  /** A picture two small tiles wide. */
  private picture(from: Uint8Array, at: number, size: number, palettes: Uint32Array, palette: number, mirrored = false): Stamp {
    const count = size / SMALL_TILE, stamp = emptyStamp(count / 2);
    for (let i = 0; i < count; i++) {
      this.drawSmall(stamp, from, at + i * SMALL_TILE, palettes, palette, 8 * (mirrored ? 1 - (i & 1) : i & 1), 8 * (i >> 1), mirrored, false);
    }
    return stamp;
  }

  /** Two pixels to a byte, the left one in its lower half; color 0 of a palette is see-through. */
  private drawSmall(stamp: Stamp, from: Uint8Array, at: number, palettes: Uint32Array, palette: number, x: number, y: number, mirrored: boolean, turned: boolean): void {
    for (let i = 0; i < 64; i++) {
      const ink = (from[at + (i >> 1)] >> (i & 1 ? 4 : 0)) & 0xF;
      if (!ink) continue;
      const px = mirrored ? 7 - (i & 7) : i & 7, py = turned ? 7 - (i >> 3) : i >> 3;
      stamp.colors[(y + py) * stamp.width + x + px] = palettes[16 * palette + ink];
    }
  }
}

function emptyStamp(rows: number): Stamp {
  return { width: 16, height: 8 * rows, colors: new Uint32Array(16 * 8 * rows) };
}

/** Tiles one above the other, without what of the ground is around the thing on them. */
function cutFrom(ground: Stamp, tiles: Stamp[]): Stamp {
  const stamp = emptyStamp(2 * tiles.length), { width, height, colors } = stamp;
  tiles.forEach((tile, i) => colors.set(tile.colors, i * tile.colors.length));
  const groundColors = new Set(ground.colors);
  const open: number[] = [];
  for (let x = 0; x < width; x++) open.push(x, (height - 1) * width + x);
  for (let y = 0; y < height; y++) open.push(y * width, y * width + width - 1);
  while (open.length) {
    const at = open.pop()!;
    if (!groundColors.has(colors[at])) continue;
    colors[at] = 0;
    if (at % width) open.push(at - 1);
    if (at % width < width - 1) open.push(at + 1);
    if (at >= width) open.push(at - width);
    if (at < (height - 1) * width) open.push(at + width);
  }
  return stamp;
}

/** Palettes as the colors of pixels: the games keep red, green and blue as five bits each. */
function colors(bytes: Uint8Array): Uint32Array {
  const rgba = new Uint8Array(2 * bytes.length);
  for (let i = 0; i < bytes.length; i += 2) {
    const color = bytes[i] | (bytes[i + 1] << 8);
    for (let part = 0; part < 3; part++) {
      const value = (color >> (5 * part)) & 0x1F;
      rgba[2 * i + part] = (value << 3) | (value >> 2);
    }
    rgba[2 * i + 3] = 255;
  }
  return new Uint32Array(rgba.buffer);
}

/** Unpacks data the way the console's own LZ77 does, null when there is none here. */
function unpack(rom: Uint8Array, at: number): Uint8Array | null {
  if (rom[at] !== 0x10) return null;
  const size = rom[at + 1] | (rom[at + 2] << 8) | (rom[at + 3] << 16), out = new Uint8Array(size);
  at += 4;
  for (let done = 0; done < size;) {
    if (at >= rom.length) return null;
    const flags = rom[at++];
    for (let bit = 0x80; bit && done < size; bit >>= 1) {
      if (!(flags & bit)) {
        out[done++] = rom[at++];
        continue;
      }
      const back = ((rom[at] & 0xF) << 8 | rom[at + 1]) + 1, count = (rom[at] >> 4) + 3;
      at += 2;
      if (back > done) return null;
      for (let i = 0; i < count && done < size; i++, done++) out[done] = out[done - back];
    }
  }
  return out;
}

/** A stamp as a picture, see-through around it, and without the empty rows over it. */
export function stampPicture({ width, height, colors }: Stamp, smooth = false): Picture {
  const empty = Math.max(0, Math.min(height - width, Math.floor(colors.findIndex(color => color !== 0) / width)));
  return { width, height: height - empty, pixels: new Uint8ClampedArray(colors.slice(empty * width).buffer), smooth };
}
