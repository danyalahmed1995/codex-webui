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

test("async questions replace streamed text and expire on turn completion",()=>{
  const {mapAsyncUserInput}=require("../lib/codex/app-server-events.ts");
  const {pendingUserInputs}=require("../lib/ui/user-input.ts");
  const item=mapAsyncUserInput("async-1",{type:"agentMessage",id:"message-1",delivery:"async",questions:[{title:"Language?",options:["Python","TypeScript","Rust","Rust"]}]});
  assert.equal(item.mode,"async");assert.equal(item.id,"message-1");assert.equal(item.questions[0].options.length,3);
  assert.equal(mapAsyncUserInput("bad",{type:"agentMessage",id:"msg",questions:[{title:"Language?"}]}),null);
  let s=reducer(initialState,{type:"START_EXECUTION",resumeSessionId:null});
  s=ev(s,{type:"turn.started"});
  s=ev(s,{type:"agent.delta",itemId:"message-1",delta:"Language?"});
  s=ev(s,{type:"item.completed",item});
  assert.equal(s.timeline.length,2);assert.equal(pendingUserInputs(s).length,1);
  s=ev(s,{type:"input.resolved",interactionId:"async-1",resolution:"answered"});
  assert.equal(pendingUserInputs(s).length,0);assert.equal(s.timeline[1].item.resolution,"answered");
  const next=mapAsyncUserInput("async-2",{type:"agentMessage",id:"message-2",delivery:"async",questions:[{title:"CLI or web?",options:["CLI","Web"]}]});
  s=ev(s,{type:"item.completed",item:next});assert.equal(pendingUserInputs(s).length,1);
  s=ev(s,{type:"turn.completed",usage:empty});assert.equal(pendingUserInputs(s).length,0);assert.equal(s.timeline[2].item.resolution,"expired");
  s=reducer(s,{type:"START_EXECUTION",resumeSessionId:"test"});assert.equal(pendingUserInputs(s).length,0);
});
test("async responses steer the original turn, validate answers, and prevent duplicate sends",async()=>{
  const {mapAsyncUserInput}=require("../lib/codex/app-server-events.ts");
  const {registerInteraction,submitInteraction,clearConnectionInteractions}=require("../lib/codex/interactions.ts");
  const item=mapAsyncUserInput("fixture-async",{type:"agentMessage",id:"m",delivery:"async",questions:[{title:"Language?",options:["Python","TypeScript"]}]});
  let release;const calls=[];
  const connection={request:async(method,params)=>{calls.push([method,params]);await new Promise(r=>release=r);return {turnId:"turn-1"}}};
  registerInteraction(item.interactionId,{kind:"async",connection,threadId:"thread-1",turnId:"turn-1",questions:item.questions});
  await assert.rejects(submitInteraction({interactionId:item.interactionId,answers:{wrong:["Python"]}}),e=>e.status===400);
  const sent=submitInteraction({interactionId:item.interactionId,answers:{"question-1":["TypeScript"]}});
  await assert.rejects(submitInteraction({interactionId:item.interactionId,text:"Python"}),e=>e.status===409);
  assert.equal(calls.length,1);assert.equal(calls[0][0],"turn/steer");assert.equal(calls[0][1].expectedTurnId,"turn-1");assert.equal(calls[0][1].threadId,"thread-1");assert.match(calls[0][1].input[0].text,/TypeScript/);
  release();await sent;
  await assert.rejects(submitInteraction({interactionId:item.interactionId,text:"Rust"}),e=>e.status===404);
  registerInteraction("fixture-async-2",{kind:"async",connection,threadId:"thread-1",turnId:"turn-1",questions:item.questions});
  const typed=submitInteraction({interactionId:"fixture-async-2",text:"Web"});
  assert.equal(calls[1][1].input[0].text,"Web");release();await typed;
  clearConnectionInteractions(connection);
});
test("legacy blocking input still uses RPC response; failed async answers can be retried",async()=>{
  const {registerInteraction,submitInteraction,clearConnectionInteractions,expireBlockingInteraction}=require("../lib/codex/interactions.ts");
  const questions=[{id:"language",question:"Language?",header:"",isOther:false,isSecret:false,options:[{label:"Rust",description:""}]}];
  let response;const blocking={respond:(id,payload)=>{response=[id,payload]}};
  registerInteraction("blocking-fixture",{kind:"blocking",connection:blocking,requestId:7,questions});
  await assert.rejects(submitInteraction({interactionId:"blocking-fixture",text:"Rust"}),e=>e.status===400);
  await assert.rejects(submitInteraction({interactionId:"blocking-fixture",answers:{language:"Other"}}),e=>e.status===400);
  await submitInteraction({interactionId:"blocking-fixture",answers:{language:"Rust"}});
  assert.deepEqual(response,[7,{answers:{language:{answers:["Rust"]}}}]);
  registerInteraction("expired-fixture",{kind:"blocking",connection:blocking,requestId:8,questions});
  assert.equal(expireBlockingInteraction(blocking,8),"expired-fixture");
  await assert.rejects(submitInteraction({interactionId:"expired-fixture",answers:{language:"Rust"}}),e=>e.status===404);
  let fail=true;
  const asyncConnection={request:async()=>{if(fail)throw new Error("temporary failure");return {turnId:"t"}}};
  registerInteraction("retry-fixture",{kind:"async",connection:asyncConnection,threadId:"thread",turnId:"t",questions});
  await assert.rejects(submitInteraction({interactionId:"retry-fixture",text:"Rust"}),e=>e.status===409);
  fail=false;await submitInteraction({interactionId:"retry-fixture",text:"Rust"});
  clearConnectionInteractions(asyncConnection);
});

