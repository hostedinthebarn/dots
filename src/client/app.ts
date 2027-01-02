// The same-phone game: draws the board, takes taps and keys, keeps score, saves the game.
// `startApp` takes its root element and storage as arguments so tests can run it in jsdom.
import { chooseMove, type LevelId } from "../shared/bot";
import { BOT, PLAYERS, SITE, say } from "../shared/config";
import type { Random } from "../shared/random";
import {
  boxCount, describeLine, isLegal, isOver, isTie, newGame, nextFirst, play, replay, winner, type GameState,
} from "../shared/rules";
import { boxOrigin, DOT_RADIUS, GAP, MARGIN, moveCursor, nearestLine, segment, startCursor, viewSize, type Key } from "./geometry";
import { openOnline, type OnlineHandlers, type OnlineLink, type SocketLike } from "./online";
import { clearGame, loadComputerGame, loadGame, saveComputerGame, saveGame } from "./store";
import { CLOSE_EXPIRED, CLOSE_TAKEN_OVER } from "../server/room";
import * as QRCode from "qrcode";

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

/** Spoken and written result lines. A tie is possible on a board with an even box count. */
function resultText(state: GameState, spoken: boolean): string {
  const w = winner(state);
  const won = Math.max(...state.scores);
  const lost = Math.min(...state.scores);
  if (isTie(state)) return say(spoken ? "gameOverTie" : "tie", { won });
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

/** The online game's links to the outside: the socket, new ids, the page's address and the QR code. */
export interface OnlineEnv {
  /** `size` is the board to create the game with; null when joining a game that already exists. */
  open(gameId: string, token: string | null, handlers: OnlineHandlers, size: number | null): OnlineLink;
  newGameId(): string;
  /** The game this page was opened for, from its address, or null. */
  gameIdFromPage(): string | null;
  setGameIdInPage(gameId: string | null): void;
  shareUrl(gameId: string): string;
  qrSvg(url: string): Promise<string>;
}

/** Things the page gets from the browser, so tests can swap them: the random source, the clock, the timer and online play. */
export interface Env {
  random: Random;
  now: () => number;
  /** Run `fn` after `ms`; returns a function that cancels it. */
  later: (fn: () => void, ms: number) => () => void;
  online: OnlineEnv;
}

const hexId = (): string => Array.from(crypto.getRandomValues(new Uint8Array(SITE.online.idHexLength / 2)), (b) => b.toString(16).padStart(2, "0")).join("");
const idPattern = (): RegExp => new RegExp(`^[0-9a-f]{${SITE.online.idHexLength}}$`);

export const browserEnv = (): Env => ({
  random: Math.random,
  now: performance.now.bind(performance),
  later: (fn, ms) => {
    const id = setTimeout(fn, ms);
    return () => clearTimeout(id);
  },
  online: {
    open: (gameId, token, handlers, size) => {
      const url = new URL(`${SITE.online.path}${gameId}`, location.href);
      if (size !== null) url.searchParams.set(SITE.online.sizeParam, String(size));
      url.protocol = url.protocol.replace(/^http/, "ws");
      return openOnline(url.toString(), token, handlers, (u) => new WebSocket(u) as SocketLike);
    },
    newGameId: hexId,
    gameIdFromPage: () => {
      const id = new URLSearchParams(location.search).get("game");
      return id !== null && idPattern().test(id) ? id : null;
    },
    setGameIdInPage: (gameId) => {
      history.replaceState(null, "", gameId === null ? location.pathname : `?game=${gameId}`);
    },
    shareUrl: (gameId) => `${location.origin}/?game=${gameId}`,
    qrSvg: (url) => QRCode.toString(url, { type: "svg", margin: 1 }),
  },
});

export interface App {
  /** Draw a line for whoever's turn it is, as a tap would (ignored while the computer is to move). */
  drawLine(line: number): void;
  state(): GameState;
  /** "menu" while the start screen shows, otherwise the kind of game on the board. */
  mode(): "menu" | "phone" | "computer" | "online";
  /** Which seat this page holds in an online game: 1 or 2, or 0 for a spectator or no online game. */
  seat(): number;
}

export function startApp(
  root: HTMLElement, storage: Storage, boards: number | readonly number[],
  confirmFn: (message: string) => boolean = (m) => window.confirm(m), env: Env = browserEnv(),
): App {
  const levelIds = BOT.levels.map((l) => l.id);
  // The boards on offer, first one the default. A single number is a one-board page (the tests use small boards).
  const sizes: readonly number[] = typeof boards === "number" ? [boards] : boards;
  let size = sizes[0]!;
  let chosenSize = size;
  let mode: "menu" | "phone" | "computer" | "online" = "menu";
  // An online game: the server holds the moves, this page shows what it is sent and passes on the lines drawn.
  let online: { id: string; link: OnlineLink | null; seat: number; present: Record<number, boolean> } | null = null;
  let closedNotice = say("onlineLost");

  /** The turn line. Against the computer a person's turn reads "Your turn", not "You's turn". */
  const turnText = (again: boolean): string => {
    if (mode === "computer" && state.turn !== BOT.computerId) return say(again ? "yourTurnAgain" : "yourTurn");
    return say(again ? "turnAgain" : "turn", { player: playerLabel(state.turn) });
  };
  let level: LevelId = BOT.defaultLevel;
  let state = newGame(size);
  // Resume what was saved: a game on this device first (as before there was a computer), else one against it.
  // A saved game keeps the board it was played on; one saved before there were two boards was on the default.
  const savedPhone = loadGame(storage, SITE.storageKey, sizes, size);
  const savedComputer = loadComputerGame(storage, SITE.computerStorageKey, sizes, size, levelIds);
  if (savedPhone && savedPhone.moves.length > 0) {
    state = savedPhone;
    size = state.size;
    mode = "phone";
  } else if (savedComputer && savedComputer.state.moves.length > 0) {
    state = savedComputer.state;
    size = state.size;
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
  const onlineBtn = html("button", { type: "button", class: "button", "data-testid": "mode-online" }, say("modeOnline"));
  onlineBtn.addEventListener("click", () => beginOnline());
  const sizeBox = html("fieldset", { class: "sizes", "data-testid": "sizes" });
  sizeBox.append(html("legend", {}, say("chooseSize")));
  for (const dots of sizes) {
    const label = html("label", { class: "size-option" });
    const input = html("input", { type: "radio", name: "board-size", value: String(dots), "data-testid": `size-${dots}` });
    input.checked = dots === chosenSize;
    input.addEventListener("change", () => {
      chosenSize = dots;
    });
    label.append(input, html("span", {}, say("sizeOption", { dots, boxes: boxCount(dots) })));
    sizeBox.append(label);
  }
  sizeBox.hidden = sizes.length < 2;
  menu.append(sizeBox, levelBox, phoneBtn, onlineBtn);
  const game = html("div", { class: "game", "data-testid": "game" });
  const status = html("p", { class: "status", "data-testid": "status" });
  const scores = html("div", { class: "scores", role: "group" });
  const board = svgEl("svg", {
    class: "board", role: "application",
    tabindex: 0, "aria-label": say("boardLabel"), "data-testid": "board",
  });
  const sizeBoard = (): void => {
    board.setAttribute("viewBox", `0 0 ${viewSize(size)} ${viewSize(size)}`);
    cursor = startCursor(size);
  };
  sizeBoard();
  const result = html("p", { class: "result", "data-testid": "result" });
  const note = html("p", { class: "note", "data-testid": "note" });
  const actions = html("div", { class: "actions" });
  const menuBtn = html("button", { type: "button", class: "button", "data-testid": "change-game" }, say("changeGame"));
  const newBtn = html("button", { type: "button", class: "button", "data-testid": "new-game" }, say("newGame"));
  const againBtn = html("button", { type: "button", class: "button primary", "data-testid": "play-again" }, say("playAgain"));
  const live = html("p", { class: "visually-hidden", role: "status", "aria-live": "polite", "data-testid": "announce" });
  actions.append(newBtn, againBtn, menuBtn);
  const share = html("div", { class: "share", "data-testid": "share" });
  const shareLink = html("a", { class: "share-link", "data-testid": "share-link" });
  const qr = html("div", { class: "qr", "data-testid": "qr", role: "img", "aria-label": say("qrLabel") });
  share.append(html("p", { class: "note" }, say("shareHint", { hours: SITE.cleanupHours })), shareLink, qr);
  share.hidden = true;
  game.append(scores, status, board, result, note, share, actions);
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

  /** The result line takes the winner's colour; a tie belongs to neither player. */
  const resultClass = (): string => (isTie(state) ? "result tie" : `result p${winner(state)}`);

  function renderStatus(): void {
    if (mode === "online") {
      renderOnlineStatus();
      return;
    }
    const over = isOver(state);
    if (over) {
      status.textContent = "";
      result.textContent = resultText(state, false);
      result.className = resultClass();
      againBtn.hidden = false;
      // After a tie there is no loser, so the players swap who starts.
      note.textContent = isTie(state)
        ? say("playAgainNoteTie", { player: playerLabel(nextFirst(state)) })
        : say("playAgainNote", { loser: playerLabel(nextFirst(state)) });
    } else if (computersTurn()) {
      status.textContent = say("computerThinking");
      status.className = `status p${state.turn}`;
      result.textContent = "";
      result.className = "result";
      note.textContent = "";
      againBtn.hidden = true;
    } else {
      status.textContent = turnText(lastClaim);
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
      parts.push(turnText(true));
    } else {
      parts.push(turnText(false));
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
    if (mode === "online") {
      const why = blockedReason();
      if (why !== null) {
        announce(why);
        return;
      }
      online?.link?.move(line);
      return;
    }
    if (mode === "menu" || computersTurn()) return;
    commit(line);
  }

  function restart(first: number): void {
    state = newGame(size, first);
    sizeBoard();
    lastClaim = false;
    cursorShown = false;
    save();
    render();
    announce(computersTurn() ? say("computerThinking") : turnText(false));
    think();
  }

  function show(): void {
    labelFor = mode === "computer" ? computerLabel : phoneLabel;
    menu.hidden = mode !== "menu";
    game.hidden = mode === "menu";
    newBtn.hidden = mode === "online";
    if (mode !== "menu") render();
  }

  // ---- Online play. The server decides what is legal; this page shows what it is sent.

  const seatKey = (gameId: string): string => `${SITE.storageKey}.seat.${gameId}`;
  const opponentOf = (seat: number): number => (seat === 1 ? 2 : 1);
  const presentOf = (seat: number): boolean => online !== null && online.present[opponentOf(seat)] === true;

  /** Why this page may not draw right now, or null when it may. */
  function blockedReason(): string | null {
    if (online === null || online.link === null) return say("onlineLost");
    if (online.seat === 0) return say("watching");
    if (isOver(state)) return say("onlineOver");
    if (!presentOf(online.seat)) return say("waitingPlayer");
    if (state.turn !== online.seat) return say("notYourTurn");
    return null;
  }

  function showShare(gameId: string): void {
    const url = env.online.shareUrl(gameId);
    if (shareLink.getAttribute("href") === url) return;
    shareLink.setAttribute("href", url);
    shareLink.textContent = url;
    void env.online.qrSvg(url).then((svg) => {
      qr.innerHTML = svg;
    });
  }

  /** Only called while an online game is on the board, so `online` is set. */
  function renderOnlineStatus(): void {
    const current = online!;
    const seat = current.seat;
    share.hidden = true;
    againBtn.hidden = true;
    result.textContent = "";
    result.className = "result";
    note.textContent = "";
    if (isOver(state)) {
      status.textContent = "";
      result.textContent = resultText(state, false);
      result.className = resultClass();
      return;
    }
    if (current.link === null) {
      status.textContent = closedNotice;
      status.className = "status";
      return;
    }
    if (seat === 0) {
      status.textContent = say("watching");
      status.className = "status";
      return;
    }
    note.textContent = say("youAre", { player: playerLabel(seat) });
    if (!presentOf(seat)) {
      status.textContent = say("waitingPlayer");
      status.className = "status";
      share.hidden = false;
      showShare(current.id);
      return;
    }
    status.textContent = turnText(false);
    status.className = `status p${state.turn}`;
  }

  function onlineHandlers(gameId: string): OnlineHandlers {
    const mine = (): boolean => online !== null && online.id === gameId;
    return {
      seat(seat, token) {
        storage.setItem(seatKey(gameId), token);
        if (mine()) online!.seat = seat;
      },
      state(msg) {
        if (!mine()) return;
        // The game keeps the board it was created with, whatever this page was showing before the first message.
        const next = sizes.includes(msg.size) ? replay(msg.size, msg.first, msg.moves) : null;
        if (next === null) {
          announce(say("onlineRefused"));
          return;
        }
        state = next;
        if (size !== state.size) {
          size = state.size;
          sizeBoard();
        }
        online!.seat = msg.seat;
        online!.present = msg.present;
        lastClaim = false;
        render();
        announce(status.textContent || result.textContent);
      },
      refused(reason) {
        announce(say(reason === "not-your-turn" ? "notYourTurn" : reason === "over" ? "onlineOver" : "onlineRefused"));
      },
      closed(code) {
        if (!mine()) return;
        online!.link = null;
        const key = code === CLOSE_EXPIRED ? "onlineExpired" : code === CLOSE_TAKEN_OVER ? "onlineTakenOver" : "onlineLost";
        closedNotice = say(key);
        render();
        announce(closedNotice);
      },
    };
  }

  /** `createSize` is the board for a game this page is creating; null when joining one that exists (it sends its own). */
  function joinOnline(gameId: string, createSize: number | null): void {
    cancelThinking?.();
    cancelThinking = null;
    mode = "online";
    size = createSize ?? sizes[0]!;
    state = newGame(size);
    sizeBoard();
    closedNotice = say("onlineLost");
    online = { id: gameId, link: null, seat: 0, present: {} };
    online.link = env.online.open(gameId, storage.getItem(seatKey(gameId)), onlineHandlers(gameId), createSize);
    show();
    announce(say("waitingPlayer"));
  }

  /** Start a game for someone else: a new id goes in the address bar, and the page waits for the second player. */
  function beginOnline(): void {
    const gameId = env.online.newGameId();
    env.online.setGameIdInPage(gameId);
    joinOnline(gameId, chosenSize);
  }

  function leaveOnline(): void {
    online?.link?.close();
    online = null;
    env.online.setGameIdInPage(null);
    mode = "menu";
    show();
    announce(say("chooseMode"));
  }

  /** Start a fresh game from the menu. Only one kind of game is saved at a time. */
  function begin(next: "phone" | "computer", chosen: LevelId): void {
    mode = next;
    level = chosen;
    size = chosenSize;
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
    if (mode === "online") return leaveOnline();
    if (state.moves.length > 0 && !isOver(state) && !confirmFn(say("confirmChange"))) return;
    backToMenu();
  });

  show();
  think();
  // A game in the address bar takes the page to that game, whatever was saved on this phone.
  const pageGame = env.online.gameIdFromPage();
  if (pageGame !== null) joinOnline(pageGame, null);
  return { drawLine, state: () => state, mode: () => mode, seat: () => online?.seat ?? 0 };
}
