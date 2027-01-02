// @vitest-environment jsdom
// The two boards (8 by 8 dots and 5 by 5 dots) in every way to play, and the tie that only the smaller board allows.
import { beforeEach, describe, expect, it } from "vitest";
import { startApp, type App, type Env } from "../../src/client/app";
import type { OnlineHandlers, OnlineLink, StateMessage } from "../../src/client/online";
import { saveComputerGame, saveGame } from "../../src/client/store";
import { viewSize } from "../../src/client/geometry";
import { BOARD_DOTS, BOARD_SIZES, BOT, PLAYERS, SITE, say } from "../../src/shared/config";
import { seededRandom } from "../../src/shared/random";
import { boxCount, isOver, isTie, lineCount, newGame, replay, play, type GameState } from "../../src/shared/rules";
import { TIE_MOVES, TIE_SIZE } from "../tie-game";

const GAME = "0123456789abcdef0123456789abcdef";
let root: HTMLElement;
let storage: Storage;
let timers: Array<{ fn: () => void; live: boolean }>;
let opened: Array<{ id: string; token: string | null; size: number | null }>;
let handlers: OnlineHandlers;
let pageGame: string | null;

function memory(): Storage {
  const data = new Map<string, string>();
  return {
    getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  } as Storage;
}
const q = (id: string) => root.querySelector<HTMLElement>(`[data-testid="${id}"]`)!;
const pick = (dots: number): void => {
  const input = q(`size-${dots}`) as HTMLInputElement;
  input.checked = true;
  input.dispatchEvent(new Event("change"));
};
const env = (): Env => ({
  random: seededRandom(11),
  now: (() => { let t = 0; return () => t++; })(),
  later: (fn) => {
    const t = { fn, live: true };
    timers.push(t);
    return () => { t.live = false; };
  },
  online: {
    open: (id, token, h, size) => {
      opened.push({ id, token, size });
      handlers = h;
      const link: OnlineLink = { move: () => undefined, close: () => undefined };
      return link;
    },
    newGameId: () => GAME,
    gameIdFromPage: () => pageGame,
    setGameIdInPage: () => undefined,
    shareUrl: (id) => `https://dots.test/?game=${id}`,
    qrSvg: async () => "<svg></svg>",
  },
});
const start = (boards: number | readonly number[] = BOARD_SIZES): App => startApp(root, storage, boards, () => true, env());
const computerMoves = (): boolean => {
  const t = timers.find((x) => x.live);
  if (!t) return false;
  t.live = false;
  t.fn();
  return true;
};
const stateMsg = (size: number, seat: number, moves: number[] = []): StateMessage => ({
  type: "state", seat, size, first: 1, moves, present: { 1: true, 2: true },
});

beforeEach(() => {
  document.body.innerHTML = '<main id="app"></main>';
  root = document.getElementById("app")!;
  storage = memory();
  timers = [];
  opened = [];
  pageGame = null;
});

describe("the size picker", () => {
  it("lists every configured board, default first and already chosen, with its dots and boxes in the label", () => {
    start();
    const labels = [...root.querySelectorAll(".size-option")].map((el) => el.textContent);
    expect(labels).toEqual(BOARD_SIZES.map((dots) => say("sizeOption", { dots, boxes: boxCount(dots) })));
    expect((q(`size-${BOARD_DOTS}`) as HTMLInputElement).checked).toBe(true);
    expect(q("sizes").hidden).toBe(false);
    expect(q("sizes").querySelector("legend")!.textContent).toBe(say("chooseSize"));
  });
  it("is hidden when only one board is offered", () => {
    start(3);
    expect(q("sizes").hidden).toBe(true);
  });
});

