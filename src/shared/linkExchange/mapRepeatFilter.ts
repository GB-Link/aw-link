import {AwFrame, AwState, checksumWords, GameVariant, MAP_PART_WORDS, PACKET_START} from '../../emulator/link/awProtocol';

/** The packet type of a map's data, in the American, European and Japanese releases. */
const MAP_TYPES: Record<GameVariant, readonly number[]> = {
  [GameVariant.Aw1]: [0x3F],
  [GameVariant.Aw2]: [0xAF, 0xBF, 0x6F],
};

/** A part that wasn't answered goes out again after this long: more than any adapter takes to give it to its game. */
const REPEAT_MS = 1000;

/**
 * A game sends a map in parts, and each part again and again until the other game asks for the next one. On a cable the
 * answer is there at once. Over a network many copies are on their way by then, and as a game can take longer to be given
 * a part than the sender takes to repeat it, every part would wait behind the copies of all those before it. This finds
 * the copies in what a player's game sends.
 */
export class MapRepeatFilter {
  private last = '';
  private lastMs = 0;

  isRepeat({ cmd, state, words }: AwFrame, variant: GameVariant, nowMs: number): boolean {
    if (cmd !== PACKET_START || state !== AwState.PacketXg || words[0] !== MAP_PART_WORDS) return false;
    if (!MAP_TYPES[variant].includes(words[1 + checksumWords(variant)] & 0xFF)) return false;
    const packet = words.join();
    if (packet === this.last && nowMs - this.lastMs < REPEAT_MS) return true;
    this.last = packet;
    this.lastMs = nowMs;
    return false;
  }
}
