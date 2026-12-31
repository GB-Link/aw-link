/**
 * The page's own pictures: 3D models by Nova Odos, each rendered once and kept on one sheet. They are put together from
 * layers, so that any two tiles fit: the ground, the shadows on it, and what stands there.
 */
import type {Stamp} from './gameArt';
import {FRAMES} from './modelFrames';
import {Army, Terrain} from './terrain';
import {UnitName, UNITS} from './units';

/** Pixels of a tile. */
export const MODEL_TILE = 48;

const SHEET_URL = 'art/models.webp';

/** A picture from the sheet, and where it goes, from the top left corner of its tile. */
export interface Model extends Stamp {
  left: number;
  top: number;
}

/** What can be shown by itself. */
export type SpriteName = UnitName | Extract<Terrain, 'forest' | 'mountain' | 'reef' | 'hq' | 'base' | 'city' | 'airport' | 'port' | 'lab' | 'silo' | 'emptySilo'>;

/** How the models' names say whose they are. */
export const ARMY_MARKS: Record<Army, string> = {
  [Army.OrangeStar]: 'os', [Army.BlueMoon]: 'bm', [Army.GreenEarth]: 'ge', [Army.YellowComet]: 'yc', [Army.Neutral]: 'no',
};
/** These armies look to the right, toward the ones they face. */
const LOOKS_RIGHT: ReadonlySet<Army> = new Set([Army.OrangeStar, Army.GreenEarth]);
const ALIKE_FOR_ALL: ReadonlySet<string> = new Set(['silo', 'emptySilo']);
/** These come in two pictures, so that many of them don't look like a pattern. */
const VARIED: ReadonlySet<string> = new Set(['forest', 'mountain', 'reef']);

export class ModelArt {
  private readonly models = new Map<string, Model | null>();

  constructor(private readonly sheet: Uint32Array, private readonly sheetWidth: number, private readonly frames: Record<string, readonly number[]> = FRAMES) {}

  /** The picture of this name, null when there is none. */
  model(name: string): Model | null {
    let model = this.models.get(name);
    if (model === undefined) this.models.set(name, model = this.cut(name));
    return model;
  }

  /** What stands on a tile: a unit, a building or a piece of nature. */
  standing(name: SpriteName, army: Army, variant = 0): Model | null {
    return this.model(modelName(name, army, variant));
  }

  shadow(name: SpriteName, army: Army, variant = 0): Model | null {
    if (name in UNITS) return this.model(`shadow-${name}-${facing(army)}`);
    return this.model(`shadow-${VARIED.has(name) ? `${name}-${variant}` : name}`);
  }

  /** The water around a ship, null for any other unit. */
  wake(unit: UnitName, army: Army): Model | null {
    return this.model(`wake-${unit}-${facing(army)}`);
  }

  /** One thing by itself, as large as there is a picture of it. */
  sprite(name: SpriteName, army: Army): Model | null {
    const full = modelName(name, army, 0);
    return this.model(`large-${full}`) ?? this.model(full);
  }

  private cut(name: string): Model | null {
    const frame = this.frames[name];
    if (!frame) return null;
    const [x, y, width, height, left, top] = frame, colors = new Uint32Array(width * height);
    for (let row = 0; row < height; row++) {
      const from = (y + row) * this.sheetWidth + x;
      colors.set(this.sheet.subarray(from, from + width), row * width);
    }
    return { width, height, colors, left, top };
  }
}

/** What the sheet and the 3D models call a thing. */
export function modelName(name: SpriteName, army: Army, variant: number): string {
  if (VARIED.has(name)) return `${name}-${variant}`;
  return ALIKE_FOR_ALL.has(name) ? name : `${name}-${ARMY_MARKS[army]}`;
}

function facing(army: Army): string {
  return looksRight(army) ? 'right' : 'left';
}

export function looksRight(army: Army): boolean {
  return LOOKS_RIGHT.has(army);
}

export async function loadModelArt(): Promise<ModelArt> {
  const answer = await fetch(SHEET_URL);
  if (!answer.ok) throw new Error(`The art didn't load: ${answer.status}`);
  const image = await createImageBitmap(await answer.blob(), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  const canvas = document.createElement('canvas');
  canvas.width = image.width;
  canvas.height = image.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(image, 0, 0);
  image.close();
  return new ModelArt(new Uint32Array(ctx.getImageData(0, 0, canvas.width, canvas.height).data.buffer), canvas.width);
}
