/**
 * The list of maps in Advance Wars. The game doesn't take every key all the time there: none while another list slides in,
 * none for a moment some time after a key, when it loads the preview of the chosen map, and the map can only be chosen once
 * the preview is open. The Japanese release is done with the lists sooner than the others and loads the preview a step
 * earlier, so a key can count in one game and not in the other.
 *
 * The leader follows the list in both, by the keys in the steps, and gives nobody's keys while the games don't take the same.
 */

const RIGHT = 0x10, LEFT = 0x20, UP = 0x40, DOWN = 0x80, R = 0x100, L = 0x200;

/** Opposite directions together do nothing. */
const withoutOpposites = (keys: number) => [UP | DOWN, LEFT | RIGHT].reduce((left, pair) => (left & pair) === pair ? left & ~pair : left, keys);

/** Keys count when they are pressed, and when they are held on for ten steps without a change, and from then on every four. */
const REPEATS_AFTER = 10;
const REPEATS_EVERY = 4;

/**
 * The preview's time, in steps since a key while it was open. The old one closes, there is a wait for further keys, the
 * new one is loaded and opens. A key during the wait starts it again, one while the preview opens has it close from there.
 */
const WAITS_FROM = 14;
const LOAD_STEPS = 5;
const OPENS_FOR = 15;
/** Keys are kept this many steps away from a moment that isn't the same in every release. */
const MARGIN = 1;

interface Release {
  /** Steps in which another list slides in. */
  listSteps: number;
  /** When the preview is loaded: its time, and the steps there have to be since another list was chosen. */
  loadsAt: number;
  loadsAfterList: number;
}

const RELEASES: readonly Release[] = [
  // USA and Europe
  { listSteps: 21, loadsAt: 30, loadsAfterList: 25 },
  // Japan
  { listSteps: 14, loadsAt: 29, loadsAfterList: 0 },
];

/** The preview's time in each release. */
type Times = readonly number[];

const openAt = ({ loadsAt }: Release) => loadsAt + LOAD_STEPS + OPENS_FOR;
const LONG_OPEN: Times = RELEASES.map(release => openAt(release) + MARGIN);

function afterKey(times: Times): Times {
  return RELEASES.map((release, i) => {
    const time = times[i], loaded = release.loadsAt + LOAD_STEPS;
    if (time < release.loadsAt) return Math.min(time, WAITS_FROM);
    return time < loaded ? time : Math.max(openAt(release) - 1 - time, 0);
  });
}

function afterStep(times: Times, sinceList: number): Times {
  return RELEASES.map(({ loadsAt, loadsAfterList }, i) =>
    times[i] + 1 === loadsAt && sinceList < loadsAfterList ? times[i] : Math.min(times[i] + 1, LONG_OPEN[i]));
}

/** Whether the games may not take the same keys with their previews at these times. */
function areApart(times: Times): boolean {
  const loads = RELEASES.some(({ loadsAt }, i) => times[i] >= loadsAt - MARGIN && times[i] < loadsAt + LOAD_STEPS + MARGIN);
  const oneIsOpen = RELEASES.some((release, i) => times[i] >= openAt(release) - MARGIN);
  return loads || (oneIsOpen && times.some((time, i) => time < LONG_OPEN[i]));
}

export enum ListState {
  /** Every game takes the same keys. */
  Ready,
  /** Another list slides in. Keys pressed now are lost, as they are in the games. */
  Slides,
  /** The games are apart for a few steps. Keys can wait for the end of it. */
  Apart,
}

/** What a list can be like with its preview at these times. UP and DOWN do nothing at an end of it, or in one with a single map. */
interface Possible {
  times: Times;
  /** 'atTop': at the end where UP was pressed, and not only held on. */
  cursor: 'free' | 'atEnd' | 'atTop' | 'alone';
}

export class MapList {
  /** The times if every key has moved the cursor. */
  private likely = LONG_OPEN;
  private possible: readonly Possible[] = [];
  /** The last of UP and DOWN to count in this list, 0 before the first. */
  private direction = 0;
  private sinceList = 0xFF;
  private keys = 0;
  private heldFor = 0;

  /** The screen with the list opens. */
  open(): void {
    this.likely = LONG_OPEN;
    this.possible = [{ times: LONG_OPEN, cursor: 'free' }, { times: LONG_OPEN, cursor: 'alone' }];
    this.direction = 0;
    this.sinceList = 0xFF;
    this.keys = 0;
    this.heldFor = 0;
  }

  /** A step with every player's keys. Returns how the games are in the next one. */
  step(playersKeys: readonly number[]): ListState {
    // The list takes the keys of all players for one player's
    const keys = playersKeys.reduce((all, held) => all | held, 0), held = withoutOpposites(keys);
    this.heldFor = keys === this.keys ? this.heldFor + 1 : 0;
    const over = this.heldFor - REPEATS_AFTER, repeats = over >= 0 && over % REPEATS_EVERY === 0;
    const count = repeats ? held : held & ~withoutOpposites(this.keys);
    this.keys = keys;
    // Of several keys the ones for another map go first
    if (count & (UP | DOWN)) this.mapKey(count & (UP | DOWN), repeats);
    else if (count & (LEFT | RIGHT | L | R)) this.listKey();

    this.sinceList = Math.min(this.sinceList + 1, 0xFF);
    this.likely = afterStep(this.likely, this.sinceList);
    this.setPossible(this.possible.map(({ times, cursor }) => ({ times: afterStep(times, this.sinceList), cursor })));

    if (RELEASES.some(({ listSteps }) => this.sinceList <= listSteps)) return ListState.Slides;
    if (areApart(this.likely)) return ListState.Apart;
    // A held key that is taken away counts again when it is back, so a list that likely scrolls goes on, but for an UP that
    // may be one at the top
    const scrolls = !!(held & (UP | DOWN));
    return this.possible.some(({ times, cursor }) => (!scrolls || cursor === 'atTop') && areApart(times)) ? ListState.Apart : ListState.Ready;
  }

  private listKey(): void {
    this.sinceList = 0;
    this.direction = 0;
    this.likely = afterKey(this.likely);
    this.setPossible((['free', 'alone'] as const).flatMap(cursor => this.possible.map(({ times }) => ({ times: afterKey(times), cursor }))));
  }

  private mapKey(direction: number, repeats: boolean): void {
    // The other way there is always a map to go to
    const turns = !!this.direction && direction !== this.direction, isUp = direction === UP && !repeats;
    this.direction = direction;
    this.likely = afterKey(this.likely);
    this.setPossible(this.possible.flatMap(({ times, cursor }): Possible[] => {
      if (cursor === 'alone') return [{ times, cursor }];
      const moved: Possible = { times: afterKey(times), cursor: 'free' };
      if (turns) return [moved];
      const stays: Possible = { times, cursor: isUp || cursor === 'atTop' ? 'atTop' : 'atEnd' };
      return cursor === 'free' ? [moved, stays] : [stays];
    }));
  }

  private setPossible(possible: readonly Possible[]): void {
    const isSame = (a: Possible, b: Possible) => a.cursor === b.cursor && a.times.every((time, i) => time === b.times[i]);
    this.possible = possible.filter((entry, at) => possible.findIndex(other => isSame(other, entry)) === at);
  }
}
