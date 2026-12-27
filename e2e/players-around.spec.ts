import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import type { SeasonLeaders } from "../shared/leaders.ts";
import type { PlayerIndex } from "../shared/players.ts";
import { serveFixtures } from "./data.ts";

// Getting around (docs/QA.md X1 to X4 and X7, for Players): finding a player, the ways in
// from Live and Season, links that open the same page again, going back, and every width.

const read = (path: string) => readFileSync(join(import.meta.dirname, path), "utf8");
const index = JSON.parse(read("fixtures/data/players/index.json")) as PlayerIndex;
const SUMMARY = read("../app/src/lib/espn/fixtures/summary-401772718.json");
const NACUA = "00-0039075";
const h1 = (page: Page) => page.getByRole("heading", { level: 1 });
const table = (page: Page) => page.getByRole("region", { name: /^Leaders/ });

/** Errors and warnings in the console, but for pictures and files that this suite does not serve. */
const said = new WeakMap<Page, string[]>();
test.beforeEach(async ({ page }) => {
  const lines: string[] = [];
  said.set(page, lines);
  page.on("pageerror", (err) => lines.push(err.message));
  page.on("console", (m) => {
    if ((m.type() === "error" || m.type() === "warning") && !/Failed to load resource/.test(m.text())) lines.push(m.text());
  });
  await page.route(/static\.www\.nfl\.com/, (r) => r.abort());
  await page.route(/site\.api\.espn\.com/, (r) => (r.request().url().includes("event=401772718") ? r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: SUMMARY }) : r.abort()));
  await serveFixtures(page);
});
test.afterEach(({ page }) => expect(said.get(page), "nothing in the console").toEqual([]));

test("find a player from the leaders, another from his page, and go to a team", async ({ page }) => {
  await page.goto("./#/players?season=2025");
  await expect(table(page)).toBeVisible();
  const find = page.getByRole("combobox", { name: "Find a player" });
  await find.fill("puka");
  await expect(page.getByRole("option", { name: /Puka Nacua/ })).toBeVisible();
  await find.press("Enter");
  await expect(h1(page)).toHaveText("Puka Nacua");
  await expect(page).toHaveURL(new RegExp(`players/${NACUA}\\?season=2025$`));
  await find.fill("kelce");
  await page.getByRole("option", { name: /Travis Kelce/ }).click();
  await expect(h1(page)).toHaveText("Travis Kelce");
  await find.fill("nobody at all");
  await expect(page.getByText("Nobody by that name")).toBeVisible();
  await find.fill("");
  await page.getByRole("link", { name: "Leaders", exact: true }).click();
  await expect(page).toHaveURL(/players\?season=2025$/);
  await page.getByLabel(/^Go to a team/).selectOption("LA");
  await expect(h1(page)).toHaveText("Los Angeles Rams");
  await expect(page).toHaveURL(/team\/LA\?season=2025$/);
});

test("Season's stat leaders open their players; defenders, who have no page, are plain names", async ({ page }) => {
  await page.goto("./#/season/leaders?season=2026");
  const data = JSON.parse(read("fixtures/data/season/2026/leaders.json")) as SeasonLeaders;
  const known = new Set(index.players.filter((p) => p.seasons["2026"]).map((p) => p.id));
  await expect(page.locator("[data-category] a").first()).toBeVisible();
  for (const [id, list] of Object.entries(data.categories)) {
    const want = list.map((l) => (known.has(l.playerId) ? `#/players/${l.playerId}?season=2026` : null));
    expect(await page.locator(`[data-category="${id}"] li`).evaluateAll((els) => els.map((e) => e.querySelector("a")?.getAttribute("href") ?? null)), id).toEqual(want);
  }
  expect(data.categories.sacks!.some((l) => known.has(l.playerId))).toBe(false);
});

test("an award candidate who is picked out offers his page; a coach does not", async ({ page }) => {
  await page.goto("./#/season/awards?season=2026");
  const card = (title: RegExp) => page.locator("section").filter({ has: page.getByRole("heading", { level: 2, name: title }) });
  await card(/^MVP/).getByRole("button", { name: /^Joe Burrow/ }).click();
  const link = card(/^MVP/).getByRole("link", { name: "Joe Burrow's page" });
  await expect(link).toHaveAttribute("href", `#/players/${index.players.find((p) => p.name === "Joe Burrow")!.id}?season=2026`);
  await card(/^Coach/).getByRole("group", { name: /Tap to isolate/ }).getByRole("button").first().click();
  await expect(card(/^Coach/).getByRole("button", { name: "Show all" })).toBeVisible();
  await expect(card(/^Coach/).getByRole("link")).toHaveCount(0);
});

