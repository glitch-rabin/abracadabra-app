import { test } from "node:test";
import assert from "node:assert/strict";
import { createConnectedTools, previewAccess } from "../web/ui/connected-tools.js";
import { desktopColumns } from "../web/ui/tool-catalog.js";

// A local UI double lets us exercise the routing boundary without a Mac,
// providers or a server. Discovery controls belong to the caller.
function fixture(t) {
  const calls = [], storage = new Map();
  const stub = (key, value) => {
    const previous = Object.getOwnPropertyDescriptor(globalThis,key);
    Object.defineProperty(globalThis,key,{value,configurable:true});
    t.after(()=>previous ? Object.defineProperty(globalThis,key,previous) : delete globalThis[key]);
  };
  stub("location",{search:""});
  stub("requestAnimationFrame",()=>{});
  stub("sessionStorage",{getItem:key=>storage.get(key),setItem:(key,value)=>storage.set(key,value)});
  stub("window",{dispatchEvent(){}});
  const el = (tag, attrs={}, ...children) => ({
    tag, ...attrs, children:children.flat().filter(Boolean), dataset:{}, style:{},
    value:tag==="select" ? children.flat()[0]?.value : "", selectedIndex:0,
    setAttribute(key,value){ this[key]=value; },
    append(...items){ this.children.push(...items); },
    replaceChildren(...items){ this.children=items; },
    addEventListener(){}, focus(){}, querySelectorAll(){ return []; },
    close(){ this.open=false; }, showModal(){ this.open=true; },
  });
  const scan = el("div");
  const open = (live,options={}) => createConnectedTools({el, icon:()=>el("svg"), discovery:[scan],
    rescan:async()=>calls.push("rescan"), live, openLive:(...args)=>calls.push(args),...options});
  function flatten(node) {
    return [node,...(node.children || []).flatMap(flatten)];
  }
  const find = (root,label) => flatten(root).find(node=>node["aria-label"]===label);
  return {calls, open, find, flatten, scan, storage};
}

test("desktop shows setup destinations without claiming access and preserves discovery controls",async t=>{
  const {calls,open,find,flatten,scan} = fixture(t);
  const root = open(true);
  assert.deepEqual(calls,[]);
  const tools = desktopColumns.flat().flatMap(group=>group.tools);
  assert.deepEqual(new Set(tools.map(t=>t.target)),new Set(["classic","agents","tools","phone","studio","socials"]));
  assert.equal(flatten(root).some(node=>node.class==="ct-ready"),false);
  for (const tool of tools) {
    find(root,"Open "+tool.name).onclick();
    assert.deepEqual(calls.at(-1),[tool.target,tool.destination || tool.id]);
  }
  assert.ok(calls.some(([target,id])=>target==="classic" && id==="pixelmator-pro"));
  assert.equal(find(root,"Open Figma"),undefined);
  find(root,"Connectors on this Mac").onclick();
  assert.ok(flatten(flatten(root).find(node=>node.tag==="dialog")).includes(scan));
  await find(root,"Scan again").onclick();
  assert.equal(calls.at(-1),"rescan");
});

test("desktop cannot show a simulated connection even with sandbox storage and the old filter link",t=>{
  const {calls,open,find,flatten,storage} = fixture(t);
  storage.set("abracadabra.sandbox.tools.v1",JSON.stringify({access:{figma:"ask"},installed:["blender"],defaults:{},custom:[]}));
  location.search="?filter=providers";
  const root = open(true,{showPreviews:true});
  assert.equal(find(root,"Previews"),undefined);
  assert.equal(find(root,"Available"),undefined);
  assert.ok(find(root,"Open KIE"));
  assert.equal(find(root,"Preview LinkedIn"),undefined);
  assert.equal(previewAccess("figma"),null);
  assert.equal(flatten(root).some(node=>node.class==="ct-ready"),false);
  assert.deepEqual(calls,[]);
  location.search="";
  const sandbox = open(false);
  assert.ok(find(sandbox,"Manage Figma"));
  assert.ok(find(sandbox,"Connect LinkedIn"));
  assert.equal(previewAccess("linkedin"),null);
});

