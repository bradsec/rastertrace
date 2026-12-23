import { test } from "node:test";
import assert from "node:assert/strict";
import {
  bitmapOperationIsCurrent,
  decodeImage,
  MAX_IMAGE_BYTES,
  orientSize,
  fitDecodeSize,
  invertBitmap,
  invertRGBA,
  rotateBitmap,
  sniffImageSize,
  Tracer,
} from "../js/pipeline.js";

function blob(bytes, type = "image/png") {
  return new Blob([Uint8Array.from(bytes)], { type });
}

test("sniffImageSize reads PNG dimensions without decoding pixels", async () => {
  const bytes = [
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 0x49, 0x48, 0x44, 0x52, 0, 0,
    0x10, 0, 0, 0, 0x08, 0,
  ];
  assert.deepEqual(await sniffImageSize(blob(bytes)), { width: 4096, height: 2048 });
});

test("decodeImage uses known intrinsic dimensions for a bounded decode", async () => {
  const original = globalThis.createImageBitmap;
  let receivedOptions;
  globalThis.createImageBitmap = async (_file, options) => {
    receivedOptions = options;
    return { width: options.resizeWidth, height: 1024 };
  };
  try {
    const result = await decodeImage(blob([]), 2048, { width: 8192, height: 4096 });
    assert.deepEqual(receivedOptions, {
      resizeWidth: 2048,
      resizeQuality: "high",
    });
    assert.deepEqual(result, { width: 2048, height: 1024 });
  } finally {
    globalThis.createImageBitmap = original;
  }
});

test("decodeImage omits resize options when the source fits", async () => {
  const original = globalThis.createImageBitmap;
  let receivedOptions = "not called";
  globalThis.createImageBitmap = async (_file, options) => {
    receivedOptions = options;
    return { width: 300, height: 200 };
  };
  try {
    await decodeImage(blob([]), 2048, { width: 300, height: 200 });
    assert.equal(receivedOptions, undefined);
  } finally {
    globalThis.createImageBitmap = original;
  }
});

test("decodeImage lets WebP retain its oriented aspect ratio when resized", async () => {
  const original = globalThis.createImageBitmap;
  let receivedOptions;
  globalThis.createImageBitmap = async (_file, options) => {
    receivedOptions = options;
    return { width: 2048, height: 1024 };
  };
  try {
    await decodeImage(blob([], "image/webp"), 2048, { width: 8192, height: 4096 });
    assert.deepEqual(receivedOptions, { resizeWidth: 2048, resizeQuality: "high" });
  } finally {
    globalThis.createImageBitmap = original;
  }
});

test("decodeImage sets only the resize width for oversized JPEG", async () => {
  const original = globalThis.createImageBitmap;
  let receivedOptions;
  globalThis.createImageBitmap = async (_file, options) => {
    receivedOptions = options;
    return { width: 2048, height: 1024 };
  };
  try {
    await decodeImage(blob([], "image/jpeg"), 2048, { width: 8192, height: 4096 });
    assert.deepEqual(receivedOptions, { resizeWidth: 2048, resizeQuality: "high" });
  } finally {
    globalThis.createImageBitmap = original;
  }
});

test("decodeImage rejects unknown formats before browser decoding", async () => {
  const original = globalThis.createImageBitmap;
  let decoded = false;
  globalThis.createImageBitmap = async () => {
    decoded = true;
  };
  try {
    await assert.rejects(decodeImage(blob([1, 2, 3])), /Use a PNG, JPEG, WebP, GIF, or BMP/);
    assert.equal(decoded, false);
  } finally {
    globalThis.createImageBitmap = original;
  }
});

test("decodeImage rejects invalid and excessive source dimensions", async () => {
  await assert.rejects(
    decodeImage({ size: 50 * 1024 * 1024 + 1 }, 2048, { width: 1, height: 1 }),
    /50 MB or smaller/,
  );
  await assert.rejects(
    decodeImage(blob([]), 2048, { width: 0, height: 100 }),
    /dimensions are invalid/,
  );
  await assert.rejects(
    decodeImage(blob([]), 2048, { width: 20_000, height: 20_000 }),
    /100 megapixel/,
  );
});

test("bitmapOperationIsCurrent rejects stale loads and replaced bitmaps", () => {
  const bitmap = {};
  const state = { loadToken: 3, bitmap };
  assert.equal(bitmapOperationIsCurrent(state, 3, bitmap), true);
  assert.equal(bitmapOperationIsCurrent(state, 2, bitmap), false);
  assert.equal(bitmapOperationIsCurrent({ ...state, bitmap: {} }, 3, bitmap), false);
});

