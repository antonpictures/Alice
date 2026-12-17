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
  // A local line says nothing here: the provider is already named "(local)",
  // and repeating it in three phrasings is noise, not information. What is
  // worth saying is about the lines that leave: where, what limits it, terms.
  if (f.local) return null;
  const parts = [f.where, f.limit, f.privacy];
  return (
    <div className={cn("flex flex-wrap items-center gap-x-2 gap-y-0.5 text-caption text-muted-foreground", className)}>
      {parts.map((p, i) => (
        <span key={`${i}-${p}`} className="flex items-center gap-2">
          {i > 0 && <span aria-hidden>·</span>}
          <span>{p}</span>
        </span>
      ))}
    </div>
  );
}
