import { homedir } from "node:os";
import path from "node:path";
import { realpath, stat } from "node:fs/promises";
import { AppServerConnection } from "@/lib/codex/app-server";
import type { CatalogResponse, CatalogPlugin, CatalogMcpServer, SkillInfo } from "@/types/api";

type Obj = Record<string, unknown>;
const obj = (value: unknown): Obj => value && typeof value === "object" && !Array.isArray(value) ? value as Obj : {};
const arr = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
const str = (value: unknown, fallback = ""): string => typeof value === "string" ? value : fallback;

export function mapNativePlugins(value: unknown): CatalogPlugin[] {
  const plugins = new Map<string, CatalogPlugin>();
  for (const entry of arr(obj(value).marketplaces)) {
    const market = obj(entry);
    for (const item of arr(market.plugins)) {
      const p = obj(item);
      if (p.installed !== true || typeof p.id !== "string") continue;
      const info = obj(p.interface);
      plugins.set(p.id, {
        id: p.id, name: str(info.displayName) || str(p.name, p.id),
        description: str(info.shortDescription) || str(info.longDescription),
        marketplace: str(market.name), enabled: p.enabled === true,
        version: str(p.localVersion) || str(p.version) || null,
        availability: str(p.availability) || null,
      });
    }
  }
  return [...plugins.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export function mapNativeSkills(value: unknown): SkillInfo[] {
  const skills = new Map<string, SkillInfo>();
  for (const entry of arr(obj(value).data)) {
    for (const item of arr(obj(entry).skills)) {
      const s = obj(item);
      if (typeof s.name !== "string" || !s.name) continue;
      const id = str(s.pluginId);
      const at = id.lastIndexOf("@");
      const scope = str(s.scope, "user");
      const source = id ? "plugin" : scope === "system" ? "system" : "user";
      const skill: SkillInfo = {
        name: s.name, description: str(s.description),
        source, scope, enabled: s.enabled === true,
        dirName: s.name.split(":").pop() || s.name,
        ...(id ? { plugin: at >= 0 ? id.slice(0, at) : id, marketplace: at >= 0 ? id.slice(at + 1) : "", pluginId: id } : {}),
      };
      // Native discovery decides effective scope. Do not surface disabled
      // duplicates in place of a skill that is actually enabled.
      const previous = skills.get(s.name);
      if (!previous || (!previous.enabled && skill.enabled)) skills.set(s.name, skill);
    }
  }
  return [...skills.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export function mapNativeMcp(value: unknown): CatalogMcpServer[] {
  return arr(obj(value).data).flatMap(item => {
    const s = obj(item);
    if (typeof s.name !== "string") return [];
    return [{
      name: s.name, pluginId: str(s.pluginId) || null,
      runtimeStatus: str(s.runtimeStatus) || null,
      authStatus: str(s.authStatus) || null,
      tools: Object.keys(obj(s.tools)).sort(),
      // Error text and endpoint metadata may contain private configuration.
      discoveryFailed: !!s.toolsError,
    }];
  });
}

export class CatalogError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

export async function catalogDirectory(cwd?: string | null): Promise<string> {
  const dir = cwd || homedir();
  if (!path.isAbsolute(dir) || dir.length > 4096 || dir.includes("\0")) {
    throw new CatalogError("Select an existing absolute working directory.", 400);
  }
  try {
    const canonical = await realpath(dir);
    if (!(await stat(canonical)).isDirectory()) throw Error("not a directory");
    return canonical;
  } catch { throw new CatalogError("Working directory is unavailable.", 400); }
}

type Cache<T> = { entries: Map<string, { until: number; value: T }>; pending: Map<string, Promise<T>> };
function makeCache<T>(): Cache<T> { return { entries: new Map(), pending: new Map() }; }
const scope = globalThis as typeof globalThis & {
  __webuiCatalogCache?: Cache<CatalogResponse>;
  __webuiSkillsCache?: Cache<SkillInfo[]>;
};
const catalogs = scope.__webuiCatalogCache ??= makeCache<CatalogResponse>();
const skills = scope.__webuiSkillsCache ??= makeCache<SkillInfo[]>();

export async function cachedDiscovery<T>(cache: Cache<T>, key: string, refresh: boolean, load: () => Promise<T>): Promise<T> {
  const pending = cache.pending.get(key);
  if (pending) return pending;
  const previous = cache.entries.get(key);
  if (!refresh && previous && previous.until > Date.now()) return previous.value;
  if (cache.pending.size >= 2) throw new CatalogError("Another discovery is running. Try again shortly.", 429);
  const job = Promise.resolve().then(load).then(value => {
    cache.entries.delete(key);
    cache.entries.set(key, { value, until: Date.now() + 60_000 });
    while (cache.entries.size > 6) cache.entries.delete(cache.entries.keys().next().value!);
    return value;
  }).finally(() => cache.pending.delete(key));
  cache.pending.set(key, job);
  return job;
}

async function withConnection<T>(cwd: string, run: (connection: AppServerConnection) => Promise<T>): Promise<T> {
  const abort = new AbortController();
  const timeout = setTimeout(() => abort.abort(), 30_000);
  let connection: AppServerConnection | undefined;
  try {
    connection = new AppServerConnection(cwd, abort.signal, 20_000);
    await connection.initialize();
    return await run(connection);
  } finally {
    clearTimeout(timeout);
    connection?.kill();
  }
}

export function discoverSkills(cwd: string, refresh = false): Promise<SkillInfo[]> {
  return cachedDiscovery(skills, cwd, refresh, () => withConnection(cwd, async c => {
    const result = await c.request("skills/list", { cwds: [cwd], forceReload: refresh });
    if (!Array.isArray(obj(result).data)) throw Error("Unexpected skills response");
    return mapNativeSkills(result);
  }));
}

export function discoverCatalog(cwd: string, refresh = false): Promise<CatalogResponse> {
  return cachedDiscovery(catalogs, cwd, refresh, () => withConnection(cwd, async c => {
    const [pluginResult, skillResult, mcpResult] = await Promise.allSettled([
      c.request("plugin/list", { cwds: [cwd], marketplaceKinds: ["local"] }),
      cachedDiscovery(skills, cwd, refresh, async () => {
        const value = await c.request("skills/list", { cwds: [cwd], forceReload: refresh });
        if (!Array.isArray(obj(value).data)) throw Error("Unexpected skills response");
        return mapNativeSkills(value);
      }),
      (async () => {
        const servers: CatalogMcpServer[] = [];
        let cursor: string | undefined;
        const seen = new Set<string>();
        // Bound pagination and prevent loops on older or malformed servers.
        for (let page = 0; page < 8; page++) {
          const result = obj(await c.request("mcpServerStatus/list", { detail: "toolsAndAuthOnly", limit: 30, ...(cursor ? { cursor } : {}) }));
          if (!Array.isArray(result.data)) throw Error("Unexpected MCP response");
          servers.push(...mapNativeMcp(result));
          cursor = str(result.nextCursor) || undefined;
          if (!cursor) return { servers, truncated: false };
          if (seen.has(cursor)) break;
          seen.add(cursor);
        }
        return { servers, truncated: true };
      })(),
    ]);
    const errors: CatalogResponse["errors"] = {};
    let plugins: CatalogPlugin[] = [];
    let skillList: SkillInfo[] = [];
    let servers: CatalogMcpServer[] = [];
    if (pluginResult.status === "fulfilled" && Array.isArray(obj(pluginResult.value).marketplaces)) {
      plugins = mapNativePlugins(pluginResult.value);
      if (arr(obj(pluginResult.value).marketplaceLoadErrors).length) errors.plugins = "Some plugin marketplaces could not be loaded.";
    } else errors.plugins = "Native plugin discovery failed or is unsupported by this CLI.";
    if (skillResult.status === "fulfilled") skillList = skillResult.value;
    else errors.skills = "Native skill discovery failed.";
    if (mcpResult.status === "fulfilled") {
      servers = mcpResult.value.servers;
      if (mcpResult.value.truncated) errors.mcp = "The MCP inventory was truncated.";
    } else errors.mcp = "Native MCP discovery failed or is unsupported by this CLI.";
    return { cwd, plugins, skills: skillList, servers, errors, fetchedAt: new Date().toISOString() };
  }));
}
