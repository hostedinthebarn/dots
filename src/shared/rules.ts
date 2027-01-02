// The rules of Dots and Boxes, as pure functions. No DOM, no I/O, no clock, no randomness.
// The page uses this now; the computer player and the online game room will import the same module,
// so all three agree on what a legal move is. Board size is a parameter (it comes from config), not a constant.
//
// Geometry. `size` dots a side give `size - 1` boxes a side. Lines are numbered 0..lineCount-1:
// horizontal lines first (row 0..size-1, column 0..size-2), then vertical lines (row 0..size-2, column 0..size-1).
// Boxes are numbered row by row. Players are 1 and 2; 0 means nobody.

export type Orientation = "h" | "v";

export interface LineInfo {
  orientation: Orientation;
  row: number;
  col: number;
}

export interface GameState {
  size: number;
  /** Who drew each line: 0 not drawn, otherwise the player. */
  lines: number[];
  /** Who owns each box: 0 not claimed yet. */
  boxes: number[];
  /** Whose move it is. */
  turn: number;
  /** Who moved first (a rematch is started by the loser). */
  first: number;
  /** Boxes claimed by player 1 and player 2. */
  scores: [number, number];
  /** Every line drawn so far, in order. A game is fully described by `size`, `first` and `moves`. */
  moves: number[];
}

export type PlayResult =
  | { ok: true; state: GameState; claimed: number[]; extraTurn: boolean }
  | { ok: false; reason: "over" | "range" | "drawn" };

export interface Chain {
  /** Boxes in the chain, in no particular order. */
  boxes: number[];
  /** True for a loop: every box has two neighbours inside it, so there is no end to open from. */
  closed: boolean;
}

/** Boxes in a run this long or longer count as a "long chain" for the long chain rule. */
export const LONG_CHAIN_MIN = 3;

const other = (player: number): number => (player === 1 ? 2 : 1);

export function boxCount(size: number): number {
  return (size - 1) * (size - 1);
}
export function lineCount(size: number): number {
  return 2 * size * (size - 1);
}

export function lineIndex(size: number, orientation: Orientation, row: number, col: number): number {
  return orientation === "h" ? row * (size - 1) + col : size * (size - 1) + row * size + col;
}

export function describeLine(size: number, line: number): LineInfo {
  const horizontal = size * (size - 1);
  if (line < horizontal) return { orientation: "h", row: Math.floor(line / (size - 1)), col: line % (size - 1) };
  const v = line - horizontal;
  return { orientation: "v", row: Math.floor(v / size), col: v % size };
}

/** The four lines around a box: top, bottom, left, right. */
export function boxLines(size: number, box: number): [number, number, number, number] {
  const row = Math.floor(box / (size - 1));
  const col = box % (size - 1);
  return [
    lineIndex(size, "h", row, col),
    lineIndex(size, "h", row + 1, col),
    lineIndex(size, "v", row, col),
    lineIndex(size, "v", row, col + 1),
  ];
}

/** The one or two boxes a line borders. */
export function lineBoxes(size: number, line: number): number[] {
  const { orientation, row, col } = describeLine(size, line);
  const side = size - 1;
  const boxes: number[] = [];
  if (orientation === "h") {
    if (row > 0) boxes.push((row - 1) * side + col);
    if (row < side) boxes.push(row * side + col);
  } else {
    if (col > 0) boxes.push(row * side + col - 1);
    if (col < side) boxes.push(row * side + col);
  }
  return boxes;
}

export function newGame(size: number, first = 1): GameState {
  if (!Number.isInteger(size) || size < 2) throw new RangeError("a board needs at least 2 dots a side");
  if (first !== 1 && first !== 2) throw new RangeError("the first player must be 1 or 2");
  return {
    size,
    lines: new Array<number>(lineCount(size)).fill(0),
    boxes: new Array<number>(boxCount(size)).fill(0),
    turn: first,
    first,
    scores: [0, 0],
    moves: [],
  };
}

/** How many of a box's four sides are drawn. */
export function boxSides(state: GameState, box: number): number {
  return boxLines(state.size, box).filter((line) => state.lines[line] !== 0).length;
}

export function isOver(state: GameState): boolean {
  return state.moves.length === state.lines.length;
}

export function isLegal(state: GameState, line: number): boolean {
  return !isOver(state) && Number.isInteger(line) && line >= 0 && line < state.lines.length && state.lines[line] === 0;
}

export function legalMoves(state: GameState): number[] {
  const moves: number[] = [];
  if (isOver(state)) return moves;
  state.lines.forEach((owner, line) => {
    if (owner === 0) moves.push(line);
  });
  return moves;
}

