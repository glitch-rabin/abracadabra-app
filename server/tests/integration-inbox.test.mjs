// All HTTP, Keychain and Requests reads below use local stand-ins.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {createInbox} from "../integrations/inbox.mjs";

const one={id:"one",name:"One"},two={id:"two",name:"Two"};
const mail="agentmail", mailA="alpha+requests@example.invalid", mailB="beta@example.invalid";
const discover={action:"discover",source:mail};
const connect={action:"connect",source:mail,key:"am_test_secret_111"};
const assign=(id,previous)=>({action:"assign",source:id ? mail : "extra",mailboxId:id,fromProjectId:previous});
const refresh={action:"refresh"};
const disconnect=id=>({...assign(id),action:"disconnect"});
const t0=Date.parse("2026-11-01T00:00:00.000Z");
const response=data=>new Response(JSON.stringify(data));

function setup(t) {
  const home=fs.mkdtempSync(path.join(os.tmpdir(),"inbox-unit-"));
  t.after(()=>fs.rmSync(home,{recursive:true,force:true}));
  const projects=new Map([[one.id,one],[two.id,two]]), env={}, keys=new Map(), log=[];
  const control={time:t0,extra:0,mailboxes:[{inbox_id:mailA,display_name:"Requests"},{inbox_id:mailB}],
    messages:[{message_id:"first",from:"Someone",subject:"Request",preview:"A private preview",timestamp:new Date(t0).toISOString()}]};
  const vault={
    writeKey:async(item,value)=>{if(control.denied)return false;keys.set(item,value);return true},
    readKey:async item=>keys.get(item),removeKey:async item=>keys.delete(item),
  };
  const extra={available:()=>!control.off,pull:async()=>{
    control.extra++;
    if(control.offline)throw new Error("do-not-show-this");
    if(control.completed)return [];
    return [{id:"first",title:"Please review",from:"Someone",at:new Date(t0+1000).toISOString(),
      body:"Check the request",url:"javascript:alert(1)"}];
  }};
  const fetcher=async(url,options)=>{
    assert.equal(url.origin,"https://api.agentmail.to");
    assert.equal(options.method,"GET");
    assert.equal(options.redirect,"error");
    assert.equal(options.credentials,"omit");
    assert.ok(options.signal instanceof AbortSignal);
    assert.match(options.headers.Authorization,/^Bearer am_test/);
    log.push(url);
    if(control.reply) return control.reply(url);
    if(url.pathname==="/v0/inboxes") return response({inboxes:control.mailboxes});
    const match=url.pathname.match(/^\/v0\/inboxes\/([^/]+)\/messages$/);
    assert.ok(match);
    assert.equal(url.searchParams.get("limit"),"50");
    const inbox_id=decodeURIComponent(match[1]);
    return response({messages:control.messages.map(row=>({inbox_id,...row}))});
  };
  const create=ensureRoom=>createInbox({home,root:home,env,vault,fetcher,extra,clock:()=>control.time,store:{projects},ensureRoom});
  const saved=()=>fs.readdirSync(path.join(home,"connections")).map(file=>fs.readFileSync(path.join(home,"connections",file),"utf8")).join("\n");
  return {...create(),create,env,keys,control,log,home,saved};
}

test("no provider calls on listing or unassigned refresh; discovery and assignment never read messages",async t=>{
  const {list,act,create,keys,saved,control,log}=setup(t);
  assert.deepEqual(list(one).items,[]);
  assert.equal(list(one).agentmail.credential,"");
  await act(one,refresh);
  assert.equal(log.length+control.extra,0);
  await assert.rejects(act(one,assign(mailA)),{safe:true});
  const view=await act(one,connect);
  assert.equal(view.agentmail.credential,"keychain");
  assert.equal(view.agentmail.mailboxes.length,2);
  assert.ok(!JSON.stringify(view).includes(connect.key));
  assert.ok(!saved().includes(connect.key));
  assert.equal(keys.size,1);
  await act(one,assign(mailA));
  assert.deepEqual(create().list(one).agentmail.assigned,[mailA]);
  assert.deepEqual(list(two).agentmail.assigned,[]);
  await act(two,refresh);
  assert.deepEqual(log.map(url=>url.pathname),["/v0/inboxes"]);
  await assert.rejects(act(two,{...refresh,source:mail}),{status:409});
  assert.equal(control.extra,0);
});

