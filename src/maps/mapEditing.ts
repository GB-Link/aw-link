/**
 * Changes to a design map, by the rules of the games' own map designers, so that a game takes the result as one of its
 * own. A change makes a new map. Tiles that take the same shape before and after it stay as they are.
 */
import {GameVariant} from '../emulator/link/awProtocol';
import {DesignMap, MAP_CELLS, MAP_HEIGHT, MAP_WIDTH} from './mapData';
import {Army, ARMY_NAMES, mapTerrain, PROPERTY_KINDS, Terrain, TerrainGrid} from './terrain';
import {isRiverMouth, shapeTile, SIDES, takesBeach, takesReef} from './tileShapes';
import {canStandOn, unitById, UnitName, UNITS} from './units';

/** The most properties a map has room for, and the most units an army. */
export const MOST_PROPERTIES = 60;
export const MOST_UNITS = 50;

export type Brush =
  | { kind: 'terrain'; terrain: Terrain; army: Army }
  | { kind: 'unit'; unit: UnitName; army: Army }
  | { kind: 'noUnit' };

/** How a map is the same on both halves: not at all, side to side, top to bottom, or turned around its middle. */
export type Symmetry = 'none' | 'sides' | 'topBottom' | 'turned';

export type Place = readonly [x: number, y: number];

export interface Stroke {
  places: readonly Place[];
  brush: Brush;
}

export interface Change {
  map: DesignMap;
  /** Why some of it wasn't done. */
  refused: string | null;
}

/** The terrains a map of that game can be made of, as its designer offers them. */
export function terrainsOf(variant: GameVariant): Terrain[] {
  return [
    'plain', 'forest', 'mountain', 'road', 'river', 'bridge', 'sea', 'shoal', 'reef',
    ...variant === GameVariant.Aw2 ? ['pipe', 'seam', 'silo'] as const : [],
    'hq', 'city', 'base', 'airport', 'port',
  ];
}

/** A map of plains or of sea. */
export function newMap(variant: GameVariant, name: string, terrain: 'plain' | 'sea'): DesignMap {
  const blank = DesignMap.from(variant, { name, tiles: new Uint16Array(MAP_CELLS).fill(1), units: new Uint8Array(MAP_CELLS), players: 0, properties: 0, mostOwned: 0 });
  return paint(blank, everywhere(), { kind: 'terrain', terrain, army: Army.Neutral }).map;
}

function everywhere(): Place[] {
  return Array.from({ length: MAP_CELLS }, (_, i) => [i % MAP_WIDTH, Math.floor(i / MAP_WIDTH)] as const);
}

/** The places of one terrain that hang together with this one. */
export function connected(map: DesignMap, [x, y]: Place): Place[] {
  const grid = mapTerrain(map), terrain = grid.terrain(x, y), owner = grid.owner(x, y);
  const found: Place[] = [[x, y]], seen = new Set([y * MAP_WIDTH + x]);
  for (const [px, py] of found) {
    for (const [dx, dy] of SIDES) {
      const nx = px + dx, ny = py + dy, at = ny * MAP_WIDTH + nx;
      if (!onMap(nx, ny) || seen.has(at) || grid.terrain(nx, ny) !== terrain || grid.owner(nx, ny) !== owner) continue;
      seen.add(at);
      found.push([nx, ny]);
    }
  }
  return found;
}

/** Puts a terrain or a unit on places of a map. */
export function paint(map: DesignMap, places: readonly Place[], brush: Brush, symmetry: Symmetry = 'none'): Change {
  return paintAll(map, [{ places, brush }], symmetry);
}

/** The same with one brush after another. */
export function paintAll(map: DesignMap, strokes: readonly Stroke[], symmetry: Symmetry = 'none'): Change {
  const draft = new Draft(map);
  let refused: string | null = null;
  for (const { places, brush } of strokes) {
    for (const [x, y] of places) {
      if (!onMap(x, y)) continue;
      refused = draft.put(x, y, brush) ?? refused;
      if (symmetry === 'none') continue;
      const [mx, my] = opposite(x, y, symmetry);
      draft.put(mx, my, forOtherHalf(brush));
    }
  }
  return { map: draft.finish(), refused };
}

/** What a map still needs before it can be played, or null. */
export function whatIsMissing(map: DesignMap): string | null {
  return new Draft(map).missing();
}

/** The place that belongs to this one on the other half. */
export function opposite(x: number, y: number, symmetry: Exclude<Symmetry, 'none'>): Place {
  return [symmetry === 'topBottom' ? x : MAP_WIDTH - 1 - x, symmetry === 'sides' ? y : MAP_HEIGHT - 1 - y];
}

/** What is Orange Star's on one half is Blue Moon's on the other, and Green Earth's is Yellow Comet's. */
function forOtherHalf(brush: Brush): Brush {
  if (brush.kind === 'noUnit' || brush.army === Army.Neutral) return brush;
  return { ...brush, army: brush.army ^ 1 };
}

