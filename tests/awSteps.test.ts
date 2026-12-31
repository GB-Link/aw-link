import { expect, test } from "vitest";
import { AdvanceWarsLinkAdapter } from "../src/emulator/link/advanceWarsLinkAdapter";
import { AwFrame, AwProxy, AwState, GameVariant, maw1Serialize, PACKET_START, syncWord } from "../src/emulator/link/awProtocol";
import { GOES_BY_STEPS, KeyReporter, RemoteKeys, STEP_PACKET, StepPlayer, StepRecorder } from "../src/emulator/link/awSteps";
import { GbaLinkPort, LinkRole } from "../src/emulator/link/gbaLinkPort";
import { CancelCommand, DATA_ARRAY_LENGTH, DataArray, LinkMode, PlayerSettingsCommand, SetModeCommand, StartHandshakeCommand } from "../src/shared/linkExchange/common";
import { GameRelay } from "../src/shared/linkExchange/gameRelay";

const ROOM = DATA_ARRAY_LENGTH - 1;
const SYNC = syncWord(GameVariant.Aw1);
const STEP_ONE = 0x8400;
const [A, RIGHT, DOWN] = [0x001, 0x010, 0x080];

/** A packet as the server passes it on: with the sender's byte in front, and zeroes behind. */
const whole = (bytes: number[], seat = 0) => [STEP_PACKET | seat, ...bytes, ...new Array(ROOM - bytes.length).fill(0)] as DataArray;

/** Takes all steps that are there. */
function drain(player: StepPlayer): number[][] {
  const steps: number[][] = [];
  for (let step = player.next(); step; step = player.next()) steps.push([...step]);
  return steps;
}

test.each([2, 3, 4])("%d players: a follower goes through the leader's steps", players => {
  const packets: DataArray[] = [], recorder = new StepRecorder(ROOM, bytes => packets.push(whole(bytes)));
  const steps = Array.from({ length: 700 }, (_, i) => Array.from({ length: players }, (_, seat) =>
    // One player's keys change all the time, the others' hardly
    STEP_ONE | (seat === 1 && i < 100 ? i % 7 : i > 300 && i < 320 ? RIGHT : 0)));
  steps.forEach((step, i) => recorder.add(step, i === steps.length - 1));

  const player = new StepPlayer(players);
  packets.forEach(packet => player.receive(packet));
  expect(player.ended).toBe(true);
  expect(player.backlog).toBe(steps.length);
  expect(drain(player)).toEqual(steps);
  expect(packets.every(packet => packet.length === DATA_ARRAY_LENGTH)).toBe(true);
});

test("a changed key goes out at once, and the next exchange begins anew", () => {
  const packets: DataArray[] = [], recorder = new StepRecorder(ROOM, bytes => packets.push(whole(bytes)));
  const player = new StepPlayer(2);
  for (let i = 0; i < 5; i++) recorder.add([STEP_ONE, STEP_ONE]);
  const before = packets.length;
  recorder.add([STEP_ONE | A, STEP_ONE]);
  expect(packets.length).toBe(before + 1);
  recorder.add([STEP_ONE, STEP_ONE], true);
  packets.forEach(packet => player.receive(packet));
  expect(player.ended).toBe(true);

  // What is left of the first exchange isn't for the second
  packets.length = 0;
  for (let i = 0; i < 6; i++) recorder.add([STEP_ONE | i, STEP_ONE]);
  packets.forEach(packet => player.receive(packet));
  expect(player.ended).toBe(false);
  expect(drain(player)).toEqual([0, 1, 2, 3, 4, 5].map(i => [STEP_ONE | i, STEP_ONE]));
});

const NO_WORD = 0x5FFF;
const screen = (number: number) => 0x8000 | (number << 10);

/** The leader's words on some screens: each begins with a transfer without a word, and every step has other keys. */
function leaderSteps(lengths: number[]): number[][] {
  const steps: number[][] = [];
  lengths.forEach((length, i) => {
    if (i) steps.push([NO_WORD, screen(i)]);
    for (let k = 0; k < length; k++) steps.push([screen(i + 1) | (steps.length & 0x3FF), screen(k ? i + 1 : i)]);
  });
  return steps;
}

/**
 * A follower's game that goes to its next screen so many transfers after the first step of the leader's next one (or
 * before it). Returns the steps it was given on each screen, from its first word there.
 */
