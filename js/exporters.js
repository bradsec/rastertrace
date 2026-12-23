// Export pipeline and save handlers: applies export post-processing to
// the traced SVG, drives the result stats and action buttons, and saves
// SVG/PNG/PDF/DXF through the File System Access API or a download.
import { applyCleanupActions, applyErasureGuard } from "./eraser.js?v=19";
import { physicalWidthValue } from "./settings-schema.js?v=3";
import {
  applyExportOptions,
  countPaths,
  nameColorGroups,
  physicalHeight,
} from "./svg-output.js?v=3";
import { recolorSvg } from "./palette.js?v=60";
import { parseSvgPaths, toDxf, toPdf } from "./vectorexport.js?v=47";
import { els, hooks, preferences, showError, state } from "./context.js?v=72";

/**
 * @type {Record<string, number>}
 */
const DISPLAY_UNITS_PER_INCH = { px: 96, in: 1, cm: 2.54, mm: 25.4 };

/**
 * Whether the trace lags the cleanup edits: new ones are drawn on top of
 * it and undone ones are still in it until the retrace lands.
 */
function cleanupPending() {
  const baked = state.bakedActions;
  return state.eraseStrokes.length !== baked.size || state.eraseStrokes.some((a) => !baked.has(a));
}

/**
 * Whether a refreshed SVG would still show something wrong: a rotation or
 * an undone edit is only gone, and a smooth stroke only there, once the
 * retrace lands. New fills and erases are drawn on top, so they can export.
 */
function resultStale() {
  const baked = state.bakedActions;
  const current = new Set(state.eraseStrokes);
  return (
    state.traceOutdated ||
    [...baked].some((a) => !current.has(a)) ||
    state.eraseStrokes.some((a) => a.mode === "smooth" && !baked.has(a))
  );
}

/**
 * @param {boolean} enabled
 */
export function setResultActions(enabled) {
  const exportable = enabled && !resultStale();
  els.copySvg.disabled = !exportable;
  els.downloadPng.disabled = !exportable;
  els.downloadPdf.disabled = !exportable;
  els.downloadDxf.disabled = !exportable;
  els.download.disabled = !exportable;
  const resultActionButtons = /** @type {NodeListOf<HTMLButtonElement>} */ (
    document.querySelectorAll('.menu-popover [data-result-action], [data-action="save-svg"]')
  );
  for (const button of resultActionButtons) {
    // The same list holds the view and rotate items, which stay usable.
    const exports = /^(save|copy|download)-/.test(button.dataset.action ?? "");
    button.disabled = exports ? !exportable : !enabled;
  }
  els.eraserTool.disabled = !enabled;
  els.eraserSize.disabled = !enabled;
  els.blobFillTool.disabled = !enabled;
  els.smoothTool.disabled = !enabled;
  els.blobFillColor.disabled = !enabled;
  els.blobFillHex.disabled = !enabled;
  els.blobFillPick.disabled = !enabled;
  els.marqueeRect.disabled = !enabled;
  els.marqueeEllipse.disabled = !enabled;
  els.polygonLasso.disabled = !enabled;
  els.magicWand.disabled = !enabled;
  const cleaned = enabled && state.eraseStrokes.length > 0;
  els.eraserUndo.disabled = !cleaned;
  els.eraserRedo.disabled = !enabled || !state.eraseRedo.length;
  els.eraserClear.disabled = !cleaned;
  const vectorBlocked = enabled && (cleanupPending() || state.traceOutdated);
  if (vectorBlocked) {
    els.downloadPdf.disabled = true;
    els.downloadDxf.disabled = true;
    els.downloadPdf.title = "Available once the trace with your cleanup edits finishes";
    els.downloadDxf.title = "Available once the trace with your cleanup edits finishes";
  } else {
    els.downloadPdf.title =
      "Save a vector PDF at the selected physical size, choosing its name and location";
    els.downloadDxf.title =
      "Save DXF geometry for CAD or fabrication, choosing its name and location";
  }
  const pdfDxfButtons = /** @type {NodeListOf<HTMLButtonElement>} */ (
    document.querySelectorAll('[data-action="download-pdf"], [data-action="download-dxf"]')
  );
  for (const button of pdfDxfButtons) {
    button.disabled = !enabled || vectorBlocked;
  }
}

