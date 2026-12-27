import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { METRICS, type MetricId, type PlayerLeaders, type PositionGroup } from "../shared/players.ts";
import { formatMetric } from "../app/src/lib/metrics.ts";
import { serveFixtures } from "./data.ts";

// The leaders table on real files: who qualifies, every column in the right order both ways
// round (docs/QA.md A4 and A7), averages worked out again here, and links that hold it all.

const leaders = JSON.parse(readFileSync(join(import.meta.dirname, "fixtures/data/players/2025/leaders.json"), "utf8")) as PlayerLeaders;
const table = (page: Page) => page.getByRole("region", { name: /^Leaders/ });
const body = (page: Page) => table(page).locator("tbody tr");
const open = async (page: Page, query = "season=2025") => {
  await page.goto(`./#/players?${query}`);
  await expect(body(page).first()).toBeVisible();
};
const rowsOf = (group: PositionGroup, type: "reg" | "post" = "reg", all = false) => leaders[type]!.rows.filter((r) => r.positionGroup === group && (all || r.qualified));
/** Presses one column's head and reads the table once it has turned: the direction, each row's player and number, and the average. */
const press = (page: Page, id: string, column: number) =>
  table(page).evaluate(async (box, [id, column]) => {
    const head = box.querySelectorAll("thead th")[column + 1]!;
    const was = head.getAttribute("aria-sort");
    head.querySelector("button")!.click();
    for (const end = performance.now() + 5000; head.getAttribute("aria-sort") === was; await new Promise(requestAnimationFrame)) if (performance.now() > end) throw new Error(`${id} did not sort`);
    return {
      up: head.getAttribute("aria-sort") === "ascending",
      rows: [...box.querySelectorAll("tbody tr")].map((tr) => [/players\/([^?]+)/.exec(tr.querySelector("a")!.getAttribute("href")!)![1]!, tr.querySelector(`[data-metric="${id}"]`)!.textContent!] as const),
      average: box.querySelectorAll("tfoot td")[column]!.textContent!,
    };
  }, [id, column] as const);

test.beforeEach(async ({ page }) => {
  page.on("pageerror", (err) => {
    throw err;
  });
  await page.route(/static\.www\.nfl\.com/, (r) => r.abort());
  await serveFixtures(page);
});

for (const group of ["QB", "RB", "WR", "TE"] as const) {
  test(`${group}: every column of every set sorts, both ways, with the right numbers`, async ({ page }) => {
    await open(page, `season=2025&pos=${group}`);
    const mine = rowsOf(group);
    await expect(body(page)).toHaveCount(mine.length);
    await expect(table(page).locator("tbody canvas")).toHaveCount(mine.length);
    const sets = await page.getByLabel("Columns").locator("option").evaluateAll((o) => o.map((x) => (x as HTMLOptionElement).value));
    const seen = new Set<string>();
    for (const set of sets) {
      await page.getByLabel("Columns").selectOption(set);
      await expect(page.getByRole("region", { name: new RegExp(`, ${set === "usage" ? "playing time" : set === "main" ? "main numbers" : set}$`) })).toBeVisible();
      const ids = await body(page).first().locator("[data-metric]").evaluateAll((tds) => tds.map((td) => td.getAttribute("data-metric")!));
      for (const [i, id] of ids.entries()) {
        seen.add(id);
        const values = new Map(mine.map((r) => [r.id, r.metrics[id as MetricId]]));
        const [one, two] = [await press(page, id, i), await press(page, id, i)];
        expect(one.up, id).not.toBe(two.up);
        for (const { up, rows } of [one, two]) {
          expect(new Set(rows.map(([who]) => who)).size).toBe(mine.length);
          for (const [who, text] of rows) {
            const v = values.get(who);
            expect(text, `${id} of ${who}`).toBe(v === undefined ? "–" : formatMetric(id as MetricId, v));
          }
          const order = rows.map(([who]) => values.get(who));
          const have = order.filter((v) => v !== undefined);
          expect(order.slice(0, have.length), `${id}: missing ones last`).toEqual(have);
          expect(have, id).toEqual([...have].sort((a, b) => (up ? a - b : b - a)));
        }
        const have = mine.flatMap((r) => r.metrics[id as MetricId] ?? []);
        const mean = have.reduce((a, b) => a + b, 0) / have.length;
        const { unit } = METRICS.find((m) => m.id === id)!;
        const foot = Number(one.average.replace(/[,%s+ ]/g, "").replace("−", "-"));
        expect(Math.abs(foot - mean * (unit === "fraction" ? 100 : 1)), `average of ${id}`).toBeLessThanOrEqual(Math.abs(mean) >= 100 ? 0.51 : 0.06);
      }
    }
    expect(seen.size).toBeGreaterThan(20);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  });
}

