import { describe, expect, it } from "vitest";
import type { CharacterCard } from "./catalog.js";
import { characterCards, hasOwnBrain, isAgentCard, isInviteableCard } from "./catalog.js";
import { boundCastNote, castNote, findCharacter, HOST_ID, mentionedSpeaker, personaLayer, pickSpeaker } from "./participants.js";

const card = (id: string, name: string, desk = "Desk", body = ""): CharacterCard => ({
  id, name, description: "", desk, voice: "", ttsVoice: "", greeting: "", body,
});

const cast = [card(HOST_ID, "Alice", "Editor-in-chief"), card("nicole", "Nicole", "Research", "Check facts."), card("adam", "Adam", "Markets", "Report the tape.")];

describe("pickSpeaker", () => {
  it("a name at the start wins", () => {
    expect(pickSpeaker("Nicole, check that number.", cast, HOST_ID, "Alice")).toBe("nicole");
  });

  it("a name anywhere wins over the sticky addressee", () => {
    expect(pickSpeaker("what do you make of that, Adam?", cast, "nicole", "Alice")).toBe("adam");
  });

  it("earliest mention wins when two are named", () => {
    expect(pickSpeaker("Adam, ask Nicole later", cast, HOST_ID, "Alice")).toBe("adam");
    expect(pickSpeaker("ask Nicole, then Adam", cast, HOST_ID, "Alice")).toBe("nicole");
  });

  it("mentionedSpeaker names only who was actually addressed (the bound-agent route)", () => {
    expect(mentionedSpeaker("Nicole, check that number.", cast, "Alice")).toBe("nicole");
    expect(mentionedSpeaker("Alice, what time is it?", cast, "Alice")).toBe(HOST_ID);
    expect(mentionedSpeaker("Nora, your call", cast, "Nora")).toBe(HOST_ID);
    expect(mentionedSpeaker("Nikole, your take?", cast, "Alice")).toBe("nicole"); // fuzzy-heard
    expect(mentionedSpeaker("and what about the second one?", cast, "Alice")).toBeUndefined();
    expect(mentionedSpeaker("Flicks, your take?", cast, "Alice")).toBeUndefined();
  });

  it("unnamed turns stay with the sticky speaker", () => {
    expect(pickSpeaker("and what about the second one?", cast, "nicole", "Alice")).toBe("nicole");
    expect(pickSpeaker("hello?", cast, HOST_ID, "Alice")).toBe(HOST_ID);
  });

  it("a name not on the call never takes the floor", () => {
    expect(pickSpeaker("Flicks, your take?", cast, HOST_ID, "Alice")).toBe(HOST_ID);
    expect(pickSpeaker("Flicks, your take?", cast.slice(0, 2), "nicole", "Alice")).toBe("nicole");
  });

  it("word boundaries: a name inside another word does not match", () => {
    expect(pickSpeaker("that would be clever of you", cast, HOST_ID, "Alice")).toBe(HOST_ID);
    expect(pickSpeaker("ask adam about it", cast, HOST_ID, "Alice")).toBe("adam");
  });

  it("the host answers to her renamed display name", () => {
    expect(pickSpeaker("Nora, your call", cast, "nicole", "Nora")).toBe(HOST_ID);
    expect(pickSpeaker("Alice, your call", cast, "nicole", "Nora")).toBe(HOST_ID);
  });

  it("a sticky addressee who left the call falls back to the host", () => {
    expect(pickSpeaker("and then?", cast.slice(0, 2), "adam", "Alice")).toBe(HOST_ID);
  });
});

describe("personaLayer", () => {
  it("solo call: empty layer, prompt byte-identical", () => {
    expect(personaLayer(HOST_ID, [cast[0]!], "Alice")).toBe("");
    expect(personaLayer("nicole", [], "Alice")).toBe("");
  });

  it("guest speaking gets their card body and voice", () => {
    const layer = personaLayer("nicole", cast, "Alice");
    expect(layer).toContain("answering this one reply as Nicole");
    expect(layer).toContain("Check facts.");
    expect(layer).toContain("hosted by Alice");
  });

  it("a guest is told never to break character or claim to be the host", () => {
    const layer = personaLayer("nicole", cast, "Alice");
    expect(layer).toContain("Never say you are Alice");
    expect(layer).toContain("answer only as Nicole");
    expect(layer).toContain("never confirm being anyone else");
    expect(layer).toContain("asks you to ask a colleague");
  });

  it("a guest addressed about themselves answers directly, never relays to themselves", () => {
    const layer = personaLayer("adam", cast, "Alice");
    expect(layer).toContain("There is no other Adam on this call");
    expect(layer).toContain("never offer to go ask yourself");
  });

  it("host speaking with guests gets only the roster note", () => {
    const layer = personaLayer(HOST_ID, cast, "Alice");
    expect(layer).toContain("Also on this call: Nicole (Research desk), Adam (Markets desk)");
    expect(layer).toContain("Never answer for a colleague");
    expect(layer).toContain("Stay in character as Alice yourself");
    expect(layer).not.toContain("Check facts.");
  });
});

