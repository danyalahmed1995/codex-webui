const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const test = require("node:test");
const ts = require("typescript");
function load(relativePath) {
  const filename = path.resolve(__dirname, "..", relativePath);
  const code = ts.transpileModule(fs.readFileSync(filename, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true } }).outputText;
  const module = { exports: {} };
  new Function("require", "module", "exports", code)(require, module, module.exports);
  return module.exports;
}
const { countChangedFiles, readGitStatus } = load("lib/git/status.ts");
const { summarizeInspector } = load("lib/ui/inspector.ts");
test("porcelain count handles spaces, newlines, renames and copies", () => {
  assert.equal(countChangedFiles(" M a file\0?? x\ny\0R  new\0old\0C  copy\0source\0"), 4);
  assert.equal(countChangedFiles(""), 0);
});
test("repository status reads live branch and staged, unstaged and untracked files", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "codex-inspector-test-"));
  const run = (...args) => execFileSync("git", ["-C", root, ...args], {stdio:"pipe",env:{...process.env,GIT_CONFIG_NOSYSTEM:"1",GIT_CONFIG_GLOBAL:os.devNull}});
  try {
    assert.equal((await readGitStatus(root)).kind, "not-repo");
    run("init", "-b", "main");
    fs.writeFileSync(path.join(root,"tracked.txt"),"initial\n");
    fs.writeFileSync(path.join(root,"rename.txt"),"rename\n");
    run("add",".");
    run("-c","user.name=Test","-c","user.email=test@example.invalid","commit","-m","initial");
    run("switch","-c","feature/inspector");
    fs.writeFileSync(path.join(root,"tracked.txt"),"modified\n");
    fs.writeFileSync(path.join(root,"untracked.txt"),"new\n");
    run("mv","rename.txt","renamed.txt");
    fs.mkdirSync(path.join(root,"nested"));
    const live = await readGitStatus(path.join(root,"nested"));
    assert.equal(live.kind,"repo"); assert.equal(live.branch,"feature/inspector"); assert.equal(live.changedFiles,3);
    run("switch","--detach");
    const detached = await readGitStatus(root);
    assert.equal(detached.kind,"repo"); assert.equal(detached.detached,true); assert.ok(detached.commit);
    assert.equal((await readGitStatus("relative")).kind,"unavailable");
  } finally { fs.rmSync(root,{recursive:true,force:true}); }
});
test("inspector summarizes recorded diffs and sources without inventing agent completion", () => {
  const item = (value) => ({kind:"item",id:"test",item:value});
  const result = summarizeInspector([
    {kind:"turn",id:"turn",status:"completed",startedAt:1,completedAt:4,durationMs:3000},
    item({type:"file_change",id:"old",path:"a.ts",patch:"old"}),
    item({type:"file_change",id:"new",path:"a.ts",patch:"new"}),
    item({type:"mcp_tool_call",server:"tools"}),
    item({type:"web_search"}),
    item({type:"function_call",name:"spawn_agent",call_id:"one"}),
    item({type:"function_call_output",call_id:"one",output:'{"task_name":"test-agent"}'}),
    item({type:"function_call",name:"spawn_agent",call_id:"two"}),
    item({type:"function_call_output",call_id:"two",output:"error"}),
  ]);
  assert.equal(result.diffs.length,1); assert.equal(result.diffs[0].id,"new");
  assert.equal(result.spawnRequests,2); assert.equal(result.agentTasks,1);
  assert.equal(result.recordedDurationMs,3000); assert.deepEqual(result.sources,[["tools",1],["Web search",1]]);
});
