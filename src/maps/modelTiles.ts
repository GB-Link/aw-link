/** Which of the page's own models a tile is made of, by their names: the shapes that fit what is around it. */
import {modelName, SpriteName} from './modelArt';
import type {Terrain, TerrainGrid} from './terrain';
import {SIDES} from './tileShapes';

type Kinds = ReadonlySet<Terrain>;

const OPEN_WATER: Kinds = new Set(['sea', 'shoal', 'reef', 'bridge']);
const BEACHES: Kinds = new Set(['shoal']);
const RIVERS: Kinds = new Set(['river', 'riverBridge']);
const ROAD_LIKE: Kinds = new Set(['road', 'bridge', 'riverBridge']);
const PIPE_LIKE: Kinds = new Set(['pipe', 'seam']);
/** Water that reaches right up to the land. */
const DEEP_WATER: Kinds = new Set(['sea', 'reef', 'bridge']);
const STANDING: ReadonlySet<Terrain> = new Set(['forest', 'mountain', 'reef', 'silo', 'emptySilo', 'hq', 'base', 'city', 'airport', 'port', 'lab']);

/** A set of sides is a number with one bit for each of SIDES, from the lowest up. */
const UP = 1, RIGHT = 2, DOWN = 4, LEFT = 8;
const ACROSS = LEFT | RIGHT, UPRIGHT = UP | DOWN;
/** The two sides of each corner: right of the top, and on around. */
const CORNERS = [UP | RIGHT, RIGHT | DOWN, DOWN | LEFT, LEFT | UP] as const;
const CORNER_STEPS = [[1, -1], [1, 1], [-1, 1], [-1, -1]] as const;
/** Sides with a pipe's or a beach's own picture; others get the nearest one. */
const PIPE_TURNS: ReadonlySet<number> = new Set([1, 2, 3, 4, 5, 6, 8, 9, 10, 12]);

/** A number for a place that looks like chance and is always the same. */
export function chance(x: number, y: number, salt: number): number {
  let value = Math.imul(x + 11, 0x27D4EB2D) ^ Math.imul(y + 7, 0x165667B1) ^ Math.imul(salt + 3, 0x9E3779B1);
  value = Math.imul(value ^ (value >>> 15), 0x85EBCA6B);
  return ((value ^ (value >>> 13)) >>> 0) / 2 ** 32;
}

export class ModelTiles {
  /** `has` tells whether there is a model of a name. */
  constructor(private readonly grid: TerrainGrid, private readonly has: (name: string) => boolean) {}

  /** The ground of a tile; the open sea has none. */
  ground(x: number, y: number): string[] {
    const terrain = this.grid.terrain(x, y);
    switch (terrain) {
      case 'road': return [`road-${this.road(x, y)}`];
      case 'river': return [`river-${this.river(x, y)}`];
      case 'riverBridge': return [`riverBridge-${this.bridge(x, y)}`];
      case 'shoal': return [this.beach(x, y)];
      case 'sea': case 'reef': case 'bridge': return this.coast(x, y);
      case 'port': {
        // Its quay stands in the water
        const quay = this.sides(x, y, DEEP_WATER);
        return [quay ? `quay-${quay}` : 'land-0'];
      }
      default: return [`land-${this.roundCorners(x, y)}`];
    }
  }

  /** What is built over the ground from one tile to the next: a bridge over the sea or a pipe. */
  built(x: number, y: number): string | null {
    const terrain = this.grid.terrain(x, y);
    if (terrain === 'bridge') return `bridge-${this.bridge(x, y)}`;
    return PIPE_LIKE.has(terrain) ? this.pipe(x, y, terrain) : null;
  }

  /** The building or the piece of nature on a tile. */
  standing(x: number, y: number): SpriteName | null {
    const terrain = this.grid.terrain(x, y);
    return STANDING.has(terrain) ? terrain as SpriteName : null;
  }

  /** Everything a tile is made of, from the ground up. */
  all(x: number, y: number): string[] {
    const names = this.ground(x, y), built = this.built(x, y), standing = this.standing(x, y);
    if (built) names.push(built);
    if (standing) names.push(modelName(standing, this.grid.owner(x, y), this.variant(x, y)));
    return names;
  }

