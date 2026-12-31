import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {fakeAgent, startServer} from "../../server/tests/helpers.mjs";
import {watchPage, needsTheTool} from "./window.mjs";

test("desktop stream, search brief and project-specific swarm use the real roster",async t=>{
  needsTheTool();
  const agents=["codex","claude","hermes","grok","local","gateway","antigravity"];
  const s=await startServer({agents:dir=>agents.map(id=>fakeAgent(id,path.join(dir,id+".jsonl")))});
  t.after(()=>s.stop());
  const project=(await s.post("/api/projects",{name:"Small Studio"})).body;
  const snapshot={capturedAt:"2026-12-14T03:00:00Z",projects:[{label:"Project A",limited:false,
    days:[{date:"2026-12-14",rooms:2,picture:8,video:1,page:0,sound:0}]}]};
  fs.writeFileSync(path.join(s.home,"growth-snapshot.json"),JSON.stringify(snapshot));
  async function exercise(){
    async function wait(selector,label){
      window.step=label||selector;
      for(;;){
        const el=[...document.querySelectorAll(selector)].find(el=>el.getClientRects().length && !el.disabled && (!label||el.textContent.trim()===label));
        if (el) return el;
        await new Promise(r=>setTimeout(r,35));
      }
    }
    function fill(node,value){
      node.value=value;
      node.dispatchEvent(new Event("input",{bubbles:true}));
      node.dispatchEvent(new Event("change",{bubbles:true}));
    }
    await wait(".gr-page .gf-start");
    (await wait("nav button","Visibility")).click();
    fill(await wait('[aria-label="Search brief"]'),"What question is missing?");
    (await wait("button","Save brief")).click();
    await wait(".wb-notice","Search brief saved");
    (await wait(".nav-label","Chats")).click();
    await wait("#stage #input");
    (await wait('#tree [aria-label="More for Small Studio"]')).click();
    (await wait("#menu .menu-label","Project draft")).click();
    (await wait("button","Swarm")).click();
    (await wait('.pm-trigger[data-index="1"]')).click();
    (await wait('.pm-picker:popover-open .pm-agent[data-id="antigravity"]')).click();
    await wait('.pm-trigger[data-index="1"][data-agent="antigravity"]');
    document.querySelector(".pm-picker:popover-open").hidePopover();
    (await wait("button","Save crew")).click();
    await wait("#wb-content button","Manage crew");
    fill(await wait("#wb-prompt"),"Check the search report.");
    (await wait("button","Open chat draft")).click();
    await wait("#input");
    window.step="done";
  }
  const seen=await watchPage(s.base+"/?project="+project.id,{first:"void ("+exercise+")()",dir:s.dir,open:6700,
    read:'({step:window.step,notice:document.querySelector(".wb-notice")?.textContent,text:document.querySelector("#input")?.value})'});
  assert.equal(seen.step,"done",JSON.stringify(seen));
  assert.equal(seen.text,"Check the search report.");
  const work=await fetch(s.base+"/api/workbench/"+project.id,{headers:{Cookie:s.pass}}).then(r=>r.json());
  assert.equal(work.searchBrief,"What question is missing?");
  assert.deepEqual(work.crew,["codex","antigravity","hermes"]);
  const {rooms,turns}=(await s.get("/api/state")).body;
  const room=rooms.find(r=>r.project===project.id && r.lead==="codex");
  assert.equal(room?.workerConfig?.antigravity?.count,1);
  assert.equal(room?.workerConfig?.hermes?.count,1);
  assert.equal(room?.workerConfig?.claude?.count,0);
  assert.equal(room.count,0);
  assert.equal(turns.length,0);
});
