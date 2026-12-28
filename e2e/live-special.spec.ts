import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { serveFixtures } from "./data.ts";

// Games that are not an ordinary four quarters: a 40-40 overtime tie (GB at DAL, 2025
// week 4, the real recording) and a slate with a cancelled and a postponed game (made up,
// in the shape ESPN used for Buffalo at Cincinnati in 2022 week 17).

const OVERTIME = readFileSync(join(import.meta.dirname, "../app/src/lib/espn/fixtures/summary-401772921.json"), "utf8");
const game = (id: string, home: string, away: string, word: string) => ({
  id,
  date: "2026-11-15T18:00Z",
  competitions: [
    {
      date: "2026-11-15T18:00Z",
      competitors: [
        { homeAway: "home", team: { id: home }, score: "0" },
        { homeAway: "away", team: { id: away }, score: "0" },
      ],
      status: { displayClock: "0:00", period: 0, type: { state: "post", shortDetail: word } },
    },
  ],
});
const CALLED_OFF = [game("901", "4", "2", "Canceled"), game("902", "12", "13", "Postponed")];

async function open(page: Page, hash: string) {
  page.on("pageerror", (err) => {
    throw err;
  });
  await serveFixtures(page);
  await page.route(/site\.api\.espn\.com/, (route) => {
    const url = new URL(route.request().url());
    const json = (body: unknown) => route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: typeof body === "string" ? body : JSON.stringify(body) });
    if (url.pathname.endsWith("/scoreboard")) return json({ season: { year: 2026, type: 2 }, week: { number: 10 }, events: CALLED_OFF });
    if (url.searchParams.get("event") === "401772921") return json(OVERTIME);
    const g = CALLED_OFF.find((x) => x.id === url.searchParams.get("event"));
    return g ? json({ header: { id: g.id, competitions: g.competitions } }) : route.abort();
  });
  await page.goto(`./#/live${hash}`);
}

test("overtime is called OT everywhere on the page", async ({ page }) => {
  await open(page, "/game/401772921");
  await expect(page.getByTestId("scoreline")).toHaveText("40–40");
  await page.getByRole("button", { name: /Show all \d+ plays/ }).click();
  await expect(page.getByTestId("plays")).toContainText("OT 10:00");
  // The chart's readout, on the last play.
  const chart = page.getByTestId("wp-chart");
  const box = (await chart.boundingBox())!;
  await chart.click({ position: { x: box.width - 16, y: box.height / 2 } });
  await expect(page.locator("[role=status]").filter({ hasText: "to win" })).toContainText(/^OT /);
  // Every explainer's example too: they quote the biggest plays with their time.
  for (const name of ["biggest swings", "Explosive plays"]) {
    await page.getByRole("button", { name }).first().click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await expect(page.locator("body")).not.toContainText("Q5");
    await page.getByRole("dialog").getByRole("button", { name: "Close" }).click();
  }
  await expect(page.locator("body")).not.toContainText("Q5");
});

test("a cancelled and a postponed game show ESPN's word, no score, and are not finals", async ({ page }) => {
  await open(page, "");
  const off = page.locator('[data-group="off"]');
  await expect(off.locator("[data-game]")).toHaveCount(2);
  await expect(page.locator('[data-group="final"]')).toHaveCount(0);
  await expect(off.locator('[data-game="901"]')).toContainText("Canceled");
  await expect(off.locator('[data-game="902"]')).toContainText("Postponed");
  await expect(off).not.toContainText(/Final|\b0\b/);
  await off.locator('[data-game="901"]').click();
  await expect(page.getByTestId("score")).toContainText("Canceled");
  await expect(page.getByTestId("scoreline")).toHaveText("–");
  await expect(page).toHaveTitle("BUF at CIN · Canceled · NFL Hub");
  await expect(page.locator("main")).not.toContainText("Final");
});
