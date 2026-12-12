"use client";

/**
 * Select — 自定义下拉选择组件。
 *
 * 取代原生 <select>，原因：
 * 1) 原生下拉在 Sidebar 底部会被截断，且无法可靠滚动；
 * 2) 暗色主题下原生 option 样式不一致；
 * 3) 支持向上/向下展开方向，适配 ConfigPanel 底部场景。
 *
 * 弹层最大高度 240px，内部 overflow-y-auto，支持滚动。
 */

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { fitComposerPopover } from "@/lib/ui/composer-popover";
import { ChevronDown, Check, type LucideIcon } from "lucide-react";

export interface SelectOption {
  value: string;
  label: string;
  description?: string;
  icon?: LucideIcon;
}

interface SelectProps {
  value: string;
  options: SelectOption[];
  onChange: (value: string) => void;
  /** 弹层展开方向：top=向上（用于底部场景），bottom=向下（默认） */
  placement?: "top" | "bottom";
  className?: string;
  showDescriptions?: boolean;
  "aria-label"?: string;
}

export function Select({
  value,
  options,
  onChange,
  placement = "bottom",
  className,
  showDescriptions = false,
  "aria-label": ariaLabel,
}: SelectProps) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!open || !ref.current?.closest(".codex-config")) return;
    const fit = () => {
      if (ref.current && popup.current) fitComposerPopover(ref.current, popup.current, showDescriptions ? 240 : 176);
    };
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [open, showDescriptions]);
  const current = options.find((o) => o.value === value);

  // 点击外部关闭
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label={ariaLabel}
        aria-expanded={open}
        className={`flex w-full items-center justify-between gap-1.5 rounded-md border border-[hsl(var(--overlay)/0.1)] bg-[hsl(var(--surface-2))] px-2 py-1 text-left text-xs text-foreground/80 hover:bg-[hsl(var(--overlay)/0.05)] transition-colors focus-ring ${
          className ?? ""
        }`}
      >
        {current?.icon && <current.icon className="h-3.5 w-3.5 shrink-0" />}
        <span className="flex-1 truncate">{current?.label ?? value}</span>
        <ChevronDown
          className={`h-3 w-3 shrink-0 text-[hsl(var(--muted-foreground))] transition-transform ${
            open ? "rotate-180" : ""
          }`}
        />
      </button>

      {open && (
        <div
          ref={popup}
          className={`codex-popover codex-glass codex-effects absolute z-50 left-0 right-0 ${showDescriptions ? "min-w-[220px] right-auto" : "min-w-[150px]"} ${
            placement === "top" ? "bottom-full mb-1" : "top-full mt-1"
          } max-h-60 overflow-y-auto rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--surface))] py-1 shadow-lg animate-fade-in`}
        >
          {options.map((opt) => {
            const active = opt.value === value;
            return (
              <button
                key={opt.value}
                type="button"
                onClick={() => {
                  onChange(opt.value);
                  setOpen(false);
                }}
                title={opt.description}
                className={`flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-[hsl(var(--overlay)/0.06)] ${
                  active ? "text-[hsl(var(--primary))]" : "text-foreground/80"
                }`}
              >
                {opt.icon && <opt.icon className="h-4 w-4 shrink-0"/>}
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{opt.label}</span>
                  {showDescriptions && opt.description && <span className="mt-0.5 block whitespace-normal text-[11px] leading-relaxed text-muted-foreground">{opt.description}</span>}
                </span>
                {active && <Check className="h-3 w-3 shrink-0" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
