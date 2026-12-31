import { expect, test } from "vitest";
import { GameVariant } from "../src/emulator/link/awProtocol";
import { DesignMap, MAP_CELLS, MAP_HEIGHT, MAP_WIDTH, mapBytes, readMap } from "../src/maps/mapData";
import { mapCode, mapFileName, mapFromCode } from "../src/maps/mapFile";
import { Army, mapTerrain } from "../src/maps/terrain";

const SEA = 0x0A, FOREST_OF_AW1 = 0x04, BLUE_BASE = 0x1CB, NEUTRAL_CITY = 0x1C2, BLUE_LAB = 0x1DB;
const INFO_AT = { [GameVariant.Aw1]: 1204, [GameVariant.Aw2]: 1202 };
const UNITS_AT = { [GameVariant.Aw1]: 1229, [GameVariant.Aw2]: 1227 };
const TILES_AT = { [GameVariant.Aw1]: 4, [GameVariant.Aw2]: 2 };

/** A map for a game: plains, except for the tiles and units given by their place. */
function makeMap(variant: GameVariant, name: string, tiles: Record<number, number> = {}, units: Record<number, number> = {}): Uint8Array {
  const bytes = new Uint8Array(mapBytes(variant));
  bytes.set(variant === GameVariant.Aw1 ? [MAP_WIDTH, 0, MAP_HEIGHT, 0] : [MAP_WIDTH, MAP_HEIGHT]);
  for (let i = 0; i < MAP_CELLS; i++) {
    const tile = tiles[i] ?? 1;
    bytes.set([tile & 0xFF, tile >> 8], TILES_AT[variant] + 2 * i);
    bytes[UNITS_AT[variant] + i] = units[i] ?? 0;
  }
  bytes.set(new TextEncoder().encode(name), INFO_AT[variant]);
  bytes[INFO_AT[variant] + 0x11] = 2;
  bytes[INFO_AT[variant] + 0x17] = 7;
  return bytes;
}

test.each([GameVariant.Aw1, GameVariant.Aw2])("A map file is read for its game (%s)", variant => {
  const map = readMap(makeMap(variant, "Bean Island"))!;
  expect(map.variant).toBe(variant);
  expect(map.info).toEqual({ name: "Bean Island", players: 2, properties: 7 });
  expect(mapFileName(map)).toBe(variant === GameVariant.Aw1 ? "Bean Island.aw1map" : "Bean Island.aw2map");
});

test("Terrain, owners and units are read alike in both games", () => {
  for (const variant of [GameVariant.Aw1, GameVariant.Aw2]) {
    const tank = 5, blueMoon = 1 << 6;
    const terrain = mapTerrain(readMap(makeMap(variant, "T", { 0: SEA, 1: NEUTRAL_CITY, 2: BLUE_BASE, 3: FOREST_OF_AW1, 30: BLUE_LAB }, { 31: tank | blueMoon }))!);
    expect([0, 1, 2].map(x => terrain.terrain(x, 0))).toEqual(["sea", "city", "base"]);
    expect([1, 2].map(x => terrain.owner(x, 0))).toEqual([Army.Neutral, Army.BlueMoon]);
    expect(terrain.terrain(3, 0)).toBe(variant === GameVariant.Aw1 ? "forest" : "plain");
    expect([terrain.terrain(0, 1), terrain.owner(0, 1)]).toEqual(["lab", Army.BlueMoon]);
    expect(terrain.unit(1, 1)).toEqual({ unit: "tank", army: Army.BlueMoon });
    expect(terrain.unit(0, 0)).toBeNull();
  }
});

test("A link carries a map and nothing else", async () => {
  const map = new DesignMap(GameVariant.Aw2, makeMap(GameVariant.Aw2, "Shared", { 5: SEA, 77: BLUE_BASE }));
  const code = await mapCode(map);
  expect(code).toMatch(/^[\w-]+$/);
  expect((await mapFromCode(code))!.bytes).toEqual(map.bytes);

  expect(await mapFromCode("")).toBeNull();
  expect(await mapFromCode("not a map")).toBeNull();
  expect(await mapFromCode(code.slice(0, -8))).toBeNull();
  // Far more than a map, in a short code
  const bomb = new Response(new Blob([new Uint8Array(1 << 20)]).stream().pipeThrough(new CompressionStream("deflate-raw")));
  expect(await mapFromCode(Buffer.from(await bomb.arrayBuffer()).toString("base64url"))).toBeNull();
});

test("What the games don't know doesn't count as a map", () => {
  const whole = () => makeMap(GameVariant.Aw1, "Whole");
  expect(readMap(whole())).not.toBeNull();
  expect(readMap(whole().subarray(1))).toBeNull();
  expect(readMap(new Uint8Array(mapBytes(GameVariant.Aw1)))).toBeNull();
  expect(readMap(makeMap(GameVariant.Aw1, "T", { 9: 0x200 }))).toBeNull();
  expect(readMap(makeMap(GameVariant.Aw1, "T", {}, { 9: 25 }))).toBeNull();
  // A name that doesn't end
  expect(readMap(makeMap(GameVariant.Aw1, "0123456789abcdef"))).toBeNull();
});

test("A map's name can't leave its file name", () => {
  const name = (text: string) => mapFileName(new DesignMap(GameVariant.Aw2, makeMap(GameVariant.Aw2, text)));
  expect(name("../a:b?")).toBe("_a_b_.aw2map");
  expect(name("")).toBe("Unnamed map.aw2map");
});