test("sniffImageSize reads JPEG dimensions from SOF marker", async () => {
  const bytes = [
    0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x0b, 0x08, 0x03, 0x20, 0x05,
    0x00, 0x03, 0x01, 0x11, 0x00,
  ];
  assert.deepEqual(await sniffImageSize(blob(bytes, "image/jpeg")), { width: 1280, height: 800 });
});

// SOF0 for a 640x400 frame, as the marker scan must find it in each case below.
const SOF0 = [
  0xff, 0xc0, 0x00, 0x11, 0x08, 0x01, 0x90, 0x02, 0x80, 0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01,
  0x03, 0x11, 0x01,
];

test("sniffImageSize skips JPEG fill bytes and standalone markers", async () => {
  // T.81 B.1.1.2 allows 0xFF fill before any marker, and TEM/RSTn carry no
  // length field. Reading either as a segment length abandoned a valid file.
  const variants = {
    "fill bytes": [0xff, 0xff, 0xff],
    TEM: [0xff, 0x01],
    "restart marker": [0xff, 0xd0],
    "DHT segment": [0xff, 0xc4, 0x00, 0x05, 0x00, 0x00, 0x00],
  };
  for (const [name, prefix] of Object.entries(variants)) {
    const bytes = [0xff, 0xd8, ...prefix, ...SOF0];
    assert.deepEqual(
      await sniffImageSize(blob(bytes, "image/jpeg")),
      { width: 640, height: 400 },
      name,
    );
  }
});

test("sniffImageSize stops at end-of-image and start-of-scan", async () => {
  // Anything after EOI or inside entropy-coded data is not a frame header.
  for (const terminator of [
    [0xff, 0xd9],
    [0xff, 0xda, 0x00, 0x03, 0x00],
  ]) {
    const bytes = [0xff, 0xd8, ...terminator, ...SOF0];
    assert.equal(await sniffImageSize(blob(bytes, "image/jpeg")), null);
  }
});

test("sniffImageSize gives up on malformed JPEG segments without hanging", async () => {
  const malformed = {
    "zero length": [0xff, 0xe0, 0x00, 0x00],
    "length overruns the buffer": [0xff, 0xe0, 0xff, 0xff],
    "not a marker": [0x12, 0x34],
  };
  for (const [name, prefix] of Object.entries(malformed)) {
    const bytes = [0xff, 0xd8, ...prefix, ...SOF0];
    assert.equal(await sniffImageSize(blob(bytes, "image/jpeg")), null, name);
  }
});

// APP1 Exif segment with a single IFD0 entry: orientation tag 0x0112.
// `little` picks the TIFF byte order (II vs MM).
function exifSegment(orientation, little) {
  const u16 = (v) => (little ? [v & 0xff, v >> 8] : [v >> 8, v & 0xff]);
  const u32 = (v) =>
    little
      ? [v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff, (v >> 24) & 0xff]
      : [(v >> 24) & 0xff, (v >> 16) & 0xff, (v >> 8) & 0xff, v & 0xff];
  return [
    0xff,
    0xe1,
    0x00,
    0x22, // APP1, length 34
    0x45,
    0x78,
    0x69,
    0x66,
    0x00,
    0x00, // "Exif\0\0"
    ...(little ? [0x49, 0x49] : [0x4d, 0x4d]),
    ...u16(0x2a),
    ...u32(8),
    ...u16(1), // one IFD0 entry
    ...u16(0x0112),
    ...u16(3),
    ...u32(1),
    ...u16(orientation),
    ...u16(0),
    ...u32(0), // no next IFD
  ];
}

const JPEG_SOF = [0xff, 0xc0, 0x00, 0x0b, 0x08, 0x03, 0x20, 0x05, 0x00, 0x03, 0x01, 0x11, 0x00];

test("sniffImageSize swaps JPEG dimensions for EXIF orientation 6", async () => {
  const bytes = [0xff, 0xd8, ...exifSegment(6, true), ...JPEG_SOF];
  assert.deepEqual(await sniffImageSize(blob(bytes, "image/jpeg")), { width: 800, height: 1280 });
});

test("sniffImageSize swaps JPEG dimensions for big-endian EXIF orientation 8", async () => {
  const bytes = [0xff, 0xd8, ...exifSegment(8, false), ...JPEG_SOF];
  assert.deepEqual(await sniffImageSize(blob(bytes, "image/jpeg")), { width: 800, height: 1280 });
});

test("sniffImageSize keeps JPEG dimensions for EXIF orientation 1", async () => {
  const bytes = [0xff, 0xd8, ...exifSegment(1, true), ...JPEG_SOF];
  assert.deepEqual(await sniffImageSize(blob(bytes, "image/jpeg")), { width: 1280, height: 800 });
});

