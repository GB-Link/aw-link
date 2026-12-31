/**
 * Maps written as text, a letter for every tile. A capital letter is a property that belongs to the army with the nearest
 * headquarters, a small one a property nobody has yet. The armies take the headquarters in the order they are read.
 */
import {GameVariant} from '../emulator/link/awProtocol';
import {DesignMap, MAP_CELLS, MAP_WIDTH} from './mapData';
import {newMap, opposite, paintAll, Place, Stroke} from './mapEditing';
import {Army, mapTerrain, Terrain} from './terrain';
import {UnitName} from './units';

const PROPERTIES: Record<string, Terrain> = { h: 'hq', b: 'base', c: 'city', a: 'airport', p: 'port' };
/** In the order they are built in: what is over or beside water comes after it. */
const LETTERS: [string, Terrain][] = [
  ['^', 'mountain'], ['f', 'forest'], ['=', 'road'], ['|', 'pipe'], ['x', 'pipe'], ['x', 'seam'], ['o', 'silo'], ['~', 'river'], ['%', 'river'],
  ['w', 'sea'], ['s', 'sea'], ['r', 'sea'], ['#', 'sea'], ['%', 'bridge'], ['#', 'bridge'], ['s', 'shoal'], ['r', 'reef'],
];

const UNIT_LETTERS: Record<string, UnitName> = {
  i: 'infantry', m: 'mech', r: 'recon', t: 'tank', T: 'mdTank', N: 'neotank', v: 'apc', a: 'artillery', R: 'rockets', A: 'antiAir', M: 'missiles',
  F: 'fighter', B: 'bomber', h: 'bCopter', H: 'tCopter', b: 'battleship', c: 'cruiser', l: 'lander', s: 'sub',
};

/**
 * Units on a map, a letter for each. With a mirror they are the first army's and every other army has the same, with 'both'
 * all four. Without one, each unit belongs to the army with the nearest headquarters.
 */
export interface ArmiesText {
  mirror?: 'sides' | 'turned' | 'both';
  rows: readonly string[];
}

/** Builds a map from its rows. `refused` hears of what can't be where the text has it. */
export function mapFromText(variant: GameVariant, name: string, rows: readonly string[], refused: (why: string) => void = () => {}): DesignMap {
  const places = (letter: string): Place[] => rows.flatMap((row, y) => [...row].flatMap((at, x) => at === letter ? [[x, y] as const] : []));
  const headquarters = places('H'), strokes: Stroke[] = [];
  const put = (at: Place[], terrain: Terrain, army = Army.Neutral) => strokes.push({ places: at, brush: { kind: 'terrain', terrain, army } });
  for (const [letter, terrain] of LETTERS) put(places(letter), terrain);
  for (const [letter, terrain] of Object.entries(PROPERTIES)) {
    put(places(letter), terrain);
    for (const place of places(letter.toUpperCase())) put([place], terrain, nearest(headquarters, place));
  }
  const change = paintAll(newMap(variant, name, 'plain'), strokes);
  if (change.refused) refused(change.refused);
  return change.map;
}

/** Puts armies on a map. */
export function deployArmies(map: DesignMap, { mirror, rows }: ArmiesText, refused: (why: string) => void = () => {}): DesignMap {
  const symmetry = mirror === 'both' ? 'sides' : mirror ?? 'none', grid = mapTerrain(map);
  const headquarters = Array.from({ length: MAP_CELLS }, (_, at): Place => [at % MAP_WIDTH, Math.floor(at / MAP_WIDTH)])
    .filter(([x, y]) => grid.terrain(x, y) === 'hq').sort(([ax, ay], [bx, by]) => grid.owner(ax, ay) - grid.owner(bx, by));
  const strokes: Stroke[] = [];
  rows.forEach((row, y) => [...row].forEach((letter, x) => {
    const unit = UNIT_LETTERS[letter];
    if (!unit) return;
    strokes.push({ places: [[x, y]], brush: { kind: 'unit', unit, army: mirror ? Army.OrangeStar : nearest(headquarters, [x, y]) } });
    if (mirror === 'both') strokes.push({ places: [opposite(x, y, 'topBottom')], brush: { kind: 'unit', unit, army: Army.GreenEarth } });
  }));
  const change = paintAll(map, strokes, symmetry);
  if (change.refused) refused(change.refused);
  return change.map;
}

/** The army with the nearest headquarters, which are in the order of the armies. */
function nearest(headquarters: readonly Place[], [x, y]: Place): Army {
  const far = headquarters.map(([hx, hy]) => Math.abs(hx - x) + Math.abs(hy - y));
  return far.indexOf(Math.min(...far)) as Army;
}
