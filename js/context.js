// Shared DOM references and mutable app state, imported by every UI
// module. Keeps no logic beyond tiny helpers so it can never participate
// in an import cycle.

/**
 * @template {Element} [T=HTMLElement]
 * @param {string} id
 * @returns {T}
 */
export const $ = (id) => /** @type {any} */ (document.getElementById(id));

export const els = {
  emptyState: $("empty-state"),
  workspace: $("workspace"),
  dropzone: $("dropzone"),
  pickFile: /** @type {HTMLButtonElement} */ ($("pick-file")),
  fileInput: /** @type {HTMLInputElement} */ ($("file-input")),
  rotateLeft: /** @type {HTMLButtonElement} */ ($("rotate-left")),
  rotateRight: /** @type {HTMLButtonElement} */ ($("rotate-right")),
  invertImage: /** @type {HTMLButtonElement} */ ($("invert-image")),
  exportProfile: /** @type {HTMLSelectElement} */ ($("export-profile")),
  colorSource: /** @type {HTMLSelectElement} */ ($("color-source")),
  swatchField: $("swatch-field"),
  swatchList: $("swatch-list"),
  swatchEmpty: $("swatch-empty"),
  swatchInput: /** @type {HTMLInputElement} */ ($("swatch-input")),
  swatchAdd: $("swatch-add"),
  swatchImport: $("swatch-import"),
  swatchClear: /** @type {HTMLButtonElement} */ ($("swatch-clear")),
  swatchFile: /** @type {HTMLInputElement} */ ($("swatch-file")),
  swatches: /** @type {HTMLInputElement} */ ($("swatches")),
  swatchNote: $("swatch-note"),
  savePreset: $("save-preset"),
  savePresetDialog: /** @type {HTMLDialogElement} */ ($("save-preset-dialog")),
  presetName: /** @type {HTMLInputElement} */ ($("preset-name")),
  presetsDialog: /** @type {HTMLDialogElement} */ ($("presets-dialog")),
  presetList: $("preset-list"),
  presetEmpty: $("preset-empty"),
  presetMessage: $("preset-message"),
  presetImport: $("preset-import"),
  presetImportInput: /** @type {HTMLInputElement} */ ($("preset-import-input")),
  presetExport: /** @type {HTMLButtonElement} */ ($("preset-export")),
  preset: /** @type {HTMLSelectElement} */ ($("preset")),
  colors: /** @type {HTMLInputElement} */ ($("colors")),
  colorsOut: $("colors-out"),
  speckle: /** @type {HTMLInputElement} */ ($("speckle")),
  speckleOut: $("speckle-out"),
  layerDiff: /** @type {HTMLInputElement} */ ($("layer-diff")),
  layerDiffOut: $("layer-diff-out"),
  cornerThreshold: /** @type {HTMLInputElement} */ ($("corner-threshold")),
  cornerThresholdOut: $("corner-threshold-out"),
  straighten: /** @type {HTMLInputElement} */ ($("straighten")),
  straightenOut: $("straighten-out"),
  smoothOutlines: /** @type {HTMLInputElement} */ ($("smooth-outlines")),
  smoothOutlinesOut: $("smooth-outlines-out"),
  hierarchical: /** @type {HTMLSelectElement} */ ($("hierarchical")),
  upscale: /** @type {HTMLSelectElement} */ ($("upscale")),
  pathPrecision: /** @type {HTMLInputElement} */ ($("path-precision")),
  pathPrecisionOut: $("path-precision-out"),
  simplify: /** @type {HTMLInputElement} */ ($("simplify")),
  simplifyOut: $("simplify-out"),
  lengthThreshold: /** @type {HTMLInputElement} */ ($("length-threshold")),
  lengthThresholdOut: $("length-threshold-out"),
  spliceThreshold: /** @type {HTMLInputElement} */ ($("splice-threshold")),
  spliceThresholdOut: $("splice-threshold-out"),
  stencil: /** @type {HTMLInputElement} */ ($("stencil")),
  stencilThresholdSlot: $("stencil-threshold-slot"),
  stencilThresholdField: $("stencil-threshold-field"),
  stencilThreshold: /** @type {HTMLInputElement} */ ($("stencil-threshold")),
  stencilThresholdOut: $("stencil-threshold-out"),
  stencilInkField: $("stencil-ink-field"),
  grayscale: /** @type {HTMLInputElement} */ ($("grayscale")),
  transparent: /** @type {HTMLSelectElement} */ ($("transparent")),
  backgroundSummary: $("background-summary"),
  colorsSummary: $("colors-summary"),
  profileSummary: $("profile-summary"),
  tracingSummary: $("tracing-summary"),
  exportSummary: $("export-summary"),
  toolRail: $("tool-rail"),
  toolTrayToggle: /** @type {HTMLButtonElement} */ ($("tool-tray-toggle")),
  foldLeft: /** @type {HTMLButtonElement} */ ($("fold-left")),
  foldRight: /** @type {HTMLButtonElement} */ ($("fold-right")),
  knockoutColorField: $("knockout-color-field"),
  knockoutColor: /** @type {HTMLInputElement} */ ($("knockout-color")),
  pickFromImage: /** @type {HTMLButtonElement} */ ($("pick-from-image")),
  paletteSummary: $("palette-summary"),
  palettePick: /** @type {HTMLButtonElement} */ ($("palette-pick")),
  paletteGrid: $("palette-grid"),
  paletteHint: $("palette-hint"),
  paletteEditor: $("palette-editor"),
  paletteOriginalSwatch: $("palette-original-swatch"),
  paletteOriginalHex: $("palette-original-hex"),
  paletteClose: /** @type {HTMLButtonElement} */ ($("palette-close")),
  paletteColor: /** @type {HTMLInputElement} */ ($("palette-color")),
  paletteHex: /** @type {HTMLInputElement} */ ($("palette-hex")),
  paletteR: /** @type {HTMLInputElement} */ ($("palette-r")),
  paletteG: /** @type {HTMLInputElement} */ ($("palette-g")),
  paletteB: /** @type {HTMLInputElement} */ ($("palette-b")),
  paletteReset: /** @type {HTMLButtonElement} */ ($("palette-reset")),
  paletteEdits: $("palette-edits"),
  paletteResetAll: /** @type {HTMLButtonElement} */ ($("palette-reset-all")),
  denoise: /** @type {HTMLInputElement} */ ($("denoise")),
  autoDetect: /** @type {HTMLInputElement} */ ($("auto-detect")),
  contiguousField: $("contiguous-field"),
  contiguous: /** @type {HTMLInputElement} */ ($("contiguous")),
  enclosedField: $("enclosed-field"),
  enclosed: /** @type {HTMLInputElement} */ ($("enclosed")),
  enclosedSizeField: $("enclosed-size-field"),
  enclosedSize: /** @type {HTMLInputElement} */ ($("enclosed-size")),
  enclosedSizeOut: $("enclosed-size-out"),
  enclosedMaxSizeField: $("enclosed-max-size-field"),
  enclosedMaxSize: /** @type {HTMLInputElement} */ ($("enclosed-max-size")),
  enclosedMaxSizeOut: $("enclosed-max-size-out"),
  gradientField: $("gradient-field"),
  gradient: /** @type {HTMLInputElement} */ ($("gradient")),
  specksField: $("specks-field"),
  specks: /** @type {HTMLInputElement} */ ($("specks")),
  specksOut: $("specks-out"),
  fuzzField: $("fuzz-field"),
  fuzz: /** @type {HTMLInputElement} */ ($("fuzz")),
  fuzzOut: $("fuzz-out"),
  edgeTrimField: $("edge-trim-field"),
  edgeTrim: /** @type {HTMLInputElement} */ ($("edge-trim")),
  edgeTrimOut: $("edge-trim-out"),
  defringeField: $("defringe-field"),
  defringe: /** @type {HTMLInputElement} */ ($("defringe")),
  defringeOut: $("defringe-out"),
  edgeSmoothField: $("edge-smooth-field"),
  edgeSmooth: /** @type {HTMLInputElement} */ ($("edge-smooth")),
  edgeSmoothOut: $("edge-smooth-out"),
  exportSize: /** @type {HTMLSelectElement} */ ($("export-size")),
  physicalSizeField: $("physical-size-field"),
  physicalWidth: /** @type {HTMLInputElement} */ ($("physical-width")),
  physicalUnit: /** @type {HTMLSelectElement} */ ($("physical-unit")),
  physicalHeightOut: $("physical-height-out"),
  minify: /** @type {HTMLInputElement} */ ($("minify")),
  showResult: /** @type {HTMLButtonElement} */ ($("show-result")),
  showSource: /** @type {HTMLButtonElement} */ ($("show-source")),
  showCompare: /** @type {HTMLButtonElement} */ ($("show-compare")),
  greenScreen: /** @type {HTMLButtonElement} */ ($("green-screen")),
  whiteScreen: /** @type {HTMLButtonElement} */ ($("white-screen")),
  blackScreen: /** @type {HTMLButtonElement} */ ($("black-screen")),
  status: $("status"),
  preview: $("preview"),
  resultView: /** @type {HTMLImageElement} */ ($("result-view")),
  sourceView: /** @type {HTMLImageElement} */ ($("source-view")),
  compareDivider: /** @type {HTMLDivElement} */ ($("compare-divider")),
  compareHandle: /** @type {HTMLDivElement} */ ($("compare-handle")),
  tracingVeil: $("tracing-veil"),
  veilStage: $("veil-stage"),
  veilElapsed: $("veil-elapsed"),
  error: $("error"),
  errorText: $("error-text"),
  errorDismiss: $("error-dismiss"),
  statPaths: $("stat-paths"),
  statSize: $("stat-size"),
  statTime: $("stat-time"),
  copySvg: /** @type {HTMLButtonElement} */ ($("copy-svg")),
  downloadPng: /** @type {HTMLButtonElement} */ ($("download-png")),
  downloadPdf: /** @type {HTMLButtonElement} */ ($("download-pdf")),
  downloadDxf: /** @type {HTMLButtonElement} */ ($("download-dxf")),
  download: /** @type {HTMLButtonElement} */ ($("download")),
  resetSettingsBtn: /** @type {HTMLButtonElement} */ ($("reset-settings")),
  restoredNote: $("restored-note"),
  restoredKeep: $("restored-keep"),
  panStage: $("pan-stage"),
  zoomIn: /** @type {HTMLButtonElement} */ ($("zoom-in")),
  zoomOut: /** @type {HTMLButtonElement} */ ($("zoom-out")),
  zoomReset: /** @type {HTMLButtonElement} */ ($("zoom-reset")),
  moveTool: /** @type {HTMLButtonElement} */ ($("move-tool")),
  eraserTool: /** @type {HTMLButtonElement} */ ($("eraser-tool")),
  eraserSize: /** @type {HTMLInputElement} */ ($("eraser-size")),
  eraserSizeOut: $("eraser-size-out"),
  eraserUndo: /** @type {HTMLButtonElement} */ ($("eraser-undo")),
  eraserRedo: /** @type {HTMLButtonElement} */ ($("eraser-redo")),
  eraserClear: /** @type {HTMLButtonElement} */ ($("eraser-clear")),
  eraserCursor: $("eraser-cursor"),
  blobFillTool: /** @type {HTMLButtonElement} */ ($("blob-fill-tool")),
  smoothTool: /** @type {HTMLButtonElement} */ ($("smooth-tool")),
  blobFillColor: /** @type {HTMLInputElement} */ ($("blob-fill-color")),
  blobFillHex: /** @type {HTMLInputElement} */ ($("blob-fill-hex")),
  blobFillPick: /** @type {HTMLButtonElement} */ ($("blob-fill-pick")),
  marqueeRect: /** @type {HTMLButtonElement} */ ($("marquee-rect")),
  marqueeEllipse: /** @type {HTMLButtonElement} */ ($("marquee-ellipse")),
  polygonLasso: /** @type {HTMLButtonElement} */ ($("polygon-lasso")),
  magicWand: /** @type {HTMLButtonElement} */ ($("magic-wand")),
  selModeNew: /** @type {HTMLButtonElement} */ ($("sel-mode-new")),
  selModeAdd: /** @type {HTMLButtonElement} */ ($("sel-mode-add")),
  selModeSubtract: /** @type {HTMLButtonElement} */ ($("sel-mode-subtract")),
  wandTolerance: /** @type {HTMLInputElement} */ ($("wand-tolerance")),
  wandToleranceOut: /** @type {HTMLOutputElement} */ ($("wand-tolerance-out")),
  wandExpand: /** @type {HTMLInputElement} */ ($("wand-expand")),
  wandExpandOut: /** @type {HTMLOutputElement} */ ($("wand-expand-out")),
  wandSmooth: /** @type {HTMLInputElement} */ ($("wand-smooth")),
  wandSmoothOut: /** @type {HTMLOutputElement} */ ($("wand-smooth-out")),
  selectionOverlay: $("selection-overlay"),
  smoothOverlay: $("smooth-overlay"),
  selectionActions: /** @type {HTMLElement} */ ($("selection-actions")),
  selectionClose: /** @type {HTMLButtonElement} */ ($("selection-close")),
  selectionErase: /** @type {HTMLButtonElement} */ ($("selection-erase")),
  selectionFill: /** @type {HTMLButtonElement} */ ($("selection-fill")),
  selectionCancel: /** @type {HTMLButtonElement} */ ($("selection-cancel")),
  preferencesDialog: /** @type {HTMLDialogElement} */ ($("preferences-dialog")),
  measurementUnitPreference: /** @type {HTMLSelectElement} */ (
    document.querySelector('#preferences-dialog [name="measurementUnit"]')
  ),
};

