import { describe, expect, it } from "vitest";
import { CLOSE_EXPIRED, CLOSE_TAKEN_OVER, Room, type Conn, type RoomHost, type ServerMessage, type StoredRoom } from "../../src/server/room";

class FakeConn implements Conn {
  seat = 0;
  open = true;
  sent: ServerMessage[] = [];
  closed: [number, string] | null = null;
  constructor(readonly id: string) {}
  send(text: string): void {
    this.sent.push(JSON.parse(text) as ServerMessage);
  }
  close(code: number, reason: string): void {
    this.open = false;
    this.closed = [code, reason];
  }
  last(): ServerMessage | undefined {
    return this.sent[this.sent.length - 1];
  }
}

function fakeHost() {
  let stored: StoredRoom | null = null;
  let tokens = 0;
  const conns: FakeConn[] = [];
  const expiries: number[] = [];
  const host: RoomHost = {
    load: async () => (stored ? structuredClone(stored) : null),
    save: async (room) => {
      stored = structuredClone(room);
    },
    erase: async () => {
      stored = null;
    },
    scheduleExpiry: async (at) => {
      expiries.push(at);
    },
    conns: () => conns.filter((c) => c.open),
    now: () => 1_000,
    newToken: () => `token-${++tokens}`,
  };
  return {
    host,
    conns,
    expiries,
    stored: () => stored,
    seed: (room: StoredRoom) => {
      stored = structuredClone(room);
    },
    connect: (id: string) => {
      const conn = new FakeConn(id);
      conns.push(conn);
      return conn;
    },
  };
}

const SIZE = 8;
const TTL = 24 * 3600_000;

describe("seats and tokens", () => {
  it("gives the first connection seat 1 with a token, then seat 2, then spectators with none", async () => {
    const f = fakeHost();
    const room = new Room(f.host, SIZE, TTL);
    const a = f.connect("a");
    await room.hello(a, undefined);
    expect(a.seat).toBe(1);
    expect(a.sent[0]).toEqual({ type: "seat", seat: 1, token: "token-1" });

    const b = f.connect("b");
    await room.hello(b, undefined);
    expect(b.seat).toBe(2);
    expect(b.sent[0]).toEqual({ type: "seat", seat: 2, token: "token-2" });

    const c = f.connect("c");
    await room.hello(c, undefined);
    expect(c.seat).toBe(0);
    expect(c.sent.some((m) => m.type === "seat")).toBe(false);
  });

  it("lets a token take its seat back after a reload, and keeps the seat's token", async () => {
    const f = fakeHost();
    const room = new Room(f.host, SIZE, TTL);
    const a = f.connect("a");
    await room.hello(a, undefined);
    a.open = false;
    await room.leave(a);

    const again = f.connect("a2");
    await room.hello(again, "token-1");
    expect(again.seat).toBe(1);
    expect(again.sent.some((m) => m.type === "seat")).toBe(false);
    expect(f.stored()?.tokens[1]).toBe("token-1");
  });

  it("lets seat 2 come back with its own token", async () => {
    const f = fakeHost();
    const room = new Room(f.host, SIZE, TTL);
    await room.hello(f.connect("a"), undefined);
    const b = f.connect("b");
    await room.hello(b, undefined);
    b.open = false;
    await room.leave(b);
    const back = f.connect("b2");
    await room.hello(back, "token-2");
    expect(back.seat).toBe(2);
  });

  it("treats an unknown token as a spectator, and an empty one as no token at all", async () => {
    const f = fakeHost();
    const room = new Room(f.host, SIZE, TTL);
    await room.hello(f.connect("a"), undefined);
    const stranger = f.connect("s");
    await room.hello(stranger, "not-a-token");
    expect(stranger.seat).toBe(0);
    const empty = f.connect("e");
    await room.hello(empty, "");
    expect(empty.seat).toBe(2);
  });

  it("treats a non-string token as no token", async () => {
    const f = fakeHost();
    const room = new Room(f.host, SIZE, TTL);
    const a = f.connect("a");
    await room.hello(a, 42);
    expect(a.seat).toBe(1);
  });

  it("treats a token from another game as a spectator, even in an empty room", async () => {
    const f = fakeHost();
    const room = new Room(f.host, SIZE, TTL);
    const a = f.connect("a");
    await room.hello(a, "token-from-another-game");
    expect(a.seat).toBe(0);
  });

  it("closes an older tab on the same seat when a second tab takes it over", async () => {
    const f = fakeHost();
    const room = new Room(f.host, SIZE, TTL);
    const a = f.connect("a");
    await room.hello(a, undefined);
    const tab2 = f.connect("tab2");
    await room.hello(tab2, "token-1");
    expect(tab2.seat).toBe(1);
    expect(a.seat).toBe(0);
    expect(a.closed).toEqual([CLOSE_TAKEN_OVER, "seat taken over by another tab"]);
  });

  it("broadcasts state with presence to every open connection, each with its own seat", async () => {
    const f = fakeHost();
    const room = new Room(f.host, SIZE, TTL);
    const a = f.connect("a");
    await room.hello(a, undefined);
    const b = f.connect("b");
    await room.hello(b, undefined);
    const last = b.last();
    expect(last).toEqual({ type: "state", seat: 2, size: SIZE, first: 1, moves: [], present: { 1: true, 2: true } });
    expect(a.last()).toEqual({ type: "state", seat: 1, size: SIZE, first: 1, moves: [], present: { 1: true, 2: true } });
  });

  it("schedules the expiry from now on every join", async () => {
    const f = fakeHost();
    const room = new Room(f.host, SIZE, TTL);
    await room.hello(f.connect("a"), undefined);
    expect(f.expiries).toEqual([1_000 + TTL]);
  });
});