/** Export post-processing options from the SVG export controls. */
function exportOptions() {
  const opts = {};
  // Minified drops the accessibility title too; otherwise the file name
  // becomes the <title> so standalone SVGs have an accessible name.
  if (els.minify.checked) opts.minify = true;
  else opts.title = state.fileName.replace(/\.[^.]+$/, "");
  if (els.exportSize.value === "physical") {
    const width = physicalWidthValue(els.physicalWidth.value);
    if (width !== null) {
      opts.physicalWidth = width;
      opts.physicalUnit = els.physicalUnit.value;
    }
  }
  return opts;
}

export function updatePhysicalHeightOut() {
  const width = Number(els.physicalWidth.value);
  if (els.exportSize.value !== "physical" || !state.sourceWidth || !(width > 0)) {
    els.physicalHeightOut.textContent = "";
    return;
  }
  const height = physicalHeight(width, state.sourceHeight / state.sourceWidth);
  els.physicalHeightOut.textContent = `× ${height} ${els.physicalUnit.value}`;
}

// Last applyExportOptions result. Minify rewrites every path (about
// 0.7 s on a 6 MB trace), and eraser drags refresh once per frame with
// only the cleanup strokes changing.
let exportCache = { raw: "", key: "", svg: "" };
/** @type {{ raw: string, key: string, mapping: Map<string, string> | null, svg: string }} */
let paletteCache = { raw: "", key: "", mapping: null, svg: "" };

/**
 * The trace with palette edits applied: the shared source for preview,
 * SVG, PDF and DXF, so every output shows the same colors.
 */
export function paletteSvg() {
  const raw = state.svgRaw ?? "";
  const key = JSON.stringify([...state.colorEdits]);
  const mapping = state.paletteMapping;
  if (paletteCache.raw !== raw || paletteCache.key !== key || paletteCache.mapping !== mapping) {
    paletteCache = {
      raw,
      key,
      mapping,
      svg: recolorSvg(raw, state.colorEdits, mapping),
    };
  }
  return paletteCache.svg;
}

function exportedSvg() {
  const options = exportOptions();
  const source = paletteSvg();
  const mosaic = state.svgMosaic;
  const key = JSON.stringify([options, mosaic]);
  if (exportCache.raw !== source || exportCache.key !== key) {
    exportCache = {
      raw: source,
      key,
      svg: applyExportOptions(nameColorGroups(source, { mosaic }), options),
    };
  }
  return exportCache.svg;
}

/**
 * Re-apply export post-processing (physical size, title, minify) to the
 * last trace and refresh preview, stats, and download. Pure string work:
 * export option changes never re-trace.
 */
export function refreshExport() {
  if (!state.svgRaw) return { paths: 0 };
  const selectedMode = /** @type {HTMLInputElement | null} */ (
    document.querySelector('input[name="mode"]:checked')
  );
  const pixelExact = selectedMode?.value === "none";
  // Edits already traced are part of svgRaw; newer ones show on top
  // until the retrace that includes them lands.
  const pending = state.eraseStrokes.filter((a) => !state.bakedActions.has(a));
  const baked = state.eraseStrokes.filter((a) => state.bakedActions.has(a));
  const svg = applyCleanupActions(
    applyErasureGuard(exportedSvg(), baked, { pixelExact }),
    pending,
    {
      pixelExact,
    },
  );
  state.svg = svg;
  hooks.renderSmoothPreview();

  // Rendered via <img> + blob URL: sandboxes the generated markup and
  // avoids inflating the DOM with thousands of inline path nodes.
  if (state.downloadUrl) URL.revokeObjectURL(state.downloadUrl);
  const blob = new Blob([svg], { type: "image/svg+xml" });
  state.downloadUrl = URL.createObjectURL(blob);
  els.resultView.src = state.downloadUrl;

  const paths = countPaths(svg);
  const kb = blob.size / 1024;
  els.statPaths.textContent = paths.toLocaleString();
  els.statSize.textContent = kb >= 1024 ? `${(kb / 1024).toFixed(1)} MB` : `${kb.toFixed(0)} KB`;
  setResultActions(true);
  updatePhysicalHeightOut();
  return { paths };
}