test("confirmed custom and selected answers survive completion, with secrets hidden",()=>{
  const { buildInputReceipt } = require("../lib/ui/user-input.ts");
  const { mapAsyncUserInput } = require("../lib/codex/app-server-events.ts");
  const item = mapAsyncUserInput("receipt-fixture",{type:"agentMessage",id:"receipt-msg",delivery:"async",questions:[{title:"Database?",options:["SQLite","MongoDB"]}]});
  const receipt = buildInputReceipt(item,{interactionId:item.interactionId,answers:{"question-1":["CockroachDB"]}},["question-1"]);
  assert.deepEqual(receipt,{source:"card",answers:{"question-1":{kind:"custom",value:"CockroachDB"}}});
  assert.equal(buildInputReceipt(item,{interactionId:item.interactionId,answers:{"question-1":["SQLite"]}}).answers["question-1"].kind,"option");
  assert.equal(buildInputReceipt(item,{interactionId:item.interactionId,answers:{"question-1":["SQLite"]}},["question-1"]).answers["question-1"].kind,"custom");
  let s=ev(initialState,{type:"turn.started"});
  s=ev(s,{type:"item.completed",item});
  s=ev(s,{type:"turn.completed",usage:empty});
  s=ev(s,{type:"input.resolved",interactionId:item.interactionId,resolution:"answered",receipt});
  assert.deepEqual(s.timeline[1].item.receipt,receipt);
  assert.equal(s.timeline[1].item.resolution,"answered");
  s=ev(s,{type:"input.resolved",interactionId:item.interactionId,resolution:"expired"});
  assert.deepEqual(s.timeline[1].item.receipt,receipt);
  const secret={...item,questions:[{...item.questions[0],isSecret:true}]};
  assert.deepEqual(buildInputReceipt(secret,{interactionId:item.interactionId,answers:{"question-1":["sensitive fixture"]}}),{source:"card",answers:{"question-1":{kind:"secret"}}});
  assert.equal(buildInputReceipt(secret,{interactionId:item.interactionId,text:"sensitive fixture"}).text,undefined);
  assert.deepEqual(buildInputReceipt(item,{interactionId:item.interactionId,text:"Self-hosted VPS"}),{source:"composer",text:"Self-hosted VPS"});
});

test("live completion notifier fires once and never treats failure or abort as success",()=>{
  const { createCompletionNotifier } = require("../lib/ui/desktop-notifications.ts");
  let count=0; const done={type:"turn.completed",usage:empty};
  const notify=createCompletionNotifier(()=>count++);
  notify({type:"error",message:"warning",severity:"warning"});notify(done);notify(done);
  assert.equal(count,1);
  for(const event of [{type:"turn.failed"},{type:"turn.aborted"},{type:"error",message:"failed"}]){
    const failure=createCompletionNotifier(()=>count++);failure(event);failure(done);
  }
  assert.equal(count,1);
});

test("desktop notifications respect permission and explicit local preference",async()=>{
  const api = require("../lib/ui/desktop-notifications.ts");
  const before=global.window;
  const data=new Map();const shown=[];let requests=0;let focused=false;let closed=false;
  class FakeNotification {
    static permission="default";
    static async requestPermission(){requests++;this.permission="granted";return this.permission;}
    constructor(title,options){shown.push({title,options,instance:this});}
    close(){closed=true;}
  }
  try{
    global.window={isSecureContext:true,Notification:FakeNotification,localStorage:{getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v)},focus:()=>{focused=true}};
    assert.equal(api.notifyTaskCompletion("title","body"),false);
    assert.equal(requests,0);
    assert.equal(await api.requestDesktopPermission(),"granted");
    assert.equal(requests,1);
    assert.equal(api.setCompletionNotificationsEnabled(true),true);
    assert.equal(api.notifyTaskCompletion("title","body"),true);
    assert.equal(shown.length,1);shown[0].instance.onclick();assert.ok(focused&&closed);
    api.setCompletionNotificationsEnabled(false);
    assert.equal(api.notifyTaskCompletion("title","body"),false);
    FakeNotification.permission="denied";api.setCompletionNotificationsEnabled(true);
    assert.equal(api.notifyTaskCompletion("title","body"),false);
    assert.equal(await api.requestDesktopPermission(),"denied");assert.equal(requests,1);
    global.window.isSecureContext=false;assert.equal(api.desktopPermission(),"unsupported");
  }finally{if(before===undefined)delete global.window;else global.window=before;}
});

