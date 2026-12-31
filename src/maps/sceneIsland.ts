/** What the 3D map view's land rests on: a block under each tile, so that the map is a piece of ground in the sky. */
import {BufferGeometry, Color, Float32BufferAttribute, Group, Mesh, MeshLambertMaterial} from 'three';
import {chance} from './modelTiles';
import {SEA_LEVEL} from './sceneWater';
import type {Terrain, TerrainGrid} from './terrain';

/** How far down the models of the tiles go. */
const MODEL_DEPTH = 1;
/** The sides of a block are this many colored squares wide. */
const SQUARES = 4;
/** The most blocks under the middle of a map. */
const DEEPEST = 6;
const SOIL = [0x8A5A3A, 0x7E5033, 0x96643F, 0x744A30], SAND = [0xD9B36A, 0xCFA65D, 0xE2BF79, 0xC79C55], ROCK = [0x7C7F8E, 0x70727F, 0x888B9A, 0x666875];
const GRASS = [0x8DB822, 0x9CC728, 0x84AC20, 0x94BF25];
const WATER_EDGE = 0x8FD2FB, WATER = 0x3F74E4;
const WET: ReadonlySet<Terrain> = new Set(['sea', 'reef', 'bridge', 'shoal']);
/** Ground without grass right at its edge. */
const BARE: ReadonlySet<Terrain> = new Set([...WET, 'river', 'riverBridge', 'port']);
/** How much darker the rim of a block is, which shows where the next one starts. */
const RIM = 0.84;
const SIDES = [[0, 1], [1, 0], [0, -1], [-1, 0]] as const;

type Point = readonly [x: number, y: number, z: number];

/** Collects squares of one color each. */
class Squares {
  private readonly points: number[] = [];
  private readonly colors: number[] = [];
  private readonly color = new Color();

  /** Its corners go around it, against the clock as seen from outside. */
  add(a: Point, b: Point, c: Point, d: Point, color: number, light = 1): void {
    const { r, g, b: blue } = this.color.set(color).multiplyScalar(light);
    for (const point of [a, b, c, a, c, d]) {
      this.points.push(...point);
      this.colors.push(r, g, blue);
    }
  }

  mesh(): Mesh<BufferGeometry, MeshLambertMaterial> {
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute(this.points, 3));
    geometry.setAttribute('color', new Float32BufferAttribute(this.colors, 3));
    geometry.computeVertexNormals();
    return new Mesh(geometry, new MeshLambertMaterial({ vertexColors: true }));
  }
}

export class SceneIsland {
  readonly root = new Group();
  /** How far down the edge of the map goes at most. */
  readonly edgeDepth: number;

  constructor(private readonly grid: TerrainGrid, private readonly tile: number) {
    this.edgeDepth = 3 * tile;
    this.root.add(this.blocks(), this.grassEdge(), this.waterSides());
  }

