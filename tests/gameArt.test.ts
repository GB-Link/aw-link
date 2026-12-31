import { describe, expect, test } from "vitest";
import { GameVariant } from "../src/emulator/link/awProtocol";
import { GameArt, stampPicture } from "../src/maps/gameArt";
import { paintSprite, paintTerrain } from "../src/maps/mapPainter";
import { Army, TerrainGrid } from "../src/maps/terrain";

// Where the American Advance Wars 2 keeps its pictures
const TILES = 0xBD1EC, TILE_COLORS = 0xBF8C4, SHAPES = 0xBFBC4, BUILDINGS = 0xD0044, BUILDING_COLORS = 0xD3DE4, UNITS = 0x10BE60, UNIT_COLORS = 0x10E6E0;
const SMALL_TILES = 0x300;
const RED = 0x001F, GREEN = 0x03E0, BLUE = 0x7C00, WHITE = 0x7FFF;
const PIXEL = { red: 0xFF0000FF, green: 0xFF00FF00, blue: 0xFFFF0000, white: 0xFFFFFFFF };

/** Small tiles packed as the console packs them: small tile 1 is all ink 1, 2 has ink 2 in its left upper pixel alone, the others are empty. */
function packedTiles(): number[] {
  const size = SMALL_TILES * 32, out = [0x10, size & 0xFF, size >> 8 & 0xFF, size >> 16];
  const literal = (bytes: number[]) => { for (let i = 0; i < bytes.length; i += 8) out.push(0, ...bytes.slice(i, i + 8)); };
  literal([...Array(32).fill(0), ...Array(32).fill(0x11), 2, 0, 0, 0, 0, 0, 0, 0]);
  // The rest repeats the byte before it, up to 18 at a time
  for (let left = size - 72; left > 0;) {
    const flagsAt = out.push(0) - 1;
    for (let bit = 0x80; bit && left > 0; bit >>= 1) {
      const count = Math.min(18, left);
      out[flagsAt] |= bit;
      out.push((count - 3) << 4, 0);
      left -= count;
    }
  }
  return out;
}

/** A ROM with a few invented pictures at the places of the real ones. */
function inventedRom(code = "AW2E"): Uint8Array {
  const rom = new Uint8Array(0x120000);
  const put16 = (at: number, ...values: number[]) => values.forEach((value, i) => rom.set([value & 0xFF, value >> 8], at + 2 * i));
  rom.set([...code].map(letter => letter.charCodeAt(0)), 0xAC);
  rom.set(packedTiles(), TILES);
  put16(TILE_COLORS, 0, GREEN, WHITE);
  put16(TILE_COLORS + 0x20, 0, BLUE, RED);
  // Tile 1: green on the left, blue on the right; tile 0x2A: the dot in all four corners
  put16(SHAPES + 8, 0x0001, 0x1001, 0x0001, 0x1001);
  put16(SHAPES + 8 * 0x2A, 0x0002, 0x0402, 0x0802, 0x0C02);
  // The city is at 0x380 of the buildings, two tiles high with its upper one empty; nobody's colors come first
  rom.fill(0x11, BUILDINGS + 0x380 + 0x80, BUILDINGS + 0x380 + 0x100);
  put16(BUILDING_COLORS, 0, WHITE);
  put16(BUILDING_COLORS + 0x20, 0, RED);
  // The tank is the third unit; only its left upper pixel is there
  rom[UNITS + 2 * 0x80] = 1;
  put16(UNIT_COLORS, 0, RED);
  put16(UNIT_COLORS + 0x20, 0, BLUE);
  return rom;
}

const colorAt = (picture: { width: number; pixels: Uint8ClampedArray<ArrayBuffer> }, x: number, y: number) => new Uint32Array(picture.pixels.buffer)[y * picture.width + x];

describe("Art of the games", () => {
  const art = GameArt.read(inventedRom(), GameVariant.Aw2)!;

  test("only a known release has art, and only of its own game", () => {
    expect(art).not.toBeNull();
    expect(GameArt.read(inventedRom(), GameVariant.Aw1)).toBeNull();
    expect(GameArt.read(inventedRom("AXVE"), GameVariant.Aw2)).toBeNull();
    expect(GameArt.read(new Uint8Array(0x100), GameVariant.Aw2)).toBeNull();
    const damaged = inventedRom();
    damaged[TILES] = 0;
    expect(GameArt.read(damaged, GameVariant.Aw2)).toBeNull();
  });

  test("a tile is put together from four small ones, turned as they should be", () => {
    const plain = stampPicture(art.tile(0x01)), sea = stampPicture(art.tile(0x2A));
    expect([colorAt(plain, 0, 0), colorAt(plain, 7, 15), colorAt(plain, 8, 0), colorAt(plain, 15, 15)]).toEqual([PIXEL.green, PIXEL.green, PIXEL.blue, PIXEL.blue]);
    expect([[0, 0], [15, 0], [0, 15], [15, 15]].map(([x, y]) => colorAt(sea, x, y))).toEqual(Array(4).fill(PIXEL.white));
    expect(new Uint32Array(sea.pixels.buffer).filter(Boolean).length).toBe(4);
  });

  test("buildings and units have the colors of their army, and look toward the enemy", () => {
    const [free, owned] = [Army.Neutral, Army.OrangeStar].map(army => paintSprite("city", army, art));
    expect([free.height, colorAt(free, 3, 3), colorAt(owned, 3, 3)]).toEqual([16, PIXEL.white, PIXEL.red]);
    const [right, left] = [Army.OrangeStar, Army.BlueMoon].map(army => paintSprite("tank", army, art));
    expect([colorAt(right, 15, 0), colorAt(right, 0, 0)]).toEqual([PIXEL.red, 0]);
    expect([colorAt(left, 0, 0), colorAt(left, 15, 0)]).toEqual([PIXEL.blue, 0]);
  });

  test("a map is painted from them, a part of it like the whole", () => {
    const grid: TerrainGrid = {
      width: 3, height: 3,
      terrain: (x, y) => x === 1 && y === 2 ? "city" : "plain",
      owner: () => Army.OrangeStar,
      bridgeDown: () => false,
      unit: (x, y) => x === 1 && y === 1 ? { unit: "tank", army: Army.BlueMoon } : null,
      tile: () => 0x01,
    };
    const whole = paintTerrain(grid, art), part = paintTerrain(grid, art, { x: 1, y: 0, width: 2, height: 1 });
    // The unit stands three pixels higher than its tile
    expect([colorAt(whole, 16, 13), colorAt(whole, 16, 16)]).toEqual([PIXEL.blue, PIXEL.green]);
    expect([colorAt(whole, 20, 40), colorAt(whole, 20, 31)]).toEqual([PIXEL.red, PIXEL.green]);
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 32; x++) expect(colorAt(part, x, y)).toBe(colorAt(whole, x + 16, y));
    }
  });

  test("what a game doesn't have is an empty picture", () => {
    expect(paintSprite("neotank", Army.OrangeStar, GameArt.read(inventedRom(), GameVariant.Aw2)!).pixels.length).toBeGreaterThan(4);
    const nobody = paintSprite("emptySilo", Army.Neutral, { sprite: () => null } as unknown as GameArt);
    expect([nobody.width, nobody.height, ...nobody.pixels]).toEqual([1, 1, 0, 0, 0, 0]);
  });
});