test("a game's box score opens its players", async ({ page }) => {
  await page.goto("./#/live/game/401772718");
  const box = page.getByTestId("box");
  await expect(box.locator('[data-group="passing"] tbody a').first()).toBeVisible();
  const links = await box.locator('[data-group="passing"] a, [data-group="rushing"] a, [data-group="receiving"] a').evaluateAll((els) => els.map((e) => [e.textContent!, e.getAttribute("href")!] as const));
  const names = await box.locator('[data-group="passing"] tbody tr, [data-group="rushing"] tbody tr, [data-group="receiving"] tbody tr').count();
  expect(links.length).toBe(names);
  for (const [name, href] of links) {
    const p = index.players.find((x) => href === `#/players/${x.id}?season=2025`)!;
    // ESPN and nflverse spell a few first names differently; the last word is the same.
    expect(p.name.replace(/ (Jr\.|Sr\.|I+)$/, "").split(" ").at(-1), name).toBe(name.replace(/ (Jr\.|Sr\.|I+)$/, "").split(" ").at(-1));
  }
});

const LINKS = [
  ["players?season=2025&pos=RB&cols=rushing&sort=stuffRate&dir=desc", "60 qualified running backs, by stuff rate, worst first."],
  ["players?season=2025&type=post&pos=WR&who=all", "73 wide receivers, by receiving yards, best first."],
  ["players?season=2025&pos=TE&show=plot&x=separation&y=dropRate", "Drop rate against separation"],
  [`players/${NACUA}?season=2025&down=late&near=20&from=3&view=side`, "Puka Nacua"],
  ["players/00-0026498?season=2025&view=overhead", "Matthew Stafford"],
  ["players/team/KC?season=2025&plays=runs", "Kansas City Chiefs"],
] as const;
test("a link opens the same page and view, and again after a reload", async ({ page }) => {
  for (const [hash, text] of LINKS) {
    const look = async () => {
      await expect(page.locator("main").getByText(text, { exact: true }).first(), hash).toBeVisible();
      await page.waitForLoadState("networkidle");
      expect(page.url().split("#/")[1]).toBe(hash);
      // What every choice on the page is set to.
      return page.locator("main").evaluate((m) => [...m.querySelectorAll("select")].map((s) => s.value).concat([...m.querySelectorAll('[aria-pressed="true"]')].map((b) => b.textContent!)));
    };
    // From nowhere, as a link is: between two # addresses nothing would load, and the wait in look() would be over at once.
    await page.goto("about:blank");
    await page.goto(`./#/${hash}`);
    const first = await look();
    await page.reload();
    expect(await look(), hash).toEqual(first);
  }
});

test("a new page starts at its top, and going back lands where it was left", async ({ page }) => {
  await page.goto("./#/players?season=2025&pos=WR");
  await expect(table(page).locator("tbody canvas").first()).toBeVisible();
  await page.evaluate(() => {
    window.scrollTo(0, 150);
    document.querySelector("[role=region]")!.scrollTo(0, 2000);
  });
  const place = () => page.evaluate(() => [Math.round(window.scrollY), Math.round(document.querySelector("[role=region]")?.scrollTop ?? -1)]);
  await expect.poll(place).toEqual([150, 2000]);
  await table(page).getByRole("link", { name: "Puka Nacua" }).evaluate((a: HTMLElement) => a.click());
  await expect(h1(page)).toHaveText("Puka Nacua");
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  await expect(page.getByRole("heading", { name: "Week by week" })).toBeVisible();
  await page.goBack();
  await expect.poll(place).toEqual([150, 2000]);
  await page.goForward();
  await expect(h1(page)).toHaveText("Puka Nacua");
});

test("skipping to the content stays on the page", async ({ page }) => {
  await page.goto("./#/players?season=2025");
  await expect(table(page)).toBeVisible();
  await page.getByRole("link", { name: "Skip to content" }).focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/players\?season=2025$/);
  await expect(page.locator("#main")).toBeFocused();
});

test("no connection says so; drawings that come late move nothing", async ({ page }) => {
  await page.route(/leaders\.json/, (r) => r.abort());
  await page.goto("./#/players?season=2025");
  await expect(page.getByRole("alert")).toContainText("Check your connection");
  await page.unroute(/leaders\.json/);
  await page.route(/strips\.json/, async (r) => {
    await new Promise((done) => setTimeout(done, 700));
    await r.fallback();
  });
  await page.reload();
  const third = () => table(page).locator("tbody tr").nth(2).evaluate((e) => (e as HTMLElement).offsetTop);
  await expect(table(page)).toBeVisible();
  await expect(table(page).locator("tbody canvas")).toHaveCount(0);
  const before = await third();
  await expect(table(page).locator("tbody canvas").first()).toBeVisible();
  expect(Math.abs((await third()) - before)).toBeLessThanOrEqual(1);
});

test("no page is wider than its window, from 320 to 1920 px", async ({ page }, info) => {
  test.skip(info.project.name.startsWith("phone"), "sets its own widths");
  for (const [hash, text] of LINKS) {
    await page.goto(`./#/${hash}`);
    await expect(page.locator("main").getByText(text, { exact: true }).first()).toBeVisible();
    await expect(page.getByText("Loading…")).toHaveCount(0);
    for (const width of [320, 360, 414, 768, 1024, 1280, 1920]) {
      await page.setViewportSize({ width, height: 800 });
      await page.waitForTimeout(60);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), `${hash} at ${width}`).toBeLessThanOrEqual(0);
    }
  }
});
