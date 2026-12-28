import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { serveFixtures } from "./data.ts";

// M2-8: a finished 2025 game (ARI 20 at NO 13, week 1) found through the slate's season
// and week choice, with nflverse's official EPA from the committed official file in
// place of the estimate, and the label saying so. ESPN is answered from real recorded
// responses; the official file is the pipeline's own output (pipeline/live-model/official.ts).

const fixture = (name: string) => readFileSync(join(import.meta.dirname, "../app/src/lib/espn/fixtures", name), "utf8");
const SUMMARY = fixture("summary-401772718.json");
const WEEK_1 = fixture("scoreboard-2025-2-1.json");
const THIS_WEEK = fixture("scoreboard-2026-11-16.json");
const official = JSON.parse(readFileSync(join(import.meta.dirname, "fixtures/data/live/official/2025/401772718.json"), "utf8")) as { plays: unknown[][] };

interface Seen {
  scoreboards: string[];
  official: string[];
}

async function open(page: Page, hash: string): Promise<Seen> {
  const seen: Seen = { scoreboards: [], official: [] };
  page.on("pageerror", (err) => {
    throw err;
  });
  page.on("request", (r) => {
    if (r.url().includes("/data/live/official/")) seen.official.push(r.url());
  });
  await serveFixtures(page);
  await page.route(/site\.api\.espn\.com/, (route) => {
    const url = new URL(route.request().url());
    const json = (body: string) => route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body });
    if (url.pathname.endsWith("/scoreboard")) {
      seen.scoreboards.push(url.search);
      if (url.search === "") return json(THIS_WEEK);
      if (url.search === "?dates=2025&seasontype=2&week=1") return json(WEEK_1);
      return json('{"events":[]}');
    }
    if (url.pathname.endsWith("/summary") && url.searchParams.get("event") === "401772718") return json(SUMMARY);
    return route.abort();
  });
  await page.goto(`./#/live${hash}`);
  return seen;
}

test("a 2025 game found by season and week shows nflverse's official EPA and says so", async ({ page }) => {
  const seen = await open(page, "");
  await expect(page.getByRole("heading", { name: "Live · Week 10" })).toBeVisible();
  const picker = page.getByTestId("week-picker");
  await picker.getByLabel("Season").selectOption("2025");
  await picker.getByLabel("Week").selectOption("1");
  await expect(page).toHaveURL(/season=2025&week=1/);
  await expect(page.getByRole("heading", { name: "2025 · Week 1" })).toBeVisible();
  // The heading changes a moment before the request goes out.
  await expect.poll(() => seen.scoreboards).toContain("?dates=2025&seasontype=2&week=1");
  const tile = page.locator('[data-group="final"] [data-game="401772718"]');
  await expect(page.locator('[data-group="final"] [data-game]')).toHaveCount(16);
  await expect(tile.locator('[data-winner="true"]')).toContainText("ARI");
  // Nothing is fetched for nflverse until a game is open and final.
  expect(seen.official).toEqual([]);

  await tile.click();
  await expect(page).toHaveURL(/#\/live\/game\/401772718\?season=2025&week=1/);
  await expect(page.getByTestId("score")).toHaveAttribute("data-state", "final");
  await expect(page.getByTestId("scoreline")).toHaveText("20–13");
  const label = page.getByTestId("epa-source").first();
  await expect(label).toHaveAttribute("data-source", "official");
  await expect(label.locator("[data-explain]")).toHaveText("EPA official (nflverse)");
  await expect(page.getByText("Win probability (nflverse)")).toBeVisible();
  expect(seen.official).toEqual([expect.stringMatching(/\/data\/live\/official\/2025\/401772718\.json$/)]);

  // The plays carry nflverse's own values: Murray to McBride at 14:18 of the first quarter is +0.903 in the file.
  const row = official.plays.find((p) => p[0] === 1 && p[1] === "14:18")!;
  expect(row[5]).toBe(0.903);
  await page.getByRole("button", { name: /Show all \d+ plays/ }).click();
  const play = page.locator("[data-play]").filter({ hasText: "Q1 14:18" });
  await expect(play.locator("[data-epa]")).toHaveAttribute("data-epa", "0.903");
  await expect(play.locator("[data-epa]")).toHaveAttribute("title", "Official EPA (nflverse)");
  await expect(page.getByTestId("plays").locator("..")).toContainText("(official) ·");

  // The label explains which EPA is shown.
  await label.locator("[data-explain]").click();
  const pop = page.getByRole("dialog", { name: "EPA: official (nflverse)" });
  await expect(pop).toBeVisible();
  await expect(pop).toContainText(/\d+ of \d+ passes and runs got their official EPA/);
  await pop.getByRole("button", { name: "Close" }).click();

  // The box score credits players by nflverse's names.
  await expect(page.getByTestId("box")).toContainText("nflverse's official EPA");

  // Back to the week chosen, then to this week.
  await page.getByRole("link", { name: "← All games" }).click();
  await expect(page.getByRole("heading", { name: "2025 · Week 1" })).toBeVisible();
  await page.getByRole("button", { name: "This week" }).click();
  await expect(page.getByRole("heading", { name: "Live · Week 10" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("while the game is not over for the viewer, the official file is not even asked for", async ({ page }) => {
  const seen = await open(page, "/game/401772718?replay=401772718&speed=60&from=1800");
  await expect(page.locator("[data-play]").first()).toBeVisible();
  await expect(page.getByTestId("score")).toHaveAttribute("data-state", "in");
  await expect(page.getByTestId("epa-source").first().locator("[data-explain]")).toHaveText("EPA estimated");
  await expect(page.getByText("Win probability (ESPN)")).toBeVisible();
  await page.waitForTimeout(1500);
  expect(seen.official).toEqual([]);
});

test("a replay that reaches the final whistle switches to the official numbers", async ({ page }) => {
  const seen = await open(page, "/game/401772718?replay=401772718&speed=100000");
  await expect(page.getByTestId("score")).toHaveAttribute("data-state", "final");
  await expect(page.getByTestId("epa-source").first()).toHaveAttribute("data-source", "official");
  expect(seen.official).toHaveLength(1);
});

test("a final game with no official file yet keeps the estimate and says when that changes", async ({ page }) => {
  await open(page, "?season=2025&week=1");
  await expect(page.getByRole("heading", { name: "2025 · Week 1" })).toBeVisible();
  // The same game, with nflverse's file not published: a 404, as on Pages.
  await page.route(/\/data\/live\/official\//, (route) => route.fulfill({ status: 404, body: "not found" }));
  await page.locator('[data-game="401772718"]').click();
  await expect(page.getByTestId("score")).toHaveAttribute("data-state", "final");
  const label = page.getByTestId("epa-source").first();
  await expect(label.locator("[data-explain]")).toHaveText("EPA estimated");
  await expect(page.getByText("Win probability (ESPN)")).toBeVisible();
  await label.locator("[data-explain]").click();
  await expect(page.getByRole("dialog", { name: "Why “estimated”" })).toContainText("Once nflverse publishes this game's play-by-play");
});
