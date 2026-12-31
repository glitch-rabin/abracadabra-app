import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { createLinks } from "../server/integrations/index.mjs";
import { catalog, desktopColumns } from "../web/ui/tool-catalog.js";
import { desktopGroups, sections, studioProviderIds } from "../web/ui/connection-groups.js";

// Exercise the server's real product definitions with zero credentials,
// discovery roots or live app hooks. This file can't contain a saved store.
function fixture() {
  const apps = [
    {id:"preview", installed:true, enabled:true},
    {id:"photoshop", installed:true, enabled:false},
    {id:"pixelmator-pro", installed:false, enabled:true},
  ];
  const links = createLinks({
    home:fileURLToPath(import.meta.url), store:{folderOf:()=>""}, studio:{},
    studioApps:{roots:[], list:()=>({apps})},
    members:new Map(), connectors:{find:()=>[], list:()=>[]},
  });
  const {providers, routes, macApps} = links.list({id:"fixture"});
  const rows = [...providers,...routes];
  const control = {id:"app-control", name:"App control", connected:false};
  const groups = section => desktopGroups(rows,macApps,section,control).flat();
  return {rows, groups, providers, routes, macApps, control};
}
const tools = groups => groups.flatMap(group=>group.tools);
const ids = groups => tools(groups).map(tool=>tool.id).sort();
const lookup = (groups,id) => tools(groups).find(tool=>tool.id===id);

test("All contains each catalog product, supported direct integration and desktop destination exactly once",()=>{
  const {groups,providers,routes} = fixture();
  const all = groups("All");
  const expected = new Set([
    ...catalog.map(tool=>tool.id),
    ...providers.map(tool=>tool.id),
    ...desktopColumns.flat().flatMap(group=>group.tools.map(tool=>tool.id)),
    "app-control", "custom",
  ]);
  assert.deepEqual(ids(all),[...expected].sort());
  assert.ok(all.every(group=>group.tools.length));
  const byMethod = tools(all).flatMap(tool=>tool.alternate ? [tool,tool.alternate] : [tool]);
  for (const route of routes) {
    assert.deepEqual(byMethod.filter(tool=>tool.id===route.id),[route]);
  }
  const studio = all.find(group=>group.title==="Studio providers");
  assert.deepEqual(studio.tools.map(t=>t.id),studioProviderIds);
  assert.ok(studioProviderIds.includes("kie") && studioProviderIds.includes("fal"));
});

test("the four sections partition the current catalog without losing or repeating a product",()=>{
  const {groups} = fixture();
  assert.deepEqual(sections,["All","Studio","Growth","Workspace","This Mac"]);
  const all = groups("All");
  const examples = {
    Studio:["figma","fal","elevenlabs","kie","topaz"],
    Growth:["analytics","search-console","meta-ads","attio","linkedin"],
    Workspace:["agents","custom","github","drive","linear","slack"],
    "This Mac":["app-control","computer","keynote","preview","pixelmator","blender"],
  };
  const combined = [];
  for (const section of sections.slice(1)) {
    const subset = groups(section);
    assert.ok(subset.every(group=>group.area===section));
    assert.deepEqual(ids(subset),ids(all.filter(group=>group.area===section)));
    for (const product of examples[section]) assert.ok(lookup(subset,product),section+" should include "+product);
    combined.push(...subset);
  }
  assert.deepEqual(ids(combined),ids(all));
});

test("a bound agent is an independent method on the direct product, regardless of input order",()=>{
  const direct = Object.freeze({id:"figma",name:"Figma",connected:false});
  const agent = Object.freeze({id:"agent-figma",kind:"agent",name:"Figma via agent",connected:true,label:"Agent A"});
  for (const rows of [[agent,direct],[direct,agent]]) {
    const studio = desktopGroups(rows,[],"Studio").flat();
    const tool = lookup(studio,"figma");
    assert.equal(tool.connected,false);
    assert.deepEqual(tool.alternate,agent);
    assert.equal(lookup(studio,"agent-figma"),undefined);
    assert.equal(lookup(desktopGroups(rows,[],"Workspace").flat(),"figma"),undefined);
  }
  assert.equal(direct.alternate,undefined);
  assert.equal(lookup(desktopGroups([direct],[],"All").flat(),"figma").alternate,undefined);
});

test("agent alternates cannot persist on a shared setup shortcut between projects",()=>{
  const route = {id:"agent-kie",kind:"agent",label:"Project A",connected:true};
  const a = desktopGroups([route],[],"Studio").flat();
  const b = desktopGroups([],[],"Studio").flat();
  assert.deepEqual(lookup(a,"kie").alternate,route);
  assert.equal(lookup(b,"kie").alternate,undefined);
  assert.equal(lookup(desktopColumns.flat(),"kie").alternate,undefined);
});

test("unclassified future products stay in All under their advertised group",()=>{
  const future = [
    {id:"future",name:"Future",group:"New category"},
    {id:"agent-only",kind:"agent",group:"New category"},
    {id:"uncategorized",name:"Other tool"},
  ];
  const all = desktopGroups(future,[],"All").flat();
  assert.deepEqual(ids(all.filter(group=>group.title==="New category")),["agent-only","future"]);
  assert.deepEqual(ids(all.filter(group=>group.title==="Other")),["uncategorized"]);
  for (const section of sections.slice(1)) {
    const subset = desktopGroups(future,[],section).flat();
    for (const product of future) assert.equal(lookup(subset,product.id),undefined);
  }
});

test("desktop file exchange honors the project toggle and installation, with app control opt-in",()=>{
  const {groups,rows,macApps} = fixture();
  const mac = groups("This Mac");
  assert.equal(lookup(mac,"preview").connected,true);
  assert.equal(lookup(mac,"photoshop").connected,false);
  assert.equal(lookup(mac,"pixelmator").app.id,"pixelmator-pro");
  assert.equal(lookup(mac,"pixelmator").connected,false);
  const other = desktopGroups(rows,macApps.map(app=>({...app,enabled:false})),"This Mac").flat();
  assert.equal(lookup(other,"app-control"),undefined);
  assert.equal(lookup(other,"preview").connected,false);
  assert.equal(lookup(mac,"preview").connected,true);
});

test("a copy without the older workspace lists no app that only opens there, except one that is still connected",()=>{
  const {rows,macApps,control} = fixture();
  const without = apps => desktopGroups(rows,apps,"This Mac",control,false).flat();
  const none = macApps.map(app=>({...app,enabled:false}));
  for (const id of ["preview","photoshop","pixelmator"]) assert.equal(lookup(without(none),id),undefined,id);
  assert.ok(lookup(without(none),"app-control"),"driving an app on this Mac needs no older workspace");
  assert.ok(lookup(without(macApps),"preview"),"one that is connected can still be let go");
  assert.ok(lookup(desktopGroups(rows,none,"This Mac",control).flat(),"preview"),"a copy that has it lists them as before");
});
