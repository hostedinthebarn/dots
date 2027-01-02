// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { browserEnv, startApp, type App, type Env } from "../../src/client/app";
import type { OnlineHandlers, OnlineLink, StateMessage } from "../../src/client/online";
import { SITE, say } from "../../src/shared/config";
import { seededRandom } from "../../src/shared/random";

const SIZE = 3;
const GAME = "0123456789abcdef0123456789abcdef";
const TOKEN = "seat-token-1";

let root: HTMLElement;
let storage: Storage;
let env: Env;
let app: App;
let handlers: OnlineHandlers;
let sent: number[];
let linkClosed: boolean;
let opened: Array<{ id: string; token: string | null; size: number | null }>;
let pageGame: string | null;
let pageSets: Array<string | null>;

function memory(): Storage {
  const data = new Map<string, string>();
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  } as Storage;
}
const q = (id: string) => root.querySelector<HTMLElement>(`[data-testid="${id}"]`)!;
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const live = (): string => q("announce").textContent ?? "";

function msg(seat: number, moves: number[] = [], present: Record<number, boolean> = { 1: true, 2: true }): StateMessage {
  return { type: "state", seat, size: SIZE, first: 1, moves, present: { 1: present[1] === true, 2: present[2] === true } };
}

function start(): App {
  return startApp(root, storage, SIZE, () => true, env);
}

beforeEach(() => {
  document.body.innerHTML = '<main id="app"></main>';
  root = document.getElementById("app")!;
  storage = memory();
  sent = [];
  linkClosed = false;
  opened = [];
  pageGame = null;
  pageSets = [];
  env = {
    random: seededRandom(3),
    now: () => 0,
    later: () => () => undefined,
    online: {
      open: (id, token, h, size) => {
        opened.push({ id, token, size });
        handlers = h;
        const link: OnlineLink = {
          move: (line) => void sent.push(line),
          close: () => void (linkClosed = true),
        };
        return link;
      },
      newGameId: () => GAME,
      gameIdFromPage: () => pageGame,
      setGameIdInPage: (id) => void pageSets.push(id),
      shareUrl: (id) => `https://dots.test/?game=${id}`,
      qrSvg: async (url) => `<svg data-url="${url}"></svg>`,
    },
  };
  app = start();
});

describe("joining an online game", () => {
  it("starts a game from the menu, puts its id in the address bar and asks the server to join", () => {
    q("mode-online").click();
    expect(app.mode()).toBe("online");
    expect(pageSets).toEqual([GAME]);
    expect(opened).toEqual([{ id: GAME, token: null, size: SIZE }]);
    expect(live()).toBe(say("waitingPlayer"));
  });

  it("opens a game from the address bar, with the seat token this browser already holds", () => {
    storage.setItem(`${SITE.storageKey}.seat.${GAME}`, TOKEN);
    pageGame = GAME;
    app = start();
    expect(app.mode()).toBe("online");
    expect(opened).toEqual([{ id: GAME, token: TOKEN, size: null }]);
  });

  it("keeps the seat token the server gives, so a reload takes the same seat back", () => {
    q("mode-online").click();
    handlers.seat(1, TOKEN);
    expect(storage.getItem(`${SITE.storageKey}.seat.${GAME}`)).toBe(TOKEN);
    expect(app.seat()).toBe(1);
  });

  it("ignores a seat message for a game this page has left", () => {
    q("mode-online").click();
    const old = handlers;
    q("change-game").click();
    old.seat(2, "old-token");
    expect(storage.getItem(`${SITE.storageKey}.seat.${GAME}`)).toBe("old-token");
    expect(app.seat()).toBe(0);
  });
});

describe("waiting for the other player", () => {
  it("shows the link and its QR code while only player 1 is here", async () => {
    q("mode-online").click();
    handlers.seat(1, TOKEN);
    handlers.state(msg(1, [], { 1: true, 2: false }));
    expect(q("status").textContent).toBe(say("waitingPlayer"));
    expect(q("share").hidden).toBe(false);
    expect(q("share-link").getAttribute("href")).toBe(`https://dots.test/?game=${GAME}`);
    await flush();
    expect(q("qr").innerHTML).toContain(`data-url="https://dots.test/?game=${GAME}"`);
  });

  it("keeps the QR code when the page is redrawn while waiting", async () => {
    q("mode-online").click();
    handlers.seat(1, TOKEN);
    handlers.state(msg(1, [], { 1: true, 2: false }));
    await flush();
    handlers.state(msg(1, [], { 1: true, 2: false }));
    expect(q("share-link").getAttribute("href")).toBe(`https://dots.test/?game=${GAME}`);
  });

  it("refuses to draw until the other player has joined", () => {
    q("mode-online").click();
    handlers.seat(1, TOKEN);
    handlers.state(msg(1, [], { 1: true, 2: false }));
    app.drawLine(0);
    expect(sent).toEqual([]);
    expect(live()).toBe(say("waitingPlayer"));
  });
});

