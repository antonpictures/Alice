import { describe, expect, it } from "vitest";
import { inferenceLineFacts, isLoopbackURL } from "./inference-line";

describe("inference line facts", () => {
  it("says a local Ollama is on this Mac, has no quota, and stays here", () => {
    expect(inferenceLineFacts({ providerId: "ollama", baseURL: "http://localhost:11434/v1", keyless: true, ready: true })).toEqual({
      local: true, free: false, where: "On this Mac", limit: "No quota", privacy: "Stays on this Mac",
    });
    expect(inferenceLineFacts({ providerId: "ollama", baseURL: "http://127.0.0.1:11434/v1", keyless: true }).local).toBe(true);
  });

  it("treats a remote Ollama address as remote: the data leaves this Mac", () => {
    expect(inferenceLineFacts({ providerId: "ollama", baseURL: "https://gpu.example.com/v1" })).toMatchObject({
      local: false, where: "Sent to provider", privacy: "Provider's terms", limit: "Your key · limit not shown",
    });
    expect(inferenceLineFacts({ providerId: "ollama", baseURL: "http://localhost.evil.com/v1", keyless: true }).local).toBe(false);
  });

  it("names a provider-declared free model as free without pretending to know its remaining limit", () => {
    expect(inferenceLineFacts({ providerId: "opencode-go", model: "iceman-contributor-free", baseURL: "https://opencode.ai/inference/openai/v1" })).toMatchObject({
      local: false, free: true, limit: "Free tier · limit not shown",
    });
    expect(inferenceLineFacts({ providerId: "openrouter", model: "vendor/model:free", baseURL: "https://openrouter.ai/api/v1" }).free).toBe(true);
    // A paid model swallowed by the universal rule is not free: only the list
    // and suffix above decide.
    expect(inferenceLineFacts({ providerId: "openai", model: "gpt-5", baseURL: "https://api.openai.com/v1" })).toMatchObject({
      free: false, limit: "Your key · limit not shown",
    });
  });

  it("says a key is missing when readiness is false, and never guesses for an unknown provider", () => {
    expect(inferenceLineFacts({ providerId: "openai", model: "gpt-5", baseURL: "https://api.openai.com/v1", ready: false }).limit).toBe("Needs a key");
    expect(inferenceLineFacts({ providerId: "mystery", model: "x", baseURL: "https://x.test" })).toMatchObject({
      where: "Sent to provider", privacy: "Provider's terms",
    });
  });
});

describe("isLoopbackURL", () => {
  it("accepts only local http(s) hosts", () => {
    for (const ok of ["http://localhost:11434/v1", "https://127.0.0.1/v1", "http://[::1]:11434"]) expect(isLoopbackURL(ok), ok).toBe(true);
    for (const bad of ["https://localhost.example.com", "http://192.168.1.5", "file:///tmp/x", "", undefined]) expect(isLoopbackURL(bad), String(bad)).toBe(false);
  });
});
