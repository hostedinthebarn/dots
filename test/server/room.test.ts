import { describe, expect, it } from "vitest";
import { isOver, replay } from "../../src/shared/rules";
import { TIE_MOVES, TIE_SIZE } from "../tie-game";
import { CLOSE_EXPIRED, CLOSE_TAKEN_OVER, Room, type Conn, type RoomHost, type ServerMessage, type StoredRoom } from "../../src/server/room";

class FakeConn implements Conn {
  seat = 0;
  open = true;
  sent: ServerMessage[] = [];
  closed: [number, string] | null = null;
  constructor(readonly id: string, readonly wantSize?: number) {}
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
    connect: (id: string, wantSize?: number) => {
      const conn = new FakeConn(id, wantSize);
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

describe("board size", () => {
  const SIZES = [8, 5];
  const small = 5;

  it("creates a game with the size its first connection asked for, and stores it", async () => {
    const f = fakeHost();
    const room = new Room(f.host, 8, TTL, SIZES);
    await room.hello(f.connect("a", small), undefined);
    expect(f.stored()?.size).toBe(small);
  });

  it("creates a game on the default board when no size was asked for, or one that is not offered", async () => {
    for (const wanted of [undefined, 7, 0, 5.5, 64]) {
      const f = fakeHost();
      const room = new Room(f.host, 8, TTL, SIZES);
      await room.hello(f.connect("a", wanted), undefined);
      expect(f.stored()?.size, String(wanted)).toBe(8);
    }
  });

  it("sends the game's size to both seats, to a spectator and to a rejoining seat, whatever they ask for", async () => {
    const f = fakeHost();
    const room = new Room(f.host, 8, TTL, SIZES);
    const a = f.connect("a", small);
    await room.hello(a, undefined);
    const b = f.connect("b");
    await room.hello(b, undefined);
    const watcher = f.connect("w", 8); // asking for another board does not change the one that exists
    await room.hello(watcher, undefined);
    a.open = false;
    await room.leave(a);
    const back = f.connect("a2", 8);
    await room.hello(back, "token-1");
    expect(back.seat).toBe(1);
    for (const conn of [b, watcher, back]) expect(conn.last(), conn.id).toMatchObject({ type: "state", size: small });
    expect(f.stored()?.size).toBe(small);
  });

  it("plays a small game under its own size, and refuses a line that only exists on the big board", async () => {
    const f = fakeHost();
    const room = new Room(f.host, 8, TTL, SIZES);
    const a = f.connect("a", small);
    await room.hello(a, undefined);
    await room.hello(f.connect("b"), undefined);
    await room.move(a, 40); // the small board has lines 0 to 39
    expect(a.last()).toEqual({ type: "error", reason: "range" });
    await room.move(a, 39);
    expect(f.stored()?.moves).toEqual([39]);
  });

  it("finishes a small game as a tie, and tells both seats and a spectator the same record", async () => {
    const f = fakeHost();
    const room = new Room(f.host, 8, TTL, SIZES);
    const seats = [f.connect("a", TIE_SIZE), f.connect("b")];
    for (const conn of seats) await room.hello(conn, undefined);
    const watcher = f.connect("w");
    await room.hello(watcher, undefined);
    for (const line of TIE_MOVES) {
      const state = replay(TIE_SIZE, 1, f.stored()!.moves)!;
      await room.move(seats[state.turn - 1]!, line);
    }
    const final = replay(TIE_SIZE, 1, f.stored()!.moves)!;
    expect(final.scores).toEqual([8, 8]);
    expect(isOver(final)).toBe(true);
    for (const conn of [...seats, watcher]) expect(conn.last(), conn.id).toMatchObject({ type: "state", size: TIE_SIZE, moves: [...TIE_MOVES] });
    await room.move(seats[0]!, 0);
    expect(seats[0]!.last()).toEqual({ type: "error", reason: "over" });
  });

  describe("a game already in progress on the big board, stored before the small board existed", () => {
    const stored = (): StoredRoom => ({ size: 8, first: 1, moves: [0, 1, 2], tokens: { 1: "old-1", 2: "old-2" } });

    it("keeps its size and its moves for a rejoining seat, a spectator and a move", async () => {
      const f = fakeHost();
      f.seed(stored());
      const room = new Room(f.host, 8, TTL, SIZES);
      const one = f.connect("one");
      await room.hello(one, "old-1");
      expect(one.seat).toBe(1);
      expect(one.last()).toEqual({ type: "state", seat: 1, size: 8, first: 1, moves: [0, 1, 2], present: { 1: true, 2: false } });
      const two = f.connect("two", small); // a new page asking for the small board is still on the existing game
      await room.hello(two, "old-2");
      expect(two.last()).toMatchObject({ size: 8, moves: [0, 1, 2] });
      await room.move(two, 3);
      expect(f.stored()).toEqual({ ...stored(), moves: [0, 1, 2, 3] });
    });

    it("is read as the default board when its record has no size at all", async () => {
      const f = fakeHost();
      const old = { first: 1, moves: [0], tokens: { 1: "old-1" } } as unknown as StoredRoom;
      f.seed(old);
      const room = new Room(f.host, 8, TTL, SIZES);
      const one = f.connect("one", small);
      await room.hello(one, "old-1");
      expect(one.last()).toMatchObject({ type: "state", size: 8, moves: [0] });
    });
  });
});