describe("playing", () => {
  it("sends a line to the server on your turn, and shows the server's answer, not a guess", () => {
    q("mode-online").click();
    handlers.seat(1, TOKEN);
    handlers.state(msg(1));
    expect(q("status").textContent).toBe(say("turn", { player: "Player 1" }));
    expect(q("note").textContent).toBe(say("youAre", { player: "Player 1" }));
    app.drawLine(4);
    expect(sent).toEqual([4]);
    expect(app.state().moves).toEqual([]);
    handlers.state(msg(1, [4]));
    expect(app.state().moves).toEqual([4]);
    expect(q("status").textContent).toBe(say("turn", { player: "Player 2" }));
    expect(live()).toBe(say("turn", { player: "Player 2" }));
  });

  it("does not send a line when it is the other player's turn", () => {
    q("mode-online").click();
    handlers.seat(2, TOKEN);
    handlers.state(msg(2));
    app.drawLine(0);
    expect(sent).toEqual([]);
    expect(live()).toBe(say("notYourTurn"));
  });

  it("does not let a spectator draw, and says they are watching", () => {
    q("mode-online").click();
    handlers.state(msg(0));
    expect(q("status").textContent).toBe(say("watching"));
    app.drawLine(0);
    expect(sent).toEqual([]);
    expect(live()).toBe(say("watching"));
  });

  it("says a move was refused, with a message for the two common cases", () => {
    q("mode-online").click();
    handlers.seat(1, TOKEN);
    handlers.state(msg(1));
    handlers.refused("not-your-turn");
    expect(live()).toBe(say("notYourTurn"));
    handlers.refused("over");
    expect(live()).toBe(say("onlineOver"));
    handlers.refused("drawn");
    expect(live()).toBe(say("onlineRefused"));
  });

  it("refuses a state from the server that does not replay", () => {
    q("mode-online").click();
    handlers.seat(1, TOKEN);
    handlers.state({ ...msg(1), moves: [0, 0] });
    expect(live()).toBe(say("onlineRefused"));
  });

  it("does not send a line once the online game is over", () => {
    q("mode-online").click();
    handlers.seat(1, TOKEN);
    handlers.state(msg(1, Array.from({ length: 12 }, (_, i) => i)));
    app.drawLine(0);
    expect(sent).toEqual([]);
    expect(live()).toBe(say("onlineOver"));
  });

  it("shows the result of a finished online game", () => {
    q("mode-online").click();
    handlers.seat(1, TOKEN);
    handlers.state(msg(1, Array.from({ length: 12 }, (_, i) => i)));
    expect(q("result").textContent).not.toBe("");
    expect(q("play-again").hidden).toBe(true);
    expect(q("new-game").hidden).toBe(true);
  });
});

describe("connections that end", () => {
  beforeEach(() => {
    q("mode-online").click();
    handlers.seat(1, TOKEN);
    handlers.state(msg(1));
  });

  it("says the game has ended when the server expires it", () => {
    handlers.closed(4004);
    expect(q("status").textContent).toBe(say("onlineExpired"));
    expect(live()).toBe(say("onlineExpired"));
    app.drawLine(0);
    expect(live()).toBe(say("onlineLost"));
  });

  it("says another tab took the seat", () => {
    handlers.closed(4000);
    expect(q("status").textContent).toBe(say("onlineTakenOver"));
  });

  it("says the connection was lost for any other close", () => {
    handlers.closed(1006);
    expect(q("status").textContent).toBe(say("onlineLost"));
  });

  it("ignores a close for a game this page has left", () => {
    const old = handlers;
    q("change-game").click();
    old.closed(4004);
    expect(live()).toBe(say("chooseMode"));
  });

  it("ignores a state for a game this page has left", () => {
    const old = handlers;
    q("change-game").click();
    old.state(msg(1, [0]));
    expect(app.state().moves).toEqual([]);
  });
});

