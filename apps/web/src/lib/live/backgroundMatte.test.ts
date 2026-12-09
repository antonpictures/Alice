import { describe, it, expect } from "vitest";
import { maskToImageData } from "./backgroundMatte";

// The matte → pixels step is the pure half of the blur: which pixels belong to
// the person (alpha above the threshold) and how the RGBA frame is laid out.
// The worker itself is exercised only by construction (mask = 255 person/0 bg).

describe("maskToImageData", () => {
  it("lays out an RGBA frame of the mask's size, alpha = mask", () => {
    const mask = new Uint8Array([255, 0, 255, 128]);
    const data = maskToImageData(mask, 2, 2);
    expect(data.length).toBe(2 * 2 * 4);
    // pixel 0: person (alpha 255), pixel 1: background (alpha 0)
    expect(Array.from(data.slice(0, 4))).toEqual([255, 255, 255, 255]);
    expect(Array.from(data.slice(4, 8))).toEqual([255, 255, 255, 0]);
  });

  it("clips to the given width*height even when the mask is longer", () => {
    const mask = new Uint8Array(64).fill(255);
    const data = maskToImageData(mask, 2, 2);
    expect(data.length).toBe(2 * 2 * 4);
  });
});
