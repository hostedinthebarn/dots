import { describe, expect, it } from "vitest";
import { BOARD_DOTS, BOARD_SIZES } from "../../src/shared/config";
import { TIE_MOVES, TIE_SIZE } from "../tie-game";
import {
  boxCount, boxLines, boxSides, countLongChains, describeLine, findChains, isLegal, isOver, legalMoves, lineBoxes,
  isTie, lineCount, lineIndex, longChainRuleFavours, newGame, nextFirst, play, replay, winner,
  type GameState,
} from "../../src/shared/rules";

/** Play a list of lines, failing loudly if one is illegal. */
function playAll(state: GameState, moves: number[]): GameState {
  let s = state;
  for (const move of moves) {
    const r = play(s, move);
    if (!r.ok) throw new Error(`illegal ${move}: ${r.reason}`);
    s = r.state;
  }
  return s;
}
const L = (size: number, o: "h" | "v", r: number, c: number) => lineIndex(size, o, r, c);

describe("geometry on the configured board", () => {
  it("has 49 boxes, 112 lines and so can never tie", () => {
    expect(BOARD_DOTS).toBe(8);
    expect(boxCount(BOARD_DOTS)).toBe(49);
    expect(lineCount(BOARD_DOTS)).toBe(112);
    expect(boxCount(BOARD_DOTS) % 2).toBe(1);
  });

  it("round-trips every line through describeLine and lineIndex", () => {
    for (const size of [2, 3, BOARD_DOTS]) {
      for (let line = 0; line < lineCount(size); line++) {
        const { orientation, row, col } = describeLine(size, line);
        expect(lineIndex(size, orientation, row, col)).toBe(line);
      }
    }
  });

  it("gives every box four distinct lines, and every line one or two boxes that list it", () => {
    const size = BOARD_DOTS;
    for (let box = 0; box < boxCount(size); box++) {
      const lines = boxLines(size, box);
      expect(new Set(lines).size).toBe(4);
      for (const line of lines) expect(lineBoxes(size, line)).toContain(box);
    }
    for (let line = 0; line < lineCount(size); line++) {
      const boxes = lineBoxes(size, line);
      expect(boxes.length === 1 || boxes.length === 2).toBe(true);
    }
  });

  it("borders: edge lines have one box, inner lines have two", () => {
    expect(lineBoxes(3, L(3, "h", 0, 0))).toEqual([0]);
    expect(lineBoxes(3, L(3, "h", 1, 0))).toEqual([0, 2]);
    expect(lineBoxes(3, L(3, "h", 2, 1))).toEqual([3]);
    expect(lineBoxes(3, L(3, "v", 0, 0))).toEqual([0]);
    expect(lineBoxes(3, L(3, "v", 0, 1))).toEqual([0, 1]);
    expect(lineBoxes(3, L(3, "v", 1, 2))).toEqual([3]);
  });
});

describe("newGame", () => {
  it("starts empty with the first player to move", () => {
    const s = newGame(BOARD_DOTS);
    expect(s.turn).toBe(1);
    expect(s.scores).toEqual([0, 0]);
    expect(legalMoves(s)).toHaveLength(112);
    expect(isOver(s)).toBe(false);
  });
  it("can start with player 2", () => expect(newGame(3, 2).turn).toBe(2));
  it("refuses a nonsense board or starter", () => {
    expect(() => newGame(1)).toThrow(RangeError);
    expect(() => newGame(2.5)).toThrow(RangeError);
    expect(() => newGame(3, 3)).toThrow(RangeError);
  });
});

describe("play", () => {
  it("passes the turn after a line that closes nothing, and never mutates the old state", () => {
    const before = newGame(3);
    const r = play(before, 0);
    expect(r).toMatchObject({ ok: true, claimed: [], extraTurn: false });
    if (!r.ok) return;
    expect(r.state.turn).toBe(2);
    expect(r.state.lines[0]).toBe(1);
    expect(before.lines[0]).toBe(0);
    expect(before.moves).toEqual([]);
    expect(r.state.moves).toEqual([0]);
  });

  it("claims a box and gives an extra turn when the fourth side is drawn", () => {
    // 3 dots: one box ring is lines top(h0,0) bottom(h1,0) left(v0,0) right(v0,1) for box 0.
    const s = playAll(newGame(3), [L(3, "h", 0, 0), L(3, "h", 1, 0), L(3, "v", 0, 0)]);
    expect(s.turn).toBe(2); // moves alternate 1,2,1 -> now player 2
    const r = play(s, L(3, "v", 0, 1));
    expect(r).toMatchObject({ ok: true, claimed: [0], extraTurn: true });
    if (!r.ok) return;
    expect(r.state.boxes[0]).toBe(2);
    expect(r.state.scores).toEqual([0, 1]);
    expect(r.state.turn).toBe(2); // player 2 plays again
  });

  it("claims two boxes with one line", () => {
    // Boxes 0 and 1 share v(0,1). Draw the other six sides, then the shared line.
    const others = [L(3, "h", 0, 0), L(3, "h", 1, 0), L(3, "v", 0, 0), L(3, "h", 0, 1), L(3, "h", 1, 1), L(3, "v", 0, 2)];
    const s = playAll(newGame(3), others);
    const r = play(s, L(3, "v", 0, 1));
    expect(r).toMatchObject({ ok: true, claimed: [0, 1] });
    if (r.ok) expect(r.state.scores[s.turn - 1]).toBe(2);
  });

  it("rejects a line already drawn, out of range, or not a whole number", () => {
    const s = playAll(newGame(3), [0]);
    expect(play(s, 0)).toEqual({ ok: false, reason: "drawn" });
    expect(play(s, -1)).toEqual({ ok: false, reason: "range" });
    expect(play(s, 12)).toEqual({ ok: false, reason: "range" });
    expect(play(s, 1.5)).toEqual({ ok: false, reason: "range" });
    expect(isLegal(s, 0)).toBe(false);
    expect(isLegal(s, 1)).toBe(true);
    expect(isLegal(s, 99)).toBe(false);
  });

  it("rejects moves once the game is over", () => {
    const s = playAll(newGame(2), [0, 1, 2, 3]);
    expect(isOver(s)).toBe(true);
    expect(play(s, 0)).toEqual({ ok: false, reason: "over" });
    expect(isLegal(s, 0)).toBe(false);
    expect(legalMoves(s)).toEqual([]);
  });

  it("counts sides on a box", () => {
    const s = playAll(newGame(3), [L(3, "h", 0, 0), L(3, "v", 0, 0)]);
    expect(boxSides(s, 0)).toBe(2);
    expect(boxSides(s, 3)).toBe(0);
  });
});

