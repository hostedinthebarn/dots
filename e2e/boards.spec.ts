import { randomBytes } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { GAP, segment, viewSize } from "../src/client/geometry";
import { boxCount, lineCount } from "../src/shared/rules";
import { TIE_MOVES, TIE_SIZE } from "../test/tie-game";
import { BOARD_DOTS, BOARD_SIZES, BOT, PLAYERS, SITE, say } from "./site";

// Every board in every way to play, on a 360 px phone (the narrowest the layout promises), and the tie the small board allows.
const PHONE = { width: 360, height: 780 };
const board = (page: Page) => page.getByTestId("board");

async function tapLine(page: Page, size: number, line: number): Promise<void> {
  const box = (await board(page).boundingBox())!;
  const s = segment(size, line);
  const scale = box.width / viewSize(size);
  await page.mouse.click(box.x + ((s.x1 + s.x2) / 2) * scale, box.y + ((s.y1 + s.y2) / 2) * scale);
}

async function freshMenu(page: Page): Promise<void> {
  await page.setViewportSize(PHONE);
  await page.goto("/");
  await page.evaluate(() => localStorage.clear());
  await page.reload();
}

async function phone(browser: Browser): Promise<Page> {
  const context = await browser.newContext({ viewport: PHONE, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  await page.goto("/");
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  return page;
}

/** The on-screen gap between neighbouring dots, measured the way play.spec.ts does (the board's box, scaled to one gap), so the two agree. */
async function dotGap(page: Page, size: number): Promise<number> {
  const box = (await board(page).boundingBox())!;
  return (box.width / viewSize(size)) * GAP;
}

test.describe("the start screen", () => {
  test("offers every board with its dots and boxes, the default first and chosen, and passes axe", async ({ page }) => {
    await freshMenu(page);
    const options = page.locator(".size-option");
    await expect(options).toHaveText(BOARD_SIZES.map((dots) => say("sizeOption", { dots, boxes: boxCount(dots) })));
    await expect(page.getByTestId(`size-${BOARD_DOTS}`)).toBeChecked();
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  });

  test("keeps every choice at least 44px tall on a 360px phone, with no sideways scroll", async ({ page }) => {
    await freshMenu(page);
    for (const box of await page.locator(".size-option, .menu .button").all()) expect((await box.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
});

for (const dots of BOARD_SIZES) {
  test.describe(`${dots} by ${dots} dots`, () => {
    test.beforeEach(async ({ page }) => {
      await freshMenu(page);
      await page.getByTestId(`size-${dots}`).check();
    });

    test("on one device: the right dots, a tap gap of 44px or more at 360px wide, a whole game, and axe", async ({ page }) => {
      await page.getByTestId("mode-phone").click();
      await expect(page.locator(".dot")).toHaveCount(dots * dots);
      expect(await dotGap(page, dots)).toBeGreaterThanOrEqual(44);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
      for (let line = 0; line < lineCount(dots); line++) await tapLine(page, dots, line);
      await expect(page.getByTestId("result")).not.toHaveText("");
      const p1 = Number(await page.getByTestId("score-1").textContent());
      const p2 = Number(await page.getByTestId("score-2").textContent());
      expect(p1 + p2).toBe(boxCount(dots));
      await page.getByTestId("play-again").click();
      await expect(page.locator(".dot")).toHaveCount(dots * dots);
    });

    test("the game and its board survive a reload", async ({ page }) => {
      await page.getByTestId("mode-phone").click();
      await tapLine(page, dots, 0);
      await page.reload();
      await expect(page.getByTestId("menu")).toBeHidden();
      await expect(page.locator(".dot")).toHaveCount(dots * dots);
      await expect(page.locator(".line.p1")).toHaveCount(1);
    });

    for (const level of BOT.levels) {
      test(`against the computer, ${level.label}: it answers on this board`, async ({ page }) => {
        await page.getByTestId(`level-${level.id}`).click();
        await expect(page.locator(".dot")).toHaveCount(dots * dots);
        await tapLine(page, dots, 0);
        await expect(page.locator(".line.p2")).toHaveCount(1, { timeout: 10_000 });
        await page.reload();
        await expect(page.locator(".dot")).toHaveCount(dots * dots);
        await expect(page.locator(".line.p2")).toHaveCount(1);
      });
    }

    test("online: the host, a second player, a spectator and a reload all get this board", async ({ browser }) => {
      const host = await phone(browser);
      await host.getByTestId(`size-${dots}`).check();
      await host.getByTestId("mode-online").click();
      await expect(host.getByTestId("share-link")).toHaveAttribute("href", /\?game=/);
      await expect(host.locator(".dot")).toHaveCount(dots * dots);
      const link = (await host.getByTestId("share-link").getAttribute("href"))!;

      const guest = await phone(browser);
      await guest.goto(link);
      await expect(guest.getByTestId("note")).toHaveText(say("youAre", { player: PLAYERS[1]!.label }));
      await expect(guest.locator(".dot")).toHaveCount(dots * dots);
      expect(await dotGap(guest, dots)).toBeGreaterThanOrEqual(44);

      await host.getByTestId("board").focus();
      await host.keyboard.press("Enter");
      await expect(guest.locator(".line.p1")).toHaveCount(1);

      const watcher = await phone(browser);
      await watcher.goto(link);
      await expect(watcher.getByTestId("status")).toHaveText(say("watching"));
      await expect(watcher.locator(".dot")).toHaveCount(dots * dots);
      await expect(watcher.locator(".line.p1")).toHaveCount(1);

      await host.reload();
      await expect(host.getByTestId("note")).toHaveText(say("youAre", { player: PLAYERS[0]!.label }));
      await expect(host.locator(".dot")).toHaveCount(dots * dots);
      await expect(host.locator(".line.p1")).toHaveCount(1);
      expect((await new AxeBuilder({ page: guest }).analyze()).violations).toEqual([]);
    });
  });
}

test("an address with no size makes a game on the default board (a bookmark, or a page from before there were two boards)", async ({ browser }) => {
  const guest = await phone(browser);
  // A fresh id every run: the local dev Worker keeps its games between runs, and a used id would make this page a spectator.
  const id = randomBytes(SITE.online.idHexLength / 2).toString("hex");
  await guest.goto(`/?game=${id}`);
  await expect(guest.getByTestId("note")).toHaveText(say("youAre", { player: PLAYERS[0]!.label }));
  await expect(guest.locator(".dot")).toHaveCount(BOARD_DOTS * BOARD_DOTS);
});

test("the server refuses a board size that is not configured, before any game is made", async ({ request }) => {
  const id = "cd".repeat(SITE.online.idHexLength / 2);
  const upgrade = { Upgrade: "websocket" };
  for (const size of ["7", "0", "-5", "5x", "abc", "99999", ""]) {
    const res = await request.get(`${SITE.online.path}${id}?${SITE.online.sizeParam}=${size}`, { headers: upgrade });
    expect(res.status(), `size=${size}`).toBe(400);
  }
  const plain = await request.get(`${SITE.online.path}${id}?${SITE.online.sizeParam}=${BOARD_SIZES[0]}`);
  expect(plain.status()).toBe(426); // a configured size is not refused for its size: this page just isn't a WebSocket
});

test(`a game on the ${TIE_SIZE} by ${TIE_SIZE} dots board can end in a tie, with its own wording and a rematch the other player starts`, async ({ page }) => {
  await freshMenu(page);
  await page.getByTestId(`size-${TIE_SIZE}`).check();
  await page.getByTestId("mode-phone").click();
  for (const line of TIE_MOVES) await tapLine(page, TIE_SIZE, line);
  await expect(page.getByTestId("result")).toHaveText(say("tie", { won: boxCount(TIE_SIZE) / 2 }));
  await expect(page.getByTestId("result")).not.toContainText(/wins/);
  await expect(page.getByTestId("note")).toHaveText(say("playAgainNoteTie", { player: PLAYERS[1]!.label }));
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.getByTestId("play-again").click();
  await expect(page.getByTestId("status")).toHaveText(say("turn", { player: PLAYERS[1]!.label }));
});
