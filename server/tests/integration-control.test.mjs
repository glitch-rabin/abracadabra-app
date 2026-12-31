import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {createAppControl} from "../integrations/app-control.mjs";

// Do not inspect a real desktop, open settings or run any process.
const project = {id:"alpha"}, other = {id:"beta"};
const a = {id:"example.Writer",name:"Writer",instance:"a".repeat(64)};
const b = {id:"example.Reader",name:"Reader",instance:"b".repeat(64)};
const assign = (target=a)=>({action:"assign",id:target.id});
const perform = (command="focus", target=a)=>({action:"perform",id:target.id,command});
const disconnect = {action:"disconnect",id:a.id};

function fixture(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(),"app-control-test-"));
  t.after(()=>fs.rmSync(home,{recursive:true,force:true}));
  const log = [];
  const state = {now:1000,authorized:false,apps:[a,b],actions:["minimize","zoom","zoomIn","zoomOut"]};
  const run = async (operation,...args)=>{
    log.push([operation,...args]);
    if (state.pause && (!state.pauseAt || operation===state.pauseAt)) await state.pause;
    if (state.offline) throw new Error("/private/do-not-return");
    if (operation==="list") return {ok:true,apps:state.apps,authorized:state.authorized,actions:state.actions};
    if (operation==="inspect") return state.catalog;
    if ((operation==="perform" || operation==="invoke") && state.error) return {error:state.error};
    return {ok:true};
  };
  const create = ()=>createAppControl({home,run,clock:()=>state.now});
  return {home,log,state,create,...create()};
}

test("discovery exposes only names, bundle IDs and permissions, without asking for trust",async t=>{
  const {log,state,list,act}=fixture(t);
  state.apps.push({id:"bad/name",name:"Private",instance:a.instance});
  const result=await list(project);
  assert.deepEqual(result,{apps:[{id:b.id,name:"Reader"},{id:a.id,name:"Writer"}],
    selected:"",session:"",authorized:false,actions:[]});
  assert.deepEqual(log,[["list"]]);
  await act(project,{action:"permissions",id:""});
  assert.deepEqual(log,[["list"],["permissions"]]);
  assert.equal((await list(project)).authorized,false);
});

test("assignment pins one launch for one project across server restarts",async t=>{
  const {log,list,create,act}=fixture(t);
  assert.deepEqual(await act(project,assign()),{ok:true});
  assert.deepEqual(log,[["list"]]);
  const saved=await create().list(project);
  assert.equal(saved.selected,a.id);
  assert.ok(saved.session);
  assert.equal(saved.authorized,false);
  assert.deepEqual(saved.actions.map(a=>a.id),["focus"]);
  assert.equal((await list(other)).selected,"");
  await assert.rejects(act(other,perform()),{status:409});
  await assert.rejects(act(project,perform("focus",b)),{status:409});
  await assert.rejects(act(project,perform("zoom")),{status:403});
  assert.ok(!log.some(([op])=>op==="perform"));
  await act(project,{...perform(),session:saved.session});
  assert.deepEqual(log.slice(-2),[["list",a.id,a.instance],["perform",a.id,a.instance,"focus"]]);
  await act(other,assign(b));
  assert.equal((await list(project)).selected,a.id);
  assert.equal((await list(other)).selected,b.id);
});

test("only fixed commands currently exposed by the target are eligible",async t=>{
  const {log,state,list,act}=fixture(t);
  state.authorized=true;
  state.actions.push("arbitrary","focus","zoom","paste");
  await act(project,assign());
  const result=await list(project);
  assert.deepEqual(result.actions.map(a=>a.id),["focus","minimize","zoom","zoomIn","zoomOut"]);
  for (const command of [null,false,["focus"],"paste","__proto__","focus;open","arbitrary","Zoom",""]) {
    await assert.rejects(act(project,perform(command)),{status:400});
  }
  for (const id of ["","../Reader","*",null,[a.id]]) {
    await assert.rejects(act(project,{action:"assign",id}),{status:400});
  }
  await assert.rejects(act(project,{action:"assign",id:"all"}),{status:409});
  await assert.rejects(act(project,{action:"script",id:a.id}),{status:400});
  await assert.rejects(act(project,perform("restore")),{status:409});
  state.actions=["restore"];
  await assert.rejects(act(project,perform("minimize")),{status:409});
  assert.ok(!log.some(([op])=>op==="perform"));
  await act(project,{...perform("restore"),url:"file:///private",pid:100,argv:["ignore"],keys:"ignore"});
  assert.deepEqual(log.at(-1),["perform",a.id,a.instance,"restore"]);
  state.error="permission";
  await assert.rejects(act(project,perform("restore")),{status:403});
  state.error="changed";
  await assert.rejects(act(project,perform("restore")),{status:409});
});

