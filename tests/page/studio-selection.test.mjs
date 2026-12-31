import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { startServer, fakeAgent } from "../../server/tests/helpers.mjs";
import { fakeZernio, ACCOUNTS } from "../../server/tests/fake-zernio.mjs";
import { needsTheTool, watchPage } from "./window.mjs";

async function setup(t) {
  needsTheTool();
  const key = "stand-in-key-0001";
  const z = await fakeZernio({key});
  z.control.accounts = ACCOUNTS.filter(a => a.platform === "twitter");
  const s = await startServer({config:{socials:{base:z.base}},env:{ZERNIO_API_KEY:key},
    agents:dir=>[fakeAgent("maker",path.join(dir,"maker.log"))]});
  t.after(async () => {await s.stop(); z.stop()});
  const {body:p} = await s.post("/api/projects",{name:"Harbour"});
  await s.post("/api/projects",{name:"Second project"});
  for (const name of ["Sail","Shore"]) {
    const {body:room} = await s.post("/api/rooms",{project:p.id});
    await s.post("/api/rooms/"+room.id+"/messages",{text:"make picture: "+name,to:["maker"]});
    await s.answerFrom(room.id,"maker");
  }
  return {s,p,z};
}

async function flow() {
  const q = selector => document.querySelector(selector);
  const all = selector => [...document.querySelectorAll(selector)];
  const until = async (step,ready) => {
    window.step = step;
    while (!ready()) await new Promise(r=>setTimeout(r,25));
  };
  const click = selector => {
    const b = q(selector);
    if (!b || !b.getClientRects().length || b.disabled) throw new Error("Cannot use "+selector);
    b.click();
  };
  const type = (selector,text) => {
    const b=q(selector);
    b.value=text;
    b.dispatchEvent(new Event("input",{bubbles:true}));
  };
  try {
    await until("gallery",()=>all(".studio-choose").length===2);
    type("#make-input","Keep this creative brief");
    click("#studio-select");
    click('.studio-choose[aria-label="Select Sail.png"]');
    click('.studio-choose[aria-label="Select Shore.png"]');
    click("#studio-review");
    click('[aria-label="Compare pictures"]');
    const pair=all(".proof-preview img").map(i=>i.alt);
    click('[aria-label="Move earlier"]');
    const order=all(".proof-strip img").map(i=>i.alt);
    click('.proof-networks [data-network="x"]');
    type("#proof-caption","b".repeat(281));
    const limited=q("#proof-save").disabled;
    type("#proof-caption","Coastal launch");
    click('[aria-label="Back to Studio"]');
    await until("back",()=>!q(".studio-proof"));
    const switchTo=async name=>{
      all("#tree .studio-pick").find(b=>b.querySelector(".chat-title").textContent.trim()===name).click();
      await until("switch "+name,()=>q("#studio-project").textContent.trim()===name);
    };
    await switchTo("Second project");
    await until("empty",()=>q("#wall .wall-empty"));
    const isolated=q(".studio-select-bar").hidden && !q("#make-input").value;
    await switchTo("Harbour");
    await until("restore",()=>all(".studio-choose").length===2);
    const brief=q("#make-input").value;
    click("#studio-review");
    click("#proof-save");
    q("#proof-save").click();
    await until("draft",()=>q("#post:not([hidden]) #post-to-row:not([hidden]) .post-acct") || q(".proof-note.is-warning"));
    if (q(".proof-note.is-warning")) throw Error(q(".proof-note").textContent);
    const caption=q("#post-input").value;
    const initial=(await (await fetch("/api/socials")).json()).posts;
    const explicit=q("#post-send").disabled && !q("#post-to [aria-pressed=true]") && initial.length===1 && !initial[0].to.length;
    click("#post-to .post-acct");
    const enabled=!q("#post-send").disabled;
    click("#post-keep");
    await until("account saved",()=>q("#post[hidden]"));
    window.result={pair,order,limited,isolated,brief,caption,explicit,enabled};
    window.step="done";
  } catch (err) {window.step+=" / "+err.message}
}

