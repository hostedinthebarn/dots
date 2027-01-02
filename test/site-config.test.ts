// Guard (Gary, 2026-11-28 and 2026-12-22: never hard-code what could be a variable).
// Site values live in config/site.json and config/copy.json. This fails if one turns up as a literal in code,
// the page template or the stylesheet, or if wrangler.jsonc drifts from the config. Never add a file to SKIP to make it pass.
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import site from "../config/site.json";
import copy from "../config/copy.json";
import { BOARD_DOTS, BOARD_SIZES, COPY, PLAYERS, SITE, say } from "../src/shared/config";
import { boxCount, lineCount } from "../src/shared/rules";

const root = path.join(import.meta.dirname, "..");
const walk = (dir: string): string[] =>
  fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));

/** Files that must not carry site values: all code, the page template and the stylesheet. Config itself and tests are exempt. */
const SCANNED = [...walk("src"), "scripts/build.mjs", "scripts/check-publish.mjs"].filter((f) => !f.endsWith("src/shared/config.ts"));
// Tests may quote values to check them; nothing else is exempt, and this list is for tests only.
const SKIP: string[] = [];

const stripComments = (text: string, file: string): string =>
  file.endsWith(".css") ? text.replace(/\/\*[\s\S]*?\*\//g, "") : text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/.*$/gm, "");

describe("site values live in config, not in code", () => {
  const literals: Array<[string, string]> = [
    ["domain", site.domain],
    ["site name", site.name],
    ["footer text", site.footer.text],
    ["footer url", site.footer.url],
    ["storage key", site.storageKey],
    ...site.players.flatMap((p): Array<[string, string]> => [[`${p.label} label`, p.label], [`${p.label} colour`, p.colour]]),
    ...Object.entries(site.theme).map(([k, v]): [string, string] => [`theme ${k}`, v]),
    ...Object.entries(copy).filter(([, v]) => v.length >= 12).map(([k, v]): [string, string] => [`copy ${k}`, v]),
  ];

  for (const file of SCANNED.filter((f) => !SKIP.includes(f))) {
    it(`${file} has no literal site value`, () => {
      const text = stripComments(fs.readFileSync(path.join(root, file), "utf8"), file).toLowerCase();
      for (const [what, value] of literals) expect(text.includes(value.toLowerCase()), `${file} hard-codes the ${what}: ${value}`).toBe(false);
    });
  }

  it("the stylesheet uses theme variables, never colour literals", () => {
    const css = stripComments(fs.readFileSync(path.join(root, "src/client/app.css"), "utf8"), "app.css");
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(css).not.toMatch(/\b(rgb|hsl)a?\(/i);
  });

  it("the page template carries placeholders, not copy", () => {
    const html = fs.readFileSync(path.join(root, "src/client/index.html"), "utf8");
    for (const [what, value] of literals) expect(html.toLowerCase().includes(value.toLowerCase()), `index.html hard-codes the ${what}`).toBe(false);
  });

  it("no code names the boxes, lines or dots a board size implies as numbers", () => {
    // The counts a board size implies (boxes, lines, dots). The size itself is not scanned: 8 and 5 are everywhere in code.
    const counts = [...new Set(BOARD_SIZES.flatMap((dots) => [boxCount(dots), lineCount(dots), dots * dots]))].map(String);
    for (const file of SCANNED.filter((f) => f.endsWith(".ts"))) {
      // `toString(16)` is a number base (hex), which happens to equal the small board's box count; it is not a board size.
      const text = stripComments(fs.readFileSync(path.join(root, file), "utf8"), file).replace(/toString\(\d+\)/g, "toString()");
      for (const n of counts) expect(new RegExp(`(?<![\\w.])${n}(?![\\w.])`).test(text), `${file} has the literal ${n}`).toBe(false);
    }
  });
});

describe("wrangler.jsonc agrees with the config", () => {
  const wrangler = fs.readFileSync(path.join(root, "wrangler.jsonc"), "utf8");
  it("serves the configured domain as a custom domain, and only that", () => {
    const routes = [...wrangler.matchAll(/"pattern":\s*"([^"]+)"/g)].map((m) => m[1]);
    expect(routes).toEqual([SITE.domain]);
    expect(wrangler).toMatch(/"custom_domain":\s*true/);
    expect(wrangler).toMatch(/"workers_dev":\s*false/);
  });
});

describe("config is complete and typed", () => {
  it("has two players with distinct ids, initials and colours", () => {
    expect(PLAYERS.map((p) => p.id)).toEqual([1, 2]);
    expect(new Set(PLAYERS.map((p) => p.initial)).size).toBe(2);
    expect(new Set(PLAYERS.map((p) => p.colour)).size).toBe(2);
  });
  it("offers at least one board, each a whole number of dots a side of 2 or more, none twice, the default first", () => {
    expect(BOARD_SIZES.length).toBeGreaterThan(0);
    for (const dots of BOARD_SIZES) expect(Number.isInteger(dots) && dots >= 2).toBe(true);
    expect(new Set(BOARD_SIZES).size).toBe(BOARD_SIZES.length);
    expect(BOARD_DOTS).toBe(BOARD_SIZES[0]);
  });
  it("labels every board from copy, with its dots and its boxes", () => {
    for (const dots of BOARD_SIZES) {
      const label = say("sizeOption", { dots, boxes: boxCount(dots) });
      expect(label).not.toMatch(/[{}]/);
      expect(label).toContain(String(boxCount(dots)));
    }
  });
  it("lets a game tie on a board with an even box count, so the tie wording exists and has no winner in it", () => {
    expect(BOARD_SIZES.some((dots) => boxCount(dots) % 2 === 0)).toBe(true);
    for (const key of ["tie", "gameOverTie"] as const) expect(say(key, { won: 8 })).not.toMatch(/win/i);
    expect(say("playAgainNoteTie", { player: "Ann" })).toContain("Ann");
  });
  it("has a cleanup interval for the online game (a later step) as a positive number", () => expect(SITE.cleanupHours).toBeGreaterThan(0));
  it("says copy with placeholders filled, and leaves an unknown placeholder visible", () => {
    expect(say("turn", { player: "Ann" })).toBe("Ann's turn");
    expect(say("turn")).toBe("{player}'s turn");
    expect(COPY.newGame).toBe(copy.newGame);
  });
});
