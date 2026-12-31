import {AwFrame, AwState, CMD_NONE} from '../../emulator/link/awProtocol';

/** What a player sent after a barrier waits this long for the own game to get there. */
const PATIENCE_MS = 15000;

/** Tells a device that the player isn't at a barrier. */
const NOT_THERE: AwFrame = { cmd: CMD_NONE, state: AwState.PacketXg, words: [] };

interface Held {
  frame: AwFrame;
  /** Barriers its player had passed when it was sent. */
  passed: number;
}

/**
 * The games wait for each other at barriers: on a cable everyone goes through one in the same transfer. A device lets its
 * game through when the last it heard of a player is that it is at a barrier or exchanges keys. Over a network that can be
 * the keys from before the barrier, and then a game goes through alone and leaves the others behind. The gate counts the
 * barriers of one other player and of the own game. It shows the device a player at a barrier only when it is at the one
 * the own game gets to next, and keeps what the player sent after a barrier until the own game has passed it as well.
 */
export class BarrierGate {
  private phase: number = AwState.PacketXg;
  private passed = 0;
  private ownPassed = 0;
  private held: Held[] = [];
  private heldSinceMs = 0;

  /** A frame of the player. Returns the frames for the device. */
  receive(frame: AwFrame, nowMs: number): AwFrame[] {
    const before = this.phase;
    this.phase = frame.state;
    const out: AwFrame[] = [];
    // The keys follow a barrier. A game that finds everyone there may not have been heard to wait at it
    if (frame.state === AwState.Intersync && before !== AwState.Intersync) {
      if (before !== AwState.Sync) out.push(...this.pass({ cmd: 0, state: AwState.Sync, words: [] }, nowMs));
      this.passed++;
    }
    out.push(...this.pass(frame, nowMs));
    if (this.held.length && nowMs - this.heldSinceMs > PATIENCE_MS) out.push(...this.reset());
    return out;
  }

  /** The own game passed a barrier. Returns the frames that waited for that. */
  ownGamePassed(): AwFrame[] {
    this.ownPassed++;
    const ready = this.held.filter(({ passed }) => passed <= this.ownPassed);
    this.held = this.held.filter(({ passed }) => passed > this.ownPassed);
    // The player may still be shown at the barrier that is behind the own game now
    return [NOT_THERE, ...ready.flatMap(({ frame, passed }) => this.show(frame, passed))];
  }

  /** The games start anew together: nobody is ahead. Returns the frames that waited. */
  reset(): AwFrame[] {
    this.passed = this.ownPassed = 0;
    const frames = this.held.map(({ frame }) => frame);
    this.held = [];
    return frames;
  }

  private pass(frame: AwFrame, nowMs: number): AwFrame[] {
    if (this.passed <= this.ownPassed) return this.show(frame, this.passed);
    if (!this.held.length) this.heldSinceMs = nowMs;
    this.held.push({ frame, passed: this.passed });
    return [];
  }

  private show(frame: AwFrame, passed: number): AwFrame[] {
    if (frame.state === AwState.Sync) return passed < this.ownPassed ? [NOT_THERE] : [frame];
    // Keys are all the device needs to know of a player who exchanges them
    return frame.state === AwState.Intersync ? [frame, NOT_THERE] : [frame];
  }
}
