import { expect, test } from "vitest";
import { MapList } from "../src/emulator/link/awMapList";
import { AwProxy, AwState, GameVariant, syncWord } from "../src/emulator/link/awProtocol";
import { GOES_BY_STEPS, STEP_PACKET } from "../src/emulator/link/awSteps";

const [A, RIGHT, LEFT, UP, DOWN, SHOULDER_L] = [0x001, 0x010, 0x020, 0x040, 0x080, 0x200];

/** How the games are in the steps after each of these keys, one letter per step: ready ".", slides "s", apart "A". */
function follow(presses: [step: number, keys: number, held?: number][], steps: number): string {
  const list = new MapList();
  let states = "";
  list.open();
  for (let step = 0; step < steps; step++) {
    const keys = presses.filter(([from, , held = 4]) => step >= from && step < from + held).map(([, key]) => key);
    states += ".sA"[list.step(keys)];
  }
  return states;
}
const line = (...parts: [state: string, steps: number][]) => parts.map(([state, steps]) => state.repeat(steps)).join("");

test("some time after a key the list loads a preview, and later it is open: neither is in the same step in every release", () => {
  expect(follow([[0, DOWN]], 70)).toBe(line([".", 27], ["A", 8], [".", 12], ["A", 3], [".", 20]));
  // So it does for the other list, which slides in first
  expect(follow([[0, RIGHT]], 70)).toBe(line(["s", 21], [".", 6], ["A", 8], [".", 12], ["A", 3], [".", 20]));
  expect(follow([[0, SHOULDER_L]], 70)).toBe(follow([[0, RIGHT]], 70));
  // Other keys do nothing to it, and neither do opposite directions together
  expect(follow([[0, A]], 70)).toBe(line([".", 70]));
  expect(follow([[0, UP | DOWN]], 70)).toBe(line([".", 70]));
  expect(follow([[0, LEFT | RIGHT]], 70)).toBe(line([".", 70]));
});

test("of several keys only new ones count, and the ones for another map go first", () => {
  expect(follow([[0, DOWN | RIGHT]], 70)).toBe(follow([[0, DOWN]], 70));
  expect(follow([[0, DOWN, 8], [4, RIGHT]], 70).slice(4, 25)).toBe(line(["s", 21]));
  expect(follow([[0, UP | DOWN], [4, DOWN]], 70).slice(4)).toBe(follow([[0, DOWN]], 66));
});

test("a key during the wait puts the loading off, unless it did nothing at the end of the list", () => {
  const down = follow([[0, DOWN], [20, DOWN]], 80);
  expect(down.slice(27, 41)).toBe(line(["A", 14]));
  // The other way there is always a map to go to
  const turned = follow([[0, DOWN], [10, DOWN], [20, UP]], 80);
  expect(turned.slice(0, 33)).toBe(line([".", 33]));
  expect(turned.slice(33, 41)).toBe(line(["A", 8]));
});

test("a key while the preview opens has it close from there", () => {
  // It was open for only a few steps, so the next loading comes sooner than after a key long afterwards
  expect(follow([[0, DOWN], [38, UP]], 100).indexOf("A", 38) - 38).toBeLessThan(20);
  expect(follow([[0, DOWN], [70, UP]], 130).indexOf("A", 70) - 70).toBe(27);
});

test("after two lists in a row the releases are apart for longer", () => {
  const states = follow([[0, RIGHT], [24, LEFT]], 90);
  expect(states.slice(24)).toBe(line(["s", 21], ["A", 9], [".", 3], ["A", 12], [".", 21]));
});

test("the keys of all players count as one", () => {
  const apart = new MapList(), together = new MapList();
  apart.open();
  together.open();
  for (let step = 0; step < 200; step++) {
    const [first, second] = [step % 23 < 9 ? DOWN : 0, step % 31 < 12 ? RIGHT : 0];
    expect(apart.step([first, second])).toBe(together.step([first | second]));
  }
});

test("a held key scrolls on: it is never taken away", () => {
  expect(follow([[0, DOWN, 300]], 300)).toBe(line([".", 300]));
});

const LIST = 0x8800, ROOM = 50;

/** A leader's link whose game shows the list of maps. Every transfer gives what the other player's slot had. */
function leaderOnList(variant: GameVariant) {
  const leader = new AwProxy(variant, true, 1, () => {}, { seat: 0, room: ROOM, send: () => {} });
  leader.applyNetFrame(0, { cmd: GOES_BY_STEPS, state: AwState.Sync, words: [] }, 0);
  for (let i = 0; i < 4; i++) leader.onRound(syncWord(variant), i);
  const go = (keys: number, transfers: number) => Array.from({ length: transfers }, () => {
    const [word] = leader.staged;
    leader.onRound(LIST | keys, 0);
    // A word of another screen counts for nobody
    return (word >> 10 & 7) === (LIST >> 10 & 7) ? word & 0x3FF : "none";
  });
  const press = (keys: number, held: number) => leader.receiveSteps(0, [STEP_PACKET | 1, 0x02, held, keys >> 8, keys & 0xFF, 1, 0, 0, ...new Array(ROOM - 7).fill(0)], 0);
  go(0, 60);
  return { go, press };
}

test("keys count for nobody while a preview is loaded, and another player's wait for its end", () => {
  const { go, press } = leaderOnList(GameVariant.Aw1);
  expect([...go(DOWN, 4), ...go(0, 24)]).not.toContain("none");
  press(UP, 5);
  expect(go(0, 8)).toEqual(new Array(8).fill("none"));
  expect(go(0, 6)).toEqual([UP, UP, UP, UP, UP, 0]);
});

test("keys pressed while another list slides in are lost, as they are in the games", () => {
  const { go, press } = leaderOnList(GameVariant.Aw1);
  go(RIGHT, 4);
  press(DOWN, 5);
  const words = go(0, 24);
  expect(words.slice(0, 18)).toEqual(new Array(18).fill("none"));
  expect(words.slice(18)).toEqual(new Array(6).fill(0));
});

test("the list of Advance Wars 2 is as fast in every release: keys count all the time", () => {
  const { go } = leaderOnList(GameVariant.Aw2);
  go(RIGHT, 4);
  expect(go(0, 70)).not.toContain("none");
});
