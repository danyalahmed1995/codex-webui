"use client";

/**
 * Sidebar — 左栏：新建会话 + 历史列表。
 *
 * 宽度 320px，可滚动。顶部固定「New Session」按钮，中间历史列表。
 * 配置面板已移至 SessionView 底部（每会话独立 config）。
 */

import { PluginCatalog } from "./PluginCatalog";
import { SessionList } from "@/components/sessions/SessionList";
import { AppearanceSettings } from "@/components/theme/AppearanceSettings";
import { useActiveSession } from "@/stores/active-session";
import { SquarePen, PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { useState } from "react";
import { confirmSessionNavigation } from "@/hooks/stream-controller";
import codexLogo from "@/logo/codex-color.svg";
import { useLanguage } from "@/components/i18n/LanguageProvider";

export function Sidebar() {
  const { dispatch } = useActiveSession();
  const { t } = useLanguage();
  const [collapsed, setCollapsed] = useState(false);

  const newSession = () => {
    if (!confirmSessionNavigation()) return;
    dispatch({ type: "RESET" });
    dispatch({ type: "SET_RESUME", sessionId: null });
  };

  return (
    <aside className={`codex-sidebar flex h-full shrink-0 flex-col ${collapsed ? "sidebar-collapsed" : ""}`}>
      <div className="sidebar-brand">
        {!collapsed && <div className="flex items-center gap-2.5 min-w-0"><img src={typeof codexLogo === "string" ? codexLogo : codexLogo.src} alt="" className="h-6 w-6"/><span className="font-semibold tracking-tight">Codex Web</span></div>}
        <button type="button" className="codex-icon-button focus-ring" onClick={() => setCollapsed(value => !value)} aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"} title={collapsed ? "Expand sidebar" : "Collapse sidebar"}>{collapsed ? <PanelLeftOpen size={18}/> : <PanelLeftClose size={18}/>}</button>
      </div>
      <div className="sidebar-new-wrap">
        <button type="button" className="sidebar-new focus-ring" onClick={() => { if (collapsed) setCollapsed(false); newSession(); }} title={t("sidebar.newSession")}>
          <SquarePen size={17} className="shrink-0"/>{!collapsed && <span>{t("sidebar.newSession")}</span>}
        </button>
      </div>
      <div className={`flex-1 min-h-0 ${collapsed ? "hidden" : "overflow-hidden"}`}>
        <SessionList />
      </div>
      <div className={`sidebar-footer ${collapsed ? "sidebar-footer-collapsed" : ""}`}>
        <PluginCatalog />
        <AppearanceSettings />
      </div>
    </aside>
  );
}
