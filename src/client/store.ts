// Saves the game on this device so a reload doesn't lose it. A game is stored as its record
// (who moved first, and the lines in order); loading replays it through the rules, so a damaged
// or tampered record is refused rather than trusted. Nothing leaves the browser.
import { replay, type GameState } from "../shared/rules";

export interface SavedGame {
  /** Dots a side. Absent in games saved before there was more than one board: those were the default board. */
  size?: number;
  first: number;
  moves: number[];
}

export function saveGame(storage: Pick<Storage, "setItem">, key: string, state: GameState): void {
  const record: SavedGame = { size: state.size, first: state.first, moves: state.moves };
  try {
    storage.setItem(key, JSON.stringify(record));
  } catch {
    // Storage full or blocked (private mode): the game still works, it just won't survive a reload.
  }
}

/** A saved game, replayed on the board it was played on. A record with no size was played on `fallback`; one on a board that is no longer offered (not in `sizes`) is refused. */
export function loadGame(storage: Pick<Storage, "getItem">, key: string, sizes: readonly number[], fallback: number): GameState | null {
  let raw: string | null;
  try {
    raw = storage.getItem(key);
  } catch {
    return null;
  }
  if (raw === null) return null;
  try {
    const record = JSON.parse(raw) as Partial<SavedGame> | null;
    if (!record || !Array.isArray(record.moves) || typeof record.first !== "number") return null;
    const size = record.size === undefined ? fallback : record.size;
    if (!sizes.includes(size)) return null;
    return replay(size, record.first, record.moves.map(Number));
  } catch {
    return null;
  }
}

export interface SavedComputerGame extends SavedGame {
  level: string;
}

export function saveComputerGame(storage: Pick<Storage, "setItem">, key: string, state: GameState, level: string): void {
  try {
    storage.setItem(key, JSON.stringify({ size: state.size, first: state.first, moves: state.moves, level }));
  } catch {
    // As above: the game still works without the save.
  }
}

/** A saved game against the computer, or null if there is none, it is damaged, or its level is no longer offered. */
export function loadComputerGame(
  storage: Pick<Storage, "getItem">, key: string, sizes: readonly number[], fallback: number, levels: readonly string[],
): { state: GameState; level: string } | null {
  const state = loadGame(storage, key, sizes, fallback);
  if (state === null) return null;
  try {
    const level = (JSON.parse(storage.getItem(key)!) as Partial<SavedComputerGame>).level;
    return typeof level === "string" && levels.includes(level) ? { state, level } : null;
  } catch {
    /* v8 ignore next: loadGame already parsed the same text */
    return null;
  }
}

export function clearGame(storage: Pick<Storage, "removeItem">, key: string): void {
  try {
    storage.removeItem(key);
  } catch {
    // Nothing to do: a blocked store has nothing to clear.
  }
}
