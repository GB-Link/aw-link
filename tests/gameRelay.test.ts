import { expect, test } from "vitest";
import { AwFrame, AwProxy, AwState, checksumWords, CMD_NONE, CMD_NOP, GameVariant, MAP_PART_WORDS, maw1Serialize, Maw1StreamParser, PACKET_START, syncWord } from "../src/emulator/link/awProtocol";
import { DATA_ARRAY_LENGTH, DataArray } from "../src/shared/linkExchange/common";
import { GameRelay } from "../src/shared/linkExchange/gameRelay";

const NAME = { [GameVariant.Aw1]: [0x2C, 0x2D, 0x3C], [GameVariant.Aw2]: [0xAD, 0xBD, 0x6D] };
/** The packet with the settings: Advance Wars 1 has one type for it in all releases. */
const SETTINGS = { [GameVariant.Aw1]: [0x3B, 0x3B, 0x3B], [GameVariant.Aw2]: [0xAB, 0xBB, 0x6B] };
const MAP = { [GameVariant.Aw1]: [0x3F, 0x3F, 0x3F], [GameVariant.Aw2]: [0xAF, 0xBF, 0x6F] };
const RELEASES = ["USA", "Europe", "Japan"];
const variants = [GameVariant.Aw1, GameVariant.Aw2];

/** A packet as a game sends it: its size, its checksums and its words, the first with the seat above the type. */
function packet(variant: GameVariant, seat: number, type: number, rest: number[]): AwFrame {
  const data = [(seat << 8) | type, ...rest];
  const sum = data.reduce((total, word, i) => total + (i + 1) * word, PACKET_START + data.length) & 0xFFFF;
  const upsideDown = data.reduce((total, word, i) => total + ~((i + 1) * word), 0) & 0xFFFF;
  return { cmd: PACKET_START, state: AwState.PacketXg, words: [data.length, sum, ...(checksumWords(variant) === 2 ? [upsideDown] : []), ...data] };
}

const words = (count: number) => Array.from({ length: count }, (_, i) => (i * 0x1357 + 0xFEDC) & 0xFFFF);
const name = (variant: GameVariant, seat: number, release: number) => packet(variant, seat, NAME[variant][release], words(12));
const settings = (variant: GameVariant, seat: number, release: number) => packet(variant, seat, SETTINGS[variant][release], words(65));
const mapPart = (variant: GameVariant, seat: number, release: number, part: number) => packet(variant, seat, MAP[variant][release], [part, 0x80, ...words(MAP_PART_WORDS - 3)]);
const mapQuestion = (variant: GameVariant, seat: number, release: number) => packet(variant, seat, MAP[variant][release], [0, 0x14, ...words(10)]);

const waits: AwFrame = { cmd: 0, state: AwState.Sync, words: [] };
const passes: AwFrame = { cmd: 0, state: AwState.Intersync, words: [] };
const keys: AwFrame = { cmd: 0x8000, state: AwState.Intersync, words: [0x8001, 0x8001] };
const idle: AwFrame = { cmd: CMD_NONE, state: AwState.PacketXg, words: [] };

/** Frames as the data of a player; `perPacket` bytes of them in each, to cut them at every place. */
function data(seat: number, frames: AwFrame[], perPacket = DATA_ARRAY_LENGTH - 1): DataArray[] {
  const bytes = frames.flatMap(maw1Serialize), out: DataArray[] = [];
  for (let at = 0; at < bytes.length; at += perPacket) {
    const part = [seat, ...bytes.slice(at, at + perPacket)];
    // Only what comes after the last frame can be empty
    out.push((at + perPacket >= bytes.length ? [...part, ...new Array(DATA_ARRAY_LENGTH - part.length).fill(0)] : part) as DataArray);
  }
  return out;
}

function framesOf(received: DataArray[], seat?: number): AwFrame[] {
  const frames: AwFrame[] = [], parser = new Maw1StreamParser(frame => frames.push(frame));
  received.filter(packet => seat === undefined || packet[0] === seat).forEach(packet => parser.push(packet, 1));
  return frames;
}

/** A relay with a clock, that takes and returns frames. */
function relayFor(variant: GameVariant | undefined, perPacket?: number) {
  const clock = { ms: 0 }, relay = new GameRelay(() => variant, () => clock.ms);
  return {
    clock, relay,
    send(...frames: AwFrame[]) {
      const out = data(0, frames, perPacket).map(packet => relay.send(packet));
      return { toOthers: framesOf(out.flatMap(({ toOthers }) => toOthers)), toDevice: framesOf(out.flatMap(({ toDevice }) => toDevice)) };
    },
    receive: (seat: number, ...frames: AwFrame[]) => framesOf(data(seat, frames, perPacket).flatMap(packet => relay.receive(packet))),
  };
}

