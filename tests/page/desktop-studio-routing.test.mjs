import {test,before,after} from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import fs from "node:fs";
import {startServer,fakeAgent} from "../../server/tests/helpers.mjs";
import {watchPage,needsTheTool} from "./window.mjs";
let s,p;
before(async()=>{
  needsTheTool();
  s=await startServer({
    agents:dir=>[fakeAgent("codex",path.join(dir,"demo-log.jsonl"),{online:true,program:"codex"})],
    prepare({userHome}){
      fs.mkdirSync(path.join(userHome,".codex"),{recursive:true});
      fs.writeFileSync(path.join(userHome,".codex/config.toml"),'[mcp_servers.custom-proof]\nurl = "https://proof.example.invalid/mcp"\n[mcp_servers.flora]\nurl = "https://flora.example.invalid/mcp"\n');
    },
  });
  p=(await s.post("/api/projects",{name:"Test project"})).body;
});
after(async()=>s?.stop());

const page=(tab,flow,read,open=3800)=>{
  async function run(flow) {
    const wait=async(selector,text)=>{
      window.step=text||selector;
      for(;;){
        const node=[...document.querySelectorAll(selector)].find(el=>!el.disabled&&el.getClientRects().length&&(!text||el.textContent.trim()===text));
        if(node)return node;
        await new Promise(r=>setTimeout(r,30));
      }
    };
    try{await flow(wait)}catch(e){window.step=String(e)}
  }
  return watchPage(s.base+"/?tab="+tab+"&project="+p.id,{dir:s.dir,open,
    first:"void ("+run+")("+flow+")",read:"({step:window.step,"+read+"})"});
};
test("Desktop-only endpoints require an authenticated page and reject phone writes",async()=>{
  for(const key of ["app-control","studio-routing","project-inbox","project-sources"]){
    const route="/api/"+key+"/"+p.id;
    assert.equal((await fetch(s.base+route,{headers:{Cookie:""}})).status,401); // no pass
    const headers={Cookie:s.pass,"x-abracadabra-client":"phone","Content-Type":"application/json"};
    assert.equal((await fetch(s.base+route,{headers})).status,403);
    // Source names are read-only. There is no mutation route on desktop or phone.
    assert.equal((await fetch(s.base+route,{headers,method:"POST",body:"{}"})).status,key==="project-sources"?404:403);
    if(key==="project-sources")assert.equal((await fetch(s.base+route,{headers:{Cookie:s.pass,"content-type":"application/json"},method:"POST",body:"{}"})).status,404);
    assert.equal((await fetch(s.base+route,{headers:{Cookie:s.pass}})).status,200);
  }
});
test("Socials permalink opens the network board without a Studio draft",async()=>{
  const result=await page("socials",async wait=>{
    await wait(".is-socials #net-tabs .net-tab");
    await wait("#deck #post-new");
    window.step="board";
  },'review:!!document.querySelector("#wb-content .wb-socials"),board:!!document.querySelector("#deck .deck-ideas")');
  assert.deepEqual(result,{step:"board",review:false,board:true});
});
test("An old review link without an approved version returns to the network board",async()=>{
  const result=await page("socials&view=review",async wait=>{
    await wait(".is-socials #post-new");
    window.step="board";
  },'tab:new URL(location.href).searchParams.get("tab"),review:location.search.includes("review")');
  assert.deepEqual(result,{step:"board",tab:"socials",review:false});
});
test("A Studio permalink opens the project composer, and Templates explicitly opens directions",async()=>{
  const result=await page("studio",async wait=>{
    await wait("#studio:not([hidden]) #make-input");
    window.owner=(await wait("#studio-project")).textContent.trim();
    window.initialBoard=!!document.querySelector("#wb-content .sb-head");
    (await wait("#studio-templates","Templates")).click();
    await wait("#wb-content .sb-head");
    window.step="templates";
  },'owner:window.owner,initialBoard:window.initialBoard,tab:new URL(location.href).searchParams.get("tab"),view:new URL(location.href).searchParams.get("view"),native:!document.querySelector("#studio").hidden');
  assert.deepEqual(result,{step:"templates",owner:p.name,initialBoard:false,tab:"studio",view:"directions",native:false});
});
test("Socials tab opens the live board even from Studio and keeps its own URL",async()=>{
  const result=await page("studio",async wait=>{
    await wait("#studio:not([hidden]) #make-input");
    (await wait(".nav-label","Socials")).click();
    await wait(".is-socials #post-new");
    window.step="board";
  },'tab:new URL(location.href).searchParams.get("tab"),review:location.search.includes("review")');
  assert.deepEqual(result,{step:"board",tab:"socials",review:false});
});
test("One studio group contains the creative providers and separates direct reads from agent generation",async()=>{
  const result=await page("studio&settings=connections",async wait=>{
    window.owner=(await wait("#studio:not([hidden]) #studio-project")).textContent.trim();
    (await wait(".ct-area","Studio")).click();
    await wait(".ct-provider-picker select");
    window.ids=[...document.querySelectorAll('.ct-group[aria-label="Studio providers"] .ct-row')].map(el=>el.dataset.id);
    (await wait('.ct-row[data-id="fal"]')).click();
    await wait(".ct-method[aria-label='Use in Studio']");
    await wait(".ct-method[aria-label='Account data']");
    (await wait(".ct-close")).click();
    (await wait(".ct-add-provider")).click();
    await wait('.ct-detail [name=url]');
    (await wait(".ct-close")).click();
    (await wait(".ct-area","This Mac")).click();
    (await wait('.ct-row[data-id="app-control"]')).click();
    await wait(".ct-control");
    window.step="done";
  },'owner:window.owner,ids:window.ids,control:!!document.querySelector(".ct-control"),duplicate:document.querySelectorAll(".ct-row[data-id=fal]").length>1');
  assert.deepEqual(result,{owner:p.name,ids:["higgsfield","kie","fal","flora","magnific","runway"],control:true,duplicate:false,step:"done"});
});
test("Picking a custom MCP provider in Studio keeps the prompt and opens only an unsent agent draft",async()=>{
  const result=await page("studio",async wait=>{
    const input=await wait("#studio:not([hidden]) #make-input");
    input.value="Moonrise over a canal";
    input.dispatchEvent(new Event("input",{bubbles:true}));
    await wait("#make .make-source");
    // The native source list can load before the project-specific agent routes.
    while(document.querySelector("#make-send")?.textContent.trim()==="Wait")await new Promise(r=>setTimeout(r,30));
    (await wait("#make .make-source")).click();
    (await wait("#menu .menu-item .menu-label","custom-proof · Codex")).closest("button").click();
    await wait("#make .make-source .studio-route-name","custom-proof · Codex");
    (await wait("#make-send","Draft")).click();
    await wait("#input");
    window.step="ready";
  },'brief:document.querySelector("#input")?.value,flash:document.querySelector("#make-flash")?.innerText,provider:document.querySelector(".make-source")?.innerText',5600);
  assert.equal(result.step,"ready",JSON.stringify(result));
  assert.match(result.brief,/custom-proof/);
  assert.match(result.brief,/Moonrise over a canal/);
  const state=(await s.get("/api/state")).body;
  assert.equal(state.turns.length,0);
  assert.ok(state.rooms.some(r=>r.project===p.id&&r.one && r.to.length===1 && r.to[0]==="codex" && !r.count));
  assert.equal((await s.get("/api/studio")).body.jobs.length,0);
});

