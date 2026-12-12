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
