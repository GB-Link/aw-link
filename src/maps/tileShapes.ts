/**
 * The tile a terrain takes among its neighbors, as the games' own map designers draw it: which piece of a coast, a road
 * or a river, and whether something tall to the west throws its shadow on it. Both games number these tiles alike.
 */
import {GameVariant} from '../emulator/link/awProtocol';
import {Army, Terrain, TerrainGrid} from './terrain';

type Kinds = ReadonlySet<Terrain>;

const TALL: Kinds = new Set(['mountain', 'forest', 'hq', 'city', 'base', 'airport', 'port', 'lab']);
const OPEN_WATER: Kinds = new Set(['sea', 'shoal', 'reef', 'bridge']);
const BRIDGES: Kinds = new Set(['bridge', 'riverBridge']);
const PIPES: Kinds = new Set(['pipe', 'seam']);

/** Up, right, down, left; a set of sides is a number with one bit for each, from the lowest up. */
export const SIDES = [[0, -1], [1, 0], [0, 1], [-1, 0]] as const;
/** The corner between a side and the next one. */
const CORNERS = [[1, -1], [1, 1], [-1, 1], [-1, -1]] as const;
const UP = 1, RIGHT = 2, DOWN = 4, LEFT = 8;

/** By the sides with land. The rest of each row is for land at the corners that touch none of those sides. */
const COASTS = [
  [0x2A, 0x48, 0x09, 0x8A, 0x0B, 0x0D, 0x69, 0x128, 0x4C, 0x88, 0x2D, 0x12A, 0x6B, 0x12B, 0x129, 0x12C],
  [0x4A, 0xE8, 0xE9, 0xEA], [0x28, 0xA9, 0xC9, 0xAB], [0x49, 0xEC], [0x0A, 0x108, 0x109, 0x10A], [0x6C], [0x29, 0x10C],
  [0x8B], [0x2C, 0xC8, 0xA8, 0xAA], [0x4B, 0xEB], [0x0C], [0x68], [0x2B, 0x10B], [0x6A], [0x89], [0x08],
];
/** By the sides the road goes on at. A road with an end goes straight on to it. */
const ROADS = [0x61, 0x40, 0x61, 0x60, 0x83, 0x40, 0x41, 0xE1, 0x61, 0x62, 0x61, 0xC0, 0x42, 0xC1, 0xE0, 0x100];
const RIVERS = [0x39, 0x18, 0x39, 0x78, 0x18, 0x18, 0x58, 0xDA, 0x39, 0x7B, 0x39, 0x11A, 0x59, 0x9D, 0x118, 0x1B];
const PIPE_PIECES = [0x142, 0x103, 0x120, 0x160, 0x102, 0x143, 0x140, 0x143, 0x121, 0x161, 0x142, 0x142, 0x141, 0x143, 0x142, 0x142];
/** A river's last tile, by the side the sea is on. */
const RIVER_MOUTHS = [0xFC, 0xFD, 0x11C, 0x11D];

/** The straight pieces of a beach by the side its land is on, and the ones in a corner of the land. */
const BEACHES: Record<number, number> = {
  [UP]: 0xEF, [RIGHT]: 0x92, [DOWN]: 0x8F, [LEFT]: 0x93,
  [UP | RIGHT]: 0xD6, [RIGHT | DOWN]: 0xB6, [DOWN | LEFT]: 0xB7, [LEFT | UP]: 0xD7,
  [LEFT | UP | RIGHT]: 0x75, [UP | RIGHT | DOWN]: 0x54, [RIGHT | DOWN | LEFT]: 0x55, [DOWN | LEFT | UP]: 0x53,
};
/** The same for a beach that goes on: by its land and the sides with more beach. */
const LONG_BEACHES: Record<number, Record<number, number>> = {
  [UP]: { [RIGHT]: 0xCD, [LEFT]: 0xCE, [LEFT | RIGHT]: 0x50 },
  [RIGHT]: { [UP]: 0xCF, [DOWN]: 0xAF, [UP | DOWN]: 0x2E },
  [DOWN]: { [RIGHT]: 0x6D, [LEFT]: 0x6E, [LEFT | RIGHT]: 0x10 },
  [LEFT]: { [UP]: 0xD0, [DOWN]: 0xB0, [UP | DOWN]: 0x32 },
  [UP | RIGHT]: { [DOWN]: 0xB2, [LEFT]: 0x113, [DOWN | LEFT]: 0x4F },
  [RIGHT | DOWN]: { [UP]: 0xD2, [LEFT]: 0xF3, [UP | LEFT]: 0x2F },
  [DOWN | LEFT]: { [UP]: 0xD3, [RIGHT]: 0xF2, [UP | RIGHT]: 0x31 },
  [LEFT | UP]: { [RIGHT]: 0x112, [DOWN]: 0xB3, [RIGHT | DOWN]: 0x51 },
};

