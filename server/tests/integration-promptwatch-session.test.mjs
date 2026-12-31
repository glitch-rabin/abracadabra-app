import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import {createIntegrations} from "../integrations/service.mjs";
import {visibilityProviders} from "../integrations/visibility.mjs";

const first={name:"First",id:"6ba7b81a-9dad-11d1-80b4-00c04fd430c8"};
const second={name:"Second",id:"6ba7b81b-9dad-11d1-80b4-00c04fd430c8"};
const token="offline-token-836119";
const monitor="6ba7b818-9dad-11d1-80b4-00c04fd430c8",model="openai/gpt-4.1";
const daily={dataset:"visibility",days:7,view:"chart"};
const run=(service,action,values,project="one")=>service.act(project,{id:"promptwatch",action,values});
const build=(service,config,project)=>run(service,"build-report",{config},project);
const safeError=e=>e.safe && !e.message.includes(token);
function fixture(t){
  const home=fs.mkdtempSync(path.join(os.tmpdir(),"pw-session-"));
  t.after(()=>fs.rmSync(home,{recursive:true,force:true}));
  const state={now:Date.parse("2026-12-14T02:00:00Z"),org:true,fail:false,reads:[],keys:new Map(),
    options:[],daily:[{date:"2026-12-13",value:0}],name:"Organic",prompt:"Examples?"};
  const vault={writeKey:async(k,v)=>!!state.keys.set(k,v),readKey:async k=>state.keys.get(k),removeKey:async k=>state.keys.delete(k)};
  const fetcher=async(url,{headers,method,redirect})=>{
    assert.equal(url.origin,"https://server.promptwatch.com");
    assert.equal(method,"GET");
    assert.equal(redirect,"error");
    assert.ok(!url.href.includes(token));
    assert.equal(headers["X-API-Key"],token);
    if(url.pathname==="/api/v2/auth/validate"){
      assert.equal(headers["X-Project-Id"],undefined);
      return Response.json(state.org ? {valid:true,keyType:"organization",availableProjects:[first,second]}
        : {valid:true,keyType:"project",project:first});
    }
    if(url.pathname==="/api/v2/monitors"){
      state.options.push(headers["X-Project-Id"]);
      return Response.json([{id:monitor,name:state.name,models:[model],personaName:token}]);
    }
    state.reads.push({project:headers["X-Project-Id"],path:url.pathname,query:Object.fromEntries(url.searchParams)});
    if(state.fail)return Response.json({secret:token},{status:403});
    if(url.pathname==="/api/v2/prompt-visibility-time-series")return Response.json({
      prompts:[{prompt:{prompt:state.prompt,id:token},averageVisibility:0,totalResponses:2,daysWithMentions:0,totalDays:28}],
    });
    assert.equal(url.pathname,"/api/v2/visibility-time-series");
    return Response.json(state.daily);
  };
  const create=()=>createIntegrations({home,providers:visibilityProviders,fetcher,vault,clock:()=>state.now});
  const service=create();
  const act=(suffix,values,project="one")=>service.act(project,{id:"promptwatch",action:"promptwatch-"+suffix,values});
  const check=()=>act("check",{token:" "+token+" "});
  return {home,state,create,service,act,check};
}
test("Approval saves only the verified account. Reading a report requires an explicit request even after restart",async t=>{
  const {home,state,create,service,act,check}=fixture(t);
  const ticket=await check();
  assert.equal(ticket.choices.length,2);
  assert.deepEqual(fs.readdirSync(home),[]);
  assert.equal(state.keys.size,0);
  assert.ok(!JSON.stringify(ticket).includes(token));
  const selected={session:ticket.session,projectId:second.id,token:"injected",projectLabel:"injected"};
  await assert.rejects(act("connect",selected,"two"),{status:409});
  await assert.rejects(act("connect",{...selected,projectId:"other"}),{safe:true});
  await assert.rejects(run(service,"connect",{token,projectId:first.id}),{safe:true});
  await assert.rejects(build(service,daily),{status:409});
  assert.equal(state.keys.size,0);
  assert.deepEqual(state.reads,[]);
  await act("connect",selected);
  await assert.rejects(act("connect",selected),{status:409});
  assert.equal(service.list("two")[0].connected,false);
  const restarted=create();
  const [approved]=restarted.list("one");
  assert.equal(approved.connected,true);
  assert.equal(approved.label,"Second");
  assert.equal(approved.report,undefined);
  assert.equal(approved.syncedAt,null);
  assert.equal(approved.config,undefined);
  assert.equal(approved.reportSpec.maxDays,92);
  await assert.rejects(run(restarted,"refresh"),{status:409});
  await assert.rejects(run(restarted,"build-report",{}),{safe:true});
  await assert.rejects(build(restarted,daily,"two"),{status:409});
  assert.deepEqual(state.reads,[]);
  assert.deepEqual(state.options,[]);
  assert.equal(state.keys.size,1);
  await build(restarted,daily);
  assert.deepEqual(state.reads[0].query,{range:"day",startDate:"2026-12-07",endDate:"2026-12-13"});
  state.now+=86400000;
  const live=create();
  await run(live,"refresh");
  const [row]=live.list("one");
  assert.deepEqual(row.config,daily);
  assert.equal(row.label,"Second");
  assert.equal(row.report.days[0].visibility,0);
  assert.deepEqual(state.reads.map(r=>r.project),[second.id,second.id]);
  assert.deepEqual(state.reads[1].query,{range:"day",startDate:"2026-12-08",endDate:"2026-12-14"});
  assert.equal(state.keys.size,1);
  const dir=path.join(home,"connections");
  const text=fs.readdirSync(dir).map(f=>fs.readFileSync(path.join(dir,f),"utf8")).join("")+JSON.stringify(row);
  for(const secret of [token,ticket.session,first.id,"injected",...state.keys.values()])assert.ok(!text.includes(secret));
  await run(live,"disconnect");
  assert.equal(state.keys.size,0);
  assert.equal(create().list("one")[0].connected,false);
  await assert.rejects(run(live,"report-options"),{status:409});
});
test("Project key clears on cancel, supersession and expiry. Replacing a working project requires a successful read",async t=>{
  const {state,service,act,check}=fixture(t);
  state.org=false;
  const pick=async()=>({session:(await check()).session,projectId:""});
  const old=await pick(), next=await pick();
  await act("cancel",old);
  await assert.rejects(act("connect",old),{status:409});
  await act("connect",next);
  assert.deepEqual(state.reads,[]);
  await build(service,daily);
  assert.deepEqual(state.reads.map(r=>r.project),[undefined]);
  const original=service.list("one")[0],originalKey=[...state.keys.keys()][0];
  const cancelled=await pick();
  await act("cancel",cancelled);
  await assert.rejects(act("connect",cancelled),{status:409});
  const expired=await pick();
  state.now+=300001;
  await assert.rejects(act("connect",expired),{status:409});
  state.org=true;
  const selected={session:(await check()).session,projectId:second.id};
  state.fail=true;
  await assert.rejects(act("connect",selected),safeError);
  assert.deepEqual(service.list("one")[0],original);
  assert.ok(state.keys.has(originalKey));
  assert.equal(state.keys.size,1);
  state.fail=false;
  await act("connect",selected);
  assert.equal(service.list("one")[0].label,"Second");
  assert.deepEqual(service.list("one")[0].config,daily);
  assert.equal(state.keys.has(originalKey),false);
  assert.deepEqual(state.reads.map(r=>r.project),[undefined,second.id,second.id]);
  assert.equal(state.keys.size,1);
});

