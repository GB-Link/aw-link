import { describe, expect, test } from "vitest";
import { GameVariant } from "../src/emulator/link/awProtocol";
import { buildExample, EXAMPLE_MAPS } from "../src/maps/exampleMaps";
import { paintSprite, paintTerrain } from "../src/maps/mapPainter";
import { Model, MODEL_TILE, ModelArt, SpriteName } from "../src/maps/modelArt";
import { FRAMES } from "../src/maps/modelFrames";
import { Army, mapTerrain, Terrain, TerrainGrid } from "../src/maps/terrain";
import { UNIT_NAMES } from "../src/maps/units";

const SHEET_WIDTH = 1024;
const SHEET_HEIGHT = Math.max(...Object.values(FRAMES).map(([, y, , height]) => y + height));
const ARMIES = [Army.OrangeStar, Army.BlueMoon, Army.GreenEarth, Army.YellowComet];
const LETTERS: Record<string, Terrain> = {
  ".": "plain", "^": "mountain", f: "forest", "=": "road", "~": "river", "%": "riverBridge", "#": "bridge", w: "sea", s: "shoal", r: "reef",
  p: "pipe", x: "seam", o: "silo", u: "emptySilo", H: "hq", B: "base", C: "city", A: "airport", P: "port", L: "lab",
};

/** The real places of the pictures with invented ones on them, and a list of what was asked for and isn't there. */
class CheckedArt extends ModelArt {
  readonly missing = new Set<string>();

  constructor() {
    const sheet = new Uint32Array(SHEET_WIDTH * SHEET_HEIGHT);
    for (let i = 0; i < sheet.length; i++) sheet[i] = ((i % 5 ? 0xFF : 0x80) << 24 | (i * 2654435761 & 0xFFFFFF)) >>> 0;
    super(sheet, SHEET_WIDTH);
  }

  override model(name: string): Model | null {
    const model = super.model(name);
    if (!model) this.missing.add(name);
    return model;
  }
}

function gridOf(rows: string[], unit: TerrainGrid["unit"] = () => null, bridgeDown = false): TerrainGrid {
  return {
    width: rows[0].length, height: rows.length,
    terrain: (x, y) => LETTERS[rows[y][x]],
    owner: x => x % 5 as Army,
    bridgeDown: () => bridgeDown,
    unit,
  };
}

/** What may be missing: a large picture of everything, water around what is no ship, and a beach that gets another one. */
const needed = (art: CheckedArt) => [...art.missing].filter(name => !/^(large|wake|beach)-/.test(name));

describe("The page's own art", () => {
  test("every picture lies on the sheet", () => {
    for (const [name, [x, y, width, height]] of Object.entries(FRAMES)) {
      expect(x >= 0 && y >= 0 && width > 0 && height > 0 && x + width <= SHEET_WIDTH, name).toBe(true);
    }
  });

  test("there is a picture and a shadow of each unit, and water around each ship", () => {
    const art = new CheckedArt();
    for (const army of ARMIES) {
      for (const unit of UNIT_NAMES) {
        expect(art.standing(unit, army), unit).not.toBeNull();
        expect(art.shadow(unit, army), unit).not.toBeNull();
      }
      for (const ship of ["battleship", "cruiser", "lander", "sub"] as const) expect(art.wake(ship, army), ship).not.toBeNull();
    }
  });

  test("there is a picture of each building for every owner", () => {
    const art = new CheckedArt(), buildings: SpriteName[] = ["hq", "base", "city", "airport", "port", "lab"];
    for (const building of buildings) {
      for (const owner of [...ARMIES, Army.Neutral]) expect(art.standing(building, owner), building).not.toBeNull();
      expect(art.shadow(building, Army.Neutral), building).not.toBeNull();
    }
  });

  test("roads, rivers, pipes, ports and coasts have a picture for anything around them", () => {
    for (const [middle, around] of [["=", "=."], ["~", "~."], ["~", "~w"], ["p", "p."], ["x", "p."], ["P", "w."], ["w", "w."], ["w", "~w"], [".", "w."], ["%", "~."], ["#", "w="]]) {
      const art = new CheckedArt();
      for (let set = 0; set < 1 << 8; set++) {
        const at = (bit: number) => around[set >> bit & 1];
        const rows = [at(0) + at(1) + at(2), at(3) + middle + at(4), at(5) + at(6) + at(7)];
        for (const down of [false, true]) paintTerrain(gridOf(rows, undefined, down), art, { x: 1, y: 1, width: 1, height: 1 });
      }
      expect(needed(art), middle + around).toEqual([]);
    }
  });

  test("a beach has its own picture wherever the games have one", () => {
    // By the sides with land: up, right, down, left from the lowest bit up
    const goesOnAt: Record<number, number> = { 1: 10, 4: 10, 2: 5, 8: 5, 3: 12, 6: 9, 12: 3, 9: 6, 7: 0, 14: 0, 13: 0, 11: 0 };
    for (const [land, open] of Object.entries(goesOnAt)) {
      for (let sand = 0; sand < 16; sand++) {
        if (!(sand & ~open)) expect(FRAMES[`beach-${land}-${sand}`], `beach-${land}-${sand}`).toBeDefined();
      }
    }
  });

  test("the example maps are painted whole, and a part of a map looks like the same place in the whole", () => {
    const art = new CheckedArt();
    for (const example of EXAMPLE_MAPS) {
      const grid = mapTerrain(buildExample(example, GameVariant.Aw2)), whole = paintTerrain(grid, art);
      expect([whole.width, whole.height, whole.smooth]).toEqual([30 * MODEL_TILE, 20 * MODEL_TILE, true]);
      const colors = new Uint32Array(whole.pixels.buffer);
      expect(colors.every(color => color >>> 24 === 255), example.name).toBe(true);
      const area = { x: 7, y: 5, width: 4, height: 3 }, part = new Uint32Array(paintTerrain(grid, art, area).pixels.buffer);
      const same = part.every((color, at) => {
        const x = area.x * MODEL_TILE + at % (area.width * MODEL_TILE), y = area.y * MODEL_TILE + Math.floor(at / (area.width * MODEL_TILE));
        return colors[y * whole.width + x] === color;
      });
      expect(same, example.name).toBe(true);
    }
    expect(needed(art)).toEqual([]);
  });

  test("every unit and building can be shown alone", () => {
    const art = new CheckedArt(), names: SpriteName[] = [...UNIT_NAMES, "forest", "mountain", "reef", "hq", "base", "city", "airport", "port", "lab", "silo", "emptySilo"];
    for (const name of names) {
      const { width, height, pixels } = paintSprite(name, Army.BlueMoon, art);
      expect([pixels.length, width > 1], name).toEqual([4 * width * height, true]);
    }
  });

  test("a sprite alone is as large as there is a picture of it", () => {
    const art = new CheckedArt(), [large, small] = [paintSprite("tank", Army.OrangeStar, art), paintSprite("recon", Army.OrangeStar, art)];
    expect([large.width, small.width]).toEqual([FRAMES["large-tank-os"][2], FRAMES["recon-os"][2]]);
    expect(large.width).toBeGreaterThan(small.width);
  });
});
