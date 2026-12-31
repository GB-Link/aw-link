import {computed, effect, inject, Injectable, signal, untracked} from '@angular/core';
import {GameVariant} from '../emulator/link/awProtocol';
import {GameArt} from '../maps/gameArt';
import type {Art} from '../maps/mapPainter';
import {loadModelArt, ModelArt} from '../maps/modelArt';
import {EmulatorService} from './emulator.service';

/** The art of the pages: the page's own 3D models, or the pictures of a game. */
export type PageArt = 'models' | GameVariant;

type GamesArt = Partial<Record<GameVariant, GameArt>>;

const ART_KEY = 'wars-art';
/** The first game's art comes first when the player hasn't chosen. */
const GAMES = [GameVariant.Aw1, GameVariant.Aw2];

/**
 * The pictures the page is painted with. They come from the ROMs the player keeps in this browser, read here on their
 * device; a game that isn't there leaves the page's own models. All of it is undefined until the ROMs have been read and
 * the models are here, so that nothing is painted twice.
 */
@Injectable({ providedIn: 'root' })
export class ArtService {
  private readonly emulator = inject(EmulatorService);
  private readonly chosen = signal(readChoice());
  private readonly games = signal<GamesArt | undefined>(undefined);
  private readonly models = signal<ModelArt | undefined>(undefined);
  private readonly artOfRoms = new Map<string, GamesArt>();
  private reading = 0;

  /** What the pages are painted with: the player's choice, as long as its ROM is there. */
  readonly choice = computed<PageArt | undefined>(() => {
    const games = this.games(), chosen = this.chosen();
    if (chosen === 'models') return chosen;
    return games && (chosen && games[chosen] ? chosen : GAMES.find(game => games[game]) ?? 'models');
  });
  readonly page = computed<Art | undefined>(() => {
    const choice = this.choice();
    return choice === 'models' ? this.models() : choice && this.games()![choice];
  });

  constructor() {
    loadModelArt().then(art => this.models.set(art), error => console.error(error));
    const roms = computed(() => this.emulator.library().map(game => game.id).join());
    effect(() => {
      const ids = roms();
      if (this.emulator.libraryRead()) untracked(() => this.read(ids ? ids.split(',') : []));
    });
  }

  /** The art for the maps of a game: its own, or the page's models when its ROM isn't here. */
  ofGame(game: GameVariant): Art | undefined {
    const games = this.games();
    return games && (games[game] ?? this.models());
  }

  hasGame(game: GameVariant): boolean {
    return !!this.games()?.[game];
  }

  choose(art: PageArt): void {
    this.chosen.set(art);
    try {
      localStorage.setItem(ART_KEY, String(art));
    } catch { /* storage blocked */ }
  }

  private async read(ids: string[]): Promise<void> {
    const reading = ++this.reading, found: GamesArt = {};
    for (const id of ids) {
      if (GAMES.every(game => found[game])) break;
      let art = this.artOfRoms.get(id);
      if (!art) {
        const rom = await this.emulator.storedRom(id);
        art = {};
        for (const game of GAMES) {
          const read = rom && GameArt.read(rom, game);
          if (read) art[game] = read;
        }
        this.artOfRoms.set(id, art);
      }
      Object.assign(found, { ...art, ...found });
    }
    // A game was added or removed in the meantime
    if (reading === this.reading) this.games.set(found);
  }
}

function readChoice(): PageArt | null {
  try {
    const stored = localStorage.getItem(ART_KEY);
    if (stored === 'models') return stored;
    return GAMES.find(game => String(game) === stored) ?? null;
  } catch {
    return null;
  }
}
