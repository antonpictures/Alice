"use client";

import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { agentLabel } from "@companion/shared";
import { api } from "@/lib/api";
import { flowBridge } from "@/lib/flow/bridge";
import { useFlowCapabilities } from "@/lib/flow/useCapabilities";
import { useUi } from "@/lib/uiStore";
import { useVoicePrefs } from "@/lib/prefs";
import { desktopPlatform } from "@/lib/platform";
import { modelsCached, modelsCachedSettled, voiceDownloadPlan } from "./models";
import { loadPipelineConfig } from "./pipelineConfig";
import { aboutSize, voiceModels } from "./weights";
import { useDefaultAgentPending } from "@/components/settings/WhoAnswers";
import { useLiveStore } from "./liveStore";

// Whether a new call would start, as Chat's home chip, the call stage's banner
// and Settings > Chat say it, and the one fix for what is missing, in the order
// they are named: who answers first, then the models, then the microphone.

type ChatGap = "agent_install" | "agent_signin" | "models" | "mic";

export interface ChatReadiness {
  /** Null while ready, or while it is still being read. */
  gap: ChatGap | null;
  loading: boolean;
  /** What the chip says. */
  label: string;
  /** What fixing it does, for the tooltip. */
  tip: string;
  fix: () => void;
}

/** Whether the microphone or camera was refused. Never asks: a call asks when it starts. */
function useMicRefused(): boolean {
  const desktop = useFlowCapabilities().caps?.permissions?.microphone;
  const [denied, setDenied] = useState(false);
  useEffect(() => {
    if (flowBridge() || !navigator.permissions?.query) return;
    const statuses: PermissionStatus[] = [];
    let stopped = false;
    const recompute = () => { if (!stopped) setDenied(statuses.some((s) => s.state === "denied")); };
    (async () => {
      for (const name of ["microphone", "camera"] as const) {
        try {
          const s = await navigator.permissions.query({ name: name as PermissionName });
          if (stopped) continue;
          statuses.push(s);
          s.onchange = recompute;
        } catch { /* unsupported name here */ }
      }
      recompute();
    })();
    return () => { stopped = true; for (const s of statuses) s.onchange = null; };
  }, []);
  return desktop === "denied" || desktop === "restricted" || denied;
}

export function useChatReadiness(): ChatReadiness {
  const agent = useLiveStore((s) => s.boundAgent);
  // The bound agent is the default until settings say which, so the chip waits for them.
  const defaultPending = useDefaultAgentPending();
  const { data: agents, isLoading: agentsLoading } = useQuery({ queryKey: ["agents"], queryFn: api.agents, enabled: !!agent });
  const row = agent ? agents?.find((r) => r.id === agent) : undefined;
  const saved = useVoicePrefs((s) => s.pipeline);
  const cfg = useMemo(() => loadPipelineConfig(), [saved]);
  const engines = [cfg.stt.variant, cfg.stt.whisperSize, cfg.tts.variant, cfg.language].join(":");
  const settledRead = useQuery({ queryKey: ["models-settled", engines], queryFn: () => modelsCachedSettled(true, cfg), staleTime: Infinity });
  const settled = settledRead.isSuccess || settledRead.isError;
  const cached = typeof window !== "undefined" && settled && modelsCached(true, cfg);
  const micRefused = useMicRefused();
  const open = useUi.getState().openSettingsTab;
  const name = agentLabel(agent);

  const first: ChatGap | null = defaultPending ? null : agent && row && !row.installed ? "agent_install"
    : agent && row?.credState === "login_required" ? "agent_signin"
    // Never a key wall: a call starts with whatever the line has (the site's
    // free lane, the owner's own keys), and the key is an offer in the dropdown.
    : null;
  // The size is asked of the hub only when the download is what the chip would say.
  const { data: plan, isError: planFailed } = useQuery({ queryKey: ["voice-download-plan", engines], queryFn: () => voiceDownloadPlan(true, cfg), enabled: settled && !cached && !first, staleTime: 60_000 });
  const models = voiceModels(settled, cached, plan, planFailed);
  const reading = defaultPending || (!!agent && agentsLoading) || models === "reading";
  const gap: ChatGap | null = first
    ?? (reading ? null : models === "missing" ? "models" : micRefused ? "mic" : null);
  const size = aboutSize(plan?.bytes ?? null);

  switch (gap) {
    case "agent_install": return { gap, loading: false, label: `Install ${name}`, tip: `Chat answers with ${name}, which isn't installed yet`, fix: () => open("models") };
    case "agent_signin": return { gap, loading: false, label: `Sign in to ${name}`, tip: `${name} needs you to sign in`, fix: () => open("models") };
    case "models": return { gap, loading: false, label: size ? `Download voice models, ${size}` : "Download voice models", tip: "Speech recognition and voice run on this device once they're downloaded", fix: () => open("voice", { anchor: "set-engine-stage-stt" }) };
    case "mic": return {
      gap, loading: false, label: "Allow mic & camera", tip: flowBridge() ? "Chat hears and sees you through the microphone and camera" : "Allow the microphone and camera in your browser's site settings",
      // Refused once, the OS no longer asks, so the fix is its settings page where it has one.
      fix: () => { const b = flowBridge(); if (b) void (desktopPlatform === "linux" ? b.request("microphone", "other") : b.openSettings("microphone")); },
    };
    default: return { gap: null, loading: reading, label: "Ready", tip: "A new call can start", fix: () => {} };
  }
}
