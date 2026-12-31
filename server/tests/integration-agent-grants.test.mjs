// Only fake storage and fake provider traffic. No browser or real accounts.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {generateKeyPairSync} from "node:crypto";
import {createIntegrations,privateStore} from "../integrations/service.mjs";
import {googleProviders} from "../integrations/google.mjs";

const hubspot={
  id:"hubspot", name:"HubSpot", fields:[{id:"token",type:"password",label:"Token"}],
  async read({token},{request,to,config}) {
    const result=await request("https://api.hubapi.com/crm/v3/objects/contacts",{headers:{Authorization:"Bearer "+token}});
    return {label:"Portal 42",metrics:{contacts:"Contacts"},days:[{date:to,contacts:result.total}],
      details:[{title:"Days",detail:String(config?.days)}], ignored:"private"};
  },
};
const token="fixture-hubspot-key";
const read={connection:hubspot.id,path:"/crm/v3/objects/contacts"};
function fixture(t,provider=hubspot) {
  const home=fs.mkdtempSync(path.join(os.tmpdir(),"abra-agent-grants-"));
  t.after(()=>fs.rmSync(home,{recursive:true,force:true}));
  const state={requests:[],unlocks:0,respond:()=>Response.json({total:4})};
  const keys=new Map();
  const vault={
    async writeKey(k,v){keys.set(k,v);return true},
    async removeKey(k){keys.delete(k)},
    async readKey(k){state.unlocks++;await state.waitForUnlock?.();return keys.get(k)}
  };
  const fetcher=async(url,options)=>{state.requests.push(String(url));return state.respond(String(url),options)};
  const {id}=provider;
  const create=()=>createIntegrations({home,providers:[provider],vault,fetcher,env:{}});
  const app=create();
  const row=()=>app.list("one")[0];
  const act=(action,values={},bindingId=row().bindingId)=>app.act("one",{action,id,values,bindingId});
  const grant=on=>act("agent-access",{on});
  const connect=async(values={token})=>{await act("connect",values);await grant(true)};
  return {state,home,app,row,act,grant,connect};
}

test("the grant switch requires the current binding and closed accounts show no identifying fields",async t=>{
  const {app,act,grant,row}=fixture(t);
  await act("connect",{token});
  assert.deepEqual(app.agentAccounts("one"),[{id:"hubspot",name:"HubSpot",open:false}]);
  await assert.rejects(app.act("one",{action:"agent-access",id:"hubspot",values:{on:true}}),{status:409});
  assert.equal(row().agents,false);
  await grant(true);
  const [opened]=app.agentAccounts("one");
  assert.equal(opened.open,true);
  assert.equal(opened.account,"Portal 42");
  assert.deepEqual(opened.examples.slice(0,2),[{path:"/report"},{path:"/refresh"}]);
  assert.ok(!JSON.stringify(opened).includes(token));
  assert.deepEqual(app.agentAccounts("two"),[]);
});

test("/report stays local and /refresh uses the saved query with no changes to the saved report",async t=>{
  const {app,act,connect,grant,state,row}=fixture(t);
  await connect();
  await act("build-report",{config:{days:7}});
  const saved=row(), unlocks=state.unlocks, calls=state.requests.length;
  const ask=(path,other)=>app.agentRead("one",{connection:"hubspot",path,...other});
  const local=await ask("/report");
  assert.deepEqual(local.data,saved.report);
  assert.equal(local.address,"/report");
  await assert.rejects(ask("/report",{query:{propertyId:4}}),{status:400});
  await assert.rejects(ask("/refresh",{body:{days:45}}),{status:400});
  assert.deepEqual([state.requests.length,state.unlocks],[calls,unlocks]);
  state.respond=()=>Response.json({total:5});
  const current=await ask("/refresh");
  assert.equal(current.data.days[0].contacts,5);
  assert.equal(current.data.details[0].detail,"7");
  assert.equal(current.data.ignored,undefined);
  assert.equal(state.requests.length,calls+1);
  assert.deepEqual(row(),saved);
  state.respond=()=>Response.json({total:-1});
  await assert.rejects(ask("/refresh"));
  assert.deepEqual(row(),saved);
  await grant(false);
  for(const path of ["/report","/refresh"])await assert.rejects(ask(path),{status:403});
});

