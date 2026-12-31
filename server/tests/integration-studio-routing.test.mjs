import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRoutes } from "../integrations/routes.mjs";
import { createStudioRouting } from "../integrations/studio-routing.mjs";
import { Studio } from "../studio.mjs";
import { createRouting, nativeStatus } from "../../web/ui/studio-routing.js";

const secret = "credential-that-must-stay-private";
const brief = { kind: "video", shape: "9:16", prompt: "Film a street market\nunder the stars." };
const rejected = error => error.safe && !error.message.includes(secret);
function fixture(t) {
  const home = fs.mkdtempSync(path.join(import.meta.dirname, ".studio-routing-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const one = { id: "a", folder: path.join(home, "a") };
  const two = { id: "b", folder: path.join(home, "b") };
  const accounts = [
    { id: "kie", kind: "kie", name: "Kie", key: secret, state: async () => "key" },
    { id: "kie-2", kind: "kie", name: "Second account", state: async () => "ready" },
    { id: "higgsfield", kind: "higgsfield", name: "Higgsfield", state: async () => "missing" },
  ];
  const studio = { listed: () => [...accounts], order: () => assert.fail("unexpected generation") };
  const agents = ["codex", "claude"].map(id => ({ id, name: id.toUpperCase(), program: id, kind: "acp", status: "ready" }));
  const servers = ["fal", "render-lab", "mcp-flora"].map((name, i) => ({
    name, kind: "online", transport: "http", share: "yes", headers: { Authorization: secret },
    from: agents.map(a => ({ program: a.program, scope: i === 0 ? "" : one.folder })),
  }));
  const connectors = {
    find: () => servers, list: () => [],
    share: () => assert.fail("unexpected change to sharing"),
  };
  const routes = createRoutes({
    home, connectors, members: new Map(agents.map(a => [a.id, a])),
    mac: { list: () => [] }, folderOf: p => p.folder,
    providers: ["fal", "runway", "topaz", "elevenlabs"].map(id => ({ id })),
    setup: () => assert.fail("unexpected setup"),
  });
  const create = () => createStudioRouting({ home, studio, routes });
  const routing = create();
  const select = (id, p = one) => routing.act(p, { id, action: "select" });
  const draft = (id, fields = {}, p = one) => routing.act(p, { id, action: "draft", ...brief, ...fields });
  const bind = (id, index) => {
    const option = routes.list(one).find(r => r.id === id).options[index];
    return routes.act(one, { id, action: "connect", values: { connector: option.id } });
  };
  const saved = () => fs.readdirSync(path.join(home, "connections")).map(f =>
    fs.readFileSync(path.join(home, "connections", f), "utf8")).join("\n");
  return { one, two, accounts, agents, servers, routes, create, routing, select, draft, bind, saved };
}

test("native selections persist per project, including missing accounts, with no implicit fallback", async t => {
  const { one, two, accounts, create, routing, select, draft } = fixture(t);
  const { selected, options } = await routing.list(one);
  assert.equal(selected, "");
  assert.deepEqual(options.filter(o => o.kind === "native").map(o => [o.id, o.tool, o.ready]),
    [["kie", "kie", false], ["kie-2", "kie", true], ["higgsfield", "higgsfield", false]]);
  assert.equal(options[1].name, "Second account");
  assert.ok(!JSON.stringify(options).includes(secret));
  assert.deepEqual(options.filter(o => o.kind === "agent").map(o => o.tool),
    ["agent-fal", "flora", "magnific", "agent-runway", "photoroom", "recraft", "agent-topaz", "agent-elevenlabs"]);
  assert.ok(options.filter(o => o.kind !== "custom").every(o => o.name && o.asset && o.detail));
  assert.match((await select("higgsfield")).problem, /Install/);
  assert.equal((await create().list(one)).selected, "higgsfield");
  assert.equal((await routing.list(two)).selected, "");
  assert.equal((await select("kie-2")).problem, undefined);
  await assert.rejects(draft("kie-2"), rejected);
  accounts.splice(1, 1);
  const missing = await routing.list(one);
  assert.equal(missing.selected, "kie-2");
  assert.match(missing.problem, /unavailable/);
  await assert.rejects(select("kie-2"), rejected);
  accounts[0].state = async () => { throw Error(secret); };
  assert.ok(!JSON.stringify(await select("kie")).includes(secret));
  assert.equal((await select("")).selected, "");
  assert.equal((await create().list(one)).problem, undefined);
});

test("a bound agent receives only a read-only draft for the chosen connector and project", async t => {
  const { one, two, routing, select, draft, bind, saved, routes } = fixture(t);
  await assert.rejects(select("agent-fal"), rejected);
  await assert.rejects(select("fal"), rejected);
  await bind("agent-fal", 1);
  const view = await select("agent-fal");
  assert.equal(view.options.find(o => o.id === "agent-fal").ready, true);
  await assert.rejects(select("agent-fal", two), rejected);
  await assert.rejects(draft("agent-fal", {}, two), rejected);
  await assert.rejects(draft("flora"), rejected);
  const result = await draft("agent-fal", { agent: "spoof", server: "spoof" });
  assert.deepEqual(Object.keys(result).sort(), ["agent", "text"]);
  assert.equal(result.agent, "claude");
  for (const expected of ["fal", "video", "9:16", brief.prompt, "read-only", "approval", "cost", "access"])
    assert.ok(result.text.includes(expected), expected);
  assert.doesNotMatch(result.text, /spoof/);
  assert.ok(!saved().includes("street market") && !saved().includes(secret));
  await bind("agent-fal", 0);
  assert.match((await routing.list(one)).problem, /changed/);
  await assert.rejects(draft("agent-fal"), rejected);
  await select("agent-fal");
  assert.equal((await draft("agent-fal")).agent, "codex");
  await routes.act(one, { action: "disconnect", id: "agent-fal" });
  await assert.rejects(draft("agent-fal"), rejected);
  assert.equal((await routing.list(one)).selected, "agent-fal");
});

test("custom choices pin the exact server and agent without editing the general MCP binding", async t => {
  const { one, two, routing, routes, agents, servers, select, draft, bind, create } = fixture(t);
  await bind("custom", 0);
  const general = () => routes.list(one).find(r => r.id === "custom").label;
  const before = general();
  const options = (await routing.list(one)).options.filter(o => o.kind === "custom" && o.name.includes("render-lab"));
  assert.equal(options.length, 2);
  assert.notEqual(options[0].id, options[1].id);
  assert.match(options[1].id, /^custom-[a-f0-9]{24}$/);
  assert.match(options[1].name, /CLAUDE/);
  const { id } = options[1];
  await assert.rejects(select(id, two), rejected);
  await select(id);
  servers.reverse();
  assert.equal((await create().list(one)).selected, id);
  const result = await draft(id, { kind: "sound", shape: "" });
  assert.equal(result.agent, "claude");
  assert.match(result.text, /render-lab/);
  assert.match(result.text, /sound/);
  assert.equal(general(), before);
  agents[1].status = "sign-in";
  await assert.rejects(draft(id), rejected);
  assert.equal((await routing.list(one)).selected, id);
  agents[1].status = "ready";
  servers.find(s => s.name === "render-lab").from[1].enabled = false;
  await assert.rejects(draft(id), rejected);
  await assert.rejects(select(id), rejected);
  await assert.rejects(draft(options[0].id), rejected);
  await select(options[0].id);
  assert.equal((await draft(options[0].id)).agent, "codex");
});

test("rejects spoofed selections and malformed briefs before any draft is returned", async t => {
  const { one, routing, select, draft, bind } = fixture(t);
  await bind("flora", 0);
  await select("flora");
  for (const id of [null, {}, "custom", "custom-" + "a".repeat(24), "custom-render-lab", "../kie", "unknown"])
    await assert.rejects(select(id), rejected);
  for (const invalid of [{ prompt: "" }, { prompt: 6 }, { prompt: "\0" }, { prompt: "x".repeat(100001) },
    { kind: "other" }, { shape: "4:5\nspoof" }, { shape: {} }]) await assert.rejects(draft("flora", invalid), rejected);
  await assert.rejects(routing.act(one, { action: "generate", id: "flora" }), rejected);
  assert.equal((await routing.list(one)).selected, "flora");
  assert.match((await draft("flora", { kind: "picture", shape: "4:5" })).text, /mcp-flora/);
});

// Exercise the actual Studio save/load path with no Keychain, network or CLI.
function isolatedStudio(t, initial) {
  const home = fs.mkdtempSync(path.join(import.meta.dirname, ".studio-ids-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const file = path.join(home, "studio.json");
  if (initial) fs.writeFileSync(file, JSON.stringify(initial));
  return () => {
    const studio = new Studio({ home, emit() {}, programs: { dirs: () => [], path: () => "" } });
    for (const source of studio.listed()) source.state = async () => "ready";
    studio.kie = fields => ({
      ...fields, kind: "kie", state: async () => "ready", saveKey: async () => ({}),
      forget: async () => {}, view: async () => ({ ...fields, state: "ready" }),
    });
    const routing = createStudioRouting({ home, studio, routes: { list: () => [] } });
    const add = () => studio.addSource({ name: "Workspace", kind: "kie", key: secret });
    return { studio, routing, add, disk: () => fs.readFileSync(file, "utf8") };
  };
}

test("removing an extra Kie account and restarting never retargets the original project", async t => {
  const open = isolatedStudio(t);
  const first = open();
  const project = { id: "a" };
  const { id } = await first.add();
  assert.equal(id, "kie-2");
  await first.routing.act(project, { action: "select", id });
  await first.studio.removeSource(id);
  const restarted = open();
  const additions = await Promise.all([restarted.add(), restarted.add()]);
  assert.deepEqual(additions.map(a => a.id), ["kie-3", "kie-4"]);
  const view = await restarted.routing.list(project);
  assert.equal(view.selected, id);
  assert.match(view.problem, /unavailable/);
  assert.ok(!view.options.some(o => o.id === id));
  assert.ok(!restarted.disk().includes(secret));
});

test("legacy extra accounts, past jobs and model history all reserve their Kie IDs", async t => {
  const sources = [{ id: "kie-4", kind: "kie", name: "Existing" }];
  const jobs = [{ id: "old", source: "kie-8", state: "done" }];
  const health = { "kie-10|model": {} };
  for (const [initial, expected] of [
    [{ sources }, "kie-5"], [{ sources, jobs }, "kie-9"],
    [{ sources, jobs, health }, "kie-11"], [{ sources, jobs, health, nextKieId: 16 }, "kie-16"],
  ]) {
    const open = isolatedStudio(t, initial);
    const instance = open();
    assert.equal((await instance.add()).id, expected);
    assert.equal(open().studio.sources.get("kie-4").name, "Existing");
  }
});

test("Settings identifies the selected Studio account even if a different one is ready",async t=>{
  const {accounts,one,routing,select}=fixture(t);
  const row={id:"kie",target:"studio"};
  const initial=await routing.list(one);
  assert.equal(nativeStatus(row,initial).destination,"kie-2");
  assert.equal(nativeStatus({id:"studio",target:"classic"},initial),null);
  assert.equal(nativeStatus(row,{...initial,error:true}),null);
  assert.equal(nativeStatus({id:"higgsfield",target:"studio"},initial).connected,false);
  const selected=await select("kie-2");
  assert.deepEqual(nativeStatus(row,selected),{
    connected:true,problem:"",hint:"Second account · Ready in Studio · Default",destination:"kie-2",
  });
  accounts[0].state=async()=>"ready";
  accounts[1].state=async()=>"refused";
  const blocked=nativeStatus(row,await routing.list(one));
  assert.equal(blocked.connected,true);
  assert.equal(blocked.destination,"kie-2");
  assert.match(blocked.problem,/Second account · Replace the API key/);
  accounts[1].state=async()=>secret;
  const unsafe=await routing.list(one);
  assert.equal(unsafe.options[1].state,"unknown");
  assert.ok(!JSON.stringify(unsafe).includes(secret));
});

test("Studio never offers an agent setup whose route is absent on this installation",async t=>{
  const home=fs.mkdtempSync(path.join(import.meta.dirname,".studio-routes-"));
  t.after(()=>fs.rmSync(home,{recursive:true,force:true}));
  const routes={list:()=>[{id:"flora",kind:"agent",connected:false,options:[{id:"a"}]}]};
  const routing=createStudioRouting({home,routes,studio:{listed:()=>[]}});
  const {options}=await routing.list({id:"a"});
  assert.deepEqual(options.map(p=>[p.id,p.ready,p.detail]),[["flora",false,"Bind an agent"]]);
});

test("An interrupted selection keeps the last confirmed account visible and never replays the write",async()=>{
  const project={id:"p"};
  const before={selected:"kie-2",options:[{id:"kie-2",kind:"native"}]};
  const calls=[];
  let selected=before;
  const changed=[];
  const client=createRouting(async (path,body)=>{
    calls.push(body?.action||"read");
    if(body) {
      selected={...before,selected:""};
      throw new Error("Response lost");
    }
    return selected;
  },(owner,value)=>changed.push(value));
  await client.read(project);
  await assert.rejects(client.select(project,""),/lost/);
  assert.equal(client.get(project).selected,"kie-2");
  assert.equal(client.get(project).error,true);
  assert.equal(client.busy(project),false);
  await client.read(project);
  assert.equal(client.get(project).error,undefined);
  assert.equal(client.get(project).selected,"");
  assert.deepEqual(calls,["read","select","read"]);
  assert.deepEqual(changed.map(v=>v.selected),["kie-2","kie-2",""]);
});

test("Draft conflict refreshes only that project and never accepts a replacement binding",async t=>{
  const {one,two,bind,routing,select}=fixture(t);
  await bind("agent-fal",0);
  await select("agent-fal");
  const calls=[];
  const client=createRouting((path,body)=>{
    const project=path.endsWith("/a")?one:two;
    calls.push([project.id,body?.action||"read"]);
    return body ? routing.act(project,body) : routing.list(project);
  },()=>{});
  await client.read(one);
  await client.read(two);
  await bind("agent-fal",1);
  await assert.rejects(client.draft(one,{...brief,id:"agent-fal"}),/changed/);
  assert.match(client.get(one).problem,/changed/);
  assert.equal(client.get(two).selected,"");
  assert.deepEqual(calls,[["a","read"],["b","read"],["a","draft"],["a","read"]]);
});