els.copySvg.addEventListener("click", async () => {
  if (!state.svgRaw) return;
  try {
    refreshExport();
    const svg = /** @type {string} */ (state.svg); // set by refreshExport()
    await navigator.clipboard.writeText(svg);
    els.status.textContent = "SVG copied to clipboard.";
  } catch {
    els.status.textContent = "Clipboard unavailable. Use Save As instead.";
  }
});

/**
 * @param {number} width inches
 * @param {number} height inches
 */
function formatDimensionsFromInches(width, height) {
  const unit = preferences.measurementUnit;
  const displayWidth = width * DISPLAY_UNITS_PER_INCH[unit];
  const displayHeight = height * DISPLAY_UNITS_PER_INCH[unit];
  const digits = unit === "px" ? 0 : unit === "in" ? 2 : 1;
  return `${displayWidth.toFixed(digits)}×${displayHeight.toFixed(digits)} ${unit}`;
}

// "_rt" suffix so a PNG export never lands on the source file's own name.
// The SVG <title> keeps the plain stem: that is the artwork's accessible
// name, not a file name.
/**
 * @param {string} extension
 */
function exportFileName(extension) {
  return `${state.fileName.replace(/\.[^.]+$/, "")}_rt.${extension}`;
}

/**
 * @param {Blob} blob
 * @param {string} extension
 */
function downloadBlob(blob, extension) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = exportFileName(extension);
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * @param {string} extension
 * @param {string} mimeType
 * @returns {Promise<FileSystemFileHandle | null | undefined>} undefined when the user cancels
 */
async function chooseSaveFile(extension, mimeType) {
  if (!window.showSaveFilePicker) return null;
  // Menu actions and keyboard shortcuts can reach here without the transient
  // activation the File System Access API requires. Use the normal browser
  // download path in that case instead of surfacing a misleading error.
  if (navigator.userActivation && !navigator.userActivation.isActive) return null;
  try {
    return await window.showSaveFilePicker({
      suggestedName: exportFileName(extension),
      types: [
        {
          description: `${extension.toUpperCase()} file`,
          accept: { [mimeType]: [`.${extension}`] },
        },
      ],
    });
  } catch (err) {
    if (err?.name === "AbortError") return undefined;
    if (err?.name === "NotAllowedError") return null;
    throw err;
  }
}

/**
 * @param {Blob} blob
 * @param {string} extension
 * @param {FileSystemFileHandle | null | undefined} fileHandle
 * @returns {Promise<{ cancelled?: boolean, downloaded?: boolean, name?: string }>}
 */
async function saveBlob(blob, extension, fileHandle) {
  if (fileHandle === undefined) return { cancelled: true };
  if (!fileHandle) {
    downloadBlob(blob, extension);
    return { downloaded: true };
  }
  const writable = await fileHandle.createWritable();
  await writable.write(blob);
  await writable.close();
  return { name: fileHandle.name };
}

/**
 * @param {string} format
 * @param {{ downloaded?: boolean, name?: string }} result
 */
function saveStatus(format, result, detail = "") {
  if (result.downloaded) return `${format} export sent to your browser downloads${detail}.`;
  return `${format} saved as ${result.name}${detail}.`;
}

els.download.addEventListener("click", async () => {
  if (!state.svgRaw || els.download.disabled) return;
  showError("");
  try {
    refreshExport();
    const svg = /** @type {string} */ (state.svg); // set by refreshExport()
    const fileHandle = await chooseSaveFile("svg", "image/svg+xml");
    if (fileHandle === undefined) return;
    const result = await saveBlob(new Blob([svg], { type: "image/svg+xml" }), "svg", fileHandle);
    if (!result.cancelled) els.status.textContent = saveStatus("SVG", result);
  } catch (err) {
    showError(err.message || "SVG export failed.");
  }
});

