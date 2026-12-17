import { afterEach, describe, expect, it, vi } from "vitest"
import { streamOpenAIChat } from "./openai-chat"
import type { Message } from "./types"

afterEach(() => vi.unstubAllGlobals())

async function sent(messages: Message[]): Promise<Record<string, unknown>[]> {
  const fetch = vi.fn(async (_url: string, _init: RequestInit) => new Response("data: [DONE]\n\n", { status: 200 }))
  vi.stubGlobal("fetch", fetch)
  for await (const _ of streamOpenAIChat({ baseURL: "http://x/v1", req: { model: "m", tools: [], messages }, signal: new AbortController().signal })) { /* drain */ }
  return (JSON.parse(String(fetch.mock.calls[0]![1].body)) as { messages: Record<string, unknown>[] }).messages
}

describe("streamOpenAIChat", () => {
  it("routes thinking deltas to reasoning and strips inline think tags from speech", async () => {
    const sse = [
      'data: {"choices":[{"delta":{"thinking":"planning silently"}}]}',
      'data: {"choices":[{"delta":{"content":"I will <think>hidden part</think>say hello."}}]}',
      'data: {"choices":[{"delta":{"content":" Done."}}]}',
      "data: [DONE]",
      "",
    ].join("\n\n")
    const fetch = vi.fn(async () => new Response(sse, { status: 200 }))
    vi.stubGlobal("fetch", fetch)
    const text: string[] = []
    const reasoning: string[] = []
    for await (const ev of streamOpenAIChat({ baseURL: "http://x/v1", req: { model: "m", tools: [], messages: [{ role: "user", text: "hi" }] }, signal: new AbortController().signal })) {
      if (ev.type === "text") text.push(ev.delta)
      if (ev.type === "reasoning") reasoning.push(ev.delta)
    }
    expect(reasoning.join("")).toBe("planning silently")
    const spoken = text.join("")
    expect(spoken).toContain("say hello.")
    expect(spoken).toContain(" Done.")
    expect(spoken).not.toContain("hidden part")
    expect(spoken).not.toContain("thinking")
  })

  it("shows a run of tool pictures as one user message after the last result", async () => {
    const out = await sent([
      { role: "user", text: "open safari" },
      { role: "assistant", toolCalls: [{ id: "a", name: "open_app", arguments: "{}" }, { id: "b", name: "screenshot", arguments: "{}" }] },
      { role: "tool", callId: "a", name: "open_app", result: "Opened.", images: [{ data: "AAA", mime: "image/png" }] },
      { role: "tool", callId: "b", name: "screenshot", result: "The screen.", images: [{ data: "BBB", mime: "image/png" }] },
    ])
    expect(out.map((m) => m.role)).toEqual(["user", "assistant", "tool", "tool", "user"])
    expect(out[2]).toEqual({ role: "tool", tool_call_id: "a", content: "Opened." })
    expect(out[4]!.content).toEqual([
      { type: "text", text: "The pictures the tool results above returned, in order." },
      { type: "image_url", image_url: { url: "data:image/png;base64,AAA" } },
      { type: "image_url", image_url: { url: "data:image/png;base64,BBB" } },
    ])
  })

  it("puts a label immediately before the picture it names, and nothing before an unlabelled one", async () => {
    const out = await sent([
      { role: "user", text: "what is this?", images: [
        { data: "CAM", mime: "image/png", label: "This picture is the live webcam." },
        { data: "SCR", mime: "image/png" },
      ] },
    ])
    expect(out[0]!.content).toEqual([
      { type: "text", text: "what is this?" },
      { type: "text", text: "This picture is the live webcam." },
      { type: "image_url", image_url: { url: "data:image/png;base64,CAM" } },
      { type: "image_url", image_url: { url: "data:image/png;base64,SCR" } },
    ])
  })

  it("adds nothing when the results carry no pictures", async () => {
    const out = await sent([
      { role: "assistant", toolCalls: [{ id: "a", name: "wait", arguments: "{}" }] },
      { role: "tool", callId: "a", name: "wait", result: "Waited." },
      { role: "assistant", text: "done" },
    ])
    expect(out.map((m) => m.role)).toEqual(["assistant", "tool", "assistant"])
  })

  it("sends the token budget under the field the provider accepts", async () => {
    const fetch = vi.fn(async (_url: string, _init: RequestInit) => new Response("data: [DONE]\n\n", { status: 200 }))
    vi.stubGlobal("fetch", fetch)
    const req = { model: "m", tools: [], messages: [{ role: "user" as const, text: "hi" }], maxTokens: 64, reasoningEffort: "instant" }
    for await (const _ of streamOpenAIChat({ baseURL: "http://x/v1", req, signal: new AbortController().signal })) { /* drain */ }
    expect(JSON.parse(String(fetch.mock.calls[0]![1].body))).toMatchObject({ max_tokens: 64, reasoning_effort: "instant" })

    fetch.mockClear()
    for await (const _ of streamOpenAIChat({ baseURL: "http://x/v1", req, signal: new AbortController().signal, maxCompletionTokens: true })) { /* drain */ }
    const body = JSON.parse(String(fetch.mock.calls[0]![1].body))
    expect(body.max_completion_tokens).toBe(64)
    expect(body.max_tokens).toBeUndefined()
  })

  it("forbids a tool call with toolChoice none, keeping the tools", async () => {
    const fetch = vi.fn(async (_url: string, _init: RequestInit) => new Response("data: [DONE]\n\n", { status: 200 }))
    vi.stubGlobal("fetch", fetch)
    const tools = [{ name: "look", description: "", parameters: {} }]
    for await (const _ of streamOpenAIChat({ baseURL: "http://x/v1", req: { model: "m", tools, toolChoice: "none", messages: [{ role: "user", text: "hi" }] }, signal: new AbortController().signal })) { /* drain */ }
    const body = JSON.parse(String(fetch.mock.calls[0]![1].body))
    expect(body.tool_choice).toBe("none")
    expect(body.tools).toHaveLength(1)
  })
})
