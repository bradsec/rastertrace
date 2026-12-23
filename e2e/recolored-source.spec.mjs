import { expect, test } from "@playwright/test";

// Color auto-detection measures the opened image; Invert and Grayscale
// change its colors afterwards.

async function traced(page, action) {
  await page.evaluate(() => (document.getElementById("status").textContent = ""));
  await action();
  await expect(page.locator("#status")).toContainText(/Traced \d/, { timeout: 60_000 });
  await expect(page.locator("#tracing-veil")).toBeHidden();
}

async function fills(page) {
  const svg = await page.evaluate(async () => {
    const view = /** @type {HTMLImageElement} */ (document.getElementById("result-view"));
    return (await fetch(view.src)).text();
  });
  return [...new Set([...svg.matchAll(/fill="(#[0-9a-f]{6})"/gi)].map((m) => m[1]))].sort();
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto("/");
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  const base64 = await page.evaluate(async () => {
    const canvas = new OffscreenCanvas(300, 200);
    const ctx = canvas.getContext("2d");
    for (const [color, x, w] of [
      ["#ffffff", 0, 300],
      ["#d02020", 40, 80],
      ["#2040c0", 180, 80],
    ]) {
      ctx.fillStyle = String(color);
      ctx.fillRect(Number(x), 0, Number(w), 150);
    }
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 150, 300, 50);
    const bytes = new Uint8Array(await (await canvas.convertToBlob()).arrayBuffer());
    return btoa(String.fromCharCode(...bytes));
  });
  const buffer = Buffer.from(base64, "base64");
  await traced(page, () =>
    page.locator("#file-input").setInputFiles({ name: "flat.png", mimeType: "image/png", buffer }),
  );
  expect(await fills(page)).toEqual(["#2040C0", "#D02020", "#FFFFFF"]);
});

test("invert traces the inverted colors", async ({ page }) => {
  await traced(page, () => page.locator("#invert-image").click());
  expect(await fills(page)).toEqual(["#000000", "#2FDFDF", "#DFBF3F"]);
  await traced(page, () => page.locator("#invert-image").click());
  expect(await fills(page)).toEqual(["#2040C0", "#D02020", "#FFFFFF"]);
});

test("grayscale traces only grays", async ({ page }) => {
  await traced(page, () =>
    page.evaluate(() =>
      /** @type {HTMLInputElement} */ (document.getElementById("grayscale")).click(),
    ),
  );
  const grays = await fills(page);
  expect(grays.length).toBeGreaterThan(1);
  for (const fill of grays) expect(fill).toMatch(/^#(..)\1\1$/);
});
