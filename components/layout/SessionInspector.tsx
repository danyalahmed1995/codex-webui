"use client";

import { useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import useSWR from "swr";
import { Bot, ChevronDown, ChevronRight, CircleGauge, FileDiff, GitBranch, Loader2, RefreshCw, Wrench, X } from "lucide-react";
import { useActiveSession } from "@/stores/active-session";
import { useConfig } from "@/hooks/useConfig";
import { useUsageRefresh } from "@/hooks/useUsageRefresh";
import { useToast } from "@/stores/toast";
import { useLanguage } from "@/components/i18n/LanguageProvider";
import { useShowcaseMode } from "@/components/showcase/showcase-context";
import { summarizeInspector } from "@/lib/ui/inspector";
import type { GitStatus } from "@/lib/git/status";
import type { FileChangeItem, RateLimits } from "@/types/api";
import { formatDuration, formatTokens, projectName } from "@/lib/utils/format";

function Section({ title, icon, action, children }: { title: string; icon?: ReactNode; action?: ReactNode; children: ReactNode }) {
  return <section className="inspector-section"><header className="inspector-section-heading"><span>{icon}{title}</span>{action}</header>{children}</section>;
}

function Row({ label, value, title }: { label: string; value: ReactNode; title?: string }) {
  return <div className="inspector-row"><span>{label}</span><span title={title}>{value}</span></div>;
}

function Meter({ label, percent, detail }: { label: string; percent: number; detail?: string }) {
  const p = Math.min(100, Math.max(0, percent));
  return <div className="inspector-meter">
    <Row label={label} value={`${p.toFixed(0)}%`}/>
    <div className="inspector-meter-track" role="progressbar" aria-label={label} aria-valuenow={p} aria-valuemin={0} aria-valuemax={100}>
      <div style={{ width: `${p}%` }} className={p >= 90 ? "meter-danger" : p >= 75 ? "meter-warning" : ""}/>
    </div>
    {detail && <p className="inspector-note">{detail}</p>}
  </div>;
}

function RateWindow({ label, limit }: { label: string; limit: NonNullable<RateLimits["primary"]> }) {
  const { locale } = useLanguage();
  const reset = limit.resetsAt ? new Date(limit.resetsAt * 1000).toLocaleString(locale, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) : undefined;
  const stale = Boolean(limit.resetsAt && limit.resetsAt * 1000 <= Date.now());
  return <Meter label={label} percent={limit.usedPercent} detail={reset ? stale ? `Last snapshot · reset time passed (${reset})` : `Resets ${reset}` : undefined}/>;
}

async function fetchGit(url: string): Promise<GitStatus> {
  const r = await fetch(url, { cache: "no-store" });
  if (!r.ok) throw new Error("Git status request failed");
  return r.json();
}

export function SessionInspector({ onClose, onOpenDiff }: { onClose: () => void; onOpenDiff: (item: FileChangeItem) => void }) {
  const { state } = useActiveSession();
  const { config, prefs } = useConfig();
  const { t } = useLanguage();
  const { toast } = useToast();
  const showcase = useShowcaseMode();
  const cwd = prefs?.cwd;
  const { data, error, isLoading, isValidating, mutate } = useSWR(
    cwd && !showcase ? `/api/git/status?cwd=${encodeURIComponent(cwd)}` : null,
    fetchGit, { refreshInterval: 15000, refreshWhenHidden: false, revalidateOnFocus: true, dedupingInterval: 3000, shouldRetryOnError: false }
  );
  const summary = useMemo(() => summarizeInspector(state.timeline), [state.timeline]);
  const git: GitStatus | undefined = showcase && cwd
    ? state.sessionMeta?.git_branch ? { kind: "repo", root: cwd, branch: state.sessionMeta.git_branch, detached: false, changedFiles: summary.diffs.length } : { kind: "not-repo" }
    : data;
  const { refresh, canRefresh, isRefreshing } = useUsageRefresh();
  const [showDiffs, setShowDiffs] = useState(false);
  const [diffLimit, setDiffLimit] = useState(10);
  const [now, setNow] = useState(() => Date.now());
  const activeId = state.resumeSessionId || state.threadId;

  useEffect(() => { setShowDiffs(false); setDiffLimit(10); }, [activeId]);
  useEffect(() => {
    if (state.status !== "running" || state.isReplay || !summary.runningStartedAt) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [state.status, state.isReplay, summary.runningStartedAt]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === "Escape" && !document.querySelector('dialog[open]') && document.activeElement?.closest("#session-inspector")) onClose(); };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [onClose]);

  const model = config?.models.find(m => m.value === prefs?.model);
  const contextWindow = state.contextWindow ?? model?.contextWindow ?? 0;
  const used = state.contextTokens ?? 0;
  const contextPct = contextWindow > 0 ? used / contextWindow * 100 : 0;
  const liveDuration = state.status === "running" && !state.isReplay && summary.runningStartedAt
    ? Math.max(0, now - summary.runningStartedAt * 1000) : undefined;
  const usage = state.totalUsage;
  const rateLimits = state.rateLimits;
  const refreshUsage = async () => {
    try { await refresh(); toast({ title: t("usage.refreshed"), type: "success", duration: 1600 }); }
    catch (e) { toast({ title: t("usage.refreshFailed"), description: e instanceof Error ? e.message : String(e), type: "error" }); }
  };
  return (
    <aside id="session-inspector" aria-labelledby="inspector-title" className="session-inspector codex-glass codex-effects">
      <div className="inspector-heading">
        <h2 id="inspector-title">Session details</h2>
        <button className="codex-icon-button focus-ring" onClick={onClose} title="Close session details" aria-label="Close session details"><X size={16}/></button>
      </div>
      <div className="inspector-scroll">
        <Section title="Changes" action={<button type="button" className="inspector-small-button focus-ring" aria-label="Refresh Git status" title="Refresh Git status" disabled={!cwd || showcase || isValidating} onClick={() => void mutate()}><RefreshCw size={14} className={isValidating ? "animate-spin" : ""}/></button>}>
          {!cwd ? <p className="inspector-note">Select a working directory.</p>
            : isLoading ? <div className="inspector-note flex items-center gap-2"><Loader2 size={14} className="animate-spin"/>Checking Git…</div>
            : git?.kind === "repo" ? <>
              <div className="inspector-repo" title={git.root}><GitBranch size={16}/><span>{projectName(git.root)}</span></div>
              <div className="inspector-branch" title={git.branch || git.commit}>{git.branch ?? (git.detached ? `Detached HEAD · ${git.commit}` : "Branch unavailable")}</div>
              <Row label="Uncommitted files" value={git.changedFiles === null ? "Unavailable" : git.changedFiles === 0 ? "Clean" : git.changedFiles.toLocaleString()}/>
              <p className="inspector-note">{showcase ? "Showcase data" : "Live working tree · staged and unstaged, including untracked files."}{error ? " Refresh failed." : ""}</p>
            </> : <p className="inspector-note">{git?.kind === "not-repo" ? "Not a Git repository." : "Git status unavailable."}</p>}
          {summary.diffs.length > 0 && <>
            <button type="button" className="inspector-disclosure focus-ring" aria-expanded={showDiffs} onClick={() => setShowDiffs(v => !v)}>{showDiffs ? <ChevronDown size={14}/> : <ChevronRight size={14}/>}<FileDiff size={14}/><span>Session diffs</span><span className="ml-auto tabular-nums">{summary.diffs.length}</span></button>
            {showDiffs && <div className="inspector-diffs">{summary.diffs.slice(0, diffLimit).map(item => <button type="button" key={item.path} title={item.path} className="inspector-diff focus-ring" onClick={() => onOpenDiff(item)}><FileDiff size={13}/><span className="truncate">{item.path.replace(/\\/g, "/").split("/").pop()}</span><span className="ml-auto text-[10px] text-muted-foreground">{item.change}</span></button>)}{summary.diffs.length > diffLimit && <button className="inspector-small-button focus-ring" onClick={() => setDiffLimit(n => n + 20)}>Show more</button>}<p className="inspector-note">Recorded patches from this conversation, not a live Git diff.</p></div>}
          </>}
        </Section>
        <Section title="Subagents" icon={<Bot size={14}/>}>
          {summary.spawnRequests ? <><Row label="Spawn requests recorded" value={summary.spawnRequests}/>{summary.agentTasks > 0 && <Row label="Confirmed task records" value={summary.agentTasks}/>}<p className="inspector-note">Completion status is not available in this session's event data.</p></> : <p className="inspector-note">No structured subagent records available.</p>}
        </Section>
        <Section title="Sources" icon={<Wrench size={14}/>}>
          {summary.sources.length ? summary.sources.map(([name, count]) => <Row key={name} label={name} value={count}/>) : <p className="inspector-note">No recorded MCP or web sources.</p>}
        </Section>
        <Section title="Usage" icon={<CircleGauge size={14}/>} action={<button className="inspector-small-button focus-ring" onClick={() => void refreshUsage()} disabled={!canRefresh || isRefreshing} title={t("usage.refresh")} aria-label={t("usage.refresh")}><RefreshCw size={14} className={isRefreshing ? "animate-spin" : ""}/></button>}>
          {contextWindow > 0 ? <Meter label="Context window" percent={contextPct} detail={`${used.toLocaleString()} / ${contextWindow.toLocaleString()} tokens`}/> : <p className="inspector-note">Context window unavailable.</p>}
          <div className="inspector-usage-rows">
            <Row label="Input tokens" value={formatTokens(usage.input_tokens)} title={usage.input_tokens.toLocaleString()}/>
            <Row label="Output tokens" value={formatTokens(usage.output_tokens)} title={usage.output_tokens.toLocaleString()}/>
            <Row label="Cached input" value={formatTokens(usage.cached_input_tokens)} title={usage.cached_input_tokens.toLocaleString()}/>
            <Row label="Reasoning output" value={formatTokens(usage.reasoning_output_tokens)} title={usage.reasoning_output_tokens.toLocaleString()}/>
            {usage.cache_write_input_tokens > 0 && <Row label="Cache writes" value={formatTokens(usage.cache_write_input_tokens)}/>}
          </div>
          {rateLimits && <div className="inspector-account"><Row label="Account plan" value={rateLimits.planType?.toUpperCase() ?? "Unknown"}/>
            {rateLimits.primary && <RateWindow label="Primary limit used" limit={rateLimits.primary}/>}
            {rateLimits.secondary && <RateWindow label="Secondary limit used" limit={rateLimits.secondary}/>}
            {rateLimits.credits && <Row label="Credits" value={rateLimits.credits.unlimited ? "Unlimited" : rateLimits.credits.balance ?? (rateLimits.credits.hasCredits ? "Available" : "None")}/>}
          </div>}
        </Section>
        <Section title="Session">
          <Row label="Model" value={model?.label ?? prefs?.model ?? "—"}/>
          <Row label="Speed" value={state.liveServiceTier === "priority" ? "Fast" : !state.isReplay && state.threadId ? "Standard" : prefs?.serviceTier === "priority" ? "Fast (next turn)" : "Standard (next turn)"}/>
          <Row label="Reasoning" value={prefs?.effort ?? "—"}/>
          <Row label="Mode" value={prefs?.collaborationMode ?? "default"}/>
          <Row label="Sandbox" value={prefs?.sandbox ?? "—"}/>
          <Row label="Approval" value={prefs?.approvalPolicy ?? "—"}/>
          {state.sessionMeta?.git_branch && state.sessionMeta.git_branch !== (git?.kind === "repo" ? git.branch : undefined) && <Row label="Recorded branch" value={state.sessionMeta.git_branch}/>}
          <Row label={liveDuration !== undefined ? "Current turn" : "Latest turn"} value={formatDuration(liveDuration ?? summary.latestDurationMs) ?? "—"}/>
          <Row label="Recorded work time" value={formatDuration(summary.recordedDurationMs) ?? "—"}/>
          {activeId && <Row label="Session ID" value={activeId.slice(0, 8)} title={activeId}/>}
        </Section>
      </div>
    </aside>
  );
}
