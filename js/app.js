// App core: the trace loop, image loading and transforms, menu and
// control wiring, and startup. Shared state lives in context.js; tools,
// settings, export, and zoom/pan live in their own modules.
import {
  bitmapOperationIsCurrent,
  capBitmap,
  decodeImage,
  invertBitmap,
  rasterize,
  rotateBitmap,
  orientSize,
  sniffImageSize,
  Tracer,
} from "./pipeline.js?v=109";
import {
  complementHex,
  parseAse,
  parseHexColor,
  parseSwatchText,
  SWATCHES_MAX,
} from "./color.js?v=3";
import { toGrayscaleColor } from "./filters.js?v=2";
import { analyzeFlatness } from "./quantize.js?v=4";
import {
  detectedColorSettings,
  distinctColorCount,
  distinctColors,
  EXPORT_PROFILES,
  presetName,
  PRESETS_MAX,
  profileColorSettings,
  sanitizePresets,
  USER_PRESET_PREFIX,
  userPresetName,
} from "./settings-schema.js?v=3";
import { isStaleModuleError } from "./svg-output.js?v=3";
import { fitTraceScale, MAX_TRACE_SIDE, MAX_TRACE_SIDE_ULTRA } from "./raster.js?v=1";
import { $, els, hooks, preferences, showError, state } from "./context.js?v=72";
import { bakeCleanup, smoothRegions } from "./bake.js?v=37";
import { rotateCleanupAction } from "./eraser.js?v=19";
import { refreshExport, setResultActions } from "./exporters.js?v=103";
import {
  clearSelection,
  setBlobFill,
  setEraser,
  setSelectionTool,
  setView,
  strokeInProgress,
  showResultOverSource,
} from "./cleanup-tools.js?v=126";
import { afterTrace, resetPalette } from "./palette-ui.js?v=111";
import {
  applyExportProfile,
  applyMeasurementUnit,
  applyPreset,
  applySimplify,
  applyUserPreset,
  clearProfile,
  currentSettings,
  currentSwatches,
  deleteUserPreset,
  findUserPreset,
  flushSettings,
  importUserPresets,
  loadUserPresets,
  noteCarriedSettings,
  readPreferences,
  resetSettings,
  restoreSettings,
  savePreferences,
  saveSettings,
  saveUserPreset,
  setSwatches,
  updateColorSourceFields,
  updateExportFields,
  updateOutputs,
  updatePanelSummaries,
  updateStencilFields,
  updateTraceFields,
  updateTransparencyFields,
  userPresets,
} from "./settings.js?v=129";
import { actualSizeView, resetView } from "./view.js?v=126";

const SAMPLE_FILES = [
  "synthwave.png",
  "chip.png",
  "rocket.png",
  "planet.png",
  "robot.png",
  "cubes.png",
  "controller.png",
  "fox.png",
  "bauhaus.png",
  "satellite.png",
  "terminal.png",
  "aperture.png",
];
// The last sample shown, so the next one (even after a reload) differs.
const SAMPLE_KEY = "rastertrace:last-sample";

const EMPTY_IMAGE_SRC = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==";

const tracer = new Tracer(new URL("./worker.js?v=121", import.meta.url));

let elapsedTimer = 0;

/**
 * @param {boolean} busy
 */
function setBusy(busy, label = "Starting…") {
  els.tracingVeil.hidden = !busy;
  clearInterval(elapsedTimer);
  if (busy) {
    els.status.textContent = label;
    els.veilStage.textContent = label;
    els.veilElapsed.textContent = "";
    const started = Date.now();
    elapsedTimer = setInterval(() => {
      els.veilElapsed.textContent = `${Math.round((Date.now() - started) / 1000)}s`;
    }, 1000);
  }
}

/**
 * The empty state and the workspace swap places. Zoom sits in the status
 * bar, outside the workspace, so it is disabled while there is no preview.
 * @param {boolean} shown
 */
function showWorkspace(shown) {
  els.emptyState.hidden = shown;
  els.workspace.hidden = !shown;
  els.zoomIn.disabled = !shown;
  els.zoomOut.disabled = !shown;
  els.zoomReset.disabled = !shown;
  syncFoldMenu();
}

/**
 * @param {boolean} enabled
 */
function setBitmapActionsEnabled(enabled) {
  els.rotateLeft.disabled = !enabled;
  els.rotateRight.disabled = !enabled;
  els.invertImage.disabled = !enabled;
}

tracer.onProgress = (label) => {
  els.veilStage.textContent = label;
  els.status.textContent = label;
};

let retraceRun = 0;

