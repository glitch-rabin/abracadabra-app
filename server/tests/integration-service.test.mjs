// All readers, requests and vault operations run in memory. Files live only in
// a fresh disposable profile. Never call the OS keychain or an external API.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {createIntegrations,transport} from "../integrations/service.mjs";
import {githubProviders} from "../integrations/github.mjs";

const token="fixture-private-token-93629368";
const privateJSON=JSON.stringify({private_key:"fixture-key-".repeat(170)});
const host="https://api.github.com";
const fixtureProvider={
  id:"fixture",name:"Test provider",
  fields:[{id:"account",type:"text",label:"Account"},{id:"token",type:"password",label:"Token"},
    {id:"credentials",type:"textarea",secret:true,label:"JSON key"}],
  async read(values,{request,from,to}){
    const result=await request(host+"/report",{method:"POST",headers:{Authorization:"Bearer "+values.token},
      body:JSON.stringify({from,to,credentials:values.credentials})});
    return {label:values.account,metrics:{events:"Events"},days:[{date:to,events:result.count,raw:token},{date:from,events:0}],
      details:[{title:"Scope",detail:"Project",hidden:token}],debug:token};
  },
};
function fixture(t){
  const home=fs.mkdtempSync(path.join(os.tmpdir(),"abra-service-"));
  t.after(()=>fs.rmSync(home,{force:true,recursive:true}));
  const dir=path.join(home,"connections");
  const keys=new Map(),requests=[],operations=[];
  const vault={
    async writeKey(k,value){operations.push("write");keys.set(k,value);return true;},
    async readKey(k){operations.push("read");return keys.get(k)||"";},
    async removeKey(k){operations.push("remove");keys.delete(k);},
  };
  const state={time:Date.parse("2026-12-14T08:00:00Z"),respond:()=>Response.json({count:12})};
  const fetcher=async(url,options)=>{
    requests.push({url:String(url),...options});
    return state.respond(url,options);
  };
  const create=()=>createIntegrations({home,providers:[fixtureProvider,...githubProviders],vault,fetcher,clock:()=>state.time});
  const service=create();
  const list=(project="one",id="fixture")=>service.list(project).find(p=>p.id===id);
  const values={account:"   Campaigns  ",token,credentials:privateJSON,unknown:"extra ignored input"};
  const act=(action,project="one",args=values,id="fixture")=>service.act(project,{action,id,values:args});
  const files=()=>fs.readdirSync(dir).map(file=>path.join(dir,file));
  return {keys,requests,operations,state,create,list,act,values,dir,files,vault,service};
}

test("Service stores private credentials only as ciphertext, scopes them to one project and reconnects after restart",async t=>{
  const {act,keys,dir,files,list,requests,create}=fixture(t);
  assert.equal(list().connected,false);
  assert.deepEqual(await act("connect"),{ok:true});
  const row=list();
  assert.equal(row.connected,true);
  assert.deepEqual(row.values,{account:"Campaigns"});
  assert.equal(row.read,undefined);
  assert.deepEqual(row.report.days,[{date:"2026-11-16",events:0},{date:"2026-12-13",events:12}]);
  assert.deepEqual(row.report.details,[{title:"Scope",detail:"Project"}]);
  assert.equal(list("two").connected,false);
  assert.equal(list("one","github").connected,false);
  assert.equal(files().length,1);
  assert.equal(fs.statSync(dir).mode&0o077,0);
  assert.equal(fs.statSync(files()[0]).mode&0o077,0);
  const [[item,key]]=keys;
  assert.match(item,/^abra\.link\.[0-9a-f]{36}$/);
  assert.match(key,/^[0-9a-f]{64}$/);
  const disk=fs.readFileSync(files()[0],"utf8");
  assert.equal(JSON.parse(disk).data.saved.item,item);
  for(const secret of [key,token,"fixture-key-","extra ignored input"]){
    assert.ok(!disk.includes(secret));
    assert.ok(!JSON.stringify(row).includes(secret));
  }
  await create().act("one",{id:"fixture",action:"refresh",values:{token:"must-be-ignored"}});
  assert.equal(requests[1].headers.Authorization,"Bearer "+token);
  assert.equal(JSON.parse(requests[1].body).credentials,privateJSON);
  assert.equal(keys.size,1);
  await assert.rejects(act("refresh","two"),{status:409});
  assert.equal(requests.length,2);
});

test("Refreshing and replacing a failed connection keep the last verified report, timestamp and credentials",async t=>{
  const {act,state,list,keys,requests,values}=fixture(t);
  await act("connect");
  const prior=list(),saved=[...keys.entries()];
  state.time+=86400000;
  state.respond=()=>{throw new Error("Unexpected provider exception "+token)};
  await assert.rejects(act("refresh"),e=>e.safe && !e.message.includes(token));
  assert.deepEqual(list().report,prior.report);
  assert.equal(list().syncedAt,prior.syncedAt);
  assert.ok(list().problem && !list().problem.includes(token));
  const failed=list();
  state.respond=()=>Response.json({count:-7});
  await assert.rejects(act("connect","one",{...values,token:"other-token"}),{safe:true});
  assert.deepEqual(list(),failed);
  assert.deepEqual([...keys.entries()],saved);
  state.respond=()=>Response.json({count:43});
  await act("refresh");
  assert.equal(requests.at(-1).headers.Authorization,"Bearer "+token);
  assert.equal(list().problem,"");
  assert.notEqual(list().syncedAt,prior.syncedAt);
  assert.equal(list().report.days.at(-1).events,43);
});