test("A malformed first report leaves the account usable for retry, a failed refresh keeps the previous data",async t=>{
  const {state,create,service,act,check}=fixture(t);
  state.org=false;
  await act("connect",{session:(await check()).session,projectId:""});
  state.daily={error:token};
  await assert.rejects(build(service,daily),e=>safeError(e) && e.status===422);
  const restarted=create(), [pending]=restarted.list("one");
  assert.equal(pending.connected,true);
  assert.equal(pending.report,undefined);
  assert.equal(pending.syncedAt,null);
  assert.ok(pending.problem && !pending.problem.includes(token));
  await assert.rejects(run(restarted,"refresh"),{status:409});
  assert.equal(state.keys.size,1);
  state.daily={data:[{date:"2026-12-13T00:00:00.000Z",value:"41.25"}]};
  await build(restarted,daily);
  const [ok]=restarted.list("one");
  assert.deepEqual(ok.report.days,[{date:"2026-12-13",visibility:41.25}]);
  assert.equal(ok.problem,"");
  state.fail=true;
  await assert.rejects(build(restarted,{dataset:"citations",days:14,limit:10}),safeError);
  assert.deepEqual(restarted.list("one")[0],ok);
  await assert.rejects(run(restarted,"refresh"),safeError);
  const [stale]=create().list("one");
  assert.ok(stale.problem && !stale.problem.includes(token));
  assert.deepEqual(stale.report,ok.report);
  assert.equal(stale.syncedAt,ok.syncedAt);
  state.fail=false;
  await run(restarted,"refresh");
  assert.equal(restarted.list("one")[0].problem,"");
});

