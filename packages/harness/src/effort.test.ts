import { describe, expect, it } from "vitest"
import { anthropicThinkingForm, isReasoningModel } from "./effort"

describe("anthropicThinkingForm", () => {
  it("gives the current Claude lineup adaptive thinking", () => {
    for (const id of ["claude-fable-5-1", "claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"]) expect(anthropicThinkingForm(id)).toBe("adaptive")
  })

  it("keeps Haiku 4.5 and older free of any thinking parameter", () => {
    for (const id of ["claude-haiku-4-5", "claude-haiku-4-5-20251001", "claude-3-5-haiku-20241022"]) expect(anthropicThinkingForm(id)).toBe("none")
  })

  it("keeps the older generations on their own form", () => {
    expect(anthropicThinkingForm("claude-sonnet-4-6")).toBe("adaptive")
    expect(anthropicThinkingForm("claude-sonnet-4-5")).toBe("budget")
  })
})

describe("isReasoningModel", () => {
  it("recognises the local thinking families by id", () => {
    for (const id of ["frob/ternary-bonsai-2.5:27b", "qwen3.5:0.8b", "Qwen4-35B-A3B-GGUF:UD-IQ3_XXS", "Gemma4-E2B-Uncensored-A8F4-128K:latest", "deepseek-r1:8b"]) expect(isReasoningModel(id)).toBe(true)
  })

  it("leaves plain instruction models alone", () => {
    for (const id of ["llama3.2", "gpt-4o", "lfm3-omni:latest"]) expect(isReasoningModel(id)).toBe(false)
  })
})
