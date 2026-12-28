import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { serveFixtures } from "./data.ts";

// The findings of docs/qa/2026-12-28-M2.md that only show on the page. Real recordings,
// changed the way ESPN was seen to change them.

type Json = Record<string, unknown>;
interface Play extends Json {
  id: string;
  text: string;
  homeScore: number;
  awayScore: number;
  scoringType?: { name: string };
}
interface Summary extends Json {
  header: { id: string; competitions: { date: string; status: { type: Json }; competitors: { homeAway: string; score: string }[] }[] };
  drives: { previous: { plays: Play[] }[] };
}
const ID = "401873063";
const full = JSON.parse(readFileSync(join(import.meta.dirname, `../app/src/lib/espn/fixtures/summary-${ID}.json`), "utf8")) as Summary;
const board = JSON.parse(readFileSync(join(import.meta.dirname, "../app/src/lib/espn/fixtures/scoreboard-2026-11-16.json"), "utf8")) as { events: { id: string; date: string; competitions: { timeValid?: boolean; status: { type: Json }; competitors: { team: { id: string } }[] }[] }[] };

/** The game cut off after its first `n` plays, still going. */
function upTo(n: number): Summary {
  const g = structuredClone(full);
  let left = n;
  g.drives.previous = g.drives.previous.flatMap((d) => {
    const plays = d.plays.slice(0, left);
    left -= plays.length;
    return plays.length ? [{ ...d, plays }] : [];
  });
  const last = g.drives.previous.at(-1)!.plays.at(-1)!;
  const comp = g.header.competitions[0]!;
  comp.status = { type: { state: "in" } };
  for (const c of comp.competitors) c.score = String(c.homeAway === "home" ? last.homeScore : last.awayScore);
  return g;
}

async function open(page: Page, hash: string, answer: { summary?: () => unknown; scoreboard?: () => unknown }, prefs?: Json) {
  page.on("pageerror", (err) => {
    throw err;
  });
  if (prefs) await page.addInitScript((p) => localStorage.setItem("nfl-hub:prefs:v1", JSON.stringify(p)), prefs);
  await serveFixtures(page);
  await page.route(/site\.api\.espn\.com/, (route) => {
    const body = route.request().url().includes("/summary") ? answer.summary?.() : (answer.scoreboard ?? (() => board))();
    if (body === undefined) return route.fulfill({ status: 404, headers: { "access-control-allow-origin": "*" }, body: "" });
    return route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(body) });
  });
  await page.goto(`./#/live${hash}`);
}

test("a timeout row that says 0 to 0 does not reset the score (1)", async ({ page }) => {
  const plays = full.drives.previous.flatMap((d) => d.plays);
  const n = plays.findIndex((p, i) => i > 120 && /timeout/i.test(String((p.type as Json).text))) + 1;
  const g = upTo(n);
  const row = g.drives.previous.at(-1)!.plays.at(-1)!;
  const right = `${row.awayScore}–${row.homeScore}`;
  Object.assign(row, { homeScore: 0, awayScore: 0 });
  await open(page, `/game/${ID}`, { summary: () => g });
  await expect(page.getByTestId("scoreline")).toHaveText(right);
  expect(right).not.toBe("0–0");
  await expect(page).toHaveTitle(new RegExp(right));
});

test("one play stamped a day late does not freeze the game for a delayed viewer (2)", async ({ page }) => {
  const g = structuredClone(full);
  const plays = g.drives.previous.flatMap((d) => d.plays);
  plays[20]!.wallclock = new Date(Date.parse(String(plays[20]!.wallclock)) + 86_400_000).toISOString();
  await page.clock.setFixedTime(Date.parse(String(plays.at(-1)!.wallclock)) + 10 * 60_000);
  await open(page, `/game/${ID}`, { summary: () => g }, { liveDelaySeconds: 30, liveDelayOn: true });
  await expect(page.getByTestId("score")).toHaveAttribute("data-state", "final");
  await expect(page.getByTestId("scoreline")).toHaveText("46–40");
});

test("when ESPN adds the try to a touchdown it already sent, the whole page follows (9)", async ({ page }) => {
  const plays = full.drives.previous.flatMap((d) => d.plays);
  const i = plays.findIndex((p) => p.scoringType?.name === "touchdown" && /extra point is GOOD/.test(p.text));
  const after = upTo(i + 1);
  const before = structuredClone(after);
  const td = before.drives.previous.at(-1)!.plays.at(-1)!;
  const home = td.homeScore > plays[i - 1]!.homeScore;
  td.text = td.text.replace(/TOUCHDOWN\..*$/s, "TOUCHDOWN.");
  if (home) td.homeScore--;
  else td.awayScore--;
  let copy = before;
  await page.clock.install();
  await open(page, `/game/${ID}`, { summary: () => copy });
  const row = page.locator("[data-play]").first();
  await expect(row).toContainText(`SF ${td.awayScore} – ${td.homeScore} DAL`);
  copy = after;
  await page.clock.runFor(11_000);
  await expect(page.getByTestId("scoreline")).toHaveText(`${plays[i]!.awayScore}–${plays[i]!.homeScore}`);
  await expect(row).toContainText(`SF ${plays[i]!.awayScore} – ${plays[i]!.homeScore} DAL`);
  await expect(row).toContainText("extra point is GOOD");
  // The drive ended with the score: nobody has the ball (16).
  await expect(page.locator("[data-drive]").first()).toHaveAttribute("data-over", "true");
  await expect(page.getByTestId("score").getByLabel("has the ball")).toHaveCount(0);
});

