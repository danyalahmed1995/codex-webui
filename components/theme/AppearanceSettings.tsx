"use client";

import { useEffect, useRef, useState } from "react";
import { NotificationSettings } from "./NotificationSettings";
import { useShowcaseMode } from "@/components/showcase/showcase-context";
import { useTheme } from "next-themes";
import { Settings2, X, Gauge, Check, Sun, Moon, Monitor } from "lucide-react";
import { useLanguage } from "@/components/i18n/LanguageProvider";
import type { LanguagePreference } from "@/lib/i18n/messages";
import { WORKSPACE_STYLE_KEY, WORKSPACE_STYLES, parseWorkspaceStyle, type WorkspaceStyle } from "@/lib/ui/workspace-style";
import { APPEARANCE_KEY, DEFAULT_APPEARANCE, parseAppearance, isPerformanceMode, togglePerformanceMode, type Appearance } from "@/lib/ui/appearance";

export function AppearanceSettings() {
  const showcase = useShowcaseMode();
  const { theme, setTheme } = useTheme();
  const { t, preference, setPreference } = useLanguage();
  const [appearance, setAppearance] = useState<Appearance>(DEFAULT_APPEARANCE);
  const [ready, setReady] = useState(false);
  const [workspaceStyle, setWorkspaceStyle] = useState<WorkspaceStyle>("codex");
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const read = () => {
      try { setAppearance(parseAppearance(localStorage.getItem(APPEARANCE_KEY))); } catch { /* private storage */ }
    };
    const readStyle = () => {
      let style: WorkspaceStyle = "codex";
      try { style = parseWorkspaceStyle(localStorage.getItem(WORKSPACE_STYLE_KEY)); } catch { /* storage unavailable */ }
      document.documentElement.dataset.workspaceStyle = style;
      setWorkspaceStyle(style);
    };
    read();
    readStyle();
    setReady(true);
    const sync = (event: StorageEvent) => {
      if (event.key === APPEARANCE_KEY || event.key === null) read();
      if (event.key === WORKSPACE_STYLE_KEY || event.key === null) readStyle();
    };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);

  useEffect(() => {
    if (!ready) return;
    const root = document.documentElement;
    root.dataset.codexBlur = appearance.blur ? "on" : "off";
    root.dataset.codexAnimations = appearance.animations ? "on" : "off";
    root.dataset.codexEffects = appearance.effects ? "on" : "off";
    try { localStorage.setItem(APPEARANCE_KEY, JSON.stringify(appearance)); } catch { /* private storage */ }
  }, [appearance, ready]);

  function changeWorkspaceStyle(style: WorkspaceStyle) {
    document.documentElement.dataset.workspaceStyle = style;
    setWorkspaceStyle(style);
    try { localStorage.setItem(WORKSPACE_STYLE_KEY, style); } catch { /* palette still applies for this page */ }
  }

  const performance = isPerformanceMode(appearance);
  const toggles = [
    { key: "blur", title: t("appearance.blur"), description: t("appearance.blurDescription") },
    { key: "animations", title: t("appearance.animations"), description: t("appearance.animationsDescription") },
    { key: "effects", title: t("appearance.effects"), description: t("appearance.effectsDescription") },
  ] as const;
  const themes = [
    { value: "light", label: t("theme.light"), Icon: Sun },
    { value: "dark", label: t("theme.dark"), Icon: Moon },
    { value: "system", label: t("theme.system"), Icon: Monitor },
  ];
  return (
    <>
      <button type="button" className="sidebar-settings focus-ring" aria-label={t("appearance.settings")} onClick={() => dialog.current?.showModal()}>
        <Settings2 size={17} /><span className="flex-1 text-left">{t("appearance.settings")}</span>
        {performance && <Gauge size={14} aria-hidden="true" />}
      </button>
      <dialog ref={dialog} className="appearance-dialog codex-effects" aria-labelledby="appearance-heading"
        onClick={(event) => { if (event.target === dialog.current) dialog.current?.close(); }}>
        <div className="appearance-content">
          <header className="appearance-heading">
            <div><h2 id="appearance-heading">{t("appearance.title")}</h2><p>{t("appearance.description")}</p></div>
            <button type="button" className="codex-icon-button focus-ring" onClick={() => dialog.current?.close()} aria-label={t("appearance.close")}><X size={19} /></button>
          </header>
          <section className="appearance-section">
            <h3>{t("style.label")}</h3>
            <div className="workspace-style-options">
              {WORKSPACE_STYLES.map(style => (
                <button type="button" key={style} aria-pressed={ready && workspaceStyle === style} className="workspace-style-option focus-ring" onClick={() => changeWorkspaceStyle(style)}>
                  <span aria-hidden="true" className={`style-preview style-preview-${style}`}>
                    <span className="style-preview-sidebar"><i/><i/><i/></span>
                    <span className="style-preview-main"><i/><i/><i/><span className="style-preview-composer"><b/></span></span>
                  </span>
                  <span className="workspace-style-name">{t(style === "codex" ? "style.codex" : "style.claude")}{ready && workspaceStyle === style && <Check size={14}/>}</span>
                </button>
              ))}
            </div>
            <p className="workspace-style-help">{t("style.description")}</p>
            <h3 className="mt-4">{t("theme.label")}</h3>
            <div className="appearance-themes">
              {themes.map(({ value, label, Icon }) => (
                <button type="button" key={value} aria-pressed={ready && theme === value} className="appearance-theme focus-ring" onClick={() => setTheme(value)}>
                  <Icon size={21}/><span>{label}</span>{ready && theme === value && <Check size={13} className="appearance-check"/>}
                </button>
              ))}
            </div>
            <label className="appearance-language"><span>{t("language.label")}</span>
              <select value={preference} onChange={event => setPreference(event.target.value as LanguagePreference)} className="focus-ring">
                <option value="system">{t("language.system")}</option><option value="en">{t("language.en")}</option><option value="zh-CN">{t("language.zh")}</option>
              </select>
            </label>
          </section>
          <section className="appearance-section">
            <h3>{t("appearance.visuals")}</h3>
            {toggles.map(({ key, title, description }) => (
              <div key={key} className="appearance-row">
                <div><div className="appearance-row-title">{title}</div><p>{description}</p></div>
                <button type="button" role="switch" aria-label={title} aria-checked={appearance[key]} className="appearance-switch focus-ring" onClick={() => setAppearance(value => ({ ...value, [key]: !value[key] }))}><span /></button>
              </div>
            ))}
            <div className="appearance-performance">
              <Gauge size={19} className="shrink-0"/>
              <div className="flex-1"><div className="appearance-row-title">{t("appearance.performance")}</div><p>{t("appearance.performanceDescription")}</p></div>
              <button type="button" className="appearance-action focus-ring" aria-pressed={performance} onClick={() => setAppearance(togglePerformanceMode)}>{performance ? t("appearance.disable") : t("appearance.enable")}</button>
            </div>
          </section>
          {!showcase && <NotificationSettings />}
          <footer className="appearance-footer"><button type="button" className="appearance-reset focus-ring" onClick={() => setAppearance({ ...DEFAULT_APPEARANCE })}>{t("appearance.reset")}</button><button type="button" className="appearance-action focus-ring" onClick={() => dialog.current?.close()}>{t("appearance.done")}</button></footer>
        </div>
      </dialog>
    </>
  );
}
