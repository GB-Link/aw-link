import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { Box3 } from "three";
import { describe, expect, test } from "vitest";
import { GameVariant } from "../src/emulator/link/awProtocol";
import { buildExample, EXAMPLE_MAPS } from "../src/maps/exampleMaps";
import { ARMY_MARKS } from "../src/maps/modelArt";
import { FRAMES } from "../src/maps/modelFrames";
import { ModelTiles } from "../src/maps/modelTiles";
import { SceneIsland } from "../src/maps/sceneIsland";
import { Army, mapTerrain } from "../src/maps/terrain";
import { UNIT_NAMES, UNITS } from "../src/maps/units";

interface Gltf {
  nodes: { name: string; mesh?: number }[];
  meshes: { primitives: { attributes: Record<string, number> }[] }[];
  animations?: { name: string }[];
}

/** What a packed glTF file says it holds. */
function contents(name: string): Gltf {
  const file = gunzipSync(readFileSync(`${import.meta.dirname}/../public/art/${name}`));
  return JSON.parse(file.subarray(20, 20 + file.readUInt32LE(12)).toString());
}

const pieces = contents("pieces.bin"), units = contents("units.bin");
const names = new Set(pieces.nodes.map(({ name }) => name)), rigs = new Map(units.nodes.map(node => [node.name, node]));
const moves = new Set(units.animations!.map(({ name }) => name));
const ARMIES = [Army.OrangeStar, Army.BlueMoon, Army.GreenEarth, Army.YellowComet];

describe("The 3D models of the map view", () => {
  test("there is a model of everything on a map that the painter has a picture of", () => {
    const needed = Object.keys(FRAMES).filter(name => !/^(large|shadow|wake)-/.test(name) && !UNIT_NAMES.some(unit => name.startsWith(`${unit}-`)));
    expect(needed.length).toBeGreaterThan(100);
    expect(needed.filter(name => !names.has(name))).toEqual([]);
  });

  test("the example maps are made of models that are there", () => {
    for (const example of EXAMPLE_MAPS) {
      const grid = mapTerrain(buildExample(example, GameVariant.Aw2)), tiles = new ModelTiles(grid, name => names.has(name));
      for (let y = 0; y < grid.height; y++) {
        for (let x = 0; x < grid.width; x++) expect(tiles.all(x, y).filter(name => !names.has(name)), example.name).toEqual([]);
      }
    }
  });

  test("the blocks under a map are as wide as it is and never above the ground", () => {
    for (const example of EXAMPLE_MAPS) {
      const grid = mapTerrain(buildExample(example, GameVariant.Aw2)), island = new SceneIsland(grid, 3), { min, max } = new Box3().setFromObject(island.root);
      [[min.x, -1.5], [max.x, 88.5], [min.z, -1.5], [max.z, 58.5]].forEach(([found, edge]) => expect(Math.abs(found - edge), example.name).toBeLessThan(0.05));
      expect(max.y, example.name).toBeLessThanOrEqual(0);
      expect(-min.y, example.name).toBeGreaterThanOrEqual(island.edgeDepth);
      island.dispose();
    }
  });

  test("each unit is there for each army, and the ground units have all their moves", () => {
    for (const unit of UNIT_NAMES) {
      const { movement } = UNITS[unit];
      for (const army of ARMIES) {
        const name = `${unit}-${ARMY_MARKS[army]}`, rig = movement === "foot" ? name : unit;
        if (movement === "foot" || movement === "wheels") {
          expect(rigs.has(rig), rig).toBe(true);
          expect(["idle", "move", "attack"].filter(move => !moves.has(`${rig}-${move}`)), rig).toEqual([]);
        } else expect(names.has(name), name).toBe(true);
      }
      if (movement === "ship" || movement === "lander") expect(names.has(`wake-${unit}`), unit).toBe(true);
      if (movement === "wheels") {
        const { attributes } = units.meshes[rigs.get(`${unit}-mesh`)!.mesh!].primitives[0];
        expect(Object.keys(attributes), unit).toEqual(expect.arrayContaining(["TEXCOORD_0", "TEXCOORD_1", "TEXCOORD_2", "TEXCOORD_3"]));
      }
    }
  });
});