test("a game that ends while you watch keeps your place, your filter and the open drive (6)", async ({ page }) => {
  let copy = upTo(195);
  let asked = 0;
  await page.clock.install();
  await open(page, `/game/${ID}`, { summary: () => copy });
  // The official file takes its time to say it does not exist yet.
  await page.route(/live\/official/, async (route) => {
    asked++;
    await new Promise((r) => setTimeout(r, 700));
    await route.fulfill({ status: 404, body: "" });
  });
  await page.getByRole("button", { name: "Scoring", exact: true }).click();
  const drive = page.locator("[data-drive]").nth(1);
  await drive.getByRole("button").click();
  await drive.scrollIntoViewIfNeeded();
  const top = await page.evaluate(() => scrollY);
  expect(top).toBeGreaterThan(100);
  await page.evaluate(() => {
    const w = window as unknown as { gone: number };
    w.gone = 0;
    new MutationObserver(() => {
      if (!document.querySelector('[data-testid="drives"]')) w.gone++;
    }).observe(document.body, { childList: true, subtree: true });
  });
  copy = structuredClone(full);
  await page.clock.runFor(11_000);
  await expect(page.getByTestId("score")).toHaveAttribute("data-state", "final");
  await expect(page.getByTestId("story")).toBeVisible();
  await expect.poll(() => asked).toBe(1);
  expect(await page.evaluate(() => (window as unknown as { gone: number }).gone)).toBe(0);
  expect(await page.evaluate(() => scrollY)).toBeGreaterThan(100);
  await expect(page.locator("[data-drive] [aria-expanded=true]")).toHaveCount(1);
  expect(await page.locator("[data-play]").count()).toBe(await page.locator("[data-play][data-scoring]").count());
});

test("a week without kickoff times and a round without teams say so (7, 8)", async ({ page }) => {
  const week = structuredClone(board);
  for (const e of week.events) {
    // As ESPN sends week 18 in December: midnight in New York, not to be read as a time.
    e.date = "2027-01-10T05:00Z";
    Object.assign(e.competitions[0]!, { timeValid: false, status: { type: { state: "pre", shortDetail: "TBD" } } });
  }
  let answer: unknown = week;
  await open(page, "", { scoreboard: () => answer });
  const tile = page.locator("[data-game]").first();
  await expect(tile).toContainText("Sun, Jan 10, time not set");
  await expect(page.getByTestId("slate")).not.toContainText("12:00");
  const round = structuredClone(week);
  for (const e of round.events) e.competitions[0]!.competitors.forEach((c, i) => (c.team.id = String(-1 - i)));
  answer = round;
  await page.reload();
  await expect(page.getByText("The teams are not known yet")).toBeVisible();
  await expect(page.getByTestId("slate")).not.toContainText("not responding");
});

test("a finished game does not offer to sync to it (14)", async ({ page }) => {
  await open(page, `/game/${ID}`, { summary: () => full });
  await expect(page.getByTestId("story")).toBeVisible();
  await page.getByRole("button", { name: "Adjust" }).click();
  await expect(page.getByRole("button", { name: "5 seconds more delay" })).toBeVisible();
  await expect(page.locator("[data-sync-play]")).toHaveCount(0);
});

test("a file that did not come through is asked for again on the next page (17)", async ({ page }) => {
  await open(page, `/game/${ID}`, { summary: () => full });
  await expect(page.getByTestId("epa-source").first()).toBeVisible();
  let down = true;
  await page.route(/data\/live\/ep-table/, (route) => (down ? route.abort() : route.fallback()));
  await page.reload();
  await expect(page.getByTestId("story")).toBeVisible();
  await expect(page.getByTestId("epa-source")).toHaveCount(0);
  down = false;
  await page.getByRole("link", { name: "All games" }).click();
  await expect(page.locator("[data-game]").first()).toBeVisible();
  await page.goBack();
  await expect(page.getByTestId("epa-source").first()).toBeVisible();
});

test("addresses that lead nowhere say so, with a way on (17, 19)", async ({ page }) => {
  await open(page, "/nonsense", {});
  await expect(page.getByText("There is no page at this address")).toBeVisible();
  await page.getByRole("link", { name: "See this week’s games" }).click();
  await expect(page.locator("[data-game]").first()).toBeVisible();
  await page.goto("./#/live/game/999");
  await expect(page.getByText("ESPN has no game at this address")).toBeVisible();
  await expect(page.locator("main")).not.toContainText("HTTP");
});

test("the arrow keys step through the win probability chart (20)", async ({ page }) => {
  await open(page, `/game/${ID}`, { summary: () => full });
  await page.getByTestId("wp-chart").focus();
  await page.keyboard.press("ArrowLeft");
  const read = page.locator("[role=status]").filter({ hasText: /DAL/ }).first();
  await expect(read).toContainText("won");
  await page.keyboard.press("ArrowLeft");
  await expect(read).toContainText("% to win");
});