test("only the assigned mailbox is queried; duplicates, spoofed inbox IDs and outgoing mail stay out",async t=>{
  const {act,list,control,log,saved,create}=setup(t);
  await act(one,connect);
  await act(one,assign(mailA));
  const first=control.messages[0];
  control.messages.push({...first},{...first,message_id:"second",inbox_id:mailB},
    {...first,message_id:"third",labels:["sent"]},{...first,message_id:"four",from:"Me <"+mailA+">"});
  const {items}=await act(one,refresh);
  assert.equal(items.length,1);
  assert.equal(items[0].mailboxId,mailA);
  assert.equal(items[0].body,first.preview);
  assert.equal(items[0].status,"new");
  assert.equal(log[1].pathname,"/v0/inboxes/"+encodeURIComponent(mailA)+"/messages");
  assert.equal(list(two).items.length,0);
  const id=items[0].id;
  await assert.rejects(act(two,{action:"accept",id}),{status:404});
  for(const [action,status] of [["accept","accepted"],["dismiss","dismissed"],["restore","new"],["accept","accepted"]]){
    assert.equal((await act(one,{action,id})).items[0].status,status);
  }
  assert.equal(log.length,2);
  control.time+=2000;
  await act(one,refresh);
  assert.equal(log.length,2);
  await act(one,{...refresh,manual:true});
  assert.equal(log.length,3);
  assert.equal(create().list(one).items[0].status,"accepted");
  await assert.rejects(act(two,assign(mailA)),{status:409});
  await assert.rejects(act(two,assign(mailA,"wrong")),{status:409});
  await act(two,assign(mailA,one.id));
  assert.deepEqual(list(one).items,[]);
  assert.ok(!saved().includes(first.preview));
  assert.equal((await act(two,refresh)).items[0].status,"new");
  await act(two,disconnect(mailA));
  assert.ok(!saved().includes(first.preview));
});

test("Requests is opt-in, exclusive and independent from AgentMail; cached results survive failures",async t=>{
  const {act,list,control,log}=setup(t);
  await act(one,connect);
  await act(one,assign(mailA));
  await act(one,assign());
  assert.equal(control.extra,0);
  await act(two,refresh);
  assert.equal(control.extra,0);
  const result=await act(one,refresh);
  assert.deepEqual(result.items.map(i=>i.source),["extra",mail]);
  assert.equal(result.items[0].url,"");
  assert.equal(control.extra,1);
  control.time+=61000;
  control.offline=true;
  control.reply=()=>new Response("secret-provider-response",{status:401});
  const failed=await act(one,refresh);
  assert.ok(failed.extra.problem && failed.agentmail.problem);
  assert.ok(!JSON.stringify(failed).includes("do-not-show-this"));
  assert.ok(!JSON.stringify(failed).includes("secret-provider-response"));
  assert.deepEqual(failed.items,result.items);
  await assert.rejects(act(two,assign()),{status:409});
  await act(two,assign(undefined,"one"));
  assert.equal(list(two).extra.assigned,true);
  assert.deepEqual(list(one).items.map(i=>i.source),[mail]);
  await act(two,disconnect());
  await act(two,refresh);
  assert.equal(control.extra,2);
  assert.equal(log.length,3);
});

test("a pending sync cannot repopulate a detached cache or dispatch twice",async t=>{
  const {act,list,control,log,saved}=setup(t);
  await act(one,connect);
  await act(one,assign(mailA));
  const wait=Promise.withResolvers(), started=Promise.withResolvers();
  control.reply=async()=>{started.resolve();await wait.promise;return response({messages:control.messages})};
  const pending=Promise.all([act(one,refresh),act(one,refresh)]);
  await started.promise;
  await act(one,disconnect(mailA));
  await act(one,assign(mailA));
  wait.resolve();
  await pending;
  assert.equal(log.length,2);
  assert.deepEqual(list(one).items,[]);
  assert.ok(!saved().includes("A private preview"));
});

test("open Requests snapshots keep local decisions and drop externally completed items",async t=>{
  const {act,control,saved}=setup(t);
  await act(one,assign());
  const [item]=(await act(one,refresh)).items;
  await act(one,{action:"accept",id:item.id});
  control.time+=61000;
  assert.equal((await act(one,refresh)).items[0].status,"accepted");
  control.completed=true;
  control.time+=61000;
  assert.deepEqual((await act(one,refresh)).items,[]);
  assert.ok(!saved().includes("Please review"));
});

