// Where things sit on the board, in SVG units, and how a tap or a key press maps to a line. Pure, so it is unit tested.
import { describeLine, lineCount, lineIndex } from "../shared/rules";

/** Distance between neighbouring dots, and the margin around the outer dots. */
export const GAP = 50;
export const MARGIN = GAP * 0.3;
export const DOT_RADIUS = 4;
/** A tap counts for a line when it lands within this distance of the line itself. */
export const TAP_REACH = GAP * 0.4;

export type Key = "ArrowUp" | "ArrowDown" | "ArrowLeft" | "ArrowRight" | "o";

export function viewSize(size: number): number {
  return (size - 1) * GAP + 2 * MARGIN;
}

export interface Segment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export function segment(size: number, line: number): Segment {
  const { orientation, row, col } = describeLine(size, line);
  const x1 = MARGIN + col * GAP;
  const y1 = MARGIN + row * GAP;
  return orientation === "h" ? { x1, y1, x2: x1 + GAP, y2: y1 } : { x1, y1, x2: x1, y2: y1 + GAP };
}

function distanceToSegment(s: Segment, x: number, y: number): number {
  // Lines are axis-aligned, so clamping each axis gives the nearest point.
  const nx = Math.min(Math.max(x, s.x1), s.x2);
  const ny = Math.min(Math.max(y, s.y1), s.y2);
  return Math.hypot(x - nx, y - ny);
}

/**
 * The line a tap at (x, y) in SVG units is aimed at, or -1 if it is too far from every line.
 * Only lines near the tap are measured: the whole gap between two dots is the target, not the thin stroke.
 */
export function nearestLine(size: number, x: number, y: number): number {
  let best = -1;
  let bestDistance = TAP_REACH;
  for (let line = 0; line < lineCount(size); line++) {
    const d = distanceToSegment(segment(size, line), x, y);
    if (d < bestDistance) {
      best = line;
      bestDistance = d;
    }
  }
  return best;
}

/** Arrow keys move along lines of the same direction; "o" jumps to the nearest line of the other direction. */
export function moveCursor(size: number, line: number, key: Key): number {
  const { orientation, row, col } = describeLine(size, line);
  const rowsH = size; // horizontal lines: rows 0..size-1, columns 0..size-2
  const colsH = size - 1;
  const rowsV = size - 1; // vertical lines: rows 0..size-2, columns 0..size-1
  const colsV = size;
  const rows = orientation === "h" ? rowsH : rowsV;
  const cols = orientation === "h" ? colsH : colsV;
  if (key === "o") {
    return orientation === "h"
      ? lineIndex(size, "v", Math.min(row, rowsV - 1), col)
      : lineIndex(size, "h", row, Math.min(col, colsH - 1));
  }
  const dRow = key === "ArrowUp" ? -1 : key === "ArrowDown" ? 1 : 0;
  const dCol = key === "ArrowLeft" ? -1 : key === "ArrowRight" ? 1 : 0;
  const r = Math.min(Math.max(row + dRow, 0), rows - 1);
  const c = Math.min(Math.max(col + dCol, 0), cols - 1);
  return lineIndex(size, orientation, r, c);
}

/** Where the cursor starts: a line near the middle of the board. */
export function startCursor(size: number): number {
  return lineIndex(size, "h", Math.floor(size / 2), Math.floor((size - 1) / 2));
}

/** Top-left corner of a box. */
export function boxOrigin(size: number, box: number): { x: number; y: number } {
  return { x: MARGIN + (box % (size - 1)) * GAP, y: MARGIN + Math.floor(box / (size - 1)) * GAP };
}
