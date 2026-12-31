/**
 * The setup screens (map, COs, teams, rules) run on the players' keys alone. Every transfer is one step of them: it holds
 * the keys of all players, and each game works out the same screen from the same steps. On a cable everyone sees the same
 * transfer. Over a network a game would have its own player's keys at once and the others' later, and two players who press
 * at the same time end up on different screens.
 *
 * So the leader's game sets the steps, and the others go through exactly the same ones a little later: a follower's keys
 * travel to the leader, become part of a step there, and only count in the follower's own game when that step is back. No
 * game changes its screen before the change is settled for everyone. A follower's game stands still until the next step
 * is there, as it does on a cable.
 *
 * Packets with steps have STEP_PACKET in their first byte, beside the sender's seat. An adapter that doesn't know them
 * takes them for a player who isn't there, and is linked the old way: by presses, which reach every game when they arrive.
 */

export const STEP_PACKET = 0x80;
/** The command of a frame that says its sender is at the barrier, or through it, when the sender can go by steps. */
export const GOES_BY_STEPS = 0x5354;

/** What a packet has in its second byte: one of the kinds, and for steps whether an exchange of keys begins or ends with them. */
const KIND_STEPS = 0x01;
const KIND_KEYS = 0x02;
const FIRST = 0x10;
const LAST = 0x20;

/** The steps go out in twos, or at once when a key changes. */
const STEPS_PER_PACKET = 2;
/** While a key is held, the leader hears so every so many transfers. */
const HOLD_REPORT = 4;
/** The games repeat a key that is held for ten steps. Without news of a held key the leader's game doesn't take it for held that long. */
const SURE_HOLD = 9;

/** A game's word when it has none ready. */
const NO_WORD = 0x5FFF;
/** Lining up a screen change takes a few steps. After so many the games aren't on the way to the same screen. */
const LINE_UP_LIMIT = 120;

/** A run's count is one byte, and 0 is the end of a packet. */
const MAX_RUN = 255;

interface Run {
  count: number;
  words: readonly number[];
}

/** The runs as a packet's bytes: each its count and its words. */
function runBytes(runs: readonly Run[]): number[] {
  return runs.flatMap(({ count, words }) => [count, ...words.flatMap(word => [word >> 8, word & 0xFF])]);
}

function readRuns(data: ArrayLike<number>, words: number): Run[] {
  const runs: Run[] = [], size = 1 + 2 * words;
  for (let at = 2; at + size <= data.length && data[at]; at += size) {
    runs.push({ count: data[at], words: Array.from({ length: words }, (_, i) => (data[at + 1 + 2 * i] << 8) | data[at + 2 + 2 * i]) });
  }
  return runs;
}

/**
 * The number of the screen a game's key word is for (3 bits, one up with every screen), -1 for another word. A game can be
 * through a screen before any transfer shows its number.
 */
const screenOf = (word: number) => word >= 0x8000 && word <= 0x9F00 ? (word >> 10) & 7 : -1;

const same = (a: readonly number[], b: readonly number[]) => a.every((word, i) => word === b[i]);

/** A game on its way through the screens: the number of the one it is on, and how far it is with that. */
class ScreenCount {
  number = -1;
  at = 0;

  goTo(screen: number): void {
    this.at += this.number < 0 ? screen : (screen - this.number) & 7;
    this.number = screen;
  }
}

/** The leader's side: what its game goes through, for the others. send: a packet without its first byte. */
export class StepRecorder {
  private runs: Run[] = [];
  private steps = 0;
  private flags = FIRST;
  private last: readonly number[] = [];

  /** room: the bytes a packet has after its first one. */
  constructor(private readonly room: number, private readonly send: (packet: number[]) => void) {}

  /** A transfer of the leader's game: the words of all players by seat. */
  add(words: readonly number[], isLast = false): void {
    const changed = !this.last.length || !same(words, this.last), run = this.runs.at(-1);
    if (!changed && run && run.count < MAX_RUN) run.count++;
    else {
      if (1 + (this.runs.length + 1) * (1 + 2 * words.length) > this.room) this.flush();
      this.runs.push({ count: 1, words: words.slice() });
    }
    this.last = words.slice();
    if (isLast) this.flags |= LAST;
    if (++this.steps >= STEPS_PER_PACKET || changed || isLast) this.flush();
    // The next exchange begins anew
    if (isLast) { this.flags = FIRST; this.last = []; }
  }