test("each category offers a project binding and a real selection remains after restart",async()=>{
  const result=await page("studio&settings=connections",async wait=>{
    await wait(".ct-category-add");
    const groups=[...document.querySelectorAll(".ct-group")];
    window.labels=groups.map(g=>g.getAttribute("aria-label"));
    window.buttons=groups.every(g=>g.querySelector(".ct-category-add")?.getAttribute("aria-label")==="Add custom to "+g.getAttribute("aria-label"));
    (await wait('.ct-group[aria-label="Team & projects"] .ct-category-add')).click();
    const choice=await wait('.ct-detail select[name=connector]');
    const match=[...choice.options].find(o=>o.textContent.includes("custom-proof"));
    choice.value=match.value;
    choice.dispatchEvent(new Event("change"));
    (await wait(".ct-detail button","Bind")).click();
    window.route=(await wait('.ct-group[aria-label="Team & projects"] .ct-row[data-id^=bound-]')).dataset.id;
    window.step="saved";
  },'labels:window.labels,buttons:window.buttons,route:window.route',4600);
  assert.equal(result.step,"saved",JSON.stringify(result));
  const {connectionCategories}=await import("../../web/ui/connection-groups.js");
  assert.ok(result.buttons);
  assert.deepEqual(result.labels.sort(),[...connectionCategories].sort());
  const sibling=(await s.post("/api/projects",{name:"Other"})).body.id;
  await s.restart();
  const bound=async id=>(await (await fetch(s.base+"/api/integrations/"+id,{headers:{Cookie:s.pass}})).json()).routes.find(r=>r.id===result.route);
  assert.equal((await bound(p.id)).category,"Team & projects");
  assert.equal(await bound(sibling),undefined);
});

