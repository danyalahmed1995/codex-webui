"use client";

/**
 * EmptyState — 空状态欢迎页。
 *
 * 显示简介 + 快捷示例 prompt。
 */

import { ArrowRight } from "lucide-react";
import codexLogo from "@/logo/codex-color.svg";
import { useConfig } from "@/hooks/useConfig";
import { useExecStream } from "@/hooks/useExecStream";
import { useLanguage } from "@/components/i18n/LanguageProvider";

export function EmptyState() {
  const { prefs } = useConfig();
  const { run } = useExecStream();
  const { t } = useLanguage();
  const examples = [t("empty.example1"), t("empty.example2"), t("empty.example3"), t("empty.example4")];

  const sendExample = (prompt: string) => {
    if (!prefs?.cwd) return;
    run({
      prompt,
      cwd: prefs.cwd,
      model: prefs.model,
      effort: prefs.effort,
      sandbox: prefs.sandbox,
      approvalPolicy: prefs.approvalPolicy,
      collaborationMode: prefs.collaborationMode ?? "default",
      skipGitRepoCheck: true,
    });
  };

  return (
    <div className="flex h-full flex-col items-center justify-center px-8 text-center">
      <div className="codex-welcome-icon codex-effects mb-5 flex h-16 w-16 items-center justify-center rounded-2xl">
        <img src={typeof codexLogo === "string" ? codexLogo : codexLogo.src} alt="" className="h-9 w-9"/>
      </div>

      <h1 className="mb-2 text-2xl font-semibold tracking-tight">
        What are we building?
      </h1>
      <p className="mb-1 text-base text-[hsl(var(--muted-foreground))]">
        {t("empty.description")}
      </p>
      <p className="mb-6 text-sm text-[hsl(var(--muted-foreground))]">
        {t("empty.features")}
      </p>

      {!prefs?.cwd ? (
        <div className="rounded-xl border border-[hsl(var(--overlay)/0.12)] bg-[hsl(var(--surface))] px-4 py-3 text-sm text-muted-foreground">
          {t("empty.setCwd")}
        </div>
      ) : (
        <div className="w-full max-w-md space-y-1.5">
          {examples.map((ex) => (
            <button
              key={ex}
              onClick={() => sendExample(ex)}
              className="group flex w-full items-center justify-between rounded-xl border border-[hsl(var(--overlay)/0.05)] bg-[hsl(var(--overlay)/0.02)] px-3 py-2 text-left text-sm text-foreground/70 hover:bg-[hsl(var(--overlay)/0.05)] hover:text-foreground transition-colors focus-ring"
            >
              <span className="truncate">{ex}</span>
              <ArrowRight className="h-3.5 w-3.5 shrink-0 opacity-0 group-hover:opacity-100 transition-opacity text-[hsl(var(--primary))]" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