const pairs = variants.flatMap(variant => [0, 1, 2].flatMap(own => [0, 1, 2].map(other => ({ variant, own, other,
  label: `Advance Wars ${variant}: ${RELEASES[other]} to ${RELEASES[own]}` }))));

test.each(pairs)("A game is given the others' packets as its own release sends them ($label)", ({ variant, own, other }) => {
  // Cut at every place of a frame
  for (const perPacket of [1, 2, 3, 7, 16, 17, 23, 50]) {
    const { send, receive } = relayFor(variant, perPacket);
    expect(send(name(variant, 0, own)).toOthers).toEqual([name(variant, 0, own)]);
    expect(receive(1, name(variant, 1, other), settings(variant, 1, other), mapPart(variant, 1, other, 1)))
      .toEqual([name(variant, 1, own), settings(variant, 1, own), mapPart(variant, 1, own, 1)]);
  }
});

test("The packets of several players don't mix", () => {
  const variant = GameVariant.Aw2, { relay, send } = relayFor(variant);
  send(name(variant, 0, 0));
  const one = data(1, [settings(variant, 1, 1)], 9), two = data(2, [settings(variant, 2, 2)], 9);
  const received = one.flatMap((packet, i) => [...relay.receive(packet), ...relay.receive(two[i])]);
  expect(framesOf(received, 1)).toEqual([settings(variant, 1, 0)]);
  expect(framesOf(received, 2)).toEqual([settings(variant, 2, 0)]);
});

test("Packets stay as they are before the game has said its name, and while it isn't known which game it is", () => {
  expect(relayFor(GameVariant.Aw2).receive(1, name(GameVariant.Aw2, 1, 1))).toEqual([name(GameVariant.Aw2, 1, 1)]);
  const unknown = relayFor(undefined);
  unknown.send(name(GameVariant.Aw2, 0, 0));
  expect(unknown.receive(1, name(GameVariant.Aw2, 1, 1))).toEqual([name(GameVariant.Aw2, 1, 1)]);
});

test.each(variants)("A part of a map goes out once, and again only when it stays without an answer (Advance Wars %i)", variant => {
  const { clock, send } = relayFor(variant), [one, two] = [1, 2].map(part => mapPart(variant, 0, 0, part));
  const sendAt = (ms: number, frame: AwFrame) => { clock.ms = ms; return send(frame).toOthers.length; };
  expect([sendAt(0, one), sendAt(200, one), sendAt(400, one), sendAt(999, one)]).toEqual([1, 0, 0, 0]);
  expect([sendAt(1000, one), sendAt(1200, one)]).toEqual([1, 0]);
  expect([sendAt(1300, two), sendAt(1400, two)]).toEqual([1, 0]);
  // The games ask with a short packet of the same type whether the others are ready, and send their settings again
  expect([1, 2, 3].map(() => send(mapQuestion(variant, 0, 0)).toOthers.length)).toEqual([1, 1, 1]);
  expect([1, 2, 3].map(() => send(settings(variant, 0, 0)).toOthers.length)).toEqual([1, 1, 1]);
});

test("What a player sends after a barrier waits until the own game has passed it", () => {
  const variant = GameVariant.Aw1, { send, receive } = relayFor(variant), map = mapQuestion(variant, 1, 0);
  expect(receive(1, waits)).toEqual([waits]);
  expect(receive(1, passes, idle, map)).toEqual([]);
  // The own game gets there and through: the player isn't shown at the barrier any more, and its packets follow
  expect(send(waits).toDevice).toEqual([]);
  expect(send(passes).toDevice).toEqual([idle, passes, idle, idle, map]);
  expect(receive(1, map)).toEqual([map]);
});

test("Keys from before a barrier don't show the player at it", () => {
  const { send, receive } = relayFor(GameVariant.Aw1);
  receive(1, waits); send(waits, passes);
  // After the keys comes the word that the player isn't at a barrier
  expect(receive(1, passes, keys)).toEqual([passes, idle, keys, idle]);
  // The own game goes on to the next barrier. The player's keys are still on their way, and it only counts once it is there
  send(idle, waits);
  expect(receive(1, keys)).toEqual([keys, idle]);
  expect(receive(1, idle, waits)).toEqual([idle, waits]);
});

test("A player who still waits at a barrier the own game has passed isn't at the next one", () => {
  const { send, receive } = relayFor(GameVariant.Aw1);
  receive(1, waits);
  expect(send(waits, passes).toDevice).toEqual([idle]);
  expect(receive(1, waits)).toEqual([idle]);
  expect(receive(1, passes, idle, waits)).toEqual([passes, idle, idle, waits]);
});