test("sniffImageSize reads WebP VP8X dimensions", async () => {
  const bytes = [
    0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x58, 0, 0, 0, 0,
    0, 0, 0, 0, 0xff, 0x03, 0x00, 0xff, 0x01, 0x00,
  ];
  assert.deepEqual(await sniffImageSize(blob(bytes, "image/webp")), { width: 1024, height: 512 });
});

test("sniffImageSize reads WebP VP8L dimensions after the signature byte", async () => {
  // Header of a 300x200 lossless file: 0x2f signature at byte 20, then
  // 14-bit width-1 and height-1 packed little-endian from byte 21.
  const bytes = [
    0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x4c, 0x18, 0, 0,
    0, 0x2f, 0x2b, 0xc1, 0x31, 0x00, 0, 0, 0, 0, 0,
  ];
  assert.deepEqual(await sniffImageSize(blob(bytes, "image/webp")), { width: 300, height: 200 });
});

test("sniffImageSize finds a JPEG frame header past 256 KB of metadata", async () => {
  // Five full-size APP2 segments (ICC profiles, extended XMP) put SOF0
  // beyond the first read window.
  const app2 = [0xff, 0xe2, 0xff, 0xff, ...new Array(0xfffd).fill(0x58)];
  const bytes = [0xff, 0xd8];
  for (let n = 0; n < 5; n++) bytes.push(...app2);
  bytes.push(...SOF0);
  assert.deepEqual(await sniffImageSize(blob(bytes, "image/jpeg")), { width: 640, height: 400 });
});

test("fitDecodeSize caps the longest side", () => {
  assert.deepEqual(fitDecodeSize(4032, 3024, 2048), { width: 2048, height: 1536 });
  assert.deepEqual(fitDecodeSize(100, 50, 2048), { width: 100, height: 50 });
});

test("invertRGBA inverts RGB and leaves alpha untouched", () => {
  const data = Uint8ClampedArray.from([0, 128, 255, 200]);
  invertRGBA(data);
  assert.deepEqual([...data], [255, 127, 0, 200]);
});

test("invertRGBA over two pixels only touches RGB channels", () => {
  const data = Uint8ClampedArray.from([10, 20, 30, 40, 200, 100, 50, 0]);
  invertRGBA(data);
  assert.deepEqual([...data], [245, 235, 225, 40, 55, 155, 205, 0]);
});

test("invertRGBA applied twice restores the original", () => {
  const original = Uint8ClampedArray.from([1, 50, 200, 255, 99, 0, 17, 128]);
  const data = Uint8ClampedArray.from(original);
  invertRGBA(data);
  invertRGBA(data);
  assert.deepEqual([...data], [...original]);
});

function withFakeWorkers(fn) {
  const OriginalWorker = globalThis.Worker;
  const workers = [];
  class FakeWorker {
    constructor() {
      this.terminated = false;
      this.messages = [];
      workers.push(this);
    }
    postMessage(message) {
      this.messages.push(message);
    }
    terminate() {
      this.terminated = true;
    }
  }
  globalThis.Worker = FakeWorker;
  return Promise.resolve(fn(workers)).finally(() => {
    globalThis.Worker = OriginalWorker;
  });
}

const IMAGE = { data: new Uint8ClampedArray([1, 2, 3, 4]), width: 1, height: 1 };

test("Tracer keeps the worker alive when superseding a young request", () =>
  withFakeWorkers(async (workers) => {
    const tracer = new Tracer("worker.js");
    const stale = tracer.trace(IMAGE, {}, 1, 1);
    const latest = tracer.trace(IMAGE, {}, 1, 1);
    assert.equal(await stale, null);
    // No terminate/restart: a scrub would otherwise re-init wasm per step.
    assert.equal(workers.length, 1);
    assert.equal(workers[0].terminated, false);
    // The stale message still reaches the worker; its late reply is dropped.
    assert.equal(workers[0].messages.length, 2);
    workers[0].onmessage({ data: { id: workers[0].messages[0].id, svg: "<svg>old</svg>", ms: 1 } });
    workers[0].onmessage({ data: { id: workers[0].messages[1].id, svg: "<svg></svg>", ms: 1 } });
    assert.deepEqual(await latest, { id: 1, svg: "<svg></svg>", ms: 1 });
  }));

