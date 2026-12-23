import test from "node:test";
import assert from "node:assert/strict";
import { sharedContext } from "./shared-state.mjs";

function element() {
  const listeners = new Map();
  return {
    value: "",
    checked: false,
    disabled: false,
    textContent: "",
    src: "",
    title: "",
    addEventListener(type, listener) {
      listeners.set(type, listener);
    },
    listener(type) {
      return listeners.get(type);
    },
  };
}

const elements = new Map();
// File-menu PDF and DXF items, looked up by data-action selector.
const vectorMenuItems = [element(), element()];
globalThis.window = {};
globalThis.document = {
  getElementById(id) {
    if (!elements.has(id)) elements.set(id, element());
    return elements.get(id);
  },
  querySelector() {
    return element();
  },
  querySelectorAll(selector) {
    return selector.includes('data-action="download-pdf"') ? vectorMenuItems : [];
  },
};

let copied = "";
Object.defineProperty(globalThis, "navigator", {
  configurable: true,
  value: {
    clipboard: {
      async writeText(value) {
        copied = value;
      },
    },
  },
});

const { state } = await sharedContext("exporters.js");
const { paletteSvg, refreshExport, setResultActions } = await import("../js/exporters.js?v=test");

test("copy SVG rebuilds cleanup instead of using stale export state", async () => {
  state.fileName = "test.png";
  state.svgRaw = '<svg viewBox="0 0 100 100"><rect width="100" height="100"/></svg>';
  state.svg = state.svgRaw;
  state.eraseStrokes = [{ diameter: 0.2, points: [{ x: 0.5, y: 0.5 }] }];

  await elements.get("copy-svg").listener("click")();

  assert.match(copied, /mask-type="luminance"/);
  assert.match(copied, /<circle cx="50" cy="50" r="10"/);
});

test("SVG export snapshots content before the save picker opens", async () => {
  let resolvePicker;
  let written;
  window.showSaveFilePicker = () =>
    new Promise((resolve) => {
      resolvePicker = resolve;
    });
  state.fileName = "first.png";
  state.svgRaw = '<svg viewBox="0 0 10 10"><path id="first" d="M0 0"/></svg>';
  state.svg = state.svgRaw;
  state.eraseStrokes = [];

  const exporting = elements.get("download").listener("click")();
  await Promise.resolve();
  state.fileName = "second.png";
  state.svgRaw = '<svg viewBox="0 0 20 20"><path id="second" d="M0 0"/></svg>';
  resolvePicker({
    name: "first.svg",
    async createWritable() {
      return {
        async close() {},
        async write(blob) {
          written = await blob.text();
        },
      };
    },
  });
  await exporting;

  assert.match(written, /id="first"/);
  assert.doesNotMatch(written, /id="second"/);
});

test("export file names get an _rt suffix so they never overwrite the source", async () => {
  let suggested;
  window.showSaveFilePicker = async (options) => {
    suggested = options.suggestedName;
    throw Object.assign(new Error("cancelled"), { name: "AbortError" });
  };
  state.fileName = "logo.png";
  state.svgRaw = '<svg viewBox="0 0 10 10"><path d="M0 0"/></svg>';
  state.svg = state.svgRaw;
  state.eraseStrokes = [];

  await elements.get("download").listener("click")();
  assert.equal(suggested, "logo_rt.svg");

  // The accessible <title> keeps the plain stem: it names the artwork, not
  // the file it is written to.
  await elements.get("copy-svg").listener("click")();
  assert.match(copied, /<title>logo<\/title>/);
});

test("export file names handle a source with no extension", async () => {
  let suggested;
  window.showSaveFilePicker = async (options) => {
    suggested = options.suggestedName;
    throw Object.assign(new Error("cancelled"), { name: "AbortError" });
  };
  state.fileName = "clipboard";
  state.svgRaw = '<svg viewBox="0 0 10 10"><path d="M0 0"/></svg>';
  state.svg = state.svgRaw;
  state.eraseStrokes = [];

  await elements.get("download").listener("click")();
  assert.equal(suggested, "clipboard_rt.svg");
});

