import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import {createRoutes} from "../integrations/routes.mjs";
import {Connectors} from "../connectors.mjs";

// These are synthetic connector descriptions. Discovery never reads an installed
// agent's own configuration and all launch/setup hooks are in-memory spies.
const secret="FAKE_CREDENTIAL_X9";
const member=(id,name,overrides={})=>({id,name,kind:"acp",program:id,status:"ready",takes:t=>t==="http",...overrides});
const source=(name,program="codex",scope="",overrides={})=>({
  name,kind:"online",transport:"http",share:"yes",from:[{program,scope}],
  headers:[{name:"Authorization",value:secret}],url:"https://example.invalid/?key="+secret,
  command:"tool-"+secret,env:{token:secret},...overrides,
});
function fixture(t){
  const home=fs.mkdtempSync(path.join(os.tmpdir(),"abra-route-"));
  t.after(()=>fs.rmSync(home,{recursive:true,force:true}));
  const a={id:"one",folder:path.join(home,"A")},b={id:"two",folder:path.join(home,"B")};
  const state={sources:[],on:new Set(),installs:new Set(["keynote"]),opened:[],setup:[],attempts:0};
  const members=new Map([
    ["codex",member("codex","Codex")],["claude",member("claude","Claude")],
    ["limited",member("limited","Limited",{takes:()=>false})],
    ["missing",member("missing","Missing",{status:"missing"})],
    ["api",member("api","Direct",{kind:"openai"})],
  ]);
  const mac={
    list:()=>["keynote","blender"].map(id=>({id,label:id,installed:state.installs.has(id)})),
    open:async id=>{state.opened.push(id)},
  };
  const connectors={
    find:()=>state.sources,
    list:()=>state.sources.map(c=>({name:c.name,on:state.on.has(c.name)})),
    set:()=>{state.attempts++;throw new Error("Unexpected global sharing change");},
  };
  const setup=async(name,url)=>{state.setup.push({name,url});return {ignored:secret}};
  const create=()=>createRoutes({home,mac,connectors,members,providers:[{id:"github"},{id:"figma"}],folderOf:p=>p.folder,setup});
  const app=create();
  const find=(id,project=a)=>app.list(project).find(r=>r.id===id);
  const act=(id,action,connector,project=a)=>app.act(project,{id,action,values:{connector,token:secret}});
  const disk=()=>fs.readdirSync(path.join(home,"connections")).map(f=>fs.readFileSync(path.join(home,"connections",f),"utf8")).join("\n");
  t.after(()=>assert.equal(state.attempts,0,"binding must never mutate connector sharing"));
  return {a,b,state,members,app,create,find,act,disk};
}

test("Mac installation is distinct from enabling a project launch and all actions recheck availability",async t=>{
  const {a,b,find,act,state,create}=fixture(t);
  assert.equal(find("keynote").installed,true);
  assert.equal(find("keynote").connected,false);
  assert.equal(find("blender").installed,false);
  assert.equal(find("photoshop"),undefined);
  await assert.rejects(act("keynote","open"),{status:409});
  await assert.rejects(act("blender","connect"),{status:409});
  await act("keynote","connect");
  assert.equal(create().list(a).find(r=>r.id==="keynote").connected,true);
  assert.equal(find("keynote",b).connected,false);
  assert.deepEqual(state.opened,[]);
  await act("keynote","open");
  state.installs.clear();
  assert.equal(find("keynote").connected,false);
  await assert.rejects(act("keynote","open"),{status:409});
  await act("keynote","disconnect");
  state.installs.add("keynote");
  await assert.rejects(act("keynote","open"),{status:409});
  assert.deepEqual(state.opened,["keynote"]);
});

