import { describe, expect, it } from "vitest";
import { decodeStreamFrame, encodeStreamFrame, STREAM_TAG, type StreamFrameHeader } from "./stream-frame";

const HEADER: StreamFrameHeader = { at: 1_700_000_000_000, mime: "image/png", shot: { originX: 100, originY: 50, scale: 0.5, width: 1024, height: 768 }, displayId: 2 };
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 250]);

describe("a streamed screen frame", () => {
  it("round-trips its header and every payload byte", () => {
    const msg = encodeStreamFrame(HEADER, PNG);
    expect(msg[0]).toBe(STREAM_TAG.SCREEN);
    const got = decodeStreamFrame(msg)!;
    expect(got.header).toEqual(HEADER);
    expect([...got.payload]).toEqual([...PNG]);
  });

  it("carries no display id when the capture named none, and a jpeg too", () => {
    const { displayId: _d, ...rest } = HEADER;
    const got = decodeStreamFrame(encodeStreamFrame({ ...rest, mime: "image/jpeg" }, PNG))!;
    expect(got.header).toEqual({ ...rest, mime: "image/jpeg" });
  });

  it("drops a wrong tag, a truncated message, junk JSON, a bad geometry and an empty payload", () => {
    const good = encodeStreamFrame(HEADER, PNG);
    const wrongTag = good.slice(); wrongTag[0] = 0x02;
    const truncated = good.slice(0, 8);
    const badJson = good.slice(); badJson[6] = 0x7b; // "{{at": not JSON
    const badShot = encodeStreamFrame({ ...HEADER, shot: { ...HEADER.shot, scale: 0 } }, PNG);
    const noPayload = encodeStreamFrame(HEADER, new Uint8Array());
    for (const bad of [new Uint8Array(), wrongTag, truncated, badJson, badShot, noPayload]) expect(decodeStreamFrame(bad)).toBeNull();
  });

  it("reads a frame cut out of a larger buffer at an offset", () => {
    // ws hands over a Buffer that may be a view into a pooled allocation.
    const msg = encodeStreamFrame(HEADER, PNG);
    const pooled = new Uint8Array(msg.length + 9);
    pooled.set(msg, 7);
    const view = pooled.subarray(7, 7 + msg.length);
    expect([...decodeStreamFrame(view)!.payload]).toEqual([...PNG]);
  });
});