test("Studio separates direct generation from drafts and opens the exact native setup, including a broken default",async()=>{
  const address="/api/studio-routing/"+p.id;
  const reset=()=>s.post(address,{action:"select",id:""});
  await reset();
  try {
    const result=await page("studio&settings=connections",async wait=>{
      const select=await wait(".ct-provider-picker select");
      const option=id=>[...select.options].find(o=>o.value===id);
      window.summary={
        auto:option("").textContent,
        kie:document.querySelector('.ct-native[data-id="kie"] small').textContent,
        higgsfield:document.querySelector('.ct-native[data-id="higgsfield"] small').textContent,
        direct:option("kie").parentElement.label,
        agent:option("flora").parentElement.label,
        custom:[...select.options].find(o=>o.value.startsWith("custom-")).parentElement.label,
      };
      select.value="kie";
      select.dispatchEvent(new Event("change"));
      await wait('#make-setup input[type="password"]');
      window.step="setup";
    },'groups:window.summary,title:document.querySelector("#make-setup b")?.textContent,disabled:document.querySelector("#make-send")?.disabled');
    assert.deepEqual(result,{step:"setup",title:"Connect Kie",disabled:true,groups:{
      kie:"Add an API key",higgsfield:"Install Higgsfield",
      auto:"Auto · No account ready",direct:"Generate in Studio",agent:"Draft with an agent",custom:"Draft with a custom connector",
    }});
    const view=await (await fetch(s.base+address,{headers:{Cookie:s.pass}})).json();
    assert.equal(view.selected,"kie");
    const again=await page("studio&settings=connections",async wait=>{
      const select=await wait(".ct-provider-picker select");
      window.active=select.value;
      const repair=[...select.options].find(o=>o.textContent==="Set up Kie…");
      select.value=repair.value;
      select.dispatchEvent(new Event("change"));
      await wait('#make-setup input[type="password"]');
      window.step="repair";
    },'active:window.active,title:document.querySelector("#make-setup b")?.textContent');
    assert.deepEqual(again,{active:"kie",step:"repair",title:"Connect Kie"});
    assert.equal((await s.get("/api/studio")).body.jobs.length,0);
  } finally { await reset(); }
});

test("Choosing an unbound agent provider opens the project connector without changing its default",async()=>{
  const result=await page("studio&settings=connections",async wait=>{
    const select=await wait(".ct-provider-picker select");
    select.value="flora";
    select.dispatchEvent(new Event("change"));
    const target=await wait('.ct-detail select[name="connector"]');
    window.choices=[...target.options].map(o=>o.textContent);
    window.step="bind";
  },'choices:window.choices,selected:document.querySelector(".ct-provider-picker select").value');
  assert.equal(result.step,"bind");
  assert.equal(result.selected,"");
  assert.ok(result.choices.includes("flora · Codex"));
  assert.equal((await s.get("/api/state")).body.turns.length,0);
});

test("A disconnected FLORA default blocks Draft and can be rebound without losing the Studio brief",async()=>{
  const path="/api/integrations/"+p.id;
  const route="/api/studio-routing/"+p.id;
  const routes=(await (await fetch(s.base+path,{headers:{Cookie:s.pass}})).json()).routes;
  const connector=routes.find(r=>r.id==="flora").options[0].id;
  const detach=()=>s.post(path,{action:"disconnect",id:"flora"});
  try {
    assert.equal((await s.post(path,{action:"connect",id:"flora",values:{connector}})).status,200);
    assert.equal((await s.post(route,{action:"select",id:"flora"})).status,200);
    assert.equal((await detach()).status,200);
    const result=await page("studio",async wait=>{
      const input=await wait("#make-input");
      input.value="Keep this brief";
      input.dispatchEvent(new Event("input",{bubbles:true}));
      await wait(".make-source .studio-route-name","FLORA");
      const review=await wait("#make-hand","Review the provider in Connections");
      window.info={blocked:document.querySelector("#make-send").disabled,problem:document.querySelector("#make-note").textContent};
      review.click();
      const picker=await wait(".ct-provider-picker select");
      picker.value=[...picker.options].find(o=>o.textContent==="Set up FLORA…").value;
      picker.dispatchEvent(new Event("change"));
      const choice=await wait('.ct-detail select[name="connector"]');
      choice.value=[...choice.options].find(o=>o.textContent==="flora · Codex").value;
      choice.dispatchEvent(new Event("change"));
      (await wait(".ct-detail button","Bind")).click();
      await wait(".ct-detail button","Use in Studio");
      await wait(".ct-provider-picker .ct-choice","FLORA · Draft");
      window.step="rebound";
    },'info:window.info,brief:document.querySelector("#make-input").value,action:document.querySelector("#make-send").textContent.trim(),disabled:document.querySelector("#make-send").disabled',5400);
    assert.equal(result.step,"rebound",JSON.stringify(result));
    assert.equal(result.info.blocked,true);
    assert.match(result.info.problem,/FLORA.*unavailable.*Bind an agent/);
    assert.equal(result.brief,"Keep this brief");
    assert.equal(result.action,"Draft");
    assert.equal(result.disabled,false);
    assert.equal((await s.get("/api/state")).body.turns.length,0);
    assert.equal((await s.get("/api/studio")).body.jobs.length,0);
  } finally {
    await s.post(route,{action:"select",id:""});
    await detach();
  }
});
