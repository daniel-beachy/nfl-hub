import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import type { PlayerSeason } from "../shared/players.ts";
import { serveFixtures } from "./data.ts";

// The bugs of docs/bugs-found.md (Z1) that only show on the page. Each of these failed before its fix.

const STAFFORD = "00-0026498";
const TAYLOR = "00-0036223";
const NACUA = "00-0039075";
const card = (page: Page, title: string | RegExp) => page.locator("section").filter({ has: page.getByRole("heading", { name: title, exact: true }) });
const field = (page: Page) => card(page, "On the field");
const box = (page: Page, name: string) => field(page).getByRole("combobox", { name, exact: true }).locator("option:checked");

test.beforeEach(async ({ page }) => {
  page.on("pageerror", (err) => {
    throw err;
  });
  await page.route(/static\.www\.nfl\.com/, (r) => r.abort());
});

test("4: a share of players beaten counts nobody who is equal, and 0% is said in words", async ({ page }) => {
  await serveFixtures(page, (path, json) => {
    if (!path.endsWith(`players/${NACUA}.json`)) return json;
    const p = json as PlayerSeason;
    return { ...p, reg: { ...p.reg!, percentiles: { ...p.reg!.percentiles, recTd: 0 } } };
  });
  await page.goto(`./#/players/${NACUA}?season=2025`);
  await expect(page.locator('[data-metric="recTd"]').first()).toContainText("Better than nobody");
  await expect(page.getByText(/Bars compare with the qualified wide receivers of 2025 who have that number/)).toBeVisible();
});

test("6: a runner's yards after a lateral are explained", async ({ page }) => {
  await serveFixtures(page, (path, json) => {
    if (!path.endsWith(`players/${TAYLOR}.json`)) return json;
    const p = json as PlayerSeason;
    return { ...p, reg: { ...p.reg!, metrics: { ...p.reg!.metrics, rushYards: p.reg!.metrics.rushYards! + 12, rushTd: p.reg!.metrics.rushTd! + 1 } } };
  });
  await page.goto(`./#/players/${TAYLOR}?season=2025&plays=runs`);
  await expect(field(page).getByText(/12 more yards and 1 more touchdown than these runs/)).toBeVisible();
});

test("7: picking a week while the season plays stops it and shows that week", async ({ page }) => {
  await serveFixtures(page);
  await page.goto(`./#/players/${STAFFORD}?season=2025`);
  const trend = card(page, "Week by week");
  const show = trend.getByRole("button", { name: /^Show week \d+ on the field$/ });
  for (let i = 0; i < 5; i++) await trend.getByRole("button", { name: /next/i }).first().click();
  const week = /\d+/.exec((await show.textContent())!)![0];
  await field(page).getByRole("button", { name: /Play the season/ }).click();
  await expect(field(page).getByRole("button", { name: /Pause/ })).toBeVisible();
  await show.click();
  await expect(field(page).getByRole("button", { name: /Play the season/ })).toBeVisible();
  await page.waitForTimeout(1500); // two more weeks, had it gone on
  await expect(box(page, "From")).toContainText(`Week ${week}`);
  await expect(box(page, "To")).toContainText(`Week ${week}`);
  await expect(page).toHaveURL(new RegExp(`from=${week}&to=${week}`));
});

test("9: From alone, after his last week, is not shown with an earlier To", async ({ page }) => {
  await serveFixtures(page);
  await page.goto(`./#/players/${STAFFORD}?season=2025&from=20`);
  await expect(box(page, "From")).toHaveText("Week 20, no plays");
  await expect(box(page, "To")).toHaveText("Week 20, no plays");
});

test("10: a man shown as a receiver is still the one shown after changing to Runs", async ({ page, viewport }) => {
  test.skip(viewport!.width < 700, "the tables have no Show button on a phone");
  await serveFixtures(page);
  await page.goto("./#/players/team/IND?season=2025");
  const button = (title: string) => card(page, title).getByRole("button", { name: /Show only Jonathan Taylor's/ });
  await button("Receivers").click();
  await expect(button("Receivers")).toHaveAttribute("aria-pressed", "true");
  await field(page).getByRole("group", { name: "Plays" }).getByRole("button", { name: "Runs" }).click();
  await expect(box(page, "Player")).toContainText("Jonathan Taylor");
  await expect(button("Runners")).toHaveAttribute("aria-pressed", "true");
  await expect(button("Receivers")).toHaveAttribute("aria-pressed", "false");
  await button("Runners").click();
  await expect(box(page, "Player")).toHaveText("Everyone");
});

test("8 and 21: the Pro Bowl's week has no games, and a preseason week is called one", async ({ page }) => {
  await serveFixtures(page);
  const board = JSON.parse(readFileSync(join(import.meta.dirname, "../app/src/lib/espn/fixtures/scoreboard-2026-11-16.json"), "utf8")) as { events: { competitions: { competitors: { team: { id: string } }[] }[] }[] };
  const proBowl = structuredClone(board.events[0]!);
  proBowl.competitions[0]!.competitors.forEach((c, i) => (c.team.id = ["31", "32"][i]!));
  let answer: unknown = { ...board, season: { year: 2026, type: 3 }, week: { number: 4 }, events: [proBowl] };
  await page.route(/site\.api\.espn\.com/, (r) => r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(answer) }));
  await page.goto("./#/live");
  await expect(page.getByText("No games this week")).toBeVisible();
  await expect(page.getByText(/ESPN not responding/)).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Live · Pro Bowl week");
  answer = { ...board, season: { year: 2026, type: 1 }, week: { number: 2 } };
  await page.reload();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Live · Preseason Week 1");
});

test("18: the axis of a team with a tiny chance has a different label at every line", async ({ page }) => {
  await serveFixtures(page, (path, json) => {
    if (!/2026\/(series|weekly)/.test(path)) return json;
    const file = json as { metrics: Record<string, Record<string, { teams: Record<string, (number | null)[]> }>> };
    const teams = file.metrics.superBowl!["espn-fpi"]!.teams;
    teams.CLE = teams.CLE!.map((_, i) => (i % 2 ? 0.002 : 0.001));
    return file;
  });
  await page.goto("./#/season?season=2026");
  const c = card(page, /^Win the Super Bowl/);
  await c.getByRole("tab", { name: /FPI/ }).click();
  const all = c.getByRole("button", { name: /^(All|Show all) \d+/ });
  if (await all.count()) await all.click();
  await c.getByRole("group", { name: /Tap to isolate/ }).getByRole("button", { name: /^CLE/ }).click();
  const labels = (await c.locator('svg text[text-anchor="end"]').allTextContents()).filter((t) => t.endsWith("%"));
  expect(labels.length).toBeGreaterThan(2);
  expect(new Set(labels).size).toBe(labels.length);
});
