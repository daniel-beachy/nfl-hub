import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { METRIC_BY_ID, type MetricId, type PlayerLeaders } from "../shared/players.ts";
import { formatMetric } from "../app/src/lib/metrics.ts";
import { serveFixtures } from "./data.ts";

// The player page on real files: its numbers are those of the leaders table, what a player
// does not have is not there, and the address holds everything chosen.

const leaders = JSON.parse(readFileSync(join(import.meta.dirname, "fixtures/data/players/2025/leaders.json"), "utf8")) as PlayerLeaders;
const WHO = { QB: ["00-0026498", "Matthew Stafford"], RB: ["00-0036223", "Jonathan Taylor"], WR: ["00-0039075", "Puka Nacua"], TE: ["00-0030506", "Travis Kelce"] } as const;

const card = (page: Page) => page.locator("section").filter({ has: page.getByRole("heading", { name: "On the field" }) });
const summary = (page: Page) => card(page).locator("p[role=status]").first();
const open = async (page: Page, id: string, query = "season=2025") => {
  await page.goto(`./#/players/${id}?${query}`);
  await expect(card(page).getByRole("figure")).toBeVisible();
};

test.beforeEach(async ({ page }) => {
  page.on("pageerror", (err) => {
    throw err;
  });
  await page.route(/static\.www\.nfl\.com/, (r) => r.abort());
  await serveFixtures(page);
});

for (const [group, [id, name]] of Object.entries(WHO)) {
  test(`${group}: every number on the page is the one in the leaders table`, async ({ page }) => {
    await open(page, id);
    await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
    await page.getByText("Every number").click();
    const row = leaders.reg.rows.find((r) => r.id === id)!;
    const shown = await page.locator("[data-metric]").evaluateAll((els) => els.map((e) => [e.getAttribute("data-metric")!, e.querySelector("dd b")!.textContent] as const));
    expect(shown.length).toBeGreaterThan(30);
    for (const [metric, text] of shown) expect(text, metric).toBe(formatMetric(metric as MetricId, row.metrics[metric as MetricId]!));
    // The full list has each metric he has, and none that he does not.
    expect(new Set(shown.map(([m]) => m))).toEqual(new Set(Object.keys(row.metrics)));
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  });
}

test("the field's totals follow its filters, and a link opens the same plays", async ({ page }) => {
  await open(page, WHO.QB[0]);
  const row = leaders.reg.rows.find((r) => r.id === WHO.QB[0])!.metrics;
  await expect(summary(page)).toContainText(`${row.passYards!.toLocaleString("en-US")} yards · ${row.passTd} TD · ${row.interceptions} INT`);
  const all = await summary(page).innerText();
  await expect(card(page).getByRole("group", { name: "Against the league" })).toBeVisible();

  await card(page).getByLabel("Down").selectOption("late");
  await card(page).getByLabel("Where").selectOption("20");
  await card(page).getByLabel("From").selectOption({ index: 2 });
  await card(page).getByRole("button", { name: "Side" }).click();
  await expect(page).toHaveURL(/down=late&near=20&from=3&view=side/);
  const some = await summary(page).innerText();
  expect(parseInt(some)).toBeLessThan(parseInt(all) / 5);
  // League numbers cover every play, so there is nothing fair to compare with.
  await expect(card(page).getByRole("group", { name: "Against the league" })).toHaveCount(0);

  await page.reload();
  await expect(summary(page)).toHaveText(some);
  await expect(card(page).getByRole("button", { name: "Side" })).toHaveAttribute("aria-pressed", "true");
  await card(page).getByRole("button", { name: "Clear filters" }).click();
  await expect(summary(page)).toHaveText(all);
  await expect(page).not.toHaveURL(/down|near|from/);
});

test("the last view chosen is remembered, and an address that names one wins", async ({ page }) => {
  await open(page, WHO.QB[0]);
  await card(page).getByRole("button", { name: "Overhead" }).click();
  await open(page, WHO.WR[0]); // a receiver's targets are always seen from the side
  await expect(card(page).getByRole("group", { name: "View" })).toHaveCount(0);
  await open(page, WHO.QB[0]);
  await expect(card(page).getByRole("button", { name: "Overhead" })).toHaveAttribute("aria-pressed", "true");
  await open(page, WHO.QB[0], "season=2025&view=broadcast");
  await expect(card(page).getByRole("button", { name: "Broadcast" })).toHaveAttribute("aria-pressed", "true");
});

test("playoffs are apart from the regular season, without bars, and in the address", async ({ page }) => {
  await open(page, WHO.QB[0]);
  await page.getByRole("button", { name: "Playoffs" }).click();
  await expect(page).toHaveURL(/type=post/);
  const post = leaders.post!.rows.find((r) => r.id === WHO.QB[0])!.metrics;
  const yards = page.getByRole("region", { name: "Headline numbers" }).locator("dl").first().locator("[data-metric=passYards]");
  await expect(yards.locator("b")).toHaveText(formatMetric("passYards", post.passYards!));
  await expect(yards).not.toContainText("than");
  await expect(summary(page)).toContainText(`${post.passYards!.toLocaleString("en-US")} yards`);
  // Someone with no playoff games shows his regular season, and says so.
  await open(page, WHO.RB[0], "season=2025&type=post");
  await expect(page.getByText("No playoff games in 2025")).toBeVisible();
});

test("without Next Gen Stats and FTN their numbers are gone and the rest is there", async ({ page }) => {
  const gone = new Set(Object.values(METRIC_BY_ID).filter((m) => m.source === "ngs" || m.source === "ftn").map((m) => m.id));
  await serveFixtures(page, (path, json) => {
    if (!path.includes("/players/")) return json;
    const p = json as { reg: { metrics: object; percentiles: object } };
    const keep = (o: object) => Object.fromEntries(Object.entries(o).filter(([k]) => !gone.has(k)));
    return { ...p, reg: { ...p.reg, metrics: keep(p.reg.metrics), percentiles: keep(p.reg.percentiles) } };
  });
  await open(page, WHO.WR[0]);
  await page.getByText("Every number").click();
  await expect(page.locator("[data-metric=separation]")).toHaveCount(0);
  await expect(page.locator("[data-metric=recYards]")).toHaveCount(2);
});

test("a wrong address and a season without games say so", async ({ page }) => {
  await page.goto("./#/players/00-9999999");
  await expect(page.getByText("No such player")).toBeVisible();
  await page.goto(`./#/players/${WHO.QB[0]}?season=2021`);
  await expect(page.getByText("No games in 2021")).toBeVisible();
  await page.getByLabel("Season").selectOption("2025");
  await expect(card(page).getByRole("figure")).toBeVisible();
});
