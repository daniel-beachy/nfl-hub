import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { METRIC_BY_ID, type PlayerSeason } from "../shared/players.ts";
import { formatMetric } from "../app/src/lib/metrics.ts";
import { serveFixtures } from "./data.ts";

// The second half of the player page: the play list follows the field, the season plays
// back, every week's bar is the week's number, and two players share one scale.

const file = (id: string) => JSON.parse(readFileSync(join(import.meta.dirname, `fixtures/data/players/2025/players/${id}.json`), "utf8")) as PlayerSeason;
const STAFFORD = "00-0026498";
const ALLEN = "00-0034857";
const NACUA = "00-0039075";
const CHASE = "00-0036900";
const TAYLOR = "00-0036223";

const card = (page: Page, title = "On the field") => page.locator("section").filter({ has: page.getByRole("heading", { name: title, exact: true }) });
const summary = (page: Page) => card(page).locator("p[role=status]").first();
const list = (page: Page) => card(page).getByRole("listbox");
const open = async (page: Page, id: string, query = "season=2025") => {
  await page.goto(`./#/players/${id}?${query}`);
  await expect(card(page).getByRole("figure").first()).toBeVisible();
};
const noOverflow = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);

test.beforeEach(async ({ page }) => {
  page.on("pageerror", (err) => {
    throw err;
  });
  await page.route(/static\.www\.nfl\.com/, (r) => r.abort());
  await serveFixtures(page);
});

test("the play list and the field show the same plays and the same choice", async ({ page }) => {
  await open(page, STAFFORD);
  const throws = parseInt(await summary(page).innerText());
  await expect(list(page).getByRole("option")).toHaveCount(throws);

  // From the list to the field.
  const third = list(page).getByRole("option").nth(2);
  await third.click();
  await expect(third).toHaveAttribute("aria-selected", "true");
  const title = await third.locator("b").innerText();
  await expect(card(page).getByRole("figure").getByRole("status")).toContainText(title);
  await expect(card(page).getByText(/^\d+ of \d+$/)).toBeVisible();
  // By keyboard, and from the field to the list.
  await list(page).press("ArrowDown");
  await expect(list(page).getByRole("option").nth(3)).toHaveAttribute("aria-selected", "true");
  await card(page).getByRole("button", { name: "Next throw" }).click();
  await expect(list(page).locator("[aria-selected=true]")).toHaveCount(1);

  // A result switched off, and a filter, leave both.
  await card(page).getByRole("button", { name: /^Incomplete/ }).click();
  await expect(list(page).getByText("Incomplete")).toHaveCount(0);
  const without = await list(page).getByRole("option").count();
  expect(without).toBeLessThan(throws);
  await card(page).getByLabel("Where").selectOption("10");
  await expect.poll(() => list(page).getByRole("option").count()).toBeLessThan(without);

  await card(page).getByRole("button", { name: "Worst" }).click();
  await expect(page).toHaveURL(/list=worst/);
  const epa = (await list(page).getByRole("option").locator("> span:last-child").allInnerTexts()).map((t) => Number(t.replace("EPA ", "").replace("−", "-")));
  expect(epa).toEqual([...epa].sort((a, b) => a - b));
});

test("the season plays week by week to its end, and rests in the address when paused", async ({ page }) => {
  await open(page, TAYLOR);
  const whole = await summary(page).innerText();
  await card(page).getByRole("button", { name: /Play the season/ }).click();
  await expect.poll(async () => parseInt(await summary(page).innerText())).toBeLessThan(60);
  const early = parseInt(await summary(page).innerText());
  await expect.poll(async () => parseInt(await summary(page).innerText())).toBeGreaterThan(early);
  await card(page).getByRole("button", { name: /Pause/ }).click();
  await expect(page).toHaveURL(/to=\d+/);
  const to = Number(/to=(\d+)/.exec(page.url())![1]);
  const carries = file(TAYLOR).weeks.filter((w) => w.seasonType === "reg" && w.week <= to).reduce((t, w) => t + (w.metrics.designedRuns ?? 0), 0);
  await expect(summary(page)).toHaveText(new RegExp(`^${carries} runs`));

  // The slider moves the same week; the end is the whole season again, with nothing in the address.
  const slider = card(page).getByRole("slider", { name: "Through week" });
  await slider.press("End");
  await expect(summary(page)).toHaveText(whole);
  await expect(page).not.toHaveURL(/to=/);
  await slider.press("Home");
  await expect(page).toHaveURL(/to=1\b/);
  // Played from the end of a two-week stretch it stops by itself.
  await slider.press("End");
  await slider.press("ArrowLeft");
  await expect(page).toHaveURL(/to=/);
  await card(page).getByRole("button", { name: /Play the season/ }).click();
  await expect(card(page).getByRole("button", { name: /Play the season/ })).toBeVisible();
  await expect(summary(page)).toHaveText(whole);
});