describe("moves", () => {
  it("refuses a move from a spectator", async () => {
    const f = fakeHost();
    const room = new Room(f.host, SIZE, TTL);
    await room.hello(f.connect("a"), undefined);
    const spectator = f.connect("s");
    await room.hello(spectator, undefined);
    spectator.seat = 0;
    await room.move(spectator, 0);
    expect(spectator.last()).toEqual({ type: "error", reason: "not-seated" });
  });

  it("refuses a move when there is no game", async () => {
    const f = fakeHost();
    const room = new Room(f.host, SIZE, TTL);
    const a = f.connect("a");
    a.seat = 1;
    await room.move(a, 0);
    expect(a.last()).toEqual({ type: "error", reason: "no-game" });
  });

  it("refuses a stored game whose moves no longer replay", async () => {
    const f = fakeHost();
    f.seed({ size: SIZE, first: 1, moves: [0, 0], tokens: {} });
    const room = new Room(f.host, SIZE, TTL);
    const a = f.connect("a");
    a.seat = 1;
    await room.move(a, 1);
    expect(a.last()).toEqual({ type: "error", reason: "corrupt" });
  });

  it("refuses a move after the game is over", async () => {
    const f = fakeHost();
    // A 2-dot board has one box and four lines: player 1 draws 0 and 2, player 2 draws 1 and 3 and completes it.
    f.seed({ size: 2, first: 1, moves: [0, 1, 2, 3], tokens: {} });
    const room = new Room(f.host, 2, TTL);
    const a = f.connect("a");
    a.seat = 2;
    await room.move(a, 0);
    expect(a.last()).toEqual({ type: "error", reason: "over" });
  });

  it("refuses a move out of turn", async () => {
    const f = fakeHost();
    const room = new Room(f.host, SIZE, TTL);
    await room.hello(f.connect("a"), undefined);
    const b = f.connect("b");
    await room.hello(b, undefined);
    await room.move(b, 0);
    expect(b.last()).toEqual({ type: "error", reason: "not-your-turn" });
  });

  it("refuses a line that is not an integer", async () => {
    const f = fakeHost();
    const room = new Room(f.host, SIZE, TTL);
    const a = f.connect("a");
    await room.hello(a, undefined);
    await room.move(a, 1.5);
    expect(a.last()).toEqual({ type: "error", reason: "bad-move" });
    await room.move(a, "0");
    expect(a.last()).toEqual({ type: "error", reason: "bad-move" });
  });

  it("refuses a line off the board, and a line already drawn", async () => {
    const f = fakeHost();
    const room = new Room(f.host, SIZE, TTL);
    const a = f.connect("a");
    await room.hello(a, undefined);
    await room.move(a, 999);
    expect(a.last()).toEqual({ type: "error", reason: "range" });

    const b = f.connect("b");
    await room.hello(b, undefined);
    await room.move(a, 0);
    await room.move(b, 0);
    expect(b.last()).toEqual({ type: "error", reason: "drawn" });
  });

  it("stores a legal move and broadcasts it, with turns alternating", async () => {
    const f = fakeHost();
    const room = new Room(f.host, SIZE, TTL);
    const a = f.connect("a");
    await room.hello(a, undefined);
    const b = f.connect("b");
    await room.hello(b, undefined);
    await room.move(a, 0);
    expect(f.stored()?.moves).toEqual([0]);
    expect(b.last()).toEqual({ type: "state", seat: 2, size: SIZE, first: 1, moves: [0], present: { 1: true, 2: true } });
    await room.move(b, 1);
    expect(f.stored()?.moves).toEqual([0, 1]);
    expect(a.last()).toMatchObject({ type: "state", seat: 1, moves: [0, 1] });
  });
});

describe("leaving and expiry", () => {
  it("tells the others a seat is gone, without including the leaver", async () => {
    const f = fakeHost();
    const room = new Room(f.host, SIZE, TTL);
    const a = f.connect("a");
    await room.hello(a, undefined);
    const b = f.connect("b");
    await room.hello(b, undefined);
    a.open = false;
    await room.leave(a);
    expect(b.last()).toEqual({ type: "state", seat: 2, size: SIZE, first: 1, moves: [], present: { 1: false, 2: true } });
  });

  it("does nothing when a connection leaves a room that has expired", async () => {
    const f = fakeHost();
    const room = new Room(f.host, SIZE, TTL);
    const a = f.connect("a");
    a.seat = 1;
    await room.leave(a);
    expect(a.sent).toEqual([]);
  });

  it("on expiry, closes every open connection and erases the game", async () => {
    const f = fakeHost();
    const room = new Room(f.host, SIZE, TTL);
    const a = f.connect("a");
    await room.hello(a, undefined);
    const b = f.connect("b");
    await room.hello(b, undefined);
    await room.expire();
    expect(a.closed).toEqual([CLOSE_EXPIRED, "game expired"]);
    expect(b.closed).toEqual([CLOSE_EXPIRED, "game expired"]);
    expect(f.stored()).toBeNull();
  });
});
