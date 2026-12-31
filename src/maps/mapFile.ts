/**
 * Maps outside the games: a file holds a map's bytes as they are, and a link holds the same bytes, compressed.
 */
import {GameVariant} from '../emulator/link/awProtocol';
import {DesignMap, mapBytes, readMap} from './mapData';

const EXTENSIONS: Record<GameVariant, string> = { [GameVariant.Aw1]: '.aw1map', [GameVariant.Aw2]: '.aw2map' };
/** What a file picker offers. */
export const MAP_FILES = Object.values(EXTENSIONS).join(',');

export const GAME_NAMES: Record<GameVariant, string> = {
  [GameVariant.Aw1]: 'Advance Wars',
  [GameVariant.Aw2]: 'Advance Wars 2',
};

/** What the player calls a map. */
export function mapTitle(map: DesignMap): string {
  return map.info.name || 'Unnamed map';
}

/** A map's file name, with nothing in it a file system doesn't take. */
export function mapFileName(map: DesignMap): string {
  const name = mapTitle(map).replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/^\.+/, '');
  return (name || 'map') + EXTENSIONS[map.variant];
}

/** A map as the code its link carries. */
export async function mapCode(map: DesignMap): Promise<string> {
  const packed = await through(map.bytes, new CompressionStream('deflate-raw'), Infinity);
  return btoa(String.fromCharCode(...packed!)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** The map of a link's code, or null when the code is damaged. */
export async function mapFromCode(code: string): Promise<DesignMap | null> {
  try {
    const packed = Uint8Array.from(atob(code.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
    const bytes = await through(packed, new DecompressionStream('deflate-raw'), mapBytes(GameVariant.Aw1));
    return bytes && readMap(bytes);
  } catch {
    return null;
  }
}

/** Bytes through a stream, or null once more than `most` come out. */
async function through(bytes: Uint8Array, stream: GenericTransformStream, most: number): Promise<Uint8Array | null> {
  const reader = new Blob([bytes.slice()]).stream().pipeThrough(stream).getReader() as ReadableStreamDefaultReader<Uint8Array>;
  const parts: number[] = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return Uint8Array.from(parts);
    if (parts.length + value.length > most) {
      void reader.cancel();
      return null;
    }
    for (const byte of value) parts.push(byte);
  }
}