  dispose(): void {
    for (const mesh of this.root.children as Mesh<BufferGeometry, MeshLambertMaterial>[]) {
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
  }

  /** How many blocks are under a tile, the one it is part of counted in: more toward the middle, one at the corners. */
  private depth(x: number, y: number): number {
    const { width, height } = this.grid;
    if (x < 0 || y < 0 || x >= width || y >= height) return 0;
    const inward = (at: number, size: number) => 1 - ((2 * at + 1) / size - 1) ** 2, across = inward(x, width), along = inward(y, height);
    const shape = Math.max(across, along) ** 0.6 * (0.5 + 0.9 * Math.min(across, along));
    // Blocks beside each other are often as deep
    const uneven = 0.6 * chance(x >> 1, y >> 1, 5) + 0.4 * chance(x, y, 6);
    return Math.min(DEEPEST, 1 + Math.floor(3.1 * shape + 1.6 * uneven));
  }

  private blocks(): Mesh<BufferGeometry, MeshLambertMaterial> {
    const { grid, tile } = this, squares = new Squares(), half = tile / 2, step = tile / SQUARES;
    for (let y = 0; y < grid.height; y++) {
      for (let x = 0; x < grid.width; x++) {
        const depth = this.depth(x, y), left = tile * x - half, back = tile * y - half, bottom = -tile * depth, top = WET.has(grid.terrain(x, y)) ? SAND : SOIL;
        const color = (layer: number, a: number, b: number) => (layer ? ROCK : top)[Math.floor(4 * chance(a + 61 * x + 7 * layer, b + 53 * y, 9 + layer))];
        for (const [dx, dy] of SIDES) {
          for (let layer = this.depth(x + dx, y + dy); layer < depth; layer++) {
            for (let row = 0; row < SQUARES; row++) {
              const high = Math.min(-tile * layer - step * row, -MODEL_DEPTH), low = -tile * layer - step * (row + 1);
              if (low >= high) continue;
              for (let column = 0; column < SQUARES; column++) {
                const from = step * column, to = from + step;
                const at = (along: number, level: number) => this.onSide(x, y, dx, dy, along, level), isRim = column === SQUARES - 1 || row === SQUARES - 1;
                squares.add(at(from, low), at(to, low), at(to, high), at(from, high), color(layer, column, row), isRim ? RIM : 1);
              }
            }
          }
        }
        squares.add([left, bottom, back], [left + tile, bottom, back], [left + tile, bottom, back + tile], [left, bottom, back + tile], color(depth - 1, 0, 0));
      }
    }
    return squares.mesh();
  }

  /** A point on the side of a tile, from the left as one looks at it, and `out` of it. */
  private onSide(x: number, y: number, dx: number, dy: number, along: number, level: number, out = 0): Point {
    const half = this.tile / 2, across = half + out, left = along - half;
    return [this.tile * x + dx * across + dy * left, level, this.tile * y + dy * across - dx * left];
  }

  /** The grass hangs over the edge of the map, farther in some places. */
  private grassEdge(): Mesh<BufferGeometry, MeshLambertMaterial> {
    const { grid, tile } = this, squares = new Squares(), blades = 2 * SQUARES, step = tile / blades;
    for (let y = 0; y < grid.height; y++) {
      for (let x = 0; x < grid.width; x++) {
        if (BARE.has(grid.terrain(x, y))) continue;
        for (const [dx, dy] of SIDES) {
          if (this.depth(x + dx, y + dy)) continue;
          for (let blade = 0; blade < blades; blade++) {
            const luck = (salt: number) => chance(blade + 31 * x, 17 * y + dx + 2 * dy, salt), low = -step * (1 + Math.floor(2 * luck(7)));
            const at = (along: number, level: number) => this.onSide(x, y, dx, dy, along, level, 0.02);
            squares.add(at(step * blade, low), at(step * blade + step, low), at(step * blade + step, 0), at(step * blade, 0), GRASS[Math.floor(4 * luck(8))]);
          }
        }
      }
    }
    return squares.mesh();
  }

  /** Where water reaches the edge of the map one sees it from the side. The land stands before the rest of it. */
  private waterSides(): Mesh<BufferGeometry, MeshLambertMaterial> {
    const { grid, tile } = this, squares = new Squares(), inset = 0.02, half = tile / 2 - inset, right = tile * (grid.width - 1) + half, front = tile * (grid.height - 1) + half;
    const corners = [[-half, front], [right, front], [right, -half], [-half, -half]] as const;
    corners.forEach(([x, z], i) => {
      const [nx, nz] = corners[(i + 1) % 4];
      for (const [high, low, color] of [[SEA_LEVEL, SEA_LEVEL - 0.14, WATER_EDGE], [SEA_LEVEL - 0.14, -MODEL_DEPTH, WATER]]) {
        squares.add([x, low, z], [nx, low, nz], [nx, high, nz], [x, high, z], color);
      }
    });
    return squares.mesh();
  }
}