test("the environment is optional, discovery follows bounded pages and a rotated credential never reads old assignments",async t=>{
  const {home,act,list,keys,env,control,log}=setup(t);
  fs.writeFileSync(path.join(home,".env"),"AGENTMAIL_API_KEY='am_test_fixture_123'\n");
  assert.equal(list(one).agentmail.credential,"env");
  control.reply=url=>url.searchParams.get("page_token")==="more" ?
    response({inboxes:[{inbox_id:mailB},{inbox_id:mailA},{inbox_id:"../x"}]}) :
    response({inboxes:[{inbox_id:mailA}],next_page_token:"more"});
  const result=await act(one,discover);
  assert.equal(keys.size,0);
  assert.deepEqual(result.agentmail.mailboxes.map(m=>m.id),[mailA,mailB]);
  await act(one,assign(mailB));
  env.AGENTMAIL_API_KEY="am_test_fixture_changed";
  assert.ok((await act(one,refresh)).agentmail.problem);
  assert.equal(log.length,2);
  assert.deepEqual((await act(one,discover)).agentmail.assigned,[]);
});

test("invalid, oversized or refused account replacement leaves the old account in place; forget removes caches and Keychain item",async t=>{
  const {act,list,keys,control,saved}=setup(t);
  await act(one,connect);
  await act(one,assign(mailA));
  await act(two,assign(mailB));
  await act(one,refresh);
  await act(two,refresh);
  control.denied=true;
  await assert.rejects(act(two,{...connect,key:"am_test_new_key_222"}),{status:503,safe:true});
  assert.deepEqual([...keys.values()],[connect.key]);
  control.reply=()=>new Response("s".repeat(2000001));
  await assert.rejects(act(two,discover),{status:502,safe:true});
  await assert.rejects(act(two,{...connect,key:"bad\nkey"}),{status:400,safe:true});
  await assert.rejects(act(two,{action:"send",source:mail}),{status:400});
  assert.equal(list(one).items.length,1);
  await act(one,{action:"forget",source:mail});
  assert.equal(keys.size,0);
  assert.equal(list(two).items.length,0);
  assert.equal(list(one).agentmail.available,false);
  assert.ok(!saved().includes("A private preview"));
});

test("accepted work survives a vanished source, reappearing and reassigned tasks never overwrite the first acceptance",async t=>{
  const {act,create,control}=setup(t);
  await act(one,assign());
  const [item]=(await act(one,refresh)).items;
  const accept={action:"accept",id:item.id,title:"spoofed"};
  const accepted=await act(one,accept);
  assert.equal(accepted.workId,item.id);
  assert.equal(accepted.work[0].title,item.title);
  assert.equal(accepted.work[0].status,"active");
  assert.equal(accepted.work[0].version,1);
  assert.deepEqual((await act(one,accept)).work,accepted.work);
  control.time+=61000;
  control.completed=true;
  const cleared=await act(one,refresh);
  assert.deepEqual(cleared.items,[]);
  assert.deepEqual(cleared.work,accepted.work);
  assert.deepEqual((await create().act(one,accept)).work,accepted.work);
  control.time+=61000;
  control.completed=false;
  assert.equal((await act(one,refresh)).items[0].status,"accepted");
  await act(two,assign(undefined,one.id));
  const moved=await act(two,refresh);
  assert.deepEqual(moved.work,[]);
  assert.notEqual(moved.items[0].id,item.id);
  assert.equal(moved.items[0].status,"new");
  assert.deepEqual(create().list(one).work,accepted.work);
  await assert.rejects(act(two,accept),{status:404});
  await assert.rejects(act(two,{action:"open-work",id:item.id}),{status:404});
  await assert.rejects(act(two,{action:"review",id:item.id,version:1,reply:"No"}),{status:404});
});

test("AgentMail message and thread references stay private across acceptance and disconnection",async t=>{
  const {act,control,create,log,home}=setup(t);
  const message_id="<private-mid@example.invalid>",thread_id="private-thread-id";
  Object.assign(control.messages[0],{message_id,thread_id});
  await act(one,connect);
  await act(one,assign(mailA));
  const view=await act(one,refresh);
  const id=view.items[0].id;
  const accepted=await act(one,{action:"accept",id,locator:{externalId:"spoof"}});
  await act(one,disconnect(mailA));
  const restored=create().list(one);
  assert.deepEqual(restored.work,accepted.work);
  assert.equal(restored.work[0].mailboxId,mailA);
  const safe=JSON.stringify([view,accepted,restored]);
  assert.ok(!safe.includes(message_id) && !safe.includes(thread_id) && !safe.includes("locator"));
  const dir=path.join(home,"work-items","connections");
  const files=fs.readdirSync(dir).map(name=>JSON.parse(fs.readFileSync(path.join(dir,name),"utf8")));
  const row=files.find(file=>file.data.work?.id===id);
  assert.deepEqual(row.data.locator,{source:mail,mailboxId:mailA,externalId:message_id,threadId:thread_id});
  assert.equal(log.length,2);
});

