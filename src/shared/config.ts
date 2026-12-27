// The one place site values come from (Gary's rule: never hard-code what could be a variable).
// config/site.json holds them as data so the build script, the tests and the code all read the same file.
// test/site-config.test.ts fails if one of these values turns up as a literal anywhere else.
import site from "../../config/site.json";
import copy from "../../config/copy.json";
import type { LevelId } from "./bot";

export interface PlayerConfig {
  id: number;
  label: string;
  initial: string;
  colour: string;
}

export interface LevelConfig {
  id: LevelId;
  label: string;
}

export const SITE = site;
export const COPY: Record<keyof typeof copy, string> = copy;
export const BOARD_DOTS: number = site.boardDots;
export const PLAYERS: readonly PlayerConfig[] = site.players;
export const BOT = site.bot as typeof site.bot & { levels: readonly LevelConfig[]; defaultLevel: LevelId };

/** Fill `{name}` placeholders in a copy string. An unknown placeholder is left in place so a typo shows up in tests. */
export function say(key: keyof typeof copy, vars: Record<string, string | number> = {}): string {
  return COPY[key].replace(/\{(\w+)\}/g, (whole, name: string) => (name in vars ? String(vars[name]) : whole));
}
