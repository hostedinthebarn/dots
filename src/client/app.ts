// The same-phone game: draws the board, takes taps and keys, keeps score, saves the game.
// `startApp` takes its root element and storage as arguments so tests can run it in jsdom.
import { PLAYERS, SITE, say } from "../shared/config";
import {
  describeLine, isLegal, isOver, newGame, nextFirst, play, winner, type GameState,
} from "../shared/rules";
import { boxOrigin, DOT_RADIUS, GAP, MARGIN, moveCursor, nearestLine, segment, startCursor, viewSize, type Key } from "./geometry";
import { loadGame, saveGame } from "./store";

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

const playerLabel = (id: number): string => PLAYERS.find((p) => p.id === id)!.label;

/** "line across, row 2, column 3" in spoken terms: rows and columns count from 1. */
export function lineName(size: number, line: number): string {
  const { orientation, row, col } = describeLine(size, line);
  return say(orientation === "h" ? "lineH" : "lineV", { row: row + 1, col: col + 1 });
}

export interface App {
  /** Draw a line for whoever's turn it is, as a tap would. */
  drawLine(line: number): void;
  state(): GameState;
}

export function startApp(root: HTMLElement, storage: Storage, size: number, confirmFn: (message: string) => boolean = (m) => window.confirm(m)): App {
  let state = loadGame(storage, SITE.storageKey, size) ?? newGame(size);
  let cursor = startCursor(size);
  let lastClaim = false;

  root.replaceChildren();
  const status = html("p", { class: "status", "data-testid": "status" });
  const scores = html("div", { class: "scores", role: "group" });
  const board = svgEl("svg", {
    class: "board", viewBox: `0 0 ${viewSize(size)} ${viewSize(size)}`, role: "application",
    tabindex: 0, "aria-label": say("boardLabel"), "data-testid": "board",
  });
  const result = html("p", { class: "result", "data-testid": "result" });
  const note = html("p", { class: "note", "data-testid": "note" });
  const actions = html("div", { class: "actions" });
  const newBtn = html("button", { type: "button", class: "button", "data-testid": "new-game" }, say("newGame"));
  const againBtn = html("button", { type: "button", class: "button primary", "data-testid": "play-again" }, say("playAgain"));
  const live = html("p", { class: "visually-hidden", role: "status", "aria-live": "polite", "data-testid": "announce" });
  actions.append(newBtn, againBtn);
  root.append(scores, status, board, result, note, actions, live);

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
        html("span", { class: "score-name" }, p.label),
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
      const p = PLAYERS.find((q) => q.id === owner)!;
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
      const cls = ["line", owner === 0 ? "open" : `p${owner}`, line === last ? "last" : "", line === cursor ? "cursor" : ""].filter(Boolean).join(" ");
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

  function drawLine(line: number): void {
    if (!isLegal(state, line)) return;
    const mover = state.turn;
    const outcome = play(state, line);
    /* v8 ignore next: isLegal already vetted the line */
    if (!outcome.ok) return;
    state = outcome.state;
    lastClaim = outcome.extraTurn;
    saveGame(storage, SITE.storageKey, state);
    const parts = [say("lineDrawn", { player: playerLabel(mover), line: lineName(size, line) })];
    for (const box of outcome.claimed) {
      parts.push(say("boxClaimed", { player: playerLabel(mover), row: Math.floor(box / (size - 1)) + 1, col: (box % (size - 1)) + 1 }));
    }
    if (isOver(state)) {
      parts.push(resultText(state, true));
    } else if (outcome.extraTurn) {
      parts.push(say("turnAgain", { player: playerLabel(state.turn) }));
    } else {
      parts.push(say("turn", { player: playerLabel(state.turn) }));
    }
    render();
    announce(parts.join(" "));
  }

  function restart(first: number): void {
    state = newGame(size, first);
    lastClaim = false;
    cursor = startCursor(size);
    saveGame(storage, SITE.storageKey, state);
    render();
    announce(say("turn", { player: playerLabel(state.turn) }));
  }

  board.addEventListener("click", (event) => {
    const rect = board.getBoundingClientRect();
    if (rect.width === 0) return;
    const scale = viewSize(size) / rect.width;
    const line = nearestLine(size, (event.clientX - rect.left) * scale, (event.clientY - rect.top) * scale);
    if (line >= 0) {
      cursor = line;
      drawLine(line);
    }
  });

  board.addEventListener("keydown", (event) => {
    if (CURSOR_KEYS.has(event.key)) {
      event.preventDefault();
      cursor = moveCursor(size, cursor, event.key as Key);
      renderBoard();
      announce(say(state.lines[cursor] === 0 ? "lineCursor" : "lineCursorDrawn", { line: lineName(size, cursor) }));
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      drawLine(cursor);
    }
  });

  newBtn.addEventListener("click", () => {
    if (state.moves.length > 0 && !isOver(state) && !confirmFn(say("confirmNew"))) return;
    restart(isOver(state) ? nextFirst(state) : 1);
  });
  againBtn.addEventListener("click", () => restart(nextFirst(state)));

  render();
  return { drawLine, state: () => state };
}
