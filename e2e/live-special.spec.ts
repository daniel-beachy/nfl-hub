import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { serveFixtures } from "./data.ts";

// Games that are not an ordinary four quarters: a 40-40 overtime tie (GB at DAL, 2025
// week 4, the real recording) and a slate with a cancelled and a postponed game (made up,
// in the shape ESPN used for Buffalo at Cincinnati in 2022 week 17).

const FINALS: Record<string, string> = Object.fromEntries(["401772921", "401772873"].map((id) => [id, readFileSync(join(import.meta.dirname, `../app/src/lib/espn/fixtures/summary-${id}.json`), "utf8")]));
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
    const final = FINALS[url.searchParams.get("event") ?? ""];
    if (final) return json(final);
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
  // The chart's readout at its very end (the plot stops 12 px short of the edge).
  const chart = page.getByTestId("wp-chart");
  const box = (await chart.boundingBox())!;
  await chart.click({ position: { x: box.width - 13, y: box.height / 2 } });
  await expect(page.locator("[role=status]").filter({ hasText: "a tie" })).toContainText(/^OT /);
  // Every explainer's example too: they quote the biggest plays with their time.
  for (const name of ["Win probability", "Explosive plays"]) {
    await page.getByRole("button", { name }).first().click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await expect(page.locator("body")).not.toContainText("Q5");
    await page.getByRole("dialog").getByRole("button", { name: "Close" }).click();
  }
  await expect(page.locator("body")).not.toContainText("Q5");
});

test("a finished game says who won and how, and never a chance to win", async ({ page }) => {
  // JAX 30 at LV 29 in overtime. nflverse's last number is 49%, from before LV's failed two-point pass.
  await open(page, "/game/401772873");
  const score = page.getByTestId("score");
  await expect(score).toHaveAttribute("data-state", "final");
  await expect(page.getByTestId("epa-source").first()).toHaveAttribute("data-source", "official");
  const story = page.getByTestId("story");
  await expect(page.getByRole("heading", { name: "How it was won" })).toBeVisible();
  await expect(story).toContainText("The Jaguars won by 1 in overtime.");
  await expect(story.getByTestId("swings").locator("li")).toHaveCount(3);
  await expect(page.locator("[data-swing]")).toHaveCount(3);
  await expect(page.getByRole("img", { name: "Win probability chart, ending with JAX winning" })).toBeVisible();
  // No bar in the header with a percentage for a game that is over.
  await expect(page.locator("main [data-wp]")).toHaveCount(0);
  const chart = page.getByTestId("wp-chart");
  const box = (await chart.boundingBox())!;
  await chart.click({ position: { x: box.width - 13, y: box.height / 2 } });
  await expect(page.locator("[role=status]").filter({ hasText: "JAX won" })).toBeVisible();
});

test("a tie ends level", async ({ page }) => {
  await open(page, "/game/401772921");
  await expect(page.getByRole("heading", { name: "How it ended level" })).toBeVisible();
  await expect(page.getByTestId("story")).toContainText("Nobody won: 40–40 after overtime.");
  await expect(page.getByRole("img", { name: "Win probability chart, ending level" })).toBeVisible();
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
