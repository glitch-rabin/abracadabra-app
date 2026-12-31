import test from "node:test";
import assert from "node:assert/strict";
import {privateStore} from "../../server/integrations/service.mjs";
import {startServer} from "../../server/tests/helpers.mjs";
import {watchPage,needsTheTool} from "./window.mjs";
import {catalog} from "../../web/ui/tool-catalog.js";

test("Project sources are desktop-only and every prototype tool has a desktop route",async t=>{
  const s=await startServer();
  t.after(()=>s.stop());
  const project=(await s.post("/api/projects",{name:"Private campaign"})).body;
  const route="/api/integrations/"+project.id;
  // A machine from before lets every program read, but not these.
  const before=await startServer({legacy:true});
  t.after(()=>before.stop());
  const older=(await before.post("/api/projects",{name:"Private campaign"})).body;
  for(const endpoint of ["/api/integrations/","/api/growth-data/"])
    assert.equal((await fetch(before.base+endpoint+older.id,{headers:{Cookie:""}})).status,403);
  for(const endpoint of [route,"/api/growth-data/"+project.id]){
    assert.equal((await fetch(s.base+endpoint,{headers:{Cookie:""}})).status,401); // no pass
    assert.equal((await fetch(s.base+endpoint,{headers:{Cookie:s.pass,"x-abracadabra-client":"phone"}})).status,403);
  }
  const res=await fetch(s.base+route,{headers:{Cookie:s.pass}});
  assert.equal(res.status,200);
  const {providers,routes}=await res.json();
  const ids=new Set([...providers,...routes].map(i=>i.id));
  assert.equal(ids.size,providers.length+routes.length);
  for(const id of ["photoshop","pixelmator","higgsfield","kie","tiktok","linkedin"])ids.add(id);
  for(const tool of catalog)assert.ok(ids.has(tool.id),"Missing "+tool.id);
  assert.equal((await s.post(route,{id:"bogus",action:"connect"})).status,404);
  assert.equal((await s.post(route,{id:"analytics",action:"connect",values:{propertyId:"invalid",credentials:"fake"}})).status,400);
  const blocked=await s.post(route,{id:"agent-promptwatch",action:"setup"});
  assert.equal(blocked.status,503);
  assert.match(blocked.body.error,/Terminal setup is disabled/);
  const key=await s.post(route,{id:"promptwatch",action:"promptwatch-check",values:{token:"short"}});
  assert.equal(key.status,400);
  assert.match(key.body.error,/Promptwatch API key/);
  assert.equal(providers.find(p=>p.id==="promptwatch").projectPicker,true);
});

test("Growth opens real project configuration from Performance and Visibility",async t=>{
  needsTheTool();
  const s=await startServer();
  t.after(()=>s.stop());
  async function check(){
    async function wait(selector,label){
      window.step=label||selector;
      for(;;){
        const node=[...document.querySelectorAll(selector)].find(a=>!a.disabled&&a.getClientRects().length&&(!label||a.textContent.trim()===label));
        if(node)return node;
        await new Promise(resolve=>setTimeout(resolve,24));
      }
    }
    (await wait(".gr-nav","Performance")).click();
    await wait(".gx-row");
    window.manual=/CSV|Import file/.test(document.querySelector(".gr-page").innerText);
    (await wait(".gx-btn","Connect")).click();
    await wait('.ct-google');
    (await wait(".ct-detail button","Use a service account")).click();
    await wait('.ct-form input[name="propertyId"]');
    window.fake=!!document.querySelector(".ct-mode,.ct-preview");
    (await wait(".ct-detail button","Cancel")).click();
    (await wait("#settings-close")).click();
    await new Promise(resolve=>setTimeout(resolve,300));
    (await wait(".gr-nav","Visibility")).click();
    await wait(".gx-row");
    (await wait(".gx-btn","Connect")).click();
    (await wait(".ct-google","Set up Google sign-in")).click();
    await wait('.ct-detail input[type="file"] + p + .ct-actions button',"Back");
    (await wait(".ct-detail button","Back")).click();
    (await wait(".ct-detail button","Use a service account")).click();
    await wait('.ct-form input[name="siteUrl"]');
    window.step="done";
  }
  const view=await watchPage(s.base+"/?tab=growth",{dir:s.dir,open:3700,first:"void ("+check+")()",
    read:'({step:window.step,manual:window.manual,fake:window.fake,title:document.querySelector("#ct-title")?.textContent})'});
  assert.deepEqual(view,{step:"done",manual:false,fake:false,title:"Google Search Console"});
});

