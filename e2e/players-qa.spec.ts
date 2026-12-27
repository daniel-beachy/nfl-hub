import { expect, test, type Page } from "@playwright/test";
import type { PlayerSeason, PlaysFile } from "../shared/players.ts";
import { serveFixtures, type Edit } from "./data.ts";

// What the QA pass of 2026-12-27 found on the Players pages (docs/qa/2026-12-27-M3.md), each
// with the number it has there. Every one of these failed before its fix.

const STAFFORD = "00-0026498";
const ALLEN = "00-0034857";
const NACUA = "00-0039075";
const KELCE = "00-0030506";
const MAHOMES = "00-0033873";
const TAYLOR = "00-0036223";

const card = (page: Page, title = "On the field") => page.locator("section").filter({ has: page.getByRole("heading", { name: title, exact: true }) });
const summary = (page: Page) => card(page).locator("p[role=status]").first();
const overflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
async function start(page: Page, address: string, edit?: Edit) {
  await page.route(/static\.www\.nfl\.com/, (r) => r.abort());
  await serveFixtures(page, edit);
  await page.goto(`./#/players${address}`);
}
/** One file answers with an error; the rest are the fixtures. */
const breaking = async (page: Page, path: RegExp, status = 500) => page.route(path, (r) => r.fulfill({ status, body: "" }));

test("QA-M3-3: an open table under a field scrolls in its own box", async ({ page }) => {
  await start(page, `/${NACUA}?season=2025`);
  await card(page).getByText("The numbers by zone").click();
  await expect(card(page).getByRole("columnheader", { name: "Zone" })).toBeVisible();
  expect(await overflow(page)).toBeLessThanOrEqual(0);
  await page.setViewportSize({ width: 1024, height: 800 });
  await page.goto(`./#/players/${STAFFORD}?season=2025&vs=${ALLEN}&view=overhead`);
  await expect(card(page).getByRole("figure")).toHaveCount(2);
  for (const t of await card(page).getByText("The numbers by zone").all()) await t.click();
  await expect(card(page).getByRole("columnheader", { name: "Zone" })).toHaveCount(2);
  expect(await overflow(page)).toBeLessThanOrEqual(0);
});

test("QA-M3-4: the headshot is asked for at the size it is drawn", async ({ page }) => {
  const asked = page.waitForRequest(/static\.www\.nfl\.com/);
  await start(page, `/${NACUA}?season=2025`);
  expect((await asked).url()).toContain("w_144");
});

test("QA-M3-5: a week without his plays is named in the boxes, not swapped for others", async ({ page }) => {
  await start(page, `/${NACUA}?season=2025&vs=${KELCE}`, (path, json) => {
    // Only Kelce has a play in week 8, as when it is the other man's bye.
    if (path.endsWith(`plays/${NACUA}.json`)) {
      const f = json as PlaysFile;
      return { ...f, games: f.games.map((g) => (g.week === 8 ? { ...g, week: 30 } : g)) };
    }
    return json;
  });
  await page.goto(`./#/players/${NACUA}?season=2025&from=8&to=8`);
  await expect(summary(page)).toHaveText("No targets");
  await expect(card(page).getByRole("combobox", { name: "From", exact: true }).locator("option:checked")).toHaveText("Week 8, no plays");
  await expect(card(page).getByRole("combobox", { name: "To", exact: true }).locator("option:checked")).toHaveText("Week 8, no plays");
  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(summary(page)).toContainText("targets");
  // The focus stays with the filters (QA-M3-15).
  expect(await page.evaluate(() => document.activeElement?.getAttribute("aria-label"))).toBe("Which plays");
});

test("QA-M3-6: a game with snaps and no statistic is a game with 0 yards, not a week off", async ({ page }) => {
  await start(page, `/${NACUA}?season=2025`, (path, json) => {
    if (!path.endsWith(`players/${NACUA}.json`)) return json;
    const p = json as PlayerSeason;
    return { ...p, weeks: p.weeks.map((w) => (w.week === 3 ? { ...w, metrics: { offenseSnaps: 4, snapShare: 0.05 } } : w)) };
  });
  const trend = card(page, "Week by week");
  await trend.getByText("The numbers by week").click();
  const row = trend.getByRole("row").filter({ has: page.getByRole("rowheader", { name: "3", exact: true }) });
  await expect(row).toContainText("0");
  await expect(row).toContainText("LA against");
  await expect(row).not.toContainText("No game");
});

test("QA-M3-7: comparing with the league explains its colors, and the choice is in the address", async ({ page }) => {
  await start(page, `/${STAFFORD}?season=2025&view=overhead`);
  const compare = page.getByRole("group", { name: "Against the league" });
  await expect(page.getByText("Better than the league")).toHaveCount(0);
  await compare.getByRole("button", { name: "EPA each" }).click();
  await expect(page.getByText("Better than the league")).toBeVisible();
  await expect(page.getByText(/fewer than 5 throws/)).toBeVisible();
  await page.reload();
  await expect(compare.getByRole("button", { name: "EPA each" })).toHaveAttribute("aria-pressed", "true");
  await compare.getByRole("button", { name: "How often" }).click();
  await expect(page.getByText(/more often than the league/)).toBeVisible();
});