describe("a whole game", () => {
  it("ends when every line is drawn, scores add to the box count, and nobody ties on the real board", () => {
    let s = newGame(BOARD_DOTS);
    let turns = 0;
    while (!isOver(s)) {
      // Deterministic spread of moves: always the lowest legal line.
      const r = play(s, legalMoves(s)[0]!);
      if (!r.ok) throw new Error("legal move refused");
      s = r.state;
      turns++;
    }
    expect(turns).toBe(112);
    expect(s.scores[0] + s.scores[1]).toBe(49);
    expect(s.boxes.every((o) => o === 1 || o === 2)).toBe(true);
    expect(winner(s)).not.toBe(0);
    expect(winner(s)).toBe(s.scores[0] > s.scores[1] ? 1 : 2);
  });

  it("has no winner while running", () => expect(winner(newGame(3))).toBe(0));
});

describe("rematch and replay", () => {
  it("the loser starts the rematch", () => {
    // 2 dots = one box. Player 1 draws 3 sides alternating... p1,p2,p1 then p2 closes it and wins.
    const s = playAll(newGame(2), [0, 1, 2, 3]);
    expect(winner(s)).toBe(2);
    expect(nextFirst(s)).toBe(1);
    const t = playAll(newGame(2, 2), [0, 1, 2, 3]);
    expect(winner(t)).toBe(1);
    expect(nextFirst(t)).toBe(2);
  });

  it("after a tie (only possible on boards with an even box count) the other player starts", () => {
    // 3 dots = 4 boxes; build a 2-2 split with player 1 first: lowest-line play and check, else search.
    let found: GameState | null = null;
    for (let seed = 0; seed < 200 && !found; seed++) {
      let s = newGame(3);
      let x = seed + 1;
      while (!isOver(s)) {
        const moves = legalMoves(s);
        x = (x * 1103515245 + 12345) % 2147483648;
        const r = play(s, moves[x % moves.length]!);
        if (!r.ok) throw new Error("illegal");
        s = r.state;
      }
      if (s.scores[0] === s.scores[1]) found = s;
    }
    expect(found).not.toBeNull();
    expect(winner(found!)).toBe(0);
    expect(nextFirst(found!)).toBe(2);
  });

  it("replay rebuilds the same state from the record", () => {
    const s = playAll(newGame(4, 2), [0, 5, 7, 1, 2]);
    expect(replay(4, 2, s.moves)).toEqual(s);
  });

  it("replay refuses an illegal record, a bad size or a bad starter", () => {
    expect(replay(3, 1, [0, 0])).toBeNull();
    expect(replay(3, 1, [99])).toBeNull();
    expect(replay(1, 1, [])).toBeNull();
    expect(replay(3, 5, [])).toBeNull();
  });
});