async function retrace() {
  if (!state.bitmap) return;
  setBusy(true);
  showError("");
  try {
    /** @type {ReturnType<typeof currentSettings> & { seeds?: number[][], flatArt?: boolean, keep?: unknown[], smooth?: unknown }} */
    const settings = currentSettings();
    // Detected colors seed the quantizer: compressed sources have no exact
    // colors for it to find them by itself.
    if (els.autoDetect.checked && detectedSolids && !settings.swatches) {
      // The worker grays the pixels before reducing them, so gray the seeds.
      const solids = settings.grayscale ? detectedSolids.map(toGrayscaleColor) : detectedSolids;
      settings.seeds = distinctColors(solids, settings.layerDiff);
    }
    // Soft-edge repair suits flat art whichever way its colors are set.
    settings.flatArt = !photographic;
    // "auto"/"ultra" trace at the full budget for their ceiling: upscale
    // to the cap regardless of source size (never below 1x). Auto traces
    // flat art larger than the default cap at its own size instead of
    // shrinking it, up to the Ultra ceiling it was decoded to.
    const longest = Math.max(state.bitmap.width, state.bitmap.height);
    const native = settings.upscale === "auto" && !photographic && longest > MAX_TRACE_SIDE;
    const maxSide = settings.upscale === "ultra" || native ? MAX_TRACE_SIDE_ULTRA : MAX_TRACE_SIDE;
    const fill = native ? 1 : Math.max(1, maxSide / longest);
    const upscale =
      settings.upscale === "auto"
        ? photographic
          ? Math.min(fill, PHOTO_MAX_UPSCALE)
          : fill
        : settings.upscale === "ultra"
          ? fill
          : Number(settings.upscale);
    const scale = fitTraceScale(state.bitmap.width, state.bitmap.height, upscale, maxSide);
    // Nearest-neighbor pairs with pixel-exact tracing only: it would
    // leave jaggies on anti-aliased sources.
    const nearest = settings.mode === "none";
    if (!state.raster || state.raster.scale !== scale || state.raster.nearest !== nearest) {
      state.raster = { scale, nearest, imageData: rasterize(state.bitmap, scale, nearest) };
    }
    // Cleanup edits are traced with the image, so settings apply to them.
    // Fill colors keep a palette slot unless the colors are fixed anyway
    // (stencil ink, My colors).
    const actions = state.eraseStrokes.filter((action) => action !== strokeInProgress());
    const run = ++retraceRun;
    const imageData = actions.length
      ? await bakeCleanup(state.raster.imageData, actions, { pixelExact: nearest })
      : state.raster.imageData;
    if (run !== retraceRun) return; // a newer edit or setting is on its way
    if (!settings.stencil && !settings.swatches) {
      const colors = new Set(actions.filter((a) => a.mode === "fill").map((a) => a.color));
      if (colors.size) settings.keep = [...colors].map(parseHexColor);
    }
    const { width: traceWidth, height: traceHeight } = imageData;
    settings.smooth = await smoothRegions(actions, traceWidth, traceHeight, {
      pixelExact: nearest,
    });
    if (run !== retraceRun) return;
    const result = await tracer.trace(imageData, settings, state.sourceWidth, state.sourceHeight);
    // Superseded: a newer request reached the worker, or a newer edit,
    // rotation or image is still on its way to it.
    if (!result || run !== retraceRun) return;
    state.processedRaster = result.processed ?? null;
    state.svgRaw = result.svg;
    state.traceOutdated = false;
    state.bakedActions = new Set(actions);
    state.svgMosaic = settings.hierarchical === "cutout";
    const paletteNote = afterTrace();
    const { paths } = refreshExport();
    els.statTime.textContent = `${result.ms.toLocaleString()} ms`;

    let statusText = result.knockedOut
      ? `Traced ${paths.toLocaleString()} paths. Removed background rgb(${result.knockedOut.join(", ")}).`
      : `Traced ${paths.toLocaleString()} paths.`;
    // Show the detection note once; later retraces reflect whatever the
    // user has changed since, so a persistent note could contradict them.
    if (state.flatNote) {
      statusText = `${state.flatNote} ${statusText}`;
      state.flatNote = null;
    }
    if (paletteNote) statusText = `${statusText} ${paletteNote}`;
    // Report whenever the trace ran below the requested size, whether the
    // bitmap was capped at load or the upscale was clamped.
    const { width, height } = state.raster.imageData;
    const requestedSide = upscale * Math.max(state.sourceWidth, state.sourceHeight);
    if (Math.max(width, height) < requestedSide) {
      statusText += ` Image resized to ${width}×${height} px for tracing.`;
    }
    if (paths > 1000) {
      statusText += " High path count: consider the Web profile or fewer colors.";
    }
    els.status.textContent = statusText;
    setBusy(false);
    if (resultAfterTrace) {
      resultAfterTrace = false;
      showResultOverSource();
    }
  } catch (err) {
    setBusy(false);
    if (await recoverFromStaleCache(err.message)) return;
    setResultActions(false);
    els.status.textContent = "";
    showError(err.message || "Conversion failed.");
  }
}

// Set when a setting changes while Source is showing; the next finished
// trace switches to Result. Rotate and invert retrace directly, so they
// leave the view alone.
let resultAfterTrace = false;

function scheduleRetrace() {
  if (els.resultView.hidden) resultAfterTrace = true;
  clearTimeout(state.debounce);
  state.debounce = setTimeout(retrace, 350);
}

hooks.scheduleRetrace = scheduleRetrace;

/**
 * A worker that cannot even load its modules means the service worker
 * cached mismatched copies: a deploy caught mid-propagation can pin an
 * old file body under a new ?v= URL, and cache-first then serves it
 * forever. Purge rastertrace caches and its service worker, then reload once
 * (sessionStorage guards against a reload loop) to refetch clean files.
 * @param {string} message
 */
async function recoverFromStaleCache(message) {
  if (!isStaleModuleError(message)) return false;
  const marker = "rastertrace-cache-recovered";
  try {
    if (sessionStorage.getItem(marker)) return false;
    sessionStorage.setItem(marker, "1");
  } catch {
    return false; // no sessionStorage: cannot guard the reload loop
  }
  try {
    for (const key of await caches.keys()) {
      if (key.startsWith("rastertrace-")) await caches.delete(key);
    }
    const registration = await navigator.serviceWorker?.getRegistration?.(
      new URL("./", document.baseURI),
    );
    const expectedScript = new URL("sw.js", document.baseURI).href;
    if (registration?.active?.scriptURL === expectedScript) await registration.unregister();
  } catch {
    // caches API unavailable: the reload alone may still fetch fresh copies
  }
  location.reload();
  return true;
}

/**
 * Load-time content detection. With "Auto-detect colors" on, colors,
 * speckle and layer difference come from this image (detectedColorSettings);
 * with it off, every setting carries over from the previous image
 * unchanged. Manual color, preset or profile changes turn it off.
 */
// The current image's detected colors, for recounting Max colors when
// Merge similar shades changes under auto-detect.
/**
 * @type {number[][] | null}
 */
let detectedSolids = null;
// Photographic sources gain nothing from filling the trace size, and
// their noise upscaled to 2048 px traces into huge, slow results.
let photographic = false;
const PHOTO_MAX_UPSCALE = 2;

/**
 * @param {ImageBitmap} bitmap
 */