test("Trash hides individual chats and entire projects, persists safely and restores without touching session data",()=>{
  const { parseTrash, projectKey, visibleSessions, updateTrash }=require("../lib/ui/session-trash.ts");
  const sessions=[{id:"one",cwd:"/fixture/alpha"},{id:"two",cwd:"/fixture/alpha/"},{id:"three",cwd:"/fixture/beta"},{id:"four",cwd:"C:\\Projects\\App"}];
  const chat={kind:"chat",id:"one",title:"First",cwd:"/fixture/alpha"};
  const project={kind:"project",id:projectKey("/fixture/alpha/"),title:"Alpha",cwd:"/fixture/alpha/"};
  let trash=updateTrash([],chat);
  assert.deepEqual(visibleSessions(sessions,trash).map(s=>s.id),["two","three","four"]);
  trash=updateTrash(trash,project);
  assert.deepEqual(visibleSessions(sessions,trash).map(s=>s.id),["three","four"]);
  trash=parseTrash(JSON.stringify([...trash,project,null,{kind:"invalid"}]));
  assert.equal(trash.length,2);
  trash=updateTrash(trash,project,true);
  assert.deepEqual(visibleSessions(sessions,trash).map(s=>s.id),["two","three","four"]);
  trash=updateTrash(trash,chat,true);
  assert.deepEqual(visibleSessions(sessions,trash),sessions);
  assert.equal(projectKey("C:\\Projects\\App"),projectKey("c:/projects/app/"));
  assert.deepEqual(parseTrash("invalid JSON"),[]);
  assert.equal(sessions.length,4);
});

test("live steering uses the exact active turn, rejects concurrent and stale sends, and deduplicates retries", async()=>{
  const { registerLiveTurn, clearLiveTurn, steerLiveTurn }=require("../lib/codex/live-turns.ts");
  const { registerInteraction, clearConnectionInteractions }=require("../lib/codex/interactions.ts");
  const control={id:"fixture-control",threadId:"fixture-thread",turnId:"fixture-turn"};
  const abort=new AbortController();
  let release; const calls=[];
  const connection={request:async(method,params)=>{calls.push({method,params});await new Promise(r=>release=r);return {turnId:control.turnId}}};
  const body={controlId:control.id,messageId:"019fa17a-b87f-7583-a2df-6b60431f2ebf",text:"Follow-up instruction"};
  registerLiveTurn(control,connection,abort.signal);
  await assert.rejects(steerLiveTurn({...body,controlId:"wrong"}),e=>e.status===409);
  await assert.rejects(steerLiveTurn({...body,text:" "}),e=>e.status===400);
  const sending=steerLiveTurn(body);
  await assert.rejects(steerLiveTurn({...body,messageId:"019fa17a-b87f-7583-a2df-6b60431f2eb0"}),e=>e.status===409);
  assert.equal(calls[0].method,"turn/steer");
  assert.equal(calls[0].params.threadId,control.threadId);
  assert.equal(calls[0].params.expectedTurnId,control.turnId);
  assert.equal(calls[0].params.clientUserMessageId,body.messageId);
  assert.equal(calls[0].params.input[0].text,body.text);
  release();await sending;
  await steerLiveTurn(body);assert.equal(calls.length,1);
  await assert.rejects(steerLiveTurn({...body,text:"different"}),e=>e.status===409);
  registerInteraction("fixture-steer-blocked",{kind:"blocking",connection,requestId:42,questions:[]});
  await assert.rejects(steerLiveTurn({...body,messageId:"019fa17a-b87f-7583-a2df-6b60431f2eb0"}),/pending question/);
  clearConnectionInteractions(connection);
  abort.abort();
  await assert.rejects(steerLiveTurn(body),e=>e.status===409);
  clearLiveTurn(control.id);
  await assert.rejects(steerLiveTurn(body),e=>e.status===409);
});

test("failed live steer can be retried without creating a new turn",async()=>{
  const {registerLiveTurn,clearLiveTurn,steerLiveTurn}=require("../lib/codex/live-turns.ts");
  const control={id:"retry-control",threadId:"thread",turnId:"turn"};
  let calls=0;
  const connection={request:async()=>{if(++calls===1)throw Error("temporary RPC failure");return {turnId:"turn"}}};
  registerLiveTurn(control,connection,new AbortController().signal);
  const body={controlId:control.id,messageId:"019fa17a-b87f-7583-a2df-6b60431f2eb1",text:"Retry fixture"};
  try{
    await assert.rejects(steerLiveTurn(body),/temporary RPC failure/);
    await steerLiveTurn(body); assert.equal(calls,2);
  }finally{clearLiveTurn(control.id)}
});