/**
 * @typedef {{ x: number, y: number }} Point
 * @typedef {{ type: "polygon", points: Point[], hover: Point | null, finalized: boolean, op: string, base: any[] }} PolygonSelection
 * @typedef {{ type: "rect" | "ellipse", start: Point, current: Point, constrain: boolean, fromCenter: boolean, holdShift: boolean, holdAlt: boolean, finalized: boolean, op: string, base: any[] }} MarqueeSelection
 * @typedef {{ type: "composite", parts: any[], finalized: boolean }} CompositeSelection
 * @typedef {PolygonSelection | MarqueeSelection | CompositeSelection} Selection
 */

export const state = {
  bitmap: /** @type {ImageBitmap | null} */ (null), // decoded at MAX_TRACE_SIDE_ULTRA; source dims kept separately
  file: /** @type {File | null} */ (null), // original file, kept for the Ultra re-decode
  rotation: 0, // quarter turns applied since load, for re-decode replay
  inverted: false, // negative applied since load, replayed on Ultra re-decode
  sourceWidth: 0,
  sourceHeight: 0,
  fileName: "image",
  sourceUrl: /** @type {string | null} */ (null),
  svgRaw: /** @type {string | null} */ (null), // worker output before export post-processing
  traceOutdated: false, // bitmap rotated or inverted since svgRaw was traced
  svgMosaic: false, // svgRaw traced in cutout layering: shapes never overlap
  svg: /** @type {string | null} */ (null),
  downloadUrl: /** @type {string | null} */ (null),
  debounce: 0,
  raster: /** @type {{ scale: number, nearest: boolean, imageData: ImageData } | null} */ (null), // { scale, imageData } cache, keyed by current bitmap
  processedRaster: /** @type {ImageData | null} */ (null), // worker pixels after current trace preprocessing
  picking: false,
  palettePicking: false,
  colorEdits: /** @type {Map<string, string>} */ (new Map()), // palette "#RRGGBB" to edited fill
  paletteColors: /** @type {{ fill: string, count: number }[]} */ ([]),
  paletteMapping: /** @type {Map<string, string> | null} */ (null), // SVG fill to palette color
  loadToken: 0, // guards against overlapping loads (drop while decoding)
  flatNote: /** @type {string | null} */ (null), // status prefix when load-time detection fired
  erasing: false,
  blobFilling: false,
  blobPicking: false,
  smoothing: false,
  eraseStrokes: /** @type {any[]} */ ([]), // ordered cleanup actions, normalized so retracing preserves placement
  eraseRedo: /** @type {any[]} */ ([]),
  /** Cleanup actions painted into the current trace; the rest are drawn on top until it reruns. */
  bakedActions: /** @type {Set<object>} */ (new Set()),
  selectionTool: /** @type {"rect" | "ellipse" | "polygon" | "wand" | null} */ (null),
  selection: /** @type {Selection | null} */ (null),
};

// Mutated in place (never reassigned) so every module sees updates.
export const preferences = { measurementUnit: "mm" };

// Late-bound entry points into app.js, assigned there. Modules call
// through this object instead of importing app.js, which would pin the
// entry module's ?v= string in two places.
export const hooks = {
  scheduleRetrace: () => {},
  cancelPalettePick: () => {},
  /**
   * Start a pinch from a tool's touch plus a new one (set by view.js).
   * @type {(first: { id: number, x: number, y: number }, second: PointerEvent) => void}
   */
  startPinch: () => {},
  /** Re-clip the Compare layers after a view switch (set by view.js). */
  updateCompare: () => {},
  /** Redraw the outline of smooth strokes awaiting a trace (set by cleanup-tools.js). */
  renderSmoothPreview: () => {},
};

/**
 * @param {string} message empty hides the error
 */
export function showError(message) {
  els.errorText.textContent = message;
  els.error.hidden = !message;
}
