import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fakeAgent, root, startServer } from "../../server/tests/helpers.mjs";
import { needsTheTool, watchPage } from "./window.mjs";

// Run only against startServer's private desktop profile. No proxy or mocked API.
test("desktop protects project data and hands an unsent draft to the native composer", async t => {
  needsTheTool();
  const original = process.env.TMPDIR;
  process.env.TMPDIR = path.join(root, "build");
  const agents = ["codex", "claude", "hermes", "grok"];
  let s;
  t.after(async () => {
    if (original === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = original;
    await s?.stop();
  });
  s = await startServer({
    agents:dir=>agents.map(id=>fakeAgent(id,path.join(dir,id+".jsonl"),{models:"option"})),
  });
  const { body:project } = await s.post("/api/projects",{name:"Margin Press · Private desktop fixture"});
  assert.ok(project.id);
  const {body:empty} = await s.post("/api/rooms", {project:project.id,to:["claude"],one:true});
  const route = "/api/workbench/" + project.id;
  const read = (headers={}) => fetch(s.base+route,{headers:{Cookie:s.pass,...headers}});
  assert.equal((await read({Cookie:""})).status,401,"without the pass"); // s.get carries the owner's
  assert.equal((await read({"x-abracadabra-client":"phone"})).status,403);
  const first = await read();
  assert.equal(first.status,200);
  assert.match(first.headers.get("cache-control"),/no-store/);
  const baseline = await first.json();
  assert.deepEqual(baseline.rows,[],"desktop never seeds sample ads, even for a matching name");
  const row = {direction:"B",adId:"Desktop-54",spend:140,leads:20,qualified:7};
  const update = {version:baseline.version,type:"import",payload:{rows:[row]}};
  const saved = await s.post(route,update);
  assert.equal(saved.status,200);
  assert.equal(saved.body.version,baseline.version+1);
  assert.equal((await s.post(route,{version:baseline.version,type:"restore"})).status,409);
  assert.deepEqual(await (await read()).json(),saved.body);

  async function exercise(prompt) {
    const wait = async (selector, label="") => {
      window.step = label || selector;
      for (;;) {
        const node = [...document.querySelectorAll(selector)].find(el=>!el.disabled && el.getClientRects().length &&
          (!label || el.textContent.trim()===label));
        if (node) return node;
        await new Promise(resolve=>setTimeout(resolve,30));
      }
    };
    const tab = async name => (await wait("#side-tabs .nav-label",name)).closest("button").click();
    window.inbox = (await wait(".wb-inbox")).innerText;
    window.mode = (await wait(".wb-top .wb-sample")).textContent;
    await tab("Growth");
    (await wait(".gr-page nav button","Performance")).click();
    (await wait("button","Saved report")).click();
    window.ad = (await wait(".gr-record")).textContent;
    await tab("Chats");
    await wait("#stage #input");
    (await wait('#tree [aria-label="More for Margin Press · Private desktop fixture"]')).click();
    (await wait("#menu .menu-label","Project draft")).click();
    const input = await wait("#wb-prompt");
    window.projectId = input.dataset.project;
    input.value = prompt;
    input.dispatchEvent(new Event("input",{bubbles:true}));
    (await wait("#wb-content button","Open chat draft")).click();
    window.step = "native draft";
  }
  const prompt = "Review the new campaign before posting.";
  const seen = await watchPage(s.base+"/?tab=inbox&project="+project.id,{
    dir:s.dir,open:3800,first:"void ("+exercise+")("+JSON.stringify(prompt)+")",
    read:`({step:window.step, inbox:window.inbox, mode:window.mode, ad:window.ad, project:window.projectId,
      draft:document.querySelector("#input")?.value, visible:!!document.querySelector("#input")?.getClientRects().length,
      notice:document.querySelector(".wb-notice")?.innerText})`,
  });
  assert.equal(seen.step,"native draft",JSON.stringify(seen));
  assert.equal(seen.mode,"Desktop");
  assert.match(seen.inbox,/Project inbox/);
  assert.doesNotMatch(seen.inbox,/MP-27|Accept request/);
  assert.ok(seen.ad.includes(row.adId));
  assert.equal(seen.project,project.id);
  assert.ok(seen.visible && seen.draft.includes(prompt),JSON.stringify(seen));
  const {body:state} = await s.get("/api/state");
  const rooms = state.rooms.filter(room=>room.project===project.id);
  assert.ok(rooms.some(room=>room.id!==empty.id),"draft gets its own room in the selected project");
  assert.deepEqual(rooms.find(room=>room.id===empty.id).to,["claude"],"earlier empty composer retains its crew");
  for (const room of rooms) assert.deepEqual((await s.get("/api/rooms/"+room.id+"/messages")).body,[]);
  for (const id of agents) assert.deepEqual(s.prompts(path.join(s.dir,id+".jsonl")),[]);
  assert.deepEqual((await (await read()).json()).turns,[]);
});