test("acknowledged follow-ups appear once and cannot leak into a new conversation",()=>{
  const control={id:"control",threadId:"thread",turnId:"turn"};
  let s=reducer(initialState,{type:"START_EXECUTION",resumeSessionId:null});
  s=ev(s,{type:"thread.started",thread_id:"thread",serviceTier:"priority"});
  assert.equal(s.liveServiceTier,"priority");
  assert.equal(ev(s,{type:"turn.control",control:{...control,threadId:"wrong"}}),s);
  s=ev(s,{type:"turn.control",control});
  s=ev(s,{type:"turn.started"});
  const action={type:"FOLLOWUP_ACCEPTED",controlId:"control",messageId:"msg",text:"Additional instruction",timestamp:"2026-12-12T01:00:00Z"};
  s=reducer(s,action);
  assert.equal(s.timeline.at(-1).item.text,action.text);
  assert.equal(reducer(s,action),s);
  s=ev(s,{type:"turn.completed",usage:empty});
  const next=reducer(s,{type:"START_EXECUTION",resumeSessionId:"thread"});
  assert.equal(next.liveControl,null);
  assert.equal(reducer(next,action),next);
  assert.equal(reducer(initialState,action),initialState);
});

test("Fast mode is opt-in, scoped to advertised model capabilities and validated at the request boundary",()=>{
  const {priorityTier,selectedServiceTier}=require("../lib/codex/service-tier.ts");
  const supported={value:"model",label:"Model",serviceTiers:[{id:"priority",name:"Fast",description:"Increased usage"}]};
  assert.equal(priorityTier(supported).id,"priority");
  assert.equal(selectedServiceTier(supported,"priority"),"priority");
  assert.equal(selectedServiceTier(supported,undefined),"default");
  assert.equal(selectedServiceTier({value:"other",label:"Other"},"priority"),"default");
  const req={prompt:"fixture",cwd:"/tmp",sandbox:"read-only",approvalPolicy:"never"};
  assert.equal(validateExecRequest({...req,serviceTier:"priority"}),null);
  assert.equal(validateExecRequest({...req,serviceTier:"default"}),null);
  assert.equal(validateExecRequest({...req,serviceTier:"fast"}),"invalid service tier");
});

test("paint-aligned delta buffering preserves ordering, flushes on item changes and discards cancelled work",()=>{
  const {createDeltaBuffer}=require("../lib/ui/stream-deltas.ts");
  const output=[];let next;
  const buffer=createDeltaBuffer(delta=>output.push(delta),flush=>{next=flush;return ()=>{next=undefined}});
  buffer.push({itemId:"a",delta:"One "});
  buffer.push({itemId:"a",delta:"🙂"});
  assert.equal(output.length,0);
  next();
  assert.deepEqual(output,[{itemId:"a",delta:"One 🙂"}]);
  buffer.push({itemId:"a",delta:"two"});
  buffer.push({itemId:"b",delta:"three"});
  assert.deepEqual(output.at(-1),{itemId:"a",delta:"two"});
  buffer.flush();
  assert.deepEqual(output.at(-1),{itemId:"b",delta:"three"});
  buffer.push({itemId:"b",delta:"cancelled"});
  buffer.discard();
  assert.equal(next,undefined);
  buffer.flush();
  assert.equal(output.length,3);
});

test("only the active assistant item owns a streaming cursor, and every terminal path clears it",()=>{
  let s=reducer(initialState,{type:"START_EXECUTION",resumeSessionId:null});
  s=ev(s,{type:"turn.started"});
  s=ev(s,{type:"agent.delta",itemId:"one",delta:"Writing"});
  assert.equal(s.streamingItemId,"one");
  s=ev(s,{type:"usage.updated",snapshot:{}});
  assert.equal(s.streamingItemId,"one");
  s=ev(s,{type:"item.completed",item:{id:"one",type:"agent_message",text:"Writing complete."}});
  assert.equal(s.streamingItemId,null);
  s=ev(s,{type:"agent.delta",itemId:"two",delta:"Next"});
  assert.equal(s.streamingItemId,"two");
  for(const event of [{type:"turn.completed",usage:empty},{type:"turn.failed"},{type:"turn.aborted"},{type:"error",message:"failure"}]){
    const ended=ev(s,event);
    assert.equal(ended.streamingItemId,null);
    assert.equal(ev(ended,{type:"agent.delta",itemId:"two",delta:"late"}),ended);
  }
  assert.equal(reducer(s,{type:"ABORT"}).streamingItemId,null);
  assert.equal(reducer(s,{type:"START_REPLAY"}).streamingItemId,null);
  assert.equal(reducer(s,{type:"RESET"}).streamingItemId,null);
  const replay=reducer(initialState,{type:"START_REPLAY"});
  assert.equal(ev(replay,{type:"agent.delta",itemId:"fixture",delta:"Not live"}),replay);
});

