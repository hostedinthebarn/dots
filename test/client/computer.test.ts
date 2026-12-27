// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { browserEnv, startApp, type App, type Env } from "../../src/client/app";
import { BOT, SITE, say } from "../../src/shared/config";
import { seededRandom } from "../../src/shared/random";
import { isOver, nextFirst, play, type GameState } from "../../src/shared/rules";

const SIZE = 3;
let root: HTMLElement;
let storage: Storage;
let timers: Array<{ fn: () => void; ms: number; live: boolean }>;
let env: Env;
let asked: string[];
let answer: boolean;

function memory(): Storage {
  const data = new Map<string, string>();
  return {
    getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  } as Storage;
}
const q = (id: string) => root.querySelector<HTMLElement>(`[data-testid="${id}"]`)!;
const start = (): App => startApp(root, storage, SIZE, (m) => { asked.push(m); return answer; }, env);
/** Run the computer's pending move, if it has one. */
function computerMoves(): boolean {
  const t = timers.find((x) => x.live);
  if (!t) return false;
  t.live = false;
  t.fn();
  return true;
}
const you = say("youName");
const computer = say("computerName");

beforeEach(() => {
  document.body.innerHTML = '<main id="app"></main>';
  root = document.getElementById("app")!;
  storage = memory();
  timers = [];
  asked = [];
  answer = true;
  let tick = 0;
  env = {
    random: seededRandom(7),
    now: () => tick++,
    later: (fn, ms) => {
      const t = { fn, ms, live: true };
      timers.push(t);
      return () => { t.live = false; };
    },
    online: browserEnv().online,
  };
});

describe("the start screen", () => {
  it("offers the computer at each configured level, and the same-phone game", () => {
    const app = start();
    expect(app.mode()).toBe("menu");
    expect(q("menu").hidden).toBe(false);
    expect(q("game").hidden).toBe(true);
    for (const l of BOT.levels) {
      expect(q(`level-${l.id}`).textContent).toBe(l.label);
      expect(q(`level-${l.id}`).getAttribute("aria-label")).toBe(say("startComputer", { level: l.label }));
    }
    expect(q("mode-phone").textContent).toBe(say("modeSamePhone"));
    app.drawLine(0); // taps before a game starts do nothing
    expect(app.state().moves).toEqual([]);
  });

  it("starts the same-phone game with the usual names", () => {
    const app = start();
    q("mode-phone").click();
    expect(app.mode()).toBe("phone");
    expect(q("game").hidden).toBe(false);
    expect(q("status").textContent).toBe(say("turn", { player: SITE.players[0]!.label }));
  });
});

