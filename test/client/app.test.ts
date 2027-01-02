// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { lineName, startApp, type App } from "../../src/client/app";
import { MARGIN, GAP, segment } from "../../src/client/geometry";
import { PLAYERS, SITE, say } from "../../src/shared/config";
import { boxLines, isOver, lineIndex, newGame, play, type GameState } from "../../src/shared/rules";

const SIZE = 3; // two by two boxes keeps a whole game short
let root: HTMLElement;
let storage: Storage;
let asked: string[];
let answer = true;
let app: App;

function memory(): Storage {
  const data = new Map<string, string>();
  return {
    getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  } as Storage;
}
const q = (id: string) => root.querySelector<HTMLElement>(`[data-testid="${id}"]`)!;
const start = (): App => startApp(root, storage, SIZE, (m) => { asked.push(m); return answer; });

/** Every line in an order that finishes the 2x2 game. */
const ALL = Array.from({ length: 12 }, (_, i) => i);

beforeEach(() => {
  document.body.innerHTML = '<main id="app"></main>';
  root = document.getElementById("app")!;
  storage = memory();
  asked = [];
  answer = true;
  app = start();
  q("mode-phone").click();
});

describe("the same-phone game", () => {
  it("starts with player 1, nothing drawn and a board the keyboard can reach", () => {
    expect(q("status").textContent).toBe(say("turn", { player: PLAYERS[0]!.label }));
    expect(root.querySelectorAll(".line.open")).toHaveLength(12);
    expect(q("board").getAttribute("tabindex")).toBe("0");
    expect(q("board").getAttribute("aria-label")).toBe(say("boardLabel"));
    expect(root.querySelectorAll(".dot")).toHaveLength(SIZE * SIZE);
    expect(q("play-again").hidden).toBe(true);
  });

  it("draws a line, passes the turn and announces it", () => {
    app.drawLine(0);
    expect(root.querySelectorAll(".line.p1")).toHaveLength(1);
    expect(q("status").textContent).toBe(say("turn", { player: PLAYERS[1]!.label }));
    expect(q("announce").textContent).toContain(say("lineDrawn", { player: PLAYERS[0]!.label, line: lineName(SIZE, 0) }));
    expect(root.querySelector('[aria-current="true"]')!.getAttribute("data-player")).toBe("2");
  });

  it("ignores a line already drawn and one out of range", () => {
    app.drawLine(0);
    app.drawLine(0);
    app.drawLine(99);
    expect(app.state().moves).toEqual([0]);
  });

  it("claims a box, shows the owner's initial, keeps the turn and says so", () => {
    const [top, bottom, left, right] = boxLines(SIZE, 0);
    for (const l of [top!, bottom!, left!]) app.drawLine(l); // p1, p2, p1
    app.drawLine(right!); // p2 closes it
    expect(root.querySelector(".box.p2 text")!.textContent).toBe(PLAYERS[1]!.initial);
    expect(root.querySelector(".box title")!.textContent).toBe(say("boxOwnedLabel", { row: 1, col: 1, player: PLAYERS[1]!.label }));
    expect(q("score-2").textContent).toBe("1");
    expect(q("status").textContent).toBe(say("turnAgain", { player: PLAYERS[1]!.label }));
    expect(q("announce").textContent).toContain(say("boxClaimed", { player: PLAYERS[1]!.label, row: 1, col: 1 }));
  });

  it("plays to the end of a tied game and says so", () => {
    for (const l of ALL) app.drawLine(l);
    expect(isOver(app.state())).toBe(true);
    expect(app.state().scores).toEqual([2, 2]);
    expect(q("result").textContent).toBe(say("tie", { won: 2 }));
    expect(q("announce").textContent).toContain(say("gameOverTie", { won: 2 }));
    expect(q("play-again").hidden).toBe(false);
    expect(q("note").textContent).toBe(say("playAgainNoteTie", { player: PLAYERS[1]!.label }));
    app.drawLine(0); // no moves after the end
    expect(app.state().moves).toHaveLength(12);
    q("play-again").click(); // after a tie the player who didn't start goes first
    expect(app.state().moves).toEqual([]);
    expect(app.state().turn).toBe(2);
  });

  it("names the winner, and the loser starts the rematch", () => {
    const one = startApp(root, memory(), 2); // a single box: player 2 closes it
    q("mode-phone").click();
    for (const l of [0, 1, 2, 3]) one.drawLine(l);
    expect(q("result").textContent).toBe(say("winner", { player: PLAYERS[1]!.label, won: 1, lost: 0 }));
    expect(q("announce").textContent).toContain(say("gameOver", { player: PLAYERS[1]!.label, won: 1, lost: 0 }));
    expect(q("note").textContent).toBe(say("playAgainNote", { loser: PLAYERS[0]!.label }));
    q("play-again").click();
    expect(one.state().turn).toBe(1);
    expect(q("note").textContent).toBe("");
  });

  it("asks before throwing away a game in progress, and keeps it on 'no'", () => {
    app.drawLine(0);
    answer = false;
    q("new-game").click();
    expect(asked).toEqual([say("confirmNew")]);
    expect(app.state().moves).toEqual([0]);
    answer = true;
    q("new-game").click();
    expect(app.state().moves).toEqual([]);
    expect(app.state().turn).toBe(1);
  });

  it("starts a new game without asking when nothing was played, or the game is over", () => {
    q("new-game").click();
    expect(asked).toEqual([]);
    for (const l of ALL) app.drawLine(l);
    q("new-game").click();
    expect(asked).toEqual([]);
    expect(app.state().moves).toEqual([]);
  });

  it("saves every move and a new page picks the game up", () => {
    app.drawLine(0);
    app.drawLine(1);
    const again = start();
    expect(again.state().moves).toEqual([0, 1]);
    expect(root.querySelectorAll(".line.p1, .line.p2")).toHaveLength(2);
  });

  it("starts fresh when the saved game is damaged", () => {
    storage.setItem(SITE.storageKey, "{broken");
    const fresh = start();
    expect(fresh.mode()).toBe("menu");
    expect(fresh.state().moves).toEqual([]);
  });

  it("still loads a game saved before the computer player existed", () => {
    storage.setItem(SITE.storageKey, JSON.stringify({ first: 1, moves: [0, 1, 2] }));
    const old = start();
    expect(old.mode()).toBe("phone");
    expect(old.state().moves).toEqual([0, 1, 2]);
    expect(q("menu").hidden).toBe(true);
  });
});