test("Invalid report settings cannot override credentials, change provider endpoints or trigger reads",async t=>{
  const {state,service,act,check}=fixture(t);
  await act("connect",{session:(await check()).session,projectId:second.id});
  for(const config of [null,[],{token},{projectId:first.id},{dataset:"auth/validate"},{dataset:"visibility",limit:5},
    {dataset:"citations",limit:500},{dataset:"top-prompts",view:"chart"},{model:"all&more=true"},{monitor:"*"},
    {days:0},{days:93},{days:2.5},{days:"7"},{from:"2026-12-01"},{from:"2026-12-01",to:"2026-12-14"},
    {from:"2026-12-03",to:"2026-12-02"},{days:2,from:"2026-12-03",to:"2026-12-04"}]){
    await assert.rejects(build(service,config),safeError);
  }
  assert.deepEqual(state.reads,[]);
  assert.deepEqual(state.options,[]);
  assert.equal(service.list("one")[0].report,undefined);
});

test("Filter discovery and ranked reports respect the saved project, fixed dates and token boundaries",async t=>{
  const {state,create,service,act,check}=fixture(t);
  await act("connect",{session:(await check()).session,projectId:second.id});
  await assert.rejects(run(service,"report-options",{},"two"),{status:409});
  const options=await run(service,"report-options",{projectId:first.id});
  assert.deepEqual(options,{monitors:[{id:monitor,label:"Organic",models:[model]}]});
  assert.deepEqual(state.options,[second.id]);
  assert.deepEqual(state.reads,[]);
  state.name=token;
  await assert.rejects(run(service,"report-options"),safeError);
  const config={dataset:"weak-prompts",from:"2026-11-01",to:"2026-11-28",limit:5,monitor,model,view:"table"};
  await build(service,config);
  const [row]=service.list("one");
  assert.deepEqual(row.report.dimension,{key:"prompt",label:"Prompt"});
  assert.deepEqual(row.report.rows,[{prompt:"Examples?",averageVisibility:0,totalResponses:2,daysWithMentions:0,totalDays:28}]);
  assert.equal(row.report.days,undefined);
  assert.deepEqual(row.config,config);
  assert.ok(!JSON.stringify(row).includes(token));
  state.now+=86400000;
  await run(create(),"refresh");
  const expected={project:second.id,path:"/api/v2/prompt-visibility-time-series",query:{
    startDate:config.from,endDate:config.to,limit:"5",models:model,llmMonitorId:monitor,range:"day",sortDirection:"asc",
  }};
  assert.deepEqual(state.reads,[expected,expected]);
  state.prompt=token;
  await assert.rejects(run(service,"refresh"),safeError);
  assert.deepEqual(service.list("one")[0].report,row.report);
});
