import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import type { TeamSeason } from "../shared/players.ts";
import { formatMetric } from "../app/src/lib/metrics.ts";
import { serveFixtures } from "./data.ts";

// A team's page: the right men with the right numbers, shares that add up to 100%, and one
// man picked out on the field.

const team = (id: string) => JSON.parse(readFileSync(join(import.meta.dirname, `fixtures/data/players/2025/teams/${id}.json`), "utf8")) as TeamSeason;
const card = (page: Page, title: string) => page.locator("section").filter({ has: page.getByRole("heading", { name: title, exact: true }) });
const summary = (page: Page) => card(page, "On the field").locator("p[role=status]").first();
const open = async (page: Page, id: string, query = "season=2025") => {
  await page.goto(`./#/players/team/${id}?${query}`);
  await expect(card(page, "On the field").getByRole("figure")).toBeVisible();
};
const share = (rows: string[]) => rows.reduce((t, r) => t + Number(/([\d.]+)%/.exec(r)![1]), 0);

test.beforeEach(async ({ page }) => {
  page.on("pageerror", (err) => {
    throw err;
  });
  await page.route(/static\.www\.nfl\.com/, (r) => r.abort());
  await serveFixtures(page);
});

for (const id of ["LA", "KC", "IND"]) {
  test(`${id}: every man with his numbers for this team, and shares that add up to 100%`, async ({ page }) => {
    await open(page, id);
    const { players } = team(id).reg!;
    const passers = players.filter((p) => (p.metrics.dropbacks ?? 0) > 0);
    const rows = card(page, "Quarterbacks").locator("tbody tr");
    await expect(rows).toHaveCount(passers.length);
    for (const p of passers) {
      const row = rows.filter({ has: page.getByRole("link", { name: p.name, exact: true }) });
      await expect(row.locator("td").nth(0)).toHaveText(String(p.metrics.dropbacks));
      await expect(row.locator("td").nth(1)).toHaveText(formatMetric("passYards", p.metrics.passYards!));
      await expect(row.locator("td").nth(3)).toHaveText(formatMetric("epaPerDropback", p.metrics.epaPerDropback!));
    }
    for (const [title, count] of [["Receivers", "targets"], ["Runners", "designedRuns"]] as const) {
      const box = card(page, title);
      const all = box.getByRole("button", { name: /^All \d+$/ });
      if (await all.count()) await all.click();
      for (const p of players.filter((x) => (x.metrics[count] ?? 0) > 0)) {
        await expect(box.locator("tbody tr").filter({ has: page.getByRole("link", { name: p.name, exact: true }) }).locator("td").nth(0), p.name).toHaveText(String(p.metrics[count]));
      }
      const total = share(await box.locator("tbody th").allInnerTexts());
      expect(total).toBeGreaterThan(98);
      expect(total).toBeLessThan(102);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  });
}

test("a change of quarterback shows in the weeks each one threw", async ({ page }) => {
  await open(page, "IND");
  const rows = card(page, "Quarterbacks").locator("tbody tr");
  await expect(rows.filter({ hasText: "Daniel Jones" })).toContainText("Weeks 1 to 10, 12 to 14");
  await expect(rows.filter({ hasText: "Philip Rivers" })).toContainText("Weeks 15 to 17");
});

test("one receiver is picked out on the field, in the list and in the address", async ({ page }) => {
  await open(page, "LA");
  const field = card(page, "On the field");
  const whole = await summary(page).innerText();
  await field.getByLabel("Player").selectOption({ label: "Puka Nacua, 166" });
  await expect(page).toHaveURL(/who=00-0039075/);
  await expect(summary(page)).toHaveText(/^166 throws .*1,715 yards/);
  await expect(field.getByRole("option", { name: /to Puka Nacua/ })).toHaveCount(166);
  await expect(field.getByRole("listbox").getByRole("option")).toHaveCount(166);
  await page.reload();
  await expect(summary(page)).toHaveText(/^166 throws/);
  await field.getByLabel("Player").selectOption({ label: "Everyone" });
  await expect(summary(page)).toHaveText(whole);

  // Another team forgets the man and the weeks, and keeps the season.
  await field.getByLabel("Player").selectOption({ label: "Puka Nacua, 166" });
  await page.getByLabel("Team").and(page.locator("select")).selectOption("KC");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Kansas City Chiefs");
  await expect(page).toHaveURL(/team\/KC\?season=2025$/);
});

test("the table's button shows a runner on the field, and again everyone", async ({ page }, info) => {
  test.skip(info.project.name.startsWith("phone"), "phones choose under Player: no room for the buttons");
  await open(page, "IND");
  const taylor = page.getByRole("button", { name: "Show only Jonathan Taylor's runs on the field" });
  await taylor.click();
  await expect(taylor).toHaveAttribute("aria-pressed", "true");
  await expect(page).toHaveURL(/plays=runs/);
  await expect(summary(page)).toHaveText(new RegExp(`^${team("IND").reg!.players.find((p) => p.name === "Jonathan Taylor")!.metrics.designedRuns} runs`));
  await taylor.click();
  await expect(taylor).toHaveAttribute("aria-pressed", "false");
});

test("to a player and back, the playoffs, and a wrong team", async ({ page }) => {
  await open(page, "LA");
  await card(page, "Receivers").getByRole("link", { name: "Puka Nacua" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Puka Nacua");
  await page.getByRole("link", { name: "Los Angeles Rams" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Los Angeles Rams");
  await page.getByRole("button", { name: "Playoffs" }).click();
  await expect(page).toHaveURL(/type=post/);
  await expect(card(page, "Quarterbacks").locator("tbody tr").first().locator("td").first()).toHaveText(String(team("LA").post!.players.find((p) => p.name === "Matthew Stafford")!.metrics.dropbacks));
  await page.goto("./#/players/team/XYZ");
  await expect(page.getByText("No such team")).toBeVisible();
});
