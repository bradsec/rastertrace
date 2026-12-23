import { expect, test } from "@playwright/test";

// Rotation, inversion and undo change the picture before its retrace lands.

async function traced(page, action) {
  await page.evaluate(() => (document.getElementById("status").textContent = ""));
  await action();
  await expect(page.locator("#status")).toContainText(/Traced \d/, { timeout: 60_000 });
  await expect(page.locator("#tracing-veil")).toBeHidden();
}

/** A 400x100 PNG: black, with a transparent square in the middle. */
async function holedPng(page) {
  const base64 = await page.evaluate(async () => {
    const canvas = new OffscreenCanvas(400, 100);
    const ctx = canvas.getContext("2d");
    ctx.fillRect(0, 0, 400, 100);
    ctx.clearRect(199, 49, 2, 2);
    const bytes = new Uint8Array(await (await canvas.convertToBlob()).arrayBuffer());
    let binary = "";
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return btoa(binary);
  });
  return { name: "wide.png", mimeType: "image/png", buffer: Buffer.from(base64, "base64") };
}

const exportsDisabled = () =>
  ["copy-svg", "download", "download-png", "download-pdf", "download-dxf"].map(
    (id) => /** @type {HTMLButtonElement} */ (document.getElementById(id)).disabled,
  );

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto("/");
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  const file = await holedPng(page);
  await traced(page, () => page.locator("#file-input").setInputFiles(file));
});

test("exports are off from a rotation until its trace lands", async ({ page }) => {
  expect(await page.evaluate(exportsDisabled)).toEqual([false, false, false, false, false]);
  await traced(page, async () => {
    const seen = await page.evaluate(async () => {
      const states = [];
      const button = /** @type {HTMLButtonElement} */ (document.getElementById("download-pdf"));
      const observer = new MutationObserver(() => states.push(button.disabled));
      observer.observe(button, { attributes: true, attributeFilter: ["disabled"] });
      document.getElementById("rotate-right").click();
      while (!states.length) await new Promise((resolve) => setTimeout(resolve, 5));
      observer.disconnect();
      return states[0];
    });
    expect(seen).toBe(true);
  });
  expect(await page.evaluate(exportsDisabled)).toEqual([false, false, false, false, false]);
  const svg = await page.evaluate(async () => {
    const view = /** @type {HTMLImageElement} */ (document.getElementById("result-view"));
    return (await fetch(view.src)).text();
  });
  expect(svg).toMatch(/width="100" height="400"/);
});

test("a file that fails to open mid-rotation leaves rotation usable", async ({ page }) => {
  await page.evaluate(() => {
    document.getElementById("rotate-right").click();
    const data = new DataTransfer();
    data.items.add(new File(["not an image"], "broken.png", { type: "image/png" }));
    const input = /** @type {HTMLInputElement} */ (document.getElementById("file-input"));
    input.files = data.files;
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await expect(page.locator("#error")).toContainText("Use a PNG, JPEG", { timeout: 60_000 });
  await expect(page.locator("#rotate-right")).toBeEnabled({ timeout: 60_000 });
  await expect(page.locator("#download-pdf")).toBeEnabled({ timeout: 60_000 });
  await traced(page, () => page.locator("#rotate-right").click());
});

test("a stencil keeps small transparent holes through outline smoothing", async ({ page }) => {
  await traced(page, () => page.locator("#export-profile").selectOption("monoBlack"));
  await traced(page, () =>
    page.evaluate(() => {
      for (const [id, value] of [
        ["speckle", "0"],
        ["smooth-outlines", "4"],
      ]) {
        const input = /** @type {HTMLInputElement} */ (document.getElementById(id));
        input.value = value;
        input.dispatchEvent(new Event("input", { bubbles: true }));
        input.dispatchEvent(new Event("change", { bubbles: true }));
      }
    }),
  );
  const alpha = await page.evaluate(async () => {
    const view = /** @type {HTMLImageElement} */ (document.getElementById("result-view"));
    const image = new Image();
    image.src = view.src;
    await image.decode();
    const canvas = new OffscreenCanvas(4000, 1000);
    const ctx = canvas.getContext("2d");
    ctx.drawImage(image, 0, 0, 4000, 1000);
    return [ctx.getImageData(2000, 500, 1, 1).data[3], ctx.getImageData(500, 500, 1, 1).data[3]];
  });
  expect(alpha[0]).toBeLessThan(128);
  expect(alpha[1]).toBe(255);
});

test("a background color chosen on an inverted image is saved uninverted", async ({ page }) => {
  await page.evaluate(() => {
    for (const details of document.querySelectorAll("aside details")) details.open = true;
  });
  await page.locator("#transparent").selectOption("custom");
  await page.locator("#knockout-color").fill("#ffffff");
  await traced(page, () => page.locator("#invert-image").click());
  await expect(page.locator("#knockout-color")).toHaveValue("#000000");
  await page.locator("#knockout-color").dispatchEvent("change");
  await page.reload();
  await expect(page.locator("#knockout-color")).toHaveValue("#ffffff");
});

test("a trace that lands while the image rotates is dropped quietly", async ({ page }) => {
  await page.evaluate(() => {
    const convert = OffscreenCanvas.prototype.convertToBlob;
    OffscreenCanvas.prototype.convertToBlob = async function (...args) {
      await new Promise((resolve) => setTimeout(resolve, 2500));
      return convert.apply(this, args);
    };
    const errors = (/** @type {any} */ (window).seenErrors = []);
    const banner = document.getElementById("error");
    new MutationObserver(() => {
      if (banner.textContent) errors.push(banner.textContent);
    }).observe(banner, { childList: true, characterData: true, subtree: true });
  });
  // Start a trace, then rotate before it can finish.
  await traced(page, () =>
    page.evaluate(async () => {
      const mode = /** @type {HTMLInputElement} */ (
        document.querySelector('input[name="mode"][value="polygon"]')
      );
      mode.click();
      const veil = document.getElementById("tracing-veil");
      while (veil.hidden) await new Promise((resolve) => setTimeout(resolve, 1));
      document.getElementById("rotate-right").click();
    }),
  );
  expect(await page.evaluate(() => /** @type {any} */ (window).seenErrors)).toEqual([]);
});
