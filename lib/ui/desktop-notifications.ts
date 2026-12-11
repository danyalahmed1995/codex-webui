import type { SseEvent } from "@/types/api";

export const COMPLETION_NOTIFICATIONS_KEY = "codex-webui-completion-notifications";
export type DesktopPermission = NotificationPermission | "unsupported";

export function desktopPermission(): DesktopPermission {
  if (typeof window === "undefined" || !window.isSecureContext || !window.Notification) return "unsupported";
  return window.Notification.permission;
}

export function completionNotificationsEnabled(): boolean {
  try { return window.localStorage.getItem(COMPLETION_NOTIFICATIONS_KEY) === "on"; }
  catch { return false; }
}

export function setCompletionNotificationsEnabled(enabled: boolean): boolean {
  try {
    window.localStorage.setItem(COMPLETION_NOTIFICATIONS_KEY, enabled ? "on" : "off");
    return true;
  } catch { return false; }
}

/** Call from a direct user gesture only, never from a background completion. */
export async function requestDesktopPermission(): Promise<DesktopPermission> {
  const permission = desktopPermission();
  if (permission !== "default") return permission;
  try { return await window.Notification.requestPermission(); }
  catch { return desktopPermission(); }
}

export function showDesktopNotification(title: string, body: string): boolean {
  if (desktopPermission() !== "granted") return false;
  try {
    const notification = new window.Notification(title, { body });
    notification.onclick = () => { try { window.focus(); } finally { notification.close(); } };
    return true;
  } catch { return false; }
}

export function notifyTaskCompletion(title: string, body: string): boolean {
  return completionNotificationsEnabled() && showDesktopNotification(title, body);
}

/** Only one notification per successful live turn; never from replay. */
export function createCompletionNotifier(notify: () => void) {
  let finished = false;
  return (event: SseEvent) => {
    if (finished) return;
    if (event.type === "turn.completed") {
      finished = true;
      notify();
    } else if (event.type === "turn.failed" || event.type === "turn.aborted" ||
      (event.type === "error" && event.severity !== "warning")) {
      finished = true;
    }
  };
}