test("Reconnect rotates keys, disconnect forgets only this project's secret and report",async t=>{
  const {act,values,keys,list,operations}=fixture(t);
  await act("connect");
  const old=[...keys.keys()][0];
  await act("connect","two");
  await act("connect","one",{...values,token:"replacement-token"});
  assert.equal(keys.size,2);
  assert.ok(!keys.has(old));
  await act("disconnect");
  assert.equal(keys.size,1);
  assert.equal(list().connected,false);
  assert.equal(list().report,undefined);
  assert.equal(list().values,undefined);
  assert.equal(list("two").connected,true);
  await act("disconnect");
  assert.equal(operations.filter(op=>op==="remove").length,2);
});

test("A public GitHub connection can connect, refresh and disconnect without a key or Keychain access",async t=>{
  const {act,list,requests,operations,state}=fixture(t);
  state.respond=url=>Response.json(url.pathname.endsWith("/issues")?[]:{full_name:"org/repo",stargazers_count:12,forks_count:4});
  await act("connect","one",{repo:"org/repo",token:"  "},"github");
  assert.equal(list("one","github").connected,true);
  assert.deepEqual(list("one","github").values,{repo:"org/repo"});
  await act("refresh","one",{},"github");
  assert.equal(requests.length,4);
  for(const call of requests) assert.equal(call.headers.Authorization,undefined);
  await act("disconnect","one",{},"github");
  assert.deepEqual(operations,[]);
});

test("Keychain refusal, wrong decryption keys and unknown actions fail without reporting private content",async t=>{
  const {act,list,vault,keys,requests}=fixture(t);
  await assert.rejects(act("unknown"),{safe:true});
  await assert.rejects(act("connect","one",{}),{safe:true});
  await assert.rejects(act("connect","one",{},"unknown-provider"),{safe:true});
  assert.equal(requests.length,0);
  const write=vault.writeKey;
  vault.writeKey=async()=>false;
  await assert.rejects(act("connect"),{safe:true,status:503});
  assert.equal(list().connected,false);
  vault.writeKey=write;
  await act("connect");
  const report=list().report;
  keys.clear();
  await assert.rejects(act("refresh"),{safe:true,status:409});
  assert.equal(requests.length,2);
  assert.deepEqual(list().report,report);
  assert.ok(!JSON.stringify(list()).includes(token));
});

test("A competing write in one project cannot replace an in-flight read",async t=>{
  const {act,state,list}=fixture(t);
  const {promise,resolve}=Promise.withResolvers();
  state.respond=()=>promise;
  const connecting=act("connect");
  await assert.rejects(act("disconnect"),{status:409});
  resolve(Response.json({count:20}));
  await connecting;
  assert.equal(list().report.days.at(-1).events,20);
});

test("Provider transport denies unexpected hosts, redirects, extra credentials, write methods and unbounded requests",async()=>{
  let calls=0;
  const request=transport(async(url,options)=>{
    calls++;
    assert.equal(url.hostname,"api.github.com");
    assert.equal(options.redirect,"error");
    assert.equal(options.credentials,"omit");
    assert.ok(options.signal instanceof AbortSignal);
    return Response.json({ok:true});
  });
  for(const url of ["https://api.github.com.example.org/", "https://example.org/", "http://api.github.com/",
    "https://api.github.com:1234/", "https://name:password@api.github.com/", "https://api.github.com/#anchor"]){
    await assert.rejects(request(url),{safe:true});
  }
  for(const method of ["DELETE","PATCH","PUT"])await assert.rejects(request(host,{method}),{safe:true});
  assert.equal(calls,0);
  for(let i=0;i<25;i++)assert.deepEqual(await request(host),{ok:true});
  await assert.rejects(request(host),{safe:true});
  assert.equal(calls,25);
});

test("Transport discards error bodies and rejects oversized results",async()=>{
  const failed=transport(async()=>new Response(token,{status:403}));
  await assert.rejects(failed(host),e=>e.status===403 && !e.message.includes(token));
  const oversized=transport(async()=>new Response("x".repeat(4000001)));
  await assert.rejects(oversized(host),{safe:true});
});

test("an account replacement changes a tool's approval scope, refreshing the same account preserves it",async t=>{
  const {list,act}=fixture(t);
  await act("connect");
  const initial=list().bindingId;
  assert.ok(initial);
  await act("refresh");
  assert.equal(list().bindingId,initial);
  await act("connect");
  assert.notEqual(list().bindingId,initial);
});

test("an old settings sheet and a saved report cannot change or read a replacement account",async t=>{
  const {service,list,values,requests,operations}=fixture(t);
  const perform=(bindingId,action="connect")=>service.act("one",{id:"fixture",action,bindingId,values});
  await perform(null);
  const old=list().bindingId;
  await perform(old);
  const actual=list().bindingId;
  assert.ok(actual && actual!==old);
  const before=[operations.length,requests.length];
  await assert.rejects(perform(null),{status:409});
  for(const action of ["connect","refresh","build-report","report-options","disconnect"])
    await assert.rejects(perform(old,action),{status:409,message:/connection changed/i});
  assert.deepEqual([operations.length,requests.length],before);
  assert.equal(list().bindingId,actual);
  await perform(actual,"refresh");
  assert.equal(list().bindingId,actual);
  await perform(actual,"disconnect");
  assert.equal(list().connected,false);
  await assert.rejects(perform(actual),{status:409});
});