describe.each(BOARD_SIZES)("a %i by %i dots board", (dots) => {
  it("draws its own dots, lines and viewBox in a game on one device", () => {
    const app = start();
    pick(dots);
    q("mode-phone").click();
    expect(app.state().size).toBe(dots);
    expect(root.querySelectorAll(".dot")).toHaveLength(dots * dots);
    expect(root.querySelectorAll(".line")).toHaveLength(lineCount(dots));
    expect(q("board").getAttribute("viewBox")).toBe(`0 0 ${viewSize(dots)} ${viewSize(dots)}`);
    expect(q("status").textContent).toBe(say("turn", { player: PLAYERS[0]!.label }));
  });

  it("plays a whole game on one device to a result, and a rematch keeps the board", () => {
    const app = start();
    pick(dots);
    q("mode-phone").click();
    for (let line = 0; line < lineCount(dots); line++) app.drawLine(line);
    expect(isOver(app.state())).toBe(true);
    expect(app.state().scores[0] + app.state().scores[1]).toBe(boxCount(dots));
    expect(q("result").textContent).not.toBe("");
    q("play-again").click();
    expect(app.state().size).toBe(dots);
    expect(app.state().moves).toEqual([]);
    expect(root.querySelectorAll(".dot")).toHaveLength(dots * dots);
  });

  for (const level of BOT.levels) {
    it(`plays a whole game against the computer, ${level.label}`, () => {
      const app = start();
      pick(dots);
      q(`level-${level.id}`).click();
      expect(app.mode()).toBe("computer");
      expect(app.state().size).toBe(dots);
      let guard = lineCount(dots) * 2;
      while (!isOver(app.state()) && guard-- > 0) {
        if (!computerMoves()) app.drawLine(app.state().lines.findIndex((owner) => owner === 0));
      }
      expect(isOver(app.state())).toBe(true);
      expect(app.state().scores[0] + app.state().scores[1]).toBe(boxCount(dots));
      expect(q("result").textContent).not.toBe("");
    });
  }

  it("starts an online game asking the server for this board, and a link with no size sends none", () => {
    start();
    pick(dots);
    q("mode-online").click();
    expect(opened).toEqual([{ id: GAME, token: null, size: dots }]);
    root.replaceChildren();
    pageGame = GAME;
    start();
    expect(opened[1]).toEqual({ id: GAME, token: null, size: null });
  });

  it("shows the board the server says the game has, for a second player, a spectator and a reconnect", () => {
    // Each of these pages opens the link with no size, so it starts on the default board and takes the server's.
    for (const seat of [2, 0, 1]) {
      root.replaceChildren();
      pageGame = GAME;
      const app = start();
      handlers.state(stateMsg(dots, seat, [0]));
      expect(app.state().size, `seat ${seat}`).toBe(dots);
      expect(app.state().moves).toEqual([0]);
      expect(app.seat()).toBe(seat);
      expect(root.querySelectorAll(".dot")).toHaveLength(dots * dots);
      expect(q("board").getAttribute("viewBox")).toBe(`0 0 ${viewSize(dots)} ${viewSize(dots)}`);
    }
  });

  it("resumes a saved game on the board it was saved on", () => {
    let state: GameState = newGame(dots);
    const r = play(state, 0);
    if (r.ok) state = r.state;
    saveGame(storage, SITE.storageKey, state);
    const app = start();
    expect(app.mode()).toBe("phone");
    expect(app.state().size).toBe(dots);
    expect(root.querySelectorAll(".dot")).toHaveLength(dots * dots);
  });

  it("resumes a saved computer game on the board it was saved on", () => {
    let state: GameState = newGame(dots);
    const r = play(state, 0);
    if (r.ok) state = r.state;
    saveComputerGame(storage, SITE.computerStorageKey, state, "easy");
    const app = start();
    expect(app.mode()).toBe("computer");
    expect(app.state().size).toBe(dots);
  });
});

describe("a game saved before there were two boards", () => {
  it("has no size and is read as the default board", () => {
    storage.setItem(SITE.storageKey, JSON.stringify({ first: 1, moves: [0, 1] }));
    const app = start();
    expect(app.mode()).toBe("phone");
    expect(app.state().size).toBe(BOARD_DOTS);
    expect(app.state().moves).toEqual([0, 1]);
  });
});

describe("a tie on the 5 by 5 dots board", () => {
  const playTie = (app: App): void => {
    for (const line of TIE_MOVES) app.drawLine(line);
  };

  it("ends a game on one device with its own wording, and the other player starts the rematch", () => {
    const app = start();
    pick(TIE_SIZE);
    q("mode-phone").click();
    playTie(app);
    expect(app.state().scores).toEqual([8, 8]);
    expect(q("result").textContent).toBe(say("tie", { won: 8 }));
    expect(q("result").className).toBe("result tie");
    expect(q("result").textContent).not.toMatch(/wins/);
    expect(q("announce").textContent).toContain(say("gameOverTie", { won: 8 }));
    expect(q("note").textContent).toBe(say("playAgainNoteTie", { player: PLAYERS[1]!.label }));
    q("play-again").click();
    expect(app.state().turn).toBe(2);
    expect(app.state().size).toBe(TIE_SIZE);
  });

  it("ends a game against the computer as a tie, when the last line is drawn by either side", () => {
    const almost = replay(TIE_SIZE, 1, TIE_MOVES.slice(0, -1));
    expect(almost).not.toBeNull();
    saveComputerGame(storage, SITE.computerStorageKey, almost!, "hard");
    const app = start();
    expect(app.mode()).toBe("computer");
    if (!computerMoves()) app.drawLine(TIE_MOVES[TIE_MOVES.length - 1]!);
    expect(isTie(app.state())).toBe(true);
    expect(q("result").textContent).toBe(say("tie", { won: 8 }));
    expect(q("announce").textContent).toContain(say("gameOverTie", { won: 8 }));
    expect(q("play-again").hidden).toBe(false);
    expect(q("note").textContent).toBe(say("playAgainNoteTie", { player: say("computerName") }));
  });

  it("is shown as a tie in an online game, to both players and to a spectator", () => {
    for (const seat of [1, 2, 0]) {
      root.replaceChildren();
      pageGame = GAME;
      start();
      handlers.state(stateMsg(TIE_SIZE, seat, [...TIE_MOVES]));
      expect(q("result").textContent, `seat ${seat}`).toBe(say("tie", { won: 8 }));
      expect(q("result").className).toBe("result tie");
      expect(q("status").textContent).toBe("");
      expect(q("announce").textContent).toBe(say("tie", { won: 8 }));
    }
  });
});

describe("an online game whose board is not one we offer", () => {
  it("is refused, not drawn", () => {
    pageGame = GAME;
    const app = start();
    handlers.state(stateMsg(7, 1, []));
    expect(app.state().size).toBe(BOARD_DOTS);
    expect(q("announce").textContent).toBe(say("onlineRefused"));
  });
});
