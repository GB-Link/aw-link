import { describe, expect, test } from "vitest";
import { GameVariant } from "../src/emulator/link/awProtocol";
import { buildExample, EXAMPLE_MAPS } from "../src/maps/exampleMaps";
import { DesignMap, isMapName, MAP_HEIGHT, MAP_WIDTH, readMap } from "../src/maps/mapData";
import { Brush, connected, MOST_PROPERTIES, newMap, opposite, paint, Place, Symmetry, terrainsOf, whatIsMissing } from "../src/maps/mapEditing";
import { Army, mapTerrain, Terrain } from "../src/maps/terrain";
import { unitById, UnitName } from "../src/maps/units";

const INFO_AT = { [GameVariant.Aw1]: 1204, [GameVariant.Aw2]: 1202 };
const terrain = (kind: Terrain, army = Army.Neutral): Brush => ({ kind: "terrain", terrain: kind, army });

/** A map after some strokes, each with the places it goes over. */
function draw(map: DesignMap, ...strokes: [Brush, ...Place[]][]): DesignMap {
  return strokes.reduce((drawn, [brush, ...places]) => paint(drawn, places, brush, "none").map, map);
}

function facts(map: DesignMap): number[] {
  const at = INFO_AT[map.variant as keyof typeof INFO_AT];
  return [0x11, 0x17, 0x18].map(i => map.bytes[at + i]);
}

describe.each([GameVariant.Aw1, GameVariant.Aw2])("Drawing a map for a game (%s)", variant => {
  const sea = newMap(variant, "Test", "sea"), plain = newMap(variant, "Test", "plain");

  test("A new map can be read back", () => {
    expect(readMap(sea.bytes)!.info).toEqual({ name: "Test", players: 0, properties: 0 });
  });

  test("A beach goes to the coast and leaves with the land", () => {
    const land = draw(sea, [terrain("plain"), [5, 5]]);
    const beach = paint(land, [[5, 6]], terrain("shoal"), "none");
    expect(beach.refused).toBeNull();
    expect(mapTerrain(beach.map).terrain(5, 6)).toBe("shoal");
    expect(mapTerrain(draw(beach.map, [terrain("sea"), [5, 5]])).terrain(5, 6)).toBe("sea");
    expect(paint(sea, [[5, 6]], terrain("shoal"), "none").refused).not.toBeNull();
  });

  test("Roads join, and bridges go over water", () => {
    const road = draw(plain, [terrain("road"), [3, 3], [4, 3], [5, 3]]);
    const before = road.tile(4, 3), crossing = draw(road, [terrain("road"), [4, 4]]);
    expect(crossing.tile(4, 3)).not.toBe(before);
    const coast = draw(sea, [terrain("plain"), [3, 4]]);
    expect(mapTerrain(draw(coast, [terrain("bridge"), [4, 4], [5, 4]])).terrain(5, 4)).toBe("bridge");
    expect(paint(coast, [[9, 9]], terrain("bridge"), "none").refused).not.toBeNull();
    const river = draw(plain, [terrain("river"), [4, 3], [4, 4], [4, 5]], [terrain("bridge"), [4, 4]]);
    expect(mapTerrain(river).terrain(4, 4)).toBe("riverBridge");
  });

  test("An army has one headquarters", () => {
    const map = draw(plain, [terrain("hq", Army.OrangeStar), [1, 1], [8, 8]]);
    expect(mapTerrain(map).terrain(1, 1)).toBe("plain");
    expect(mapTerrain(map).owner(8, 8)).toBe(Army.OrangeStar);
  });

  test("The games learn how many can play and how much there is to own", () => {
    const hqs = draw(plain, [terrain("hq", Army.OrangeStar), [1, 1]], [terrain("hq", Army.BlueMoon), [28, 18]]);
    expect(facts(hqs)).toEqual([0, 2, 2]);
    expect(whatIsMissing(hqs)).toContain("Orange Star");
    const bases = draw(hqs, [terrain("base", Army.OrangeStar), [2, 1]], [{ kind: "unit", unit: "infantry", army: Army.BlueMoon }, [27, 18]], [terrain("city"), [9, 9], [10, 9], [11, 9]]);
    expect(facts(bases)).toEqual([2, 6, 4]);
    expect(whatIsMissing(bases)).toBeNull();
  });

  test("There is room for so many properties", () => {
    const everywhere = Array.from({ length: MOST_PROPERTIES + 1 }, (_, i): Place => [i % MAP_WIDTH, Math.floor(i / MAP_WIDTH)]);
    const { map, refused } = paint(plain, everywhere, terrain("city"), "none");
    expect(map.info.properties).toBe(MOST_PROPERTIES);
    expect(refused).not.toBeNull();
  });

  test("Units stand where they could go, and leave when the ground changes", () => {
    const tank: Brush = { kind: "unit", unit: "tank", army: Army.OrangeStar };
    expect(paint(sea, [[4, 4]], tank, "none").refused).not.toBeNull();
    const map = draw(plain, [tank, [4, 4]]);
    expect(mapTerrain(map).unit(4, 4)).toEqual({ unit: "tank", army: Army.OrangeStar });
    expect(mapTerrain(draw(map, [terrain("sea"), [4, 4]])).unit(4, 4)).toBeNull();
    expect(mapTerrain(draw(map, [{ kind: "noUnit" }, [4, 4]])).unit(4, 4)).toBeNull();
  });

  test("The other half is painted for the army across", () => {
    for (const symmetry of ["sides", "topBottom", "turned"] as Symmetry[]) {
      const grid = mapTerrain(paint(plain, [[3, 2]], terrain("base", Army.OrangeStar), symmetry).map);
      const [x, y] = opposite(3, 2, symmetry);
      expect([grid.terrain(x, y), grid.owner(x, y)]).toEqual(["base", Army.BlueMoon]);
    }
  });

  test("Filling takes what hangs together", () => {
    const wall = draw(plain, [terrain("sea"), ...Array.from({ length: MAP_HEIGHT }, (_, y): Place => [10, y])]);
    expect(connected(wall, [0, 0]).length).toBe(10 * MAP_HEIGHT);
  });

  test("A map keeps everything else under a new name", () => {
    const renamed = plain.renamed("Other");
    expect(renamed.info.name).toBe("Other");
    expect(renamed.renamed("Test").bytes).toEqual(plain.bytes);
  });
});

