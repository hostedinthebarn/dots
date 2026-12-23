import { describe, expect, it } from "vitest";
import { loadGame, saveGame } from "../../src/client/store";
import { newGame, play } from "../../src/shared/rules";

function memory(): Storage {
  const data = new Map<string, string>();
  return {
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
  } as Storage;
}
const KEY = "test.game";

describe("saved game", () => {
  it("round-trips a game through its record", () => {
    const s = memory();
    let state = newGame(4, 2);
    for (const line of [0, 5, 9]) {
      const r = play(state, line);
      if (r.ok) state = r.state;
    }
    saveGame(s, KEY, state);
    expect(loadGame(s, KEY, 4)).toEqual(state);
  });
  it("returns null when nothing is saved", () => expect(loadGame(memory(), KEY, 4)).toBeNull());
  it("refuses damaged records", () => {
    for (const raw of ["not json", "null", "{}", '{"first":1}', '{"first":"1","moves":[]}', '{"first":1,"moves":[0,0]}', '{"first":3,"moves":[]}', '{"first":1,"moves":[999]}']) {
      const s = memory();
      s.setItem(KEY, raw);
      expect(loadGame(s, KEY, 4), raw).toBeNull();
    }
  });
  it("refuses a record from a different board size", () => {
    const s = memory();
    saveGame(s, KEY, newGame(8));
    s.setItem(KEY, JSON.stringify({ first: 1, moves: [200] }));
    expect(loadGame(s, KEY, 4)).toBeNull();
  });
  it("copes with storage that throws (private mode)", () => {
    const broken = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("full"); } };
    expect(() => saveGame(broken, KEY, newGame(4))).not.toThrow();
    expect(loadGame(broken, KEY, 4)).toBeNull();
  });
});
