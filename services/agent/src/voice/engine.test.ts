import { expect, test } from "vitest";
import { DOWNLOAD_BYTES, MODEL_FILES } from "./engine.ts";

test("the pinned manifest is complete and self-consistent", () => {
  // Every graph the pipeline loads, plus its external weights and tokenizer.
  const paths = MODEL_FILES.map((f) => f.path);
  for (const need of [
    "tokenizer.json",
    "tokenizer_config.json",
    "onnx/language_model_q4.onnx",
    "onnx/language_model_q4.onnx_data",
    "onnx/embed_tokens_q4.onnx",
    "onnx/embed_tokens_q4.onnx_data",
    "onnx/conditional_decoder.onnx",
    "onnx/conditional_decoder.onnx_data",
    "onnx/speech_encoder_quantized.onnx",
    "onnx/speech_encoder_quantized.onnx_data",
  ]) expect(paths).toContain(need);
  expect(paths).toHaveLength(new Set(paths).size);
  for (const f of MODEL_FILES) {
    expect(f.size).toBeGreaterThan(0);
    expect(f.sha256).toMatch(/^[0-9a-f]{64}$/);
  }
  expect(DOWNLOAD_BYTES).toBe(MODEL_FILES.reduce((n, f) => n + f.size, 0));
});
