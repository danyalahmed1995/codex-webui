import type { ModelOption, ServiceTier } from "@/types/api";

/** Only offer priority when the installed CLI's model catalog advertises it. */
export function priorityTier(model?: ModelOption) {
  return model?.serviceTiers?.find(tier => tier.id === "priority");
}

export function selectedServiceTier(model: ModelOption | undefined, selected: unknown): ServiceTier {
  return selected === "priority" && priorityTier(model) ? "priority" : "default";
}
