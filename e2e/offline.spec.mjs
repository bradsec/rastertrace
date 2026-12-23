// The service worker caches the whole app when it installs, on the first
// visit, so the next one works offline.
import { expect, test } from "@playwright/test";
import path from "node:path";

test.use({ serviceWorkers: "allow" });

test("the app caches itself and reloads offline", async ({ page, context }) => {
  test.setTimeout(90_000);
  await page.goto("/");
  await page.evaluate(() => navigator.serviceWorker.ready);
  // The first load ran before the worker took control.
  await page.reload();
  await expect
    .poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller)))
    .toBe(true);
  await page.locator("#try-sample").click();
  await expect(page.locator("#status")).toContainText(/Traced \d/, { timeout: 60_000 });
  await page.locator("#magic-wand").click();
  const box = await page.locator("#result-view").boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);

  const cached = () =>
    page.evaluate(async () => {
      const urls = [];
      for (const key of await caches.keys()) {
        for (const request of await (await caches.open(key)).keys()) urls.push(request.url);
      }
      return urls.map((url) => new URL(url).pathname);
    });
  // WebKit fetches a worker's main script past the service worker, so
  // only the page's own assets and the worker's imports are checked.
  await expect
    .poll(cached)
    .toEqual(
      expect.arrayContaining(["/", "/js/app.js", "/js/background.js", "/js/wand-pipeline.js"]),
    );
  expect((await cached()).some((p) => p.endsWith(".wasm"))).toBe(true);

  // Playwright's WebKit fails offline navigations with "internal error"
  // even with every asset cached, so only Chromium reloads.
  if (test.info().project.name !== "chromium") return;
  await context.setOffline(true);
  await page.reload();
  await page.locator("#try-sample").click();
  await expect(page.locator("#status")).toContainText(/Traced \d/, { timeout: 60_000 });
  await context.setOffline(false);
});

test("one visit is enough to work offline", async ({ page, context }) => {
  test.setTimeout(90_000);
  await page.goto("/");
  await page.evaluate(() => navigator.serviceWorker.ready);
  const cached = await page.evaluate(async () => {
    const urls = [];
    for (const key of await caches.keys()) {
      for (const request of await (await caches.open(key)).keys()) urls.push(request.url);
    }
    return urls.map((url) => new URL(url).pathname);
  });
  expect(cached).toEqual(
    expect.arrayContaining([
      "/",
      "/css/base.css",
      "/assets/icons/lucide/hand.svg",
      "/js/app.js",
      "/js/worker.js",
      "/js/wand-worker.js",
      "/pkg/rastertrace_wasm.js",
      "/pkg/rastertrace_wasm_bg.wasm",
    ]),
  );

  // See above: Playwright's WebKit cannot reload offline.
  if (test.info().project.name !== "chromium") return;
  await context.setOffline(true);
  await page.reload();
  await page.locator("#file-input").setInputFiles(path.resolve("android-chrome-192x192.png"));
  await expect(page.locator("#status")).toContainText(/Traced \d/, { timeout: 60_000 });
  await context.setOffline(false);
});