function applyDetectedSettings(bitmap) {
  // Keep the 1x pixels for the trace that follows. Any source at or above
  // the trace cap scales to exactly 1, so this usually saves a full second
  // canvas draw and readback per load; retrace re-rasterizes on a miss.
  const imageData = rasterize(bitmap, 1, false);
  state.raster = { scale: 1, nearest: false, imageData };
  const analysis = analyzeFlatness(imageData);
  detectedSolids = analysis.solids ?? null;
  photographic = !analysis.flat;
  if (!analysis.flat) {
    // Tracing suits flat art. One-time hint.
    state.flatNote =
      "Photographic image: tracing works best on flat art. Try the Print profile or fewer colors; for engraving photos, a raster PNG usually works better.";
  }
  if (!els.autoDetect.checked) return;
  // An auto-detect profile stays selected and bounds what detection sets.
  const profile = EXPORT_PROFILES[els.exportProfile.value];
  const detected = profile?.autoDetect
    ? profileColorSettings(profile, analysis)
    : detectedColorSettings(analysis);
  els.colors.value = String(detected.colors);
  els.speckle.value = String(detected.speckle);
  els.layerDiff.value = String(detected.layerDiff);
  els.preset.value = "";
  if (!profile?.autoDetect) clearProfile();
  updateOutputs();
  saveSettings();
  if (analysis.flat) {
    state.flatNote = `Detected flat image (~${analysis.colorCount} colors), color settings applied.`;
  }
}

/**
 * @param {File | undefined} file
 */
async function loadFile(file) {
  if (!file) return;
  // Cleanup strokes and palette edits belong to the current image only.
  if (
    state.bitmap &&
    (state.eraseStrokes.length || state.colorEdits.size) &&
    !window.confirm("Open a new image? Your cleanup and color edits will be lost.")
  ) {
    return;
  }
  showError("");
  const token = ++state.loadToken;
  const wasEmpty = !state.bitmap;
  if (wasEmpty) showWorkspace(true);
  setBusy(true, "Loading image…");
  try {
    const sourceSize = await sniffImageSize(file);
    // Decoded to the Ultra ceiling: Auto traces large flat art at its own
    // size, and the trace scale caps everything else.
    const decoded = await decodeImage(file, MAX_TRACE_SIDE_ULTRA, sourceSize);
    const { width: sourceWidth, height: sourceHeight } = orientSize(sourceSize ?? decoded, decoded);
    // Shrink oversized bitmaps right away: only the capped copy is
    // retained, so a huge photo does not hold its full decode in memory.
    const bitmap = await capBitmap(decoded, MAX_TRACE_SIDE_ULTRA);
    if (token !== state.loadToken) {
      bitmap.close(); // a newer load started while this one decoded
      return;
    }
    // Reset only once the new file has decoded, so a file that fails to
    // open leaves the current trace and its edits untouched.
    resetForNewImage();
    // Settings survive image replacement (batch workflows tune once,
    // convert many); flat-image detection below still adjusts colors.
    state.bitmap = bitmap;
    state.file = file;
    state.rotation = 0;
    // invert() flipped the knockout color to follow the inverted pixels;
    // the new image is not inverted, so flip it back.
    if (state.inverted) {
      els.knockoutColor.value = complementHex(els.knockoutColor.value);
    }
    state.inverted = false;
    els.invertImage.setAttribute("aria-pressed", "false");
    state.sourceWidth = sourceWidth;
    state.sourceHeight = sourceHeight;
    state.raster = null;
    state.eraseStrokes = [];
    state.bakedActions = new Set();
    state.eraseRedo = [];
    clearSelection();
    setSelectionTool(null);
    setEraser(false);
    setBlobFill(false);
    applyDetectedSettings(bitmap);
    noteCarriedSettings();
    state.fileName = file.name || "image";
    if (state.sourceUrl) URL.revokeObjectURL(state.sourceUrl);
    state.sourceUrl = URL.createObjectURL(file);
    els.sourceView.src = state.sourceUrl;
    showWorkspace(true);
    resetView();
    setView("result");
    await retrace();
    if (token === state.loadToken) setBitmapActionsEnabled(true);
    els.preview.focus({ preventScroll: false });
  } catch (err) {
    if (token === state.loadToken) {
      setBusy(false);
      els.status.textContent = "";
      if (wasEmpty && !state.bitmap) showWorkspace(false);
      showError(err.message || "Could not open that file.");
      // This load overtook any rotation or inversion still running, which
      // then left its buttons off and its new bitmap untraced.
      if (state.bitmap) {
        const bitmap = state.bitmap;
        setBitmapActionsEnabled(true);
        if (state.traceOutdated) {
          // The retrace matters more than the Source view refresh.
          await updateSourceView(bitmap, token).catch(() => {});
          if (!bitmapOperationIsCurrent(state, token, bitmap)) return;
          resetView();
          retrace(); // clears the error as it starts
          showError(err.message || "Could not open that file.");
        }
      }
    }
  }
}

function resetForNewImage() {
  clearTimeout(state.debounce);
  retraceRun++; // a trace of the old image still baking must not land
  tracer.cancelPending();
  state.bitmap?.close();
  state.bitmap = null;
  setBitmapActionsEnabled(false);
  state.file = null;
  state.svgRaw = null;
  state.traceOutdated = false;
  state.svg = null;
  state.raster = null;
  state.processedRaster = null;
  state.eraseStrokes = [];
  state.bakedActions = new Set();
  state.eraseRedo = [];
  state.flatNote = null;
  resetPalette();
  clearSelection();
  setSelectionTool(null);
  setEraser(false);
  setBlobFill(false);
  setResultActions(false);
  if (state.downloadUrl) URL.revokeObjectURL(state.downloadUrl);
  if (state.sourceUrl) URL.revokeObjectURL(state.sourceUrl);
  state.downloadUrl = null;
  state.sourceUrl = null;
  els.resultView.src = EMPTY_IMAGE_SRC;
  els.sourceView.src = EMPTY_IMAGE_SRC;
  els.statPaths.textContent = "-";
  els.statSize.textContent = "-";
  els.statTime.textContent = "-";
}

// -- Events ------------------------------------------------------------