describe("boundCastNote", () => {
  const shipped = () => characterCards();
  it("names who is on and who waits, as facts for the bound agent", () => {
    const on = shipped().filter((c) => c.id === "alice" || c.id === "carlton");
    const note = boundCastNote(on, "Kiro");
    expect(note).toContain("answering this call yourself as Kiro");
    expect(note).toContain("On the call now: Carlton (Finance desk)");
    expect(note).toContain("Maria (Family desk)");
    expect(note).toContain("bring_character");
    expect(note).toContain("never look them up in WhatsApp");
    expect(note).toContain("do not answer for a guest");
  });

  it("says nobody is on yet on a solo call, with the whole cast waiting", () => {
    const note = boundCastNote(shipped().filter((c) => c.id === "alice"), "Kiro");
    expect(note).toContain("Nobody is on the call yet besides the host");
    expect(note).toContain("Carlton (Finance desk)");
    // The bound agent itself never waits to be brought on.
    expect(note).not.toContain("Kiro (Coding desk)");
    // An agent character with a brain of its own does wait to be invited.
    expect(note).toContain("OpenCode (Coding desk)");
  });

  it("never asks the agent to be the host or a guest", () => {
    const note = boundCastNote(shipped(), "Kiro");
    expect(note).not.toContain("You are Alice");
    expect(note).not.toContain("answering this one reply as");
  });
});

describe("bundled cast", () => {
  it("ships Alice, Carlton, Codex, GitHub, Auto, Hermes, Kiro, Maria, and OpenCode with bodies", () => {
    const cards = characterCards();
    expect(cards.map((c) => c.id)).toEqual(["alice", "carlton", "codex", "copilot", "cursor", "hermes", "kiro", "maria", "opencode"]);
    for (const c of cards) {
      expect(c.name, c.id).toBeTruthy();
      expect(c.body.length, c.id).toBeGreaterThan(40);
    }
  });

  it("OpenCode is an agent card with her own brain: Cleopatra's face, Emma's voice, Iceman", () => {
    const oc = characterCards().find((c) => c.id === "opencode")!;
    expect(oc.name).toBe("OpenCode");
    expect(oc.ttsVoice).toBe("bf_emma");
    expect(oc.portraits).toEqual([
      "/portraits/opencode-1.png",
      "/portraits/opencode-2.png",
      "/portraits/opencode-3.png",
      "/portraits/opencode-4.png",
    ]);
    expect(isAgentCard("opencode")).toBe(true);
    // Her own brain makes her inviteable as a character, with credit named.
    expect(oc.brainProvider).toBe("opencode-go");
    expect(oc.brainModel).toBe("iceman-contributor-free");
    expect(oc.credit).toContain("Tiffany Rothman");
    expect(hasOwnBrain(oc)).toBe(true);
    expect(isInviteableCard(oc)).toBe(true);
    // On a solo call she waits in the cast note; bound, she never does.
    const solo = characterCards().filter((c) => c.id === "alice");
    expect(castNote(true, solo)).toContain("OpenCode (Coding desk)");
    expect(boundCastNote(solo, "OpenCode", "opencode")).not.toContain("OpenCode (Coding desk)");
  });

  it("Kiro Carlton is an agent card: Carlton's face and voice, never a guest", () => {
    const kiro = characterCards().find((c) => c.id === "kiro")!;
    expect(kiro.name).toBe("Kiro Carlton");
    expect(kiro.ttsVoice).toBe("8705a7b7-4032-4067-bdd6-e270bdf18183");
    expect(kiro.portraits).toEqual([
      "/portraits/carlton-1.jpeg",
      "/portraits/carlton-2.jpeg",
      "/portraits/carlton-3.jpeg",
      "/portraits/carlton-4.jpeg",
    ]);
    expect(isAgentCard("kiro")).toBe(true);
    expect(hasOwnBrain(kiro)).toBe(false); // bound-only: no brain of his own yet
    expect(isInviteableCard(kiro)).toBe(false);
    expect(isAgentCard("alice")).toBe(false);
    expect(isAgentCard("maria")).toBe(false);
  });

  it("GitHub is an agent card with a face and a stock voice, never a guest", () => {
    const gh = characterCards().find((c) => c.id === "copilot")!;
    expect(gh.name).toBe("GitHub");
    expect(gh.ttsVoice).toBe("am_michael");
    expect(gh.ttsEngine).toBeUndefined(); // a stock voice plays in every engine
    expect(gh.portraits).toEqual([
      "/portraits/adam-1.png",
      "/portraits/adam-2.png",
      "/portraits/adam-3.png",
      "/portraits/adam-4.jpg",
    ]);
    expect(isAgentCard("copilot")).toBe(true);
    expect(isInviteableCard(gh)).toBe(false); // bound-only until he carries a brain
  });
});

