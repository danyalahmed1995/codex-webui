"use client";

import { useId, useRef, useState } from "react";
import useSWR from "swr";
import { BookOpen, Check, ChevronDown, ChevronRight, Copy, Loader2, Monitor, Plug, Puzzle, RefreshCw, Search, X } from "lucide-react";
import { useConfig } from "@/hooks/useConfig";
import { useLanguage } from "@/components/i18n/LanguageProvider";
import type { CatalogMcpServer, CatalogResponse } from "@/types/api";

type Tab = "plugins" | "skills" | "mcp";
async function fetchCatalog(url: string): Promise<CatalogResponse> {
  const response = await fetch(url);
  const data = await response.json();
  if (!response.ok || !Array.isArray(data.plugins) || !Array.isArray(data.skills) || !Array.isArray(data.servers)) {
    throw Error(data.error || "Could not discover Codex capabilities.");
  }
  return data;
}

function matches(query: string, ...values: Array<string | null | undefined>) {
  return values.some(value => value?.toLowerCase().includes(query));
}

function McpRow({ server, query }: { server: CatalogMcpServer; query: string }) {
  const { t } = useLanguage();
  const [expanded, setExpanded] = useState(false);
  const visible = query && !matches(query, server.name, server.pluginId) ? server.tools.filter(tool => matches(query, tool)) : server.tools;
  return <article className="catalog-entry">
    <div className="catalog-entry-icon"><Plug size={18}/></div>
    <div className="catalog-entry-main">
      <div className="catalog-entry-title"><strong>{server.name}</strong><span className="catalog-state">{server.runtimeStatus || t("catalog.runtimeUnknown")}</span></div>
      <p>{server.discoveryFailed ? t("catalog.discoveryFailed") : server.tools.length ? t("catalog.toolsDiscovered") : t("catalog.noTools")} · {server.tools.length} {t("catalog.tools")}</p>
      {server.authStatus && <p>{t("catalog.auth")}: {server.authStatus}</p>}
      {server.pluginId && <p className="catalog-detail">{server.pluginId}</p>}
      {!!server.tools.length && <>
        <button type="button" className="catalog-expand focus-ring" aria-expanded={expanded} onClick={() => setExpanded(v => !v)}>
          {expanded ? <ChevronDown size={13}/> : <ChevronRight size={13}/>} {t(expanded ? "catalog.hideTools" : "catalog.showTools")}
        </button>
        {expanded && <div className="catalog-tool-list">{visible.map(tool => <code key={tool}>{tool}</code>)}</div>}
      </>}
    </div>
  </article>;
}

