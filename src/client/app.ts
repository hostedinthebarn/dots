// The same-phone game: draws the board, takes taps and keys, keeps score, saves the game.
// `startApp` takes its root element and storage as arguments so tests can run it in jsdom.
import { chooseMove, type LevelId } from "../shared/bot";
import { BOT, PLAYERS, SITE, say } from "../shared/config";
import type { Random } from "../shared/random";
import {
  describeLine, isLegal, isOver, newGame, nextFirst, play, winner, type GameState,
} from "../shared/rules";
import { boxOrigin, DOT_RADIUS, GAP, MARGIN, moveCursor, nearestLine, segment, startCursor, viewSize, type Key } from "./geometry";
import { clearGame, loadComputerGame, loadGame, saveComputerGame, saveGame } from "./store";

const SVG = "http://www.w3.org/2000/svg";
const CURSOR_KEYS = new Set<string>(["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "o"]);

function svgEl<K extends keyof SVGElementTagNameMap>(name: K, attrs: Record<string, string | number>): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG, name);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  return el;
}

function html<K extends keyof HTMLElementTagNameMap>(name: K, attrs: Record<string, string> = {}, text = ""): HTMLElementTagNameMap[K] {
  const el = document.createElement(name);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  el.textContent = text;
  return el;
}

/** Spoken and written result lines. A tie can't happen on the real board (odd box count) but can on smaller ones. */
function resultText(state: GameState, spoken: boolean): string {
  const w = winner(state);
  const won = Math.max(...state.scores);
  const lost = Math.min(...state.scores);
  if (w === 0) return say(spoken ? "gameOverTie" : "tie", { won });
  return say(spoken ? "gameOver" : "winner", { player: playerLabel(w), won, lost });
}

/** Who the players are called. Against the computer the two seats are "You" and "Computer". */
const phoneLabel = (id: number): string => PLAYERS.find((p) => p.id === id)!.label;
const computerLabel = (id: number): string => (id === BOT.computerId ? say("computerName") : say("youName"));
let labelFor = phoneLabel;
const playerLabel = (id: number): string => labelFor(id);

/** "line across, row 2, column 3" in spoken terms: rows and columns count from 1. */
export function lineName(size: number, line: number): string {
  const { orientation, row, col } = describeLine(size, line);
  return say(orientation === "h" ? "lineH" : "lineV", { row: row + 1, col: col + 1 });
}

/** Things the page gets from the browser, so tests can swap them: the random source, the clock and the timer. */
export interface Env {
  random: Random;
  now: () => number;
  /** Run `fn` after `ms`; returns a function that cancels it. */
  later: (fn: () => void, ms: number) => () => void;
}

const browserEnv = (): Env => ({
  random: Math.random,
  now: performance.now.bind(performance),
  later: (fn, ms) => {
    const id = setTimeout(fn, ms);
    return () => clearTimeout(id);
  },
});

export interface App {
  /** Draw a line for whoever's turn it is, as a tap would (ignored while the computer is to move). */
  drawLine(line: number): void;
  state(): GameState;
  /** "menu" while the start screen shows, otherwise the kind of game on the board. */
  mode(): "menu" | "phone" | "computer";
}

