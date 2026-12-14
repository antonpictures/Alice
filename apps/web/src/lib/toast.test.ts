import { describe, expect, it } from "vitest";
import { useToasts, toast } from "./toast";

describe("toast", () => {
  it("does not re-push an identical toast that is already showing", () => {
    const a = toast("The microphone went away.", "info");
    const b = toast("The microphone went away.", "info");
    expect(b).toBe(a);
    expect(useToasts.getState().toasts.filter((t) => t.text === "The microphone went away.")).toHaveLength(1);
    useToasts.getState().dismiss(a);
    const c = toast("The microphone went away.", "info");
    expect(c).not.toBe(a);
    expect(useToasts.getState().toasts.filter((t) => t.text === "The microphone went away.")).toHaveLength(1);
    useToasts.getState().dismiss(c);
  });

  it("keeps distinct toasts side by side", () => {
    const a = toast("First thing.", "info");
    const b = toast("Second thing.", "info");
    expect(a).not.toBe(b);
    expect(useToasts.getState().toasts.map((t) => t.text)).toEqual(["First thing.", "Second thing."]);
    useToasts.getState().dismiss(a);
    useToasts.getState().dismiss(b);
  });
});
