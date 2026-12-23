/* tslint:disable */
/* eslint-disable */

/**
 * Trace an RGBA pixel buffer into an SVG document string.
 *
 * `pixels` is tightly packed RGBA, `width * height * 4` bytes.
 * `mode` is "spline", "polygon", or "none" (pixel-perfect).
 * `hierarchical` is "stacked" (shapes layered on top of each other) or
 * "cutout" (non-overlapping adjacent shapes). `color_mode` is "color" or
 * "binary" (black/white stencil keyed on r < 128). Remaining parameters
 * match the vtracer `Config` fields of the same names.
 */
export function trace(pixels: Uint8Array | number[], width: number, height: number, mode: string, hierarchical: string, color_mode: string, filter_speckle: number, color_precision: number, layer_difference: number, corner_threshold: number, length_threshold: number, max_iterations: number, splice_threshold: number, path_precision: number): string;

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
    readonly memory: WebAssembly.Memory;
    readonly trace: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number, j: number, k: number, l: number, m: number, n: number, o: number, p: number, q: number, r: number) => [number, number, number, number];
    readonly __wbindgen_externrefs: WebAssembly.Table;
    readonly __wbindgen_malloc: (a: number, b: number) => number;
    readonly __wbindgen_free: (a: number, b: number, c: number) => void;
    readonly __wbindgen_realloc: (a: number, b: number, c: number, d: number) => number;
    readonly __externref_table_dealloc: (a: number) => void;
    readonly __wbindgen_start: () => void;
}

export type SyncInitInput = BufferSource | WebAssembly.Module;

/**
 * Instantiates the given `module`, which can either be bytes or
 * a precompiled `WebAssembly.Module`.
 *
 * @param {{ module: SyncInitInput }} module - Passing `SyncInitInput` directly is deprecated.
 *
 * @returns {InitOutput}
 */
export function initSync(module: { module: SyncInitInput } | SyncInitInput): InitOutput;

/**
 * If `module_or_path` is {RequestInfo} or {URL}, makes a request and
 * for everything else, calls `WebAssembly.instantiate` directly.
 *
 * @param {{ module_or_path: InitInput | Promise<InitInput> }} module_or_path - Passing `InitInput` directly is deprecated.
 *
 * @returns {Promise<InitOutput>}
 */
export default function __wbg_init (module_or_path?: { module_or_path: InitInput | Promise<InitInput> } | InitInput | Promise<InitInput>): Promise<InitOutput>;