function follow(steps: number[][], offsets: number[]): number[][][] {
  const packets: DataArray[] = [], recorder = new StepRecorder(ROOM, bytes => packets.push(whole(bytes)));
  steps.forEach((step, i) => recorder.add(step, i === steps.length - 1));
  const player = new StepPlayer(2), given: number[][][] = [[]];
  packets.forEach(packet => player.receive(packet));
  const starts = steps.flatMap(([word], i) => i && steps[i - 1][0] === NO_WORD && word !== NO_WORD ? [i] : []);
  let at = 0, change = 0, changesAt = starts[0] + 1 + offsets[0], fresh = false;
  for (let step = player.next(); step && at < 2000; step = player.next(), at++) {
    if (at === changesAt - 1) player.sent(NO_WORD);
    else {
      if (at === changesAt) {
        given.push([]);
        change++;
        fresh = true;
      }
      player.sent(screen(change + 1));
      if (fresh && change < starts.length) changesAt = at + starts[change] - starts[change - 1] + offsets[change];
      fresh = false;
    }
    given[change].push([...step]);
  }
  return given;
}

test.each([[[0, 0, 0]], [[1, 0, 0]], [[7, 3, 0]], [[-1, 0, 0]], [[-5, -1, 0]], [[4, -4, 2]]])("a follower that opens its screens %j steps later is given the same steps on them", offsets => {
  const steps = leaderSteps([30, 40, 1, 40]), given = follow(steps, offsets);
  expect(given.length).toBe(4);
  [2, 4].forEach(number => {
    // From the step after the leader's first one for that screen. The first one of a game that is early is a step from
    // before, whose keys don't count, and the next one is the first of the screen's
    const from = steps.findIndex(([word]) => word !== NO_WORD && word >> 10 === screen(number) >> 10) + 1, own = given[number - 1];
    const early = own[0].every((word, seat) => word === steps[from][seat]) ? 0 : 1;
    expect(own.slice(1, 25)).toEqual(steps.slice(from + 1 - early, from + 25 - early));
  });
});

/** A follower's game with a word for each transfer: the steps it is given from the transfer after `from`. */
function given(steps: number[][], word: (transfer: number) => number, from: number): number[][] {
  const player = new StepPlayer(2), recorder = new StepRecorder(ROOM, bytes => player.receive(whole(bytes))), all: number[][] = [];
  steps.forEach(step => recorder.add(step));
  for (let step = player.next(); step; step = player.next()) {
    all.push([...step]);
    player.sent(word(all.length - 1));
  }
  return all.slice(from + 1);
}

test("a screen that only one of the games shows on its way to the next one doesn't hold the other up", () => {
  const start = new Array(20).fill([screen(1), screen(1)]), loads = [NO_WORD, screen(1)];
  const next = Array.from({ length: 40 }, (_, i) => [screen(7) | i, screen(7)]);
  // The follower's game shows screen 2
  expect(given([...start, ...new Array(7).fill(loads), ...next], at => at < 21 ? screen(1) : at < 22 ? NO_WORD : at < 24 ? screen(2) : at < 27 ? NO_WORD : screen(7), 27))
    .toEqual(next.slice(1));
  // The leader's shows the screens 3 and 5
  const shown = [3, 5].flatMap(number => [loads, [screen(number), screen(1)], [screen(number), screen(1)]]);
  expect(given([...start, ...shown, loads, ...next], at => at < 21 ? screen(1) : at < 25 ? NO_WORD : screen(7), 25)).toEqual(next.slice(1));
});

test.each([[1, 1], [3, 3], [1, 0], [1, 3]])("a key held as a screen opens is held as long for a game that loads: %d and %d transfers", (leaderLoads, ownLoads) => {
  const steps = [
    ...new Array(10).fill([screen(1), screen(1)]), ...new Array(leaderLoads).fill([NO_WORD, screen(1)]), [screen(2), screen(1)],
    ...new Array(9).fill([screen(2) | RIGHT, screen(2)]), ...new Array(20).fill([screen(2), screen(2)]),
  ];
  // From the transfer before the first without a word on
  const keys = given(steps, at => at < 15 ? screen(1) : at < 15 + ownLoads ? NO_WORD : screen(2), 13).map(([word]) => word & 0x3FF);
  expect(keys.filter(key => key).length).toBe(9);
  expect(keys.indexOf(RIGHT)).toBe(Math.max(leaderLoads, ownLoads ? 1 : 0) + 1);
});

