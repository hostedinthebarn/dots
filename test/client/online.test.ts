import { describe, expect, it } from "vitest";
import { openOnline, type OnlineHandlers, type SocketLike } from "../../src/client/online";

type Listener = (event: { data?: unknown; code?: number; reason?: string }) => void;

class FakeSocket implements SocketLike {
  sent: string[] = [];
  closed: [number | undefined, string | undefined] | null = null;
  listeners: Record<string, Listener[]> = {};
  send(data: string): void {
    this.sent.push(data);
  }
  close(code?: number, reason?: string): void {
    this.closed = [code, reason];
  }
  addEventListener(type: "open" | "message" | "close", listener: Listener): void {
    (this.listeners[type] ??= []).push(listener);
  }
  emit(type: "open" | "message" | "close", event: { data?: unknown; code?: number; reason?: string } = {}): void {
    for (const l of this.listeners[type] ?? []) l(event);
  }
}

function handlers() {
  const calls: Array<[string, unknown[]]> = [];
  const h: OnlineHandlers = {
    seat: (seat, token) => calls.push(["seat", [seat, token]]),
    state: (message) => calls.push(["state", [message]]),
    refused: (reason) => calls.push(["refused", [reason]]),
    closed: (code, reason) => calls.push(["closed", [code, reason]]),
  };
  return { h, calls };
}

describe("openOnline", () => {
  it("opens the URL it was given", () => {
    const { h } = handlers();
    let opened = "";
    openOnline("wss://x/game/abc", null, h, (url) => {
      opened = url;
      return new FakeSocket();
    });
    expect(opened).toBe("wss://x/game/abc");
  });

  it("says hello with the token it was given when the socket opens", () => {
    const { h } = handlers();
    const socket = new FakeSocket();
    openOnline("u", "tok", h, () => socket);
    socket.emit("open");
    expect(JSON.parse(socket.sent[0]!)).toEqual({ type: "hello", token: "tok" });
  });

  it("says hello with a null token for a browser with none", () => {
    const { h } = handlers();
    const socket = new FakeSocket();
    openOnline("u", null, h, () => socket);
    socket.emit("open");
    expect(JSON.parse(socket.sent[0]!)).toEqual({ type: "hello", token: null });
  });

  it("turns each server message into the matching call", () => {
    const { h, calls } = handlers();
    const socket = new FakeSocket();
    openOnline("u", null, h, () => socket);
    const state = { type: "state", seat: 1, size: 8, first: 1, moves: [0], present: { 1: true, 2: false } };
    socket.emit("message", { data: JSON.stringify({ type: "seat", seat: 1, token: "t1" }) });
    socket.emit("message", { data: JSON.stringify(state) });
    socket.emit("message", { data: JSON.stringify({ type: "error", reason: "not-your-turn" }) });
    expect(calls).toEqual([
      ["seat", [1, "t1"]],
      ["state", [state]],
      ["refused", ["not-your-turn"]],
    ]);
  });

  it("ignores messages that are not text, not JSON, or not known", () => {
    const { h, calls } = handlers();
    const socket = new FakeSocket();
    openOnline("u", null, h, () => socket);
    socket.emit("message", { data: new ArrayBuffer(4) });
    socket.emit("message", { data: "{not json" });
    socket.emit("message", { data: JSON.stringify({ type: "surprise" }) });
    socket.emit("message", { data: JSON.stringify({ type: "error", reason: "made-up" }) });
    expect(calls).toEqual([]);
  });

  it("sends a move as a JSON line", () => {
    const { h } = handlers();
    const socket = new FakeSocket();
    const link = openOnline("u", null, h, () => socket);
    link.move(12);
    expect(JSON.parse(socket.sent[0]!)).toEqual({ type: "move", line: 12 });
  });

  it("closes politely with code 1000 when the page leaves", () => {
    const { h } = handlers();
    const socket = new FakeSocket();
    openOnline("u", null, h, () => socket).close();
    expect(socket.closed).toEqual([1000, "left"]);
  });

  it("reports the close code and reason, and treats a missing code as abnormal", () => {
    const { h, calls } = handlers();
    const socket = new FakeSocket();
    openOnline("u", null, h, () => socket);
    socket.emit("close", { code: 4004, reason: "game expired" });
    socket.emit("close", {});
    expect(calls).toEqual([
      ["closed", [4004, "game expired"]],
      ["closed", [1006, ""]],
    ]);
  });
});
