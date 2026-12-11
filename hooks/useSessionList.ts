"use client";

import useSWR from "swr";
import type { ThreadItem } from "@/types/api";

const fetcher = async (url: string): Promise<{ items: ThreadItem[]; hasMore?: boolean }> => {
  const response = await fetch(url, { cache: "no-store" });
  const body = await response.json();
  if (!response.ok || !Array.isArray(body.items)) throw new Error(body.error || "Could not load conversations");
  return body;
};
export function useSessionList(cwd?: string, q?: string, limit = 100) {
  const params = new URLSearchParams();
  if (cwd) params.set("cwd", cwd);
  if (q) params.set("q", q);
  params.set("limit", String(limit));
  const { data, error, isLoading, isValidating, mutate } = useSWR(`/api/sessions?${params}`, fetcher, {
    revalidateOnFocus: true, dedupingInterval: 3000, shouldRetryOnError: false, keepPreviousData: true,
  });
  return { sessions: data?.items ?? [], hasMore: data?.hasMore ?? false, error, isLoading, isValidating, mutate };
}
