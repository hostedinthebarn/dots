import { describe, expect, it } from "vitest";
import { requestedSize } from "../../src/server/size";
import { BOARD_SIZES, SITE } from "../../src/shared/config";

const at = (query: string): URL => new URL(`https://dots.test${SITE.online.path}abc${query}`);

describe("the board size in a game's address", () => {
  it("is null when the address carries none (a joiner, a reload, an old page)", () => {
    expect(requestedSize(at(""))).toEqual({ ok: true, size: null });
  });
  it("accepts each configured size", () => {
    for (const dots of BOARD_SIZES) expect(requestedSize(at(`?${SITE.online.sizeParam}=${dots}`))).toEqual({ ok: true, size: dots });
  });
  it("refuses a size that is not configured, or not a plain number", () => {
    const bad = ["7", "0", "-5", "5.0", "05x", "abc", "", "1e1", "999999", " 5", "5 "];
    for (const value of bad) expect(requestedSize(at(`?${SITE.online.sizeParam}=${encodeURIComponent(value)}`)), value).toEqual({ ok: false });
  });
});