  /** Which of the two pictures of a thing a tile has. */
  variant(x: number, y: number): number {
    return Math.floor(2 * chance(x, y, 1));
  }

  /** The terrain at a place, null beyond the edge of the map. */
  private at(x: number, y: number): Terrain | null {
    return x < 0 || y < 0 || x >= this.grid.width || y >= this.grid.height ? null : this.grid.terrain(x, y);
  }

  private sides(x: number, y: number, kinds: Kinds): number {
    return SIDES.reduce((sides, [dx, dy], i) => {
      const terrain = this.at(x + dx, y + dy);
      return terrain && kinds.has(terrain) ? sides | (1 << i) : sides;
    }, 0);
  }

  /** The sea goes on beyond the edge of the map. */
  private isLand(x: number, y: number): boolean {
    const terrain = this.at(x, y);
    return terrain !== null && !OPEN_WATER.has(terrain);
  }

  private landSides(x: number, y: number): number {
    return SIDES.reduce((sides, [dx, dy], i) => this.isLand(x + dx, y + dy) ? sides | (1 << i) : sides, 0);
  }

  private bridge(x: number, y: number): string {
    return this.grid.bridgeDown(x, y) ? 'down' : 'across';
  }

  /** The corners of a land tile with water all around them, and no beach. */
  private roundCorners(x: number, y: number): number {
    const water = this.sides(x, y, DEEP_WATER);
    return CORNERS.reduce((round, sides, i) => {
      const [dx, dy] = CORNER_STEPS[i], beyond = this.at(x + dx, y + dy);
      return (water & sides) === sides && beyond && DEEP_WATER.has(beyond) ? round | (1 << i) : round;
    }, 0);
  }

  /** What of the land reaches into a tile of water: the rounded inside of a bay, and the end of a river. */
  private coast(x: number, y: number): string[] {
    const names: string[] = [];
    const land = this.landSides(x, y), rivers = this.sides(x, y, RIVERS);
    for (const corner of CORNERS) {
      if ((land & corner) === corner && !(rivers & corner)) names.push(`bay-${corner}`);
    }
    SIDES.forEach(([dx, dy], i) => {
      const side = 1 << i, back = 1 << (i + 2) % 4;
      if (rivers & side && this.river(x + dx, y + dy) & back) names.push(`mouth-${side}`);
    });
    return names;
  }

  private beach(x: number, y: number): string {
    const land = this.landSides(x, y), isStraight = !(land & (land - 1)), across = (land << 2 | land >> 2) & 0xF;
    // What is across from a straight beach doesn't change it
    const sand = this.sides(x, y, BEACHES) & ~land & (isStraight ? ~across : 0xF);
    const name = [`beach-${land}-${sand}`, `beach-${land}-0`].find(this.has);
    // Land on sides across from each other, or on none: no beach looks like that, but a map can have one
    return name ?? (land & UP ? 'beach-1-10' : land & DOWN ? 'beach-4-10' : 'beach-1-0');
  }

  /** The end of a road goes straight on to what it leads to. */
  private road(x: number, y: number): number {
    const found = this.sides(x, y, ROAD_LIKE);
    if (found & (found - 1)) return found;
    return found & UPRIGHT ? UPRIGHT : ACROSS;
  }

  /** Where a river goes on: along its other tiles, and straight on into the sea or beyond the edge of the map. */
  private river(x: number, y: number): number {
    let sides = this.sides(x, y, RIVERS);
    SIDES.forEach(([dx, dy], i) => {
      const terrain = this.at(x + dx, y + dy), across = 1 << (i + 2) % 4;
      if ((terrain === null || OPEN_WATER.has(terrain)) && sides & across) sides |= 1 << i;
    });
    if (sides & (sides - 1)) return sides;
    return sides & UPRIGHT ? UPRIGHT : ACROSS;
  }

  private pipe(x: number, y: number, terrain: Terrain): string {
    const found = this.sides(x, y, PIPE_LIKE), straight = found & UPRIGHT && !(found & ACROSS) ? UPRIGHT : ACROSS;
    return terrain === 'seam' ? `seam-${straight}` : `pipe-${PIPE_TURNS.has(found) ? found : straight}`;
  }
}