test("a game that never gets to the leader's screen isn't held up for good", () => {
  const steps = leaderSteps([10, 300]), player = new StepPlayer(2), recorder = new StepRecorder(ROOM, bytes => player.receive(whole(bytes)));
  steps.forEach(step => recorder.add(step));
  let last: readonly number[] = [], transfers = 0;
  for (let step = player.next(); step; step = player.next(), transfers++) {
    player.sent(screen(1));
    // On the old screen no key of the new one counts
    if (transfers > 15 && transfers < 100) expect(step).toEqual([screen(1), screen(1)]);
    last = step;
  }
  expect(last).toEqual(steps.at(-1));
});

/** A follower's transfers with these keys, and the keys the leader's steps have when each packet takes `late` steps. */
function crossed(held: number[], late: (packet: number) => number, steps = held.length + 60): number[] {
  const remote = new RemoteKeys(), arrivals: { at: number; packet: DataArray }[] = [];
  let now = 0, sent = 0;
  const reporter = new KeyReporter(bytes => arrivals.push({ at: Math.max(arrivals.at(-1)?.at ?? 0, now + late(sent++)), packet: whole(bytes, 1) }));
  const out: number[] = [];
  for (; now < steps; now++) {
    reporter.add(held[now] ?? 0);
    arrivals.filter(({ at }) => at === now).forEach(({ packet }) => remote.receive(packet));
    out.push(remote.next());
  }
  return out;
}

/** The presses in a row of keys: which, and for how long. */
function presses(keys: number[]): [number, number][] {
  const runs: [number, number][] = [];
  keys.forEach((key, i) => {
    if (key && key === keys[i - 1]) runs[runs.length - 1][1]++;
    else if (key) runs.push([key, 1]);
  });
  return runs;
}

const press = (key: number, held: number, pause: number) => [...new Array(held).fill(key), ...new Array(pause).fill(0)];

test("a follower's presses are in the steps as long as they were held", () => {
  const held = [...press(A, 1, 1), ...press(A, 2, 1), ...press(RIGHT, 5, 0), ...press(DOWN, 7, 3), ...press(A, 30, 5), ...press(RIGHT, 200, 1), ...press(RIGHT, 3, 1)];
  expect(presses(crossed(held, () => 4))).toEqual(presses(held));
  // An uneven connection: some packets come together
  expect(presses(crossed(held, packet => 3 + packet * 7 % 4)).map(([key]) => key)).toEqual(presses(held).map(([key]) => key));
});

test("a key whose release is late is not held long enough to be repeated", () => {
  // The packet with the release takes a second
  const steps = crossed(press(A, 3, 10), packet => packet ? 60 : 2, 120);
  expect(presses(steps)).toEqual([[A, 9]]);
});

/** Two games at the setup screens over a network: each has a link, and the words it was given for every step. */
function table(followerKnowsSteps: boolean, leaderKnowsSteps: boolean, delay: () => number) {
  const wires: { at: number; run: () => void }[] = [];
  let now = 0;
  const later = (run: () => void) => { wires.push({ at: Math.max(wires.at(-1)?.at ?? 0, now + delay()), run }); };
  const proxies: AwProxy[] = [];
  const make = (seat: number, knows: boolean) => new AwProxy(GameVariant.Aw1, seat === 0, 1,
    (frame: AwFrame) => later(() => proxies[1 - seat].applyNetFrame(0, frame, now)),
    knows ? { seat, room: ROOM, send: bytes => later(() => proxies[1 - seat].receiveSteps(0, whole(bytes, seat), now)) } : undefined);
  proxies.push(make(0, leaderKnowsSteps), make(1, followerKnowsSteps));
  const records: number[][][] = [[], []];
  let keys = [0, 0];
  // Both wait at the barrier until they hear of each other
  const transfer = (seat: number, word: number) => {
    const proxy = proxies[seat], given = proxy.staged[0], own = proxy.ownWord ?? word;
    if (proxy.state === AwState.Intersync) records[seat].push(seat ? [given, own] : [own, given]);
    proxy.onRound(word, now);
  };
  const run = (ms: number) => {
    for (const end = now + ms; now < end; now += 16) {
      while (wires.length && wires[0].at <= now) wires.shift()!.run();
      proxies.forEach((proxy, seat) => {
        if (proxy.awaitsStep) return;
        const passed = proxy.state === AwState.Intersync || proxy.staged[0] === SYNC;
        transfer(seat, passed ? STEP_ONE | keys[seat] : SYNC);
      });
    }
  };
  return { proxies, records, run, press: (seat: number, key: number) => { keys = keys.map((held, i) => i === seat ? key : held); } };
}

