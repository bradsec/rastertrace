// Paints cleanup actions (fills and erases) into the raster before it
// is traced, so profiles and settings apply to them like the rest of the
// artwork: a fill is traced in its color, an erase leaves a hole. Smooth
// strokes act on the reduced colors instead, so they leave as masks for
// the worker.
import { cleanupMaskSvg } from "./eraser.js?v=19";
import { parseHexColor } from "./color.js?v=3";

/** @typedef {import("./eraser.js").CleanupAction} CleanupAction */

/**
 * Coverage per action, cropped to its bounding box: { key, x, y, width,
 * height, bits }. A stroke grows while it is drawn, so the key includes
 * its point count.
 * @type {WeakMap<CleanupAction, { key: string, x: number, y: number, width: number, height: number, bits: Uint8Array }>}
 */
const masks = new WeakMap();

/**
 * Pixel box that holds everything the action can cover, clipped to the
 * image, so only that part is read back.
 * @param {import("./eraser.js").CleanupShape} shape
 * @param {number} width
 * @param {number} height
 * @returns {{ x0: number, y0: number, x1: number, y1: number }}
 */
function actionBox(shape, width, height) {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  /** @type {(ax: number, ay: number, bx: number, by: number) => void} */
  const add = (ax, ay, bx, by) => {
    x0 = Math.min(x0, ax);
    y0 = Math.min(y0, ay);
    x1 = Math.max(x1, bx);
    y1 = Math.max(y1, by);
  };
  // Room for anti-aliasing and pixel-exact snapping.
  let pad = 2;
  if (shape.type === "composite") {
    for (const part of shape.parts) {
      const box = actionBox(part.shape, width, height);
      if (box.x1 > box.x0 && box.y1 > box.y0) add(box.x0, box.y0, box.x1, box.y1);
    }
  } else if (shape.type === "rect") {
    const { x, y } = shape;
    add(x * width, y * height, (x + shape.width) * width, (y + shape.height) * height);
  } else if (shape.type === "ellipse") {
    const { cx, cy, rx, ry } = shape;
    add((cx - rx) * width, (cy - ry) * height, (cx + rx) * width, (cy + ry) * height);
  } else {
    if (!shape.type) pad += shape.diameter * Math.min(width, height);
    for (const points of shape.type === "region" ? shape.loops : [shape.points]) {
      for (const { x, y } of points) add(x * width, y * height, x * width, y * height);
    }
  }
  return {
    x0: Math.max(0, Math.floor(x0 - pad)),
    y0: Math.max(0, Math.floor(y0 - pad)),
    x1: Math.min(width, Math.ceil(x1 + pad)),
    y1: Math.min(height, Math.ceil(y1 + pad)),
  };
}

/**
 * @param {CleanupAction} action
 * @param {number} width
 * @param {number} height
 * @param {boolean} pixelExact
 */
async function coverage(action, width, height, pixelExact) {
  const key = `${width}x${height}:${pixelExact}:${"points" in action ? action.points.length : 0}`;
  const cached = masks.get(action);
  if (cached?.key === key) return cached;
  const box = actionBox(action, width, height);
  const cropWidth = box.x1 - box.x0;
  const cropHeight = box.y1 - box.y0;
  if (!(cropWidth > 0 && cropHeight > 0)) {
    const empty = { key, x: 0, y: 0, width: 0, height: 0, bits: new Uint8Array(0) };
    masks.set(action, empty);
    return empty;
  }
  const svg = cleanupMaskSvg(action, width, height, { pixelExact });
  const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
  let rgba;
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = new OffscreenCanvas(width, height);
    const ctx = /** @type {OffscreenCanvasRenderingContext2D} */ (
      canvas.getContext("2d", { willReadFrequently: true })
    );
    ctx.drawImage(image, 0, 0, width, height);
    rgba = ctx.getImageData(box.x0, box.y0, cropWidth, cropHeight).data;
  } finally {
    URL.revokeObjectURL(url);
  }
  // Half coverage or more counts, so painted edges stay crisp instead of
  // adding anti-alias blends for the color reduction to sort out.
  let x0 = cropWidth;
  let y0 = cropHeight;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < cropHeight; y++) {
    for (let x = 0; x < cropWidth; x++) {
      if (rgba[(y * cropWidth + x) * 4] < 128) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  const boxWidth = Math.max(0, x1 - x0 + 1);
  const boxHeight = Math.max(0, y1 - y0 + 1);
  const bits = new Uint8Array(boxWidth * boxHeight);
  for (let y = 0; y < boxHeight; y++) {
    for (let x = 0; x < boxWidth; x++) {
      bits[y * boxWidth + x] = rgba[((y + y0) * cropWidth + x + x0) * 4] >= 128 ? 1 : 0;
    }
  }
  const mask = { key, x: box.x0 + x0, y: box.y0 + y0, width: boxWidth, height: boxHeight, bits };
  masks.set(action, mask);
  return mask;
}

/**
 * A copy of `imageData` with `actions` painted in order: a fill sets its
 * color fully opaque, an erase clears alpha, a smooth stroke is skipped
 * (see smoothRegions). `pixelExact` draws strokes
 * on the pixel grid, matching how Pixel exact traces.
 * @param {ImageData} imageData
 * @param {CleanupAction[]} actions
 */
export async function bakeCleanup(imageData, actions, { pixelExact = false } = {}) {
  const { width, height } = imageData;
  const data = new Uint8ClampedArray(imageData.data);
  for (const action of actions) {
    if (action.mode === "smooth") continue;
    const mask = await coverage(action, width, height, pixelExact);
    const color = action.mode === "fill" ? parseHexColor(action.color) : null;
    for (let y = 0; y < mask.height; y++) {
      for (let x = 0; x < mask.width; x++) {
        if (!mask.bits[y * mask.width + x]) continue;
        const i = ((y + mask.y) * width + x + mask.x) * 4;
        if (color) {
          data[i] = color[0];
          data[i + 1] = color[1];
          data[i + 2] = color[2];
          data[i + 3] = 255;
        } else {
          data[i + 3] = 0;
        }
      }
    }
  }
  return new ImageData(data, width, height);
}

// A smooth stroke flattens bumps up to about this share of its diameter.
const SMOOTH_SHARE = 1 / 4;

/**
 * The smooth strokes among `actions` as smoothLabels regions of an image
 * `width` by `height`, in drawing order.
 * @param {CleanupAction[]} actions
 * @param {number} width
 * @param {number} height
 * @param {{ pixelExact?: boolean }} [options]
 */
export async function smoothRegions(actions, width, height, { pixelExact = false } = {}) {
  const regions = [];
  for (const action of actions) {
    if (action.mode !== "smooth") continue;
    const mask = await coverage(action, width, height, pixelExact);
    if (!mask.width || !mask.height) continue;
    const { x, y, bits } = mask;
    const radius =
      ("diameter" in action ? action.diameter : 0) * Math.min(width, height) * SMOOTH_SHARE;
    regions.push({ x, y, width: mask.width, height: mask.height, bits, radius });
  }
  return regions;
}
