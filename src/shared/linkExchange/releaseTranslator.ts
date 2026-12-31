import {AwFrame, AwState, checksumWords, GameVariant, PACKET_START} from '../../emulator/link/awProtocol';

/**
 * The American, European and Japanese releases of a game play the same match by the same rules, but each marks its packets
 * with types of its own and doesn't answer the others': on a cable they never get past "Preparing". The translator gives
 * the packets of the other players the types of the game they are for.
 */
interface ReleaseTypes {
  /** The first type of each release: USA, Europe, Japan. The others follow it in the same order. */
  first: readonly number[];
  count: number;
  /** Which of them is the name packet, the first one a game sends. */
  name: number;
}

const TYPES: Record<GameVariant, ReleaseTypes> = {
  // Only the names differ
  [GameVariant.Aw1]: { first: [0x2C, 0x2D, 0x3C], count: 1, name: 0 },
  [GameVariant.Aw2]: { first: [0xA0, 0xB0, 0x60], count: 16, name: 0x0D },
};

const NAME_WORDS = 0x0D;
/** The place of the European releases in the lists of types. */
const EUROPE = 1;

/** Which release a frame's packet comes from, null for a type that all have in common and for a frame without a packet. */
export function releaseOf({ cmd, state, words }: AwFrame, variant: GameVariant): { release: number | null; isName: boolean } {
  const { first, count, name } = TYPES[variant], typeAt = 1 + checksumWords(variant);
  if (cmd !== PACKET_START || state !== AwState.PacketXg || words.length <= typeAt) return { release: null, isName: false };
  const type = words[typeAt] & 0xFF, release = first.findIndex(start => type >= start && type < start + count);
  const isName = release >= 0 && type === first[release] + name;
  if (release < 0 || (isName && words[0] !== NAME_WORDS)) return { release: null, isName: false };
  return { release, isName };
}

export class ReleaseTranslator {
  private own: number | null = null;
  /** The releases of all players, by the names their games sent. */
  private readonly releases = new Set<number>();

  /**
   * The players' games don't have all the same maps: the European Advance Wars has another Battle Cube than the American
   * and the Japanese one. A match on it would soon be a different one in each game. All other maps are the same.
   */
  mapsDiffer(variant: GameVariant): boolean {
    return variant === GameVariant.Aw1 && this.releases.has(EUROPE) && this.releases.size > 1;
  }

  /** Learns the release of the player's own game from what it sends. */
  follow(frame: AwFrame, variant: GameVariant): void {
    const { release, isName } = releaseOf(frame, variant);
    if (!isName || release === null) return;
    this.own = release;
    this.releases.add(release);
  }

  /** Another player's frame, as the player's own release would have sent it. */
  translate(frame: AwFrame, variant: GameVariant): AwFrame {
    const { release, isName } = releaseOf(frame, variant);
    if (isName && release !== null) this.releases.add(release);
    if (release === null || this.own === null || release === this.own) return frame;
    const { first } = TYPES[variant], change = first[this.own] - first[release], checksums = checksumWords(variant);
    const words = frame.words.slice(), add = (at: number, by: number) => { words[at] = (words[at] + by) & 0xFFFF; };
    add(1 + checksums, change);
    // A sum of the words, each times its place, and in Advance Wars 2 also the sum of the same upside down
    add(1, change);
    if (checksums === 2) add(2, -change);
    return { ...frame, words };
  }
}