test("Blender scene checks use a scoped MCP binding independently from the Mac launch link",async t=>{
  const {state,a,b,find,act,app,create,disk}=fixture(t);
  const id="agent-blender";
  state.installs.add("blender");
  assert.equal(find(id),undefined);
  await act("blender","connect");
  assert.equal(find("blender").connected,true);
  assert.equal(find(id),undefined);
  state.sources=[source("blender-mcp","claude",a.folder,{kind:"local"}),source("slack")];
  const route=find(id);
  assert.equal(route.kind,"agent");
  assert.equal(route.connected,false);
  assert.deepEqual(route.options.map(c=>c.label),["blender-mcp · Claude"]);
  const option=route.options[0].id;
  assert.equal(find(id,b),undefined);
  await assert.rejects(act(id,"connect",option,b),{status:404});
  await assert.rejects(act(id,"connect",find("slack").options[0].id),{status:409});
  await assert.rejects(act(id,"draft"),{status:409});
  await act(id,"connect",option);
  assert.deepEqual(create().resolve(a,id),{id:option,server:"blender-mcp",agent:"claude"});
  assert.equal(app.resolve(b,id),null);
  await act("blender","disconnect");
  assert.equal(find("blender").connected,false);
  assert.equal(find(id).connected,true);
  const draft=await act(id,"draft");
  assert.equal(draft.agent,"claude");
  assert.match(draft.text,/blender-mcp.+read-only.+active Blender scene/);
  assert.match(draft.text,/object count.+camera.+resolution/);
  assert.ok(!JSON.stringify([route,draft,disk()]).includes(secret));
  for(const action of ["open","register","setup","login"])await assert.rejects(act(id,action),{safe:true});
  assert.deepEqual(state.opened,[]);
  assert.deepEqual(state.setup,[]);
  state.sources=[];
  assert.equal(find(id).connected,false);
  assert.ok(find(id).problem);
  assert.equal(app.resolve(a,id),null);
  await assert.rejects(act(id,"draft"),{status:409});
  await act(id,"disconnect");
  assert.equal(find(id),undefined);
});

test("Blender MCP aliases appear without granting launch or offering remote setup",t=>{
  const {state,find}=fixture(t);
  const names=["Blender","mcp_blender","blenderMCP","Blender-MCP-Server","mcp-server-blender","mcp-for-blender"];
  state.sources=[...names.map(name=>source(name)),source("unrelated-blender-addon"),
    source("blender-mcp","codex","",{share:"off"}),source("blender_mcp","missing")];
  const route=find("agent-blender");
  assert.deepEqual(route.options.map(c=>c.label),names.map(name=>name+" · Codex"));
  assert.equal(find("blender").connected,false);
  assert.equal(find("blender").installed,false);
  for(const key of ["setup","custom","login"])assert.equal(route[key],undefined);
});

test("Scoped MCP binding selects only the owning project and agent, without leaking setup credentials",async t=>{
  const {state,a,b,act,find,app,create,disk}=fixture(t);
  state.sources=[source("mcp-github","claude",a.folder),source("slack")];
  const route=find("agent-github");
  assert.equal(route.kind,"agent");
  assert.equal(route.connected,false);
  assert.equal(route.options.length,1);
  const [option]=route.options;
  assert.deepEqual(Object.keys(option).sort(),["id","label"]);
  assert.equal(option.label,"mcp-github · Claude");
  assert.match(option.id,/^[a-f0-9]{24}$/);
  assert.equal(find("agent-github",b),undefined);
  await assert.rejects(act("agent-github","connect",find("slack").options[0].id),{status:409});
  await assert.rejects(act("agent-github","connect",option.id,b),{status:404});
  await assert.rejects(act("github","connect",option.id),{status:404});
  assert.deepEqual(await act("agent-github","connect",option.id),{ok:true});
  assert.equal(create().list(a).find(x=>x.id==="agent-github").connected,true);
  for(const action of ["connect","disconnect","draft"]){
    await assert.rejects(app.act(a,{id:"agent-github",action,bindingId:null,values:{connector:option.id}}),
      {status:409,message:/connection changed/i});
  }
  const selected=find("agent-github");
  assert.equal(selected.bindingId,option.id);
  const linked=app.agentLabels(a);
  assert.equal(linked.length,1);
  assert.equal(linked[0].id,"agent-github");
  assert.equal(linked[0].label,option.label);
  assert.equal(linked[0].attention,false);
  assert.deepEqual(Object.keys(linked[0]).sort(),["agent","asset","attention","id","label","name"]);
  assert.deepEqual(app.agentLabels(b),[]);
  const draft=await act("agent-github","draft");
  assert.equal(draft.agent,"claude");
  assert.match(draft.text,/mcp-github/);
  assert.deepEqual(Object.keys(draft).sort(),["agent","text"]);
  assert.deepEqual(state.setup,[]);
  for (const payload of [app.list(a),draft,disk()]) {
    assert.ok(!JSON.stringify(payload).includes(secret));
    assert.ok(!JSON.stringify(payload).includes(a.folder));
  }
  state.sources=[];
  assert.equal(find("agent-github").connected,false);
  assert.ok(find("agent-github").problem);
  assert.equal(app.agentLabels(a)[0].attention,true);
  await assert.rejects(act("agent-github","draft"),{status:409});
  await act("agent-github","disconnect");
  assert.equal(find("agent-github"),undefined);
});

