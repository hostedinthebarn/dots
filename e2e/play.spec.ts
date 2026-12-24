import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { GAP, segment, viewSize } from "../src/client/geometry";
import { BOARD_DOTS, BOT, COPY, PLAYERS, SITE, say } from "./site";
import { boxLines, lineCount } from "../src/shared/rules";

const board = (page: Page) => page.getByTestId("board");

/** Tap the middle of a line, as a thumb would. */
async function tapLine(page: Page, line: number): Promise<void> {
  const box = (await board(page).boundingBox())!;
  const s = segment(BOARD_DOTS, line);
  const scale = box.width / viewSize(BOARD_DOTS);
  await page.mouse.click(box.x + ((s.x1 + s.x2) / 2) * scale, box.y + ((s.y1 + s.y2) / 2) * scale);
}

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.getByTestId("mode-phone").click();
});

test("shows the game and the footer link from config", async ({ page }) => {
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(COPY.title!);
  const link = page.getByRole("link", { name: SITE.footer.text });
  await expect(link).toHaveAttribute("href", SITE.footer.url);
  await expect(page.getByTestId("status")).toHaveText(say("turn", { player: PLAYERS[0]!.label }));
  await expect(page.locator(".dot")).toHaveCount(BOARD_DOTS * BOARD_DOTS);
});

test("the board is big enough to tap: dots at least 44px apart on a 360px phone", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  const box = (await board(page).boundingBox())!;
  const gap = (box.width / viewSize(BOARD_DOTS)) * GAP;
  expect(gap).toBeGreaterThanOrEqual(44);
});

test("two people take turns by tapping, and a closed box earns another turn", async ({ page }) => {
  const [top, bottom, left, right] = boxLines(BOARD_DOTS, 0);
  await tapLine(page, top!);
  await expect(page.getByTestId("status")).toHaveText(say("turn", { player: PLAYERS[1]!.label }));
  await tapLine(page, bottom!);
  await tapLine(page, left!);
  await tapLine(page, right!);
  await expect(page.getByTestId("score-2")).toHaveText("1");
  await expect(page.getByTestId("status")).toHaveText(say("turnAgain", { player: PLAYERS[1]!.label }));
  await expect(page.locator(".box.p2")).toHaveCount(1);
});

test("keyboard: arrows move the cursor, Enter draws, and it is announced", async ({ page }) => {
  await board(page).focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByTestId("announce")).not.toHaveText("");
  await page.keyboard.press("Enter");
  await expect(page.locator(".line.p1")).toHaveCount(1);
  await expect(page.getByTestId("announce")).toContainText(PLAYERS[0]!.label);
});

test("the game survives a reload", async ({ page }) => {
  await tapLine(page, 0);
  await tapLine(page, 1);
  await page.reload();
  await expect(page.getByTestId("menu")).toBeHidden();
  await expect(page.locator(".line.p1, .line.p2")).toHaveCount(2);
  await expect(page.getByTestId("status")).toHaveText(say("turn", { player: PLAYERS[0]!.label }));
});

test("a whole game can be played, and the loser starts the next one", async ({ page }) => {
  for (let line = 0; line < lineCount(BOARD_DOTS); line++) await tapLine(page, line);
  await expect(page.getByTestId("result")).not.toHaveText("");
  await expect(page.getByTestId("play-again")).toBeVisible();
  const p1 = Number(await page.getByTestId("score-1").textContent());
  const p2 = Number(await page.getByTestId("score-2").textContent());
  expect(p1 + p2).toBe(49);
  expect(p1).not.toBe(p2);
  await page.getByTestId("play-again").click();
  await expect(page.locator(".line.p1, .line.p2")).toHaveCount(0);
  const loser = p1 > p2 ? PLAYERS[1]! : PLAYERS[0]!;
  await expect(page.getByTestId("status")).toHaveText(say("turn", { player: loser.label }));
});

test("new game asks first when a game is in progress", async ({ page }) => {
  await tapLine(page, 0);
  page.once("dialog", (d) => d.dismiss());
  await page.getByTestId("new-game").click();
  await expect(page.locator(".line.p1")).toHaveCount(1);
  page.once("dialog", (d) => d.accept());
  await page.getByTestId("new-game").click();
  await expect(page.locator(".line.p1")).toHaveCount(0);
});

test("no accessibility violations, at the start and mid-game", async ({ page }) => {
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await tapLine(page, 0);
  await board(page).focus();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});

test("a tapped line keeps its player's colour, not the keyboard cursor's", async ({ page }) => {
  await tapLine(page, 0);
  await expect(page.locator('.line[data-line="0"]')).toHaveClass(/\bp1\b/);
  await expect(page.locator(".line.cursor")).toHaveCount(0);
  const stroke = await page.locator('.line[data-line="0"]').evaluate((el) => getComputedStyle(el).stroke);
  const p1 = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--p1").trim());
  const probe = await page.evaluate((c) => { const d = document.createElement("div"); d.style.color = c; document.body.append(d); const v = getComputedStyle(d).color; d.remove(); return v; }, p1);
  expect(stroke).toBe(probe);
});

test("the deploy has no source files reachable", async ({ page }) => {
  for (const path of ["/package.json", "/wrangler.jsonc", "/src/shared/rules.ts", "/config/site.json", "/.git/config", "/app.js.map"]) {
    const res = await page.request.get(path);
    expect(res.status(), path).toBe(404);
  }
});

test.describe("against the computer", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/");
    await page.evaluate(() => localStorage.clear());
    await page.reload();
  });

  test("the start screen offers every level and the two-player game", async ({ page }) => {
    await expect(page.getByTestId("menu")).toBeVisible();
    for (const level of BOT.levels) await expect(page.getByTestId(`level-${level.id}`)).toHaveText(level.label);
    await expect(page.getByTestId("mode-phone")).toBeVisible();
  });

  test("the computer answers a tap, announces its move, and the game survives a reload", async ({ page }) => {
    await page.getByTestId("level-hard").click();
    await tapLine(page, 0);
    await expect(page.getByTestId("status")).toHaveText(say("computerThinking"));
    await expect(page.locator(".line.p2")).toHaveCount(1, { timeout: 10_000 });
    await expect(page.getByTestId("announce")).toContainText(COPY.computerName!);
    await expect(page.getByTestId("status")).toHaveText(say("turn", { player: COPY.youName! }));
    await page.reload();
    await expect(page.getByTestId("menu")).toBeHidden();
    await expect(page.locator(".line.p1")).toHaveCount(1);
    await expect(page.locator(".line.p2")).toHaveCount(1);
  });

  test("taps are ignored while the computer thinks, and it can be left", async ({ page }) => {
    await page.getByTestId("level-easy").click();
    await tapLine(page, 0);
    await tapLine(page, 1);
    await expect(page.locator(".line.p1")).toHaveCount(1);
    await expect(page.locator(".line.p2")).toHaveCount(1, { timeout: 10_000 });
    page.once("dialog", (d) => d.accept());
    await page.getByTestId("change-game").click();
    await expect(page.getByTestId("menu")).toBeVisible();
  });

  test("no accessibility violations on the start screen and mid-game", async ({ page }) => {
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    await page.getByTestId("level-medium").click();
    await tapLine(page, 0);
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  });
});
