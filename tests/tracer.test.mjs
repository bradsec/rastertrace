// The bundled WebAssembly tracer, run as the worker runs it.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { initSync, trace } from "../pkg/rastertrace_wasm.js";

initSync({
  module: await readFile(new URL("../pkg/rastertrace_wasm_bg.wasm", import.meta.url)),
});

/** A solid blue square of `side` px with a transparent `hole` x `hole` window at 40, 40. */
function windowed(side, hole) {
  const pixels = new Uint8Array(side * side * 4);
  for (let p = 0; p < side * side; p++) pixels.set([32, 64, 192, 255], p * 4);
  for (let y = 40; y < 40 + hole; y++) {
    for (let x = 40; x < 40 + hole; x++) pixels[(y * side + x) * 4 + 3] = 0;
  }
  return pixels;
}

const run = (pixels, side, hierarchical) =>
  trace(pixels, side, side, "none", hierarchical, "color", 0, 8, 16, 60, 4, 10, 45, 3);

for (const hierarchical of ["stacked", "cutout"]) {
  test(`a small transparent area stays a hole (${hierarchical})`, () => {
    const svg = run(windowed(100, 19), 100, hierarchical);
    assert.match(svg, /width="100" height="100"/, "the added row stays out of the size");
    const subpaths = [...svg.matchAll(/ d="([^"]*)"/g)].flatMap((m) => m[1].match(/M/g) ?? []);
    assert.equal(subpaths.length, 2, svg);
    assert.doesNotMatch(svg, /\b101\b/, "nothing is traced in the added row");
  });
}

test("an opaque image traces as one shape", () => {
  const svg = run(windowed(100, 0), 100, "stacked");
  assert.equal((svg.match(/<path/g) ?? []).length, 1);
  assert.match(svg, /width="100" height="100"/);
});
