// The board size a new online game asks for, read from the socket's address (`?size=5`). Pure, so it is unit tested;
// worker.ts uses it to refuse an unknown size before any Durable Object is woken, game-room.ts to carry it to the room.
import { isBoardSize, SITE } from "../shared/config";

export type RequestedSize = { ok: true; size: number | null } | { ok: false };

/** No size in the address means "not a creator" (a joiner, a reload, or a page from before there were two boards). Anything that is not a configured size is refused. */
export function requestedSize(url: URL): RequestedSize {
  const raw = url.searchParams.get(SITE.online.sizeParam);
  if (raw === null) return { ok: true, size: null };
  if (!/^\d{1,3}$/.test(raw) || !isBoardSize(Number(raw))) return { ok: false };
  return { ok: true, size: Number(raw) };
}