test("both players press at the same time: the games go through the same steps", () => {
  let packet = 0;
  const { proxies, records, run, press } = table(true, true, () => 40 + packet++ * 13 % 50);
  run(1000);
  expect(proxies.map(({ state }) => state)).toEqual([AwState.Intersync, AwState.Intersync]);
  for (let i = 0; i < 40; i++) {
    press(0, [RIGHT, 0, DOWN, 0, A][i % 5]);
    press(1, [DOWN, A, 0, RIGHT][i % 4]);
    run(64 + i * 16 % 80);
  }
  press(0, 0);
  press(1, 0);
  run(1000);
  const [leader, follower] = records;
  expect(follower.length).toBeGreaterThan(200);
  // The follower takes up the steps at its first transfer after the barrier
  const from = follower.findIndex(([, own]) => own === STEP_ONE);
  const steps = follower.slice(from);
  const start = leader.findIndex((_, i) => steps.every((step, k) => JSON.stringify(leader[i + k]) === JSON.stringify(step)));
  expect(start).toBeGreaterThanOrEqual(0);
  expect(steps.some(([theirs, own]) => theirs & 0x3FF && own & 0x3FF)).toBe(true);
});

test("the first transfer after the barrier counts for nobody, and the leader's steps start after it", () => {
  const { records, run, press } = table(true, true, () => 200);
  for (let i = 0; i < 80; i++) {
    press(0, i * 5 % 7);
    press(1, (i * 5 + 1) % 7);
    run(16);
  }
  const [leader, follower] = records;
  expect(leader[0][1]).toBe(SYNC);
  expect(follower.length).toBeGreaterThan(5);
  expect(follower.slice(0, 5)).toEqual(leader.slice(1, 6));
});

test.each([2, 3, 4])("with %d players the leader's first steps on a screen have no keys", players => {
  const empty = 8;
  const steps: number[][] = [];
  const leader = new AwProxy(GameVariant.Aw1, true, players - 1, () => {}, { seat: 0, room: ROOM, send: () => {} });
  for (let i = 0; i < players - 1; i++) leader.applyNetFrame(i, { cmd: GOES_BY_STEPS, state: AwState.Sync, words: [] }, 0);
  for (let i = 0; i < 4; i++) leader.onRound(SYNC, i);
  const press = whole([0x02, 20, 0, RIGHT], 1);
  const go = (word: number, transfers: number) => {
    for (let i = 0; i < transfers; i++) {
      steps.push(leader.staged.slice());
      leader.onRound(word, 0);
    }
  };
  go(STEP_ONE, 12);
  leader.receiveSteps(0, press, 0);
  steps.length = 0;
  go(STEP_ONE + 0x400, 12);
  // The first of them was staged before the game's word for the new screen
  const screens = steps.slice(1).map(([word]) => (word >> 10) & 7);
  const number = ((STEP_ONE + 0x400) >> 10) & 7;
  expect(screens.findIndex(screen => screen === number)).toBe(empty);
  expect(steps[1 + empty][0] & 0x3FF).toBe(RIGHT);
});

test("keys that count for nobody don't count either when the leader's game opens the next screen", () => {
  const leader = new AwProxy(GameVariant.Aw1, true, 1, () => {}, { seat: 0, room: ROOM, send: () => {} });
  leader.applyNetFrame(0, { cmd: GOES_BY_STEPS, state: AwState.Sync, words: [] }, 0);
  for (let i = 0; i < 4; i++) leader.onRound(SYNC, i);
  leader.onRound(STEP_ONE, 0);
  // Some screens are only passed on the way to another
  for (let word = STEP_ONE; word <= 0x9C00; word += 0x400) {
    leader.onRound(word | A, 0);
    const next = word < 0x9C00 ? word + 0x400 : 0x8000;
    expect([word, next].map(on => (on ^ leader.staged[0]) & 0x1C00)).not.toContain(0);
  }
});