test("Disabled, unavailable and unrelated connectors cannot authorize drafts",async t=>{
  const {state,members,find,act}=fixture(t);
  state.sources=[source("slack","codex","",{share:"off"}),source("canva","missing"),source("framer","api"),
    source("notion with spaces"),source("mcp-google-workspace")];
  for(const id of ["slack","canva","framer","notion"])assert.deepEqual(find(id).options,[]);
  assert.equal(find("custom").options.length,1);
  assert.equal(find("drive").options.length,1);
  const choice=find("drive").options[0].id;
  await assert.rejects(act("notion","connect",choice),{status:409});
  await act("drive","connect",choice);
  assert.equal(find("sheets").connected,false);
  members.get("codex").status="missing";
  await assert.rejects(act("drive","draft"),{status:409});
  assert.equal(find("drive").connected,false);
  members.get("codex").status="ready";
  await act("drive","disconnect");
  await assert.rejects(act("drive","draft"),{status:409});
  assert.equal(find("drive").connected,false);
});

test("Shared options require prior opt-in, supported transport and continued authorization",async t=>{
  const {state,find,act,b}=fixture(t);
  state.sources=[source("my-bridge","external")];
  assert.equal(find("custom").options.length,0);
  state.on.add("my-bridge");
  const options=find("custom").options;
  assert.deepEqual(options.map(x=>x.label),["my-bridge · Codex","my-bridge · Claude"]);
  await act("custom","connect",options[1].id);
  assert.equal((await act("custom","draft")).agent,"claude");
  assert.equal(find("custom",b).connected,false);
  state.on.clear();
  assert.equal(find("custom").connected,false);
  await assert.rejects(act("custom","draft"),{status:409});
  await act("custom","disconnect");
  state.on.add("my-bridge");
  assert.equal(find("custom").connected,false);
  assert.equal(state.on.has("my-bridge"),true);
});

test("Vendor setup invokes only the fixed endpoint, never marks a connection ready or replaces existing registrations",async t=>{
  const {a,state,app,find,act}=fixture(t);
  const route=find("agent-figma");
  assert.equal(route.setup.name,"figma");
  const result=await app.act(a,{id:route.id,action:"setup",values:{name:"other",url:"https://example.invalid/",token:secret}});
  assert.deepEqual(result,{ok:true});
  assert.deepEqual(state.setup,[{name:"figma",url:"https://mcp.figma.com/mcp"}]);
  assert.equal(find(route.id).connected,false);
  state.sources=[source("figma","codex","",{share:"off"})];
  assert.equal(find(route.id).setup,undefined);
  await assert.rejects(act(route.id,"setup"),{safe:true});
  await assert.rejects(act("unknown","setup"),{status:404});
  await assert.rejects(act("keynote","setup"),{safe:true});
  assert.equal(state.setup.length,1);
});

test("An agent with a disabled copy cannot borrow another program's enabled status",t=>{
  const {state,a,b,find}=fixture(t);
  state.sources=[source("slack","codex","",{from:[
    {program:"claude",enabled:true},{program:"codex",enabled:false},
    {program:"claude",enabled:false,scope:a.folder},
  ]})];
  assert.deepEqual(find("slack",a).options,[]);
  assert.deepEqual(find("slack",b).options.map(c=>c.label),["slack · Claude"]);
});

test("Custom registration is separate from official endpoints, cannot replace settings and needs binding after rescan",async t=>{
  const {a,state,app,find}=fixture(t);
  const register=(id,url,name="research")=>app.act(a,{id,action:"register",values:{name,url}});
  const url="https://tools.example.com/mcp";
  for(const bad of ["http://host.com","https://localhost/mcp","https://127.0.0.1/mcp","https://host.com:9000","https://host.com/key?secret=X","https://example.com/..","https://user@host.com","https://host.com/#token","https://host.com/;run","https://host.com/$(test)"]){
    await assert.rejects(register("custom",bad),{safe:true});
  }
  await assert.rejects(register("custom",url,"-name"),{safe:true});
  for(const id of ["flora","computer","blender"])await assert.rejects(register(id,url),{safe:true});
  assert.deepEqual(state.setup,[]);
  await register("custom",url);
  assert.equal(find("custom").connected,false);
  state.sources=[source("custom-research")];
  await assert.rejects(register("custom",url),{status:409});
  await register("gmail",url);
  assert.deepEqual(state.setup,[{name:"custom-research",url},{name:"gmail-mcp",url}]);
  state.sources.push(source("gmail-mcp"));
  assert.equal(find("gmail").options.length,1);
  assert.equal(find("gmail").connected,false);
  state.sources.push(source("figma","claude"));
  assert.equal(find("agent-figma").setup.name,"figma");
});