const project = {id:"project-1",name:"Project one"};
const tick = () => new Promise(r=>setImmediate(r));
const session = () => ({
  id:"analytics",name:"Analytics",group:"Growth",asset:"analytics.svg",help:"Choose a property",
  fields:[{id:"propertyId",label:"Property"},{id:"credentials",label:"Credentials",type:"textarea",secret:true}],
  connected:false,
});

test("desktop scope, verified connection, sync, edit, Growth and disconnect use the selected project", async t=>{
  const {open,find,flatten,storage} = fixture(t);
  const tool = session(), requests=[],opened=[],updates=[];
  const api = async(path,body)=>{
    assert.equal(path,"/api/integrations/project-1");
    if (!body) return {providers:[structuredClone(tool)]};
    requests.push(body);
    assert.equal(body.id,"analytics");
    if (body.action==="disconnect") tool.connected=false;
    if (body.action==="connect") {
      if (body.values.credentials!=="placeholder") throw new Error("Invalid credentials");
      Object.assign(tool,{connected:true,values:{propertyId:body.values.propertyId},label:"Property",
        syncedAt:"2026-12-01T13:00:00Z",report:{metrics:{users:"Users"},details:[{title:"Users",detail:"10"}]}});
    }
  };
  const root=open(true,{api,project,initialTool:"analytics",openGrowth:id=>opened.push(id),onUpdate:()=>updates.push(true)});
  await tick();
  const dialog = flatten(root).find(n=>n.tag==="dialog");
  const submit = ()=>flatten(dialog).find(n=>n.tag==="form").onsubmit({preventDefault(){}});
  assert.equal(dialog.open,true);
  assert.ok(flatten(root).some(n=>n.text===project.name));
  find(dialog,"Property").value="123";
  find(dialog,"Credentials").value="invalid";
  await submit();
  assert.equal(find(dialog,"Credentials").value,"");
  assert.ok(find(root,"Connect Analytics"));
  assert.equal(flatten(dialog).find(n=>n.role==="alert").textContent,"Invalid credentials");
  find(dialog,"Credentials").value="placeholder";
  await submit();
  assert.ok(find(root,"Manage Analytics"));
  assert.ok(flatten(dialog).some(n=>n.text==="Users"));
  await find(dialog,"Refresh").onclick();
  find(dialog,"Open in Growth").onclick();
  assert.deepEqual(opened,["analytics"]);
  assert.equal(storage.size,0);
  find(root,"Manage Analytics").onclick();
  find(dialog,"Edit connection").onclick();
  assert.equal(find(dialog,"Property").value,"123");
  assert.equal(find(dialog,"Credentials").value,"");
  find(dialog,"Cancel").onclick();
  find(dialog,"Disconnect").onclick();
  assert.equal(requests.at(-1).action,"refresh");
  await find(dialog,"Disconnect").onclick();
  assert.ok(find(root,"Connect Analytics"));
  assert.deepEqual(requests.map(r=>r.action),["connect","connect","refresh","disconnect"]);
  assert.equal(updates.length,3);
});

test("live app permissions and file exchange use the native app ID and matching project", async t=>{
  const {open,find,calls}=fixture(t);
  const app={id:"pixelmator-pro",installed:true,enabled:false};
  const root=open(true,{project,api:async(path,body)=>{
    if(!body) return {providers:[],macApps:[{...app}]};
    assert.equal(path,"/api/projects/project-1/studio-apps");
    assert.equal(body.app,app.id);
    app.enabled=body.enabled;
  }});
  await tick();
  find(root,"Connect Pixelmator Pro").onclick();
  await find(root,"Connect").onclick();
  assert.equal(app.enabled,true);
  find(root,"Open file exchange").onclick();
  assert.deepEqual(calls,[["classic",app.id]]);
  find(root,"Manage Pixelmator Pro").onclick();
  find(root,"Disconnect").onclick();
  await find(root,"Disconnect").onclick();
  assert.equal(app.enabled,false);
});

