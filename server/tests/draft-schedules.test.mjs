import test from "node:test";
import assert from "node:assert/strict";
import {draftSchedules} from "../draft-schedules.mjs";
function fixture(){
  let time=new Date(2026,11,14,8,58); // Monday
  const records=new Map();
  const disk={get:k=>structuredClone(records.get(k)),set:(k,v)=>records.set(k,structuredClone(v))};
  const a={id:"a"},b={id:"b"};
  const store={projects:new Map([[a.id,a],[b.id,b]])};
  const meta={id:"report",version:"v1",kind:"script",approved:true,approvalId:"review",inputs:[{id:"item"}]};
  let access="one";
  const saves=[],runs=[];
  const tools={list:()=>[meta],inspect:()=>({ready:true,access,current:meta.version}),
    async run(id,params){runs.push(params);return {ok:true,output:params.inputs.item}}};
  const parts={on:true};
  const create=()=>draftSchedules({disk,store,tools,allowed:()=>parts.on,saveDraft:async fields=>{saves.push(fields);return {id:"draft"}},now:()=>time});
  const clock=create();
  const save=(extra={})=>clock.edit(a,{id:meta.id,version:meta.version,approvalId:meta.approvalId,action:"save",day:1,time:"09:00",inputs:{item:"Result"},...extra}).schedule;
  const read=(owner=a)=>clock.edit(owner,{id:meta.id,version:meta.version,action:"read"}).schedule;
  return {a,b,parts,saves,runs,records,tools,store,meta,clock,create,save,read,changeAccount:()=>access="two",
    later:(minutes)=>time=new Date(+time+minutes*60_000)};
}
test("one slot saves one unaddressed draft, even through a restart",async()=>{
  const f=fixture();
  f.save();
  assert.equal(f.read(f.b),null);
  await f.clock.tick();
  assert.equal(f.runs.length,0);
  f.later(2);
  await Promise.all([f.clock.tick(),f.clock.tick()]);
  const next=f.create();
  next.restore();
  await next.tick();
  assert.equal(f.runs.length,1);
  assert.deepEqual(f.saves,[{text:"Result",project:"a",to:[],media:[]}]);
  assert.equal(f.read().draft,"draft");
  f.later(7*1440);
  await next.tick();
  assert.equal(f.saves.length,2);
});
test("skips missed and empty runs, pauses after approved scope or version changes",async()=>{
  const f=fixture();f.save();f.later(13);await f.clock.tick();
  assert.equal(f.runs.length,0);
  for(const change of [x=>x.changeAccount(),x=>x.meta.approvalId="second",x=>x.meta.approved=false,x=>x.meta.version="v2"]){
    const x=fixture();x.save();x.later(2);change(x);await x.clock.tick();
    assert.equal(x.read().status,"review");assert.equal(x.runs.length,0);
  }
  const x=fixture();x.save();x.later(2);x.tools.run=async()=>({ok:true,empty:true,output:"Done."});
  await x.clock.tick();assert.equal(x.saves.length,0);assert.equal(x.read().status,"empty");
});
test("cancelling in flight invalidates results and a stale dialog cannot restart it",async()=>{
  const f=fixture();const first=f.save();f.later(2);
  let release;
  f.tools.run=()=>new Promise(resolve=>release=resolve);
  const pending=f.clock.tick();
  const running=f.read();
  f.clock.edit(f.a,{action:"pause",id:"report",rev:running.rev});
  assert.throws(()=>f.save({rev:first.rev}),/changed/);
  release({ok:true,output:"Result"});
  await pending;
  assert.equal(f.saves.length,0);assert.equal(f.read().enabled,false);
});
test("an interrupted claim requires reconciliation and never replays the side effect",async()=>{
  const f=fixture();f.save();f.later(2);
  let release;
  f.tools.run=()=>new Promise(resolve=>release=resolve);
  const pending=f.clock.tick();
  const restarted=f.create();restarted.restore();await restarted.tick();
  assert.equal(f.read().status,"interrupted");assert.equal(f.read().enabled,false);
  release({ok:true,output:"Result"});
  await pending;assert.equal(f.saves.length,0);
});

test("only a current review can recover scheduled inputs or edit the time",()=>{
  for (const change of [f=>f.meta.approvalId="new",f=>f.changeAccount(),f=>f.meta.version="v2"]) {
    const f=fixture(), row=f.save();
    assert.deepEqual(f.read().inputs,{item:"Result"});
    assert.equal(f.read().needsReview,false);
    assert.equal(f.read(f.b),null);
    assert.throws(()=>f.save({rev:row.rev,approvalId:"expired"}),{status:409});
    change(f);
    assert.equal(f.read().needsReview,true);
    assert.ok(!("inputs" in f.read()));
  }
});

// The weekly script needs two parts of the app: Tools runs it, Socials keeps its draft.
test("while Tools or Socials is off nothing runs and nothing is saved, and a slot that was missed is never made up for",async()=>{
  const f=fixture();f.save();
  f.parts.on=false;
  // Restored after a restart, with a script that was approved long ago: still nothing.
  const restarted=f.create();restarted.restore();
  f.later(2);await restarted.tick();
  assert.deepEqual([f.runs,f.saves],[[],[]]);
  assert.equal(f.read().status,"skipped");
  assert.equal(f.read().enabled,true,"it stays scheduled for next week");
  // On again within the same ten minutes: the slot is over.
  f.parts.on=true;f.later(1);await restarted.tick();
  assert.equal(f.runs.length,0);
  f.later(7*1440);await restarted.tick();
  assert.equal(f.runs.length,1);assert.equal(f.read().status,"saved");
  // While it is off no schedule is made either. One can be paused and taken off.
  f.parts.on=false;
  assert.throws(()=>f.save({rev:f.read().rev}),/Switch on Tools and Socials/);
  assert.equal(f.clock.edit(f.a,{action:"pause",id:"report",rev:f.read().rev}).schedule.enabled,false);
});
test("an off/on cycle during a scheduled tool run cancels that draft",async()=>{
  const f=fixture(); f.parts.on="tools-1/socials-1"; f.save(); f.later(2);
  f.tools.run=async()=>{f.parts.on="tools-1/socials-2";return {ok:true,output:"Result"}};
  await f.clock.tick();
  assert.equal(f.saves.length,0);assert.equal(f.read().status,"review");
});
test("a part that is switched off while the script runs: its draft is not saved",async()=>{
  const f=fixture();f.save();f.later(2);
  f.tools.run=async()=>{f.parts.on=false;return {ok:true,output:"Result"}};
  await f.clock.tick();
  assert.equal(f.saves.length,0);assert.equal(f.read().status,"review");
});
