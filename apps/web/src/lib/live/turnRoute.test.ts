import { describe, expect, it } from "vitest";
import { placeTurn } from "./turnRoute";

describe("placeTurn", () => {
  it("a user turn keeps the bubble it opened", () => {
    expect(placeTurn({ turnless: false, serverTurnId: null, assistantId: "a1" })).toEqual({ openNew: false, id: "a1" });
  });

  it("a user turn with no bubble yet opens one", () => {
    expect(placeTurn({ turnless: false, serverTurnId: null, assistantId: null })).toEqual({ openNew: true, id: null });
  });

  it("a server turn opens its own message even when the last reply is still pointed at", () => {
    // The reported bug: the guest's greeting landed inside the host's finished reply.
    expect(placeTurn({ turnless: true, serverTurnId: null, assistantId: "a1" })).toEqual({ openNew: true, id: null });
  });

  it("a server turn reuses its own message while it is still open", () => {
    expect(placeTurn({ turnless: true, serverTurnId: "s1", assistantId: "a1" })).toEqual({ openNew: false, id: "s1" });
  });
});
