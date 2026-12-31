import { expect, test } from "vitest";
import { AwFrame, AwProxy, AwState, CMD_NONE, GameVariant } from "../src/emulator/link/awProtocol";

/** A game's name packet: the start word, the size, two checksum words and thirteen words, the first with the packet's type. */
function namePacket(type: number): number[] {
  const words = [type, 1, 0, ...new Array(10).fill(0x4141)];
  const checksum = (start: number, of: (word: number) => number) => words.reduce((sum, word, i) => sum + of((i + 1) * word), start) & 0xFFFF;
  return [0x4FFF, words.length, checksum(0x4FFF + words.length, word => word), checksum(0, word => ~word), ...words];
}

function linked(gbaIsParent: boolean) {
  const frames: AwFrame[] = [];
  const proxy = new AwProxy(GameVariant.Aw2, gbaIsParent, 1, frame => frames.push(frame));
  return { proxy, frames, send: (words: number[]) => words.forEach(word => proxy.onRound(word, 1)) };
}

test.each([
  ["USA", 0xAD, 0x9ABC],
  ["Europe", 0xBD, 0x6821],
  ["Japan", 0x6D, 0x5678],
])("Advance Wars 2 (%s) meets the other players at its own sync word", (_, type, syncWord) => {
  for (const gbaIsParent of [true, false]) {
    const { proxy, frames, send } = linked(gbaIsParent);
    send(namePacket(type));
    expect(frames.at(-1)!.words[3]).toBe(type);

    // Another player waits at the barrier: the game is shown so before it gets there itself
    proxy.applyNetFrame(0, { cmd: 0, state: AwState.Sync, words: [] }, 1);
    send([CMD_NONE]);
    expect(proxy.staged).toEqual([syncWord]);

    send([syncWord, syncWord]);
    expect(proxy.state).toBe(AwState.Sync);
    expect(frames.at(-1)).toEqual({ cmd: 0, state: AwState.Sync, words: [] });
    expect(proxy.staged).toEqual([syncWord]);

    send([0x8800]);
    expect(proxy.state).toBe(AwState.Intersync);
  }
});

test("A packet as long as a name doesn't change the sync word", () => {
  const { proxy, send } = linked(true);
  send([...namePacket(0xBD), ...namePacket(0xBF), ...namePacket(0xFF)]);
  send([0x6821]);
  expect(proxy.state).toBe(AwState.Sync);
});
