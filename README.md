# dots

Dots and Boxes: a free demo game by Hosted in the Barn. Two boards: 8 by 8 dots (49 boxes, so no ties) and 5 by 5 dots (16 boxes, so a game can tie 8 to 8). The boards on offer are `boardSizes` in `config/site.json`, the first is the default. The same Worker will serve three ways to play: on one phone, against the computer, and online by shared link.

**Built so far (steps 3a and 3b):** the rules module, same-phone play, and play against the computer (easy, medium, hard; `src/shared/bot.ts`, levels and limits in `config/site.json`). Online play follows as a separate PR.

## Run it

    npm ci
    npm run dev        # builds public/ and serves it with wrangler dev
    npm test           # lint, unit tests with 100% coverage, Playwright (one worker)

`npm run build` writes `public/`, the only folder that is deployed. `npm run check-publish` is the deploy gate (file-type allowlist and a secret scan). `npm run deploy` builds, runs the gate and then `wrangler deploy`. The first deploy is done by hand by the owner; CI deploys after that.

## Layout

- `config/site.json`: every site value (domain, board sizes, footer text and link, cleanup hours, player names and colours, theme). `config/copy.json`: the words on the page.
- `src/shared/rules.ts`: the pure rules (board, legal moves, box completion, extra turn, game end, chain counting). No DOM, no I/O. The bot and the online game room will import it too.
- `src/client/`: the page (SVG board, taps, keyboard play, saved game).
- `scripts/build.mjs`: builds `public/` from `src/` and `config/`.
- `test/site-config.test.ts`: fails if a site value appears as a literal outside the config.

## Playing

Tap anywhere along the gap between two dots to draw that line. Close the fourth side of a box to claim it and move again. Most boxes wins; the loser starts the next game.

With a keyboard: Tab to the board, arrow keys move between lines, `o` switches between across and down lines, Enter or Space draws.

No accounts, no ads, and nothing leaves your phone in this mode: the game is saved in your browser only.

## Licence

MIT. See `LICENSE`.

## How strong the computer is (measured 2026-12-24)

Seeded games, seats alternate, ties count for neither side. Wins are for the first-named level.
- 5 dots, 40 games each: medium v easy 38-0 (2 ties); hard v medium 27-9 (4 ties); hard v easy 38-1 (1 tie).
- 8 dots (the real board): medium v easy 16-0 (16 games); hard v medium 15-9 (24 games).
- Hard's longest move on the full board, real clock, 706 moves in 12 games: 527 ms, mean 7 ms, against a 500 ms search limit (config `bot.timeLimitMs`). Measured on a server CPU, so a phone may be slower; the limit is a clock check, so the overrun is one search step.
