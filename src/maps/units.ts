/** The units of the games, by the numbers they have on a map. */
import {GameVariant} from '../emulator/link/awProtocol';
import type {Terrain} from './terrain';

export type UnitName = 'infantry' | 'mech' | 'recon' | 'tank' | 'mdTank' | 'neotank' | 'apc' | 'artillery' | 'rockets'
  | 'antiAir' | 'missiles' | 'fighter' | 'bomber' | 'bCopter' | 'tCopter' | 'battleship' | 'cruiser' | 'lander' | 'sub';

type Movement = 'foot' | 'wheels' | 'air' | 'ship' | 'lander';

interface Unit {
  id: number;
  title: string;
  movement: Movement;
}

export const UNITS: Record<UnitName, Unit> = {
  infantry: { id: 0x01, title: 'Infantry', movement: 'foot' },
  mech: { id: 0x02, title: 'Mech', movement: 'foot' },
  recon: { id: 0x06, title: 'Recon', movement: 'wheels' },
  tank: { id: 0x05, title: 'Tank', movement: 'wheels' },
  mdTank: { id: 0x03, title: 'Md Tank', movement: 'wheels' },
  neotank: { id: 0x08, title: 'Neotank', movement: 'wheels' },
  apc: { id: 0x07, title: 'APC', movement: 'wheels' },
  artillery: { id: 0x0A, title: 'Artillery', movement: 'wheels' },
  rockets: { id: 0x0B, title: 'Rockets', movement: 'wheels' },
  antiAir: { id: 0x0E, title: 'Anti-Air', movement: 'wheels' },
  missiles: { id: 0x0F, title: 'Missiles', movement: 'wheels' },
  fighter: { id: 0x10, title: 'Fighter', movement: 'air' },
  bomber: { id: 0x11, title: 'Bomber', movement: 'air' },
  bCopter: { id: 0x13, title: 'B Copter', movement: 'air' },
  tCopter: { id: 0x14, title: 'T Copter', movement: 'air' },
  battleship: { id: 0x15, title: 'Battleship', movement: 'ship' },
  cruiser: { id: 0x16, title: 'Cruiser', movement: 'ship' },
  lander: { id: 0x17, title: 'Lander', movement: 'lander' },
  sub: { id: 0x18, title: 'Sub', movement: 'ship' },
};

export const UNIT_NAMES = Object.keys(UNITS) as UnitName[];

const BY_ID = new Map(UNIT_NAMES.map(name => [UNITS[name].id, name]));

export function unitById(id: number): UnitName | null {
  return BY_ID.get(id) ?? null;
}

/** Whether a game has the unit: the Neotank came with Advance Wars 2. */
export function hasUnit(variant: GameVariant, unit: UnitName): boolean {
  return unit !== 'neotank' || variant === GameVariant.Aw2;
}

const PIPES: ReadonlySet<Terrain> = new Set(['pipe', 'seam']);
const NOT_ON_FOOT: ReadonlySet<Terrain> = new Set([...PIPES, 'sea', 'reef']);
const NOT_ON_WHEELS: ReadonlySet<Terrain> = new Set([...NOT_ON_FOOT, 'river', 'mountain']);
const FOR_SHIPS: ReadonlySet<Terrain> = new Set(['sea', 'reef', 'port']);
const FOR_LANDERS: ReadonlySet<Terrain> = new Set([...FOR_SHIPS, 'shoal']);

export function canStandOn(unit: UnitName, terrain: Terrain): boolean {
  switch (UNITS[unit].movement) {
    case 'foot': return !NOT_ON_FOOT.has(terrain);
    case 'wheels': return !NOT_ON_WHEELS.has(terrain);
    case 'air': return !PIPES.has(terrain);
    case 'ship': return FOR_SHIPS.has(terrain);
    case 'lander': return FOR_LANDERS.has(terrain);
  }
}