test("failures can be retried and non-analytics connections show only returned details",async t=>{
  const {open,find,flatten}=fixture(t);
  let fail=true;
  const root=open(true,{project,openGrowth:()=>assert.fail(),api:async()=>{
    if (fail) throw new Error("offline");
    return {providers:[{id:"figma",name:"Figma",group:"Design",connected:true,
      report:{details:[{title:"File",detail:"New launch"}]}}]};
  }});
  await tick();
  assert.equal(find(root,"Manage Figma"),undefined);
  fail=false;
  await find(root,"Retry").onclick();
  find(root,"Manage Figma").onclick();
  assert.ok(flatten(root).some(n=>n.text==="New launch"));
  assert.equal(find(root,"Open in Growth"),undefined);
});

test("desktop binds an agent connector only after selection and explicit confirmation, and opens a draft", async t=>{
  const {open,find,flatten}=fixture(t);
  const route={id:"slack",kind:"agent",group:"Collaboration",name:"Slack",connected:false,
    help:"Use a connector configured for an agent.",options:[]};
  const calls=[],drafts=[];
  const root=open(true,{project,openAgent:id=>drafts.push(id),api:async(path,body)=>{
    assert.equal(path,"/api/integrations/project-1");
    if (!body) return {providers:[],routes:[structuredClone(route)]};
    calls.push(body);
    route.connected=body.action==="connect";
    route.label=route.options[0]?.label;
  }});
  await tick();
  find(root,"Connect Slack").onclick();
  assert.equal(find(root,"Bind"),undefined);
  assert.ok(find(root,"On this Mac"));
  route.options=[{id:"choice-42",label:"Team Slack · Claude"}];
  await find(root,"Rescan").onclick();
  const select = find(root,"Agent connector");
  assert.ok(select);
  assert.equal(find(root,"Bind").disabled,true);
  assert.deepEqual(calls,[]);
  select.value="choice-42";
  select.onchange();
  await find(root,"Bind").onclick();
  assert.deepEqual(calls,[{action:"connect",id:"slack",values:{connector:"choice-42"}}]);
  assert.ok(flatten(root).some(n=>n.text===route.label));
  assert.deepEqual(drafts,[]);
  find(root,"Open chat draft").onclick();
  assert.deepEqual(drafts,["slack"]);
  find(root,"Manage Slack").onclick();
  find(root,"Disconnect").onclick();
  await find(root,"Disconnect").onclick();
  assert.ok(find(root,"Connect Slack"));
  assert.equal(calls.at(-1).action,"disconnect");
});

test("desktop checks app installation and waits for separate intent to open the app", async t=>{
  const {open,find}=fixture(t);
  const route={id:"blender",kind:"mac",group:"3D",name:"Blender",connected:false,installed:false};
  const calls=[];
  const root=open(true,{project,api:async(path,body)=>{
    if (!body) return {providers:[],routes:[structuredClone(route)]};
    calls.push(body);
    if (body.action==="connect") route.connected=true;
  }});
  await tick();
  find(root,"Manage Blender").onclick();
  assert.equal(find(root,"Connect"),undefined);
  route.installed=true;
  await find(root,"Rescan").onclick();
  await find(root,"Add launch shortcut").onclick();
  assert.deepEqual(calls,[{id:"blender",action:"connect",values:{}}]);
  await find(root,"Open app").onclick();
  assert.deepEqual(calls.at(-1),{id:"blender",action:"open"});
});

test("Codex setup confirms the endpoint, waits for sign-in and requires explicit binding", async t=>{
  const {open,find,flatten}=fixture(t);
  const route={id:"flora",kind:"agent",group:"Image and video",name:"FLORA",connected:false,options:[],
    setup:{name:"flora",url:"https://agents.flora.ai/mcp"}};
  const calls=[];
  const root=open(true,{project,api:async(path,body)=>{
    if (!body) return {providers:[],routes:[structuredClone(route)]};
    calls.push(body);
    if (body.action==="connect") route.connected=true;
  }});
  await tick();
  find(root,"Connect FLORA").onclick();
  find(root,"Set up in Codex").onclick();
  assert.ok(flatten(root).some(n=>n.text===route.setup.url));
  assert.ok(flatten(root).some(n=>n.text?.includes?.("outside this project")));
  find(root,"Cancel").onclick();
  assert.deepEqual(calls,[]);
  find(root,"Set up in Codex").onclick();
  await find(root,"Add to Codex").onclick();
  assert.deepEqual(calls,[{action:"setup",id:"flora"}]);
  assert.ok(flatten(root).some(n=>n.text==="codex mcp login flora"));
  assert.equal(find(root,"Bind"),undefined);
  assert.equal(find(root,"Manage FLORA"),undefined);
  route.options=[{id:"flora-codex",label:"flora · Codex"}];
  delete route.setup;
  await find(root,"Rescan").onclick();
  assert.equal(find(root,"Set up in Codex"),undefined);
  assert.equal(find(root,"Bind").disabled,true);
  assert.equal(calls.length,1);
  const select=find(root,"Agent connector");
  select.value="flora-codex";
  select.onchange();
  await find(root,"Bind").onclick();
  assert.deepEqual(calls.at(-1),{action:"connect",id:"flora",values:{connector:"flora-codex"}});
  assert.ok(find(root,"Open chat draft"));
});

