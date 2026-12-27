// The computer player. Pure: the board comes in as a GameState, the random source and the clock are passed in,
// and a line number comes out, so the same code runs in the page, in tests and (later) on a server.
//
//   easy   takes a box when one is on offer, otherwise draws any line at all.
//   medium takes boxes, then avoids drawing a box's third side, and when it has to give boxes away gives the fewest.
//   hard   does what medium does, and also plays the endgame: once the safe lines are nearly gone it searches who
//          will be forced to open the first chain (the long chain rule, found by search rather than by formula),
//          and when boxes are on offer it weighs taking them all against leaving the last two of a chain (the double-cross).
//          The search stops at a time limit and falls back to a safe line, so a phone never waits long.
import {
  boxLines, boxSides, findChains, isLegal, isOver, legalMoves, lineBoxes, play, type GameState,
} from "./rules";
import type { Random } from "./random";

export type LevelId = "easy" | "medium" | "hard";

export interface BotOptions {
  rng: Random;
  /** Milliseconds, from any monotonic clock. Tests pass a counter so a "time limit" becomes a work limit. */
  now: () => number;
  /** How long hard may search before it falls back to a safe line. */
  timeLimitMs: number;
  /** Hard starts searching the safe-line game once this few safe lines are left. */
  searchSafeLines: number;
}

const pick = <T>(rng: Random, items: readonly T[]): T => items[Math.floor(rng() * items.length)]!;

/** Lines that finish a box. */
export function captures(state: GameState): number[] {
  return legalMoves(state).filter((line) => lineBoxes(state.size, line).some((box) => boxSides(state, box) === 3));
}

/** Lines that neither finish a box nor give the opponent one (no box ends up with three sides). */
export function safeLines(state: GameState): number[] {
  return legalMoves(state).filter((line) => lineBoxes(state.size, line).every((box) => boxSides(state, box) < 2));
}

/** The mover takes every box on offer, one capture at a time. Returns the position and how many boxes that was. */
function takeAll(state: GameState): { state: GameState; taken: number } {
  const mover = state.turn;
  const before = state.scores[mover - 1]!;
  let s = state;
  for (let caps = captures(s); caps.length > 0; caps = captures(s)) {
    const r = play(s, caps[0]!);
    /* v8 ignore next: captures only returns legal lines */
    if (!r.ok) break;
    s = r.state;
  }
  return { state: s, taken: s.scores[mover - 1]! - before };
}

/** Boxes the next player would take, greedily, after `line` is drawn. */
function handedOver(state: GameState, line: number): number {
  const r = play(state, line);
  /* v8 ignore next: callers pass legal lines */
  if (!r.ok) return 0;
  return takeAll(r.state).taken;
}

// ---- Endgame value -------------------------------------------------------------------------------------------
// When every box left has exactly two sides to draw, the board is only chains and loops, and the fight is who must
// open them. quiet(S) is the best net gain (boxes won minus boxes lost, from here to the end) for the player who
// must open a component of S. Opening a chain of 3 or more lets the other player take it all and move on, or take
// all but two, hand those two back, and keep control. Opening a 2-chain in the middle gives no such choice.

interface Part {
  n: number;
  closed: boolean;
}

const memo = new Map<string, number>();
const partKey = (p: Part): string => `${p.closed ? "L" : "C"}${p.n}`;

function quietParts(parts: readonly Part[]): number {
  if (parts.length === 0) return 0;
  const key = parts.map(partKey).sort().join(",");
  const known = memo.get(key);
  if (known !== undefined) return known;
  let best = -Infinity;
  parts.forEach((part, i) => {
    const rest = parts.filter((_, j) => j !== i);
    const tail = quietParts(rest);
    let opponent = part.n + tail;
    if (part.closed) opponent = Math.max(opponent, part.n - 8 - tail);
    else if (part.n >= 3) opponent = Math.max(opponent, part.n - 4 - tail);
    best = Math.max(best, -opponent);
  });
  memo.set(key, best);
  return best;
}

/** quiet value for the player to move, or null when the board is not only chains and loops. */
function quietValue(state: GameState): number | null {
  const open = state.boxes.map((owner, box) => (owner === 0 ? box : -1)).filter((box) => box >= 0);
  if (open.some((box) => boxSides(state, box) !== 2)) return null;
  return quietParts(findChains(state).map((c) => ({ n: c.boxes.length, closed: c.closed })));
}

/**
 * The player to move has boxes on offer. Compare taking them all with declining the last two of a chain
 * (the double-cross), looking ahead with quietValue. `line` is what to draw now; `net` is the mover's
 * boxes won minus lost from here (when the board is not only chains and loops afterwards, the future counts as 0).
 */
