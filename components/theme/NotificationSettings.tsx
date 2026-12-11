"use client";

import { useEffect, useState } from "react";
import { Bell } from "lucide-react";
import { useLanguage } from "@/components/i18n/LanguageProvider";
import {
  COMPLETION_NOTIFICATIONS_KEY, completionNotificationsEnabled, desktopPermission,
  requestDesktopPermission, setCompletionNotificationsEnabled, showDesktopNotification,
  type DesktopPermission,
} from "@/lib/ui/desktop-notifications";

export function NotificationSettings() {
  const { t } = useLanguage();
  const [permission, setPermission] = useState<DesktopPermission>("unsupported");
  const [enabled, setEnabled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState("");
  useEffect(() => {
    const sync = () => {
      setPermission(desktopPermission());
      setEnabled(completionNotificationsEnabled());
    };
    sync();
    const storage = (event: StorageEvent) => { if (event.key === COMPLETION_NOTIFICATIONS_KEY || event.key === null) sync(); };
    window.addEventListener("storage", storage);
    window.addEventListener("focus", sync);
    document.addEventListener("visibilitychange", sync);
    return () => {
      window.removeEventListener("storage", storage);
      window.removeEventListener("focus", sync);
      document.removeEventListener("visibilitychange", sync);
    };
  }, []);

  const active = enabled && permission === "granted";
  async function toggle() {
    if (busy) return;
    setFeedback("");
    if (active) {
      if (setCompletionNotificationsEnabled(false)) setEnabled(false);
      else setFeedback(t("notifications.storageError"));
      return;
    }
    setBusy(true);
    try {
      const next = await requestDesktopPermission();
      setPermission(next);
      if (next === "granted") {
        if (setCompletionNotificationsEnabled(true)) setEnabled(true);
        else setFeedback(t("notifications.storageError"));
      }
    } finally { setBusy(false); }
  }

  return (
    <section className="appearance-section">
      <h3 className="flex items-center gap-2"><Bell size={15}/>{t("notifications.title")}</h3>
      <div className="appearance-row">
        <div className="min-w-0">
          <div className="appearance-row-title">{t("notifications.completion")}</div>
          <p>{t("notifications.description")}</p>
          {permission !== "granted" && <p>{t(permission === "denied" ? "notifications.denied" : permission === "unsupported" ? "notifications.unsupported" : "notifications.permission")}</p>}
        </div>
        <button type="button" role="switch" aria-label={t("notifications.completion")} aria-checked={active}
          className="appearance-switch focus-ring disabled:opacity-40" disabled={busy || permission === "unsupported" || permission === "denied"}
          onClick={() => void toggle()}><span /></button>
      </div>
      {active && (
        <div className="flex items-center justify-between gap-3">
          <p className="text-xs text-muted-foreground">{t("notifications.testHelp")}</p>
          <button type="button" className="appearance-action focus-ring shrink-0" onClick={() => {
            setFeedback(showDesktopNotification(t("notifications.testTitle"), t("notifications.testBody"))
              ? t("notifications.testSent") : t("notifications.testFailed"));
          }}>{t("notifications.test")}</button>
        </div>
      )}
      {feedback && <p role="status" className="mt-2 text-xs text-muted-foreground">{feedback}</p>}
    </section>
  );
}