els.pickFile.addEventListener("click", () => els.fileInput.click());
async function openSample() {
  let previousSample = "";
  try {
    previousSample = localStorage.getItem(SAMPLE_KEY) ?? "";
  } catch {}
  const samples = SAMPLE_FILES.filter((name) => name !== previousSample);
  for (let i = samples.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [samples[i], samples[j]] = [samples[j], samples[i]];
  }
  if (SAMPLE_FILES.includes(previousSample)) samples.push(previousSample);
  // Offline, the cache-first service worker only has samples fetched before.
  for (const name of samples) {
    try {
      const response = await fetch(`assets/samples/${name}`);
      if (!response.ok) continue;
      const blob = await response.blob();
      await loadFile(new File([blob], name, { type: "image/png" }));
      try {
        localStorage.setItem(SAMPLE_KEY, name);
      } catch {}
      return;
    } catch {
      continue;
    }
  }
  showError("Could not load the sample image.");
}
$("try-sample").addEventListener("click", openSample);
for (const button of document.querySelectorAll('[data-action="open-sample"]')) {
  button.addEventListener("click", openSample);
}
els.errorDismiss.addEventListener("click", () => showError(""));
// The whole drop zone opens the picker: phones cannot drop files.
els.dropzone.addEventListener("click", (event) => {
  if (event.target instanceof Element && event.target.closest("button, input")) return;
  els.fileInput.click();
});

for (const button of document.querySelectorAll('[data-action="open-image"]')) {
  button.addEventListener("click", () => els.fileInput.click());
}
for (const button of document.querySelectorAll('[data-action="save-svg"]')) {
  button.addEventListener("click", () => {
    if (!els.download.disabled) els.download.click();
  });
}
for (const button of document.querySelectorAll('[data-action="reset-settings"]')) {
  button.addEventListener("click", () => els.resetSettingsBtn.click());
}

const menuActionTargets = {
  "copy-svg": els.copySvg,
  "download-png": els.downloadPng,
  "download-pdf": els.downloadPdf,
  "download-dxf": els.downloadDxf,
  "show-result": els.showResult,
  "show-source": els.showSource,
  "show-compare": els.showCompare,
  "rotate-left": els.rotateLeft,
  "rotate-right": els.rotateRight,
  "invert-image": els.invertImage,
  "zoom-fit": els.zoomReset,
  "zoom-in": els.zoomIn,
  "zoom-out": els.zoomOut,
};
for (const [action, target] of Object.entries(menuActionTargets)) {
  /** @type {HTMLElement} */ (document.querySelector(`[data-action="${action}"]`)).addEventListener(
    "click",
    () => target.click(),
  );
}

const phoneSheet = window.matchMedia("(max-width: 680px)");
const panels = /** @type {NodeListOf<HTMLDetailsElement>} */ (
  document.querySelectorAll("details.panel[data-panel-key]")
);
for (const panel of panels) {
  const storageKey = `rastertrace:panel:${panel.dataset.panelKey}`;
  try {
    const stored = localStorage.getItem(storageKey);
    if (stored !== null) panel.open = stored === "true";
  } catch {
    // Disclosure state remains available for this session when storage is unavailable.
  }
  panel.addEventListener("toggle", () => {
    // Phone tabs open sections themselves; keep the desktop choice.
    if (phoneSheet.matches) return;
    try {
      localStorage.setItem(storageKey, String(panel.open));
    } catch {
      // Opening and closing panels does not depend on persistence.
    }
  });
}

// Dialogs open from menu items that close with the menu, so focus would
// drop to <body> on close. Return it to the menu button instead.
for (const dialog of document.querySelectorAll("dialog")) {
  /** @type {HTMLElement | null} */
  let opener = null;
  dialog.addEventListener("focusin", (event) => {
    const from = event.relatedTarget;
    if (!opener && from instanceof HTMLElement && !dialog.contains(from)) opener = from;
  });
  dialog.addEventListener("close", () => {
    const menu = opener?.closest("details.app-menu");
    const target = menu?.querySelector("summary") ?? opener;
    opener = null;
    if (target instanceof HTMLElement && target.isConnected) target.focus({ preventScroll: true });
  });
}

/** @type {HTMLElement} */ (document.querySelector('[data-action="about"]')).addEventListener(
  "click",
  () => {
    /** @type {HTMLDialogElement} */ ($("about-dialog")).showModal();
  },
);
for (const guide of ["tracing", "cleanup", "export"]) {
  /** @type {HTMLElement} */ (
    document.querySelector(`[data-action="${guide}-guide"]`)
  ).addEventListener("click", () => {
    /** @type {HTMLDialogElement} */ ($(`${guide}-guide-dialog`)).showModal();
  });
}
/** @type {HTMLElement} */ (document.querySelector('[data-action="preferences"]')).addEventListener(
  "click",
  () => {
    els.preferencesDialog.returnValue = "";
    els.measurementUnitPreference.value = preferences.measurementUnit;
    els.preferencesDialog.showModal();
  },
);
els.preferencesDialog.addEventListener("close", () => {
  if (els.preferencesDialog.returnValue !== "apply") return;
  preferences.measurementUnit = els.measurementUnitPreference.value;
  applyMeasurementUnit(preferences.measurementUnit);
  savePreferences();
  saveSettings();
  els.status.textContent = "Preferences saved.";
});

const appMenus = [
  .../** @type {NodeListOf<HTMLDetailsElement>} */ (document.querySelectorAll("details.app-menu")),
];
/**
 * @param {HTMLDetailsElement} [except]
 */
const closeMenus = (except) => {
  for (const menu of appMenus) if (menu !== except) menu.open = false;
};
for (const menu of appMenus) {
  menu.addEventListener("toggle", () => {
    if (menu.open) closeMenus(menu);
  });
  /** @type {HTMLElement} */ (menu.querySelector("summary")).addEventListener(
    "pointerenter",
    (event) => {
      if (event.pointerType === "mouse" && !menu.open && appMenus.some((other) => other.open))
        menu.open = true;
    },
  );
}
document.addEventListener(
  "pointerdown",
  (event) => {
    if (!(event.target instanceof Element) || !event.target.closest(".app-menu")) closeMenus();
  },
  { capture: true },
);
document.addEventListener("click", (event) => {
  if (
    event.target instanceof Element &&
    event.target.closest(".menu-popover button, .menu-popover a")
  )
    closeMenus();
});
window.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    setToolTray(false);
    const activeMenu = appMenus.find((menu) => menu.open && menu.contains(document.activeElement));
    closeMenus();
    activeMenu?.querySelector("summary")?.focus({ preventScroll: true });
    return;
  }
  if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
  if (event.key.toLowerCase() === "o") {
    event.preventDefault();
    els.fileInput.click();
  }
  if (event.key.toLowerCase() === "e" && !els.download.disabled) {
    event.preventDefault();
    els.download.click();
  }
  if (event.key === "1" && state.bitmap) {
    event.preventDefault();
    actualSizeView();
  }
  if (event.key === "0" && state.bitmap) {
    event.preventDefault();
    resetView();
  }
  if (event.key === "\\") {
    event.preventDefault();
    toggleBothPanels();
  }
});

