// The Worker entry. It sends WebSocket upgrades for a game to that game's Durable Object, and everything else to the
// static assets. It has no other routes, and no game logic (that is room.ts, behind game-room.ts).
import { SITE } from "../shared/config";
import { requestedSize } from "./size";
import type { GameRoom } from "./game-room";

export { GameRoom } from "./game-room";

interface Env {
  GAME_ROOM: DurableObjectNamespace<GameRoom>;
  ASSETS: Fetcher;
}

const GAME_ID = new RegExp(`^${SITE.online.path}([0-9a-f]{${SITE.online.idHexLength}})$`);

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const match = GAME_ID.exec(url.pathname);
    if (!match) return env.ASSETS.fetch(request);
    if (request.headers.get("Upgrade") !== "websocket") return new Response("Expected a WebSocket", { status: 426 });
    // A game is created with a board size in the query. Only configured sizes are accepted; anything else stops here.
    if (!requestedSize(url).ok) return new Response("Unknown board size", { status: 400 });
    const stub = env.GAME_ROOM.get(env.GAME_ROOM.idFromName(match[1]!));
    return stub.fetch(request);
  },
} satisfies ExportedHandler<Env>;
