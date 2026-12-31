import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { Tools } from "../tools.mjs";
import { startServer } from "./helpers.mjs";

function fixture(t) {
  const home=fs.mkdtempSync(path.join(os.tmpdir(),"tools-review-"));
  t.after(()=>fs.rmSync(home,{recursive:true,force:true}));
  const a={id:"first"},b={id:"second"},reports=new Map(),events=[];
  const store={projects:new Map([[a.id,a],[b.id,b]])};
  const open=()=>new Tools({home,store,reports:project=>reports.get(project.id)||[],emit:(...args)=>events.push(args)});
  const tools=open();
  return {home,a,b,reports,tools,open,events};
}
const first={name:"Test widget",kind:"ui",code:"<!doctype html><h1>First</h1>"};
function approve(tools,project,tool,agents=false) {
  const {current,access}=tools.inspect(tool.id,project,tool.version);
  return tools.review(tool.id,project,{action:"approve",version:tool.version,current,access,agents});
}

test("review is bound to the source, project and callers and a previous version can be restored",async t=>{
  const {a,b,tools,open,events}=fixture(t);
  const old=tools.create(first,a);
  assert.throws(()=>tools.uiHtml(old.id,a,old.version),{status:403});
  assert.equal(tools.list(b).some(t=>!t.builtin),false);
  const viewed=tools.inspect(old.id,a,old.version);
  const fresh=tools.create({...first,code:"<h1>Second</h1>"},a);
  assert.throws(()=>tools.review(old.id,a,{action:"approve",...viewed,version:old.version}),{status:409});
  assert.throws(()=>tools.uiHtml(old.id,a,old.version),{status:409});
  approve(tools,a,fresh);
  assert.equal(open().uiHtml(old.id,a,fresh.version),"<h1>Second</h1>");
  assert.equal(tools.list(a,{agent:true}).some(t=>!t.builtin),false);
  await assert.rejects(tools.run(old.id,{project:a,version:fresh.version,agent:true}),{status:403});
  approve(tools,a,old,true);
  assert.equal(open().uiHtml(old.id,a,old.version),first.code);
  assert.equal(tools.list(a,{agent:true}).filter(t=>!t.builtin).length,1);
  tools.review(old.id,a,{action:"share",current:old.version});
  assert.equal(tools.list(b)[0].approved,false);
  assert.throws(()=>tools.uiHtml(old.id,b,old.version),{status:403});
  approve(tools,b,old);
  tools.review(old.id,a,{action:"revoke",current:old.version});
  assert.throws(()=>tools.uiHtml(old.id,a,old.version),{status:403});
  assert.equal(tools.uiHtml(old.id,b,old.version),first.code);
  assert.ok(events.every(([type,data])=>type==="tools"&&JSON.stringify(data)==='{"changed":true}'));
});

test("legacy source remains intact, approval snapshots it and no project defaults to the home folder",async t=>{
  const {a,home,tools}=fixture(t);
  const legacy=path.join(home,"tools","legacy");
  fs.mkdirSync(legacy);
  const file=path.join(legacy,"index.html");
  fs.writeFileSync(file,first.code);
  fs.writeFileSync(path.join(legacy,"tool.json"),JSON.stringify({name:"Legacy",kind:"ui"}));
  const tool=tools.list(a)[0];
  assert.equal(tool.approved,false);
  approve(tools,a,tool);
  tools.create({slug:"legacy",name:"Legacy",kind:"ui",code:"<h1>Replacement</h1>"},a);
  assert.equal(fs.readFileSync(file,"utf8"),first.code);
  approve(tools,a,tool);
  assert.equal(tools.uiHtml("legacy",a,tool.version),first.code);
  for(const project of [undefined,null,{id:"missing"},{...a}])
    await assert.rejects(tools.run("builtin:thread-splitter",{project,inputs:{text:"example"}}),{status:400});
});

test("only approved numeric report fields cross the script boundary and a changed account requires review",async t=>{
  const {a,b,reports,tools}=fixture(t);
  const link={id:"sample",connected:true,label:"Demo",bindingId:"first",syncedAt:"2026-12-01",values:{ignored:"fixture"},
    report:{metrics:{count:"Count",hidden:"Hidden"},days:[{date:"2026-12-01",count:8,hidden:4}]}};
  const method=tools.create({name:"Summary",connections:[{provider:"sample",fields:["count"]}],
    code:'console.log(JSON.stringify({input:JSON.parse(process.env.TOOL_INPUT),home:!!process.env.HOME,path:!!process.env.PATH}))'},a);
  const run={project:a,version:method.version,agent:true};
  assert.throws(()=>approve(tools,a,method),{status:409});
  reports.set(a.id,[link]);
  approve(tools,a,method,true);
  await assert.rejects(tools.run(method.id,{...run,inputs:{hidden:"private"}}),{status:400});
  if(process.platform==="darwin") {
    const result=await tools.run(method.id,run);
    assert.deepEqual(JSON.parse(result.output),{input:{$reports:{sample:[{date:"2026-12-01",count:8}]}},home:false,path:false});
    const late=tools.run(method.id,run);
    link.bindingId="new";
    await assert.rejects(late,{status:403});
  } else link.bindingId="new";
  assert.equal(tools.list(a)[0].approved,false);
  await assert.rejects(tools.run(method.id,run),{status:403});
  approve(tools,a,method);
  tools.review(method.id,a,{action:"share",current:method.version});
  assert.throws(()=>approve(tools,b,method),{status:409});
  assert.equal(tools.inspect(method.id,b,method.version).scopes[0].available,false);
});