// Rotation replaces the working bitmap, so the source view is re-rendered
// from it: eyedropper coordinates and the preview stay consistent.
/**
 * @param {ImageBitmap} bitmap
 * @param {number} token
 */
async function updateSourceView(bitmap, token) {
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  /** @type {OffscreenCanvasRenderingContext2D} */ (canvas.getContext("2d")).drawImage(
    bitmap,
    0,
    0,
  );
  const blob = await canvas.convertToBlob({ type: "image/png" });
  if (!bitmapOperationIsCurrent(state, token, bitmap)) return false;
  if (state.sourceUrl) URL.revokeObjectURL(state.sourceUrl);
  state.sourceUrl = URL.createObjectURL(blob);
  els.sourceView.src = state.sourceUrl;
  return true;
}

// Exports wait for the retrace: the current trace shows the bitmap as it was.
function blockStaleExports() {
  state.traceOutdated = true;
  retraceRun++; // a trace of the old bitmap must not land
  setResultActions(state.svgRaw !== null);
}

/**
 * @param {boolean} clockwise
 */
async function rotate(clockwise) {
  if (!state.bitmap || els.rotateLeft.disabled) return;
  const token = state.loadToken;
  const sourceBitmap = state.bitmap;
  setBitmapActionsEnabled(false);
  try {
    const bitmap = await rotateBitmap(sourceBitmap, clockwise);
    if (!bitmapOperationIsCurrent(state, token, sourceBitmap)) {
      bitmap.close();
      return;
    }
    state.bitmap = bitmap;
    sourceBitmap.close();
    state.rotation = (state.rotation + (clockwise ? 1 : 3)) % 4;
    [state.sourceWidth, state.sourceHeight] = [state.sourceHeight, state.sourceWidth];
    // Cleanup geometry is image-relative, so it turns with the image. The
    // baked set keys on action identity and follows each action across.
    const turned = new Map(state.eraseStrokes.map((a) => [a, rotateCleanupAction(a, clockwise)]));
    state.eraseStrokes = [...turned.values()];
    state.eraseRedo = state.eraseRedo.map((a) => rotateCleanupAction(a, clockwise));
    state.bakedActions = new Set([...state.bakedActions].flatMap((a) => turned.get(a) ?? []));
    clearSelection();
    state.raster = null;
    blockStaleExports();
    if (!(await updateSourceView(bitmap, token))) return;
    resetView();
    retrace();
  } catch (err) {
    if (token === state.loadToken) {
      if (state.traceOutdated) retrace();
      showError(err.message || "Could not rotate the image.");
    }
  } finally {
    if (token === state.loadToken && state.bitmap) setBitmapActionsEnabled(true);
  }
}

async function invert() {
  if (!state.bitmap || els.invertImage.disabled) return;
  const token = state.loadToken;
  const sourceBitmap = state.bitmap;
  setBitmapActionsEnabled(false);
  try {
    const bitmap = await invertBitmap(sourceBitmap);
    if (!bitmapOperationIsCurrent(state, token, sourceBitmap)) {
      bitmap.close();
      return;
    }
    state.bitmap = bitmap;
    sourceBitmap.close();
    state.inverted = !state.inverted;
    els.invertImage.setAttribute("aria-pressed", String(state.inverted));
    els.knockoutColor.value = complementHex(els.knockoutColor.value);
    detectedSolids = detectedSolids?.map((rgb) => rgb.map((channel) => 255 - channel)) ?? null;
    state.raster = null;
    blockStaleExports();
    if (!(await updateSourceView(bitmap, token))) return;
    retrace();
  } catch (err) {
    if (token === state.loadToken) {
      if (state.traceOutdated) retrace();
      showError(err.message || "Could not invert the image.");
    }
  } finally {
    if (token === state.loadToken && state.bitmap) setBitmapActionsEnabled(true);
  }
}

els.rotateLeft.addEventListener("click", () => rotate(false));
els.rotateRight.addEventListener("click", () => rotate(true));
els.invertImage.addEventListener("click", invert);
els.fileInput.addEventListener("change", () => {
  const file = els.fileInput.files?.[0];
  // Clear so picking the same file again still fires a change event
  // (e.g. after editing it externally).
  els.fileInput.value = "";
  loadFile(file);
});

// Body-level handlers cover the dropzone too (events bubble), so a drop
// anywhere on the page works in both empty and workspace states.
document.body.addEventListener("dragover", (e) => {
  e.preventDefault();
  els.dropzone.classList.add("dragover");
});
document.body.addEventListener("dragleave", (e) => {
  // Only when the drag leaves the page; moving over child nodes also
  // fires dragleave and would flicker the highlight.
  if (!e.relatedTarget) els.dropzone.classList.remove("dragover");
});
document.body.addEventListener("drop", (e) => {
  e.preventDefault();
  els.dropzone.classList.remove("dragover");
  loadFile(e.dataTransfer?.files?.[0]);
});

// Ctrl/Cmd+V anywhere loads a clipboard image (screenshot workflows).
document.addEventListener("paste", (e) => {
  const file =
    [...(e.clipboardData?.files ?? [])].find((f) => f.type.startsWith("image/")) ??
    [...(e.clipboardData?.items ?? [])]
      .find((i) => i.kind === "file" && i.type.startsWith("image/"))
      ?.getAsFile();
  if (!file) return;
  e.preventDefault();
  loadFile(file);
});

els.preset.addEventListener("change", () => {
  clearProfile();
  els.autoDetect.checked = false;
  applyPreset(els.preset.value);
  scheduleRetrace();
});

for (const input of [els.colors, els.speckle, els.layerDiff]) {
  input.addEventListener("input", () => {
    if (input === els.colors) {
      els.autoDetect.checked = false; // and keeps the value for later images
    } else if (input === els.layerDiff && els.autoDetect.checked && detectedSolids) {
      // Auto-detect stays on: Max colors follows how many detected colors
      // stay separate at the new Merge value.
      els.colors.value = String(distinctColorCount(detectedSolids, Number(els.layerDiff.value)));
    }
    // The preset only names a color count, so it follows the Colors slider.
    const match = [...els.preset.options].some((o) => o.value === els.colors.value);
    els.preset.value = match ? els.colors.value : "";
    clearProfile();
    updateOutputs();
    scheduleRetrace();
  });
}

