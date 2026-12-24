import { describe, expect, it } from "vitest";
import { boxOrigin, GAP, MARGIN, moveCursor, nearestLine, segment, startCursor, viewSize } from "../../src/client/geometry";
import { describeLine, lineCount, lineIndex } from "../../src/shared/rules";

const SIZE = 4;

describe("geometry", () => {
  it("sizes the view from the gap and margin", () => expect(viewSize(SIZE)).toBe(3 * GAP + 2 * MARGIN));

  it("puts horizontal and vertical lines between the right dots", () => {
    expect(segment(SIZE, lineIndex(SIZE, "h", 1, 2))).toEqual({ x1: MARGIN + 2 * GAP, y1: MARGIN + GAP, x2: MARGIN + 3 * GAP, y2: MARGIN + GAP });
    expect(segment(SIZE, lineIndex(SIZE, "v", 2, 1))).toEqual({ x1: MARGIN + GAP, y1: MARGIN + 2 * GAP, x2: MARGIN + GAP, y2: MARGIN + 3 * GAP });
  });

  it("finds a box's corner", () => expect(boxOrigin(SIZE, 4)).toEqual({ x: MARGIN + GAP, y: MARGIN + GAP }));

  describe("nearestLine", () => {
    it("picks a line when the tap is anywhere along the gap, not only on the stroke", () => {
      const target = lineIndex(SIZE, "h", 1, 1);
      const s = segment(SIZE, target);
      for (const f of [0.1, 0.5, 0.9]) expect(nearestLine(SIZE, s.x1 + f * GAP, s.y1 + 3)).toBe(target);
    });
    it("picks a vertical line on a tap beside it", () => {
      const target = lineIndex(SIZE, "v", 0, 2);
      const s = segment(SIZE, target);
      expect(nearestLine(SIZE, s.x1 - 5, s.y1 + GAP / 2)).toBe(target);
    });
    it("returns -1 well away from every line (the middle of a box)", () => {
      expect(nearestLine(SIZE, MARGIN + GAP / 2, MARGIN + GAP / 2)).toBe(-1);
      expect(nearestLine(SIZE, -500, -500)).toBe(-1);
    });
    it("every line is reachable by a tap at its middle", () => {
      for (let line = 0; line < lineCount(SIZE); line++) {
        const s = segment(SIZE, line);
        expect(nearestLine(SIZE, (s.x1 + s.x2) / 2, (s.y1 + s.y2) / 2)).toBe(line);
      }
    });
  });

  describe("moveCursor", () => {
    const h = (r: number, c: number) => lineIndex(SIZE, "h", r, c);
    const v = (r: number, c: number) => lineIndex(SIZE, "v", r, c);
    it("moves across and down among lines of the same direction", () => {
      expect(moveCursor(SIZE, h(1, 1), "ArrowRight")).toBe(h(1, 2));
      expect(moveCursor(SIZE, h(1, 1), "ArrowLeft")).toBe(h(1, 0));
      expect(moveCursor(SIZE, h(1, 1), "ArrowDown")).toBe(h(2, 1));
      expect(moveCursor(SIZE, h(1, 1), "ArrowUp")).toBe(h(0, 1));
      expect(moveCursor(SIZE, v(1, 1), "ArrowRight")).toBe(v(1, 2));
      expect(moveCursor(SIZE, v(1, 1), "ArrowDown")).toBe(v(2, 1));
    });
    it("stops at the edges", () => {
      expect(moveCursor(SIZE, h(0, 0), "ArrowUp")).toBe(h(0, 0));
      expect(moveCursor(SIZE, h(0, 0), "ArrowLeft")).toBe(h(0, 0));
      expect(moveCursor(SIZE, h(SIZE - 1, SIZE - 2), "ArrowDown")).toBe(h(SIZE - 1, SIZE - 2));
      expect(moveCursor(SIZE, h(0, SIZE - 2), "ArrowRight")).toBe(h(0, SIZE - 2));
      expect(moveCursor(SIZE, v(SIZE - 2, SIZE - 1), "ArrowDown")).toBe(v(SIZE - 2, SIZE - 1));
      expect(moveCursor(SIZE, v(0, SIZE - 1), "ArrowRight")).toBe(v(0, SIZE - 1));
    });
    it("o switches direction and always lands on a real line", () => {
      expect(moveCursor(SIZE, h(1, 1), "o")).toBe(v(1, 1));
      expect(moveCursor(SIZE, h(SIZE - 1, 0), "o")).toBe(v(SIZE - 2, 0));
      expect(moveCursor(SIZE, v(1, SIZE - 1), "o")).toBe(h(1, SIZE - 2));
      expect(moveCursor(SIZE, v(0, 0), "o")).toBe(h(0, 0));
    });
    it("can reach every line from the start with arrows and o", () => {
      const seen = new Set<number>([startCursor(SIZE)]);
      const queue = [startCursor(SIZE)];
      while (queue.length) {
        const line = queue.pop()!;
        for (const key of ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "o"] as const) {
          const next = moveCursor(SIZE, line, key);
          expect(describeLine(SIZE, next)).toBeDefined();
          if (!seen.has(next)) { seen.add(next); queue.push(next); }
        }
      }
      expect(seen.size).toBe(lineCount(SIZE));
    });
  });
});
