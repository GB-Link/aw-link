/** Paints terrain with the pictures of a game, the way the game puts them together. */
import {GAME_TILE, GameArt, Stamp} from './gameArt';
import type {Area, Picture} from './mapPainter';
import {TerrainGrid} from './terrain';
import {shapeTile} from './tileShapes';

const SIZE = GAME_TILE;
/** The games show units this many pixels higher than the tile they are on. */
const UNIT_LIFT = 3;

export function paintGameTerrain(grid: TerrainGrid, art: GameArt, area: Area): Picture {
  const width = area.width * SIZE, height = area.height * SIZE;
  const pixels = new Uint8ClampedArray(width * height * 4), colors = new Uint32Array(pixels.buffer);
  /** Stands a stamp on a tile; what is higher than the tile goes over the one above. */
  const put = (stamp: Stamp | null, x: number, y: number, lift = 0) => {
    if (!stamp) return;
    const left = (x - area.x) * SIZE, top = (y - area.y + 1) * SIZE - stamp.height - lift;
    for (let py = Math.max(0, -top); py < stamp.height && top + py < height; py++) {
      for (let px = 0; px < stamp.width; px++) {
        const color = stamp.colors[py * stamp.width + px];
        if (color) colors[(top + py) * width + left + px] = color;
      }
    }
  };
  // With the row below, as what stands there can reach into the last one
  const everyTile = (paint: (x: number, y: number) => void) => {
    for (let y = area.y; y < Math.min(grid.height, area.y + area.height + 1); y++) {
      for (let x = area.x; x < area.x + area.width; x++) paint(x, y);
    }
  };
  everyTile((x, y) => put(art.tile(grid.tile?.(x, y) ?? shapeTile(grid, art.variant, x, y)), x, y));
  everyTile((x, y) => put(art.building(grid.terrain(x, y), grid.owner(x, y)), x, y));
  everyTile((x, y) => {
    const placed = grid.unit(x, y);
    if (placed) put(art.unit(placed.unit, placed.army), x, y, UNIT_LIFT);
  });
  return { width, height, pixels, smooth: false };
}