test("Studio selects, compares, orders and saves a project draft with an explicit Socials account",async t=>{
  const {s,p,z}=await setup(t);
  const page=await watchPage(s.base+"/?tab=studio&project="+p.id,{dir:s.dir,open:5200,
    first:"void ("+flow+")()",read:"({step:window.step,result:window.result})"});
  assert.equal(page.step,"done");
  assert.deepEqual(page.result,{pair:["Sail.png","Shore.png"],order:["Shore.png","Sail.png"],limited:true,
    isolated:true,brief:"Keep this creative brief",caption:"Coastal launch",explicit:true,enabled:true});
  const posts=(await s.get("/api/socials")).body.posts;
  assert.equal(posts.length,1);
  assert.equal(posts[0].where,"draft");
  assert.deepEqual(posts[0].to,["1001"]);
  assert.deepEqual(posts[0].studioReview.assets.map(i=>i.name),page.result.order);
  assert.equal(z.uploads.length,0);
  assert.equal(z.posts.size,0);
});

test("Shortlist across filters, switch the comparison pair and save just the chosen picture at narrow width",async t=>{
  const {s,p,z}=await setup(t);
  const {body:room} = await s.post("/api/rooms",{project:p.id});
  await s.post("/api/rooms/"+room.id+"/messages",{text:"make picture: Dune",to:["maker"]});
  await s.answerFrom(room.id,"maker");
  async function run(){
    const q=selector=>document.querySelector(selector);
    const all=selector=>[...document.querySelectorAll(selector)];
    const wait=async selector=>{
      window.step=selector;
      while(!q(selector)?.getClientRects().length)await new Promise(r=>setTimeout(r,30));
      return q(selector);
    };
    try{
      (await wait("#studio-select")).click();
      for(const name of ["Sail","Shore","Dune"]){
        const search=await wait("#studio-search");
        search.value=name;
        search.dispatchEvent(new Event("input",{bubbles:true}));
        (await wait('.studio-choose[aria-label="Select '+name+'.png"]')).click();
      }
      const count=all(".studio-tray button").length;
      (await wait("#studio-compare")).click();
      const left=await wait('[aria-label="Left version"]');
      left.value="2";
      left.dispatchEvent(new Event("change",{bubbles:true}));
      const pair=all(".studio-compare figure img").map(i=>i.alt);
      (await wait('.compare-head [aria-label*="Dune"]')).click();
      const pinned=q('.compare-head [aria-label*="Dune"]').getAttribute("aria-pressed");
      (await wait('[aria-label="Use only Shore.png in a draft"]')).click();
      (await wait('.proof-networks [data-network="x"]')).click();
      const save=await wait("#proof-save");
      if(!save.disabled)throw Error("Decision must include a reason");
      q("#proof-reason").value="The subject reads more clearly.";
      q("#proof-reason").dispatchEvent(new Event("input"));
      const visible=save.getBoundingClientRect().bottom<=innerHeight;
      const preview=all(".proof-preview img").map(i=>i.alt);
      save.click();
      await wait("#post-input");
      window.result={count,pair,pinned,visible,preview};
      window.step="done";
    }catch(err){window.step+=" "+err.message}
  }
  const page=await watchPage(s.base+"/?tab=studio&project="+p.id,{dir:s.dir,open:4200,size:"670x780",
    first:"void ("+run+")()",read:"({step:window.step,result:window.result})"});
  assert.equal(page.step,"done");
  assert.deepEqual(page.result,{count:3,pair:["Dune.png","Shore.png"],pinned:"true",visible:true,preview:["Shore.png"]});
  const posts=(await s.get("/api/socials")).body.posts;
  assert.equal(posts.length,1);
  assert.deepEqual(posts[0].studioReview.assets.map(i=>i.name),["Shore.png"]);
  const decision=posts[0].studioReview.pair;
  assert.equal(decision.reason,"The subject reads more clearly.");
  assert.equal(decision.choice,"B");
  assert.deepEqual(decision.candidates.map(c=>c.name),["Dune.png","Shore.png"]);
  assert.deepEqual(posts[0].to,[]);
  assert.equal(z.uploads.length,0);
  assert.equal(z.posts.size,0);
});

