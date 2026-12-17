import { describe, expect, it } from "vitest";
import type { CharacterWire } from "@companion/shared";
import { tickerItems } from "./tickerItems";

const card = (id: string, extra: Partial<CharacterWire> = {}): CharacterWire => ({
  id,
  name: id,
  description: "",
  desk: "",
  voice: "",
  greeting: `Hi from ${id}`,
  ...extra,
});

describe("the dial-card ticker", () => {
  it("joins each Cast line to its character's face and greeting, in line order", () => {
    const items = tickerItems(
      [card("cursor", { portraits: ["/portraits/cursor-1.png"], greeting: "Elon here." }), card("kiro", { portrait: "/portraits/carlton.png" })],
      [{ id: "line-b", name: "SpaceX Free", operator: "cursor" }, { id: "line-a", name: "Carlton Free", operator: "kiro" }],
    );
    expect(items.map((i) => [i.lineId, i.name, i.face, i.message])).toEqual([
      ["line-b", "SpaceX Free", "/portraits/cursor-1.png", "Elon here."],
      ["line-a", "Carlton Free", "/portraits/carlton.png", "Hi from kiro"],
    ]);
  });

  it("keeps the owner's typed line name over the card name, and falls back to the card name", () => {
    const items = tickerItems(
      [card("alice", { name: "Alice of SIFTA Free", portrait: "/portraits/alice.png" }), card("hermes", { portrait: "/portraits/solar.png" })],
      [{ id: "alice", name: "  My Alice  ", operator: "alice" }, { id: "hermes", name: "", operator: "hermes" }],
    );
    expect(items[0]?.name).toBe("My Alice");
    expect(items[1]?.name).toBe("hermes");
  });

  it("never shows the name twice: a greeting that opens with it loses that opening", () => {
    const [item] = tickerItems(
      [card("maria", { name: "Maria", portrait: "/portraits/maria-1.png", greeting: "Jensen's Girlfriend Free here. What's on your mind, dear?" })],
      [{ id: "nvidia", name: "Jensen's Girlfriend Free", operator: "maria" }],
    );
    expect(item?.name).toBe("Jensen's Girlfriend Free");
    expect(item?.message).toBe("What's on your mind, dear?");
    const [kept] = tickerItems([card("codex", { portrait: "/portraits/codex.png", greeting: "Codex Altman here. Codex is bound on Luna." })], [{ id: "codex", name: "Codex Altman Free", operator: "codex" }]);
    expect(kept?.message).toBe("Codex is bound on Luna.");
    const [radius] = tickerItems([card("radius", { portrait: "/portraits/radius.png", greeting: "Radius here, the Inference desk. Clear, measured answers." })], [{ id: "radius", name: "Radius", operator: "radius" }]);
    expect(radius?.message).toBe("The Inference desk. Clear, measured answers.");
    const [unrelated] = tickerItems([card("y", { portrait: "/portraits/y.png", greeting: "Well, I'm here. Let's start." })], [{ id: "y", name: "Yuki Free", operator: "y" }]);
    expect(unrelated?.message).toBe("Well, I'm here. Let's start.");
    const [bare] = tickerItems([card("x", { portrait: "/portraits/x.png", greeting: "X here." })], [{ id: "x", name: "X", operator: "x" }]);
    expect(bare?.message).toBe("");
  });

  it("keeps a Cast member without a face (the ticker shows an initial) and works without a lines list", () => {
    const items = tickerItems([card("alice", { name: "Alice of SIFTA Free" }), card("b", { portrait: "/portraits/b.png" })]);
    expect(items.map((i) => [i.name, i.face])).toEqual([
      ["Alice of SIFTA Free", undefined],
      ["b", "/portraits/b.png"],
    ]);
    expect(tickerItems([], [{ id: "x", name: "X", operator: "x" }])).toEqual([
      { lineId: "x", operator: "x", name: "X", face: undefined, message: "" },
    ]);
  });
});