for (const input of [
  els.fuzz,
  els.specks,
  els.enclosedSize,
  els.enclosedMaxSize,
  els.edgeTrim,
  els.edgeSmooth,
  els.defringe,
]) {
  input.addEventListener("input", () => {
    updateOutputs();
    scheduleRetrace();
  });
}

els.transparent.addEventListener("change", () => {
  updateTransparencyFields();
  scheduleRetrace();
});

els.knockoutColor.addEventListener("input", scheduleRetrace);

els.contiguous.addEventListener("change", () => {
  updateTransparencyFields();
  scheduleRetrace();
});

els.enclosed.addEventListener("change", () => {
  updateTransparencyFields();
  scheduleRetrace();
});
els.gradient.addEventListener("change", scheduleRetrace);

els.upscale.addEventListener("change", () => {
  clearProfile();
  scheduleRetrace();
});
els.grayscale.addEventListener("change", scheduleRetrace);
els.denoise.addEventListener("change", scheduleRetrace);
els.stencil.addEventListener("change", () => {
  clearProfile();
  updateStencilFields();
  updateTraceFields();
  scheduleRetrace();
});
els.stencilThreshold.addEventListener("input", () => {
  updateOutputs();
  scheduleRetrace();
});
for (const radio of document.querySelectorAll('input[name="stencil-ink"]')) {
  radio.addEventListener("change", () => {
    clearProfile();
    scheduleRetrace();
  });
}
els.hierarchical.addEventListener("change", () => {
  clearProfile();
  scheduleRetrace();
});
els.simplify.addEventListener("input", () => {
  applySimplify(Number(els.simplify.value));
  clearProfile();
  updateOutputs();
  scheduleRetrace();
});
els.cornerThreshold.addEventListener("input", () => {
  clearProfile();
  updateOutputs();
  scheduleRetrace();
});
els.straighten.addEventListener("input", () => {
  clearProfile();
  updateOutputs();
  scheduleRetrace();
});
els.smoothOutlines.addEventListener("input", () => {
  clearProfile();
  updateOutputs();
  scheduleRetrace();
});
for (const input of [els.pathPrecision, els.lengthThreshold, els.spliceThreshold]) {
  input.addEventListener("input", () => {
    clearProfile();
    updateOutputs();
    scheduleRetrace();
  });
}

els.exportProfile.addEventListener("change", () => {
  const name = els.exportProfile.value;
  if (!name) return;
  if (name.startsWith(USER_PRESET_PREFIX)) applyUserPreset(name);
  else applyExportProfile(name);
  if (els.autoDetect.checked && state.bitmap) applyDetectedSettings(state.bitmap);
  refreshExport(); // minify may have changed; applies without waiting
  scheduleRetrace();
});

// -- My colors: a fixed palette the trace snaps to ------------------------

/** @param {string[]} list @param {string} [note] */
function changeSwatches(list, note = "") {
  setSwatches(list);
  els.swatchNote.textContent = note;
  clearProfile();
  saveSettings();
  if (els.colorSource.value === "custom") scheduleRetrace();
}

els.colorSource.addEventListener("change", () => {
  clearProfile();
  updateColorSourceFields();
  scheduleRetrace();
});

function addTypedSwatches() {
  const added = parseSwatchText(els.swatchInput.value);
  if (!added.length) {
    els.swatchNote.textContent = "No hex color codes found. Use codes like #1f2a3b.";
    return;
  }
  const current = currentSwatches();
  const merged = [...new Set([...current, ...added])];
  els.swatchInput.value = "";
  changeSwatches(
    merged.slice(0, SWATCHES_MAX),
    merged.length > SWATCHES_MAX ? `Kept the first ${SWATCHES_MAX} colors.` : "",
  );
}
els.swatchAdd.addEventListener("click", addTypedSwatches);
els.swatchInput.addEventListener("keydown", (event) => {
  if (event.key !== "Enter") return;
  event.preventDefault();
  addTypedSwatches();
});

els.swatchList.addEventListener("click", (event) => {
  const button = event.target instanceof Element && event.target.closest("[data-swatch]");
  if (!(button instanceof HTMLElement)) return;
  const index = [...els.swatchList.children].indexOf(button);
  changeSwatches(
    currentSwatches().filter((hex) => hex !== button.dataset.swatch),
    `Removed ${button.dataset.swatch}.`,
  );
  // The removed swatch had focus: move to its neighbour, or the input.
  const next = els.swatchList.children[Math.min(index, els.swatchList.children.length - 1)];
  (next instanceof HTMLElement ? next : els.swatchInput).focus();
});

els.swatchClear.addEventListener("click", () => {
  changeSwatches([], "Colors cleared.");
  els.swatchInput.focus();
});

// Swatch files are small; anything far larger is not one.
const SWATCH_FILE_MAX_BYTES = 1_000_000;

els.swatchImport.addEventListener("click", () => els.swatchFile.click());
els.swatchFile.addEventListener("change", async () => {
  const file = els.swatchFile.files?.[0];
  els.swatchFile.value = "";
  if (!file) return;
  let swatches = [];
  let approximate = false;
  try {
    if (file.size > SWATCH_FILE_MAX_BYTES)
      throw new Error("That file is too large to be a swatch file.");
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (String.fromCharCode(...bytes.subarray(0, 4)) === "ASEF") {
      ({ swatches, approximate } = parseAse(bytes));
    } else {
      swatches = parseSwatchText(new TextDecoder().decode(bytes));
    }
  } catch (err) {
    els.swatchNote.textContent = err.message || "That swatch file could not be read.";
    return;
  }
  if (!swatches.length) {
    els.swatchNote.textContent = "No colors found in that file.";
    return;
  }
  // A swatch file is a whole palette: it replaces the list.
  changeSwatches(
    swatches,
    `Imported ${swatches.length} color${swatches.length === 1 ? "" : "s"} from ${file.name}.` +
      (approximate
        ? " CMYK, Lab and spot colors are converted to screen RGB, so they are approximate."
        : ""),
  );
});

