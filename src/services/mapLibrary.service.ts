import {Injectable, signal} from '@angular/core';
import {DesignMap, isMapData} from '../maps/mapData';

export interface LibraryMap {
  id: number;
  map: DesignMap;
}

/** What is kept of a map. */
interface StoredMap {
  id: number;
  variant: number;
  bytes: Uint8Array;
}

const DB_NAME = 'wars-maps';
const MAPS = 'maps';

/** The player's maps, kept in this browser, the newest first. */
@Injectable({ providedIn: 'root' })
export class MapLibraryService {
  readonly maps = signal<LibraryMap[]>([]);
  /** False when this browser doesn't keep them: they are gone when the page closes. */
  readonly kept = signal(true);
  /** The number of the next map this browser doesn't keep; it numbers the others itself, from 1 up. */
  private unkeptId = -1;
  private readonly loaded = this.load();

  /** Adds a map, unless the same one is there already. Returns whether it is new. */
  async add(map: DesignMap): Promise<boolean> {
    await this.loaded;
    if (this.maps().some(({ map: other }) => sameMap(other, map))) return false;
    await this.put(map);
    return true;
  }

  /** Adds a map in any case, and returns its number. */
  async put(map: DesignMap): Promise<number> {
    await this.loaded;
    const id = await this.run('readwrite', store => store.add({ variant: map.variant, bytes: map.bytes } satisfies Omit<StoredMap, 'id'>));
    const entry = { id: id === undefined ? this.unkeptId-- : Number(id), map };
    this.maps.update(maps => [entry, ...maps]);
    return entry.id;
  }

  /** Puts a changed map in the place of the one it was made from. */
  async update(id: number, map: DesignMap): Promise<void> {
    await this.loaded;
    this.maps.update(maps => maps.map(entry => entry.id === id ? { id, map } : entry));
    if (id > 0) await this.run('readwrite', store => store.put({ id, variant: map.variant, bytes: map.bytes } satisfies StoredMap));
  }

  async remove(id: number): Promise<void> {
    await this.loaded;
    this.maps.update(maps => maps.filter(entry => entry.id !== id));
    await this.run('readwrite', store => store.delete(id));
  }

  private async load(): Promise<void> {
    const stored = await this.run<StoredMap[]>('readonly', store => store.getAll()) ?? [];
    this.maps.set(stored
      .filter(({ variant, bytes }) => isMapData(variant, bytes))
      .sort((a, b) => b.id - a.id)
      .map(({ id, variant, bytes }) => ({ id, map: new DesignMap(variant, bytes) })));
  }

  private async run<T>(mode: IDBTransactionMode, job: (store: IDBObjectStore) => IDBRequest<T>): Promise<T | undefined> {
    try {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const open = indexedDB.open(DB_NAME, 1);
        open.onupgradeneeded = () => open.result.createObjectStore(MAPS, { keyPath: 'id', autoIncrement: true });
        open.onsuccess = () => resolve(open.result);
        open.onerror = () => reject(open.error);
      });
      try {
        return await new Promise<T>((resolve, reject) => {
          const tx = db.transaction(MAPS, mode);
          const request = job(tx.objectStore(MAPS));
          tx.oncomplete = () => resolve(request.result);
          tx.onerror = tx.onabort = () => reject(tx.error);
        });
      } finally {
        db.close();
      }
    } catch (error) {
      console.warn('The maps can\'t be kept in this browser:', error);
      this.kept.set(false);
      return undefined;
    }
  }
}

function sameMap(a: DesignMap, b: DesignMap): boolean {
  return a.variant === b.variant && a.bytes.every((byte, i) => byte === b.bytes[i]);
}