function onMap(x: number, y: number): boolean {
  return x >= 0 && y >= 0 && x < MAP_WIDTH && y < MAP_HEIGHT;
}

/** The terrain of a map, for changing it. */
class Cells implements TerrainGrid {
  readonly width = MAP_WIDTH;
  readonly height = MAP_HEIGHT;
  private readonly terrains: Terrain[] = [];
  private readonly owners: Army[] = [];
  private readonly down: boolean[] = [];

  constructor(grid: TerrainGrid) {
    for (const [x, y] of everywhere()) {
      this.terrains.push(grid.terrain(x, y));
      this.owners.push(grid.owner(x, y));
      this.down.push(grid.bridgeDown(x, y));
    }
  }

  terrain(x: number, y: number): Terrain {
    return this.terrains[y * MAP_WIDTH + x];
  }

  owner(x: number, y: number): Army {
    return this.owners[y * MAP_WIDTH + x];
  }

  bridgeDown(x: number, y: number): boolean {
    return this.down[y * MAP_WIDTH + x];
  }

  unit(): null {
    return null;
  }

  set(x: number, y: number, terrain: Terrain, owner = Army.Neutral, down = false): void {
    const at = y * MAP_WIDTH + x;
    this.terrains[at] = terrain;
    this.owners[at] = owner;
    this.down[at] = down;
  }

  count(is: (terrain: Terrain, owner: Army) => boolean): number {
    return this.terrains.filter((terrain, at) => is(terrain, this.owners[at])).length;
  }
}

const isProperty = (terrain: Terrain) => PROPERTY_KINDS.has(terrain);
const PRODUCES: ReadonlySet<Terrain> = new Set(['base', 'airport', 'port']);
const WATER: ReadonlySet<Terrain> = new Set(['sea', 'shoal', 'reef']);
const ARMIES = [Army.OrangeStar, Army.BlueMoon, Army.GreenEarth, Army.YellowComet];

class Draft {
  private readonly before: Cells;
  private readonly cells: Cells;
  private readonly units: Uint8Array;

  constructor(private readonly map: DesignMap) {
    this.before = new Cells(mapTerrain(map));
    this.cells = new Cells(this.before);
    this.units = Uint8Array.from(everywhere(), ([x, y]) => map.unit(x, y));
  }

  /** Puts something in its place. Returns why it can't go there, or null. */
  put(x: number, y: number, brush: Brush): string | null {
    switch (brush.kind) {
      case 'terrain': return this.putTerrain(x, y, brush.terrain, brush.army);
      case 'unit': return this.putUnit(x, y, brush.unit, brush.army);
      case 'noUnit': this.units[y * MAP_WIDTH + x] = 0;
    }
    return null;
  }

  finish(): DesignMap {
    this.settle();
    const { map, before, cells, units } = this;
    const tiles = everywhere().map(([x, y]) => {
      const tile = shapeTile(cells, map.variant, x, y);
      return tile === shapeTile(before, map.variant, x, y) ? map.tile(x, y) : tile;
    });
    const owned = [...ARMIES, Army.Neutral].map(army => cells.count((terrain, owner) => isProperty(terrain) && owner === army));
    return DesignMap.from(map.variant, {
      name: '', tiles, units, players: this.players(), properties: cells.count(isProperty), mostOwned: Math.max(...owned),
    }).withNameOf(map);
  }

  private putTerrain(x: number, y: number, terrain: Terrain, army: Army): string | null {
    const { cells } = this;
    const was = cells.terrain(x, y), owner = isProperty(terrain) ? army : Army.Neutral;
    if (terrain === 'bridge') return this.putBridge(x, y);
    if (was === terrain && cells.owner(x, y) === owner) return null;
    if (isProperty(terrain) && !isProperty(was) && cells.count(isProperty) >= MOST_PROPERTIES) {
      return `A map has room for ${MOST_PROPERTIES} properties.`;
    }
    if (terrain === 'hq' && army === Army.Neutral) return 'A headquarters belongs to an army.';
    if (terrain === 'seam' && !this.isStraightPipe(x, y)) return 'A pipe seam goes on a straight piece of pipe.';
    if (terrain === 'hq') this.giveUpHeadquarters(army);
    const back = [was, cells.owner(x, y), cells.bridgeDown(x, y)] as const;
    cells.set(x, y, terrain, owner);
    if (terrain === 'shoal' && !takesBeach(cells, x, y)) {
      cells.set(x, y, ...back);
      return 'A beach needs land on one side and water on the other.';
    }
    if (terrain === 'reef' && !takesReef(cells, x, y)) {
      cells.set(x, y, ...back);
      return 'A reef needs water all around it.';
    }
    if (terrain === 'river') this.openMouths(x, y);
    return null;
  }