/** Tiles with a shadow on them, by the same tile without one. */
const SHADED: Record<number, number> = {
  0x01: 0x21, 0x43: 0x03, 0x87: 0x86, 0x100: 0x101,
  0x40: 0x80, 0x41: 0x81, 0x42: 0x82, 0x60: 0xA0, 0x61: 0xA1, 0x62: 0xA2, 0x83: 0xA3, 0xC0: 0xC2, 0xC1: 0xC3, 0xE0: 0xE2, 0xE1: 0xE3,
};
const FIRST_PROPERTY = 0x1C0, FIRST_LAB = 0x1D9;
const PROPERTY_ORDER: Terrain[] = ['hq', 'base', 'city', 'airport', 'port'];
/** Advance Wars 1 has all properties a second time, this far on, for the ones in a shadow. */
const PROPERTIES_IN_SHADOW = 0x20;

/** Whether a beach can be here: it needs land on one side, or on sides next to each other, and water across from it. */
export function takesBeach(grid: TerrainGrid, x: number, y: number): boolean {
  return new Shape(grid, x, y).beach() !== null;
}

/** Whether a reef can be here: it needs water all around. */
export function takesReef(grid: TerrainGrid, x: number, y: number): boolean {
  return [...SIDES, ...CORNERS].every(([dx, dy]) => new Shape(grid, x + dx, y + dy).isWater());
}

/** Whether a river's tile is its mouth: the open sea before it and on both sides, and the river straight behind it. */
export function isRiverMouth(grid: TerrainGrid, x: number, y: number): boolean {
  return new Shape(grid, x, y).mouth() >= 0;
}

export function shapeTile(grid: TerrainGrid, variant: GameVariant, x: number, y: number): number {
  return new Shape(grid, x, y).tile(variant);
}

class Shape {
  private readonly terrain: Terrain | null;

  constructor(private readonly grid: TerrainGrid, private readonly x: number, private readonly y: number) {
    this.terrain = this.at(0, 0);
  }

  tile(variant: GameVariant): number {
    const plain = this.plainTile();
    if (!this.is(-1, 0, TALL)) return plain;
    if (plain >= FIRST_PROPERTY) return variant === GameVariant.Aw1 ? plain + PROPERTIES_IN_SHADOW : plain;
    return SHADED[plain] ?? plain;
  }

  /** The tile without a shadow. */
  private plainTile(): number {
    const { grid, x, y } = this;
    switch (this.terrain) {
      case 'plain': return this.at(0, 1) === 'mountain' ? 0x43 : 0x01;
      case 'forest': return 0x87;
      case 'mountain': {
        const goesOnDown = this.at(0, 1) === 'mountain', above = this.at(0, -1);
        if (above === 'plain' || above === 'mountain') return goesOnDown ? 0x22 : 0x23;
        return goesOnDown ? 0x02 : 0x20;
      }
      case 'sea': return this.coast();
      case 'reef': return 0x168;
      case 'shoal': return this.beach() ?? BEACHES[UP];
      case 'river': {
        const mouth = this.mouth();
        return mouth >= 0 ? RIVER_MOUTHS[mouth] : RIVERS[this.sides((dx, dy) => this.isRiverLike(dx, dy))];
      }
      case 'road': return ROADS[this.sides((dx, dy) => this.takesRoad(dx, dy))];
      case 'bridge': return grid.bridgeDown(x, y) ? 0x36 : 0x14;
      case 'riverBridge': return grid.bridgeDown(x, y) ? 0x16 : 0x13;
      case 'pipe': return PIPE_PIECES[this.sides((dx, dy) => this.is(dx, dy, PIPES))];
      case 'seam': return this.is(-1, 0, PIPES) || this.is(1, 0, PIPES) || !(this.is(0, -1, PIPES) || this.is(0, 1, PIPES)) ? 0x162 : 0x163;
      case 'silo': return 0x180;
      case 'emptySilo': return 0x1A0;
      case 'lab': return FIRST_LAB + this.owner();
      case null: return 0;
      default: return FIRST_PROPERTY + 5 * this.owner() + PROPERTY_ORDER.indexOf(this.terrain);
    }
  }

