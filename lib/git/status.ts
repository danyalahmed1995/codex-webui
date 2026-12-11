import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { stat } from "node:fs/promises";
import path from "node:path";

const exec = promisify(execFile);
export type GitStatus =
  | { kind: "repo"; root: string; branch: string | null; detached: boolean; commit?: string; changedFiles: number | null }
  | { kind: "not-repo" | "unavailable" };

/** Porcelain -z emits a second path for each rename/copy. Count logical entries, not path fields. */
export function countChangedFiles(output: string): number {
  const fields = output.split("\0");
  let count = 0;
  for (let i = 0; i < fields.length; i++) {
    const entry = fields[i];
    if (entry.length < 3 || entry[2] !== " ") continue;
    count++;
    if (/[RC]/.test(entry.slice(0, 2))) i++;
  }
  return count;
}

async function git(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await exec("git", ["--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "core.untrackedCache=false", "-C", cwd, ...args], {
    timeout: 7000, maxBuffer: 8 * 1024 * 1024, encoding: "utf8",
    env: { ...process.env, GIT_OPTIONAL_LOCKS: "0", GIT_TERMINAL_PROMPT: "0", LC_ALL: "C" },
    windowsHide: true,
  });
  return stdout;
}

export async function readGitStatus(cwd: string): Promise<GitStatus> {
  if (!path.isAbsolute(cwd) || cwd.includes("\0")) return { kind: "unavailable" };
  try { if (!(await stat(cwd)).isDirectory()) return { kind: "unavailable" }; }
  catch { return { kind: "unavailable" }; }
  let root: string;
  try {
    if ((await git(cwd, ["rev-parse", "--is-inside-work-tree"])).trim() !== "true") return { kind: "not-repo" };
    root = (await git(cwd, ["rev-parse", "--show-toplevel"])).trimEnd();
  } catch (error) {
    const stderr = (error as { stderr?: string }).stderr ?? "";
    return { kind: /not a git repository/i.test(stderr) ? "not-repo" : "unavailable" };
  }
  const [branch, changes] = await Promise.all([
    git(root, ["symbolic-ref", "--quiet", "--short", "HEAD"]).then(v => v.trim(), () => null),
    git(root, ["status", "--porcelain=v1", "-z", "--untracked-files=all"]).then(countChangedFiles, () => null),
  ]);
  const commit = branch === null ? await git(root, ["rev-parse", "--short", "HEAD"]).then(v => v.trim(), () => undefined) : undefined;
  return { kind: "repo", root, branch, detached: branch === null && Boolean(commit), commit, changedFiles: changes };
}