/** Draw a line for the player whose turn it is. Never changes `state`: returns a new one. */
export function play(state: GameState, line: number): PlayResult {
  if (isOver(state)) return { ok: false, reason: "over" };
  if (!Number.isInteger(line) || line < 0 || line >= state.lines.length) return { ok: false, reason: "range" };
  if (state.lines[line] !== 0) return { ok: false, reason: "drawn" };
  const player = state.turn;
  const lines = state.lines.slice();
  lines[line] = player;
  const next: GameState = { ...state, lines, boxes: state.boxes.slice(), scores: [...state.scores], moves: [...state.moves, line] };
  const claimed: number[] = [];
  for (const box of lineBoxes(state.size, line)) {
    if (boxLines(state.size, box).every((l) => lines[l] !== 0)) {
      next.boxes[box] = player;
      next.scores = player === 1 ? [next.scores[0] + 1, next.scores[1]] : [next.scores[0], next.scores[1] + 1];
      claimed.push(box);
    }
  }
  // Closing a box earns another move. Otherwise the turn passes.
  const extraTurn = claimed.length > 0;
  next.turn = extraTurn ? player : other(player);
  return { ok: true, state: next, claimed, extraTurn };
}

/** The winner once the game is over; 0 while it is running, or on a tie (see `isTie`). */
export function winner(state: GameState): number {
  if (!isOver(state)) return 0;
  const [a, b] = state.scores;
  if (a === b) return 0;
  return a > b ? 1 : 2;
}

/** A finished game with the same score on both sides. Possible only when the box count is even (5 dots a side: 16 boxes). */
export function isTie(state: GameState): boolean {
  return isOver(state) && state.scores[0] === state.scores[1];
}

/** Who starts a rematch: the loser. After a tie, the player who did not start last time. */
export function nextFirst(state: GameState): number {
  const won = winner(state);
  return won === 0 ? other(state.first) : other(won);
}

/** Rebuild a game from its record. Returns null if any move is illegal, so a damaged saved game is refused whole. */
export function replay(size: number, first: number, moves: readonly number[]): GameState | null {
  let state: GameState;
  try {
    state = newGame(size, first);
  } catch {
    return null;
  }
  for (const move of moves) {
    const result = play(state, move);
    if (!result.ok) return null;
    state = result.state;
  }
  return state;
}

/**
 * Chains and loops among the boxes that are not yet claimed and have one or two sides left to draw.
 * A box with one side left is already capturable; one with two sides left is a link in a chain.
 * Two such boxes are joined when they share an undrawn line.
 * Boxes with three or four sides left (junctions and open ground) belong to no chain.
 */
export function findChains(state: GameState): Chain[] {
  const { size } = state;
  const open = (box: number): number[] => boxLines(size, box).filter((line) => state.lines[line] === 0);
  const links = new Map<number, number[]>();
  state.boxes.forEach((owner, box) => {
    if (owner !== 0) return;
    const undrawn = open(box);
    if (undrawn.length >= 1 && undrawn.length <= 2) links.set(box, []);
  });
  for (const box of links.keys()) {
    for (const line of open(box)) {
      for (const neighbour of lineBoxes(size, line)) {
        if (neighbour !== box && links.has(neighbour)) links.get(box)!.push(neighbour);
      }
    }
  }
  const seen = new Set<number>();
  const chains: Chain[] = [];
  for (const start of links.keys()) {
    if (seen.has(start)) continue;
    const boxes: number[] = [];
    const queue = [start];
    seen.add(start);
    while (queue.length > 0) {
      const box = queue.pop()!;
      boxes.push(box);
      for (const next of links.get(box)!) {
        if (!seen.has(next)) {
          seen.add(next);
          queue.push(next);
        }
      }
    }
    boxes.sort((a, b) => a - b);
    chains.push({ boxes, closed: boxes.every((box) => links.get(box)!.length === 2) });
  }
  return chains.sort((a, b) => a.boxes[0]! - b.boxes[0]!);
}

/** Chains (not loops) of at least LONG_CHAIN_MIN boxes. */
export function countLongChains(chains: readonly Chain[]): number {
  return chains.filter((chain) => !chain.closed && chain.boxes.length >= LONG_CHAIN_MIN).length;
}

/**
 * The long chain rule: the first player wants (dots + long chains) to be even, the second player wants it odd.
 * Returns the player the rule favours for a given number of long chains.
 */
export function longChainRuleFavours(size: number, longChains: number, first: number): number {
  const firstWants = (size * size + longChains) % 2 === 0;
  return firstWants ? first : other(first);
}
