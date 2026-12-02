// Stands in for the bare 'onnxruntime-web/wasm' import inside piper-tts-web (see the import map in
// index.html). Piper hard-codes WASM paths for onnxruntime-web 1.18 on a CDN, which do not match the
// runtime we install, so the paths are pinned to our own copy.
import * as ort from '/vendor/onnxruntime-web/esm/ort.wasm.min.js';

const WASM_BASE = '/vendor/onnxruntime-web/';

Object.defineProperty(ort.env.wasm, 'wasmPaths', {
  configurable: true,
  get: () => WASM_BASE,
  set: () => {},
});

export * from '/vendor/onnxruntime-web/esm/ort.wasm.min.js';
export default ort;
