import {Brush} from './mapEditing';
import {Art, paintSprite, paintTerrain, Picture} from './mapPainter';
import type {SpriteName} from './modelArt';
import {Army, PROPERTY_KINDS, Terrain, TerrainGrid} from './terrain';

/** What to paint around a terrain, three tiles by three, so that the one in the middle looks as it mostly does. */
const AROUND: Partial<Record<Terrain, Terrain[]>> = {
  shoal: ['plain', 'plain', 'plain', 'shoal', 'shoal', 'shoal', 'sea', 'sea', 'sea'],
  bridge: ['sea', 'sea', 'sea', 'bridge', 'bridge', 'bridge', 'sea', 'sea', 'sea'],
  reef: Array(9).fill('sea'),
  sea: Array(9).fill('sea'),
  road: ['plain', 'plain', 'plain', 'road', 'road', 'road', 'plain', 'plain', 'plain'],
  river: ['plain', 'plain', 'plain', 'river', 'river', 'river', 'plain', 'plain', 'plain'],
  pipe: ['plain', 'plain', 'plain', 'pipe', 'pipe', 'pipe', 'plain', 'plain', 'plain'],
  seam: ['plain', 'plain', 'plain', 'pipe', 'pipe', 'pipe', 'plain', 'plain', 'plain'],
};

/** A small picture of what a brush paints. */
export function brushPicture(brush: Exclude<Brush, { kind: 'noUnit' }>, art: Art): Picture {
  if (brush.kind === 'unit') return paintSprite(brush.unit, brush.army, art);
  const { terrain } = brush;
  if (PROPERTY_KINDS.has(terrain) || terrain === 'silo') return paintSprite(terrain as SpriteName, brush.army, art);
  const around = AROUND[terrain] ?? Array(9).fill('plain');
  const grid: TerrainGrid = {
    width: 3, height: 3,
    terrain: (x, y) => x === 1 && y === 1 ? terrain : around[3 * y + x],
    owner: () => Army.Neutral,
    bridgeDown: () => false,
    unit: () => null,
  };
  return paintTerrain(grid, art, { x: 1, y: 1, width: 1, height: 1 });
}
