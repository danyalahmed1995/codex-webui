"use client";
import useSWR from "swr";
import type { SkillsResponse } from "@/types/api";

const fetcher = async (url: string): Promise<SkillsResponse> => {
  const response = await fetch(url);
  const data = await response.json();
  if (!response.ok || !Array.isArray(data.skills)) throw Error(data.error || "Skill discovery failed.");
  return data;
};

/** No discovery on page load or for ordinary messages. */
export function useSkills(cwd?: string, open = false) {
  const { data, error, isLoading } = useSWR<SkillsResponse>(
    open ? "/api/skills?cwd=" + encodeURIComponent(cwd ?? "") : null,
    fetcher, { revalidateOnFocus: false, revalidateOnReconnect: false, shouldRetryOnError: false, dedupingInterval: 60_000 },
  );
  return { skills: data?.skills ?? [], error, isLoading, discovery: data?.discovery };
}