test("Custom MCP registration previews the exact server address and needs review, rescan and binding",async t=>{
  const {open,find,flatten}=fixture(t);
  const route={id:"custom",name:"Custom MCP connector",group:"Custom",kind:"agent",custom:"custom",options:[]};
  const calls=[];
  const root=open(true,{project,api:async(path,body)=>{
    if(!body)return {providers:[],routes:[route]};
    calls.push(body);
  }});
  await tick();
  find(root,"Connect Custom MCP connector").onclick();
  find(root,"Add MCP server").onclick();
  find(root,"Server name").value="ops";
  find(root,"Server URL").value="https://example.com/mcp?token=bad";
  find(root,"Review server").onclick();
  assert.equal(find(root,"Add to Codex"),undefined);
  const url="https://example.com/mcp";
  find(root,"Server URL").value=url;
  find(root,"Review server").onclick();
  assert.ok(flatten(root).some(n=>n.text===url));
  assert.deepEqual(calls,[]);
  await find(root,"Add to Codex").onclick();
  assert.deepEqual(calls,[{id:"custom",action:"register",values:{url,name:"ops"}}]);
  assert.ok(find(root,"Rescan"));
  assert.equal(find(root,"Bind"),undefined);
});

test("Missing bindings can be removed without restoring connector access",async t=>{
  const {open,find,flatten}=fixture(t);
  const route={id:"gmail",name:"Gmail",group:"Custom",kind:"agent",saved:true,problem:"Unavailable",options:[]};
  const calls=[];
  const root=open(true,{project,api:async(path,body)=>{
    if(!body)return {providers:[],routes:[route]};
    calls.push(body);
  }});
  await tick();
  find(root,"Connect Gmail").onclick();
  find(root,"Disconnect").onclick();
  await find(root,"Disconnect").onclick();
  assert.deepEqual(calls,[{id:"gmail",action:"disconnect"}]);
});

test("Blender rescan offers independent scene, app and window choices without implicit access",async t=>{
  const {open,find,flatten}=fixture(t);
  const app={id:"blender",name:"Blender",kind:"mac",installed:true,connected:false};
  const scene={id:"agent-blender",name:"Blender via agent",kind:"agent",options:[{id:"pick",label:"Blender MCP · Claude"}]};
  const calls=[],drafts=[];
  let ready=false;
  const root=open(true,{project,openAgent:id=>drafts.push(id),api:async(path,body)=>{
    if(!body)return {providers:[],routes:structuredClone(ready?[app,scene]:[app])};
    calls.push(body);
    if(body.action==="connect" && body.id==="agent-blender")scene.connected=true;
  }});
  await tick();
  find(root,"Connect Blender").onclick();
  assert.ok(flatten(root).some(n=>n.text?.includes?.("No Blender MCP connector detected")));
  assert.ok(find(root,"Add launch shortcut"));
  assert.ok(find(root,"Control on this Mac"));
  ready=true;
  await find(root,"Rescan").onclick();
  assert.ok(find(root,"Open or control Blender"));
  find(root,"Work with a scene").onclick();
  assert.deepEqual(calls,[]);
  assert.equal(find(root,"Agent connector").value,"pick");
  await find(root,"Bind").onclick();
  assert.deepEqual(calls,[{id:"agent-blender",action:"connect",values:{connector:"pick"}}]);
  assert.deepEqual(drafts,[]);
  find(root,"Review scene check").onclick();
  assert.deepEqual(drafts,["agent-blender"]);
});