test("quit, restart and ambiguous duplicate launches invalidate the assignment",async t=>{
  const {log,state,list,act}=fixture(t);
  await act(project,assign());
  const restarted={...a,instance:"c".repeat(64)};
  for (const apps of [[b],[restarted,b],[a,restarted,b]]) {
    state.apps=apps;
    const result=await list(project);
    assert.equal(result.selected,a.id);
    assert.ok(result.problem);
    assert.deepEqual(result.actions,[]);
    await assert.rejects(act(project,perform()),{status:409});
  }
  await assert.rejects(act(project,assign()),{status:409});
  assert.ok(!log.some(([op])=>op==="perform"));
  state.apps=[restarted,b];
  await act(project,assign());
  await act(project,perform());
  assert.deepEqual(log.at(-1),["perform",a.id,restarted.instance,"focus"]);
});

test("old approvals fail after reassignment or a disconnect and reassign",async t=>{
  const {log,list,act}=fixture(t);
  await act(project,assign());
  const first=(await list(project)).session;
  await act(project,assign());
  const second=(await list(project)).session;
  await assert.rejects(act(project,{...perform(),session:first}),{status:409});
  await assert.rejects(act(project,{...disconnect,session:first}),{status:409});
  await act(project,{...disconnect,session:second});
  const removed=await list(project);
  assert.equal(removed.selected,"");
  await act(project,assign());
  const last=(await list(project)).session;
  assert.equal(new Set([first,second,removed.session,last]).size,4);
  for(const session of [first,second,removed.session,"",null]) {
    await assert.rejects(act(project,{...perform(),session}),{status:409});
  }
  assert.ok(!log.some(([op])=>op==="perform"));
});

test("a pending action cannot be redirected and a changed project session is checked again",async t=>{
  const {log,state,act,create}=fixture(t);
  await act(project,assign());
  let resume;
  state.pause=new Promise(resolve=>{resume=resolve});
  const action=act(project,perform());
  await assert.rejects(act(project,assign(b)),{status:409});
  await create().act(project,disconnect);
  resume();
  await assert.rejects(action,{status:409});
  assert.ok(!log.some(([op])=>op==="perform"));
});

test("helper failures stay private and disconnected state remains accessible",async t=>{
  const {state,list,act}=fixture(t);
  await act(project,assign());
  state.offline=true;
  const result=await list(project);
  assert.equal(result.selected,a.id);
  assert.deepEqual(result.apps,[]);
  assert.deepEqual(result.actions,[]);
  assert.doesNotMatch(result.problem,/do-not-return/);
  await assert.rejects(act(project,perform()),e=>e.safe&&e.status===503&&!e.message.includes("do-not-return"));
  await act(project,disconnect);
  assert.equal((await list(project)).selected,"");
});

const controls=[
  {kind:"menu",id:"1".repeat(64),label:"View › Zoom In",extra:"do-not-return"},
  {kind:"button",id:"2".repeat(64),label:"Play"},
  {kind:"shortcut",id:"3".repeat(64),label:"Menu Search · F3"},
];
async function assigned(t){
  const f=fixture(t);
  f.state.authorized=true;
  f.state.catalog={ok:true,commands:controls,truncated:true};
  await f.act(project,assign());
  const session=(await f.list(project)).session;
  const inspect={action:"inspect",session,id:a.id};
  const invoke=handle=>({action:"invoke",session,id:a.id,handle});
  const calls=()=>f.log.filter(([op])=>op==="invoke");
  return {...f,session,inspect,invoke,calls};
}

