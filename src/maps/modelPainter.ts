/** Paints terrain with the page's own models: water, land with its coasts, the shadows, and what stands on all of it. */
import type {Area, Picture} from './mapPainter';
import {Model, MODEL_TILE, ModelArt} from './modelArt';
import {chance, ModelTiles} from './modelTiles';
import {Army, TerrainGrid} from './terrain';

const SIZE = MODEL_TILE;
/** What is this many tiles away can still change how a tile looks. */
export const REACH = 2;

type Ink = readonly [red: number, green: number, blue: number];

/** The water by the pixels to the nearest land, and the open sea. */
const WATER: readonly (readonly [until: number, ink: Ink])[] = [[2.6, [226, 249, 255]], [9, [104, 200, 250]], [18, [82, 156, 248]]];
const SEA: Ink = [70, 124, 240], GLINT: Ink = [122, 176, 252];
const FAR = 24;
/** No surf gets this far from the land. */
const SURF_END = 21;
const SHADOW: Ink = [16, 26, 62], SHADOW_STRENGTH = 0.55;

export function paintModelTerrain(grid: TerrainGrid, art: ModelArt, area: Area): Picture {
  return new ModelPainter(grid, art, area).paint();
}

/** Works in the pixels of the whole map, but only on the wanted part and the tiles around it. */
class ModelPainter {
  /** The part in tiles, with what is around it, and its size in pixels. */
  private readonly tiles: Area;
  private readonly shapes: ModelTiles;
  private readonly width: number;
  private readonly height: number;
  private readonly pixels: Uint8ClampedArray<ArrayBuffer>;
  /** The same pixels, each as one number. */
  private readonly colors: Uint32Array<ArrayBuffer>;

  constructor(private readonly grid: TerrainGrid, private readonly art: ModelArt, private readonly wanted: Area) {
    const x = Math.max(0, wanted.x - REACH), y = Math.max(0, wanted.y - REACH);
    this.tiles = {
      x, y, width: Math.min(grid.width, wanted.x + wanted.width + REACH) - x, height: Math.min(grid.height, wanted.y + wanted.height + REACH) - y,
    };
    this.shapes = new ModelTiles(grid, name => !!art.model(name));
    this.width = this.tiles.width * SIZE;
    this.height = this.tiles.height * SIZE;
    this.pixels = new Uint8ClampedArray(4 * this.width * this.height);
    this.colors = new Uint32Array(this.pixels.buffer);
  }

  paint(): Picture {
    this.everyTile((x, y) => this.shapes.ground(x, y).forEach(name => this.put(this.art.model(name), x, y)));
    this.water();
    this.shadows();
    this.everyTile((x, y) => {
      const built = this.shapes.built(x, y), standing = this.shapes.standing(x, y);
      if (built) this.put(this.art.model(built), x, y);
      if (standing) this.put(this.art.standing(standing, this.grid.owner(x, y), this.shapes.variant(x, y)), x, y);
    });
    // Over everything else, as nothing may hide a unit
    this.everyTile((x, y, terrain) => {
      const placed = this.grid.unit(x, y);
      if (!placed) return;
      if (terrain !== 'port') this.put(this.art.wake(placed.unit, placed.army), x, y);
      this.put(this.art.standing(placed.unit, placed.army), x, y);
    });
    return this.cut();
  }

  /** The wanted part alone. */
  private cut(): Picture {
    const { wanted, tiles } = this, width = wanted.width * SIZE, height = wanted.height * SIZE;
    if (width === this.width && height === this.height) return { width, height, pixels: this.pixels, smooth: true };
    const pixels = new Uint8ClampedArray(4 * width * height);
    for (let y = 0; y < height; y++) {
      const from = 4 * (((wanted.y - tiles.y) * SIZE + y) * this.width + (wanted.x - tiles.x) * SIZE);
      pixels.set(this.pixels.subarray(from, from + 4 * width), 4 * y * width);
    }
    return { width, height, pixels, smooth: true };
  }

  /** From the top down, as what is lower on the map is in front. */
  private everyTile(paint: (x: number, y: number, terrain: string) => void): void {
    const { x: x0, y: y0, width, height } = this.tiles;
    for (let y = y0; y < y0 + height; y++) {
      for (let x = x0; x < x0 + width; x++) paint(x, y, this.grid.terrain(x, y));
    }
  }

  // ==================== Water and shadows ====================

  /** Fills what the land leaves open, lighter toward the shore. */
  private water(): void {
    const { width, height, pixels, colors } = this, left = this.tiles.x * SIZE, top = this.tiles.y * SIZE;
    if (colors.every(color => color >>> 24 === 255)) return;
    const shore = this.fromLand(), sway = Float64Array.from({ length: width }, (_, x) => 2 * Math.sin((left + x) * 0.05));
    for (let y = 0, at = 0; y < height; y++) {
      const rowSway = 2 * Math.sin((top + y) * 0.07);
      for (let x = 0; x < width; x++, at++) {
        const alpha = colors[at] >>> 24;
        if (alpha === 255) continue;
        let ink = SEA;
        if (shore[at] < SURF_END) {
          // The surf comes and goes along the shore
          const wave = Math.sin((left + x) * 0.19 + rowSway) + Math.sin((top + y) * 0.23 + sway[x]);
          for (let i = WATER.length - 1; i >= 0; i--) {
            if (shore[at] < WATER[i][0] + (i ? 1.1 : 0.45) * wave) ink = WATER[i][1];
          }
        }
        for (let part = 0, to = 4 * at; part < 3; part++, to++) pixels[to] = (pixels[to] * alpha + ink[part] * (255 - alpha)) / 255;
        pixels[4 * at + 3] = 255;
      }
    }
    this.everyTile((x, y, terrain) => {
      if (terrain === 'sea') this.glints(x, y, shore);
    });
  }

