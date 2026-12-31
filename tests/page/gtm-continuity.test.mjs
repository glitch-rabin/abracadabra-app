import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fakeAgent, startServer } from "../../server/tests/helpers.mjs";
import { watchPage, needsTheTool } from "./window.mjs";

const to=["codex","claude"];
let s, p, other, room;
before(async()=>{
  needsTheTool();
  s=await startServer({agents:dir=>to.map((id,i)=>fakeAgent(id,path.join(dir,id+".jsonl"),
    {says:i?"Lead with the proof and link to the cases.":"Try a shorter headline for the next test."}))});
  p=(await s.post("/api/projects",{name:"Harbour"})).body.id;
  other=(await s.post("/api/projects",{name:"Compass"})).body.id;
  const route="/api/project-inbox/"+other;
  const w=(await s.post(route,{action:"create-work",title:"Choose a launch angle",body:"Which headline would you test?"})).body;
  room=(await s.post(route,{action:"open-work",id:w.workId})).body.room.id;
  const url="/api/rooms/"+room;
  await s.post(url,{mode:"compare",compare:to,to});
  await s.post(url+"/messages",{text:"What should we test in the next creative?",to});
  for(const id of to)await s.answerFrom(room,id);
});
after(async()=>s?.stop());

async function check(route,flow) {
  async function run(exercise){
    async function wait(selector,label) {
      window.checkStep=label || selector;
      for (;;) {
        const node=[...document.querySelectorAll(selector)].find(n=>n.getClientRects().length && !n.disabled && (!label||n.textContent.trim()===label));
        if(node)return node;
        await new Promise(r=>setTimeout(r,30));
      }
    }
    try { window.result=await exercise(wait); }
    catch (e) {window.result={error:String(e),step:window.checkStep};}
  }
  return watchPage(s.base+"/?tab="+route,{dir:s.dir,open:3550,first:"void ("+run+")("+flow+")",
    read:"(window.result || {step:window.checkStep, path:location.search})"});
}

test("Studio → Socials → Growth → Inbox follows the visible project despite an unrelated chat",async()=>{
  const result=await check("studio&project="+p+"#"+room,async wait=>{
    await wait("#studio-project","Harbour");
    (await wait("[data-nav=socials]")).click();
    await wait(".deck-col");
    const social=new URLSearchParams(location.search).get("project");
    (await wait("[data-nav=growth]")).click();
    await wait("#wb-content .gr-nav");
    const growth=document.querySelector(".wb-switch select").value;
    (await wait("[data-nav=inbox]")).click();
    await wait("#work-new");
    return [social,growth,document.querySelector(".wb-switch select").value];
  });
  assert.deepEqual(result,[p,p,p]);
});

test("Review reply uses the chosen comparison and preserves a typed local edit",async()=>{
  const result=await check("chats#"+room,async wait=>{
    (await wait(".take .acts .act","Use this one")).click();
    const pick=(await wait(".take.is-picked .body")).textContent.trim();
    (await wait(".work-chat-review")).click();
    const field=await wait("#work-reply");
    const reply=field.value;
    field.value="Customer-safe edit"; field.dispatchEvent(new Event("input",{bubbles:true}));
    (await wait("[data-nav=chats]")).click();
    (await wait(".work-chat-review")).click();
    return {pick,reply,edited:(await wait("#work-reply")).value};
  });
  assert.ok(result.pick,JSON.stringify(result));
  assert.equal(result.reply.trim(),result.pick);
  assert.equal(result.edited,"Customer-safe edit");
});

test("Typed chat survives a full page reload",async()=>{
  const result=await watchPage(s.base+"/?tab=chats#"+room,{dir:s.dir,open:3900,
    first:"void ("+(async function(){
      while(!document.querySelector(".work-chat-review")?.getClientRects().length)await new Promise(r=>setTimeout(r,30));
      const input=document.querySelector("#input");
      input.value="Keep this campaign context"; input.dispatchEvent(new Event("input",{bubbles:true}));
      await new Promise(r=>setTimeout(r,450));
      location.reload();
    })+")()",read:"[document.querySelector('#input')?.value,location.hash]"});
  assert.deepEqual(result,["Keep this campaign context","#"+room]);
});

test("Skills opens directly from a cold project chat",async()=>{
  const result=await check("chats#"+room,async wait=>{
    await wait(".work-chat-review");
    (await wait("#settings-open")).click();
    (await wait("#settings-skills")).click();
    const heading=await wait(".wb-skills h3");
    return heading.textContent;
  });
  assert.equal(result,"Compass");
});

test("Search defaults to the visible project. Broader search labels the source",async()=>{
  const result=await check("studio&project="+p+"#"+room,async wait=>{
    await wait("#studio-project","Harbour");
    (await wait("#find")).click();
    const scope=await wait(".palette-scope"), input=await wait("#palette-input");
    const start=scope.value;
    input.value="shorter headline"; input.dispatchEvent(new Event("input"));
    await new Promise(r=>setTimeout(r,250));
    const before=document.querySelectorAll(".palette-item").length;
    scope.value=""; scope.dispatchEvent(new Event("change"));
    const text=(await wait(".palette-item b")).innerText;
    return [start,before,text];
  });
  assert.equal(result[0],p,JSON.stringify(result));
  assert.equal(result[1],0);
  assert.match(result[2],/Compass/);
  assert.deepEqual((await s.get("/api/search?q=shorter&project="+p)).body,[]);
  assert.equal((await s.get("/api/search?q=shorter&project="+other)).body[0].room,room);
});

test("Saved crews and editor share a legible worker layout at normal width",async()=>{
  const result=await check("chats#"+room,async wait=>{
    await wait(".work-chat-review");
    (await wait("#settings-open")).click();
    (await wait("#swarm-open")).click();
    const list=await wait(".crew-list");
    (await wait("button","New crew")).click();
    const name=await wait("#crew-edit-name");
    const worker=await wait(".crew-worker");
    return [list.className,name.value,getComputedStyle(worker).display,worker.scrollWidth<=worker.clientWidth+1];
  });
  assert.deepEqual(result,["crew-list","","grid",true]);
});

test("A fresh Studio starts with references and keeps its prompt through provider setup",async()=>{
  const result=await check("studio&project="+p,async wait=>{
    await wait(".studio-add-ref");
    const open=await wait("#studio-setup-open");
    const before=!!document.querySelector("#make-key");
    const input=await wait("#make-input");
    input.value="6 second reveal";
    input.dispatchEvent(new Event("input"));
    open.click();
    await wait("#make-key");
    (await wait(".setup-close")).click();
    await wait("#studio-setup-open");
    return [before,!!document.querySelector("#make-key"),input.value];
  });
  assert.deepEqual(result,[false,false,"6 second reveal"]);
});

test("A project search result reopens the source request directly",async()=>{
  const result=await check("chats#"+room,async wait=>{
    await wait(".work-chat-review");
    (await wait("#find")).click();
    const control=await wait("#palette-input");
    control.value="launch angle"; control.dispatchEvent(new Event("input"));
    const group=await wait(".palette-group","Requests");
    group.nextElementSibling.click();
    await wait(".pi-work[open] #work-reply");
    return [document.querySelector(".wb-switch select").value,document.querySelector(".pi-work[open] strong").textContent];
  });
  assert.deepEqual(result,[other,"Choose a launch angle"]);
});
