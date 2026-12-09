// The app's query client. Every request it makes goes to the local server
// (localhost), which never needs the internet. TanStack's default networkMode
// is "online": when macOS reports the WiFi off, react-query PAUSES the model
// list, the settings reads and the switch-model mutation until it is back —
// so the app looks broken offline even though its server is right here.
// "always" runs them regardless. Only work that genuinely needs the network
// (the voice-weights download from Hugging Face) keeps its own online check.
import { QueryClient } from "@tanstack/react-query";

export function makeQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: { staleTime: 10_000, refetchOnWindowFocus: false, networkMode: "always" },
      mutations: { networkMode: "always" },
    },
  });
}