test("Only Advance Wars 2 has pipes, and a seam needs a straight one", () => {
  const pipe: [Brush, ...Place[]] = [terrain("pipe"), [4, 4], [5, 4], [6, 4], [7, 4]];
  expect(terrainsOf(GameVariant.Aw1)).not.toContain("pipe");
  const map = draw(newMap(GameVariant.Aw2, "", "plain"), pipe);
  expect(mapTerrain(draw(map, [terrain("seam"), [5, 4]])).terrain(5, 4)).toBe("seam");
  expect(paint(map, [[9, 9]], terrain("seam"), "none").refused).not.toBeNull();
  expect(paint(draw(map, [terrain("seam"), [5, 4]]), [[6, 4]], terrain("seam"), "none").refused).not.toBeNull();
});

test("Names are what the games can show", () => {
  expect(["", "Bean Island", "a-b (2)!"].every(isMapName)).toBe(true);
  expect(["Thirteen char", "Größe", "a\nb"].some(isMapName)).toBe(false);
});

test.each(EXAMPLE_MAPS.map(example => [example.name, example] as const))("The example map %s can be played", (name, example) => {
  expect(isMapName(name)).toBe(true);
  expect(example.rows.length).toBe(MAP_HEIGHT);
  expect(example.rows.every(row => row.length === MAP_WIDTH)).toBe(true);
  for (const variant of example.onlyAw2 ? [GameVariant.Aw2] : [GameVariant.Aw1, GameVariant.Aw2]) {
    const refused: string[] = [];
    const map = buildExample(example, variant, reason => refused.push(reason));
    expect(refused).toEqual([]);
    expect(readMap(map.bytes)).not.toBeNull();
    expect(whatIsMissing(map)).toBeNull();
    expect(map.info.players).toBeGreaterThanOrEqual(2);
  }
});

/** How far a unit gets and hits in one turn at most. Those that fire from afar don't move first. */
const REACH: Record<UnitName, number> = {
  infantry: 4, mech: 3, recon: 9, tank: 7, mdTank: 6, neotank: 7, apc: 0, artillery: 3, rockets: 5, antiAir: 7, missiles: 5,
  fighter: 10, bomber: 8, bCopter: 7, tCopter: 0, battleship: 6, cruiser: 7, lander: 0, sub: 6,
};

test.each(EXAMPLE_MAPS.filter(example => example.armies).map(example => [example.name, example] as const))("The armies on %s start out of each other's reach", (_, example) => {
  const map = buildExample(example, GameVariant.Aw2), { players } = map.info;
  const units = Array.from({ length: MAP_HEIGHT * MAP_WIDTH }, (_, at) => ({ x: at % MAP_WIDTH, y: Math.floor(at / MAP_WIDTH), placed: map.unit(at % MAP_WIDTH, Math.floor(at / MAP_WIDTH)) }))
    .filter(({ placed }) => placed).map(({ x, y, placed }) => ({ x, y, army: placed >> 6, unit: unitById(placed & 0x3F)! }));
  const armies = Array.from({ length: players }, (_, army) => units.filter(unit => unit.army === army).map(({ unit }) => unit).sort());
  expect(units.length).toBe(map.unitCount);
  if (example.armies!.mirror) for (const army of armies) expect(army).toEqual(armies[0]);
  for (const one of units) {
    const near = units.filter(other => other.army !== one.army && Math.abs(other.x - one.x) + Math.abs(other.y - one.y) <= REACH[one.unit]);
    expect(near, `${one.unit} at ${one.x}, ${one.y}`).toEqual([]);
  }
});

test("Units without a mirror belong to the army with the nearest headquarters", () => {
  const rows = [["H", ...Array(28).fill("."), "H"].join(""), ...Array(MAP_HEIGHT - 1).fill(".".repeat(MAP_WIDTH))];
  const map = buildExample({ name: "Two", about: "", rows, armies: { rows: ["", ".t" + ".".repeat(24) + "a"] } }, GameVariant.Aw1);
  expect([map.unit(1, 1) >> 6, map.unit(26, 1) >> 6]).toEqual([Army.OrangeStar, Army.BlueMoon]);
  expect([map.unit(1, 1), map.unit(26, 1)].map(placed => unitById(placed & 0x3F))).toEqual(["tank", "artillery"]);
  expect(map.unitCount).toBe(2);
});
