import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { serveFixtures } from "./data.ts";
import { justScored, scoreAt, type FixturePlay } from "./truth.ts";

// M2-5 (slate) and M2-6 (game page), checked by replaying the fixture game (SF 46 at
// DAL 40) through the real client, with the real EP table and model file served as on
// Pages. The core promise is checked on both pages: with a delay set, nothing on the
// page, nor the tab title, is newer than the delay.

const body = readFileSync(join(import.meta.dirname, "../app/src/lib/espn/fixtures/summary-401873063.json"), "utf8");
const plays = (JSON.parse(body) as { drives: { previous: { plays: FixturePlay[] }[] } }).drives.previous.flatMap((d) => d.plays);
const at = (p: FixturePlay) => Date.parse(p.wallclock);
// Texts that occur once in the game, long enough not to appear inside anything else.
const unique = plays.filter((p) => (p.text ?? "").length > 50 && plays.filter((q) => q.text === p.text).length === 1);

async function open(page: Page, hash: string, prefs?: Record<string, unknown>) {
  page.on("pageerror", (err) => {
    throw err;
  });
  if (prefs) await page.addInitScript((p) => localStorage.setItem("nfl-hub:prefs:v1", JSON.stringify(p)), prefs);
  // The hub model forecast this game before it was played (its real file is from the day after).
  await serveFixtures(page, (path, json) => {
    if (path !== "model/2026.json") return json;
    const m = json as { current: { games: unknown[] } };
    return { ...m, current: { ...m.current, games: [...m.current.games, { id: "2026_11_SF_DAL", week: 11, date: "2026-11-15", home: "DAL", away: "SF", homeWinProb: 0.38 }] } };
  });
  await page.route(/site\.api\.espn\.com/, (route) => {
    if (!route.request().url().includes("/summary?event=401873063")) return route.abort();
    return route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body });
  });
  await page.goto(`./#/live${hash}`);
}

/**
 * No element on the page shows a play released after the page's own cutoff. The cutoff, the
 * text and the plays are read in one go: in separate calls the replay moves on between them,
 * and plays that are rightly there by then look like a leak.
 */
async function nothingNewer(page: Page) {
  const now = await page.evaluate(() => ({
    cutoff: Number(document.querySelector<HTMLElement>("main [data-cutoff]")!.dataset.cutoff),
    text: document.querySelector("main")!.textContent ?? "",
    ids: [...document.querySelectorAll<HTMLElement>("[data-play], [data-play-ref]")].map((e) => e.dataset.play ?? e.dataset.playRef),
  }));
  expect(now.cutoff).toBeGreaterThan(0);
  expect(unique.filter((p) => at(p) > now.cutoff && now.text.includes(p.text!)).map((p) => p.text)).toEqual([]);
  expect(now.ids.filter((id) => plays.some((q) => q.id === id && at(q) > now.cutoff))).toEqual([]);
}

test.describe("slate (M2-5)", () => {
  test("before kickoff a game is upcoming, with the hub model's pregame odds", async ({ page }) => {
    await open(page, "?replay=401873063&speed=1");
    const tile = page.locator('[data-game="401873063"]');
    await expect(page.locator('[data-group="upcoming"]')).toContainText("Cowboys");
    await expect(tile).toHaveAttribute("data-state", "pre");
    await expect(tile).toContainText("Hub model, pregame");
    await expect(tile.locator("[data-wp]")).toHaveAttribute("data-wp", "0.380");
    await expect(tile).toContainText("SF 62%");
  });

  test("a live game shows score, situation and win probability, delayed, and the favorite is pinned", async ({ page }) => {
    await open(page, "?replay=401873063&speed=60&from=1500", { liveDelaySeconds: 180, liveDelayOn: true, favoriteTeam: "DAL" });
    const tile = page.locator('[data-group="pinned"] [data-game="401873063"]');
    await expect(page.locator('[data-group="pinned"]')).toContainText("Your team");
    // The first copies are younger than the delay: the score is held back until one is old enough.
    await expect(tile).toHaveAttribute("data-state", "in", { timeout: 15_000 });
    for (let i = 0; i < 3; i++) {
      const now = await page.evaluate(() => {
        const t = document.querySelector<HTMLElement>('[data-game="401873063"]')!;
        const scores = [...t.querySelectorAll<HTMLElement>("[data-winner]")].map((e) => Number(e.lastElementChild!.textContent));
        return { cutoff: Number(document.querySelector<HTMLElement>('[data-testid="slate"]')!.dataset.cutoff), away: scores[0]!, home: scores[1]!, wp: t.querySelector<HTMLElement>("[data-wp]")?.dataset.wp, text: t.textContent };
      });
      // The score is one the game had by the cutoff, never a later one.
      const before = plays.filter((p) => at(p) <= now.cutoff);
      expect(before.some((p) => p.awayScore === now.away && p.homeScore === now.home)).toBe(true);
      const last = before.at(-1)!;
      expect(now.away + now.home).toBeLessThanOrEqual(last.awayScore + last.homeScore);
      expect(Number(now.wp)).toBeGreaterThan(0);
      expect(now.text).toMatch(/ ball · /);
      expect(now.text).toMatch(/Q\d /);
      await nothingNewer(page);
      await page.waitForTimeout(1500);
    }
    await expect(page).toHaveTitle("Live · NFL Hub");
  });

  test("a final game shows the winner and its pregame odds", async ({ page }) => {
    await open(page, "?replay=401873063&speed=100000");
    const tile = page.locator('[data-group="final"] [data-game="401873063"]');
    await expect(tile).toContainText("Final");
    await expect(tile.locator('[data-winner="true"]')).toContainText("SF");
    await expect(tile).toContainText("Hub pregame: SF 62%");
  });
});