test("long live Markdown fragments preserve every character and do not split open fences or dependent definitions",()=>{
  const {splitStreamingMarkdown}=require("../lib/ui/stream-markdown.ts");
  const paragraph="A stable paragraph. ".repeat(12)+"\n\n";
  const code="\x60\x60\x60ts\n"+("const x = 1;\n\n".repeat(40))+"\x60\x60\x60\n\n";
  const text=paragraph+"## Next\n\n"+code+"## Following\n\n"+paragraph+"Last line.";
  const result=splitStreamingMarkdown(text,80);
  assert.ok(result.settled.length>=2);
  assert.equal([...result.settled,result.tail].join(""),text);
  for(const block of result.settled) assert.equal((block.match(/^\x60\x60\x60/gm)||[]).length%2,0);
  const open=paragraph+"\x60\x60\x60ts\n"+("inside fence\n\n".repeat(30));
  const partial=splitStreamingMarkdown(open,80);
  assert.equal([...partial.settled,partial.tail].join(""),open);
  assert.ok(partial.tail.includes("\x60\x60\x60ts"));
  const ref=text+"\n\n[fixture]: https://example.com\n";
  assert.deepEqual(splitStreamingMarkdown(ref,80),{settled:[],tail:ref});
  const list=paragraph+"- first\n\n  indented continuation\n\n- second\n\n";
  assert.equal([...splitStreamingMarkdown(list,80).settled,splitStreamingMarkdown(list,80).tail].join(""),list);
  const math=paragraph+"$$\n"+("a+b\n\n".repeat(80))+"$$\n\n## After math\n";
  const mathResult=splitStreamingMarkdown(math,80);
  for(const block of mathResult.settled) assert.equal((block.match(/^\$\$/gm)||[]).length%2,0);
});

test("inline streaming caret preserves formatted text, graphemes and code newlines",()=>{
  const {rehypeStreamingTail}=require("../lib/ui/stream-markdown.ts");
  const text=value=>({type:"text",value});
  const el=(tagName,children,properties={})=>({type:"element",tagName,properties,children});
  const tree={type:"root",children:[el("p",[text("Earlier text")]),el("ul",[el("li",[el("strong",[text("Finished 👩‍💻\n")])])])]};
  const strong=tree.children[1].children[0].children[0];
  rehypeStreamingTail({revealChars:1,revision:5})(tree);
  assert.equal(strong.children[0].value,"Finished ");
  assert.equal(strong.children[1].children[0].value,"👩‍💻");
  assert.deepEqual(strong.children[2].properties.className,["stream-caret"]);
  assert.equal(strong.children[2].properties.ariaHidden,"true");
  assert.equal(strong.children[3].value,"\n");
  const code=el("code",[text("const n = 1;\n")]);
  rehypeStreamingTail({revealChars:0,revision:1})({type:"root",children:[el("pre",[code])]});
  assert.equal(code.children[0].value,"const n = 1;");
  assert.deepEqual(code.children[1].properties.className,["stream-caret"]);
  assert.equal(code.children[2].value,"\n");
  const math=el("span",[el("math",[text("hidden math")])],{className:["katex"]});
  const p=el("p",[math]);
  rehypeStreamingTail({revealChars:2,revision:2})({type:"root",children:[p]});
  assert.equal(p.children[0],math);
  assert.deepEqual(p.children[1].properties.className,["stream-caret"]);
});

test("partial memory metadata is not flashed into live assistant display",()=>{
  const {formatAgentDisplay}=require("../lib/ui/agent-display.ts");
  assert.equal(formatAgentDisplay("Visible text\n<oai-mem-citation>incomplete metadata"),"Visible text");
});

test("isolated live text notifies only the active item and keeps the canonical reducer in sync at boundaries",()=>{
  const {createLiveAssistantStore,createLiveTextChannel}=require("../lib/ui/live-assistant-text.ts");
  const store=createLiveAssistantStore();
  const commits=[]; let activeNotices=0; let otherNotices=0;
  const unsub=store.subscribe("a",()=>activeNotices++);
  const unsubOther=store.subscribe("unrelated",()=>otherNotices++);
  const channel=createLiveTextChannel(delta=>commits.push(delta),(id,text)=>store.publish(id,text));
  channel.append({itemId:"a",delta:"first"});
  channel.append({itemId:"a",delta:" second"});
  channel.append({itemId:"a",delta:" third"});
  assert.equal(activeNotices,3);
  assert.equal(otherNotices,0);
  assert.equal(store.read("a"),"first second third");
  assert.deepEqual(commits,[{itemId:"a",delta:"first"}]);
  channel.append({itemId:"b",delta:"new"});
  assert.deepEqual(commits,[{itemId:"a",delta:"first"},{itemId:"a",delta:" second third"},{itemId:"b",delta:"new"}]);
  channel.append({itemId:"b",delta:" partial"});
  channel.complete("b","canonical final");
  channel.finish();
  assert.equal(store.read("b"),"canonical final");
  assert.equal(commits.length,3);
  channel.append({itemId:"c",delta:"start"});
  channel.append({itemId:"c",delta:" preserved on interruption"});
  channel.finish();
  assert.deepEqual(commits.at(-1),{itemId:"c",delta:" preserved on interruption"});
  channel.append({itemId:"d",delta:"first"});
  channel.append({itemId:"d",delta:" stale"});
  channel.discard();
  channel.finish();
  assert.deepEqual(commits.at(-1),{itemId:"d",delta:"first"});
  unsub();unsubOther();
  store.clear();
  assert.equal(store.read("a"),undefined);
});