  private flush(): void {
    if (!this.runs.length) return;
    this.send([KIND_STEPS | this.flags, ...runBytes(this.runs)]);
    this.runs = [];
    this.steps = 0;
    this.flags = 0;
  }
}

/**
 * A follower's side: the leader's steps that its game hasn't gone through yet.
 *
 * Each game drops the transfers it still has when it opens its next screen, and has no word for a few of the next ones. So
 * the steps are lined up at every change. With as many transfers without a word in both games, the follower's first word
 * for a screen belongs in the step after the leader's first word for it. That step is the first one whose keys count there,
 * so it is neither left out nor held for longer than it was: for a step too many, a later one is left out that only repeats
 * the one before it. A press keeps its length, or a key the games repeat would count differently.
 */
export class StepPlayer {
  private runs: Run[] = [];
  /** The leader's screen in the last step that was taken, and how many steps ago it came up. */
  private leader = new ScreenCount();
  private screenAge = 0;
  /** The screen of the follower's game. */
  private own = new ScreenCount();
  /** Transfers in a row without a word: the follower's last ones, the leader's last ones, and those before the leader's first word for its screen. */
  private ownWordless = 0;
  private wordless = 0;
  private leaderWordless = 0;
  /** The game is on a screen the leader's isn't on yet, and had no word for this many transfers before. */
  private early: number | null = null;
  /** The first step of the leader's screen whose keys count, until the game is on that screen too, and whether it was given. */
  private first: readonly number[] | null = null;
  private firstGiven = false;
  private linedUpFor = 0;
  private last: readonly number[] = [];
  /** Steps the game was given too many, to be left out, and those of them that were the last step again. */
  private ahead = 0;
  private repeated = 0;
  /** The leader's game has left the exchange: no more steps will come. */
  ended = false;

  constructor(private readonly players: number) {}

  /** Steps that wait. */
  get backlog(): number {
    return this.runs.reduce((sum, { count }) => sum + count, 0);
  }

  receive(packet: ArrayLike<number>): void {
    if (packet[1] & FIRST) this.clear();
    this.runs.push(...readRuns(packet, this.players));
    if (packet[1] & LAST) this.ended = true;
  }

  /** The game's word in the transfer with the last step. */
  sent(word: number): void {
    if (word === NO_WORD) {
      this.ownWordless++;
      return;
    }
    const screen = screenOf(word);
    if (screen < 0) return;
    const wordless = this.ownWordless;
    this.ownWordless = 0;
    if (screen === this.own.number) return;
    const changed = this.own.number >= 0;
    this.own.goTo(screen);
    this.linedUpFor = 0;
    this.early = changed && this.beforeFirstStep ? wordless : null;
    if (this.early !== null) this.ahead = 0;
  }

  /** The words of the next step by seat, null when it isn't there yet. */
  next(): readonly number[] | null {
    let step = this.first;
    if (step && this.own.at >= this.leader.at) {
      this.first = null;
      if (this.early === null && !this.firstGiven) return this.give(step);
    }
    if (!this.first) step = this.takeNext();
    if (!step) return null;

    if (this.first || (this.screenAge === 1 && this.own.number >= 0 && this.own.at < this.leader.at)) {
      // The game is still on a screen before. The step is for its first word on the new one, which comes after as many
      // transfers without a word as the leader's
      if (!this.first) this.firstGiven = false;
      this.first = ++this.linedUpFor < LINE_UP_LIMIT ? step : null;
      if (!this.first) this.ahead = 0;
      else if (!this.ownWordless || this.ownWordless < this.leaderWordless) {
        this.firstGiven = false;
        return this.give(step.map(() => this.keyless));
      } else if (this.firstGiven) {
        this.ahead++;
        this.repeated++;
        return this.last;
      } else {
        this.ahead = 0;
        this.firstGiven = true;
      }
    }
    return this.give(step);
  }

  clear(): void {
    this.runs = [];
    this.leader = new ScreenCount();
    this.own = new ScreenCount();
    this.screenAge = this.linedUpFor = 0;
    this.ownWordless = this.wordless = this.leaderWordless = 0;
    this.ahead = this.repeated = 0;
    this.early = this.first = null;
    this.firstGiven = this.ended = false;
    this.last = [];
  }

