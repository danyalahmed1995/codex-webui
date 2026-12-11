import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createInterface } from "node:readline";
import { resolveCodexBinary } from "./binary";

type RpcId = number | string;
type RpcMessage = Record<string, unknown> & { id?: RpcId; method?: string; params?: unknown };
interface PendingRequest {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

export class AppServerConnection {
  private readonly child: ChildProcessWithoutNullStreams;
  private readonly pending = new Map<RpcId, PendingRequest>();
  private readonly messages: RpcMessage[] = [];
  private waiter: ((value: IteratorResult<RpcMessage>) => void) | null = null;
  private nextId = 1;
  private done = false;
  private stopping = false;
  private stderrBuffer = "";
  private exitReason: Error | null = null;
  private killTimer?: ReturnType<typeof setTimeout>;

  constructor(cwd: string, signal: AbortSignal, requestTimeoutMs = 90000) {
    this.requestTimeoutMs = requestTimeoutMs;
    if (signal.aborted) throw new Error("Codex request was cancelled");
    const bin = resolveCodexBinary();
    this.child = spawn(bin.command, [...bin.argvPrefix, "app-server"], {
      cwd, env: sanitizedEnv(), stdio: ["pipe", "pipe", "pipe"], shell: false, windowsHide: true,
    });
    const lines = createInterface({ input: this.child.stdout, crlfDelay: Infinity });
    lines.on("line", line => this.receive(line));
    const failed = (error: Error) => { this.finish(error); this.kill(); };
    this.child.on("error", failed);
    this.child.stdin.on("error", failed);
    this.child.stdout.on("error", failed);
    this.child.stderr.on("error", failed);
    lines.on("error", failed);
    this.child.stderr.on("data", (chunk: Buffer) => {
      this.stderrBuffer = (this.stderrBuffer + chunk.toString("utf8")).slice(-16384);
    });
    const abort = () => this.kill();
    signal.addEventListener("abort", abort, { once: true });
    this.child.once("close", (code, childSignal) => {
      if (this.killTimer) clearTimeout(this.killTimer);
      signal.removeEventListener("abort", abort);
      lines.close();
      this.finish(new Error(this.stderrBuffer.trim() || `Codex app-server exited (${childSignal ?? code ?? "unknown"})`));
    });
    if (signal.aborted) this.kill();
  }

  private readonly requestTimeoutMs: number;

  async initialize(): Promise<void> {
    await this.request("initialize", {
      clientInfo: { name: "codex-webui", title: "Codex Web UI", version: "0.1.1" },
      capabilities: { experimentalApi: true, requestAttestation: false },
    });
    this.notify("initialized");
  }

  request(method: string, params: unknown): Promise<unknown> {
    if (this.done) return Promise.reject(this.exitReason ?? new Error("Codex connection closed"));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Codex did not respond to ${method} within ${this.requestTimeoutMs / 1000}s`));
      }, this.requestTimeoutMs);
      timer.unref?.();
      this.pending.set(id, { resolve, reject, timer });
      try { this.write({ method, id, params }); }
      catch (error) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(error);
      }
    });
  }

  notify(method: string, params?: unknown): void {
    this.write(params === undefined ? { method } : { method, params });
  }

  respond(id: RpcId, result: unknown): void { this.write({ id, result }); }
  rejectRequest(id: RpcId, method: string): void {
    this.write({ id, error: { code: -32601, message: `WebUI does not support server request: ${method}` } });
  }

  async *events(): AsyncIterable<RpcMessage> {
    while (true) {
      if (this.messages.length > 0) { yield this.messages.shift()!; continue; }
      if (this.done) return;
      const next = await new Promise<IteratorResult<RpcMessage>>(resolve => { this.waiter = resolve; });
      this.waiter = null;
      if (next.done) return;
      yield next.value;
    }
  }

  kill(): void {
    if (this.stopping) return;
    this.stopping = true;
    this.messages.length = 0;
    this.finish(new Error("Codex app-server connection closed"));
    if (this.child.exitCode !== null || this.child.signalCode !== null || !this.child.pid) return;
    this.child.kill("SIGTERM");
    this.killTimer = setTimeout(() => {
      if (this.child.exitCode === null && this.child.signalCode === null) this.child.kill("SIGKILL");
    }, 3000);
    this.killTimer.unref?.();
  }

  stderr(): string { return this.stderrBuffer; }
  failure(): Error | null { return this.exitReason; }

  private write(message: RpcMessage): void {
    if (this.done || !this.child.stdin.writable) throw new Error("Codex app-server connection is closed");
    this.child.stdin.write(`${JSON.stringify(message)}\n`);
  }

  private receive(line: string): void {
    if (this.done) return;
    let message: RpcMessage;
    try {
      const value: unknown = JSON.parse(line);
      if (!value || typeof value !== "object" || Array.isArray(value)) return;
      message = value as RpcMessage;
    } catch { return; }
    if (message.id !== undefined && !message.method) {
      const pending = this.pending.get(message.id);
      if (!pending) return;
      this.pending.delete(message.id);
      clearTimeout(pending.timer);
      const error = message.error as { message?: string } | undefined;
      if (error) pending.reject(new Error(error.message ?? "app-server request failed"));
      else pending.resolve(message.result);
      return;
    }
    if (!message.method) return;
    if (this.waiter) {
      const waiter = this.waiter;
      this.waiter = null;
      waiter({ value: message, done: false });
    } else {
      this.messages.push(message);
    }
  }

  private finish(error: Error): void {
    if (this.done) return;
    this.done = true;
    this.exitReason = error;
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(error);
    }
    this.pending.clear();
    this.waiter?.({ value: undefined, done: true });
    this.waiter = null;
  }
}

function sanitizedEnv(): NodeJS.ProcessEnv {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value === undefined || key.toLowerCase() === "path") continue;
    env[key] = value;
  }
  env.PATH = process.env.PATH ?? process.env.Path ?? "";
  env.NO_COLOR = "1";
  env.CLICOLOR = "0";
  env.FORCE_COLOR = "0";
  return env as NodeJS.ProcessEnv;
}
