import { afterEach, describe, expect, it, vi } from "vitest"
import { fetchModels } from "./models"
import type { ProviderInfo } from "./types"

afterEach(() => vi.unstubAllGlobals())

const inception: ProviderInfo = {
  id: "inception",
  name: "Inception",
  protocol: "openai-chat",
  baseURL: "https://api.inceptionlabs.ai/v1",
  // No catalogId: the live endpoint is the only source, so this test never
  // touches models.dev or the on-disk catalog cache.
}

describe("fetchModels", () => {
  it("never offers Inception's decisions/edit models in a chat picker", async () => {
    // Inception's /v1/models really does list Mercury Decide; it only answers
    // on /v1/decisions, so selecting it in Settings would always fail.
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
      data: [{ id: "mercury-decide" }, { id: "mercury-edit-2" }, { id: "mercury-3" }],
    }), { status: 200 })))

    const models = await fetchModels(inception, "test-key")
    expect(models.map((m) => m.id)).toEqual(["mercury-3"])
  })

  it("keeps other providers' model ids alone", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
      data: [{ id: "mercury-decide" }, { id: "other-model" }],
    }), { status: 200 })))

    const models = await fetchModels({ ...inception, id: "other" }, "test-key")
    expect(models.map((m) => m.id)).toEqual(["mercury-decide", "other-model"])
  })
})
