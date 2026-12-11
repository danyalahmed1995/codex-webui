export type Appearance = { blur: boolean; animations: boolean; effects: boolean };
export const APPEARANCE_KEY = "codex-webui-appearance-v1";
export const DEFAULT_APPEARANCE: Appearance = { blur: true, animations: true, effects: true };
export function parseAppearance(raw: string | null): Appearance {
  try {
    const value = raw ? JSON.parse(raw) : {};
    return {
      blur: typeof value?.blur === "boolean" ? value.blur : true,
      animations: typeof value?.animations === "boolean" ? value.animations : true,
      effects: typeof value?.effects === "boolean" ? value.effects : true,
    };
  } catch { return { ...DEFAULT_APPEARANCE }; }
}
export function isPerformanceMode(value: Appearance): boolean {
  return !value.blur && !value.animations && !value.effects;
}
export function togglePerformanceMode(value: Appearance): Appearance {
  const enabled = isPerformanceMode(value);
  return { blur: enabled, animations: enabled, effects: enabled };
}
