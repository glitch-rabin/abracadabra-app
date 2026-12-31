import test from "node:test";
import assert from "node:assert/strict";
import {createAppDoor} from "../integrations/app-door.mjs";

// Fully in-memory. An immutable session snapshot mirrors the control service,
// which checks the selected bundle and session again before native execution.
function fixture({timeout = 1000} = {}) {
  const project = {id:"p1", hands:"free"};
  const member = {id:"worker", def:{permissions:"always"}};
  const room = {id:"r1", project:project.id};
  const turn = {id:"t1", asks:new Set()};
  const store = {projects:new Map([[project.id, project]]), rooms:new Map([[room.id, room]])};
  const key = member.id + ":" + room.id;
  const turns = new Map([[key,turn]]), asks = new Map();
  const events = [], reads = [], actions = [], previews = [];
  const state = {
    selected:"example.app", session:"first", authorized:true,
    apps:[{name:"Private",id:"example.hidden"}, {name:"Sample",id:"example.app"}],
    actions:[{id:"focus",label:"Bring to front"}, {id:"zoom",label:"Toggle window zoom"}],
    commands:[
      {handle:"one",label:"Open project",kind:"button"},
      {handle:"two",label:"Save project",kind:"shortcut"},
      {handle:"three",label:"Open settings",kind:"menu"},
    ],
    truncated:false,
  };
  let snapshot;
  function lookup(session,handle,owner) {
    if (!snapshot || snapshot.session !== session || snapshot.owner !== owner) return;
    return snapshot.commands.find(item=>item.handle===handle);
  }
  const control = {
    async list(p) {
      reads.push(p);
      const {commands,truncated,onInspect,...catalog} = state;
      return structuredClone(catalog);
    },
    preview(p,session,handle,owner) {
      assert.equal(p, project);
      previews.push({session,handle,owner});
      const item=lookup(session,handle,owner);
      if(item)return {label:item.label,kind:item.kind};
    },
    async act(p, body, owner, active) {
      assert.equal(p, project);
      assert.equal(owner, turns.get(key));
      if (!active() || body.id !== state.selected || body.session !== state.session) {
        throw Object.assign(new Error("App changed"), {status:409});
      }
      if(body.action==="invoke" && !lookup(body.session, body.handle, owner))
        throw Object.assign(new Error("Expired"), {status:409});
      snapshot=undefined;
      actions.push(body);
      if(body.action==="inspect") {
        const commands=structuredClone(state.commands);
        snapshot={session:body.session,owner,commands};
        state.onInspect?.();
        return {commands,truncated:state.truncated};
      }
      return {ok:true};
    },
  };
  const part = {on:true};
  const request = createAppDoor({control, store, turns, asks, timeout, allowed:()=>part.on,
    emit:(event, view) => events.push({event, view})});
  const send = (command,options) => request(member,room,command,options);
  async function waiting(command = "focus",options) {
    const done = send(command,options);
    await Promise.resolve();
    assert.equal(asks.size,1);
    const ask = asks.values().next().value;
    assert.ok(turn.asks.has(ask.view.id));
    return {ask,done};
  }
  function clear() {
    assert.equal(asks.size,0);
    assert.equal(turn.asks.size,0);
  }
  return {part,request,key,member,room,project,store,turns,turn,state,events,reads,actions,previews,send,waiting,clear};
}

test("free project and always-allowed member still require one explicit desktop approval per action",async () => {
  const f = fixture();
  const {ask,done} = await f.waiting("zoom");
  assert.equal(ask.desktopOnly,true);
  assert.equal(ask.view.desktopOnly,true);
  assert.deepEqual([ask.view.agent,ask.view.room,ask.view.turn], ["worker","r1","t1"]);
  assert.match(ask.view.detail,/Toggle window zoom.*Sample.*example\.app/);
  assert.deepEqual(ask.view.options.map(o=>o.kind).sort(), ["allow_once","reject_once"]);
  assert.deepEqual(f.actions,[]);
  assert.match((await f.send("focus")).message,/waiting/);
  ask.answer("allow");
  ask.answer("allow");
  assert.deepEqual(await done,{app:"Sample",action:"zoom",ok:true});
  f.clear();
  assert.deepEqual(f.actions,[{action:"perform", id:"example.app", session:"first", command:"zoom"}]);
  assert.deepEqual(f.events.map(e=>e.event),["ask","ask-done"]);
  assert.equal(f.events[1].view.id,ask.view.id);
  const next = await f.waiting("zoom");
  assert.notEqual(next.ask.view.id,ask.view.id);
  next.ask.answer("deny");
  assert.ok((await next.done).message);
  assert.equal(f.actions.length,1);
  f.clear();
});