test("Tracer replaces a worker after an unrecoverable worker error", () =>
  withFakeWorkers(async (workers) => {
    const tracer = new Tracer("worker.js");
    const failed = tracer.trace(IMAGE, {}, 1, 1);
    workers[0].onerror({ message: "module load failed" });
    await assert.rejects(failed, /module load failed/);
    assert.equal(workers[0].terminated, true);

    const recovered = tracer.trace(IMAGE, {}, 1, 1);
    assert.equal(workers.length, 2);
    workers[1].onmessage({
      data: { id: workers[1].messages[0].id, svg: "<svg></svg>", ms: 1 },
    });
    assert.deepEqual(await recovered, { id: 1, svg: "<svg></svg>", ms: 1 });
  }));

test("Tracer terminates a long-running trace before posting the next one", () =>
  withFakeWorkers(async (workers) => {
    const tracer = new Tracer("worker.js", { terminateAfterMs: 0 });
    const stale = tracer.trace(IMAGE, {}, 1, 1);
    await new Promise((resolve) => setTimeout(resolve, 5));
    const latest = tracer.trace(IMAGE, {}, 1, 1);
    assert.equal(await stale, null);
    assert.equal(workers[0].terminated, true);
    assert.equal(workers.length, 2);
    workers[1].onmessage({ data: { id: workers[1].messages[0].id, svg: "<svg></svg>", ms: 1 } });
    assert.deepEqual(await latest, { id: 1, svg: "<svg></svg>", ms: 1 });
  }));

/** A source bitmap and a createImageBitmap the test resolves by hand. */
function bitmapHarness() {
  const originals = [globalThis.OffscreenCanvas, globalThis.createImageBitmap];
  globalThis.OffscreenCanvas = class {
    constructor(width, height) {
      this.width = width;
      this.height = height;
    }
    getContext() {
      const { width, height } = this;
      return {
        translate() {},
        rotate() {},
        drawImage() {},
        getImageData: () => ({ data: new Uint8ClampedArray(width * height * 4) }),
        putImageData() {},
      };
    }
  };
  let settle;
  globalThis.createImageBitmap = () =>
    new Promise((resolve, reject) => {
      settle = { resolve, reject };
    });
  const source = {
    width: 4,
    height: 2,
    closed: false,
    close() {
      this.closed = true;
    },
  };
  return {
    source,
    settle: () => settle,
    restore() {
      [globalThis.OffscreenCanvas, globalThis.createImageBitmap] = originals;
    },
  };
}

for (const [name, run] of [
  ["rotateBitmap", (bitmap) => rotateBitmap(bitmap, true)],
  ["invertBitmap", (bitmap) => invertBitmap(bitmap)],
]) {
  test(`${name} leaves source ownership with the caller`, async () => {
    const harness = bitmapHarness();
    try {
      const result = run(harness.source);
      await Promise.resolve();
      assert.equal(harness.source.closed, false);
      const replacement = { width: 2, height: 4 };
      harness.settle().resolve(replacement);
      assert.equal(await result, replacement);
      assert.equal(harness.source.closed, false);
    } finally {
      harness.restore();
    }
  });

  test(`${name} keeps the source open after a superseding load fails`, async () => {
    const harness = bitmapHarness();
    try {
      const state = { loadToken: 1, bitmap: harness.source };
      const result = run(harness.source);
      state.loadToken++;
      await Promise.resolve();
      const replacement = { close() {} };
      harness.settle().resolve(replacement);
      assert.equal(await result, replacement);
      assert.equal(bitmapOperationIsCurrent(state, 1, harness.source), false);
      replacement.close();
      assert.equal(state.bitmap, harness.source);
      assert.equal(harness.source.closed, false);
    } finally {
      harness.restore();
    }
  });

  test(`${name} leaves the source usable when the replacement fails`, async () => {
    const harness = bitmapHarness();
    try {
      const result = run(harness.source);
      await Promise.resolve();
      harness.settle().reject(new Error("out of memory"));
      await assert.rejects(result, /out of memory/);
      assert.equal(harness.source.closed, false);
    } finally {
      harness.restore();
    }
  });
}

test("an oversized file is rejected before any of it is read", async () => {
  const file = {
    size: MAX_IMAGE_BYTES + 1,
    slice() {
      throw new Error("read");
    },
  };
  await assert.rejects(sniffImageSize(file), /50 MB or smaller/);
});

test("orientSize turns the sniffed size to match a rotated decode", () => {
  const size = { width: 400, height: 100 };
  assert.deepEqual(orientSize(size, { width: 100, height: 400 }), { width: 100, height: 400 });
  assert.deepEqual(orientSize(size, { width: 200, height: 50 }), size);
  const square = { width: 100, height: 100 };
  assert.deepEqual(orientSize(square, { width: 100, height: 99 }), square);
});