// -- Saved presets -------------------------------------------------------

const PRESET_STORAGE_ERROR = "Profiles could not be saved: browser storage is full or blocked.";

els.savePreset.addEventListener("click", () => {
  els.savePresetDialog.returnValue = "";
  els.presetName.value = userPresetName(els.exportProfile.value) ?? "";
  els.savePresetDialog.showModal();
  els.presetName.select();
});
els.savePresetDialog.addEventListener("close", () => {
  if (els.savePresetDialog.returnValue !== "save") return;
  const name = presetName(els.presetName.value);
  if (!name) {
    els.status.textContent = "Profile not saved: enter a name.";
    return;
  }
  const existing = findUserPreset(name);
  if (existing && !window.confirm(`Replace the profile "${existing.name}"?`)) return;
  if (!existing && userPresets.length >= PRESETS_MAX) {
    showError(`You can save up to ${PRESETS_MAX} profiles. Delete one in File > Manage profiles.`);
    return;
  }
  if (!saveUserPreset(name)) {
    showError(PRESET_STORAGE_ERROR);
    return;
  }
  saveSettings();
  els.status.textContent = `Profile "${name}" saved.`;
});

function renderPresetList() {
  els.presetList.replaceChildren(
    ...userPresets.map(({ name }) => {
      const item = document.createElement("li");
      const label = document.createElement("span");
      label.textContent = name;
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "button button-secondary";
      remove.textContent = "Delete";
      remove.setAttribute("aria-label", `Delete profile ${name}`);
      remove.addEventListener("click", () => {
        if (!window.confirm(`Delete the profile "${name}"?`)) return;
        if (!deleteUserPreset(name)) {
          els.presetMessage.textContent = PRESET_STORAGE_ERROR;
          return;
        }
        saveSettings();
        renderPresetList();
        els.presetMessage.textContent = `Deleted "${name}".`;
        // The focused row is gone; keep focus inside the dialog.
        els.presetImport.focus();
      });
      item.append(label, remove);
      return item;
    }),
  );
  els.presetEmpty.hidden = userPresets.length > 0;
  els.presetExport.disabled = userPresets.length === 0;
}

/** @type {HTMLElement} */ (
  document.querySelector('[data-action="manage-presets"]')
).addEventListener("click", () => {
  els.presetMessage.textContent = "";
  renderPresetList();
  els.presetsDialog.showModal();
});