describe("leaving", () => {
  it("closes the link, clears the address bar and returns to the menu, keeping saved same-phone games", () => {
    q("mode-online").click();
    handlers.seat(1, TOKEN);
    handlers.state(msg(1));
    q("change-game").click();
    expect(linkClosed).toBe(true);
    expect(pageSets.at(-1)).toBeNull();
    expect(app.mode()).toBe("menu");
    expect(q("menu").hidden).toBe(false);
    expect(live()).toBe(say("chooseMode"));
  });
});

describe("the browser's online functions", () => {
  it("makes a game id of the configured length, in lowercase hex", () => {
    const id = browserEnv().online.newGameId();
    expect(id).toMatch(new RegExp(`^[0-9a-f]{${SITE.online.idHexLength}}$`));
  });

  it("reads the game id from the address, and ignores one that is not a game id", () => {
    const online = browserEnv().online;
    history.replaceState(null, "", `/?game=${GAME}`);
    expect(online.gameIdFromPage()).toBe(GAME);
    history.replaceState(null, "", "/?game=not-a-game");
    expect(online.gameIdFromPage()).toBeNull();
    history.replaceState(null, "", "/");
    expect(online.gameIdFromPage()).toBeNull();
  });

  it("writes the game id into the address, and takes it out again", () => {
    const online = browserEnv().online;
    online.setGameIdInPage(GAME);
    expect(location.search).toBe(`?game=${GAME}`);
    online.setGameIdInPage(null);
    expect(location.search).toBe("");
  });

  it("builds the share link from this site's address", () => {
    expect(browserEnv().online.shareUrl(GAME)).toBe(`${location.origin}/?game=${GAME}`);
  });

  it("makes a QR code as SVG", async () => {
    const svg = await browserEnv().online.qrSvg("https://dots.test/?game=x");
    expect(svg.startsWith("<svg")).toBe(true);
  });

  it("opens a WebSocket to the game's path, on the same host, with the right scheme", () => {
    const urls: string[] = [];
    const sockets: Array<{ listeners: Record<string, Array<(e: unknown) => void>>; sent: string[] }> = [];
    class FakeWebSocket {
      listeners: Record<string, Array<(e: unknown) => void>> = {};
      sent: string[] = [];
      constructor(url: string) {
        urls.push(url);
        sockets.push(this);
      }
      addEventListener(type: string, fn: (e: unknown) => void) {
        (this.listeners[type] ??= []).push(fn);
      }
      send(data: string) {
        this.sent.push(data);
      }
      close() {
        /* not used */
      }
    }
    const realWebSocket = globalThis.WebSocket;
    (globalThis as unknown as { WebSocket: unknown }).WebSocket = FakeWebSocket;
    try {
      const got: unknown[] = [];
      const link = browserEnv().online.open(GAME, TOKEN, {
        seat: (s, t) => got.push(["seat", s, t]),
        state: (m) => got.push(["state", m.seat]),
        refused: (r) => got.push(["refused", r]),
        closed: (c) => got.push(["closed", c]),
      }, null);
      expect(urls).toEqual([`${location.protocol === "https:" ? "wss:" : "ws:"}//${location.host}${SITE.online.path}${GAME}`]);
      // A game being created carries its board size in the address; a joiner's address has none.
      browserEnv().online.open(GAME, null, { seat: () => undefined, state: () => undefined, refused: () => undefined, closed: () => undefined }, 5);
      expect(new URL(urls[1]!).searchParams.get(SITE.online.sizeParam)).toBe("5");
      expect(new URL(urls[0]!).searchParams.has(SITE.online.sizeParam)).toBe(false);
      const socket = sockets[0]!;
      for (const fn of socket.listeners.open ?? []) fn({});
      link.move(3);
      expect(socket.sent.map((s) => JSON.parse(s))).toEqual([{ type: "hello", token: TOKEN }, { type: "move", line: 3 }]);
      for (const fn of socket.listeners.message ?? []) fn({ data: JSON.stringify({ type: "error", reason: "drawn" }) });
      for (const fn of socket.listeners.close ?? []) fn({ code: 4004, reason: "game expired" });
      expect(got).toEqual([["refused", "drawn"], ["closed", 4004]]);
    } finally {
      (globalThis as unknown as { WebSocket: unknown }).WebSocket = realWebSocket;
    }
  });
});