test("inspection publishes only opaque one-use handles and presentation labels",async t=>{
  const {home,log,act,inspect,invoke,preview,session,calls}=await assigned(t);
  for(const [index,item] of controls.entries()){
    const result=await act(project,inspect);
    assert.deepEqual(log.slice(-2),[["list",a.id,a.instance],["inspect",a.id,a.instance]]);
    assert.equal(result.expiresInMs,120000);
    assert.equal(result.truncated,true);
    const handles=result.commands.map(c=>c.handle);
    assert.equal(new Set(handles).size,controls.length);
    assert.deepEqual(result.commands,controls.map(({kind,label},i)=>({handle:handles[i],kind,label})));
    assert.ok(handles.every(h=>typeof h==="string" && h.length===36));
    assert.ok(!JSON.stringify(result).includes(a.instance));
    assert.deepEqual(preview(project,session,handles[index],null),{kind:item.kind,label:item.label});
    assert.deepEqual(await act(project,{...invoke(handles[index]),keys:"ignored",pid:11,path:"ignored",nativeId:"ignored"}),{ok:true});
    assert.deepEqual(log.at(-1),["invoke",a.id,a.instance,item.id]);
    for(const handle of handles){
      assert.equal(preview(project,session,handle,null),undefined);
      await assert.rejects(act(project,invoke(handle)),{status:409});
    }
  }
  assert.equal(calls().length,controls.length);
  const dir=path.join(home,"connections");
  const disk=fs.readdirSync(dir).map(f=>fs.readFileSync(path.join(dir,f),"utf8")).join("");
  for(const row of controls)assert.ok(!disk.includes(row.id) && !disk.includes(row.label));
});

test("the same app in another project, owner, session or service cannot consume a handle",async t=>{
  const {act,list,preview,inspect,session,invoke,calls,create}=await assigned(t);
  const owner={turn:1};
  const {handle}=(await act(project,inspect,owner)).commands[0];
  await act(other,assign());
  const second=(await list(other)).session;
  assert.equal(preview(other,second,handle,owner),undefined);
  await assert.rejects(act(other,{...invoke(handle),session:second},owner),{status:409});
  for(const impostor of [null,{turn:1},{turn:2}]){
    assert.equal(preview(project,session,handle,impostor),undefined);
    await assert.rejects(act(project,{...invoke(handle),owner},impostor),{status:409});
  }
  for(const value of [undefined,"",null,second]){
    await assert.rejects(act(project,{...invoke(handle),session:value},owner),{status:409});
    await assert.rejects(act(project,{...inspect,session:value},owner),{status:409});
  }
  for(const raw of [null,{},[handle],controls[0].id,controls[0].label,"focus","__proto__"])
    await assert.rejects(act(project,invoke(raw),owner),{status:409});
  await assert.rejects(create().act(project,invoke(handle),owner),{status:409});
  assert.deepEqual(calls(),[]);
  await act(project,invoke(handle),owner);
  assert.equal(calls().length,1);
});

test("expiry uses a hard deadline even if the target check started before expiry",async t=>{
  const {act,inspect,session,invoke,state,preview,calls}=await assigned(t);
  const snapshot=await act(project,inspect);
  const first=snapshot.commands[0].handle;
  state.now+=snapshot.expiresInMs-1;
  assert.ok(preview(project,session,first,null));
  state.now++;
  assert.equal(preview(project,session,first,null),undefined);
  await assert.rejects(act(project,invoke(first)),{status:409});
  const {handle}=(await act(project,inspect)).commands[0];
  let resume;
  state.pause=new Promise(resolve=>{resume=resolve});
  const pending=act(project,invoke(handle));
  await assert.rejects(act(project,invoke(handle)),{status:409});
  state.now+=snapshot.expiresInMs;
  resume();
  await assert.rejects(pending,{status:409});
  assert.deepEqual(calls(),[]);
});

