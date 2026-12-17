"use client";

import { useEffect, useRef, useState } from "react";
import { OpenLiveMark } from "@/components/OpenLiveMark";
import { GOOGLE_CLIENT_ID } from "@/lib/googleClient";
import { REPO_URL } from "@/lib/repo";

// Google sign-in, the whole door: Google Identity Services renders its button,
// the ID token comes back here, and /api/auth/google verifies it on the server
// and sets the session cookie. No password ever touches this machine.

declare global {
  interface Window {
    google?: {
      accounts: {
        id: {
          initialize: (cfg: { client_id: string; callback: (r: { credential: string }) => void }) => void;
          renderButton: (el: HTMLElement, opts: Record<string, unknown>) => void;
          prompt: (listener?: (n: { isNotDisplayed: () => boolean; isSkippedMoment: () => boolean; getNotDisplayedReason?: () => string; getSkippedReason?: () => string }) => void) => void;
        };
      };
    };
  }
}

export default function SignIn() {
  const btnRef = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const start = () => {
      if (cancelled || !window.google || !btnRef.current) return;
      window.google.accounts.id.initialize({
        client_id: GOOGLE_CLIENT_ID,
        callback: async ({ credential }) => {
          setBusy(true);
          setError(null);
          try {
            const res = await fetch("/api/auth/google", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ credential }),
            });
            const data = (await res.json().catch(() => ({}))) as { error?: string };
            if (!res.ok) throw new Error(data.error || "Sign-in failed. Try again.");
            const next = new URLSearchParams(location.search).get("next") || "/";
            location.href = next.startsWith("/") && !next.startsWith("//") ? next : "/";
          } catch (e) {
            setError(e instanceof Error ? e.message : "Sign-in failed. Try again.");
            setBusy(false);
          }
        },
      });
      window.google.accounts.id.renderButton(btnRef.current, {
        theme: "outline",
        size: "large",
        text: "signin_with",
        shape: "pill",
        width: 280,
      });
      // The button can fail silently (origin not authorized for this client,
      // FedCM blocked, cooldown): ask for the One Tap prompt too and say
      // why when Google refuses to show either.
      window.google.accounts.id.prompt((n) => {
        if (cancelled) return;
        if (n.isNotDisplayed()) {
          const reason = n.getNotDisplayedReason?.() ?? "";
          setError(reason === "opt_out_or_no_session"
            ? "Google sign-in isn't showing — this browser may be blocking it. Continue without signing in below, or reload and try again."
            : "Google sign-in isn't showing on this browser. Continue without signing in below, or reload and try again.");
        } else if (n.isSkippedMoment()) {
          setError("Google sign-in was skipped. Use the button above when you're ready, or continue without signing in.");
        }
      });
    };
    if (window.google) return start();
    const s = document.createElement("script");
    s.src = "https://accounts.google.com/gsi/client";
    s.async = true;
    s.onload = start;
    s.onerror = () => { if (!cancelled) setError("Google sign-in could not load. Check your connection and reload."); };
    document.head.appendChild(s);
    return () => { cancelled = true; };
  }, []);

  return (
    <main className="grid min-h-dvh place-items-center bg-background px-6 text-foreground">
      <div className="flex w-full max-w-sm flex-col items-center gap-6 text-center">
        <OpenLiveMark size={96} />
        <div className="space-y-2">
          <h1 className="text-display font-semibold tracking-tight">Alice</h1>
          <p className="text-callout leading-relaxed text-muted-foreground">The superintelligence you can call.</p>
        </div>
        <div ref={btnRef} className="flex min-h-11 items-center justify-center" aria-busy={busy} />
        {error && <p role="alert" className="text-label text-destructive-text">{error}</p>}
        {/* Never a wall: the site serves anonymous visitors too. Google is
            kept for the people it works for (and for the owner), but nobody
            has to sign in to talk. */}
        <a href="/" className="text-label text-muted-strong underline-offset-4 hover:underline">
          Continue without signing in
        </a>
        <p className="text-caption leading-relaxed text-faint">
          Sign in with Google to keep your calls across devices, or continue without signing in.
        </p>
        <p className="text-caption text-faint">
          <a href={REPO_URL} target="_blank" rel="noreferrer" className="text-title font-bold text-accent underline-offset-4 hover:underline"><span>Install your</span> <span className="text-destructive">#SIFTA</span> <span className="text-sifta-yellow">node</span></a>.
        </p>
      </div>
    </main>
  );
}
