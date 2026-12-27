// The browser's end of an online game: one WebSocket to the game's URL, a hello with the seat token (if this browser
// has one), and the server's messages turned into calls. It knows nothing about the board; the page does that.
import type { RefusalReason, ServerMessage } from "../server/room";

export type StateMessage = Extract<ServerMessage, { type: "state" }>;

export interface OnlineHandlers {
  seat(seat: number, token: string): void;
  state(message: StateMessage): void;
  refused(reason: RefusalReason): void;
  closed(code: number, reason?: string): void;
}

export interface OnlineLink {
  move(line: number): void;
  close(): void;
}

/** The part of a WebSocket this module uses, so tests can supply a fake. */
export interface SocketLike {
  send(data: string): void;
  close(code?: number, reason?: string): void;
  addEventListener(type: "open" | "message" | "close", listener: (event: { data?: unknown; code?: number; reason?: string }) => void): void;
}

const REFUSALS: readonly RefusalReason[] = [
  "bad-message", "not-seated", "no-game", "corrupt", "not-your-turn", "over", "bad-move", "range", "drawn",
];

function dispatch(raw: unknown, handlers: OnlineHandlers): void {
  if (typeof raw !== "string") return;
  let msg: ServerMessage;
  try {
    msg = JSON.parse(raw) as ServerMessage;
  } catch {
    return;
  }
  if (msg.type === "seat") handlers.seat(msg.seat, msg.token);
  else if (msg.type === "state") handlers.state(msg);
  else if (msg.type === "error" && REFUSALS.includes(msg.reason)) handlers.refused(msg.reason);
}

/** Open the game at `url`, saying hello with `token` (null for a browser that has none yet). */
export function openOnline(url: string, token: string | null, handlers: OnlineHandlers, makeSocket: (url: string) => SocketLike): OnlineLink {
  const socket = makeSocket(url);
  socket.addEventListener("open", () => socket.send(JSON.stringify({ type: "hello", token })));
  socket.addEventListener("message", (event) => dispatch(event.data, handlers));
  socket.addEventListener("close", (event) => handlers.closed(event.code ?? 1006, event.reason ?? ""));
  return {
    move: (line) => socket.send(JSON.stringify({ type: "move", line })),
    close: () => socket.close(1000, "left"),
  };
}
