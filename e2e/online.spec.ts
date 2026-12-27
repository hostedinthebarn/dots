import { expect, test, type Browser, type Page } from "@playwright/test";
import { PLAYERS, say } from "./site";

// Two phones, two browser contexts, one game on the real Worker and Durable Object under `wrangler dev`.

async function phone(browser: Browser): Promise<Page> {
  const context = await browser.newContext({ viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  await page.goto("/");
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  return page;
}

test("two players join one game from a shared link and take turns", async ({ browser }) => {
  const host = await phone(browser);
  await host.getByTestId("mode-online").click();
  await expect(host.getByTestId("status")).toHaveText(say("waitingPlayer"));
  await expect(host.getByTestId("share")).toBeVisible();

  const link = await host.getByTestId("share-link").getAttribute("href");
  expect(link).toMatch(/\?game=[0-9a-f]{32}$/);
  await expect(host.getByTestId("qr").locator("svg")).toBeVisible();

  const guest = await phone(browser);
  await guest.goto(link!);
  await expect(guest.getByTestId("note")).toHaveText(say("youAre", { player: PLAYERS[1]!.label }));

  // Player 1 is on the board, so the host's status moves on from waiting, and the guest's line is seen by both.
  await expect(host.getByTestId("status")).toHaveText(say("turn", { player: PLAYERS[0]!.label }));
  await expect(host.getByTestId("share")).toBeHidden();

  await host.getByTestId("board").focus();
  await host.keyboard.press("Enter");
  await expect(host.locator(".line.p1")).toHaveCount(1);
  await expect(guest.locator(".line.p1")).toHaveCount(1);
  await expect(guest.getByTestId("status")).toHaveText(say("turn", { player: PLAYERS[1]!.label }));

  // A spectator sees the game but cannot draw.
  const watcher = await phone(browser);
  await watcher.goto(link!);
  await expect(watcher.getByTestId("status")).toHaveText(say("watching"));
  await expect(watcher.locator(".line.p1")).toHaveCount(1);
});

test("a reload takes the same seat back, from this browser's saved token", async ({ browser }) => {
  const host = await phone(browser);
  await host.getByTestId("mode-online").click();
  await expect(host.getByTestId("share-link")).toHaveAttribute("href", /\?game=/);
  const link = await host.getByTestId("share-link").getAttribute("href");
  await host.reload();
  expect(host.url()).toBe(link);
  await expect(host.getByTestId("note")).toHaveText(say("youAre", { player: PLAYERS[0]!.label }));
});

test("leaving an online game returns to the menu", async ({ browser }) => {
  const host = await phone(browser);
  await host.getByTestId("mode-online").click();
  await host.getByTestId("change-game").click();
  await expect(host.getByTestId("menu")).toBeVisible();
  await expect(host.getByTestId("mode-online")).toBeVisible();
  expect(new URL(host.url()).search).toBe("");
});