test("status exposes only assigned app name and its commands, never assignment or permission controls",async () => {
  const f = fixture();
  assert.deepEqual(await f.send("status"),{app:"Sample",actions:["focus","zoom"]});
  assert.equal(f.reads[0],f.project);
  for (const invalid of ["assign","disconnect","permissions","minimize","example.hidden",null,{command:"focus"}]) {
    assert.ok((await f.send(invalid)).message);
  }
  for (const patch of [{selected:""},{selected:"example.missing"},{session:""},{actions:[]},{problem:"App quit"}]) {
    const x = fixture();
    Object.assign(x.state,patch);
    for (const command of ["status","focus"]) {
      const result = await x.send(command);
      assert.ok(result.message);
      assert.doesNotMatch(JSON.stringify(result), /Private|Sample|example\.|first/);
    }
    x.clear();
    assert.deepEqual(x.actions,[]);
  }
  assert.deepEqual(f.events,[]);
  assert.deepEqual(f.actions,[]);
});

test("missing, delegated, autonomous, blocked and cancelled turns cannot inspect or control apps",async () => {
  for (const invalidate of [
    f=>f.turns.clear(), f=>f.turn.delegation = {id:"other"}, f=>f.turn.own = true,
    f=>f.member.def.permissions = "never", f=>f.turn.cancelled = true, f=>f.store.projects.clear(),
  ]) {
    const f = fixture();
    invalidate(f);
    assert.ok((await f.send("status")).message);
    assert.ok((await f.send("zoom")).message);
    assert.deepEqual([f.reads,f.events,f.actions],[[],[],[]]);
  }
});

test("expired approvals release the pending slot and reject late answers",async () => {
  const f = fixture({timeout:5});
  const {ask,done} = await f.waiting();
  assert.match((await done).message,/expired/);
  f.clear();
  ask.answer("allow");
  const next = await f.waiting();
  next.ask.answer(null);
  assert.ok((await next.done).message);
  assert.deepEqual(f.actions,[]);
  assert.deepEqual(f.events.map(e=>e.event),["ask","ask-done","ask","ask-done"]);
  f.clear();
});

test("cancellation, turn replacement, project changes and revocation invalidate a pending approval",async () => {
  for (const invalidate of [
    f=>f.turn.cancelled = true, f=>f.turns.set(f.key,{...f.turn,id:"t2"}),
    f=>f.room.project = "other", f=>f.store.projects.delete(f.project.id), f=>f.member.def.permissions = "never",
  ]) {
    const f = fixture();
    const {ask,done} = await f.waiting();
    invalidate(f);
    ask.answer("allow");
    assert.ok((await done).message);
    assert.deepEqual(f.actions,[]);
    f.clear();
  }
});

test("approval cannot follow a reassignment, even to another instance of the same app",async () => {
  const f = fixture();
  const {ask,done} = await f.waiting();
  f.state.session = "second";
  ask.answer("allow");
  await assert.rejects(done,{status:409});
  f.clear();
  assert.deepEqual(f.actions,[]);
  const next = await f.waiting();
  next.ask.answer("allow");
  assert.equal((await next.done).ok,true);
  assert.deepEqual(f.actions,[{action:"perform",id:"example.app",session:"second",command:"focus"}]);
});

test("cancellation during inspection invalidates both status and action requests",async () => {
  for (const command of ["status","focus"]) {
    const f = fixture();
    const pending = f.send(command);
    f.turn.cancelled = true;
    const response = await pending;
    assert.ok(response.message);
    assert.equal(response.app,undefined);
    assert.deepEqual([f.events,f.actions],[[],[]]);
  }
});

test("finding a control and invoking it need separate, one-use desktop approvals",async () => {
  for(const [query,index,description] of [
    ["  PROject   opEn ",0,"Press button · Open project"],
    ["Save project",1,"Send shortcut · Save project"],
  ]) {
    const f=fixture();
    const first=await f.waiting("find",{query});
    assert.match(first.ask.view.detail,/Share matching control names.*Sample \(example\.app\)/);
    assert.ok(first.ask.view.detail.includes(query.trim()));
    assert.deepEqual(f.actions,[]);
    first.ask.answer("allow");
    const found=await first.done;
    assert.deepEqual(found,{app:"Sample",matches:[f.state.commands[index]],limited:false});
    f.clear();
    const {handle}=found.matches[0];
    const next=await f.waiting("invoke",{handle,query:"untrusted label"});
    const caution=found.matches[0].kind==="shortcut" ? " · Uses the focused editor. Custom shortcuts may have different effects." : "";
    assert.equal(next.ask.view.detail,description+" · Sample (example.app)"+caution);
    assert.notEqual(first.ask.view.id,next.ask.view.id);
    for(const {ask} of [first,next]){
      assert.ok(ask.desktopOnly && ask.view.desktopOnly);
      assert.deepEqual(ask.view.options.map(o=>o.kind).sort(),["allow_once","reject_once"]);
    }
    assert.deepEqual(f.previews,[{session:"first",handle,owner:f.turn}]);
    assert.match((await f.send("find",{query:"other"})).message,/waiting/);
    assert.deepEqual(f.actions,[{action:"inspect",id:"example.app",session:"first"}]);
    next.ask.answer("allow");
    next.ask.answer("allow");
    assert.deepEqual(await next.done,{app:"Sample",action:"invoke",ok:true});
    assert.deepEqual(f.actions[1],{action:"invoke",id:"example.app",session:"first",handle});
    assert.match((await f.send("invoke",{handle})).message,/again/);
    assert.equal(f.actions.length,2);
    assert.deepEqual(f.events.map(e=>e.event),["ask","ask-done","ask","ask-done"]);
    f.clear();
  }
});