test("attachment upload security stays local and does not relax JSON requirements for other routes",()=>{
  const {validateLocalApiRequest}=require("../lib/server/local-api-security.ts");
  const request=(pathname,overrides={})=>({url:"http://127.0.0.1:3000"+pathname,method:"POST",headers:new Headers({
    host:"127.0.0.1:3000",origin:"http://127.0.0.1:3000","sec-fetch-site":"same-origin",
    "content-type":"application/octet-stream","x-codex-webui-upload":"1",...overrides,
  })});
  assert.equal(validateLocalApiRequest(request("/api/attachments")).ok,true);
  assert.equal(validateLocalApiRequest(request("/api/exec")).status,415);
  assert.equal(validateLocalApiRequest(request("/api/attachments",{"x-codex-webui-upload":""})).status,415);
  assert.equal(validateLocalApiRequest(request("/api/attachments",{origin:"https://example.com"})).status,403);
  assert.equal(validateLocalApiRequest(request("/api/attachments",{"sec-fetch-site":"cross-site"})).status,403);
});

test("private attachment storage preserves bytes, rejects traversal, and constructs native image inputs",async()=>{
  const {storeAttachment,loadAttachment,resolveAttachments,buildAttachmentInput,safeAttachmentName,readAttachmentBody}=require("../lib/server/attachments.ts");
  const {displayAttachments,storedImageUrls,MAX_ATTACHMENT_BYTES}=require("../lib/ui/attachments.ts");
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"webui-attachment-fixture-"));
  const before=process.env.CODEX_HOME;
  process.env.CODEX_HOME=dir;
  try{
    const bytes=Buffer.from("document fixture contents");
    const a=await storeAttachment("../unsafe\n:name.txt",bytes);
    const b=await storeAttachment("../unsafe\n:name.txt",bytes);
    const png=await storeAttachment("clipboard.png",Buffer.from([137,80,78,71,13,10,26,10,0]));
    assert.notEqual(a.id,b.id);
    assert.equal(a.name,"unsafe__name.txt");
    assert.equal(a.image,false);assert.equal(png.image,true);
    assert.deepEqual(fs.readFileSync(a.path),bytes);
    assert.equal(fs.statSync(a.path).mode&0o777,0o600);
    assert.equal(fs.statSync(path.dirname(a.path)).mode&0o777,0o700);
    assert.equal((await loadAttachment(a.id)).path,a.path);
    assert.deepEqual(await resolveAttachments([a.id,png.id]),[a,png]);
    await assert.rejects(loadAttachment("../secret"),e=>e.status===400);
    await assert.rejects(resolveAttachments([a.id,a.id]),e=>e.status===400);
    const input=buildAttachmentInput("Inspect the evidence",[a,png]);
    assert.ok(input[0].text.includes(a.path));assert.ok(input[0].text.includes(png.path));
    assert.ok(input[0].text.endsWith("Inspect the evidence"));
    assert.deepEqual(input[1],{type:"localImage",path:png.path});
    const display=displayAttachments([a,png]);
    assert.deepEqual(display.images,storedImageUrls(display.attachments));
    const misleading=await storeAttachment("not-image.png",Buffer.from("plain bytes"));
    assert.equal(misleading.image,false);
    assert.equal(storedImageUrls([{path:misleading.path}]).length,0);
    assert.ok(Buffer.byteLength(safeAttachmentName("文".repeat(200)))<=190);
    await assert.rejects(readAttachmentBody(new Request("http://localhost/",{method:"POST",headers:{"content-length":String(MAX_ATTACHMENT_BYTES+1)},body:"x"})),e=>e.status===413);
    await assert.rejects(readAttachmentBody(new Request("http://localhost/",{method:"POST",body:""})),/Empty/);
    assert.deepEqual(Buffer.from(await readAttachmentBody(new Request("http://localhost/",{method:"POST",body:bytes}))),bytes);
    fs.unlinkSync(a.path);fs.symlinkSync(b.path,a.path);
    await assert.rejects(loadAttachment(a.id),e=>e.status===404);
    const req={prompt:"",cwd:dir,sandbox:"read-only",approvalPolicy:"never",attachmentIds:[png.id]};
    assert.equal(validateExecRequest(req),null);
    assert.equal(validateExecRequest({...req,attachmentIds:[]}),"prompt is required");
    assert.match(validateExecRequest({...req,attachmentIds:["../secret"]}),/Invalid attachment/);
  }finally{
    if(before===undefined)delete process.env.CODEX_HOME;else process.env.CODEX_HOME=before;
    fs.rmSync(dir,{recursive:true,force:true});
  }
});

