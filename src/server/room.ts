// One online game, as plain logic. The Durable Object (game-room.ts) is a thin shell that gives this its storage,
// its sockets and its alarm; everything that decides what happens lives here, so it can be tested in Node.
//
// Who is who: the first connection to an empty room is seat 1 and gets a seat token; the next new connection is
// seat 2 and gets one too; anyone after that is a spectator. A browser keeps its token, and presenting it again
// (a reload, a phone that dropped) takes the same seat back. Tokens are the only identity: no names, no accounts.
import { isOver, play, replay } from "../shared/rules";

export interface StoredRoom {
  size: number;
  first: number;
  moves: number[];
  /** Seat tokens, once a seat has been taken. */
  tokens: { 1?: string; 2?: string };
}

/** One open connection. `seat` is 0 for a spectator. The host persists it with the socket. */
export interface Conn {
  readonly id: string;
  /** The board size this connection asked for. Only used when its hello creates the game. */
  readonly wantSize?: number;
  seat: number;
  send(text: string): void;
  close(code: number, reason: string): void;
}

/** What the room needs from the platform: storage, the open connections, the clock, the alarm and randomness. */
export interface RoomHost {
  load(): Promise<StoredRoom | null>;
  save(room: StoredRoom): Promise<void>;
  erase(): Promise<void>;
  scheduleExpiry(at: number): Promise<void>;
  conns(): Conn[];
  now(): number;
  newToken(): string;
}

/** Close codes the room sends. 4000s are ours, so they can't clash with the standard ones. */
export const CLOSE_TAKEN_OVER = 4000;
export const CLOSE_EXPIRED = 4004;

export type RefusalReason = "bad-message" | "not-seated" | "no-game" | "corrupt" | "not-your-turn" | "over" | "bad-move" | "range" | "drawn";

export type ServerMessage =
  | { type: "seat"; seat: number; token: string }
  | { type: "state"; seat: number; size: number; first: number; moves: number[]; present: { 1: boolean; 2: boolean } }
  | { type: "error"; reason: RefusalReason };

const send = (conn: Conn, msg: ServerMessage): void => conn.send(JSON.stringify(msg));

export class Room {
  /** `size` is the default board; `sizes` the ones a new game may ask for. An existing game always keeps the size it was created with. */
  constructor(
    private readonly host: RoomHost, private readonly size: number, private readonly expiryMs: number,
    private readonly sizes: readonly number[] = [size],
  ) {}

  /** A connection says who it is. A token takes its seat back; with no token, the next free seat is taken. */
  async hello(conn: Conn, token: unknown): Promise<void> {
    const wanted = conn.wantSize !== undefined && this.sizes.includes(conn.wantSize) ? conn.wantSize : this.size;
    const room: StoredRoom = (await this.loadRoom()) ?? { size: wanted, first: 1, moves: [], tokens: {} };
    const presented = typeof token === "string" && token.length > 0;
    let seat = 0;
    let issued: string | null = null;
    if (presented) {
      if (token === room.tokens[1]) seat = 1;
      else if (token === room.tokens[2]) seat = 2;
    } else if (room.tokens[1] === undefined) {
      seat = 1;
    } else if (room.tokens[2] === undefined) {
      seat = 2;
    }
    if (seat !== 0 && room.tokens[seat === 1 ? 1 : 2] === undefined) {
      issued = this.host.newToken();
      room.tokens[seat === 1 ? 1 : 2] = issued;
    }
    // A seat has one live player: a second tab on the same token takes the seat over.
    if (seat !== 0) {
      for (const other of this.host.conns()) {
        if (other.seat === seat && other.id !== conn.id) {
          other.seat = 0;
          other.close(CLOSE_TAKEN_OVER, "seat taken over by another tab");
        }
      }
    }
    conn.seat = seat;
    await this.host.save(room);
    await this.host.scheduleExpiry(this.host.now() + this.expiryMs);
    if (issued !== null) send(conn, { type: "seat", seat, token: issued });
    await this.broadcast(room);
  }

  /** A seated connection draws a line. Anything the rules refuse is answered to that connection only. */
  async move(conn: Conn, line: unknown): Promise<void> {
    if (conn.seat !== 1 && conn.seat !== 2) return this.refuse(conn, "not-seated");
    const room = await this.loadRoom();
    if (!room) return this.refuse(conn, "no-game");
    const state = replay(room.size, room.first, room.moves);
    if (!state) return this.refuse(conn, "corrupt");
    if (isOver(state)) return this.refuse(conn, "over");
    if (state.turn !== conn.seat) return this.refuse(conn, "not-your-turn");
    if (typeof line !== "number" || !Number.isInteger(line)) return this.refuse(conn, "bad-move");
    const outcome = play(state, line);
    if (!outcome.ok) return this.refuse(conn, outcome.reason);
    room.moves.push(line);
    await this.host.save(room);
    await this.host.scheduleExpiry(this.host.now() + this.expiryMs);
    await this.broadcast(room);
  }

  /** A connection went away. Its seat stays reserved by its token; the others learn it is gone. */
  async leave(conn: Conn): Promise<void> {
    const room = await this.loadRoom();
    if (room) await this.broadcast(room, conn.id);
  }

  /** The alarm: the game is over for everyone, so the sockets close and its data goes. */
  async expire(): Promise<void> {
    for (const conn of this.host.conns()) conn.close(CLOSE_EXPIRED, "game expired");
    await this.host.erase();
  }

  /** The stored game. One stored with no board size predates the second board, so it was played on the default. */
  private async loadRoom(): Promise<StoredRoom | null> {
    const room = await this.host.load();
    if (room && typeof room.size !== "number") room.size = this.size;
    return room;
  }

  private refuse(conn: Conn, reason: RefusalReason): void {
    send(conn, { type: "error", reason });
  }

  private async broadcast(room: StoredRoom, leaving?: string): Promise<void> {
    const open = this.host.conns().filter((c) => c.id !== leaving);
    const present = { 1: open.some((c) => c.seat === 1), 2: open.some((c) => c.seat === 2) };
    for (const conn of open) {
      send(conn, { type: "state", seat: conn.seat, size: room.size, first: room.first, moves: room.moves, present });
    }
  }
}