test("one-game wonders are only there when everyone is, and are marked", async ({ page }) => {
  await open(page);
  const best = [...rowsOf("QB")].sort((a, b) => b.metrics.epaPerDropback! - a.metrics.epaPerDropback!)[0]!;
  await expect(body(page).first()).toContainText(best.name);
  await expect(page.getByText("Qualified means at least 100 dropbacks.")).toBeVisible();
  await page.getByRole("button", { name: "All", exact: true }).click();
  await expect(page).toHaveURL(/who=all/);
  const all = rowsOf("QB", "reg", true).filter((r) => r.metrics.epaPerDropback !== undefined);
  await expect(body(page)).toHaveCount(rowsOf("QB", "reg", true).length);
  const top = [...all].sort((a, b) => b.metrics.epaPerDropback! - a.metrics.epaPerDropback!)[0]!;
  expect(top.qualified).toBe(false);
  await expect(body(page).first()).toContainText(top.name);
  await expect(body(page).first()).toContainText("few plays");
  await expect(body(page).first().locator("canvas")).toHaveCount(0);
  // Pressed for real: fewest interceptions first.
  await page.getByRole("button", { name: "Qualified" }).click();
  await table(page).getByRole("button", { name: "Interceptions" }).click();
  const fewest = Math.min(...rowsOf("QB").map((r) => r.metrics.interceptions!));
  await expect(body(page).first().locator('[data-metric="interceptions"]')).toHaveText(String(fewest));
});

test("early in a season the bar is lower, and says so; with nobody over it there is a way on", async ({ page }) => {
  await page.unrouteAll();
  await serveFixtures(page, (path, json) => {
    if (!path.endsWith("leaders.json")) return json;
    const f = structuredClone(json) as PlayerLeaders;
    f.reg = { ...f.reg, throughWeek: 1, qualifyScale: 0.056, qualify: { QB: 5.6, RB: 3.3, WR: 1.7, TE: 1.7 }, rows: f.reg.rows.map((r) => (r.positionGroup === "TE" ? { ...r, qualified: false } : r)) };
    f.post = null;
    return f;
  });
  await open(page);
  await expect(page.getByText("Qualified means at least 6 dropbacks so far (100 over a full season). Through week 1.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Playoffs" })).toHaveCount(0);
  await page.getByRole("button", { name: "TE", exact: true }).click();
  await expect(page.getByText("No tight ends have played enough yet")).toBeVisible();
  await page.getByRole("button", { name: "All", exact: true }).click();
  await expect(body(page)).toHaveCount(rowsOf("TE", "reg", true).length);
});

test("a link, the playoffs, a player and back", async ({ page }) => {
  // The last column of a wide set: it is brought into view.
  await open(page, "season=2025&pos=RB&cols=rushing&sort=stuffRate&dir=desc");
  const head = table(page).locator("thead [aria-sort]");
  await expect(head).toHaveAttribute("aria-sort", "descending");
  await expect(head).toContainText("Stuff rate");
  await expect(head).toBeInViewport({ ratio: 0.9 });
  const first = rowsOf("RB").sort((a, b) => b.metrics.stuffRate! - a.metrics.stuffRate!)[0]!;
  await expect(body(page).first()).toContainText(first.name);

  await page.getByRole("button", { name: "Playoffs" }).click();
  await expect(body(page)).toHaveCount(rowsOf("RB", "post").length);
  await page.getByRole("button", { name: "WR", exact: true }).click();
  const wr = rowsOf("WR", "post").sort((a, b) => b.metrics.recYards! - a.metrics.recYards!)[0]!;
  await expect(body(page).first()).toContainText(wr.name);
  await expect(page).toHaveURL(/pos=WR&type=post$/);
  await expect(body(page).first().getByRole("link")).toHaveAttribute("href", `#/players/${wr.id}?season=2025&type=post`);
  await page.goBack();
  await expect(page.getByRole("button", { name: "RB", exact: true })).toHaveAttribute("aria-pressed", "true");
  await page.goBack();
  await expect(body(page)).toHaveCount(rowsOf("RB").length);
  await expect(head).toContainText("Stuff rate");
});

test("without the drawings the table still works", async ({ page }) => {
  await page.route(/strips\.json/, (r) => r.fulfill({ status: 404, body: "not found" }));
  await open(page);
  await expect(body(page)).toHaveCount(rowsOf("QB").length);
  await expect(table(page).locator("tbody canvas")).toHaveCount(0);
});
