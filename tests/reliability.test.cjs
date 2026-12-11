const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const Module = require("node:module");
const { test } = require("node:test");
const ts = require("typescript");
const root = path.resolve(__dirname, "..");
const originalResolve = Module._resolveFilename;
Module._resolveFilename = function(request, parent, ...args) {
  if (request.startsWith("@/")) request = path.join(root, request.slice(2));
  return originalResolve.call(this, request, parent, ...args);
};
require.extensions[".ts"] = (module, filename) => {
  const result = ts.transpileModule(fs.readFileSync(filename,"utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true }, fileName: filename,
  });
  module._compile(result.outputText, filename);
};
const { reducer, initialState } = require("../lib/session/active-session-state.ts");
const { consumeSseStream } = require("../hooks/sse-client.ts");
const stream = require("../hooks/stream-controller.ts");
const { createSseResponse } = require("../lib/server/sse.ts");
const { validateExecRequest } = require("../lib/codex/args.ts");
const { mapAppServerItem, mapAppServerRateLimits } = require("../lib/codex/app-server-events.ts");
const ev = (state,event)=>reducer(state,{type:"EVENT",event});
const empty = {input_tokens:0,output_tokens:0,cached_input_tokens:0,cache_write_input_tokens:0,reasoning_output_tokens:0};
test("replay stays locked between historical turns and reports cancellation", ()=>{
  let s=reducer(initialState,{type:"START_REPLAY"});
  s=ev(s,{type:"turn.started"});s=ev(s,{type:"turn.completed",usage:empty});
  assert.equal(s.isReplayLoading,true);
  s=reducer(s,{type:"ABORT"}); assert.equal(s.isReplayLoading,false);assert.equal(s.status,"aborted");
});
test("aborted and failed turns cannot retain a running indicator",()=>{
  let s=reducer(initialState,{type:"START_EXECUTION",resumeSessionId:null});
  s=ev(s,{type:"turn.started"});
  s=ev(s,{type:"item.updated",item:{id:"cmd",type:"command_execution",command:"fixture",status:"in_progress"}});
  s=ev(s,{type:"turn.aborted"});assert.equal(s.status,"aborted");assert.equal(s.timeline[0].status,"aborted");assert.equal(s.timeline[1].item.status,"completed");
  let failed=ev(ev(initialState,{type:"turn.started"}),{type:"error",message:"launch failed"});assert.equal(failed.timeline[0].status,"failed");
});
test("partial assistant text and command starts reconcile with final items",()=>{
  let s=reducer(initialState,{type:"START_EXECUTION",resumeSessionId:null});
  s=ev(s,{type:"agent.delta",itemId:"msg",delta:"hel"});
  s=ev(s,{type:"agent.delta",itemId:"msg",delta:"lo"});
  assert.equal(s.timeline[0].item.text,"hello");
  s=ev(s,{type:"item.completed",item:{id:"msg",type:"agent_message",text:"hello!"}});
  s=ev(s,{type:"item.updated",item:{id:"cmd",type:"command_execution",command:"fixture",status:"in_progress"}});
  s=ev(s,{type:"item.completed",item:{id:"cmd",type:"command_execution",command:"fixture",exit_code:1,status:"completed"}});
  assert.equal(s.timeline.length,2);assert.equal(s.timeline[0].item.text,"hello!");assert.equal(s.timeline[1].item.exit_code,1);
});
test("usage refresh cannot overwrite a different conversation or account rate limits",()=>{
  let s=ev(initialState,{type:"thread.started",thread_id:"B"});
  s=ev(s,{type:"turn.completed",usage:empty}); s=ev(s,{type:"rate_limits.updated",rateLimits:{primary:{usedPercent:42}}});
  assert.equal(reducer(s,{type:"REFRESH_SESSION_USAGE",sessionId:"A",snapshot:{contextTokens:999}}),s);
  s=reducer(s,{type:"REFRESH_SESSION_USAGE",sessionId:"B",snapshot:{contextTokens:123,rateLimits:{primary:{usedPercent:1}}}});
  assert.equal(s.contextTokens,123);assert.equal(s.rateLimits.primary.usedPercent,42);
});
test("stream ownership invalidates old callbacks before cancellation",()=>{
  const first=new AbortController(), second=new AbortController();
  stream.claimActiveStream(first,"exec");assert.equal(stream.isLiveStreamActive(),true);
  stream.claimActiveStream(second,"replay");assert.equal(first.signal.aborted,true);assert.equal(stream.canDispatchStream(first),false);
  stream.releaseActiveStream(first);assert.equal(stream.canDispatchStream(second),true);
  stream.discardActiveStream();assert.equal(second.signal.aborted,true);assert.equal(stream.isActiveStream(second),false);
});
test("SSE cancellation interrupts blocked readers and drops buffered events",async()=>{
  const controller=new AbortController();let cancelled=false;const received=[];
  const response=new Response(new ReadableStream({start(c){c.enqueue(new TextEncoder().encode('data: {"type":"error","message":"one"}\n\ndata: {"type":"error","message":"two"}\n\n'));},cancel(){cancelled=true}}));
  await consumeSseStream(response,e=>{received.push(e.message);controller.abort()},controller.signal);
  assert.deepEqual(received,["one"]);assert.equal(cancelled,true);
});
test("response cancellation propagates to producer and bounds queue",async()=>{
  let produced=0, aborted=false;
  const response=createSseResponse(async(emit,signal)=>{
    signal.addEventListener("abort",()=>{aborted=true},{once:true});
    while(!signal.aborted && produced<1000){await emit({type:"error",message:"fixture"});produced++}
  },new AbortController().signal);
  await new Promise(r=>setTimeout(r,30));assert.ok(produced<=8);
  const reader=response.body.getReader();await reader.read();await reader.cancel();await new Promise(r=>setTimeout(r,10));
  assert.equal(aborted,true);assert.ok(produced<1000);
});
test("CRLF fragmented SSE and Unicode text decode correctly",async()=>{
  const bytes=new TextEncoder().encode('data: {"type":"error","message":"你好"}\r\n\r\n');
  const response=new Response(new ReadableStream({start(c){for(const byte of bytes)c.enqueue(Uint8Array.of(byte));c.close()}}));
  const seen=[];await consumeSseStream(response,e=>seen.push(e.message),new AbortController().signal);assert.deepEqual(seen,["你好"]);
});
test("invalid execution bodies return validation errors instead of throwing",()=>{
  for(const req of [null,[],{}, {prompt:42}, {prompt:"x",cwd:42}, {prompt:"x",cwd:"/tmp",sandbox:"read-only",approvalPolicy:"never",resumeSessionId:"invalid"}]) assert.equal(typeof validateExecRequest(req),"string");
  assert.equal(validateExecRequest({prompt:"test",cwd:"/tmp",sandbox:"read-only",approvalPolicy:"never"}),null);
});
test("actual app-server file change kind and failed command status are mapped",()=>{
  const files=mapAppServerItem({id:"fc",type:"fileChange",changes:[{path:"new",kind:{type:"add"},diff:"+"},{path:"deleted",kind:{type:"delete"},diff:"-"},{path:"old",kind:{type:"update",move_path:"moved"},diff:""}]});
  assert.deepEqual(files.map(x=>x.change),["create","delete","rename"]);assert.equal(files[2].oldPath,"old");
  assert.equal(mapAppServerItem({type:"commandExecution",id:"c",status:"failed",exitCode:2})[0].status,"completed");
  assert.equal(mapAppServerRateLimits({limitId:"codex",primary:{usedPercent:12,windowDurationMins:300,resetsAt:123}}).primary.windowMinutes,300);
});
test("app-server launch errors and startup timeout do not crash or hang",async()=>{
  const { AppServerConnection }=require("../lib/codex/app-server.ts");
  const { _clearCache }=require("../lib/codex/binary.ts");
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),"webui-rpc-fixture-"));const before=process.env.CODEX_BIN;
  try {
    const script=path.join(tmp,"mock.js");fs.writeFileSync(script,"setInterval(()=>{},1000)");
    process.env.CODEX_BIN=script;_clearCache();
    const failed=new AppServerConnection(path.join(tmp,"missing"),new AbortController().signal,150);
    await assert.rejects(failed.initialize());failed.kill();
    const stalled=new AppServerConnection(tmp,new AbortController().signal,150);
    await assert.rejects(stalled.initialize(),/did not respond/);stalled.kill();
  }finally{if(before===undefined)delete process.env.CODEX_BIN;else process.env.CODEX_BIN=before;_clearCache();fs.rmSync(tmp,{recursive:true,force:true})}
});
test("history tolerates duplicate archive copies and corrupt files; tail usage works",async()=>{
  const { listSessions }=require("../lib/rollout/list.ts");const { findRolloutFile }=require("../lib/rollout/paths.ts");const { readLatestUsageSnapshot }=require("../lib/rollout/usage.ts");
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),"webui-history-fixture-"));const before=process.env.CODEX_HOME;process.env.CODEX_HOME=tmp;
  const id="019fa17a-b87f-7583-a2df-6b60431f2ebf",bad="019fa17a-b87f-7583-a2df-6b60431f2eb0";
  try{
    fs.mkdirSync(path.join(tmp,"sessions"));fs.mkdirSync(path.join(tmp,"archived_sessions"));
    const file=path.join(tmp,"sessions",`rollout-2026-08-01T00-00-00-${id}.jsonl`);
    const meta={type:"session_meta",payload:{id,session_id:id,cwd:"/fixture",timestamp:"2026-08-01T00:00:00Z"}};
    const usage={type:"event_msg",payload:{type:"token_count",info:{last_token_usage:{input_tokens:22,output_tokens:1},model_context_window:100}}};
    fs.writeFileSync(file,[meta,{type:"event_msg",payload:{type:"user_message",message:"fixture task"}},usage].map(x=>JSON.stringify(x)).join("\n")+"\n");
    fs.copyFileSync(file,path.join(tmp,"archived_sessions",path.basename(file)));
    fs.writeFileSync(path.join(tmp,"sessions",`rollout-2026-08-01T00-00-00-${bad}.jsonl`),'{"type":"session_meta","payload":null}\n');
    if(process.platform!=="win32")fs.symlinkSync(path.join(tmp,"sessions"),path.join(tmp,"sessions","loop"));
    assert.equal((await listSessions()).length,1);assert.equal((await listSessions({q:"fixture"}))[0].preview,"fixture task");
    assert.equal(findRolloutFile(id),file);assert.equal((await readLatestUsageSnapshot(file)).contextTokens,22);
  }finally{if(before===undefined)delete process.env.CODEX_HOME;else process.env.CODEX_HOME=before;fs.rmSync(tmp,{recursive:true,force:true})}
});
