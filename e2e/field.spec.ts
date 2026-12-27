import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { serveFixtures } from "./data.ts";

// The field (ui/field) on a real season: what is drawn is what the zone tables say, and
// everything on the canvas can also be read, reached by keyboard and seen as a table.

const player = JSON.parse(readFileSync(join(import.meta.dirname, "fixtures/data/players/2025/players/00-0026498.json"), "utf8")) as {
  reg: { zones: { passing: { cells: { att: number; comp: number; yards: number; td: number; int: number }[]; unknown: number } } };
};
const cells = player.reg.zones.passing.cells;
const total = (k: "att" | "comp" | "td" | "int") => cells.reduce((t, c) => t + c[k], 0);

const field = (page: Page) => page.getByRole("figure", { name: /Matthew Stafford/ });
const status = (page: Page) => field(page).getByRole("status");
/** A fingerprint of the canvas, to see that it was redrawn. */
const picture = (page: Page) => field(page).locator("canvas").evaluate((c: HTMLCanvasElement) => [...c.toDataURL()].reduce((h, x) => (h * 31 + x.charCodeAt(0)) | 0, 7));

test.beforeEach(async ({ page }) => {
  page.on("pageerror", (err) => {
    throw err;
  });
  await serveFixtures(page);
  await page.goto("./#/styleguide");
  await expect(field(page)).toBeVisible();
});

test("the field's numbers are the zone table's, for every zone", async ({ page }) => {
  await field(page).getByText("The numbers by zone").click();
  const rows = field(page).locator("tbody tr");
  await expect(rows).toHaveCount(12);
  for (const [i, c] of cells.entries()) {
    const td = rows.nth(i).locator("td");
    expect(await td.nth(0).innerText()).toMatch(new RegExp(`^${c.att}\\b`));
    if (c.att) expect(await td.nth(1).innerText()).toMatch(new RegExp(`^${Math.round((c.comp / c.att) * 100)}%`));
    await expect(td.nth(2)).toHaveText(String(c.yards));
    await expect(td.nth(3)).toHaveText(String(c.td));
    await expect(td.nth(4)).toHaveText(String(c.int));
  }
  const chips = field(page).getByRole("group", { name: "Show results" });
  await expect(chips.getByRole("button", { name: "Interception" })).toHaveText(new RegExp(`${total("int")}$`));
  await expect(chips.getByRole("button", { name: "Touchdown" })).toHaveText(new RegExp(`${total("td")}$`));
  await expect(chips.getByRole("button", { name: "Incomplete" })).toHaveText(new RegExp(`${total("att") - total("comp") - total("int")}$`));
});

test("a throw is read by keyboard, by tapping, and only while its result is shown", async ({ page }) => {
  const next = field(page).getByRole("button", { name: "Next throw" });
  await next.focus();
  await page.keyboard.press("Enter");
  await expect(status(page)).toContainText(/Matthew Stafford/);
  await expect(status(page)).toContainText(/Week 1 .*Q1 .*EPA [+−]\d/);
  await expect(field(page).getByText(`1 of ${total("att")}`)).toBeVisible();

  const only = field(page).getByRole("group", { name: "Show results" });
  for (const r of ["Complete", "Touchdown", "Incomplete"]) await only.getByRole("button", { name: new RegExp(`^${r}`) }).click();
  await expect(status(page)).toHaveText("");
  await next.click();
  await expect(field(page).getByText(`1 of ${total("int")}`)).toBeVisible();
  await expect(status(page)).toContainText("Interception");

  // With every result back, pressing where one throw is drawn picks one, and pressing the sky lets go.
  for (const r of ["Complete", "Touchdown", "Incomplete"]) await only.getByRole("button", { name: new RegExp(`^${r}`) }).click();
  const box = (await field(page).locator("canvas").boundingBox())!;
  await field(page).locator("canvas").click({ position: { x: box.width * 0.5, y: 4 } });
  await expect(status(page)).toHaveText("");
  // From above, the middle of the left third a few yards downfield is solid with throws.
  await field(page).getByRole("button", { name: "Overhead" }).click();
  await page.waitForTimeout(700);
  const above = (await field(page).locator("canvas").boundingBox())!;
  await field(page).locator("canvas").click({ position: { x: above.width / 2, y: above.height * 0.78 } });
  await expect(status(page)).toContainText(/ middle/);
});

test("the camera rises to overhead and back, and the field turns by button and by dragging", async ({ page }) => {
  const reset = field(page).getByRole("button", { name: "Reset" });
  await expect(reset).toBeDisabled();
  const square = await picture(page);
  await field(page).getByRole("button", { name: "Turn left" }).click();
  await expect(reset).toBeEnabled();
  await expect.poll(() => picture(page)).not.toBe(square);
  await reset.click();
  await expect.poll(() => picture(page)).toBe(square);

  const canvas = field(page).locator("canvas");
  await canvas.scrollIntoViewIfNeeded();
  const box = (await canvas.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 90, box.y + box.height / 2, { steps: 6 });
  await page.mouse.up();
  await expect(reset).toBeEnabled();

  await field(page).getByRole("button", { name: "Overhead" }).click();
  await expect(field(page).getByRole("button", { name: "Turn left" })).toHaveCount(0);
  await field(page).getByRole("button", { name: "Broadcast" }).click();
  await expect(reset).toBeDisabled();
  await page.mouse.move(0, 0);
  await expect.poll(() => picture(page)).toBe(square);
});

test("with reduced motion the camera is there at once", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await field(page).getByRole("button", { name: "Overhead" }).click();
  const above = await picture(page);
  await page.waitForTimeout(700);
  expect(await picture(page)).toBe(above);
});

test("the league comparison shades the zones and the page never scrolls sideways", async ({ page }) => {
  const plain = await picture(page);
  for (const mode of ["How often", "EPA each"]) {
    await field(page).getByRole("group", { name: "Against the league" }).getByRole("button", { name: mode }).click();
    await expect.poll(() => picture(page)).not.toBe(plain);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
});