test("each week's bar and row is that week's number, and opens that game on the field", async ({ page }) => {
  await open(page, NACUA);
  const weeks = file(NACUA).weeks.filter((w) => w.seasonType === "reg");
  const trend = card(page, "Week by week");
  await trend.getByText("The numbers by week").click();
  for (const w of weeks) await expect(trend.getByRole("row", { name: new RegExp(`^${w.week} `) }).locator("td")).toContainText(`${formatMetric("recYards", w.metrics.recYards ?? 0)}`);
  await expect(trend.locator("rect[data-week]")).toHaveCount(weeks.filter((w) => w.metrics.recYards !== undefined).length);

  await trend.getByRole("combobox").selectOption({ label: "Target share" });
  await expect(page).toHaveURL(/trend=targetShare/);
  await trend.getByRole("button", { name: "Next week" }).click();
  await expect(trend.getByRole("status")).toContainText(formatMetric("targetShare", weeks[0]!.metrics.targetShare!));
  await trend.getByRole("button", { name: "Show week 1 on the field" }).click();
  await expect(page).toHaveURL(/from=1&to=1/);
  await expect(summary(page)).toHaveText(new RegExp(`^${weeks[0]!.metrics.targets} targets`));
});

test("comparing: found by name, side view first, one scale for both, and remembered apart", async ({ page }) => {
  await open(page, STAFFORD);
  const box = page.getByRole("combobox", { name: /Compare with/ });
  await box.fill("josh al");
  await expect(page.getByRole("option", { name: /Josh Allen/ })).toBeVisible();
  await box.press("Enter");
  await expect(page).toHaveURL(new RegExp(`vs=${ALLEN}`));
  const figures = card(page).getByRole("figure");
  await expect(figures).toHaveCount(2);
  await expect(card(page).getByRole("button", { name: "Side" })).toHaveAttribute("aria-pressed", "true");

  const same = async () => {
    const drawn = await figures.locator("canvas").evaluateAll((els) => els.map((e) => ({ width: e.clientWidth, height: e.clientHeight, scale: e.getAttribute("data-scale") })));
    expect(drawn[0]).toEqual(drawn[1]);
    expect(drawn[0]!.width).toBeGreaterThan(200);
    return drawn[0]!;
  };
  const scale = (await same()).scale;
  expect(scale).toMatch(/yards, \d+ high/);
  // A filter leaves the scale alone.
  await card(page).getByLabel("Down").selectOption("late");
  expect((await same()).scale).toBe(scale);
  await card(page).getByRole("button", { name: "Clear filters" }).click();

  // The numbers are each player's own.
  for (const [i, id] of [STAFFORD, ALLEN].entries()) {
    await expect(page.getByRole("region", { name: "Headline numbers" }).locator("tr[data-metric=passYards]").first().locator("td b").nth(i)).toHaveText(formatMetric("passYards", file(id).reg!.metrics.passYards!));
  }
  await noOverflow(page);
  await card(page).getByRole("button", { name: "Overhead" }).click();
  await same();
  await noOverflow(page);

  await page.reload();
  await expect(figures).toHaveCount(2);
  await expect(card(page).getByRole("button", { name: "Overhead" })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Stop comparing" }).click();
  await expect(figures).toHaveCount(1);
  await expect(card(page).getByRole("button", { name: "Broadcast" })).toHaveAttribute("aria-pressed", "true");
});

test("two receivers on one scale, with both in the trend and one list", async ({ page }) => {
  await open(page, NACUA, `season=2025&vs=${CHASE}`);
  await expect(card(page).getByRole("figure")).toHaveCount(2);
  const scales = await card(page).locator("canvas").evaluateAll((els) => els.map((e) => e.getAttribute("data-scale")));
  expect(scales[0]).toBe(scales[1]);
  const counts = (await card(page).locator("p[role=status]").allInnerTexts()).filter((t) => /targets/.test(t)).map((t) => parseInt(t));
  await expect(list(page).getByRole("option")).toHaveCount(counts[0]! + counts[1]!);
  await expect(card(page, "Week by week").locator("rect[data-week]")).not.toHaveCount(0);
  await noOverflow(page);
});

for (const source of ["ngs", "ftn"] as const) {
  test(`comparing without ${source} for one of them: its numbers are gone, the rest is there`, async ({ page }) => {
    const gone = new Set(Object.values(METRIC_BY_ID).filter((m) => m.source === source).map((m) => m.id as string));
    await serveFixtures(page, (path, json) => {
      if (!path.endsWith(`/players/${CHASE}.json`) || path.includes("/plays/")) return json;
      const p = json as { reg: { metrics: object; percentiles: object } };
      const keep = (o: object) => Object.fromEntries(Object.entries(o).filter(([k]) => !gone.has(k)));
      return { ...p, reg: { ...p.reg, metrics: keep(p.reg.metrics), percentiles: keep(p.reg.percentiles) } };
    });
    await open(page, NACUA, `season=2025&vs=${CHASE}`);
    await page.getByText("Every number they share").click();
    const shown = await page.locator("tr[data-metric]").evaluateAll((els) => els.map((e) => e.getAttribute("data-metric")!));
    expect(shown.length).toBeGreaterThan(20);
    expect(shown.filter((m) => gone.has(m))).toEqual([]);
    expect(Object.keys(file(NACUA).reg!.metrics).some((m) => gone.has(m))).toBe(true);
  });
}

test("someone who cannot be compared is said so, and the page stays", async ({ page }) => {
  await open(page, STAFFORD, "season=2025&vs=00-9999999");
  await expect(page.getByText("Nothing to compare with in 2025")).toBeVisible();
  // Only quarterbacks are offered beside a quarterback.
  await page.getByRole("combobox", { name: /Compare with/ }).fill("puka");
  await expect(page.getByText("Nobody by that name")).toBeVisible();
  // A quarterback and a receiver have only runs in common.
  await open(page, STAFFORD, `season=2025&vs=${NACUA}`);
  await expect(card(page).getByRole("figure").first()).toContainText("run");
});
