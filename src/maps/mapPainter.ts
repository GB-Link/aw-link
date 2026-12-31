/**
 * Paints terrain as a picture: a design map for its preview and its editor, or the strip of country on top of the pages.
 * It takes the pictures of a game when the player has its ROM, and the page's own models otherwise.
 * A picture is plain pixels, so it can be painted without a browser.
 */
import {GameArt, stampPicture} from './gameArt';
import {paintGameTerrain} from './gamePainter';
import type {ModelArt, SpriteName} from './modelArt';
import {paintModelTerrain} from './modelPainter';
import {Army, TerrainGrid} from './terrain';

export interface Picture {
  width: number;
  height: number;
  /** RGBA, row by row. */
  pixels: Uint8ClampedArray<ArrayBuffer>;
  /** Whether it is soft when it is scaled; the pictures of a game keep their hard pixels. */
  smooth: boolean;
}

/** A part of a map, in tiles. */
export interface Area {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type Art = GameArt | ModelArt;

/** A whole map, or a part of it as it looks in the whole. */
export function paintTerrain(grid: TerrainGrid, art: Art, area: Area = { x: 0, y: 0, width: grid.width, height: grid.height }): Picture {
  return art instanceof GameArt ? paintGameTerrain(grid, art, area) : paintModelTerrain(grid, art, area);
}

/** One sprite on nothing; it is empty for what a game doesn't have. */
export function paintSprite(name: SpriteName, army: Army, art: Art): Picture {
  const smooth = !(art instanceof GameArt), stamp = art.sprite(name, army);
  return stamp ? stampPicture(stamp, smooth) : { width: 1, height: 1, pixels: new Uint8ClampedArray(4), smooth };
}