// PNG render at the trace resolution (viewBox), not the display size:
// engraving and upload tools that reject SVG get the full detail.
els.downloadPng.addEventListener("click", async () => {
  if (!state.svgRaw || els.downloadPng.disabled) return;
  showError("");
  /** @type {string | null} */
  let renderUrl = null;
  try {
    refreshExport();
    const svg = /** @type {string} */ (state.svg); // set by refreshExport()
    const fileHandle = await chooseSaveFile("png", "image/png");
    if (fileHandle === undefined) return;
    els.downloadPng.disabled = true;
    const img = new Image();
    renderUrl = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
    img.src = renderUrl;
    await img.decode();
    const m = svg.match(/viewBox="0 0 (\d+) (\d+)"/);
    const width = m ? Number(m[1]) : img.naturalWidth;
    const height = m ? Number(m[2]) : img.naturalHeight;
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    /** @type {CanvasRenderingContext2D} */ (canvas.getContext("2d")).drawImage(
      img,
      0,
      0,
      width,
      height,
    );
    const blob = await new Promise((resolve) => {
      canvas.toBlob(resolve, "image/png");
    });
    // toBlob hands back null when the encode fails (canvas too large for the
    // device). Without this the null reaches createObjectURL and the user
    // sees a DOM type error instead of the reason.
    if (!blob) throw new Error(`PNG encoding failed at ${width}×${height} px. Try a smaller size.`);
    const result = await saveBlob(blob, "png", fileHandle);
    els.status.textContent = saveStatus("PNG", result, ` at ${width}×${height} px`);
  } catch (err) {
    showError(err.message || "PNG export failed.");
  } finally {
    if (renderUrl) URL.revokeObjectURL(renderUrl);
    els.downloadPng.disabled = !state.svgRaw || resultStale();
  }
});

/**
 * Physical export width in the given output unit, or null when off.
 * @param {number} unitsPerMm
 * @param {number} unitsPerInch
 * @param {number} unitsPerPx
 */
function physicalWidthIn(unitsPerMm, unitsPerInch, unitsPerPx) {
  if (els.exportSize.value !== "physical") return null;
  const width = physicalWidthValue(els.physicalWidth.value);
  if (width === null) return null;
  const unit = els.physicalUnit.value;
  if (!["px", "mm", "cm", "in"].includes(unit)) return null;
  if (unit === "px") return width * unitsPerPx;
  if (unit === "in") return width * unitsPerInch;
  return width * unitsPerMm * (unit === "cm" ? 10 : 1);
}

els.downloadPdf.addEventListener("click", async () => {
  if (!state.svgRaw || els.downloadPdf.disabled) return;
  showError("");
  try {
    // Pick the file first: the save picker needs the click's transient
    // activation, which a slow conversion of a large trace can outlast.
    const fileHandle = await chooseSaveFile("pdf", "application/pdf");
    if (fileHandle === undefined) return;
    const parsed = parseSvgPaths(paletteSvg());
    // Page size in points: the physical size when set, else source
    // pixels at 96 dpi (72/96 pt per px).
    const widthPt = physicalWidthIn(72 / 25.4, 72, 0.75) ?? state.sourceWidth * 0.75;
    const heightPt = widthPt * (state.sourceHeight / state.sourceWidth);
    const pdf = toPdf(parsed, { pageWidth: widthPt, pageHeight: heightPt });
    const result = await saveBlob(new Blob([pdf], { type: "application/pdf" }), "pdf", fileHandle);
    if (!result.cancelled) {
      els.status.textContent = saveStatus(
        "PDF",
        result,
        ` at ${formatDimensionsFromInches(widthPt / 72, heightPt / 72)}`,
      );
    }
  } catch (err) {
    showError(err.message || "PDF export failed.");
  }
});

els.downloadDxf.addEventListener("click", async () => {
  if (!state.svgRaw || els.downloadDxf.disabled) return;
  showError("");
  try {
    // File first, as for PDF: keep the picker inside the click's activation.
    const fileHandle = await chooseSaveFile("dxf", "image/vnd.dxf");
    if (fileHandle === undefined) return;
    const parsed = parseSvgPaths(paletteSvg());
    // DXF units: mm when a physical size is set, else source pixels.
    const widthUnits = physicalWidthIn(1, 25.4, 1) ?? state.sourceWidth;
    const dxf = toDxf(parsed, { scale: widthUnits / parsed.width });
    const physicalSize = els.exportSize.value === "physical";
    const result = await saveBlob(new Blob([dxf], { type: "image/vnd.dxf" }), "dxf", fileHandle);
    if (!result.cancelled) {
      const detail = !physicalSize
        ? ` at ${widthUnits} units (source pixels)`
        : els.physicalUnit.value === "px"
          ? ` at ${widthUnits} units (pixels) wide`
          : ` at ${widthUnits.toFixed(1)} mm wide`;
      els.status.textContent = saveStatus("DXF", result, detail);
    }
  } catch (err) {
    showError(err.message || "DXF export failed.");
  }
});
