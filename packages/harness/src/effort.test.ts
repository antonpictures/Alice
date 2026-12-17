import { describe, expect, it } from "vitest"
import { anthropicThinkingForm, isReasoningModel } from "./effort"
import { allowedEfforts } from "./types"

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

  it("recognises Mercury's reasoning chat models", () => {
    for (const id of ["mercury-3", "mercury-2.5", "mercury-2"]) expect(isReasoningModel(id)).toBe(true)
    // Decide and Edit live on their own non-chat endpoints, not reasoning chat.
    // Voice is enterprise-only and the API rejects the guessed id — not offered.
    for (const id of ["mercury-decide", "mercury-edit-2", "mercury-voice"]) expect(isReasoningModel(id)).toBe(false)
  })

  it("offers Inception's chat reasoning efforts, but not other chat providers'", () => {
    expect(allowedEfforts("openai-chat", true, "inception")).toEqual(["low", "medium", "high"])
    expect(allowedEfforts("openai-chat", true)).toEqual([])
    expect(allowedEfforts("openai-chat", false, "inception")).toEqual([])
    expect(allowedEfforts("openai", true, "inception")).toEqual(["none", "low", "medium", "high"])
  })

  it("leaves plain instruction models alone", () => {
    for (const id of ["llama3.2", "gpt-4o", "lfm3-omni:latest"]) expect(isReasoningModel(id)).toBe(false)
  })
})
