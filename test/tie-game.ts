// A whole game on the 5 by 5 dots board (16 boxes) that ends 8 to 8, as its record: who moved first was player 1, then the lines in order.
// Found by playing random games with a fixed seed; the test in rules.test.ts checks it still ends in a tie.
export const TIE_SIZE = 5;
export const TIE_MOVES: readonly number[] = [22, 21, 14, 38, 26, 19, 17, 1, 13, 7, 24, 2, 25, 12, 27, 8, 5, 11, 15, 16, 31, 30, 3, 20, 6, 35, 29, 9, 28, 0, 10, 32, 34, 39, 23, 36, 33, 18, 4, 37];
