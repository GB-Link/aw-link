import {AwFrame, AwState, GameVariant, maw1Serialize, Maw1StreamParser} from '../../emulator/link/awProtocol';
import {STEP_PACKET} from '../../emulator/link/awSteps';
import {BarrierGate} from './barrierGate';
import {DATA_ARRAY_LENGTH, DataArray} from './common';
import {MapRepeatFilter} from './mapRepeatFilter';
import {releaseOf, ReleaseTranslator} from './releaseTranslator';

interface Player {
  parser: Maw1StreamParser;
  frames: AwFrame[];
  gate: BarrierGate;
}

/**
 * What the players' devices send each other goes through here, on its way out of a device and into it: the releases of a
 * game are translated for each other, the copies of a map's parts stay out of the network, and the games go through their
 * barriers together. Whichever device a player has, a GB-Link or a game in the browser.
 */
export class GameRelay {
  private readonly translator = new ReleaseTranslator();
  private readonly repeats = new MapRepeatFilter();
  private readonly players = new Map<number, Player>();
  private readonly sent: AwFrame[] = [];
  private readonly sentParser = new Maw1StreamParser(frame => this.sent.push(frame));
  private phase: number = AwState.PacketXg;

  /** variant: which game it is, once the player has said so. now: a clock in ms. */
  constructor(private readonly variant: () => GameVariant | undefined, private readonly now: () => number = () => performance.now()) {}

  /** The players' games don't have all the same maps (see ReleaseTranslator). */
  get mapsDiffer(): boolean {
    const variant = this.variant();
    return variant !== undefined && this.translator.mapsDiffer(variant);
  }

  /** Data of the player's own device: what goes to the others, and what the device is given now that its game got this far. */
  send(data: DataArray): { toOthers: DataArray[]; toDevice: DataArray[] } {
    // The steps are the same for every release
    if (data[0] & STEP_PACKET) return { toOthers: [data], toDevice: [] };
    this.sentParser.push(data, 1);
    const variant = this.variant(), toDevice: DataArray[] = [];
    const frames = this.sent.splice(0).filter(frame => {
      const isName = variant !== undefined && releaseOf(frame, variant).isName;
      const passed = frame.state === AwState.Intersync && this.phase !== AwState.Intersync;
      this.phase = frame.state;
      // The games send their names on the screen where they meet
      if (isName || passed) this.players.forEach(({ gate }, seat) => toDevice.push(...toData(seat, isName ? gate.reset() : gate.ownGamePassed())));
      if (variant === undefined) return true;
      this.translator.follow(frame, variant);
      return !this.repeats.isRepeat(frame, variant, this.now());
    });
    return { toOthers: toData(data[0], frames), toDevice };
  }

  /** Data of another player. Returns the data for the own device. */
  receive(data: DataArray): DataArray[] {
    if (data[0] & STEP_PACKET) return [data];
    const variant = this.variant(), { parser, frames, gate } = this.player(data[0]);
    parser.push(data, 1);
    return toData(data[0], frames.splice(0).flatMap(frame => {
      const isName = variant !== undefined && releaseOf(frame, variant).isName;
      const forOwn = variant === undefined ? frame : this.translator.translate(frame, variant);
      return [...(isName ? gate.reset() : []), ...gate.receive(forOwn, this.now())];
    }));
  }

  private player(seat: number): Player {
    let player = this.players.get(seat);
    if (!player) {
      const frames: AwFrame[] = [];
      this.players.set(seat, player = { frames, parser: new Maw1StreamParser(frame => frames.push(frame)), gate: new BarrierGate() });
    }
    return player;
  }
}

/** Frames as a player's data: the seat, then as much of them as fits, the rest of the last one zero. */
function toData(seat: number, frames: readonly AwFrame[]): DataArray[] {
  const bytes = frames.flatMap(maw1Serialize), room = DATA_ARRAY_LENGTH - 1, out: DataArray[] = [];
  for (let at = 0; at < bytes.length; at += room) {
    const part = [seat, ...bytes.slice(at, at + room)];
    out.push([...part, ...new Array(DATA_ARRAY_LENGTH - part.length).fill(0)] as DataArray);
  }
  return out;
}