  /** A key word of the game's screen without keys. */
  private get keyless(): number {
    return 0x8000 | (this.own.number << 10);
  }

  /**
   * The step after the leader's first for the game's screen is still to come. The leader's game may have gone past that
   * screen without showing it.
   */
  private get beforeFirstStep(): boolean {
    return this.leader.at < this.own.at || (this.leader.at === this.own.at && this.screenAge === 0);
  }

  private give(step: readonly number[]): readonly number[] {
    this.repeated = 0;
    return this.last = step;
  }

  /** The next step for the game. */
  private takeNext(): readonly number[] | null {
    for (let step = this.take(); step; step = this.take()) {
      if (this.early !== null) {
        // The game is on a later screen than the leader's: the steps until then are left out
        if (this.beforeFirstStep && ++this.linedUpFor < LINE_UP_LIMIT) continue;
        if (this.leader.at === this.own.at && this.early >= this.leaderWordless) this.ahead = 1 + this.early - this.leaderWordless;
        this.early = null;
        return step;
      }
      const idle = step.every(word => word === this.keyless);
      if (!this.ahead || !this.last.length || !same(step, this.last) || !(this.repeated || idle)) return step;
      this.ahead--;
      if (this.repeated) this.repeated--;
    }
    return null;
  }

  private take(): readonly number[] | null {
    const run = this.runs[0];
    if (!run) return null;
    if (--run.count === 0) this.runs.shift();
    const screen = screenOf(run.words[0]);
    if (screen < 0 || screen === this.leader.number) {
      this.screenAge++;
      this.wordless = screen < 0 ? this.wordless + 1 : 0;
    } else {
      this.leaderWordless = this.wordless;
      this.wordless = 0;
      this.screenAge = this.leader.number < 0 ? 1 : 0;
      this.leader.goTo(screen);
    }
    return run.words;
  }
}

/** A follower's side: its player's keys on their way to the leader. send: a packet without its first byte. */
export class KeyReporter {
  private keys = 0;
  private count = 0;

  constructor(private readonly send: (packet: number[]) => void) {}

  /** The keys in a transfer of the follower's game. */
  add(keys: number): void {
    if (keys !== this.keys) {
      const ended: Run[] = this.count ? [{ count: this.count, words: [this.keys] }] : [];
      this.send([KIND_KEYS, ...runBytes([...ended, { count: 1, words: [keys] }])]);
      this.keys = keys;
      this.count = 0;
    } else if (keys && ++this.count === HOLD_REPORT) {
      this.send([KIND_KEYS, ...runBytes([{ count: this.count, words: [keys] }])]);
      this.count = 0;
    }
  }

  reset(): void {
    this.keys = this.count = 0;
  }
}

/**
 * The leader's side: the keys of a follower, on their way into the steps. They count from when they arrive, as long as they
 * were held.
 */
export class RemoteKeys {
  /** The keys in the order they were held, each with how many transfers of it are known. */
  private runs: { keys: number; known: number }[] = [];
  /** How many steps the first of them has been in. */
  private given = 0;

  receive(packet: ArrayLike<number>): void {
    for (const { count, words: [keys] } of readRuns(packet, 1)) {
      const run = this.runs.at(-1);
      if (run?.keys === keys) run.known += count;
      else this.runs.push({ keys, known: count });
    }
  }

  /** The keys for the next step. */
  next(): number {
    let run = this.runs[0];
    if (!run) return 0;
    // Released keys only have to be seen as released, however long that was
    while (this.runs.length > 1 && this.given >= (run.keys ? run.known : 1)) {
      this.runs.shift();
      this.given = 0;
      run = this.runs[0];
    }
    this.given++;
    const held = this.runs.length > 1 || this.given <= Math.max(SURE_HOLD, run.known + HOLD_REPORT);
    return held ? run.keys : 0;
  }

  reset(): void {
    this.runs = [];
    this.given = 0;
  }
}

export const isSteps = (packet: ArrayLike<number>) => (packet[1] & 0x0F) === KIND_STEPS;
export const isKeys = (packet: ArrayLike<number>) => (packet[1] & 0x0F) === KIND_KEYS;