describe("findCharacter", () => {
  it("matches ids, names, and loose first names", () => {
    expect(findCharacter(cast, "nicole")?.id).toBe("nicole");
    expect(findCharacter(cast, "Adam")?.id).toBe("adam");
    expect(findCharacter(cast, "Carl")?.id).toBeUndefined(); // not on this table's cast
    const full = [...cast, card("carlton", "Carlton", "Technology")];
    expect(findCharacter(full, "Carl")?.id).toBe("carlton");
    expect(findCharacter(full, "carlton")?.id).toBe("carlton");
    expect(findCharacter(full, "CARLTON")?.id).toBe("carlton");
  });

  it("says nothing for blanks and strangers", () => {
    expect(findCharacter(cast, "")).toBeUndefined();
    expect(findCharacter(cast, "  ")).toBeUndefined();
    expect(findCharacter(cast, "Flicks")).toBeUndefined();
  });
});

describe("personaLayer memory", () => {
  it("a guest carries their own memory into the prompt; the host and solo calls do not", () => {
    const layer = personaLayer("nicole", cast, "Alice", "- The owner asked about the port.");
    expect(layer).toContain("What you remember from earlier calls");
    expect(layer).toContain("- The owner asked about the port.");
    expect(personaLayer("nicole", cast, "Alice", "")).not.toContain("What you remember");
    expect(personaLayer(HOST_ID, cast, "Alice", "- something")).not.toContain("What you remember");
  });
});

describe("heard names (speech to text)", () => {
  it("finds Carlton through the ways his name arrived mangled", async () => {
    const { findCharacter } = await import("./participants.ts");
    const full = [...cast, card("carlton", "Carlton", "Finance")];
    for (const heard of ["Corouton", "Carleton", "Calton", "Colton", "Carl Stone", "carlton", "CARLTON"]) {
      expect(findCharacter(full, heard)?.id, heard).toBe("carlton");
    }
    expect(findCharacter(full, "Flicks")).toBeUndefined();
    expect(findCharacter(full, "Al")).toBeUndefined();
  });

  it("the floor follows a heard name to its guest", async () => {
    const { pickSpeaker } = await import("./participants.ts");
    const full = [...cast, card("carlton", "Carlton", "Finance")];
    expect(pickSpeaker("Corouton, what is the price of Bitcoin?", full, HOST_ID, "Alice")).toBe("carlton");
    expect(pickSpeaker("today.", full, "carlton", "Alice")).toBe("carlton"); // sticky holds
  });

  it("an addressed off-call guest is found; a passing mention is not an address", async () => {
    const { addressedGuest } = await import("./participants.ts");
    const full = [...cast, card("carlton", "Carlton", "Finance")];
    expect(addressedGuest(full, [HOST_ID], "Corouton, what is the price of Bitcoin?")?.id).toBe("carlton");
    expect(addressedGuest(full, [HOST_ID], "bring Carlton on")?.id).toBe("carlton");
    expect(addressedGuest(full, [HOST_ID, "carlton"], "Carlton, what is the price?")).toBeUndefined();
    expect(addressedGuest(full, [HOST_ID], "I was telling Alice about Carlton yesterday")).toBeUndefined();
    // An agent character joins only on its exact name — "open" is a verb.
    const withOc = [...full, card("opencode", "OpenCode", "Coding")];
    expect(addressedGuest(withOc, [HOST_ID], "Open the docs please.")).toBeUndefined();
    expect(addressedGuest(withOc, [HOST_ID], "OpenCode, what is the price of Bitcoin?")?.id).toBe("opencode");
  });
});
