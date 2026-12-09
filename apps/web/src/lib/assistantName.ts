"use client";

import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { cleanAssistantName } from "@companion/shared";
import { api } from "./api";

/** The name the person gave their assistant (Settings → General), or the
 *  neutral default. Same ["settings"] query the settings UI reads, so a
 *  rename there updates every surface here without a reload — the document
 *  title included. */
export function useAssistantName(): string {
  const { data } = useQuery({ queryKey: ["settings"], queryFn: api.settings });
  const name = cleanAssistantName((data as Record<string, string> | undefined)?.assistantName);
  useEffect(() => {
    document.title = name;
  }, [name]);
  return name;
}