  /** Water as a coast sees it; it goes on beyond the edge of the map. */
  isWater(): boolean {
    return this.terrain === null || OPEN_WATER.has(this.terrain) || this.mouth() >= 0;
  }

  /** The side the sea is on when this is a river's mouth, or -1. */
  mouth(): number {
    if (this.terrain !== 'river') return -1;
    const open = (dx: number, dy: number) => {
      const terrain = this.at(dx, dy);
      return terrain === null || OPEN_WATER.has(terrain);
    };
    return SIDES.findIndex(([dx, dy]) => {
      const aside = [dy, dx];
      return this.isRiverLike(-dx, -dy) && open(dx, dy)
        && [-1, 1].every(way => open(way * aside[0], way * aside[1]) && open(dx + way * aside[0], dy + way * aside[1]));
    });
  }

  /** The tile of a beach here, or null where there can't be one. */
  beach(): number | null {
    const land = this.sides((dx, dy) => this.isLand(dx, dy));
    if (!(land in BEACHES)) return null;
    if (this.freeCorners(land).some(([dx, dy]) => this.isLand(dx, dy))) return null;
    const more = this.sides((dx, dy) => this.at(dx, dy) === 'shoal');
    return LONG_BEACHES[land]?.[more] ?? BEACHES[land];
  }

  private coast(): number {
    const land = this.sides((dx, dy) => this.isLand(dx, dy));
    return COASTS[land][this.freeCorners(land).reduce((corners, [dx, dy], i) => corners | (this.isLand(dx, dy) ? 1 << i : 0), 0)];
  }

  /** The corners that touch none of these sides. */
  private freeCorners(sides: number) {
    return CORNERS.filter((_, i) => !(sides & (1 << i)) && !(sides & (1 << (i + 1) % 4)));
  }

  private takesRoad(dx: number, dy: number): boolean {
    if (!this.is(dx, dy, BRIDGES)) return this.at(dx, dy) === 'road';
    return this.grid.bridgeDown(this.x + dx, this.y + dy) === (dy !== 0);
  }

  private isRiverLike(dx: number, dy: number): boolean {
    const terrain = this.at(dx, dy);
    return terrain === 'river' || terrain === 'riverBridge';
  }

  private isLand(dx: number, dy: number): boolean {
    return !new Shape(this.grid, this.x + dx, this.y + dy).isWater();
  }

  private sides(has: (dx: number, dy: number) => boolean): number {
    return SIDES.reduce((sides, [dx, dy], i) => sides | (has(dx, dy) ? 1 << i : 0), 0);
  }

  private is(dx: number, dy: number, kinds: Kinds): boolean {
    const terrain = this.at(dx, dy);
    return terrain !== null && kinds.has(terrain);
  }

  /** The terrain so far from here, null beyond the edge of the map. */
  private at(dx: number, dy: number): Terrain | null {
    const x = this.x + dx, y = this.y + dy;
    return x < 0 || y < 0 || x >= this.grid.width || y >= this.grid.height ? null : this.grid.terrain(x, y);
  }

  /** Nobody comes before the armies in the numbers of the properties. */
  private owner(): number {
    const army = this.grid.owner(this.x, this.y);
    return army === Army.Neutral ? 0 : army + 1;
  }
}
