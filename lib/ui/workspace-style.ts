export const WORKSPACE_STYLE_KEY = "codex-webui-workspace-style";
export const WORKSPACE_STYLES = ["codex", "claude"] as const;
export type WorkspaceStyle = (typeof WORKSPACE_STYLES)[number];

export function parseWorkspaceStyle(value: string | null): WorkspaceStyle {
  return value === "claude" ? "claude" : "codex";
}

/** Static, pre-paint initializer. Never interpolate user-controlled values. */
export const WORKSPACE_STYLE_BOOTSTRAP =
  "try{document.documentElement.dataset.workspaceStyle=localStorage.getItem(" +
  JSON.stringify(WORKSPACE_STYLE_KEY) +
  ")==='claude'?'claude':'codex'}catch(e){document.documentElement.dataset.workspaceStyle='codex'}";