test("palette edits recolor the preview and every export source", () => {
  state.fileName = "test.png";
  state.svgRaw =
    '<svg viewBox="0 0 10 10"><path fill="#ff0000" d="M0 0"/><path fill="#0000FF" d="M1 1"/></svg>';
  state.eraseStrokes = [];
  state.colorEdits = new Map([["#FF0000", "#00FF00"]]);

  refreshExport();
  assert.match(state.svg, /fill="#00FF00"/);
  assert.doesNotMatch(state.svg, /#ff0000/i);
  assert.match(paletteSvg(), /fill="#00FF00"/);

  state.colorEdits.clear();
  refreshExport();
  assert.match(state.svg, /fill="#ff0000"/i);
  assert.doesNotMatch(state.svg, /#00FF00/);
});

test("menu PDF and DXF items follow the footer buttons once cleanup is traced", () => {
  const stroke = { diameter: 0.2, points: [{ x: 0.5, y: 0.5 }] };
  state.eraseStrokes = [stroke];
  state.eraseRedo = [];

  state.bakedActions = new Set();
  setResultActions(true);
  assert.equal(elements.get("download-pdf").disabled, true);
  assert.deepEqual(
    vectorMenuItems.map((item) => item.disabled),
    [true, true],
  );

  state.bakedActions = new Set([stroke]);
  setResultActions(true);
  assert.equal(elements.get("download-pdf").disabled, false);
  assert.deepEqual(
    vectorMenuItems.map((item) => item.disabled),
    [false, false],
  );

  setResultActions(false);
  assert.deepEqual(
    vectorMenuItems.map((item) => item.disabled),
    [true, true],
  );
});

test("exports wait for the retrace only while the trace shows something undone", () => {
  const exports = ["copy-svg", "download", "download-png", "download-pdf", "download-dxf"];
  const disabled = () => exports.map((id) => elements.get(id).disabled);
  const erase = { points: [] };
  try {
    state.svgRaw = '<svg viewBox="0 0 10 10"></svg>';
    state.eraseStrokes = [erase];
    state.bakedActions = new Set();
    setResultActions(true);
    assert.deepEqual(disabled(), [false, false, false, true, true], "a new erase is drawn on top");

    state.bakedActions = new Set([erase]);
    setResultActions(true);
    assert.deepEqual(disabled(), [false, false, false, false, false]);

    state.eraseStrokes = [];
    setResultActions(true);
    assert.deepEqual(disabled(), [true, true, true, true, true], "an undone erase is still traced");

    state.bakedActions = new Set();
    state.eraseStrokes = [{ mode: "smooth", points: [] }];
    setResultActions(true);
    assert.deepEqual(
      disabled(),
      [true, true, true, true, true],
      "a smooth stroke needs the retrace",
    );

    state.eraseStrokes = [];
    state.traceOutdated = true;
    setResultActions(true);
    assert.deepEqual(disabled(), [true, true, true, true, true], "rotation needs the retrace");
  } finally {
    state.traceOutdated = false;
    state.eraseStrokes = [];
    state.bakedActions = new Set();
    state.svgRaw = null;
  }
});

test("PDF and DXF use a physical width given in pixels", async () => {
  const written = [];
  window.showSaveFilePicker = async () => ({
    name: "out",
    async createWritable() {
      return { async close() {}, write: async (blob) => written.push(await blob.text()) };
    },
  });
  const { exportSize, physicalWidth, physicalUnit } = (await sharedContext("exporters.js")).els;
  try {
    Object.assign(state, { sourceWidth: 200, sourceHeight: 120, eraseStrokes: [] });
    state.svgRaw =
      '<svg width="200" height="120" viewBox="0 0 200 120"><path d="M0 0 L200 0 L200 120 Z" fill="#000000"/></svg>';
    exportSize.value = "physical";
    physicalWidth.value = "1000";
    physicalUnit.value = "px";
    setResultActions(true);
    await elements.get("download-pdf").listener("click")();
    await elements.get("download-dxf").listener("click")();
    assert.match(written[0], /MediaBox \[0 0 750 450\]/);
    assert.match(written[1], /\b1000\b/);
    assert.doesNotMatch(elements.get("status").textContent, /mm/);
  } finally {
    exportSize.value = "";
    state.svgRaw = null;
  }
});
