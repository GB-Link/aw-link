/** The strip of country on top of the pages: it goes on seamlessly from its right edge to its left. */
import {Army, Terrain, TerrainGrid} from './terrain';
import {UnitName} from './units';

const TILES = [
  'www..f^^f..C..^f.wwwwwwwrwwww..f^^.f~.f..C..wwww',
  'wr.B.HC.f.A..f...swwwrwwwwwws...C.f.~B.HA.f.swrw',
  '##===============############=======%=======####',
  'wwff..^..C.f..^..swwwwwwwwwws.f..^..~..C.^f..www',
];

const TERRAIN: Record<string, Terrain> = {
  w: 'sea', r: 'reef', s: 'shoal', '~': 'river', '%': 'riverBridge', '.': 'plain', f: 'forest', '^': 'mountain', '=': 'road', '#': 'bridge',
  H: 'hq', B: 'base', C: 'city', A: 'airport',
};

const UNITS: [x: number, y: number, unit: UnitName, army: Army][] = [
  [7, 2, 'tank', Army.OrangeStar],
  [9, 2, 'mdTank', Army.OrangeStar],
  [12, 2, 'infantry', Army.OrangeStar],
  [14, 2, 'recon', Army.OrangeStar],
  [22, 1, 'battleship', Army.OrangeStar],
  [19, 1, 'fighter', Army.OrangeStar],
  [25, 3, 'cruiser', Army.BlueMoon],
  [27, 1, 'bCopter', Army.BlueMoon],
  [31, 2, 'antiAir', Army.BlueMoon],
  [33, 2, 'mech', Army.BlueMoon],
  [34, 2, 'tank', Army.BlueMoon],
  [43, 2, 'rockets', Army.BlueMoon],
];

/** Orange Star holds the left half, Blue Moon the right one; the city between them is nobody's. */
const NEUTRAL_X = 32;

export const COUNTRY: TerrainGrid = {
  width: TILES[0].length,
  height: TILES.length,
  terrain: (x, y) => TERRAIN[TILES[y][x]],
  owner: x => x === NEUTRAL_X ? Army.Neutral : x < TILES[0].length / 2 ? Army.OrangeStar : Army.BlueMoon,
  bridgeDown: () => false,
  unit: (x, y) => {
    const unit = UNITS.find(([ux, uy]) => ux === x && uy === y);
    return unit ? { unit: unit[2], army: unit[3] } : null;
  },
};