test("Compare two video cuts at the same timecode and draft one cut",async t=>{
  const {s,p,z}=await setup(t);
  for(const name of ["A","B"]){
    const {body:room} = await s.post("/api/rooms",{project:p.id});
    await s.post("/api/rooms/"+room.id+"/messages",{text:"make video: "+name,to:["maker"]});
    await s.answerFrom(room.id,"maker");
  }
  async function run(){
    const wait=async selector=>{
      window.step=selector;
      while(!document.querySelector(selector)?.getClientRects().length)await new Promise(r=>setTimeout(r,30));
      return document.querySelector(selector);
    };
    (await wait("#studio-select")).click();
    (await wait('[aria-label="Select A.mp4"]')).click();
    (await wait('[aria-label="Select B.mp4"]')).click();
    const multi=document.querySelector("#studio-review").hidden;
    (await wait("#studio-compare")).click();
    const seek=await wait(".compare-seek input:enabled");
    seek.value=Number(seek.max)/2;
    seek.dispatchEvent(new Event("input"));
    const times=[...document.querySelectorAll(".studio-compare video")].map(v=>v.currentTime);
    (await wait('[aria-label="Use only B.mp4 in a draft"]')).click();
    const chosen=(await wait(".proof-media video")).getAttribute("aria-label");
    window.result={multi,times,chosen};
    window.step="done";
  }
  const page=await watchPage(s.base+"/?tab=studio&project="+p.id,{dir:s.dir,open:4000,size:"1180x780",
    first:"void ("+run+")()",read:"({step:window.step,result:window.result})"});
  assert.equal(page.step,"done");
  assert.equal(page.result.multi,true);
  assert.equal(page.result.times.length,2);
  assert.equal(page.result.times[0],page.result.times[1]);
  assert.ok(page.result.times[0]>0);
  assert.equal(page.result.chosen,"B.mp4");
  assert.equal((await s.get("/api/socials")).body.posts.length,0);
  assert.equal(z.uploads.length,0);
  assert.equal(z.posts.size,0);
});

test("A/B review survives delivery, explicit memory capture and reuse in Studio",async t=>{
  const {s,p,z}=await setup(t);
  z.control.steps=0;
  async function run(){
    const pick=async(selector,text="")=>{
      window.step=selector+" "+text;
      for (;;) {
        const node=[...document.querySelectorAll(selector)].find(n=>n.getClientRects().length&&!n.disabled&&n.textContent.includes(text));
        if(node)return node;
        await new Promise(resolve=>setTimeout(resolve,35));
      }
    };
    const click=async(selector,text)=>(await pick(selector,text)).click();
    const fill=async(selector,value)=>{
      const node=await pick(selector);node.value=value;node.dispatchEvent(new Event("input",{bubbles:true}));
    };
    try{
      await click("#studio-select");
      for(const name of ["Sail","Shore"])await click('.studio-choose[aria-label="Select '+name+'.png"]');
      await click("#studio-compare");
      await fill("#compare-reason","The product is easier to read.");
      await click(".compare-actions button","Choose A");
      await click('.proof-networks [data-network="x"]');
      await fill("#proof-caption","First signal");
      await click("#proof-save");
      await click("#post-to .post-acct");
      await click("#post-send");
      await fill("#post-input","Updated signal");
      if(document.querySelector("#post-go"))throw Error("Approval survived an edit");
      await click("#post-send");
      await click("#post-go");
      await click(".post-acts button","Log result");
      await fill(".receipt-dialog textarea","Try a closer crop.");
      await click(".receipt-dialog input[type=checkbox]");
      await click(".receipt-dialog footer button","Save result");
      await pick(".post-acts button","Results");
      await click("#side-tabs button","Growth");
      await click(".gr-nav","Experiments");
      await click(".gr-result summary","Updated signal");
      await click(".gr-result button","Reuse in Studio");
      const brief=await pick("#make-input");
      window.result=brief.value;
      window.step="done";
    }catch(error){window.step+=" / "+error.message}
  }
  const view=await watchPage(s.base+"/?tab=studio&project="+p.id,{
    dir:s.dir,first:"void ("+run+")()",open:6500,
    read:"({step:window.step,result:window.result,notice:document.querySelector('#post-flash')?.textContent})"
  });
  assert.equal(view.step,"done",JSON.stringify(view));
  assert.match(view.result,/The product is easier to read/);
  assert.match(view.result,/Try a closer crop/);
  assert.equal(z.posts.size,1);
  const result=(await s.get("/api/projects/"+p.id+"/social-results")).body.items[0];
  assert.ok(result.outcomes[0].memoryId);
  assert.equal(result.pair.choice,"A");
});