describe("playing the computer", () => {
  it("names the seats You and Computer, waits for the thinking delay, then plays and announces", () => {
    const app = start();
    q("level-easy").click();
    expect(app.mode()).toBe("computer");
    expect(q("status").textContent).toBe(say("turn", { player: you }));
    app.drawLine(0);
    expect(q("status").textContent).toBe(say("computerThinking"));
    expect(timers.at(-1)!.ms).toBe(BOT.thinkDelayMs);
    expect(q("announce").textContent).toContain(say("computerThinking"));
    app.drawLine(1); // the computer is to move: a tap does nothing
    expect(app.state().moves).toEqual([0]);
    expect(computerMoves()).toBe(true);
    expect(app.state().moves).toHaveLength(2);
    expect(q("announce").textContent).toContain(computer);
    expect(q("status").textContent).toBe(say("turn", { player: you }));
  });

  it("the computer keeps playing while it closes boxes, and the score names it", () => {
    const app = start();
    q("level-hard").click();
    while (!isOver(app.state())) {
      if (!computerMoves()) {
        const s = app.state();
        app.drawLine(s.lines.findIndex((o) => o === 0));
      }
    }
    expect(app.state().scores[0]! + app.state().scores[1]!).toBe(4);
    expect(root.querySelector(".score-name")!.textContent).toBe(you);
    expect(q("result").textContent).not.toBe("");
  });

  it("saves the game with its level and resumes it, with the computer moving if it is its turn", () => {
    const app = start();
    q("level-hard").click();
    app.drawLine(0);
    expect(JSON.parse(storage.getItem(SITE.computerStorageKey)!)).toEqual({ first: 1, moves: [0], level: "hard" });
    expect(storage.getItem(SITE.storageKey)).toBeNull();
    timers.forEach((t) => (t.live = false)); // the old page is gone
    const again = start();
    expect(again.mode()).toBe("computer");
    expect(again.state().moves).toEqual([0]);
    expect(timers.filter((t) => t.live)).not.toHaveLength(0); // it is thinking again
    expect(computerMoves() || computerMoves()).toBe(true);
    expect(again.state().moves.length).toBeGreaterThan(1);
  });

  it("does not resume a computer game that was never played, or one with an unknown level", () => {
    storage.setItem(SITE.computerStorageKey, JSON.stringify({ first: 1, moves: [], level: "easy" }));
    expect(start().mode()).toBe("menu");
    storage.setItem(SITE.computerStorageKey, JSON.stringify({ first: 1, moves: [0], level: "impossible" }));
    expect(start().mode()).toBe("menu");
    storage.setItem(SITE.computerStorageKey, JSON.stringify({ first: 1, moves: [0] }));
    expect(start().mode()).toBe("menu");
  });

  it("prefers a saved same-phone game, and starting one kind of game clears the other's save", () => {
    storage.setItem(SITE.storageKey, JSON.stringify({ first: 1, moves: [0] }));
    storage.setItem(SITE.computerStorageKey, JSON.stringify({ first: 1, moves: [1], level: "easy" }));
    expect(start().mode()).toBe("phone");
    const app = start();
    q("change-game").click(); // asks, then clears both
    expect(app.mode()).toBe("menu");
    q("level-easy").click();
    expect(storage.getItem(SITE.storageKey)).toBeNull();
    q("change-game").click();
    q("mode-phone").click();
    expect(storage.getItem(SITE.computerStorageKey)).toBeNull();
  });

  it("the loser starts the rematch, so the computer opens when you win", () => {
    const app = start();
    q("level-easy").click();
    // Play it out by hand, letting the computer answer.
    while (!isOver(app.state())) {
      if (!computerMoves()) app.drawLine(app.state().lines.findIndex((o) => o === 0));
    }
    const next = nextFirst(app.state());
    q("play-again").click();
    expect(app.state().turn).toBe(next);
    expect(q("status").textContent).toBe(next === 2 ? say("computerThinking") : say("turn", { player: you }));
  });

  it("New game restarts at the same level and cancels a move being thought about", () => {
    const app = start();
    q("level-medium").click();
    app.drawLine(0);
    q("new-game").click();
    expect(asked).toEqual([say("confirmNew")]);
    expect(app.state().moves).toEqual([]);
    expect(timers.filter((t) => t.live)).toHaveLength(0);
    expect(JSON.parse(storage.getItem(SITE.computerStorageKey)!).level).toBe("medium");
  });

  it("Change game asks first, stops the computer and returns to the menu", () => {
    const app = start();
    q("level-easy").click();
    app.drawLine(0);
    answer = false;
    q("change-game").click();
    expect(asked).toEqual([say("confirmChange")]);
    expect(app.mode()).toBe("computer");
    answer = true;
    q("change-game").click();
    expect(app.mode()).toBe("menu");
    expect(timers.filter((t) => t.live)).toHaveLength(0);
    expect(q("announce").textContent).toBe(say("chooseMode"));
    q("level-easy").click(); // a game with nothing played changes without asking
    q("change-game").click();
    expect(asked).toHaveLength(2);
  });

  it("a tapped line keeps its player's colour while the computer plays", () => {
    const app = start();
    q("level-easy").click();
    app.drawLine(0);
    computerMoves();
    expect(root.querySelector(".line.cursor")).toBeNull();
    expect(root.querySelectorAll(".line.p1")).toHaveLength(1);
    expect(root.querySelectorAll(".line.p2")).toHaveLength(1);
  });

  it("uses the browser's timer and clock by default", async () => {
    const app = startApp(root, storage, SIZE, () => true);
    q("level-easy").click();
    app.drawLine(0);
    await new Promise((resolve) => setTimeout(resolve, BOT.thinkDelayMs + 200));
    expect(app.state().moves.length).toBeGreaterThan(1);
    app.drawLine(app.state().lines.findIndex((o) => o === 0));
    q("change-game").click(); // cancels the pending move with the real clearTimeout
    expect(app.mode()).toBe("menu");
    const played = app.state().moves.length;
    await new Promise((resolve) => setTimeout(resolve, BOT.thinkDelayMs + 200));
    expect(app.state().moves).toHaveLength(played);
  });

  it("the computer's first move can come from a state the rules accept", () => {
    const app = start();
    q("level-easy").click();
    let s: GameState = app.state();
    const r = play(s, 0);
    expect(r.ok).toBe(true);
    s = r.ok ? r.state : s;
    expect(s.turn).toBe(2);
  });
});