test("refresh, fixed action, reassign or out-of-process disconnect invalidates previous controls",async t=>{
  const {act,inspect,session,invoke,preview,calls,create,list}=await assigned(t);
  const first=(await act(project,inspect)).commands[0].handle;
  const second=(await act(project,inspect)).commands[0].handle;
  assert.notEqual(first,second);
  await assert.rejects(act(project,invoke(first)),{status:409});
  await act(project,perform("focus"));
  await assert.rejects(act(project,invoke(second)),{status:409});
  const third=(await act(project,inspect)).commands[0].handle;
  await act(project,assign());
  const current=(await list(project)).session;
  assert.equal(preview(project,session,third,null),undefined);
  await assert.rejects(act(project,{...invoke(third),session:current}),{status:409});
  const fourth=(await act(project,{...inspect,session:current})).commands[0].handle;
  await create().act(project,disconnect);
  assert.equal(preview(project,current,fourth,null),undefined);
  await assert.rejects(act(project,{...invoke(fourth),session:current}),{status:409});
  assert.deepEqual(calls(),[]);
});

test("bad native responses fail closed and never leave an older snapshot usable",async t=>{
  const {act,state,invoke,inspect,calls}=await assigned(t);
  const menu=controls[0];
  const old=(await act(project,inspect)).commands[0].handle;
  for(const commands of [null,{},[null],[menu,menu],Array(301).fill(menu),
    ...[{id:"a".repeat(63)},{id:"Z".repeat(64)},{id:undefined},{kind:"input"},
      {label:""},{label:3},{label:"  "},{label:"line\nbreak"},{label:"a".repeat(321)}]
      .map(part=>[{...menu,...part}])]){
    state.catalog={ok:true,commands};
    await assert.rejects(act(project,inspect),e=>e.safe && e.status===503 && !e.message.includes("do-not-return"));
  }
  await assert.rejects(act(project,invoke(old)),{status:409});
  state.catalog={ok:true,commands:[]};
  assert.deepEqual(await act(project,inspect),{commands:[],expiresInMs:120000,truncated:false});
  assert.deepEqual(calls(),[]);
});

test("permission loss, relaunch, a disabled control or failed shortcut never retries an action",async t=>{
  const {act,inspect,invoke,calls,state}=await assigned(t);
  for(const [error,status] of [["unsupported",409],["changed",409],["permission",403],["failed",409]]){
    const {handle}=(await act(project,inspect)).commands[2];
    state.error=error;
    await assert.rejects(act(project,invoke(handle)),{status});
    state.error=null;
    await assert.rejects(act(project,invoke(handle)),{status:409});
  }
  const first=(await act(project,inspect)).commands[2].handle;
  state.authorized=false;
  await assert.rejects(act(project,invoke(first)),{status:403});
  await assert.rejects(act(project,inspect),{status:403});
  state.authorized=true;
  await assert.rejects(act(project,invoke(first)),{status:409});
  const second=(await act(project,inspect)).commands[2].handle;
  state.apps=[{...a,instance:"f".repeat(64)}];
  await assert.rejects(act(project,invoke(second)),{status:409});
  assert.equal(calls().length,4);
});

test("cancelled turns cannot receive a pending scan or dispatch a pending invocation",async t=>{
  const {act,inspect,invoke,state,log,calls}=await assigned(t);
  const turn={active:true};
  const allowed=()=>turn.active;
  let resume;
  state.pauseAt="inspect";
  state.pause=new Promise(resolve=>{resume=resolve});
  const finding=act(project,inspect,turn,allowed);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(log.at(-1)[0],"inspect");
  turn.active=false;
  resume();
  await assert.rejects(finding,{status:409});
  turn.active=true;
  const {handle}=(await act(project,inspect,turn,allowed)).commands[1];
  state.pauseAt="list";
  state.pause=new Promise(resolve=>{resume=resolve});
  const click=act(project,invoke(handle),turn,allowed);
  turn.active=false;
  resume();
  await assert.rejects(click,{status:409});
  turn.active=true;
  await assert.rejects(act(project,invoke(handle),turn,allowed),{status:409});
  assert.deepEqual(calls(),[]);
});
