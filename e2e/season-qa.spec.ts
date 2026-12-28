import { expect, test, type Page } from "@playwright/test";
import { serveFixtures } from "./data.ts";

// The findings of docs/qa/2026-12-28-M1.md that show on the page. Each of these failed before its fix.

const card = (page: Page, title: string) => page.locator("section").filter({ has: page.getByRole("heading", { level: 2, name: new RegExp(`^${title}`) }) });
type File = { dates: string[]; metrics: Record<string, Record<string, { availability: { lastDate: string }; teams: Record<string, (number | null)[]> }>> };

test.beforeEach(async ({ page }) => {
  page.on("pageerror", (err) => {
    throw err;
  });
});

test("the numbers beside the names are the newest, of a named day, and old ones come last with theirs (QA-M1-2, 12)", async ({ page }) => {
  let newest = "";
  await serveFixtures(page, (path, json) => {
    const file = json as File;
    if (!/2026\/series/.test(path)) return json;
    const teams = file.metrics.superBowl!.polymarket!.teams;
    newest = file.dates.at(-1)!;
    teams.KC![file.dates.length - 1] = 0.777; // the daily file only: the weekly chart does not have it
    teams.BUF![file.dates.length - 1] = null; // no longer quoted
    return file;
  });
  await page.goto("./#/season?season=2026");
  const c = card(page, "Win the Super Bowl");
  await c.getByRole("tab", { name: "Polymarket" }).click();
  const chips = c.getByRole("group", { name: /Tap to isolate/ }).getByRole("button");
  await expect(chips.first()).toHaveText("KC78%");
  await expect(chips.last()).toHaveText(/^BUF.*[A-Z][a-z]{2} \d+$/);
  const day = new Date(`${newest}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
  await expect(c.getByText(new RegExp(`^Latest numbers, ${day}; one with a date`))).toBeVisible();
});

test("comparing sources colors and names every one of them (QA-M1-4)", async ({ page }) => {
  // The fixture is from before every source was there; the rule that turned lines grey starts at seven.
  await serveFixtures(page, (path, json) => {
    const sb = (json as File).metrics?.superBowl;
    if (/2026\/(series|weekly)/.test(path)) for (const id of ["draftkings", "polymarket", "kalshi", "bovada"]) sb![id] ??= structuredClone(sb!.hub!);
    return json;
  });
  await page.goto("./#/season?season=2026");
  const c = card(page, "Win the Super Bowl");
  await c.getByRole("button", { name: /^KC/ }).click();
  await c.getByRole("button", { name: "Compare sources" }).click();
  const lines = c.locator("svg g[data-line]");
  await expect(lines).toHaveCount(7);
  await expect(c.locator("svg g[data-lit=true]")).toHaveCount(7);
  for (const name of ["Hub Model", "Bovada", "Kalshi", "DraftKings"]) await expect(c.locator("svg text", { hasText: name })).toHaveCount(1);
});

test("a chart nobody chose a source for does not open on a stale one (QA-M1-5)", async ({ page }) => {
  await serveFixtures(page, (path, json) => {
    if (/2026\/(series|weekly)/.test(path)) (json as File).metrics.superBowl!.consensus!.availability.lastDate = "2026-09-20";
    return json;
  });
  await page.goto("./#/season?season=2026");
  await expect(card(page, "Win the Super Bowl").getByRole("tab", { selected: true })).toHaveAccessibleName("ESPN FPI");
});

test("isolating a low team keeps the other lines inside the plot (QA-M1-7)", async ({ page }) => {
  await serveFixtures(page);
  await page.goto("./#/season?season=2026");
  const c = card(page, "Win the Super Bowl");
  await c.getByRole("group", { name: /Tap to isolate/ }).getByRole("button").last().click();
  const compare = c.getByRole("button", { name: "Compare sources" });
  await compare.scrollIntoViewIfNeeded();
  // Every point of the button belongs to it, and the plot clips what it draws.
  expect(
    await compare.evaluate((b) => {
      const r = b.getBoundingClientRect();
      for (let x = r.left + 9; x < r.right - 9; x += 2) for (let y = r.top + 4; y < r.bottom - 4; y += 2) if (document.elementFromPoint(x, y) !== b) return `${x},${y}`;
      return "whole";
    }),
  ).toBe("whole");
  const clip = await c.locator("svg g[clip-path]").evaluate((g) => {
    const id = /#([^)"]+)/.exec(g.getAttribute("clip-path")!)![1]!;
    return { height: Number(document.getElementById(id)!.querySelector("rect")!.getAttribute("height")), lines: g.querySelectorAll("g[data-line]").length };
  });
  expect(clip.lines).toBe(32);
  expect(clip.height).toBeLessThan(300);
});

test("a tapped reading can be put away, and the source tabs work with the arrow keys (QA-M1-15)", async ({ page }, info) => {
  await serveFixtures(page);
  await page.goto("./#/season?season=2026");
  const c = card(page, "Win the Super Bowl");
  if (info.project.use.hasTouch) {
    const plot = c.locator('svg rect[fill="transparent"]');
    const reading = c.getByRole("status");
    const at = { position: { x: 120, y: 90 } };
    await plot.tap(at);
    await expect(reading).toBeVisible();
    await plot.tap(at);
    await expect(reading).toHaveCount(0);
    await plot.tap(at);
    await page.getByRole("heading", { level: 1 }).tap();
    await expect(reading).toHaveCount(0);
    await plot.tap(at);
    await page.keyboard.press("Escape");
    await expect(reading).toHaveCount(0);
  }
  await c.getByRole("tab", { selected: true }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(c.getByRole("tab", { selected: true })).toHaveAccessibleName("ESPN FPI");
  await expect(c.getByRole("tab", { selected: true })).toBeFocused();
  await page.keyboard.press("Home");
  await expect(c.getByRole("tab", { selected: true })).toHaveAccessibleName("Consensus");
  const chips = c.getByRole("group", { name: /Tap to isolate/ }).getByRole("button");
  await chips.nth(3).click();
  await c.getByRole("button", { name: "Show all" }).click();
  await expect(chips.first()).toBeFocused();
});

test("standings fit, keep the team in view on a phone, and open without the odds file (QA-M1-8, 14, 16)", async ({ page }, info) => {
  await serveFixtures(page);
  await page.route(/season\/2026\/series\.json/, (r) => r.abort());
  await page.goto("./#/season/standings?season=2026");
  await expect(page.locator("tr[data-team]")).toHaveCount(32);
  await expect(page.getByRole("group", { name: "Season view" })).toBeVisible();
  await expect(page.getByText(/could not be loaded/)).toHaveCount(0);
  const boxes = page.locator("table").locator("..");
  if (info.project.name.startsWith("desktop")) {
    for (const width of [1024, 1280, 1440]) {
      await page.setViewportSize({ width, height: 800 });
      await expect.poll(() => boxes.evaluateAll((b) => b.map((x) => x.scrollWidth - x.clientWidth))).toEqual([0, 0]);
    }
  } else {
    const row = page.locator("tr[data-team]").first().getByRole("rowheader");
    const before = (await row.boundingBox())!.x;
    await boxes.first().evaluate((b) => (b.scrollLeft = 200));
    await expect.poll(async () => Math.abs((await row.boundingBox())!.x - before)).toBeLessThan(2);
    await page.setViewportSize({ width: 320, height: 700 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  }
  await page.getByRole("button", { name: "Outlook" }).click();
  await expect(page.getByText("Season numbers could not be loaded")).toBeVisible();
});
