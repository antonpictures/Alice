"use client";

import { inferenceLineFacts } from "@companion/shared";
import { cn } from "@/lib/cn";

// Three short facts under an inference pick: where it runs, what limits it, and
// what that means for the data. No made-up remaining tokens, no training claims:
// local says "Stays on this Mac"; remote says "Provider's terms".

export function InferenceLineFacts({ providerId, model, baseURL, keyless, ready, className }: {
  providerId: string; model?: string; baseURL?: string; keyless?: boolean; ready?: boolean; className?: string;
}) {
  if (!providerId) return null;
  const f = inferenceLineFacts({ providerId, model, baseURL, keyless, ready });
  return (
    <div className={cn("flex flex-wrap items-center gap-x-2 gap-y-0.5 text-caption text-muted-foreground", className)}>
      <span>{f.where}</span>
      <span aria-hidden>·</span>
      <span>{f.limit}</span>
      <span aria-hidden>·</span>
      <span>{f.privacy}</span>
    </div>
  );
}