export function startApp(
  root: HTMLElement, storage: Storage, size: number,
  confirmFn: (message: string) => boolean = (m) => window.confirm(m), env: Env = browserEnv(),
): App {
  const levelIds = BOT.levels.map((l) => l.id);
  let mode: "menu" | "phone" | "computer" = "menu";
  let level: LevelId = BOT.defaultLevel;
  let state = newGame(size);
  // Resume what was saved: a game on this phone first (as before there was a computer), else one against it.
  const savedPhone = loadGame(storage, SITE.storageKey, size);
  const savedComputer = loadComputerGame(storage, SITE.computerStorageKey, size, levelIds);
  if (savedPhone && savedPhone.moves.length > 0) {
    state = savedPhone;
    mode = "phone";
  } else if (savedComputer && savedComputer.state.moves.length > 0) {
    state = savedComputer.state;
    level = savedComputer.level as LevelId;
    mode = "computer";
  }
  let cursor = startCursor(size);
  let cursorShown = false;
  let lastClaim = false;
  let cancelThinking: (() => void) | null = null;

  root.replaceChildren();
  const menu = html("div", { class: "menu", "data-testid": "menu" });
  menu.append(html("h2", { class: "menu-title" }, say("chooseMode")));
  const levelBox = html("div", { class: "levels", role: "group", "aria-label": say("modeComputer") });
  levelBox.append(html("p", { class: "note" }, say("levelHint")));
  for (const l of BOT.levels) {
    const btn = html("button", { type: "button", class: "button", "data-testid": `level-${l.id}`, "aria-label": say("startComputer", { level: l.label }) }, l.label);
    btn.addEventListener("click", () => begin("computer", l.id));
    levelBox.append(btn);
  }
  const phoneBtn = html("button", { type: "button", class: "button primary", "data-testid": "mode-phone" }, say("modeSamePhone"));
  phoneBtn.addEventListener("click", () => begin("phone", level));
  menu.append(levelBox, phoneBtn);
  const game = html("div", { class: "game", "data-testid": "game" });
  const status = html("p", { class: "status", "data-testid": "status" });
  const scores = html("div", { class: "scores", role: "group" });
  const board = svgEl("svg", {
    class: "board", viewBox: `0 0 ${viewSize(size)} ${viewSize(size)}`, role: "application",
    tabindex: 0, "aria-label": say("boardLabel"), "data-testid": "board",
  });
  const result = html("p", { class: "result", "data-testid": "result" });
  const note = html("p", { class: "note", "data-testid": "note" });
  const actions = html("div", { class: "actions" });
  const menuBtn = html("button", { type: "button", class: "button", "data-testid": "change-game" }, say("changeGame"));
  const newBtn = html("button", { type: "button", class: "button", "data-testid": "new-game" }, say("newGame"));
  const againBtn = html("button", { type: "button", class: "button primary", "data-testid": "play-again" }, say("playAgain"));
  const live = html("p", { class: "visually-hidden", role: "status", "aria-live": "polite", "data-testid": "announce" });
  actions.append(newBtn, againBtn, menuBtn);
  game.append(scores, status, board, result, note, actions);
  root.append(menu, game, live);

  const announce = (text: string): void => {
    live.textContent = text;
  };

  function renderScores(): void {
    scores.replaceChildren();
    scores.setAttribute("aria-label", say("scoreLabel", { p1: playerLabel(1), c1: state.scores[0], p2: playerLabel(2), c2: state.scores[1] }));
    for (const p of PLAYERS) {
      const card = html("div", { class: `score p${p.id}`, "data-player": String(p.id) });
      if (!isOver(state) && state.turn === p.id) card.setAttribute("aria-current", "true");
      card.append(
        html("span", { class: "swatch", "aria-hidden": "true" }, p.initial),
        html("span", { class: "score-name" }, playerLabel(p.id)),
        html("span", { class: "score-count", "data-testid": `score-${p.id}` }, String(state.scores[p.id - 1])),
      );
      scores.append(card);
    }
  }

  function renderBoard(): void {
    const frag = document.createDocumentFragment();
    const boxes = svgEl("g", { class: "boxes" });
    state.boxes.forEach((owner, box) => {
      if (owner === 0) return;
      const { x, y } = boxOrigin(size, box);
      const p = { initial: PLAYERS.find((q) => q.id === owner)!.initial, label: playerLabel(owner) };
      const row = Math.floor(box / (size - 1)) + 1;
      const col = (box % (size - 1)) + 1;
      const g = svgEl("g", { class: `box p${owner}`, "data-box": box });
      g.append(
        svgEl("title", {}),
        svgEl("rect", { x: x + 2, y: y + 2, width: GAP - 4, height: GAP - 4 }),
        svgEl("text", { x: x + GAP / 2, y: y + GAP / 2, "text-anchor": "middle", "dominant-baseline": "central", "aria-hidden": "true" }),
      );
      g.querySelector("title")!.textContent = say("boxOwnedLabel", { row, col, player: p.label });
      g.querySelector("text")!.textContent = p.initial;
      boxes.append(g);
    });
    const lines = svgEl("g", { class: "lines" });
    const last = state.moves[state.moves.length - 1];
    state.lines.forEach((owner, line) => {
      const s = segment(size, line);
      const cls = ["line", owner === 0 ? "open" : `p${owner}`, line === last ? "last" : "", cursorShown && line === cursor ? "cursor" : ""].filter(Boolean).join(" ");
      lines.append(svgEl("line", { class: cls, x1: s.x1, y1: s.y1, x2: s.x2, y2: s.y2, "data-line": line }));
    });
    const dots = svgEl("g", { class: "dots", "aria-hidden": "true" });
    for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) dots.append(svgEl("circle", { class: "dot", cx: MARGIN + c * GAP, cy: MARGIN + r * GAP, r: DOT_RADIUS }));
    frag.append(boxes, lines, dots);
    board.replaceChildren(frag);
  }

  function renderStatus(): void {
    const over = isOver(state);
    if (over) {
      status.textContent = "";
      result.textContent = resultText(state, false);
      result.className = `result p${winner(state)}`;
      againBtn.hidden = false;
      note.textContent = say("playAgainNote", { loser: playerLabel(nextFirst(state)) });
    } else if (computersTurn()) {
      status.textContent = say("computerThinking");
      status.className = `status p${state.turn}`;
      result.textContent = "";
      result.className = "result";
      note.textContent = "";
      againBtn.hidden = true;
    } else {
      status.textContent = say(lastClaim ? "turnAgain" : "turn", { player: playerLabel(state.turn) });
      status.className = `status p${state.turn}`;
      result.textContent = "";
      result.className = "result";
      note.textContent = "";
      againBtn.hidden = true;
    }
  }

  function render(): void {
    renderScores();
    renderBoard();
    renderStatus();
  }

  const computersTurn = (): boolean => mode === "computer" && !isOver(state) && state.turn === BOT.computerId;

  function save(): void {
    if (mode === "computer") saveComputerGame(storage, SITE.computerStorageKey, state, level);
    else saveGame(storage, SITE.storageKey, state);
  }

  /** Draw a line for whoever is to move: a tap, a key press or the computer. */
  function commit(line: number): void {
    if (!isLegal(state, line)) return;
    const mover = state.turn;
    const outcome = play(state, line);
    /* v8 ignore next: isLegal already vetted the line */
    if (!outcome.ok) return;
    state = outcome.state;
    lastClaim = outcome.extraTurn;
    save();
    const parts = [say("lineDrawn", { player: playerLabel(mover), line: lineName(size, line) })];
    for (const box of outcome.claimed) {
      parts.push(say("boxClaimed", { player: playerLabel(mover), row: Math.floor(box / (size - 1)) + 1, col: (box % (size - 1)) + 1 }));
    }
    if (isOver(state)) {
      parts.push(resultText(state, true));
    } else if (computersTurn()) {
      parts.push(say("computerThinking"));
    } else if (outcome.extraTurn) {
      parts.push(say("turnAgain", { player: playerLabel(state.turn) }));
    } else {
      parts.push(say("turn", { player: playerLabel(state.turn) }));
    }
    render();
    announce(parts.join(" "));
    think();
  }

  /** If it is the computer's move, wait a moment (so the player can see what happened), then play it. */
  function think(): void {
    cancelThinking?.();
    cancelThinking = null;
    if (!computersTurn()) return;
    cancelThinking = env.later(() => {
      cancelThinking = null;
      cursorShown = false;
      commit(chooseMove(level, state, { rng: env.random, now: env.now, timeLimitMs: BOT.timeLimitMs, searchSafeLines: BOT.searchSafeLines }));
    }, BOT.thinkDelayMs);
  }

  /** A person's tap or key press. Ignored while the computer is to move. */
  function drawLine(line: number): void {
    if (mode === "menu" || computersTurn()) return;
    commit(line);
  }

  function restart(first: number): void {
    state = newGame(size, first);
    lastClaim = false;
    cursor = startCursor(size);
    cursorShown = false;
    save();
    render();
    announce(computersTurn() ? say("computerThinking") : say("turn", { player: playerLabel(state.turn) }));
    think();
  }

  function show(): void {
    labelFor = mode === "computer" ? computerLabel : phoneLabel;
    menu.hidden = mode !== "menu";
    game.hidden = mode === "menu";
    if (mode !== "menu") render();
  }

  /** Start a fresh game from the menu. Only one kind of game is saved at a time. */
  function begin(next: "phone" | "computer", chosen: LevelId): void {
    mode = next;
    level = chosen;
    clearGame(storage, next === "computer" ? SITE.storageKey : SITE.computerStorageKey);
    show();
    restart(1);
  }

  function backToMenu(): void {
    cancelThinking?.();
    cancelThinking = null;
    clearGame(storage, SITE.storageKey);
    clearGame(storage, SITE.computerStorageKey);
    mode = "menu";
    show();
    announce(say("chooseMode"));
  }

  board.addEventListener("click", (event) => {
    const rect = board.getBoundingClientRect();
    if (rect.width === 0) return;
    const scale = viewSize(size) / rect.width;
    const line = nearestLine(size, (event.clientX - rect.left) * scale, (event.clientY - rect.top) * scale);
    if (line >= 0) {
      cursor = line;
      cursorShown = false; // a tap is not the keyboard: the line keeps its player's colour
      drawLine(line);
    }
  });

  board.addEventListener("keydown", (event) => {
    if (CURSOR_KEYS.has(event.key)) {
      event.preventDefault();
      cursorShown = true;
      cursor = moveCursor(size, cursor, event.key as Key);
      renderBoard();
      announce(say(state.lines[cursor] === 0 ? "lineCursor" : "lineCursorDrawn", { line: lineName(size, cursor) }));
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      cursorShown = true;
      drawLine(cursor);
    }
  });

  newBtn.addEventListener("click", () => {
    if (state.moves.length > 0 && !isOver(state) && !confirmFn(say("confirmNew"))) return;
    restart(isOver(state) ? nextFirst(state) : 1);
  });
  againBtn.addEventListener("click", () => restart(nextFirst(state)));
  menuBtn.addEventListener("click", () => {
    if (state.moves.length > 0 && !isOver(state) && !confirmFn(say("confirmChange"))) return;
    backToMenu();
  });

  show();
  think();
  return { drawLine, state: () => state, mode: () => mode };
}