test("QA-M3-8: a receiver's yards after a lateral are explained", async ({ page }) => {
  await start(page, `/${NACUA}?season=2025`);
  await expect(card(page).getByText(/after a lateral/)).toHaveCount(0);
  await page.unroute(/\/data\//);
  await serveFixtures(page, (path, json) => {
    if (!path.endsWith(`players/${NACUA}.json`)) return json;
    const p = json as PlayerSeason;
    return { ...p, reg: { ...p.reg!, metrics: { ...p.reg!.metrics, recYards: p.reg!.metrics.recYards! + 80, recTd: p.reg!.metrics.recTd! + 1 } } };
  });
  await page.reload();
  await expect(card(page).getByText(/80 more yards and 1 more touchdown than these targets/)).toBeVisible();
});

test("QA-M3-9: a man who threw and caught is two choices on his team's field", async ({ page }) => {
  await start(page, "/team/KC?season=2025");
  const who = card(page).getByRole("combobox", { name: "Player", exact: true });
  const option = (group: string) => who.locator(`optgroup[label="${group}"] option`, { hasText: "Patrick Mahomes" });
  for (const group of ["Passers", "Receivers"]) {
    const text = (await option(group).textContent())!;
    await who.selectOption(await option(group).getAttribute("value"));
    await expect(who.locator("option:checked")).toHaveText(text);
    await expect(summary(page)).toContainText(new RegExp(`^${text.split(", ")[1]} throws? `));
  }
  // An older address, without the part he played, shows the larger one.
  await page.goto(`./#/players/team/KC?season=2025&who=${MAHOMES}`);
  await expect(who.locator("option:checked")).toHaveText((await option("Passers").textContent())!);
});

test("QA-M3-10: when the list of players is missing, search says so and the page stays", async ({ page }) => {
  await page.route(/static\.www\.nfl\.com/, (r) => r.abort());
  await serveFixtures(page);
  await breaking(page, /players\/index\.json/, 404);
  await page.goto("./#/players?season=2025");
  await expect(page.getByRole("region", { name: /Leaders/ })).toBeVisible();
  await page.getByRole("combobox", { name: "Find a player" }).fill("allen");
  await expect(page.getByText("The list of players could not be loaded")).toBeVisible();
});

test("QA-M3-11: one missing file takes down only its own part", async ({ page }) => {
  await page.route(/static\.www\.nfl\.com/, (r) => r.abort());
  await serveFixtures(page);
  await breaking(page, /plays\/team-KC\.json/);
  await breaking(page, /strips\.json/);
  await breaking(page, /league\.json/);
  await page.goto("./#/players/team/KC?season=2025");
  await expect(card(page, "Quarterbacks").getByRole("link", { name: "Patrick Mahomes" })).toBeVisible();
  await expect(page.getByText("The play list could not be loaded")).toBeVisible();
  await page.goto("./#/players?season=2025");
  await expect(page.getByText(/drawings that go beside each name could not be loaded/)).toBeVisible();
  await expect(page.getByText(/Beside each name are/)).toHaveCount(0);
  await page.goto(`./#/players/${STAFFORD}?season=2025`);
  await expect(card(page).getByText(/The league's numbers could not be loaded/)).toBeVisible();
});

test("QA-M3-12: an area whose code does not arrive says so, and the others still open", async ({ page }) => {
  await serveFixtures(page);
  await page.goto("./#/season");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await page.route(/assets\/PlayersPage.*\.js/, (r) => r.abort());
  await page.getByRole("link", { name: "Players", exact: true }).click();
  await expect(page.getByText("This page could not be loaded")).toBeVisible();
  await page.getByRole("link", { name: "Season", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Season" })).toBeVisible();
});

test("QA-M3-15: the keyboard stays on a control that is drawn again", async ({ page }) => {
  const focused = () => page.evaluate(() => document.activeElement?.tagName);
  await start(page, `/${STAFFORD}?season=2025&view=broadcast`);
  await page.getByRole("group", { name: "View", exact: true }).getByRole("button", { name: "Side" }).press("Enter");
  await expect(page.getByRole("group", { name: "View", exact: true }).getByRole("button", { name: "Side" })).toBeFocused();
  await page.getByRole("combobox", { name: "Season", exact: true }).focus();
  await page.getByRole("combobox", { name: "Season", exact: true }).selectOption("2024");
  await expect(page.getByText(/^No games in/)).toBeVisible(); // only 2025 has files here
  expect(await focused()).toBe("SELECT");
  await page.goto(`./#/players/${STAFFORD}?season=2025&vs=${ALLEN}`);
  await page.getByRole("button", { name: "Stop comparing" }).press("Enter");
  await expect(page.getByRole("button", { name: "Stop comparing" })).toHaveCount(0);
  expect(await page.evaluate(() => document.activeElement?.getAttribute("aria-label"))).toBe("Compare");
});

test("QA-M3-18: a kind of play with nothing to draw has no tab", async ({ page }) => {
  await start(page, `/${TAYLOR}?season=2025&plays=targets`, (path, json) => {
    if (!path.endsWith(`plays/${TAYLOR}.json`)) return json;
    const f = json as PlaysFile;
    return { ...f, targets: { ...f.targets!, plays: [] } };
  });
  await expect(summary(page)).toContainText("runs");
  await expect(card(page).getByRole("group", { name: "Plays", exact: true })).toHaveCount(0);
});
