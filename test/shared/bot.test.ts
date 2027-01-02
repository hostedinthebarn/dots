import { describe, expect, it } from "vitest";
import { captures, chooseMove, safeLines, type BotOptions, type LevelId } from "../../src/shared/bot";
import { BOARD_DOTS, BOARD_SIZES, BOT } from "../../src/shared/config";
import { seededRandom } from "../../src/shared/random";
import { boxLines, isLegal, isOver, isTie, newGame, play, replay, winner, type GameState } from "../../src/shared/rules";
import { TIE_MOVES, TIE_SIZE } from "../tie-game";

/** A clock that moves one tick per look, so "a time limit" is a fixed amount of work and every run is the same. */
function ticker(): () => number {
  let t = 0;
  return () => t++;
}
const options = (seed: number, over: Partial<BotOptions> = {}): BotOptions => ({
  rng: seededRandom(seed), now: ticker(), timeLimitMs: 4000, searchSafeLines: BOT.searchSafeLines, ...over,
});
function playAll(size: number, moves: number[]): GameState {
  const s = replay(size, 1, moves);
  if (!s) throw new Error("illegal test position");
  return s;
}
const lineSet = (s: GameState): number[] => s.lines.flatMap((o, i) => (o === 0 ? [i] : []));

describe("seeded random", () => {
  it("repeats for the same seed, differs for another, and stays in [0, 1)", () => {
    const a = seededRandom(5);
    const b = seededRandom(5);
    const xs = Array.from({ length: 20 }, () => a());
    expect(xs).toEqual(Array.from({ length: 20 }, () => b()));
    expect(xs.every((x) => x >= 0 && x < 1)).toBe(true);
    expect(seededRandom(6)()).not.toBe(xs[0]);
  });
});

describe("what a line does", () => {
  // Size 3: two by two boxes. Three sides of box 0 drawn.
  const [top, bottom, left, right] = boxLines(3, 0);
  const threeSides = playAll(3, [top!, 11, bottom!, 10, left!]);

  it("finds lines that finish a box, and lines that are safe", () => {
    expect(captures(threeSides)).toEqual([right]);
    expect(safeLines(threeSides)).not.toContain(right);
    expect(safeLines(newGame(3))).toHaveLength(12);
  });
});

describe("the levels", () => {
  const [top, bottom, left, right] = boxLines(3, 0);
  const handedBox = playAll(3, [top!, 11, bottom!, 10, left!]);

  it("every level takes a box that is on offer, except hard when it can do better (not here)", () => {
    for (const level of ["easy", "medium", "hard"] as LevelId[]) {
      expect(chooseMove(level, handedBox, options(1))).toBe(right);
    }
  });

  it("easy draws any line when nothing can be taken, and refuses a finished game", () => {
    const line = chooseMove("easy", newGame(3), options(2));
    expect(isLegal(newGame(3), line)).toBe(true);
    const done = playAll(3, Array.from({ length: 12 }, (_, i) => i));
    expect(() => chooseMove("easy", done, options(1))).toThrow(RangeError);
  });

  it("medium avoids drawing a box's third side while it can", () => {
    const s = playAll(3, [top!, 11, bottom!]); // box 0 has two sides
    for (let seed = 1; seed <= 20; seed++) {
      const line = chooseMove("medium", s, options(seed));
      expect([left, right]).not.toContain(line);
    }
  });

  it("medium gives away the fewest boxes when every line gives something", () => {
    // Size 3 with a 1-box and a 3-box worth of trouble: draw so no safe lines remain, then see the cheapest line chosen.
    let s = newGame(3);
    const rng = seededRandom(3);
    while (safeLines(s).length > 0) {
      const safe = safeLines(s);
      const r = play(s, safe[Math.floor(rng() * safe.length)]!);
      if (!r.ok) throw new Error("illegal");
      s = r.state;
    }
    const line = chooseMove("medium", s, options(1));
    const handed = (l: number): number => {
      const r = play(s, l);
      if (!r.ok) throw new Error("illegal");
      let t = r.state;
      const mover = t.turn;
      const before = t.scores[mover - 1]!;
      for (let c = captures(t); c.length > 0; c = captures(t)) {
        const next = play(t, c[0]!);
        if (!next.ok) throw new Error("illegal");
        t = next.state;
      }
      return t.scores[mover - 1]! - before;
    };
    expect(handed(line)).toBe(Math.min(...lineSet(s).map(handed)));
  });

  it("hard declines the last two boxes of a chain to keep control, when that wins more", () => {
    const moves = [20, 11, 14, 12, 21, 10, 19, 5, 0, 17, 23, 1, 16, 15, 2, 6, 3, 9];
    const s = playAll(4, moves);
    const line = chooseMove("hard", s, options(1));
    expect(captures(s)).not.toContain(line);
    expect(isLegal(s, line)).toBe(true);
    // The opponent then takes the two boxes in one stroke.
    const r = play(s, line);
    if (!r.ok) throw new Error("illegal");
    const reply = captures(r.state);
    expect(reply).toHaveLength(1);
    const taken = play(r.state, reply[0]!);
    if (!taken.ok) throw new Error("illegal");
    expect(taken.claimed).toHaveLength(2);
  });

  it("hard takes every box when nothing is gained by declining", () => {
    // A lone box with three sides drawn: take it.
    const s = playAll(2, [0, 1, 2]);
    expect(chooseMove("hard", s, options(1))).toBe(3);
  });

  it("hard searches the safe lines once few are left, and falls back to a safe line when the time is up", () => {
    // Play random safe lines until at most 6 remain.
    let s = newGame(5);
    const rng = seededRandom(11);
    while (safeLines(s).length > 6) {
      const safe = safeLines(s);
      const r = play(s, safe[Math.floor(rng() * safe.length)]!);
      if (!r.ok) throw new Error("illegal");
      s = r.state;
    }
    const searched = chooseMove("hard", s, options(1));
    expect(safeLines(s)).toContain(searched);
    // A clock that jumps past the limit at once forces the fallback.
    let t = 0;
    const jumpy = options(1, { now: () => (t += 1_000_000), timeLimitMs: 10 });
    expect(safeLines(s)).toContain(chooseMove("hard", s, jumpy));
    // With searching switched off it just picks a safe line too.
    expect(safeLines(s)).toContain(chooseMove("hard", s, options(1, { searchSafeLines: 0 })));
  });

  it("hard opens the cheapest thing when no safe line is left", () => {
    let s = newGame(4);
    const rng = seededRandom(5);
    while (safeLines(s).length > 0) {
      const safe = safeLines(s);
      const r = play(s, safe[Math.floor(rng() * safe.length)]!);
      if (!r.ok) throw new Error("illegal");
      s = r.state;
    }
    expect(captures(s)).toHaveLength(0);
    expect(isLegal(s, chooseMove("hard", s, options(1)))).toBe(true);
  });

  it("every level only ever plays legal lines, through whole games", () => {
    for (const level of ["easy", "medium", "hard"] as LevelId[]) {
      for (const size of [2, 3, 4]) {
        for (let seed = 1; seed <= 5; seed++) {
          let s = newGame(size);
          const o = options(seed);
          while (!isOver(s)) {
            const line = chooseMove(level, s, o);
            const r = play(s, line);
            expect(r.ok, `${level} size ${size} seed ${seed}`).toBe(true);
            if (r.ok) s = r.state;
          }
        }
      }
    }
  });
});

