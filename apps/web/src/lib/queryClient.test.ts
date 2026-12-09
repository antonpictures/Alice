// A WiFi drop must not pause the local server's requests: the query client
// runs them regardless of what the browser says about the network.
import { expect, test } from "vitest";
import { QueryClient } from "@tanstack/react-query";
import { makeQueryClient } from "./queryClient";

test("the app's query client never pauses on the browser's offline flag", () => {
  const qc = makeQueryClient();
  expect(qc).toBeInstanceOf(QueryClient);
  const defaults = qc.getDefaultOptions();
  expect(defaults.queries?.networkMode).toBe("always");
  expect(defaults.mutations?.networkMode).toBe("always");
  expect(defaults.queries?.staleTime).toBe(10_000);
  expect(defaults.queries?.refetchOnWindowFocus).toBe(false);
});
