/** The 3D models the map view is built from, by Nova Odos: everything the painter has pictures of, and units that move. */
import {AnimationClip, Group, LinearFilter, LinearMipmapLinearFilter, Mesh, Object3D, SRGBColorSpace, Texture, TextureLoader} from 'three';
import {GLTF, GLTFLoader} from 'three/examples/jsm/loaders/GLTFLoader.js';

const FOLDER = 'art/';

export interface SceneModels {
  /** By name: the pieces of the land, the buildings, the ships and the aircraft. */
  pieces: Map<string, Mesh>;
  /** The ground units, each by its name with the bones it moves by. */
  units: Group;
  /** Their moves: "tank-idle", "tank-move", "tank-attack". */
  moves: AnimationClip[];
  colors: Texture;
}

let models: Promise<SceneModels> | null = null;

/** Loads them once; after a failure the next call tries again. */
export function loadSceneModels(): Promise<SceneModels> {
  models ??= load().catch(error => {
    models = null;
    throw error;
  });
  return models;
}

async function load(): Promise<SceneModels> {
  const [still, moving, colors] = await Promise.all([loadPacked('pieces.bin'), loadPacked('units.bin'), new TextureLoader().loadAsync(`${FOLDER}atlas.webp`)]);
  colors.flipY = false;
  colors.colorSpace = SRGBColorSpace;
  colors.magFilter = LinearFilter;
  colors.minFilter = LinearMipmapLinearFilter;
  colors.anisotropy = 8;
  const pieces = new Map<string, Mesh>();
  still.scene.traverse(object => {
    if (isMesh(object)) pieces.set(object.name, object);
  });
  return { pieces, units: moving.scene, moves: moving.animations, colors };
}

/** A glTF file packed with gzip. */
async function loadPacked(name: string): Promise<GLTF> {
  const answer = await fetch(FOLDER + name);
  if (!answer.ok || !answer.body) throw new Error(`${name} didn't load: ${answer.status}`);
  const unpacked = await new Response(answer.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  return new GLTFLoader().parseAsync(unpacked, '');
}

export function isMesh(object: Object3D): object is Mesh {
  return (object as Mesh).isMesh;
}
