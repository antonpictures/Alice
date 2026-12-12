import { expect, test } from "vitest";
import { shareReannounce } from "./shareAnnounce";

test("shareReannounce replays exactly the shares the store holds", () => {
  expect(shareReannounce({ screenOn: true, cameraOn: true })).toEqual(["screen_on", "camera_on"]);
  expect(shareReannounce({ screenOn: true, cameraOn: false })).toEqual(["screen_on"]);
  expect(shareReannounce({ screenOn: false, cameraOn: true })).toEqual(["camera_on"]);
  expect(shareReannounce({ screenOn: false, cameraOn: false })).toEqual([]);
});