test("replay reconstructs uploaded images and files without embedding image bytes in the UI",async()=>{
  const {replayRollout}=require("../lib/rollout/replay.ts");
  const {buildAttachmentInput}=require("../lib/server/attachments.ts");
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"webui-attachment-replay-"));
  const file=path.join(dir,"rollout.jsonl");
  const id="019fa17a-b87f-7583-a2df-6b60431f2ebf";
  const ref={id,name:"screenshot.png",path:path.join(dir,"webui-attachments",id,"file-screenshot.png"),image:true,mime:"image/png",size:9};
  const raw=buildAttachmentInput("Review screenshot",[ref])[0].text;
  const rows=[
    {type:"event_msg",payload:{type:"task_started"}},
    {type:"event_msg",payload:{type:"user_message",message:raw,images:[]}},
    {type:"response_item",payload:{type:"message",role:"user",content:[{type:"input_text",text:raw},{type:"input_image",image_url:"data:image/png;base64,AAAA"}]}},
    {type:"event_msg",payload:{type:"task_complete"}},
  ];
  fs.writeFileSync(file,rows.map(row=>JSON.stringify({...row,timestamp:"2026-12-12T01:00:00Z"})).join("\n")+"\n");
  try{
    const items=[];
    for await(const e of replayRollout(file))if(e.type==="item.completed"&&e.item.type==="user_message")items.push(e.item);
    assert.equal(items.length,1);
    assert.equal(items[0].text,"Review screenshot");
    assert.deepEqual(items[0].images,["/api/attachments?id="+id]);
    assert.equal(items[0].attachments[0].name,ref.name);
  }finally{fs.rmSync(dir,{recursive:true,force:true})}
});

test("live steering forwards uploaded files and native images, and retries cannot change the attachment set",async()=>{
  const {storeAttachment}=require("../lib/server/attachments.ts");
  const {registerLiveTurn,clearLiveTurn,steerLiveTurn}=require("../lib/codex/live-turns.ts");
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"webui-attachment-steer-"));
  const before=process.env.CODEX_HOME;
  process.env.CODEX_HOME=dir;
  const control={id:"attachment-control",threadId:"thread",turnId:"turn"};
  const calls=[];
  registerLiveTurn(control,{request:async(method,params)=>{calls.push({method,params});return {turnId:"turn"}}},new AbortController().signal);
  try{
    const a=await storeAttachment("image.png",Buffer.from([137,80,78,71,13,10,26,10,0]));
    const b=await storeAttachment("notes.txt",Buffer.from("notes"));
    const body={controlId:control.id,messageId:"019fa17a-b87f-7583-a2df-6b60431f2ebf",text:"",attachmentIds:[a.id,b.id]};
    await steerLiveTurn(body);
    assert.equal(calls[0].method,"turn/steer");
    assert.equal(calls[0].params.expectedTurnId,"turn");
    assert.ok(calls[0].params.input[0].text.includes(b.path));
    assert.deepEqual(calls[0].params.input[1],{type:"localImage",path:a.path});
    await steerLiveTurn(body);assert.equal(calls.length,1);
    await assert.rejects(steerLiveTurn({...body,attachmentIds:[b.id]}),/Message ID/);
  }finally{
    clearLiveTurn(control.id);
    if(before===undefined)delete process.env.CODEX_HOME;else process.env.CODEX_HOME=before;
    fs.rmSync(dir,{recursive:true,force:true});
  }
});

test("native capability catalog maps only installed plugins, enabled skills and safe MCP metadata",()=>{
  const {mapNativePlugins,mapNativeSkills,mapNativeMcp}=require("../lib/server/native-catalog.ts");
  const plugins=mapNativePlugins({marketplaces:[{name:"bundled",plugins:[
    {id:"computer-use@bundled",name:"computer-use",installed:true,enabled:true,interface:{displayName:"Computer Use",shortDescription:"Graphical control",logo:"/private/logo"},localVersion:"1",availability:"AVAILABLE",authToken:"secret"},
    {id:"disabled@bundled",name:"Disabled",installed:true,enabled:false},
    {id:"not-installed@bundled",installed:false,enabled:false},
  ]}]});
  assert.equal(plugins.length,2);
  assert.deepEqual(plugins[0],{id:"computer-use@bundled",name:"Computer Use",description:"Graphical control",marketplace:"bundled",enabled:true,version:"1",availability:"AVAILABLE"});
  const skills=mapNativeSkills({data:[{skills:[
    {name:"docs:docs",pluginId:"docs@runtime",description:"Documents",enabled:true,scope:"user",path:"/private/path"},
    {name:"repo-test",scope:"repo",enabled:false},
    {name:"docs:docs",enabled:false},
  ]}]});
  assert.equal(skills.length,2);assert.equal(skills[0].enabled,true);
  assert.equal(skills[0].plugin,"docs");assert.equal(skills[0].marketplace,"runtime");
  assert.equal(skills[1].scope,"repo");assert.equal(skills[1].enabled,false);
  assert.ok(!JSON.stringify(skills).includes("/private"));
  const mcp=mapNativeMcp({data:[{name:"cua_repl",runtimeStatus:null,authStatus:"unsupported",tools:{js:{secret:"hidden"},js_reset:{}},httpUrl:"https://private.example",toolsError:null},{name:"broken",runtimeStatus:"failed",toolsError:"private error",tools:{}}]});
  assert.deepEqual(mcp[0],{name:"cua_repl",pluginId:null,runtimeStatus:null,authStatus:"unsupported",tools:["js","js_reset"],discoveryFailed:false});
  assert.equal(mcp[1].discoveryFailed,true);assert.equal(mcp[1].runtimeStatus,"failed");
  assert.ok(!JSON.stringify(mcp).includes("private"));assert.ok(!JSON.stringify(mcp).includes("hidden"));
  assert.deepEqual(mapNativePlugins(null),[]);assert.deepEqual(mapNativeSkills(null),[]);assert.deepEqual(mapNativeMcp(null),[]);
});

