import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import type { MetricId, PlayerLeaders, PositionGroup, SeasonType } from "../shared/players.ts";
import { serveFixtures } from "./data.ts";

// The leaders as a plot, on real files: every qualified player at the place his two numbers
// say, the averages where they are, and names that cover neither each other nor a dot.

const leaders = JSON.parse(readFileSync(join(import.meta.dirname, "fixtures/data/players/2025/leaders.json"), "utf8")) as PlayerLeaders;
const AXES = { QB: ["cpoe", "epaPerDropback"], RB: ["rushSuccess", "explosiveRunRate"], WR: ["targetShare", "epaPerTarget"], TE: ["targetShare", "epaPerTarget"] } as const;
const who = (group: PositionGroup, type: SeasonType = "reg") => leaders[type]!.rows.filter((r) => r.positionGroup === group && r.qualified);
const open = async (page: Page, query: string) => {
  await page.goto(`./#/players?show=plot&${query}`);
  await expect(page.locator("[data-player]").first()).toBeVisible();
};
const dots = (page: Page) => page.locator("[data-player]").evaluateAll((els) => els.map((e) => ({ id: e.getAttribute("data-player")!, x: Number(e.getAttribute("cx")), y: Number(e.getAttribute("cy")) })));

/** The dots stand where a straight scale puts their numbers, up for more and right for more. */
async function placed(page: Page, group: PositionGroup, type: SeasonType, [x, y]: readonly [MetricId, MetricId]) {
  const rows = who(group, type).filter((r) => r.metrics[x] !== undefined && r.metrics[y] !== undefined);
  await expect(page.locator("[data-player]")).toHaveCount(rows.length);
  const at = new Map((await dots(page)).map((d) => [d.id, d]));
  const px = (axis: "x" | "y", metric: MetricId) => {
    const sorted = [...rows].sort((a, b) => a.metrics[metric]! - b.metrics[metric]!);
    const [lo, hi] = [sorted[0]!, sorted.at(-1)!];
    const [a, b] = [at.get(lo.id)![axis], at.get(hi.id)![axis]];
    expect(axis === "x" ? b - a : a - b).toBeGreaterThan(100);
    return (v: number) => a + ((v - lo.metrics[metric]!) / (hi.metrics[metric]! - lo.metrics[metric]!)) * (b - a);
  };
  const [sx, sy] = [px("x", x), px("y", y)];
  for (const r of rows) {
    expect(Math.abs(at.get(r.id)!.x - sx(r.metrics[x]!)), r.name).toBeLessThan(0.1);
    expect(Math.abs(at.get(r.id)!.y - sy(r.metrics[y]!)), r.name).toBeLessThan(0.1);
  }
  const mean = (id: MetricId) => {
    const v = who(group, type).flatMap((r) => r.metrics[id] ?? []);
    return v.reduce((a, b) => a + b, 0) / v.length;
  };
  const lines = await page.locator("line[class*=average]").evaluateAll((els) => els.map((e) => [e.getAttribute("x1"), e.getAttribute("y1")]));
  expect(Math.abs(Number(lines[0]![0]) - sx(mean(x)))).toBeLessThan(0.1);
  expect(Math.abs(Number(lines[1]![1]) - sy(mean(y)))).toBeLessThan(0.1);
}

test.beforeEach(async ({ page }) => {
  page.on("pageerror", (err) => {
    throw err;
  });
  await page.route(/static\.www\.nfl\.com/, (r) => r.abort());
  await serveFixtures(page);
});

for (const type of ["reg", "post"] as const) {
  for (const group of ["QB", "RB", "WR", "TE"] as const) {
    test(`${group}, ${type === "reg" ? "regular season" : "playoffs"}: dots, averages and names in their places`, async ({ page }) => {
      await open(page, `season=2025&pos=${group}${type === "post" ? "&type=post" : ""}`);
      await placed(page, group, type, AXES[group]);
      const { names, circles } = await page.evaluate(() => {
        const box = (e: Element) => {
          const b = e.getBoundingClientRect();
          return { id: e.getAttribute("data-name") ?? e.getAttribute("data-player"), l: b.left, r: b.right, t: b.top, b: b.bottom };
        };
        return { names: [...document.querySelectorAll("[data-name]")].map(box), circles: [...document.querySelectorAll("[data-player]")].map(box) };
      });
      expect(names.length).toBeGreaterThan(4);
      // A line of text is taller than its letters: let them come within two pixels.
      const over = (a: (typeof names)[number], b: (typeof names)[number]) => a.l < b.r - 2 && b.l < a.r - 2 && a.t < b.b - 2 && b.t < a.b - 2;
      names.forEach((a, i) => {
        for (const b of [...names.slice(i + 1), ...circles]) expect(over(a, b), `${a.id} and ${b.id}`).toBe(false);
      });
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    });
  }
}

test("both axes change, a link keeps them, and another position has its own", async ({ page }) => {
  await open(page, "season=2025&pos=RB");
  await page.getByLabel(/^Up/).selectOption("stuffRate");
  await page.getByLabel(/^Across/).selectOption("carries");
  await expect(page).toHaveURL(/y=stuffRate&x=carries$/);
  await expect(page.getByRole("heading", { name: "Stuff rate against carries" })).toBeVisible();
  await placed(page, "RB", "reg", ["carries", "stuffRate"]);
  await page.reload();
  await expect(page.getByLabel(/^Across/)).toHaveValue("carries");
  await page.getByRole("button", { name: "QB", exact: true }).click();
  await expect(page.getByLabel(/^Across/)).toHaveValue("cpoe");
  await expect(page).not.toHaveURL(/carries/);
  await page.goBack();
  await expect(page.getByLabel(/^Across/)).toHaveValue("carries");
});

test("a dot is read and opens its player; so does stepping, and the table under it", async ({ page }) => {
  await open(page, "season=2025&pos=QB&type=post");
  const best = who("QB", "post").sort((a, b) => b.metrics.epaPerDropback! - a.metrics.epaPerDropback!);
  const last = best.at(-1)!;
  await page.locator(`[data-player="${last.id}"]`).scrollIntoViewIfNeeded();
  const b = (await page.locator(`[data-player="${last.id}"]`).boundingBox())!;
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
  await expect(page.getByRole("link", { name: `Open ${last.name}` })).toBeVisible();
  await page.getByRole("button", { name: "Next player" }).click();
  const link = page.getByRole("link", { name: `Open ${best[0]!.name}` });
  await expect(link).toHaveAttribute("href", `#/players/${best[0]!.id}?season=2025&type=post`);
  await page.getByText("The numbers, by EPA per dropback").click();
  await expect(page.locator("details tbody tr")).toHaveCount(best.length);
  await expect(page.locator("details tbody tr").first()).toContainText(best[0]!.name);
  await page.getByRole("button", { name: "Table", exact: true }).click();
  await expect(page.getByRole("region", { name: /^Leaders/ })).toBeVisible();
});

test("nobody over the bar yet: a word instead of an empty plot", async ({ page }) => {
  await page.unrouteAll();
  await serveFixtures(page, (path, json) => (path.endsWith("leaders.json") ? { ...(json as PlayerLeaders), reg: { ...(json as PlayerLeaders).reg, rows: (json as PlayerLeaders).reg.rows.map((r) => ({ ...r, qualified: false })) } } : json));
  await page.goto("./#/players?season=2025&show=plot");
  await expect(page.getByText("Too few quarterbacks have played enough yet")).toBeVisible();
});
