import { describe, expect, it } from "vitest";
import { HOST_ID, addParticipant, removeParticipant } from "./characters";

describe("call participants", () => {
  it("adds a guest after the host, once", () => {
    expect(addParticipant([HOST_ID], "nicole")).toEqual([HOST_ID, "nicole"]);
    expect(addParticipant([HOST_ID, "nicole"], "nicole")).toEqual([HOST_ID, "nicole"]);
    expect(addParticipant(["nicole"], "ledger")).toEqual([HOST_ID, "nicole", "ledger"]);
  });

  it("removing a guest sends only them home; the host always stays", () => {
    expect(removeParticipant([HOST_ID, "nicole", "ledger"], "nicole")).toEqual([HOST_ID, "ledger"]);
    expect(removeParticipant([HOST_ID, "nicole"], HOST_ID)).toEqual([HOST_ID, "nicole"]);
  });

  it("with another host leading, Alice is a guest: she can be taken off, the host cannot", () => {
    expect(removeParticipant(["cursor", HOST_ID], HOST_ID, "cursor")).toEqual(["cursor"]);
    expect(removeParticipant(["cursor", HOST_ID], "cursor", "cursor")).toEqual(["cursor", HOST_ID]);
  });
});