test("a declined search never inspects the app, a declined press never runs the control",async()=>{
  const f=fixture();
  const denied=await f.waiting("find",{query:"project"});
  denied.ask.answer("deny");
  assert.ok((await denied.done).message);
  assert.deepEqual(f.actions,[]);
  const find=await f.waiting("find",{query:"project"});
  find.ask.answer("allow");
  const {matches}=await find.done;
  const invoke=await f.waiting("invoke",{handle:matches[0].handle});
  invoke.ask.answer("deny");
  assert.ok((await invoke.done).message);
  assert.deepEqual(f.actions.map(a=>a.action),["inspect"]);
  f.clear();
});

test("find validates text before asking and shares at most ten filtered names, preserving truncation",async()=>{
  const f=fixture();
  for(const query of [undefined,null,7,{},[],true,"","  ","a\nb","a\u0000","x\u202e","a".repeat(81)]){
    assert.match((await f.send("find",{query})).message,/short command/);
  }
  assert.deepEqual([f.events,f.actions],[[],[]]);
  const query="X".repeat(80);
  for(const [count,truncated,limited] of [[0,false,false],[10,false,false],[11,false,true],[2,true,true]]){
    const rows=Array.from({length:count},(_,n)=>({label:query+n,kind:"button",handle:"entry-"+n}));
    f.state.commands=[{label:"Unrelated",kind:"button",handle:"unrelated"},...rows];
    f.state.truncated=truncated;
    const find=await f.waiting("find",{query});
    find.ask.answer("allow");
    assert.deepEqual(await find.done,{app:"Sample",matches:rows.slice(0,10),limited});
    f.clear();
  }
});

test("missing permissions, malformed handles and results from another session or turn cannot prompt a press",async()=>{
  const f=fixture();
  f.state.authorized=false;
  for(const command of ["find","invoke"])
    assert.match((await f.send(command,{query:"open",handle:"one"})).message,/Accessibility/);
  assert.deepEqual([f.events,f.previews,f.actions],[[],[],[]]);
  f.state.authorized=true;
  assert.match((await f.send("invoke",{handle:"one"})).message,/again/);
  const find=await f.waiting("find",{query:"open"});
  find.ask.answer("allow");
  const {matches}=await find.done;
  const {handle}=matches[0];
  for(const invalid of [null,undefined,false,1,"",{},[handle],"not-listed"]){
    assert.match((await f.send("invoke",{handle:invalid})).message,/again/);
  }
  f.state.session="other";
  assert.match((await f.send("invoke",{handle})).message,/again/);
  f.state.session="first";
  f.turns.set(f.key,{...f.turn,id:"t2"});
  assert.match((await f.send("invoke",{handle})).message,/again/);
  assert.deepEqual(f.events.map(e=>e.event),["ask","ask-done"]);
  assert.deepEqual(f.actions.map(a=>a.action),["inspect"]);
  f.clear();
});

test("cancelling during inspection withholds results, reassignment during press approval prevents execution",async()=>{
  const f=fixture();
  f.state.onInspect=()=>{f.turn.cancelled=true;};
  const late=await f.waiting("find",{query:"open"});
  late.ask.answer("allow");
  const response=await late.done;
  assert.ok(response.message);
  assert.equal(response.matches,undefined);
  f.clear();

  const g=fixture();
  const find=await g.waiting("find",{query:"open"});
  find.ask.answer("allow");
  const {matches}=await find.done;
  const press=await g.waiting("invoke",{handle:matches[0].handle});
  g.state.session="other";
  press.ask.answer("allow");
  await assert.rejects(press.done,{status:409});
  assert.deepEqual(g.actions.map(a=>a.action),["inspect"]);
  g.clear();
});

test("Mac control switched off while a question waits: it is taken back, and a yes that is already on its way does nothing",async () => {
  const f = fixture();
  const first = await f.waiting("zoom");
  f.part.on = false;
  f.request.switchedOff();
  assert.match((await first.done).message,/declined, expired or cancelled/);
  f.clear();
  first.ask.answer("allow");
  assert.deepEqual(f.actions,[]);
  assert.ok((await f.send("status")).message,"nothing is told of the app either");
  // The switch and the yes in the same moment: the part is looked at again after the wait.
  f.part.on = true;
  const second = await f.waiting("focus");
  f.part.on = false;
  second.ask.answer("allow");
  assert.ok((await second.done).message);
  assert.deepEqual(f.actions,[]);
  f.clear();
});