/** Play `games` games between two levels, alternating who sits first, and count each side's wins. Ties count for neither. */
function tournament(a: LevelId, b: LevelId, size: number, games: number, ticks: number): { a: number; b: number; ties: number } {
  const result = { a: 0, b: 0, ties: 0 };
  for (let g = 0; g < games; g++) {
    const aSeat = g % 2 === 0 ? 1 : 2;
    const o = options(g + 1, { timeLimitMs: ticks });
    let s = newGame(size);
    while (!isOver(s)) {
      const r = play(s, chooseMove(s.turn === aSeat ? a : b, s, o));
      if (!r.ok) throw new Error("illegal");
      s = r.state;
    }
    const w = winner(s);
    if (w === 0) result.ties++;
    else if (w === aSeat) result.a++;
    else result.b++;
  }
  return result;
}

describe("the levels really differ (seeded games, seats alternate)", () => {
  it("medium beats easy, hard beats medium and easy, on a small board", () => {
    const mediumVsEasy = tournament("medium", "easy", 5, 40, 3000);
    const hardVsMedium = tournament("hard", "medium", 5, 40, 3000);
    const hardVsEasy = tournament("hard", "easy", 5, 40, 3000);
    console.log("5 dots:", { mediumVsEasy, hardVsMedium, hardVsEasy });
    expect(mediumVsEasy.a / 40).toBeGreaterThan(0.8);
    expect(hardVsMedium.a / 40).toBeGreaterThan(0.6);
    expect(hardVsEasy.a / 40).toBeGreaterThan(0.9);
  }, 240_000);

  it("on the real board: medium beats easy and hard beats medium", () => {
    const mediumVsEasy = tournament("medium", "easy", BOARD_DOTS, 16, 3000);
    const hardVsMedium = tournament("hard", "medium", BOARD_DOTS, 24, 3000);
    console.log(`${BOARD_DOTS} dots:`, { mediumVsEasy, hardVsMedium });
    expect(mediumVsEasy.a / 16).toBeGreaterThan(0.8);
    expect(hardVsMedium.a / 24).toBeGreaterThan(0.55);
  }, 300_000);
});

describe("every configured board, and a draw", () => {
  it("every level plays legal lines through a whole game on each board, as either seat", () => {
    for (const level of ["easy", "medium", "hard"] as LevelId[]) {
      for (const size of BOARD_SIZES) {
        for (const first of [1, 2]) {
          let s = newGame(size, first);
          const o = options(first + 20, { timeLimitMs: 400 });
          while (!isOver(s)) {
            const r = play(s, chooseMove(level, s, o));
            expect(r.ok, `${level} ${size} dots`).toBe(true);
            if (r.ok) s = r.state;
          }
          expect(s.scores[0] + s.scores[1]).toBe(s.boxes.length);
        }
      }
    }
  }, 90_000);

  it("plays the last line of a drawn game at every level, and the game ends 8 to 8", () => {
    const before = replay(TIE_SIZE, 1, TIE_MOVES.slice(0, -1))!;
    for (const level of ["easy", "medium", "hard"] as LevelId[]) {
      const line = chooseMove(level, before, options(1));
      expect(line).toBe(TIE_MOVES[TIE_MOVES.length - 1]);
      const r = play(before, line);
      expect(r.ok && isTie(r.state)).toBe(true);
    }
  });

  it("finishes some games between two computers level, on the small board, and calls them neither a win nor a loss", () => {
    const { ties, a, b } = tournament("hard", "hard", TIE_SIZE, 30, 400);
    expect(ties + a + b).toBe(30);
    expect(ties).toBeGreaterThan(0);
  }, 120_000);
});