test.each([[false, true], [true, false]])("with a link that doesn't know steps, every game has its own keys at once (follower %s, leader %s)", (follower, leader) => {
  const { proxies, records, run, press } = table(follower, leader, () => 40);
  run(1000);
  press(1, DOWN);
  run(96);
  press(1, 0);
  press(0, A);
  run(96);
  press(0, 0);
  run(500);
  expect(proxies.some(({ ownWord, awaitsStep }) => ownWord !== null || awaitsStep)).toBe(false);
  // Each sees the other's press, as long as it was
  expect(presses(records[0].map(([, theirs]) => theirs & 0x3FF))).toEqual([[DOWN, 6]]);
  expect(presses(records[1].map(([theirs]) => theirs & 0x3FF))).toEqual([[A, 6]]);
});

/** The emulator's side of a link. */
class Port implements GbaLinkPort {
  role = LinkRole.None;
  own: number | null | undefined = null;
  stopped: (() => void) | null = null;
  hurried = false;
  private handler: ((word: number) => void) | null = null;
  configure(role: LinkRole) { this.role = role; }
  stage(_: readonly number[], own?: number | null) { this.own = own; }
  clock() { this.stopped = null; }
  wait(_: number, onStopped: () => void) { this.stopped = onStopped; }
  hurry(on: boolean) { this.hurried = on; }
  setTransferHandler(handler: ((word: number) => void) | null) { this.handler = handler; }
  transfer(word: number) { this.handler!(word); }
}

test("a game that waits for the leader's steps stands still, goes faster when it is behind, and goes on alone after a minute", async () => {
  const port = new Port(), clock = { ms: 1000 }, adapter = new AdvanceWarsLinkAdapter(port, () => clock.ms);
  adapter.command(new SetModeCommand(LinkMode.advanceWars, GameVariant.Aw1));
  adapter.command(new PlayerSettingsCommand(2, 1));
  adapter.command(new StartHandshakeCommand());
  expect(port.role).toBe(LinkRole.Child);

  // The leader's side of it, from a link of its own
  const toFollower: DataArray[] = [], leaderPort = new Port(), leader = new AdvanceWarsLinkAdapter(leaderPort, () => clock.ms);
  leader.data$.subscribe(data => toFollower.push(data));
  adapter.data$.subscribe(data => leader.receive(data));
  leader.command(new SetModeCommand(LinkMode.advanceWars, GameVariant.Aw1));
  leader.command(new PlayerSettingsCommand(2, 0));
  leader.command(new StartHandshakeCommand());
  const settle = async () => {
    await new Promise(resolve => setTimeout(resolve));
    toFollower.splice(0).forEach(data => adapter.receive(data));
  };
  for (let i = 0; i < 4; i++) {
    port.transfer(SYNC);
    leaderPort.transfer(SYNC);
    await settle();
  }
  leaderPort.transfer(STEP_ONE);
  port.transfer(STEP_ONE);
  await settle();
  port.transfer(STEP_ONE);
  expect(port.stopped).not.toBeNull();

  for (let i = 0; i < 40; i++) leaderPort.transfer(STEP_ONE | (i === 20 ? A : 0));
  await settle();
  expect(port.stopped).toBeNull();
  expect(port.own! & 0x3FF).toBe(0);
  port.transfer(STEP_ONE);
  expect(port.hurried).toBe(true);
  let transfers = 0;
  while (!port.stopped && transfers++ < 100) port.transfer(STEP_ONE);
  expect(transfers).toBeLessThan(45);
  expect(port.hurried).toBe(false);

  clock.ms += 55000;
  port.stopped!();
  expect(port.stopped).not.toBeNull();
  clock.ms += 6000;
  port.stopped!();
  expect(port.stopped).toBeNull();
  expect(port.own ?? null).toBeNull();
  adapter.command(new CancelCommand());
});

test("steps pass the relay between the releases as they are", () => {
  const relay = new GameRelay(() => GameVariant.Aw1, () => 0);
  const steps = whole([0x11, 3, 0x84, 0x00, 0x84, 0x01], 1);
  expect(relay.send(steps).toOthers).toEqual([steps]);
  expect(relay.receive(steps)).toEqual([steps]);
});
