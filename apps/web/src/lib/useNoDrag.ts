"use client";

import { useEffect, useState } from "react";

// Hydration-safe desktop detection for SSR'd components. `isDesktop` in
// lib/platform is a module constant, which is fine for client-only trees but
// flips between the server render (false) and the first client render (true) in
// anything the server renders. These hooks say false on the server and on the
// first client render, then flip after mount, so the markup hydrates cleanly.

/** True only after mount, inside the Electron shell. */
export function useDesktop(): boolean {
  const [desktop, setDesktop] = useState(false);
  useEffect(() => {
    setDesktop(typeof navigator !== "undefined" && /Electron/i.test(navigator.userAgent));
  }, []);
  return desktop;
}

/** The -webkit-app-region opt-out for clickable things inside the desktop
 *  shell's draggable strip. Empty string until mount. */
export function useNoDrag(): string {
  return useDesktop() ? "[-webkit-app-region:no-drag]" : "";
}
