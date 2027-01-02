// The Durable Object for one online game: a thin shell around Room (room.ts). It accepts WebSockets (hibernating,
// so an idle game costs nothing), keeps the room in its own storage, and runs the 24-hour alarm that ends the game.
// No logic lives here, so it is excluded from the unit coverage gate and tested end to end (e2e/online.spec.ts).
import { DurableObject } from "cloudflare:workers";
import { BOARD_DOTS, BOARD_SIZES, SITE } from "../shared/config";
import { requestedSize } from "./size";
import { Room, type Conn, type RoomHost, type StoredRoom } from "./room";

const ROOM_KEY = "room";
const EXPIRY_MS = SITE.cleanupHours * 60 * 60 * 1000;

/** What each socket carries across hibernation: its own id and its seat. */
interface Attachment {
  id: string;
  seat: number;
  /** The board size asked for when the socket was opened (only a game's creator sends one). Absent on sockets opened before sizes existed. */
  wantSize?: number;
}

class SocketConn implements Conn {
  constructor(private readonly ws: WebSocket, private readonly att: Attachment) {}
  get id(): string {
    return this.att.id;
  }
  get wantSize(): number | undefined {
    return this.att.wantSize;
  }
  get seat(): number {
    return this.att.seat;
  }
  set seat(value: number) {
    this.att.seat = value;
    this.ws.serializeAttachment(this.att);
  }
  send(text: string): void {
    this.ws.send(text);
  }
  close(code: number, reason: string): void {
    this.ws.close(code, reason);
  }
}

const hex = (bytes: Uint8Array): string => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");

export class GameRoom extends DurableObject {
  private readonly room: Room;

  constructor(ctx: DurableObjectState, env: unknown) {
    super(ctx, env as never);
    const host: RoomHost = {
      load: async () => (await this.ctx.storage.get<StoredRoom>(ROOM_KEY)) ?? null,
      save: async (room) => {
        await this.ctx.storage.put(ROOM_KEY, room);
      },
      erase: async () => {
        await this.ctx.storage.deleteAll();
      },
      scheduleExpiry: async (at) => {
        await this.ctx.storage.setAlarm(at);
      },
      conns: () => this.ctx.getWebSockets().map((ws) => new SocketConn(ws, ws.deserializeAttachment() as Attachment)),
      now: () => Date.now(),
      newToken: () => hex(crypto.getRandomValues(new Uint8Array(SITE.online.tokenBytes))),
    };
    this.room = new Room(host, BOARD_DOTS, EXPIRY_MS, BOARD_SIZES);
  }

  async fetch(request: Request): Promise<Response> {
    if (request.headers.get("Upgrade") !== "websocket") return new Response("Expected a WebSocket", { status: 426 });
    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];
    const att: Attachment = { id: crypto.randomUUID(), seat: 0 };
    // The Worker has already refused an unknown size; a size of null means this socket is not creating the game.
    const wanted = requestedSize(new URL(request.url));
    if (wanted.ok && wanted.size !== null) att.wantSize = wanted.size;
    server.serializeAttachment(att);
    this.ctx.acceptWebSocket(server);
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    const conn = new SocketConn(ws, ws.deserializeAttachment() as Attachment);
    let data: unknown;
    if (typeof message !== "string" || new TextEncoder().encode(message).length > SITE.online.maxMessageBytes) {
      return conn.send(JSON.stringify({ type: "error", reason: "bad-message" }));
    }
    try {
      data = JSON.parse(message);
    } catch {
      return conn.send(JSON.stringify({ type: "error", reason: "bad-message" }));
    }
    const msg = data as { type?: unknown; token?: unknown; line?: unknown };
    if (msg.type === "hello") return this.room.hello(conn, msg.token);
    if (msg.type === "move") return this.room.move(conn, msg.line);
    return conn.send(JSON.stringify({ type: "error", reason: "bad-message" }));
  }

  async webSocketClose(ws: WebSocket): Promise<void> {
    await this.room.leave(new SocketConn(ws, ws.deserializeAttachment() as Attachment));
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    await this.room.leave(new SocketConn(ws, ws.deserializeAttachment() as Attachment));
  }

  async alarm(): Promise<void> {
    await this.room.expire();
  }
}