test("manual work links one project room and can recover an archived room after restart",async t=>{
  const {act,create,log,control}=setup(t);
  await assert.rejects(act(one,{action:"create-work",title:"  "}),{status:400});
  const added=await act(one,{action:"create-work",title:" Weekly report ",body:"Read only",roomId:"x"});
  const id=added.workId;
  const [first]=added.work;
  assert.equal(first.id,id);
  assert.equal(first.title,"Weekly report");
  assert.equal(first.from,"You");
  assert.equal(first.roomId,"");
  assert.equal(first.source,"manual");
  const open={action:"open-work",id};
  await assert.rejects(act(one,open),{status:503});
  await assert.rejects(create(()=>{throw new Error("private path")}).act(one,open),{status:500});
  assert.deepEqual(create().list(one).work,added.work);
  const rooms=[];
  const ensureRoom=(project,work)=>{
    assert.equal(project.id,one.id);
    assert.equal(work.id,id);
    assert.ok(!("locator" in work));
    const found=rooms.find(room=>room.id===work.roomId && !room.archived);
    if(found)return found.id;
    const room={id:"room-"+rooms.length};
    rooms.push(room);
    return room.id;
  };
  const linked=await create(ensureRoom).act(one,open);
  assert.equal(linked.work[0].roomId,"room-0");
  assert.equal(linked.workId,id);
  assert.deepEqual((await create(ensureRoom).act(one,open)).work,linked.work);
  assert.equal(rooms.length,1);
  rooms[0].archived=true;
  assert.equal((await create(ensureRoom).act(one,open)).work[0].roomId,"room-1");
  assert.equal(rooms.length,2);
  assert.equal(log.length+control.extra,0);
});

test("only the reviewed revision can be approved and marked done, with no external side effects",async t=>{
  const {act,create,log,control}=setup(t);
  const {workId:id}=await act(one,{action:"create-work",title:"Report"});
  const update=async(action,version,reply)=>(await create().act(one,{id,action,version,reply})).work[0];
  await assert.rejects(update("approve",1),{status:409});
  await assert.rejects(update("review",1,"   "),{status:400});
  await assert.rejects(update("review",1,"x".repeat(20001)),{status:400});
  const draft=await update("review",1,"First");
  assert.equal(draft.status,"review");
  await assert.rejects(update("review",2,"Replacing"),{status:409});
  await assert.rejects(update("approve",1),{status:409});
  await assert.rejects(update("approve",2,"Different reply"),{status:409});
  await assert.rejects(update("complete",2),{status:409});
  assert.equal((await update("revise",2)).reply,"First");
  await update("review",3,"Second");
  assert.equal((await update("approve",4)).status,"approved");
  await assert.rejects(update("approve",5),{status:409});
  assert.equal((await update("revise",5)).status,"active");
  await assert.rejects(update("complete",6),{status:409});
  await update("review",6,"Final");
  await update("approve",7);
  await assert.rejects(update("complete",5),{status:409});
  await assert.rejects(update("complete",8,"Changed after approval"),{status:409});
  const done=await update("complete",8);
  assert.equal(done.status,"done");
  assert.equal(done.reply,"Final");
  assert.equal(done.version,9);
  assert.deepEqual(done.history.filter(e=>e.revision).map(e=>[e.revision,e.text]),[[1,"First"],[2,"Second"],[3,"Final"]]);
  assert.deepEqual(create().list(one).work,[done]);
  assert.deepEqual(done.history.map(event=>event.action),
    ["create-work","review","revise","review","approve","revise","review","approve","complete"]);
  await assert.rejects(update("complete",9),{status:409});
  assert.equal((await update("reopen",9)).status,"active");
  assert.equal(log.length+control.extra,0);
});

test("without the second source, only the mailbox is offered and nothing else is listed or accepted",async t=>{
  const home=fs.mkdtempSync(path.join(os.tmpdir(),"inbox-unit-"));
  t.after(()=>fs.rmSync(home,{recursive:true,force:true}));
  const {list,act}=createInbox({home,root:home,env:{},extra:null,store:{projects:new Map([[one.id,one]])},
    vault:{writeKey:async()=>true,readKey:async()=>undefined,removeKey:async()=>true},fetcher:()=>assert.fail()});
  const view=list(one);
  assert.deepEqual(Object.keys(view),["projectId","agentmail","items","work"]);
  await assert.rejects(act(one,assign()),{message:"Choose a source."});
  assert.deepEqual((await act(one,refresh)).items,[]);
});