  /** How many pixels each place is from the land, as far as it matters: once from the top left and once back. */
  private fromLand(): Float32Array {
    const { width, height, colors } = this, away = new Float32Array(width * height);
    let isAllLand = true;
    for (let at = 0; at < away.length; at++) {
      if (colors[at] >>> 24 >= 128) continue;
      away[at] = FAR;
      isAllLand = false;
    }
    if (isAllLand) return away;
    for (const way of [1, -1]) {
      for (let row = 0, at = way > 0 ? 0 : away.length - 1; row < height; row++) {
        for (let column = 0; column < width; column++, at += way) {
          let least = away[at];
          if (!least) continue;
          if (column > 0) least = Math.min(least, away[at - way] + 1);
          if (row > 0) {
            const before = at - way * width;
            least = Math.min(least, away[before] + 1);
            if (column > 0) least = Math.min(least, away[before - way] + Math.SQRT2);
            if (column < width - 1) least = Math.min(least, away[before + way] + Math.SQRT2);
          }
          away[at] = least;
        }
      }
    }
    return away;
  }

  /** Light on the waves of the open sea: short strokes, each with a smaller one below. */
  private glints(x: number, y: number, shore: Float32Array): void {
    for (let i = 0; i < 2; i++) {
      if (chance(x, y, 4 + i) < 0.45) continue;
      const left = (x - this.tiles.x) * SIZE + 4 + Math.floor(chance(x, y, 6 + i) * 26), top = (y - this.tiles.y) * SIZE + 7 + 22 * i + Math.floor(chance(x, y, 8 + i) * 10);
      for (const [dx, dy, length] of [[0, 0, 11], [5, 4, 8]]) {
        for (let px = 0; px < length; px++) {
          const at = (top + dy) * this.width + left + dx + px;
          for (const [row, strength] of [[0, 0.9], [1, px && px < length - 1 ? 0.45 : 0]]) {
            if (shore[at + row * this.width] >= FAR) this.mix(4 * (at + row * this.width), GLINT, strength);
          }
        }
      }
    }
  }

  /** The darkest of all shadows at a place counts, so that the ones side by side become one. */
  private shadows(): void {
    const dark = new Uint8Array(this.width * this.height);
    const cast = (model: Model | null, x: number, y: number) => this.overlap(model, x, y, (at, color) => {
      const alpha = color >>> 24;
      if (alpha > dark[at]) dark[at] = alpha;
    });
    this.everyTile((x, y) => {
      const built = this.shapes.built(x, y), standing = this.shapes.standing(x, y);
      if (built) cast(this.art.model(`shadow-${built}`), x, y);
      if (standing) cast(this.art.shadow(standing, Army.Neutral, this.shapes.variant(x, y)), x, y);
      const placed = this.grid.unit(x, y);
      if (placed) cast(this.art.shadow(placed.unit, placed.army), x, y);
    });
    for (let at = 0; at < dark.length; at++) {
      if (dark[at]) this.mix(4 * at, SHADOW, dark[at] / 255 * SHADOW_STRENGTH);
    }
  }

  // ==================== Pixels ====================

  private mix(at: number, ink: Ink, strength: number): void {
    const { pixels } = this;
    for (let part = 0; part < 3; part++) pixels[at + part] += (ink[part] - pixels[at + part]) * strength;
  }

  /** Goes through the pixels of a model that are in this picture. */
  private overlap(model: Model | null, x: number, y: number, each: (at: number, color: number) => void): void {
    if (!model) return;
    const left = (x - this.tiles.x) * SIZE + model.left, top = (y - this.tiles.y) * SIZE + model.top;
    const firstX = Math.max(0, -left), lastX = Math.min(model.width, this.width - left), lastY = Math.min(model.height, this.height - top);
    for (let py = Math.max(0, -top); py < lastY; py++) {
      const row = (top + py) * this.width + left;
      for (let px = firstX; px < lastX; px++) {
        const color = model.colors[py * model.width + px];
        if (color >>> 24) each(row + px, color);
      }
    }
  }

  /** Lays a model over what is there already. */
  private put(model: Model | null, x: number, y: number): void {
    const { pixels, colors } = this;
    this.overlap(model, x, y, (at, color) => {
      const over = color >>> 24, behind = colors[at] >>> 24;
      if (over === 255 || !behind) {
        colors[at] = color;
        return;
      }
      const to = 4 * at, under = behind * (255 - over) / 255, sum = over + under;
      pixels[to] = ((color & 0xFF) * over + pixels[to] * under) / sum;
      pixels[to + 1] = ((color >>> 8 & 0xFF) * over + pixels[to + 1] * under) / sum;
      pixels[to + 2] = ((color >>> 16 & 0xFF) * over + pixels[to + 2] * under) / sum;
      pixels[to + 3] = sum;
    });
  }
}