test("revoking during key retrieval prevents dispatch, even after granting access again",async t=>{
  const {app,connect,grant,state}=fixture(t);
  await connect();
  const started=Promise.withResolvers(), ready=Promise.withResolvers();
  state.waitForUnlock=()=>{started.resolve();return ready.promise};
  const count=state.requests.length;
  const pending=app.agentRead("one",read);
  await started.promise;
  await grant(false);
  await grant(true);
  ready.resolve();
  await assert.rejects(pending,{status:403});
  assert.equal(state.requests.length,count);
});

test("late responses are dropped when the grant, account or calling turn has changed",async t=>{
  const {app,connect,grant,state,act}=fixture(t);
  await connect();
  for(const change of ["regrant","replacement","disconnect","turn"]){
    const started=Promise.withResolvers(), ready=Promise.withResolvers();
    let active=true;
    state.respond=()=>{started.resolve();return ready.promise};
    const pending=app.agentRead("one",change==="regrant"?{...read,path:"/refresh"}:read,()=>active);
    await started.promise;
    state.respond=()=>Response.json({total:5});
    if(change==="regrant"){await grant(false);await grant(true)}
    if(change==="replacement")await connect({token:token+"-other"});
    if(change==="disconnect"){await act("disconnect");await connect()}
    if(change==="turn")active=false;
    ready.resolve(Response.json({total:9}));
    await assert.rejects(pending,{status:403});
  }
});

test("Google queries are validated before token exchange and replies cannot echo minted access tokens",async t=>{
  const {app,connect,state}=fixture(t,googleProviders.find(p=>p.id==="analytics"));
  const private_key=generateKeyPairSync("rsa",{modulusLength:2048}).privateKey.export({type:"pkcs8",format:"pem"});
  const credentials=JSON.stringify({type:"service_account",client_email:"test@example.iam.gserviceaccount.com",private_key});
  const minted="fixture-short-lived-access";
  const propertyId="123456789";
  let echo=false;
  state.respond=(url,options)=>{
    if(url==="https://oauth2.googleapis.com/token")return Response.json({access_token:minted});
    assert.equal(options.headers.Authorization,"Bearer "+minted);
    return Response.json({rows:[],dimensionHeaders:[],...(echo?{echo:minted}:{})});
  };
  await connect({credentials,propertyId});
  const ask={connection:"analytics",path:"/properties/"+propertyId+":runReport",body:{metrics:[{name:"sessions"}]}};
  const count=state.requests.length;
  await assert.rejects(app.agentRead("one",{...ask,path:"/properties/555:runReport"}));
  assert.equal(state.requests.length,count);
  echo=true;
  await assert.rejects(app.agentRead("one",ask),{safe:true,status:502});
  assert.equal(state.requests.length,count+2);
});

test("deferred reports give a next step and refresh never turns them into saved reports",async t=>{
  const {home,app,connect,state}=fixture(t);
  await connect();
  const store=privateStore(home), scope="one|api|hubspot";
  const pending={...store.get(scope),awaitingReport:true,report:{label:"Portal 42"},syncedAt:null};
  store.set(scope,pending);
  const count=state.requests.length, unlocks=state.unlocks;
  await assert.rejects(app.agentRead("one",{...read,path:"/report"}),{status:409,message:/Build report/});
  assert.deepEqual([state.requests.length,state.unlocks],[count,unlocks]);
  const result=await app.agentRead("one",{...read,path:"/refresh"});
  assert.equal(result.data.days[0].contacts,4);
  assert.deepEqual(store.get(scope),pending);
});

test("inactive callers cannot start a live read", async t=>{
  const {app,connect,state,row}=fixture(t);
  await connect();
  const previous=row();
  const ask={connection:"hubspot",path:"/refresh"};
  const count=state.requests.length;
  await assert.rejects(app.agentRead("one",ask,()=>false),{status:403});
  assert.equal(state.requests.length,count);
  assert.deepEqual(row(),previous);
});
