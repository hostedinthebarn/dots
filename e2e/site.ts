// Reads the same config the app uses, as plain data, because Playwright's loader can't import JSON modules.
import fs from "node:fs";
import path from "node:path";

const read = (name: string) => JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "..", "config", name), "utf8"));
export const SITE = read("site.json") as { boardSizes: number[]; online: { path: string; idHexLength: number; sizeParam: string }; footer: { text: string; url: string }; players: Array<{ label: string }>; bot: { levels: Array<{ id: string; label: string }> } };
export const COPY = read("copy.json") as Record<string, string>;
export const BOARD_SIZES = SITE.boardSizes;
export const BOARD_DOTS = BOARD_SIZES[0]!;
export const PLAYERS = SITE.players;
export const say = (key: string, vars: Record<string, string | number> = {}): string =>
  COPY[key]!.replace(/\{(\w+)\}/g, (whole, name: string) => (name in vars ? String(vars[name]) : whole));
export const BOT = SITE.bot;