test.describe("game page (M2-6)", () => {
  test("with a delay, every part of the page and the tab title stay at the delayed moment", async ({ page }) => {
    await open(page, "/game/401873063?replay=401873063&speed=90&from=2700", { liveDelaySeconds: 300, liveDelayOn: true });
    await expect(page.getByTestId("delay")).toContainText("Delayed 5:00");
    await expect(page.locator("[data-play]").first()).toBeVisible();
    await expect(page.getByTestId("wp-chart")).toBeVisible();
    await expect(page.getByTestId("compare")).toContainText("EPA per play");
    await expect(page.getByText("EPA estimated").first()).toBeVisible();
    await expect(page.getByTestId("box")).toContainText("No box score yet");
    for (let i = 0; i < 4; i++) {
      const now = await page.evaluate(() => {
        const s = document.querySelector<HTMLElement>('[data-testid="score"]')!;
        return { cutoff: Number(s.dataset.cutoff), last: s.dataset.lastPlay, score: document.querySelector('[data-testid="scoreline"]')!.textContent, title: document.title, points: Number(document.querySelector<HTMLElement>('[data-testid="wp-chart"]')!.dataset.points) };
      });
      const visible = plays.filter((p) => at(p) <= now.cutoff);
      const truth = visible.at(-1)!;
      expect(now.last).toBe(truth.id);
      expect(now.score).toBe(scoreAt(plays, now.cutoff));
      expect(now.title).toContain(`SF ${scoreAt(plays, now.cutoff)} DAL`);
      expect(now.points).toBeLessThanOrEqual(visible.length);
      // The newest drive is still going for this viewer: no result shown for it, unless he has just seen it score.
      const drive = await page.evaluate(() => ({ cutoff: Number(document.querySelector<HTMLElement>('[data-testid="score"]')!.dataset.cutoff), over: document.querySelector<HTMLElement>("[data-drive]")!.dataset.over }));
      expect(drive.over).toBe(String(justScored(plays, drive.cutoff)));
      // Its plays, opened, are checked for spoilers with the rest.
      const newest = page.locator("[data-drive]").first().getByRole("button");
      if ((await newest.getAttribute("aria-expanded")) === "false") await newest.click();
      await expect(page.locator("[data-drive] [data-play-ref]").first()).toBeVisible();
      await nothingNewer(page);
      await expect(page.getByTestId("score")).not.toHaveAttribute("data-last-play", now.last!);
    }
  });

  test("the field strip, swings and explainers follow the game", async ({ page }) => {
    await open(page, "/game/401873063?replay=401873063&speed=30&from=1500");
    // Between a touchdown and the kickoff there is no line of scrimmage to draw.
    await expect(page.getByTestId("field")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId("swings").locator("li")).toHaveCount(5);
    await expect(page.locator("[data-swing]")).toHaveCount(5);
    // M2-7: each stat opens its explainer, with an example from this game.
    await page.getByTestId("compare").getByRole("button", { name: "Success rate" }).click();
    const pop = page.getByRole("dialog", { name: "Success rate" });
    await expect(pop).toBeVisible();
    await expect(pop).toContainText("What is good");
    await expect(pop.locator("[data-example]")).toContainText("Q");
    await pop.getByRole("button", { name: "Close" }).click();
    await expect(pop).toBeHidden();
  });

  test("a finished game has the box score with player EPA, filters and the final title", async ({ page }) => {
    await open(page, "/game/401873063?replay=401873063&speed=100000");
    await expect(page.getByTestId("score")).toHaveAttribute("data-state", "final");
    await expect(page).toHaveTitle("SF 46–40 DAL · Final · NFL Hub");
    const box = page.getByTestId("box");
    await expect(box.locator('[data-group="passing"]')).toContainText("Brock Purdy");
    await expect(box.locator('[data-group="passing"] thead')).toContainText("EPA/db");
    await expect(box.locator('[data-group="passing"] tbody tr').first().locator("td").last()).toHaveText(/^[+−]\d\.\d\d$/);
    await page.getByRole("group", { name: "Team" }).getByRole("button", { name: "DAL" }).click();
    await expect(box.locator('[data-group="passing"]')).toContainText("Dak Prescott");
    // Scoring plays only: the final score's touchdown is first, every row a score.
    await page.getByRole("group", { name: "Show plays" }).getByRole("button", { name: "Scoring" }).click();
    const rows = page.locator("[data-play]");
    await expect(rows.first()).toContainText("TOUCHDOWN");
    expect(await rows.evaluateAll((els) => els.every((e) => (e as HTMLElement).dataset.scoring === "true"))).toBe(true);
    // Drives that are over show ESPN's result.
    await expect(page.locator('[data-drive][data-over="true"]').first()).toBeVisible();
    // Nothing is wider than the screen, phone included.
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
});