export function PluginCatalog() {
  const { t } = useLanguage();
  const { prefs } = useConfig();
  const heading = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<Tab>("plugins");
  const [search, setSearch] = useState("");
  const [copied, setCopied] = useState<string | null>(null);
  const [copyError, setCopyError] = useState(false);
  const [refreshError, setRefreshError] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const refreshLock = useRef(false);
  const key = "/api/catalog?cwd=" + encodeURIComponent(prefs?.cwd ?? "");
  const { data, error, isLoading, isValidating, mutate } = useSWR<CatalogResponse>(open ? key : null, fetchCatalog, {
    revalidateOnFocus: false, revalidateOnReconnect: false, shouldRetryOnError: false, dedupingInterval: 60_000,
  });
  const query = search.trim().toLowerCase();
  const plugins = data?.plugins.filter(p => matches(query, p.name, p.id, p.description)) ?? [];
  const skills = data?.skills.filter(s => matches(query, s.name, s.description, s.pluginId, s.scope)) ?? [];
  const servers = data?.servers.filter(s => matches(query, s.name, s.pluginId, ...s.tools)) ?? [];
  const cuaEnabled = data?.plugins.some(p => p.enabled && ["computer-use", "unified-computer-use"].includes(p.id.split("@")[0]));
  const cua = data?.servers.find(s => s.name === "cua_repl");
  const count = tab === "plugins" ? plugins.length : tab === "skills" ? skills.length : servers.length;
  const tabs: Array<{ id: Tab; label: string; count?: number; icon: typeof Puzzle }> = [
    { id: "plugins", label: t("catalog.plugins"), count: data?.plugins.length, icon: Puzzle },
    { id: "skills", label: t("catalog.skills"), count: data?.skills.length, icon: BookOpen },
    { id: "mcp", label: t("catalog.mcp"), count: data?.servers.length, icon: Plug },
  ];

  async function copy(text: string, id: string) {
    try { await navigator.clipboard.writeText(text); setCopied(id); setCopyError(false); }
    catch { setCopyError(true); setCopied(null); }
  }
  function show() {
    setSearch(""); setCopied(null); setCopyError(false); setRefreshError(false);
    setOpen(true); dialog.current?.showModal();
  }
  async function refresh() {
    if (refreshLock.current) return;
    refreshLock.current = true;
    setRefreshing(true);
    setRefreshError(false);
    try { await mutate(fetchCatalog(key + "&refresh=1"), { revalidate: false }); }
    catch { setRefreshError(true); }
    finally { refreshLock.current = false; setRefreshing(false); }
  }

  return <>
    <button ref={trigger} type="button" className="sidebar-settings focus-ring" title={t("catalog.title")} aria-label={t("catalog.title")} onClick={show}>
      <Puzzle size={17} className="shrink-0"/><span>{t("catalog.title")}</span>
    </button>
    <dialog ref={dialog} className="appearance-dialog catalog-dialog codex-effects" aria-labelledby={heading}
      onClose={() => { setOpen(false); trigger.current?.focus(); }}
      onClick={event => { if (event.target === dialog.current) dialog.current?.close(); }}>
      {open && <div className="catalog-content">
        <header className="appearance-heading catalog-header">
          <div><h2 id={heading}>{t("catalog.title")}</h2><p>{t("catalog.subtitle")}</p></div>
          <button className="codex-icon-button focus-ring" type="button" aria-label={t("catalog.close")} onClick={() => dialog.current?.close()}><X size={19}/></button>
        </header>
        <div className="catalog-scope" title={data?.cwd || prefs?.cwd}>{t("catalog.scope")}: <span>{data?.cwd || prefs?.cwd || t("catalog.home")}</span></div>
        {data && (cuaEnabled || cua) && <div className="catalog-computer">
          <div className="catalog-entry-icon"><Monitor size={21}/></div>
          <div className="min-w-0 flex-1">
            <strong>{t("catalog.computer")}</strong>
            <p>{cuaEnabled ? t("catalog.computerEnabled") : t("catalog.computerUnknown")} · {cua?.tools.length && !cua.discoveryFailed ? t("catalog.toolsDiscovered") : t("catalog.toolsUnknown")}</p>
            <p>{t("catalog.computerNote")}</p>
          </div>
          <button type="button" className="catalog-copy focus-ring" title={t("catalog.copyTest")} aria-label={t("catalog.copyTest")}
            onClick={() => void copy("Use your native Computer Use capabilities to open Calculator on my Mac and calculate 25 × 12 through graphical interaction. Do not substitute shell commands. Report any missing tools or permissions.", "computer")}>
            {copied === "computer" ? <Check size={16}/> : <Copy size={16}/>}
          </button>
        </div>}
        <div className="catalog-tabs" role="group" aria-label={t("catalog.sections")}>
          {tabs.map(({ id, label, count, icon: Icon }) => <button type="button" className="focus-ring" key={id} aria-pressed={tab === id} onClick={() => { setTab(id); setSearch(""); }}>
            <Icon size={15}/><span>{label}</span>{count !== undefined && <small>{count}</small>}
          </button>)}
        </div>
        <div className="catalog-toolbar">
          <label className="catalog-search"><Search size={15}/><input aria-label={t("catalog.search")} placeholder={t("catalog.search")} value={search} onChange={e => setSearch(e.target.value)}/></label>
          <button className="codex-icon-button focus-ring" type="button" title={t("catalog.refresh")} aria-label={t("catalog.refresh")} disabled={isValidating || refreshing} onClick={() => void refresh()}><RefreshCw size={16} className={isValidating || refreshing ? "animate-spin" : ""}/></button>
        </div>
        <div className="catalog-list" aria-busy={isValidating || refreshing}>
          {isLoading && !data ? <div className="catalog-empty"><Loader2 size={20} className="animate-spin"/>{t("catalog.loading")}</div> : null}
          {(error || refreshError) && <p className="catalog-warning" role="alert">{t("catalog.error")}</p>}
          {data?.errors[tab] && <p className="catalog-warning" role="status">{data.errors[tab]}</p>}
          {tab === "plugins" && plugins.map(plugin => <article className="catalog-entry" key={plugin.id}>
            <div className="catalog-entry-icon">{plugin.id.includes("computer-use") ? <Monitor size={18}/> : <Puzzle size={18}/>}</div>
            <div className="catalog-entry-main">
              <div className="catalog-entry-title"><strong>{plugin.name}</strong><span className={"catalog-state" + (plugin.enabled ? " catalog-state-enabled" : "")}>{t(plugin.enabled ? "catalog.enabled" : "catalog.disabled")}</span></div>
              {plugin.description && <p>{plugin.description}</p>}
              <p className="catalog-detail">{plugin.marketplace}{plugin.version ? " · " + plugin.version : ""}{plugin.availability && plugin.availability !== "AVAILABLE" ? " · " + plugin.availability : ""}</p>
            </div>
          </article>)}
          {tab === "skills" && skills.map(skill => <article className="catalog-entry" key={skill.name}>
            <div className="catalog-entry-icon"><BookOpen size={18}/></div>
            <div className="catalog-entry-main">
              <div className="catalog-entry-title"><strong>{skill.name}</strong><span className={"catalog-state" + (skill.enabled ? " catalog-state-enabled" : "")}>{t(skill.enabled ? "catalog.enabled" : "catalog.disabled")}</span></div>
              <p>{skill.description}</p>
              <p className="catalog-detail">{skill.pluginId || skill.scope || skill.source}</p>
            </div>
            <button className="catalog-copy focus-ring" type="button" aria-label={t("catalog.copySkill") + " " + skill.name} title={t("catalog.copySkill")} onClick={() => void copy(skill.name, skill.name)}>{copied === skill.name ? <Check size={15}/> : <Copy size={15}/>}</button>
          </article>)}
          {tab === "mcp" && servers.map(server => <McpRow key={server.name + ":" + (server.pluginId ?? "")} server={server} query={query}/>)}
          {data && count === 0 && !data.errors[tab] && <div className="catalog-empty">{t(query ? "catalog.noMatches" : "catalog.empty")}</div>}
        </div>
        <footer className="catalog-footer">
          <div><p>{t("catalog.readOnly")}</p>{data && <p>{t("catalog.updated")}: {new Date(data.fetchedAt).toLocaleTimeString()}</p>}
          {copyError && <p role="alert">{t("catalog.copyFailed")}</p>}{copied && !copyError && <p role="status">{t("catalog.copied")}</p>}</div>
          <button type="button" className="appearance-action focus-ring" onClick={() => dialog.current?.close()}>{t("appearance.done")}</button>
        </footer>
      </div>}
    </dialog>
  </>;
}