  /** A bridge goes across a river, or over the sea from land or from the bridge before it. */
  private putBridge(x: number, y: number): string | null {
    const { cells } = this;
    const was = cells.terrain(x, y);
    if (was === 'bridge' || was === 'riverBridge') return null;
    const over = was === 'river' ? 'riverBridge' : WATER.has(was) ? 'bridge' : null;
    if (!over) return 'A bridge goes over a river or the sea.';
    const score = (sides: readonly (readonly [number, number])[]) => sides.reduce((sum, [dx, dy]) => sum + this.leadsOn(x + dx, y + dy, dy !== 0), 0);
    const down = score([SIDES[0], SIDES[2]]), across = score([SIDES[1], SIDES[3]]);
    if (!down && !across) return 'A bridge over the sea starts at land.';
    cells.set(x, y, over, Army.Neutral, down > across);
    return null;
  }

  /** How much a neighbor asks for a bridge that comes its way. */
  private leadsOn(x: number, y: number, down: boolean): number {
    if (!onMap(x, y)) return 0;
    const terrain = this.cells.terrain(x, y);
    if (terrain === 'bridge' || terrain === 'riverBridge') return this.cells.bridgeDown(x, y) === down ? 4 : 0;
    if (terrain === 'road') return 4;
    return terrain === 'river' || WATER.has(terrain) ? 0 : 1;
  }

  /** A river that reaches a straight coast flows on into the sea, as in the games. */
  private openMouths(x: number, y: number): void {
    for (const [dx, dy] of SIDES) {
      const mx = x + dx, my = y + dy;
      if (!onMap(mx, my) || this.cells.terrain(mx, my) !== 'sea') continue;
      this.cells.set(mx, my, 'river');
      if (!isRiverMouth(this.cells, mx, my)) this.cells.set(mx, my, 'sea');
    }
  }

  private isStraightPipe(x: number, y: number): boolean {
    const pipe = ([dx, dy]: readonly [number, number]) => {
      const terrain = onMap(x + dx, y + dy) ? this.cells.terrain(x + dx, y + dy) : null;
      return terrain === 'pipe' || terrain === 'seam' ? terrain : null;
    };
    const [up, right, down, left] = SIDES.map(pipe);
    const straight = (up && down && !left && !right) || (left && right && !up && !down);
    return this.cells.terrain(x, y) === 'pipe' && !!straight && ![up, right, down, left].includes('seam');
  }

  /** An army has one headquarters: a new one takes the place of the old. */
  private giveUpHeadquarters(army: Army): void {
    for (const [x, y] of everywhere()) {
      if (this.cells.terrain(x, y) === 'hq' && this.cells.owner(x, y) === army) this.cells.set(x, y, 'plain');
    }
  }

  private putUnit(x: number, y: number, unit: UnitName, army: Army): string | null {
    const at = y * MAP_WIDTH + x, placed = UNITS[unit].id | (army << 6);
    if (!canStandOn(unit, this.cells.terrain(x, y))) return `${UNITS[unit].title} can't be placed on this terrain.`;
    const others = this.units.filter((other, i) => i !== at && other && other >> 6 === army).length;
    if (others >= MOST_UNITS) return `An army has room for ${MOST_UNITS} units.`;
    this.units[at] = placed;
    return null;
  }

  /** Beaches and reefs that lost their place turn back into sea, and units leave a terrain they can't be on. */
  private settle(): void {
    const { cells, units } = this;
    let again = true;
    while (again) {
      again = false;
      for (const [x, y] of everywhere()) {
        const terrain = cells.terrain(x, y);
        if (terrain === this.before.terrain(x, y) && !this.changedAround(x, y)) continue;
        if ((terrain === 'shoal' && !takesBeach(cells, x, y)) || (terrain === 'reef' && !takesReef(cells, x, y))) {
          cells.set(x, y, 'sea');
          again = true;
        }
      }
    }
    for (const [x, y] of everywhere()) {
      const at = y * MAP_WIDTH + x, unit = unitById(units[at] & 0x3F);
      if (unit && cells.terrain(x, y) !== this.before.terrain(x, y) && !canStandOn(unit, cells.terrain(x, y))) units[at] = 0;
    }
  }

  private changedAround(x: number, y: number): boolean {
    for (let ny = Math.max(0, y - 1); ny <= Math.min(MAP_HEIGHT - 1, y + 1); ny++) {
      for (let nx = Math.max(0, x - 1); nx <= Math.min(MAP_WIDTH - 1, x + 1); nx++) {
        if (this.cells.terrain(nx, ny) !== this.before.terrain(nx, ny)) return true;
      }
    }
    return false;
  }

  /** The players a map is for: every army with a headquarters, once nothing is missing. */
  private players(): number {
    return this.missing() ? 0 : this.armies().length;
  }

  private armies(): Army[] {
    return ARMIES.filter(army => this.cells.count((terrain, owner) => terrain === 'hq' && owner === army));
  }

  missing(): string | null {
    const { cells, units } = this, armies = this.armies();
    if (armies.length < 2) return 'At least two armies need a headquarters.';
    const idle = armies.find(army => !units.some(unit => unit && unit >> 6 === army)
      && !cells.count((terrain, owner) => PRODUCES.has(terrain) && owner === army));
    return idle === undefined ? null : `${ARMY_NAMES[idle]} still needs a base, airport, port or unit.`;
  }
}