function captureResult(state: GameState): { line: number; net: number } {
  const mover = state.turn;
  const firstTake = captures(state)[0]!;
  let s = state;
  let taken = 0;
  let bestDecline = -Infinity;
  let declineLine = -1;
  for (;;) {
    for (let b1 = 0; b1 < s.boxes.length; b1++) {
      if (s.boxes[b1] !== 0 || boxSides(s, b1) !== 3) continue;
      const shared = boxLines(s.size, b1).find((l) => s.lines[l] === 0)!;
      for (const b2 of lineBoxes(s.size, shared)) {
        if (b2 === b1 || s.boxes[b2] !== 0 || boxSides(s, b2) !== 2) continue;
        const far = boxLines(s.size, b2).find((l) => s.lines[l] === 0 && l !== shared)!;
        const r = play(s, far);
        /* v8 ignore next: far is an undrawn line */
        if (!r.ok) continue;
        const reply = takeAll(r.state);
        const tail = quietValue(reply.state);
        if (tail === null) continue;
        const value = taken - (reply.taken + tail);
        if (value > bestDecline) {
          bestDecline = value;
          declineLine = s === state ? far : -1;
        }
      }
    }
    const next = captures(s);
    if (next.length === 0) break;
    const r = play(s, next[0]!);
    /* v8 ignore next: captures only returns legal lines */
    if (!r.ok) break;
    s = r.state;
    taken = s.scores[mover - 1]! - state.scores[mover - 1]!;
  }
  const tail = quietValue(s);
  const takeAllNet = taken + (tail ?? 0);
  if (tail !== null && bestDecline > takeAllNet) return { line: declineLine >= 0 ? declineLine : firstTake, net: bestDecline };
  return { line: firstTake, net: takeAllNet };
}

/** The mover has no safe line and nothing to take: every line opens something. Net gain of each, for the mover. */
function openingNets(state: GameState): Array<{ line: number; net: number }> {
  return legalMoves(state).map((line) => {
    const r = play(state, line);
    /* v8 ignore next: legal lines only */
    if (!r.ok) return { line, net: -Infinity };
    // An unsafe line always leaves a box with three sides, so the opponent has something to take.
    return { line, net: -captureResult(r.state).net };
  });
}

const bestOf = (nets: Array<{ line: number; net: number }>): number => Math.max(...nets.map((n) => n.net));

function bestOpening(state: GameState, rng: Random): number {
  const nets = openingNets(state);
  const top = bestOf(nets);
  return pick(rng, nets.filter((n) => n.net === top)).line;
}

// ---- The safe-line game --------------------------------------------------------------------------------------
// While safe lines last, each move just uses one up and passes the turn. Whoever runs out first must open
// something. Searching those few moves to the end, with openingNets as the value of running out, is the
// long chain rule worked out for this exact board.

class OutOfTime extends Error {}

function searchSafeGame(state: GameState, options: BotOptions): number | null {
  const deadline = options.now() + options.timeLimitMs;
  const cache = new Map<string, number>();
  const value = (s: GameState): number => {
    if (options.now() > deadline) throw new OutOfTime();
    const key = s.lines.map((o) => (o === 0 ? "0" : "1")).join("");
    const known = cache.get(key);
    if (known !== undefined) return known;
    const safe = safeLines(s);
    let best: number;
    if (safe.length === 0) {
      // A safe line never finishes a box, so here nothing can be taken and every line opens something.
      best = bestOf(openingNets(s));
    } else {
      best = -Infinity;
      for (const line of safe) {
        const r = play(s, line);
        /* v8 ignore next: safe lines are legal */
        if (!r.ok) continue;
        best = Math.max(best, -value(r.state));
      }
    }
    cache.set(key, best);
    return best;
  };
  try {
    const scored = safeLines(state).map((line) => {
      const r = play(state, line);
      /* v8 ignore next: safe lines are legal */
      return { line, net: r.ok ? -value(r.state) : -Infinity };
    });
    const top = Math.max(...scored.map((m) => m.net));
    return pick(options.rng, scored.filter((m) => m.net === top)).line;
  } catch (error) {
    /* v8 ignore next: only OutOfTime is thrown here */
    if (!(error instanceof OutOfTime)) throw error;
    return null;
  }
}

// ---- The three levels ----------------------------------------------------------------------------------------

function easy(state: GameState, rng: Random): number {
  const caps = captures(state);
  return pick(rng, caps.length > 0 ? caps : legalMoves(state));
}

function medium(state: GameState, rng: Random): number {
  const caps = captures(state);
  if (caps.length > 0) return pick(rng, caps);
  const safe = safeLines(state);
  if (safe.length > 0) return pick(rng, safe);
  const cost = legalMoves(state).map((line) => ({ line, cost: handedOver(state, line) }));
  const least = Math.min(...cost.map((c) => c.cost));
  return pick(rng, cost.filter((c) => c.cost === least)).line;
}

function hard(state: GameState, options: BotOptions): number {
  if (captures(state).length > 0) return captureResult(state).line;
  const safe = safeLines(state);
  if (safe.length === 0) return bestOpening(state, options.rng);
  if (safe.length <= options.searchSafeLines) {
    const found = searchSafeGame(state, options);
    if (found !== null) return found;
  }
  return pick(options.rng, safe);
}

/** The line the computer draws. The state must be a running game. */
export function chooseMove(level: LevelId, state: GameState, options: BotOptions): number {
  if (isOver(state)) throw new RangeError("the game is over");
  const line = level === "easy" ? easy(state, options.rng) : level === "medium" ? medium(state, options.rng) : hard(state, options);
  /* v8 ignore next: every level returns a legal line */
  if (!isLegal(state, line)) throw new Error("the computer picked an illegal line");
  return line;
}
