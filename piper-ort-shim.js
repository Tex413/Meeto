// Stands in for the bare 'onnxruntime-web/wasm' import inside piper-tts-web (see the import map in
// index.html). Piper hard-codes WASM paths on a CDN; they are pinned to our own copy instead, so the
// voice runs offline after its first download. package.json pins onnxruntime-web to 1.18.0 because
// Piper's voice models fail to load ("No graph was found in the protobuf") on 1.29.
import * as ort from '/vendor/onnxruntime-web/esm/ort.wasm.min.js';

const WASM_BASE = '/vendor/onnxruntime-web/';

Object.defineProperty(ort.env.wasm, 'wasmPaths', {
  configurable: true,
  get: () => WASM_BASE,
  set: () => {},
});

export * from '/vendor/onnxruntime-web/esm/ort.wasm.min.js';
export default ort;