test("Connections switches projects without moving chat, isolates accounts and opens a pending report from Brief", async t=>{
  needsTheTool();
  const s=await startServer();
  t.after(()=>s.stop());
  const first=(await s.post("/api/projects",{name:"Campaign A"})).body;
  const second=(await s.post("/api/projects",{name:"Campaign B"})).body;
  const room=(await s.post("/api/rooms",{project:first.id,one:true})).body;
  const store=privateStore(s.home);
  const key=(p,id)=>p.id+"|api|"+id;
  store.set(key(first,"promptwatch"),{bindingId:"first",report:{label:"North"},awaitingReport:true,problem:"First read failed",public:{projectId:"hidden"}});
  store.set(key(first,"github"),{bindingId:"repo",report:{label:"Engineering",details:[]},public:{}});
  store.set(key(second,"promptwatch"),{bindingId:"second",report:{label:"South"},awaitingReport:true,public:{}});
  const read=async p=>(await (await fetch(s.base+"/api/project-sources/"+p.id,{headers:{Cookie:s.pass}})).json()).sources;
  const sources=await read(first);
  const pw=sources.find(row=>row.id==="promptwatch");
  assert.deepEqual(pw,{id:"promptwatch",name:"Promptwatch",asset:"promptwatch.png",label:"North",attention:true,reportState:"pending"});
  assert.deepEqual((await read(second)).map(row=>row.label),["South"]);
  async function exercise(a,b){
    const data=window.result={};
    const get=q=>document.querySelector(q);
    const sleep=ms=>new Promise(r=>setTimeout(r,ms));
    async function wait(step,read){
      data.step=step;
      while(!read())await sleep(20);
      return read();
    }
    const picker=()=>get(".ct-project select");
    const row=()=>get('.ct-row[data-id="promptwatch"]');
    const change=id=>{const el=picker();el.value=id;el.dispatchEvent(new Event("change"));};
    const visible=q=>{const node=get(q);return node?.getClientRects().length && node;};
    const trigger=await wait("chat",()=>visible(".source-summary"));
    const input=get("#input");
    input.value="Keep my unsent draft";
    input.dispatchEvent(new Event("input",{bubbles:true}));
    trigger.click();
    const source=await wait("brief",()=>visible('.brief-source[data-id="promptwatch"]'));
    data.account=source.textContent.includes("North") && !source.textContent.includes("South");
    get('.brief-source-head button').click();
    await wait("catalog",()=>row()?.textContent.includes("North") && picker()?.value===a);
    data.count=get('.ct-quick').textContent;
    const issues=get('.ct-quick.ct-warning');
    issues.click();
    data.flagged=[...document.querySelectorAll(".ct-row")].map(n=>n.dataset.id);
    const original=window.fetch;
    let failOnce=true;
    window.fetch=async (url,opts)=>{
      if(String(url).endsWith("/api/integrations/"+a) && !opts?.method && failOnce){
        failOnce=false;
        return Response.json({error:"Retry local read"},{status:503});
      }
      return original(url,opts);
    };
    get(".ct-totals .ct-reload").click();
    await wait("reload failed",()=>visible(".ct-feedback button"));
    data.preserved=row()?.textContent.includes("North");
    get(".ct-feedback button").click();
    await wait("retry",()=>!get(".ct-totals .ct-reload").disabled && !visible(".ct-feedback"));
    change(b);
    data.cleared=!get(".ct-hub").textContent.includes("North");
    await wait("second project",()=>row()?.textContent.includes("South"));
    data.switched=picker().value===b && !visible(".ct-quick.ct-warning");
    row().click();
    (await wait("choose key",()=>visible('[aria-label="Manage API key"]'))).click();
    data.target=get(".ct-account").textContent;
    get(".ct-close").click();
    get("#settings-close").click();
    await wait("back to brief",()=>visible('.brief-source[data-id="promptwatch"]') && !get("#settings-sheet")?.open);
    data.safe=input.value==="Keep my unsent draft" && get("#brief-sources").dataset.project===a;
    get('.brief-source[data-id="promptwatch"]').click();
    await wait("build",()=>visible(".rb-form"));
    data.sameReport=get(".rb-form").textContent.includes("North");
    data.step="done";
  }
  const result=await watchPage(s.base+"/?tab=chats&project="+first.id+"#"+room.id,{dir:s.dir,size:"1152x735",open:3800,
    first:"void ("+exercise+")("+JSON.stringify(first.id)+","+JSON.stringify(second.id)+").catch(e=>window.result.error=e.message)",
    read:"window.result"});
  assert.deepEqual(result,{step:"done",account:true,count:"2 connected",flagged:["promptwatch"],preserved:true,
    cleared:true,switched:true,target:"South",safe:true,sameReport:true});
});