test("Search & AI visibility routes use official endpoints, check sign-in targets and isolate drafts by project",async t=>{
  const {act,state,find,b}=fixture(t);
  for(const [name,url] of [
    ["promptwatch","https://server.promptwatch.com/mcp"],
    ["searchable","https://app.searchable.com/api/mcp-server/mcp"],
    ["profound","https://mcp.tryprofound.com/mcp"],
  ]){
    state.sources=[];
    assert.deepEqual(find(name).setup,{name,url});
    await act(name,"setup");
    assert.deepEqual(state.setup.at(-1),{name,url});
    assert.equal(find(name).connected,false);
    state.sources=[source(name,"codex","",{share:"sign-in"})];
    await assert.rejects(act(name,"login"),{safe:true});
    state.sources=[source(name,"codex","",{url,share:"sign-in",headers:[]})];
    state.sources[0].from[0].vendorLogin=true;
    assert.deepEqual(find(name).login,{name,url});
    await act(name,"login");
    assert.equal(find(name).connected,false);
    await act(name,"connect",find(name).options[0].id);
    assert.equal(find(name,b).connected,false);
    assert.match((await act(name,"draft")).text,/read-only.+28 complete days/);
    assert.ok(!JSON.stringify(find(name)).includes(secret));
  }
});

test("A duplicate Claude entry cannot suppress or impersonate Codex browser sign-in",async t=>{
  const {a,find,state,act}=fixture(t);
  const home=path.dirname(a.folder);
  const connectors=new Connectors({home,userHome:home});
  const url="https://server.promptwatch.com/mcp";
  fs.mkdirSync(path.join(home,".codex"));
  const scan=(codex,other,extra="")=>{
    fs.writeFileSync(path.join(home,".codex","config.toml"),'[mcp_servers.promptwatch]\nurl = "'+codex+'"\n'+extra);
    fs.writeFileSync(path.join(home,".claude.json"),JSON.stringify({mcpServers:{promptwatch:{url:other}}}));
    state.sources=connectors.find();
    return find("promptwatch");
  };
  const different="https://example.invalid/mcp";
  assert.equal(scan(url,different).login?.url,url);
  await act("promptwatch","login");
  assert.equal(scan(different,url).login,undefined);
  await assert.rejects(act("promptwatch","login"),{safe:true});
  assert.equal(scan(url,url,"enabled = false").login,undefined);
  assert.equal(scan(url,url,'bearer_token_env_var = "EXAMPLE"').login,undefined);
  assert.equal(scan(url,url).login?.url,url);
});

test("several custom agent connectors in one category persist only in the selected project",async t=>{
  const {a,b,state,app,create,find,disk}=fixture(t);
  state.sources=[source("reader-one"),source("reader-two")];
  const custom=find("custom");
  const bind=(connector,category="Team & projects")=>app.act(a,{id:"custom",action:"connect",values:{connector,category}});
  const [one,two]=custom.options;
  const {route}=await bind(one.id);
  const next=await bind(two.id);
  assert.notEqual(route,next.route);
  assert.equal(find(route,b),undefined);
  assert.equal(find("custom").connected,false);
  assert.equal(find(route).category,"Team & projects");
  assert.equal(create().resolve(a,route).id,one.id);
  assert.equal((await app.act(a,{id:route,action:"draft"})).agent,one.label.split(" · ")[1].toLowerCase());
  await assert.rejects(bind(one.id),/already/);
  await assert.rejects(bind(two.id,"Unknown"),/category/);
  assert.equal(disk().includes(secret),false);
  state.sources=[];
  assert.equal(find(route).connected,false);
  await assert.rejects(app.act(a,{id:route,action:"draft"}),/Connect/);
  await app.act(a,{id:route,action:"disconnect"});
  assert.equal(find(route),undefined);
  assert.ok(find(next.route));
});