els.presetExport.addEventListener("click", () => {
  const file = JSON.stringify({ app: "rastertrace", version: 1, presets: userPresets }, null, 2);
  const url = URL.createObjectURL(new Blob([file], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "rastertrace-profiles.json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  const count = userPresets.length;
  els.presetMessage.textContent = `Exported ${count} profile${count === 1 ? "" : "s"}.`;
});

// Preset files are small JSON; anything far larger is not one.
const PRESET_FILE_MAX_BYTES = 1_000_000;

els.presetImport.addEventListener("click", () => els.presetImportInput.click());
els.presetImportInput.addEventListener("change", async () => {
  const file = els.presetImportInput.files?.[0];
  els.presetImportInput.value = "";
  if (!file) return;
  /**
   * @type {{ name: string, settings: object }[]}
   */
  let incoming = [];
  try {
    if (file.size <= PRESET_FILE_MAX_BYTES)
      incoming = sanitizePresets(JSON.parse(await file.text()));
  } catch {
    // Not JSON: reported below like a file with no presets.
  }
  if (!incoming.length) {
    els.presetMessage.textContent = "No rastertrace profiles found in that file.";
    return;
  }
  const conflicts = incoming.filter((p) => findUserPreset(p.name));
  const replace =
    conflicts.length > 0 &&
    window.confirm(
      conflicts.length === 1
        ? `Replace the existing profile "${conflicts[0].name}"?`
        : `Replace ${conflicts.length} existing profiles that have the same names?`,
    );
  const result = importUserPresets(incoming, replace);
  if (!result) {
    els.presetMessage.textContent = PRESET_STORAGE_ERROR;
    return;
  }
  saveSettings();
  renderPresetList();
  const imported = result.added.length + result.replaced.length;
  const skipped = result.skipped.length;
  els.presetMessage.textContent =
    `Imported ${imported} profile${imported === 1 ? "" : "s"}.` +
    (skipped
      ? ` Skipped ${skipped}: same name kept or the ${PRESETS_MAX}-profile limit reached.`
      : "");
});

// Export options are post-processing only: no re-trace, instant apply.
els.exportSize.addEventListener("change", () => {
  updateExportFields();
  refreshExport();
});
for (const input of [els.physicalWidth, els.physicalUnit]) {
  input.addEventListener("input", refreshExport);
}
els.physicalUnit.addEventListener("change", () => {
  preferences.measurementUnit = els.physicalUnit.value;
  savePreferences();
});
els.minify.addEventListener("change", refreshExport);

for (const radio of document.querySelectorAll('input[name="mode"]')) {
  radio.addEventListener("change", () => {
    clearProfile();
    updateTraceFields();
    scheduleRetrace();
  });
}

// Phones fold the tool rail to the chosen tool; the toggle opens a tray of
// every tool, and picking one closes it.
/**
 * @param {boolean} open
 */
function setToolTray(open) {
  els.toolRail.classList.toggle("open", open);
  els.toolTrayToggle.setAttribute("aria-expanded", String(open));
}
els.toolTrayToggle.addEventListener("click", () =>
  setToolTray(!els.toolRail.classList.contains("open")),
);
els.toolRail.addEventListener("click", (event) => {
  const tool = event.target instanceof Element && event.target.closest(".rail-tool");
  if (tool && tool !== els.toolTrayToggle) setToolTray(false);
});

// Phone section tabs: one settings section shows at a time.
const sheetTabs = /** @type {NodeListOf<HTMLButtonElement>} */ (
  document.querySelectorAll("[data-sheet-tab]")
);
for (const tab of sheetTabs) {
  tab.addEventListener("click", () => {
    const sheet = tab.dataset.sheetTab;
    els.workspace.dataset.sheet = sheet;
    for (const other of sheetTabs) other.setAttribute("aria-pressed", String(other === tab));
    openSheet(sheet);
  });
}
/** @param {string | undefined} sheet */
function openSheet(sheet) {
  for (const section of els.workspace.querySelectorAll(`[data-sheet="${sheet}"]`)) {
    if (section instanceof HTMLDetailsElement) section.open = true;
  }
}
if (phoneSheet.matches) openSheet(els.workspace.dataset.sheet);

// Each side panel folds to a narrow rail so the preview can take the room.
const FOLD_KEY = "rastertrace:folded";
const foldButtons = { left: els.foldLeft, right: els.foldRight };
const foldMenuButtons = {
  left: /** @type {HTMLButtonElement} */ (
    document.querySelector('[data-action="toggle-left-panel"]')
  ),
  right: /** @type {HTMLButtonElement} */ (
    document.querySelector('[data-action="toggle-right-panel"]')
  ),
  both: /** @type {HTMLButtonElement} */ (document.querySelector('[data-action="toggle-panels"]')),
};
const foldingLayout = window.matchMedia("(min-width: 901px)");
const foldLabels = { left: "profile, colors and palette", right: "settings" };

/**
 * @param {"left" | "right"} side
 */
function isFolded(side) {
  return els.workspace.classList.contains(`${side}-folded`);
}

// Without an image the workspace, and so both panels, is hidden.
function syncFoldMenu() {
  const noPanels = Boolean(els.workspace.hidden);
  for (const side of /** @type {const} */ (["left", "right"])) {
    foldMenuButtons[side].disabled = noPanels || !foldingLayout.matches || !isFolded(side);
  }
  foldMenuButtons.both.disabled = noPanels;
}
foldingLayout.addEventListener("change", syncFoldMenu);

/**
 * @param {"left" | "right"} side
 * @param {boolean} folded
 */
function setFolded(side, folded) {
  els.workspace.classList.toggle(`${side}-folded`, folded);
  const action = folded ? "Show" : "Hide";
  foldButtons[side].setAttribute("aria-expanded", String(!folded));
  foldButtons[side].setAttribute("aria-label", `${action} ${foldLabels[side]}`);
  foldButtons[side].title = `${action} panel (Ctrl+\\ for both)`;
  syncFoldMenu();
}

function saveFolds() {
  try {
    localStorage.setItem(
      FOLD_KEY,
      JSON.stringify({ left: isFolded("left"), right: isFolded("right") }),
    );
  } catch {
    // Folding still works for this session when storage is unavailable.
  }
}

/** Fold both panels while either is open; otherwise show both. */
function toggleBothPanels() {
  const fold = !isFolded("left") || !isFolded("right");
  setFolded("left", fold);
  setFolded("right", fold);
  saveFolds();
}

{
  /** @type {{ left?: boolean, right?: boolean } | null} */
  let stored = null;
  try {
    stored = JSON.parse(localStorage.getItem(FOLD_KEY) ?? "null");
  } catch {
    // Unreadable or blocked storage: use the defaults below.
  }
  // Without a saved choice, narrow desktops start with the presets folded.
  setFolded("left", stored ? stored.left === true : window.innerWidth <= 1180);
  setFolded("right", stored?.right === true);
}
for (const side of /** @type {const} */ (["left", "right"])) {
  foldButtons[side].addEventListener("click", () => {
    setFolded(side, !isFolded(side));
    saveFolds();
  });
  foldMenuButtons[side].addEventListener("click", () => {
    setFolded(side, false);
    saveFolds();
  });
}
foldMenuButtons.both.addEventListener("click", toggleBothPanels);

els.showResult.addEventListener("click", () => setView("result"));
els.showSource.addEventListener("click", () => setView("source"));
els.showCompare.addEventListener("click", () => setView("compare"));
// One backdrop at a time; each button's id is also the preview's class for it.
const backdropButtons = [els.greenScreen, els.whiteScreen, els.blackScreen];
for (const button of backdropButtons) {
  button.addEventListener("click", () => {
    const enabled = button.getAttribute("aria-pressed") !== "true";
    for (const other of backdropButtons) {
      const on = enabled && other === button;
      other.setAttribute("aria-pressed", String(on));
      els.preview.classList.toggle(other.id, on);
    }
    els.preview.classList.toggle("checkerboard", !enabled);
  });
}

// Turning auto-detect back on applies it to the current image right away.
els.autoDetect.addEventListener("change", () => {
  if (!els.autoDetect.checked || !state.bitmap) return;
  applyDetectedSettings(state.bitmap);
  scheduleRetrace();
});

els.restoredKeep.addEventListener("click", () => {
  els.restoredNote.hidden = true;
});

els.resetSettingsBtn.addEventListener("click", () => {
  resetSettings();
  els.restoredNote.hidden = true;
  // Defaults turn auto-detect on; apply it to the image already loaded.
  if (els.autoDetect.checked && state.bitmap) applyDetectedSettings(state.bitmap);
  saveSettings();
  scheduleRetrace();
  els.status.textContent = "Settings reset to defaults.";
});

// Persist on any control interaction; one delegated listener covers
// every current and future input in the column.
{
  for (const controlsRoot of document.querySelectorAll(".controls")) {
    controlsRoot.addEventListener("input", saveSettings);
    controlsRoot.addEventListener("change", saveSettings);
    controlsRoot.addEventListener("input", updatePanelSummaries);
    controlsRoot.addEventListener("change", updatePanelSummaries);
  }
}
// pagehide covers reload and navigation; iOS can discard a backgrounded
// tab without firing it, so also flush when the page is hidden.
addEventListener("pagehide", flushSettings);
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") flushSettings();
});

loadUserPresets(); // before restore: a saved session may have a preset selected
restoreSettings();
Object.assign(preferences, readPreferences(els.physicalUnit.value));
applyMeasurementUnit(preferences.measurementUnit);
saveSettings();

// Offline support: static app, versioned assets. Registration failure
// (http, old browser) is harmless.
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("sw.js").catch(() => {});
}

// Footer version: package.json is the single version source and is served
// alongside the app. Silent on failure so the footer never breaks.
fetch("package.json")
  .then((r) => r.json())
  .then(({ version }) => {
    if (version) {
      $("app-version").textContent = `v${version}`;
      $("about-version").textContent = version;
    }
  })
  .catch(() => {});