test("native discovery coalesces requests, caches results, refreshes explicitly and cleans up failures",async()=>{
  const {cachedDiscovery,catalogDirectory}=require("../lib/server/native-catalog.ts");
  const cache={entries:new Map(),pending:new Map()};let count=0,release;
  const load=()=>{count++;return new Promise(resolve=>release=resolve)};
  const first=cachedDiscovery(cache,"scope",false,load);
  const duplicate=cachedDiscovery(cache,"scope",true,load);
  await Promise.resolve();assert.equal(count,1);
  release("fixture");
  assert.equal(await first,"fixture");assert.equal(await duplicate,"fixture");
  assert.equal(await cachedDiscovery(cache,"scope",false,()=>{throw Error("should not run")}),"fixture");
  assert.equal(await cachedDiscovery(cache,"scope",true,async()=>"fresh"),"fresh");
  await assert.rejects(cachedDiscovery(cache,"error",false,async()=>{throw Error("failure")}),/failure/);
  assert.equal(cache.pending.size,0);
  assert.equal(await cachedDiscovery(cache,"error",false,async()=>"retry"),"retry");
  assert.equal(await catalogDirectory(os.tmpdir()),fs.realpathSync(os.tmpdir()));
  await assert.rejects(catalogDirectory("relative"),e=>e.status===400);
  await assert.rejects(catalogDirectory(path.join(os.tmpdir(),"missing-catalog-fixture-019fa17a")),e=>e.status===400);
});

test("workspace palette restores only valid preferences without changing light/dark or performance settings",()=>{
  const {parseWorkspaceStyle,WORKSPACE_STYLE_BOOTSTRAP,WORKSPACE_STYLE_KEY}=require("../lib/ui/workspace-style.ts");
  const vm=require("node:vm");
  assert.equal(parseWorkspaceStyle(null),"codex");
  assert.equal(parseWorkspaceStyle("claude"),"claude");
  assert.equal(parseWorkspaceStyle("unknown"),"codex");
  for(const raw of [null,"codex","claude","invalid",'"claude"']){
    const root={dataset:{codexBlur:"off",codexAnimations:"off",codexEffects:"off"},className:"dark"};
    vm.runInNewContext(WORKSPACE_STYLE_BOOTSTRAP,{document:{documentElement:root},localStorage:{getItem:key=>{assert.equal(key,WORKSPACE_STYLE_KEY);return raw}}});
    assert.equal(root.dataset.workspaceStyle,parseWorkspaceStyle(raw));
    assert.equal(root.className,"dark");
    assert.equal(root.dataset.codexAnimations,"off");
  }
  const root={dataset:{}};
  vm.runInNewContext(WORKSPACE_STYLE_BOOTSTRAP,{document:{documentElement:root},localStorage:{getItem(){throw Error("storage blocked")}}});
  assert.equal(root.dataset.workspaceStyle,"codex");
});

test("composer dropdowns fit inside the conversation column with the inspector open or narrow windows",()=>{
  const {composerPopoverBounds}=require("../lib/ui/composer-popover.ts");
  const wide={left:280,right:1100};
  assert.deepEqual(composerPopoverBounds({left:350,right:470,width:120},wide,176),{left:0,width:176});
  const nearRight={left:990,right:1080,width:90};
  assert.deepEqual(composerPopoverBounds(nearRight,wide,240),{left:-138,width:240});
  assert.deepEqual(composerPopoverBounds(nearRight,wide,300,"right"),{left:-210,width:300});
  const narrow={left:60,right:250};
  const result=composerPopoverBounds({left:180,right:230,width:50},narrow,300,"right");
  assert.equal(result.width,174);
  assert.equal(180+result.left,68);
  assert.equal(180+result.left+result.width,242);
});
