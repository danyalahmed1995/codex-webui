"use client";

/**
 * ConfigPanel — 配置面板（cwd/model/effort/sandbox/approval）。
 *
 * 紧凑工具栏展示在发送框下方，偏好持久化到 localStorage（通过 useConfig）。
 * 每个控件使用一致的标签层级和弹性基宽，窄屏时按字段自然换行。
 */

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { fitComposerPopover } from "@/lib/ui/composer-popover";
import { useActiveSession } from "@/stores/active-session";
import { useConfig } from "@/hooks/useConfig";
import { DirectoryPicker } from "@/components/fs/DirectoryPicker";
import { Select } from "@/components/ui/Select";
import { FolderOpen, SlidersHorizontal, ChevronDown, Zap, Gauge } from "lucide-react";
import { priorityTier, selectedServiceTier } from "@/lib/codex/service-tier";
import type { SandboxMode, ApprovalPolicy, ServiceTier } from "@/types/api";
import { useLanguage } from "@/components/i18n/LanguageProvider";

export function ConfigPanel() {
  const { config, prefs, updatePrefs } = useConfig();
  const { state } = useActiveSession();
  const locked = state.isReplayLoading || state.status === "running";
  const [pickerOpen, setPickerOpen] = useState(false);
  const { t } = useLanguage();
  const [advanced, setAdvanced] = useState(false);
  const advancedRef = useRef<HTMLDivElement>(null);
  const advancedMenu = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!advanced) return;
    const fit = () => {
      if (advancedRef.current && advancedMenu.current) fitComposerPopover(advancedRef.current, advancedMenu.current, 300, "right");
    };
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [advanced]);
  useEffect(() => {
    if (!advanced) return;
    const close = (event: MouseEvent) => { if (!advancedRef.current?.contains(event.target as Node)) setAdvanced(false); };
    const key = (event: KeyboardEvent) => { if (event.key === "Escape") setAdvanced(false); };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", key);
    return () => { document.removeEventListener("mousedown", close); document.removeEventListener("keydown", key); };
  }, [advanced]);

  useEffect(() => { if (locked) { setPickerOpen(false); setAdvanced(false); } }, [locked]);

  if (!config || !prefs) {
    return (
      <div className="px-4 py-2 font-mono text-[10px] text-[hsl(var(--muted-foreground))]">
        loading config…
      </div>
    );
  }

  const model = config.models.find(m => m.value === (prefs.model ?? config.defaults.model));
  const fast = priorityTier(model);
  const speed = selectedServiceTier(model, prefs.serviceTier);
  return (
    <fieldset disabled={locked}
      className="codex-config"
      data-config-panel="true"
      aria-label={t("config.label")}
    >
      {/* cwd — 优先占据剩余空间 */}
      <div className="config-field config-cwd">
        <span className="config-label sr-only">
          cwd
        </span>
        <button
          type="button"
          onClick={() => setPickerOpen(true)}
          aria-label="Select working directory"
          className="config-select flex h-9 w-full min-w-0 items-center gap-1.5 rounded-lg border border-[hsl(var(--overlay)/0.1)] bg-[hsl(var(--surface-2))] px-2.5 text-left transition-colors hover:border-[hsl(var(--primary)/0.25)] hover:bg-[hsl(var(--overlay)/0.05)] focus-ring"
          title={prefs.cwd ? prefs.cwd.split(/[\\/]/).filter(Boolean).pop() || prefs.cwd : "Select folder"}
        >
          <FolderOpen className="h-3.5 w-3.5 shrink-0 text-[hsl(var(--muted-foreground))]" />
          <span className="truncate text-xs text-foreground/80">
            {prefs.cwd ? prefs.cwd.split(/[\\/]/).filter(Boolean).pop() || prefs.cwd : "Select folder"}
          </span>
        </button>
      </div>

      {/* model */}
      <div className="config-field config-model">
        <span className="config-label sr-only">
          model
        </span>
        <div title={prefs.model ?? ""}>
          <Select
            value={prefs.model ?? ""}
            options={config.models}
            onChange={(v) => {
              // 切换模型时，若当前 effort 不被新模型支持，则回退到模型默认
              const m = config.models.find((x) => x.value === v);
              if (m?.supportedEfforts && m.supportedEfforts.length > 0) {
                if (!m.supportedEfforts.includes(prefs.effort ?? "")) {
                  updatePrefs({
                    model: v,
                    serviceTier: selectedServiceTier(m, prefs.serviceTier),
                    effort: m.defaultEffort ?? m.supportedEfforts[0],
                  });
                  return;
                }
              }
              updatePrefs({ model: v, serviceTier: selectedServiceTier(m, prefs.serviceTier) });
            }}
            placement="top"
            aria-label="Model"
            className="config-select h-9 rounded-lg px-2.5"
          />
        </div>
      </div>

      {/* effort */}
      <div className="config-field config-effort">
        <span className="config-label sr-only">
          effort
        </span>
        <div>
          <Select
            value={prefs.effort ?? ""}
            options={(() => {
              const m = config.models.find((x) => x.value === prefs.model);
              // 若模型有 supportedEfforts，仅展示该模型支持的级别；否则展示全部
              if (m?.supportedEfforts && m.supportedEfforts.length > 0) {
                return config.efforts.filter((e) =>
                  m.supportedEfforts!.includes(e.value),
                );
              }
              return config.efforts;
            })()}
            onChange={(v) => updatePrefs({ effort: v })}
            placement="top"
            aria-label="Reasoning effort"
            className="config-select h-9 rounded-lg px-2.5"
          />
        </div>
      </div>

      {/* collaboration mode */}
      <div className="config-field config-mode">
        <span className="config-label sr-only">
          mode
        </span>
        <Select
          value={prefs.collaborationMode ?? "default"}
          options={[
            { value: "default", label: "Default", description: t("config.modeDefault") },
            { value: "plan", label: "Plan", description: t("config.modePlan") },
          ]}
          onChange={(value) => updatePrefs({ collaborationMode: value as "default" | "plan" })}
          placement="top"
          aria-label="Collaboration mode"
          className="config-select h-9 rounded-lg px-2.5"
        />
      </div>

      {fast && <div className={`config-field config-speed ${speed === "priority" ? "config-speed-fast" : ""}`}>
        <Select
          value={speed}
          options={[
            { value: "default", label: "Standard", description: "Standard response speed", icon: Gauge },
            { value: "priority", label: fast.name || "Fast", description: fast.description || "Faster responses; may increase usage", icon: Zap },
          ]}
          onChange={value => updatePrefs({ serviceTier: value as ServiceTier })}
          placement="top"
          aria-label="Response speed"
          showDescriptions
          className="config-select h-9 rounded-lg px-2"
        />
      </div>}

      <div className="config-field config-permission-field relative" ref={advancedRef}>
        <button type="button" className="config-permissions focus-ring" aria-label="Permissions" aria-expanded={advanced} onClick={() => setAdvanced(value => !value)} title={`${prefs.sandbox} · ${prefs.approvalPolicy}`}>
          <SlidersHorizontal size={14}/><span className={prefs.sandbox === "danger-full-access" ? "permission-danger" : ""}>{prefs.sandbox === "danger-full-access" ? "Full access" : prefs.sandbox === "workspace-write" ? "Workspace" : prefs.sandbox}</span><ChevronDown size={12}/>
        </button>
        {advanced && <div ref={advancedMenu} className="config-advanced codex-glass codex-effects animate-fade-in">
          <div className="mb-3 text-sm font-semibold">Execution permissions</div>
          <div className="config-advanced-label">Sandbox<Select value={prefs.sandbox} options={config.sandboxes.map(s => ({ value: s, label: s }))} onChange={v => updatePrefs({ sandbox: v as SandboxMode })} placement="top" aria-label="Sandbox" className="h-9"/></div>
          <div className="config-advanced-label">Approval<Select value={prefs.approvalPolicy} options={config.approvals.map(a => ({ value: a, label: a }))} onChange={v => updatePrefs({ approvalPolicy: v as ApprovalPolicy })} placement="top" aria-label="Approval" className="h-9"/></div>
          {prefs.sandbox === "danger-full-access" && <p className="permission-danger text-xs mt-2">Full access allows commands outside the workspace.</p>}
        </div>}
      </div>

      {pickerOpen && (
        <DirectoryPicker
          current={prefs.cwd}
          onSelect={(p) => {
            if (state.resumeSessionId && p !== prefs.cwd && !window.confirm("Change the working directory for this existing conversation? Codex will continue with its old context in the new directory.")) return;
            updatePrefs({ cwd: p });
            setPickerOpen(false);
          }}
          onClose={() => setPickerOpen(false)}
        />
      )}
    </fieldset>
  );
}