describe("chain counting", () => {
  /** Draw every line of a (size)-dot board except the ones named, in an order that closes no box until they're all in. */
  function allExcept(size: number, keep: number[]): GameState {
    const skip = new Set(keep);
    const lines: number[] = [];
    for (let l = 0; l < lineCount(size); l++) if (!skip.has(l)) lines.push(l);
    // Playing lines in index order can close boxes on the way; that's fine, we just need the final position.
    return playAll(newGame(size), lines);
  }

  it("finds nothing on an empty board", () => expect(findChains(newGame(BOARD_DOTS))).toEqual([]));

  it("finds a single capturable box as a chain of one", () => {
    const s = playAll(newGame(3), [L(3, "h", 0, 0), L(3, "h", 1, 0), L(3, "v", 0, 0)]);
    expect(findChains(s)).toEqual([{ boxes: [0], closed: false }]);
  });

  it("finds a straight chain of three on a 2-row board and counts it as long", () => {
    // 4 dots across x 2 down: boxes 0,1,2 in a row (size 4 gives 3x3, so use the top row only).
    // Draw everything except the top-row vertical dividers and both ends open to ground.
    const size = 4;
    const keep = [L(size, "v", 0, 1), L(size, "v", 0, 2), L(size, "v", 0, 0), L(size, "v", 0, 3)];
    // Close off everything below row 0 entirely so only the top row is in play.
    const s = allExcept(size, keep);
    const chains = findChains(s);
    expect(chains).toHaveLength(1);
    expect(chains[0]).toEqual({ boxes: [0, 1, 2], closed: false });
    expect(countLongChains(chains)).toBe(1);
  });

  it("does not count a chain of two as long", () => {
    const size = 3;
    const keep = [L(size, "v", 0, 0), L(size, "v", 0, 1), L(size, "v", 0, 2)];
    const chains = findChains(allExcept(size, keep));
    expect(chains).toEqual([{ boxes: [0, 1], closed: false }]);
    expect(countLongChains(chains)).toBe(0);
  });

  it("finds a loop of four: a 2 by 2 block with its outer ring drawn and the cross left open", () => {
    const big = 4;
    const ring = [
      L(big, "h", 0, 0), L(big, "h", 0, 1), L(big, "v", 0, 0), L(big, "v", 1, 0), L(big, "h", 2, 0), L(big, "h", 2, 1),
      L(big, "v", 0, 2), L(big, "v", 1, 2),
    ];
    const loop = playAll(newGame(big), ring);
    const found = findChains(loop).find((c) => c.boxes.length === 4);
    expect(found).toEqual({ boxes: [0, 1, 3, 4], closed: true });
    expect(countLongChains([found!])).toBe(0);
  });

  it("treats a box with two open sides to the edge as a chain of one", () => {
    const size = 3;
    const inner = [L(size, "h", 1, 0), L(size, "h", 1, 1), L(size, "v", 0, 1), L(size, "v", 1, 1)];
    expect(findChains(playAll(newGame(size), inner)).map((c) => c.boxes)).toEqual([[0], [1], [2], [3]]);
  });
});

describe("long chain rule", () => {
  it("with 64 dots the first player wants an even number of long chains", () => {
    expect(longChainRuleFavours(BOARD_DOTS, 2, 1)).toBe(1);
    expect(longChainRuleFavours(BOARD_DOTS, 3, 1)).toBe(2);
  });
  it("follows whoever moved first", () => {
    expect(longChainRuleFavours(BOARD_DOTS, 2, 2)).toBe(2);
    expect(longChainRuleFavours(BOARD_DOTS, 1, 2)).toBe(1);
  });
});

describe("every configured board", () => {
  it("lists the default board first", () => expect(BOARD_SIZES[0]).toBe(BOARD_DOTS));

  it("has a full game that ends with every box claimed and the scores adding up", () => {
    for (const size of BOARD_SIZES) {
      let s = newGame(size);
      for (let line = 0; line < lineCount(size); line++) {
        const r = play(s, line);
        if (!r.ok) throw new Error("illegal");
        s = r.state;
      }
      expect(isOver(s), `${size} dots`).toBe(true);
      expect(s.boxes.every((owner) => owner !== 0)).toBe(true);
      expect(s.scores[0] + s.scores[1]).toBe(boxCount(size));
    }
  });

  it("can tie exactly when the box count is even", () => {
    for (const size of BOARD_SIZES) expect(boxCount(size) % 2 === 0, `${size} dots`).toBe(size % 2 === 1);
  });
});

describe("a tie on the small board", () => {
  const tied = (): GameState => {
    const s = replay(TIE_SIZE, 1, TIE_MOVES);
    if (!s) throw new Error("the recorded tie no longer replays");
    return s;
  };

  it("is 16 boxes and 40 lines, so a game can finish 8 to 8", () => {
    expect(boxCount(TIE_SIZE)).toBe(16);
    expect(lineCount(TIE_SIZE)).toBe(40);
    expect(TIE_MOVES).toHaveLength(lineCount(TIE_SIZE));
  });

  it("ends 8 to 8 with no winner", () => {
    const s = tied();
    expect(isOver(s)).toBe(true);
    expect(s.scores).toEqual([8, 8]);
    expect(isTie(s)).toBe(true);
    expect(winner(s)).toBe(0);
  });

  it("makes the other player start the next game, whoever started this one", () => {
    expect(nextFirst(tied())).toBe(2);
    const second = replay(TIE_SIZE, 2, TIE_MOVES);
    expect(second && isTie(second) ? nextFirst(second) : null).toBe(1);
  });

  it("is not a tie while running, or when someone won", () => {
    expect(isTie(newGame(TIE_SIZE))).toBe(false);
    const odd = replay(BOARD_DOTS, 1, Array.from({ length: lineCount(BOARD_DOTS) }, (_, i) => i));
    expect(odd && isTie(odd)).toBe(false);
  });
});