describe("keyboard play", () => {
  const key = (name: string) => q("board").dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true }));

  it("moves the cursor with arrows, says where it is, and draws with Enter", () => {
    expect(root.querySelector(".line.cursor")).toBeNull(); // no cursor until a key is used
    key("ArrowLeft");
    const cursorAfter = root.querySelector(".line.cursor")!.getAttribute("data-line");
    expect(q("announce").textContent).toBe(lineName(SIZE, Number(cursorAfter)));
    key("Enter");
    expect(app.state().moves).toEqual([Number(cursorAfter)]);
    key(" ");
    expect(app.state().moves).toHaveLength(1); // the same line is already drawn
    key("o");
    expect(q("announce").textContent).toContain(lineName(SIZE, Number(root.querySelector(".line.cursor")!.getAttribute("data-line"))));
  });

  it("says when the cursor is on a drawn line", () => {
    key("Enter");
    expect(q("announce").textContent).not.toContain("already drawn"); // announces the move
    key("ArrowUp");
    key("ArrowDown");
    expect(q("announce").textContent).toContain("already drawn");
  });

  it("ignores other keys", () => {
    key("a");
    expect(app.state().moves).toEqual([]);
  });
});

describe("taps", () => {
  function tap(x: number, y: number, width = 300): void {
    const board = q("board");
    board.getBoundingClientRect = () => ({ left: 10, top: 20, width, height: width, right: 0, bottom: 0, x: 10, y: 20, toJSON: () => ({}) }) as DOMRect;
    const scale = width / (2 * GAP + 2 * MARGIN);
    board.dispatchEvent(new MouseEvent("click", { clientX: 10 + x * scale, clientY: 20 + y * scale, bubbles: true }));
  }

  it("draws the line nearest the tap, wherever along the gap it lands", () => {
    const line = lineIndex(SIZE, "h", 1, 1);
    const s = segment(SIZE, line);
    tap(s.x1 + 0.8 * GAP, s.y1 + 3);
    expect(app.state().moves).toEqual([line]);
  });

  it("keeps the player's colour on a tapped line: no keyboard cursor shows after a tap", () => {
    const line = lineIndex(SIZE, "h", 1, 1);
    const s = segment(SIZE, line);
    tap(s.x1 + GAP / 2, s.y1);
    const el = root.querySelector(`.line[data-line="${line}"]`)!;
    expect(el.classList.contains("p1")).toBe(true);
    expect(el.classList.contains("cursor")).toBe(false);
    expect(root.querySelector(".line.cursor")).toBeNull();
  });

  it("does nothing for a tap in the middle of a box or when the board has no size", () => {
    tap(MARGIN + GAP / 2, MARGIN + GAP / 2);
    expect(app.state().moves).toEqual([]);
    tap(0, 0, 0);
    expect(app.state().moves).toEqual([]);
  });
});

describe("helpers", () => {
  it("names lines with rows and columns counted from 1", () => {
    expect(lineName(SIZE, lineIndex(SIZE, "h", 0, 1))).toBe(say("lineH", { row: 1, col: 2 }));
    expect(lineName(SIZE, lineIndex(SIZE, "v", 1, 2))).toBe(say("lineV", { row: 2, col: 3 }));
  });
  it("uses the real confirm by default", () => {
    let calls = 0;
    const real = window.confirm;
    window.confirm = () => { calls++; return true; };
    const fresh = startApp(root, memory(), SIZE);
    q("mode-phone").click();
    fresh.drawLine(0);
    q("new-game").click();
    window.confirm = real;
    expect(calls).toBe(1);
  });
  it("a state replayed from play() matches the app's", () => {
    let s: GameState = newGame(SIZE);
    for (const l of [0, 1, 2]) {
      const r = play(s, l);
      if (r.ok) s = r.state;
      app.drawLine(l);
    }
    expect(app.state()).toEqual(s);
  });
});
