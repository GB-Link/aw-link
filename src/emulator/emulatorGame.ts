/**
 * The game the emulator plays. Any ROM plays; the known cartridge dumps name the game a ROM is and say how it links.
 */
import {crc32, headerCode} from './rom';
import {AdvanceWarsRom, advanceWarsGame, advanceWarsVariant, knownAdvanceWarsRom} from './advanceWarsRom';
import {GameVariant} from './link/awProtocol';

export interface EmulatorGame {
  /** CRC-32 of the ROM; also the id the game is kept under */
  crc32: string;
  /** Name of the ROM dump, or of the ROM file when it isn't a known dump */
  name: string;
  /** What the player sees, e.g. "Advance Wars 2" */
  title: string;
  /** Bytes of the battery save a cartridge of the game holds, 0 when the dump isn't known */
  saveSize: number;
  /** The variant of the Advance Wars mode the game links with, when its dump or header says */
  awVariant?: GameVariant;
  /** The known dump, if it is one */
  advanceWars?: AdvanceWarsRom;
}

export interface GameCheck {
  game: EmulatorGame;
  /** Something the player should know: the ROM isn't a known dump */
  notice?: string;
}

/** A ROM file's name without its extension, for naming a game that isn't a known dump. */
export function romFileName(fileName: string): string {
  return fileName.replace(/\.(gba|agb|bin)$/i, '').trim() || 'Game';
}

/** The game a ROM is; `name` names it when it isn't a known dump. */
export function describeGame(crc: string, rom: Uint8Array, name: string): EmulatorGame {
  const advanceWars = knownAdvanceWarsRom(crc);
  if (advanceWars) {
    return {
      crc32: crc, name: advanceWars.name, title: advanceWars.game, saveSize: advanceWars.saveSize,
      awVariant: advanceWars.variant, advanceWars,
    };
  }
  return { crc32: crc, name, title: name, saveSize: 0, awVariant: advanceWarsVariant(headerCode(rom)) };
}

/** The game a ROM file is, and what the player should know about it. */
export function identifyGame(rom: Uint8Array, fileName: string): GameCheck {
  const game = describeGame(crc32(rom), rom, romFileName(fileName));
  return { game, notice: notice(game, headerCode(rom)) };
}

function notice(game: EmulatorGame, code: string): string | undefined {
  if (game.advanceWars) return undefined;
  // Not a known dump: its header may still say which game it is
  const title = advanceWarsGame(code);
  if (title) return `This ${title} ROM isn't a known cartridge dump. It plays, but linking may not work.`;
  return 'This isn\'t a known Advance Wars or Advance Wars 2 ROM. It plays, but linking may not work.';
}