test("tool management is desktop-only and rejects stale, missing and unknown project runs",async t=>{
  const s=await startServer();
  t.after(()=>s.stop());
  const project=(await s.get("/api/state")).body.rooms[0].project;
  const tool=(await s.post("/api/tools",{project,...first})).body.tool;
  const params={project,id:tool.id,version:tool.version};
  for(const bad of ["","unavailable"]) assert.equal((await s.post("/api/tools/run",{...params,project:bad})).status,400);
  assert.equal((await s.post("/api/tools/run",params)).status,403);
  const review=(await s.post("/api/tools/inspect",params)).body;
  const approval={...params,current:review.current,access:review.access};
  const blocked=await fetch(s.base+"/api/tools/approve",{method:"POST",headers:{"content-type":"application/json","x-abracadabra-client":"phone",cookie:s.pass},body:JSON.stringify(approval)});
  assert.equal(blocked.status,403);
  assert.equal((await s.post("/api/tools/run",params)).status,403);
  assert.equal((await s.post("/api/tools/approve",approval)).status,200);
  const allowed=await s.post("/api/tools/run",params);
  assert.equal(allowed.status,200);
  assert.equal((await fetch(s.base+allowed.body.url,{headers:{cookie:""}})).status,401);
  await s.post("/api/tools",{project,...first,code:"<h1>Updated</h1>"});
  assert.equal((await fetch(s.base+allowed.body.url,{headers:{cookie:s.pass}})).status,409);
});

test("approving the same source again rotates scheduling permission, silent transforms produce no draft",async t=>{
  const {tools,a}=fixture(t);
  const tool=tools.create({name:"Quiet transform",code:'console.log("  ")'},a);
  approve(tools,a,tool);
  const request={project:a,version:tool.version,approvalId:tools.list(a)[0].approvalId};
  assert.ok(request.approvalId);
  if(process.platform==="darwin") assert.equal((await tools.run(tool.id,request)).empty,true);
  tools.review(tool.id,a,{action:"revoke",current:tool.version});
  approve(tools,a,tool);
  assert.notEqual(tools.list(a)[0].approvalId,request.approvalId);
  await assert.rejects(tools.run(tool.id,request),{status:409});
});

test("withdrawing shared source leaves the owner's original intact and removes unused offers",t=>{
  const {tools,a,b}=fixture(t);
  const tool=tools.create(first,a);
  approve(tools,a,tool);
  tools.review(tool.id,a,{action:"share",current:tool.version});
  assert.equal(tools.list(b)[0].id,tool.id);
  assert.throws(()=>tools.review(tool.id,b,{action:"unshare",current:tool.version}),{status:409});
  tools.review(tool.id,a,{action:"unshare",current:tool.version});
  assert.equal(tools.list(b).some(x=>x.id===tool.id),false);
  assert.equal(tools.uiHtml(tool.id,a,tool.version),first.code);
});

test("restart runs a reviewed daily report transform exactly once and account replacement stops the next week", {skip:process.platform!=="darwin"},async t=>{
  const {createIntegrations}=await import("../integrations/service.mjs");
  const {draftSchedules}=await import("../draft-schedules.mjs");
  const {home,a,b}=fixture(t);
  const store={projects:new Map([[a.id,a],[b.id,b]])};
  let date=new Date(2026,11,21,8,59);
  const provider={id:"sample",name:"Campaign report",fields:[{id:"account",label:"Campaign",type:"text"}],
    async read(values,{to}){return {label:values.account,metrics:{views:"Views",other:"Other"},days:[{date:to,views:12,other:80}]};}};
  const accounts=createIntegrations({home,providers:[provider],clock:()=>+date});
  const connect=()=>accounts.act(a.id,{action:"connect",id:provider.id,values:{account:"Campaign A"}});
  await connect();
  const registry=()=>new Tools({home,store,reports:p=>accounts.list(p.id)});
  const tools=registry();
  const tool=tools.create({name:"Weekly count",connections:[{provider:"sample",fields:["views"]}],
    code:'const row=JSON.parse(process.env.TOOL_INPUT).$reports.sample[0];console.log("Views "+row.views)'},a);
  approve(tools,a,tool);
  const drafts=[];
  const open=()=>draftSchedules({home,store,tools:registry(),now:()=>date,
    saveDraft:async draft=>{drafts.push(draft);return {id:"saved"};}});
  open().edit(a,{action:"save",id:tool.id,version:tool.version,approvalId:tools.list(a).find(t=>t.id===tool.id).approvalId,day:1,time:"09:00",inputs:{}});
  date.setMinutes(date.getMinutes()+1);
  const restart=open();
  restart.restore();
  await restart.tick();
  assert.deepEqual(drafts,[{text:"Views 12",project:a.id,to:[],media:[]}]);
  const second=open();
  second.restore();await second.tick();
  assert.equal(drafts.length,1);
  await connect();
  date.setDate(date.getDate()+7);
  await second.tick();
  assert.equal(drafts.length,1);
  const view=second.edit(a,{action:"read",id:tool.id}).schedule;
  assert.equal(view.status,"review");
  assert.equal(view.enabled,false);
});