test("A player who goes through a barrier without having been heard to wait there was at it", () => {
  const { send, receive } = relayFor(GameVariant.Aw2);
  expect(receive(1, passes, keys)).toEqual([waits]);
  expect(send(waits, passes).toDevice).toEqual([idle, passes, idle, keys, idle]);
});

test("Nothing waits for a barrier that isn't reached: the players meet again, or it takes too long", () => {
  const variant = GameVariant.Aw1, order = settings(variant, 1, 0);
  const meeting = relayFor(variant);
  expect(meeting.receive(1, waits, passes, order)).toEqual([waits]);
  expect(meeting.receive(1, name(variant, 1, 0))).toEqual([passes, order, name(variant, 1, 0)]);
  const own = relayFor(variant);
  own.receive(1, waits, passes, order);
  expect(own.send(name(variant, 0, 0)).toDevice).toEqual([passes, order]);
  const late = relayFor(variant);
  late.receive(1, waits, passes, order);
  late.clock.ms = 14000;
  expect(late.receive(1, idle)).toEqual([]);
  late.clock.ms = 15001;
  expect(late.receive(1, idle)).toEqual([passes, order, idle, idle]);
});

test("Only the European Advance Wars 1 has a map of its own", () => {
  const differ = (variant: GameVariant, own: number, ...others: number[]) => {
    const { relay, send, receive } = relayFor(variant);
    send(name(variant, 0, own));
    others.forEach((release, i) => receive(i + 1, name(variant, i + 1, release)));
    return relay.mapsDiffer;
  };
  expect([differ(GameVariant.Aw1, 0, 1), differ(GameVariant.Aw1, 1, 2), differ(GameVariant.Aw1, 0, 0, 1)]).toEqual([true, true, true]);
  expect([differ(GameVariant.Aw1, 0, 0), differ(GameVariant.Aw1, 1, 1), differ(GameVariant.Aw1, 0, 2), differ(GameVariant.Aw2, 0, 1, 2)]).toEqual([false, false, false, false]);
});

test("The link gives a game a map as fast as a cable does, and everything else at the usual pace", () => {
  const variant = GameVariant.Aw1, proxy = new AwProxy(variant, false, 1, () => {});
  const give = (frame: AwFrame) => { proxy.applyNetFrame(0, frame, 1); let fast = 0; for (let i = 0; i < 100; i++) { if (proxy.movesMap) fast++; proxy.onRound(CMD_NONE, 1); } return fast; };
  // The packet's words, and the pause after it
  expect(give(mapPart(variant, 0, 0, 1))).toBe(1 + 1 + 1 + MAP_PART_WORDS + 1);
  expect([give(settings(variant, 0, 0)), give(mapQuestion(variant, 0, 0))]).toEqual([0, 0]);
});

test.each(variants)("A game that sends a map is clocked as fast as well, until it is done (Advance Wars %i)", variant => {
  const proxy = new AwProxy(variant, false, 1, () => {});
  const send = (words: readonly number[]) => words.map(word => { proxy.onRound(word, 1); return proxy.movesMap; });
  const wordsOf = ({ cmd, words }: AwFrame) => [cmd, ...words], part = wordsOf(mapPart(variant, 1, 0, 1)), idle = new Array(100).fill(CMD_NONE);
  expect(send(part)).toEqual(part.map((_, i) => i > 0));
  // The next one comes soon
  expect(send([...idle.slice(0, 20), ...part]).every(Boolean)).toBe(true);
  expect(send(idle).lastIndexOf(true)).toBeLessThan(30);
  send(part);
  expect(send(wordsOf(settings(variant, 1, 0))).slice(1).some(Boolean)).toBe(false);
  send(part);
  expect(send([syncWord(variant)])).toEqual([false]);
});

test.each(variants)("What a game sends after a packet it dropped halfway isn't taken for the rest of it (Advance Wars %i)", variant => {
  const frames: AwFrame[] = [], proxy = new AwProxy(variant, false, 1, frame => frames.push(frame));
  const wordsOf = ({ cmd, words }: AwFrame) => [cmd, ...words];
  const answer = packet(variant, 1, 0x3E, [1]), dropped = wordsOf(settings(variant, 1, 0)).slice(0, 30);
  // The answer, one sync word as the others are at the barrier already, and the exchange of keys
  const sent = [...dropped, CMD_NONE, ...wordsOf(answer), CMD_NONE, syncWord(variant), CMD_NOP, ...new Array(40).fill([0x8400, CMD_NOP]).flat()];
  sent.forEach((word, i) => proxy.onRound(word, 1 + i * 8));
  expect(frames.filter(frame => frame.words.length)).toEqual([answer]);
  expect(frames.map(frame => frame.state).filter((state, i, all) => state !== all[i - 1])).toEqual([AwState.PacketXg, AwState.Sync, AwState.Intersync]);
  expect(proxy.state).toBe(AwState.Intersync);
});
